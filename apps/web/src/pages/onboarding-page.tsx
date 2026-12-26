import { useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { ErrorState, LoadingState } from '@/components/system/page-states';
import { safeNextPath } from '@/lib/safe-next';
import { PreferencesForm } from '@/features/profile/preferences-form';
import { useProfile, useUpdateProfile } from '@/features/profile/profile-api';
import { errorMessage } from '@/lib/api';

/** First-run setup: city and diet are required before anything can be ordered. */
export function OnboardingPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const profile = useProfile();
  const update = useUpdateProfile();
  const next = safeNextPath(params.get('next'));

  if (profile.isPending) return <LoadingState />;
  if (profile.isError)
    return <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />;

  return (
    <section className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
      <p className="text-sm font-semibold text-primary">Step 1 of 1</p>
      <h1 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">
        Tell us how you eat
      </h1>
      <p className="mt-2 text-muted-foreground">
        Twiggy and Genie use this to show only dishes that are safe for you. You can change it any
        time in your profile.
      </p>
      <div className="mt-8">
        <PreferencesForm
          profile={profile.data}
          submitLabel={profile.data.onboarded ? 'Save and continue' : 'Start ordering'}
          busy={update.isPending}
          onSubmit={(input) =>
            update.mutate(input, {
              onSuccess: () => {
                toast.success('Preferences saved');
                void navigate(next, { replace: true });
              },
              onError: (error) => toast.error(errorMessage(error)),
            })
          }
        />
      </div>
    </section>
  );
}
