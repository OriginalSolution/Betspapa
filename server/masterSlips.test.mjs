import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMasterGroups,
  collectSourceLegs,
  familyOfMarket,
  isMasterStrategy,
  isSeriousLeague,
  marketFromLeg,
  onePerMatch,
  allMasterBoards,
} from './masterSlips.mjs';
import { MIN_SLIP_LEGS } from './packSlips.mjs';

function leg(id, market, odds, extra = {}) {
  return {
    eventId: `sr:match:${id}`,
    home: extra.home || `HomeFC${id}`,
    away: extra.away || `AwayFC${id}`,
    market,
    grade: market,
    label: extra.label || market,
    odds,
    kickMs: extra.kickMs || Date.UTC(2026, 11, 2, 15, 0),
    kickoff: extra.kickoff,
    league: extra.league || 'Premier League',
    country: extra.country || 'England',
    hpos: extra.hpos ?? 8,
    apos: extra.apos ?? 12,
    tableN: extra.tableN ?? 20,
    tableSource: extra.tableSource || 'live',
    homeId: extra.homeId || `sr:competitor:${id}`,
    awayId: extra.awayId || `sr:competitor:${1000 + Number(id)}`,
    open: true,
    ...extra,
  };
}

test('market labels resolve to the shared family ids', () => {
  assert.equal(marketFromLeg({ market: 'over25' }), 'over25');
  assert.equal(marketFromLeg({ label: 'DC 1X' }), 'dc-1x');
  assert.equal(marketFromLeg({ label: 'Home 2+' }), 'home-over15');
  assert.equal(marketFromLeg({ label: 'GG' }), 'btts');
  assert.equal(familyOfMarket('dc-x2')?.id, 'dc');
  assert.equal(familyOfMarket('home-over15')?.id, 'team2plus');
  assert.equal(isMasterStrategy('master-over25'), true);
  assert.equal(isMasterStrategy('perfect'), false);
});

test('serious leagues keep senior top flights and UEFA club comps, and drop cups, lower tiers, women and friendlies', () => {
  assert.equal(isSeriousLeague('Premier League', 'England', 'Arsenal', 'Chelsea'), true);
  assert.equal(isSeriousLeague('EFL Championship', 'England', 'Leeds', 'Leicester'), true);
  assert.equal(isSeriousLeague('UEFA Champions League', 'Europe', 'Real Madrid', 'Bayern'), true);
  assert.equal(isSeriousLeague('Europa League', '', 'Porto', 'Roma'), true);
  assert.equal(isSeriousLeague('UEFA Europa Conference League', '', 'Fiorentina', 'West Ham'), true);
  assert.equal(isSeriousLeague('LaLiga', 'Spain', 'Sevilla', 'Betis'), true);
  assert.equal(isSeriousLeague('Copa del Rey', 'Spain', 'Barcelona', 'Getafe'), false);
  assert.equal(isSeriousLeague('League One', 'England', 'Bolton', 'Barnsley'), false);
  assert.equal(isSeriousLeague('WSL', 'England', 'Chelsea Women', 'Arsenal Women'), false);
  assert.equal(isSeriousLeague('Club Friendly', 'England', 'Arsenal', 'Porto'), false);
  assert.equal(isSeriousLeague('K-League 1 2026, Championship Round', 'Korea', 'Seoul', 'Ulsan'), false);
  assert.equal(isSeriousLeague('Ghana Premier League', 'Ghana', 'Hearts', 'Kotoko'), false);
});

test('collectSourceLegs keeps only unstarted, non-master legs on the requested day', () => {
  const now = Date.UTC(2026, 11, 2, 8, 0);
  const rows = [
    {
      readOk: true, strategy: 'perfect', code: 'AAA',
      legs: [
        leg(1, 'home', 1.3, { kickMs: Date.UTC(2026, 11, 2, 10, 0) }),
        leg(2, 'home', 1.4, { kickMs: Date.UTC(2026, 11, 2, 7, 0) }),
        leg(3, 'over25', 1.5, { kickMs: Date.UTC(2026, 11, 3, 15, 0) }),
      ],
    },
    {
      readOk: true, strategy: 'master-asc', code: 'BBB',
      legs: [leg(4, 'away', 1.22, { kickMs: Date.UTC(2026, 11, 2, 11, 0) })],
    },
    {
      readOk: true, strategy: 'nowin', code: 'CCC',
      legs: [leg(1, 'home', 1.25, { kickMs: Date.UTC(2026, 11, 2, 10, 0) })],
    },
  ];
  const histories = new Map();
  for (const id of [1, 2, 3, 4]) {
    histories.set(id, [1, 2, 3, 4, 5].map((n) => ({ teamIsHome: true, ftHome: 2, ftAway: 0, uts: Math.floor(now / 1000) - n * 86400, matchId: 50 + n })));
    histories.set(1000 + id, [1, 2, 3, 4, 5].map((n) => ({ teamIsHome: true, ftHome: 2, ftAway: 0, uts: Math.floor(now / 1000) - n * 86400, matchId: 80 + n })));
  }
  const pool = collectSourceLegs(rows, { day: '2026-12-02', now, histories });
  assert.equal(pool.length, 1);
  assert.equal(pool[0].eventId, 'sr:match:1');
  assert.equal(pool[0].odds, 1.25);
});

