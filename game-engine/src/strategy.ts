/**
 * Стратегия игры «Тысяча» — общая для ботов на бэкенде и автопилота.
 *
 * Все функции чистые и возвращают только легальные действия
 * (карты проверяются через getValidCards, ставки — через правила торга).
 */
import { Card, CardInTrick, GameState, PlayerState, Suit } from './types';
import { declareMarriage } from './game-engine';
import { getValidCards, getMarriagePoints } from './trick';
import {
  sampleHands, evaluateCardWithSamples, unseenCards, BeforeCardHook,
} from './simulation';

/**
 * Политика прокрутки: перед каждым ходом объявляем брак, если это легально,
 * итем же ходом после объявления (иначе бонус не начислится).
 */
const rolloutBeforeCard: BeforeCardHook = (state, player) => {
  const suit = chooseMarriage(state, player);
  if (!suit) return state;
  return declareMarriage(state, player.id, suit);
};
import { estimateBidMakeChance } from './bid-simulation';

/** Сколько прокруток Monte-Carlo делать на ход (0 — только эвристика). */
let defaultRollouts = Number(process.env.STRATEGY_ROLLOUTS ?? 48);
let opponentWeight = Number(process.env.STRATEGY_OPP_WEIGHT ?? 0.5);
export function setOpponentWeight(w: number): void {
  opponentWeight = w;
}

// Monte-Carlo торговля: сколько прокруток на проверку ставки
// (0 — старая эвристика оценки руки).
let bidSamples = Number(process.env.STRATEGY_BID_SAMPLES ?? 0);
// Насколько уверенно нужно выполнять ставку, чтобы её объявить.
let bidConfidence = Number(process.env.STRATEGY_BID_CONFIDENCE ?? 0.6);
// Запас прочности при торговле: не ставим, если до предела силы руки
// остаётся меньше этого значения (снижает риск провала заказа).
let bidMargin = Number(process.env.STRATEGY_BID_MARGIN ?? 10);
export function setBidMargin(m: number): void {
  bidMargin = m;
}
export function setBidOptions(samples: number, confidence: number): void {
  bidSamples = samples;
  bidConfidence = confidence;
}
export function setRollouts(n: number): void {
  defaultRollouts = n;
}
export function getRollouts(): number {
  return defaultRollouts;
}

// Счёт карт по мастям: какие старшие карты ещё могут быть у соперников.
// Проверено A/B на одинаковых раздачах (741 → 798 очков), включено по умолчанию.
// Отключить: STRATEGY_CARD_COUNTING=0.
let cardCounting = process.env.STRATEGY_CARD_COUNTING !== '0';
export function setCardCounting(enabled: boolean): void {
  cardCounting = enabled;
}
export function getCardCounting(): boolean {
  return cardCounting;
}
/** Бонус за выполненный заказ в оценке MC (0 = выключить). */
let bidBonus = Number(process.env.STRATEGY_BID_BONUS ?? 60);
export function setBidBonus(v: number): void {
  bidBonus = v;
}

const SUITS: Suit[] = ['hearts', 'diamonds', 'clubs', 'spades'];

// Старшинство внутри масти: 9 < J < Q < K < 10 < A
const RANK_ORDER: Record<string, number> = {
  '9': 0,
  'J': 1,
  'Q': 2,
  'K': 3,
  '10': 4,
  'A': 5,
};

/** Невиданные карты, разложенные по мастям (счёт карт). */
function unseenBySuit(state: GameState, viewerId: string): Record<Suit, Card[]> {
  const result: Record<Suit, Card[]> = {
    hearts: [], diamonds: [], clubs: [], spades: [],
  };
  for (const card of unseenCards(state, viewerId)) {
    result[card.suit].push(card);
  }
  return result;
}

/** Может ли невиданная карта побить给定的 карту (с учётом козыря). */
function canBeBeaten(
  card: Card,
  unseen: Record<Suit, Card[]>,
  trumpSuit: Suit | null
): boolean {
  if (trumpSuit && card.suit !== trumpSuit && unseen[trumpSuit].length > 0) {
    return true; // любой козырь старше некозырной карты
  }
  return unseen[card.suit].some((c) => rankOrder(c) > rankOrder(card));
}

/** Карта, которую уже никто не перебьёт. */
function isSureWinner(
  card: Card,
  unseen: Record<Suit, Card[]>,
  trumpSuit: Suit | null
): boolean {
  return !canBeBeaten(card, unseen, trumpSuit);
}

