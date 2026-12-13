/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 17 implements this */
import { NotImplementedError } from '../not-implemented';
import type { Notification, Notifier } from './types';

export class SlackNotifier implements Notifier {
  constructor(private readonly o: { webhookUrl: string; fetchImpl?: typeof fetch }) {}
  async notify(n: Notification): Promise<void> {
    throw new NotImplementedError('SlackNotifier.notify');
  }
}
