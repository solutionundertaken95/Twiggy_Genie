import { Link, Outlet } from 'react-router';
import { Logo } from '@/components/brand/logo';
import { ApiStatus } from '@/components/system/api-status';

/** Top-level page frame. Navigation items are added as pages arrive in Phase 7. */
export function AppShell() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b bg-card/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
          <Link to="/" aria-label="Twiggy home">
            <Logo />
          </Link>
          <ApiStatus />
        </div>
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
    </div>
  );
}
