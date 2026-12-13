import { getTranslations } from 'next-intl/server';
import { InboxView } from '@/components/inbox/inbox-view';

export default async function Page() {
  const t = await getTranslations('Inbox');
  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold">{t('title')}</h1>
      <InboxView />
    </>
  );
}
