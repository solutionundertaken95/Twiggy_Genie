import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  OrderDto,
  OrderPreviewDto,
  OrderSummaryDto,
  Page,
  ReorderResultDto,
} from '@twiggy/shared';
import { apiFetch, apiSend } from '@/lib/api';
import { cartKey } from '@/features/cart/cart-api';

// Status changes arrive over SSE (see use-live-events). This slow poll is only a safety net
// for a dropped stream.
const ACTIVE_POLL_MS = 30_000;

export function useOrders(page: number) {
  return useQuery({
    queryKey: ['orders', page],
    queryFn: () => apiFetch<Page<OrderSummaryDto>>(`/api/orders?page=${page}&pageSize=10`),
  });
}

/** Order tracking: live via SSE, plus a slow poll while the order is still moving. */
export function useOrder(ref: string) {
  return useQuery({
    queryKey: ['order', ref],
    queryFn: () => apiFetch<OrderDto>(`/api/orders/${ref}`),
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'DELIVERED' || status === 'CANCELLED' ? false : ACTIVE_POLL_MS;
    },
  });
}

export function usePreviewOrder() {
  return useMutation({
    mutationFn: (input: { allowOverBudget?: boolean }) =>
      apiSend<OrderPreviewDto>('POST', '/api/checkout/preview', input),
  });
}

export function usePlaceOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { confirmationId: string; confirmHighValue?: boolean }) =>
      apiSend<OrderDto>('POST', '/api/orders', input),
    onSuccess: async (order) => {
      queryClient.setQueryData(['order', order.id], order);
      await queryClient.invalidateQueries({ queryKey: cartKey });
      await queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
  });
}

export function useCancelOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ ref, reason }: { ref: string; reason?: string }) =>
      apiSend<OrderDto>('POST', `/api/orders/${ref}/cancel`, { reason }),
    onSuccess: async (order, { ref }) => {
      queryClient.setQueryData(['order', ref], order);
      await queryClient.invalidateQueries({ queryKey: ['orders'] });
    },
  });
}

export function useReorder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ ref, allowOverBudget }: { ref: string; allowOverBudget?: boolean }) =>
      apiSend<ReorderResultDto>('POST', `/api/orders/${ref}/reorder`, { allowOverBudget }),
    onSuccess: (result) => queryClient.setQueryData(cartKey, result.cart),
  });
}
