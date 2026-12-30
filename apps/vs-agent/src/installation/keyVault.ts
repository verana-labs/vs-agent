import type { KeyCustody, KeyVaultType } from '../config/installation'
import type { CryptographyClient, KeyClient } from '@azure/keyvault-keys'

type VaultCustody = Extract<KeyCustody, { kind: 'vault' }>

const VAULT_TIMEOUT_MS = 10_000
const AZURE_MAX_RETRIES = 2
const AZURE_WRAP_ALGORITHM = 'RSA-OAEP-256'
const AZURE_KEY_SIZE = 3072

/** A key in a vault that encrypts the key of the key store. */
export interface KeyVault {
  readonly type: KeyVaultType
  /** Creates the key in the vault when the vault does not hold it. */
  ensureKey(): Promise<void>
  wrap(storeKey: Buffer): Promise<string>
  unwrap(wrapped: string): Promise<Buffer>
}

/** Azure Key Vault. `KEY_VAULT_URL` is `https://<vault>.vault.azure.net/keys/<name>`. */
export class AzureKeyVault implements KeyVault {
  public readonly type = 'azure'

  private constructor(
    private readonly custody: VaultCustody,
    private readonly client: KeyClient,
    private readonly cryptographyClient: (keyId: string) => CryptographyClient,
  ) {}

  /** Loads the Azure SDK only for an installation that uses it. */
  public static async create(custody: VaultCustody): Promise<AzureKeyVault> {
    const { DefaultAzureCredential } = await import('@azure/identity')
    const { CryptographyClient, KeyClient } = await import('@azure/keyvault-keys')
    const credential = new DefaultAzureCredential()
    const retryOptions = { maxRetries: AZURE_MAX_RETRIES }
    return new AzureKeyVault(
      custody,
      new KeyClient(custody.vaultUrl, credential, { retryOptions }),
      keyId => new CryptographyClient(keyId, credential, { retryOptions }),
    )
  }

  public async ensureKey(): Promise<void> {
    try {
      await this.client.getKey(this.custody.keyName, { abortSignal: timeout() })
    } catch (error) {
      if ((error as { statusCode?: number }).statusCode !== 404) throw error
      await this.client.createRsaKey(this.custody.keyName, {
        keySize: AZURE_KEY_SIZE,
        keyOps: ['wrapKey', 'unwrapKey'],
        abortSignal: timeout(),
      })
    }
  }

  public async wrap(storeKey: Buffer): Promise<string> {
    const key = await this.client.getKey(this.custody.keyName, { abortSignal: timeout() })
    if (!key.id) throw new Error(`The vault gave no identifier for the key ${this.custody.keyName}`)
    const { result } = await this.cryptographyClient(key.id).wrapKey(AZURE_WRAP_ALGORITHM, storeKey, {
      abortSignal: timeout(),
    })
    // The identifier holds the version of the key, so a rotation in the vault does not lose the store key.
    return JSON.stringify({ keyId: key.id, wrapped: Buffer.from(result).toString('base64') })
  }

  public async unwrap(wrapped: string): Promise<Buffer> {
    const { keyId, wrapped: ciphertext } = JSON.parse(wrapped) as { keyId: string; wrapped: string }
    if (!keyId.startsWith(`${this.custody.reference}/`)) {
      throw new Error(`the store key was wrapped by ${keyId}, which is not a version of KEY_VAULT_URL`)
    }
    const { result } = await this.cryptographyClient(keyId).unwrapKey(
      AZURE_WRAP_ALGORITHM,
      Buffer.from(ciphertext, 'base64'),
      { abortSignal: timeout() },
    )
    return Buffer.from(result)
  }
}

/**
 * The transit engine of OpenBao or HashiCorp Vault.
 * `KEY_VAULT_URL` is `https://<host>/v1/<mount>/keys/<name>`.
 */
export class TransitKeyVault implements KeyVault {
  public readonly type = 'transit'

  public constructor(private readonly custody: Extract<VaultCustody, { type: 'transit' }>) {}

  public async ensureKey(): Promise<void> {
    if (await this.call('GET', `keys/${this.custody.keyName}`, undefined, true)) return
    await this.call('POST', `keys/${this.custody.keyName}`, {})
  }

  public async wrap(storeKey: Buffer): Promise<string> {
    const answer = await this.call('POST', `encrypt/${this.custody.keyName}`, {
      plaintext: storeKey.toString('base64'),
    })
    return (answer as { data: { ciphertext: string } }).data.ciphertext
  }

  public async unwrap(wrapped: string): Promise<Buffer> {
    const answer = await this.call('POST', `decrypt/${this.custody.keyName}`, { ciphertext: wrapped })
    return Buffer.from((answer as { data: { plaintext: string } }).data.plaintext, 'base64')
  }

  private async call(method: string, path: string, body?: object, allowNotFound = false): Promise<unknown> {
    const url = `${this.custody.vaultUrl}/${path}`
    const response = await fetch(url, {
      method,
      headers: { 'X-Vault-Token': this.custody.token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: timeout(),
    })
    if (allowNotFound && response.status === 404) return undefined
    if (!response.ok) throw new Error(`The vault answered ${response.status} to ${method} ${url}`)
    const text = await response.text()
    return text ? JSON.parse(text) : {}
  }
}

const timeout = () => AbortSignal.timeout(VAULT_TIMEOUT_MS)

/** The vault of the custody. The Azure SDK loads only for an Azure vault. */
export async function keyVaultOf(custody: VaultCustody): Promise<KeyVault> {
  return custody.type === 'azure' ? AzureKeyVault.create(custody) : new TransitKeyVault(custody)
}
