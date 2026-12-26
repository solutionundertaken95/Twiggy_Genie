import type { OrderPreviewDto } from '@twiggy/shared';
import { Clock, MapPin, ShieldCheck, Wallet } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { ErrorState, LoadingState, PageHeader } from '@/components/system/page-states';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { VegMark } from '@/features/catalog/dish-badges';
import { usePlaceOrder, usePreviewOrder } from '@/features/orders/orders-api';
import { ApiRequestError, errorMessage } from '@/lib/api';
import { formatMinutes, formatRupees } from '@/lib/format';

/** These mean the preview no longer matches the cart or profile: fetch a fresh one. */
const STALE_PREVIEW = new Set([
  'CART_CHANGED',
  'PROFILE_CHANGED',
  'CONFIRMATION_EXPIRED',
  'CONFIRMATION_INVALID',
  'CONFIRMATION_ALREADY_USED',
]);

function useSecondsLeft(expiresAt: string | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  return expiresAt ? Math.max(0, Math.round((Date.parse(expiresAt) - now) / 1000)) : 0;
}

/**
 * Checkout is two server calls:
 *  1. POST /api/checkout/preview → the exact order + a single-use confirmation id (5 min).
 *  2. POST /api/orders { confirmationId } → places exactly what was previewed.
 * Orders above ₹2,000 get a second confirmation that the server asks for.
 */
export function CheckoutPage() {
  const navigate = useNavigate();
  const preview = usePreviewOrder();
  const place = usePlaceOrder();
  const [allowOverBudget, setAllowOverBudget] = useState(false);
  const [highValuePrompt, setHighValuePrompt] = useState<string | null>(null);
  const started = useRef(false);

  const loadPreview = (approveOverBudget = allowOverBudget) => {
    setAllowOverBudget(approveOverBudget);
    preview.mutate({ allowOverBudget: approveOverBudget });
  };

  useEffect(() => {
    // Run once on arrival (guards against React StrictMode's double effect in development).
    if (started.current) return;
    started.current = true;
    preview.mutate({ allowOverBudget: false });
  }, [preview]);

  const data: OrderPreviewDto | undefined = preview.data;
  const secondsLeft = useSecondsLeft(data?.expiresAt);

  const placeOrder = (confirmHighValue: boolean) => {
    if (!data) return;
    place.mutate(
      { confirmationId: data.confirmationId, confirmHighValue },
      {
        onSuccess: (order) => {
          toast.success(`Order ${order.code} placed`);
          void navigate(`/orders/${order.id}`, { replace: true });
        },
        onError: (error) => {
          if (!(error instanceof ApiRequestError)) {
            toast.error(errorMessage(error));
          } else if (error.code === 'HIGH_VALUE_CONFIRMATION_REQUIRED') {
            setHighValuePrompt(error.message);
          } else if (STALE_PREVIEW.has(error.code)) {
            setHighValuePrompt(null);
            toast.info(`${error.message} We refreshed your order summary.`);
            loadPreview();
          } else {
            setHighValuePrompt(null);
            toast.error(error.message);
          }
        },
      },
    );
  };

  if (preview.isError) {
    const error = preview.error;
    if (error instanceof ApiRequestError && error.code === 'BUDGET_EXCEEDED') {
      return (
        <div className="mx-auto max-w-md px-4 py-16">
          <div className="rounded-xl border bg-card p-6 text-center">
            <Wallet aria-hidden="true" className="mx-auto size-8 text-warning" />
            <h1 className="mt-3 text-lg font-semibold">This order is over your budget</h1>
            <p className="mt-2 text-sm text-muted-foreground">{error.message}</p>
            <div className="mt-6 flex flex-col gap-2">
              <Button onClick={() => loadPreview(true)}>
                Approve going over budget for this order
              </Button>
              <Button asChild variant="outline">
                <Link to="/cart">Edit cart instead</Link>
              </Button>
            </div>
          </div>
        </div>
      );
    }
    return (
      <div className="px-4 py-16">
        <ErrorState error={error} onRetry={() => loadPreview()} />
        <p className="mt-4 text-center">
          <Link to="/cart" className="text-sm font-medium text-primary hover:underline">
            Back to cart
          </Link>
        </p>
      </div>
    );
  }
  if (!data) return <LoadingState label="Preparing your order summary…" />;

  const expired = secondsLeft === 0;

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
      <PageHeader title="Review your order" description={`From ${data.restaurant.name}`} />

      <section className="space-y-4">
        <div className="rounded-xl border bg-card p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <MapPin aria-hidden="true" className="size-4 text-primary" />
            Deliver to {data.deliveryAddress.label}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {[
              data.deliveryAddress.line1,
              data.deliveryAddress.line2,
              data.deliveryAddress.area,
              data.deliveryAddress.city,
            ]
              .filter(Boolean)
              .join(', ')}
          </p>
          {!data.deliveryAddress.exactLocation && (
            <p className="mt-1 text-xs text-muted-foreground">
              No saved address here, so the time is estimated from the city centre.{' '}
              <Link to="/profile" className="text-primary hover:underline">
                Add one
              </Link>
            </p>
          )}
        </div>

        <ul className="divide-y rounded-xl border bg-card">
          {data.items.map((item) => (
            <li key={item.dishId} className="flex items-center gap-3 p-4 text-sm">
              <VegMark vegType={item.vegType} />
              <span className="flex-1">
                {item.quantity} × {item.name}
              </span>
              <span className="font-medium">{formatRupees(item.lineTotalRupees)}</span>
            </li>
          ))}
          <li className="flex justify-between p-4 text-base font-bold">
            <span>
              Total ({data.itemCount} item{data.itemCount === 1 ? '' : 's'})
            </span>
            <span>{formatRupees(data.totalRupees)}</span>
          </li>
        </ul>

        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Clock aria-hidden="true" className="size-4" />
            Arrives in about {formatMinutes(data.etaMinutes)}
          </span>
          <span className="inline-flex items-center gap-1">
            <ShieldCheck aria-hidden="true" className="size-4 text-success" />
            Checked against your diet and allergies
          </span>
          {data.budget?.overBudgetApproved && <span>Over budget: approved by you</span>}
        </div>
      </section>

      <div className="mt-6 space-y-2">
        {expired ? (
          <Button
            size="lg"
            className="w-full"
            onClick={() => loadPreview()}
            disabled={preview.isPending}
          >
            Summary expired, refresh it
          </Button>
        ) : (
          <Button
            size="lg"
            className="w-full"
            onClick={() => placeOrder(false)}
            disabled={place.isPending || preview.isPending}
          >
            Place order · {formatRupees(data.totalRupees)}
          </Button>
        )}
        <p className="text-center text-xs text-muted-foreground" aria-live="polite">
          {expired
            ? 'Order summaries are valid for 5 minutes.'
            : `This summary is valid for ${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, '0')}. Pay on delivery (demo: no payment is taken).`}
        </p>
      </div>

      <ConfirmDialog
        open={highValuePrompt !== null}
        onOpenChange={(open) => !open && setHighValuePrompt(null)}
        title={`Confirm a ${formatRupees(data.totalRupees)} order`}
        description={highValuePrompt ?? ''}
        confirmLabel="Yes, place this order"
        busy={place.isPending}
        onConfirm={() => placeOrder(true)}
      />
    </div>
  );
}
