'use client';

import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';

export interface LiveEvent {
  leadId: string;
  type: string;
}

type Listener = (e: LiveEvent) => void;

// One EventSource per browser tab, shared by every subscriber. The browser reconnects by
// itself when the stream drops, so there is no retry code here.
let source: EventSource | null = null;
const listeners = new Set<Listener>();

function subscribe(l: Listener): () => void {
  listeners.add(l);
  if (!source && typeof EventSource !== 'undefined') {
    source = new EventSource('/api/events');
    source.onmessage = (m: MessageEvent<string>) => {
      let e: LiveEvent;
      try {
        e = JSON.parse(m.data) as LiveEvent;
      } catch {
        return;
      }
      for (const fn of listeners) fn(e);
    };
  }
  return () => {
    listeners.delete(l);
    if (listeners.size === 0 && source) {
      source.close();
      source = null;
    }
  };
}

const DEBOUNCE_MS = 1000;

/**
 * Refetches the page's queries when a matching activity event arrives (debounced to 1 s).
 * `filter` limits it to events that matter, e.g. one lead; without it every event counts.
 */
export function useLiveInvalidate(filter?: (e: LiveEvent) => boolean): void {
  const queryClient = useQueryClient();
  const filterRef = useRef(filter);
  useEffect(() => {
    filterRef.current = filter;
  });

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = subscribe((e) => {
      if (filterRef.current && !filterRef.current(e)) return;
      clearTimeout(timer);
      timer = setTimeout(() => void queryClient.invalidateQueries(), DEBOUNCE_MS);
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [queryClient]);
}
