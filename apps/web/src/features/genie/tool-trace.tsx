import { useQuery } from '@tanstack/react-query';
import type { ToolTraceEntryDto } from '@twiggy/shared';
import { ListTree } from 'lucide-react';
import { useState } from 'react';
import { cn } from 'cn';
import { apiFetch } from '@/lib/api';
import { formatTime } from '@/lib/format';

/**
 * "What did Genie do?" — every MCP tool call of this conversation, from the server's
 * ToolCallLog (not from the model's own account), with status, time and input.
 */
export function ToolTrace({
  conversationId,
  refreshKey,
}: {
  conversationId: string;
  refreshKey: number;
}) {
  const [open, setOpen] = useState(false);
  const trace = useQuery({
    queryKey: ['genie', 'trace', conversationId, refreshKey],
    queryFn: () =>
      apiFetch<ToolTraceEntryDto[]>(`/api/genie/conversations/${conversationId}/trace`),
    enabled: open,
  });

  return (
    <details
      className="border-b px-4 py-2 text-sm sm:px-6"
      onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}
    >
      <summary className="flex cursor-pointer items-center gap-2 text-muted-foreground select-none hover:text-genie">
        <ListTree aria-hidden="true" className="size-4" />
        What did Genie do?
      </summary>
      <div className="mt-2 max-h-56 overflow-y-auto">
        {trace.isPending && <p className="text-muted-foreground">Loading…</p>}
        {trace.data?.length === 0 && <p className="text-muted-foreground">No tool calls yet.</p>}
        <ol className="space-y-1">
          {trace.data?.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-baseline gap-x-2 font-mono text-xs">
              <span className="text-muted-foreground">{formatTime(entry.createdAt)}</span>
              <span
                className={cn(
                  'font-semibold',
                  entry.status === 'error' ? 'text-destructive' : 'text-genie',
                )}
              >
                {entry.toolName}
              </span>
              <span className="text-muted-foreground">{entry.durationMs} ms</span>
              {entry.errorCode && <span className="text-destructive">{entry.errorCode}</span>}
              <span
                className="w-full truncate text-muted-foreground"
                title={JSON.stringify(entry.input)}
              >
                {JSON.stringify(entry.input)}
                {entry.resultSummary ? ` → ${entry.resultSummary}` : ''}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </details>
  );
}
