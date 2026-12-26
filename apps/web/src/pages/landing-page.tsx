import { CITIES } from '@twiggy/shared';
import { ArrowRight, Bot, ShieldCheck, Sparkles, Wallet } from 'lucide-react';
import { Link } from 'react-router';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const FEATURES = [
  {
    icon: ShieldCheck,
    title: 'Safe by design',
    text: 'Your diet and allergies are checked by the server on every add, preview and order. Unsafe dishes are hidden, not just flagged.',
  },
  {
    icon: Wallet,
    title: 'Budget aware',
    text: 'Set a budget once. Nothing goes over it unless you click to approve, and orders above ₹2,000 need a second confirmation.',
  },
  {
    icon: Bot,
    title: 'You stay in control',
    text: 'Genie searches, compares and fills your cart, but an order is only placed after you confirm it yourself.',
  },
];

export function LandingPage() {
  return (
    <>
      <section className="mx-auto flex max-w-3xl flex-col items-center px-4 pt-20 pb-16 text-center sm:px-6">
        <Badge className="mb-6 gap-1.5 bg-genie-soft text-genie">
          <Sparkles aria-hidden="true" />
          Meet Genie
        </Badge>
        <h1 className="text-4xl font-extrabold tracking-tight text-balance sm:text-5xl">
          Tell me what you&apos;re craving.
          <span className="block text-primary">I&apos;ll handle the rest.</span>
        </h1>
        <p className="mt-5 max-w-xl text-lg text-muted-foreground">
          Twiggy delivers from 120 restaurants across six Indian cities, and Genie orders for you
          while respecting your diet, allergies and budget.
        </p>
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Button asChild size="lg" className="bg-genie hover:bg-genie/90">
            <Link to="/genie">
              <Sparkles aria-hidden="true" />
              Ask Genie
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link to="/restaurants">
              Browse restaurants
              <ArrowRight aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </section>

      <section aria-labelledby="features" className="mx-auto max-w-6xl px-4 pb-16 sm:px-6">
        <h2 id="features" className="sr-only">
          Why Twiggy
        </h2>
        <ul className="grid gap-4 md:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <li key={title} className="rounded-xl border bg-card p-6">
              <Icon aria-hidden="true" className="size-6 text-primary" />
              <h3 className="mt-3 font-semibold">{title}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{text}</p>
            </li>
          ))}
        </ul>
      </section>

      <section
        aria-labelledby="cities"
        className="mx-auto max-w-6xl px-4 pb-20 text-center sm:px-6"
      >
        <h2 id="cities" className="text-lg font-semibold">
          Delivering in
        </h2>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {CITIES.map((city) => (
            <Link
              key={city}
              to={`/restaurants?city=${city}`}
              className="rounded-full border bg-card px-4 py-2 text-sm font-medium transition-colors hover:border-primary hover:text-primary"
            >
              {city}
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
