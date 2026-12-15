# Build stage: install dev deps, compile TypeScript to dist/.
FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build
# The runtime stage copies node_modules wholesale, so drop the build-only
# packages (typescript, tsx, @types/node) before they reach the image.
RUN npm prune --omit=dev

# Runtime stage: the `:nonroot` distroless variant. It sets `USER 65532:65532`,
# so the process never holds uid 0. `deploy/slack-bridge.yaml` uses the same uid.
FROM gcr.io/distroless/nodejs22-debian12:nonroot
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/package.json ./package.json
# /healthz (200) and /readyz (503 until Slack connects).
EXPOSE 8081
CMD ["dist/index.js"]
