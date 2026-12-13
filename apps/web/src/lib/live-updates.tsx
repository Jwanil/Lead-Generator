'use client';
/* eslint-disable @typescript-eslint/no-unused-vars -- stub: Task 31 implements this */

export interface LiveEvent {
  leadId: string;
  type: string;
}

// Task 2 stub: a no-op until Task 31 connects it to /api/events. Pages may call it already.
export function useLiveInvalidate(_filter?: (e: LiveEvent) => boolean): void {}