// «Сила» карты для оценки руки и выбора сброса.
const CARD_POWER: Record<string, number> = {
  '9': 0.5,
  'J': 2,
  'Q': 3,
  'K': 5,
  '10': 9,
  'A': 11,
};

export function cardPower(card: Card, trumpSuit: Suit | null): number {
  const base = CARD_POWER[card.rank] ?? 0;
  const trumpBonus = trumpSuit && card.suit === trumpSuit ? 4 : 0;
  return base + trumpBonus;
}

/** Браки (K+Q одной масти) в руке. */
export function marriagesInHand(hand: Card[]): Suit[] {
  return SUITS.filter((suit) => {
    const cards = hand.filter((c) => c.suit === suit);
    return cards.some((c) => c.rank === 'K') && cards.some((c) => c.rank === 'Q');
  });
}

/** Сумма очков за все браки в руке. */
export function marriagePointsOf(hand: Card[]): number {
  return marriagesInHand(hand).reduce((sum, suit) => sum + getMarriagePoints(suit), 0);
}

/**
 * Оценка «потенциала» руки в очках: сила карт + ожидаемые браки + прикуп.
 * Используется для решения, торговаться ли дальше.
 */
export function estimateHandPower(
  hand: Card[],
  trumpSuit: Suit | null,
  aceMarriage: string = 'off'
): number {
  const own = hand.reduce((sum, card) => sum + cardPower(card, trumpSuit), 0);
  const marriages = marriagePointsOf(hand) * 0.8;
  // Четыре туза дают 200 по правилу тузового марьяжа.
  const aces = hand.filter((c) => c.rank === 'A').length;
  const aceBonus = aceMarriage !== 'off' && aces === 4 ? 200 : 0;
  const talonGain = 12; // прикуп: +3 карты и снос двух слабых
  return own + marriages + aceBonus + talonGain;
}

/**
 * Сколько ставить. null = пас.
 * Ставим только если потенциал руки покрывает следующую ставку
 * и она не выходит за предел 120 + браки.
 */
export function chooseBid(
  state: GameState,
  player: PlayerState,
  samples: number = bidSamples
): number | null {
  const step = state.rules.biddingStep || 5;
  const aceBonus = state.rules.aceMarriage !== 'off' &&
    player.hand.filter((c) => c.rank === 'A').length === 4
    ? 200
    : 0;
  const maxByMarriage = state.rules.limitBidToMarriages
    ? 120 + marriagePointsOf(player.hand) + aceBonus
    : 200;

  // При счёте −120 и ниже движок разрешает только тёмную ставку ровно 100
  // и только когда ставка ещё не сделана. Пасовать сразу — ошибка: игрок
  // навсегда застревает в пасе и не может выбраться из минуса.
  if (player.score <= -120) {
    if (state.bid !== 0) return null;
    const darkPower = estimateHandPower(
      player.hand, state.trumpSuit, state.rules.aceMarriage
    );
    return darkPower >= 100 - bidMargin ? 100 : null;
  }

  const next = state.bid === 0 ? 100 : state.bid + step;
  if (next > maxByMarriage) return null;

  // Верхняя оценка силы руки — быстрый отсев совсем слабых рук.
  const power = estimateHandPower(
    player.hand, state.trumpSuit, state.rules?.aceMarriage
  );
  if (next > power - bidMargin) return null;

  if (samples > 0) {
    // Проверяем ставки от максимальной к минимальной: берём самую
    // высокую, которую рука реально выполняет с нужной вероятностью.
    const candidates: number[] = [];
    for (let b = next; b <= maxByMarriage; b += step) candidates.push(b);

    const discard = (hand: Card[]) => chooseDiscard(hand, null, 2);

    for (let i = candidates.length - 1; i >= 0; i--) {
      const bid = candidates[i];
      if (bid > power - bidMargin) continue;
      const chance = estimateBidMakeChance(state, player, bid, discard, {
        samples,
        policy: heuristicCard,
      });
      if (chance >= bidConfidence) return bid;
    }
    return null;
  }

  // Эвристический запасной путь (без симуляции).
  if (next > power) return null;
  let raiseTo = next;
  while (raiseTo + step <= power - bidMargin && raiseTo + step <= maxByMarriage) {
    raiseTo += step;
  }
  return raiseTo;
}

/** Финальный заказ: держим текущую ставку (поднимать — только риск). */
export function chooseFinalBid(state: GameState, player: PlayerState): number {
  return Math.max(state.bid, 100);
}

/**
 * Какие две карты снести. Сохраняем козыри и половинки браков,
 * отдаём самые слабые карты.
 */
