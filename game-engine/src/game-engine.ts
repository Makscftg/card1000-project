// ============================================
// Main Game Engine for Thousand card game
// Full implementation with all rules
// ============================================

import { GameState, GamePhase, GameStatus, PlayerState, RuleSet, GameLogEntry, AnyGameAction, Suit, BidRoundAction } from './types';
import { createShuffledDeck, dealCards, sortHand, removeCardFromHand, calculateHandPoints, hasFourNines, hasLessThan14Points, hasMarriage } from './deck';
import { determineTrickWinner, calculateTrickPoints, canPlayCard, isValidBid, isBiddingComplete, getNextPlayerIndex, isGameOver, getValidCards, getMarriagePoints } from './trick';

/** Очки тузового марьяжа (начисляются один раз за раунд). */
export const ACE_MARRIAGE_POINTS = 200;

// Import functions that we'll re-export (avoid circular calls)
// These are the actual implementations

// Extended types for replay system
export interface ReplayEvent {
  timestamp: number;
  action: string;
  playerId?: string;
  data: any;
  gameStateSnapshot?: GameState;
}

// Replay storage (in production, use database)
const replayEvents: Map<string, ReplayEvent[]> = new Map();

// Default rule set
export const DEFAULT_RULES: RuleSet = {
  maxPlayers: 3,
  allow4thOnTalon: false,
  biddingStep: 5,
  barrelAt: 880,
  need1005ToWin: false,
  goldenKonFirst3Rounds: false,
  boltAfter3Zeros: 'any',
  marriageFromFirstTrick: false,
  fourNinesPenaltyOrBonus: 'none', // 'none' | '360' | '200' | '100' | '-360'
  darkBidAllowed: false,
  allowDarkMarriage: false,
  talonSwapRequired: true,
  roundTo5ForNonBidder: true,
  customTrumpPoints: undefined,

  // ==== Настройки партии (этап A) ====
  winScore: 1000,
  limitBidToMarriages: true,
  dealerOpensAt100: true,

  writeOffEnabled: true,
  writeOffOpponentsGet: 'halfBid',
  writeOffBidderPays: true,
  writeOffLimit: 3,
  writeOffThirdPenalty: 120,

  goldenKonEnabled: false,
  goldenKonRounds: 3,
  goldenKonMultiplier: 2,
  goldenKonResolution: 'normal',

  resetAt555: false,
  resetAtMinus555: false,

  barrelEnabled: true,
  barrelCapAtThreshold: true,
  barrelJumpOnly: true,
  barrelRequireOwnBid: true,
  barrelJumpMin: 120,
  barrelOnlyOne: true,
  barrelKnockOffPenalty: 120,
  barrelAttempts: 3,
  barrelPenalty: 120,
  barrelSlidesBeforeReset: 3,

  boltPenalty: 120,
  aceMarriage: 'off',

  redealFourNines: true,
  redealFourNinesAfterDiscard: true,
  redealLowHand: true,
  redealTalonUnder5: false,

  darkBidMode: 'off',
};

/**
 * Create initial game state
 */
