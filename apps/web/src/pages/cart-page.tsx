import { CircleAlert, ShoppingBag, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { cn } from 'cn';
import { EmptyState, ErrorState, LoadingState, PageHeader } from '@/components/system/page-states';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { useCart, useClearCart, useRemoveFromCart, useSetQuantity } from '@/features/cart/cart-api';
import { QuantityStepper } from '@/features/cart/quantity-stepper';
import { VegMark } from '@/features/catalog/dish-badges';
import { ApiRequestError, errorMessage } from '@/lib/api';
import { formatMinutes, formatRupees } from '@/lib/format';

/** Warnings that make checkout impossible until the user fixes the cart. Over-budget can be approved at checkout. */
const BLOCKING = new Set(['UNSAFE_ITEM', 'UNAVAILABLE_ITEM', 'RESTAURANT_CLOSED']);

export function CartPage() {
  const cart = useCart();
  const setQuantity = useSetQuantity();
  const remove = useRemoveFromCart();
  const clear = useClearCart();
  const [overBudget, setOverBudget] = useState<{
    dishId: string;
    quantity: number;
    message: string;
  } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  if (cart.isPending) return <LoadingState label="Loading cart…" />;
  if (cart.isError)
    return (
      <div className="px-4 py-10">
        <ErrorState error={cart.error} onRetry={() => void cart.refetch()} />
      </div>
    );

  const data = cart.data;
  if (data.itemCount === 0) {
    return (
      <div className="px-4 py-16">
        <EmptyState icon={ShoppingBag} title="Your cart is empty">
          <p className="text-sm text-muted-foreground">
            Browse restaurants or ask Genie for ideas.
          </p>
          <div className="flex gap-2">
            <Button asChild>
              <Link to="/restaurants">Browse</Link>
            </Button>
            <Button asChild variant="outline" className="border-genie text-genie">
              <Link to="/genie">Ask Genie</Link>
            </Button>
          </div>
        </EmptyState>
      </div>
    );
  }

  const changeQuantity = (dishId: string, quantity: number, allowOverBudget = false) =>
    setQuantity.mutate(
      { dishId, quantity, allowOverBudget },
      {
        onSuccess: () => setOverBudget(null),
        onError: (error) => {
          if (error instanceof ApiRequestError && error.code === 'BUDGET_EXCEEDED') {
            setOverBudget({ dishId, quantity, message: error.message });
          } else {
            toast.error(errorMessage(error));
          }
        },
      },
    );

  const blocked = data.warnings.some((w) => BLOCKING.has(w.code));
  const busy = setQuantity.isPending || remove.isPending || clear.isPending;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <PageHeader
        title="Your cart"
        description={
          data.restaurant && (
            <>
              From{' '}
              <Link
                to={`/restaurants/${data.restaurant.id}`}
                className="font-medium text-foreground hover:text-primary"
              >
                {data.restaurant.name}
              </Link>
            </>
          )
        }
        actions={
          <Button variant="ghost" size="sm" onClick={() => setConfirmClear(true)} disabled={busy}>
            <Trash2 aria-hidden="true" />
            Clear cart
          </Button>
        }
      />

      {data.warnings.length > 0 && (
        <ul className="mb-4 space-y-2">
          {data.warnings.map((warning, i) => (
            <li
              key={`${warning.code}-${warning.dishId ?? i}`}
              role="alert"
              className={cn(
                'flex items-start gap-2 rounded-md px-3 py-2 text-sm',
                BLOCKING.has(warning.code) ? 'bg-destructive/10 text-destructive' : 'bg-warning/15',
              )}
            >
              <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              {warning.message}
            </li>
          ))}
        </ul>
      )}

      <ul className="divide-y rounded-xl border bg-card">
        {data.items.map((item) => (
          <li key={item.dishId} className="flex items-center gap-3 p-4">
            <VegMark vegType={item.vegType} />
            <div className="min-w-0 flex-1">
              <p className="font-medium">{item.name}</p>
              <p className="text-sm text-muted-foreground">
                {formatRupees(item.unitPriceRupees)} each
              </p>
            </div>
            <QuantityStepper
              name={item.name}
              quantity={item.quantity}
              disabled={busy}
              onChange={(quantity) =>
                quantity === 0 ? remove.mutate(item.dishId) : changeQuantity(item.dishId, quantity)
              }
            />
            <span className="w-20 text-right font-semibold">
              {formatRupees(item.lineTotalRupees)}
            </span>
          </li>
        ))}
      </ul>

      <section
        aria-label="Summary"
        className="mt-4 space-y-2 rounded-xl border bg-card p-4 text-sm"
      >
        <div className="flex justify-between">
          <span className="text-muted-foreground">Subtotal</span>
          <span>{formatRupees(data.subtotalRupees)}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">Delivery fee and taxes</span>
          <span>None</span>
        </div>
        <div className="flex justify-between border-t pt-2 text-base font-bold">
          <span>Total</span>
          <span>{formatRupees(data.totalRupees)}</span>
        </div>
        {data.etaMinutes !== null && (
          <p className="text-muted-foreground">
            Estimated delivery in {formatMinutes(data.etaMinutes)}
          </p>
        )}
        {data.budget && (
          <div>
            <div className="mt-2 flex justify-between text-xs text-muted-foreground">
              <span>Budget {formatRupees(data.budget.limitRupees)}</span>
              <span>
                {data.budget.exceeded
                  ? `${formatRupees(data.totalRupees - data.budget.limitRupees)} over`
                  : `${formatRupees(data.budget.remainingRupees)} left`}
              </span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
              <div
                className={cn(
                  'h-full rounded-full',
                  data.budget.exceeded ? 'bg-destructive' : 'bg-success',
                )}
                style={{
                  width: `${Math.min(100, (data.totalRupees / data.budget.limitRupees) * 100)}%`,
                }}
              />
            </div>
          </div>
        )}
      </section>

      <Button asChild={!blocked} size="lg" className="mt-6 w-full" disabled={blocked}>
        {blocked ? (
          <span>Fix the items above to continue</span>
        ) : (
          <Link to="/checkout">Review order</Link>
        )}
      </Button>

      <ConfirmDialog
        open={overBudget !== null}
        onOpenChange={(open) => !open && setOverBudget(null)}
        title="Go over your budget?"
        description={`${overBudget?.message ?? ''} This applies to this cart only.`}
        confirmLabel="Yes, go over budget"
        busy={setQuantity.isPending}
        onConfirm={() => overBudget && changeQuantity(overBudget.dishId, overBudget.quantity, true)}
      />
      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title="Clear your cart?"
        description="All items will be removed."
        confirmLabel="Clear cart"
        destructive
        busy={clear.isPending}
        onConfirm={() => clear.mutate(undefined, { onSettled: () => setConfirmClear(false) })}
      />
    </div>
  );
}
