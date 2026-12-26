import type { CreatedMcpTokenDto } from '@twiggy/shared';
import { Copy, KeyRound, Plus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useCreateMcpToken, useMcpTokens, useRevokeMcpToken } from './insights-api';

const MCP_URL = `${window.location.origin}/mcp`;

/**
 * Personal tokens let an MCP client (Claude Desktop, MCP Inspector…) use this account
 * through /mcp with the same safety rules. The secret is shown exactly once.
 */
export function McpTokensSection() {
  const tokens = useMcpTokens();
  const create = useCreateMcpToken();
  const revoke = useRevokeMcpToken();
  const [label, setLabel] = useState('');
  const [created, setCreated] = useState<CreatedMcpTokenDto | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);

  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success('Copied'),
      () => toast.error('Could not copy. Select the text and copy it manually.'),
    );

  return (
    <section aria-labelledby="mcp-tokens" className="mt-8 rounded-xl border bg-card p-5 sm:p-6">
      <h2 id="mcp-tokens" className="flex items-center gap-2 text-lg font-semibold">
        <KeyRound aria-hidden="true" className="size-5 text-primary" />
        Connect an MCP client
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Server URL <code className="rounded bg-secondary px-1">{MCP_URL}</code>, header{' '}
        <code className="rounded bg-secondary px-1">Authorization: Bearer &lt;token&gt;</code>. The
        client can search, fill your cart and order, with the same diet, allergy and budget checks.
      </p>

      <form
        className="mt-4 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!label.trim()) return;
          create.mutate(
            { label: label.trim(), ttlDays: 30 },
            {
              onSuccess: (token) => {
                setCreated(token);
                setLabel('');
              },
              onError: (error) => toast.error(errorMessage(error)),
            },
          );
        }}
      >
        <Input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          maxLength={60}
          placeholder="Token name, e.g. Claude Desktop"
          aria-label="Token name"
        />
        <Button type="submit" variant="outline" disabled={!label.trim() || create.isPending}>
          <Plus aria-hidden="true" />
          Create
        </Button>
      </form>

      {created && (
        <div role="status" className="mt-4 rounded-lg border border-success/40 bg-success/5 p-3">
          <p className="text-sm font-medium">Copy it now: this token will not be shown again.</p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded bg-card px-2 py-1 text-xs">
              {created.token}
            </code>
            <Button size="sm" variant="outline" onClick={() => void copy(created.token)}>
              <Copy aria-hidden="true" />
              Copy
            </Button>
          </div>
        </div>
      )}

      <ul className="mt-4 divide-y">
        {tokens.data?.map((t) => (
          <li key={t.id} className="flex items-center gap-3 py-2 text-sm">
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {t.label} {t.revoked && <Badge variant="secondary">Revoked</Badge>}
              </p>
              <p className="text-xs text-muted-foreground">
                Created {formatDateTime(t.createdAt)} · expires {formatDateTime(t.expiresAt)} ·{' '}
                {t.lastUsedAt ? `last used ${formatDateTime(t.lastUsedAt)}` : 'never used'}
              </p>
            </div>
            {!t.revoked && (
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive"
                onClick={() => setRevoking(t.id)}
              >
                Revoke
              </Button>
            )}
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        title="Revoke this token?"
        description="Any client using it is disconnected immediately."
        confirmLabel="Revoke"
        destructive
        busy={revoke.isPending}
        onConfirm={() =>
          revoking &&
          revoke.mutate(revoking, {
            onSuccess: () => toast.success('Token revoked'),
            onError: (error) => toast.error(errorMessage(error)),
            onSettled: () => setRevoking(null),
          })
        }
      />
    </section>
  );
}
