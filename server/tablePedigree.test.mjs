import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createBanker } from './banker.mjs';
import { rulesFor, STRATEGIES } from './bankerConfig.mjs';
import { filterCodesLegs } from './codesFilters.mjs';
import { EXTRA_STRATEGIES, SHIPPED_EXTRA, buildIndexes, extraPriceOf, pickStrategy } from './extraStrategies.mjs';
import { priceAllowed } from './oddsRange.mjs';
import {
  PEDIGREE_REFRESH_BATCH,
  TABLE_PEDIGREE_CODE,
  TABLE_PEDIGREE_ID,
  TABLE_PEDIGREE_NAME,
  pedigreeAbove,
  pedigreeInBand,
  pedigreeRefreshIds,
  stampPedigreePositions,
  tablePedigreeDecision,
} from './tablePedigree.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.parse('2026-12-17T10:00:00.000Z');
const KICK = '2026-12-17T18:00:00.000Z';

function event(over = {}) {
  return {
    eventId: 'sr:match:42',
    home: 'CO Medenine',
    away: 'Stade Gabesien',
    homeId: 'sr:competitor:1',
    awayId: 'sr:competitor:2',
    tournament: 'Ligue 2',
    country: 'Tunisia',
    kickoff: KICK,
    kickMs: Date.parse(KICK),
    status: 'ok',
    tableSource: 'live',
    tableN: 18,
    gpH: 8,
    gpA: 8,
    hpos: 3,
    apos: 15,
    hposS: 2,
    aposS: 9,
    odds: { home: 1.25, away: 4.2, 'dc-1x': 1.14, 'dc-x2': 2.1, 'dc-12': 1.22, 'dnb-home': 1.22, 'dnb-away': 1.24 },
    ...over,
    odds: { home: 1.25, away: 4.2, 'dc-1x': 1.14, 'dc-x2': 2.1, 'dc-12': 1.22, 'dnb-home': 1.22, 'dnb-away': 1.24, ...(over.odds || {}) },
  };
}

const price = (row) => (market) => Number(row.odds?.[market]);

function reason(row) {
  return tablePedigreeDecision(row, price(row));
}

test('S54 Table Pedigree is registered for booking, rules, and the client', () => {
  for (const list of [EXTRA_STRATEGIES, SHIPPED_EXTRA, STRATEGIES]) {
    const row = list.find((item) => item.id === TABLE_PEDIGREE_ID);
    assert.ok(row, 'missing from a strategy list');
    assert.equal(row.code, TABLE_PEDIGREE_CODE);
    assert.equal(row.name, TABLE_PEDIGREE_NAME);
    assert.equal(row.week, false);
  }
  const codes = STRATEGIES.map((row) => row.code).filter((code) => /^S\d+$/.test(code)).map((code) => Number(code.slice(1)));
  assert.ok(Math.max(...codes) >= 54);
  assert.equal(STRATEGIES.find((row) => row.id === 'oneup').code, 'S53');
  assert.equal(new Set(STRATEGIES.map((row) => row.code)).size, STRATEGIES.length);
  const text = rulesFor(TABLE_PEDIGREE_ID).join(' ');
  assert.match(text, /bottom-3 versus bottom-3|bottom-3 v bottom-3/);
  assert.match(text, /1\.20–1\.30/);
  assert.match(text, /Draw no bet is not used/);
  assert.match(text, /Double chance 12 is never booked/);
  assert.match(text, /Away win and away draw no bet are never booked/);
  assert.match(text, /home-only/);
  const app = readFileSync(join(root, 'src/App.tsx'), 'utf8');
  const settings = readFileSync(join(root, 'src/pages/SettingsPage.tsx'), 'utf8');
  assert.match(app, /tablepedigree: 'Table Pedigree'/);
  assert.match(settings, /id: 'tablepedigree', label: 'Table Pedigree'/);
});

