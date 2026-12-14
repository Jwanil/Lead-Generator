# One image for migrate, web and worker (compose picks the command).
# Internal packages export TS source, so there is no per-package build; only apps/web is built.

# ---- base: node + pnpm (via corepack) ----
FROM node:22-slim AS base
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

# ---- deps: install from manifests only, so this layer is cached until a manifest changes ----
FROM base AS deps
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

# ---- build: full source + next build; the build cache is dropped, it is not needed to run ----
FROM deps AS build
COPY . .
RUN pnpm --filter @leadgen/web build \
 && rm -rf apps/web/.next/cache

# ---- runtime: installed deps (tsx stays for worker/migrate) + sources + the built web app ----
FROM base AS runtime
# Chromium for the worker (site audits, screenshots) and web (PDF export) lives outside any
# home directory, readable by every uid, because the containers run as the host user.
ENV NODE_ENV=production \
    DATA_DIR=/app/data \
    PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml ./
COPY --from=build /app/apps ./apps
COPY --from=build /app/packages ./packages
COPY --from=build /app/scripts ./scripts
# As root: the browser version matches the installed playwright package, and --with-deps
# adds the system libraries Chromium needs.
RUN pnpm --filter @leadgen/integrations exec playwright install --with-deps chromium \
 && rm -rf /var/lib/apt/lists/* \
 && chmod -R a+rX /opt/pw-browsers
# Written by the app at runtime via the ./data bind mount.
RUN mkdir -p /app/data && chmod 777 /app/data

# Default command is the web server; compose overrides it for migrate and worker.
CMD ["pnpm", "--filter", "@leadgen/web", "start:container"]
