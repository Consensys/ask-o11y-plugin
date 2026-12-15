# Ask O11y Graphiti MCP server

## Overview

A Graphiti knowledge-graph MCP server, built from source on
`python:3.11-slim-bookworm`. It speaks MCP over streamable HTTP on port `8000`
and stores its graph in Neo4j (or FalkorDB). The Ask O11y plugin uses it for
long-term memory.

The image runs as uid/gid `1000`, never as root. It mounts no state: the graph
lives in the database, and the server reads its configuration from a YAML file
named by `CONFIG_PATH` or `--config`.

## Build

From the repository root:

```bash
docker build -t ask-o11y-graphiti:latest ./graphiti
```

Three build arguments control the pinned upstream sources:

| Argument | Default | Meaning |
| --- | --- | --- |
| `GRAPHITI_CORE_VERSION` | `0.31.2` | `graphiti-core[falkordb]` version pinned in `pyproject.toml` |
| `MCP_SERVER_REF` | `mcp-v1.1.3` | git ref (tag) of `getzep/graphiti` for `mcp_server/` |
| `UV_VERSION` | `0.9.5` | `ghcr.io/astral-sh/uv` image tag; `/uv` and `/uvx` are copied in from that stage |

The image installs only the base `openai` provider path. It drops the
`providers` and `azure` extras (Anthropic, Groq, VoyageAI, Google GenAI,
PyTorch), which keeps the image near ~200MB instead of ~6.4GB. It also caps
`openai<3` because `graphiti-core` 0.31.x imports `httpx` without declaring it,
and `openai` 3.x replaces `httpx` with `httpx2`.

## Published image

CI builds this image and publishes it to the GitHub Container Registry on every
push to `main`, and on every `v*` tag:

```
ghcr.io/consensys/ask-o11y-plugin/graphiti
```

| Tag | Source |
| --- | --- |
| `main` | branch name |
| `sha-<short>` | commit |
| `vX.Y.Z`, `X.Y` | tag `vX.Y.Z` |
| `latest` | tag `vX.Y.Z`, the newest release only |

CI builds each platform on its own native runner — `ubuntu-latest` for
`linux/amd64`, `ubuntu-24.04-arm` for `linux/arm64`, no emulation — and
publishes both as one multi-arch manifest, so a pull resolves the architecture
of the host. `latest` moves only on a `vX.Y.Z` tag. The package is public, so
no login is needed to pull.

## Configuration

The image contains no config file. Give the config path in one of two ways:

- `CONFIG_PATH` environment variable (default CMD used by compose), or
- `--config <path>` argument (used by the Kubernetes manifest).

The YAML sets the server bind address, the LLM and embedder providers, and the
graph database connection. The `${VAR:default}` form in that YAML is the MCP
server's own substitution; it takes a single colon, not bash's
`${VAR:-default}`.

The substitution variable names come from the mounted YAML, not from the image.
The dev config (`provisioning/.config/graphiti.yaml`) uses
`LITELLM_API_KEY`/`LITELLM_BASE_URL` with default model `gemini-3.8-flash`.
The Kubernetes ConfigMap (`deploy/k8s/graphiti.yaml`) uses
`LLM_API_KEY`/`LLM_BASE_URL` with default `gpt-4o`. Match the names in your
config.

Environment variables that the dev config substitution reads:

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `LITELLM_API_KEY` | yes | — | API key for the OpenAI-compatible LLM gateway (Kubernetes ConfigMap uses `LLM_API_KEY`) |
| `LITELLM_BASE_URL` | no | — | Base URL of the OpenAI-compatible LLM gateway (Kubernetes ConfigMap uses `LLM_BASE_URL`) |
| `LLM_MODEL` | no | `gemini-3.8-flash` | Model id for graph extraction (plain id, no provider prefix); the Kubernetes ConfigMap default is `gpt-4o` |
| `EMBEDDING_MODEL` | no | `text-embedding-3-large` | Embedding model id |
| `EMBEDDING_DIM` | no | `1024` | Vector dimension; must match the database index |
| `GRAPHITI_GROUP_ID` | no | `main` | Graph partition (`group_id`) name |
| `NEO4J_URI` | no | `bolt://neo4j:7687` | Neo4j bolt URI |
| `NEO4J_USER` | no | `neo4j` | Neo4j user |
| `NEO4J_PASSWORD` | yes | — | Neo4j password |
| `NEO4J_DATABASE` | no | `neo4j` | Neo4j database name |
| `CONFIG_PATH` | no | — | Path to the mounted server config YAML, when not given with `--config` |

## Run

The container listens on `0.0.0.0:8000`. Mount the config file read-only:
`-v "$PWD/provisioning/.config/graphiti.yaml:/app/mcp/config/config.yaml:ro"`

```bash
docker run --rm -p 127.0.0.1:8002:8000 \
  -e LITELLM_API_KEY="$LITELLM_API_KEY" \
  -e LITELLM_BASE_URL="$LITELLM_BASE_URL" \
  -e LLM_MODEL="${GRAPHITI_LLM_MODEL:-gemini-3.8-flash}" \
  -e EMBEDDING_MODEL="${GRAPHITI_EMBEDDING_MODEL:-text-embedding-3-large}" \
  -e EMBEDDING_DIM="${GRAPHITI_EMBEDDING_DIM:-1024}" \
  -e GRAPHITI_GROUP_ID="${GRAPHITI_GROUP_ID:-main}" \
  -e NEO4J_URI="bolt://neo4j:7687" \
  -e NEO4J_USER="$NEO4J_USER" \
  -e NEO4J_PASSWORD="$NEO4J_PASSWORD" \
  -e CONFIG_PATH=/app/mcp/config/config.yaml \
  -v "$PWD/provisioning/.config/graphiti.yaml:/app/mcp/config/config.yaml:ro" \
  ghcr.io/consensys/ask-o11y-plugin/graphiti:latest \
  uv run --no-sync main.py --transport http
```

The default `CMD` is `uv run --no-sync main.py`. The HTTP transport comes from
the mounted YAML (`server.transport: "http"`), so the trailing command can be
omitted. The full command above matches the compose stack. On the compose
network the startup order matters: the server needs Neo4j to be healthy
before it starts.

## Health

- `GET /health` on port `8000` → `200`
- The MCP endpoint is `POST /mcp` (streamable HTTP).

```bash
curl -s http://127.0.0.1:8002/health
```

## Deploy

See [deploy/README.md](../deploy/README.md) for the full deployment guide.
The Kubernetes manifest is `deploy/k8s/graphiti.yaml`. It deploys Graphiti and
Neo4j with uid and gid `1000`, exposes port `8000` inside the cluster, and
points the health probe at `GET /health`. The manifest mounts its own config
(`graphiti-config`), which binds `0.0.0.0` (the Host check is disabled for that
bind address) and uses `--config /config/graphiti.yaml`. It sets
`LLM_API_KEY`, `LLM_BASE_URL`, and `NEO4J_PASSWORD` in its environment,
pulls `:latest` with `imagePullPolicy: Always`, and restricts ingress to
Grafana pods with the `graphiti-ingress` NetworkPolicy.

## Optional companion images

Ask O11y ships one other optional companion image:

- [Slack bridge](../slack-bridge/README.md) —
  `ghcr.io/consensys/ask-o11y-plugin/slack-bridge`, the Slack Socket Mode bot
  for the plugin. Manifest: `deploy/slack-bridge.yaml`.

Both images publish to the same registry path prefix and share the same tag
scheme. See [deploy/README.md](../deploy/README.md) for the deployment
guide.
