import { useHealth } from '@/hooks/use-health';
import { cn } from 'cn';

/** Small live indicator showing whether the browser can reach the Twiggy API. */
export function ApiStatus() {
  const { data, isPending, isError } = useHealth();

  const state = isPending ? 'checking' : isError ? 'offline' : 'online';
  const label = {
    checking: 'Checking API…',
    offline: 'API unreachable',
    online: `API online · v${data?.version ?? ''}`,
  }[state];

  return (
    <span
      role="status"
      className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs font-medium text-muted-foreground"
    >
      <span
        aria-hidden="true"
        className={cn(
          'size-2 rounded-full',
          state === 'online' && 'bg-success',
          state === 'offline' && 'bg-destructive',
          state === 'checking' && 'animate-pulse bg-warning',
        )}
      />
      {label}
    </span>
  );
}
