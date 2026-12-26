import assert from 'node:assert/strict';
import test from 'node:test';
import { STRATEGIES } from './bankerConfig.mjs';
import { EXTRA_STRATEGIES, NT_BEST_STRATEGY, NT_MARKET_IDS, NT_MARKET_STRATEGIES, SHIPPED_EXTRA, rulesForExtra } from './extraStrategies.mjs';
import { rebrandPublicPayload, withoutSourceBrand } from './sourceBrand.mjs';

const FAMILY_IDS = [
  'nerdytips',
  'nerdyladder',
  'nerdytreble',
  'nerdyasc',
  'nerdydesc',
  'nerdyconf',
  'nerdycombo',
  'nerdybest',
  ...NT_MARKET_IDS,
];

const DISPLAY = {
  nerdytips: 'Expert 50',
  nerdyladder: 'Expert Ladder',
  nerdytreble: 'Expert Treble',
  nerdyasc: 'Expert Ascending',
  nerdydesc: 'Expert Descending',
  nerdyconf: 'Expert Confidence',
  nerdycombo: 'Expert Combos',
  nerdybest: 'Expert Best ≤1.45',
};

test('API strategy display names are Expert and never NerdyTips', () => {
  for (const row of [...STRATEGIES, ...EXTRA_STRATEGIES, ...SHIPPED_EXTRA, ...NT_MARKET_STRATEGIES]) {
    assert.doesNotMatch(String(row.name || ''), /NerdyTips/i, row.id);
  }
  for (const [id, name] of Object.entries(DISPLAY)) {
    assert.equal(STRATEGIES.find((row) => row.id === id)?.name, name);
    assert.equal(STRATEGIES.find((row) => row.id === id)?.id, id);
  }
  assert.equal(NT_BEST_STRATEGY, 'nerdybest');
  assert.equal(NT_MARKET_STRATEGIES[0].id, 'nerdym-over15');
  assert.equal(NT_MARKET_STRATEGIES[0].name, 'Expert · Over 1.5');
  for (const id of FAMILY_IDS) {
    assert.doesNotMatch(rulesForExtra(id).join(' '), /NerdyTips/i, id);
  }
});

test('internal ids stay nerdytips-family keys while public copy is rebranded', () => {
  assert.deepEqual(
    FAMILY_IDS.filter((id) => STRATEGIES.some((row) => row.id === id)),
    FAMILY_IDS,
  );
  const payload = rebrandPublicPayload({
    id: 'nerdytips',
    strategy: 'nerdytips',
    name: 'NerdyTips 50',
    rules: ['NerdyTips Ladder books the same tips as NerdyTips 50'],
    reason: 'NerdyTips best tip “home”',
  });
  assert.equal(payload.id, 'nerdytips');
  assert.equal(payload.strategy, 'nerdytips');
  assert.equal(payload.name, 'Expert 50');
  assert.equal(payload.rules[0], 'Expert Ladder books the same tips as Expert 50');
  assert.equal(payload.reason, 'expert best tip “home”');
  assert.equal(withoutSourceBrand('NerdyTips · Over 1.5'), 'Expert · Over 1.5');
  assert.doesNotMatch(JSON.stringify(payload), /NerdyTips/);
});
