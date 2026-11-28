import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { fetchConfig, fetchInPlay, fetchSportyBoard } from '../data/remote';
import { FeedPause, shouldPoll, shouldPollLive } from '../lib/backoff';
import { followedNotices, staleAlertIds } from '../lib/alerts';
import { intakeNotices, maxVisible, boardArrived, isCatchUp, planBanners, startCatchUp, type Banner, type CatchUp } from '../lib/alertBanners';
import { decorateMatches, goalEventMinute, loadGoalBook, mergeNativeMarkers, paintGoals, saveGoalBook } from '../lib/goalMinutes';
import { flushWatch, mergeInbox, pullWatch, stageWatch } from '../lib/deviceWatch';
import { catalogUrls, loadCrestCatalog } from '../lib/crestCatalog';
import { cachedCrest, crestKey } from '../lib/crests';
import { chooseFixtures, loadFixtureCache, saveFixtureCache } from '../lib/fixtureCache';
import { applyCrests } from '../lib/liveScores';
import { mergeBoard } from '../lib/liveBoard';
import { isoFromDate, matchesOnDate } from '../lib/dates';
import { isNativeApp } from '../lib/nativeHttp';
import { canAddFollow } from '../lib/proAccess';
import { bellWatchRows, subscribeBells, withBellFollows } from '../lib/slipBells';
import { playGoalSound, shouldPlayInAppCheer } from '../lib/cheer';
import { pushBrowserNotification, readNativePermission, readPermission, requestBrowserPermission, vibrateAlert, type BrowserPermission } from '../lib/notify';
import { diffAlerts, type AlertSignal } from '../lib/signals';
import {
  loadDemoStart,
  loadFollows,
  loadInbox,
  loadSettings,
  markNotificationSent,
  loadAlerted,
  loadDeletedAlerts,
  loadSent,
  rememberAlerted,
  rememberDeletedAlert,
  forgetDeletedAlert,
  saveFollows,
  saveInbox,
  saveSettings,
  wasNotificationSent,
} from '../lib/storage';
import type { AppConfig, FollowedTeam, Follows, InboxItem, Match, Settings } from '../types';

type State = {
  config: AppConfig;
  ready: boolean;
  loading: boolean;
  error: string | null;
  updatedAt: number | null;
  date: string;
  today: string;
  t0: number;
  matches: Match[];
  baseline: Match[] | null;
  follows: Follows;
  settings: Settings;
  inbox: InboxItem[];
  toasts: Banner[];
  catchUp: CatchUp;
  flash: string[];
  flashToken: number;
  permission: BrowserPermission;
  watchReady: boolean;
  activeMatchId: string | null;
  usingDemo: boolean;
  feedNote: string | null;
};

type Action =
  | { type: 'config'; config: AppConfig }
  | { type: 'snapshot'; matches: Match[]; now: number; date: string; usingDemo?: boolean; feedNote?: string | null }
  | { type: 'error'; error: string }
  | { type: 'set-date'; date: string }
  | { type: 'toggle-match'; id: string }
  | { type: 'toggle-team'; team: FollowedTeam }
  | { type: 'setting'; key: keyof Settings; value: Settings[keyof Settings] }
  | { type: 'read-all' }
  | { type: 'clear-inbox' }
  | { type: 'drop-inbox'; ids: string[] }
  | { type: 'restore-inbox'; item: InboxItem }
  | { type: 'repaint-goals' }
  | { type: 'clear-follows' }
  | { type: 'dismiss-toast'; id: string }
  | { type: 'clear-toasts' }
  | { type: 'clear-flash' }
  | { type: 'permission'; permission: BrowserPermission }
  | { type: 'active'; id: string | null }
  | { type: 'notices'; items: InboxItem[]; now: number }
  | { type: 'resume'; now: number }
  | { type: 'hydrate-watch'; inbox: InboxItem[] }
  | { type: 'crests'; crests: Record<string, string> };

function toItem(signal: AlertSignal, now: number): InboxItem {
  return {
    id: signal.key,
    matchId: signal.matchId,
    kind: signal.kind,
    title: signal.title,
    body: signal.body,
    createdAt: now,
    read: false,
  };
}

function changedScores(prev: Match[] | null, next: Match[]): string[] {
  if (!prev) return [];
  const prior = new Map(prev.map((match) => [match.id, match]));
  return next
    .filter((match) => {
      const before = prior.get(match.id);
      return Boolean(before && (before.homeScore !== match.homeScore || before.awayScore !== match.awayScore));
    })
    .map((match) => match.id);
}

