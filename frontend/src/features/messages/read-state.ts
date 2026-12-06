import type { ReadEvent, ReadState } from '../../api/contracts';
import type { QueryClient } from '@tanstack/react-query';
import type { ChatApi } from '../../api/client';

export const readKey = (id: string) => ['read-state', id] as const;
export function mergeReadState(previous: ReadState | undefined, incoming: ReadState): ReadState {
  if (!previous || previous.conversationId !== incoming.conversationId) return incoming;
  return { ...incoming, ownLastReadId: Math.max(previous.ownLastReadId, incoming.ownLastReadId), peerLastReadId: Math.max(previous.peerLastReadId, incoming.peerLastReadId) };
}
export function acceptRead(cache: QueryClient, event: ReadEvent, ownUserId: string) {
  cache.setQueryData<ReadState>(readKey(event.conversationId), (current) => mergeReadState(current, {
    conversationId: event.conversationId, ownLastReadId: event.userId === ownUserId ? event.lastReadMessageId : 0,
    peerLastReadId: event.userId !== ownUserId ? event.lastReadMessageId : 0,
  }));
}
export function readOptions(cache: QueryClient, api: ChatApi, id: string) {
  return { queryKey: readKey(id), queryFn: async ({ signal }: { signal: AbortSignal }) => {
    const incoming = await api.readState(id, signal);
    return mergeReadState(cache.getQueryData<ReadState>(readKey(id)), incoming);
  } };
}
