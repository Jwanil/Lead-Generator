import { getTranslations } from 'next-intl/server';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@leadgen/ui';

// Static empty state: no DB access until leads data is wired up (later phase).
export default async function OverviewPage() {
  const t = await getTranslations('Overview');
  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold">{t('title')}</h1>
      <Card>
        <CardHeader>
          <CardTitle>{t('emptyTitle')}</CardTitle>
          <CardDescription>{t('emptyBody')}</CardDescription>
        </CardHeader>
        <CardContent />
      </Card>
    </>
  );
}
