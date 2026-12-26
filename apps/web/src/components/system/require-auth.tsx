import { Navigate, Outlet, useLocation } from 'react-router';
import { useSession } from '@/features/auth/use-session';
import { useProfile } from '@/features/profile/profile-api';
import { ErrorState, LoadingState } from './page-states';

/** Route guard: signed-in users only. Others go to /login and come back afterwards. */
export function RequireAuth() {
  const location = useLocation();
  const session = useSession();
  if (session.isPending) return <LoadingState />;
  if (session.isError)
    return <ErrorState error={session.error} onRetry={() => void session.refetch()} />;
  if (!session.data) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }
  return <Outlet />;
}

/** Route guard: ordering needs a city and diet first, so unfinished profiles go to onboarding. */
export function RequireOnboarded() {
  const location = useLocation();
  const profile = useProfile();
  if (profile.isPending) return <LoadingState />;
  if (profile.isError)
    return <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />;
  if (!profile.data.onboarded) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/onboarding?next=${next}`} replace />;
  }
  return <Outlet />;
}
