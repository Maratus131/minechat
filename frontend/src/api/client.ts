import { InvalidResponseError, parseAuth, parseChannel, parseChannelMember, parseConversation, parseGroup, parseGroupMember, parseMessage, parsePage, parsePresence, parseProfile, parseUser, type CreateChannel, type Credentials, type GroupRole, type Registration } from './contracts';
import { cookieMutation } from '../features/auth/cookie-mutations';
import { parseReadState } from './contracts';

const baseUrl = (import.meta.env?.VITE_API_URL || '/api/v1').replace(/\/$/, '');
declare global {
  interface Window { minechat?: {
    getRealtimeUrl: () => Promise<string>;
    setNotificationSession: (token: string | null) => Promise<boolean>;
    notify: (notification: { recipientId: string; messageId: number; conversationId: string; title: string; url: string }) => Promise<boolean>;
    onNotificationOpen: (callback: (url: string) => void) => () => void;
    getSessionPersistence: () => Promise<'encrypted' | 'memory'>;
  } }
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Не удалось выполнить запрос. Повторите попытку.';
}

async function responseError(response: Response): Promise<ApiError> {
  let detail: unknown;
  try {
    const body: unknown = await response.json();
    if (body && typeof body === 'object' && 'detail' in body) detail = body.detail;
  } catch { /* A proxy can return a non-JSON error. */ }
  const fallback: Record<number, string> = {
    400: 'Проверьте введённые данные.', 401: 'Войдите снова: сеанс завершён.',
    403: 'Недостаточно прав для этого действия.', 404: 'Диалог или файл недоступен.',
    409: 'Этот логин уже занят.', 413: 'Файл слишком большой. Максимум 10 МиБ.',
    429: 'Слишком много запросов. Попробуйте немного позже.',
    503: 'Сервис временно недоступен. Повторите попытку.',
  };
  return new ApiError(response.status, typeof detail === 'string' ? detail : fallback[response.status] || 'Не удалось выполнить запрос. Повторите попытку.');
}

