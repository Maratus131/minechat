import { useEffect, useState } from 'react';
import { Linking, View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import { ChatApi, errorMessage } from './api';
import { Button, Field, Label, Notice, Title } from './ui';

export function PasswordReset({ initialUsername, onClose, onDone }: { initialUsername: string; onClose: () => void; onDone: () => void }) {
  const [api] = useState(() => new ChatApi());
  useEffect(() => () => api.dispose(), [api]);
  const [username, setUsername] = useState(initialUsername);
  const [code, setCode] = useState(''); const [password, setPassword] = useState('');
  const request = useMutation({ mutationFn: async () => {
    const login = username.trim();
    if (!/^[a-zA-Z0-9_]{3,32}$/.test(login)) throw new Error('Введите логин аккаунта.');
    const result = await api.requestPasswordReset(login);
    return { username: login, botUrl: result.botUrl };
  } });
  const openBot = useMutation({ mutationFn: async () => {
    if (request.data?.botUrl) await Linking.openURL(request.data.botUrl);
  } });
  const confirm = useMutation({ mutationFn: async () => {
    if (!request.data?.botUrl || !/^\d{6}$/.test(code)) throw new Error('Введите шестизначный код из Telegram.');
    if (password.length < 8 || new TextEncoder().encode(password).length > 72) throw new Error('Пароль: от 8 символов и до 72 байт UTF-8.');
    await api.confirmPasswordReset(request.data.username, code, password);
  }, onSuccess: onDone });
  const busy = request.isPending || confirm.isPending || openBot.isPending;
  return <View style={{ gap: 12 }}>
    <Title>Восстановить пароль</Title>
    {!request.data ? <>
      <Label>Код можно получить, если Telegram был привязан к аккаунту заранее.</Label>
      <Field label="Логин" value={username} onChangeText={setUsername} autoCapitalize="none" autoCorrect={false} maxLength={32} editable={!busy} />
      <Button title={busy ? 'Подождите…' : 'Начать восстановление'} disabled={busy} onPress={() => request.mutate()} />
    </> : <>
      {request.data.botUrl ? <>
      <Label>Откройте бота, нажмите «Получить код», затем введите код здесь. Telegram должен быть привязан к аккаунту заранее. Код действует 10 минут.</Label>
      <Button title={openBot.isPending ? 'Открываем Telegram…' : 'Открыть бота'} disabled={busy} onPress={() => openBot.mutate()} />
      <Field label="Код из Telegram" value={code} onChangeText={setCode} keyboardType="number-pad" textContentType="oneTimeCode" maxLength={6} editable={!busy} />
      <Field label="Новый пароль" value={password} onChangeText={setPassword} secureTextEntry textContentType="newPassword" editable={!busy} />
      <Button title={busy ? 'Сохраняем…' : 'Сменить пароль'} disabled={busy} onPress={() => confirm.mutate()} />
      </> : <Notice text="Восстановление через Telegram не настроено на сервере." />}
      <Button title="Изменить логин" disabled={busy} onPress={() => { setCode(''); setPassword(''); request.reset(); confirm.reset(); openBot.reset(); }} />
    </>}
    {!!(request.error || confirm.error || openBot.error) && <Notice text={errorMessage(request.error || confirm.error || openBot.error)} />}
    <Button title="Вернуться ко входу" disabled={busy} onPress={onClose} />
  </View>;
}
