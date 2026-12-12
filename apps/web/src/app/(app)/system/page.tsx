import { getTranslations } from 'next-intl/server';

// Placeholder: Task 7 replaces this with the real system health page.
export default async function SystemPage() {
  const t = await getTranslations('System');
  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold">{t('title')}</h1>
      <p className="text-sm text-slate-600">{t('placeholder')}</p>
    </>
  );
}
