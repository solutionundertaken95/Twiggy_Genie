import {
  CakeSlice,
  CookingPot,
  Fish,
  Salad,
  Sandwich,
  Soup,
  UtensilsCrossed,
  Wheat,
  type LucideIcon,
} from 'lucide-react';
import { cn } from 'cn';

/**
 * The dataset has no photos, and we never pretend to show the real dish. Each cuisine
 * gets a consistent illustrated tile instead (gradient + icon).
 */
const CUISINE_ART: Record<string, { icon: LucideIcon; className: string }> = {
  'South Indian': { icon: Soup, className: 'from-amber-100 to-orange-200 text-orange-700' },
  Chinese: { icon: UtensilsCrossed, className: 'from-red-100 to-rose-200 text-rose-700' },
  Biryani: { icon: CookingPot, className: 'from-yellow-100 to-amber-200 text-amber-800' },
  'Street Food': { icon: Sandwich, className: 'from-orange-100 to-amber-200 text-orange-800' },
  Healthy: { icon: Salad, className: 'from-lime-100 to-green-200 text-green-800' },
  Desserts: { icon: CakeSlice, className: 'from-pink-100 to-fuchsia-200 text-fuchsia-800' },
  'North Indian': { icon: Wheat, className: 'from-orange-100 to-red-200 text-red-800' },
  Seafood: { icon: Fish, className: 'from-sky-100 to-cyan-200 text-cyan-800' },
};

const FALLBACK = { icon: UtensilsCrossed, className: 'from-slate-100 to-slate-200 text-slate-600' };

export function CuisineArt({
  cuisine,
  className,
  iconClassName,
}: {
  cuisine: string;
  className?: string;
  iconClassName?: string;
}) {
  const art = CUISINE_ART[cuisine] ?? FALLBACK;
  const Icon = art.icon;
  return (
    <div
      aria-hidden="true"
      className={cn('flex items-center justify-center bg-gradient-to-br', art.className, className)}
    >
      <Icon className={cn('size-10 opacity-80', iconClassName)} strokeWidth={1.5} />
    </div>
  );
}
