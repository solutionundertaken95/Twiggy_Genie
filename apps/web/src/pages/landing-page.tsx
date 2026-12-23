import { Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';

/**
 * Minimal branded entry page for the foundation phase. The full landing page
 * (discovery preview, sign-up, Ask Genie) is built in Phase 7.
 */
export function LandingPage() {
  return (
    <section className="mx-auto flex max-w-3xl flex-col items-center px-4 py-24 text-center sm:px-6">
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
    </section>
  );
}
