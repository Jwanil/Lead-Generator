import 'server-only';
import { cache } from 'react';
import { createContext } from '@/server/trpc/context';
import { createCallerFactory } from '@/server/trpc/init';
import { appRouter } from '@/server/trpc/root';

const createCaller = createCallerFactory(appRouter);

/** A tRPC caller for server components, with the signed-in session (one per request). */
export const getServerCaller = cache(async () => createCaller(await createContext()));