export function chooseDiscard(hand: Card[], trumpSuit: Suit | null, count = 2): Card[] {
  const marriages = marriagesInHand(hand);
  const aceCount = hand.filter((c) => c.rank === 'A').length;

  const scored = hand.map((card) => {
    const isMarriagePiece =
      marriages.includes(card.suit) && (card.rank === 'K' || card.rank === 'Q');
    // При включённом тузовом марьяже тузы — заreserved.
    const isAce = card.rank === 'A' && aceCount >= 4;
    const isTen = card.rank === '10';
    const priority =
      (trumpSuit && card.suit === trumpSuit ? 100 : 0) +
      (isMarriagePiece ? 80 : 0) +
      (isAce ? 70 : 0) +
      (isTen ? 30 : 0) +
      cardPower(card, trumpSuit);
    return { card, priority };
  });

  scored.sort((a, b) => a.priority - b.priority);
  return scored.slice(0, Math.min(count, scored.length)).map((x) => x.card);
}

/**
 * Объявлять ли брак: только когда ведём взятку, есть право объявления
 * и нет уже объявленного, но ещё не разыгранного брака.
 */
export function chooseMarriage(state: GameState, player: PlayerState): Suit | null {
  if (state.phase !== 'trick_playing') return null;
  if (state.currentTrick.length > 0) return null;
  if (!state.rules.marriageFromFirstTrick && (player.tricksWon ?? 0) === 0) return null;
  if ((player.marriagePoints ?? 0) > 0) return null;

  const suits = marriagesInHand(player.hand);
  if (!suits.length) return null;

  const unseen = cardCounting ? unseenBySuit(state, player.id) : null;

  const threat = (suit: Suit): number => {
    if (!unseen) return 0;
    // Старшие карты этой масти или чужой козырь могут помешать забрать
    // бонус за марьяж — такой брак разыгрываем в первую очередь.
    const beating = unseen[suit].filter((c) => rankOrder(c) > rankOrder({ rank: 'K', suit, value: 4 }));
    const otherTrump = state.trumpSuit && state.trumpSuit !== suit && unseen[state.trumpSuit].length > 0;
    return beating.length + (otherTrump ? 1 : 0);
  };

  suits.sort((a, b) => threat(b) - threat(a) || getMarriagePoints(b) - getMarriagePoints(a));
  return suits[0];
}

function rankOrder(card: Card): number {
  return RANK_ORDER[card.rank] ?? 0;
}

/** Бьёт ли карта текущую лучшую в взятке. */
export function beats(
  candidate: Card,
  current: Card,
  leadSuit: Suit,
  trumpSuit: Suit | null
): boolean {
  const candTrump = !!trumpSuit && candidate.suit === trumpSuit;
  const curTrump = !!trumpSuit && current.suit === trumpSuit;

  if (candTrump !== curTrump) return candTrump;
  if (candTrump && curTrump) return rankOrder(candidate) > rankOrder(current);

  const candLead = candidate.suit === leadSuit;
  const curLead = current.suit === leadSuit;
  if (candLead !== curLead) return candLead;
  if (!candLead) return false;
  return rankOrder(candidate) > rankOrder(current);
}

function bestCardInTrick(trick: CardInTrick[], leadSuit: Suit, trumpSuit: Suit | null): Card {
  let best = trick[0].card;
  for (const entry of trick.slice(1)) {
    if (beats(entry.card, best, leadSuit, trumpSuit)) best = entry.card;
  }
  return best;
}

/** Сколько тузов игрок уже сыграл в этом раунде. */
function acesPlayed(state: GameState, playerId: string): number {
  const all = [...state.tricks.flatMap((t) => t.cards), ...state.currentTrick];
  return all.filter((t: any) => t.playerId === playerId && t.card?.rank === 'A').length;
}

/** Пора ли разыгрывать тузовый марьяж (не на первой взятке раунда). */
function aceMarriageReady(state: GameState, player: PlayerState): boolean {
  const rule = state.rules?.aceMarriage;
  if (!rule || rule === 'off' || player.aceMarriageAwarded) return false;
  if (!state.rules?.marriageFromFirstTrick && (player.tricksWon ?? 0) === 0) return false;

  const acesInHand = player.hand.filter((c) => c.rank === 'A').length;
  if (rule === 'firstAce200') {
    return acesInHand === 4 && acesPlayed(state, player.id) === 0;
  }
  // fourthAceTrump200: после трёх тузов играем четвёртый.
  return acesInHand > 0 && acesPlayed(state, player.id) >= 3;
}

/**
 * Заход: уверенный забиратор очков.
 * Со счётом карт выбираем карту, которую уже никто не перебьёт;
 * без счёта — туз, затем десятка, затем старшая длинной масти.
 */
