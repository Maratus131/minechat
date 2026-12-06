import { useQuery } from '@tanstack/react-query';
import { Avatar } from '../../shared/ui';
import { useSession } from '../auth/Session';

export function RoomAvatar({ kind, room }: { kind: 'groups' | 'channels'; room: { id: string; title: string; avatarId: string | null } }) {
  const { api } = useSession();
  const avatar = useQuery({ queryKey: ['room-avatar', kind, room.id, room.avatarId],
    queryFn: ({ signal }) => api.roomAvatar(kind, room.id, signal), enabled: !!room.avatarId, staleTime: Infinity, retry: false });
  return <Avatar name={room.title} imageBlob={room.avatarId ? avatar.data : undefined} />;
}
