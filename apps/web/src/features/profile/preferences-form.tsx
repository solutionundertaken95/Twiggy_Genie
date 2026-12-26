import { zodResolver } from '@hookform/resolvers/zod';
import { ALLERGEN_LABELS, ALLERGENS, CITIES, DIETS, type ProfileDto } from '@twiggy/shared';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { DIET_LABELS } from '@/lib/format';
import type { ProfileUpdate } from './profile-api';

const RUPEES = /^\d+(\.\d{1,2})?$/;

const preferencesSchema = z.object({
  // Plain strings so an unfinished profile can start with "" (nothing chosen yet).
  city: z.string().refine((v) => (CITIES as readonly string[]).includes(v), 'Choose your city'),
  diet: z.string().refine((v) => (DIETS as readonly string[]).includes(v), 'Choose your diet'),
  allergens: z.array(z.enum(ALLERGENS)),
  // Text inputs: empty means "no limit".
  budget: z
    .string()
    .trim()
    .refine(
      (v) => v === '' || (RUPEES.test(v) && Number(v) > 0 && Number(v) <= 100_000),
      'Enter an amount in rupees between 1 and 1,00,000, e.g. 500',
    ),
  maxSpice: z.enum(['', '0', '1', '2', '3', '4', '5']),
});
type PreferencesValues = z.infer<typeof preferencesSchema>;

const DIET_HINTS: Record<string, string> = {
  veg: 'No meat, fish or egg',
  nonveg: 'Everything on the menu',
  jain: 'Vegetarian, Jain-friendly dishes only',
  eggetarian: 'Vegetarian plus egg',
};

function toFormValues(profile: ProfileDto): PreferencesValues {
  return {
    city: profile.city ?? '',
    diet: profile.diet ?? '',
    allergens: profile.allergens,
    budget: profile.budgetRupees === null ? '' : String(profile.budgetRupees),
    maxSpice:
      profile.maxSpiceLevel === null
        ? ''
        : (String(profile.maxSpiceLevel) as PreferencesValues['maxSpice']),
  };
}

/**
 * City, diet, allergies, budget and spice. Shared by onboarding and the profile page.
 * The server re-validates everything; these checks are only for quick feedback.
 */
export function PreferencesForm({
  profile,
  submitLabel,
  busy,
  onSubmit,
}: {
  profile: ProfileDto;
  submitLabel: string;
  busy: boolean;
  onSubmit: (update: ProfileUpdate) => void;
}) {
  const form = useForm<PreferencesValues>({
    resolver: zodResolver(preferencesSchema),
    defaultValues: toFormValues(profile),
  });
  const { errors } = form.formState;
  const selectedDiet = useWatch({ control: form.control, name: 'diet' });

  const submit = form.handleSubmit((values) =>
    onSubmit({
      city: values.city,
      diet: values.diet,
      allergens: values.allergens,
      budgetRupees: values.budget === '' ? null : Number(values.budget),
      maxSpiceLevel: values.maxSpice === '' ? null : Number(values.maxSpice),
    }),
  );

  return (
    <form onSubmit={(event) => void submit(event)} noValidate className="space-y-6">
      <Field id="city" label="City" error={errors.city?.message}>
        <NativeSelect id="city" {...form.register('city')}>
          <option value="" disabled>
            Choose your city
          </option>
          {CITIES.map((city) => (
            <option key={city} value={city}>
              {city}
            </option>
          ))}
        </NativeSelect>
      </Field>

      <fieldset>
        <legend className="text-sm font-medium">Diet</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {DIETS.map((diet) => (
            <label
              key={diet}
              className={cn(
                'flex cursor-pointer flex-col rounded-lg border bg-card p-3 transition-colors has-focus-visible:ring-[3px] has-focus-visible:ring-ring/40',
                selectedDiet === diet ? 'border-primary bg-accent' : 'hover:border-primary/50',
              )}
            >
              <span className="flex items-center gap-2 text-sm font-semibold">
                <input
                  type="radio"
                  value={diet}
                  className="accent-primary"
                  {...form.register('diet')}
                />
                {DIET_LABELS[diet]}
              </span>
              <span className="mt-0.5 pl-5 text-xs text-muted-foreground">{DIET_HINTS[diet]}</span>
            </label>
          ))}
        </div>
        {errors.diet && <p className="mt-2 text-sm text-destructive">{errors.diet.message}</p>}
      </fieldset>

      <fieldset>
        <legend className="text-sm font-medium">Allergies</legend>
        <p className="text-xs text-muted-foreground">
          Dishes containing these are hidden and can never be ordered.
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          {ALLERGENS.map((code) => (
            <label
              key={code}
              className="flex cursor-pointer items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-sm has-checked:border-destructive has-checked:bg-destructive/10 has-checked:text-destructive has-focus-visible:ring-[3px] has-focus-visible:ring-ring/40"
            >
              <input
                type="checkbox"
                value={code}
                className="accent-destructive"
                {...form.register('allergens')}
              />
              {ALLERGEN_LABELS[code]}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          id="budget"
          label="Budget per order (₹)"
          hint="Optional. Leave empty for no limit."
          error={errors.budget?.message}
        >
          <Input
            id="budget"
            inputMode="decimal"
            placeholder="e.g. 500"
            {...form.register('budget')}
          />
        </Field>
        <Field
          id="maxSpice"
          label="Maximum spice"
          hint="Optional. Used by Genie when suggesting dishes."
        >
          <NativeSelect id="maxSpice" {...form.register('maxSpice')}>
            <option value="">No preference</option>
            {[0, 1, 2, 3, 4, 5].map((level) => (
              <option key={level} value={String(level)}>
                {level === 0 ? '0 — not spicy' : `${level} of 5`}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </div>

      <Button type="submit" size="lg" disabled={busy} className="w-full sm:w-auto">
        {submitLabel}
      </Button>
    </form>
  );
}
