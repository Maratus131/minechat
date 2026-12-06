import { useRef } from 'react';
import { FlatList, Modal, Platform, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useSession } from './session';
import { errorMessage } from './api';
import { Button, Label, Notice, Title, s } from './ui';

export function usePins(id: string) {
  const { api } = useSession();
  return useInfiniteQuery({ queryKey: ['pins', id], initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => api.pins(id, pageParam, signal), getNextPageParam: (page, pages) => page.hasMore ? pages.length : undefined });
}
export function PinnedMessages({ id, visible, onClose, onOpenMessage }: { id: string; visible: boolean; onClose: () => void; onOpenMessage: (id: number) => void }) {
  const pins = usePins(id);
  const pending = useRef<number | null>(null);
  function openPending() {
    const messageId = pending.current; pending.current = null;
    if (messageId !== null) onOpenMessage(messageId);
  }
  function open(messageId: number) {
    pending.current = messageId; onClose();
    if (Platform.OS !== 'ios') requestAnimationFrame(openPending);
  }
  const items = [...new Map(pins.data?.pages.flatMap((page) => page.items).filter((message) => !message.deleted).map((message) => [message.id, message])).values()];
  return <Modal visible={visible} animationType="slide" onRequestClose={onClose} onDismiss={openPending}><SafeAreaView style={s.screen} accessibilityViewIsModal>
    <View style={s.content}><Title>Закреплённые сообщения</Title><Button title="Вернуться в чат" onPress={onClose} /></View>
    {pins.error && <View style={s.content}><Notice text={errorMessage(pins.error)} /><Button title="Повторить" onPress={() => { void pins.refetch(); }} /></View>}
    <FlatList data={items} keyExtractor={(item) => String(item.id)} renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityLabel={`Открыть закреплённое сообщение: ${item.text || 'Вложение'}`} onPress={() => open(item.id)} style={s.item}>
      <Text style={s.ink}>{item.sender.displayName}</Text><Text style={s.ink} numberOfLines={3}>{item.text || 'Вложение'}</Text>
    </Pressable>}
      ListEmptyComponent={pins.isPending || pins.isSuccess ? <View style={s.content}><Label>{pins.isPending ? 'Загрузка…' : 'Закреплённых сообщений нет.'}</Label></View> : null}
      ListFooterComponent={pins.hasNextPage ? <View style={s.content}><Button title={pins.isFetchingNextPage ? 'Загрузка…' : 'Ещё закреплённые'} disabled={pins.isFetchingNextPage} onPress={() => { void pins.fetchNextPage(); }} /></View> : null} />
  </SafeAreaView></Modal>;
}
