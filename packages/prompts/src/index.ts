/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 14 implements these */
// Task 2 stub. Task 14 replaces the bodies (and adds the .md prompt files), not the signatures.

export type PromptName = 'analyze-needs' | 'draft' | 'classify-reply';

export interface LoadedPrompt {
  name: PromptName;
  /** e.g. "draft.v1" */
  version: string;
  system: string;
  template: string;
}

export function loadPrompt(name: PromptName, version: number): LoadedPrompt {
  throw new Error('not implemented: loadPrompt');
}

export function renderPrompt(
  p: LoadedPrompt,
  vars: Record<string, string>,
  untrusted: Record<string, string>,
): { system: string; prompt: string; promptVersion: string } {
  throw new Error('not implemented: renderPrompt');
}
