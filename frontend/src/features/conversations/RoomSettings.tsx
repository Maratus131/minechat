import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Channel, Group } from '../../api/contracts';
import { errorMessage } from '../../api/client';
import { useSession } from '../auth/Session';
import { RoomAvatar } from './RoomAvatar';
import styles from './RoomSettings.module.css';

export function RoomSettings({ kind, room }: { kind: 'groups' | 'channels'; room: Channel | Group }) {
  const { api } = useSession();
  const cache = useQueryClient();
  const [title, setTitle] = useState(room.title);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const request = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => request.current?.abort(), []);
  if (room.viewerRole !== 'OWNER' && room.viewerRole !== 'ADMIN') return null;

  async function change(operation: (signal: AbortSignal) => Promise<Channel | Group>) {
    if (pending) return;
    const controller = new AbortController(); request.current = controller;
    setPending(true); setError(''); setNotice('');
    try {
      const next = await operation(controller.signal);
      if (controller.signal.aborted) return;
      cache.setQueryData([kind === 'groups' ? 'group' : 'channel', room.id], next);
      for (const key of [kind, 'channel-search']) void cache.invalidateQueries({ queryKey: [key] });
      setTitle(next.title); setNotice('Настройки сохранены.');
    } catch (cause) { if (!controller.signal.aborted) setError(errorMessage(cause)); }
    finally { if (!controller.signal.aborted) setPending(false); }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    const value = title.trim();
    if (!value || value.length > 80) { setError('Название должно содержать от 1 до 80 символов.'); return; }
    void change((signal) => kind === 'groups' ? api.updateGroup(room.id, value, signal) : api.updateChannel(room.id, value, signal));
  }
  function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]; event.target.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png'].includes(file.type) || !file.size || file.size > 5 * 1024 * 1024) {
      setError('Выберите JPEG или PNG размером до 5 МиБ.'); return;
    }
    void change((signal) => api.roomAvatarChange(kind, room.id, file, signal));
  }
  return <section className={styles.panel} aria-labelledby="room-settings-title">
    <h2 id="room-settings-title">Настройки {kind === 'groups' ? 'группы' : 'канала'}</h2>
    <div className={styles.picture}><RoomAvatar kind={kind} room={room} /></div>
    <div className={styles.actions}><button disabled={pending} onClick={() => fileInput.current?.click()}>Изменить фото</button>
      {room.avatarId && <button disabled={pending} onClick={() => void change((signal) => api.roomAvatarChange(kind, room.id, null, signal))}>Удалить фото</button>}</div>
    <input ref={fileInput} hidden type="file" accept="image/jpeg,image/png" disabled={pending} onChange={upload} />
    <form onSubmit={submit}><label>Название<input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} required disabled={pending} /></label>
      <button className="primary" disabled={pending || !title.trim()}>{pending ? 'Сохраняем…' : 'Сохранить название'}</button></form>
    {error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </section>;
}
