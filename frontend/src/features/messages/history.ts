import { useMutation, useQuery, useQueryClient, type QueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import type { ChatApi } from '../../api/client';
import type { Message, Page } from '../../api/contracts';
import { useSession } from '../auth/Session';

export const historyKey = (id: string) => ['history', id] as const;
export interface History extends Page<Message> { syncedThrough: number }
export function updateReply(message: Message, original: Message): Message {
  if (message.replyTo?.deleted && !original.deleted || (message.replyTo?.revision ?? 0) > (original.revision ?? 0)) return message;
  return message.replyTo?.id === original.id ? { ...message, replyTo: { revision: original.revision ?? 0, id: original.id, sender: original.sender,
    text: original.deleted ? '' : original.text, deleted: original.deleted, hasAttachments: !original.deleted && original.attachments.length > 0 } } : message;
}
function reconcileReplies(cache: QueryClient, id: string, items: Message[]) {
  return items.map((item) => {
    if (item.replyTo && cache.getQueryData(['deleted-message', id, item.replyTo.id])) return { ...item, replyTo: { ...item.replyTo, deleted: true, text: '', hasAttachments: false } };
    const original = item.replyTo && cache.getQueryData<Message>(['message', id, item.replyTo.id]);
    return original ? updateReply(item, original) : item;
  });
}
export function mergeMessages(...batches: Message[][]): Message[] {
  const messages = new Map<number, Message>();
  for (const item of batches.flat()) {
    const previous = messages.get(item.id);
    const older = previous && ((previous.revision ?? 0) > (item.revision ?? 0)
      || (previous.revision ?? 0) === (item.revision ?? 0) && Date.parse(previous.editedAt || previous.createdAt) > Date.parse(item.editedAt || item.createdAt));
    let next = previous && (previous.deleted && !item.deleted || older && !item.deleted) ? previous : item;
    const quote = previous?.replyTo;
    if (quote && next.replyTo?.id === quote.id && (quote.deleted || (quote.revision ?? 0) > (next.replyTo.revision ?? 0))) next = { ...next, replyTo: quote };
    else if (item.replyTo && next.replyTo?.id === item.replyTo.id && (item.replyTo.deleted || (item.replyTo.revision ?? 0) > (next.replyTo.revision ?? 0))) next = { ...next, replyTo: item.replyTo };
    messages.set(item.id, next);
  }
  return [...messages.values()].sort((a, b) => a.id - b.id).map((item) => {
    const original = item.replyTo && messages.get(item.replyTo.id);
    return original ? updateReply(item, original) : item;
  });
}

export async function refreshConversations(cache: QueryClient) {
  const queries = ['conversations', 'groups', 'channels'].map((name) => ({ key: [name], query: cache.getQueryCache().find({ queryKey: [name] }) }));
  // Invalidation alone can reuse an initial snapshot that predates this event.
  await Promise.all(queries.map(async ({ query }) => {
    if (query && !query.state.data && query.promise) await query.promise.catch(() => undefined);
  }));
  if (queries.some(({ key, query }) => query && cache.getQueryCache().find({ queryKey: key }) !== query)) return;
  await Promise.all([
    cache.invalidateQueries({ queryKey: ['conversations'] }),
    cache.invalidateQueries({ queryKey: ['groups'] }),
    cache.invalidateQueries({ queryKey: ['group'] }),
    cache.invalidateQueries({ queryKey: ['channels'] }),
    cache.invalidateQueries({ queryKey: ['channel'] }),
    cache.invalidateQueries({ queryKey: ['channel-search'] }),
  ]);
}

export function acceptDeletion(cache: QueryClient, conversationId: string, messageId: number) {
  cache.setQueryData(['deleted-message', conversationId, messageId], true);
  const eraseQuote = (message: Message): Message => message.replyTo?.id === messageId
    ? { ...message, replyTo: { ...message.replyTo, deleted: true, text: '', hasAttachments: false } } : message;
  cache.setQueriesData<Message>({ queryKey: ['message', conversationId] }, (message) => message ? eraseQuote(message) : undefined);
  cache.setQueriesData<InfiniteData<Page<Message>>>({ queryKey: ['message-search', conversationId] }, (data) => data ? {
    ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map((item) => item.id === messageId ? { ...item, deleted: true, text: '', attachments: [], pinned: false } : eraseQuote(item)) })),
  } : undefined);
  const known = cache.getQueryData<Message>(['message', conversationId, messageId])
    ?? cache.getQueryData<History>(historyKey(conversationId))?.items.find((item) => item.id === messageId);
  if (known) cache.setQueryData(['message', conversationId, messageId], { ...known, deleted: true, text: '', attachments: [], pinned: false });
  const key = historyKey(conversationId);
  const apply = () => cache.setQueryData<History>(key, (existing) => existing ? {
    ...existing,
    items: existing.items.map((message) => message.id === messageId
      ? { ...message, text: '', attachments: [], deleted: true, pinned: false } : message.replyTo?.id === messageId
        ? { ...message, replyTo: { ...message.replyTo, deleted: true, text: '', hasAttachments: false } } : message),
  } : undefined);
  if (cache.getQueryData(key)) apply();
  else {
    const query = cache.getQueryCache().find({ queryKey: key });
    void query?.promise?.then(() => {
      if (cache.getQueryCache().find({ queryKey: key }) === query) apply();
    }).catch(() => undefined);
  }
  void cache.invalidateQueries({ queryKey: ['message-search', conversationId] });
  void cache.invalidateQueries({ queryKey: ['pins', conversationId] });
  void cache.invalidateQueries({ queryKey: ['message', conversationId, messageId] });
  void refreshConversations(cache);
}

