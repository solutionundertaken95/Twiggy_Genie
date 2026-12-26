import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CartDto } from '@twiggy/shared';
import { apiFetch, apiSend } from '@/lib/api';

export const cartKey = ['cart'] as const;

export function useCart(enabled = true) {
  return useQuery({ queryKey: cartKey, queryFn: () => apiFetch<CartDto>('/api/cart'), enabled });
}

/** Every cart endpoint returns the whole updated cart, so we write it straight into the cache. */
function useCartMutation<TInput>(request: (input: TInput) => Promise<CartDto>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: (cart) => queryClient.setQueryData(cartKey, cart),
  });
}

export interface AddToCartInput {
  dishId: string;
  quantity?: number;
  replaceCart?: boolean;
  allowOverBudget?: boolean;
}

export function useAddToCart() {
  return useCartMutation((input: AddToCartInput) =>
    apiSend<CartDto>('POST', '/api/cart/items', input),
  );
}

export function useSetQuantity() {
  return useCartMutation(
    ({
      dishId,
      quantity,
      allowOverBudget,
    }: {
      dishId: string;
      quantity: number;
      allowOverBudget?: boolean;
    }) => apiSend<CartDto>('PATCH', `/api/cart/items/${dishId}`, { quantity, allowOverBudget }),
  );
}

export function useRemoveFromCart() {
  return useCartMutation((dishId: string) =>
    apiSend<CartDto>('DELETE', `/api/cart/items/${dishId}`),
  );
}

export function useClearCart() {
  return useCartMutation(() => apiSend<CartDto>('DELETE', '/api/cart'));
}
