# Deploying Ask O11y

This directory holds the Kubernetes manifests, Helm examples, and optional
service manifests for a self-hosted Ask O11y stack.

- `deploy/k8s/` — kustomize stack: Redis, Neo4j, Graphiti, mcp-grafana, mcpo,
  and the configuration CronJob.
- `deploy/slack-bridge.yaml` — optional Slack bridge (Socket Mode).
- `deploy/helm/grafana-values-ask-o11y-ha.yaml` — example values for the
  upstream `grafana/grafana` chart, two replicas with Redis.
- `deploy/helm/redis.yaml` — standalone Redis for the Helm example.

## Architecture

```mermaid
flowchart LR
  browser[User browser] --> grafana
  subgraph ns[Kubernetes namespace]
    grafana["Grafana<br/>grafana-llm-app + consensys-asko11y-app"]
    redis[("Redis<br/>redis:6379")]
    mcpg["mcp-grafana<br/>:8000"]
    graphiti["Graphiti<br/>:8000"]
    neo4j[("Neo4j<br/>:7687")]
    mcpo["mcpo<br/>:8000"]
    cron["CronJob<br/>ask-o11y-configure"]
    slack["slack-bridge<br/>:8081 health"]
  end
  grafana --> redis
  grafana -->|MCP streamable HTTP| mcpg
  grafana -->|MCP streamable HTTP| graphiti
  graphiti --> neo4j
  grafana -->|OpenAPI| mcpo
  mcpo --> ext["External MCP servers<br/>fetch, time, sequential-thinking, web-search"]
  cron -->|Grafana API| grafana
  slack -->|Grafana API| grafana
  slack <-->|Socket Mode WebSocket, outbound| slackapi[Slack]
```

## Components

### Core stack (`deploy/k8s`)

| Object | Kind | Purpose | Image | Config | PVC | Secrets |
| --- | --- | --- | --- | --- | --- | --- |
| `redis` | Deployment, Service :6379 | Session and run state for the plugin | `redis:7-alpine` | args `--appendonly yes --dir /data` | `redis-data` (10Gi) | none |
| `neo4j` | Deployment, Service :7687 bolt, :7474 http | Graph database for Graphiti | `neo4j:5.26.0` | ConfigMap `neo4j-config` | `neo4j-data` (50Gi) | `neo4j-credentials` |
| `graphiti` | Deployment, Service :8000 | Temporal knowledge-graph MCP server | `ghcr.io/consensys/ask-o11y-plugin/graphiti:latest` | ConfigMaps `graphiti-config`, `graphiti-env` | none | `ask-o11y-llm`, `neo4j-credentials` |
| `mcp-grafana` | Deployment, Service :8000, :9090 metrics; internal healthz :8081 | External MCP server for Grafana datasources and dashboards | `grafana/mcp-grafana:2.4.0` | args, env `GRAFANA_URL` | none | `mcp-grafana` |
| `mcpo` | Deployment, Service :8000, NetworkPolicy `mcpo-ingress` | OpenAPI wrapper for stdio MCP servers | `ghcr.io/open-webui/mcpo:git-91e8f94` | ConfigMap `mcpo-config` | none | none |
| `network-policies` | NetworkPolicies `redis-ingress`, `graphiti-ingress`, `neo4j-ingress`, `mcp-grafana-ingress` | Ingress restrictions for the core stack | — | — | — | — |
| `ask-o11y-configure` | CronJob | Writes plugin settings for every Grafana org | `alpine:3.20` | ConfigMaps `ask-o11y-configure`, `ask-o11y-configure-script` | none | `mcp-grafana`, `ask-o11y-llm` |
| `redis-data` | PVC | Redis data | — | — | 10Gi RWO | — |
| `neo4j-data` | PVC | Neo4j data | — | — | 50Gi RWO | — |
| `slack-bridge` | Deployment, Service :8081 | Optional Slack @-mention bot | `ask-o11y-slack-bridge:0.1.0` in the manifest | ConfigMap `slack-bridge` | none | `slack-bridge-secrets` |

