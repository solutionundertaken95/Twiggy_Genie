import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getSession, signIn, signOut, signUp } from './auth-api';

export const sessionKey = ['session'] as const;

export function useSession() {
  return useQuery({ queryKey: sessionKey, queryFn: getSession, staleTime: 5 * 60_000 });
}

/** After signing in or out, every cached response belongs to someone else: drop them all. */
function useResetOnAuthChange() {
  const queryClient = useQueryClient();
  return async () => {
    queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== 'session' });
    await queryClient.invalidateQueries({ queryKey: sessionKey });
  };
}

export function useSignIn() {
  const reset = useResetOnAuthChange();
  return useMutation({ mutationFn: signIn, onSuccess: reset });
}

export function useSignUp() {
  const reset = useResetOnAuthChange();
  return useMutation({ mutationFn: signUp, onSuccess: reset });
}

export function useSignOut() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: signOut,
    onSuccess: () => {
      queryClient.clear();
      queryClient.setQueryData(sessionKey, null);
    },
  });
}
