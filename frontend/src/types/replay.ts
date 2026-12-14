// Local type definitions (since frontend can't directly import from game-engine)
export interface Card {
  suit: string;
  rank: string;
  value: number;
}

export interface PlayerState {
  id: string;
  nickname: string;
  score: number;
  hand: Card[];
  tricksWon: number;
  isOnBarrel: boolean;
  barrelAttempts: number;
  bolts: number;
  penalties: number;
  declaredTrump?: string;
}

export interface Trick {
  cards: any[];
  winnerId: string;
  points: number;
}

export interface GameState {
  id: string;
  status: string;
  phase: string;
  players: PlayerState[];
  dealerIndex: number;
  currentPlayerIndex: number;
  bid: number;
  bidderId: string | null;
  passCount: number;
  trumpSuit: string | null;
  tricks: Trick[];
  currentTrick: any[];
  talon: Card[];
  discard: Card[];
  roundNumber: number;
  goldenKon: boolean;
  goldenKonRound?: number;
  goldenKonSuccess?: boolean;
  goldenKonCycles?: number;
  rules: any;
  logs: any[];
  createdAt: number;
  updatedAt: number;
}

export interface ReplayLog {
  id: string;
  gameId: string;
  playerId: string | null;
  action: string;
  data: any;
  state: GameState | null;
  timestamp: string;
  description?: string;
  roundId?: string | null;
}

export interface ReplayPlayer extends PlayerState {
  // Additional UI state if needed
}

export interface ReplayControlsProps {
  currentStep: number;
  totalSteps: number;
  isPlaying: boolean;
  playbackSpeed: number;
  onPlayPause: () => void;
  onStop: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onGoToStart: () => void;
  onGoToEnd: () => void;
  onSeek: (step: number) => void;
  onSpeedChange: (speed: number) => void;
}

export interface ReplayTableProps {
  gameState: GameState | null;
  currentStep: number;
  totalSteps: number;
  logs: ReplayLog[];
}

export type PlaybackSpeed = 500 | 1000 | 2000 | 5000; // ms per step