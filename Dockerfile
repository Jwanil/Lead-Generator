# One image for migrate, web and worker (compose picks the command).
# Internal packages export TS source, so there is no per-package build; only apps/web is built.
FROM node:22-slim

ENV TURBO_TELEMETRY_DISABLED=1 \
    NEXT_TELEMETRY_DISABLED=1 \
    COREPACK_HOME=/opt/corepack \
    COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    HOME=/tmp

# pnpm version comes from package.json "packageManager"; cached in a world-readable
# dir so the container can run as an arbitrary non-root uid.
RUN corepack enable \
 && corepack prepare pnpm@10.28.0 --activate \
 && chmod -R a+rX /opt/corepack

WORKDIR /app

# Manifests first so the dependency layer is cached until a manifest changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY apps/worker/package.json apps/worker/
COPY packages/core/package.json packages/core/
COPY packages/db/package.json packages/db/
COPY packages/integrations/package.json packages/integrations/
COPY packages/prompts/package.json packages/prompts/
COPY packages/ui/package.json packages/ui/
COPY scripts/package.json scripts/
RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm --filter @leadgen/web build

ENV NODE_ENV=production \
    DATA_DIR=/app/data
# Written by the app at runtime via the ./data bind mount.
RUN mkdir -p /app/data && chmod 777 /app/data

# Default command is the web server; compose overrides it for migrate and worker.
CMD ["pnpm", "--filter", "@leadgen/web", "start:container"]
