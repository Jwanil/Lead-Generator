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
    // `user` is set only at sign-in: its id is the app_user uuid.
    jwt({ token, user }) {
      if (user?.id) token.sub = user.id;
      if (user?.role) token.role = user.role;
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        if (token.sub) session.user.id = token.sub;
        if (token.role) session.user.role = token.role as Role;
      }
      return session;
    },
  },
} satisfies NextAuthConfig;
