# syntax=docker/dockerfile:1.7
ARG BUN_VERSION=1.3-slim

# ---------- Stage 1: deps ----------
FROM oven/bun:${BUN_VERSION} AS deps
WORKDIR /app
COPY package.json bun.lock ./
COPY server/package.json server/
COPY src/package.json src/
COPY shared/package.json shared/
# .npmrc is mounted as a BuildKit secret so the Verdaccio bearer token is not
# baked into any image layer. Build with: docker build --secret id=npmrc,src=.npmrc .
RUN --mount=type=secret,id=npmrc,target=/app/.npmrc \
    bun install --frozen-lockfile

# ---------- Stage 2: build frontend ----------
FROM deps AS build
COPY tsconfig.base.json ./
COPY shared/ shared/
COPY src/ src/
WORKDIR /app/src
RUN bun run build

# ---------- Stage 3: runtime ----------
FROM oven/bun:${BUN_VERSION} AS runtime
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends bubblewrap ca-certificates git gosu curl && rm -rf /var/lib/apt/lists/*
RUN groupadd -g 10001 bonobo && useradd -m -u 10001 -g 10001 -s /bin/bash bonobo
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/server/node_modules ./server/node_modules
COPY --from=deps /app/shared/node_modules ./shared/node_modules
COPY --from=build /app/src/dist ./server/public
COPY server/ ./server/
COPY shared/ ./shared/
COPY package.json bun.lock ./
COPY server/scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh || true
RUN mkdir -p /app/server/data && chown -R bonobo:bonobo /app
ENV NODE_ENV=production \
    BONOBO_DOCKER=1 \
    SANDBOX_BACKEND=bwrap \
    PORT=3000 \
    VITE_PREVIEW_PORT=5173 \
    MCP_ENABLED_SERVERS=crawl4ai \
    CRAWL4AI_MCP_URL=http://crawl4ai:11235/mcp/sse
EXPOSE 3000 5173
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["bun", "run", "--filter", "server", "start"]
