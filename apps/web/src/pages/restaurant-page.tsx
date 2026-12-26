import type { DishDto } from '@twiggy/shared';
import { ArrowLeft, Clock, EyeOff, MapPin, Plus, Search, Star } from 'lucide-react';
import { Link, useParams, useSearchParams } from 'react-router';
import { cn } from 'cn';
import { ErrorState, LoadingState } from '@/components/system/page-states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useSession } from '@/features/auth/use-session';
import { CartBar } from '@/features/cart/cart-bar';
import { useAddToCartFlow } from '@/features/cart/use-add-to-cart-flow';
import { useMenu } from '@/features/catalog/catalog-api';
import { CuisineArt } from '@/features/catalog/cuisine-art';
import { AllergenList, SpiceLevel, VegMark } from '@/features/catalog/dish-badges';
import { availabilityLabel } from '@/features/catalog/availability';
import { formatMinutes, formatRupees } from '@/lib/format';

/** The dataset has no categories, so the menu is grouped by base dish name (variants together). */
function groupByBaseName(dishes: DishDto[]): Array<[string, DishDto[]]> {
  const groups = new Map<string, DishDto[]>();
  for (const dish of dishes) {
    const group = groups.get(dish.baseName) ?? [];
    group.push(dish);
    groups.set(dish.baseName, group);
  }
  return [...groups.entries()];
}

export function RestaurantPage() {
  const { restaurantId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const session = useSession();
  const menu = useMenu(restaurantId, q);
  const cartFlow = useAddToCartFlow();

  if (menu.isPending) return <LoadingState label="Loading menu…" />;
  if (menu.isError)
    return (
      <div className="px-4 py-10">
        <ErrorState error={menu.error} onRetry={() => void menu.refetch()} />
      </div>
    );

  const { restaurant, dishes, hiddenUnsafeCount } = menu.data;
  const unavailable = availabilityLabel(restaurant);
  const canOrder = restaurant.acceptingOrders;

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <Button asChild variant="ghost" size="sm" className="-ml-2 mb-3">
        <Link to="/restaurants">
          <ArrowLeft aria-hidden="true" />
          All restaurants
        </Link>
      </Button>

      <header className="overflow-hidden rounded-xl border bg-card">
        <CuisineArt cuisine={restaurant.cuisine} className="h-28 sm:h-36" iconClassName="size-14" />
        <div className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight">{restaurant.name}</h1>
              <p className="text-muted-foreground">
                {restaurant.cuisine} · {restaurant.city} · {'₹'.repeat(restaurant.priceBand)}
              </p>
            </div>
            <span className="inline-flex items-center gap-1 rounded-md bg-success px-2 py-1 text-sm font-bold text-white">
              <Star aria-hidden="true" className="size-3.5 fill-current" />
              {restaurant.rating.toFixed(1)}
            </span>
          </div>
          <p className="mt-3 flex flex-wrap gap-4 text-sm text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Clock aria-hidden="true" className="size-4" />
              {formatMinutes(restaurant.etaMinutes)}
            </span>
            <span className="inline-flex items-center gap-1">
              <MapPin aria-hidden="true" className="size-4" />
              {restaurant.distanceKm.toFixed(1)} km away
            </span>
            <span>Hours {restaurant.openHours}</span>
          </p>
          {/* Descriptions are untrusted dataset text: shown as plain text only, never sent to Genie. */}
          {restaurant.description && <p className="mt-3 text-sm">{restaurant.description}</p>}
          {unavailable && (
            <p
              role="status"
              className="mt-3 rounded-md bg-warning/15 px-3 py-2 text-sm font-medium"
            >
              {unavailable === 'Closed'
                ? 'This restaurant is closed and is not taking orders.'
                : `Not taking orders right now. ${unavailable}.`}
            </p>
          )}
        </div>
      </header>

      <form
        role="search"
        className="mt-6 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const raw = new FormData(event.currentTarget).get('q');
          const value = typeof raw === 'string' ? raw.trim() : '';
          setParams(value ? { q: value } : {});
        }}
      >
        <Input
          key={q}
          name="q"
          defaultValue={q}
          placeholder="Search this menu"
          aria-label="Search this menu"
        />
        <Button type="submit" variant="outline">
          <Search aria-hidden="true" />
          <span className="hidden sm:inline">Search</span>
        </Button>
      </form>

      {hiddenUnsafeCount > 0 && (
        <p className="mt-4 flex items-center gap-2 rounded-md bg-secondary px-3 py-2 text-sm text-muted-foreground">
          <EyeOff aria-hidden="true" className="size-4 shrink-0" />
          {hiddenUnsafeCount} dish{hiddenUnsafeCount === 1 ? ' is' : 'es are'} hidden because{' '}
          {hiddenUnsafeCount === 1 ? 'it conflicts' : 'they conflict'} with your diet or allergies.
        </p>
      )}

      {dishes.length === 0 && (
        <p className="mt-8 text-center text-muted-foreground">
          {q ? `No dishes match “${q}” here.` : 'No dishes on this menu fit your profile.'}
        </p>
      )}

      <div className="mt-6 space-y-8">
        {groupByBaseName(dishes).map(([baseName, group]) => (
          <section key={baseName} aria-labelledby={`group-${group[0]?.id}`}>
            <h2 id={`group-${group[0]?.id}`} className="mb-3 text-lg font-semibold">
              {baseName}
            </h2>
            <ul className="divide-y rounded-xl border bg-card">
              {group.map((dish) => {
                const unsafe = dish.safety !== null && !dish.safety.safe;
                const disabled = !canOrder || !dish.isAvailable || unsafe;
                return (
                  <li
                    key={dish.id}
                    className={cn('flex items-start gap-3 p-4', unsafe && 'opacity-60')}
                  >
                    <VegMark vegType={dish.vegType} className="mt-1" />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">
                        {dish.name}
                        {dish.jainFriendly && (
                          <Badge variant="outline" className="ml-2 align-middle">
                            Jain
                          </Badge>
                        )}
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                        <span className="font-semibold">{formatRupees(dish.priceRupees)}</span>
                        <SpiceLevel level={dish.spiceLevel} />
                        <span className="text-xs text-muted-foreground">
                          ★ {dish.rating.toFixed(1)} · {formatMinutes(dish.etaMinutes)}
                        </span>
                      </p>
                      <AllergenList allergens={dish.allergens} />
                      {unsafe && (
                        <p className="mt-1 text-xs font-medium text-destructive">
                          {dish.safety?.reasons.map((r) => r.message).join(' ')}
                        </p>
                      )}
                    </div>
                    {session.data ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="shrink-0 border-primary text-primary hover:bg-accent"
                        disabled={disabled || cartFlow.addingDishId === dish.id}
                        aria-label={`Add ${dish.name} to cart`}
                        onClick={() => cartFlow.add({ dishId: dish.id }, dish.name)}
                      >
                        <Plus aria-hidden="true" />
                        Add
                      </Button>
                    ) : (
                      <Button asChild size="sm" variant="outline" className="shrink-0">
                        <Link to={`/login?next=/restaurants/${restaurant.id}`}>Sign in to add</Link>
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      {cartFlow.dialog}
      <CartBar />
    </div>
  );
}
