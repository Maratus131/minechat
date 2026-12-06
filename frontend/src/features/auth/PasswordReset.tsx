import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChatApi, errorMessage } from '../../api/client';
import styles from './AuthPage.module.css';

export function PasswordReset({ onBack }: { onBack: () => void }) {
  const [username, setUsername] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [sent, setSent] = useState(false);
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (!/^[a-zA-Z0-9_]{3,32}$/.test(username.trim())) { setError('Введите логин аккаунта Minechat.'); return; }
    if (sent && (!/^\d{6}$/.test(code) || password.length < 8 || new TextEncoder().encode(password).length > 72)) {
      setError('Введите код из 6 цифр и новый пароль от 8 символов, до 72 байт UTF-8.'); return;
    }
    const controller = new AbortController(); request.current = controller;
    const api = new ChatApi(); setPending(true); setError('');
    try {
      if (sent) await api.confirmPasswordReset(username.trim(), code, password, controller.signal);
      else await api.requestPasswordReset(username.trim(), controller.signal);
      if (!controller.signal.aborted) { if (sent) { setDone(true); setPassword(''); setCode(''); } else setSent(true); }
    } catch (cause) { if (!controller.signal.aborted) setError(errorMessage(cause)); }
    finally { api.dispose(); if (!controller.signal.aborted) setPending(false); }
  }
  return <>
    <h1 id="auth-title">Восстановить пароль</h1>
    {done ? <><p role="status">Пароль изменён. Войдите с новым паролем.</p><button className="primary" onClick={onBack}>Ко входу</button></>
      : <><p className={styles.intro}>Код придёт в Telegram, если вы заранее привязали его в профиле Minechat.</p>
        <form className={styles.form} onSubmit={(event) => void submit(event)}>
          <label>Логин Minechat<input autoComplete="username" autoCapitalize="none" value={username} maxLength={32} required disabled={pending || sent} onChange={(event) => setUsername(event.target.value)} /></label>
          {sent && <><p className={styles.notice} role="status">Если к аккаунту привязан Telegram, код отправлен в бот.</p>
            <label>Код из Telegram<input inputMode="numeric" autoComplete="one-time-code" value={code} maxLength={6} required disabled={pending} onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))} /></label>
            <label>Новый пароль<input type="password" autoComplete="new-password" value={password} required disabled={pending} onChange={(event) => setPassword(event.target.value)} /></label></>}
          {error && <p className={styles.error} role="alert">{error}</p>}
          <button className="primary" disabled={pending}>{pending ? 'Подождите…' : sent ? 'Сохранить пароль' : 'Получить код'}</button>
          {sent && <button type="button" disabled={pending} onClick={() => { setSent(false); setCode(''); setPassword(''); setError(''); }}>Запросить код заново</button>}
        </form><p className={styles.switch}><button type="button" disabled={pending} onClick={onBack}>Вернуться ко входу</button></p></>}
  </>;
}
