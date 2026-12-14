import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { server } from '../testing/msw';
import { NullNotifier } from './null';
import { SlackNotifier } from './slack';

const HOOK = 'https://hooks.slack.example/services/T000/B000/FAKEFAKE';

describe('SlackNotifier', () => {
  it('posts the formatted text', async () => {
    let body: unknown;
    server.use(
      http.post(HOOK, async ({ request }) => {
        body = await request.json();
        return new HttpResponse('ok');
      }),
    );
    const n = new SlackNotifier({ webhookUrl: HOOK });
    await n.notify({
      title: 'Reply',
      text: 'Lead 42 replied',
      url: 'http://127.0.0.1:3000/leads/42',
    });
    expect(body).toEqual({ text: '*Reply*\nLead 42 replied\n<http://127.0.0.1:3000/leads/42>' });
    await n.notify({ title: 'T', text: 'x' });
    expect(body).toEqual({ text: '*T*\nx' });
  });
  it('throws on non-2xx without leaking the webhook url', async () => {
    server.use(http.post(HOOK, () => new HttpResponse('bad', { status: 404 })));
    const err = await new SlackNotifier({ webhookUrl: HOOK })
      .notify({ title: 'a', text: 'b' })
      .catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(/404/);
    expect((err as Error).message).not.toContain('FAKEFAKE');
  });
});

describe('NullNotifier', () => {
  it('logs only the title', async () => {
    const info = vi.fn();
    await new NullNotifier({ logger: { info } as never }).notify({
      title: 'Hello',
      text: 'secret body',
      url: 'http://x',
    });
    expect(info).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(info.mock.calls)).toContain('Hello');
    expect(JSON.stringify(info.mock.calls)).not.toContain('secret body');
  });
});