export class ChatApi {
  private readonly lifetime = new AbortController();
  private readonly disposeListeners = new Set<(reason: 'end' | 'refresh') => void>();
  private token?: string;
  private readonly onUnauthorized?: () => void;
  constructor(token?: string, onUnauthorized?: () => void) { this.token = token; this.onUnauthorized = onUnauthorized; }
  replaceAccessToken(token: string) { this.token = token; }
  dispose(reason: 'end' | 'refresh' = 'end') { for (const listener of this.disposeListeners) listener(reason); this.disposeListeners.clear(); this.lifetime.abort(); }
  onDispose(listener: (reason: 'end' | 'refresh') => void) {
    if (this.lifetime.signal.aborted) listener('end'); else this.disposeListeners.add(listener);
    return () => { this.disposeListeners.delete(listener); };
  }
  authorizeDesktopNotifications() { return window.minechat?.setNotificationSession(this.token ?? null); }
  async notificationConfig(signal?: AbortSignal): Promise<{ webPushPublicKey: string | null }> {
    return this.json('/notifications/config', (value) => {
      if (typeof value !== 'object' || value === null || !('webPushPublicKey' in value)
        || !(value.webPushPublicKey === null || typeof value.webPushPublicKey === 'string')) throw new InvalidResponseError();
      return { webPushPublicKey: value.webPushPublicKey };
    }, { signal });
  }
  async subscribeWebPush(subscription: PushSubscription, signal?: AbortSignal) {
    const { endpoint, keys } = subscription.toJSON();
    await this.request('/notifications/web-push', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint, keys }), signal });
  }
  async unsubscribeWebPush(endpoint: string) {
    // Logout disposes the normal API lifetime immediately. This bounded revocation must outlive it.
    await fetch(`${baseUrl}/notifications/web-push`, { method: 'DELETE', keepalive: true,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.token ?? ''}` },
      body: JSON.stringify({ endpoint }), signal: AbortSignal.timeout(5000) });
  }
  async createRealtimeSocket(signal: AbortSignal): Promise<WebSocket> {
    if (!this.token || signal.aborted || this.lifetime.signal.aborted) throw new Error('Сеанс завершён.');
    let url: URL;
    if (window.location.protocol === 'minechat:') {
      if (!window.minechat) throw new Error('Настройки соединения недоступны.');
      url = new URL(await window.minechat.getRealtimeUrl());
    } else {
      url = new URL(`${baseUrl}/ws`, window.location.href);
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    }
    if (!['ws:', 'wss:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('Некорректный адрес сервера сообщений.');
    if (signal.aborted || this.lifetime.signal.aborted) throw new Error('Сеанс завершён.');
    const socket = new WebSocket(url.href);
    const close = () => socket.close();
    signal.addEventListener('abort', close, { once: true });
    this.lifetime.signal.addEventListener('abort', close, { once: true });
    socket.addEventListener('close', () => {
      signal.removeEventListener('abort', close);
      this.lifetime.signal.removeEventListener('abort', close);
    }, { once: true });
    socket.addEventListener('open', () => {
      if (signal.aborted || this.lifetime.signal.aborted) { socket.close(); return; }
      socket.send(JSON.stringify({ type: 'auth', token: this.token }));
    }, { once: true });
    return socket;
  }

  async request(path: string, options: RequestInit = {}): Promise<Response> {
    const headers = new Headers(options.headers);
    const anonymousAuth = /^\/auth\/(?:login|register|refresh|logout)$/.test(path);
    const accessToken = this.token;
    if (accessToken && !anonymousAuth) headers.set('Authorization', `Bearer ${accessToken}`);
    if (anonymousAuth) headers.delete('Authorization');
    const boundedAuth = anonymousAuth ? AbortSignal.timeout(path === '/auth/logout' ? 5000 : 10_000) : null;
    const signals = [this.lifetime.signal, ...(options.signal ? [options.signal] : []), ...(boundedAuth ? [boundedAuth] : [])];
    const signal = signals.length > 1 ? AbortSignal.any(signals) : this.lifetime.signal;
    let response: Response;
    try {
      const operation = () => fetch(`${baseUrl}${path}`, { ...options, headers, signal });
      const mutatesCookie = /^\/auth\/(?:login|register|logout)$/.test(path) && window.location.protocol !== 'minechat:';
      response = mutatesCookie ? await cookieMutation(new URL(baseUrl, window.location.href).href, signal, operation, navigator.locks) : await operation();
    }
    catch (error) {
      if (signal.aborted) throw error;
      throw new ApiError(0, 'Нет связи с сервером. Проверьте подключение и повторите попытку.');
    }
    if (!response.ok) {
      const error = await responseError(response);
      if (response.status === 401 && accessToken && accessToken === this.token && !anonymousAuth && !signal.aborted) this.onUnauthorized?.();
      throw error;
    }
    return response;
  }

  private async json<T>(path: string, parse: (value: unknown) => T, options?: RequestInit): Promise<T> {
    const response = await this.request(path, options);
    let body: unknown;
    try { body = await response.json(); }
    catch (error) {
      if (error instanceof SyntaxError) throw new InvalidResponseError();
      throw error;
    }
    return parse(body);
  }
  private post(body: unknown, signal?: AbortSignal): RequestInit {
    return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal };
  }
  login(credentials: Credentials, signal?: AbortSignal) {
    return this.json('/auth/login', parseAuth, { ...this.post(credentials, signal), credentials: 'include' });
  }
  register(registration: Registration, signal?: AbortSignal) {
    return this.json('/auth/register', parseAuth, { ...this.post(registration, signal), credentials: 'include' });
  }
  refresh(signal?: AbortSignal) { return this.json('/auth/refresh', parseAuth, { ...this.post({}, signal), credentials: 'include' }); }
  async logout(signal?: AbortSignal) { await this.request('/auth/logout', { ...this.post({}, signal), credentials: 'include' }); }
  me(signal?: AbortSignal) { return this.json('/users/me', parseProfile, { signal }); }
  async roomAvatar(kind: 'groups' | 'channels', id: string, signal?: AbortSignal) {
    return (await this.request(`/${kind}/${encodeURIComponent(id)}/avatar`, { signal })).blob();
  }
  updateChannel(id: string, title: string, signal?: AbortSignal) {
    return this.json(`/channels/${encodeURIComponent(id)}`, parseChannel, { ...this.post({ title }, signal), method: 'PUT' });
  }
  updateGroup(id: string, title: string, signal?: AbortSignal) {
    return this.json(`/groups/${encodeURIComponent(id)}`, parseGroup, { ...this.post({ title }, signal), method: 'PUT' });
  }
  roomAvatarChange(kind: 'groups' | 'channels', id: string, file: File | null, signal?: AbortSignal) {
    const body = new FormData();
    if (file) body.append('file', file);
    const options = { method: file ? 'POST' : 'DELETE', ...(file ? { body } : {}), signal };
    return kind === 'groups' ? this.json(`/groups/${encodeURIComponent(id)}/avatar`, parseGroup, options)
      : this.json(`/channels/${encodeURIComponent(id)}/avatar`, parseChannel, options);
  }
  updateProfile(displayName: string, birthDate: string | null, signal?: AbortSignal) {
    return this.json('/users/me', parseProfile, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName, birthDate }), signal });
  }
  uploadAvatar(file: File, signal?: AbortSignal) {
    const body = new FormData();
    body.append('file', file);
    return this.json('/users/me/avatar', parseProfile, { method: 'PUT', body, signal });
  }
  deleteAvatar(signal?: AbortSignal) {
    return this.json('/users/me/avatar', parseProfile, { method: 'DELETE', signal });
  }
  async avatar(userId: string, signal?: AbortSignal) {
    const response = await this.request(`/users/${encodeURIComponent(userId)}/avatar`, { signal });
    return response.blob();
  }
  users(q: string, signal?: AbortSignal) {
    return this.json(`/users?${new URLSearchParams({ q, limit: '100' })}`, parsePage(parseUser), { signal });
  }
  conversations(page = 0, signal?: AbortSignal) {
    return this.json(`/conversations?page=${page}&limit=30`, parsePage(parseConversation), { signal });
  }
  presence(id: string, signal?: AbortSignal) {
    return this.json(`/conversations/${encodeURIComponent(id)}/presence`, parsePresence, { signal });
  }
  channels(page = 0, signal?: AbortSignal) {
    return this.json(`/channels?page=${page}&limit=30`, parsePage(parseChannel), { signal });
  }
  channel(id: string, signal?: AbortSignal) {
    return this.json(`/channels/${encodeURIComponent(id)}`, parseChannel, { signal });
  }
  findChannels(q: string, page = 0, signal?: AbortSignal) {
    return this.json(`/channels/search?${new URLSearchParams({ q, page: String(page), limit: '30' })}`, parsePage(parseChannel), { signal });
  }
  createChannel(input: CreateChannel, signal?: AbortSignal) {
    return this.json('/channels', parseChannel, this.post(input, signal));
  }
  groups(page = 0, signal?: AbortSignal) {
    return this.json(`/groups?page=${page}&limit=30`, parsePage(parseGroup), { signal });
  }
  group(id: string, signal?: AbortSignal) {
    return this.json(`/groups/${encodeURIComponent(id)}`, parseGroup, { signal });
  }
  createGroup(title: string, memberIds: string[], signal?: AbortSignal) {
    return this.json('/groups', parseGroup, this.post({ title, memberIds }, signal));
  }
  groupMembers(id: string, page = 0, signal?: AbortSignal) {
    return this.json(`/groups/${encodeURIComponent(id)}/members?page=${page}&limit=100`, parsePage(parseGroupMember), { signal });
  }
  addGroupMember(id: string, userId: string, role: 'MEMBER' | 'READER') {
    return this.json(`/groups/${encodeURIComponent(id)}/members`, parseGroupMember, this.post({ userId, role }));
  }
  setGroupRole(id: string, userId: string, role: Exclude<GroupRole, 'OWNER'>) {
    return this.json(`/groups/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, parseGroupMember,
      { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role }) });
  }
  async removeGroupMember(id: string, userId: string) {
    await this.request(`/groups/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, { method: 'DELETE' });
  }
  channelMembers(id: string, page = 0, signal?: AbortSignal) {
    return this.json(`/channels/${encodeURIComponent(id)}/members?page=${page}&limit=100`, parsePage(parseChannelMember), { signal });
  }
  setChannelRole(id: string, userId: string, role: 'ADMIN' | 'SUBSCRIBER') {
    return this.json(`/channels/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, parseChannelMember,
      { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role }) });
  }
  subscribe(id: string, subscribed: boolean, signal?: AbortSignal) {
    return this.json(`/channels/${encodeURIComponent(id)}/subscription`, parseChannel, { method: subscribed ? 'POST' : 'DELETE', signal });
  }
  openConversation(userId: string, signal?: AbortSignal) {
    return this.json('/conversations', parseConversation, this.post({ userId }, signal));
  }
  history(id: string, cursor: { beforeId?: number; afterId?: number } = {}, signal?: AbortSignal) {
    const query = new URLSearchParams({ limit: '50' });
    if (cursor.beforeId !== undefined) query.set('beforeId', String(cursor.beforeId));
    if (cursor.afterId !== undefined) query.set('afterId', String(cursor.afterId));
    return this.json(`/conversations/${encodeURIComponent(id)}/messages?${query}`, parsePage(parseMessage), { signal });
  }
  search(id: string, q: string, page: number, signal?: AbortSignal) {
    const query = new URLSearchParams({ q, page: String(page), limit: '20' });
    return this.json(`/conversations/${encodeURIComponent(id)}/messages/search?${query}`, parsePage(parseMessage), { signal });
  }
  send(id: string, text: string, files: File[], signal?: AbortSignal, replyToId?: number | null) {
    let options: RequestInit;
    if (files.length) {
      const body = new FormData();
      body.append('text', text);
      if (replyToId != null) body.append('replyToId', String(replyToId));
      for (const file of files) body.append('files', file);
      options = { method: 'POST', body, signal };
    } else options = this.post({ text, ...(replyToId != null ? { replyToId } : {}) }, signal);
    return this.json(`/conversations/${encodeURIComponent(id)}/messages`, parseMessage, options);
  }
  deleteMessage(id: string, messageId: number) {
    return this.json(`/conversations/${encodeURIComponent(id)}/messages/${messageId}`, parseMessage, { method: 'DELETE' });
  }
  message(id: string, messageId: number, signal?: AbortSignal) {
    return this.json(`/conversations/${encodeURIComponent(id)}/messages/${messageId}`, parseMessage, { signal });
  }
  pins(id: string, page = 0, signal?: AbortSignal) {
    return this.json(`/conversations/${encodeURIComponent(id)}/pins?page=${page}&limit=30`, parsePage(parseMessage), { signal });
  }
  pin(id: string, messageId: number, pinned: boolean, signal?: AbortSignal) {
    return this.json(`/conversations/${encodeURIComponent(id)}/messages/${messageId}/pin`, parseMessage, { ...this.post({ pinned }, signal), method: 'PUT' });
  }
  readState(id: string, signal?: AbortSignal) {
    return this.json(`/conversations/${encodeURIComponent(id)}/read-state`, parseReadState, { signal });
  }
  markRead(id: string, lastReadMessageId: number, signal?: AbortSignal) {
    return this.json(`/conversations/${encodeURIComponent(id)}/read-state`, parseReadState, { ...this.post({ lastReadMessageId }, signal), method: 'PUT' });
  }
  forward(id: string, sourceConversationId: string, messageId: number, signal?: AbortSignal) {
    return this.json(`/conversations/${encodeURIComponent(id)}/messages/forward`, parseMessage, this.post({ sourceConversationId, messageId }, signal));
  }
  editMessage(id: string, messageId: number, text: string, signal?: AbortSignal) {
    return this.json(`/conversations/${encodeURIComponent(id)}/messages/${messageId}`, parseMessage,
      { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal });
  }
  async download(id: string, signal?: AbortSignal) {
    const response = await this.request(`/attachments/${encodeURIComponent(id)}`, { signal });
    return response.blob();
  }
}