export function createGameState(
  id: string,
  players: { id: string; nickname: string }[],
  rules: Partial<RuleSet> = {}
): GameState {
  const finalRules = { ...DEFAULT_RULES, ...rules };
  // Синхронизируем старые и новые настройки победы.
  finalRules.need1005ToWin = finalRules.winScore === 1005;
  // Золотой кон: старое поле-флаг выводим из нового.
  finalRules.goldenKonFirst3Rounds = finalRules.goldenKonEnabled;
  // Тёмная ставка: старый флаг выводим из режима.
  finalRules.darkBidAllowed = finalRules.darkBidMode !== 'off';
  
  const playerStates: PlayerState[] = players.map(p => ({
    ...p,
    score: 0,
    hand: [],
    tricksWon: 0,
    isOnBarrel: false,
    barrelAttempts: 0,
    barrelSlides: 0,
    bolts: 0,
    penalties: 0,
    marriagePoints: 0,
    writeOffs: 0,
    aceMarriageAwarded: false,
    aceMarriagePoints: 0
  }));
  
  return {
    id,
    status: 'waiting',
    phase: GamePhase.WAITING,
    players: playerStates,
    dealerIndex: 0,
    currentPlayerIndex: 0,
    bid: 0,
    bidderId: null,
    passCount: 0,
    bidActions: [],
    trumpSuit: null,
    tricks: [],
    currentTrick: [],
    talon: [],
    discard: [],
    roundNumber: 1,
    goldenKon: false,
    goldenKonRound: 0,
    goldenKonSuccess: false,
    goldenKonCycles: 0,
    rules: finalRules,
    logs: [],
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
}

/**
 * Add a log entry to game state
 */
function addLog(gameState: GameState, entry: Omit<GameLogEntry, 'timestamp'>): void {
  const logEntry: GameLogEntry = {
    ...entry,
    timestamp: Date.now()
  };
  gameState.logs.push(logEntry);
}

/** Множитель очков во время золотого кона. */
function goldenKonMultiplierFor(state: GameState): number {
  return state.goldenKon ? (state.rules.goldenKonMultiplier ?? 2) : 1;
}

/** Старт нового цикла золотого кона (первая раздача). */
function startGoldenKonCycle(state: GameState): void {
  state.goldenKon = true;
  state.goldenKonRound = 1;
  state.goldenKonSuccess = false;
  state.goldenKonCycles = (state.goldenKonCycles ?? 0) + 1;

  addLog(state, {
    playerId: undefined,
    action: 'GOLDEN_KON',
    data: {
      cycle: state.goldenKonCycles,
      round: state.goldenKonRound,
      rounds: state.rules.goldenKonRounds ?? 3,
      multiplier: state.rules.goldenKonMultiplier ?? 2,
    },
    description: `Golden Kon cycle ${state.goldenKonCycles} started (×${state.rules.goldenKonMultiplier ?? 2})`
  });
}

/** Золотой кон завершён — дальше играем по обычным правилам. */
function endGoldenKon(state: GameState, reason: 'success' | 'normal' | 'reset'): void {
  addLog(state, {
    playerId: undefined,
    action: 'GOLDEN_KON_FINISHED',
    data: { cycle: state.goldenKonCycles, reason },
    description: reason === 'success'
      ? 'Golden Kon finished: a bid was made'
      : reason === 'reset'
        ? 'Golden Kon finished without a made bid — scores reset, normal game continues'
        : 'Golden Kon finished, normal game continues'
  });
  state.goldenKon = false;
  state.goldenKonRound = 0;
}

/**
 * Обнуление счёта после неудачного золотого кона.
 * Вместе со счётом сбрасываются болты, росписи и состояние бочки:
 * эти счётчики относятся к текущей партии и не должны переживать обнуление.
 */
function resetScoresAfterGoldenKon(state: GameState, reason: string): void {
  for (const player of state.players) {
    player.score = 0;
    player.bolts = 0;
    player.writeOffs = 0;
    player.penalties = 0;
    player.isOnBarrel = false;
    player.barrelAttempts = 0;
    player.barrelSlides = 0;
    player.marriagePoints = 0;
    player.marriageSuit = undefined;
    player.aceMarriageAwarded = false;
    player.aceMarriagePoints = 0;
  }

  addLog(state, {
    playerId: undefined,
    action: 'GOLDEN_KON_RESET',
    data: {
      reason,
      cycle: state.goldenKonCycles,
      rounds: state.rules.goldenKonRounds ?? 3,
    },
    description: `Golden Kon: ${reason} — all scores, bolts and write-offs reset to 0`
  });
}

/**
 * Сколько раз подряд разрешено пересдавать, прежде чем сдаться
 * (защита от бесконечного цикла при «неудачном» генераторе).
 */
const MAX_REDEALS_PER_ROUND = 100;

/**
 * Сброс состояния раунда перед новой раздачей.
 * Очки, номер раунда, раздающий и болты НЕ трогаем — пересдача
 * не должна иметь последствий для игроков.
 */
function resetForNewDeal(state: GameState): void {
  state.tricks = [];
  state.currentTrick = [];
  state.trumpSuit = null;
  state.trumpDeclarerId = null;
  state.bid = 0;
  state.bidderId = null;
  state.passCount = 0;
  state.bidActions = [];
  state.discard = [];
  state.talon = [];
  state.talonPoints = undefined;
}

/** Одна раздача: тасуем колоду и раздаём 7 карт каждому + 3 в прикуп. */
function dealOnce(state: GameState): void {
  const deck = createShuffledDeck();
  const { talon, hands } = dealCards(deck, state.players.length, 7);

  state.players.forEach((player, index) => {
    player.hand = sortHand(hands[index]);
    player.tricksWon = 0;
    player.marriagePoints = 0;
    player.marriageSuit = undefined;
    player.aceMarriageAwarded = false;
    player.aceMarriagePoints = 0;
  });

  state.talon = talon;
  state.currentPlayerIndex = getNextPlayerIndex(state.dealerIndex, state.players.length);

  addLog(state, {
    playerId: undefined,
    action: 'DEAL_CARDS',
    data: { deckSize: deck.length, talon: talon.length },
    description: `Dealt ${hands[0].length} cards to each player`,
  });
}

/** Нужна ли автоматическая пересдача после раздачи (по включённым правилам). */
function autoRedealReason(state: GameState): { reason: string; playerId: string } | null {
  if (state.rules.redealFourNines) {
    const player = state.players.find((p) => hasFourNines(p.hand));
    if (player) return { reason: 'four nines', playerId: player.id };
  }
  if (state.rules.redealLowHand) {
    const player = state.players.find((p) => hasLessThan14Points(p.hand));
    if (player) return { reason: 'less than 14 points', playerId: player.id };
  }
  return null;
}

/**
 * Раздаёт карты, пересдавая при необходимости. Возвращает число пересдач.
 * Пересдача — без последствий: ни очки, ни болты, ни номер раунда не меняются.
 */
function dealWithRedeals(state: GameState): number {
  let redeals = 0;
  for (let attempt = 0; attempt < MAX_REDEALS_PER_ROUND; attempt++) {
    dealOnce(state);
    const check = autoRedealReason(state);
    if (!check) return redeals;

    redeals++;
    addLog(state, {
      playerId: check.playerId,
      action: 'AUTOMATIC_REDEAL',
      data: { reason: check.reason, attempt: redeals },
      description: `Automatic redeal: ${check.reason}`,
    });
  }
  addLog(state, {
    playerId: undefined,
    action: 'REDEAL_LIMIT_REACHED',
    data: { limit: MAX_REDEALS_PER_ROUND },
    description: `Redeal limit reached (${MAX_REDEALS_PER_ROUND}), playing the last deal`,
  });
  return redeals;
}

/** Начало торгов после раздачи. */
function beginBidding(state: GameState): void {
  state.phase = GamePhase.BIDDING;
  state.players.forEach((p) => {
    p.aceMarriageAwarded = false;
    p.aceMarriagePoints = 0;
  });

  // Раздающий неявно заказывает 100 — торг начинает игрок после него.
  if (state.rules.dealerOpensAt100) {
    const dealer = state.players[state.dealerIndex];
    if (dealer) {
      state.bid = 100;
      state.bidderId = dealer.id;
      state.passCount = 0;
      state.bidActions = [{ playerId: dealer.id, action: 'bid', amount: 100 }];
      state.currentPlayerIndex = getNextPlayerIndex(state.dealerIndex, state.players.length);
      addLog(state, {
        playerId: dealer.id,
        action: 'BID',
        data: { amount: 100, implicit: true },
        description: `Dealer ${dealer.nickname} implicitly opens with 100`,
      });
    }
  }
}

/**
 * Start a new game round
 */
export function startGame(gameState: GameState): GameState {
  if (gameState.status !== 'waiting') {
    throw new Error('Game already in progress');
  }

  const newState = { ...gameState };
  newState.status = 'dealing';
  newState.phase = GamePhase.DEALING;

  resetForNewDeal(newState);

  // Золотой кон: первый цикл стартует при первом запуске партии.
  // Дальше активность ведётся полями состояния, а не номером раунда —
  // это позволяет перезапускать золотой кон после обнуления счёта.
  const goldenKonOn = newState.rules.goldenKonEnabled ?? newState.rules.goldenKonFirst3Rounds;
  if (goldenKonOn && (newState.goldenKonCycles ?? 0) === 0) {
    startGoldenKonCycle(newState);
  }

  if (!goldenKonOn || !newState.goldenKon) {
    newState.goldenKon = false;
    newState.goldenKonRound = 0;
  }

  // Раздаём с автоматическими пересдачами (4 девятки / меньше 14 очков).
  dealWithRedeals(newState);

  // Legacy: бонус/штраф за четыре девятки как правило счёта.
  if (newState.rules.fourNinesPenaltyOrBonus !== 'none') {
    const playerWith4Nines = newState.players.find(p => hasFourNines(p.hand));
    if (playerWith4Nines) {
      addLog(newState, {
        playerId: playerWith4Nines.id,
        action: 'FOUR_NINES',
        data: { penalty: newState.rules.fourNinesPenaltyOrBonus },
        description: `Player has 4 nines! (${newState.rules.fourNinesPenaltyOrBonus})`
      });
    }
  }

  newState.updatedAt = Date.now();

  // Start bidding phase
  beginBidding(newState);

  return newState;
}

/**
 * Record what a player said in the current bidding round (keeps order of turns).
 */
function recordBidAction(
  actions: BidRoundAction[] | undefined,
  entry: BidRoundAction
): BidRoundAction[] {
  const list = (actions || []).filter((a) => a.playerId !== entry.playerId);
  list.push(entry);
  return list;
}

/**
 * Сумма очков марьяжей на руке (для предела торгов 120 + марьяжи).
 * Если включён тузовый марьяж и на руке все четыре туза, его очки
 * тоже учитываются при торге и заказе.
 */
export function marriagePointsInHand(
  hand: { suit: string; rank: string }[],
  aceMarriage: RuleSet['aceMarriage'] = 'off'
): number {
  const suits: Suit[] = ['hearts', 'diamonds', 'clubs', 'spades'];
  let total = 0;
  for (const suit of suits) {
    const cards = hand.filter(c => c.suit === suit);
    const hasK = cards.some(c => c.rank === 'K');
    const hasQ = cards.some(c => c.rank === 'Q');
    if (hasK && hasQ) total += getMarriagePoints(suit);
  }
  if (aceMarriage !== 'off' && hand.filter(c => c.rank === 'A').length === 4) {
    total += ACE_MARRIAGE_POINTS;
  }
  return total;
}

/**
 * Place a bid during bidding phase
 */
export function placeBid(gameState: GameState, playerId: string, amount: number): GameState {
  if (gameState.phase !== GamePhase.BIDDING) {
    throw new Error('Not in bidding phase');
  }
  
  const playerIndex = gameState.players.findIndex(p => p.id === playerId);
  if (playerIndex === -1) {
    throw new Error('Player not found');
  }
  
  if (playerIndex !== gameState.currentPlayerIndex) {
    throw new Error('Not your turn to bid');
  }
  
  const player = gameState.players[playerIndex];
  // Предел торгов: 120 + сумма марьяжей на руках (если включено правилом).
  const handMaxBid = gameState.rules.limitBidToMarriages
    ? 120 + marriagePointsInHand(player.hand, gameState.rules.aceMarriage)
    : 200;
  const validation = isValidBid(gameState.bid, amount, gameState.rules.biddingStep, player.score, handMaxBid);

  if (!validation.valid) {
    throw new Error(`Invalid bid: ${validation.reason}`);
  }
  
  const newState = { ...gameState };
  newState.bid = amount;
  newState.bidderId = playerId;
  newState.passCount = 0; // Reset pass count when someone bids
  newState.bidActions = recordBidAction(gameState.bidActions, {
    playerId,
    action: 'bid',
    amount,
  });
  
  addLog(newState, {
    playerId,
    action: 'BID',
    data: { amount },
    description: `Player ${player.nickname} bid ${amount}`
  });
  
  // Move to next player
  newState.currentPlayerIndex = getNextPlayerIndex(playerIndex, newState.players.length);
  newState.updatedAt = Date.now();
  
  return newState;
}

/**
 * Pass during bidding phase
 */
export function passBid(gameState: GameState, playerId: string): GameState {
  if (gameState.phase !== GamePhase.BIDDING) {
    throw new Error('Not in bidding phase');
  }
  
  const playerIndex = gameState.players.findIndex(p => p.id === playerId);
  if (playerIndex === -1) {
    throw new Error('Player not found');
  }
  
  if (playerIndex !== gameState.currentPlayerIndex) {
    throw new Error('Not your turn to pass');
  }
  
  const newState = { ...gameState };
  const player = newState.players[playerIndex];
  newState.bidActions = recordBidAction(gameState.bidActions, {
    playerId,
    action: 'pass',
  });
  
  addLog(newState, {
    playerId,
    action: 'PASS',
    data: {},
    description: `Player ${player.nickname} passed`
  });
  
  // Increment pass count
  newState.passCount = (newState.passCount || 0) + 1;
  
  // Check if bidding is complete (all other players passed)
  if (newState.passCount >= newState.players.length - 1 && newState.bid > 0) {
    // Bidding complete - move to talon phase
    newState.phase = GamePhase.TALON_OPEN;
    
    // Set current player to the winner (bidder)
    const bidderIndex = newState.players.findIndex(p => p.id === newState.bidderId);
    if (bidderIndex !== -1) {
      newState.currentPlayerIndex = bidderIndex;
    }
    
    console.log(`[GameEngine] Bidding complete! Bidder: ${newState.bidderId}, phase: ${newState.phase}, currentPlayer: ${newState.currentPlayerIndex}`);
    
    addLog(newState, {
      playerId: newState.bidderId,
      action: 'BIDDING_COMPLETE',
      data: { bid: newState.bid, bidderId: newState.bidderId },
      description: `Bidding complete! ${newState.players.find(p => p.id === newState.bidderId)?.nickname} won with bid ${newState.bid}`
    });
    
    newState.updatedAt = Date.now();
    return newState;
  }
  
  // Move to next player
  newState.currentPlayerIndex = getNextPlayerIndex(playerIndex, newState.players.length);
  newState.updatedAt = Date.now();
  
  return newState;
}

/**
 * Take the talon (winning bidder)
 */
export function takeTalon(gameState: GameState, playerId: string): GameState {
  if (gameState.phase !== GamePhase.TALON_OPEN) {
    throw new Error('Not in talon open phase');
  }
  
  if (playerId !== gameState.bidderId) {
    throw new Error('Only the bidder can take the talon');
  }
  
  const playerIndex = gameState.players.findIndex(p => p.id === playerId);
  const player = gameState.players[playerIndex];
  
  const newState = { ...gameState };

  // Очки прикупа запоминаем ДО того, как карты уйдут в руку:
  // по ним решается право на пересдачу при прикупе меньше 5.
  newState.talonPoints = newState.talon.reduce((sum, card) => sum + card.value, 0);
  
  // Add talon cards to player's hand
  player.hand = sortHand([...player.hand, ...newState.talon]);
  newState.talon = [];
  
  addLog(newState, {
    playerId,
    action: 'TAKE_TALON',
    data: { cards: newState.talon.length, points: newState.talonPoints },
    description: `Player ${player.nickname} took the talon`
  });
  
  newState.phase = GamePhase.GIVE_CARDS;
  newState.updatedAt = Date.now();
  
  return newState;
}

/**
 * Give cards to opponents after taking talon
 */
export function giveCards(
  gameState: GameState,
  playerId: string,
  cards: any[],
  targetPlayerIds: string[]
): GameState {
  if (gameState.phase !== GamePhase.GIVE_CARDS) {
    throw new Error('Not in give cards phase');
  }
  
  if (playerId !== gameState.bidderId) {
    throw new Error('Only the bidder can give cards');
  }
  
  if (cards.length !== targetPlayerIds.length) {
    throw new Error('Number of cards must match number of target players');
  }
  
  const playerIndex = gameState.players.findIndex(p => p.id === playerId);
  const player = gameState.players[playerIndex];
  
  // Validate cards are in hand
  for (const card of cards) {
    if (!player.hand.some(c => c.suit === card.suit && c.rank === card.rank)) {
      throw new Error(`Card ${card.rank}${card.suit} not in hand`);
    }
  }
  
  const newState = { ...gameState };
  
  // Remove cards from bidder's hand and give to opponents
  let updatedHand = [...player.hand];
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    const targetId = targetPlayerIds[i];
    
    // Remove from bidder
    updatedHand = removeCardFromHand(updatedHand, card);
    
    // Add to target player's hand
    const targetIndex = newState.players.findIndex(p => p.id === targetId);
    if (targetIndex !== -1) {
      newState.players[targetIndex].hand = sortHand([...newState.players[targetIndex].hand, card]);
    }
  }
  player.hand = updatedHand;
    
  newState.phase = GamePhase.DECLARE_FINAL_BID;
    
  addLog(newState, {
    playerId,
    action: 'GIVE_CARDS',
    data: { cards, targetPlayerIds },
    description: `Player ${player.nickname} gave ${cards.length} cards to opponents`
  });

  // Пересдача, если после сноса у кого-то оказались четыре девятки.
  // Без последствий для игроков: тот же раунд, тот же раздающий.
  if (newState.rules.redealFourNinesAfterDiscard) {
    const playerWithNines = newState.players.find(p => hasFourNines(p.hand));
    if (playerWithNines) {
      addLog(newState, {
        playerId: playerWithNines.id,
        action: 'REDEAL_AFTER_DISCARD',
        data: { reason: 'four nines after discard' },
        description: `Redeal: ${playerWithNines.nickname} has four nines after the discard`
      });
      resetForNewDeal(newState);
      newState.phase = GamePhase.DEALING;
      dealWithRedeals(newState);
      beginBidding(newState);
      newState.updatedAt = Date.now();
      return newState;
    }
  }
    
  newState.updatedAt = Date.now();
  return newState;
}

