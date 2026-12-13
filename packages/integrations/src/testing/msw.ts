import { setupServer } from 'msw/node';

// Shared MSW server for integrations tests. Any outbound HTTP without a matching handler errors,
// so tests can never reach a real external API. Add handlers per test with `server.use(...)`.
export const server = setupServer();
export const onUnhandledFrame = 'error' as const;
