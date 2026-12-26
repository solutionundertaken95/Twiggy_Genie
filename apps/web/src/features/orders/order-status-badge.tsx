import type { OrderStatus } from '@twiggy/shared';
import { cn } from 'cn';
import { ORDER_STATUS_LABELS } from '@/lib/format';

const STYLES: Record<OrderStatus, string> = {
  PLACED: 'bg-secondary text-foreground',
  ACCEPTED: 'bg-sky-100 text-sky-800',
  PREPARING: 'bg-amber-100 text-amber-800',
  OUT_FOR_DELIVERY: 'bg-accent text-accent-foreground',
  DELIVERED: 'bg-green-100 text-green-800',
  CANCELLED: 'bg-destructive/10 text-destructive',
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return (
    <span
      className={cn('inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold', STYLES[status])}
    >
      {ORDER_STATUS_LABELS[status]}
    </span>
  );
}
