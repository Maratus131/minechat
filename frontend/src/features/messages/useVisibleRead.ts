import { useEffect, type RefObject } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Message, ReadState } from '../../api/contracts';
import { useSession } from '../auth/Session';
import { mergeReadState, readKey, readOptions } from './read-state';

export function useVisibleRead(id: string, enabled: boolean, viewport: RefObject<HTMLDivElement | null>, messages: Message[] | undefined) {
  const { api } = useSession(); const cache = useQueryClient();
  const state = useQuery({ ...readOptions(cache, api, id), enabled, retry: 1 });
  useEffect(() => {
    const root = viewport.current;
    if (!enabled || !root || !messages?.length || typeof IntersectionObserver === 'undefined') return;
    const lifetime = new AbortController(); const visible = new Set<number>();
    let timer: ReturnType<typeof setTimeout> | undefined; let pending = false;
    let acknowledged = cache.getQueryData<ReadState>(readKey(id))?.ownLastReadId ?? 0;
    const focused = () => document.visibilityState === 'visible' && document.hasFocus();
    async function send() {
      timer = undefined;
      if (!focused() || pending || lifetime.signal.aborted) return;
      const last = Math.max(0, ...visible);
      const known = Math.max(acknowledged, cache.getQueryData<ReadState>(readKey(id))?.ownLastReadId ?? 0);
      if (last <= known) return;
      pending = true;
      try {
        const next = await api.markRead(id, last, lifetime.signal);
        if (!lifetime.signal.aborted) { acknowledged = Math.max(acknowledged, last); cache.setQueryData<ReadState>(readKey(id), (current) => mergeReadState(current, next)); }
      } catch { /* Retry only on a later visibility/focus change, never mark an unseen message. */ }
      finally { pending = false; if (!lifetime.signal.aborted && Math.max(0, ...visible) > last) schedule(); }
    }
    function schedule() { if (timer === undefined && focused()) timer = setTimeout(() => { void send(); }, 500); }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) { const mid = Number((entry.target as HTMLElement).dataset.messageId); if (entry.isIntersecting && entry.intersectionRect.height > 0) visible.add(mid); else visible.delete(mid); }
      schedule();
    }, { root, threshold: 0 });
    root.querySelectorAll<HTMLElement>('[data-message-id]').forEach((row) => observer.observe(row));
    window.addEventListener('focus', schedule); document.addEventListener('visibilitychange', schedule);
    return () => { lifetime.abort(); observer.disconnect(); clearTimeout(timer); window.removeEventListener('focus', schedule); document.removeEventListener('visibilitychange', schedule); };
  }, [api, cache, enabled, id, viewport, messages]);
  return state;
}
