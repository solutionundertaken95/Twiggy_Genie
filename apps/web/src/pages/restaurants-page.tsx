import { CITIES } from '@twiggy/shared';
import { Search, SearchX } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { EmptyState, ErrorState, PageHeader } from '@/components/system/page-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useSession } from '@/features/auth/use-session';
import { CartBar } from '@/features/cart/cart-bar';
import {
  useCatalogMeta,
  useRestaurants,
  type RestaurantFilters,
} from '@/features/catalog/catalog-api';
import { RestaurantCard } from '@/features/catalog/restaurant-card';
import { useProfile } from '@/features/profile/profile-api';

const SORTS = { relevance: 'Relevance', rating: 'Rating', eta: 'Fastest', price: 'Price' } as const;

/** Filters live in the URL, so a search can be shared, bookmarked and survives a refresh. */
function readFilters(params: URLSearchParams): RestaurantFilters {
  const get = (key: string) => params.get(key) ?? undefined;
  const maxPrice = Number(params.get('maxPrice'));
  const page = Number(params.get('page'));
  return {
    q: get('q'),
    city: get('city'),
    cuisine: get('cuisine'),
    sort: (get('sort') as RestaurantFilters['sort']) ?? 'relevance',
    spice: get('spice') as RestaurantFilters['spice'],
    maxPrice: maxPrice > 0 ? maxPrice : undefined,
    openOnly: params.get('openOnly') === 'true' ? true : undefined,
    page: page > 1 ? page : undefined,
  };
}

export function RestaurantsPage() {
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const session = useSession();
  const signedIn = Boolean(session.data);
  const profile = useProfile(signedIn);
  const meta = useCatalogMeta();
  const results = useRestaurants(filters);

  const setFilter = (key: string, value: string | undefined) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next);
  };

  // Signed-in users always see their own city (that is where orders can be delivered).
  const city = signedIn ? profile.data?.city : filters.city;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <PageHeader
        title="Discover"
        description={
          signedIn
            ? `Restaurants in ${city ?? 'your city'}, showing only dishes that match your diet and allergies.`
            : 'Browse restaurants. Sign in to see only dishes that are safe for you.'
        }
      />

      <form
        role="search"
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get('q');
          setFilter('q', typeof value === 'string' ? value.trim() : undefined);
        }}
      >
        <Input
          key={filters.q ?? ''}
          name="q"
          defaultValue={filters.q}
          placeholder="Search dishes or restaurants, e.g. paneer, dosa"
          aria-label="Search dishes or restaurants"
        />
        <Button type="submit">
          <Search aria-hidden="true" />
          <span className="hidden sm:inline">Search</span>
        </Button>
      </form>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {!signedIn && (
          <NativeSelect
            aria-label="City"
            value={filters.city ?? ''}
            onChange={(e) => setFilter('city', e.target.value)}
          >
            <option value="">All cities</option>
            {CITIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </NativeSelect>
        )}
        <NativeSelect
          aria-label="Cuisine"
          value={filters.cuisine ?? ''}
          onChange={(e) => setFilter('cuisine', e.target.value)}
        >
          <option value="">All cuisines</option>
          {meta.data?.cuisines.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Spice"
          value={filters.spice ?? ''}
          onChange={(e) => setFilter('spice', e.target.value)}
        >
          <option value="">Any spice</option>
          <option value="mild">Mild</option>
          <option value="medium">Medium</option>
          <option value="spicy">Spicy</option>
        </NativeSelect>
        <NativeSelect
          aria-label="Maximum dish price"
          value={filters.maxPrice ? String(filters.maxPrice) : ''}
          onChange={(e) => setFilter('maxPrice', e.target.value)}
        >
          <option value="">Any price</option>
          {[150, 250, 350, 500].map((p) => (
            <option key={p} value={p}>
              Dishes under ₹{p}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          aria-label="Sort by"
          value={filters.sort}
          onChange={(e) => setFilter('sort', e.target.value)}
        >
          {Object.entries(SORTS).map(([value, label]) => (
            <option key={value} value={value}>
              Sort: {label}
            </option>
          ))}
        </NativeSelect>
        <label className="flex h-10 items-center gap-2 rounded-md border bg-card px-3 text-sm">
          <input
            type="checkbox"
            className="accent-primary"
            checked={filters.openOnly === true}
            onChange={(e) => setFilter('openOnly', e.target.checked ? 'true' : undefined)}
          />
          Open now
        </label>
      </div>

      <section aria-label="Results" aria-busy={results.isFetching} className="mt-6">
        {results.isPending && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-60 rounded-xl" />
            ))}
          </div>
        )}
        {results.isError && (
          <ErrorState error={results.error} onRetry={() => void results.refetch()} />
        )}
        {results.data && results.data.items.length === 0 && (
          <EmptyState icon={SearchX} title="Nothing matches that">
            <p className="text-sm text-muted-foreground">
              {filters.q
                ? `No restaurant ${city ? `in ${city} ` : ''}has “${filters.q}” that fits your filters${signedIn ? ' and diet' : ''}. Try a different dish or remove a filter.`
                : 'Try removing a filter.'}
            </p>
            <Button variant="outline" onClick={() => setParams(new URLSearchParams())}>
              Clear filters
            </Button>
          </EmptyState>
        )}
        {results.data && results.data.items.length > 0 && (
          <>
            <p className="mb-3 text-sm text-muted-foreground">
              {results.data.totalItems} restaurant{results.data.totalItems === 1 ? '' : 's'}
            </p>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {results.data.items.map((restaurant) => (
                <RestaurantCard key={restaurant.id} restaurant={restaurant} query={filters.q} />
              ))}
            </div>
            {results.data.totalPages > 1 && (
              <nav aria-label="Pages" className="mt-6 flex items-center justify-center gap-3">
                <Button
                  variant="outline"
                  disabled={results.data.page <= 1}
                  onClick={() => setFilter('page', String(results.data.page - 1))}
                >
                  Previous
                </Button>
                <span className="text-sm text-muted-foreground">
                  Page {results.data.page} of {results.data.totalPages}
                </span>
                <Button
                  variant="outline"
                  disabled={results.data.page >= results.data.totalPages}
                  onClick={() => setFilter('page', String(results.data.page + 1))}
                >
                  Next
                </Button>
              </nav>
            )}
          </>
        )}
      </section>
      <CartBar />
    </div>
  );
}