test('entry filters: verified table, size, games played, gap, split, women, youth and cups', () => {
  assert.equal(reason(event()).ok, true);
  assert.match(reason(event({ status: 'early' })).reason, /no verified league table/);
  assert.match(reason(event({ status: 'unverified' })).reason, /no verified league table/);
  assert.match(reason(event({ status: 'no-table' })).reason, /no verified league table/);
  assert.match(reason(event({ tableN: 7 })).reason, /fewer than 8/);
  assert.match(reason(event({ gpH: 4 })).reason, /fewer than 5 league games/);
  assert.match(reason(event({ gpA: 4 })).reason, /fewer than 5 league games/);
  assert.match(reason(event({ hpos: 6, apos: 10, hposS: 4, aposS: 8 })).reason, /under 5 places/);
  assert.match(reason(event({ hposS: 9, aposS: 2 })).reason, /home table does not confirm/);
  assert.match(reason(event({ hposS: 4, aposS: 4 })).reason, /home table does not confirm/);
  assert.match(reason(event({ hpos: 1, apos: 4, hposS: 1, aposS: 3, tableN: 20 })).reason, /top-5 v top-5/);
  assert.match(reason(event({ hpos: 18, apos: 20, hposS: 16, aposS: 18, tableN: 20 })).reason, /bottom-3 v bottom-3/);
  assert.match(reason(event({ tournament: 'FA Cup' })).reason, /cup/);
  assert.match(reason(event({ tournament: 'WSL', home: 'Arsenal', away: 'Chelsea' })).reason, /women|youth|reserve/);
  assert.match(reason(event({ home: 'Arsenal U21', away: 'Chelsea U21' })).reason, /women|youth|reserve/);
  assert.match(reason(event({ home: 'Barcelona B', away: 'Real Madrid' })).reason, /women|youth|reserve/);
});

test('home routing stays inside 1.20–1.30 and never falls through to DNB or DC 12', () => {
  const win = reason(event({ odds: { home: 1.2 } }));
  assert.equal(win.market, 'home');
  assert.equal(win.odds, 1.2);
  assert.equal(reason(event({ odds: { home: 1.3 } })).market, 'home');
  assert.equal(reason(event({ odds: { home: 1.3 + 1e-10 } })).market, 'home');
  const dc = reason(event({ odds: { home: 1.3 + 1e-6, 'dc-1x': 1.25, 'dnb-home': 1.22, 'dc-12': 1.21 } }));
  assert.equal(dc.market, 'dc-1x');
  assert.equal(dc.odds, 1.25);
  assert.equal(reason(event({ odds: { home: 1.42, 'dc-1x': 1.3 } })).market, 'dc-1x');
  const short = reason(event({ odds: { home: 1.19, 'dc-1x': 1.22, 'dnb-home': 1.22 } }));
  assert.equal(short.ok, false);
  assert.match(short.reason, /outside 1\.20–1\.30/);
  const wide = reason(event({ odds: { home: 1.45, 'dc-1x': 1.31, 'dnb-home': 1.25, 'dc-12': 1.2 } }));
  assert.equal(wide.ok, false);
  assert.notEqual(wide.market, 'dnb-home');
  assert.notEqual(wide.market, 'dc-12');
  assert.equal(pedigreeInBand(1.2), true);
  assert.equal(pedigreeInBand(1.3), true);
  assert.equal(pedigreeInBand(1.199), false);
  assert.equal(pedigreeAbove(1.3), false);
  assert.equal(pedigreeAbove(1.3 + 1e-6), true);
});