/**
 * Есть ли право требовать пересдачу из-за пустого прикупа.
 * Правило: прикуп меньше 5 очков и торг выигран ровно за 100.
 */
export function canRequestTalonRedeal(gameState: GameState, playerId: string): boolean {
  if (!gameState.rules.redealTalonUnder5) return false;
  if (gameState.phase !== GamePhase.GIVE_CARDS) return false;
  if (playerId !== gameState.bidderId) return false;
  if (gameState.bid !== 100) return false;
  return (gameState.talonPoints ?? Number.POSITIVE_INFINITY) < 5;
}

/**
 * Пересдача по требованию победителя торгов (пустой прикуп).
 * Без последствий: очки не меняются, раунд тот же.
 */
export function requestTalonRedeal(gameState: GameState, playerId: string): GameState {
  if (!canRequestTalonRedeal(gameState, playerId)) {
    throw new Error('Talon redeal is not allowed now');
  }

  const newState = { ...gameState };
  const player = newState.players.find(p => p.id === playerId);

  addLog(newState, {
    playerId,
    action: 'REDEAL_TALON',
    data: { talonPoints: newState.talonPoints ?? null },
    description: `Player ${player?.nickname} requested a redeal: talon is too small`
  });

  resetForNewDeal(newState);
  newState.phase = GamePhase.DEALING;
  dealWithRedeals(newState);
  beginBidding(newState);
  newState.updatedAt = Date.now();

  return newState;
}

