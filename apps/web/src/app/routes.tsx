import type { RouteObject } from 'react-router';
import { AppShell } from '@/components/layout/app-shell';
import { LandingPage } from '@/pages/landing-page';
import { NotFoundPage } from '@/pages/not-found-page';
import { RouteError } from './route-error';

/** Route table, shared by the browser router and by tests (memory router). */
export const routes: RouteObject[] = [
  {
    element: <AppShell />,
    errorElement: <RouteError />,
    children: [
      { index: true, element: <LandingPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];