function chooseLead(
  state: GameState,
  player: PlayerState,
  valid: Card[],
  trumpSuit: Suit | null
): Card {
  const aceRule = state.rules?.aceMarriage;
  const unseen = cardCounting ? unseenBySuit(state, player.id) : null;

  // На первой взятке раунда тузовый марьяж не разыгрываем: если сыграть
  // туза, движок начислит +200 сам. Берём другую карту.
  let leadPool = valid;
  if (
    aceRule && aceRule !== 'off' && !player.aceMarriageAwarded &&
    !state.rules?.marriageFromFirstTrick && (player.tricksWon ?? 0) === 0
  ) {
    const nonAces = leadPool.filter((c) => c.rank !== 'A');
    if (nonAces.length) leadPool = nonAces;
  }

  // Объявленный брак: бонус берём его K/Q, а не другой картой.
  const pending = player.marriagePoints && player.marriageSuit
    ? leadPool.filter(
        (c) => c.suit === player.marriageSuit && (c.rank === 'K' || c.rank === 'Q')
      )
    : [];
  if (pending.length) {
    return pending.sort((a, b) => (a.rank === 'K' ? 0 : 1) - (b.rank === 'K' ? 0 : 1))[0];
  }

  // Тузовый марьяж — только после первой взятки и когда он реально даст очки.
  if (aceMarriageReady(state, player)) {
    const aces = leadPool.filter((c) => c.rank === 'A');
    if (aces.length) {
      const trumpAce = aces.find((c) => trumpSuit && c.suit === trumpSuit);
      return trumpAce || aces[0];
    }
  }

  const score = (card: Card): number => {
    let value = cardPower(card, trumpSuit);
    if (unseen) {
      if (isSureWinner(card, unseen, trumpSuit)) value += 100;
      else value -= 30;
    }
    return value;
  };

  const best = leadPool.slice().sort((a, b) => score(b) - score(a))[0];
  return best;
}

/**
 * Какую карту сыграть. Учитывает: заход, необходимость бить взятку,
 * ценность взятки и сохранение козырей.
 */
export function heuristicCard(state: GameState, player: PlayerState): Card | null {
  const trumpSuit = state.trumpSuit;
  const trick = state.currentTrick;
  const valid = getValidCards(player.hand, trick, trumpSuit);
  if (!valid.length) return null;

  // Объявлен брак, но бонус ещё не забран: ведём K или Q этой масти.
  if (!trick.length && (player.marriagePoints ?? 0) > 0 && player.marriageSuit) {
    const bonus = valid
      .filter((c) => c.suit === player.marriageSuit && (c.rank === 'K' || c.rank === 'Q'))
      .sort((a, b) => (a.rank === 'K' ? 0 : 1) - (b.rank === 'K' ? 0 : 1));
    if (bonus.length) return bonus[0];
  }

  if (!trick.length) return chooseLead(state, player, valid, trumpSuit);

  const unseen = cardCounting ? unseenBySuit(state, player.id) : null;

  const leadSuit = trick[0].card.suit;
  const trickPoints = trick.reduce((sum, entry) => sum + entry.card.value, 0);
  const best = bestCardInTrick(trick, leadSuit, trumpSuit);
  const iAmLast = state.players.length - trick.length === 1;

  const winning = valid.filter((card) => beats(card, best, leadSuit, trumpSuit));
  if (winning.length) {
    const cheapest = winning.sort(
      (a, b) =>
        cardPower(a, trumpSuit) - cardPower(b, trumpSuit) ||
        (unseen && isSureWinner(a, unseen, trumpSuit) === isSureWinner(b, unseen, trumpSuit)
          ? 0
          : unseen && isSureWinner(b, unseen, trumpSuit)
            ? 1
            : -1)
    )[0];

    const isTrumpWinner =
      !!trumpSuit && cheapest.suit === trumpSuit && best.suit !== trumpSuit;

    // Брак в руке, но ещё не объявлен: взять взятку нужно, чтобы получить
    // заход (а при первом розыгрыше — ещё и право объявлять брак).
    // Это важнее экономии карты: брак даёт 40–100 очков и меняет козырь.
    const hasUndeclaredMarriage =
      marriagesInHand(player.hand).length > 0 && (player.marriagePoints ?? 0) === 0;
    if (hasUndeclaredMarriage) return cheapest;

    // Я заказчик — очки нужны для выполнения заказа, берём почти всегда.
    const myRoundPoints = state.tricks
      .filter((t) => t.winnerId === player.id)
      .reduce((sum, t) => sum + t.points, 0);
    const isBidder = player.id === state.bidderId;
    const bidNeedsPoints = isBidder && myRoundPoints + trickPoints < state.bid;
    if (bidNeedsPoints && !isTrumpWinner) return cheapest;

    // Взятка с очками или мы замыкаем — берём.
    if (trickPoints >= 10 || iAmLast) return cheapest;

    // Дешёвый перехват (9/J/Q, без траты козыря) — берём, получаем заход.
    const cheapWinner = cardPower(cheapest, trumpSuit) <= 3.2;
    if (!isTrumpWinner && cheapWinner) return cheapest;
  }

  // Не бьёмся: сбрасываем самую слабую некозырную карту,
  // но не рвём брак (K/Q масти, где есть вторая половина).
  const marriageSuits = marriagesInHand(player.hand);
  const isMarriagePiece = (c: Card) =>
    marriageSuits.includes(c.suit) && (c.rank === 'K' || c.rank === 'Q');

  const nonTrump = valid.filter((c) => !(trumpSuit && c.suit === trumpSuit));
  const pool = nonTrump.length ? nonTrump : valid;
  const safe = pool.filter(
    (c) => !isMarriagePiece(c) && c.rank !== 'A' && c.rank !== '10'
  );
  const dumpPool = safe.length ? safe : pool;
  return dumpPool.sort((a, b) => cardPower(a, trumpSuit) - cardPower(b, trumpSuit))[0];
}

