import { defaultSettings, type FollowedTeam, type Follows, type InboxItem, type NotificationStyle, type Settings } from '../types';

const KEYS = {
  follows: 'betspapa.follows.v1',
  settings: 'betspapa.settings.v1',
  inbox: 'betspapa.inbox.v1',
  deleted: 'betspapa.deletedAlerts.v1',
  alerted: 'betspapa.alerted.v1',
  t0: 'betspapa.demo.t0',
  sent: 'betspapa.browserSent.v1',
};

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode and full disks should not break the board */
  }
}

function isTeam(value: unknown): value is FollowedTeam {
  if (!value || typeof value !== 'object') return false;
  const team = value as FollowedTeam;
  return typeof team.id === 'string' && typeof team.shortName === 'string' && typeof team.color === 'string';
}

export function loadFollows(): Follows {
  const raw = read<Partial<Follows>>(KEYS.follows);
  return {
    matches: Array.isArray(raw?.matches) ? raw.matches.filter((id): id is string => typeof id === 'string') : [],
    teams: Array.isArray(raw?.teams) ? raw.teams.filter(isTeam) : [],
  };
}

export function saveFollows(follows: Follows) {
  write(KEYS.follows, follows);
}

const GOAL_SOUNDS: Settings['goalSound'][] = ['stadium', 'crowd', 'afro', 'chant', 'papa', 'horn', 'arp', 'off'];

/**
 * Stadium roar is the new default. An existing Crowd setting without the
 * stadiumDefault flag is treated as the old default and moved across.
 * A later, deliberate Crowd pick is saved with the flag and kept.
 */
export function migrateGoalSound(raw: { goalSound?: unknown; cheer?: unknown; stadiumDefault?: unknown }): Settings['goalSound'] {
  const flagged = raw.stadiumDefault === true;
  const sound = raw.goalSound;
  if (sound === 'cheer') return 'stadium';
  if (typeof sound === 'string' && (GOAL_SOUNDS as string[]).includes(sound)) {
    if (sound === 'crowd' && !flagged) return 'stadium';
    return sound as Settings['goalSound'];
  }
  if (raw.cheer === false) return 'off';
  return 'stadium';
}

/** Auto follows the phone. Anything else lands on Auto. */
export function migrateNotificationStyle(value: unknown): NotificationStyle {
  if (value === 'dark' || value === 'light' || value === 'auto') return value;
  return 'auto';
}

/** Slider percent. Missing values land on 60, which plays at gain 0.6. */
export function migrateGoalVolume(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return defaultSettings.goalVolume;
  return Math.min(100, Math.max(0, Math.round(value)));
}

export function loadSettings(): Settings {
  const raw = read<Partial<Settings> & { cheer?: boolean; stadiumDefault?: boolean }>(KEYS.settings) ?? {};
  const next = { ...defaultSettings };
  (Object.keys(defaultSettings) as Array<keyof Settings>).forEach((key) => {
    if (typeof raw[key] === 'boolean') next[key] = raw[key] as never;
  });
  next.goalSound = migrateGoalSound(raw);
  next.goalVolume = migrateGoalVolume(raw.goalVolume);
  next.notificationStyle = migrateNotificationStyle(raw.notificationStyle);
  next.dataSource = 'sporty';
  if (Array.isArray(raw.lineupOff)) next.lineupOff = raw.lineupOff.filter((id): id is string => typeof id === 'string').slice(0, 200);
  if (Array.isArray(raw.bankerCodes)) next.bankerCodes = raw.bankerCodes.filter((id): id is string => typeof id === 'string').slice(0, 32);
  if (raw.stadiumDefault !== true) saveSettings(next);
  return next;
}

export function saveSettings(settings: Settings) {
  write(KEYS.settings, { ...settings, stadiumDefault: true });
}

export function loadDeletedAlerts(): Set<string> {
  const raw = read<string[]>(KEYS.deleted);
  return new Set(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []);
}

export function rememberDeletedAlert(id: string) {
  if (!id) return;
  const next = loadDeletedAlerts();
  next.add(id);
  write(KEYS.deleted, [...next].slice(-400));
}

export function forgetDeletedAlert(id: string) {
  const next = loadDeletedAlerts();
  if (!next.delete(id)) return;
  write(KEYS.deleted, [...next]);
}

export function loadInbox(): InboxItem[] {
  const raw = read<InboxItem[]>(KEYS.inbox);
  if (!Array.isArray(raw)) return [];
  const deleted = loadDeletedAlerts();
  return raw.filter((item) => item && typeof item.id === 'string' && typeof item.title === 'string' && !deleted.has(item.id)).slice(0, 80);
}

export function saveInbox(inbox: InboxItem[]) {
  write(KEYS.inbox, inbox.slice(0, 80));
}

export function loadAlerted(): Set<string> {
  const raw = read<string[]>(KEYS.alerted);
  return new Set(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []);
}

export function rememberAlerted(ids: string[]) {
  if (!ids.length) return;
  const next = loadAlerted();
  let changed = false;
  for (const id of ids) {
    if (next.has(id)) continue;
    next.add(id);
    changed = true;
  }
  if (!changed) return;
  write(KEYS.alerted, [...next].slice(-1500));
}

export function loadDemoStart(): number {
  try {
    const raw = sessionStorage.getItem(KEYS.t0);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
    const now = Date.now();
    sessionStorage.setItem(KEYS.t0, String(now));
    return now;
  } catch {
    return Date.now();
  }
}

export function saveDemoStart(t0: number) {
  try {
    sessionStorage.setItem(KEYS.t0, String(t0));
  } catch {
    /* session storage is a convenience */
  }
}

export function loadSent(): string[] {
  const raw = read<string[]>(KEYS.sent);
  return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string').slice(-400) : [];
}

export function wasNotificationSent(id: string): boolean {
  return loadSent().includes(id);
}

export function markNotificationSent(id: string) {
  const next = loadSent();
  if (!next.includes(id)) next.push(id);
  write(KEYS.sent, next.slice(-400));
}
