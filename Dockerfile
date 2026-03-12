FROM oven/bun:1.3-alpine AS base

# Install runtime dependencies for sandbox and tools
RUN apk add --no-cache bubblewrap ripgrep ctags

WORKDIR /app

# --- Dependencies stage ---
FROM base AS deps

COPY package.json bun.lock* ./
COPY server/package.json server/
COPY src/package.json src/

RUN bun install --frozen-lockfile

# --- Frontend build stage ---
FROM deps AS frontend-build

COPY src/ src/

WORKDIR /app/src
RUN bun run build

# --- Production stage ---
FROM base AS production

WORKDIR /app

# Copy server dependencies
COPY --from=deps /app/node_modules node_modules
COPY --from=deps /app/server/node_modules server/node_modules

# Copy server source
COPY server/ server/

# Copy built frontend
COPY --from=frontend-build /app/src/dist server/public

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["bun", "run", "server/src/index.ts"]
