import { useEffect, useRef, useState } from 'react';
import type { ViewToken } from 'react-native';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { Message, ReadEvent, ReadState } from '../../frontend/src/api/contracts';
import { useSession } from './session';

export const readStateKey = (id: string) => ['read-state', id] as const;
export function mergeReadState(previous: ReadState | undefined, next: ReadState): ReadState {
  return { ...next, ownLastReadId: Math.max(previous?.ownLastReadId ?? 0, next.ownLastReadId),
    peerLastReadId: Math.max(previous?.peerLastReadId ?? 0, next.peerLastReadId) };
}
export function acceptReadEvent(cache: QueryClient, event: ReadEvent, userId: string) {
  cache.setQueryData<ReadState>(readStateKey(event.conversationId), (previous) => {
    const baseline = previous ?? { conversationId: event.conversationId, ownLastReadId: 0, peerLastReadId: 0 };
    return mergeReadState(previous, { ...baseline, ...(event.userId === userId ? { ownLastReadId: event.lastReadMessageId } : { peerLastReadId: event.lastReadMessageId }) });
  });
}

/** The cursor comes from visible FlatList rows, never from the newest loaded history page. */
export function useDirectRead(id: string, direct: boolean, active: boolean) {
  const { api } = useSession(); const cache = useQueryClient();
  const [visible, setVisible] = useState({ conversationId: id, messageId: 0 });
  const [failure, setFailure] = useState({ conversationId: id, messageId: 0 });
  const currentConversation = useRef(id); currentConversation.current = id;
  const visibleId = visible.conversationId === id ? visible.messageId : 0;
  const failedId = failure.conversationId === id ? failure.messageId : 0;
  // Fully visible small rows count, and oversized image/text rows can count by covering the viewport.
  const viewabilityConfig = useRef({ viewAreaCoveragePercentThreshold: 50, minimumViewTime: 250 }).current;
  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken<Message>[] }) => {
    const conversationId = currentConversation.current;
    setVisible({ conversationId, messageId: Math.max(0, ...viewableItems.filter((row) => row.isViewable && row.item.conversationId === conversationId).map((row) => row.item.id)) });
  }).current;
  const read = useQuery({ queryKey: readStateKey(id), enabled: direct, queryFn: async ({ signal }) => {
    const next = await api.readState(id, signal);
    return mergeReadState(cache.getQueryData<ReadState>(readStateKey(id)), next);
  }, structuralSharing: (oldData, newData) => mergeReadState(oldData as ReadState | undefined, newData as ReadState) });
  const own = read.data?.ownLastReadId ?? 0;
  useEffect(() => {
    if (!direct || !active || !read.isSuccess || visibleId <= own || visibleId === failedId) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void api.markRead(id, visibleId, controller.signal).then((next) => {
        if (!controller.signal.aborted) cache.setQueryData<ReadState>(readStateKey(id), (previous) => mergeReadState(previous, next));
      }).catch(() => { if (!controller.signal.aborted) setFailure({ conversationId: id, messageId: visibleId }); });
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, cache, id, direct, active, read.isSuccess, own, visibleId, failedId]);
  useEffect(() => { if (active) setFailure({ conversationId: id, messageId: 0 }); }, [active, id, read.dataUpdatedAt]);
  return { peerLastReadId: read.data?.peerLastReadId ?? 0, onViewableItemsChanged, viewabilityConfig };
}
