import { getTranslations } from 'next-intl/server';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@leadgen/ui';
import type { NavKey } from './nav';

export async function PlaceholderPage({ section }: { section: NavKey }) {
  const nav = await getTranslations('Nav');
  const t = await getTranslations('Placeholder');
  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold">{nav(section)}</h1>
      <Card>
        <CardHeader>
          <CardTitle>{t('comingSoon')}</CardTitle>
          <CardDescription>{t('comingSoonBody')}</CardDescription>
        </CardHeader>
        <CardContent />
      </Card>
    </>
  );
}
