'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from '@leadgen/ui';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  pending?: boolean;
  children?: ReactNode;
}

/** A modal confirmation (native <dialog>): Escape or Cancel closes it without acting. */
export function ConfirmDialog(p: ConfirmDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (p.open && !d.open) d.showModal();
    if (!p.open && d.open) d.close();
  }, [p.open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby="confirm-title"
      onCancel={(e) => {
        e.preventDefault();
        p.onCancel();
      }}
      className="m-auto w-full max-w-md rounded-lg border border-slate-200 p-6 shadow-lg backdrop:bg-slate-900/40"
    >
      <h2 id="confirm-title" className="text-lg font-semibold">
        {p.title}
      </h2>
      <p className="mt-2 text-sm text-slate-600">{p.body}</p>
      {p.children}
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="outline" onClick={p.onCancel}>
          {p.cancelLabel}
        </Button>
        <Button onClick={p.onConfirm} disabled={p.pending}>
          {p.confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}
