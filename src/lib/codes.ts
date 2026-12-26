import { ApiError, apiJson, apiUrl } from './apiJson';
import { formatCompactOdds, formatFullOdds } from './oddsFormat';
import type { HomeAwayTable } from './homeAway';
import { isPlayStoreBuild, neutralizePayload, rebrandPayload } from './storeBuild';
/** Client for GET /api/codes. The server is the only place a code is booked. */

export type CodeLeg = {
  eventId: string;
  home: string;
  away: string;
  homeId?: string;
  awayId?: string;
  homeCrest: string;
  awayCrest: string;
  league?: string;
  tournamentId?: string;
  market?: string;
  label: string;
  odds: number;
  kickoff: string;
  score: string;
  status: 'open' | 'won' | 'lost' | 'void' | string;
  mismatch: boolean;
  reason?: string;
  confidence?: number;
  /** Ultimate: a borderline leg flagged by Ra Strategies, with its reason. */
  highRisk?: boolean;
  highRiskWhy?: string;
  /** Lower league kept with no official table. Website only. */
  lowerLeague?: boolean;
};

export type CodePart = {
  code: string;
  cap: number | null;
  tier?: string;
  /** Expert Ladder: this code holds the top N tips. */
  rung?: number;
  label?: string;
  /** Ultimate slip under 30 legs, or an S35/S36 lean-day code that cannot reach its odds target: SHORT (every qualifier, never padded). */
  short?: boolean;
  legs: CodeLeg[];
  legCount: number;
  totalOdds: number;
  highRisk: boolean;
  highRiskWhy: string;
  link: string;
  football: boolean;
  footballCode: string;
  footballLink: string;
  /** Set when Football.com does not list every leg: its code holds this many legs. */
  footballLegs?: number;
  /** Matches left off the Football.com code because Football.com does not list them. */
  footballMissing?: string[];
  status: 'open' | 'won' | 'lost' | 'void' | string;
  settled: number;
  mix: Record<string, number>;
  marketIds: string[];
  openCount: number;
  firstKick: string;
  lastKick: string;
  readAt: string;
  missed: string;
};

export type CodeSlot = { parts: CodePart[]; empty: string };

export type CodeStrategy = {
  id: string;
  code: string;
  name: string;
  rules: string[];
  week: CodeSlot;
  today: CodeSlot;
};

export type CodeNotice = {
  id: string;
  strategy: string;
  kind: 'booked' | 'rebooked' | 'settled' | string;
  title: string;
  body: string;
  code: string;
  home: string;
  away: string;
  homeCrest: string;
  awayCrest: string;
};

export type CodeRecordTally = {
  won: number;
  lost: number;
  void: number;
  open: number;
  mismatch?: number;
  rate?: number | null;
};

/** “4 of 5 won (80%) · 0 void · 2 open”, or “No graded legs yet” when nothing has settled. */
export function recordLine(tally: Partial<CodeRecordTally> | null | undefined, extra = ''): string {
  const won = Number(tally?.won) || 0;
  const lost = Number(tally?.lost) || 0;
  const voided = Number(tally?.void) || 0;
  const open = Number(tally?.open) || 0;
  const decided = won + lost;
  const pct = decided ? Math.round((won / decided) * 100) : null;
  const hit = decided ? `${won} of ${decided} won (${pct}%)` : 'No graded legs yet';
  const mismatch = Number(tally?.mismatch) || 0;
  return `${hit} · ${voided} void · ${open} open${mismatch ? ` · ${mismatch} mismatch` : ''}${extra}`;
}

export function recordHasLegs(tally: Partial<CodeRecordTally> | null | undefined): boolean {
  if (!tally) return false;
  return (Number(tally.won) || 0) + (Number(tally.lost) || 0) + (Number(tally.void) || 0) + (Number(tally.open) || 0) > 0;
}

export type RecordsInsight = {
  summary?: string;
  topStrategies?: Array<{ id: string; won?: number; lost?: number; settled?: number; rate?: number | null }>;
  topMarkets?: Array<{ id: string; won?: number; settled?: number; rate?: number | null }>;
  topLeagues?: Array<{ id: string; won?: number; settled?: number; rate?: number | null }>;
};

export type RecordsSlip = {
  index: number;
  code: string;
  legs: CodeLeg[];
  legCount: number;
  totalOdds: number;
  link?: string;
  football?: boolean;
  footballCode?: string;
  footballLink?: string;
  firstKick?: string;
  status?: string;
};

export type RecordsCompilation = {
  id: string;
  code: string;
  name: string;
  insight: RecordsInsight;
  slipCount: number;
  bookedCount?: number;
  planned?: number;
  slips: RecordsSlip[];
  empty: string;
};

export type RecordsCompilations = {
  day: string;
  compilations: RecordsCompilation[];
};

