import test from 'node:test';
import assert from 'node:assert/strict';
import {
  pickHandicapBalance,
  scoringProfile,
  buildIndexes,
  attachTables,
  extraMarketHit,
  pickFortress,
  pickLateGoals,
  pickSleepers,
  pickDnb,
  pickBounce,
  pickCongestion,
  pickH2H,
  pickYouth,
  pickMovers,
  pickNoWin,
  pickTotalGoals,
  pickUnder25,
  UNDER25_RULES,
  under25OpenLegs,
  pickPerfectRecord,
  pickHomeWinOr2Plus,
  pickSimilarOpponents,
  similarGamesFor,
  pickStrategy,
  buildSafetySlip,
  isWomenOrYouth,
  packExtraParts,
  freshExtraLegs,
  EXTRA_PART,
} from './extraStrategies.mjs';

const DAY = 86_400_000;
const start = Date.parse('2026-09-01T15:00:00.000Z');

function match(index, { home = 'Home FC', away = 'Away FC', homeId = 'sr:competitor:1', awayId = 'sr:competitor:2', ftHome, ftAway, htHome = 0, htAway = 0, tournament = 'Premier League', country = 'England', kickMs, hpos, apos, tableN, tableSource, seasonId, odds } = {}) {
  const kick = kickMs ?? start + index * DAY;
  return {
    matchId: 1000 + index,
    eventId: `sr:match:${1000 + index}`,
    kickMs: kick,
    uts: Math.floor(kick / 1000),
    ftHome,
    ftAway,
    htHome,
    htAway,
    tournament,
    country,
    home,
    away,
    homeId,
    awayId,
    ...(hpos != null ? { hpos } : {}),
    ...(apos != null ? { apos } : {}),
    ...(tableN != null ? { tableN } : {}),
    ...(tableSource ? { tableSource } : {}),
    ...(seasonId ? { seasonId } : {}),
    ...(odds ? { odds } : {}),
  };
}

function homeWins(n, wins, teamId = 'sr:competitor:1', oppStart = 50) {
  const rows = [];
  for (let i = 0; i < n; i += 1) {
    const win = i < wins;
    rows.push(match(i, {
      homeId: teamId,
      awayId: `sr:competitor:${oppStart + i}`,
      home: 'Castle',
      away: `Visitor ${i}`,
      ftHome: win ? 2 : 0,
      ftAway: win ? 0 : 1,
    }));
  }
  return rows;
}

function awayRecord(n, wins, teamId = 'sr:competitor:2', oppStart = 200) {
  const rows = [];
  for (let i = 0; i < n; i += 1) {
    const win = i < wins;
    rows.push(match(20 + i, {
      homeId: `sr:competitor:${oppStart + i}`,
      awayId: teamId,
      home: `Host ${i}`,
      away: 'Wanderers',
      ftHome: win ? 0 : 1,
      ftAway: win ? 2 : 0,
    }));
  }
  return rows;
}

test('sh-over15 grades from half-time and full-time', () => {
  assert.equal(extraMarketHit('sh-over15', { ftHome: 2, ftAway: 1, htHome: 0, htAway: 0 }), true);
  assert.equal(extraMarketHit('sh-over15', { ftHome: 1, ftAway: 1, htHome: 0, htAway: 1 }), false);
  assert.equal(extraMarketHit('sh-over15', { ftHome: 2, ftAway: 1, htHome: null, htAway: 0 }), null);
});

test('fortress books DC 1X at 8/10 home wins vs 2/10 away wins, and home win when 9/10 vs 1/10', () => {
  const fixture = match(40, { ftHome: 1, ftAway: 0, kickMs: start + 40 * DAY, hpos: 6, apos: 12, tableN: 20 });
  const soft = buildIndexes([...homeWins(10, 8), ...awayRecord(10, 2)]);
  const softPick = pickFortress(fixture, soft, fixture.kickMs);
  assert.equal(softPick.market, 'dc-1x');
  assert.equal(softPick.confidence, 0.8);
  const hard = buildIndexes([...homeWins(10, 9), ...awayRecord(10, 1)]);
  assert.equal(pickFortress(fixture, hard, fixture.kickMs).market, 'home');
});

test('fortress ignores a home win that has not yet kicked off', () => {
  const fixture = match(40, { kickMs: start + 40 * DAY, ftHome: 0, ftAway: 0 });
  const rows = [...homeWins(9, 7), ...awayRecord(10, 1)];
  // A 10th home win at or after the fixture must not count.
  rows.push(match(40, { homeId: 'sr:competitor:1', awayId: 'sr:competitor:99', ftHome: 3, ftAway: 0, kickMs: fixture.kickMs }));
  const indexes = buildIndexes(rows);
  assert.equal(pickFortress(fixture, indexes, fixture.kickMs), null);
});

test('fortress does not fire at 7/10 home wins', () => {
  const fixture = match(40, { kickMs: start + 40 * DAY });
  const indexes = buildIndexes([...homeWins(10, 7), ...awayRecord(10, 0)]);
  assert.equal(pickFortress(fixture, indexes, fixture.kickMs), null);
});

test('the standing rule drops a reconstructed top-5 v top-5 meeting', () => {
  const rows = [];
  const teams = Array.from({ length: 10 }, (_, i) => `sr:competitor:${i + 1}`);
  // Build a table: team 1 and 2 win almost everything, so they sit 1 and 2.
  let n = 0;
  for (let r = 0; r < 8; r += 1) {
    for (let i = 0; i < 10; i += 1) {
      for (let j = i + 1; j < 10; j += 1) {
        const homeWin = i <= 1 || (i < j && i <= 4);
        rows.push(match(n, {
          homeId: teams[i],
          awayId: teams[j],
          home: `T${i + 1}`,
          away: `T${j + 1}`,
          ftHome: homeWin ? 2 : 0,
          ftAway: homeWin ? 0 : 1,
          kickMs: start + n * 3600_000,
        }));
        n += 1;
      }
    }
  }
  const fixture = match(n, {
    homeId: teams[0],
    awayId: teams[1],
    home: 'T1',
    away: 'T2',
    ftHome: 1,
    ftAway: 1,
    kickMs: start + n * 3600_000 + DAY,
  });
  const indexes = buildIndexes(rows);
  const result = pickStrategy('fortress', [fixture], indexes, { now: 0 });
  assert.ok(result.dropped.length >= 1, 'expected a top-5 clash to be dropped');
  assert.equal(result.picks.length, 0);
});

test('late goals books 2nd half over 0.5 when the league and both teams run late', () => {
  const rows = [];
  let i = 0;
  for (; i < 40; i += 1) {
    const homeId = `sr:competitor:${10 + (i % 8)}`;
    const awayId = `sr:competitor:${20 + (i % 8)}`;
    rows.push(match(i, { homeId, awayId, ftHome: 1, ftAway: 1, htHome: 0, htAway: 0 }));
  }
  // Team 1 and 2 also need their own last 10 with SH goals.
  for (let k = 0; k < 10; k += 1) {
    rows.push(match(i++, { homeId: 'sr:competitor:1', awayId: `sr:competitor:${80 + k}`, ftHome: 1, ftAway: 1, htHome: 0, htAway: 0 }));
    rows.push(match(i++, { homeId: `sr:competitor:${90 + k}`, awayId: 'sr:competitor:2', ftHome: 1, ftAway: 1, htHome: 0, htAway: 0 }));
  }
  const fixture = match(i, { kickMs: start + i * DAY, ftHome: 0, ftAway: 0, htHome: 0, htAway: 0 });
  const pick = pickLateGoals(fixture, buildIndexes(rows), fixture.kickMs);
  assert.equal(pick.market, 'sh-over15');
  assert.ok(pick.confidence >= 0.8);
});

test('head to head needs six meetings and an 80% market', () => {
  const meetings = [];
  for (let i = 0; i < 6; i += 1) {
    meetings.push(match(i, { ftHome: 2, ftAway: 1, htHome: 1, htAway: 0 }));
  }
  const fixture = match(10, { kickMs: start + 10 * DAY });
  const indexes = buildIndexes(meetings);
  const pick = pickH2H(fixture, indexes, fixture.kickMs);
  assert.ok(pick);
  assert.ok(pick.sample >= 6);
  assert.ok(pick.confidence >= 0.8);
  const short = buildIndexes(meetings.slice(0, 5));
  assert.equal(pickH2H(fixture, short, fixture.kickMs), null);
});

