import { ORDER_STATUSES, type OrderDto, type OrderStatus } from '@twiggy/shared';
import { ArrowLeft, Check, MapPin, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import { cn } from 'cn';
import { ErrorState, LoadingState } from '@/components/system/page-states';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { VegMark } from '@/features/catalog/dish-badges';
import { useCancelOrder, useOrder } from '@/features/orders/orders-api';
import { OrderStatusBadge } from '@/features/orders/order-status-badge';
import { useReorderFlow } from '@/features/orders/use-reorder-flow';
import { errorMessage } from '@/lib/api';
import { formatRupees, formatTime, ORDER_STATUS_LABELS } from '@/lib/format';

const STEPS = ORDER_STATUSES.filter((s) => s !== 'CANCELLED');

/** Vertical timeline of the lifecycle, with the time each step happened. */
function Timeline({ order }: { order: OrderDto }) {
  const reachedAt = new Map<OrderStatus, string>(order.history.map((e) => [e.to, e.at]));
  const steps: OrderStatus[] =
    order.status === 'CANCELLED' ? [...order.history.map((e) => e.to)] : STEPS;
  return (
    <ol className="space-y-0">
      {steps.map((status, index) => {
        const at = reachedAt.get(status);
        const current = status === order.status;
        return (
          <li key={status} className="relative flex gap-3 pb-6 last:pb-0">
            {index < steps.length - 1 && (
              <span
                aria-hidden="true"
                className={cn(
                  'absolute top-6 left-[11px] h-full w-0.5',
                  at ? 'bg-primary' : 'bg-border',
                )}
              />
            )}
            <span
              className={cn(
                'relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full border-2',
                status === 'CANCELLED'
                  ? 'border-destructive bg-destructive text-white'
                  : at
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-card',
                current &&
                  order.status !== 'DELIVERED' &&
                  order.status !== 'CANCELLED' &&
                  'animate-pulse',
              )}
            >
              {at && <Check aria-hidden="true" className="size-3.5" />}
            </span>
            <div>
              <p className={cn('text-sm font-semibold', !at && 'text-muted-foreground')}>
                {ORDER_STATUS_LABELS[status]}
                {current && <span className="sr-only"> (current status)</span>}
              </p>
              {at && <p className="text-xs text-muted-foreground">{formatTime(at)}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function OrderPage() {
  const { orderRef = '' } = useParams();
  const order = useOrder(orderRef);
  const cancel = useCancelOrder();
  const reorder = useReorderFlow();
  const [confirmCancel, setConfirmCancel] = useState(false);

  if (order.isPending) return <LoadingState label="Loading order…" />;
  if (order.isError)
    return (
      <div className="px-4 py-10">
        <ErrorState error={order.error} onRetry={() => void order.refetch()} />
      </div>
    );

  const data = order.data;
  const active = data.status !== 'DELIVERED' && data.status !== 'CANCELLED';

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-3">
        <Link to="/orders">
          <ArrowLeft aria-hidden="true" />
          All orders
        </Link>
      </Button>

      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">{data.restaurant.name}</h1>
          <p className="text-muted-foreground">Order {data.code}</p>
        </div>
        <OrderStatusBadge status={data.status} />
      </header>

      <div className="mt-6 grid gap-4 md:grid-cols-[1fr_1.2fr]">
        <section
          aria-label="Order status"
          aria-live="polite"
          className="rounded-xl border bg-card p-5"
        >
          {active && (
            <p className="mb-4 text-sm">
              Arriving around{' '}
              <span className="font-semibold">{formatTime(data.estimatedDeliveryAt)}</span>
            </p>
          )}
          {data.status === 'DELIVERED' && data.deliveredAt && (
            <p className="mb-4 text-sm font-medium text-success">
              Delivered at {formatTime(data.deliveredAt)}
            </p>
          )}
          {data.status === 'CANCELLED' && (
            <p className="mb-4 text-sm text-destructive">
              Cancelled{data.cancelReason ? `: ${data.cancelReason}` : ''}
            </p>
          )}
          <Timeline order={data} />
        </section>

        <section aria-label="Order details" className="space-y-4">
          <ul className="divide-y rounded-xl border bg-card">
            {data.items.map((item) => (
              <li key={item.dishId} className="flex items-center gap-3 p-4 text-sm">
                <VegMark vegType={item.vegType} />
                <span className="flex-1">
                  {item.quantity} × {item.name}
                </span>
                <span>{formatRupees(item.lineTotalRupees)}</span>
              </li>
            ))}
            <li className="flex justify-between p-4 font-bold">
              <span>Total</span>
              <span>{formatRupees(data.totalRupees)}</span>
            </li>
          </ul>
          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {[
              data.deliveryAddress.label,
              data.deliveryAddress.line1,
              data.deliveryAddress.city,
            ].join(', ')}
          </p>
          <div className="flex flex-wrap gap-2">
            {data.cancellable && (
              <Button
                variant="outline"
                className="text-destructive"
                onClick={() => setConfirmCancel(true)}
              >
                Cancel order
              </Button>
            )}
            <Button
              variant="outline"
              disabled={reorder.pendingRef === data.id}
              onClick={() => reorder.run(data.id)}
            >
              <RotateCcw aria-hidden="true" />
              Order again
            </Button>
          </div>
          {active && !data.cancellable && (
            <p className="text-xs text-muted-foreground">
              Orders can only be cancelled before the kitchen starts preparing them.
            </p>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title="Cancel this order?"
        description="You can cancel until the restaurant starts preparing it."
        confirmLabel="Cancel order"
        cancelLabel="Keep order"
        destructive
        busy={cancel.isPending}
        onConfirm={() =>
          cancel.mutate(
            { ref: orderRef },
            {
              onSuccess: () => toast.success('Order cancelled'),
              onError: (error) => toast.error(errorMessage(error)),
              onSettled: () => setConfirmCancel(false),
            },
          )
        }
      />
    </div>
  );
}
