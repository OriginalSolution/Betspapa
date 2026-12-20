import { MARKETS } from '../data/board';
import { marketLabel, type EngineLeg, type EngineState, type FormMark } from './engineSlips';
import { publishableOdds } from './oddsFloor';
import { isExcludedCountryMatch } from './excludedCountry.mjs';
import { isSimulatedFixture } from './simulated';
import type { Match } from '../types';

export type PickSort = 'confidence' | 'odds' | 'kickoff';

export type PickChip = {
  id: string;
  eventId: string;
  market: string;
  label: string;
  short: string;
  odds: number;
  /** 0–1 hit rate from the engine sample or occurrence. Never 1/odds. */
  rate: number | null;
  /** Engine percent, such as 80. */
  occurrence: number | null;
  /** Engine sample, such as 8/10. */
  sample: string | null;
  teamId: string;
  teamName: string;
  opponentId: string;
  opponentName: string;
  /** Real last-five form from the engine. Null when the history was not sent. */
  form: FormMark[] | null;
  /** True when the engine's opponent-side check passed. */
  opponentHeld: boolean;
  /** True when this price is allowed only because both sides are 10/10. */
  exception: boolean;
  /** Both teams' records support the pick. The 80% list keeps it even under 80%. */
  teamsAgree: boolean;
  homeSample: string | null;
  awaySample: string | null;
  leagueRisk: 'penalise' | null;
  reasons: string[];
};

export type MatchPickCard = {
  eventId: string;
  home: string;
  away: string;
  homeId: string;
  awayId: string;
  homeCrest?: string | null;
  awayCrest?: string | null;
  league: string;
  competitionId: string;
  kickoff: string;
  chips: PickChip[];
  confidence: number;
  lowOdds: number;
};

const SAMPLE = /^(\d+)\s*\/\s*(\d+)$/;

export function chipLabel(market: string): { label: string; short: string } {
  const found = MARKETS.find((item) => item.id === market);
  if (found) return { label: found.label, short: found.short };
  return { label: marketLabel(market), short: marketLabel(market) };
}

function sampleRate(sample: string | null): number | null {
  if (!sample) return null;
  const match = SAMPLE.exec(sample.trim());
  if (!match) return null;
  const hits = Number(match[1]);
  const played = Number(match[2]);
  if (played <= 0) return null;
  return hits / played;
}

/** Real hit rate from the engine. A lower graded rate wins over a hotter sample. A missing sample is not replaced with 1/odds. */
export function hitRate(occurrence: number | null, sample: string | null, graded?: number | null): number | null {
  const fromSample = sampleRate(sample);
  const fromGrade = graded == null || !Number.isFinite(graded) ? null : graded > 1 ? graded / 100 : graded;
  if (fromGrade != null && fromGrade > 0 && fromGrade <= 1 && (fromSample == null || fromGrade + 1e-9 < fromSample)) return fromGrade;
  if (fromSample != null) return fromSample;
  if (occurrence == null || !Number.isFinite(occurrence)) return null;
  if (occurrence > 1) return occurrence / 100;
  return occurrence;
}

function splitFixture(match: string): [string, string] {
  const parts = match.split(/\s+vs\s+/i);
  if (parts.length >= 2) return [parts[0].trim(), parts.slice(1).join(' vs ').trim()];
  return [match.trim(), ''];
}

/** Home-backed markets list the home side. Away-backed markets list the away side. */
export function backedSide(market: string): 'home' | 'away' | 'either' {
  if (market === 'away' || market.startsWith('away') || market === 'dnb-away' || market === 'fh-away' || market === 'dc-x2') return 'away';
  if (market === 'home' || market.startsWith('home') || market === 'dnb-home' || market === 'fh-home' || market === 'dc-1x') return 'home';
  return 'either';
}

