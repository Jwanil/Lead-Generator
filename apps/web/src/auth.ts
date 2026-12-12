import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { authConfig } from './auth.config';
import { verifyAdminCredentials } from './lib/auth-credentials';

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      authorize: (credentials) =>
        verifyAdminCredentials(credentials, {
          ADMIN_EMAIL: process.env.ADMIN_EMAIL,
          ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
        }),
    }),
  ],
});
