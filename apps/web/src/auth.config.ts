import type { NextAuthConfig } from 'next-auth';
import type { Role } from '@leadgen/db';

// Edge/proxy-safe part of the Auth.js config: no providers, no DB, no bcrypt.
export const authConfig = {
  pages: { signIn: '/sign-in' },
  session: { strategy: 'jwt' },
  providers: [],
  callbacks: {
    authorized({ auth }) {
      return !!auth?.user;
    },
    jwt({ token, user }) {
      if (user?.role) token.role = user.role;
      return token;
    },
    session({ session, token }) {
      if (session.user && token.role) session.user.role = token.role as Role;
      return session;
    },
  },
} satisfies NextAuthConfig;
