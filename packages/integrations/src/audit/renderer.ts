/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 13 implements this */
import { NotImplementedError } from '../not-implemented';
import type { PageRenderer, RenderResult } from './types';

export class PlaywrightRenderer implements PageRenderer {
  /** offline: fake mode, block all network and serve o.html */
  constructor(private readonly o: { userAgent: string; offline?: boolean }) {}
  async render(url: string, o: { screenshotPath: string; html?: string }): Promise<RenderResult> {
    throw new NotImplementedError('PlaywrightRenderer.render');
  }
  async close(): Promise<void> {}
}

export class FakeRenderer implements PageRenderer {
  constructor() {}
  async render(url: string, o: { screenshotPath: string; html?: string }): Promise<RenderResult> {
    throw new NotImplementedError('FakeRenderer.render');
  }
  async close(): Promise<void> {}
}
