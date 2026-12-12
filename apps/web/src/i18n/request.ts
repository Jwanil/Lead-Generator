import { getRequestConfig } from 'next-intl/server';
import { serverTimeZone } from './time-zone';

export default getRequestConfig(async () => ({
  locale: 'en',
  // Without it, dates on the server render in the process zone and next-intl warns.
  timeZone: serverTimeZone(),
  messages: (await import('../../messages/en.json')).default,
}));
