# syntax=docker.io/docker/dockerfile:1

# Node 25+ no longer bundles corepack. pnpm itself is pinned and hash-checked
# through `packageManager` in the root package.json; this pins the shim.
ARG COREPACK_VERSION=0.36.0

FROM node:26-alpine AS base

# Install dependencies only when needed
FROM base AS deps
# Check https://github.com/nodejs/docker-node/tree/b4117f9333da4138b03a546ec926ef50a31506c3#nodealpine to understand why libc6-compat might be needed.
RUN apk add --no-cache libc6-compat
WORKDIR /app

# Install pnpm
ARG COREPACK_VERSION
RUN npm install -g corepack@$COREPACK_VERSION && corepack enable pnpm

# Copy monorepo files. `patches/` holds the patchedDependencies the workspace
# pnpm-workspace.yaml names; install fails without them.
COPY pnpm-workspace.yaml pnpm-lock.yaml package.json turbo.json .npmrc ./
COPY patches ./patches
# Copy package.json files for all workspaces
COPY apps/frontend/package.json ./apps/frontend/
COPY packages/schemas/package.json ./packages/schemas/
COPY packages/plugin-sdk/package.json ./packages/plugin-sdk/

# Install dependencies
RUN pnpm install --frozen-lockfile


# Rebuild the source code only when needed
FROM base AS builder
WORKDIR /app

# Install pnpm
ARG COREPACK_VERSION
RUN npm install -g corepack@$COREPACK_VERSION && corepack enable pnpm

# Copy installed dependencies
COPY --from=deps app/ ./
# Copy source code for frontend and its dependencies
COPY apps/frontend ./apps/frontend
COPY packages/schemas ./packages/schemas
COPY packages/plugin-sdk ./packages/plugin-sdk

# Next.js collects completely anonymous telemetry data about general usage.
# Learn more here: https://nextjs.org/telemetry
# Uncomment the following line in case you want to disable telemetry during the build.
ENV NEXT_TELEMETRY_DISABLED=1

# Build the frontend application
RUN pnpm turbo build --filter=@platypus/frontend

# The build's own dependency lists; the server never reads them.
RUN find apps/frontend/.next/standalone -name '*.nft.json' -delete

# Production image, copy all the files and run next
# Alpine's own Node package is less than half the size of the one in the node
# image. Keep both on the same Node major when bumping either.
FROM alpine:3.25 AS runner
RUN apk add --no-cache nodejs
WORKDIR /app

ENV NODE_ENV=production
# Uncomment the following line in case you want to disable telemetry during runtime.
ENV NEXT_TELEMETRY_DISABLED=1

# uid/gid 1001 is fixed; the account name matches the backend image.
RUN addgroup --system --gid 1001 platypus
RUN adduser --system --uid 1001 --ingroup platypus platypus

COPY --from=builder /app/apps/frontend/public ./apps/frontend/public

# Automatically leverage output traces to reduce image size
# https://nextjs.org/docs/advanced-features/output-file-tracing
COPY --from=builder --chown=platypus:platypus /app/apps/frontend/.next/standalone ./
COPY --from=builder --chown=platypus:platypus /app/apps/frontend/.next/static ./apps/frontend/.next/static

USER platypus

EXPOSE 3000

ENV PORT=3000

# server.js is created by next build from the standalone output
# In monorepos, the path mirrors the project structure
# https://nextjs.org/docs/pages/api-reference/config/next-config-js/output
ENV HOSTNAME="0.0.0.0"

# `/` renders without calling the backend (its data loads in the browser), so
# this probes the Next.js server alone, not the backend behind it. Alpine has
# no curl, so use node's fetch.
HEALTHCHECK --interval=30s --timeout=5s --retries=5 \
  CMD node -e "fetch('http://localhost:' + (process.env.PORT || 3000) + '/').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

CMD ["node", "apps/frontend/server.js"]