/**
 * Выбор карты: Monte-Carlo по легальным ходам.
 * Для каждого хода прокручиваем раунд (карты соперников раздаём случайно)
 * и берём ход с лучшим средним приростом счёта. При rollouts = 0 —
 * чистая эвристика (быстро, для стенда).
 */
export function chooseCard(
  state: GameState,
  player: PlayerState,
  rollouts: number = defaultRollouts
): Card | null {
  const valid = getValidCards(player.hand, state.currentTrick, state.trumpSuit);
  if (!valid.length) return null;

  if (rollouts <= 0) return heuristicCard(state, player);

  // Бонус брака забираем всегда: симуляция не объявляет браки,
  // поэтому иначе ход K/Q после брака может «не выбраться».
  if (!state.currentTrick.length && (player.marriagePoints ?? 0) > 0 && player.marriageSuit) {
    const bonus = valid.filter(
      (c) => c.suit === player.marriageSuit && (c.rank === 'K' || c.rank === 'Q')
    );
    if (bonus.length) return bonus[0];
  }

  // Один и тот же набор случайных рук соперников для всех кандидатов:
  // так сравниваем именно ходы, а не везение раздачи.
  const samples = sampleHands(state, player.id, rollouts);

  let best: Card | null = null;
  let bestScore = -Infinity;

  for (const card of valid) {
    // Заказчику важнее всего выполнить свой заказ — очки соперников
    // вторичны; не-заказчику наоборот важно ещё и мешать заказчику.
    const isBidder = player.id === state.bidderId;
    const weight = isBidder ? 0 : opponentWeight;
    const expected = evaluateCardWithSamples(
      state, player.id, card, samples, heuristicCard, weight, bidBonus,
      rolloutBeforeCard
    );
    // При равной оценке предпочитаем сбросить младшую карту.
    const tieBreak = -cardPower(card, state.trumpSuit) * 0.001;
    if (expected + tieBreak > bestScore) {
      bestScore = expected + tieBreak;
      best = card;
    }
  }

  return best ?? heuristicCard(state, player);
}

/** Удобная обёртка: решение для текущего игрока по фазе. */
export function recommendAction(state: GameState, player: PlayerState): {
  type: 'bid' | 'pass' | 'discard' | 'final_bid' | 'marriage' | 'card' | 'none';
  bid?: number;
  cards?: Card[];
  suit?: Suit;
  card?: Card;
} {
  switch (state.phase) {
    case 'bidding': {
      const bid = chooseBid(state, player);
      return bid === null ? { type: 'pass' } : { type: 'bid', bid };
    }
    case 'give_cards':
      return { type: 'discard', cards: chooseDiscard(player.hand, state.trumpSuit, 2) };
    case 'declare_final_bid':
      return { type: 'final_bid', bid: chooseFinalBid(state, player) };
    case 'trick_playing': {
      const suit = chooseMarriage(state, player);
      if (suit) return { type: 'marriage', suit };
      const card = chooseCard(state, player);
      return card ? { type: 'card', card } : { type: 'none' };
    }
    default:
      return { type: 'none' };
  }
}
