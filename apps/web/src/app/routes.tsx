import type { RouteObject } from 'react-router';
import { AppShell } from '@/components/layout/app-shell';
import { RequireAuth, RequireOnboarded } from '@/components/system/require-auth';
import { CartPage } from '@/pages/cart-page';
import { CheckoutPage } from '@/pages/checkout-page';
import { LandingPage } from '@/pages/landing-page';
import { LoginPage } from '@/pages/login-page';
import { NotFoundPage } from '@/pages/not-found-page';
import { OnboardingPage } from '@/pages/onboarding-page';
import { OrderPage } from '@/pages/order-page';
import { OrdersPage } from '@/pages/orders-page';
import { ProfilePage } from '@/pages/profile-page';
import { RestaurantPage } from '@/pages/restaurant-page';
import { RestaurantsPage } from '@/pages/restaurants-page';
import { RouteError } from './route-error';

/**
 * Route table, shared by the browser router and by tests (memory router).
 * Browsing is public; cart, checkout, orders and Genie need an account with a finished profile.
 */
export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <LandingPage /> },
      { path: 'login', element: <LoginPage /> },
      { path: 'restaurants', element: <RestaurantsPage /> },
      { path: 'restaurants/:restaurantId', element: <RestaurantPage /> },
      {
        element: <RequireAuth />,
        children: [
          { path: 'onboarding', element: <OnboardingPage /> },
          { path: 'profile', element: <ProfilePage /> },
          {
            element: <RequireOnboarded />,
            children: [
              { path: 'cart', element: <CartPage /> },
              { path: 'checkout', element: <CheckoutPage /> },
              { path: 'orders', element: <OrdersPage /> },
              { path: 'orders/:orderRef', element: <OrderPage /> },
              {
                path: 'genie/:conversationId?',
                // Genie pulls in the AI SDK stream reader: load it only when opened.
                lazy: () => import('@/pages/genie-page').then((m) => ({ Component: m.GeniePage })),
              },
            ],
          },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];
