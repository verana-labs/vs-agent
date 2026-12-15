# VS Agent

Verifiable Service Agent is a web application that allows to create Verifiable Services.

## Configuration

Most configuration of VS Agent is done by environment variables. These variables might be set also in `.env` file in the form of KEY=VALUE (one per line).

### Environment variables

In this section we will divide them depending on how likely different users will need to take into consideration.

#### Basic settings

These variables are usually important for every deployment, since they define how VS Agent will be accessed from the outside world (User Agents, other Verifiable Services and your controller, who will be managing its Admin API and receiving events from it):

| Variable                   | Description                                                       | Default value           |
| -------------------------- | ----------------------------------------------------------------- | ----------------------- |
| PUBLIC_API_PORT            | Port where the public endpoints and inbound DIDComm are served    | 3001                    |
| ADMIN_API_PORT             | Administration API port, must differ from PUBLIC_API_PORT         | 3000                    |
| PUBLIC_API_BASE_URL        | Public base URL where the agent is reachable. **Required**        | none                    |
| AGENT_PUBLIC_DID_METHOD    | DID method for the agent's public DID: `webvh` or `web`           | webvh                   |
| EVENTS_WEBHOOK_URL         | URL the agent posts every event to. No event is delivered when unset | (none)               |
| EVENTS_WEBHOOK_API_KEY     | Secret sent as `Authorization: Bearer` with every event delivery  | (none)                  |
| DATA_INTEGRITY_CRYPTOSUITE | Data Integrity suite for VCDM 2.0 credentials and Linked VPs: `eddsa-jcs-2022`, `mldsa44-jcs-2024` or `mldsa65-jcs-2024`. ML-DSA mode is a demo deviation from [VSA-VTI-FLOW-FMT-1](https://github.com/verana-labs/verana-spec/blob/main/v4/vs-agent/spec.md#vsa-vti-flow-fmt-1), which mandates EdDSA. Use fresh wallets and DIDs when switching suites. | `eddsa-jcs-2022` |

VS Agent includes a public and an administration interface, each running in ports 3001 and 3000 respectively (which could be overriden by setting `PUBLIC_API_PORT` and `ADMIN_API_PORT` in case you are running the application locally and these ports are used by other apps).

In order to make your agent reachable by other VS agents and user agents like Hologram, you need to expose your `PUBLIC_API_PORT` to the internet and set `PUBLIC_API_BASE_URL` to the URL where it is publicly accessible. The agent derives its public DID location from that URL: the host, the port (`%3A`-encoded) and any path segments (colon-separated). For example, `https://myagent.com:3001` yields `did:web:myagent.com%3A3001`, and `https://example.com/dids/issuer` yields `did:webvh:<SCID>:example.com:dids:issuer`. For `did:webvh` (the default method), the `SCID` is calculated automatically. The URL must not contain userinfo, a query or a fragment.

> **Note**: You'll need HTTPS in order to fully support the did:web and did:webvh specifications.
>
> Peers connect to the agent through its public DID, no explicit invitation is needed ([VSA-PUB-DID](https://github.com/verana-labs/verana-spec/blob/main/v4/vs-agent/spec.md#vsa-pub-did-did-document-and-did-log)).
>
> When `PUBLIC_API_BASE_URL` contains a path, the DID document is served at `<base>/did.json` and `<base>/did.jsonl` instead of under `/.well-known`. This assumes the reverse proxy strips the base path before forwarding requests to the agent.
>
> The persisted DID wins across restarts: if `PUBLIC_API_BASE_URL` later derives a different location than the one the DID was created for, the agent refuses to start. Restore the previous URL, or deliberately reset the wallet to mint a new DID.

Besides these parameters, you are likely to use your VS Agent alongside a **controller** app that will be sending messages and also receiving events from it (such as new messages arrived, new connections, etc.). For that purpose, you'll need to set up an `EVENTS_WEBHOOK_URL` for your VS Agent to be able to send WebHooks to it. See the [Events API](https://github.com/verana-labs/verana-spec/blob/main/v4/vs-agent/spec.md#events-api) of the specification for the envelope and the event catalog.

#### Database access settings

These are variables that you are likely to use when going into production, since you don't want to use dummy credentials and also you'll probably want to use external components to improve horizontal scalability.

| Variable                | Description                                                                                                                                                                             | Default value            |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| AGENT_WALLET_ID         | ID for agent wallet                                                                                                                                                                     | test-vs-agent            |
| AGENT_WALLET_KEY        | Key for agent wallet                                                                                                                                                                    | test-vs-agent            |
| POSTGRES_HOST           | PosgreSQL database host                                                                                                                                                                 | None (use SQLite)        |
| POSTGRES_USER           | PosgreSQL database username                                                                                                                                                             | None                     |
| POSTGRES_PASSWORD       | PosgreSQL database password                                                                                                                                                             | None                     |
| POSTGRES_ADMIN_USER     | PosgreSQL database admin user                                                                                                                                                           | None                     |
| POSTGRES_ADMIN_PASSWORD | PosgreSQL database admin password                                                                                                                                                       | None                     |
| TAILS_DIRECTORY_PATH    | Directory where AnonCreds revocation tails files are stored and served from. Must be on durable storage that survives restarts, and on a shared volume when running multiple instances. | `<home>/.afj/data/tails` |

VS Agent supports two database backends:

- SQLite: suitable for demos and local testing
- Postgres: suitable for production environment

If you want to use SQLite, you won't need to care about any of these variables: VS Agent will create a local database using `AGENT_WALLET_ID` name and ciphering it using `AGENT_WALLET_KEY`. Usually it is safe to keep the default values, unless you'll want to set up multiple VS Agents in the same computer (in such case, just use different `AGENT_WALLET_ID` for each).

On the other hand, if you go to production, you'll likely want to use a PostgreSQL DB, which will be used as soon as you set `POSTGRES_HOST` environment variable. Make sure to:

- define AGENT_WALLET_ID and AGENT_WALLET_KEY, since the ID will be used as the name of the database that will be used to store VS Agent wallet
- define the other `POSTGRES_*` parameters, including the ones for administration in case VS Agent wallet's database is not yet created in your Postgres host. You might skip using these parameters if your DBA creates this database beforehand and gives permissions to `POSTGRES_USER`.

#### Debugging/development variables

Here is a couple of variables that you may want to take care in case of troubles or working in development environments.

| Variable        | Description                                                          | Default value |
| --------------- | -------------------------------------------------------------------- | ------------- |
| AGENT_LOG_LEVEL | Agent log level: trace, debug, info, warn, error or off              | warn          |
| ADMIN_API_LOG_LEVEL | Administration API log level, same values                        | info          |
| USE_CORS        | Enable Cross-Origin Resource Sharing for any origin, set it to `true` (only for development purposes). It applies to the public API only: the Admin API answers CORS for the origins of `ADMIN_API_CORS_ORIGINS` and for no other | false         |
| AGENT_UNSAFE_SKIP_OWN_AUTHORIZATION | DEMO ONLY, not in the spec. Set it to `true` to mint credential offers and presentation requests without an own active ISSUER or VERIFIER Participant. The check still runs and logs its failure. Use it only for demo services that wallets must refuse | false |
| ENABLE_PUBLIC_API_SWAGGER  | Enable Swagger documentation for public API (recommended only for development environments) | false |

#### Dashboard UI variables

The public listener serves a dashboard at `/`. It renders the service profile (name, logo, operator, trust information) from the agent's own DID document and linked presentations, so nothing about the service is configured here; these variables only adjust its chrome.

| Variable                    | Description                                                                                                                                                | Default value |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| UI_NETWORK_BADGE            | Text of the network badge in the header (e.g. `Testnet`). Its LED reflects the reachability of `VERANA_INDEXER_BASE_URL`. No badge when unset.           | none          |
| UI_SHOW_PLACEHOLDER_MESSAGE | Set it to `true` to show a banner presenting the page as the placeholder of a Verana business wallet (as the playground demos do).                       | false         |

The accreditations of the agent and the deep links into the Verana app are read from `VERANA_CHAIN_ID` and `VERANA_INDEXER_BASE_URL`; the footer shows the release version and the image variant (`VS_AGENT_BUILD`, set by the Docker image).

#### Advanced/specific use variables

These are variables that are updated only on specific use cases.

| Variable                               | Description                                                                                                                                                                                                                                      | Default value            |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| AGENT_WALLET_KEY_DERIVATION_METHOD     | Wallet key derivation method: ARGON2I_INT, ARGON2_MOD or RAW                                                                                                                                                                                     | ARGON2I_MOD              |
| MRTD_MASTER_LIST_CSCA_LOCATION              | **Enables the eMRTD verification module**. Location (URL or absolute path) of the CSCA Master List in **LDIF** format When set, VS Agent loads trust anchors at startup and activates ePassport verification capabilities.                       | none                     |
| AGENT_AUTO_UPDATE_STORAGE_ON_STARTUP   | Toggle automatic storage migration on startup. If true, the agent runs migrations and attempts to make a backup of the wallet on startup                                                                                                         | false                    |
| AGENT_BACKUP_BEFORE_STORAGE_UPDATE     | Toggle backup before storage update. If true, the agent creates a backup of the wallet using Askar's export before performing storage migrations                                                                                                 | false                    |
| OID4VC_CONFIG_FILE_LOCATION            | **Enables OpenID4VC**. Location of the OpenID4VC JSON configuration file: a local path, or an `https://` URL that the agent fetches once at startup, following no redirect. When set, the agent refuses to start when it cannot read or validate the file, serves the `/v2/openid4vc` Admin API scope and the public OpenID4VCI and OpenID4VP endpoints. When unset, every `/v2/openid4vc` path answers 404. See [OpenID4VC](#openid4vc).            | none                     |
| OID4VC_CREDENTIAL_OFFER_EXPIRATION_SECONDS | How long a credential offer stays redeemable, independently of the `ttlSeconds` of the credential: an integer between 60 and 7776000. The agent refuses to start on any other value. | 900 |
| OID4VC_PRESENTATION_REQUEST_EXPIRATION_SECONDS | How long a presentation request stays valid: an integer between 60 and 7776000. The agent reports it as `expiresAt`, and refuses to start on any other value. | 900 |
| VS_AGENT_PLUGINS                       | Comma-separated list of plugins to load at startup. Set by the Docker image in production, only override in development. See [Plugin system](#plugin-system) for available values.                                                               | `chat`                   |
| VS_AGENT_PLUGIN_PACKAGES               | Comma-separated names of the npm packages of external plugins to load at startup, after the built-in ones. The agent refuses to start when one of them cannot be loaded. See [External plugin packages](#external-plugin-packages). | none |
| VS_AGENT_PLUGIN_DIR                    | Directory the external plugin packages are installed in. It must be inside the directory tree of the agent (`/www` in the Docker image), so that the plugins use the agent's copies of their peer dependencies. | `apps/vs-agent/plugins` |

> **Note about Key derivation method**: By default, we use the strongest ARGON2I_MOD, but since this is the slowest one as well, depending on the security infrastructure you have, you might want to not derive the key at all (use RAW). However, in versions of VS Agent we are going to deprecate this setting, so we recommend to keep the default setting to make migration process easier.

> **Note about storage update and backup**: When migrating a wallet from SQLite to Postgres and restoring it in VS Agent with a new (sanitized) profile name, the agent may attempt to run a storage migration and create a backup of the Postgres wallet. Askar currently does not support exporting non‑SQLite wallets, so the default backup behaviour will cause a fatal error. To avoid this, set AGENT_AUTO_UPDATE_STORAGE_ON_STARTUP=false and/or AGENT_BACKUP_BEFORE_STORAGE_UPDATE=false in your environment. This disables the automatic update and backup features and allows the agent to start successfully with the migrated wallet.

#### Upgrading from 1.2.x

These variables were renamed. Until 3.0.0 the agent still reads the old name, copies it to the new one when the new one is unset, and warns at startup.

| Old name | New name |
| -------- | -------- |
| AGENT_PORT | PUBLIC_API_PORT |
| ADMIN_PORT | ADMIN_API_PORT |
| ADMIN_LOG_LEVEL | ADMIN_API_LOG_LEVEL |
| MASTER_LIST_CSCA_LOCATION | MRTD_MASTER_LIST_CSCA_LOCATION |

These variables are gone. The agent warns at startup when it still finds one: `AGENT_NAME`, `AGENT_LABEL`, `AGENT_ENDPOINT`, `AGENT_ENDPOINTS`, `AGENT_INVITATION_BASE_URL`, `AGENT_INVITATION_IMAGE_URL`, `REDIRECT_DEFAULT_URL_TO_INVITATION_URL`, `USER_PROFILE_AUTODISCLOSE` and `UI_WELCOME_MESSAGE`. The invitation `label` and `imageUrl` now come from the ECS-Service credential, and the DIDComm endpoint is always derived from `PUBLIC_API_BASE_URL`, so the deployment needs a public `https` host in front of the public port.

Both log levels are read as names now (`trace`, `debug`, `info`, `warn`, `error`, `off`). A numeric value, as earlier versions accepted, stops the agent at startup with the accepted values in the message.

### Verana network integration

These variables connect the agent to the Verana network (permission management, trust registry notifications).

| Variable                                   | Required    | Description                                                                                                                                                                                                                             |
| ------------------------------------------ | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `VERANA_RPC_ENDPOINT_URL`                  | REQUIRED    | Verana blockchain RPC endpoint URL.                                                                                                                                                                                                     |
| `VERANA_ACCOUNT_MNEMONIC`                  | REQUIRED    | BIP-39 mnemonic for the agent's Verana account. This account is the agent's `vs_operator`: it holds only the `VSOperatorAuthorization` records granted on the agent's own Participant entries. |
| `VERANA_CHAIN_ID`                          | OPTIONAL    | Chain ID (the chain client defaults to the network's chain ID if not set). Required for the VS-CONN-VS trust gate.                                                                                                                      |
| `VERANA_INDEXER_BASE_URL`                  | REQUIRED    | Verana indexer URL (e.g. `https://...`). Used to establish a WebSocket connection for subscribing to real-time ledger notifications related to the agent DID.                                                                           |
| `VERANA_INDEXER_DEFAULT_HANDLERS_OVERRIDE` | OPTIONAL    | Comma-separated indexer event types whose default handler is disabled (or `*` for all), so a backend behind the container can override them and react via the `vpr.notification` webhook event. The event is delivered either way. State-sync bookkeeping is never affected. |
| `VERANA_INDEXER_SUBSCRIPTION_SCOPE`        | OPTIONAL    | Scope of the indexer subscription and REST catch-up: `did` (default, only the agent's own DID) or `corporation` (all events for `VERANA_CORPORATION_ID`).                                                                               |
| `VERANA_CORPORATION_ID`                    | REQUIRED    | The VPR `Corporation.id` the agent belongs to. Also scopes the indexer subscription when `VERANA_INDEXER_SUBSCRIPTION_SCOPE` is `corporation`.                                                                                          |
| `AGENT_MODE`                               | OPTIONAL    | `standalone` (default) or `delegated`. Selects how the agent obtains its ECS credentials at startup.                                                                                                                                    |
| `AGENT_DELEGATED_PARENT_VS_DID`            | CONDITIONAL | DID of the parent Verifiable Service that issues the Service credential. The agent onboards as a HOLDER against the parent. Required when `AGENT_MODE` is `delegated`.                                                                   |
| `VERANA_GAS_ADJUSTMENT`                    | OPTIONAL    | Multiplier applied to the simulated gas of each transaction, the same idea as veranad's `--gas-adjustment`. Defaults to `1.5`. Raise it if a transaction reports `out of gas` although its simulation succeeded. |
| `VERANA_GAS_PRICE`                         | OPTIONAL    | Gas price of each transaction, the same idea as veranad's `--gas-prices`, for example `0.01uvna`. Defaults to `1uvna`. The fee of a transaction is its gas multiplied by this price. Set it near the minimum gas price of the network to make transactions cheaper. |
| `TRUSTED_ECS_ECOSYSTEM_DIDS`               | CONDITIONAL | Comma-separated DIDs of the ECS ecosystems the agent trusts for essential credential schemas (WL-ECS). Required when `AGENT_MODE` is `standalone`. In `delegated` mode it is optional, and it restricts the ecosystem of the parent's Service schema when set. |

> The agent maintains a persistent WebSocket connection to the indexer to receive updates about permissions, trust registries, and credential schemas. These events are used to keep the agent state in sync with the ledger.

##### VS-CONN-VS trust gate

Every vt-flow session is gated on trust resolution: the peer DID must resolve to a Verifiable Service whose trust chain reaches a production registry. A self-signed ECS credential is not enough.

As allowed by [VS-CONN-VS], a Validator still accepts a peer that is not a Verifiable Service yet when the request is an ECS Organization, Persona or Service issuance — otherwise no agent could ever onboard. The exemption is not granted on the peer's word: the request must be an onboarding request, the peer must own a `PENDING` Participant entry naming this agent as its validator, and the schema must be an ECS Organization, Persona or Service schema of an ecosystem listed in `TRUSTED_ECS_ECOSYSTEM_DIDS`. A direct issuance request never qualifies, as it names no Participant entry. An Applicant never exempts its Validator: the peer it contacts must always be a Verifiable Service.

A Validator accepts a direct issuance request only for a schema that is not archived and whose `holder_onboarding_mode` is `PERMISSIONLESS`, and only when it holds an active ISSUER Participant for that schema whose `vs_operator` is the agent account. It refuses any other direct issuance request with `vt-flow.invalid-schema-id`, and checks a request resent after a refusal again. The ECS Organization, Persona and Service schemas use `ISSUER_ONBOARDING_PROCESS`, so the agent never issues them to another party by direct issuance.

#### Admin API authentication

The Admin API is served on a single port (`ADMIN_API_PORT`). Each request is classified on the peer address of its TCP connection: a request from a network in `ADMIN_API_TRUSTED_NETWORKS` is served without authentication, every other request is external. Forwarding headers such as `X-Forwarded-For` are never read for this classification. In `internal` mode every external request is rejected with `403`. In `corporation` mode an external caller gets a bearer token by signing a challenge with its Verana account key (ADR-036) via `POST /v2/auth/challenge` and `POST /v2/auth/token`, and its account must be in `ADMIN_API_CORPORATION_ALLOWED_ACCOUNTS`. The signed payload is `vs-agent-admin-auth:<audience>:<nonce>`, where `audience` is the `ADMIN_API_PUBLIC_URL` that the challenge returns. In `internal` mode the two auth methods answer `403` to every caller, trusted networks included. The health probes (`GET /v2/agent/health/live` and `/v2/agent/health/ready`) are always served without authentication.

| Variable                                 | Required | Description                                                                                                                                          |
| ---------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ADMIN_API_AUTH_MODE`                    | OPTIONAL | Single value: `internal` (default, rejects every external request with `403`) or `corporation` (serves external callers after ADR-036 auth plus allowlist). |
| `ADMIN_API_TRUSTED_NETWORKS`             | OPTIONAL | Comma-separated CIDR blocks served without authentication, in both modes. Default `127.0.0.0/8,::1/128`. Keep the source address of every public reverse proxy or ingress OUT of these blocks, otherwise internet traffic is served unauthenticated. |
| `ADMIN_API_PUBLIC_URL`                   | CONDITIONAL | Public `https://` origin (no trailing path) where external callers reach the Admin API. Required when `ADMIN_API_AUTH_MODE` is `corporation`, must not be set otherwise. Published in the agent's DID Document as the `VsAgentAdminAPI` service. |
| `ADMIN_API_CORPORATION_ALLOWED_ACCOUNTS` | CONDITIONAL | Comma-separated allowlist of Verana account addresses accepted as external callers. Required non-empty when `ADMIN_API_AUTH_MODE` is `corporation`. It is the sole authorization mechanism for external callers. |
| `ADMIN_API_CORS_ORIGINS`                 | OPTIONAL | Comma-separated allowlist of browser origins (`https://` scheme + host + optional port, no trailing path; `http://` only for `localhost`, `127.0.0.1` and `[::1]`) that may call the Admin API cross-origin. The Admin API answers CORS for these origins only, independently of `USE_CORS`. With an empty list it allows no cross-origin call. A listed origin still needs a bearer token when it reaches the agent as an external request. A trusted-network request carries no token: a listed origin open in a browser inside `ADMIN_API_TRUSTED_NETWORKS` can call every Admin API method, and so can a script injected into that origin. In `internal` mode this is the only effect of the list, and the agent logs a warning at startup. |

> **Note:** This feature is currently under active development. The interface and behavior may change in future releases.

### Agent feature discovery

When connecting to other agents, VS-A tries to get information from them in order to know what capabilities they support and adapt the flow to it. For example, it can request for user's preferred language to send messages using their locale, or NFC reading capability, to ask users to tap NFC tags and read their content (or fall back to another method in case they don't support that). It asks again when a peer accepts one of its invitations on a connection it already has, since the peer may have gained capabilities since it first connected.

VS-A reads the features to ask for from the `discovery.json` file, located at `/www/apps/vs-agent/discovery.json` in the deployed container. If you want to customize the capabilities to look for, mount your own `discovery.json` at this path. A `discovery.json` in the working directory of the agent takes precedence, and without any the agent asks its peers nothing.

The controller receives each answer on the events webhook, as a `didcomm.discover-features.disclose-received` event: `connectionId`, `threadId` (the thread of the query) and `features`, each with its `featureType`, `id` and own properties (`roles` for a protocol, `value` for a capability, for example `mrtd.emrtd-read-support`). A disclosure is not a connection state change, so no `didcomm.connections.state-updated` is emitted for it.

### ECS credential claims

The agent composes the claims of its own ECS credentials from the variables below. Behaviour is
defined in [[VSA-VTI-CFG-ENV-ECS]](https://github.com/verana-labs/verana-spec/blob/main/v4/vs-agent/spec.md#vsa-vti-cfg-env-ecs-ecs-credential-claims).

| Variable | Claim |
| --- | --- |
| `ECS_CLAIMS_ORG_NAME` | `name` |
| `ECS_CLAIMS_ORG_LOGO_URI` | `logoUri` |
| `ECS_CLAIMS_ORG_REGISTRY_ID` | `registryId` |
| `ECS_CLAIMS_ORG_REGISTRY_URI` | `registryUri` |
| `ECS_CLAIMS_ORG_ADDRESS` | `address` |
| `ECS_CLAIMS_ORG_COUNTRY_CODE` | `countryCode` |
| `ECS_CLAIMS_ORG_LEGAL_JURISDICTION` | `legalJurisdiction` |
| `ECS_CLAIMS_ORG_ORGANIZATION_KIND` | `organizationKind` |
| `ECS_CLAIMS_ORG_LEI` | `lei` |
| `ECS_CLAIMS_PERSONA_NAME` | `name` |
| `ECS_CLAIMS_PERSONA_DESCRIPTION` | `description` |
| `ECS_CLAIMS_PERSONA_DESCRIPTION_FORMAT` | `descriptionFormat` |
| `ECS_CLAIMS_PERSONA_AVATAR_URI` | `avatarUri` |
| `ECS_CLAIMS_PERSONA_CONTROLLER_COUNTRY_CODE` | `controllerCountryCode` |
| `ECS_CLAIMS_PERSONA_CONTROLLER_JURISDICTION` | `controllerJurisdiction` |
| `ECS_CLAIMS_SERVICE_NAME` | `name` |
| `ECS_CLAIMS_SERVICE_TYPE` | `type` |
| `ECS_CLAIMS_SERVICE_DESCRIPTION` | `description` |
| `ECS_CLAIMS_SERVICE_DESCRIPTION_FORMAT` | `descriptionFormat` |
| `ECS_CLAIMS_SERVICE_LOGO_URI` | `logoUri` |
| `ECS_CLAIMS_SERVICE_MINIMUM_AGE_REQUIRED` | `minimumAgeRequired` |
| `ECS_CLAIMS_SERVICE_TERMS_AND_CONDITIONS_URI` | `termsAndConditionsUri` |
| `ECS_CLAIMS_SERVICE_PRIVACY_POLICY_URI` | `privacyPolicyUri` |

The agent serves placeholder resources at `/vt/default/logo.svg`, `/vt/default/terms.html` and
`/vt/default/privacy.html`, which an operator may point the `*_URI` variables at.

### OpenID4VC

`OID4VC_CONFIG_FILE_LOCATION` is the only switch. It locates a JSON file that declares the
issuer capability, the verifier capability, or both, per
[[VSA-VTI-CFG-ENV-OID]](https://github.com/verana-labs/verana-spec/blob/main/v4/vs-agent/spec.md#vsa-vti-cfg-env-oid-openid4vc).
Each capability carries its signing key, and the issuer also carries the wallet and key
attestation roots it trusts. The credential configurations and the verifier trust decision never come
from this file: the spec derives the credential types from the VPR and the trust decision from the
indexer. Neither is derived yet, see
[#711](https://github.com/verana-labs/vs-agent/issues/711).

The location is a local path or an `https://` URL. The agent reads it once at startup, follows
no redirect, refuses any other URL scheme, and refuses to start when it cannot read the file or
the file is invalid, an unknown key at any depth included. Mount it read-only, or serve it from a
URL that only the agent reaches, and manage it as a secret: it can hold a private key.

The scope is documented in the Swagger UI under the `v2/openid4vc` tag and in the
[operator documentation](../../packages/plugin-openid4vc/README.md), which also lists the
public endpoints and the trust decision.

### eMRTD (ePassport) verification

The **eMRTD verification module** allows VS Agent to verify the authenticity and integrity of electronic Machine Readable Travel Documents (ePassports). When enabled, the agent will load CSCA (Country Signing Certification Authority) trust anchors from a **Master List** and verify the `EF.SOD` digital signature and data group hashes (for example, `DG1`, `DG2`).

#### Master List format and location

- **Format:** The Master List **must be in LDIF** format (`.ldif`). Other formats are not supported.
- **Location:** Provide the location via `MRTD_MASTER_LIST_CSCA_LOCATION` using one of the following:
  - `https://...` — fetch over HTTPS on startup.
  - `file:///...` — local file through a file URL.
  - Absolute path — e.g., `/opt/icao/csca.ldif` inside the container/host.
- **Where to get it:** The official ICAO Master List can be downloaded from [https://pkddownloadsg.icao.int/](https://pkddownloadsg.icao.int/)

#### How it works

1. On startup, VS Agent checks the environment variable `MRTD_MASTER_LIST_CSCA_LOCATION`.
2. If present, the agent parses the Master List and loads the CSCA certificates as trust anchors.
3. During verification, the agent validates the `EF.SOD` signature against the DS certificate chain anchored in the CSCA and verifies the integrity of the referenced Data Groups by recomputing and comparing the digests.
4. Verification results are made available to the internal flows of VS Agent (exact endpoints and payloads depend on your integration).

> **Important:**

- The Master List must be a valid `.ldif` file containing CSCA certificates. Make sure the file is present inside the running container or host environment and readable by the process user.

- If MRTD_MASTER_LIST_CSCA_LOCATION is not set, the eMRTD Authenticity & Integrity Verification remains disabled and the agent only send EMrtd data parsed.

- For more information about authenticity & integrity verification, see: [credo-ts-didcomm-mrtd Authenticity & Integrity Verification](https://github.com/openwallet-foundation/credo-ts-didcomm-ext/blob/main/packages/mrtd/docs/mrtd-authenticity-integrity.md).

#### Enabling the module

Use the `vs-agent-mrtd` Docker image (it bundles `@verana-labs/vs-agent-plugin-mrtd`) and set the environment variable pointing to the Master List file:

```bash
# .env example
MRTD_MASTER_LIST_CSCA_LOCATION=/opt/vs-agent/icao/ML_ICAO_2025-07-10.ldif
MRTD_MASTER_LIST_CSCA_LOCATION=https://pkddownloadsg.icao.int/file?id=f6e328050fd481060e787569dd8e998c43f14230
```

## Plugin system

VS Agent uses an opt-in plugin architecture. Each plugin is an independent package that brings its own Credo modules, NestJS controllers, and event listeners. Plugins are loaded dynamically at startup based on the `VS_AGENT_PLUGINS` environment variable, so only the required dependencies are pulled into the process. A deployment adds plugins of its own with `VS_AGENT_PLUGIN_PACKAGES`, see [External plugin packages](#external-plugin-packages).

### Available plugins

| Plugin      | Package                             | Description                                                                                   |
| ----------- | ----------------------------------- | --------------------------------------------------------------------------------------------- |
| `chat`      | `@verana-labs/vs-agent-plugin-chat` | Chat protocols: text messages, media, reactions, receipts, calls, action menus, user profile. |
| `mrtd`      | `@verana-labs/vs-agent-plugin-mrtd` | eMRTD / ePassport verification. Requires the `vs-agent-mrtd` Docker image.                    |
| `openid4vc` | `@verana-labs/vs-agent-plugin-openid4vc` | OpenID4VCI issuer and OpenID4VP verifier. Always installed; enabled by `OID4VC_CONFIG_FILE_LOCATION`, not by `VS_AGENT_PLUGINS`. |

### Selecting plugins

Set `VS_AGENT_PLUGINS` to a comma-separated list of the plugins you want active:

```bash
# Default: chat
VS_AGENT_PLUGINS=chat

# No optional plugins
VS_AGENT_PLUGINS=

# All features
VS_AGENT_PLUGINS=chat,mrtd
```

> In production, `VS_AGENT_PLUGINS` is pre-configured by the Docker image, override it only in development environments. Any name outside `chat` and `mrtd`, whether unknown or not bundled in the current image, results in a startup warning and is skipped. That includes `openid4vc`, which is built in and enabled by `OID4VC_CONFIG_FILE_LOCATION`.

### Optional dependencies

`@verana-labs/vs-agent-plugin-chat` and `@verana-labs/vs-agent-plugin-mrtd` are declared as `optionalDependencies` in the Docker image. This makes it possible to build leaner images that only install the plugins you need:

```bash
# Install without mrtd plugin (no native binaries required)
pnpm install --no-optional
```

### External plugin packages

A plugin does not have to live in this repository. A deployment can add its own DIDComm protocols on top of the published image, without forking it: it installs the plugin as an npm package next to the agent and names it in `VS_AGENT_PLUGIN_PACKAGES`.

#### Writing a plugin package

The package exports a function named `createVsAgentPlugin`. The agent calls it once at startup with one object, the context, and expects a `VsAgentNestPlugin`, returned directly or through a promise. The context holds `env`, the environment of the process, so that the plugin reads its own variables. Later versions of the agent may add fields to the context and will not remove or rename one, so take from it the fields you need. Both types come from `@verana-labs/vs-agent-sdk`:

```ts
import type { VsAgentNestPlugin, VsAgentPluginContext } from '@verana-labs/vs-agent-sdk'

export function createVsAgentPlugin({ env }: VsAgentPluginContext): VsAgentNestPlugin {
  return {
    name: 'example',
    credoPlugin: { modules: { example: new ExampleModule({ mode: env.EXAMPLE_MODE }) } },
    controllers: [V2DidcommExampleController],
    didcommModules: [{ module: 'example', prefixes: ['https://example.org/example/'] }],
    registerEvents: (agent, logger) => exampleEvents(agent, logger),
  }
}
```

This is the same object the built-in plugins return (see [`packages/plugin-chat`](../../packages/plugin-chat)). External plugins are loaded after the built-in ones and take part in the agent in the same way: their Credo modules are registered on the agent, and their controllers are served by the Admin API and listed in its Swagger UI.

**The rules of the specification.** For the VS Agent specification an external plugin is an extension protocol module, and [[VSA-ADM-DC-EXT]](https://github.com/verana-labs/verana-spec/blob/main/v4/vs-agent/spec.md#vsa-adm-dc-ext-extension-protocol-modules) binds its controllers and its events:

- Its methods live under `/v2/didcomm/{module}`, where `{module}` is in kebab-case and is the name the plugin gives in `didcommModules`, which `GET /v2/didcomm/protocols` reports ([VSA-ADM-DC-EXT-1]).
- A method that sends a message is `POST /v2/didcomm/{module}/{action}`, with `connectionId` in the request body and the `id` of the sent message in the response ([VSA-ADM-DC-EXT-2]).
- A module that stores records exposes them as a paginated collection, and one record by its identifier ([VSA-ADM-DC-EXT-3]).
- Each inbound message is delivered as an event `didcomm.{module}.{message-type}-received`, whose `data` carries `connectionId` and `threadId` ([VSA-ADM-DC-EXT-4]).

**Names.** The `name` of the plugin, the keys of its Credo modules and the `module` names of its `didcommModules` must be its own. The agent refuses to start when one of them is taken by the agent itself (the Credo modules `askar`, `anoncreds`, `dids`, `jsonLd`, `didcomm`, `parentConnection` and `vtFlow`, and every path segment the agent serves under `/v2/didcomm`), by a built-in plugin (`chat`, `mrtd`, `openid4vc` and `vt-flow` are reserved names, loaded or not) or by another external plugin.

**Shared packages.** The package lists as `peerDependencies`, not as `dependencies`, everything it must share with the agent: `@credo-ts/core`, `@credo-ts/didcomm`, `@verana-labs/vs-agent-sdk`, `@nestjs/common`, `@nestjs/swagger`, `class-validator` and `class-transformer`. A Credo module or a Nest controller that runs on its own copy of one of these does not work, because the dependency injection container and the decorator metadata are kept per copy. The agent checks this at startup, before it runs any code of the package, and refuses to start when the plugin would use a copy of its own. It also compares the range the package gives for `@verana-labs/vs-agent-sdk` with the SDK it runs, and logs a warning when they do not match.

**Module format.** The package can be CommonJS or an ES module. The agent loads it with `require`, so an ES module must not use top-level `await`.

#### What a plugin can do

A plugin is not sandboxed. It runs in the process of the agent, with everything the agent has:

- the wallet and its keys, the mnemonic of the Verana account, and every variable of the environment;
- the Admin API, where its controllers sit behind the same guard as the others;
- the public API, where its `publicMiddleware` adds routes that **no authentication protects**;
- the handlers of the indexer events, which its `registerIndexerHandlers` can wrap.

Install a plugin only when you trust its package and the dependencies of that package as you trust the agent itself, and pin what you install (see below).

#### Installing it in the image

Keep a `package.json` and its `package-lock.json` for the plugin directory next to your Dockerfile. The lock file pins the plugin and every dependency of it, so that two builds of the same Dockerfile give the same image:

```json
{
  "name": "vs-agent-plugins",
  "private": true,
  "dependencies": {
    "@acme/vs-agent-plugin-example": "1.2.0"
  }
}
```

```bash
# Writes package-lock.json. Run it again when you change package.json, and commit both files.
npm install --package-lock-only --omit=dev --legacy-peer-deps
```

```dockerfile
FROM veranalabs/vs-agent:<version>

COPY package.json package-lock.json apps/vs-agent/plugins/
RUN cd apps/vs-agent/plugins && npm ci --omit=dev --legacy-peer-deps

ENV VS_AGENT_PLUGIN_PACKAGES=@acme/vs-agent-plugin-example
```

- The **plugin directory** is `apps/vs-agent/plugins` (`/www/apps/vs-agent/plugins` in the image), unless `VS_AGENT_PLUGIN_DIR` names another one. It has a `package.json` of its own, so that npm installs the plugin there and leaves the dependencies of the agent alone.
- **`npm ci`** installs what the lock file says and nothing else, and fails when `package.json` and the lock file disagree.
- **`--legacy-peer-deps`** tells npm to install the dependencies of the plugin and not its peer dependencies. Node then finds those higher up the directory tree, in the copies of the agent. This is why the plugin directory must be inside the tree of the agent. Give the flag to both commands.
- **`VS_AGENT_PLUGIN_PACKAGES`** takes several names separated by commas. They are loaded in the order given.

The agent refuses to start when a package named in `VS_AGENT_PLUGIN_PACKAGES` is not installed, would use its own copy of a shared package, fails while it loads, does not export `createVsAgentPlugin`, takes a name that is taken, or when that function throws. The reason is logged with the other configuration errors, in one line per package. With `ADMIN_API_LOG_LEVEL=debug` the agent also logs the whole error with its stack, which is where the author of a plugin finds the line that failed. A protocol the deployment asked for is never skipped silently.

To learn which of the plugin's protocols a peer supports, add them to the queries of `discovery.json` (see [Agent feature discovery](#agent-feature-discovery)).

---

## Deploy and run

vs-agent can be run both locally or containerized.

### Locally

vs-agent can be built and run on localhost by just setting the corresponding variables and executing:

```bash
pnpm build
pnpm dev
```

Upon a successful start, the following lines should be read in log:

```bash
VS Agent running in port xxxx. Admin interface at port yyyy
```

This means that VS-A is up and running!

### Using docker

First

The Dockerfile produces two images of different sizes depending on which plugins are included. Choose the one that matches your needs:

| Target | Image | Plugins included |
|--------|-------|-----------------|
| `vs-agent` | `2060io/vs-agent` | chat |
| `vs-agent-mrtd` | `2060io/vs-agent-mrtd` | chat + mrtd |

#### Building locally

The build context must be the **monorepo root**, not the `apps/vs-agent` directory:

```bash
# From the repository root
docker build --target vs-agent      -t vs-agent      -f apps/vs-agent/Dockerfile .
docker build --target vs-agent-mrtd -t vs-agent-mrtd -f apps/vs-agent/Dockerfile .
```

#### Running a container

Add the two OpenID4VC lines only when the agent issues or verifies over OpenID4VC.

```bash
docker run \
  -e PUBLIC_API_BASE_URL=https://myagent.example.com \
  -e EVENTS_WEBHOOK_URL=http://my-backend:5000/events \
  -e OID4VC_CONFIG_FILE_LOCATION=/run/config/openid4vc.json \
  -v "$PWD/openid4vc.json:/run/config/openid4vc.json:ro" \
  -p 3000:3000 -p 3001:3001 \
  vs-agent
```

#### Using Docker Compose

When building the image as part of a Compose setup, set `context` to the repository root and specify the `target`:

```yaml
services:
  vs-agent:
    build:
      context: ../.. # repository root
      dockerfile: ./apps/vs-agent/Dockerfile
      target: vs-agent                        # choose the appropriate target (vs-agent or vs-agent-mrtd)
    environment:
      - PUBLIC_API_BASE_URL=https://myagent.example.com
      - EVENTS_WEBHOOK_URL=http://my-backend:5000/events
    ports:
      - 3000:3000
      - 3001:3001
    volumes:
      - ./afj:/root/.afj
```

## API

The Administration API is the [Administration API](https://github.com/verana-labs/verana-spec/blob/main/v4/vs-agent/spec.md#administration-api) of the VS Agent specification. Swagger UI and the OpenAPI document are served at `/api` on `ADMIN_API_PORT`, to callers from `ADMIN_API_TRUSTED_NETWORKS` only. A controller written against 1.x finds what changed in [`docs/migration-1.x-to-2.0.md`](../../docs/migration-1.x-to-2.0.md).