test('market boards publish at 5 unique matches, smaller families go into special, and a match is used once per slip', () => {
  const homes = Array.from({ length: 6 }, (_, i) => leg(i + 1, 'home', 1.2 + i * 0.01));
  const overs = Array.from({ length: 5 }, (_, i) => leg(i + 10, 'over25', 1.3));
  const dcs = [leg(20, 'dc-1x', 1.22), leg(21, 'dc-x2', 1.24)];
  // Same match as a home win also has Over 2.5 — market boards keep both families, but asc keeps one.
  const clash = [leg(1, 'over25', 1.35)];
  const boards = buildMasterGroups([...homes, ...overs, ...dcs, ...clash]);
  const byId = Object.fromEntries(boards.map((row) => [row.id, row]));
    assert.ok(byId['master-home'], `missing home board, have ${Object.keys(byId)}`);
  assert.ok(byId['master-over25'], `missing over25 board, have ${Object.keys(byId)}`);
  assert.equal(byId['master-home'].parts[0].length, 6);
  assert.equal(byId['master-over25'].parts[0].length, 6);
  assert.equal(byId['master-dc'].parts.length, 0);
  assert.equal(byId['master-special'].legs.length, 2);
  assert.equal(byId['master-special'].parts.length, 0);
  const asc = byId['master-asc'].parts[0];
  const ids = new Set(asc.map((row) => row.eventId));
  assert.equal(ids.size, asc.length);
  // Match 1 appears once on ascending, at the shorter home-win price.
  const one = asc.find((row) => row.eventId === 'sr:match:1');
  assert.equal(one.market, 'home');
  const desc = byId['master-desc'].parts[0];
  const oneDesc = desc.find((row) => row.eventId === 'sr:match:1');
  assert.equal(oneDesc.market, 'over25');
});

test('special markets stay unpublished when the combined unique-match count is under 5', () => {
  const boards = buildMasterGroups([
    leg(1, 'dc-1x', 1.22),
    leg(2, 'btts', 1.3),
    leg(3, 'home-over15', 1.25),
  ]);
  const special = boards.find((row) => row.id === 'master-special');
  assert.equal(special.parts.length, 0);
  assert.match(special.empty, /minimum 5/);
});

test('serious leagues only keeps the top-flight legs', () => {
  const legs = [
    ...Array.from({ length: 5 }, (_, i) => leg(i + 1, 'home', 1.3, { league: 'LaLiga', country: 'Spain' })),
    leg(9, 'home', 1.2, { league: 'Copa del Rey', country: 'Spain', home: 'Rayo', away: 'Mallorca' }),
  ];
  const boards = buildMasterGroups(legs);
  const serious = boards.find((row) => row.id === 'master-serious');
  assert.equal(serious.parts[0].length, 5);
  assert.ok(serious.parts[0].every((row) => row.league === 'LaLiga'));
});

test('onePerMatch prefers the requested odds side', () => {
  const legs = [leg(1, 'home', 1.2), leg(1, 'over25', 1.4)];
  assert.equal(onePerMatch(legs, 'low')[0].market, 'home');
  assert.equal(onePerMatch(legs, 'high')[0].market, 'over25');
});

test('every master board is listed once', () => {
  const boards = allMasterBoards();
  assert.ok(boards.length >= 25);
  assert.equal(new Set(boards.map((row) => row.id)).size, boards.length);
  assert.ok(boards.every((row) => row.id.startsWith('master-') && row.section === 'master' && row.week === false));
});

test('ascending pack splits at 50 and never publishes a last slip under 5', () => {
  const legs = Array.from({ length: 54 }, (_, i) => leg(i + 1, 'home', 1.2 + (i % 20) * 0.01));
  const boards = buildMasterGroups(legs);
  const parts = boards.find((row) => row.id === 'master-asc').parts;
  assert.equal(parts.length, 2);
  assert.equal(parts[0].length + parts[1].length, 54);
  assert.ok(parts.every((part) => part.length >= MIN_SLIP_LEGS && part.length <= 50));
});