test('away routing is DC X2 only for a top-3 side or a bottom-3 home side', () => {
  const top = reason(event({
    hpos: 16, apos: 2, hposS: 10, aposS: 1,
    odds: { away: 1.22, 'dc-x2': 1.28, 'dnb-away': 1.21, 'dc-12': 1.2 },
  }));
  assert.equal(top.market, 'dc-x2');
  assert.equal(top.odds, 1.28);
  assert.match(top.reason, /overall 16 v 2/);
  assert.match(top.reason, /home table 10/);
  assert.match(top.reason, /away table 1/);
  assert.match(top.reason, /14 places/);
  const bottom = reason(event({
    hpos: 16, apos: 3, hposS: 14, aposS: 2, tableN: 18,
    odds: { away: 1.2, 'dc-x2': 1.2, 'dnb-away': 1.25 },
  }));
  assert.equal(bottom.market, 'dc-x2');
  const edge = reason(event({
    hpos: 15, apos: 3, hposS: 9, aposS: 2,
    odds: { away: 1.22, 'dc-x2': 1.3 },
  }));
  assert.equal(edge.market, 'dc-x2');
  const mid = reason(event({
    hpos: 14, apos: 8, hposS: 12, aposS: 6, tableN: 20,
    odds: { away: 1.22, 'dc-x2': 1.24, 'dnb-away': 1.22 },
  }));
  assert.equal(mid.ok, false);
  assert.match(mid.reason, /not top 3|mid-table clash|pedigree|bottom team/);
  assert.notEqual(mid.market, 'away');
  const noX2 = reason(event({
    hpos: 16, apos: 1, hposS: 11, aposS: 2,
    odds: { away: 1.25, 'dc-x2': 1.31, 'dnb-away': 1.22 },
  }));
  assert.equal(noX2.ok, false);
  assert.match(noX2.reason, /DC X2/);
  const split = reason(event({
    hpos: 15, apos: 2, hposS: 3, aposS: 8,
    odds: { away: 1.22, 'dc-x2': 1.22 },
  }));
  assert.match(split.reason, /away table does not confirm/);
});

test('pickStrategy books the higher side and records the ranks on the leg', () => {
  const home = event();
  const picked = pickStrategy(TABLE_PEDIGREE_ID, [home], buildIndexes([]), { now: NOW, requireOdds: true, priceOf: extraPriceOf });
  assert.equal(picked.picks.length, 1);
  assert.equal(picked.picks[0].market, 'home');
  assert.equal(picked.picks[0].odds, 1.25);
  assert.equal(picked.picks[0].hpos, 3);
  assert.equal(picked.picks[0].apos, 15);
  assert.equal(picked.picks[0].hposS, 2);
  assert.equal(picked.picks[0].aposS, 9);
  assert.equal(picked.picks[0].gap, 12);
  assert.equal(picked.picks[0].tableSource, 'live');
  assert.match(picked.picks[0].reason, /overall 3 v 15/);
  const gap = event({ eventId: 'sr:match:43', hpos: 6, apos: 10, hposS: 4, aposS: 8 });
  const skipped = pickStrategy(TABLE_PEDIGREE_ID, [gap], buildIndexes([]), { now: NOW, requireOdds: true, priceOf: extraPriceOf });
  assert.equal(skipped.picks.length, 0);
  assert.match(skipped.skipped[0].reason, /under 5 places/);
  const women = event({ eventId: 'sr:match:44', tournament: 'WSL', home: 'Arsenal Women', away: 'Chelsea' });
  const out = pickStrategy(TABLE_PEDIGREE_ID, [women], buildIndexes([]), { now: NOW, requireOdds: true, priceOf: extraPriceOf });
  assert.equal(out.picks.length, 0);
  assert.match(out.skipped[0].reason, /women|youth|reserve/);
  const clash = event({ eventId: 'sr:match:45', hpos: 2, apos: 4, hposS: 1, aposS: 3, tableN: 20 });
  const dropped = pickStrategy(TABLE_PEDIGREE_ID, [clash], buildIndexes([]), { now: NOW, requireOdds: true, priceOf: extraPriceOf });
  assert.equal(dropped.picks.length, 0);
});

