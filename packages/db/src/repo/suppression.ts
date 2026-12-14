// Suppression rows are only ever inserted (AGENTS hard rule 4; a DB trigger rejects UPDATE,
// DELETE and TRUNCATE). Emails and domains are stored lower-case.
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { SuppressionReason } from '@leadgen/core/domain';
import { suppression } from '../schema';
import type { DbOrTx } from './activity';

const normEmail = (e: string) => e.trim().toLowerCase();
const normDomain = (d: string) => d.trim().toLowerCase().replace(/^@+/, '').replace(/\.$/, '');

/** The domain and every parent domain: mail.shop.example -> [mail.shop.example, shop.example, example]. */
function domainAndParents(domain: string): string[] {
  const labels = domain.split('.').filter(Boolean);
  return labels.map((_, i) => labels.slice(i).join('.'));
}

/**
 * Whether the address, or its domain (or a parent domain), is suppressed. Matching is
 * case-insensitive.
 */
export async function suppressionStatus(
  db: DbOrTx,
  email: string,
): Promise<{ email: boolean; domain: boolean }> {
  const e = normEmail(email);
  const at = e.lastIndexOf('@');
  const domains = at >= 0 ? domainAndParents(normDomain(e.slice(at + 1))) : [];
  const [row] = await db
    .select({
      email: sql<boolean>`coalesce(bool_or(${suppression.email} = ${e}), false)`,
      domain: domains.length
        ? sql<boolean>`coalesce(bool_or(${inArray(suppression.domain, domains)}), false)`
        : sql<boolean>`false`,
    })
    .from(suppression)
    .where(
      domains.length
        ? sql`${suppression.email} = ${e} OR ${inArray(suppression.domain, domains)}`
        : eq(suppression.email, e),
    );
  return { email: row?.email === true, domain: row?.domain === true };
}

/** lower-cases; skips an identical existing row */
export async function addSuppression(
  db: DbOrTx,
  s: { email?: string; domain?: string; reason: SuppressionReason },
): Promise<void> {
  const email = s.email && s.email.trim() ? normEmail(s.email) : null;
  const domain = s.domain && s.domain.trim() ? normDomain(s.domain) : null;
  if (!email && !domain) throw new Error('addSuppression needs an email or a domain');
  const existing = await db
    .select({ id: suppression.id })
    .from(suppression)
    .where(
      and(
        email ? eq(suppression.email, email) : isNull(suppression.email),
        domain ? eq(suppression.domain, domain) : isNull(suppression.domain),
        eq(suppression.reason, s.reason),
      ),
    )
    .limit(1);
  if (existing.length) return;
  await db.insert(suppression).values({ email, domain, reason: s.reason });
}
