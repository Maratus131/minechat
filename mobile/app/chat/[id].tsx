import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '../../src/session';
import { acceptMessage, recoverHistory, useHistory } from '../../src/history';
import { errorMessage } from '../../src/api';
import { Button, colors, Label, Notice, s } from '../../src/ui';
import { IconButton } from '../../src/Icon';
import { ActionSheet, type SheetAction } from '../../src/ActionSheet';
import { MessageItem } from '../../src/MessageItem';
import { Composer } from '../../src/Composer';
import { SearchMessages } from '../../src/SearchMessages';
import { Avatar } from '../../src/Avatar';
import { ChatAvatar } from '../../src/ChatAvatar';
import { ChatSettings } from '../../src/ChatSettings';
import { ChatBackground } from '../../src/ChatBackground';
import { useDirectRead } from '../../src/readState';
import { PinnedMessages, usePins } from '../../src/PinnedMessages';
import { OriginalMessage } from '../../src/OriginalMessage';
import { ForwardMessage } from '../../src/ForwardMessage';
import type { Message, User } from '../../../frontend/src/api/contracts';

export default function ChatRoute() {
  const params = useLocalSearchParams<{ id: string; kind: string; title: string; peerId: string; peerAvatarId: string }>();
  if (!params.id || !/^[\da-f-]{36}$/i.test(params.id)) return <View style={s.content}><Notice text="Некорректный адрес переписки." /><Button title="К чатам" onPress={() => router.replace('/')} /></View>;
  const title = params.title || 'Переписка';
  const peer: User | undefined = params.kind === 'direct' && params.peerId ?
    { id: params.peerId, username: '', displayName: title, avatarId: params.peerAvatarId || null } : undefined;
  return <Chat key={params.id} id={params.id} kind={params.kind === 'channel' ? 'channel' : params.kind === 'group' ? 'group' : 'direct'} title={title} peer={peer} />;
}
function Chat({ id, kind, title, peer }: { id: string; kind: 'channel' | 'group' | 'direct'; title: string; peer?: User }) {
  const { api, auth } = useSession(); const cache = useQueryClient();
  const isChannel = kind === 'channel';
  const isGroup = kind === 'group';
  const [search, setSearch] = useState(false);
  const [settings, setSettings] = useState(false);
  const [pinsOpen, setPinsOpen] = useState(false);
  const [originalId, setOriginalId] = useState<number | null>(null);
  const [forwarding, setForwarding] = useState<Message | null>(null);
  const [replying, setReplying] = useState<Message | null>(null);
  const [messageOverlays, setMessageOverlays] = useState<Set<number>>(() => new Set());
  const overlayChanged = useCallback((messageId: number, open: boolean) => setMessageOverlays((previous) => {
    if (previous.has(messageId) === open) return previous;
    const next = new Set(previous); if (open) next.add(messageId); else next.delete(messageId); return next;
  }), []);
  const list = useRef<FlatList<Message>>(null);
  const scrollTarget = useRef<number | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  useFocusEffect(useCallback(() => {
    if (kind !== 'direct') return;
    setFocused(true);
    setForeground(AppState.currentState === 'active');
    void cache.invalidateQueries({ queryKey: ['presence', id], exact: true });
    const listener = AppState.addEventListener('change', (state) => {
      const active = state === 'active';
      setForeground(active);
      if (active) void cache.invalidateQueries({ queryKey: ['presence', id], exact: true });
      else void cache.cancelQueries({ queryKey: ['presence', id], exact: true });
    });
    return () => { setFocused(false); listener.remove(); void cache.cancelQueries({ queryKey: ['presence', id], exact: true }); };
  }, [cache, id, kind]));
  const presenceEnabled = kind === 'direct' && focused && foreground;
  const reading = useDirectRead(id, kind === 'direct', presenceEnabled && !search && !settings && !pinsOpen && !actionsOpen && originalId === null && forwarding === null && messageOverlays.size === 0);
  const pins = usePins(id);
  const presence = useQuery({ queryKey: ['presence', id], queryFn: ({ signal }) => api.presence(id, signal),
    enabled: presenceEnabled, staleTime: 30_000, refetchInterval: presenceEnabled ? 15_000 : false, refetchIntervalInBackground: false, retry: 1 });
  const online = presenceEnabled && !presence.isError && !presence.isStale && presence.data?.online === true && presence.data.userId === peer?.id;
  useEffect(() => {
    if (!search) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { setSearch(false); return true; });
    return () => listener.remove();
  }, [search]);
  const recoveryRequest = useRef<AbortController | null>(null);
  const [recovery, setRecovery] = useState<{ status: 'idle' | 'syncing' } | { status: 'error'; message: string }>({ status: 'idle' });
  useEffect(() => () => recoveryRequest.current?.abort(), [id]);
  const { history, older } = useHistory(id);
  async function synchronizeSubscription() {
    recoveryRequest.current?.abort();
    const controller = new AbortController(); recoveryRequest.current = controller;
    setRecovery({ status: 'syncing' });
    try { await recoverHistory(cache, api, id, controller.signal); if (!controller.signal.aborted) setRecovery({ status: 'idle' }); }
    catch (error) { if (!controller.signal.aborted) setRecovery({ status: 'error', message: errorMessage(error) }); }
  }
  const channel = useQuery({ queryKey: ['channel', id], enabled: isChannel, queryFn: ({ signal }) => api.channel(id, signal), refetchInterval: 30_000 });
  const group = useQuery({ queryKey: ['group', id], enabled: isGroup, queryFn: ({ signal }) => api.group(id, signal), refetchInterval: 30_000 });
  const subscription = useMutation({ mutationFn: () => api.subscribe(id, !channel.data?.subscribed), onSuccess: async (value) => {
    cache.setQueryData(['channel', id], value);
    void cache.invalidateQueries({ queryKey: ['channels'] });
    void cache.invalidateQueries({ queryKey: ['channel-search'] });
    if (value.subscribed) await synchronizeSubscription();
  } });
  const role = isChannel ? channel.data?.viewerRole : isGroup ? group.data?.viewerRole : undefined;
  const canPublish = kind === 'direct' || isChannel && (role === 'OWNER' || role === 'ADMIN') || isGroup && (role === 'OWNER' || role === 'ADMIN' || role === 'MEMBER');
  const canModerate = role === 'OWNER' || role === 'ADMIN';
  const canEdit = (message: Message) => !message.deleted && canPublish && message.sender.id === auth?.user.id;
  const canDelete = (message: Message) => !message.deleted && (canModerate || kind === 'direct' && message.sender.id === auth?.user.id || isGroup && role === 'MEMBER' && message.sender.id === auth?.user.id);
  const deletion = useMutation({ mutationFn: (messageId: number) => api.deleteMessage(id, messageId), onSuccess: (message) => {
    acceptMessage(cache, message);
    void cache.invalidateQueries({ queryKey: ['message-search', id] });
  } });
  const pin = useMutation({ mutationFn: (message: Message) => api.setPinned(id, message.id, !message.pinned), onSuccess: (message) => {
    acceptMessage(cache, message); void cache.invalidateQueries({ queryKey: ['pins', id] });
  } });
  const messages = [...(history.data?.items ?? [])].reverse();
  const replyTo = replying ? history.data?.items.find((message) => message.id === replying.id) ?? replying : null;
  const latestPin = pins.data?.pages.flatMap((page) => page.items).find((message) => !message.deleted);
  function openMessage(messageId: number) {
    setPinsOpen(false);
    const index = messages.findIndex((message) => message.id === messageId);
    if (index >= 0 && !search) {
      setOriginalId(null); scrollTarget.current = messageId;
      try { list.current?.scrollToIndex({ index, animated: true, viewPosition: 0.5 }); }
      catch { setOriginalId(messageId); }
    } else setOriginalId(messageId);
  }
  function reply(message: Message) { setReplying(message); setSearch(false); }
  const actions: SheetAction[] = [{ title: search ? 'Закрыть поиск' : 'Поиск сообщений', onPress: () => setSearch(!search) }];
  actions.push({ title: 'Закреплённые сообщения', onPress: () => setPinsOpen(true) });
  if (canModerate && (group.data || channel.data)) actions.push({ title: isGroup ? 'Настройки группы' : 'Настройки канала', onPress: () => setSettings(true) });
  if (group.data || channel.data && canModerate) actions.push({ title: isGroup ? 'Участники и роли' : 'Подписчики и роли', onPress: () => router.push({ pathname: '/members/[id]', params: { id, kind } }) });
  if (channel.data && channel.data.owner.id !== auth?.user.id) actions.push({ title: subscription.isPending ? 'Подождите…' : channel.data.subscribed ? 'Отписаться от канала' : 'Подписаться на канал', disabled: subscription.isPending, onPress: () => subscription.mutate() });
  const subtitle = online ? 'В сети' : group.data ? `${group.data.memberCount} участников · ${role === 'READER' ? 'Только чтение' : 'Группа'}` : channel.data ? `${channel.data.subscriberCount} подписчиков · Канал` : isChannel ? 'Канал' : isGroup ? 'Группа' : 'Личный чат';
  return <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <View style={styles.header}><IconButton icon="back" label="Назад к чатам" onPress={() => router.canGoBack() ? router.back() : router.replace('/')} />{peer && <Avatar user={peer} size={36} />}{(group.data || channel.data) && <ChatAvatar kind={isGroup ? 'groups' : 'channels'} id={id} title={group.data?.title || channel.data?.title || title} avatarId={group.data?.avatarId || channel.data?.avatarId || null} size={36} />}<View style={styles.headerText}><Text accessibilityRole="header" numberOfLines={1} style={styles.title}>{channel.data?.title || group.data?.title || title}</Text><Text numberOfLines={1} style={[styles.subtitle, online && styles.online]}>{subtitle}</Text></View><IconButton icon={search ? 'close' : 'more'} label={search ? 'Закрыть поиск' : 'Действия чата'} onPress={() => search ? setSearch(false) : setActionsOpen(true)} /></View>
    {settings && canModerate && (group.data || channel.data) && <ChatSettings kind={isGroup ? 'groups' : 'channels'} chat={(isGroup ? group.data : channel.data)!} onClose={() => setSettings(false)} />}
    <PinnedMessages id={id} visible={pinsOpen} onClose={() => setPinsOpen(false)} onOpenMessage={openMessage} />
    {originalId !== null && <OriginalMessage conversationId={id} messageId={originalId} onClose={() => setOriginalId(null)} onOpenMessage={openMessage} />}
    {forwarding && <ForwardMessage message={forwarding} onClose={() => setForwarding(null)} />}
    <ActionSheet title={channel.data?.title || group.data?.title || title} visible={actionsOpen} onClose={() => setActionsOpen(false)} actions={actions} description={channel.data ? `@${channel.data.username}${channel.data.description ? `\n${channel.data.description}` : ''}` : undefined} />
    <View>
      {isChannel && channel.isPending && <Label>Загрузка канала…</Label>}
      {isChannel && channel.error && <><Notice text={errorMessage(channel.error)} /><Button title="Повторить" onPress={() => { void channel.refetch(); }} /></>}
      {isGroup && group.isPending && <Label>Загрузка группы…</Label>}
      {isGroup && group.error && <><Notice text={errorMessage(group.error)} /><Button title="Повторить" onPress={() => { void group.refetch(); }} /></>}
      {subscription.error && <Notice text={errorMessage(subscription.error)} />}
      {recovery.status === 'syncing' && <Label>Восстановление публикаций…</Label>}
      {recovery.status === 'error' && <><Notice text={recovery.message} /><Button title="Восстановить историю" onPress={() => { void synchronizeSubscription(); }} /></>}
      {deletion.error && <Notice text={errorMessage(deletion.error)} />}
      {pin.error && <Notice text={errorMessage(pin.error)} />}
    </View>
    {latestPin && <Pressable accessibilityRole="button" accessibilityLabel="Открыть закреплённые сообщения" onPress={() => setPinsOpen(true)} style={styles.pinned}><Text style={styles.subtitle}>Закреплённое сообщение</Text><Text style={styles.title} numberOfLines={1}>{latestPin.text || 'Вложение'}</Text></Pressable>}
    {search ? <SearchMessages id={id} canEdit={canEdit} canDelete={canDelete} deleting={deletion.isPending} onDelete={(messageId) => deletion.mutate(messageId)} onReply={canPublish ? reply : undefined} onForward={setForwarding} onPin={kind === 'direct' || canModerate ? (message) => { if (!pin.isPending) pin.mutate(message); } : undefined} onOpenMessage={openMessage} peerLastReadId={kind === 'direct' ? reading.peerLastReadId : undefined} /> : <>
      {history.isPending && <Label>Загрузка истории…</Label>}
      {history.error && <><Notice text={errorMessage(history.error)} /><Button title="Повторить" onPress={() => { void history.refetch(); }} /></>}
      {older.error && <Notice text={errorMessage(older.error)} />}
      <ChatBackground><FlatList ref={list} style={s.fill} inverted data={messages} keyExtractor={(message) => String(message.id)}
        onViewableItemsChanged={reading.onViewableItemsChanged} viewabilityConfig={reading.viewabilityConfig}
        onScrollToIndexFailed={() => { if (scrollTarget.current !== null) setOriginalId(scrollTarget.current); }}
        maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 60 }}
        keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" renderItem={({ item }) => <MessageItem message={item}
          canDelete={canDelete(item)} canEdit={canEdit(item)}
          onReply={canPublish ? () => reply(item) : undefined} onForward={() => setForwarding(item)} onOpenMessage={openMessage}
          onPin={kind === 'direct' || canModerate ? () => { if (!pin.isPending) pin.mutate(item); } : undefined}
          read={kind === 'direct' ? item.id <= reading.peerLastReadId : undefined}
          onOverlayChange={overlayChanged}
          deleting={deletion.isPending} onDelete={() => deletion.mutate(item.id)} />}
        ListEmptyComponent={history.isSuccess ? <View style={s.content}><Label>Сообщений пока нет.</Label></View> : null}
        ListFooterComponent={history.data?.hasMore ? <View style={s.content}><Button title={older.isPending ? 'Загрузка…' : 'Старые сообщения'} disabled={older.isPending} onPress={() => older.mutate()} /></View> : null} /></ChatBackground>
      {canPublish ? <Composer id={id} replyTo={replyTo} onCancelReply={() => setReplying(null)} /> : <View style={s.content}><Label>{isChannel && (channel.isPending || channel.error) || isGroup && (group.isPending || group.error)
        ? 'Дождитесь загрузки прав чата.' : isGroup ? 'В этой группе у вас доступ только для чтения.' : 'Публиковать в канале могут владельцы и администраторы.'}</Label></View>}
    </>}
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  header: { padding: 8, gap: 8, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.panel, borderBottomWidth: 2, borderBottomColor: '#171e14' },
  headerText: { flex: 1, minWidth: 0, gap: 4 },
  title: { fontFamily: 'RobotoMono_400Regular', color: colors.ink, fontSize: 14, fontWeight: '700' },
  subtitle: { fontFamily: 'RobotoMono_400Regular', color: '#50584a', fontSize: 10 },
  online: { color: '#365c18', fontWeight: '700' },
  pinned: { paddingHorizontal: 16, paddingVertical: 8, gap: 4, backgroundColor: colors.mine, borderBottomWidth: 2, borderBottomColor: '#678d36' },
});