Objects in `deploy/k8s/` carry no namespace, except the optional
`deploy/k8s/observability.yaml`, which pins `metadata.namespace: monitoring`.
Set the target namespace at apply time (see
[Deploy raw manifests](#deploy-raw-manifests)).

### Optional companion images

Both companion images publish to the public GitHub Container Registry. Each
image has its own README and workflow.

| Image | Tag scheme | Purpose | README | Manifest / values |
| --- | --- | --- | --- | --- |
| `ghcr.io/consensys/ask-o11y-plugin/slack-bridge` | `main`, `sha-<short>`, `vX.Y.Z`, `X.Y`, `latest` on `v*` tags | Slack Socket Mode bridge | [`slack-bridge/README.md`](../slack-bridge/README.md) | `deploy/slack-bridge.yaml` |
| `ghcr.io/consensys/ask-o11y-plugin/graphiti` | `main`, `sha-<short>`, `vX.Y.Z`, `X.Y`, `latest` on `v*` tags | Graphiti MCP server | [`graphiti/README.md`](../graphiti/README.md) | `deploy/k8s/graphiti.yaml` |

`deploy/k8s/graphiti.yaml` uses the `:latest` tag with `imagePullPolicy: Always`,
so each pod start pulls the current image. Pin an immutable version tag for
reproducible deploys.

## Prerequisites

- Kubernetes cluster with `kubectl`. `kubectl apply -k` uses the built-in
  kustomize.
- Helm 3, optional. It is needed only for the Helm example.
- A default StorageClass for the PVCs: `redis-data` requests 10Gi, `neo4j-data`
  requests 50Gi. Both are `ReadWriteOnce`.
- An OpenAI-compatible LLM endpoint and an API key.
- Grafana reachable at `GRAFANA_URL`, with `grafana-llm-app` and
  `consensys-asko11y-app` installed.
- Grafana admin credentials for the configuration CronJob.
- Optional: a Slack app with a bot token and an app-level token (see
  [`slack-bridge/README.md`](../slack-bridge/README.md)).

## Secrets

Create the Secrets in the target namespace **before** the first apply. A bare
apply without them leaves pods in `CreateContainerConfigError`. Never put
secrets into a ConfigMap or a values file.

```bash
kubectl create secret generic ask-o11y-llm -n monitoring \
  --from-literal=LLM_API_KEY=sk-...

kubectl create secret generic neo4j-credentials -n monitoring \
  --from-literal=NEO4J_AUTH=neo4j/<password> \
  --from-literal=NEO4J_PASSWORD=<password>

kubectl create secret generic mcp-grafana -n monitoring \
  --from-literal=GRAFANA_USERNAME=admin \
  --from-literal=GRAFANA_PASSWORD=<password>
```

The optional Slack bridge secret is `slack-bridge-secrets` with keys
`SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, and `GRAFANA_TOKEN`. The exact
`kubectl create secret generic` command is in the header comment of
`deploy/slack-bridge.yaml`.

The Helm example reads provider keys from a Secret named
`ask-o11y-grafana-secrets` with key `LLM_API_KEY`.

## Configure

### Plugin settings: ConfigMap `ask-o11y-configure`

The CronJob reads this ConfigMap on every run. Edit the ConfigMap, then trigger
the job (see below) or wait for the next run.

| Key | Default | Meaning |
| --- | --- | --- |
| `GRAFANA_URL` | `http://grafana.monitoring.svc.cluster.local:3000` | Base URL of the Grafana that hosts the plugins |
| `LLM_BASE_URL` | `https://api.openai.com/v1` | OpenAI-compatible LLM endpoint |
| `LLM_MODEL_BASE` | `gpt-4o-mini` | Model for the `base` slot (fast, cheap) |
| `LLM_MODEL_LARGE` | `gpt-4o` | Model for the `large` slot (default) |
| `MCP_GRAFANA_URL` | `http://mcp-grafana:8000/mcp` | mcp-grafana MCP endpoint |
| `GRAPHITI_URL` | `http://graphiti:8000/mcp` | Graphiti MCP endpoint |
| `MCPO_URL` | `http://mcpo:8000` | mcpo base URL; the plugin appends `/fetch` and `/web-search` |
| `REDIS_URL` | `redis://redis:6379/0` | Redis URL for cache and session state |
| `APPROVAL_POLICY` | `approval-gated-writes` | `disabled`, `approval-gated-writes`, or `approval-gated-all` |
| `MAX_TOTAL_TOKENS` | `64000` | Maximum total tokens in one agent conversation |
| `USE_LOCAL_GRAFANA_URL` | `false` | Route plugin requests over the Grafana pod loopback |
| `LOCAL_GRAFANA_PORT` | `3000` | Grafana port used when `USE_LOCAL_GRAFANA_URL` is `true` |

Edit the ConfigMap with:

```bash
kubectl edit configmap ask-o11y-configure -n monitoring
```

The CronJob also reads `mcp-grafana` (`GRAFANA_USERNAME`, `GRAFANA_PASSWORD`)
and `ask-o11y-llm` (`LLM_API_KEY`) from Secrets.

### Graphiti: ConfigMaps `graphiti-config` and `graphiti-env`

`graphiti-config` holds `graphiti.yaml`. The config loader substitutes
`${VAR:default}` with a **single colon**. Do not write bash syntax
`${VAR:-default}`.

`graphiti.yaml` sets `server.host: "0.0.0.0"`. With that bind address the MCP
server's transport-security Host check is disabled, so no `allowed_hosts`
setting is needed. The `graphiti-ingress` NetworkPolicy limits callers to
Grafana pods.

`graphiti-env` holds the non-secret values that `graphiti.yaml` reads:

| Variable | Default in manifest | Meaning |
| --- | --- | --- |
| `LLM_BASE_URL` | `https://api.openai.com/v1` | OpenAI-compatible endpoint base URL, no trailing slash |
| `LLM_MODEL` | `gpt-4o` | Model id for graph extraction |
| `EMBEDDING_MODEL` | `text-embedding-3-large` | Embedding model id |
| `EMBEDDING_DIM` | `1024` | Vector dimension; it must match the Neo4j index |
| `GRAPHITI_GROUP_ID` | `main` | Default `group_id` partition |
| `NEO4J_URI` | `bolt://neo4j:7687` | Neo4j bolt URI |
| `NEO4J_USER` | `neo4j` | Neo4j user |
| `NEO4J_DATABASE` | `neo4j` | Neo4j database name |

`NEO4J_PASSWORD` comes from the `neo4j-credentials` Secret. `LLM_API_KEY`
comes from the `ask-o11y-llm` Secret.

To change `EMBEDDING_DIM`, you must re-index the graph. Clear the Neo4j data
and re-ingest, because existing vectors have the old dimension.

## Deploy raw manifests

Create the Secrets first (see [Secrets](#secrets)). Then apply the kustomize
stack. The manifests carry no namespace, so name the target namespace:

```bash
kubectl apply -k deploy/k8s -n monitoring
```

`-n monitoring` sets `metadata.namespace=monitoring` on every namespaced
resource. The namespace must already exist.

If you want the Slack bridge, apply its manifest after the core stack:

```bash
kubectl apply -f deploy/slack-bridge.yaml -n monitoring
```

Replace the `GRAFANA_URL` placeholder in the `slack-bridge` ConfigMap before
the apply.

### Helm example

`deploy/helm/grafana-values-ask-o11y-ha.yaml` deploys Grafana HA (two
replicas) with the upstream `grafana/grafana` chart. `deploy/helm/redis.yaml`
deploys a standalone Redis named `ask-o11y-redis` with PVC
`ask-o11y-redis-data` (1Gi). Validate the values file with:

```bash
helm repo add grafana https://grafana.github.io/helm-charts
helm template ask-o11y grafana/grafana -f deploy/helm/grafana-values-ask-o11y-ha.yaml
```

## Trigger and verify the configuration

The CronJob `ask-o11y-configure` runs every 6 hours (`schedule: "0 */6 * * *"`).
`suspend: false` is the default. It uses `concurrencyPolicy: Forbid`,
`backoffLimit: 2`, and keeps three successful and three failed jobs.

Run it by hand and read the log:

```bash
kubectl create job --from=cronjob/ask-o11y-configure ask-o11y-configure-manual -n monitoring
kubectl logs job/ask-o11y-configure-manual -n monitoring
```

The script lists all orgs from `/api/orgs`. It loops every org and POSTs the
settings for `grafana-llm-app` and `consensys-asko11y-app` with the
`x-grafana-org-id` header. Each run writes the same values again, so a repeat
run converges to the same settings. A non-200 response exits the job with an
error.

Each run overwrites the plugin settings with the ConfigMap values. Set
`suspend: true` in `deploy/k8s/grafana-config-cronjob.yaml` if you manage the
settings in the Grafana UI.

Verify the result:

1. In Grafana, open **Administration → Plugins**. Check **Ask O11y** and
   **Grafana LLM**. Confirm the models and endpoint.
2. Confirm the MCP servers `grafana`, `graphiti`, `fetch`, and `web-search`
   appear in the Ask O11y plugin settings.
3. Check the pods and PVCs:

```bash
kubectl get pods,pvc -n monitoring
kubectl get cronjob ask-o11y-configure -n monitoring
```

4. Check the service health endpoints:

```bash
kubectl port-forward -n monitoring svc/graphiti 8000:8000        # GET /health
kubectl port-forward -n monitoring deploy/mcp-grafana 8081:8081  # GET /healthz (internal health port)
```

## Data services

### Graphiti and Neo4j

- `graphiti` and `neo4j` each run one replica. The Neo4j PVC `neo4j-data` is
  `ReadWriteOnce`, so the Deployment uses the `Recreate` strategy.
- The plugin rewrites `group_id` to `org_<orgID>` per Grafana org
  (`pkg/mcp/selection.go`). Each org's memory is a separate graph partition.
- The `GRAPHITI_GROUP_ID` value in `graphiti-env` is the default partition. The
  plugin overrides it per org.
- Neo4j data lives in the `neo4j-data` PVC. Back up the volume, or use
  `neo4j-admin` from inside the pod, before you upgrade. Losing the volume
  loses the graph and all memory episodes.
- The readiness and liveness probes hit `GET /health`. Without them a wedged
  event loop stays `Running` forever.
- Resources: Neo4j requests 500m CPU / 1Gi memory, limits 1 CPU / 2Gi.
  Graphiti requests 250m CPU / 512Mi memory, limits 2 CPU / 2Gi. Raise the
  limits for a large graph or a busy org.

### Redis

- `redis` runs one replica with `Recreate` strategy and a `redis-data` PVC
  (10Gi).
- Redis uses AOF persistence: `--appendonly yes --dir /data`. State survives a
  pod restart.
- The plugin uses the URL in `REDIS_URL` from the `ask-o11y-configure`
  ConfigMap. The Helm example uses `redis://ask-o11y-redis:6379/0` from the
  `deploy/helm/redis.yaml` Service `ask-o11y-redis`.
- Redis backs chat sessions, active runs, share links, share rate limits, and
  approval coordination across Grafana replicas. Redis is required for
  workflows.

## mcp-grafana (external MCP)

`deploy/k8s/mcp-grafana.yaml` runs `grafana/mcp-grafana:2.4.0` in
streamable-HTTP mode:

| Flag | Value |
| --- | --- |
| `-t` | `streamable-http` |
| `--enabled-tools` | `datasource,prometheus,loki,pyroscope,alerting,dashboard,navigation,cloudwatch,folder,tempo` |
| `--allowed-hosts` | `mcp-grafana:8000` |
| `--address` | `:8000` (upstream default binds localhost, unreachable from the Service) |
| `--healthz-address` | `:8081` (internal health port) |
| `--usage-stats` | `disabled` |
| `--metrics` / `--metrics-address` | enabled, `:9090` |

- Set `GRAFANA_URL` to the Grafana Service DNS name in your namespace. The
  manifest uses `http://grafana.monitoring.svc.cluster.local:3000`.
- Credentials come from the `mcp-grafana` Secret (`GRAFANA_USERNAME`,
  `GRAFANA_PASSWORD`).
- Health: `GET /healthz` on internal port 8081. Metrics: `GET /metrics` on
  port 9090. The Service exposes ports `http` (8000) and `metrics` (9090).
- To customize the tool groups, edit `--enabled-tools`.
- The MCP endpoint is `http://mcp-grafana:8000/mcp` (see `MCP_GRAFANA_URL`).

## mcpo

`deploy/k8s/mcpo.yaml` wraps stdio MCP servers as OpenAPI endpoints under
`http://mcpo:8000`.

- `mcpo-config` lists the servers:

| Server | Command | Endpoint |
| --- | --- | --- |
| `fetch` | `uvx mcp-server-fetch` | `http://mcpo:8000/fetch` |
| `time` | `uvx mcp-server-time --local-timezone=UTC` | `http://mcpo:8000/time` |
| `sequential-thinking` | `npx -y @modelcontextprotocol/server-sequential-thinking` | `http://mcpo:8000/sequential-thinking` |
| `web-search` | `uvx duckduckgo-mcp-server` | `http://mcpo:8000/web-search` |

- To add a server, edit the `mcpo-config` ConfigMap. Then restart the
  Deployment:

```bash
kubectl edit configmap mcpo-config -n monitoring
kubectl rollout restart deployment/mcpo -n monitoring
```

- An init container named `patch-mcpo-embedded-resource` copies the venv
  package into an emptyDir and applies the upstream embedded-resource patch.
  The main container mounts that patched directory. Remove the init container
  after the image includes the fix.
- The NetworkPolicy `mcpo-ingress` allows ingress on port 8000 only from pods
  with the label `app.kubernetes.io/name: grafana`. Adjust the selector to the
  labels of your Grafana pods. Without the label, Grafana cannot reach mcpo.
- Set the mcpo base URL in `MCPO_URL`. The plugin appends `/fetch` and
  `/web-search`.

## Slack bridge

`deploy/slack-bridge.yaml` deploys the optional Slack bridge. It uses Slack
Socket Mode: the process dials out to Slack and needs no Ingress, no public
Service, and no TLS. The Service on port 8081 exists only for the probes
(`GET /healthz`, `GET /readyz`).

- See [`slack-bridge/README.md`](../slack-bridge/README.md) for app creation,
  tokens, and service-account setup.
- Manifest: `deploy/slack-bridge.yaml` (Deployment, Service, ConfigMap).
- Secret: `slack-bridge-secrets` with `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`,
  `GRAFANA_TOKEN`.
- One replica only. The run registry and cancel map live in process memory. A
  second replica would accept a cancel for a run it does not own.
- Image: `ghcr.io/consensys/ask-o11y-plugin/slack-bridge`, public package.
  Tags: `main`, `sha-<short>`, `vX.Y.Z`, `X.Y`, and `latest` on `v*` tags. The
  manifest uses `ask-o11y-slack-bridge:0.1.0`; replace it with the published
  GHCR image.

## Observability

`deploy/k8s/observability.yaml` holds two optional Prometheus Operator
ServiceMonitors. It is **not** part of `kustomization.yaml`. Apply it
separately after you adjust the namespace, the labels, and the Prometheus
Operator labels.

| ServiceMonitor | Endpoint | Auth |
| --- | --- | --- |
| `ask-o11y-metrics` | Grafana `/api/plugins/consensys-asko11y-app/metrics` (Grafana core endpoint, not the plugin's own `/metrics`) | Basic auth from Secret `mcp-grafana` (`GRAFANA_USERNAME`, `GRAFANA_PASSWORD`) |
| `mcp-grafana` | `http://mcp-grafana:9090/metrics` on port `metrics` (9090) | none |

- The Prometheus Operator CRDs must be installed.
- Adjust `selector.matchLabels` and `namespaceSelector.matchNames` to your
  Grafana and mcp-grafana Services and namespace.
- The `mcp-grafana` endpoint serves `/metrics` on port `metrics` (9090),
  unauthenticated.
- The `ask-o11y-metrics` endpoint needs a Grafana user that can access the
  plugin.
- Apply it with:

```bash
kubectl apply -f deploy/k8s/observability.yaml
```

## Image build and publish

Two workflows build and publish the companion images:

- `.github/workflows/slack-bridge-image.yml` builds `slack-bridge/`.
- `.github/workflows/graphiti-image.yml` builds `graphiti/`.

Both workflows:

- Trigger on push to `main`, on `v*` tags, on pull requests (build check only,
  no push), and on `workflow_dispatch`.
- Build `linux/amd64` on `ubuntu-latest` and `linux/arm64` on `ubuntu-24.04-arm`.
  Each platform builds on its own native runner. No QEMU emulation.
- Push each arch under a `build-<arch>` tag. A `merge` job creates one
  multi-arch manifest and verifies that both platforms are present.
- Tag the image with the branch name, `sha-<short>`, `vX.Y.Z`, `X.Y` from a
  `vX.Y.Z` tag, and `latest` on `v*` tags only.

A new package is private by default, whatever the repository visibility is.
Make it public once after the first push with the GitHub API. Use the package
name for each image:

```bash
# Slack bridge
gh api -X PATCH /orgs/Consensys/packages/container/ask-o11y-plugin%2Fslack-bridge \
  -f visibility=public

# Graphiti
gh api -X PATCH /orgs/Consensys/packages/container/ask-o11y-plugin%2Fgraphiti \
  -f visibility=public
```

A public package pulls without a login.

## Upgrades and rollback

- Pin image tags in the manifests. Do not leave `:latest` on a production
  cluster.
- Change an image with `kubectl set image`:

```bash
kubectl set image deployment/graphiti -n monitoring \
  graphiti=ghcr.io/consensys/ask-o11y-plugin/graphiti:vX.Y.Z
kubectl set image deployment/mcp-grafana -n monitoring \
  mcp-grafana=grafana/mcp-grafana:<version>
```

- Or edit the manifest and run `kubectl apply -k deploy/k8s -n monitoring`.
- Plugin settings are not part of the image. Update the
  `ask-o11y-configure` ConfigMap, then trigger the CronJob again. A new plugin
  build is a Grafana plugin upgrade; update Grafana, then run the CronJob.
- Roll back a Deployment with:

```bash
kubectl rollout undo deployment/<name> -n monitoring
kubectl rollout status deployment/<name> -n monitoring
```

## Security

- Redis, Neo4j, Graphiti, and the Slack bridge run as non-root (uids 999,
  7474, 1000, and 65532). They drop all capabilities, set
  `allowPrivilegeEscalation: false`, and use `readOnlyRootFilesystem: true`.
- The mcpo containers drop all capabilities, set
  `allowPrivilegeEscalation: false`, and use `readOnlyRootFilesystem: true`,
  but run as root (the image default) because mcpo installs MCP servers at
  connection time.
- The CronJob `configure` container runs as root because it runs `apk add`.
  It sets no `runAsNonRoot`.
- The root containers (mcpo and the `configure` CronJob container) are
  constrained by `ClusterIP` only Services and NetworkPolicies. The `configure`
  CronJob sets `allowPrivilegeEscalation: false` and
  `automountServiceAccountToken: false`; its container runs as root because it
  runs `apk add`.
- All pods set `automountServiceAccountToken: false` (no service account token
  is mounted).
- Services are `ClusterIP` only. No Ingress is in the manifests. Terminate TLS
  at your Ingress or load balancer when you expose Grafana.
- All credentials live in Secrets. Do not write secrets into ConfigMaps or
  values files.
- `deploy/k8s/network-policies.yaml` defines ingress policies: Redis 6379 and
  Graphiti 8000 only from Grafana pods; Neo4j 7687 only from Graphiti pods
  (HTTP 7474 is blocked); mcp-grafana 8000 from Grafana, 9090 from the
  `monitoring` namespace, and 8081 from any pod.
- A CNI that enforces NetworkPolicy is required. Adjust the
  `app.kubernetes.io/name: grafana` selector to your Grafana pod labels.
- mcp-grafana sets no `--server-auth-token`; it relies on the `ClusterIP`
  Service and NetworkPolicy.
- The `mcpo-ingress` NetworkPolicy limits ingress to Grafana pods on port 8000.
- The Slack bridge dials out to Slack. Expose no public port for it.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Pod `CreateContainerConfigError` | A missing Secret or ConfigMap env | Create the three Secrets first. Check the error: `kubectl describe pod <pod> -n monitoring`. |
| Graphiti answers 400 on requests | Bad MCP request or config | Graphiti binds `0.0.0.0` (`graphiti-config`), which disables the Host check. Check the request body and the `graphiti.yaml` settings. The CronJob sends `Host: localhost:8000`. |
| Neo4j login fails after a password change | The PVC keeps the old password | Delete the `neo4j-data` PVC, or reset the password with `cypher-shell` in the pod. |
| CronJob pod fails with HTTP 401 or 403 | Bad Grafana admin credentials | Check `GRAFANA_USERNAME` and `GRAFANA_PASSWORD` in the `mcp-grafana` Secret. |
| mcpo returns 502 or tools fail | A server failed to install, or Grafana cannot reach mcpo | Read the mcpo log. Check `app.kubernetes.io/name: grafana` on the Grafana pods. |
| Graphiti probe fails after a hang | A wedged event loop | Restart the pod. Check the log for a blocked tool call. |
| `ImagePullBackOff` | Wrong tag or private package | Check the tag. Confirm the GHCR package is public. |
| PVC stays `Pending` | No StorageClass or no volume | Check `kubectl get storageclass` and `kubectl describe pvc -n monitoring`. |
| Plugin settings change back after 6 hours | The CronJob overwrites them | Set `suspend: true` in `deploy/k8s/grafana-config-cronjob.yaml`, or move your values into the `ask-o11y-configure` ConfigMap. |
