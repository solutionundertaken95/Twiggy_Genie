import type { AddressDto } from '@twiggy/shared';
import { MapPin, Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ErrorState, LoadingState, PageHeader } from '@/components/system/page-states';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AddressForm } from '@/features/profile/address-form';
import { InsightsSection } from '@/features/profile/insights-section';
import { McpTokensSection } from '@/features/profile/mcp-tokens-section';
import { PreferencesForm } from '@/features/profile/preferences-form';
import {
  useAddresses,
  useCreateAddress,
  useDeleteAddress,
  useProfile,
  useUpdateAddress,
  useUpdateProfile,
  type AddressInput,
} from '@/features/profile/profile-api';
import { errorMessage } from '@/lib/api';

export function ProfilePage() {
  const profile = useProfile();
  const update = useUpdateProfile();

  if (profile.isPending) return <LoadingState />;
  if (profile.isError)
    return <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <PageHeader
        title="Your profile"
        description={`${profile.data.name} · ${profile.data.email}`}
      />

      <section aria-labelledby="preferences" className="rounded-xl border bg-card p-5 sm:p-6">
        <h2 id="preferences" className="mb-1 text-lg font-semibold">
          Food preferences
        </h2>
        <p className="mb-6 text-sm text-muted-foreground">
          Changing these re-checks your cart, and any order summary you already opened must be
          confirmed again.
        </p>
        <PreferencesForm
          profile={profile.data}
          submitLabel="Save preferences"
          busy={update.isPending}
          onSubmit={(input) =>
            update.mutate(input, {
              onSuccess: () => toast.success('Preferences saved'),
              onError: (error) => toast.error(errorMessage(error)),
            })
          }
        />
      </section>

      {profile.data.city && <AddressesSection defaultCity={profile.data.city} />}
      <InsightsSection />
      <McpTokensSection />
    </div>
  );
}

function AddressesSection({ defaultCity }: { defaultCity: NonNullable<AddressDto['city']> }) {
  const addresses = useAddresses();
  const create = useCreateAddress();
  const updateAddress = useUpdateAddress();
  const remove = useDeleteAddress();
  const [editing, setEditing] = useState<AddressDto | 'new' | null>(null);
  const [deleting, setDeleting] = useState<AddressDto | null>(null);

  const save = (input: AddressInput) => {
    const options = {
      onSuccess: () => {
        toast.success('Address saved');
        setEditing(null);
      },
      onError: (error: unknown) => toast.error(errorMessage(error)),
    };
    if (editing === 'new') create.mutate(input, options);
    else if (editing) updateAddress.mutate({ id: editing.id, ...input }, options);
  };

  return (
    <section aria-labelledby="addresses" className="mt-8">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 id="addresses" className="text-lg font-semibold">
            Delivery addresses
          </h2>
          <p className="text-sm text-muted-foreground">
            Without an address in the order&apos;s city, delivery times are estimated from the city
            centre.
          </p>
        </div>
        {editing === null && (
          <Button variant="outline" size="sm" onClick={() => setEditing('new')}>
            <Plus aria-hidden="true" />
            Add
          </Button>
        )}
      </div>

      {editing === 'new' && (
        <AddressForm
          defaultCity={defaultCity}
          busy={create.isPending}
          onSubmit={save}
          onCancel={() => setEditing(null)}
        />
      )}

      {addresses.isPending && <LoadingState label="Loading addresses…" />}
      {addresses.isError && (
        <ErrorState error={addresses.error} onRetry={() => void addresses.refetch()} />
      )}
      {addresses.data?.length === 0 && editing === null && (
        <p className="rounded-xl border border-dashed bg-card p-6 text-center text-sm text-muted-foreground">
          No saved addresses yet.
        </p>
      )}

      <ul className="mt-3 space-y-3">
        {addresses.data?.map((address) =>
          editing !== 'new' && editing?.id === address.id ? (
            <li key={address.id}>
              <AddressForm
                address={address}
                defaultCity={defaultCity}
                busy={updateAddress.isPending}
                onSubmit={save}
                onCancel={() => setEditing(null)}
              />
            </li>
          ) : (
            <li key={address.id} className="flex items-start gap-3 rounded-xl border bg-card p-4">
              <MapPin aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 font-semibold">
                  {address.label}
                  {address.isDefault && <Badge variant="secondary">Default</Badge>}
                </p>
                <p className="text-sm text-muted-foreground">
                  {[address.line1, address.line2, address.area, address.city, address.pincode]
                    .filter(Boolean)
                    .join(', ')}
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                {!address.isDefault && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Make ${address.label} the default`}
                    title="Make default"
                    onClick={() =>
                      updateAddress.mutate(
                        { id: address.id, isDefault: true },
                        { onError: (error) => toast.error(errorMessage(error)) },
                      )
                    }
                  >
                    <Star aria-hidden="true" />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Edit ${address.label}`}
                  onClick={() => setEditing(address)}
                >
                  <Pencil aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Delete ${address.label}`}
                  onClick={() => setDeleting(address)}
                >
                  <Trash2 aria-hidden="true" />
                </Button>
              </div>
            </li>
          ),
        )}
      </ul>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete this address?"
        description={deleting ? `${deleting.label}: ${deleting.line1}` : ''}
        confirmLabel="Delete"
        destructive
        busy={remove.isPending}
        onConfirm={() =>
          deleting &&
          remove.mutate(deleting.id, {
            onSuccess: () => {
              toast.success('Address deleted');
              setDeleting(null);
            },
            onError: (error) => toast.error(errorMessage(error)),
          })
        }
      />
    </section>
  );
}