function applySnapshot(state: State, incoming: Match[], now: number, usingDemo = state.usingDemo, feedNote = state.feedNote): State {
  const decorated = decorateMatches(state.matches, incoming);
  saveGoalBook(decorated.book);
  const matches = decorated.matches;
  const deleted = loadDeletedAlerts();
  const alerts = diffAlerts(state.baseline, matches, {
    generation: state.t0,
    followedMatchIds: new Set(withBellFollows(state.follows).matches),
    followedTeamIds: new Set(state.follows.teams.map((team) => team.id)),
    settings: state.settings,
  });
  const known = new Set(state.inbox.map((item) => item.id));
  const alerted = loadAlerted();
  const fresh = alerts.filter((alert) => !known.has(alert.key) && !alerted.has(alert.key) && !deleted.has(alert.key)).map((alert) => toItem(alert, now));
  const catchUp = isCatchUp(state.catchUp, now);
  const flash = changedScores(state.baseline, matches);
  return {
    ...state,
    matches,
    baseline: matches,
    updatedAt: now,
    loading: false,
    error: null,
    inbox: [...fresh, ...state.inbox].slice(0, 80),
    toasts: planBanners(state.toasts, fresh, { catchUp, now }),
    catchUp: boardArrived(state.catchUp, now),
    flash: flash.length ? flash : state.flash,
    flashToken: flash.length ? state.flashToken + 1 : state.flashToken,
    usingDemo,
    feedNote,
  };
}

function init(): State {
  const today = isoFromDate(new Date());
  const cached = loadFixtureCache(today);
  return {
    config: { mode: 'sporty', provider: 'Betspapa fixtures', pollMs: 120_000, reason: null },
    usingDemo: false,
    feedNote: null,
    ready: true,
    loading: cached.matches.length === 0,
    error: null,
    updatedAt: cached.savedAt,
    date: today,
    today,
    t0: loadDemoStart(),
    matches: cached.matches,
    baseline: null,
    follows: loadFollows(),
    settings: loadSettings(),
    inbox: loadInbox(),
    toasts: [],
    catchUp: startCatchUp(Date.now()),
    flash: [],
    flashToken: 0,
    permission: readPermission(),
    watchReady: !isNativeApp(),
    activeMatchId: null,
  };
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'config':
      return { ...state, config: action.config, ready: true };
    case 'snapshot':
      if (action.date !== state.date) return state;
      return applySnapshot(state, action.matches, action.now, action.usingDemo, action.feedNote);
    case 'error':
      return { ...state, error: action.error, loading: false };
    case 'set-date':
      return {
        ...state,
        date: action.date,
        baseline: null,
        matches: loadFixtureCache(action.date).matches,
        loading: true,
        error: null,
        feedNote: null,
      };
    case 'toggle-match': {
      const has = state.follows.matches.includes(action.id);
      const count = state.follows.matches.length + state.follows.teams.length;
      if (!has && !canAddFollow(count)) return state;
      const matches = has ? state.follows.matches.filter((id) => id !== action.id) : [...state.follows.matches, action.id];
      return { ...state, follows: { ...state.follows, matches } };
    }
    case 'toggle-team': {
      const has = state.follows.teams.some((team) => team.id === action.team.id);
      const count = state.follows.matches.length + state.follows.teams.length;
      if (!has && !canAddFollow(count)) return state;
      const teams = has ? state.follows.teams.filter((team) => team.id !== action.team.id) : [...state.follows.teams, action.team];
      return { ...state, follows: { ...state.follows, teams } };
    }
    case 'setting':
      return { ...state, settings: { ...state.settings, [action.key]: action.value } };
    case 'read-all':
      if (state.inbox.every((item) => item.read)) return state;
      return { ...state, inbox: state.inbox.map((item) => ({ ...item, read: true })) };
    case 'clear-inbox':
      return { ...state, inbox: [], toasts: [] };
    case 'drop-inbox': {
      const drop = new Set(action.ids);
      return {
        ...state,
        inbox: state.inbox.filter((item) => !drop.has(item.id)),
        toasts: state.toasts.filter((item) => !drop.has(item.id)),
      };
    }
    case 'restore-inbox':
      if (state.inbox.some((item) => item.id === action.item.id)) return state;
      return { ...state, inbox: [action.item, ...state.inbox].slice(0, 80) };
    case 'repaint-goals': {
      const book = loadGoalBook();
      return { ...state, matches: state.matches.map((match) => paintGoals(match, book)) };
    }
    case 'clear-follows':
      return { ...state, follows: { matches: [], teams: [] } };
    case 'dismiss-toast':
      return { ...state, toasts: state.toasts.filter((item) => item.id !== action.id) };
    case 'clear-toasts':
      return { ...state, toasts: [] };
    case 'clear-flash':
      return { ...state, flash: [] };
    case 'permission':
      return { ...state, permission: action.permission };
    case 'active':
      if (state.activeMatchId === action.id) return state;
      return { ...state, activeMatchId: action.id };
    case 'crests':
      return { ...state, matches: applyCrests(state.matches, action.crests) };
    case 'notices': {
      const result = intakeNotices(state, action.items, { alerted: loadAlerted(), deleted: loadDeletedAlerts() }, action.now);
      if (!result.fresh.length) return state;
      return { ...state, inbox: result.inbox, toasts: result.toasts };
    }
    case 'resume':
      return { ...state, catchUp: startCatchUp(action.now) };
    case 'hydrate-watch':
      return { ...state, inbox: mergeInbox(state.inbox, action.inbox, loadDeletedAlerts()), watchReady: true };
    default:
      return state;
  }
}

