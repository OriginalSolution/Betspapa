import assert from 'node:assert/strict';
import test from 'node:test';
import { sideFromRows, stampAgreement } from './matchInsight.mjs';

const row = (scored, conceded, htScored, htConceded) => ({
  scored, conceded,
  first: { scored: htScored, conceded: htConceded },
  second: { scored: scored - htScored, conceded: conceded - htConceded },
});

test('Last 10 built from saved past fixtures has the half-time lines the match page shows', () => {
  const home = sideFromRows([row(2, 0, 1, 0), row(1, 1, 0, 1), row(0, 1, 0, 0), row(3, 2, 2, 1)], 'Home FC');
  const away = sideFromRows([row(1, 0, 1, 0), row(0, 0, 0, 0), row(2, 2, 1, 1)], 'Away FC');
  const last10 = stampAgreement(home, away);
  const labels = (last10.home.markets || []).map((m) => m.label);
  assert.ok(labels.length >= 15, `rows ${labels.length}`);
  assert.ok(labels.some((l) => l.includes('1st half')));
  assert.ok(labels.includes('Scored in both halves'));
  assert.ok(labels.includes('Double chance 1X') && labels.includes('Draw no bet'));
});
