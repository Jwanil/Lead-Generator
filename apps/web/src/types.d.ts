import type { Role } from '@leadgen/db';

declare module 'next-auth' {
  interface User {
    role?: Role;
  }
  interface Session {
    /** `id` is the app_user uuid. */
    user: { id: string; role: Role } & import('next-auth').DefaultSession['user'];
  }
}

declare module '@auth/core/jwt' {
  interface JWT {
    role?: Role;
  }
}
