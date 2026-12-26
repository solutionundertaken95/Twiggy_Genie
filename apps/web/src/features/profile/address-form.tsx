import { zodResolver } from '@hookform/resolvers/zod';
import { CITIES, type AddressDto, type City } from '@twiggy/shared';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import type { AddressInput } from './profile-api';

const addressSchema = z.object({
  label: z.string().trim().min(1, 'Give it a name, e.g. Home').max(40),
  line1: z.string().trim().min(1, 'Enter the street address').max(200),
  line2: z.string().trim().max(200),
  area: z.string().trim().max(100),
  city: z.enum(CITIES),
  pincode: z
    .string()
    .trim()
    .regex(/^(\d{6})?$/, 'Pincode must be 6 digits'),
  isDefault: z.boolean(),
});
type AddressValues = z.infer<typeof addressSchema>;

const orNull = (value: string) => (value === '' ? null : value);

/** Add or edit a delivery address. Orders are delivered to the default address in the order's city. */
export function AddressForm({
  address,
  defaultCity,
  busy,
  onSubmit,
  onCancel,
}: {
  address?: AddressDto;
  defaultCity: City;
  busy: boolean;
  onSubmit: (input: AddressInput) => void;
  onCancel: () => void;
}) {
  const form = useForm<AddressValues>({
    resolver: zodResolver(addressSchema),
    defaultValues: {
      label: address?.label ?? 'Home',
      line1: address?.line1 ?? '',
      line2: address?.line2 ?? '',
      area: address?.area ?? '',
      city: address?.city ?? defaultCity,
      pincode: address?.pincode ?? '',
      isDefault: address?.isDefault ?? true,
    },
  });
  const { errors } = form.formState;

  const submit = form.handleSubmit((values) =>
    onSubmit({
      label: values.label,
      line1: values.line1,
      line2: orNull(values.line2),
      area: orNull(values.area),
      city: values.city,
      pincode: orNull(values.pincode),
      isDefault: values.isDefault,
    }),
  );

  return (
    <form
      onSubmit={(event) => void submit(event)}
      noValidate
      className="space-y-4 rounded-xl border bg-card p-4"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="label" label="Label" error={errors.label?.message}>
          <Input id="label" {...form.register('label')} />
        </Field>
        <Field id="address-city" label="City">
          <NativeSelect id="address-city" {...form.register('city')}>
            {CITIES.map((city) => (
              <option key={city} value={city}>
                {city}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <Field id="line1" label="Address" error={errors.line1?.message}>
        <Input id="line1" autoComplete="address-line1" {...form.register('line1')} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field id="line2" label="Flat / landmark">
          <Input id="line2" autoComplete="address-line2" {...form.register('line2')} />
        </Field>
        <Field id="area" label="Area">
          <Input id="area" {...form.register('area')} />
        </Field>
        <Field id="pincode" label="Pincode" error={errors.pincode?.message}>
          <Input
            id="pincode"
            inputMode="numeric"
            autoComplete="postal-code"
            {...form.register('pincode')}
          />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="accent-primary" {...form.register('isDefault')} />
        Use as my default address in this city
      </label>
      <div className="flex gap-2">
        <Button type="submit" disabled={busy}>
          {address ? 'Save address' : 'Add address'}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
