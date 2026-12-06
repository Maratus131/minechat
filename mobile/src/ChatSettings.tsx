import { useState } from 'react';
import { Modal, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Channel, Group } from '../../frontend/src/api/contracts';
import { useSession } from './session';
import { errorMessage, type PickedFile } from './api';
import { discardFile, stageFile } from './files';
import { Button, Field, Notice, Title, s } from './ui';
import { ChatAvatar } from './ChatAvatar';

export function ChatSettings({ kind, chat, onClose }: { kind: 'groups' | 'channels'; chat: Channel | Group; onClose: () => void }) {
  const { api } = useSession(); const cache = useQueryClient();
  const [title, setTitle] = useState(chat.title);
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);
  function accept(updated: Channel | Group) {
    cache.setQueryData([kind === 'groups' ? 'group' : 'channel', chat.id], updated);
    void cache.invalidateQueries({ queryKey: [kind] });
    if (kind === 'channels') void cache.invalidateQueries({ queryKey: ['channel-search'] });
  }
  const save = useMutation({ mutationFn: () => {
    const name = title.trim();
    if (!name || name.length > 80 || name.includes('\0')) throw new Error('Название должно содержать от 1 до 80 символов.');
    return api.updateChat(kind, chat.id, name);
  }, onSuccess: accept });
  const upload = useMutation({ mutationFn: (file: PickedFile) => api.setChatAvatar(kind, chat.id, file), onSuccess: accept });
  const remove = useMutation({ mutationFn: () => api.removeChatAvatar(kind, chat.id), onSuccess: accept });
  const busy = picking || save.isPending || upload.isPending || remove.isPending;
  async function pick() {
    setPicking(true); setError(''); let staged: PickedFile | undefined;
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) throw new Error('Разрешите доступ к фотографиям в настройках устройства.');
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.85 });
      if (result.canceled) return;
      const asset = result.assets[0]; if (!asset) return;
      const mime = asset.mimeType?.toLowerCase() || (/\.png$/i.test(asset.fileName || asset.uri) ? 'image/png' : 'image/jpeg');
      if (!['image/jpeg', 'image/png'].includes(mime)) throw new Error('Выберите JPEG или PNG.');
      if (asset.fileSize && asset.fileSize > 5 * 1024 * 1024) throw new Error('Выберите фото до 5 МиБ.');
      staged = { ...await stageFile(asset.uri, mime === 'image/png' ? 'avatar.png' : 'avatar.jpg'), mimeType: mime };
      if (staged.size > 5 * 1024 * 1024) throw new Error('Выберите фото до 5 МиБ.');
      await upload.mutateAsync(staged);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { if (staged) await discardFile(staged.uri); setPicking(false); }
  }
  return <Modal visible animationType="slide" onRequestClose={() => { if (!busy) onClose(); }}>
    <SafeAreaView style={s.screen}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
      <Title>{kind === 'groups' ? 'Настройки группы' : 'Настройки канала'}</Title>
      <View style={s.row}><ChatAvatar kind={kind} id={chat.id} title={chat.title} avatarId={chat.avatarId} size={72} /></View>
      <Button title={picking || upload.isPending ? 'Загрузка фото…' : chat.avatarId ? 'Изменить фото' : 'Добавить фото'} disabled={busy} onPress={() => { void pick(); }} />
      {!!chat.avatarId && <Button title="Удалить фото" disabled={busy} onPress={() => remove.mutate()} />}
      <Field label="Название" value={title} onChangeText={setTitle} maxLength={80} editable={!busy} />
      <Button title={save.isPending ? 'Сохранение…' : 'Сохранить название'} disabled={busy || title.trim() === chat.title} onPress={() => save.mutate()} />
      {!!(error || save.error || upload.error || remove.error) && <Notice text={error || errorMessage(save.error || upload.error || remove.error)} />}
      <Button title="Назад к переписке" disabled={busy} onPress={onClose} />
    </ScrollView></SafeAreaView>
  </Modal>;
}