function legChips(legs: EngineLeg[], board: Map<string, Match>): PickChip[] {
  const chips: PickChip[] = [];
  const seen = new Set<string>();
  for (const leg of legs) {
    if (leg.market === 'dc-12' || leg.market === 'dc12') continue;
    if (!publishableOdds(leg.odds)) continue;
    const rate = hitRate(leg.occurrence, leg.sample, leg.rate);
    if (rate != null && rate + 1e-12 < 0.8) continue;
    const id = `${leg.eventId}:${leg.market}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const names = splitFixture(leg.match);
    const match = board.get(leg.eventId);
    const side = backedSide(leg.market);
    const home = match?.home.shortName || names[0];
    const away = match?.away.shortName || names[1];
    const team = side === 'away' ? away : home;
    const opponent = side === 'away' ? home : away;
    const nameset = chipLabel(leg.market);
    chips.push({
      id,
      eventId: leg.eventId,
      market: leg.market,
      label: nameset.label,
      short: nameset.short,
      odds: leg.odds,
      rate,
      occurrence: leg.occurrence,
      sample: leg.sample,
      teamId: side === 'away' ? match?.away.id || slug(away) : match?.home.id || slug(home),
      teamName: team,
      opponentId: side === 'away' ? match?.home.id || slug(home) : match?.away.id || slug(away),
      opponentName: opponent,
      form: leg.form?.length ? leg.form : null,
      opponentHeld: leg.opponentHeld === true,
      exception: leg.exception === true,
      teamsAgree: leg.teamsAgree === true,
      homeSample: leg.homeSample || null,
      awaySample: leg.awaySample || null,
      leagueRisk: leg.leagueRisk === 'penalise' ? 'penalise' : null,
      reasons: Array.isArray(leg.reasons) ? leg.reasons.slice(0, 8) : [],
    });
  }
  return chips;
}

function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'team';
}

export function cardsFromEngine(state: EngineState | null, matches: Match[], sort: PickSort = 'confidence'): MatchPickCard[] {
  const board = new Map(matches.map((match) => [match.id, match]));
  const byEvent = new Map<string, EngineLeg[]>();
  for (const trend of state?.trends || []) {
    for (const leg of trend.legs) {
      const rows = byEvent.get(leg.eventId) || [];
      rows.push(leg);
      byEvent.set(leg.eventId, rows);
    }
  }
  const cards: MatchPickCard[] = [];
  for (const [eventId, legs] of byEvent) {
    const chips = legChips(legs, board);
    if (!chips.length) continue;
    const match = board.get(eventId);
    const [homeName, awayName] = splitFixture(legs[0]?.match || '');
    const kickoff = match?.utcDate || legs[0]?.kickoff || '';
    cards.push({
      eventId,
      home: match?.home.shortName || homeName,
      away: match?.away.shortName || awayName,
      homeId: match?.home.id || legs[0]?.homeId || slug(homeName),
      awayId: match?.away.id || legs[0]?.awayId || slug(awayName),
      homeCrest: legs[0]?.homeCrest || match?.home.crest || null,
      awayCrest: legs[0]?.awayCrest || match?.away.crest || null,
      league: match?.competition.name || 'Fixture',
      competitionId: match?.competition.id || '',
      kickoff,
      chips: sortChips(chips, sort),
      confidence: chips.reduce((best, chip) => Math.max(best, chip.rate ?? 0), 0),
      lowOdds: chips.reduce((best, chip) => Math.min(best, chip.odds), chips[0].odds),
    });
  }
  return sortCards(cards, sort);
}

function sortChips(chips: PickChip[], sort: PickSort): PickChip[] {
  const copy = [...chips];
  if (sort === 'odds') return copy.sort((a, b) => a.odds - b.odds || a.label.localeCompare(b.label));
  if (sort === 'kickoff') return copy.sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0) || a.odds - b.odds);
  return copy.sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0) || a.odds - b.odds || a.label.localeCompare(b.label));
}

function sortCards(cards: MatchPickCard[], sort: PickSort): MatchPickCard[] {
  const copy = [...cards];
  if (sort === 'odds') return copy.sort((a, b) => a.lowOdds - b.lowOdds || a.kickoff.localeCompare(b.kickoff));
  if (sort === 'kickoff') return copy.sort((a, b) => a.kickoff.localeCompare(b.kickoff) || b.confidence - a.confidence);
  return copy.sort((a, b) => b.confidence - a.confidence || a.kickoff.localeCompare(b.kickoff));
}

export type PickTip = {
  chip: PickChip;
  home: string;
  away: string;
  homeId: string;
  awayId: string;
  homeCrest?: string | null;
  awayCrest?: string | null;
  league: string;
  competitionId: string;
  kickoff: string;
};

const FILTER_LABEL: Record<string, string> = {
  home: 'FT1',
  draw: 'FTX',
  away: 'FT2',
  'dnb-home': 'DNB1',
  'dnb-away': 'DNB2',
  over05: 'O0.5',
  over15: 'O1.5',
  over25: 'O2.5',
  over35: 'O3.5',
  under15: 'U1.5',
  under25: 'U2.5',
  'draw-or-under25': 'Draw or U2.5',
  'draw-either-half': 'Draw either half',
  '2up-home': 'H 2UP',
  '2up-away': 'A 2UP',
  '1up-home': 'H 1UP',
  '1up-away': 'A 1UP',
  'dc1up-1x': '1X 1UP',
  'dc1up-x2': 'X2 1UP',
  under35: 'U3.5',
  btts: 'BTTS',
  'btts-no': 'BTTS no',
  'dc-1x': 'DC1X',
  'dc-12': 'DC12',
  'dc-x2': 'DCX2',
  'home-over15': 'H O1.5',
  'away-over15': 'A O1.5',
  'home-under15': 'H U1.5',
  'away-under15': 'A U1.5',
  'home-score': 'H score',
  'away-score': 'A score',
  'home-clean': 'H clean',
  'away-clean': 'A clean',
  'fh-home': 'FH1',
  'fh-draw': 'FHX',
  'fh-away': 'FH2',
  'fh-over05': 'FH O0.5',
  'fh-over15': 'FH O1.5',
};

const FILTER_ORDER = ['over15', 'home', 'dnb-home', 'over25', 'btts-no', 'away', 'btts', 'dnb-away', 'over05', 'over35', 'under25', 'dc-1x', 'dc-12', 'dc-x2', 'home-score', 'away-score'];

export function marketFilterLabel(market: string): string {
  return FILTER_LABEL[market] || chipLabel(market).short;
}

function realFixture(card: MatchPickCard, match: Match | undefined): boolean {
  if (match?.feed === 'demo') return false;
  if (isExcludedCountryMatch({
    country: match?.competition.area,
    tournament: match?.competition.name || card.league,
    code: match?.competition.code,
    home: card.home,
    away: card.away,
  })) return false;
  return !isSimulatedFixture({
    country: match?.competition.area,
    tournament: match?.competition.name || card.league,
    home: card.home,
    away: card.away,
  });
}

/** One row per 80%+ tip, highest confidence first. Prices under 1.20 never appear. */
export function tipsFromEngine(state: EngineState | null, matches: Match[]): PickTip[] {
  const board = new Map(matches.map((match) => [match.id, match]));
  const tips: PickTip[] = [];
  for (const card of cardsFromEngine(state, matches, 'confidence')) {
    const match = board.get(card.eventId);
    if (!realFixture(card, match)) continue;
    for (const chip of card.chips) {
      if (!publishableOdds(chip.odds) || chip.rate == null || chip.rate + 1e-12 < 0.8) continue;
      tips.push({
        chip,
        home: card.home,
        away: card.away,
        homeId: card.homeId,
        awayId: card.awayId,
        homeCrest: card.homeCrest || null,
        awayCrest: card.awayCrest || null,
        league: card.league,
        competitionId: card.competitionId,
        kickoff: card.kickoff,
      });
    }
  }
  return tips.sort(
    (a, b) =>
      (b.chip.rate ?? 0) - (a.chip.rate ?? 0) ||
      a.kickoff.localeCompare(b.kickoff) ||
      b.chip.odds - a.chip.odds ||
      a.chip.market.localeCompare(b.chip.market),
  );
}

export function marketFilters(tips: PickTip[]): Array<{ id: string; label: string; count: number }> {
  const counts = new Map<string, number>();
  for (const tip of tips) counts.set(tip.chip.market, (counts.get(tip.chip.market) || 0) + 1);
  return [...counts.entries()]
    .map(([id, count]) => ({ id, label: marketFilterLabel(id), count }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      const ai = FILTER_ORDER.indexOf(a.id);
      const bi = FILTER_ORDER.indexOf(b.id);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi) || a.label.localeCompare(b.label);
    });
}

export function combinedOdds(chips: PickChip[]): number | null {
  if (!chips.length) return null;
  const product = chips.reduce((total, chip) => total * chip.odds, 1);
  if (!Number.isFinite(product) || product < 1.2) return null;
  return Math.round(product * 100) / 100;
}

export function rateLabel(chip: PickChip): string {
  if (chip.sample && chip.rate != null) {
    const fromSample = hitRate(null, chip.sample);
    if (fromSample != null && chip.rate + 1e-9 < fromSample) return `${Math.round(chip.rate * 100)}%`;
  }
  if (chip.sample) return chip.sample;
  if (chip.occurrence != null && Number.isFinite(chip.occurrence)) {
    const percent = chip.occurrence > 1 ? chip.occurrence : chip.occurrence * 100;
    return `${Math.round(percent)}%`;
  }
  return '';
}

/** Short name for the inline Today chip, such as "Over 1.5" or "DC 12". */
export function trendMarketName(market: string): string {
  if (market.startsWith('dc-')) return `DC ${market.slice(3).toUpperCase()}`;
  return marketLabel(market).replace(/ goals$/, '').replace(/^Full-time /, '').replace(/^First-half /, 'FH ');
}

export function trendChipText(chip: PickChip): string {
  const rate = rateLabel(chip);
  return [trendMarketName(chip.market), rate, chip.odds.toFixed(2)].filter(Boolean).join(' · ');
}

/**
 * The single best 80%+ engine trend for one match.
 * Needs a real sample such as 8/10 and a price of at least 1.20.
 * Returns null when the engine has nothing that qualifies.
 */
export function bestTrendChip(state: EngineState | null, match: Match): PickChip | null {
  const card = cardsFromEngine(state, [match], 'confidence').find((item) => item.eventId === match.id);
  const chips = (card?.chips || []).filter(
    (chip) => publishableOdds(chip.odds) && Boolean(chip.sample && SAMPLE.test(chip.sample.trim())) && (chip.rate ?? 0) + 1e-12 >= 0.8,
  );
  if (!chips.length) return null;
  return [...chips].sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0) || b.odds - a.odds || a.market.localeCompare(b.market))[0];
}
