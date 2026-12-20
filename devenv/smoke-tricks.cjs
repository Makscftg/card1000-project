const assert = require('node:assert/strict');
const { simulationPoints } = require('../game-engine/dist/simulation');
const first = { winnerId: 'a', points: 10 };
const last = { winnerId: 'b', points: 15, marriageBonusOwnerId: 'a', marriagePoints: 40 };
const logs = [{ action: 'FINISH_TRICK', data: { trick: last } }, { action: 'DEAL' }];
assert.equal(simulationPoints(Array(7).fill(first), logs, 'a'), 110);
assert.equal(simulationPoints([], logs, 'b'), 15);
