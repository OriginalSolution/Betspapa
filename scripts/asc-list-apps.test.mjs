import assert from 'node:assert/strict';
import test from 'node:test';
import { formatSummary, main, summarizeApps } from './asc-list-apps.mjs';

test('the summary names apps and says whether Betspapa exists', () => {
  const summary = summarizeApps([
    { attributes: { name: 'TraffiAlert GH', bundleId: 'gh.traffialert.app', sku: 'traffialert' } },
  ]);
  const text = formatSummary(summary);
  assert.equal(summary.betspapa, null);
  assert.match(text, /betspapa record: no/);
  assert.match(text, /TraffiAlert GH \| gh\.traffialert\.app \| traffialert/);
  const found = summarizeApps([{ name: 'Betspapa', bundleId: 'com.betspapa.scores', sku: 'betspapa-ios' }]);
  assert.equal(found.betspapa.bundleId, 'com.betspapa.scores');
  assert.match(formatSummary(found), /betspapa record: yes \(com\.betspapa\.scores\)/);
});

test('a missing key does not call Apple', async () => {
  let called = false;
  const code = await main({}, async () => {
    called = true;
    return { ok: true, json: async () => ({ data: [] }) };
  });
  assert.equal(code, 2);
  assert.equal(called, false);
});
