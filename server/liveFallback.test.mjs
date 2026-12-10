import assert from 'node:assert/strict';
import test from 'node:test';
import { livescoreLive, reconcileAfterFallback, refreshFromLivescore } from './liveFallback.mjs';

test('Livescore states map to live, half-time and finished', () => {
  assert.deepEqual(livescoreLive("72'"), { status: 'live', minute: 72 });
  assert.deepEqual(livescoreLive("45+2'"), { status: 'live', minute: 45 });
  assert.equal(livescoreLive('HT').status, 'halftime');
  assert.equal(livescoreLive('AET').status, 'finished');
  assert.equal(livescoreLive('NS'), null);
  assert.equal(livescoreLive('Postp.'), null);
});

test('only tracked live matches are refreshed, and scores never go down', () => {
  const tracked = [
    { id: 'a', home: 'Kerala Blasters FC', away: 'Hyderabad FC', status: 'live', minute: 60, homeScore: 2, awayScore: 0 },
    { id: 'b', home: 'Idle FC', away: 'Rest FC', status: 'finished', homeScore: 0, awayScore: 0 },
  ];
  const ls = [
    { home: 'Kerala Blasters FC', away: 'Hyderabad FC', raw: { Eps: "72'", Tr1: '1', Tr2: '0', Trh1: '1', Trh2: '0' } },
    { home: 'Idle FC', away: 'Rest FC', raw: { Eps: "10'", Tr1: '0', Tr2: '0' } },
  ];
  const out = refreshFromLivescore(tracked, ls);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 'a');
  assert.equal(out[0].homeScore, 2);
  assert.equal(out[0].minute, 72);
  assert.equal(out[0].via, 'livescore');
});

test('after the fallback, a lower SportyBet score is held until it catches up', () => {
  const previous = [{ id: 'a', homeScore: 1, awayScore: 0, via: 'livescore' }];
  assert.equal(reconcileAfterFallback(previous, [{ id: 'a', homeScore: 0, awayScore: 0 }])[0].homeScore, 1);
  assert.equal(reconcileAfterFallback(previous, [{ id: 'a', homeScore: 1, awayScore: 0 }])[0].via, undefined);
  assert.equal(reconcileAfterFallback([{ id: 'a', homeScore: 3, awayScore: 0 }], [{ id: 'a', homeScore: 0, awayScore: 0 }])[0].homeScore, 0);
});