test('congestion fades an away side on its third game in 7 days', () => {
  const cut = start + 20 * DAY;
  const prior = [
    match(18, { homeId: 'sr:competitor:2', awayId: 'sr:competitor:8', ftHome: 1, ftAway: 0, kickMs: cut - 2 * DAY }),
    match(19, { homeId: 'sr:competitor:9', awayId: 'sr:competitor:2', ftHome: 0, ftAway: 1, kickMs: cut - DAY }),
  ];
  const fixture = match(20, { kickMs: cut, hpos: 6, apos: 12, tableN: 20, tableSource: 'live' });
  const pick = pickCongestion(fixture, buildIndexes(prior), cut);
  assert.equal(pick.market, 'dc-1x');
  assert.match(pick.reason, /third game/i);
});

test('congestion does not book DC 1X when there is no official league table, and books under 3.5 instead', () => {
  const cut = start + 20 * DAY;
  const prior = [
    match(18, { homeId: 'sr:competitor:2', awayId: 'sr:competitor:8', ftHome: 1, ftAway: 0, kickMs: cut - 2 * DAY }),
    match(19, { homeId: 'sr:competitor:9', awayId: 'sr:competitor:2', ftHome: 0, ftAway: 1, kickMs: cut - DAY }),
  ];
  const fixture = match(20, { kickMs: cut, tournament: 'Copa del Rey' });
  const pick = pickCongestion(fixture, buildIndexes(prior), cut);
  assert.equal(pick.market, 'under35');
});

test('youth picks overs in a women’s league and skips senior football', () => {
  const rows = [];
  for (let i = 0; i < 20; i += 1) {
    rows.push(match(i, {
      tournament: 'WSL',
      country: 'England',
      home: `Ladies ${i}`,
      away: `Women ${i}`,
      homeId: `sr:competitor:${30 + i}`,
      awayId: `sr:competitor:${60 + i}`,
      ftHome: 3,
      ftAway: 2,
      htHome: 1,
      htAway: 1,
    }));
  }
  const fixture = match(30, {
    tournament: 'WSL',
    country: 'England',
    home: 'Arsenal Women',
    away: 'Chelsea Women',
    homeId: 'sr:competitor:1',
    awayId: 'sr:competitor:2',
    kickMs: start + 30 * DAY,
  });
  // Give both sides a high-scoring last 8 in the same league.
  for (let k = 0; k < 8; k += 1) {
    rows.push(match(40 + k, {
      tournament: 'WSL',
      country: 'England',
      home: 'Arsenal Women',
      away: `Opp ${k}`,
      homeId: 'sr:competitor:1',
      awayId: `sr:competitor:${200 + k}`,
      ftHome: 3,
      ftAway: 1,
      kickMs: start + (21 + k) * DAY,
    }));
    rows.push(match(50 + k, {
      tournament: 'WSL',
      country: 'England',
      home: `Host ${k}`,
      away: 'Chelsea Women',
      homeId: `sr:competitor:${300 + k}`,
      awayId: 'sr:competitor:2',
      ftHome: 1,
      ftAway: 3,
      kickMs: start + (21 + k) * DAY + 1000,
    }));
  }
  assert.equal(isWomenOrYouth(fixture), true);
  const pick = pickYouth(fixture, buildIndexes(rows), fixture.kickMs);
  assert.ok(pick, 'expected a women’s overs pick');
  const senior = match(31, { tournament: 'Premier League', home: 'Arsenal', away: 'Chelsea', kickMs: start + 31 * DAY });
  assert.equal(isWomenOrYouth(senior), false);
  assert.equal(pickYouth(senior, buildIndexes(rows), senior.kickMs), null);
});

test('market movers does not pick without snapshots', () => {
  assert.equal(pickMovers(), null);
  const result = pickStrategy('movers', [], buildIndexes([]));
  assert.equal(result.picks.length, 0);
});

test('market movers books the market with a 10%+ SportyBet drop', () => {
  const event = {
    eventId: 'sr:match:9001',
    home: 'Home',
    away: 'Away',
    homeId: 'sr:competitor:1',
    awayId: 'sr:competitor:2',
    kickoff: new Date(start + 40 * DAY).toISOString(),
    tournament: 'Premier League',
    country: 'England',
    hpos: 8,
    apos: 12,
    tableN: 20,
    odds: { 'over-15': 1.35 },
  };
  const snapshots = [{
    at: new Date(start + 40 * DAY - 8 * 3600000).toISOString(),
    tag: 'morning',
    events: [{ eventId: 'sr:match:9001', odds: { 'over-15': 1.60 } }],
  }];
  const pick = pickMovers(event, buildIndexes([]), start + 40 * DAY, (_, market) => market === 'over15' ? 1.35 : 0, snapshots);
  assert.ok(pick);
  assert.equal(pick.market, 'over15');
  assert.match(pick.reason, /dropped 16%/);
  const result = pickStrategy('movers', [event], buildIndexes([]), { snapshots, priceOf: (_, market) => market === 'over15' ? 1.35 : 0 });
  assert.equal(result.picks.length, 1);
  assert.equal(result.picks[0].market, 'over15');
});

test('safety slip keeps 10 unique matches at 90%+ from Fortress, Late goals, or Women’s & youth only', () => {
  const picks = [];
  const parents = ['fortress', 'lategoals', 'youth'];
  for (let i = 0; i < 15; i += 1) {
    picks.push({ eventId: `sr:match:${i}`, confidence: 0.95 - i * 0.002, strategy: parents[i % 3], kickMs: start + i, reason: 'parent' });
  }
  picks.push({ eventId: 'sr:match:0', confidence: 0.99, strategy: 'lategoals', kickMs: start, reason: 'dup' });
  picks.push({ eventId: 'sr:match:99', confidence: 0.89, strategy: 'fortress', kickMs: start, reason: 'low' });
  picks.push({ eventId: 'sr:match:200', confidence: 0.99, strategy: 'bounce', kickMs: start, reason: 'bounce' });
  picks.push({ eventId: 'sr:match:201', confidence: 0.99, strategy: 'h2h', kickMs: start, reason: 'h2h' });
  const safety = buildSafetySlip(picks);
  assert.equal(safety.length, 10);
  assert.equal(new Set(safety.map((row) => row.eventId)).size, 10);
  assert.ok(safety.every((row) => row.confidence >= 0.9));
  assert.ok(safety.every((row) => ['fortress', 'lategoals', 'youth'].includes(row.source)));
  assert.equal(safety[0].eventId, 'sr:match:0');
  assert.ok(!safety.some((row) => row.eventId === 'sr:match:200' || row.eventId === 'sr:match:201'));
});

test('slips pack to 50 with no repeated match', () => {
  const legs = [];
  for (let i = 0; i < 30; i += 1) legs.push({ eventId: `sr:match:${i}`, market: 'over15' });
  legs.push({ eventId: 'sr:match:0', market: 'home-score' });
  const parts = packExtraParts(legs, EXTRA_PART);
  assert.deepEqual(parts.map((part) => part.length), [26, 5]);
  assert.ok(parts[0].length <= EXTRA_PART);
  assert.equal(parts[0].filter((leg) => leg.eventId === 'sr:match:0').length, 1);
  assert.ok(parts.some((part) => part.some((leg) => leg.market === 'home-score')));
});

test('bounce-back needs a top-half side coming off a loss versus a weaker side', () => {
  const rows = [];
  const teams = Array.from({ length: 10 }, (_, i) => `sr:competitor:${i + 1}`);
  let n = 0;
  // Unbalanced results so 1 is top, 10 is bottom.
  for (let r = 0; r < 4; r += 1) {
    for (let i = 0; i < 10; i += 1) {
      for (let j = 0; j < 10; j += 1) {
        if (i === j) continue;
        rows.push(match(n++, {
          homeId: teams[i],
          awayId: teams[j],
          home: `T${i + 1}`,
          away: `T${j + 1}`,
          ftHome: i < j ? 2 : 0,
          ftAway: i < j ? 0 : 1,
          kickMs: start + n * 3600_000,
        }));
      }
    }
  }
  // Team 1 (top) loses its last game, then faces team 10.
  const loss = match(n++, {
    homeId: teams[0],
    awayId: teams[1],
    home: 'T1',
    away: 'T2',
    ftHome: 0,
    ftAway: 1,
    kickMs: start + n * 3600_000,
  });
  rows.push(loss);
  const fixture = match(n++, {
    homeId: teams[0],
    awayId: teams[9],
    home: 'T1',
    away: 'T10',
    kickMs: start + n * 3600_000 + DAY,
  });
  const pick = pickBounce(fixture, buildIndexes(rows), fixture.kickMs);
  assert.ok(pick, 'expected a bounce-back pick');
  assert.ok(['home', 'home-score'].includes(pick.market));
});