/**
 * Declare final bid
 */
export function declareFinalBid(gameState: GameState, playerId: string, amount: number): GameState {
  if (gameState.phase !== GamePhase.DECLARE_FINAL_BID) {
    throw new Error('Not in declare final bid phase');
  }
  
  if (playerId !== gameState.bidderId) {
    throw new Error('Only the bidder can declare final bid');
  }
  
  if (amount < gameState.bid) {
    throw new Error('Final bid must be at least the bidding amount');
  }
  
  const playerIndex = gameState.players.findIndex(p => p.id === playerId);
  const player = gameState.players[playerIndex];
  
  const newState = { ...gameState };
  newState.bid = amount;
  newState.phase = GamePhase.TRICK_PLAYING;
  
  addLog(newState, {
    playerId,
    action: 'DECLARE_FINAL_BID',
    data: { amount },
    description: `Player ${player.nickname} declared final bid: ${amount}`
  });
  
  newState.updatedAt = Date.now();
  return newState;
}

/**
 * Play a card in the current trick
 */
export function playCard(gameState: GameState, playerId: string, card: any): GameState {
  if (gameState.phase !== GamePhase.TRICK_PLAYING) {
    throw new Error('Not in trick playing phase');
  }
  
  const playerIndex = gameState.players.findIndex(p => p.id === playerId);
  if (playerIndex === -1) {
    throw new Error('Player not found');
  }
  
  if (playerIndex !== gameState.currentPlayerIndex) {
    throw new Error('Not your turn to play');
  }
  
  const player = gameState.players[playerIndex];
  
  // Validate card can be played
  const validation = canPlayCard(card, player.hand, gameState.currentTrick, gameState.trumpSuit);
  if (!validation.valid) {
    throw new Error(`Invalid play: ${validation.reason}`);
  }
  
  const newState = { ...gameState };
  
  // Remove card from player's hand
  player.hand = removeCardFromHand(player.hand, card);

  // Туз-марьяж (настройка): 200 очков за тузы. Как и обычный марьяж,
  // бонус недоступен до первой взятки (если не включено marriageFromFirstTrick)
  // и идёт в очки раздачи, а не сразу в общий счёт, иначе не учитывается
  // при выполнении заказа.
  const aceMarriageTimingOk = newState.rules.marriageFromFirstTrick ||
    (player.tricksWon ?? 0) > 0;
  if (card.rank === 'A' && newState.rules.aceMarriage !== 'off' &&
      aceMarriageTimingOk && !player.aceMarriageAwarded) {
    const playedBefore = [...newState.tricks.flatMap(t => t.cards), ...newState.currentTrick]
      .filter((c: any) => c.playerId === playerId && c.card?.rank === 'A').length;
    const handAces = player.hand.filter((c: any) => c.rank === 'A').length;
    const totalAces = playedBefore + handAces + 1; // +1 — карта, которую играем сейчас
    const isFirstCardOfTrick = newState.currentTrick.length === 0;
    // Множитель золотого кона применяется один раз при подсчёте раунда.
    const acePoints = ACE_MARRIAGE_POINTS;

    if (newState.rules.aceMarriage === 'firstAce200' && totalAces === 4 && isFirstCardOfTrick) {
      player.aceMarriageAwarded = true;
      player.aceMarriagePoints = (player.aceMarriagePoints ?? 0) + acePoints;
      addLog(newState, {
        playerId,
        action: 'ACE_MARRIAGE',
        data: { points: acePoints, goldenKon: newState.goldenKon },
        description: `${player.nickname} played the first of 4 aces: +${acePoints}`
      });
    }

    if (newState.rules.aceMarriage === 'fourthAceTrump200' && playedBefore === 3) {
      player.aceMarriageAwarded = true;
      player.aceMarriagePoints = (player.aceMarriagePoints ?? 0) + acePoints;
      newState.trumpSuit = card.suit;
      newState.trumpDeclarerId = playerId;
      addLog(newState, {
        playerId,
        action: 'ACE_MARRIAGE',
        data: { points: acePoints, trump: card.suit, goldenKon: newState.goldenKon },
        description: `${player.nickname} played the 4th ace: +${acePoints}, trump is ${card.suit}`
      });
    }
  }
  
  // Add card to current trick
  newState.currentTrick.push({
    card,
    playerId
  });
  
  addLog(newState, {
    playerId,
    action: 'PLAY_CARD',
    data: { card },
    description: `Player ${player.nickname} played ${card.rank}${card.suit}`
  });
  
  // Check if trick is complete (3 cards for 3 players)
  console.log(`[GameEngine] Player ${player.nickname} played ${card.rank}${card.suit}, trick length: ${newState.currentTrick.length}/${newState.players.length}`);
  
  if (newState.currentTrick.length === newState.players.length) {
    console.log(`[GameEngine] Trick complete! Calling finishTrick...`);
    return finishTrick(newState);
  }
  
  // Move to next player
  newState.currentPlayerIndex = getNextPlayerIndex(playerIndex, newState.players.length);
  newState.updatedAt = Date.now();
  
  return newState;
}

/**
 * Finish the current trick and determine winner
 */
