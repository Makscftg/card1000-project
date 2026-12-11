// ============================================
// Deck utilities for Thousand card game
// ============================================

import { Card, Suit, Rank, CARD_VALUES } from './types.js';

// All suits in the game
export const SUITS: Suit[] = ['hearts', 'diamonds', 'clubs', 'spades'];

// All ranks in the game
export const RANKS: Rank[] = ['9', 'J', 'Q', 'K', '10', 'A'];

/**
 * Create a new deck with all 24 cards
 */
export function createDeck(): Card[] {
  const deck: Card[] = [];
  
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({
        suit,
        rank,
        value: CARD_VALUES[rank]
      });
    }
  }
  
  return deck;
}

/**
 * Fisher-Yates shuffle algorithm
 */
export function shuffleDeck(deck: Card[]): Card[] {
  const shuffled = [...deck];
  
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  
  return shuffled;
}

/**
 * Create and shuffle a new deck
 */
export function createShuffledDeck(): Card[] {
  return shuffleDeck(createDeck());
}

/**
 * Deal cards to players
 * @param deck - shuffled deck
 * @param numPlayers - number of players
 * @param cardsPerPlayer - cards per player
 * @returns { talon: Card[], hands: Card[][] }
 */
export function dealCards(
  deck: Card[], 
  numPlayers: number, 
  cardsPerPlayer: number
): { talon: Card[], hands: Card[][] } {
  const totalCardsNeeded = numPlayers * cardsPerPlayer + 3; // +3 for talon
  
  if (deck.length < totalCardsNeeded) {
    throw new Error(`Not enough cards in deck. Need ${totalCardsNeeded}, have ${deck.length}`);
  }
  
  const hands: Card[][] = Array.from({ length: numPlayers }, () => []);
  
  // Deal cards in batches (standard dealing order)
  // Each player gets 1 card at a time, 7 rounds = 7 cards each
  // Then 3 cards to talon
  let deckIndex = 0;
  
  // Deal 7 cards to each player
  for (let round = 0; round < cardsPerPlayer; round++) {
    for (let player = 0; player < numPlayers; player++) {
      hands[player].push(deck[deckIndex++]);
    }
  }
  
  // Remaining 3 cards go to talon
  const talon = deck.slice(deckIndex, deckIndex + 3);
  
  return { talon, hands };
}

/**
 * Sort cards in hand (by suit, then by rank)
 */
export function sortHand(hand: Card[]): Card[] {
  const suitOrder: Record<Suit, number> = {
    hearts: 0,
    diamonds: 1,
    clubs: 2,
    spades: 3
  };
  
  const rankOrder: Record<Rank, number> = {
    '9': 0,
    'J': 1,
    'Q': 2,
    'K': 3,
    '10': 4,
    'A': 5
  };
  
  return [...hand].sort((a, b) => {
    const suitDiff = suitOrder[a.suit] - suitOrder[b.suit];
    if (suitDiff !== 0) return suitDiff;
    return rankOrder[a.rank] - rankOrder[b.rank];
  });
}

/**
 * Get card display string (e.g., "K♥", "10♠")
 */
export function cardToString(card: Card): string {
  const suitSymbols: Record<Suit, string> = {
    hearts: '♥',
    diamonds: '♦',
    clubs: '♣',
    spades: '♠'
  };
  
  return `${card.rank}${suitSymbols[card.suit]}`;
}

/**
 * Check if two cards are equal
 */
export function cardsEqual(a: Card, b: Card): boolean {
  return a.suit === b.suit && a.rank === b.rank;
}

/**
 * Check if hand contains a card
 */
export function handContainsCard(hand: Card[], card: Card): boolean {
  return hand.some(c => cardsEqual(c, card));
}

/**
 * Remove card from hand
 */
export function removeCardFromHand(hand: Card[], card: Card): Card[] {
  const index = hand.findIndex(c => cardsEqual(c, card));
  if (index === -1) {
    throw new Error('Card not found in hand');
  }
  
  const newHand = [...hand];
  newHand.splice(index, 1);
  return newHand;
}

/**
 * Get all cards of a specific suit from hand
 */
export function getCardsOfSuit(hand: Card[], suit: Suit): Card[] {
  return hand.filter(card => card.suit === suit);
}

/**
 * Check if hand has any cards of a specific suit
 */
export function hasSuit(hand: Card[], suit: Suit): boolean {
  return hand.some(card => card.suit === suit);
}

/**
 * Check if hand has any trump cards
 */
export function hasTrump(hand: Card[], trumpSuit: Suit): boolean {
  return hasSuit(hand, trumpSuit);
}

/**
 * Calculate points in hand
 */
export function calculateHandPoints(hand: Card[]): number {
  return hand.reduce((sum, card) => sum + card.value, 0);
}

/**
 * Check for automatic redeal conditions (4 nines)
 */
export function hasFourNines(hand: Card[]): boolean {
  const nines = hand.filter(card => card.rank === '9');
  return nines.length >= 4;
}

/**
 * Check if hand has less than 14 points (automatic redeal)
 */
export function hasLessThan14Points(hand: Card[]): boolean {
  return calculateHandPoints(hand) < 14;
}

/**
 * Get all marriages in a hand
 */
export function getMarriages(hand: Card[]): { suit: Suit, hasKing: boolean, hasQueen: boolean }[] {
  const marriages: { suit: Suit, hasKing: boolean, hasQueen: boolean }[] = [];
  
  for (const suit of SUITS) {
    const suitCards = getCardsOfSuit(hand, suit);
    const hasKing = suitCards.some(card => card.rank === 'K');
    const hasQueen = suitCards.some(card => card.rank === 'Q');
    
    if (hasKing || hasQueen) {
      marriages.push({ suit, hasKing, hasQueen });
    }
  }
  
  return marriages;
}

/**
 * Check if hand has a complete marriage (king + queen)
 */
export function hasMarriage(hand: Card[], suit: Suit): boolean {
  const suitCards = getCardsOfSuit(hand, suit);
  const hasKing = suitCards.some(card => card.rank === 'K');
  const hasQueen = suitCards.some(card => card.rank === 'Q');
  return hasKing && hasQueen;
}