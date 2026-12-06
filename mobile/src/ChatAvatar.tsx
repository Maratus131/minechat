import { useState } from 'react';
import { Image, Text } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useSession } from './session';
import { downloadChatAvatar } from './files';
import { s } from './ui';

export function ChatAvatar({ kind, id, title, avatarId, size = 44 }: {
  kind: 'groups' | 'channels'; id: string; title: string; avatarId: string | null; size?: number;
}) {
  const { api } = useSession();
  const [failed, setFailed] = useState<string | null>(null);
  const image = useQuery({ queryKey: ['chat-avatar', kind, id, avatarId],
    queryFn: () => downloadChatAvatar(api, kind, id, avatarId), enabled: !!avatarId, staleTime: Infinity });
  const style = [s.avatar, { width: size, height: size }];
  return avatarId && image.data && !image.error && failed !== avatarId
    ? <Image accessibilityLabel={`Фото: ${title}`} source={{ uri: image.data }} style={style} onError={() => setFailed(avatarId)} />
    : <Text accessibilityLabel={`Фото: ${title}`} style={[...style, { lineHeight: size - 6 }]}>{Array.from(title.trim()).slice(0, 2).join('').toLocaleUpperCase('ru')}</Text>;
}
