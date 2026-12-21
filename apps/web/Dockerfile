# Production image of the web app. Build from the repository root:
#   docker build -f apps/web/Dockerfile -t plataforma-web .
# No secret is needed (or read) at build time; configuration arrives at runtime.

FROM node:25-slim AS base
ENV PNPM_HOME=/pnpm CI=true NEXT_TELEMETRY_DISABLED=1
ENV PATH=$PNPM_HOME:$PATH
# The pnpm version comes from "packageManager" in package.json.
RUN corepack enable
WORKDIR /repo

# Install only what the web app needs (its workspace dependencies included).
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY packages packages
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter "@ea/web..."

FROM deps AS build
COPY tsconfig.base.json ./
COPY apps/web apps/web
RUN pnpm --filter @ea/web run build

FROM node:25-slim AS runner
LABEL org.opencontainers.image.source="https://github.com/erasmust/plataforma"
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /repo
COPY --from=build --chown=node:node /repo/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /repo/apps/web/.next/static apps/web/.next/static
COPY --from=build --chown=node:node /repo/apps/web/public apps/web/public
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
