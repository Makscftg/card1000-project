/**
 * Monte-Carlo симуляция розыгрыша для стратегии.
 *
 * Идея: не зная карт соперников, раздаём их случайно (из невиданных карт),
 * доигрываем раунд простой эвристикой и смотрим, сколько очков получим
 * с каждым из возможных ходов. Выбираем ход с лучшим средним результатом.
 *
 * Никакие данные о реальных руках соперников не используются:
 * невиданные карты = полная колода минус моя рука и сыгранные карты.
 */
import { Trick, Card, GameState, PlayerState, Suit } from './types';
import { playCard, clearReplayEvents } from './game-engine';

export type CardPolicy = (state: GameState, player: PlayerState) => Card | null;

/** Действие перед ходом (например, объявление брака). Возвращает новое состояние. */
export type BeforeCardHook = (state: GameState, player: PlayerState) => GameState;

/** Пустой хук по умолчанию. */
export const NO_BEFORE_CARD: BeforeCardHook = (state) => state;

export interface SimOptions {
  rollouts?: number;
  policy: CardPolicy;
  rng?: () => number;
  /** Насколько учитывать очки соперников (0 — только свои). */
  opponentWeight?: number;
  /** Бонус за выполненный заказ / штраф за провал (для заказчика). */
  bidBonus?: number;
  /** Действие перед ходом (объявление брака). */
  beforeCard?: BeforeCardHook;
}

let simCounter = 0;

// Отдельный быстрый ГПСЧ для выборки карт симуляции.
// Важно: не трогаем Math.random — иначе симуляция «съедает»
// случайность раздачи и партии становятся невоспроизводимыми.
let simSeed = 0x9e3779b9 >>> 0;
function simRandom(): number {
  simSeed ^= simSeed << 13;
  simSeed ^= simSeed >>> 17;
  simSeed ^= simSeed << 5;
  return (simSeed >>> 0) / 4294967296;
}

const FULL_DECK: Card[] = (() => {
  const suits: Suit[] = ['hearts', 'diamonds', 'clubs', 'spades'];
  const ranks: Array<[Card['rank'], number]> = [
    ['9', 0], ['J', 2], ['Q', 3], ['K', 4], ['10', 10], ['A', 11],
  ];
  const deck: Card[] = [];
  for (const suit of suits) {
    for (const [rank, value] of ranks) {
      deck.push({ suit, rank, value });
    }
  }
  return deck;
})();

function cardKey(card: Card): string {
  return `${card.rank}${card.suit}`;
}