type Store = {
  mode: AppConfig['mode'];
  provider: string;
  pollMs: number;
  reason: string | null;
  ready: boolean;
  loading: boolean;
  error: string | null;
  updatedAt: number | null;
  date: string;
  today: string;
  t0: number;
  usingDemo: boolean;
  feedNote: string | null;
  matches: Match[];
  follows: Follows;
  settings: Settings;
  inbox: InboxItem[];
  toasts: Banner[];
  flash: string[];
  permission: BrowserPermission;
  watchReady: boolean;
  unread: number;
  setDate: (date: string) => void;
  refresh: () => void;
  toggleMatch: (id: string) => void;
  toggleTeam: (team: FollowedTeam) => void;
  setSetting: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
  markAllRead: () => void;
  clearInbox: () => void;
  clearStaleAlerts: () => number;
  deleteAlert: (id: string) => void;
  restoreAlert: (item: InboxItem) => void;
  clearFollows: () => void;
  dismissToast: (id: string) => void;
  requestPermission: () => Promise<void>;
  setActiveMatch: (id: string | null) => void;
  findMatch: (id: string) => Match | null;
  pushNotices: (items: InboxItem[]) => void;
};

const StoreContext = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, init);
  const stateRef = useRef(state);
  stateRef.current = state;
  const refreshRef = useRef<() => void>(() => {});

  const replaceInbox = useRef(false);

  useEffect(() => {
    if (!isNativeApp()) return;
    let cancel = false;
    const read = () => {
      void readNativePermission().then((permission) => {
        if (!cancel) dispatch({ type: 'permission', permission });
      });
    };
    read();
    const onVisible = () => {
      if (document.visibilityState === 'visible') read();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancel = true;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  useEffect(() => {
    if (!isNativeApp()) return;
    let cancel = false;
    void (async () => {
      const remote = await pullWatch();
      if (cancel) return;
      for (const id of remote.sent || []) markNotificationSent(id);
      if (Array.isArray(remote.seen)) rememberAlerted(remote.seen);
      const inbox = Array.isArray(remote.inbox) ? remote.inbox.filter((item) => item && typeof item.id === 'string' && typeof item.title === 'string') : [];
      const deleted = loadDeletedAlerts();
      const rows = (remote as { matches?: Array<{ id?: string; homeAbbr?: string; awayAbbr?: string; markers?: Array<Record<string, unknown>> }> }).matches;
      if (Array.isArray(rows) && rows.length) {
        saveGoalBook(mergeNativeMarkers(loadGoalBook(), rows));
        dispatch({ type: 'repaint-goals' });
      }
      dispatch({ type: 'hydrate-watch', inbox: inbox.filter((item) => !deleted.has(item.id)) });
    })();
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flushWatch();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchConfig().then((config) => {
      if (!cancelled) dispatch({ type: 'config', config });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!state.ready) return;
    let cancelled = false;
    let inflight = false;
    let pauseUntil = 0;
    upcomingRef.current = [];
    const run = async () => {
      const current = stateRef.current;
      const visible = document.visibilityState !== 'hidden';
      if (!shouldPoll(visible, current.config.mode) || Date.now() < pauseUntil) return;
      if (inflight) return;
      inflight = true;
      try {
        try {
          const matches = await fetchSportyBoard(current.date);
          if (cancelled || stateRef.current.date !== current.date) return;
          const choice = chooseFixtures({ ok: true, matches }, []);
          upcomingRef.current = choice.matches;
          const datedLive = matchesOnDate(liveRef.current, current.date);
          const merged = mergeBoard(matchesOnDate(stateRef.current.matches, current.date), choice.matches, datedLive, Date.now());
          const decorated = applyCrests(merged, crestRef.current);
          saveFixtureCache(current.date, decorated);
          dispatch({ type: 'snapshot', matches: decorated, now: Date.now(), date: current.date, usingDemo: false, feedNote: null });
        } catch (error) {
          if (error instanceof FeedPause) pauseUntil = error.retryAt;
          if (cancelled || stateRef.current.date !== current.date) return;
          const message = error instanceof Error ? error.message : 'Fixture feed failed';
          const kept = matchesOnDate(stateRef.current.matches.length ? stateRef.current.matches : loadFixtureCache(current.date).matches, current.date);
          const choice = chooseFixtures({ ok: false, message }, kept);
          dispatch({
            type: 'snapshot',
            matches: choice.matches,
            now: Date.now(),
            date: current.date,
            usingDemo: false,
            feedNote: choice.feedNote,
          });
        }
      } catch (error) {
        if (!cancelled) dispatch({ type: 'error', error: error instanceof Error ? error.message : 'Could not load scores' });
      } finally {
        inflight = false;
      }
    };
    refreshRef.current = () => {
      void run();
    };
    void run();
    const pollMs = state.config.pollMs;
    const timer = window.setInterval(() => void run(), pollMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [state.ready, state.config.pollMs, state.date, state.t0]);

  const crestRef = useRef<Record<string, string>>({});
  const liveRef = useRef<Match[]>([]);
  const upcomingRef = useRef<Match[]>([]);
  const teamKey = state.matches.map((match) => `${match.home.name}|${match.away.name}`).join('\n');

  useEffect(() => {
    const names = stateRef.current.matches.flatMap((match) => [
      { name: match.home.name, area: match.competition.area, competition: match.competition.name },
      { name: match.away.name, area: match.competition.area, competition: match.competition.name },
    ]);
    let stop = false;
    // The server sends a crest with each fixture. The bundled map is only for
    // sides it could not match, and it waits until the board has painted.
    const bare = stateRef.current.matches.some((match) => !match.home.crest || !match.away.crest);
    void (async () => {
      if (bare) await new Promise((resolve) => window.setTimeout(resolve, 2500));
      if (stop) return;
      const catalog = bare ? await loadCrestCatalog() : { byKey: {}, byId: {} };
      if (stop) return;
      const seeded = catalogUrls(stateRef.current.matches, catalog);
      if (Object.keys(seeded).length) {
        crestRef.current = { ...seeded, ...crestRef.current };
        dispatch({ type: 'crests', crests: crestRef.current });
      }
      // No per-phone lookups any more: the server sends each crest with the
      // fixture. Badges this phone already saved still fill old rows.
      const saved: Record<string, string> = {};
      for (const team of names) {
        const key = crestKey(team.name);
        if (crestRef.current[key]) continue;
        const url = cachedCrest(team.name);
        if (url) saved[key] = url;
      }
      if (Object.keys(saved).length) {
        crestRef.current = { ...crestRef.current, ...saved };
        dispatch({ type: 'crests', crests: crestRef.current });
      }
    })();
    return () => {
      stop = true;
    };
  }, [teamKey]);

  const boardKey = state.matches.map((match) => `${match.id}:${match.status}:${match.homeScore}:${match.awayScore}:${match.minute}:${match.htHome}`).join('|');
  const followKey = `${state.follows.matches.join(',')}|${state.follows.teams.map((team) => team.id).join(',')}`;
  // A slip bell follows its matches without touching the user's own follow list.
  const [bellTick, setBellTick] = useState(0);
  useEffect(() => subscribeBells(() => setBellTick((tick) => tick + 1)), []);

  useEffect(() => {
    upcomingRef.current = [];
  }, [state.date]);

  useEffect(() => {
    if (!state.ready || !state.watchReady) return;
    const current = stateRef.current;
    const seen = loadAlerted();
    for (const item of current.inbox) seen.add(item.id);
    const notes = followedNotices(current.matches, withBellFollows(current.follows), current.settings, seen, Date.now());
    if (notes.length) dispatch({ type: 'notices', items: notes, now: Date.now() });
  }, [state.ready, state.watchReady, boardKey, followKey, state.settings, bellTick]);

  useEffect(() => {
    if (!state.ready) return;
    let stop = false;
    let pauseUntil = 0;
    const paint = (live: Match[]) => {
      liveRef.current = live;
      const current = stateRef.current;
      const datedLive = matchesOnDate(live, current.date);
      const base = matchesOnDate(upcomingRef.current.length ? upcomingRef.current : current.matches, current.date);
      const merged = applyCrests(mergeBoard(matchesOnDate(current.matches, current.date), base, datedLive, Date.now()), crestRef.current);
      // Live scores land before a newly picked day's fixtures. An empty paint
      // here would end the loading state and flash "No fixtures" for seconds.
      if (current.loading && !merged.length) return;
      saveFixtureCache(current.date, merged);
      dispatch({ type: 'snapshot', matches: merged, now: Date.now(), date: current.date, usingDemo: false, feedNote: current.feedNote });
    };
    const tick = async () => {
      const current = stateRef.current;
      const visible = document.visibilityState !== 'hidden';
      if (!shouldPollLive(visible, current.matches.map((match) => match.status)) || Date.now() < pauseUntil) return;
      try {
        const live = await fetchInPlay();
        if (stop) return;
        paint(live);
      } catch (error) {
        if (error instanceof FeedPause) pauseUntil = error.retryAt;
        /* a missed score must not clear the board or the crests */
      }
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 30_000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [state.ready, state.date]);

  useEffect(() => {
    saveFollows(state.follows);
  }, [state.follows]);
  useEffect(() => {
    saveSettings(state.settings);
  }, [state.settings]);
  useEffect(() => {
    saveInbox(state.inbox);
    rememberAlerted(state.inbox.map((item) => item.id));
  }, [state.inbox]);

  useEffect(() => {
    if (!isNativeApp()) return;
    stageWatch({
      browser: state.settings.browser,
      settings: {
        kickoff: state.settings.kickoff,
        goal: state.settings.goal,
        red: state.settings.red,
        penalty: state.settings.penalty,
        ht: state.settings.ht,
        ft: state.settings.ft,
        var: state.settings.var,
        goalSound: state.settings.goalSound,
        notificationStyle: state.settings.notificationStyle,
        redSound: state.settings.redSound,
        varSound: state.settings.varSound,
        penaltySound: state.settings.penaltySound,
      },
      follows: withBellFollows(state.follows),
      slips: bellWatchRows(),
      matches: state.matches,
      inbox: state.inbox,
      seen: [...loadAlerted()],
      sent: loadSent(),
      replaceInbox: replaceInbox.current,
    });
    replaceInbox.current = false;
  }, [state.settings, state.follows, state.matches, state.inbox, bellTick]);

  useEffect(() => {
    if (!state.flash.length) return;
    const timer = window.setTimeout(() => dispatch({ type: 'clear-flash' }), 1400);
    return () => window.clearTimeout(timer);
  }, [state.flashToken, state.flash.length]);

  // Coming back after a while is catch-up: what settled meanwhile folds into one summary.
  useEffect(() => {
    let hiddenAt = 0;
    const onChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      if (hiddenAt && Date.now() - hiddenAt >= 20_000) {
        dispatch({ type: 'resume', now: Date.now() });
        refreshRef.current();
      }
      hiddenAt = 0;
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  const seenToast = useRef(new Set<string>());
  useEffect(() => {
    let goalSound: Exclude<Settings['goalSound'], 'off'> | null = null;
    for (const toast of state.toasts.slice(0, maxVisible(window.innerWidth))) {
      if (toast.digest) continue;
      if (!seenToast.current.has(toast.id)) {
        seenToast.current.add(toast.id);
        vibrateAlert();
        if (toast.kind === 'goal' && state.settings.goalSound !== 'off') goalSound = state.settings.goalSound;
      }
      if (!state.settings.browser || state.permission !== 'granted' || wasNotificationSent(toast.id)) continue;
      markNotificationSent(toast.id);
      const match = state.matches.find((item) => item.id === toast.matchId) ?? null;
      const spot = goalEventMinute(match, toast.id);
      const notified = match && spot.player ? { ...match, events: match.events.map((event) => (event.id === toast.id ? { ...event, player: spot.player } : event)) } : match;
      void pushBrowserNotification(toast, state.settings.goalSound, notified);
    }
    if (goalSound && shouldPlayInAppCheer(isNativeApp(), state.settings.browser, state.permission)) {
      playGoalSound(goalSound, state.settings.goalVolume);
    }
  }, [state.toasts, state.settings.browser, state.settings.goalSound, state.settings.goalVolume, state.permission]);

  const setDate = useCallback((date: string) => dispatch({ type: 'set-date', date }), []);
  const refresh = useCallback(() => refreshRef.current(), []);
  const toggleMatch = useCallback((id: string) => dispatch({ type: 'toggle-match', id }), []);
  const toggleTeam = useCallback((team: FollowedTeam) => dispatch({ type: 'toggle-team', team }), []);
  const setSetting = useCallback(<K extends keyof Settings>(key: K, value: Settings[K]) => dispatch({ type: 'setting', key, value }), []);
  const markAllRead = useCallback(() => dispatch({ type: 'read-all' }), []);
  const clearInbox = useCallback(() => {
    replaceInbox.current = true;
    dispatch({ type: 'clear-inbox' });
  }, []);
  const clearStaleAlerts = useCallback(() => {
    const current = stateRef.current;
    const ids = staleAlertIds(current.inbox, current.matches, Date.now());
    if (!ids.length) return 0;
    rememberAlerted(ids);
    replaceInbox.current = true;
    dispatch({ type: 'drop-inbox', ids });
    return ids.length;
  }, []);
  const deleteAlert = useCallback((id: string) => {
    rememberDeletedAlert(id);
    rememberAlerted([id]);
    replaceInbox.current = true;
    dispatch({ type: 'drop-inbox', ids: [id] });
  }, []);
  const restoreAlert = useCallback((item: InboxItem) => {
    forgetDeletedAlert(item.id);
    replaceInbox.current = true;
    dispatch({ type: 'restore-inbox', item });
  }, []);
  const clearFollows = useCallback(() => dispatch({ type: 'clear-follows' }), []);
  const dismissToast = useCallback((id: string) => dispatch({ type: 'dismiss-toast', id }), []);
  const requestPermission = useCallback(async () => {
    const permission = await requestBrowserPermission();
    dispatch({ type: 'permission', permission });
    if (permission === 'granted') dispatch({ type: 'setting', key: 'browser', value: true });
  }, []);
  const setActiveMatch = useCallback((id: string | null) => dispatch({ type: 'active', id }), []);
  const pushNotices = useCallback((items: InboxItem[]) => dispatch({ type: 'notices', items, now: Date.now() }), []);

  const value = useMemo<Store>(() => {
    const findMatch = (id: string) => {
      const onBoard = state.matches.find((match) => match.id === id);
      return onBoard ?? null;
    };
    return {
      mode: state.config.mode,
      provider: state.config.provider,
      pollMs: state.config.pollMs,
      reason: state.config.reason,
      ready: state.ready,
      loading: state.loading,
      error: state.error,
      updatedAt: state.updatedAt,
      date: state.date,
      today: state.today,
      t0: state.t0,
      usingDemo: state.usingDemo,
      feedNote: state.feedNote,
      matches: state.matches,
      follows: state.follows,
      settings: state.settings,
      inbox: state.inbox,
      toasts: state.toasts,
      flash: state.flash,
      permission: state.permission,
      watchReady: state.watchReady,
      unread: state.inbox.filter((item) => !item.read).length,
      setDate,
      refresh,
      toggleMatch,
      toggleTeam,
      setSetting,
      markAllRead,
      clearInbox,
      clearStaleAlerts,
      deleteAlert,
      restoreAlert,
      clearFollows,
      dismissToast,
      requestPermission,
      setActiveMatch,
      findMatch,
      pushNotices,
    };
  }, [
    state,
    setDate,
    refresh,
    toggleMatch,
    toggleTeam,
    setSetting,
    markAllRead,
    clearInbox,
    clearStaleAlerts,
    deleteAlert,
    restoreAlert,
    clearFollows,
    dismissToast,
    requestPermission,
    setActiveMatch,
    pushNotices,
  ]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useStore must be used inside StoreProvider');
  return store;
}