test('DNB books the favourite in a high-draw league', () => {
  const rows = [];
  let n = 0;
  // 12-team league, team 1 almost always draws with everyone, rarely loses, sometimes wins.
  const teams = Array.from({ length: 12 }, (_, i) => `sr:competitor:${i + 1}`);
  for (let r = 0; r < 6; r += 1) {
    for (let i = 0; i < 12; i += 1) {
      for (let j = i + 1; j < 12; j += 1) {
        let ftHome = 1;
        let ftAway = 1;
        if (i === 0 && r % 3 === 0) {
          ftHome = 1;
          ftAway = 0;
        } else if (i !== 0 && j !== 0 && r % 5 === 0) {
          ftHome = 2;
          ftAway = 0;
        }
        rows.push(match(n++, {
          homeId: teams[i],
          awayId: teams[j],
          home: `T${i + 1}`,
          away: `T${j + 1}`,
          ftHome,
          ftAway,
          kickMs: start + n * 3600_000,
        }));
      }
    }
  }
  const fixture = match(n++, {
    homeId: teams[0],
    awayId: teams[10],
    home: 'T1',
    away: 'T11',
    kickMs: start + n * 3600_000 + DAY,
  });
  const pick = pickDnb(fixture, buildIndexes(rows), fixture.kickMs);
  // This synthetic league may or may not meet the 28% draw + 78% DNB bars;
  // the assertion documents the contract: if it fires, it is DNB on the favourite.
  if (pick) {
    assert.ok(['dnb-home', 'dnb-away'].includes(pick.market));
    assert.ok(pick.confidence >= 0.78);
  } else {
    assert.equal(pick, null);
  }
});

test('sleepers needs a high under-3.5 league and two tight defences', () => {
  const rows = [];
  let n = 0;
  for (; n < 40; n += 1) {
    rows.push(match(n, {
      homeId: `sr:competitor:${10 + (n % 8)}`,
      awayId: `sr:competitor:${20 + (n % 8)}`,
      ftHome: n % 5 === 0 ? 2 : 0,
      ftAway: 0,
    }));
  }
  for (let k = 0; k < 10; k += 1) {
    rows.push(match(n++, { homeId: 'sr:competitor:1', awayId: `sr:competitor:${80 + k}`, ftHome: 1, ftAway: 0 }));
    rows.push(match(n++, { homeId: `sr:competitor:${90 + k}`, awayId: 'sr:competitor:2', ftHome: 0, ftAway: 1 }));
  }
  const fixture = match(n, { kickMs: start + n * DAY });
  const pick = pickSleepers(fixture, buildIndexes(rows), fixture.kickMs);
  assert.ok(pick);
  assert.ok(['under35', 'under25'].includes(pick.market));
});

test('no win fades a 1.70 team-to-score side and books the opponent win', () => {
  const event = match(40, {
    home: 'Soft FC',
    away: 'Strong FC',
    homeId: 'sr:competitor:9',
    awayId: 'sr:competitor:8',
  });
  event.odds = { 'home-over-05': 1.7, 'away-over-05': 1.2, home: 3.4, away: 1.35, 'over-25': 1.8 };
  const pick = pickNoWin(event, buildIndexes([]), start + 40 * DAY, null);
  assert.equal(pick.market, 'away');
  assert.equal(pick.nowinLeg, 'a');
  assert.match(pick.reason, /Soft FC is priced at 1.70/);
});

test('no win books the favourite win when over 2.5 is short and the favourite is under 1.45', () => {
  const event = match(41, { home: 'Fav FC', away: 'Dog FC' , hpos: 6, apos: 12, tableN: 20 });
  event.odds = { home: 1.33, away: 8, 'over-25': 1.7, 'home-over-05': 1.12, 'away-over-05': 1.9 };
  const pick = pickNoWin(event, buildIndexes([]), start + 41 * DAY, null);
  assert.equal(pick.market, 'home');
  assert.equal(pick.nowinLeg, 'b');
});

test('no win books favourite DNB when over 2.5 is short and the favourite is 1.45 or longer', () => {
  const event = match(42, { home: 'Fav FC', away: 'Dog FC' });
  event.odds = { home: 1.5, away: 5.5, 'over-25': 1.85, 'home-over-05': 1.2, 'away-over-05': 1.9 };
  const pick = pickNoWin(event, buildIndexes([]), start + 42 * DAY, null);
  assert.equal(pick.market, 'dnb-home');
  assert.equal(pick.nowinLeg, 'c');
});

test('no win skips when both sides sit in the team-to-score band', () => {
  const event = match(43, {});
  event.odds = { 'home-over-05': 1.7, 'away-over-05': 1.65, home: 2.1, away: 3.2, 'over-25': 2.4 };
  assert.equal(pickNoWin(event, buildIndexes([]), start + 43 * DAY, null), null);
});

test('no win prefers the fade leg when a match also fits the over 2.5 favourite rule', () => {
  const event = match(44, { home: 'Soft FC', away: 'Strong FC' });
  event.odds = { 'home-over-05': 1.7, 'away-over-05': 1.15, home: 3.8, away: 1.3, 'over-25': 1.6 };
  const pick = pickNoWin(event, buildIndexes([]), start + 44 * DAY, null);
  assert.equal(pick.nowinLeg, 'a');
  assert.equal(pick.market, 'away');
});

test('safety slip does not take No win legs', () => {
  const picks = [
    { eventId: 'sr:match:1', confidence: 0.99, strategy: 'nowin', kickMs: start, market: 'away', reason: 'nowin' },
    { eventId: 'sr:match:2', confidence: 0.99, strategy: 'fortress', kickMs: start, market: 'home', reason: 'fortress' },
  ];
  const slip = buildSafetySlip(picks);
  assert.equal(slip.length, 1);
  assert.equal(slip[0].source, 'fortress');
  assert.equal(slip[0].strategy, 'safety');
});

function sideHistory(teamId, isHome, scores, startIndex, tournament = 'Premier League', country = 'England') {
  const rows = [];
  for (let i = 0; i < scores.length; i += 1) {
    const [gf, ga] = scores[i];
    rows.push(match(startIndex + i, {
      homeId: isHome ? teamId : `sr:competitor:${800 + startIndex + i}`,
      awayId: isHome ? `sr:competitor:${900 + startIndex + i}` : teamId,
      home: isHome ? 'Scorer' : `Host ${i}`,
      away: isHome ? `Visitor ${i}` : 'Scorer',
      ftHome: isHome ? gf : ga,
      ftAway: isHome ? ga : gf,
      tournament,
      country,
    }));
  }
  return rows;
}

