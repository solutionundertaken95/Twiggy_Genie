import { History } from 'lucide-react';
import { Link } from 'react-router';
import { formatRupees } from '@/lib/format';
import { useInsights } from './insights-api';

/** Preference memory: what the user orders most. Genie reads the same data over MCP. */
export function InsightsSection() {
  const insights = useInsights();
  const data = insights.data;
  return (
    <section aria-labelledby="insights" className="mt-8 rounded-xl border bg-card p-5 sm:p-6">
      <h2 id="insights" className="flex items-center gap-2 text-lg font-semibold">
        <History aria-hidden="true" className="size-5 text-primary" />
        Your usuals
      </h2>
      {!data || data.orderCount === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {insights.isPending
            ? 'Loading…'
            : 'Once you have ordered a few times, your favourites show up here and Genie uses them for suggestions.'}
        </p>
      ) : (
        <div className="mt-3 grid gap-4 text-sm sm:grid-cols-3">
          <div>
            <p className="text-muted-foreground">Orders</p>
            <p className="text-xl font-bold">{data.orderCount}</p>
            {data.averageOrderRupees !== null && (
              <p className="text-muted-foreground">avg {formatRupees(data.averageOrderRupees)}</p>
            )}
          </div>
          <div>
            <p className="text-muted-foreground">Favourite dishes</p>
            <ul className="mt-1 space-y-0.5">
              {data.topDishes.slice(0, 3).map((d) => (
                <li key={d.dishId}>
                  {d.name} <span className="text-muted-foreground">× {d.timesOrdered}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <p className="text-muted-foreground">Favourite restaurants</p>
            <ul className="mt-1 space-y-0.5">
              {data.topRestaurants.slice(0, 3).map((r) => (
                <li key={r.restaurantId}>
                  <Link to={`/restaurants/${r.restaurantId}`} className="hover:text-primary">
                    {r.name}
                  </Link>{' '}
                  <span className="text-muted-foreground">× {r.timesOrdered}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