function finishTrick(gameState: GameState): GameState {
  const leadSuit = gameState.currentTrick[0].card.suit;
  const winnerId = determineTrickWinner(gameState.currentTrick, gameState.trumpSuit, leadSuit);
  const points = calculateTrickPoints(gameState.currentTrick);
  
  const newState = { ...gameState };
  
  // Check if the lead player (who played first card) declared marriage and played K or Q of that suit
  const leadPlayerId = gameState.currentTrick[0].playerId;
  const leadCard = gameState.currentTrick[0].card;
  const leadPlayerIndex = newState.players.findIndex(p => p.id === leadPlayerId);
  
  let marriageBonusOwnerId: string | undefined;
  let earnedMarriagePoints = 0;
  
  if (leadPlayerIndex !== -1 && 
      newState.players[leadPlayerIndex].marriagePoints > 0 && 
      newState.players[leadPlayerIndex].marriageSuit === leadCard.suit &&
      (leadCard.rank === 'K' || leadCard.rank === 'Q')) {
    // Lead player declared marriage and played first K or Q of that suit
    marriageBonusOwnerId = leadPlayerId;
    earnedMarriagePoints = newState.players[leadPlayerIndex].marriagePoints;
    
    addLog(newState, {
      playerId: leadPlayerId,
      action: 'MARRIAGE_BONUS_EARNED',
      data: { marriagePoints: earnedMarriagePoints },
      description: `${newState.players[leadPlayerIndex].nickname} earned ${earnedMarriagePoints} marriage bonus by playing ${leadCard.rank} of ${leadCard.suit}`
    });
    
    // Обнуляем marriagePoints после использования, чтобы не начислять повторно
    // newState.players[leadPlayerIndex].marriagePoints = 0;
    newState.players[leadPlayerIndex].marriageSuit = undefined;
  }
  
  // Add completed trick to history
  const trick: any = {
    cards: [...gameState.currentTrick],
    winnerId,
    points,
    marriageBonusOwnerId,
    marriagePoints: earnedMarriagePoints
  };
  newState.tricks.push(trick);
  
  // Update winner's trick count
  const winnerIndex = newState.players.findIndex(p => p.id === winnerId);
  newState.players[winnerIndex].tricksWon++;
  
  addLog(newState, {
    playerId: winnerId,
    action: 'FINISH_TRICK',
    data: { trick },
    description: `Trick won by ${newState.players[winnerIndex].nickname} (${points} points)`
  });
  
  // Clear current trick
  newState.currentTrick = [];
  
  // Set next player to trick winner
  newState.currentPlayerIndex = winnerIndex;
  
  console.log(`[GameEngine] Trick finished. Total tricks: ${newState.tricks.length}/8, Winner: ${winnerId}`);
  
  // Check if all tricks are played (8 tricks for 8 cards each after give_cards)
  if (newState.tricks.length === 8) {
    console.log(`[GameEngine] All 8 tricks played! Calling scoreRound...`);
    return scoreRound(newState);
  } else {
    console.log(`[GameEngine] Not all tricks played yet. ${8 - newState.tricks.length} tricks remaining.`);
  }
  
  newState.updatedAt = Date.now();
  return newState;
}

/**
 * Score the completed round with all rules
 */
export function scoreRound(gameState: GameState): GameState {
  const newState = { ...gameState };
  newState.phase = GamePhase.SCORING;
    
  // Calculate points for each player
  const playerPoints = new Map<string, number>();
  // Очки со взяток до округления — по ним считаются болты.
  const playerRawPoints = new Map<string, number>();
    
  for (const player of newState.players) {
    let totalPoints = 0;
        
    // Sum points from all tricks won by this player
    for (const trick of newState.tricks) {
      if (trick.winnerId === player.id) {
        totalPoints += trick.points;
      }
    }
    playerRawPoints.set(player.id, totalPoints);

    // Бонус тузового марьяжа — часть очков раздачи, поэтому участвует
    // в проверке заказа. Множитель золотого кона применяется ниже один раз
    // ко всем очкам раунда.
    const aceBonus = player.aceMarriagePoints ?? 0;
    if (aceBonus) {
      totalPoints += aceBonus;
      player.aceMarriagePoints = 0;
      addLog(newState, {
        playerId: player.id,
        action: 'ACE_MARRIAGE_SCORED',
        data: { points: aceBonus },
        description: `${player.nickname}'s ace marriage adds ${aceBonus} to the round score`
      });
    }

    // Round to nearest 5 for non-bidder if rule enabled
    if (newState.rules.roundTo5ForNonBidder && player.id !== newState.bidderId) {
      totalPoints = Math.round(totalPoints / 5) * 5;
    }
        
    // Golden Kon: if active, bidder must get exactly the bid
    if (newState.goldenKon && player.id === newState.bidderId) {
      // Golden Kon rules - stricter scoring
      addLog(newState, {
        playerId: player.id,
        action: 'GOLDEN_KON_SCORING',
        data: { points: totalPoints, bid: newState.bid },
        description: `Golden Kon: ${player.nickname} has ${totalPoints} points vs bid ${newState.bid}`
      });
    }
        
    playerPoints.set(player.id, totalPoints);
  }
  
  // Add marriage bonus to the player who earned it (not to trick winner)
  for (const trick of newState.tricks) {
    if (trick.marriageBonusOwnerId) {
      const currentPoints = playerPoints.get(trick.marriageBonusOwnerId) || 0;
      // Find the player who has this marriage bonus points stored
      const bonusPlayer = newState.players.find(p => p.id === trick.marriageBonusOwnerId);
      if (bonusPlayer && bonusPlayer.marriagePoints > 0) {
        playerPoints.set(trick.marriageBonusOwnerId, currentPoints + bonusPlayer.marriagePoints);
        bonusPlayer.marriagePoints = 0; // Reset after adding
        bonusPlayer.marriageSuit = undefined; // Also reset suit
      }
    }
  }
    
  // Determine if bidder made their bid
  const bidderPoints = playerPoints.get(newState.bidderId!) || 0;
  const bidMade = bidderPoints >= newState.bid;
  const exactBid = bidderPoints === newState.bid; // For some rules

  // Для золотого кона важно, выполнил ли заказчик свой заказ хотя бы раз.
  if (newState.goldenKon && bidMade) {
    newState.goldenKonSuccess = true;
    addLog(newState, {
      playerId: newState.bidderId ?? undefined,
      action: 'GOLDEN_KON_SUCCESS',
      data: { round: newState.goldenKonRound, bid: newState.bid },
      description: `Golden Kon: the bidder made the order (${newState.bid})`
    });
  }
    
  // Golden kon multiplies both gains and losses.
  const goldenMultiplier = newState.goldenKon
    ? (newState.rules.goldenKonMultiplier ?? 2)
    : 1;

  const boltTriggered = new Set<string>();
  const wasOnBarrel = new Set(
    newState.players.filter((p) => p.isOnBarrel).map((p) => p.id)
  );

  // Update scores
  for (const player of newState.players) {
    const points = playerPoints.get(player.id)!;
    const isBidder = player.id === newState.bidderId;

    if (isBidder) {
      if (bidMade) {
        // Сделал заказ — получает ровно заказ (с множителем золотого кона).
        player.score += newState.bid * goldenMultiplier;
      } else {
        // Не добрал — заказ вычитается.
        player.score -= newState.bid * goldenMultiplier;
      }
    } else {
      player.score += points * goldenMultiplier;
    }

    // Болты: розыгрыш без единого очка со взяток. Счётчик накопительный —
    // набранные в следующих раундах очки его НЕ обнуляют. Сбрасывается
    // только штрафом (третий болт → −120). На бочке третий болт — скатывание.
    // Во время золотого кона один болт считается за два.
    const boltRule = newState.rules.boltAfter3Zeros ?? 'any';
    const rawPoints = playerRawPoints.get(player.id) ?? 0;
    if (boltRule !== 'none' && rawPoints === 0) {
      const boltIncrement = newState.goldenKon ? 2 : 1;
      player.bolts = (player.bolts ?? 0) + boltIncrement;
      addLog(newState, {
        playerId: player.id,
        action: 'BOLT',
        data: { bolts: player.bolts, increment: boltIncrement, goldenKon: newState.goldenKon },
        description: `${player.nickname} got ${boltIncrement} bolt(s)! (${player.bolts} total)`
      });
      if (player.bolts >= 3) {
        boltTriggered.add(player.id);
        player.bolts = 0;
      }
    }
  }

  // Штраф за третий болт — только вне бочки (на бочке это скатывание).
  // Начисляем до входа на бочку: игрок с третьим болтом не должен
  // «приземлиться» на порог уже после штрафа.
  for (const id of boltTriggered) {
    if (wasOnBarrel.has(id)) continue;
    const player = newState.players.find((p) => p.id === id);
    if (!player) continue;
    // Во время золотого кона штраф за болты тоже удваивается.
    const penalty = (newState.rules.boltPenalty ?? 120) * goldenMultiplier;
    player.score -= penalty;
    addLog(newState, {
      playerId: player.id,
      action: 'THREE_BOLTS',
      data: { penalty, goldenKon: newState.goldenKon },
      description: `${player.nickname} has 3 bolts: ${-penalty} points`
    });
  }

  // Бочка: применяется после начисления очков.
  applyBarrelRules(newState, playerPoints, {
    boltTriggered,
    failedBidderId: bidMade ? undefined : newState.bidderId ?? undefined,
  });

  // 555 / −555 — обнуление счёта после всех начислений и штрафов.
  for (const player of newState.players) {
    if (newState.rules.resetAt555 && player.score === 555) {
      addLog(newState, {
        playerId: player.id,
        action: 'RESET_555',
        data: { score: player.score },
        description: `${player.nickname} reached 555 — score reset to 0`
      });
      player.score = 0;
    }
    if (newState.rules.resetAtMinus555 && player.score === -555) {
      addLog(newState, {
        playerId: player.id,
        action: 'RESET_MINUS_555',
        data: { score: player.score },
        description: `${player.nickname} reached -555 — score reset to 0`
      });
      player.score = 0;
    }
  }

  addLog(newState, {
    playerId: undefined,
    action: 'SCORE_ROUND',
    data: {
      playerPoints: Object.fromEntries(playerPoints),
      bidMade,
      bid: newState.bid,
      goldenKon: newState.goldenKon,
      goldenMultiplier
    },
    description: `Round ${newState.roundNumber} scored. Bidder ${bidMade ? 'made' : 'missed'} bid of ${newState.bid}`
  });

  // Save replay event
  saveReplayEvent(newState.id, {
    timestamp: Date.now(),
    action: 'ROUND_SCORED',
    data: { round: newState.roundNumber, scores: Object.fromEntries(playerPoints) },
    gameStateSnapshot: { ...newState }
  });

  return advanceToNextRound(newState);
}

