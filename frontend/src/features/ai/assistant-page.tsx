import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { Pagination } from '@/components/data-display/data-table';
import { FormError } from '@/components/feedback/form-message';
import { EmptyState, ErrorState, LoadingState } from '@/components/feedback/states';
import { PageHeader } from '@/components/layout/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { TextareaField } from '@/components/ui/field';
import { queryKeys } from '@/lib/query-keys';
import { apiPage, apiRequest, toApiError } from '@/services/api-client';

interface Source {
  tool: string;
  domain: string;
  period: { from: string; to: string } | null;
  filters: Record<string, string | number>;
  definition?: string;
  retrievedAt: string;
}
interface Message {
  id: string;
  role: 'USER' | 'ASSISTANT';
  content: string;
  sourceMetadata: Source[] | null;
}
interface Conversation {
  id: string;
  title: string | null;
}

const MAX_LENGTH = 2000;
/** A little longer than the server's own deadline. */
const ANSWER_TIMEOUT_MS = 75_000;

const words = (value: string) => value.replace(/^get_/, '').replaceAll('_', ' ');
const retrieved = (value: string) =>
  new Date(value).toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    dateStyle: 'medium',
    timeStyle: 'short',
  });

function Sources({ sources }: { sources: Source[] }) {
  if (sources.length === 0) {
    return (
      <p className="mt-2 text-xs text-muted">No operational data was retrieved for this answer.</p>
    );
  }
  return (
    <details className="mt-2 text-xs text-muted">
      <summary className="cursor-pointer font-medium">Sources ({sources.length})</summary>
      <ul className="mt-1 space-y-2">
        {sources.map((source, index) => (
          <li key={index}>
            <span className="font-medium text-foreground">{words(source.tool)}</span> ·{' '}
            {source.domain} ·{' '}
            {source.period ? `${source.period.from} to ${source.period.to}` : 'current figures'}
            {Object.entries(source.filters).map(([name, value]) => ` · ${name}: ${value}`)}
            <br />
            Retrieved {retrieved(source.retrievedAt)}
            {source.definition && (
              <>
                <br />
                {source.definition}
              </>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

function Bubble({ message }: { message: Message }) {
  const mine = message.role === 'USER';
  return (
    <li className={mine ? 'flex justify-end' : 'flex'}>
      <div
        className={`max-w-[85%] min-w-0 rounded-xl border border-border px-4 py-2 text-sm ${mine ? 'bg-primary/10' : 'bg-surface'}`}
      >
        <span className="sr-only">{mine ? 'You asked' : 'Assistant answered'}: </span>
        <p className="break-words whitespace-pre-wrap">{message.content}</p>
        {!mine && <Sources sources={message.sourceMetadata ?? []} />}
      </div>
    </li>
  );
}

export function Component() {
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const selected = params.get('id');
  const [draft, setDraft] = useState('');
  const [deleting, setDeleting] = useState(false);
  const open = (id: string | null) => setParams(id ? { id } : {}, { replace: true });

  const [page, setPage] = useState(1);
  const list = useQuery({
    queryKey: queryKeys.list('ai', 'conversations', { page }),
    queryFn: () => apiPage<Conversation>({ url: '/ai/conversations', params: { page, limit: 20 } }),
  });
  const thread = useQuery({
    queryKey: queryKeys.list('ai', 'thread', { id: selected }),
    queryFn: () =>
      apiRequest<Conversation & { messages: Message[] }>({ url: `/ai/conversations/${selected}` }),
    enabled: selected !== null,
  });

  const send = useMutation({
    mutationFn: async (content: string) => {
      let id = selected;
      if (!id) {
        const created = await apiRequest<Conversation>({
          method: 'POST',
          url: '/ai/conversations',
          // Named at once, so a first question that fails leaves a recognisable entry.
          data: { title: content.slice(0, 60) },
        });
        id = created.id;
        open(id);
      }
      await apiRequest({
        method: 'POST',
        url: `/ai/conversations/${id}/messages`,
        data: { content },
        timeout: ANSWER_TIMEOUT_MS,
      });
    },
    // The question stays in the box until answered; anything typed since is kept.
    onSuccess: (_data, content) =>
      setDraft((current) => (current.trim() === content ? '' : current)),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.all('ai') }),
  });

  const remove = useMutation({
    mutationFn: (id: string) => apiRequest({ method: 'DELETE', url: `/ai/conversations/${id}` }),
    onSuccess: async () => {
      open(null);
      await client.invalidateQueries({ queryKey: queryKeys.all('ai') });
    },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    const content = draft.trim();
    if (content && !send.isPending) send.mutate(content);
  }

  const switchTo = (id: string | null) => {
    send.reset();
    remove.reset();
    open(id);
  };
  const messages = selected ? (thread.data?.messages ?? []) : [];

  return (
    <>
      <PageHeader
        title="AI Assistant"
        description="Ask about the operational data your role can read. It cannot change anything; check important figures on their own screens."
      />
      <div className="grid gap-4 lg:grid-cols-[16rem_1fr]">
        <Card className="h-fit">
          <Button variant="outline" disabled={send.isPending} onClick={() => switchTo(null)}>
            New conversation
          </Button>
          {list.isError ? (
            <p role="alert" className="mt-3 text-sm text-danger">
              {toApiError(list.error).message}
            </p>
          ) : (
            <ul aria-label="Conversations" className="mt-3 max-h-80 space-y-1 overflow-y-auto">
              {list.data?.data.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={item.id === selected ? 'true' : undefined}
                    disabled={send.isPending}
                    onClick={() => switchTo(item.id)}
                    className="min-h-10 w-full truncate rounded-md px-2 text-left text-sm text-muted hover:text-foreground aria-[current]:bg-primary/10 aria-[current]:text-foreground"
                  >
                    {item.title ?? 'Untitled'}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {list.data && list.data.meta.totalPages > 1 && (
            <Pagination meta={list.data.meta} onPage={setPage} />
          )}
        </Card>

        <section aria-label="Conversation" className="min-w-0 space-y-4">
          {selected && thread.isError ? (
            <ErrorState
              description={toApiError(thread.error).message}
              onRetry={() => void thread.refetch()}
            />
          ) : selected && !thread.data ? (
            <LoadingState label="Loading conversation" />
          ) : messages.length === 0 && !send.isPending ? (
            <EmptyState
              title="Ask a question"
              description="For example: how was production achievement this week, or which materials are below their minimum stock?"
            />
          ) : (
            <ul className="space-y-3">
              {messages.map((message) => (
                <Bubble key={message.id} message={message} />
              ))}
            </ul>
          )}
          {send.isPending && (
            <p role="status" className="text-sm text-muted">
              Looking up the data and writing an answer…
            </p>
          )}
          <FormError error={send.error ?? remove.error} />
          <form onSubmit={submit} className="space-y-2">
            <TextareaField
              label="Your question"
              rows={3}
              maxLength={MAX_LENGTH}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                // Enter that only confirms an input method's word must not send.
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  submit(event);
                }
              }}
              hint="Enter sends, Shift+Enter starts a new line."
            />
            <div className="flex flex-wrap justify-between gap-2">
              <Button type="submit" disabled={send.isPending || !draft.trim()}>
                Send
              </Button>
              {selected && (
                <Button
                  variant="ghost"
                  disabled={send.isPending || remove.isPending}
                  onClick={() => setDeleting(true)}
                >
                  Delete conversation
                </Button>
              )}
            </div>
          </form>
        </section>
      </div>
      <ConfirmDialog
        open={deleting}
        title="Delete this conversation?"
        confirmLabel="Delete"
        onCancel={() => setDeleting(false)}
        onConfirm={() => {
          setDeleting(false);
          if (selected) remove.mutate(selected);
        }}
      >
        Its questions and answers are removed permanently.
      </ConfirmDialog>
    </>
  );
}
