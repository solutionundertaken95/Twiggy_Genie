import * as React from 'react';
import { AlertDialog as Primitive } from 'radix-ui';
import { cn } from 'cn';
import { buttonVariants } from './button';

/**
 * Confirmation dialog (Radix AlertDialog: focus trap, Esc to close, screen-reader roles).
 * Used wherever the user must explicitly agree to something: replacing a cart,
 * going over budget, cancelling an order, a second confirmation for big orders.
 */
function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  busy = false,
  onConfirm,
  onOpenChange,
}: {
  open: boolean;
  title: string;
  description: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Primitive.Root open={open} onOpenChange={onOpenChange}>
      <Primitive.Portal>
        <Primitive.Overlay className="fixed inset-0 z-50 bg-slate-950/40 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <Primitive.Content
          className={cn(
            'fixed top-1/2 left-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border bg-card p-6 shadow-lg',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
          )}
        >
          <Primitive.Title className="text-lg font-semibold">{title}</Primitive.Title>
          <Primitive.Description className="mt-2 text-sm text-muted-foreground">
            {description}
          </Primitive.Description>
          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Primitive.Cancel className={buttonVariants({ variant: 'outline' })}>
              {cancelLabel}
            </Primitive.Cancel>
            <Primitive.Action
              className={buttonVariants({ variant: destructive ? 'destructive' : 'default' })}
              disabled={busy}
              onClick={(event) => {
                // Keep the dialog open until the caller closes it (e.g. after a request finishes).
                event.preventDefault();
                onConfirm();
              }}
            >
              {confirmLabel}
            </Primitive.Action>
          </div>
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}

export { ConfirmDialog };
