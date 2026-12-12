import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import createNextIntlPlugin from 'next-intl/plugin';
import type { NextConfig } from 'next';

// Repo-root .env.local is the single env file. Variables already exported win
// (process.loadEnvFile never overrides existing values).
const envFile = fileURLToPath(new URL('../../.env.local', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

const nextConfig: NextConfig = {
  transpilePackages: ['@leadgen/ui', '@leadgen/db', '@leadgen/core', '@leadgen/integrations'],
  serverExternalPackages: [
    '@bull-board/api',
    '@bull-board/hono',
    '@bull-board/ui',
    'bullmq',
    'ioredis',
    'pino',
    'pino-pretty',
  ],
  outputFileTracingRoot: fileURLToPath(new URL('../..', import.meta.url)),
};

export default withNextIntl(nextConfig);
