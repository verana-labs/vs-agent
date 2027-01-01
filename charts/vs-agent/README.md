# VS Agent Helm Chart

This Helm chart deploys **VS Agent** application with a StatefulSet, supporting private and public ingress, persistent storage, and configurable environment variables. It is designed to be flexible, supporting an optional PostgreSQL sidecar.

## Features

* Deploys VS-Agent with configurable replicas
* Publishes the public interface through an ingress with a TLS certificate via cert-manager, or a Gateway API route
* Persistent storage using PersistentVolumeClaim with customizable storage class and size
* Configurable tenancy, key custody and store
* SQLite on the volume for one replica, or PostgreSQL (a sidecar for development, or an external server)
* Secrets read from pre-existing Kubernetes Secrets

## Kubernetes Resources

* **Service:** Exposes two TCP ports: the public interface (`didcomm`) and the internal health listener (`admin`).
* **Public route:** an Ingress (ingress-nginx) or an HTTPRoute (Gateway API), picked with `ingress.type`
* **PersistentVolumeClaim:** Provides persistent storage for agent data.
* **StatefulSet:** Runs the VS-Agent container(s) with configurable replicas.

## Configuration

### General

| Parameter                      | Description                                 | Default       |
| ------------------------------ | ------------------------------------------- | ------------- |
| `name`                         | Application name                            | `vs-agent`    |
| `replicas`                     | Number of agent pods                        | `1`           |
| `enableServiceLinks`           | Inject the `<SERVICE>_PORT` variables of the namespace Services into the pod. Keep it `false` when a Service is named `agent`: Kubernetes then sets `AGENT_PORT`, the agent reads it as its port and does not start | `false`       |
| `domain`                       | Domain for ingress hosts                    | `example.com` |

### Ports

| Parameter     | Description                              | Default |
| ------------- | ---------------------------------------- | ------- |
| `adminPort`   | `ADMIN_API_PORT`: the internal health listener. The probes read `/v5/health/live` and `/v5/health/ready` on it | `3000`  |
| `didcommPort` | `PUBLIC_API_PORT`: the public interface. The `Host` header of each request selects the tenant | `3001`  |

`/v5/health/live` answers `200` as soon as the listener accepts, before the agent opens its store, so a replica
that waits for another one to end its start is not restarted. `/v5/health/ready` answers `503` until the agent
serves its public interface and, on the replica that holds the subscriptions to the indexer, has read the changes
that it missed.

### Installation

| Parameter      | Description | Default  |
| -------------- | ----------- | -------- |
| `tenancy`      | `TENANCY`: `single` or `multi` | `single` |
| `tenantDomain` | `TENANT_DOMAIN`: required with `multi`. A tenant prepared with a name gets the host `<name>.<tenantDomain>` | `""` |

### Registry

| Parameter              | Description | Default |
| ---------------------- | ----------- | ------- |
| `indexer.urls`         | `VPR_INDEXER_URLS`: the indexers of the registry, in order of preference. Required: the chart stops the render without one | `[]` |
| `indexer.ecsWhitelist` | `VPR_ECS_WHITELIST`: the Ecosystems whose ECS credential schemas the agent accepts, each as `{ id, listed }`. The chart passes the list as JSON | `[]` |

The public route serves `ingress.host` only. A `multi` installation needs a route for each host of its tenants,
which this chart does not publish yet.

### Key custody

The agent encrypts its key store with one key. Give exactly one of the two sources. The chart stops the render
when both are set, when `tenancy` is `single` and neither is set, and when `tenancy` is `multi` without
`keyVault.url` or without `tenantDomain`. The default values set no key, so they do not render.

| Parameter                         | Description | Default |
| --------------------------------- | ----------- | ------- |
| `keyEncryptionKey.existingSecret` | Secret that holds `KEY_ENCRYPTION_KEY`, 32 bytes in base64 (`openssl rand -base64 32`). With `single` only | `""` |
| `keyEncryptionKey.secretKey`      | Key name in that Secret | `KEY_ENCRYPTION_KEY` |
| `keyVault.url`                    | `KEY_VAULT_URL`: `https://<vault>.vault.azure.net/keys/<name>`, or `https://<host>/v1/<mount>/keys/<name>` for an OpenBao or Vault transit engine. Required with `multi` | `""` |
| `keyVault.type`                   | `KEY_VAULT_TYPE`: `azure` or `transit`. Required with `keyVault.url` | `""` |
| `keyVault.tokenSecret`            | `transit` only: Secret that holds `VAULT_TOKEN` | `""` |
| `keyVault.tokenSecretKey`         | Key name in that Secret | `VAULT_TOKEN` |

The store records which key it was set up with. A start with another key, or another vault key, stops with an
error. Keep a copy of `KEY_ENCRYPTION_KEY`, or of the vault key, with the backups of the store: without it the
key store cannot be read.

- **Azure Key Vault.** The agent signs in with `DefaultAzureCredential`. In production use a managed identity or
  a workload identity, and set `AZURE_TOKEN_CREDENTIALS=prod` in `extraEnv` so that only those credentials are
  tried. The identity needs the `get`, `create`, `wrapKey` and `unwrapKey` key permissions.
- **OpenBao or Vault transit.** Create the key beforehand. Give a short-lived token, renewed outside the agent,
  with a policy limited to that key: `read` on `<mount>/keys/<name>`, and `update` on `<mount>/encrypt/<name>` and
  `<mount>/decrypt/<name>`.

### Secrets Management

