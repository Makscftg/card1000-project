/**
 * Monte-Carlo оценка ставки: сколько очков реально можно собрать этой рукой.
 *
 * Прикуп неизвестен — он тоже входит в случайную выборку (мы его забираем).
 * Для каждой ставки разыгрываем раунд эвристикой и считаем долю удачных.
 */
import { Card, GameState, PlayerState } from './types';
import { getValidCards } from './trick';
import { playCard, clearReplayEvents } from './game-engine';
import { unseenCards, buildSimState, CardPolicy } from './simulation';

export interface BidSimOptions {
  samples?: number;
  policy: CardPolicy;
  rng?: () => number;
}

let bidSeed = 0x2545f491 >>> 0;
function bidRandom(): number {
  bidSeed ^= bidSeed << 13;
  bidSeed ^= bidSeed >>> 17;
  bidSeed ^= bidSeed << 5;
  return (bidSeed >>> 0) / 4294967296;
}

function shuffle<T>(list: T[], rng: () => number): T[] {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Разыгрываем раунд так, будто мы выиграли торг за `bid`:
 * берём случайный прикуп, сносим две слабые карты, играем эвристикой.
 * Возвращает собранные очки (только карты, без бонусов брака).
 */
function playAsBidder(
  state: GameState,
  me: PlayerState,
  bid: number,
  discard: (hand: Card[]) => Card[],
  policy: CardPolicy,
  rng: () => number,
  sample: number
): number {
  const pool = shuffle(unseenCards(state, me.id), rng);
  const talon = pool.slice(0, 3);
  const rest = pool.slice(3);

  // Соперникам — по 7 карт.
  const opponents = state.players.filter((p) => p.id !== me.id);
  const sampled: Record<string, Card[]> = {};
  let offset = 0;
  for (const opp of opponents) {
    sampled[opp.id] = rest.slice(offset, offset + 7).map((c) => ({ ...c }));
    offset += 7;
  }

  // Берём прикуп, выбираем снос и раздаём эти две карты соперникам —
  // как в реальном движке (иначе в прокрутке не хватает карт на 8 взяток).
  let fullHand = [...me.hand.map((c) => ({ ...c })), ...talon.map((c) => ({ ...c }))];
  const toDiscard = discard(fullHand);
  fullHand = fullHand.filter(
    (c) => !toDiscard.some((d) => d.rank === c.rank && d.suit === c.suit)
  );
  const hand = fullHand;
  toDiscard.forEach((card, i) => {
    const opp = opponents[i % opponents.length];
    if (opp) sampled[opp.id].push({ ...card });
  });

  const base: GameState = {
    ...state,
    id: `bid_sim_${sample}`,
    phase: 'trick_playing' as any,
    players: state.players.map((p) =>
      p.id === me.id
        ? { ...p, hand: hand.map((c) => ({ ...c })), tricksWon: 0, marriagePoints: 0, marriageSuit: undefined, aceMarriagePoints: 0, aceMarriageAwarded: false }
        : { ...p, hand: (sampled[p.id] ?? []).map((c) => ({ ...c })), tricksWon: 0, marriagePoints: 0, marriageSuit: undefined, aceMarriagePoints: 0, aceMarriageAwarded: false }
    ),
    bid,
    bidderId: me.id,
    trumpSuit: null,
    tricks: [],
    currentTrick: [],
    talon: [],
    logs: [],
    currentPlayerIndex: state.players.findIndex((p) => p.id === me.id),
  };

  let current = base;
  let guard = 0;
  let myPoints = 0;
  while (current.phase === 'trick_playing' && guard++ < 40) {
    const player = current.players[current.currentPlayerIndex];
    const card = policy(current, player);
    if (!card) break;
    const before = current.tricks.length;
    current = playCard(current, player.id, card);
    if (current.tricks.length > before) {
      const trick = current.tricks[current.tricks.length - 1];
      if (trick.winnerId === me.id) myPoints += trick.points;
    }
  }
  clearReplayEvents(current.id);
  return myPoints;
}

/**
 * Доля раундов, в которых ставка `bid` выполняется.
 */
export function estimateBidMakeChance(
  state: GameState,
  me: PlayerState,
  bid: number,
  discard: (hand: Card[]) => Card[],
  options: BidSimOptions
): number {
  const samples = Math.max(1, options.samples ?? 24);
  const rng = options.rng ?? bidRandom;
  const realRandom = Math.random;
  const realLog = console.log;
  console.log = () => {};
  let made = 0;
  try {
    // Synchronous rollouts: isolate the engine’s automatic next-round shuffle.
    let seed = 1;
    Math.random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    for (let i = 0; i < samples; i++) {
      const points = playAsBidder(state, me, bid, discard, options.policy, rng, i);
      if (points >= bid) made++;
    }
  } finally {
    Math.random = realRandom;
    console.log = realLog;
  }
  return made / samples;
}
