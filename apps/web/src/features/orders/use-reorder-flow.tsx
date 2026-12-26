import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { ApiRequestError, errorMessage } from '@/lib/api';
import { useReorder } from './orders-api';

/** "Order again": copies what is still safe and available into the cart, then opens it. */
export function useReorderFlow() {
  const navigate = useNavigate();
  const reorder = useReorder();
  const run = (ref: string) =>
    reorder.mutate(
      { ref },
      {
        onSuccess: ({ skipped }) => {
          if (skipped.length > 0) {
            toast.warning(`Left out: ${skipped.map((s) => `${s.name} (${s.message})`).join('; ')}`);
          } else {
            toast.success('Items added to your cart');
          }
          void navigate('/cart');
        },
        onError: (error) =>
          toast.error(
            error instanceof ApiRequestError && error.code === 'BUDGET_EXCEEDED'
              ? `${error.message} Open the restaurant to choose fewer items.`
              : errorMessage(error),
          ),
      },
    );
  return { run, pendingRef: reorder.isPending ? reorder.variables.ref : null };
}
