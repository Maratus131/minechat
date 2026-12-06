import { MessageToolsProvider, PinnedMessages } from '../messages/MessageTools';
import { Icon } from '../../shared/Icon';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { errorMessage } from '../../api/client';
import { StatusPanel } from '../../shared/ui';
import { Composer } from '../messages/Composer';
import { MessageHistory } from '../messages/MessageHistory';
import { SearchMessages } from '../messages/SearchMessages';
import { useGroup } from './queries';
import { GroupMembers } from './GroupMembers';
import { RoomAvatar } from '../conversations/RoomAvatar';
import { RoomSettings } from '../conversations/RoomSettings';
import styles from '../messages/messages.module.css';

export function GroupRoute() {
  const { id = '' } = useParams();
  return <GroupView key={id} id={id} />;
}
function GroupView({ id }: { id: string }) {
  const group = useGroup(id);
  const [panel, setPanel] = useState<'chat' | 'search' | 'members' | 'settings'>('chat');
  const [sentVersion, setSentVersion] = useState(0);
  if (group.isPending) return <section className={styles.chat}><StatusPanel title="Открываем группу…" kind="loading" /></section>;
  if (group.isError) return <section className={styles.chat}><StatusPanel title="Группа недоступна" kind="error" retry={() => void group.refetch()}>{errorMessage(group.error)}<Link className="button" to="/chats">К чатам</Link></StatusPanel></section>;
  const data = group.data;
  return <MessageToolsProvider key={id} id={id} canWrite={data.viewerRole !== 'READER'} canPin={data.viewerRole === 'OWNER' || data.viewerRole === 'ADMIN'}><section className={styles.chat} aria-label={`Группа ${data.title}`}>
    <header className={styles.chatHeader}>
      <Link className={`button iconButton ${styles.back}`} to="/chats" aria-label="Назад к чатам"><Icon name="back" /></Link>
      <span className={styles.peerAvatar}><RoomAvatar kind="groups" room={data} /></span>
      <div className={styles.peerName}><strong>▥ {data.title}</strong><span>{data.memberCount} участников</span></div>
      {(data.viewerRole === 'OWNER' || data.viewerRole === 'ADMIN') && <button className={styles.searchToggle} onClick={() => setPanel(panel === 'settings' ? 'chat' : 'settings')} aria-label="Настройки группы" title="Настройки" aria-pressed={panel === 'settings'}><Icon name="more" /></button>}
      <button className={styles.searchToggle} onClick={() => setPanel(panel === 'members' ? 'chat' : 'members')} aria-label={panel === 'members' ? 'Закрыть участников' : 'Участники группы'} title="Участники группы" aria-pressed={panel === 'members'}><Icon name={panel === 'members' ? 'close' : 'people'} /></button>
      <button className={styles.searchToggle} onClick={() => setPanel(panel === 'search' ? 'chat' : 'search')} aria-label={panel === 'search' ? 'Закрыть поиск' : 'Поиск в группе'} title="Поиск в группе" aria-pressed={panel === 'search'}><Icon name={panel === 'search' ? 'close' : 'search'} /></button>
    </header>
    <PinnedMessages />
    {panel === 'settings' ? <RoomSettings kind="groups" room={data} /> : panel === 'members' ? <GroupMembers group={data} /> : panel === 'search' ? <SearchMessages id={id} canEditOwn={data.viewerRole !== 'READER'} canDeleteOwn={data.viewerRole !== 'READER'} canModerate={data.viewerRole === 'OWNER' || data.viewerRole === 'ADMIN'} /> : <MessageHistory id={id} sentVersion={sentVersion} canModerate={data.viewerRole === 'OWNER' || data.viewerRole === 'ADMIN'} canDeleteOwn={data.viewerRole !== 'READER'} canEditOwn={data.viewerRole !== 'READER'} />}
    {data.viewerRole === 'READER' ? <div className={styles.readOnly}>Вы можете читать сообщения этой группы.</div> : <Composer id={id} onSent={() => { setSentVersion((value) => value + 1); setPanel('chat'); }} />}
  </section></MessageToolsProvider>;
}
