import { readFileSync } from 'node:fs';

export type PromptName = 'analyze-needs' | 'draft' | 'classify-reply';

export interface LoadedPrompt {
  name: PromptName;
  /** e.g. "draft.v1" */
  version: string;
  system: string;
  template: string;
}

/** Separates the system prompt from the user-message template in a prompt .md file. */
const TEMPLATE_MARK = /^=====TEMPLATE=====$/m;

export function loadPrompt(name: PromptName, version: number): LoadedPrompt {
  const v = `${name}.v${version}`;
  let raw: string;
  try {
    raw = readFileSync(new URL(`./${v}.md`, import.meta.url), 'utf8');
  } catch {
    throw new Error(`Unknown prompt ${v}`);
  }
  const [system, template] = raw.split(TEMPLATE_MARK);
  if (system === undefined || template === undefined) {
    throw new Error(`Prompt ${v} has no =====TEMPLATE===== separator`);
  }
  return { name, version: v, system: system.trim(), template: template.trim() };
}

const escapeUntrusted = (s: string): string => s.replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * Fills `{{var}}` placeholders in one pass (values are never re-expanded). `untrusted` values
 * (page text, facts derived from pages, replies) are fenced in <untrusted_data> with < and >
 * escaped, so they cannot close the fence or open a tag. A missing var throws.
 */
export function renderPrompt(
  p: LoadedPrompt,
  vars: Record<string, string>,
  untrusted: Record<string, string>,
): { system: string; prompt: string; promptVersion: string } {
  const fill = (text: string): string =>
    text.replace(/\{\{\s*([a-z_][a-z0-9_]*)\s*\}\}/gi, (_m, key: string) => {
      const u = untrusted[key];
      if (u !== undefined) {
        return `<untrusted_data name="${key}">${escapeUntrusted(u)}</untrusted_data>`;
      }
      const v = vars[key];
      if (v === undefined) throw new Error(`Prompt ${p.version}: missing variable "${key}"`);
      return v;
    });
  return { system: fill(p.system), prompt: fill(p.template), promptVersion: p.version };
}
