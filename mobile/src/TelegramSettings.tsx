import { useEffect, useState } from 'react';
import { Alert, AppState, Linking, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from './session';
import { errorMessage } from './api';
import { Button, Label, Notice, s } from './ui';

export function TelegramSettings() {
  const { api } = useSession(); const cache = useQueryClient();
  const [linkExpiresAt, setLinkExpiresAt] = useState<number | null>(null);
  const awaiting = linkExpiresAt !== null;
  const status = useQuery({ queryKey: ['telegram'], queryFn: ({ signal }) => api.telegram(signal), refetchInterval: awaiting ? 5000 : false });
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') void cache.invalidateQueries({ queryKey: ['telegram'] }); });
    return () => subscription.remove();
  }, [cache]);
  useEffect(() => { if (status.data?.linked) setLinkExpiresAt(null); }, [status.data?.linked]);
  useEffect(() => {
    if (linkExpiresAt === null) return;
    const timer = setTimeout(() => setLinkExpiresAt(null), Math.max(0, linkExpiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [linkExpiresAt]);
  const link = useMutation({ mutationFn: async () => {
    const result = await api.linkTelegram();
    await Linking.openURL(result.url);
    setLinkExpiresAt(Date.now() + Math.min(result.expiresIn, 600) * 1000);
  } });
  const unlink = useMutation({ mutationFn: () => api.unlinkTelegram(), onSuccess: () => { setLinkExpiresAt(null); void status.refetch(); } });
  const busy = link.isPending || unlink.isPending;
  return <View style={{ gap: 8 }}>
    <Label>Восстановление пароля через Telegram</Label>
    {status.isPending ? <Label>Проверяем привязку…</Label> : status.isError ? <><Notice text={errorMessage(status.error)} /><Button title="Повторить" onPress={() => { void status.refetch(); }} /></>
      : status.data.linked ? <><Label>Telegram привязан{status.data.username ? `: @${status.data.username}` : ''}.</Label><Button title="Отвязать Telegram" disabled={busy} onPress={() => Alert.alert('Отвязать Telegram?', 'Восстановление пароля через этого бота станет недоступно.', [
        { text: 'Отмена', style: 'cancel' }, { text: 'Отвязать', style: 'destructive', onPress: () => unlink.mutate() },
      ])} /></> : status.data.available ? <><Label>{awaiting ? 'Нажмите «Запустить» в Telegram, затем вернитесь в чат.' : 'Привяжите Telegram, чтобы получать код восстановления пароля.'}</Label>
        <Button title={link.isPending ? 'Открываем Telegram…' : awaiting ? 'Открыть бота ещё раз' : 'Привязать Telegram'} disabled={busy} onPress={() => link.mutate()} />
        {awaiting && <Button title="Проверить привязку" disabled={status.isFetching} onPress={() => { void status.refetch(); }} />}</> : <Label>Восстановление через Telegram пока не настроено на сервере.</Label>}
    {!!(link.error || unlink.error) && <Notice text={errorMessage(link.error || unlink.error)} />}
  </View>;
}