/**
 * Бочка: порог, «только один на бочке», прыжок к победе и лимит попыток.
 */
export interface BarrelContext {
  /** Игроки, у которых в этом розыгрыше наступил третий болт. */
  boltTriggered?: Set<string>;
  /** Заказчик, не выполнивший свой заказ в этом розыгрыше. */
  failedBidderId?: string;
  /**
   * Игроки на бочке, которых уже обработал вызывающий код
   * (например, при росписи): не трогаем их счёт и попытки повторно.
   */
  skipBarrelPlayers?: Set<string>;
}

/**
 * Скатывание с бочки: штраф, счётчик скатываний.
 * После N скатываний (по правилам) счёт обнуляется, счётчик сбрасывается.
 */
export function slideOffBarrel(state: GameState, player: PlayerState, reason: string): void {
  const threshold = state.rules.barrelAt;
  const penalty = state.rules.barrelPenalty ?? 120;
  const slidesLimit = state.rules.barrelSlidesBeforeReset ?? 0;

  player.score = threshold - penalty;
  player.isOnBarrel = false;
  player.barrelAttempts = 0;
  player.barrelSlides = (player.barrelSlides ?? 0) + 1;

  addLog(state, {
    playerId: player.id,
    action: 'BARREL_SLIDE',
    data: { reason, score: player.score, slides: player.barrelSlides },
    description: `${player.nickname} slid off the barrel (${reason}), score ${player.score}`
  });

  if (slidesLimit > 0 && player.barrelSlides >= slidesLimit) {
    player.score = 0;
    player.barrelSlides = 0;
    addLog(state, {
      playerId: player.id,
      action: 'BARREL_RESET',
      data: { slides: slidesLimit },
      description: `${player.nickname} fell off the barrel ${slidesLimit} times — score reset to 0`
    });
  }
}

/**
 * Бочка: прыжок к победе, скатывание, вход и «только один на бочке».
 *
 * Скатывание — это любой штраф на бочке:
 *  - третий болт,
 *  - невыполненный заказ,
 *  - третья роспись (обрабатывается в writeOff),
 *  - три неудачных раунда подряд на бочке.
 * Каждое скатывание: −barrelPenalty (880 → 760), счётчик +1.
 * После barrelSlidesBeforeReset скатываний счёт обнуляется.
 */
export function applyBarrelRules(
  state: GameState,
  playerPoints: Map<string, number>,
  ctx: BarrelContext = {}
): void {
  if (!state.rules.barrelEnabled) return;

  const threshold = state.rules.barrelAt;
  const winScore = state.rules.winScore ?? 1000;
  const jumpMin = state.rules.barrelJumpMin ?? 120;
  const attemptsLimit = state.rules.barrelAttempts ?? 3;
  const knockPenalty = state.rules.barrelKnockOffPenalty ?? 0;
  const boltTriggered = ctx.boltTriggered ?? new Set<string>();
  const skipBarrelPlayers = ctx.skipBarrelPlayers ?? new Set<string>();

  // 1. Кто уже на бочке.
  for (const player of state.players) {
    if (!player.isOnBarrel) continue;
    if (skipBarrelPlayers.has(player.id)) continue;

    const isBidder = player.id === state.bidderId;
    const ownBidOk = !state.rules.barrelRequireOwnBid || isBidder;
    const points = playerPoints.get(player.id) ?? 0;
    const canJump = ownBidOk && points >= jumpMin && player.score >= winScore;

    if (canJump) {
      player.isOnBarrel = false;
      player.barrelAttempts = 0;
      addLog(state, {
        playerId: player.id,
        action: 'BARREL_JUMP',
        data: { score: player.score },
        description: `${player.nickname} jumped off the barrel to ${player.score}`
      });
      continue;
    }

    // Немедленное скатывание: третий болт или провал своего заказа.
    if (boltTriggered.has(player.id)) {
      slideOffBarrel(state, player, 'third bolt');
      continue;
    }
    if (ctx.failedBidderId === player.id) {
      slideOffBarrel(state, player, 'failed bid');
      continue;
    }

    // Обычная неудача: очки раунда не начисляются, счёт остаётся на пороге.
    player.score = threshold;
    player.barrelAttempts = (player.barrelAttempts ?? 0) + 1;
    if (player.barrelAttempts >= attemptsLimit) {
      slideOffBarrel(state, player, `${attemptsLimit} failed rounds`);
    }
  }

  // 2. Вход на бочку: счёт достиг порога и игра ещё не выиграна.
  const candidates = state.players.filter(
    (p) => !p.isOnBarrel && p.score >= threshold && p.score < winScore
  );
  if (candidates.length === 0) return;

  // Одновременный вход двоих/троих: никто не остаётся на бочке.
  // Неудачная попытка засчитывается как скатывание: иначе игроки могли
  // бесконечно подходить к порогу вдвоём и не расходовать лимит скатываний
  // (в истории это выглядело как «4 захода на бочку вместо 3»).
  if (candidates.length > 1) {
    for (const p of candidates) {
      if (state.rules.barrelCapAtThreshold) p.score = threshold;
      addLog(state, {
        playerId: p.id,
        action: 'BARREL_SIMULTANEOUS',
        data: { score: p.score },
        description: `${p.nickname} reached the barrel together with others — nobody stays`
      });
      slideOffBarrel(state, p, 'reached the barrel together with others');
    }
    return;
  }

  const newcomer = candidates[0];
  if (state.rules.barrelCapAtThreshold) newcomer.score = threshold;

  // Только один на бочке: прежний сбивается (это тоже скатывание).
  if (state.rules.barrelOnlyOne) {
    for (const other of state.players) {
      if (other !== newcomer && other.isOnBarrel) {
        if (knockPenalty > 0) {
          slideOffBarrel(state, other, `knocked off by ${newcomer.nickname}`);
        } else {
          other.isOnBarrel = false;
          other.barrelAttempts = 0;
        }
      }
    }
  }

  newcomer.isOnBarrel = true;
  newcomer.barrelAttempts = 0;
  addLog(state, {
    playerId: newcomer.id,
    action: 'BARREL',
    data: { score: newcomer.score },
    description: `${newcomer.nickname} is now on the barrel at ${newcomer.score} points!`
  });
}

