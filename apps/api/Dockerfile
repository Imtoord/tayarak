# syntax=docker/dockerfile:1
# Tayarak API image. Build from the repository root:
#   docker build -f apps/api/Dockerfile --target runtime -t tayarak-api .
#   docker build -f apps/api/Dockerfile --target migrate -t tayarak-api-migrate .
# Targets:
#   runtime  the API (node dist/main.js), production dependencies only, non-root.
#   migrate  one-shot: check-migrations (read-only, stops on a changed history), then `prisma migrate deploy`.
#            Give it MIGRATION_DATABASE_URL (tayarak_migrator), never the API's login.
# No .env is copied (see .dockerignore); configuration comes from the container environment.

ARG NODE_IMAGE=node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb

FROM ${NODE_IMAGE} AS base
# Prisma's query engine needs OpenSSL.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
ENV CI=true
RUN corepack enable
WORKDIR /src

FROM base AS build
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/admin/package.json apps/admin/
RUN pnpm install --frozen-lockfile --filter @tayarak/api
COPY apps/api apps/api
# `build` generates the Prisma client for this image's platform, then compiles with nest.
RUN pnpm --filter @tayarak/api build

FROM build AS migrate
ENV NODE_ENV=production
WORKDIR /src/apps/api
USER node
CMD ["sh", "-c", "node scripts/check-migrations.mjs && node scripts/prisma.mjs migrate deploy"]

FROM build AS deploy
# Production dependencies only, then the Prisma client generated next to them.
RUN pnpm --filter @tayarak/api deploy --legacy --prod /out \
  && cd /out && node /src/apps/api/node_modules/prisma/build/index.js generate --schema prisma/schema.prisma \
  && rm -rf /out/src /out/test /out/scripts

FROM ${NODE_IMAGE} AS runtime
RUN apt-get update && apt-get upgrade -y && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
# npm and corepack are build tools: the service never runs them, so they are not shipped (fewer findings, less to attack).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
  /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/pnpm /usr/local/bin/pnpx
ENV NODE_ENV=production API_HOST=0.0.0.0 API_PORT=3001
WORKDIR /app
# Owned by root and read-only to the service user: the process cannot change its own code.
COPY --from=deploy /out/package.json ./package.json
COPY --from=deploy /out/node_modules ./node_modules
COPY --from=build /src/apps/api/dist ./dist
# The scheduled purge (roadmap F8) runs from this image as the retention service.
COPY --from=build /src/apps/api/scripts/retention.mjs ./scripts/retention.mjs
# The picture bucket check and move (docs/production/runbooks/media.md).
COPY --from=build /src/apps/api/scripts/media.mjs ./scripts/media.mjs
USER node
EXPOSE 3001
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3001/api/ready').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "dist/main.js"]
