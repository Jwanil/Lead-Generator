import type { TRPCClientErrorLike } from '@trpc/client';
import type { AppRouter } from '@/server/trpc/root';

type T = {
  (key: string, values?: Record<string, string | number>): string;
  has: (key: string) => boolean;
};

/**
 * BAD_REQUEST messages from the approvals router are comma-separated problem codes
 * (validateDraft problems or gate reasons); each is translated under `problems`.
 */
export function problemTexts(t: T, message: string): string[] {
  return message
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
    .map((c) => (t.has(`problems.${c}`) ? t(`problems.${c}`) : c));
}

export function errorText(t: T, err: TRPCClientErrorLike<AppRouter>): string {
  switch (err.data?.code) {
    case 'CONFLICT':
      return t('errors.conflict');
    case 'NOT_FOUND':
      return t('errors.notFound');
    case 'FORBIDDEN':
      return t('errors.forbidden');
    case 'BAD_REQUEST':
      return `${t('errors.invalid')} ${problemTexts(t, err.message).join(' ')}`;
    default:
      return t('errors.generic');
  }
}