/**
 * Проверка конца игры и переход к следующему раунду (общая для подсчёта и росписи).
 */
function advanceToNextRound(newState: GameState): GameState {
  // Золотой кон: завершаем цикл после последней раздачи. Если за весь
  // цикл никто из заказчиков не выполнил заказ, по настройке создателя
  // либо обнуляем счёт и продолжаем обычную игру, либо начинаем
  // золотой кон заново. Обнуление должно произойти до проверки победы.
  if (newState.goldenKon) {
    const rounds = newState.rules.goldenKonRounds ?? 3;
    const currentRound = newState.goldenKonRound ?? 1;

    if (currentRound >= rounds) {
      const resolution = newState.rules.goldenKonResolution ?? 'normal';
      const failed = !newState.goldenKonSuccess;

      if (failed && (resolution === 'resetContinue' || resolution === 'resetRestart')) {
        resetScoresAfterGoldenKon(
          newState,
          `no bid was made in ${rounds} golden-kon rounds`
        );

        if (resolution === 'resetRestart') {
          startGoldenKonCycle(newState);
        } else {
          endGoldenKon(newState, 'reset');
        }
      } else {
        endGoldenKon(newState, failed ? 'normal' : 'success');
      }
    } else {
      newState.goldenKonRound = currentRound + 1;
      addLog(newState, {
        playerId: undefined,
        action: 'GOLDEN_KON',
        data: {
          cycle: newState.goldenKonCycles,
          round: newState.goldenKonRound,
          rounds,
          multiplier: newState.rules.goldenKonMultiplier ?? 2,
        },
        description: `Golden Kon active (round ${newState.goldenKonRound}/${rounds})`
      });
    }
  }

  const scores = newState.players.map(p => p.score);
  const gameOver = isGameOver(scores, newState.rules.need1005ToWin);

  if (gameOver.isOver) {
    newState.status = 'finished';
    newState.phase = GamePhase.ROUND_FINISHED;

    const winner = newState.players[gameOver.winnerIndex!];
    addLog(newState, {
      playerId: winner.id,
      action: 'GAME_OVER',
      data: { winner: winner.nickname, score: winner.score },
      description: `Game over! ${winner.nickname} wins with ${winner.score} points!`
    });

    newState.updatedAt = Date.now();
    return newState;
  }

  newState.roundNumber++;
  newState.dealerIndex = getNextPlayerIndex(newState.dealerIndex, newState.players.length);
  newState.status = 'waiting';

  const nextRoundState = startGame(newState);
  nextRoundState.roundNumber = newState.roundNumber;
  nextRoundState.dealerIndex = newState.dealerIndex;

  return nextRoundState;
}

/**
 * Роспись (write-off): заказчик отказывается от игры до сноса карт.
 * Соперники получают половину заказа (или 60), заказчик теряет заказ.
 * Счётчик росписей — на всю партию: за лимитную (третью) начисляется
 * штраф, после чего расписываться нельзя до конца партии.
 */
export function writeOff(gameState: GameState, playerId: string): GameState {
  if (gameState.phase !== GamePhase.GIVE_CARDS && gameState.phase !== GamePhase.DECLARE_FINAL_BID) {
    throw new Error('Write-off is allowed only before discarding cards');
  }
  if (playerId !== gameState.bidderId) {
    throw new Error('Only the bidder can write off');
  }
  if (!gameState.rules.writeOffEnabled) {
    throw new Error('Write-off is disabled by the game rules');
  }

  const newState = { ...gameState };
  const bidder = newState.players.find(p => p.id === playerId)!;
  const bid = newState.bid;
  const rules = newState.rules;

  const limit = rules.writeOffLimit ?? 0;
  const used = bidder.writeOffs ?? 0;
  // Во время золотого кона одна роспись идёт в счёт как две.
  const writeOffIncrement = newState.goldenKon ? 2 : 1;

  // Лимит росписей — на всю партию. Если прибавка на золотом кону
  // выводит за лимит, расписаться уже нельзя.
  if (limit > 0 && used + writeOffIncrement > limit) {
    throw new Error('Write-off limit reached for this game');
  }
  bidder.writeOffs = used + writeOffIncrement;
  const writeOffCount = bidder.writeOffs;

  // Штраф за лимитную (третью) роспись. Счётчик НЕ обнуляется:
  // росписи суммируются за партию, после штрафа роспись запрещена.
  let penalty = 0;
  if (limit > 0 && bidder.writeOffs >= limit) {
    penalty = rules.writeOffThirdPenalty ?? 0;
  }

  // Во время золотого кона роспись удваивается: и доля соперников,
  // и штраф, и вычет заказа у расписавшегося.
  const goldenMultiplier = goldenKonMultiplierFor(newState);
  penalty *= goldenMultiplier;

  // Доля соперников: половина заказа, округлённая вверх до 5.
  // Например, при росписи 105 соперники получают 55, а не 52.
  const share = (rules.writeOffOpponentsGet === '60'
    ? 60
    : Math.ceil(bid / 2 / 5) * 5) * goldenMultiplier;

  const barrelEnabled = rules.barrelEnabled;
  const threshold = rules.barrelAt;
  const attemptsLimit = rules.barrelAttempts ?? 3;
  const barrelHandled = new Set<string>();

  // Заказчик: на бочке его счёт не меняется (кроме скатывания после
  // исчерпания попыток или третьей росписи).
  if (barrelEnabled && bidder.isOnBarrel) {
    barrelHandled.add(bidder.id);
    bidder.score = threshold;
    bidder.barrelAttempts = (bidder.barrelAttempts ?? 0) + 1;

    const slideReason = bidder.barrelAttempts >= attemptsLimit
      ? `${attemptsLimit} failed rounds`
      : penalty > 0 ? 'third write-off' : null;
    if (slideReason) {
      slideOffBarrel(newState, bidder, slideReason);
    }
  } else {
    if (rules.writeOffBidderPays) {
      bidder.score -= bid * goldenMultiplier;
    }
    if (penalty > 0) {
      bidder.score -= penalty;
    }
  }

  // Соперники получают долю заказа. Игроки на бочке долю не получают:
  // их счёт остаётся на пороге, и попытка НЕ расходуется — они в этом
  // раунде не играли (роспись сделал другой игрок).
  const opponents = newState.players.filter(p => p.id !== playerId);
  for (const opp of opponents) {
    if (barrelEnabled && opp.isOnBarrel) {
      barrelHandled.add(opp.id);
      opp.score = threshold;
    } else {
      opp.score += share;
    }
  }

  // Новые игроки могли дойти до порога за счёт доли — вводим их на бочку.
  // Уже обработанных игроков на бочке не трогаем повторно.
  if (barrelEnabled) {
    applyBarrelRules(newState, new Map(), { skipBarrelPlayers: barrelHandled });
  }

  addLog(newState, {
    playerId,
    action: 'WRITE_OFF',
    data: { bid, share, penalty, count: writeOffCount, increment: writeOffIncrement, goldenKon: newState.goldenKon, multiplier: goldenMultiplier },
    description: `${bidder.nickname} wrote off the round (bid ${bid}); opponents get ${share} each` +
      (penalty ? `, penalty ${-penalty}` : '')
  });

  saveReplayEvent(newState.id, {
    timestamp: Date.now(),
    action: 'WRITE_OFF',
    data: { bidderId: playerId, bid, share, penalty, goldenKon: newState.goldenKon },
    gameStateSnapshot: { ...newState }
  });

  return advanceToNextRound(newState);
}

