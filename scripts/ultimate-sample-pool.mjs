#!/usr/bin/env node
/**
 * Sample Ultimate pool in the format Ra Strategies writes (/workspace/ultimate/pool-YYYY-MM-DD.json).
 * Marked meta.test = true, so the server only dry-runs it (never stored, never booked).
 * Usage: node scripts/ultimate-sample-pool.mjs [YYYY-MM-DD] [legs] > sample.json
 * Event ids are fake (sr:match:990000NN) so nothing can be booked from it by accident.
 */
export function samplePool(date = new Date(Date.now() + 86400000).toISOString().slice(0, 10), good = 34) {
  const ko = (i) => `${date}T${String(12 + (i % 9)).padStart(2, '0')}:${i % 2 ? '30' : '00'}:00Z`;
  const base = (i, extra = {}) => ({
    event_id: `sr:match:${99000000 + i}`,
    home: `Homeside ${i} FC`,
    away: `Awayside ${i} FC`,
    homeId: `sr:competitor:${1000 + i}`,
    awayId: `sr:competitor:${2000 + i}`,
    league: `Test League ${1 + (i % 6)}`,
    country: 'Testland',
    hpos: 4,
    apos: 12,
    tableN: 18,
    tableSource: 'live',
    ko_utc: ko(i),
    market_id: '18',
    specifier: 'total=1.5',
    outcome_id: '12',
    label: 'Over 1.5',
    odds: Math.round((1.2 + (i % 6) * 0.02) * 100) / 100,
    evidence_a: `home side 2+ goals in ${8 + (i % 3)} of last 10`,
    evidence_b: `away side 2+ goals in ${7 + (i % 4)} of last 10`,
    h2h: `${3 + (i % 3)} of last 5 H2H had 2+ goals`,
    comparables: true,
    league_typical_price: 1.3,
    high_risk: false,
    high_risk_reason: '',
    rank_score: Math.round((100 - i) * 10) / 10,
    ...extra,
  });
  const legs = [];
  for (let i = 1; i <= good; i += 1) {
    if (i % 7 === 0) legs.push(base(i, { market_id: '19', specifier: 'total=0.5', outcome_id: '12', label: 'Home over 0.5' }));
    else if (i % 11 === 0) legs.push(base(i, { market_id: '60100', specifier: '', outcome_id: '1', label: 'Home 2UP', home_odds: 1.35, away_odds: 7.5, odds: 1.33 }));
    else if (i % 5 === 0) legs.push(base(i, { high_risk: true, high_risk_reason: 'thin sample: only 6 league comparables' }));
    else legs.push(base(i));
  }
  // Legs the v1 rules must drop.
  let n = 900;
  const bad = (extra) => legs.push(base((n += 1), extra));
  bad({ market_id: '1', specifier: '', outcome_id: '3', label: 'Away win' });
  bad({ market_id: '18', specifier: 'total=2.5', outcome_id: '13', label: 'Under 2.5' });
  bad({ market_id: '29', specifier: '', outcome_id: '76', label: 'NG' });
  bad({ market_id: '10', specifier: '', outcome_id: '9', label: 'DC 1X' });
  bad({ market_id: '16', specifier: 'hcp=0', outcome_id: '1714', label: 'AH 0 home' });
  bad({ market_id: '60180', specifier: '', outcome_id: '1', label: 'Market 60180' });
  bad({ comparables: false, label: 'Over 1.5 (no comparables)' });
  bad({ home: 'Homeside U21', label: 'Over 1.5 (youth side)' });
  bad({ league: 'Cymru North', label: 'Over 1.5 (amateur)' });
  bad({ market_id: '60100', specifier: '', outcome_id: '1', label: 'Home 2UP (away favourite)', home_odds: 3.9, away_odds: 1.9 });
  bad({ ko_utc: '2026-01-01T12:00:00Z', label: 'Over 1.5 (kicked off)' });
  bad({ odds: 1.62, label: 'Over 1.5 (price 1.62)' });
  legs.push({ ...legs[0], label: 'Over 1.5 (duplicate match)' });
  const qualified = legs.length;
  return {
    meta: { date, fixture_count: 212, busy: false, qualified_count: qualified, short: good < 30, test: true, source: 'Betspapa sample (not from Ra)' },
    legs,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const day = process.argv[2];
  const good = Number(process.argv[3]) || 34;
  process.stdout.write(`${JSON.stringify(samplePool(day || undefined, good), null, 2)}\n`);
}