export type CodesView = {
  oddsLabel: string;
  warning: string;
  target: number;
  reading: boolean;
  readAt: string;
  nextReadAt: string;
  week: { id: string; from: string; to: string; label: string };
  today: string;
  strategies: CodeStrategy[];
  days: string[];
  dailies: Record<string, Record<string, CodeSlot>>;
  recordsCompilations?: RecordsCompilations;
  record: {
    since: string;
    strategies: Array<CodeRecordTally & {
      id: string;
      split?: HomeAwayTable;
      week?: CodeRecordTally & { id: string; label?: string };
      weeks?: Array<CodeRecordTally & { id: string; label?: string; days?: Array<CodeRecordTally & { id: string }> }>;
      today?: CodeRecordTally & { id: string };
      days?: Array<CodeRecordTally & { id: string }>;
    }>;
  };
  notices: CodeNotice[];
};

export function codesUrl(): string {
  return apiUrl('/api/codes');
}

function codesView(body: CodesView): CodesView {
  if (!body || !Array.isArray(body.strategies)) throw new ApiError('Codes could not be read. Check your connection and try again.', 200);
  const branded = rebrandPayload(body);
  return isPlayStoreBuild() ? neutralizePayload(branded) : branded;
}

const CODES_CACHE = 'betspapa.codes.v1';

/** The last Codes view this phone read, drawn at once on open while the fresh one loads. */
export function cachedCodes(): CodesView | null {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(CODES_CACHE) : null;
    if (!raw) return null;
    const view = codesView(JSON.parse(raw) as CodesView);
    return codesCacheFresh(view) ? view : null;
  } catch {
    return null;
  }
}

function rememberCodes(view: CodesView): CodesView {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(CODES_CACHE, JSON.stringify(view));
  } catch {
    /* a full store must not block the screen */
  }
  return view;
}

export async function fetchCodes(): Promise<CodesView> {
  return rememberCodes(codesView(await apiJson<CodesView>('/api/codes', 'Codes')));
}

/** Read the open codes back. This does not book. */
export async function refreshCodes(): Promise<CodesView> {
  return rememberCodes(codesView(await apiJson<CodesView>('/api/codes', 'Codes', 'POST')));
}

export function oddsText(value: number): string {
  return formatCompactOdds(value);
}

export function oddsTitle(value: number): string {
  return formatFullOdds(value);
}

/** True when this Codes view is still the current Monday–Sunday week. */
export function codesCacheFresh(view: CodesView, now = Date.now()): boolean {
  const today = new Date(now).toISOString().slice(0, 10);
  return Boolean(view?.week?.to && view.week.to >= today);
}

export function gmtClock(iso: string): string {
  const date = new Date(iso);
  if (!iso || Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' }).format(date);
}

export function gmtDay(iso: string): string {
  const date = new Date(`${iso}T12:00:00Z`);
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(date).replace(',', '');
}

export function dayChip(iso: string): { weekday: string; day: string } {
  const date = new Date(`${iso}T12:00:00Z`);
  const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' }).format(date).replace(/\./g, '').slice(0, 3).toUpperCase();
  return { weekday, day: new Intl.DateTimeFormat('en-GB', { day: 'numeric', timeZone: 'UTC' }).format(date) };
}

export function mixText(mix: Record<string, number>): string {
  return Object.entries(mix)
    .map(([name, count]) => `${count} × ${name}`)
    .join(' · ');
}

export function readbackLine(part: CodePart): string {
  const markets = part.marketIds.filter(Boolean).join(' / ') || 'markets';
  const open = part.openCount === part.legCount ? 'all open' : `${part.openCount} still open`;
  const result = part.status === 'lost' ? 'lost' : part.status === 'won' ? 'won' : part.status === 'void' ? 'void' : 'in play';
  return `Readback OK · ${part.legCount} legs, market ids ${markets}, ${open} · ${result} · ${part.settled} of ${part.legCount} settled`;
}

/** Dailies are booked at 21:00 GMT the evening before their day. */
export const BOOK_HOUR_GMT = 21;
export const WEEK_BOOK_HOUR_GMT = 0;
export const WEEK_BOOK_MINUTE_GMT = 5;
const DAY_MS = 86_400_000;

/** Monday of the Monday–Sunday GMT week that contains this moment. */
export function weekMondayIso(ms: number): string {
  const date = new Date(ms);
  const dow = date.getUTCDay();
  const delta = dow === 0 ? -6 : 1 - dow;
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + delta)).toISOString().slice(0, 10);
}

/** A slot counts as having a code when at least one part carries a share code. Settled codes still count. */
export function hasCode(slot: CodeSlot | null | undefined): slot is CodeSlot {
  return !!slot && Array.isArray(slot.parts) && slot.parts.some((part) => !!part?.code);
}

function shortWeekday(ms: number): string {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' }).format(new Date(ms)).replace(/\./g, '').slice(0, 3);
}

/** The next 21:00 GMT booking run strictly after `now`. */
export function nextBookingAt(now: number): number {
  const date = new Date(now);
  let at = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), BOOK_HOUR_GMT);
  if (at <= now) at += DAY_MS;
  return at;
}

/**
 * One quiet line in place of the hidden empty cards. A future day names its own run;
 * anything else names the soonest run.
 */
