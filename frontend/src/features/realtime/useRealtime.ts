import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSession } from '../auth/Session';
import { acceptDeletion, acceptMessage, recoverHistories, recoverHistory, historyKey, type History } from '../messages/history';
import { consumeEvents, waitForReconnect } from './events';
import { useNotifications } from '../notifications/Notifications';
import { acceptRead } from '../messages/read-state';

export type Connection = 'connecting' | 'syncing' | 'live' | 'reconnecting';
export function useRealtime() {
  const { api, expiresAt, user } = useSession();
  const cache = useQueryClient();
  const { incoming } = useNotifications();
  const [connection, setConnection] = useState<Connection>('connecting');
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function connect() {
      let attempt = 0;
      while (!signal.aborted) {
        let liveSince = 0;
        let currentConnection: AbortSignal | undefined;
        try {
          await consumeEvents(api, signal, async (connectionSignal) => {
            currentConnection = connectionSignal;
            if (connectionSignal.aborted) return;
            setConnection('syncing');
            await recoverHistories(cache, api, connectionSignal);
            await Promise.all(['read-state', 'pins'].map((key) => cache.invalidateQueries({ queryKey: [key] })));
            if (!connectionSignal.aborted) { setConnection('live'); liveSince = Date.now(); }
          }, (message) => {
            if (signal.aborted) return;
            const alreadyLoaded = cache.getQueryData<History>(historyKey(message.conversationId))?.items.some((item) => item.id === message.id) === true;
            acceptMessage(cache, message);
            incoming(message, alreadyLoaded);
          },
          (conversationId, messageId) => { if (!signal.aborted) acceptDeletion(cache, conversationId, messageId); },
          (message) => { if (!signal.aborted) acceptMessage(cache, message); },
          async (id) => { if (!signal.aborted && currentConnection && !currentConnection.aborted) {
            void cache.invalidateQueries({ queryKey: ['pins', id] });
            void cache.invalidateQueries({ queryKey: ['message-search', id] });
            // Pin changes do not alter editedAt. Re-read the already loaded range,
            // including older rows outside the newest REST page, in stream order.
            if (cache.getQueryData<History>(historyKey(id))) await recoverHistory(cache, api, id, currentConnection);
          } }, (event) => { if (!signal.aborted) acceptRead(cache, event, user.id); });
        } catch {
          if (signal.aborted) break;
          setConnection('reconnecting');
        }
        if (Date.now() - liveSince > 30_000 && liveSince !== 0) attempt = 0;
        await waitForReconnect(Math.min(30_000, 1000 * 2 ** Math.min(attempt++, 5)), signal);
      }
    }
    void connect();
    return () => controller.abort();
  }, [api, expiresAt, cache, incoming, user.id]);
  return connection;
}
