import { FlatList, Modal, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { Message } from '../../frontend/src/api/contracts';
import { useSession } from './session';
import { errorMessage } from './api';
import { acceptMessage } from './history';
import { Button, Label, Notice, Title, s } from './ui';

export function ForwardMessage({ message, onClose }: { message: Message; onClose: () => void }) {
  const { api } = useSession(); const cache = useQueryClient();
  const direct = useInfiniteQuery({ queryKey: ['conversations'], initialPageParam: 0, queryFn: ({ pageParam, signal }) => api.conversations(pageParam, signal), getNextPageParam: (page, pages) => page.hasMore ? pages.length : undefined });
  const groups = useInfiniteQuery({ queryKey: ['groups'], initialPageParam: 0, queryFn: ({ pageParam, signal }) => api.groups(pageParam, signal), getNextPageParam: (page, pages) => page.hasMore ? pages.length : undefined });
  const channels = useInfiniteQuery({ queryKey: ['channels'], initialPageParam: 0, queryFn: ({ pageParam, signal }) => api.channels(pageParam, signal), getNextPageParam: (page, pages) => page.hasMore ? pages.length : undefined });
  const send = useMutation({ mutationFn: (id: string) => api.forwardMessage(id, message.conversationId, message.id), onSuccess: (next) => { acceptMessage(cache, next); onClose(); } });
  const targets = [
    ...(direct.data?.pages.flatMap((page) => page.items).map((item) => ({ id: item.id, title: item.peer.displayName, kind: 'Личный чат' })) ?? []),
    ...(groups.data?.pages.flatMap((page) => page.items).filter((item) => item.viewerRole !== 'READER').map((item) => ({ id: item.id, title: item.title, kind: 'Группа' })) ?? []),
    ...(channels.data?.pages.flatMap((page) => page.items).filter((item) => item.viewerRole === 'OWNER' || item.viewerRole === 'ADMIN').map((item) => ({ id: item.id, title: item.title, kind: 'Канал' })) ?? []),
  ];
  const unique = [...new Map(targets.map((target) => [target.id, target])).values()];
  const loading = direct.isPending || groups.isPending || channels.isPending;
  const queries = [{ title: 'Личные чаты', query: direct }, { title: 'Группы', query: groups }, { title: 'Каналы', query: channels }];
  return <Modal visible animationType="slide" onRequestClose={() => { if (!send.isPending) onClose(); }}><SafeAreaView style={s.screen} accessibilityViewIsModal>
    <View style={s.content}><Title>Переслать сообщение</Title><Label>Выберите переписку для отправки.</Label><Button title="Отмена" disabled={send.isPending} onPress={onClose} />
      {send.error && <Notice text={errorMessage(send.error)} />}
    </View>
    <FlatList data={unique} keyExtractor={(item) => item.id} renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityLabel={`Переслать в ${item.title}`} accessibilityState={{ disabled: send.isPending }} disabled={send.isPending} style={s.item} onPress={() => send.mutate(item.id)}>
      <Text style={s.ink}>{send.isPending && send.variables === item.id ? 'Отправляем…' : item.title}</Text><Text style={s.ink}>{item.kind}</Text>
    </Pressable>}
      ListEmptyComponent={<View style={s.content}><Label>{loading ? 'Загрузка переписок…' : 'Нет доступных переписок для отправки.'}</Label></View>}
      ListFooterComponent={<View style={s.content}>{queries.map(({ title, query }) => <View key={title}>
        {query.error && <><Notice text={`${title}: ${errorMessage(query.error)}`} /><Button title="Повторить загрузку" onPress={() => { void query.refetch(); }} /></>}
        {query.hasNextPage && <Button title={`Ещё: ${title.toLowerCase()}`} disabled={query.isFetchingNextPage || send.isPending} onPress={() => { void query.fetchNextPage(); }} />}
      </View>)}</View>} />
  </SafeAreaView></Modal>;
}
