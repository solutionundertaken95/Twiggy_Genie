import type { GenieDataParts } from '@twiggy/shared';
import {
  CircleCheck,
  LoaderCircle,
  PackageCheck,
  TriangleAlert,
  Wallet,
  Wrench,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { formatMinutes, formatRupees, formatTime } from '@/lib/format';

/** Friendly names for the MCP tools Genie calls, shown as live activity in the chat. */
const TOOL_LABELS: Record<string, [running: string, done: string]> = {
  search_restaurants: ['Searching restaurants', 'Searched restaurants'],
  get_menu: ['Reading the menu', 'Read the menu'],
  add_to_cart: ['Adding to your cart', 'Updated your cart'],
  update_cart_item: ['Changing quantity', 'Updated your cart'],
  remove_from_cart: ['Removing an item', 'Updated your cart'],
  replace_cart_item: ['Swapping an item', 'Updated your cart'],
  clear_cart: ['Clearing your cart', 'Cleared your cart'],
  view_cart: ['Checking your cart', 'Checked your cart'],
  preview_order: ['Preparing your order summary', 'Prepared your order summary'],
  track_order: ['Checking your order', 'Checked your order'],
  cancel_order: ['Cancelling the order', 'Handled the cancellation'],
  get_order_history: ['Looking at past orders', 'Looked at past orders'],
  get_user_preferences: ['Checking your preferences', 'Checked your preferences'],
  reorder: ['Reordering', 'Reordered into your cart'],
  update_constraints: ['Noting your limit', 'Noted your limit'],
};

export function ToolActivity({ toolName, state }: { toolName: string; state: string }) {
  const [running, done] = TOOL_LABELS[toolName] ?? [`Using ${toolName}`, `Used ${toolName}`];
  const failed = state === 'output-error';
  const finished = state === 'output-available';
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs',
        failed ? 'border-warning/50 text-foreground' : 'border-genie/20 bg-genie-soft text-genie',
      )}
    >
      {failed ? (
        <TriangleAlert aria-hidden="true" className="size-3.5 text-warning" />
      ) : finished ? (
        <Wrench aria-hidden="true" className="size-3.5" />
      ) : (
        <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin" />
      )}
      {failed ? `${running}: not possible` : finished ? done : `${running}…`}
    </span>
  );
}

/** Minimal formatting for model text: paragraphs, "- " bullets and **bold**. Never renders HTML. */
export function GenieText({ text }: { text: string }) {
  const lines = text.split('\n');
  const blocks: ReactNode[] = [];
  let bullets: string[] = [];
  const flush = () => {
    if (bullets.length === 0) return;
    blocks.push(
      <ul key={`ul-${blocks.length}`} className="list-disc space-y-1 pl-5">
        {bullets.map((b, i) => (
          <li key={i}>{inline(b)}</li>
        ))}
      </ul>,
    );
    bullets = [];
  };
  for (const line of lines) {
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    if (bullet) {
      bullets.push(bullet[1] ?? '');
    } else {
      flush();
      if (line.trim()) blocks.push(<p key={`p-${blocks.length}`}>{inline(line)}</p>);
    }
  }
  flush();
  return <div className="space-y-2">{blocks}</div>;
}

function inline(text: string): ReactNode[] {
  return text
    .split(/(\*\*[^*]+\*\*)/g)
    .map((piece, i) =>
      piece.startsWith('**') && piece.endsWith('**') ? (
        <strong key={i}>{piece.slice(2, -2)}</strong>
      ) : (
        piece
      ),
    );
}

export function OrderPreviewCard({
  preview,
  actionable,
  busy,
  onConfirm,
  onCancel,
}: {
  preview: GenieDataParts['order-preview'];
  actionable: boolean;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="w-full max-w-sm rounded-xl border bg-card p-4 shadow-sm">
      <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        Order summary
      </p>
      <p className="mt-1 font-semibold">{preview.restaurantName}</p>
      <ul className="mt-2 space-y-1 text-sm">
        {preview.items.map((item) => (
          <li key={item.name} className="flex justify-between gap-3">
            <span>
              {item.quantity} × {item.name}
            </span>
            <span>{formatRupees(item.lineTotalRupees)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex justify-between border-t pt-2 font-bold">
        <span>Total</span>
        <span>{formatRupees(preview.totalRupees)}</span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        To {preview.deliveryAddressLabel} · about {formatMinutes(preview.etaMinutes)}
      </p>
      {preview.highValueConfirmationRequired && (
        <p className="mt-2 rounded-md bg-warning/15 px-2 py-1.5 text-xs font-medium">
          This order is above ₹2,000. Please confirm once more.
        </p>
      )}
      {actionable ? (
        <div className="mt-3 flex gap-2">
          <Button className="flex-1" onClick={onConfirm} disabled={busy}>
            {preview.highValueConfirmationRequired ? 'Yes, place it' : 'Confirm order'}
          </Button>
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            Not now
          </Button>
        </div>
      ) : (
        <p className="mt-3 text-xs text-muted-foreground">This summary is no longer active.</p>
      )}
    </div>
  );
}

export function ApprovalCard({
  request,
  actionable,
  busy,
  onApprove,
}: {
  request: GenieDataParts['approval-request'];
  actionable: boolean;
  busy: boolean;
  onApprove: () => void;
}) {
  return (
    <div className="w-full max-w-sm rounded-xl border border-warning/40 bg-card p-4">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <Wallet aria-hidden="true" className="size-4 text-warning" />
        Over your budget
      </p>
      <p className="mt-1 text-sm text-muted-foreground">{request.message}</p>
      {actionable && (
        <Button variant="outline" className="mt-3 w-full" onClick={onApprove} disabled={busy}>
          Approve going over budget
        </Button>
      )}
    </div>
  );
}

export function OrderPlacedCard({ order }: { order: GenieDataParts['order-placed'] }) {
  return (
    <div className="w-full max-w-sm rounded-xl border border-success/40 bg-card p-4">
      <p className="flex items-center gap-2 font-semibold text-success">
        <PackageCheck aria-hidden="true" className="size-5" />
        Order {order.code} placed
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        {formatRupees(order.totalRupees)} · arriving around {formatTime(order.estimatedDeliveryAt)}
      </p>
      <Button asChild variant="outline" size="sm" className="mt-3">
        <Link to={`/orders/${order.orderId}`}>
          <CircleCheck aria-hidden="true" />
          Track order
        </Link>
      </Button>
    </div>
  );
}
