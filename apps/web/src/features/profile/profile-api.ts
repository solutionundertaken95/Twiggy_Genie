import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AddressDto, ProfileDto } from '@twiggy/shared';
import { apiFetch, apiSend } from '@/lib/api';

export interface ProfileUpdate {
  name?: string;
  city?: string;
  diet?: string;
  allergens?: string[];
  budgetRupees?: number | null;
  maxSpiceLevel?: number | null;
  preferredCuisines?: string[];
}

export interface AddressInput {
  label: string;
  line1: string;
  line2?: string | null;
  area?: string | null;
  city: string;
  pincode?: string | null;
  isDefault?: boolean;
}

export function useProfile(enabled = true) {
  return useQuery({
    queryKey: ['profile'],
    queryFn: () => apiFetch<ProfileDto>('/api/me/profile'),
    enabled,
  });
}

/** Diet, allergies, budget and city change what is safe and orderable: refresh everything that depends on them. */
function useInvalidateAfterProfileChange() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all(
      ['profile', 'addresses', 'restaurants', 'restaurant', 'menu', 'cart'].map((key) =>
        queryClient.invalidateQueries({ queryKey: [key] }),
      ),
    );
}

export function useUpdateProfile() {
  const invalidate = useInvalidateAfterProfileChange();
  return useMutation({
    mutationFn: (input: ProfileUpdate) => apiSend<ProfileDto>('PATCH', '/api/me/profile', input),
    onSuccess: invalidate,
  });
}

export function useAddresses(enabled = true) {
  return useQuery({
    queryKey: ['addresses'],
    queryFn: () => apiFetch<AddressDto[]>('/api/me/addresses'),
    enabled,
  });
}

export function useCreateAddress() {
  const invalidate = useInvalidateAfterProfileChange();
  return useMutation({
    mutationFn: (input: AddressInput) => apiSend<AddressDto>('POST', '/api/me/addresses', input),
    onSuccess: invalidate,
  });
}

export function useUpdateAddress() {
  const invalidate = useInvalidateAfterProfileChange();
  return useMutation({
    mutationFn: ({ id, ...input }: Partial<AddressInput> & { id: string }) =>
      apiSend<AddressDto>('PATCH', `/api/me/addresses/${id}`, input),
    onSuccess: invalidate,
  });
}

export function useDeleteAddress() {
  const invalidate = useInvalidateAfterProfileChange();
  return useMutation({
    mutationFn: (id: string) => apiSend<void>('DELETE', `/api/me/addresses/${id}`),
    onSuccess: invalidate,
  });
}
