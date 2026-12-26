import { ReceiptText, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/system/page-states';
import { Button } from '@/components/ui/button';
import { useOrders } from '@/features/orders/orders-api';
import { OrderStatusBadge } from '@/features/orders/order-status-badge';
import { useReorderFlow } from '@/features/orders/use-reorder-flow';
import { formatDateTime, formatRupees } from '@/lib/format';

export function OrdersPage() {
  const [page, setPage] = useState(1);
  const orders = useOrders(page);
  const reorder = useReorderFlow();

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <PageHeader title="Your orders" />
      {orders.isPending && <LoadingState label="Loading orders…" />}
      {orders.isError && <ErrorState error={orders.error} onRetry={() => void orders.refetch()} />}
      {orders.data?.items.length === 0 && (
        <EmptyState icon={ReceiptText} title="No orders yet">
          <Button asChild>
            <Link to="/restaurants">Find something to eat</Link>
          </Button>
        </EmptyState>
      )}

      <ul className="space-y-3">
        {orders.data?.items.map((order) => (
          <li key={order.id} className="rounded-xl border bg-card p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link to={`/orders/${order.id}`} className="font-semibold hover:text-primary">
                  {order.restaurant.name}
                </Link>
                <p className="text-sm text-muted-foreground">
                  {order.code} · {formatDateTime(order.placedAt)} · {order.itemCount} item
                  {order.itemCount === 1 ? '' : 's'} · {formatRupees(order.totalRupees)}
                </p>
              </div>
              <OrderStatusBadge status={order.status} />
            </div>
            <div className="mt-3 flex gap-2">
              <Button asChild size="sm" variant="outline">
                <Link to={`/orders/${order.id}`}>
                  {order.status === 'DELIVERED' || order.status === 'CANCELLED'
                    ? 'Details'
                    : 'Track'}
                </Link>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={reorder.pendingRef === order.id}
                onClick={() => reorder.run(order.id)}
              >
                <RotateCcw aria-hidden="true" />
                Order again
              </Button>
            </div>
          </li>
        ))}
      </ul>

      {orders.data && orders.data.totalPages > 1 && (
        <nav aria-label="Pages" className="mt-6 flex items-center justify-center gap-3">
          <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span className="text-sm text-muted-foreground">
            Page {orders.data.page} of {orders.data.totalPages}
          </span>
          <Button
            variant="outline"
            disabled={page >= orders.data.totalPages}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </nav>
      )}
    </div>
  );
}