test('published odds bands keep Table Pedigree home, DC 1X and DC X2 at 1.20–1.30', () => {
  for (const market of ['home', 'dc-1x', 'dc-x2']) {
    assert.equal(priceAllowed(market, 1.2), true, market);
    assert.equal(priceAllowed(market, 1.3), true, market);
  }
  const home = event({ odds: { home: 1.3 } });
  const dc = event({ eventId: 'sr:match:7', odds: { home: 1.4, 'dc-1x': 1.2 } });
  const away = event({
    eventId: 'sr:match:8', hpos: 16, apos: 3, hposS: 14, aposS: 2, odds: { 'dc-x2': 1.3 },
  });
  const legs = [home, dc, away].map((row) => {
    const decision = reason(row);
    assert.equal(decision.ok, true, decision.reason);
    return { ...row, market: decision.market, grade: decision.market, odds: decision.odds, reason: decision.reason };
  });
  const histories = new Map();
  for (const leg of legs) {
    for (const id of [leg.homeId, leg.awayId]) {
      const uid = Number(String(id || '').replace(/\D/g, ''));
      if (!uid) continue;
      histories.set(uid, [1, 2, 3, 4, 5].map((n) => ({ teamIsHome: true, ftHome: 2, ftAway: 0, uts: Math.floor(NOW / 1000) - n * 86400, matchId: uid * 10 + n })));
    }
  }
  const filtered = filterCodesLegs(legs, { catalogue: legs, histories, now: NOW });
  assert.equal(filtered.oddsDropped.length, 0);
  assert.equal(filtered.standingDropped.length, 0);
  assert.deepEqual(filtered.legs.map((leg) => leg.market), ['home', 'dc-1x', 'dc-x2']);
});

test('refresh ids stay inside a small batch and skip fresh, women, cup and kicked-off rows', () => {
  const kick = Date.parse(KICK);
  const fresh = { status: 'ok', fetchedAt: new Date(NOW - 60_000).toISOString(), kickMs: kick };
  const events = [
    event({ eventId: 'sr:match:1' }),
    event({ eventId: 'sr:match:2' }),
    event({ eventId: 'sr:match:3', tournament: 'WSL', home: 'Arsenal Women' }),
    event({ eventId: 'sr:match:4', tournament: 'FA Cup' }),
    event({ eventId: 'sr:match:5', kickMs: NOW - 1000, kickoff: new Date(NOW - 1000).toISOString() }),
    ...Array.from({ length: 20 }, (_, index) => event({ eventId: `sr:match:${100 + index}` })),
  ];
  const cached = new Map([
    ['sr:match:1', fresh],
    ['sr:match:2', { status: 'error', fetchedAt: new Date(NOW - 60_000).toISOString(), kickMs: kick }],
  ]);
  const ids = pedigreeRefreshIds(events, cached, NOW);
  assert.equal(ids.includes('sr:match:1'), false);
  assert.equal(ids.includes('sr:match:2'), false);
  assert.equal(ids.includes('sr:match:3'), false);
  assert.equal(ids.includes('sr:match:4'), false);
  assert.equal(ids.includes('sr:match:5'), false);
  assert.equal(ids.length, PEDIGREE_REFRESH_BATCH);
  assert.equal(ids[0], 'sr:match:100');
  const oldError = pedigreeRefreshIds([event({ eventId: 'sr:match:2' })], new Map([
    ['sr:match:2', { status: 'error', fetchedAt: new Date(NOW - 20 * 60_000).toISOString(), kickMs: kick }],
  ]), NOW);
  assert.deepEqual(oldError, ['sr:match:2']);
  const board = [event()];
  const stamped = stampPedigreePositions(board, new Map([['sr:match:42', {
    status: 'ok', hpos: 4, apos: 11, hposS: 3, aposS: 8, gpH: 6, gpA: 7, tableN: 16,
  }]]));
  assert.equal(board[0].hpos, 3);
  assert.equal(stamped[0].hpos, 4);
  assert.equal(stamped[0].tableSource, 'live');
  assert.equal(stamped[0].tableN, 16);
  const kept = stampPedigreePositions(board, new Map([['sr:match:42', { status: 'early', hpos: 1 }]]));
  assert.equal(kept[0], board[0]);
});