export function bookingLine(now: number, day?: string): string {
  if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
    const at = Date.parse(`${day}T00:00:00Z`) - (24 - BOOK_HOUR_GMT) * 3_600_000;
    if (Number.isFinite(at) && at > now && at > nextBookingAt(now)) {
      return `${shortWeekday(at + DAY_MS)} codes book ${shortWeekday(at)} ${BOOK_HOUR_GMT}:00 GMT`;
    }
  }
  return `Next codes book ${shortWeekday(nextBookingAt(now))} ${BOOK_HOUR_GMT}:00 GMT`;
}

/** Week codes book at 00:05 GMT on Monday, as soon as prices are up. */
export function weekBookingLine(now: number): string {
  const monday = weekMondayIso(now);
  const at = Date.parse(`${monday}T${String(WEEK_BOOK_HOUR_GMT).padStart(2, '0')}:${String(WEEK_BOOK_MINUTE_GMT).padStart(2, '0')}:00.000Z`);
  if (Number.isFinite(at) && now < at) return "This week's codes book Mon 00:05 GMT";
  return "Week codes book Mon 00:05 GMT, as soon as prices are up";
}

export function isMasterStrategyId(id: string | undefined): boolean {
  return String(id || '').startsWith('master-');
}

export function masterCards<T extends { id: string }>(items: T[]): T[] {
  return items.filter((item) => isMasterStrategyId(item.id));
}

export function regularCards<T extends { id: string }>(items: T[]): T[] {
  return items.filter((item) => !isMasterStrategyId(item.id));
}

/** Week view: a strategy shows when it has a week code or a code for today. */
export function weekCards(view: CodesView): CodeStrategy[] {
  return view.strategies.filter((item) => hasCode(item.week) || hasCode(item.today));
}

/** Daily view: only strategies with a code on that day. */
export function dailyCards(view: CodesView, day: string): Array<{ strategy: CodeStrategy; slot: CodeSlot }> {
  return view.strategies
    .map((strategy) => ({ strategy, slot: view.dailies[day]?.[strategy.id] }))
    .filter((row): row is { strategy: CodeStrategy; slot: CodeSlot } => hasCode(row.slot));
}

/** Strategies with no code to show. They stay on the board as quiet cards with the reason and the next booking time. */
export function waitingCards(view: CodesView, day?: string): Array<{ strategy: CodeStrategy; reason: string }> {
  return view.strategies
    .filter((item) => !isMasterStrategyId(item.id))
    .filter((item) => (day ? !hasCode(view.dailies[day]?.[item.id]) : !hasCode(item.week) && !hasCode(item.today)))
    .map((strategy) => ({
      strategy,
      reason: (day ? view.dailies[day]?.[strategy.id]?.empty : '') || strategy.today?.empty || strategy.week?.empty || 'No code yet',
    }));
}

/** Ladder dailies this week, only the days that have a code. */
export function ladderDays(view: CodesView): Array<{ iso: string; slot: CodeSlot }> {
  return view.days
    .map((iso) => ({ iso, slot: view.dailies[iso]?.ladder }))
    .filter((row): row is { iso: string; slot: CodeSlot } => hasCode(row.slot));
}

/** Strategy page: the week code, or every daily this week when the strategy has no week code. */
export function detailSlot(view: CodesView, strategy: CodeStrategy): CodeSlot {
  if (strategy.id !== 'ladder' && hasCode(strategy.week)) return strategy.week;
  const parts = view.days.flatMap((iso) => view.dailies[iso]?.[strategy.id]?.parts || []);
  const empty = parts.length > 0 ? '' : (strategy.today.empty || strategy.week.empty);
  return { parts, empty };
}

/** Every share code on the board, as SportyBet codes (Football.com codes ride along), for spotting new ones after Read back. */
export function codesIn(view: CodesView | null | undefined): Array<{ code: string; desk: 'sportybet' | 'footballcom'; link?: string }> {
  if (!view) return [];
  const slots: CodeSlot[] = [];
  for (const item of view.strategies || []) slots.push(item.week, item.today);
  for (const day of Object.values(view.dailies || {})) slots.push(...Object.values(day || {}));
  const out: Array<{ code: string; desk: 'sportybet' | 'footballcom'; link?: string }> = [];
  const seen = new Set<string>();
  for (const slot of slots) {
    for (const part of slot?.parts || []) {
      if (part?.code && !seen.has(part.code)) {
        seen.add(part.code);
        out.push({ code: part.code, desk: 'sportybet', link: part.link || undefined });
      }
      if (part?.football && part.footballCode && !seen.has(part.footballCode)) {
        seen.add(part.footballCode);
        out.push({ code: part.footballCode, desk: 'footballcom', link: part.footballLink || undefined });
      }
    }
  }
  for (const compilation of view.recordsCompilations?.compilations || []) {
    for (const slip of compilation.slips || []) {
      if (slip?.code && !seen.has(slip.code)) {
        seen.add(slip.code);
        out.push({ code: slip.code, desk: 'sportybet', link: slip.link || undefined });
      }
      if (slip?.football && slip.footballCode && !seen.has(slip.footballCode)) {
        seen.add(slip.footballCode);
        out.push({ code: slip.footballCode, desk: 'footballcom', link: slip.footballLink || undefined });
      }
    }
  }
  return out;
}
