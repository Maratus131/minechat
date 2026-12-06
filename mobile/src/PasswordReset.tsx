import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import { ChatApi, errorMessage } from './api';
import { Button, Field, Label, Notice, Title, s } from './ui';

export function PasswordReset({ initialUsername, onClose, onDone }: { initialUsername: string; onClose: () => void; onDone: () => void }) {
  const [api] = useState(() => new ChatApi());
  useEffect(() => () => api.dispose(), [api]);
  const [username, setUsername] = useState(initialUsername);
  const [requestedUsername, setRequestedUsername] = useState<string | null>(null);
  const [code, setCode] = useState(''); const [password, setPassword] = useState('');
  const request = useMutation({ mutationFn: async () => {
    const login = username.trim();
    if (!/^[a-zA-Z0-9_]{3,32}$/.test(login)) throw new Error('Введите логин аккаунта.');
    await api.requestPasswordReset(login); return login;
  }, onSuccess: setRequestedUsername });
  const confirm = useMutation({ mutationFn: async () => {
    if (!requestedUsername || !/^\d{6}$/.test(code)) throw new Error('Введите шестизначный код из Telegram.');
    if (password.length < 8 || new TextEncoder().encode(password).length > 72) throw new Error('Пароль: от 8 символов и до 72 байт UTF-8.');
    await api.confirmPasswordReset(requestedUsername, code, password);
  }, onSuccess: onDone });
  const busy = request.isPending || confirm.isPending;
  return <View style={{ gap: 12 }}>
    <Title>Восстановить пароль</Title>
    {requestedUsername === null ? <>
      <Label>Код можно получить, если Telegram был привязан к аккаунту заранее.</Label>
      <Field label="Логин" value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} maxLength={32} editable={!busy} />
      <Button title={busy ? 'Отправляем…' : 'Получить код в Telegram'} disabled={busy} onPress={() => request.mutate()} />
    </> : <>
      <Label>Если аккаунт существует и Telegram привязан, код отправлен в бот. Используйте его в течение 10 минут.</Label>
      <Field label="Код из Telegram" value={code} onChangeText={setCode} keyboardType="number-pad" textContentType="oneTimeCode" maxLength={6} editable={!busy} />
      <Field label="Новый пароль" value={password} onChangeText={setPassword} secureTextEntry textContentType="newPassword" editable={!busy} />
      <Button title={busy ? 'Сохраняем…' : 'Сменить пароль'} disabled={busy} onPress={() => confirm.mutate()} />
      <Button title="Изменить логин" disabled={busy} onPress={() => { setRequestedUsername(null); setCode(''); setPassword(''); request.reset(); confirm.reset(); }} />
    </>}
    {!!(request.error || confirm.error) && <Notice text={errorMessage(request.error || confirm.error)} />}
    <Button title="Вернуться ко входу" disabled={busy} onPress={onClose} />
  </View>;
}