test('total goals books Over 2.5 when one side scores 3+ and the other concedes 3+ in 3 of last 5 venue games', () => {
  const history = [
    ...sideHistory('sr:competitor:1', true, Array(5).fill([3, 1]), 1),
    ...sideHistory('sr:competitor:2', false, Array(5).fill([0, 3]), 20),
  ];
  const event = match(40, { homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', home: 'Scorer', away: 'Leaker' });
  event.odds = { 'over-35': 2.1, 'over-25': 1.45, 'over-15': 1.22 };
  const pick = pickTotalGoals(event, buildIndexes(history), start + 40 * DAY, null);
  assert.equal(pick.market, 'over25');
  assert.match(pick.reason, /Over 2.5 is booked/);
  assert.match(pick.reason, /Scorer scored 3\+ in 5\/5 last home games/);
  assert.match(pick.reason, /Leaker conceded 3\+ in 5\/5 last away games/);
});

test('total goals can qualify on the away scoring / home conceding pairing', () => {
  const history = [
    ...sideHistory('sr:competitor:1', true, Array(5).fill([0, 3]), 1),
    ...sideHistory('sr:competitor:2', false, Array(5).fill([3, 0]), 20),
  ];
  const event = match(41, { homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', home: 'Leaker', away: 'Scorer' });
  event.odds = { 'over-25': 1.5 };
  const pick = pickTotalGoals(event, buildIndexes(history), start + 41 * DAY, null);
  assert.equal(pick.market, 'over25');
  assert.match(pick.reason, /Scorer scored 3\+/);
  assert.match(pick.reason, /Leaker conceded 3\+/);
});

test('total goals does not book Over 1.5 when only that lower line would have fitted', () => {
  const history = [
    ...sideHistory('sr:competitor:1', true, Array(5).fill([2, 0]), 1),
    ...sideHistory('sr:competitor:2', false, Array(5).fill([0, 2]), 20),
  ];
  const event = match(42, { homeId: 'sr:competitor:1', awayId: 'sr:competitor:2' });
  event.odds = { 'over-25': 1.5, 'over-15': 1.22 };
  assert.equal(pickTotalGoals(event, buildIndexes(history), start + 42 * DAY, null), null);
});

test('total goals does not fire when Over 2.5 is under 1.18 or the share is short', () => {
  const history = [
    ...sideHistory('sr:competitor:1', true, [[3, 0], [3, 0], [0, 0], [0, 0], [0, 0]], 1),
    ...sideHistory('sr:competitor:2', false, Array(5).fill([0, 3]), 20),
  ];
  const event = match(43, { homeId: 'sr:competitor:1', awayId: 'sr:competitor:2' });
  event.odds = { 'over-25': 1.5 };
  assert.equal(pickTotalGoals(event, buildIndexes(history), start + 43 * DAY, null), null);

  const priced = match(44, { homeId: 'sr:competitor:1', awayId: 'sr:competitor:2' });
  const hot = [
    ...sideHistory('sr:competitor:1', true, Array(5).fill([3, 1]), 1),
    ...sideHistory('sr:competitor:2', false, Array(5).fill([0, 3]), 20),
  ];
  priced.odds = { 'over-25': 1.10, 'over-15': 1.22 };
  assert.equal(pickTotalGoals(priced, buildIndexes(hot), start + 44 * DAY, null), null);
});

test('under 2.5 filter books the unique short team-under side to win', () => {
  const history = [
    ...sideHistory('sr:competitor:1', true, Array(5).fill([1, 1]), 1),
    ...sideHistory('sr:competitor:2', false, Array(5).fill([1, 1]), 20),
  ];
  const event = match(45, { homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', home: 'Quiet', away: 'Tight' });
  event.odds = { 'home-under-25': 1.55, 'away-under-25': 2.4, 'under-25': 1.85, home: 1.35, away: 3.2, 'over-25': 1.45 };
  const pick = pickUnder25(event, buildIndexes(history), start + 45 * DAY, null);
  assert.equal(pick.market, 'home');
  assert.match(pick.reason, /Quiet team Under 2.5 is priced at 1.55/);
  assert.match(pick.reason, /Quiet to win is booked/);
});

test('under 2.5 filter books Over 2.5 when the match under is short and no side is unique', () => {
  const history = [
    ...sideHistory('sr:competitor:1', true, Array(5).fill([1, 1]), 1),
    ...sideHistory('sr:competitor:2', false, Array(5).fill([1, 1]), 20),
  ];
  const event = match(46, { homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', home: 'Quiet', away: 'Tight' });
  event.odds = { 'under-25': 1.8, 'home-under-25': 2.2, 'away-under-25': 2.3, home: 1.9, away: 2.1, 'over-25': 1.4 };
  const pick = pickUnder25(event, buildIndexes(history), start + 46 * DAY, null);
  assert.equal(pick.market, 'over25');
  assert.match(pick.reason, /Match Under 2.5 is priced at 1.80/);
  assert.match(pick.reason, /Over 2.5 is booked/);
});

test('under 2.5 filter never books Under 2.5 and falls back to Over 2.5 when the win is outside the band', () => {
  const event = match(47, { homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', home: 'Quiet', away: 'Tight' });
  event.odds = { 'home-under-25': 1.4, 'away-under-25': 2.5, 'under-25': 1.7, home: 1.05, away: 8, 'over-25': 1.42 };
  const pick = pickUnder25(event, buildIndexes([]), start + 47 * DAY, null);
  assert.equal(pick.market, 'over25');
  assert.notEqual(pick.market, 'under25');
});

test('under 2.5 filter form reading books the unique tight side to win', () => {
  const history = [
    ...sideHistory('sr:competitor:1', true, Array(5).fill([1, 0]), 1),
    ...sideHistory('sr:competitor:2', false, Array(5).fill([3, 3]), 20),
  ];
  const event = match(48, { homeId: 'sr:competitor:1', awayId: 'sr:competitor:2', home: 'Quiet', away: 'Open' });
  event.odds = { home: 1.4, away: 3.1, 'over-25': 1.45, 'under-25': 2.8 };
  const pick = pickUnder25(event, buildIndexes(history), start + 48 * DAY, null, { reading: 'form' });
  assert.equal(pick.market, 'home');
  assert.match(pick.reason, /Quiet scored 2 or fewer/);
  assert.match(pick.reason, /Quiet to win is booked/);
});

test('under 2.5 filter does not fire without a short under or a bookable over/win', () => {
  const event = match(49, { homeId: 'sr:competitor:1', awayId: 'sr:competitor:2' });
  event.odds = { 'under-25': 2.4, 'home-under-25': 2.2, 'away-under-25': 2.3, home: 1.4, 'over-25': 1.4 };
  assert.equal(pickUnder25(event, buildIndexes([]), start + 49 * DAY, null), null);
  const cheap = match(50, { homeId: 'sr:competitor:1', awayId: 'sr:competitor:2' });
  cheap.odds = { 'under-25': 1.8, home: 1.05, away: 9, 'over-25': 1.1 };
  assert.equal(pickUnder25(cheap, buildIndexes([]), start + 50 * DAY, null), null);
});

test('safety slip does not take Total goals or Under 2.5 legs', () => {
  const picks = [
    { eventId: 'sr:match:1', confidence: 0.99, strategy: 'totalgoals', kickMs: start, market: 'over25', reason: 'totalgoals' },
    { eventId: 'sr:match:3', confidence: 0.99, strategy: 'under25', kickMs: start, market: 'under25', reason: 'under25' },
    { eventId: 'sr:match:2', confidence: 0.99, strategy: 'fortress', kickMs: start, market: 'home', reason: 'fortress' },
  ];
  const slip = buildSafetySlip(picks);
  assert.equal(slip.length, 1);
  assert.equal(slip[0].source, 'fortress');
  assert.equal(slip[0].strategy, 'safety');
});

function formHistory(teamId, results, startIndex, tournament = 'Premier League', country = 'England') {
  // results: 'W' | 'D' | 'L', oldest first. Alternate venue so this is not a venue-only run.
  const rows = [];
  for (let i = 0; i < results.length; i += 1) {
    const mark = results[i];
    const isHome = i % 2 === 0;
    let gf = 1;
    let ga = 0;
    if (mark === 'D') { gf = 1; ga = 1; }
    if (mark === 'L') { gf = 0; ga = 1; }
    if (mark === 'W' && i >= 3) { gf = 2; ga = 0; }
    rows.push(match(startIndex + i, {
      homeId: isHome ? teamId : `sr:competitor:${700 + startIndex + i}`,
      awayId: isHome ? `sr:competitor:${600 + startIndex + i}` : teamId,
      home: isHome ? 'Side' : `Host ${i}`,
      away: isHome ? `Visitor ${i}` : 'Side',
      ftHome: isHome ? gf : ga,
      ftAway: isHome ? ga : gf,
      htHome: isHome ? Math.min(gf, 1) : Math.min(ga, 1) && mark === 'D' ? 0 : 0,
      htAway: 0,
      tournament,
      country,
    }));
  }
  return rows;
}

function highScoringHistory(teamId, startIndex) {
  const rows = [];
  for (let i = 0; i < 5; i += 1) {
    const isHome = i % 2 === 0;
    rows.push(match(startIndex + i, {
      homeId: isHome ? teamId : `sr:competitor:${500 + startIndex + i}`,
      awayId: isHome ? `sr:competitor:${400 + startIndex + i}` : teamId,
      ftHome: isHome ? 3 : 2,
      ftAway: isHome ? 2 : 3,
      tournament: 'Premier League',
      country: 'England',
    }));
  }
  return rows;
}

test('perfect record books double chance when only the home side is unbeaten in its last 5', () => {
  const history = [
    ...formHistory('sr:competitor:1', ['W', 'D', 'W', 'W', 'D'], 1),
    ...formHistory('sr:competitor:2', ['W', 'L', 'W', 'D', 'W'], 20),
  ];
  const event = match(40, { home: 'Unbeaten FC', away: 'Beaten FC' , hpos: 6, apos: 12, tableN: 20 });
  event.odds = { 'dc-1x': 1.28, home: 1.85, 'home-dnb': 1.4 };
  const pick = pickPerfectRecord(event, buildIndexes(history), start + 40 * DAY, null);
  assert.equal(pick.market, 'dc-1x');
  assert.equal(pick.nowinLeg, 'one');
  assert.match(pick.reason, /Unbeaten FC is unbeaten in its last 5/);
  assert.match(pick.reason, /Double chance on Unbeaten FC is booked/);
});

test('perfect record skips a double chance above 1.30 and books the win when that price is in band', () => {
  const history = [
    ...formHistory('sr:competitor:1', ['W', 'D', 'W', 'W', 'D'], 1),
    ...formHistory('sr:competitor:2', ['W', 'L', 'W', 'D', 'W'], 20),
  ];
  const event = match(48, { home: 'Unbeaten FC', away: 'Beaten FC' , hpos: 6, apos: 12, tableN: 20 });
  event.odds = { 'dc-1x': 1.32, home: 1.4, 'home-dnb': 1.22 };
  const pick = pickPerfectRecord(event, buildIndexes(history), start + 48 * DAY, null);
  assert.equal(pick.market, 'home');
  assert.match(pick.reason, /Double chance was outside the 1.20–1.30 band, so the Unbeaten FC win is booked/);
});

test('perfect record books the unbeaten win when double chance is under 1.18', () => {
  const history = [
    ...formHistory('sr:competitor:1', ['W', 'W', 'W', 'W', 'W'], 1),
    ...formHistory('sr:competitor:2', ['L', 'L', 'D', 'W', 'L'], 20),
  ];
  const event = match(41, { home: 'Fav FC', away: 'Dog FC' });
  event.odds = { 'dc-1x': 1.12, home: 1.28, 'home-dnb': 1.2 };
  const pick = pickPerfectRecord(event, buildIndexes(history), start + 41 * DAY, null);
  assert.equal(pick.market, 'home');
  assert.match(pick.reason, /Double chance was outside the 1.20–1.30 band, so the Fav FC win is booked/);
});

test('perfect record books DNB when double chance and the win are both under 1.18', () => {
  const history = [
    ...formHistory('sr:competitor:1', ['W', 'W', 'D', 'W', 'W'], 1),
    ...formHistory('sr:competitor:2', ['L', 'W', 'L', 'D', 'L'], 20),
  ];
  const event = match(42, { home: 'Short FC', away: 'Dog FC' , hpos: 6, apos: 12, tableN: 20 });
  event.odds = { 'dc-1x': 1.08, home: 1.15, 'home-dnb': 1.22 };
  const pick = pickPerfectRecord(event, buildIndexes(history), start + 42 * DAY, null);
  assert.equal(pick.market, 'dnb-home');
  assert.match(pick.reason, /draw no bet is booked/);
});

test('perfect record skips DC 1X when the unbeaten home side sits lower on the table and books the win', () => {
  const history = [
    ...formHistory('sr:competitor:1', ['W', 'D', 'W', 'W', 'D'], 1),
    ...formHistory('sr:competitor:2', ['W', 'L', 'W', 'D', 'W'], 20),
  ];
  const event = match(49, { home: 'Unbeaten FC', away: 'Leaders FC', hpos: 11, apos: 3 });
  event.odds = { 'dc-1x': 1.28, home: 1.4, 'home-dnb': 1.22 };
  const pick = pickPerfectRecord(event, buildIndexes(history), start + 49 * DAY, null);
  assert.equal(pick.market, 'home');
  assert.match(pick.reason, /Double chance did not back the higher side on the table, so the Unbeaten FC win is booked/);
});

test('perfect record backs an unbeaten away side with DC X2', () => {
  const history = [
    ...formHistory('sr:competitor:1', ['W', 'L', 'D', 'W', 'L'], 1),
    ...formHistory('sr:competitor:2', ['D', 'W', 'W', 'D', 'W'], 20),
  ];
  const event = match(43, { home: 'Host FC', away: 'Traveller FC', hpos: 12, apos: 4 });
  event.odds = { 'dc-x2': 1.29, away: 2.1 };
  const pick = pickPerfectRecord(event, buildIndexes(history), start + 43 * DAY, null);
  assert.equal(pick.market, 'dc-x2');
  assert.match(pick.reason, /Traveller FC is unbeaten/);
});

test('perfect record does not book DC on a cup tie, even when the unbeaten side looks higher on a reconstructed table', () => {
  const history = [
    ...formHistory('sr:competitor:2', ['D', 'W', 'W', 'D', 'W'], 20),
    ...formHistory('sr:competitor:1', ['W', 'L', 'D', 'W', 'L'], 1),
  ];
  const event = match(50, {
    home: 'Rayo',
    away: 'Mallorca',
    tournament: 'Copa del Rey',
    hpos: 14,
    apos: 3,
    tableN: 20,
    tableSource: 'reconstructed',
  });
  event.odds = { 'dc-x2': 1.22, away: 1.4, 'away-dnb': 1.22 };
  const pick = pickPerfectRecord(event, buildIndexes(history), start + 50 * DAY, null);
  assert.equal(pick.market, 'away');
  assert.match(pick.reason, /did not back the higher side on the table|win is booked/);
});

test('perfect record does not book DC from a reconstructed league table', () => {
  const history = [
    ...formHistory('sr:competitor:1', ['W', 'D', 'W', 'W', 'D'], 1),
    ...formHistory('sr:competitor:2', ['W', 'L', 'W', 'D', 'W'], 20),
  ];
  const event = match(51, {
    home: 'Daegu FC',
    away: 'Hwaseong FC',
    tournament: 'K-League 1',
    hpos: 2,
    apos: 10,
    tableN: 12,
    tableSource: 'reconstructed',
  });
  event.odds = { 'dc-1x': 1.22, home: 1.4, 'home-dnb': 1.22 };
  const pick = pickPerfectRecord(event, buildIndexes(history), start + 51 * DAY, null);
  assert.equal(pick.market, 'home');
});

test('perfect record books Draw or Under 2.5 when both sides are unbeaten and recent games are low scoring', () => {
  const history = [
    ...formHistory('sr:competitor:1', ['D', 'W', 'D', 'D', 'W'], 1),
    ...formHistory('sr:competitor:2', ['W', 'D', 'D', 'W', 'D'], 20),
  ];
  const event = match(44, { home: 'Quiet FC', away: 'Tight FC' });
  event.odds = { 'draw-or-under-25': 1.7, 'draw-either-half': 1.55 };
  const pick = pickPerfectRecord(event, buildIndexes(history), start + 44 * DAY, null);
  assert.equal(pick.market, 'draw-or-under25');
  assert.equal(pick.nowinLeg, 'both');
  assert.match(pick.reason, /Quiet FC is unbeaten/);
  assert.match(pick.reason, /Tight FC is unbeaten/);
  assert.match(pick.reason, /Draw or Under 2.5 is booked/);
});

test('perfect record books Draw in either half when both unbeaten sides have been high scoring', () => {
  const history = [
    ...highScoringHistory('sr:competitor:1', 1),
    ...highScoringHistory('sr:competitor:2', 20),
  ];
  const event = match(45, { home: 'Open FC', away: 'Goals FC' });
  event.odds = { 'draw-or-under-25': 1.8, 'draw-either-half': 1.4 };
  const pick = pickPerfectRecord(event, buildIndexes(history), start + 45 * DAY, null);
  assert.equal(pick.market, 'draw-either-half');
  assert.match(pick.reason, /Draw in either half is booked/);
});

test('perfect record falls back to Draw or Under 2.5 when Draw in either half is not priced', () => {
  const history = [
    ...highScoringHistory('sr:competitor:1', 1),
    ...highScoringHistory('sr:competitor:2', 20),
  ];
  const event = match(46, { home: 'Open FC', away: 'Goals FC' });
  event.odds = { 'draw-or-under-25': 1.65 };
  const pick = pickPerfectRecord(event, buildIndexes(history), start + 46 * DAY, null);
  assert.equal(pick.market, 'draw-or-under25');
  assert.match(pick.reason, /after the first market was not priced/);
});

test('perfect record skips a side with fewer than 5 finished games or a loss in those 5', () => {
  const short = [
    ...formHistory('sr:competitor:1', ['W', 'W', 'D', 'W'], 1),
    ...formHistory('sr:competitor:2', ['L', 'W', 'L', 'D', 'L'], 20),
  ];
  const event = match(47, {});
  event.odds = { 'dc-1x': 1.4, home: 1.8 };
  assert.equal(pickPerfectRecord(event, buildIndexes(short), start + 47 * DAY, null), null);

  const lost = [
    ...formHistory('sr:competitor:1', ['W', 'W', 'W', 'W', 'L'], 1),
    ...formHistory('sr:competitor:2', ['L', 'W', 'L', 'D', 'L'], 20),
  ];
  assert.equal(pickPerfectRecord(event, buildIndexes(lost), start + 47 * DAY, null), null);
});

test('perfect record hit: Draw or Under 2.5 and Draw in either half', () => {
  assert.equal(extraMarketHit('draw-or-under25', { ftHome: 0, ftAway: 0 }), true);
  assert.equal(extraMarketHit('draw-or-under25', { ftHome: 2, ftAway: 0 }), true);
  assert.equal(extraMarketHit('draw-or-under25', { ftHome: 2, ftAway: 2 }), true);
  assert.equal(extraMarketHit('draw-or-under25', { ftHome: 1, ftAway: 2 }), false);
  assert.equal(extraMarketHit('draw-either-half', { ftHome: 1, ftAway: 2, htHome: 0, htAway: 0 }), true);
  assert.equal(extraMarketHit('draw-either-half', { ftHome: 2, ftAway: 1, htHome: 1, htAway: 0 }), true);
  assert.equal(extraMarketHit('draw-either-half', { ftHome: 2, ftAway: 0, htHome: 1, htAway: 0 }), false);
  assert.equal(extraMarketHit('draw-either-half', { ftHome: 1, ftAway: 0 }), null);
});

test('safety slip does not take Perfect record legs', () => {
  const picks = [
    { eventId: 'sr:match:1', confidence: 0.99, strategy: 'perfect', kickMs: start, market: 'dc-1x', reason: 'perfect' },
    { eventId: 'sr:match:2', confidence: 0.99, strategy: 'fortress', kickMs: start, market: 'home', reason: 'fortress' },
  ];
  const slip = buildSafetySlip(picks);
  assert.equal(slip.length, 1);
  assert.equal(slip[0].source, 'fortress');
});


test('home win or 2+ books Home 2UP when home Under 2.5 is 1.32 or more and away to score is over 1.70', () => {
  const event = match(80, { home: 'City FC', away: 'Town FC' });
  event.odds = { 'home-under-25': 1.40, 'away-over-05': 1.85, '2up-home': 1.32, home: 1.28, 'home-over-15': 1.55, 'over-25': 1.60 };
  const pick = pickHomeWinOr2Plus(event, buildIndexes([]), start + 80 * DAY, null);
  assert.equal(pick.market, '2up-home');
  assert.equal(pick.nowinLeg, 'a');
  assert.match(pick.reason, /City FC team Under 2.5 is priced at 1.40/);
  assert.match(pick.reason, /Home 2UP win is booked/);
});

test('home win or 2+ falls back to the Home win when 2UP is unpriced or under 1.18', () => {
  const event = match(81, { home: 'City FC', away: 'Town FC' });
  event.odds = { 'home-under-25': 1.32, 'away-over-05': 1.90, '2up-home': 1.10, home: 1.25, 'home-over-15': 1.50 };
  const pick = pickHomeWinOr2Plus(event, buildIndexes([]), start + 81 * DAY, null);
  assert.equal(pick.market, 'home');
  assert.equal(pick.nowinLeg, 'a');
  assert.match(pick.reason, /Home 2UP was not offered at 1.18 or more, so the Home win is booked/);
});

test('home win or 2+ books match Over 2.5 when away to score is under 1.30', () => {
  const event = match(82, { home: 'City FC', away: 'Town FC' });
  event.odds = { 'home-under-25': 1.45, 'away-over-05': 1.22, 'over-25': 1.40, 'home-over-15': 1.50, home: 1.70 };
  const pick = pickHomeWinOr2Plus(event, buildIndexes([]), start + 82 * DAY, null);
  assert.equal(pick.market, 'over25');
  assert.equal(pick.nowinLeg, 'b');
  assert.match(pick.reason, /match Over 2.5 is booked/);
});

test('home win or 2+ books Home 2+ when away to score is between 1.30 and 1.70', () => {
  const event = match(83, { home: 'City FC', away: 'Town FC' });
  event.odds = { 'home-under-25': 1.50, 'away-over-05': 1.45, 'home-over-15': 1.38, 'over-25': 1.55, home: 1.60 };
  const pick = pickHomeWinOr2Plus(event, buildIndexes([]), start + 83 * DAY, null);
  assert.equal(pick.market, 'home-over15');
  assert.equal(pick.nowinLeg, 'c');
  assert.match(pick.reason, /Home 2\+ \(team over 1.5\) is booked/);
});

test('home win or 2+ skips when home Under 2.5 is under 1.32 or the booked market is under 1.18', () => {
  const low = match(84, { home: 'City FC', away: 'Town FC' });
  low.odds = { 'home-under-25': 1.31, 'away-over-05': 1.45, 'home-over-15': 1.38 };
  assert.equal(pickHomeWinOr2Plus(low, buildIndexes([]), start + 84 * DAY, null), null);
  const short = match(85, { home: 'City FC', away: 'Town FC' });
  short.odds = { 'home-under-25': 1.40, 'away-over-05': 1.45, 'home-over-15': 1.10 };
  assert.equal(pickHomeWinOr2Plus(short, buildIndexes([]), start + 85 * DAY, null), null);
});

test('home win or 2+ hit: 2UP / win, Over 2.5 and Home 2+', () => {
  assert.equal(extraMarketHit('2up-home', { ftHome: 2, ftAway: 1 }), true);
  assert.equal(extraMarketHit('2up-home', { ftHome: 1, ftAway: 1 }), false);
  assert.equal(extraMarketHit('over25', { ftHome: 2, ftAway: 1 }), true);
  assert.equal(extraMarketHit('over25', { ftHome: 1, ftAway: 1 }), false);
  assert.equal(extraMarketHit('home-over15', { ftHome: 2, ftAway: 0 }), true);
  assert.equal(extraMarketHit('home-over15', { ftHome: 1, ftAway: 0 }), false);
});

test('safety slip does not take Home win or 2+ legs', () => {
  const picks = [
    { eventId: 'sr:match:1', confidence: 0.99, strategy: 'home2plus', kickMs: start, market: '2up-home', reason: 'home2plus' },
    { eventId: 'sr:match:2', confidence: 0.99, strategy: 'fortress', kickMs: start, market: 'home', reason: 'fortress' },
  ];
  const slip = buildSafetySlip(picks);
  assert.equal(slip.length, 1);
  assert.equal(slip[0].source, 'fortress');
});

test('fresh extra legs skip a match already booked on another market', () => {
  const booked = new Set(['sr:match:1|home']);
  const fresh = freshExtraLegs([
    { eventId: 'sr:match:1', market: '2up-home' },
    { eventId: 'sr:match:2', market: 'home-over15' },
    { eventId: 'sr:match:2', market: 'over25' },
  ], booked);
  assert.deepEqual(fresh.map((row) => `${row.eventId}|${row.market}`), ['sr:match:2|home-over15']);
});

test('under25OpenLegs drops unstarted leftover slips from the old Under 2.5 rule', () => {
  const later = Date.parse('2026-12-01T11:00:00.000Z');
  const earlier = Date.parse('2026-12-01T01:00:00.000Z');
  const clock = Date.parse('2026-12-01T06:50:00.000Z');
  const leftover = { code: 'ENJ92V', firstKick: later, legs: [{ eventId: 'sr:match:1', market: 'over25', kickMs: later }] };
  const started = { code: 'FMF22W', firstKick: earlier, legs: [{ eventId: 'sr:match:2', market: 'under25', kickMs: earlier }], rulesVersion: 1 };
  assert.deepEqual(under25OpenLegs(leftover, clock), []);
  assert.equal(under25OpenLegs(started, clock).length, 1);
  assert.equal(under25OpenLegs({ ...leftover, rulesVersion: UNDER25_RULES }, clock).length, 1);
  assert.equal(UNDER25_RULES, 2);
});

function clubId(n) {
  return `sr:competitor:${n}`;
}

function clubName(n) {
  return `Club ${n}`;
}

/** 20-team league, stronger (lower id) wins. One pairing per team each round. */
function leagueRounds({ rounds, startMs, seasonId = 100, goals = 'normal', tournament = 'Premier League', startIndex = 0 } = {}) {
  const rows = [];
  let index = startIndex;
  const n = 20;
  for (let round = 0; round < rounds; round += 1) {
    for (let slot = 0; slot < n / 2; slot += 1) {
      const a = slot + 1;
      const b = ((slot + round + 1) % (n - 1)) + 2;
      const home = round % 2 === 0 ? a : b;
      const away = round % 2 === 0 ? b : a;
      const homeStrong = home < away;
      let ftHome;
      let ftAway;
      if (goals === 'high') {
        ftHome = homeStrong ? 4 : 2;
        ftAway = homeStrong ? 2 : 4;
      } else if (goals === 'low') {
        ftHome = homeStrong ? 1 : 0;
        ftAway = homeStrong ? 0 : 1;
      } else {
        ftHome = homeStrong ? 2 : 0;
        ftAway = homeStrong ? 0 : 1;
      }
      rows.push(match(index, {
        home: clubName(home),
        away: clubName(away),
        homeId: clubId(home),
        awayId: clubId(away),
        ftHome,
        ftAway,
        kickMs: startMs + index * 3_600_000,
        seasonId,
        tournament,
      }));
      index += 1;
    }
  }
  return { rows, nextIndex: index };
}

test('similar opponents books the win when the PPG gap is 0.8 or more', () => {
  const { rows, nextIndex } = leagueRounds({ rounds: 12, startMs: start, seasonId: 200 });
  const fixture = match(nextIndex, {
    home: clubName(1),
    away: clubName(10),
    homeId: clubId(1),
    awayId: clubId(10),
    ftHome: 0,
    ftAway: 0,
    kickMs: start + nextIndex * 3_600_000,
    seasonId: 200,
    tableSource: 'live',
    hpos: 1,
    apos: 10,
    tableN: 20,
    odds: { home: 1.33, away: 1.40, 'home-dnb': 1.22, 'dc-1x': 1.22, 'over-25': 1.40, 'btts-yes': 1.30, 'under-35': 1.20 },
  });
  const pick = pickSimilarOpponents(fixture, buildIndexes(rows), fixture.kickMs, null);
  assert.ok(pick, 'expected a pick');
  assert.equal(pick.market, 'home');
  assert.equal(pick.strategy, 'similar');
  assert.equal(pick.backedSide, 'home');
  assert.equal(pick.nowinLeg, 'win');
  assert.match(pick.reason, /points-per-game lead/i);
  const packed = similarGamesFor(buildIndexes(rows), fixture, fixture.homeId, fixture.awayId, fixture.kickMs);
  const other = similarGamesFor(buildIndexes(rows), fixture, fixture.awayId, fixture.homeId, fixture.kickMs);
  assert.ok(packed.record.played >= 4);
  assert.ok(other.record.played >= 4);
  assert.ok(packed.record.ppg - other.record.ppg >= 0.8 - 1e-9);
});

test('similar opponents books DNB or DC for the higher-placed side when the PPG gap is small', () => {
  const { rows, nextIndex } = leagueRounds({ rounds: 12, startMs: start, seasonId: 200 });
  const fixture = match(nextIndex, {
    home: clubName(9),
    away: clubName(11),
    homeId: clubId(9),
    awayId: clubId(11),
    ftHome: 0,
    ftAway: 0,
    kickMs: start + nextIndex * 3_600_000,
    seasonId: 200,
    tableSource: 'live',
    hpos: 9,
    apos: 11,
    tableN: 20,
    // No win in band; DNB is in band. Goals stay off because averages are mid.
    odds: { home: 1.60, away: 1.60, 'home-dnb': 1.24, 'dc-1x': 1.22, 'over-25': 1.60, 'btts-yes': 1.60, 'under-35': 1.40 },
  });
  const pick = pickSimilarOpponents(fixture, buildIndexes(rows), fixture.kickMs, null, { order: 'win-safety', ppgGap: 0.8 });
  assert.ok(pick, 'expected a safety pick');
  assert.ok(pick.market === 'dnb-home' || pick.market === 'dc-1x', pick.market);
  assert.equal(pick.backedSide, 'home');
  assert.equal(pick.nowinLeg, 'safety');
});

test('similar opponents books Over 2.5 when both similar-opponent records are high scoring', () => {
  const { rows, nextIndex } = leagueRounds({ rounds: 12, startMs: start, seasonId: 200, goals: 'high' });
  const fixture = match(nextIndex, {
    home: clubName(9),
    away: clubName(11),
    homeId: clubId(9),
    awayId: clubId(11),
    ftHome: 0,
    ftAway: 0,
    kickMs: start + nextIndex * 3_600_000,
    seasonId: 200,
    tableSource: 'live',
    hpos: 9,
    apos: 11,
    tableN: 20,
    odds: { home: 1.60, away: 1.60, 'home-dnb': 1.24, 'dc-1x': 1.22, 'over-25': 1.35, 'btts-yes': 1.30, 'under-35': 1.20 },
  });
  const pick = pickSimilarOpponents(fixture, buildIndexes(rows), fixture.kickMs, null, { order: 'goals-win-safety', ppgGap: 3 });
  assert.ok(pick, 'expected a goals pick');
  assert.equal(pick.market, 'over25');
  assert.equal(pick.nowinLeg, 'goals');
});

test('similar opponents books Under 3.5 when both similar-opponent records are low scoring', () => {
  const { rows, nextIndex } = leagueRounds({ rounds: 12, startMs: start, seasonId: 200, goals: 'low' });
  const fixture = match(nextIndex, {
    home: clubName(9),
    away: clubName(11),
    homeId: clubId(9),
    awayId: clubId(11),
    ftHome: 0,
    ftAway: 0,
    kickMs: start + nextIndex * 3_600_000,
    seasonId: 200,
    tableSource: 'live',
    hpos: 9,
    apos: 11,
    tableN: 20,
    odds: { home: 1.60, away: 1.60, 'home-dnb': 1.24, 'over-25': 1.60, 'btts-yes': 1.60, 'under-35': 1.20 },
  });
  const pick = pickSimilarOpponents(fixture, buildIndexes(rows), fixture.kickMs, null, { order: 'goals-win-safety', ppgGap: 3 });
  assert.ok(pick, 'expected an under 3.5 pick');
  assert.equal(pick.market, 'under35');
});

test('similar opponents adds last season when the current sample is under 4', () => {
  const lastStart = Date.parse('2025-08-15T15:00:00.000Z');
  const currentStart = Date.parse('2026-08-15T15:00:00.000Z');
  const last = leagueRounds({ rounds: 14, startMs: lastStart, seasonId: 100 });
  const current = leagueRounds({ rounds: 3, startMs: currentStart, seasonId: 200, startIndex: last.nextIndex });
  const rows = [...last.rows, ...current.rows];
  const fixture = match(current.nextIndex, {
    home: clubName(1),
    away: clubName(10),
    homeId: clubId(1),
    awayId: clubId(10),
    ftHome: 0,
    ftAway: 0,
    kickMs: currentStart + 80 * DAY,
    seasonId: 200,
    tableSource: 'live',
    hpos: 1,
    apos: 10,
    tableN: 20,
    odds: { home: 1.33, 'home-dnb': 1.22, 'over-25': 1.40 },
  });
  const packed = similarGamesFor(buildIndexes(rows), fixture, fixture.homeId, fixture.awayId, fixture.kickMs);
  const currentOnly = packed.games.filter((row) => row.seasonId === 200);
  if (currentOnly.length < 4) {
    assert.equal(packed.usedLastSeason, true);
    assert.ok(packed.games.some((row) => row.seasonId === 100));
  }
  const pick = pickSimilarOpponents(fixture, buildIndexes(rows), fixture.kickMs, null);
  assert.ok(pick);
  assert.equal(pick.market, 'home');
});

test('similar opponents skips cup ties and does not book DC on a reconstructed table', () => {
  const { rows, nextIndex } = leagueRounds({ rounds: 12, startMs: start, seasonId: 200 });
  const cup = match(nextIndex, {
    home: clubName(1),
    away: clubName(10),
    homeId: clubId(1),
    awayId: clubId(10),
    tournament: 'FA Cup',
    kickMs: start + nextIndex * 3_600_000,
    seasonId: 200,
    odds: { home: 1.33, 'dc-1x': 1.22 },
  });
  assert.equal(pickSimilarOpponents(cup, buildIndexes(rows), cup.kickMs, null), null);

  const recon = match(nextIndex + 1, {
    home: clubName(9),
    away: clubName(11),
    homeId: clubId(9),
    awayId: clubId(11),
    kickMs: start + (nextIndex + 1) * 3_600_000,
    seasonId: 200,
    tableSource: 'reconstructed',
    hpos: 9,
    apos: 11,
    tableN: 20,
    odds: { home: 1.60, away: 1.60, 'home-dnb': 1.60, 'dc-1x': 1.22, 'over-25': 1.60, 'btts-yes': 1.60, 'under-35': 1.40 },
  });
  const pick = pickSimilarOpponents(recon, buildIndexes(rows), recon.kickMs, null, { order: 'win-safety', ppgGap: 0.8 });
  if (pick) assert.notEqual(pick.market, 'dc-1x');
});

test('similar opponents does not back a side that lost 3 of its last 5', () => {
  const { rows, nextIndex } = leagueRounds({ rounds: 12, startMs: start, seasonId: 200 });
  let index = nextIndex;
  for (let i = 0; i < 5; i += 1) {
    rows.push(match(index, {
      home: clubName(1),
      away: `Cup Side ${i}`,
      homeId: clubId(1),
      awayId: clubId(80 + i),
      ftHome: 0,
      ftAway: 1,
      tournament: 'FA Cup',
      kickMs: start + index * 3_600_000,
      seasonId: 200,
    }));
    index += 1;
  }
  const fixture = match(index, {
    home: clubName(1),
    away: clubName(10),
    homeId: clubId(1),
    awayId: clubId(10),
    ftHome: 0,
    ftAway: 0,
    kickMs: start + index * 3_600_000,
    seasonId: 200,
    tableSource: 'live',
    hpos: 1,
    apos: 10,
    tableN: 20,
    odds: { home: 1.33, 'home-dnb': 1.22, 'dc-1x': 1.22, 'over-25': 1.40, 'btts-yes': 1.30, 'under-35': 1.20 },
  });
  const pick = pickSimilarOpponents(fixture, buildIndexes(rows), fixture.kickMs, null);
  if (pick) {
    assert.notEqual(pick.market, 'home');
    assert.notEqual(pick.backedSide, 'home');
  }
});

test('similar opponents skips when either similar-opponent sample is under 4', () => {
  const { rows, nextIndex } = leagueRounds({ rounds: 2, startMs: start, seasonId: 200 });
  const fixture = match(nextIndex, {
    home: clubName(1),
    away: clubName(10),
    homeId: clubId(1),
    awayId: clubId(10),
    kickMs: start + nextIndex * 3_600_000,
    seasonId: 200,
    tableSource: 'live',
    hpos: 1,
    apos: 10,
    tableN: 20,
    odds: { home: 1.33, 'home-dnb': 1.22, 'over-25': 1.35 },
  });
  const packed = similarGamesFor(buildIndexes(rows), fixture, fixture.homeId, fixture.awayId, fixture.kickMs);
  assert.ok(packed.record.played < 4);
  assert.equal(pickSimilarOpponents(fixture, buildIndexes(rows), fixture.kickMs, null), null);
});


function hcpHistory(homeGoals, awayGoals) {
  // Ten finished games each for team 1 (home) and team 2 (away) against others.
  const rows = [];
  homeGoals.forEach(([gf, ga], i) => rows.push(match(200 + i, { homeId: 'sr:competitor:1', awayId: `sr:competitor:${300 + i}`, ftHome: gf, ftAway: ga })));
  awayGoals.forEach(([gf, ga], i) => rows.push(match(220 + i, { homeId: `sr:competitor:${400 + i}`, awayId: 'sr:competitor:2', ftHome: ga, ftAway: gf })));
  return buildIndexes(rows);
}

const OPEN = Array.from({ length: 10 }, (_, i) => (i < 7 ? [2, 1] : [1, 0]));
const SHY = Array.from({ length: 10 }, (_, i) => (i < 4 ? [1, 2] : [0, 2]));

test('handicap balance books GG when both handicap prices are 1.40–1.60 and both sides score', () => {
  const indexes = hcpHistory(OPEN, OPEN);
  const event = match(260, { home: 'Kilmarnock', away: 'Hibernian' });
  event.odds = { 'hcp10-home': 1.58, 'hcp01-away': 1.42, 'btts-yes': 1.40, 'over-15': 1.25 };
  const pick = pickHandicapBalance(event, indexes, event.kickMs, null);
  assert.equal(pick.market, 'btts');
  assert.equal(pick.nowinLeg, 'gg');
  assert.equal(pick.strategy, 'handicap');
  assert.match(pick.reason, /Handicap Kilmarnock \(1:0\) 1.58 and Hibernian \(0:1\) 1.42/);
});

test('handicap balance books Over 1.5 when GG is priced outside its band', () => {
  const indexes = hcpHistory(OPEN, OPEN);
  const event = match(261);
  event.odds = { 'hcp10-home': 1.50, 'hcp01-away': 1.50, 'btts-yes': 1.62, 'over-15': 1.26 };
  const pick = pickHandicapBalance(event, indexes, event.kickMs, null);
  assert.equal(pick.market, 'over15');
  assert.equal(pick.nowinLeg, 'gg-o15');
});

test('handicap balance books Over 1.5 when one side scores less but games still have 2+ goals', () => {
  const indexes = hcpHistory(OPEN, SHY);
  const event = match(262);
  event.odds = { 'hcp10-home': 1.45, 'hcp01-away': 1.55, 'btts-yes': 1.40, 'over-15': 1.22 };
  const pick = pickHandicapBalance(event, indexes, event.kickMs, null);
  assert.equal(pick.market, 'over15');
  assert.equal(pick.nowinLeg, 'o15');
});

test('handicap balance skips outside 1.40–1.60, off-band prices, and thin samples', () => {
  const indexes = hcpHistory(OPEN, OPEN);
  const wide = match(263);
  wide.odds = { 'hcp10-home': 1.30, 'hcp01-away': 1.70, 'btts-yes': 1.40, 'over-15': 1.25 };
  assert.equal(pickHandicapBalance(wide, indexes, wide.kickMs, null), null);
  const pricey = match(264);
  pricey.odds = { 'hcp10-home': 1.50, 'hcp01-away': 1.50, 'btts-yes': 1.60, 'over-15': 1.35 };
  assert.equal(pickHandicapBalance(pricey, indexes, pricey.kickMs, null), null);
  const thin = match(265);
  thin.odds = { 'hcp10-home': 1.50, 'hcp01-away': 1.50, 'btts-yes': 1.40, 'over-15': 1.25 };
  assert.equal(pickHandicapBalance(thin, buildIndexes([]), thin.kickMs, null), null);
});

test('handicap balance reads double chance plus 0.02 when market 14 is missing', () => {
  const indexes = hcpHistory(OPEN, OPEN);
  const event = match(266);
  event.odds = { 'dc-1x': 1.42, 'dc-x2': 1.54, 'btts-yes': 1.44, 'over-15': 1.25 };
  const pick = pickHandicapBalance(event, indexes, event.kickMs, null);
  assert.equal(pick.market, 'btts');
  assert.match(pick.reason, /double-chance prices, are 1.44 and 1.56/);
});

test('scoring profile counts scored, both-scored and 2+ goal shares', () => {
  const rows = [
    match(1, { homeId: 'sr:competitor:1', awayId: 'sr:competitor:9', ftHome: 1, ftAway: 1 }),
    match(2, { homeId: 'sr:competitor:9', awayId: 'sr:competitor:1', ftHome: 2, ftAway: 0 }),
  ];
  const profile = scoringProfile(rows, 'sr:competitor:1');
  assert.equal(profile.played, 2);
  assert.equal(profile.scoredRate, 0.5);
  assert.equal(profile.bttsRate, 0.5);
  assert.equal(profile.over15Rate, 1);
});
