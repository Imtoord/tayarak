# syntax=docker/dockerfile:1
# Tayarak portal image (Next.js standalone server). Build from the repository root:
#   docker build -f apps/admin/Dockerfile --build-arg TAYARAK_API_ORIGIN=https://api.<domain> -t tayarak-portal .
# TAYARAK_API_ORIGIN is read at build time (next.config.mjs) and the build fails without it. In a deployment the
# proxy sends /api/* straight to the API (deploy/Caddyfile), so the portal's own /api rewrite is only a fallback.

ARG NODE_IMAGE=node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb

FROM ${NODE_IMAGE} AS build
ENV CI=true NEXT_TELEMETRY_DISABLED=1
RUN corepack enable
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/admin/package.json apps/admin/
RUN pnpm install --frozen-lockfile --filter @tayarak/admin
COPY apps/admin apps/admin
ARG TAYARAK_API_ORIGIN
# Optional basemap (docs/production/MAPS.md): https://<TILES_DOMAIN>/styles/basic-preview/256/{z}/{x}/{y}.png
ARG NEXT_PUBLIC_MAP_TILE_URL=
ARG NEXT_PUBLIC_MAP_PROVIDER=
ARG NEXT_PUBLIC_MEDIA_ORIGIN=
ENV NODE_ENV=production NEXT_OUTPUT_STANDALONE=true TAYARAK_API_ORIGIN=${TAYARAK_API_ORIGIN} NEXT_PUBLIC_MAP_TILE_URL=${NEXT_PUBLIC_MAP_TILE_URL} NEXT_PUBLIC_MAP_PROVIDER=${NEXT_PUBLIC_MAP_PROVIDER} NEXT_PUBLIC_MEDIA_ORIGIN=${NEXT_PUBLIC_MEDIA_ORIGIN}
RUN pnpm --filter @tayarak/admin build

FROM ${NODE_IMAGE} AS runtime
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*
# npm and corepack are build tools: the service never runs them, so they are not shipped (fewer findings, less to attack).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
  /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/pnpm /usr/local/bin/pnpx
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
# The standalone output keeps the monorepo layout; static files and public/ are copied beside the server.
COPY --from=build /src/apps/admin/.next/standalone ./
COPY --from=build /src/apps/admin/.next/static ./apps/admin/.next/static
COPY --from=build /src/apps/admin/public ./apps/admin/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/icon.svg').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/admin/server.js"]
