import { useQuery } from '@tanstack/react-query';
import type { HealthStatus } from '@twiggy/shared';
import { apiFetch } from '@/lib/api';

export function useHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: () => apiFetch<HealthStatus>('/api/health'),
    refetchInterval: 30_000,
    retry: 1,
  });
}
