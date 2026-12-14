import { describe, it, expect } from 'vitest';
import { createGameState, applyBarrelRules } from '../game-engine';

function barrelState() {
  const state = createGameState(
    'test',
    [
      { id: 'a', nickname: 'A' },
      { id: 'b', nickname: 'B' },
      { id: 'c', nickname: 'C' },
    ],
    { barrelEnabled: true, barrelAt: 880, barrelSlidesBeforeReset: 3 }
  );
  state.bidderId = 'c';
  state.phase = 'scoring' as any;
  return state;
}

const zeroPoints = () => new Map([['a', 0], ['b', 0], ['c', 0]]);

describe('barrel: simultaneous entry', () => {
  it('counts a failed simultaneous entry as a slide for both players', () => {
    const state = barrelState();
    state.players[0].score = 880;
    state.players[1].score = 880;

    applyBarrelRules(state, zeroPoints(), {});

    expect(state.players[0].isOnBarrel).toBe(false);
    expect(state.players[1].isOnBarrel).toBe(false);
    expect(state.players[0].barrelSlides).toBe(1);
    expect(state.players[1].barrelSlides).toBe(1);
    expect(state.players[0].score).toBe(760);
    expect(state.players[1].score).toBe(760);
  });

  it('resets the score after the third failed attempt', () => {
    const state = barrelState();
    for (const p of [state.players[0], state.players[1]]) {
      p.score = 880;
      p.barrelSlides = 2;
    }

    applyBarrelRules(state, zeroPoints(), {});

    expect(state.players[0].barrelSlides).toBe(0);
    expect(state.players[1].barrelSlides).toBe(0);
    expect(state.players[0].score).toBe(0);
    expect(state.players[1].score).toBe(0);
  });

  it('still lets a single player enter the barrel', () => {
    const state = barrelState();
    state.players[0].score = 880;

    applyBarrelRules(state, zeroPoints(), {});

    expect(state.players[0].isOnBarrel).toBe(true);
    expect(state.players[0].score).toBe(880);
    expect(state.players[1].isOnBarrel).toBe(false);
  });
});
