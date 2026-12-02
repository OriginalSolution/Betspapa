import assert from 'node:assert/strict';
import test from 'node:test';
import { attachTableSides, clearTableSideCache } from './tableSides.mjs';

function json(body) {
  return {
    ok: true,
    json: async () => body,
  };
}

function tableOf(rows) {
  return { doc: [{ data: { tables: [{ name: 'Overall', tablerows: rows }] } }] };
}

test('attachTableSides sets both places and the table size from the season table', async () => {
  clearTableSideCache();
  const rows = Array.from({ length: 18 }, (_, index) => ({
    pos: index + 1,
    team: { uid: index + 1, name: `Club ${index + 1}` },
  }));
  const fetchImpl = async (url) => {
    if (String(url).includes('match_info/555')) {
      return json({ doc: [{ data: { match: { _seasonid: 99, teams: { home: { uid: 2 }, away: { uid: 16 } } } } }] });
    }
    if (String(url).includes('stats_season_tables/99')) return json(tableOf(rows));
    return { ok: false, json: async () => null };
  };
  const events = [{ eventId: 'sr:match:555', home: 'Home', away: 'Away' }];
  await attachTableSides(events, fetchImpl);
  assert.equal(events[0].hpos, 2);
  assert.equal(events[0].apos, 16);
  assert.equal(events[0].tableN, 18);
  assert.equal(events[0].tableSource, 'live');
});

test('a miss leaves the positions blank so the standing rule can keep the pick', async () => {
  clearTableSideCache();
  const fetchImpl = async () => ({ ok: false, json: async () => null });
  const events = [{ eventId: 'sr:match:1', home: 'Home', away: 'Away' }];
  await attachTableSides(events, fetchImpl);
  assert.equal(events[0].hpos, undefined);
  assert.equal(events[0].apos, undefined);
  assert.equal(events[0].tableN, undefined);
});
