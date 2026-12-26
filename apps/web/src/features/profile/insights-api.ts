import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CreatedMcpTokenDto, McpTokenDto, PreferenceInsightsDto } from '@twiggy/shared';
import { apiFetch, apiSend } from '@/lib/api';

export function useInsights() {
  return useQuery({
    queryKey: ['insights'],
    queryFn: () => apiFetch<PreferenceInsightsDto>('/api/me/insights'),
  });
}

const tokensKey = ['mcp-tokens'] as const;

export function useMcpTokens() {
  return useQuery({
    queryKey: tokensKey,
    queryFn: () => apiFetch<McpTokenDto[]>('/api/me/mcp-tokens'),
  });
}

export function useCreateMcpToken() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { label: string; ttlDays: number }) =>
      apiSend<CreatedMcpTokenDto>('POST', '/api/me/mcp-tokens', input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tokensKey }),
  });
}

export function useRevokeMcpToken() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiSend<void>('DELETE', `/api/me/mcp-tokens/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: tokensKey }),
  });
}
