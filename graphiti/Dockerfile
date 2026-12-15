# Graphiti MCP server, built from source on python:3.11-slim-bookworm.
#
# Why from source: the upstream zepai/knowledge-graph-mcp:1.1.0-standalone
# image bakes in the mcp_server "providers" and "azure" extras
# (anthropic/groq/voyageai/google-genai and, via sentence-transformers,
# PyTorch) regardless of which provider is configured. This image uses only
# provider: "openai" (routed through litellm — see
# provisioning/.config/graphiti.yaml), which is a base dependency needing
# none of that. Building without those extras drops the image from ~6.4GB
# to roughly ~200MB.
# Pin the uv version so a new uv release cannot change the resolver output
# or the lock-file format. Override with --build-arg UV_VERSION=<x.y.z>.
ARG UV_VERSION=0.9.5
FROM ghcr.io/astral-sh/uv:${UV_VERSION} AS uv

FROM python:3.11-slim-bookworm

# OCI image metadata, so registries and scanners can identify the image.
LABEL org.opencontainers.image.title="Ask O11y Graphiti MCP server" \
      org.opencontainers.image.description="Graphiti knowledge-graph MCP server (streamable HTTP transport) for Ask O11y" \
      org.opencontainers.image.source="https://github.com/Consensys/ask-o11y-plugin" \
      org.opencontainers.image.licenses="MIT"

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    git \
    && rm -rf /var/lib/apt/lists/*

COPY --from=uv /uv /usr/local/bin/uv
COPY --from=uv /uvx /usr/local/bin/uvx

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    PYTHONUNBUFFERED=1

WORKDIR /app/mcp

# Pins graphiti-core (via pyproject.toml, below) and the mcp_server source
# tree (via git clone) to the same release train.
ARG GRAPHITI_CORE_VERSION=0.31.2
ARG MCP_SERVER_REF=mcp-v1.1.3

RUN git clone --depth 1 --branch ${MCP_SERVER_REF} https://github.com/getzep/graphiti.git /tmp/graphiti \
    && cp -r /tmp/graphiti/mcp_server/. /app/mcp/ \
    && rm -rf /tmp/graphiti /app/mcp/tests \
    && echo "3.11" > /app/mcp/.python-version

# Strip any [tool.uv.sources] local path override for graphiti-core (present
# in older mcp_server releases), pin to the PyPI release with the falkordb
# graph-driver extra (the neo4j driver is a base dependency), and regenerate
# the lock file against that — mirrors getzep's own standalone build, minus
# the --extra providers --extra azure flags that pull in the unused
# SDKs/PyTorch.
#
# Keep openai on the 2.x line: openai 3.x replaced httpx with httpx2, but
# graphiti-core 0.31.x imports httpx without declaring it, so a fresh
# resolve to openai 3.x breaks the server at import time. getzep's committed
# lock pins openai 2.43.0 + httpx 0.28.1; the <3 cap keeps the regenerated
# lock on that same verified set.
RUN sed -i '/\[tool\.uv\.sources\]/,/graphiti-core/d' pyproject.toml \
    && sed -i "s/graphiti-core\[falkordb\][>=]\+[0-9]\+\.[0-9]\+\.[0-9]\+/graphiti-core[falkordb]==${GRAPHITI_CORE_VERSION}/" pyproject.toml \
    && sed -i "s/openai>=2\.41\.0/openai>=2.41.0,<3/" pyproject.toml \
    && rm -f uv.lock \
    && uv lock

RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --no-group dev

# py-spy lets an operator profile a running container without root.
RUN pip install --no-cache-dir py-spy==0.4.4

# Runtime drops root: uid/gid 1000 owns the app tree and the writable home.
RUN groupadd --system --gid 1000 graphiti \
    && useradd --system --uid 1000 --gid graphiti --home-dir /tmp --shell /usr/sbin/nologin graphiti \
    && chown -R 1000:1000 /app/mcp

ENV HOME=/tmp \
    UV_CACHE_DIR=/tmp/uv-cache \
    UV_COMPILE_BYTECODE=0 \
    PYTHONDONTWRITEBYTECODE=1 \
    PATH=/usr/local/bin:/usr/local/sbin:/usr/sbin:/usr/bin:/sbin:/bin

USER 1000:1000

# The HTTP transport listens on 0.0.0.0:8000 (server.port in config.yaml).
# Health probe: GET /health. The MCP endpoint is POST /mcp.
EXPOSE 8000
CMD ["uv", "run", "--no-sync", "main.py"]
