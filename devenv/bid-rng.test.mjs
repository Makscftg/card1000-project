import assert from 'node:assert/strict';
import { createGameState, startGame } from '../game-engine/dist/game-engine.js';
import { estimateBidMakeChance } from '../game-engine/dist/bid-simulation.js';
import { chooseDiscard, heuristicCard } from '../game-engine/dist/strategy.js';

function seeded(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}
function run(simulate) {
  const original = Math.random;
  const rng = seeded(1);
  let calls = 0;
  const deal = () => startGame(createGameState('test', ['a','b','c'].map(id => ({ id, nickname: id })), {}));
  try {
    Math.random = () => { calls++; return rng(); };
    const state = deal();
    calls = 0;
    const chance = simulate && estimateBidMakeChance(state, state.players[0], 100,
      hand => chooseDiscard(hand, null, 2), { samples: 24, policy: heuristicCard, rng: seeded(1) });
    assert.equal(calls, 0);
    return { chance, hands: deal().players.map(p => p.hand) };
  } finally { Math.random = original; }
}
const result = run(true);
assert.deepEqual(result, run(true));
assert.deepEqual(result.hands, run(false).hands);
