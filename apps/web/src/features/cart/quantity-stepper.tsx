import { Minus, Plus } from 'lucide-react';
import { MAX_ITEM_QUANTITY } from '@twiggy/shared';
import { Button } from '@/components/ui/button';

export function QuantityStepper({
  name,
  quantity,
  disabled,
  onChange,
}: {
  name: string;
  quantity: number;
  disabled?: boolean;
  onChange: (quantity: number) => void;
}) {
  return (
    <div className="inline-flex items-center rounded-md border border-primary/40 bg-card">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Remove one ${name}`}
        disabled={disabled}
        onClick={() => onChange(quantity - 1)}
      >
        <Minus aria-hidden="true" />
      </Button>
      <span aria-live="polite" className="w-7 text-center text-sm font-semibold">
        {quantity}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Add one more ${name}`}
        disabled={disabled || quantity >= MAX_ITEM_QUANTITY}
        onClick={() => onChange(quantity + 1)}
      >
        <Plus aria-hidden="true" />
      </Button>
    </div>
  );
}
