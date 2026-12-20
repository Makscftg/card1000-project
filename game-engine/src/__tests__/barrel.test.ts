import { describe, it, expect } from 'vitest';
import { createGameState, applyBarrelRules } from '../game-engine';
import { chooseBid } from '../strategy';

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

describe('bidding: dark bid at score <= -120', () => {
  const makeState = (hand: any[]) => {
    const state = createGameState('dark', [
      { id: 'a', nickname: 'A' },
      { id: 'b', nickname: 'B' },
      { id: 'c', nickname: 'C' },
    ]);
    state.phase = 'bidding' as any;
    state.bid = 0;
    state.players[0].score = -200;
    state.players[0].hand = hand;
    return state;
  };

  it('bids 100 with a strong hand instead of passing forever', () => {
    const hand = [
      { suit: 'hearts', rank: 'A', value: 11 },
      { suit: 'diamonds', rank: 'A', value: 11 },
      { suit: 'clubs', rank: 'A', value: 11 },
      { suit: 'spades', rank: 'A', value: 11 },
      { suit: 'hearts', rank: '10', value: 10 },
      { suit: 'diamonds', rank: '10', value: 10 },
      { suit: 'clubs', rank: '10', value: 10 },
      { suit: 'spades', rank: '10', value: 10 },
    ];
    const state = makeState(hand);
    expect(chooseBid(state, state.players[0])).toBe(100);
  });

  it('passes with a weak hand', () => {
    const hand = [
      { suit: 'hearts', rank: '9', value: 0 },
      { suit: 'diamonds', rank: '9', value: 0 },
      { suit: 'clubs', rank: '9', value: 0 },
      { suit: 'spades', rank: 'J', value: 2 },
      { suit: 'hearts', rank: 'J', value: 2 },
      { suit: 'diamonds', rank: 'J', value: 2 },
      { suit: 'clubs', rank: 'Q', value: 3 },
    ];
    const state = makeState(hand);
    expect(chooseBid(state, state.players[0])).toBeNull();
  });
});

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
