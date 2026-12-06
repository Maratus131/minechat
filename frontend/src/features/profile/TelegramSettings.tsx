import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../../api/client';
import { ErrorNotice } from '../../shared/ui';
import { useSession } from '../auth/Session';
import styles from './ProfilePage.module.css';

export function TelegramSettings() {
  const { api } = useSession();
  const status = useQuery({ queryKey: ['telegram'], queryFn: ({ signal }) => api.telegram(signal), refetchOnWindowFocus: true });
  const [link, setLink] = useState<{ url: string; expiresAt: number } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function change(unlink = false) {
    if (pending) return;
    const controller = new AbortController(); request.current = controller;
    setPending(true); setError(''); setLink(null);
    try {
      if (unlink) await api.unlinkTelegram(controller.signal);
      else {
        const result = await api.linkTelegram(controller.signal);
        if (!controller.signal.aborted) setLink({ url: result.url, expiresAt: Date.now() + result.expiresIn * 1000 });
      }
      if (!controller.signal.aborted) await status.refetch();
    } catch (cause) { if (!controller.signal.aborted) setError(errorMessage(cause)); }
    finally { if (!controller.signal.aborted) setPending(false); }
  }
  async function openTelegram() {
    if (!link || Date.now() >= link.expiresAt) { setLink(null); setError('Ссылка устарела. Создайте новую привязку.'); return; }
    try { if (window.minechat) await window.minechat.openTelegram(link.url); else window.open(link.url, '_blank', 'noopener,noreferrer'); }
    catch { setError('Не удалось открыть Telegram. Попробуйте ещё раз.'); }
  }
  return <section aria-labelledby="telegram-title">
    <h2 className={styles.section} id="telegram-title">Восстановление через Telegram</h2>
    {status.isPending && <p role="status">Проверяем привязку…</p>}
    {status.isError && <ErrorNotice error={status.error} retry={() => void status.refetch()} />}
    {status.data && <>
      {!status.data.available && <p>Восстановление через Telegram пока не настроено на сервере.</p>}
      {status.data.linked ? <><p>Telegram привязан{status.data.username ? `: @${status.data.username}` : ''}. Через бота можно восстановить пароль.</p>
        <button disabled={pending} onClick={() => { if (window.confirm('Отвязать Telegram? Восстановление пароля через него станет недоступно.')) void change(true); }}>Отвязать Telegram</button></>
        : status.data.available && <><p>Привяжите Telegram заранее, чтобы получать код восстановления пароля в боте.</p>
          <button disabled={pending} onClick={() => void change()}>{pending ? 'Подождите…' : link ? 'Получить новую ссылку' : 'Привязать Telegram'}</button>
          {link && <div className={styles.actions}><button onClick={() => void openTelegram()}>Открыть бота в Telegram</button><button onClick={() => void status.refetch()}>Проверить привязку</button><p>В боте нажмите «Запустить». Ссылка действует 10 минут.</p></div>}</>}
    </>}
    {error && <p className={styles.error} role="alert">{error}</p>}
  </section>;
}
