export const navItems = [
  { key: 'overview', href: '/' },
  { key: 'leads', href: '/leads' },
  { key: 'campaigns', href: '/campaigns' },
  { key: 'approvals', href: '/approvals' },
  { key: 'inbox', href: '/inbox' },
  { key: 'analytics', href: '/analytics' },
  { key: 'compliance', href: '/compliance' },
  { key: 'settings', href: '/settings' },
  { key: 'system', href: '/system' },
] as const;

export type NavKey = (typeof navItems)[number]['key'];