/**
 * Get all valid actions for a player in current state
 */
export function getValidActions(gameState: GameState, playerId: string): AnyGameAction[] {
  const actions: AnyGameAction[] = [];
  const playerIndex = gameState.players.findIndex(p => p.id === playerId);
  
  if (playerIndex === -1) return actions;
  
  const player = gameState.players[playerIndex];
  
  switch (gameState.phase) {
    case GamePhase.BIDDING:
      if (playerIndex === gameState.currentPlayerIndex) {
        // Can bid or pass
        const minBid = Math.max(100, gameState.bid + gameState.rules.biddingStep);
        const maxBid = gameState.rules.limitBidToMarriages
          ? 120 + marriagePointsInHand(player.hand, gameState.rules.aceMarriage)
          : 200;
        for (let bid = minBid; bid <= maxBid; bid += gameState.rules.biddingStep) {
          if (player.score > -120 || bid === 100) { // Dark bid rule
            actions.push({ type: 'BID', playerId, timestamp: Date.now(), amount: bid });
          }
        }
        actions.push({ type: 'PASS', playerId, timestamp: Date.now() });
      }
      break;
      
    case GamePhase.TRICK_PLAYING:
      if (playerIndex === gameState.currentPlayerIndex) {
        // Can play valid cards
        const validCards = getValidCards(player.hand, gameState.currentTrick, gameState.trumpSuit);
        validCards.forEach(card => {
          actions.push({ type: 'PLAY_CARD', playerId, timestamp: Date.now(), card });
        });
      }
      break;
  }
  
  return actions;
}

// Re-export helper functions
export { hasFourNines, hasLessThan14Points, hasMarriage } from './deck.js';
export { getMarriagePoints, getValidCards } from './trick.js';

/**
 * Save replay event for game replay system
 */
function saveReplayEvent(gameId: string, event: ReplayEvent): void {
  if (!replayEvents.has(gameId)) {
    replayEvents.set(gameId, []);
  }
  replayEvents.get(gameId)!.push(event);
}

/**
 * Get replay events for a game
 */
export function getReplayEvents(gameId: string): ReplayEvent[] {
  return replayEvents.get(gameId) || [];
}

/**
 * Clear replay events (for testing or game cleanup)
 */
export function clearReplayEvents(gameId: string): void {
  replayEvents.delete(gameId);
}

/**
 * Check if player can declare marriage during trick
 */
export function canDeclareMarriageInTrick(
  gameState: GameState,
  playerId: string
): { canDeclare: boolean; suit?: string; reason?: string } {
  const playerIndex = gameState.players.findIndex(p => p.id === playerId);
  if (playerIndex === -1) {
    return { canDeclare: false, reason: 'Player not found' };
  }
    
  const player = gameState.players[playerIndex];
    
  // Check if it's player's turn
  if (gameState.currentPlayerIndex !== playerIndex) {
    return { canDeclare: false, reason: 'Not your turn' };
  }
    
  // Check if in trick playing phase
  if (gameState.phase !== GamePhase.TRICK_PLAYING) {
    return { canDeclare: false, reason: 'Not in trick playing phase' };
  }
    
  // Check marriage from first trick rule
  if (!gameState.rules.marriageFromFirstTrick && player.tricksWon === 0) {
    return { canDeclare: false, reason: 'Cannot declare marriage before winning a trick' };
  }

  // Объявлять брак можно только когда игрок ведёт взятку
  // (первый в текущей взятке). Иначе масть козыря менялась бы
  // уже после начала розыгрыша текущей взятки.
  if (gameState.currentTrick.length > 0) {
    return { canDeclare: false, reason: 'Marriage can be declared only when leading a trick' };
  }
    
  // Check if player has a marriage in hand
  const suits: Suit[] = ['hearts', 'diamonds', 'clubs', 'spades'];
  let marriageSuit: Suit | undefined;
  
  for (const suit of suits) {
    if (hasMarriage(player.hand, suit)) {
      marriageSuit = suit;
      break;
    }
  }
  
  if (!marriageSuit) {
    return { canDeclare: false, reason: 'No marriage in hand' };
  }
    
  return { canDeclare: true, suit: marriageSuit };
}

/**
 * Declare marriage
 */
export function declareMarriage(
  gameState: GameState,
  playerId: string,
  suit: string
): GameState {
  const newState = { ...gameState };
  const playerIndex = newState.players.findIndex(p => p.id === playerId);
  const player = newState.players[playerIndex];
    
  // Validate marriage
  const validation = canDeclareMarriageInTrick(newState, playerId);
  if (!validation.canDeclare) {
    throw new Error(`Cannot declare marriage: ${validation.reason}`);
  }
    
  // Calculate marriage points (declaring new trump)
  const points = getMarriagePoints(suit as Suit);
  
  // Add points to player's marriage points (not total score)
  player.marriagePoints += points;
  // Store the suit of the marriage to check if K/Q is played first
  player.marriageSuit = suit as Suit;
  
  // Declare this suit as new trump (replaces previous trump)
  newState.trumpSuit = suit as Suit;
  newState.trumpDeclarerId = playerId;
    
  addLog(newState, {
    playerId,
    action: 'MARRIAGE_DECLARED',
    data: { suit, points, trumpSuit: newState.trumpSuit },
    description: `Player ${player.nickname} declared marriage in ${suit} (${points} points). Trump is now ${newState.trumpSuit}`
  });
    
  newState.updatedAt = Date.now();
  return newState;
}
