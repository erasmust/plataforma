# Production image of the background worker. Build from the repository root:
#   docker build -f apps/worker/Dockerfile -t plataforma-worker .
# No secret is needed (or read) at build time; configuration arrives at runtime.

FROM node:25-slim AS base
ENV PNPM_HOME=/pnpm CI=true
ENV PATH=$PNPM_HOME:$PATH
# The pnpm version comes from "packageManager" in package.json.
RUN corepack enable
WORKDIR /repo

# Install only what the worker needs (its workspace dependencies included).
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/worker/package.json apps/worker/
COPY packages packages
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@ea/worker..."

FROM deps AS build
COPY tsconfig.base.json ./
COPY apps/worker apps/worker
RUN pnpm --filter @ea/worker run build

# The build is a single bundle: the runtime image needs no node_modules.
FROM node:25-slim AS runner
LABEL org.opencontainers.image.source="https://github.com/erasmust/plataforma"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/worker/dist ./dist
USER node
# Runs every due job and exits; "--watch" and "--enqueue-ping" are optional.
CMD ["node", "dist/main.js"]