This chart does not create Kubernetes Secrets. Create them before the install (by hand, with External Secrets
Operator, Sealed Secrets, etc.) and name them in `keyEncryptionKey.existingSecret`, `keyVault.tokenSecret` and
`database.existingSecret`. Other variables, such as the Azure credentials, go in `extraEnv`, with
`valueFrom.secretKeyRef` for a secret value:

```yaml
extraEnv:
  - name: AZURE_TOKEN_CREDENTIALS
    value: prod
  - name: AZURE_CLIENT_ID
    value: 00000000-0000-0000-0000-000000000000
```

---

### Database Configuration

Without `database.host` and without the sidecar, the agent keeps its store in SQLite on the volume. SQLite
serves one replica only: the chart stops the render when `replicas` is more than 1 without `database.host`.

| Parameter                  | Description                                                                 | Default              |
| -------------------------- | --------------------------------------------------------------------------- | -------------------- |
| `database.host`            | `POSTGRES_HOST` of an external PostgreSQL, as `host` or `host:port`         | `""`                 |
| `database.enabled`         | Run a PostgreSQL sidecar in the pod, for development. The agent then uses `localhost:5432` | `false` |
| `database.existingSecret`  | Name of a pre-existing Secret containing the PostgreSQL password            | `""`                 |
| `database.user`            | PostgreSQL username (plain value)                                           | `""`                 |
| `database.secretPwdKey`    | Key name for the password inside `database.existingSecret`                  | `POSTGRES_PASSWORD`  |
| `database.storage.size`    | Size of the persistent volume for PostgreSQL                                | `1Gi`                |
| `database.storage.storageClassName` | Storage class for the PostgreSQL persistent volume                 | `csi-cinder-classic` |

The user must be allowed to create databases: the agent creates `vs-agent` and `vs-agent-keys` at its first
start. The agent uses TLS when the server offers it, else plain text, and does not check the certificate of
the server.

### Persistent Storage

| Parameter                  | Description                                      | Default                          |
| -------------------------- | ------------------------------------------------ | -------------------------------- |
| `storage.size`             | Size of the persistent volume for the agent      | `1Gi`                           |
| `storage.storageClassName` | Storage class for the persistent volume          | `csi-cinder-high-speed`         |

### Ingress

| Parameter                      | Description                                 | Default       |
| ------------------------------ | ------------------------------------------- | ------------- |
| `ingress.host`                 | Host of the public route                    | `<name>.<global.domain>` |
| `ingress.public.enableCors`    | Enable CORS for public ingress              | `true`        |
| `ingress.clusterIssuer`        | cert-manager ClusterIssuer of the ingress   | `letsencrypt-prod` |
| `ingress.type`                 | `ingress` for ingress-nginx, `gateway` for an HTTPRoute | `ingress` |
| `ingress.gateway.name`         | Gateway that accepts the route (type `gateway`) | `""`      |
| `ingress.gateway.namespace`    | Namespace of the Gateway, when it is another one | `""`     |
| `ingress.gateway.sectionName`  | HTTPS listener of the Gateway; empty attaches the route to every one | `""`   |

With type `gateway` the Gateway listener terminates TLS and holds the certificate, so `ingress.tlsSecret`, `ingress.clusterIssuer` and the CORS annotation take no part. Leave `ingress.gateway.sectionName` empty only when the Gateway has a single HTTPS listener: a `parentRef` without it attaches the route to every listener, so a plain HTTP one would serve the agent with no redirect.

The DIDComm endpoint is `wss://`: the Gateway must allow WebSocket upgrades on this listener and must not close idle connections too soon.

### Extra Environment Variables

Add additional environment variables to the agent container with `extraEnv`:

```yaml
extraEnv:
  - name: CUSTOM_ENV_VAR
    value: custom-value
```

---

### Resources (New)

Configurable CPU/Memory requests and limits for the VS-Agent container and, if enabled, for PostgreSQL. Defaults are conservative and can be adjusted after observing real usage.

#### VS-Agent container

| Parameter                   | Description                    | Default |
| --------------------------- | ------------------------------ | ------- |
| `resources.requests.cpu`    | Minimum reserved CPU           | `100m`  |
| `resources.requests.memory` | Minimum reserved memory        | `256Mi` |
| `resources.limits.cpu`      | Maximum allowed CPU            | `500m`  |
| `resources.limits.memory`   | Maximum allowed memory         | `512Mi` |

#### PostgreSQL (optional)

> Applies only when `database.enabled: true`.

| Parameter                                  | Description              | Default |
| ------------------------------------------ | ------------------------ | ------- |
| `database.resources.requests.cpu`          | Minimum reserved CPU     | `150m`  |
| `database.resources.requests.memory`       | Minimum reserved memory  | `256Mi` |
| `database.resources.limits.cpu`            | Maximum allowed CPU      | `400m`  |
| `database.resources.limits.memory`         | Maximum allowed memory   | `512Mi` |

#### Quick Helm overrides

```bash
helm upgrade --install vs-agent ./vs-agent-chart \
  -n your-namespace \
  --set resources.requests.cpu=100m \
  --set resources.requests.memory=256Mi \
  --set resources.limits.cpu=500m \
  --set resources.limits.memory=512Mi
```

## Usage

1. Update values in your `values.yaml` file as needed. Give at least `keyEncryptionKey.existingSecret` or
   `keyVault.url`: the chart does not render without a key for the key store.
2. Install or upgrade the chart using Helm:

```bash
helm upgrade --install vs-agent ./vs-agent-chart -n your-namespace -f values.yaml
```

3. Monitor pods and ingress resources to ensure deployment success.

4. To uninstall and remove the deployment:

```bash
helm uninstall vs-agent -n your-namespace
```

This will delete all resources created by the chart in the specified namespace.