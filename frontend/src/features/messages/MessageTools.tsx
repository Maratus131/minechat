import { createContext, useContext, useEffect, useRef, useState, type PropsWithChildren, type ReactNode } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Message } from '../../api/contracts';
import { errorMessage } from '../../api/client';
import { ErrorNotice } from '../../shared/ui';
import { useSession } from '../auth/Session';
import { useConversations } from '../conversations/queries';
import { useGroups } from '../groups/queries';
import { useChannels } from '../channels/queries';
import { acceptMessage, historyKey, mergeMessages, type History } from './history';
import { MessageItem } from './MessageItem';
import styles from './tools.module.css';

interface Tools {
  id: string; canWrite: boolean; canPin: boolean; direct: boolean;
  reply: Message | null; setReply: (message: Message | null) => void;
  forward: (message: Message) => void; openOriginal: (id: number) => void; pin: (message: Message) => void;
}
const Context = createContext<Tools | null>(null);
export const useMessageTools = () => useContext(Context);
export function messagePreview(message: Pick<Message, 'text' | 'deleted' | 'attachments'>) {
  return message.deleted ? 'Сообщение удалено' : message.text || (message.attachments.some((file) => /\.(png|jpe?g|webp|gif)$/i.test(file.filename)) ? 'Фото' : 'Вложение');
}
function Modal({ title, onClose, children }: PropsWithChildren<{ title: string; onClose: () => void }>) {
  const element = useRef<HTMLDialogElement>(null);
  useEffect(() => { const dialog = element.current; dialog?.showModal(); return () => dialog?.close(); }, []);
  return <dialog ref={element} className={styles.modal} aria-label={title} onCancel={onClose} onClose={onClose}>
    <header><h2>{title}</h2><button autoFocus onClick={onClose} aria-label="Закрыть">×</button></header>{children}
  </dialog>;
}
export function MessageToolsProvider({ id, canWrite, canPin, direct = false, children }: PropsWithChildren<{ id: string; canWrite: boolean; canPin: boolean; direct?: boolean }>) {
  const { api, user } = useSession();
  const cache = useQueryClient();
  const [reply, setReply] = useState<Message | null>(null);
  const [forward, setForward] = useState<Message | null>(null);
  const [original, setOriginal] = useState<number | null>(null);
  const [feedback, setFeedback] = useState('');
  const request = useRef<AbortController | null>(null);
  const [pinning, setPinning] = useState(false);
  useEffect(() => () => request.current?.abort(), []);
  async function freshMessage(messageId: number, signal: AbortSignal) {
    const incoming = await api.message(id, messageId, signal);
    if (cache.getQueryData(['deleted-message', id, messageId])) return { ...incoming, deleted: true, text: '', attachments: [], pinned: false };
    const single = cache.getQueryData<Message>(['message', id, messageId]);
    const history = cache.getQueryData<History>(historyKey(id))?.items.find((item) => item.id === messageId);
    return mergeMessages([incoming], single ? [single] : [], history ? [history] : [])[0]!;
  }
  const replyData = useQuery({ queryKey: ['message', id, reply?.id], queryFn: ({ signal }) => freshMessage(reply!.id, signal), enabled: !!reply, retry: false });
  const originalData = useQuery({ queryKey: ['message', id, original], queryFn: ({ signal }) => freshMessage(original!, signal), enabled: original !== null, retry: false });
  async function pin(message: Message) {
    if (!canPin || pinning) return;
    const controller = new AbortController(); request.current = controller; setPinning(true); setFeedback('');
    try { const updated = await api.pin(id, message.id, !message.pinned, controller.signal); if (!controller.signal.aborted) acceptMessage(cache, updated); }
    catch (cause) { if (!controller.signal.aborted) setFeedback(errorMessage(cause)); }
    finally { if (!controller.signal.aborted) setPinning(false); }
  }
  function openOriginal(messageId: number) {
    const row = document.querySelector<HTMLElement>(`[data-message-id="${messageId}"]`);
    if (row) { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); row.querySelector<HTMLElement>('article')?.focus({ preventScroll: true }); }
    else setOriginal(messageId);
  }
  function chooseReply(message: Message | null) {
    if (message) cache.setQueryData<Message>(['message', id, message.id], (previous) => mergeMessages(previous ? [previous] : [], [message])[0]);
    setReply(message);
  }
  return <Context.Provider value={{ id, canWrite, canPin, direct, reply: replyData.data ?? reply, setReply: chooseReply, forward: setForward, openOriginal, pin: (message) => { void pin(message); } }}>
    {feedback && <p className={styles.feedback} role="alert">{feedback}<button onClick={() => setFeedback('')}>Закрыть</button></p>}{children}
    {forward && <ForwardPicker source={forward} onClose={() => setForward(null)} />}
    {original !== null && <Modal title="Исходное сообщение" onClose={() => setOriginal(null)}>
      {originalData.isPending && <p role="status">Загрузка…</p>}{originalData.isError && <ErrorNotice error={originalData.error} retry={() => void originalData.refetch()} />}
      {originalData.data && <MessageItem message={originalData.data} mine={originalData.data.sender.id === user.id} showDate interactive={false} />}
    </Modal>}
  </Context.Provider>;
}

