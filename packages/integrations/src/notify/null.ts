/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 17 implements this */
import type { Logger } from 'pino';
import { NotImplementedError } from '../not-implemented';
import type { Notification, Notifier } from './types';

/** NOTIFIER=none: logs only the title. */
export class NullNotifier implements Notifier {
  constructor(private readonly o: { logger: Pick<Logger, 'info'> }) {}
  async notify(n: Notification): Promise<void> {
    throw new NotImplementedError('NullNotifier.notify');
  }
}
