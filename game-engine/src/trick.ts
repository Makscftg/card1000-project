// ============================================
// Trick resolution and validation for Thousand
// ============================================

import { Card, CardInTrick, Suit, Rank, MARRIAGE_POINTS } from './types.js';
import { hasSuit, getCardsOfSuit } from './deck.js';

// Card strength for comparison (higher = stronger)
const RANK_STRENGTH: Record<Rank, number> = {
  '9': 0,
  'J': 1,
  'Q': 2,
  'K': 3,
  '10': 4,
  'A': 5
};

/**
 * Get the strength of a card considering trump
 */
export function getCardStrength(card: Card, trumpSuit: Suit | null): number {
  let strength = RANK_STRENGTH[card.rank];
  
  // Trump cards get a massive boost
  if (trumpSuit && card.suit === trumpSuit) {
    strength += 100;
  }
  
  return strength;
}

/**
 * Determine the winner of a trick
 * @param cards - cards played in the trick
 * @param trumpSuit - current trump suit (can be null)
 * @param leadSuit - the suit that was led
 * @returns playerId of the winner
 */
export function determineTrickWinner(
  cards: CardInTrick[],
  trumpSuit: Suit | null,
  leadSuit: Suit
): string {
  if (cards.length === 0) {
    throw new Error('Cannot determine winner of empty trick');
  }
  
  if (cards.length === 1) {
    return cards[0].playerId;
  }
  
  // First, find all trump cards (if any)
  const trumpCards = cards.filter(c => trumpSuit && c.card.suit === trumpSuit);
  
  if (trumpCards.length > 0) {
    // Trump was played - highest trump wins
    let winnerIndex = -1;
    let highestStrength = -1;
    
    for (let i = 0; i < cards.length; i++) {
      if (cards[i].card.suit === trumpSuit) {
        const strength = getCardStrength(cards[i].card, trumpSuit);
        if (strength > highestStrength) {
          highestStrength = strength;
          winnerIndex = i;
        }
      }
    }
    
    return cards[winnerIndex].playerId;
  }
  
  // No trumps played - highest card of lead suit wins
  let winnerIndex = -1;
  let highestStrength = -1;
  
  for (let i = 0; i < cards.length; i++) {
    if (cards[i].card.suit === leadSuit) {
      const strength = getCardStrength(cards[i].card, trumpSuit);
      if (strength > highestStrength) {
        highestStrength = strength;
        winnerIndex = i;
      }
    }
  }
  
  // If no one played lead suit (all were void), first card wins
  if (winnerIndex === -1) {
    return cards[0].playerId;
  }
  
  return cards[winnerIndex].playerId;
}

/**
 * Calculate points in a trick
 */
export function calculateTrickPoints(cards: CardInTrick[]): number {
  return cards.reduce((sum, cardInTrick) => sum + cardInTrick.card.value, 0);
}

/**
 * Validate if a card can be played (basic validation)
 */
export function canPlayCard(
  card: Card,
  hand: Card[],
  currentTrick: CardInTrick[],
  trumpSuit: Suit | null
): { valid: boolean; reason?: string } {
  // Check if player has the card
  const hasCard = hand.some(c => c.suit === card.suit && c.rank === card.rank);
  if (!hasCard) {
    return { valid: false, reason: 'Card not in hand' };
  }
  
  // If trick is empty, any card can be played
  if (currentTrick.length === 0) {
    return { valid: true };
  }
  
  // Get the lead suit
  const leadCard = currentTrick[0].card;
  const leadSuit = leadCard.suit;
  
  // Check if player has the lead suit
  const hasLeadSuit = hasSuit(hand, leadSuit);
  
  // If player has lead suit, they must follow it
  if (hasLeadSuit) {
    if (card.suit !== leadSuit) {
      return { valid: false, reason: `Must follow lead suit ${leadSuit}` };
    }
    return { valid: true };
  }
  
  // Player doesn't have lead suit
  // Check if they have trump
  if (trumpSuit) {
    const hasTrump = hasSuit(hand, trumpSuit);
    
    if (hasTrump) {
      // If player has trump, they must play it
      if (card.suit !== trumpSuit) {
        return { valid: false, reason: `Must play trump ${trumpSuit}` };
      }
      return { valid: true };
    }
  }
  
  // No lead suit and no trump (or no trump declared) - can play anything
  return { valid: true };
}

/**
 * Get all valid cards that can be played
 */
export function getValidCards(
  hand: Card[],
  currentTrick: CardInTrick[],
  trumpSuit: Suit | null
): Card[] {
  if (currentTrick.length === 0) {
    // First card in trick - can play anything
    return [...hand];
  }
  
  const leadCard = currentTrick[0].card;
  const leadSuit = leadCard.suit;
  const hasLeadSuit = hasSuit(hand, leadSuit);
  const hasTrump = trumpSuit ? hasSuit(hand, trumpSuit) : false;
  
  // Must follow suit if possible
  if (hasLeadSuit) {
    return getCardsOfSuit(hand, leadSuit);
  }
  
  // Must play trump if has it and no lead suit
  if (hasTrump && trumpSuit) {
    return getCardsOfSuit(hand, trumpSuit);
  }
  
  // Can play anything
  return [...hand];
}

/**
 * Get points for a marriage (declaring new trump)
 */
