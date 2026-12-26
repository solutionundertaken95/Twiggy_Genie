import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { CatalogMetaDto, MenuDto, Page, RestaurantSummaryDto } from '@twiggy/shared';
import { apiFetch, toQueryString } from '@/lib/api';

export interface RestaurantFilters {
  q?: string;
  city?: string;
  cuisine?: string;
  sort?: 'relevance' | 'rating' | 'price' | 'eta';
  spice?: 'mild' | 'medium' | 'spicy';
  vegType?: 'veg' | 'egg' | 'nonveg';
  maxPrice?: number;
  openOnly?: boolean;
  page?: number;
}

export function useCatalogMeta() {
  return useQuery({
    queryKey: ['meta'],
    queryFn: () => apiFetch<CatalogMetaDto>('/api/meta'),
    staleTime: Infinity,
  });
}

export function useRestaurants(filters: RestaurantFilters) {
  return useQuery({
    queryKey: ['restaurants', filters],
    queryFn: () =>
      apiFetch<Page<RestaurantSummaryDto>>(
        `/api/restaurants${toQueryString({ ...filters, pageSize: 12 })}`,
      ),
    // Keep the old results on screen while a new filter loads (no flashing grid).
    placeholderData: keepPreviousData,
  });
}

export function useMenu(restaurantId: string, q: string) {
  return useQuery({
    queryKey: ['menu', restaurantId, q],
    queryFn: () =>
      apiFetch<MenuDto>(`/api/restaurants/${restaurantId}/menu${toQueryString({ q })}`),
    placeholderData: keepPreviousData,
  });
}
