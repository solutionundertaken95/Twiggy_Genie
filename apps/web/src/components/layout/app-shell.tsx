import { Compass, LogOut, ReceiptText, ShoppingBag, Sparkles, User } from 'lucide-react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { cn } from 'cn';
import { Logo } from '@/components/brand/logo';
import { ApiStatus } from '@/components/system/api-status';
import { Button } from '@/components/ui/button';
import { useSession, useSignOut } from '@/features/auth/use-session';
import { useCart } from '@/features/cart/cart-api';
import { useLiveEvents } from '@/features/realtime/use-live-events';

const NAV = [
  { to: '/restaurants', label: 'Discover', icon: Compass },
  { to: '/genie', label: 'Genie', icon: Sparkles, genie: true },
  { to: '/orders', label: 'Orders', icon: ReceiptText },
] as const;

function CartCount() {
  const session = useSession();
  const cart = useCart(Boolean(session.data));
  const count = cart.data?.itemCount ?? 0;
  if (count === 0) return null;
  return (
    <span className="absolute -top-1 -right-1 flex size-4.5 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">
      {count}
    </span>
  );
}

/** Page frame: top bar on desktop, bottom tab bar on phones. */
export function AppShell() {
  const session = useSession();
  const signOut = useSignOut();
  const navigate = useNavigate();
  const user = session.data;
  // Live order status and cart changes (including ones Genie makes) while signed in.
  useLiveEvents(Boolean(user));

  const handleSignOut = () =>
    signOut.mutate(undefined, {
      onSuccess: () => {
        toast.success('Signed out');
        void navigate('/');
      },
      onError: () => toast.error('Could not sign out. Please try again.'),
    });

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b bg-card/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/" aria-label="Twiggy home">
            <Logo />
          </Link>

          <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
            {NAV.map(({ to, label, icon: Icon, ...rest }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  cn(
                    'inline-flex items-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                    'genie' in rest
                      ? isActive
                        ? 'bg-genie-soft text-genie'
                        : 'text-genie hover:bg-genie-soft'
                      : isActive
                        ? 'bg-accent text-accent-foreground'
                        : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
                  )
                }
              >
                <Icon aria-hidden="true" className="size-4" />
                {label}
              </NavLink>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <Button asChild variant="ghost" size="icon" className="relative">
              <Link to="/cart" aria-label="Cart">
                <ShoppingBag aria-hidden="true" />
                <CartCount />
              </Link>
            </Button>
            {user ? (
              <>
                <Button asChild variant="ghost" size="sm" className="hidden md:inline-flex">
                  <Link to="/profile">
                    <User aria-hidden="true" />
                    <span className="max-w-32 truncate">{user.name}</span>
                  </Link>
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Sign out"
                  title="Sign out"
                  onClick={handleSignOut}
                  disabled={signOut.isPending}
                >
                  <LogOut aria-hidden="true" />
                </Button>
              </>
            ) : (
              !session.isPending && (
                <Button asChild size="sm">
                  <Link to="/login">Sign in</Link>
                </Button>
              )
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 pb-24 md:pb-10">
        <Outlet />
      </main>

      <footer className="hidden border-t bg-card md:block">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6 text-xs text-muted-foreground">
          <span>Twiggy Genie · demo project, no real payments or deliveries</span>
          <ApiStatus />
        </div>
      </footer>

      <nav
        aria-label="Main"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t bg-card/95 backdrop-blur md:hidden"
      >
        {[...NAV, { to: '/profile', label: 'Profile', icon: User }].map(
          ({ to, label, icon: Icon, ...rest }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                cn(
                  'flex h-16 flex-col items-center justify-center gap-1 text-xs font-medium',
                  isActive
                    ? 'genie' in rest
                      ? 'text-genie'
                      : 'text-primary'
                    : 'text-muted-foreground',
                )
              }
            >
              <Icon aria-hidden="true" className="size-5" />
              {label}
            </NavLink>
          ),
        )}
      </nav>
    </div>
  );
}