test('ensureExtraStrategies books Table Pedigree from the cached match-day table', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pedigree-'));
  const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'];
  const specs = [
    { id: 1, hpos: 3, apos: 15, hposS: 2, aposS: 12, odds: { home: 1.2 } },
    { id: 2, hpos: 4, apos: 16, hposS: 3, aposS: 13, odds: { home: 1.25 } },
    { id: 3, hpos: 5, apos: 16, hposS: 3, aposS: 12, odds: { home: 1.3 } },
    { id: 4, hpos: 6, apos: 15, hposS: 2, aposS: 9, odds: { home: 1.42, 'dc-1x': 1.22, 'dnb-home': 1.21 } },
    { id: 5, hpos: 16, apos: 2, hposS: 13, aposS: 1, odds: { away: 1.22, 'dc-x2': 1.27, 'dnb-away': 1.21, 'dc-12': 1.2 } },
    { id: 6, hpos: 3, apos: 12, hposS: 2, aposS: 9, odds: { home: 1.24 }, tournament: 'WSL', home: 'Arsenal Women', away: 'Chelsea Women' },
  ];
  const fixtures = specs.map((spec) => event({
    eventId: `sr:match:${spec.id}`,
    home: spec.home || names[spec.id - 1],
    away: spec.away || `Visit ${names[spec.id - 1]}`,
    homeId: `sr:competitor:${spec.id}`,
    awayId: `sr:competitor:${100 + spec.id}`,
    tournament: spec.tournament || 'Ligue 2',
    hpos: spec.hpos,
    apos: spec.apos,
    hposS: spec.hposS,
    aposS: spec.aposS,
    odds: spec.odds,
  }));
  mkdirSync(join(dir, 'learn'), { recursive: true });
  const lines = fixtures.map((row) => JSON.stringify({
    eventId: row.eventId,
    status: 'ok',
    fetchedAt: new Date(NOW - 30 * 60_000).toISOString(),
    kickMs: row.kickMs,
    hpos: row.hpos,
    apos: row.apos,
    hposS: row.hposS,
    aposS: row.aposS,
    gpH: row.gpH,
    gpA: row.gpA,
    tableN: row.tableN,
    goalSplit: { avgGp: 0, gpm: 0, home: { venue: 0 }, away: { venue: 0 } },
  }));
  writeFileSync(join(dir, 'learn', 'nt-table-positions.jsonl'), `${lines.join('\n')}\n`);
  const booked = [];
  const engine = createBanker({
    dir,
    now: () => NOW,
    book: true,
    request: async () => ({}),
    extraBoard: async () => fixtures,
    statsHistory: async () => [],
    bookAgree: async (group) => {
      booked.push(group);
      return [{ code: `TP${booked.length}CODE`, football: false, footballCode: '', legs: group }];
    },
  });
  await engine.ensureExtraStrategies('2026-12-17');
  const card = engine.view().strategies.find((row) => row.id === TABLE_PEDIGREE_ID);
  assert.ok(card);
  assert.equal(card.code, TABLE_PEDIGREE_CODE);
  const legs = (card.today?.parts || []).flatMap((part) => part.legs || []);
  assert.equal(legs.length, 5);
  assert.deepEqual(legs.map((leg) => leg.market).sort(), ['dc-1x', 'dc-x2', 'home', 'home', 'home']);
  assert.equal(legs.some((leg) => leg.eventId === 'sr:match:6'), false);
  assert.equal(legs.some((leg) => ['away', 'dnb-home', 'dnb-away', 'dc-12'].includes(leg.market)), false);
  assert.ok(legs.every((leg) => /overall \d+ v \d+/.test(leg.reason) && /home table/.test(leg.reason) && /places/.test(leg.reason)));
  const away = legs.find((leg) => leg.market === 'dc-x2');
  assert.equal(away.hposS, 13);
  assert.equal(away.aposS, 1);
  assert.equal(away.gap, 14);
});