function ForwardPicker({ source, onClose }: { source: Message; onClose: () => void }) {
  const { api } = useSession(); const cache = useQueryClient();
  const personal = useConversations(), groups = useGroups(), channels = useChannels();
  const [pending, setPending] = useState(false), [error, setError] = useState(''), [sent, setSent] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const targets = [
    ...(personal.data?.pages.flatMap((page) => page.items).map((item) => ({ id: item.id, name: item.peer.displayName, kind: 'Личный чат' })) ?? []),
    ...(groups.data?.pages.flatMap((page) => page.items).filter((item) => item.viewerRole !== 'READER').map((item) => ({ id: item.id, name: item.title, kind: 'Группа' })) ?? []),
    ...(channels.data?.pages.flatMap((page) => page.items).filter((item) => item.viewerRole === 'OWNER' || item.viewerRole === 'ADMIN').map((item) => ({ id: item.id, name: item.title, kind: 'Канал' })) ?? []),
  ];
  async function send(id: string) {
    if (pending) return; const controller = new AbortController(); request.current = controller; setPending(true); setError('');
    try { const message = await api.forward(id, source.conversationId, source.id, controller.signal); if (!controller.signal.aborted) { acceptMessage(cache, message); setSent('Сообщение переслано.'); } }
    catch (cause) { if (!controller.signal.aborted) setError(errorMessage(cause)); }
    finally { if (!controller.signal.aborted) setPending(false); }
  }
  return <Modal title="Переслать сообщение" onClose={onClose}>
    {sent ? <><p role="status">{sent}</p><button onClick={onClose}>Готово</button></> : <>
      {targets.length === 0 && ![personal, groups, channels].some((query) => query.isPending) && <p>Нет доступных переписок для отправки.</p>}
      {([personal, groups, channels] as const).map((query, index) => <div key={index}>{query.isPending && <p role="status">Загрузка…</p>}{query.isError && <ErrorNotice error={query.error} retry={() => void query.refetch()} />}</div>)}
      <ul className={styles.targets}>{[...new Map(targets.map((target) => [target.id, target])).values()].map((target) => <li key={target.id}><button disabled={pending} onClick={() => void send(target.id)}><strong>{target.name}</strong><small>{target.kind}</small></button></li>)}</ul>
      <div className={styles.actions}>{[personal, groups, channels].map((query, index) => query.hasNextPage && <button key={index} disabled={query.isFetchingNextPage || pending} onClick={() => void query.fetchNextPage()}>Ещё {['личные чаты', 'группы', 'каналы'][index]}</button>)}</div>
      {pending && <p role="status">Отправляем…</p>}{error && <p role="alert">{error}</p>}
    </>}
  </Modal>;
}
export function PinnedMessages() {
  const tools = useMessageTools();
  return tools ? <Pins tools={tools} /> : null;
}
function Pins({ tools }: { tools: Tools }) {
  const { api } = useSession(); const cache = useQueryClient(); const [expanded, setExpanded] = useState(false);
  const pins = useInfiniteQuery({ queryKey: ['pins', tools.id], initialPageParam: 0, queryFn: async ({ pageParam, signal }) => {
    const page = await api.pins(tools.id, pageParam, signal);
    const known = cache.getQueryData<History>(historyKey(tools.id))?.items ?? [];
    const latest = new Map(mergeMessages(page.items, known).map((item) => [item.id, item]));
    return { ...page, items: page.items.map((item) => mergeMessages([latest.get(item.id)!], cache.getQueryData<Message>(['message', tools.id, item.id]) ? [cache.getQueryData<Message>(['message', tools.id, item.id])!] : [])[0]!)
      .filter((item) => !item.deleted && item.pinned && !cache.getQueryData(['deleted-message', tools.id, item.id])) };
  }, getNextPageParam: (last, pages) => last.hasMore ? pages.length : undefined });
  const items = [...new Map(pins.data?.pages.flatMap((page) => page.items).filter((item) => !item.deleted).map((item) => [item.id, item])).values()];
  const heading: ReactNode = items.length ? `Закреплено: ${messagePreview(items[0]!).slice(0, 100)}` : 'Закреплённые сообщения';
  return <div className={styles.pins}>
    {pins.isError ? <ErrorNotice error={pins.error} retry={() => void pins.refetch()} /> : items.length > 0 && <button className={styles.pinHeading} onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>⌖ {heading} · {items.length}{pins.hasNextPage ? '+' : ''}</button>}
    {expanded && <div className={styles.pinList}><ul>{items.map((message) => <li key={message.id}><button onClick={() => tools.openOriginal(message.id)}>{messagePreview(message).slice(0, 200)}</button>{tools.canPin && <button onClick={() => tools.pin(message)}>Открепить</button>}</li>)}</ul>
      {pins.hasNextPage && <button disabled={pins.isFetchingNextPage} onClick={() => void pins.fetchNextPage()}>Ещё закреплённые</button>}</div>}
  </div>;
}
