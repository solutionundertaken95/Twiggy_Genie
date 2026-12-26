import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { GenieConversationSummaryDto, GenieDataParts, GenieStateDto } from '@twiggy/shared';
import type { UIMessage } from 'ai';
import { apiFetch, apiSend } from '@/lib/api';

/** Our data parts as a plain object type (UIMessage needs an index-signature-compatible type). */
export type GenieData = { [K in keyof GenieDataParts]: GenieDataParts[K] };
export type GenieMessage = UIMessage<unknown, GenieData>;

export interface GenieConversationDto {
  id: string;
  title: string;
  messages: GenieMessage[];
  state: GenieStateDto;
}

export const conversationsKey = ['genie', 'conversations'] as const;
export const conversationKey = (id: string) => ['genie', 'conversation', id] as const;

export function fetchConversation(id: string) {
  return apiFetch<GenieConversationDto>(`/api/genie/conversations/${id}`);
}

export function useConversations() {
  return useQuery({
    queryKey: conversationsKey,
    queryFn: () => apiFetch<GenieConversationSummaryDto[]>('/api/genie/conversations'),
  });
}

export function useDeleteConversation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiSend<void>('DELETE', `/api/genie/conversations/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: conversationsKey }),
  });
}
