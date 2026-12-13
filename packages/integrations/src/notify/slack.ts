import type { Notification, Notifier } from './types';

export class SlackNotifier implements Notifier {
  constructor(private readonly o: { webhookUrl: string; fetchImpl?: typeof fetch }) {}

  async notify(n: Notification): Promise<void> {
    const text = [`*${n.title}*`, n.text, ...(n.url ? [`<${n.url}>`] : [])].join('\n');
    const fetchImpl = this.o.fetchImpl ?? fetch;
    let res: Response;
    try {
      res = await fetchImpl(this.o.webhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
      });
    } catch {
      // Network errors can embed the URL, which is a secret.
      throw new Error('Slack webhook request failed: network error');
    }
    if (!res.ok) throw new Error(`Slack webhook request failed: HTTP ${res.status}`);
  }
}
