import { useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { ApiRequestError, errorMessage } from '@/lib/api';
import { useAddToCart, type AddToCartInput } from './cart-api';

type Pending = {
  input: AddToCartInput;
  dishName: string;
  kind: 'replace' | 'budget';
  message: string;
} | null;

/**
 * Adding a dish can be refused for two reasons the user may override, each only
 * after an explicit click in a dialog:
 * - CART_RESTAURANT_CONFLICT → "start a new cart?" → retry with replaceCart
 * - BUDGET_EXCEEDED          → "go over budget?"   → retry with allowOverBudget
 * Safety refusals (diet, allergens, closed restaurant) can never be overridden.
 */
export function useAddToCartFlow() {
  const navigate = useNavigate();
  const mutation = useAddToCart();
  const [pending, setPending] = useState<Pending>(null);

  const add = (input: AddToCartInput, dishName: string) => {
    mutation.mutate(input, {
      onSuccess: () => {
        setPending(null);
        toast.success(`${dishName} added to your cart`);
      },
      onError: (error) => {
        setPending(null);
        if (!(error instanceof ApiRequestError)) {
          toast.error(errorMessage(error));
          return;
        }
        switch (error.code) {
          case 'CART_RESTAURANT_CONFLICT':
            setPending({
              input: { ...input, replaceCart: true },
              dishName,
              kind: 'replace',
              message: error.message,
            });
            return;
          case 'BUDGET_EXCEEDED':
            setPending({
              input: { ...input, allowOverBudget: true },
              dishName,
              kind: 'budget',
              message: error.message,
            });
            return;
          case 'UNAUTHENTICATED':
            void navigate(`/login?next=${encodeURIComponent(window.location.pathname)}`);
            return;
          case 'PROFILE_REQUIRED':
            void navigate(`/onboarding?next=${encodeURIComponent(window.location.pathname)}`);
            return;
          default:
            toast.error(error.message);
        }
      },
    });
  };

  const dialog = (
    <ConfirmDialog
      open={pending !== null}
      onOpenChange={(open) => !open && setPending(null)}
      busy={mutation.isPending}
      title={pending?.kind === 'replace' ? 'Start a new cart?' : 'Go over your budget?'}
      description={
        pending?.kind === 'replace'
          ? `${pending.message} Your current cart will be emptied.`
          : `${pending?.message ?? ''} You can add it anyway for this order only; your saved budget stays the same.`
      }
      confirmLabel={pending?.kind === 'replace' ? 'Start new cart' : 'Add anyway'}
      onConfirm={() => pending && add(pending.input, pending.dishName)}
    />
  );

  return {
    add,
    dialog,
    addingDishId: mutation.isPending ? mutation.variables.dishId : null,
  };
}
