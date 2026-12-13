import type { Logger } from 'pino';
import type { Notification, Notifier } from './types';

/** NOTIFIER=none: logs only the title. */
export class NullNotifier implements Notifier {
  constructor(private readonly o: { logger: Pick<Logger, 'info'> }) {}
  async notify(n: Notification): Promise<void> {
    this.o.logger.info({ title: n.title }, 'notification (not sent)');
  }
}
