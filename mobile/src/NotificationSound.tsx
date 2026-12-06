import { createContext, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { AppState, Switch, Text, View } from 'react-native';
import { useAudioPlayer } from 'expo-audio';
import type { Message } from '../../frontend/src/api/contracts';
import { createIncomingSoundGate } from './incomingSound';
import { useSession } from './session';
import { Button, colors, Label, s } from './ui';

type Sound = 'levelup' | 'villager';

interface SoundSettings {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
  incoming: (message: Message, alreadyLoaded: boolean) => void;
  error: string;
  sound: Sound;
  ready: boolean;
  setSound: (sound: Sound) => void;
  preview: () => void;
}
const Context = createContext<SoundSettings | null>(null);
async function preferencesStore() {
  const store = await import('expo-secure-store');
  if (!await store.isAvailableAsync()) throw new Error('Storage unavailable');
  return store;
}

export function NotificationSoundProvider({ children }: PropsWithChildren) {
  const { auth } = useSession();
  return <SoundProvider key={auth?.user.id ?? 'anonymous'}>{children}</SoundProvider>;
}
function SoundProvider({ children }: PropsWithChildren) {
  const { auth } = useSession();
  const [sound, setSelectedSound] = useState<Sound>('levelup');
  const player = useAudioPlayer(sound === 'villager' ? require('../assets/villager.mp3') : require('../assets/levelup.mp3'));
  const [enabled, setEnabled] = useState(true);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const writes = useRef(Promise.resolve());
  const key = auth ? `minechat.notifications.${auth.user.id}` : null;
  const current = useRef({ userId: auth?.user.id, enabled, sound });
  current.current = { userId: auth?.user.id, enabled, sound };
  const gate = useRef({ userId: auth?.user.id, accepts: createIncomingSoundGate(auth?.user.id ?? '') });
  if (gate.current.userId !== auth?.user.id) gate.current = { userId: auth?.user.id, accepts: createIncomingSoundGate(auth?.user.id ?? '') };
  const playing = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    let active = true;
    if (!key) { setReady(true); return; }
    void preferencesStore().then((store) => store.getItemAsync(key)).then((value) => {
      if (!active || !value) return;
      const saved: unknown = JSON.parse(value);
      if (saved && typeof saved === 'object') {
        setEnabled(!('enabled' in saved) || saved.enabled !== false);
        setSelectedSound('sound' in saved && saved.sound === 'villager' ? 'villager' : 'levelup');
      }
    }).catch(() => { if (active) setError('Не удалось прочитать настройки звука.'); }).finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, [key]);

  function save(nextEnabled: boolean, nextSound: Sound) {
    if (!ready) return;
    setEnabled(nextEnabled); setSelectedSound(nextSound);
    if (key) writes.current = writes.current.then(async () => (await preferencesStore()).setItemAsync(key, JSON.stringify({ enabled: nextEnabled, sound: nextSound })))
      .catch(() => { if (mounted.current) setError('Не удалось сохранить настройки звука на устройстве.'); });
  }

  useEffect(() => {
    mounted.current = true;
    player.volume = 0.65;
    const subscription = AppState.addEventListener('change', (state) => { if (state !== 'active') player.pause(); });
    return () => { mounted.current = false; subscription.remove(); };
  }, [player]);
  useEffect(() => { if (!enabled || !auth) player.pause(); }, [auth, enabled, player]);

  function incoming(message: Message, alreadyLoaded: boolean) {
    if (!gate.current.accepts(message, alreadyLoaded) || !auth || !enabled || !ready || AppState.currentState !== 'active' || playing.current) return;
    const userId = auth.user.id;
    playing.current = true;
    void (async () => {
      try {
        await player.seekTo(0);
        if (mounted.current && current.current.userId === userId && current.current.sound === sound && current.current.enabled && AppState.currentState === 'active') {
          player.play();
          setError('');
        }
      } catch { if (mounted.current && current.current.userId === userId && current.current.sound === sound) setError('Не удалось воспроизвести звук уведомления.'); }
      finally { playing.current = false; }
    })();
  }

  async function preview() {
    try { await player.seekTo(0); if (mounted.current && current.current.sound === sound && AppState.currentState === 'active') { player.play(); setError(''); } }
    catch { if (mounted.current && current.current.sound === sound) setError('Не удалось воспроизвести звук уведомления.'); }
  }
  return <Context.Provider value={{ enabled, setEnabled: (value) => save(value, sound), sound, ready,
    setSound: (value) => save(enabled, value), preview: () => { void preview(); }, incoming, error }}>{children}</Context.Provider>;
}

export function useNotificationSound() {
  const context = useContext(Context);
  if (!context) throw new Error('NotificationSoundProvider is required');
  return context;
}

export function NotificationSoundSettings() {
  const { enabled, setEnabled, sound, setSound, preview, ready, error } = useNotificationSound();
  return <View style={{ gap: 8, paddingVertical: 12 }}>
    <View style={s.row}>
      <View style={s.fill}><Label>Звук новых сообщений</Label></View>
      <Switch accessibilityLabel="Звук новых сообщений" value={enabled} onValueChange={setEnabled} disabled={!ready} trackColor={{ false: '#626b59', true: colors.accent }} thumbColor={colors.incoming} />
    </View>
    <View style={s.row}><View style={s.fill}><Button title={`${sound === 'levelup' ? '✓ ' : ''}Level up`} disabled={!ready} onPress={() => setSound('levelup')} /></View>
      <View style={s.fill}><Button title={`${sound === 'villager' ? '✓ ' : ''}Житель`} disabled={!ready} onPress={() => setSound('villager')} /></View></View>
    <Button title="Прослушать звук" disabled={!ready} onPress={preview} />
    {!!error && <Text accessibilityRole="alert" style={s.notice}>{error}</Text>}
  </View>;
}
