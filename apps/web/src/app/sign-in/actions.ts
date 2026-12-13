'use server';

import { AuthError } from 'next-auth';
import { signIn } from '@/auth';

export interface SignInState {
  error: boolean;
}

export async function authenticate(_prev: SignInState, formData: FormData): Promise<SignInState> {
  try {
    await signIn('credentials', {
      email: formData.get('email'),
      password: formData.get('password'),
      redirectTo: '/',
    });
    return { error: false };
  } catch (error) {
    if (error instanceof AuthError) return { error: true };
    throw error; // the redirect on success is thrown by Next.js
  }
}