export function historyOptions(cache: QueryClient, api: ChatApi, id: string) {
  return {
    queryKey: historyKey(id),
    staleTime: Infinity,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<History> => {
      const page = await api.history(id, {}, signal);
      const existing = cache.getQueryData<History>(historyKey(id));
      return { items: reconcileReplies(cache, id, mergeMessages(page.items, existing?.items ?? [])), hasMore: existing?.hasMore ?? page.hasMore,
        syncedThrough: existing?.syncedThrough ?? Math.max(0, ...page.items.map((message) => message.id)) };
    },
  };
}

export function acceptMessage(cache: QueryClient, message: Message) {
  cache.setQueryData<Message>(['message', message.conversationId, message.id], (previous) => mergeMessages(previous ? [previous] : [], [message])[0]);
  void cache.invalidateQueries({ queryKey: ['pins', message.conversationId] });
  cache.setQueriesData<Message>({ queryKey: ['message', message.conversationId] }, (item) => item ? updateReply(item, message) : undefined);
  cache.setQueriesData<InfiniteData<Page<Message>>>({ queryKey: ['message-search', message.conversationId] }, (data) => data ? {
    ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map((item) => item.id === message.id ? mergeMessages([item], [message])[0]! : updateReply(item, message)) })),
  } : undefined);
  const key = historyKey(message.conversationId);
  const append = () => cache.setQueryData<History>(key, (existing) => existing
    ? { ...existing, items: mergeMessages(existing.items.map((item) => updateReply(item, message)), [message]) } : undefined);
  // A message can arrive while the initial REST snapshot is still in flight.
  if (cache.getQueryData(key)) append();
  else {
    const query = cache.getQueryCache().find({ queryKey: key });
    void query?.promise?.then(() => {
      if (cache.getQueryCache().find({ queryKey: key }) === query) append();
    }).catch(() => undefined);
  }
  void refreshConversations(cache);
  if (message.editedAt) void cache.invalidateQueries({ queryKey: ['message-search', message.conversationId] });
}

export async function recoverHistory(cache: QueryClient, api: ChatApi, id: string, signal: AbortSignal) {
    signal.throwIfAborted();
    // Await an in-flight initial history before choosing the catch-up cursor.
    const data = await cache.fetchQuery(historyOptions(cache, api, id));
    signal.throwIfAborted();
    // Local sends/realtime events may be newer than missed messages, so use REST coverage, not the largest visible ID.
    let afterId = data.syncedThrough;
    while (!signal.aborted) {
      const page = await api.history(id, { afterId }, signal);
      signal.throwIfAborted();
      const next = page.items.at(-1)?.id;
      cache.setQueryData<History>(historyKey(id), (current) => current
        ? { ...current, items: mergeMessages(current.items, page.items), syncedThrough: next ?? afterId } : undefined);
      if (!page.hasMore) break;
      if (next === undefined || next <= afterId) throw new Error('Не удалось восстановить историю. Повторяем подключение.');
      afterId = next;
    }
    // afterId only finds new IDs. Re-read the cached range to recover edits and deletions.
    const oldest = data.items[0]?.id;
    if (oldest !== undefined) {
      let beforeId: number | undefined;
      while (!signal.aborted) {
        const page = await api.history(id, beforeId === undefined ? {} : { beforeId }, signal);
        signal.throwIfAborted();
        cache.setQueryData<History>(historyKey(id), (current) => current
          ? { ...current, items: mergeMessages(current.items, page.items) } : undefined);
        const first = page.items[0]?.id;
        if (!page.hasMore || first === undefined || first <= oldest) break;
        if (beforeId !== undefined && first >= beforeId) throw new Error('Не удалось обновить историю.');
        beforeId = first;
      }
      void cache.invalidateQueries({ queryKey: ['message-search', id] });
    }
}

export async function recoverHistories(cache: QueryClient, api: ChatApi, signal: AbortSignal) {
  const histories = cache.getQueryCache().findAll({ queryKey: ['history'] });
  await Promise.all(histories.map(async (query) => {
    const id = query.queryKey[1];
    if (typeof id === 'string') await recoverHistory(cache, api, id, signal);
  }));
  signal.throwIfAborted();
  await refreshConversations(cache);
}

export function useHistory(id: string) {
  const { api } = useSession();
  const cache = useQueryClient();
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), [id]);
  const history = useQuery(historyOptions(cache, api, id));
  const older = useMutation({
    mutationFn: async () => {
      const existing = cache.getQueryData<History>(historyKey(id));
      const beforeId = existing?.items[0]?.id;
      if (!beforeId || !existing?.hasMore) return;
      request.current = new AbortController();
      const page = await api.history(id, { beforeId }, request.current.signal);
      request.current.signal.throwIfAborted();
      cache.setQueryData<History>(historyKey(id), (current) => current
        ? { ...current, items: mergeMessages(page.items, current.items), hasMore: page.hasMore } : undefined);
    },
  });
  return { history, older };
}
