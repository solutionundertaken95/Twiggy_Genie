import { ALLERGEN_LABELS, type Allergen, type VegType } from '@twiggy/shared';
import { Flame } from 'lucide-react';
import { cn } from 'cn';

const VEG_STYLES: Record<VegType, { label: string; className: string }> = {
  veg: { label: 'Vegetarian', className: 'border-green-600 text-green-600' },
  egg: { label: 'Contains egg', className: 'border-amber-500 text-amber-500' },
  nonveg: { label: 'Non-vegetarian', className: 'border-red-600 text-red-600' },
};

/** The familiar Indian food mark: a dot in a square, green / amber / red. */
export function VegMark({ vegType, className }: { vegType: VegType; className?: string }) {
  const style = VEG_STYLES[vegType];
  return (
    <span
      role="img"
      aria-label={style.label}
      title={style.label}
      className={cn(
        'inline-flex size-4 shrink-0 items-center justify-center rounded-[3px] border-[1.5px]',
        style.className,
        className,
      )}
    >
      <span className="size-2 rounded-full bg-current" />
    </span>
  );
}

export function SpiceLevel({ level }: { level: number }) {
  if (level === 0) return <span className="text-xs text-muted-foreground">Not spicy</span>;
  return (
    <span
      role="img"
      aria-label={`Spice level ${level} of 5`}
      title={`Spice ${level}/5`}
      className="inline-flex items-center"
    >
      {Array.from({ length: 5 }, (_, i) => (
        <Flame
          key={i}
          aria-hidden="true"
          className={cn('size-3.5', i < level ? 'text-primary' : 'text-border')}
        />
      ))}
    </span>
  );
}

export function AllergenList({ allergens }: { allergens: Allergen[] }) {
  if (allergens.length === 0) {
    return <span className="text-xs text-muted-foreground">No listed allergens</span>;
  }
  return (
    <span className="text-xs text-muted-foreground">
      Contains: {allergens.map((a) => ALLERGEN_LABELS[a]).join(', ')}
    </span>
  );
}
