import type { RestaurantSummaryDto } from '@twiggy/shared';
import { Clock, MapPin, Star } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { formatMinutes, formatRupees } from '@/lib/format';
import { availabilityLabel } from './availability';
import { CuisineArt } from './cuisine-art';

export function RestaurantCard({
  restaurant,
  query,
}: {
  restaurant: RestaurantSummaryDto;
  query?: string;
}) {
  const unavailable = availabilityLabel(restaurant);
  return (
    <Link
      to={`/restaurants/${restaurant.id}${query ? `?q=${encodeURIComponent(query)}` : ''}`}
      className="group flex flex-col overflow-hidden rounded-xl border bg-card transition-shadow hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring/40 focus-visible:outline-none"
    >
      <div className="relative">
        <CuisineArt cuisine={restaurant.cuisine} className="h-28" />
        {unavailable && (
          <Badge variant="secondary" className="absolute top-2 left-2 bg-card/95">
            {unavailable}
          </Badge>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-4">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-semibold group-hover:text-primary">{restaurant.name}</h3>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-success px-1.5 py-0.5 text-xs font-bold text-white">
            <Star aria-hidden="true" className="size-3 fill-current" />
            {restaurant.rating.toFixed(1)}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          {restaurant.cuisine} · {'₹'.repeat(restaurant.priceBand)}
          {restaurant.priceRangeRupees &&
            ` · ${formatRupees(restaurant.priceRangeRupees.min)}–${formatRupees(restaurant.priceRangeRupees.max)}`}
        </p>
        <p className="mt-auto flex items-center gap-3 pt-2 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Clock aria-hidden="true" className="size-3.5" />
            {formatMinutes(restaurant.etaMinutes)}
          </span>
          <span className="inline-flex items-center gap-1">
            <MapPin aria-hidden="true" className="size-3.5" />
            {restaurant.distanceKm.toFixed(1)} km
          </span>
          <span>
            {restaurant.matchingDishCount} {query ? 'matching' : 'safe'} dish
            {restaurant.matchingDishCount === 1 ? '' : 'es'}
          </span>
        </p>
        {query && restaurant.topMatches.length > 0 && (
          <p className="truncate text-xs text-foreground">
            {restaurant.topMatches
              .slice(0, 3)
              .map((d) => d.name)
              .join(' · ')}
          </p>
        )}
      </div>
    </Link>
  );
}