/** Карты, которые игрок ещё не видел (колода минус своя рука и сыгранное). */
export function unseenCards(state: GameState, viewerId: string): Card[] {
  const known = new Set<string>();
  const viewer = state.players.find((p) => p.id === viewerId);
  viewer?.hand.forEach((c) => known.add(cardKey(c)));
  state.currentTrick.forEach((t) => known.add(cardKey(t.card)));
  for (const trick of state.tricks) {
    trick.cards.forEach((t) => known.add(cardKey(t.card)));
  }
  return FULL_DECK.filter((c) => !known.has(cardKey(c)));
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
 * Сэмплируем N вариантов рук соперников из невиданных карт.
 * Все варианты потом используются для ВСЕХ карт-кандидатов —
 * это снижает шум сравнения (common random numbers).
 */
export function sampleHands(
  state: GameState,
  viewerId: string,
  count: number,
  rng: () => number = simRandom
): Array<Record<string, Card[]>> {
  const samples: Array<Record<string, Card[]>> = [];
  for (let n = 0; n < count; n++) {
    const pool = shuffle(unseenCards(state, viewerId), rng);
    const hands: Record<string, Card[]> = {};
    let offset = 0;
    for (const player of state.players) {
      if (player.id === viewerId) continue;
      const need = player.hand.length;
      hands[player.id] = pool.slice(offset, offset + need).map((c) => ({ ...c }));
      offset += need;
    }
    samples.push(hands);
  }
  return samples;
}

/** Собираем копию состояния под конкретный сэмпл рук соперников. */
export function buildSimState(
  state: GameState,
  sampled: Record<string, Card[]>
): GameState {
  return {
    ...state,
    id: `sim_${++simCounter}`,
    players: state.players.map((p) => ({
      ...p,
      hand: (sampled[p.id] ?? p.hand).map((c) => ({ ...c })),
      aceMarriagePoints: 0,
      aceMarriageAwarded: false,
    })),
    // Важно: массивы копируем, иначе playCard/finishTrick.push
    // мутирует реальное состояние партии.
    tricks: [...state.tricks],
    currentTrick: state.currentTrick.map((t) => ({ ...t })),
    logs: [],
  };
}

// buildSimState и playAsBidder начинают с пустого журнала.
// После смены раздачи в нём остаётся и последняя взятка.
export function simulationPoints(initial: Trick[], logs: GameState['logs'], id: string): number {
  const points = (t: Trick) => (t.winnerId === id ? t.points : 0)
    + (t.marriageBonusOwnerId === id ? t.marriagePoints || 0 : 0);
  let total = initial.reduce((sum, t) => sum + points(t), 0);
  for (const entry of logs) {
    if (entry.action === 'FINISH_TRICK') total += points((entry.data as { trick: Trick }).trick);
  }
  return total;
}

function playOutRound(
  sim: GameState,
  policy: CardPolicy,
  initial: Trick[],
  viewerId: string,
  beforeCard: BeforeCardHook
): { state: GameState; myPoints: number } {
  let current = sim;
  let guard = 0;
  while (current.phase === 'trick_playing' && guard++ < 32) {
    const player = current.players[current.currentPlayerIndex];
    // Политика может объявить брак перед ходом (ход от этого не заканчивается).
    current = beforeCard(current, player);
    const card = policy(current, player);
    if (!card) break;
    current = playCard(current, player.id, card);
  }
  return { state: current, myPoints: simulationPoints(initial, current.logs, viewerId) };
}

/**
 * Ожидаемый прирост счёта при ходе указанной картой по готовым сэмплам.
 */
export function evaluateCardWithSamples(
  state: GameState,
  viewerId: string,
  card: Card,
  samples: Array<Record<string, Card[]>>,
  policy: CardPolicy,
  opponentWeight: number = 0.5,
  bidBonus: number = 60,
  beforeCard: BeforeCardHook = NO_BEFORE_CARD
): number {
  if (!samples.length) return 0;
  let total = 0;

  // Движок пишет отладочные console.log на каждый ход — на время
  // прокруток глушим их, иначе тысячи строк в секунду.
  const realLog = console.log;
  console.log = () => {};
  try {
    for (const sampled of samples) {
      const sim = buildSimState(state, sampled);
      const me = sim.players.find((p) => p.id === viewerId)!;
      const before = me.score;
      const opponentsBefore = new Map(
        sim.players.filter((p) => p.id !== viewerId).map((p) => [p.id, p.score])
      );
      try {
        let next = playCard(sim, viewerId, card);
        const played = playOutRound(next, policy, state.tricks, viewerId, beforeCard);
        next = played.state;
        const mineAfter = next.players.find((p) => p.id === viewerId)?.score ?? before;
        let opponentDelta = 0;
        for (const p of next.players) {
          if (p.id === viewerId) continue;
          opponentDelta += p.score - (opponentsBefore.get(p.id) ?? 0);
        }
        // Игра идёт до 1000: мешать соперникам так же важно, как набирать самому.
        let value = (mineAfter - before) - opponentWeight * opponentDelta;

        // Заказчику важен не «максимум очков», а выполнение заказа.
        // Считаем очки, собранные во взятках за весь раунд (включая уже
        // сыгранные и только что разыгранную).
        if (bidBonus > 0 && state.bidderId === viewerId && state.bid > 0) {
          // played.myPoints уже включает взятки, сыгранные до хода,
          // и все взятки прокрутки — не прибавляем их второй раз.
          const totalRound = played.myPoints;
          value += totalRound >= state.bid ? bidBonus : -bidBonus;
        }

        total += value;
      } catch {
        // Некорректная прокрутка — не учитываем (не должно случаться).
      } finally {
        clearReplayEvents(sim.id);
      }
    }
  } finally {
    console.log = realLog;
  }

  return total / samples.length;
}

/**
 * Ожидаемый прирост счёта при ходе указанной картой.
 * Возвращает среднюю дельту по N прокруткам.
 */
export function expectedScoreForCard(
  state: GameState,
  viewerId: string,
  card: Card,
  options: SimOptions
): number {
  const rollouts = Math.max(1, options.rollouts ?? 16);
  const rng = options.rng ?? simRandom;
  const samples = sampleHands(state, viewerId, rollouts, rng);
  return evaluateCardWithSamples(
    state, viewerId, card, samples,
    options.policy,
    options.opponentWeight ?? 0.5,
    options.bidBonus ?? 60,
    options.beforeCard ?? NO_BEFORE_CARD
  );
}
