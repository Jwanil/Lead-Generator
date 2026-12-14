import type { CallCtx } from '../places/types';

export interface SearchResult {
  url: string;
  title: string;
  snippet: string;
}
export interface SearchProvider {
  readonly name: 'brave' | 'fake';
  search(q: string, o: { country: string; count?: number }, ctx?: CallCtx): Promise<SearchResult[]>;
}
export interface GroundingAnswer {
  answer: string;
  sources: { url: string; title: string }[];
  searchEntryPointHtml: string | null;
}
export interface GroundingProvider {
  ask(question: string, ctx?: CallCtx): Promise<GroundingAnswer>;
}
