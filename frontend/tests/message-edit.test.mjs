import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { QueryClient } from '@tanstack/react-query';

registerHooks({ resolve(specifier, context, next) {
  if (specifier === '../auth/Session') return { url: 'data:text/javascript,export function useSession(){}', shortCircuit: true };
  try { return next(specifier, context); }
  catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND' && specifier.startsWith('.') && context.parentURL?.includes('/src/')) return next(`${specifier}.ts`, context);
    throw error;
  }
} });
const { mergeMessages, recoverHistory, historyKey, acceptMessage, acceptDeletion } = await import('../src/features/messages/history.ts');
const { mergeReadState, acceptRead, readKey, readOptions } = await import('../src/features/messages/read-state.ts');
const original = { id: 1, conversationId: 'chat', text: 'old', createdAt: '2026-11-08T00:00:00Z', editedAt: null, attachments: [], deleted: false };
const edited = { ...original, text: 'new', editedAt: '2026-11-09T00:00:00Z' };

test('Stale REST snapshots cannot overwrite an edit or resurrect a deleted message', () => {
  assert.equal(mergeMessages([edited], [original])[0].text, 'new');
  assert.equal(mergeMessages([original], [edited])[0].text, 'new');
  const deleted = { ...edited, text: '', deleted: true };
  assert.equal(mergeMessages([deleted], [edited])[0].deleted, true);
  assert.equal(mergeMessages([edited], [deleted])[0].deleted, true);
});

test('Recovery re-reads every cached page, including edits older than the afterId cursor', async () => {
  const cache = new QueryClient();
  cache.setQueryData(historyKey('chat'), { items: [original, { ...original, id: 3 }], hasMore: true, syncedThrough: 3 });
  const calls = [];
  const api = { async history(id, cursor) {
    assert.equal(id, 'chat'); calls.push(cursor);
    if (cursor.afterId === 3) return { items: [], hasMore: false };
    if (cursor.beforeId === 3) return { items: [edited, { ...original, id: 2 }], hasMore: true };
    return { items: [{ ...original, id: 3 }], hasMore: true };
  } };
  await recoverHistory(cache, api, 'chat', new AbortController().signal);
  assert.deepEqual(calls, [{ afterId: 3 }, {}, { beforeId: 3 }]);
  assert.equal(cache.getQueryData(historyKey('chat')).items[0].text, 'new');
  cache.clear();
});

test('An edit updates history by ID and invalidates cached search results', () => {
  const cache = new QueryClient();
  cache.setQueryData(historyKey('chat'), { items: [original], hasMore: false, syncedThrough: 1 });
  cache.setQueryData(['message-search', 'chat', 'old'], { pages: [{ items: [original], hasMore: false }], pageParams: [0] });
  acceptMessage(cache, edited);
  assert.equal(cache.getQueryData(historyKey('chat')).items[0].text, 'new');
  assert.equal(cache.getQueryData(['message-search', 'chat', 'old']).pages[0].items[0].text, 'new');
  assert.equal(cache.getQueryState(['message-search', 'chat', 'old']).isInvalidated, true);
  cache.clear();
});

test('Pin revisions win over equal edit timestamps and stale REST snapshots', () => {
  const unpinned = { ...original, revision: 1, pinned: false };
  const pinned = { ...original, revision: 2, pinned: true };
  assert.equal(mergeMessages([pinned], [unpinned])[0].pinned, true);
  assert.equal(mergeMessages([unpinned], [pinned])[0].pinned, true);
  assert.equal(mergeMessages([pinned], [{ ...unpinned, revision: 3 }])[0].pinned, false);
});

test('Pin recovery refreshes old loaded rows and stops at the loaded oldest ID', async () => {
  const cache = new QueryClient();
  cache.setQueryData(historyKey('chat'), { items: [{ ...original, revision: 1, pinned: false }, { ...original, id: 101 }], hasMore: true, syncedThrough: 101 });
  const calls = [];
  const api = { async history(_id, cursor) {
    calls.push(cursor);
    if (cursor.afterId === 101) return { items: [], hasMore: false };
    if (cursor.beforeId === 51) return { items: [{ ...original, revision: 2, pinned: true }, { ...original, id: 50 }], hasMore: true };
    return { items: [{ ...original, id: 51 }, { ...original, id: 101 }], hasMore: true };
  } };
  await recoverHistory(cache, api, 'chat', new AbortController().signal);
  assert.deepEqual(calls, [{ afterId: 101 }, {}, { beforeId: 51 }]);
  assert.equal(cache.getQueryData(historyKey('chat')).items[0].pinned, true);
  assert.equal(cache.getQueryData(historyKey('chat')).items[0].revision, 2);
  cache.clear();
});

test('Quoted content follows original edits and cannot resurrect after deletion', () => {
  const sender = { id: 'author', username: 'author', displayName: 'Автор', avatarId: null };
  const quoted = { ...original, sender, revision: 1 };
  const reply = { ...original, id: 2, revision: 1, sender, replyTo: { id: 1, sender, text: 'old', deleted: false, hasAttachments: false, revision: 1 } };
  const cache = new QueryClient();
  cache.setQueryData(historyKey('chat'), { items: [quoted, reply], hasMore: false, syncedThrough: 2 });
  cache.setQueryData(['message-search', 'chat', 'old'], { pages: [{ items: [reply], hasMore: false }], pageParams: [0] });
  acceptMessage(cache, { ...quoted, text: 'edited original', revision: 2 });
  assert.equal(cache.getQueryData(historyKey('chat')).items[1].replyTo.text, 'edited original');
  acceptDeletion(cache, 'chat', 1);
  const tombstoneReply = cache.getQueryData(historyKey('chat')).items[1];
  assert.equal(tombstoneReply.replyTo.deleted, true);
  assert.equal(tombstoneReply.replyTo.text, '');
  assert.equal(cache.getQueryData(['message-search', 'chat', 'old']).pages[0].items[0].replyTo.text, '');
  assert.equal(mergeMessages([tombstoneReply], [reply])[0].replyTo.deleted, true);
  cache.clear();
});

test('Read cursors merge by maximum through events and late REST responses', async () => {
  const cache = new QueryClient();
  cache.setQueryData(readKey('chat'), { conversationId: 'chat', ownLastReadId: 10, peerLastReadId: 12 });
  acceptRead(cache, { conversationId: 'chat', userId: 'peer', lastReadMessageId: 7 }, 'me');
  assert.equal(cache.getQueryData(readKey('chat')).peerLastReadId, 12);
  acceptRead(cache, { conversationId: 'chat', userId: 'me', lastReadMessageId: 20 }, 'me');
  const options = readOptions(cache, { readState: async () => ({ conversationId: 'chat', ownLastReadId: 1, peerLastReadId: 2 }) }, 'chat');
  assert.deepEqual(await options.queryFn({ signal: new AbortController().signal }), { conversationId: 'chat', ownLastReadId: 20, peerLastReadId: 12 });
  assert.equal(mergeReadState(undefined, { conversationId: 'chat', ownLastReadId: 0, peerLastReadId: 0 }).ownLastReadId, 0);
  cache.clear();
});
