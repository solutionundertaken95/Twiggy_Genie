import { cn } from 'cn';

/** Twiggy wordmark: an orange tile with a stylised "t" plus the name. */
export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2 font-extrabold tracking-tight', className)}>
      <svg viewBox="0 0 32 32" aria-hidden="true" className="size-8">
        <rect width="32" height="32" rx="9" className="fill-primary" />
        <path d="M10 9.5h12M16 9.5V23" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" />
        <circle cx="22.5" cy="21.5" r="2.2" fill="#fff" />
      </svg>
      <span className="text-xl text-foreground">twiggy</span>
    </span>
  );
}
