import { Modal, ScrollView } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { useSession } from './session';
import { errorMessage } from './api';
import { MessageItem } from './MessageItem';
import { mergeMessages } from './history';
import type { Message } from '../../frontend/src/api/contracts';
import { Button, Label, Notice, Title, s } from './ui';

export function OriginalMessage({ conversationId, messageId, onClose, onOpenMessage }: {
  conversationId: string; messageId: number; onClose: () => void; onOpenMessage: (id: number) => void;
}) {
  const { api } = useSession();
  const original = useQuery({ queryKey: ['message', conversationId, messageId], queryFn: ({ signal }) => api.message(conversationId, messageId, signal),
    structuralSharing: (previous, next) => previous ? mergeMessages([previous as Message], [next as Message])[0]! : next });
  return <Modal visible animationType="slide" onRequestClose={onClose}><SafeAreaView style={s.screen} accessibilityViewIsModal>
    <ScrollView contentContainerStyle={s.content}><Title>Сообщение</Title>
      {original.isPending ? <Label>Загрузка…</Label> : original.isError ? <><Notice text={errorMessage(original.error)} /><Button title="Повторить" onPress={() => { void original.refetch(); }} /></>
        : <MessageItem message={original.data} onOpenMessage={onOpenMessage} />}
      <Button title="Вернуться в чат" onPress={onClose} />
    </ScrollView>
  </SafeAreaView></Modal>;
}
