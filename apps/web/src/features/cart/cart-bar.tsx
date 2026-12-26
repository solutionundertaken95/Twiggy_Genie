import { ShoppingBag } from 'lucide-react';
import { Link } from 'react-router';
import { formatRupees } from '@/lib/format';
import { useSession } from '@/features/auth/use-session';
import { useCart } from './cart-api';

/** Sticky "View cart" bar shown at the bottom of browsing pages while the cart has items. */
export function CartBar() {
  const session = useSession();
  const cart = useCart(Boolean(session.data));
  if (!cart.data || cart.data.itemCount === 0) return null;
  const { itemCount, totalRupees, restaurant } = cart.data;
  return (
    <div className="fixed inset-x-0 bottom-16 z-20 px-4 md:bottom-4">
      <Link
        to="/cart"
        className="mx-auto flex max-w-xl items-center justify-between rounded-xl bg-primary px-4 py-3 text-primary-foreground shadow-lg transition-colors hover:bg-primary/90"
      >
        <span className="flex items-center gap-2 text-sm font-semibold">
          <ShoppingBag aria-hidden="true" className="size-4" />
          {itemCount} item{itemCount === 1 ? '' : 's'} · {formatRupees(totalRupees)}
          {restaurant && (
            <span className="hidden font-normal opacity-90 sm:inline">from {restaurant.name}</span>
          )}
        </span>
        <span className="text-sm font-semibold">View cart</span>
      </Link>
    </div>
  );
}