export function getMarriagePoints(suit: Suit): number {
  return MARRIAGE_POINTS[suit];
}

/**
 * Check if player can declare marriage
 */
export function canDeclareMarriage(
  playerId: string,
  hand: Card[],
  gameState: {
    currentPlayerIndex: number;
    players: { id: string; tricksWon: number }[];
    trumpSuit: Suit | null;
    currentTrick: CardInTrick[];
    tricksWon: number;
    phase: string;
    rules: { marriageFromFirstTrick: boolean };
  }
): { canDeclare: boolean; reason?: string } {
  // Check if it's this player's turn
  const currentPlayer = gameState.players[gameState.currentPlayerIndex];
  if (currentPlayer.id !== playerId) {
    return { canDeclare: false, reason: 'Not your turn' };
  }
  
  // Must have at least one trick (unless rules allow from first)
  const player = gameState.players.find(p => p.id === playerId);
  const tricksWon = player?.tricksWon ?? 0;
  
  if (!gameState.rules.marriageFromFirstTrick && tricksWon === 0) {
    return { canDeclare: false, reason: 'Must win at least one trick first' };
  }
  
  // Check if player has a complete marriage in hand
  const suits = ['hearts', 'diamonds', 'clubs', 'spades'] as Suit[];
  for (const suit of suits) {
    const suitCards = getCardsOfSuit(hand, suit);
    const hasKing = suitCards.some(c => c.rank === 'K');
    const hasQueen = suitCards.some(c => c.rank === 'Q');
    
    if (hasKing && hasQueen) {
      return { canDeclare: true };
    }
  }
  
  return { canDeclare: false, reason: 'No marriage in hand' };
}

/**
 * Validate a bid amount
 */
export function isValidBid(
  currentBid: number,
  newBid: number,
  biddingStep: number,
  playerScore: number,
  maxBid: number = 200
): { valid: boolean; reason?: string } {
  // Cannot bid if score is <= -120 (dark bid rule)
  // Exception: player can open bidding with 100 (when currentBid === 0)
  if (playerScore <= -120 && !(currentBid === 0 && newBid === 100)) {
    return { valid: false, reason: 'Cannot bid with score <= -120' };
  }
  
  // Minimum bid is 100
  if (newBid < 100) {
    return { valid: false, reason: 'Minimum bid is 100' };
  }
  
  // Bid must be higher than current
  if (newBid <= currentBid) {
    return { valid: false, reason: 'Bid must be higher than current' };
  }
  
  // Bid must be in increments of biddingStep
  const increment = newBid - currentBid;
  if (increment % biddingStep !== 0) {
    return { valid: false, reason: `Bid must increase by ${biddingStep}` };
  }
  
  // Максимальная ставка ограничена правилами (120 + марьяжи).
  if (newBid > maxBid) {
    return { valid: false, reason: `Bid cannot exceed ${maxBid}` };
  }
  
  return { valid: true };
}

/**
 * Calculate round scores for all players
 */
export function calculateRoundScores(
  gameState: {
    players: {
      id: string;
      score: number;
      tricksWon: number;
      tricks: { cards: { card: { value: number } }[] }[];
    }[];
    bidderId: string | null;
    bid: number;
    trumpSuit: Suit | null;
    rules: {
      barrelAt: number;
      need1005ToWin: boolean;
      roundTo5ForNonBidder: boolean;
    };
  }
): Map<string, number> {
  const scores = new Map<string, number>();
  
  // Calculate points from tricks for each player
  for (const player of gameState.players) {
    let trickPoints = 0;
    
    // Sum up all points from tricks won
    for (const trick of player.tricks) {
      for (const card of trick.cards) {
        trickPoints += card.card.value;
      }
    }
    
    // Round to nearest 5 for non-bidder (if rule enabled)
    if (gameState.rules.roundTo5ForNonBidder && player.id !== gameState.bidderId) {
      trickPoints = Math.round(trickPoints / 5) * 5;
    }
    
    scores.set(player.id, trickPoints);
  }
  
  return scores;
}

/**
 * Check if bidding is complete (two players have passed)
 */
export function isBiddingComplete(
  currentBid: number,
  passCount: number,
  numPlayers: number
): boolean {
  // Bidding ends when numPlayers - 1 players have passed
  // (meaning one player hasn't passed - the current high bidder)
  return passCount >= numPlayers - 1 && currentBid > 0;
}

/**
 * Get the next player index (clockwise)
 */
export function getNextPlayerIndex(currentIndex: number, numPlayers: number): number {
  return (currentIndex + 1) % numPlayers;
}

/**
 * Get the previous player index (counter-clockwise)
 */
export function getPreviousPlayerIndex(currentIndex: number, numPlayers: number): number {
  return (currentIndex - 1 + numPlayers) % numPlayers;
}

/**
 * Check if game is over (someone reached 1000+)
 */
export function isGameOver(
  scores: number[],
  need1005ToWin: boolean
): { isOver: boolean; winnerIndex?: number } {
  const winScore = need1005ToWin ? 1005 : 1000;
  
  for (let i = 0; i < scores.length; i++) {
    if (scores[i] >= winScore) {
      return { isOver: true, winnerIndex: i };
    }
  }
  
  return { isOver: false };
}