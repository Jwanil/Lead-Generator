import type { Role } from '@leadgen/db';

declare module 'next-auth' {
  interface User {
    role?: Role;
  }
  interface Session {
    user: { role: Role } & import('next-auth').DefaultSession['user'];
  }
}

declare module '@auth/core/jwt' {
  interface JWT {
    role?: Role;
  }
}
