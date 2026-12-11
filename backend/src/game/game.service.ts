import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { 
  createGameState, 
  startGame, 
  placeBid, 
  passBid, 
  playCard, 
  takeTalon, 
  giveCards,
  declareFinalBid,
  writeOff,
  requestTalonRedeal,
  declareMarriage,
  getReplayEvents,
  clearReplayEvents,
} from '../../../game-engine/src/game-engine.js';
import { GameState, RuleSet } from '../../../game-engine/src/types.js';

@Injectable()
export class GameService {
  private readonly logger = new Logger(GameService.name);
  
  // In-memory storage for active games (in production, use Redis)
  private activeGames: Map<string, GameState> = new Map();
  
  constructor(private prisma: PrismaService) {}
  
  /**
   * Set game state in memory
   */
  setGameState(id: string, state: GameState): void {
    this.activeGames.set(id, state);
  }
  
  /**
   * Update rules of a game before it starts (creator only, checked in gateway).
   * Persists to memory and to the database record.
   */
  async updateRules(gameId: string, rules: Partial<RuleSet>): Promise<GameState | null> {
    const gameState = this.activeGames.get(gameId);
    if (!gameState) return null;

    gameState.rules = { ...gameState.rules, ...rules };
    gameState.updatedAt = Date.now();
    this.activeGames.set(gameId, gameState);

    try {
      await this.prisma.game.update({
        where: { id: gameId },
        data: { rules: gameState.rules as any },
      });
    } catch (e) {
      this.logger.warn(`Could not persist rules for ${gameId}: ${(e as Error).message}`);
    }

    return gameState;
  }

  /**
   * Get the active games map (for syncing with gateway)
   */
  getActiveGamesMap(): Map<string, GameState> {
    return this.activeGames;
  }

  /**
   * Create a new game
   */
  async createGame(creatorId: string, rules?: Partial<RuleSet>) {
    const gameState = createGameState(`game_${Date.now()}`, [
      { id: creatorId, nickname: 'Creator' },
    ], rules);

    // Save to database
    const game = await this.prisma.game.create({
      data: {
        status: 'waiting',
        rules: rules as any,
      },
    });

    // Store in memory
    gameState.id = game.id;
    this.activeGames.set(game.id, gameState);

    return game;
  }

  /**
   * Join an existing game
   */
  async joinGame(gameId: string, userId: string, nickname: string) {
    let gameState = this.activeGames.get(gameId);

    if (!gameState) {
      // Load from database
      const game = await this.prisma.game.findUnique({
        where: { id: gameId },
        include: { players: true },
      });

      if (!game) {
        throw new Error('Game not found');
      }

      // Reconstruct game state from DB
      // This is simplified - in reality, you'd reconstruct from saved state
      gameState = createGameState(gameId, game.players.map(p => ({
        id: p.userId,
        nickname,
      })), game.rules as any);
      
      this.activeGames.set(gameId, gameState);
    }

    // Add player if not already in game
    if (!gameState.players.find(p => p.id === userId)) {
      gameState.players.push({
        id: userId,
        nickname,
        score: 0,
        hand: [],
        tricksWon: 0,
        isOnBarrel: false,
        barrelAttempts: 0,
        bolts: 0,
        penalties: 0,
        marriagePoints: 0,
      });
    }

    return gameState;
  }

  /**
   * Get game state
   */
  getGameState(gameId: string): GameState | undefined {
    return this.activeGames.get(gameId);
  }

  /**
   * Get all active games
   */
  getAllGames(): Array<{
    id: string;
    status: string;
    currentRound: number;
    players: { id: string; nickname: string }[];
  }> {
    const games: Array<{
      id: string;
      status: string;
      currentRound: number;
      players: { id: string; nickname: string }[];
    }> = [];

    for (const [id, state] of this.activeGames.entries()) {
      games.push({
        id: state.id,
        status: state.status,
        currentRound: state.roundNumber,
        players: state.players.map(p => ({ id: p.id, nickname: p.nickname })),
      });
    }

    return games;
  }

  /**
   * Start a new round
   */
  startRound(gameId: string): GameState {
    const gameState = this.activeGames.get(gameId);
    if (!gameState) {
      throw new Error('Game not found');
    }

    const newState = startGame(gameState);
    this.activeGames.set(gameId, newState);
    
    // Log to database with state snapshot
    this.logAction(gameId, undefined, 'GAME_STARTED', { round: newState.roundNumber }, newState);
    
    return newState;
  }

  /**
   * Place a bid
   */
  placeBid(gameId: string, playerId: string, amount: number): GameState {
    const gameState = this.activeGames.get(gameId);
    if (!gameState) {
      throw new Error('Game not found');
    }

    const newState = placeBid(gameState, playerId, amount);
    this.activeGames.set(gameId, newState);
    
    this.logAction(gameId, playerId, 'BID', { amount }, newState);
    
    return newState;
  }

  /**
   * Pass bid
   */
  passBid(gameId: string, playerId: string): GameState {
    const gameState = this.activeGames.get(gameId);
    if (!gameState) {
      throw new Error('Game not found');
    }

    const newState = passBid(gameState, playerId);
    this.activeGames.set(gameId, newState);
    
    this.logAction(gameId, playerId, 'PASS', {}, newState);
    
    return newState;
  }

  /**
   * Play a card
   */
  playCard(gameId: string, playerId: string, card: any): GameState {
    const gameState = this.activeGames.get(gameId);
    if (!gameState) {
      throw new Error('Game not found');
    }

    const newState = playCard(gameState, playerId, card);
    this.activeGames.set(gameId, newState);
    
    this.logAction(gameId, playerId, 'PLAY_CARD', { card }, newState);
    
    return newState;
  }

  /**
   * Log game action to database with full state snapshot
   */
  private async logAction(
    gameId: string, 
    playerId: string | undefined, 
    action: string, 
    data: any,
    state?: GameState
  ) {
    try {
      // ВАЖНО: храним только компактную сводку, а не полный снимок игры.
      // Раньше сюда писался весь GameState на каждое действие: лог-таблица
      // разрасталась до сотен МБ, а необработанные промисы держали снимки
      // в памяти → OOM-kill бэкенда на длинной партии.
      const summary = state
        ? {
            round: state.roundNumber,
            phase: state.phase,
            bid: state.bid,
            bidderId: state.bidderId,
            trumpSuit: state.trumpSuit,
            currentPlayerIndex: state.currentPlayerIndex,
            scores: Object.fromEntries(state.players.map((p) => [p.nickname, p.score])),
          }
        : undefined;

      await this.prisma.gameLog.create({
        data: {
          gameId,
          playerId,
          action,
          data,
          state: summary as any,
          timestamp: new Date(),
        },
      });
    } catch (error) {
      this.logger.error('Failed to log action', error);
    }
  }

  /**
   * Get game logs for replay
   */
  async getGameLogs(gameId: string) {
    return this.prisma.gameLog.findMany({
      where: { gameId },
      orderBy: { timestamp: 'asc' },
    });
  }

  /**
   * Declare marriage during trick
   */
  declareMarriage(gameId: string, playerId: string, suit: string): GameState {
    const gameState = this.activeGames.get(gameId);
    if (!gameState) {
      throw new Error('Game not found');
    }

    const newState = declareMarriage(gameState, playerId, suit);
    this.activeGames.set(gameId, newState);
    
    this.logAction(gameId, playerId, 'MARRIAGE_DECLARED', { suit }, newState);
    
    return newState;
  }

  /**
   * Give cards to opponents after taking talon
   */
  giveCards(gameId: string, playerId: string, cards: any[], targetPlayerIds: string[]): GameState {
    const gameState = this.activeGames.get(gameId);
    if (!gameState) {
      throw new Error('Game not found');
    }

    const newState = giveCards(gameState, playerId, cards, targetPlayerIds);
    this.activeGames.set(gameId, newState);
    
    this.logAction(gameId, playerId, 'GIVE_CARDS', { cards, targetPlayerIds }, newState);
    
    return newState;
  }

  /**
   * Пересдача по требованию победителя торгов (прикуп меньше 5 очков).
   */
  requestTalonRedeal(gameId: string, playerId: string): GameState {
    const gameState = this.activeGames.get(gameId);
    if (!gameState) {
      throw new Error('Game not found');
    }

    const newState = requestTalonRedeal(gameState, playerId);
    this.activeGames.set(gameId, newState);

    this.logAction(gameId, playerId, 'REDEAL_TALON', {}, newState);

    return newState;
  }

  /**
   * Take talon (winning bidder)
   */
  takeTalon(gameId: string, playerId: string): GameState {
    const gameState = this.activeGames.get(gameId);
    if (!gameState) {
      throw new Error('Game not found');
    }

    const newState = takeTalon(gameState, playerId);
    this.activeGames.set(gameId, newState);
    
    this.logAction(gameId, playerId, 'TAKE_TALON', { playerId }, newState);
    
    return newState;
  }

  /**
   * Write off the round (роспись) before discarding cards.
   */
  writeOff(gameId: string, playerId: string): GameState {
    const gameState = this.activeGames.get(gameId);
    if (!gameState) {
      throw new Error('Game not found');
    }

    const newState = writeOff(gameState, playerId);
    this.activeGames.set(gameId, newState);

    this.logAction(gameId, playerId, 'WRITE_OFF', {}, newState);

    return newState;
  }

  /**
   * Declare final bid
   */
  declareFinalBid(gameId: string, playerId: string, amount: number): GameState {
    const gameState = this.activeGames.get(gameId);
    if (!gameState) {
      throw new Error('Game not found');
    }

    const newState = declareFinalBid(gameState, playerId, amount);
    this.activeGames.set(gameId, newState);
    
    this.logAction(gameId, playerId, 'DECLARE_FINAL_BID', { amount }, newState);
    
    return newState;
  }

  /**
   * Get replay events for a game
   */
  getReplay(gameId: string) {
    return getReplayEvents(gameId);
  }

  /**
   * Clear replay events (for testing)
   */
  clearReplay(gameId: string): void {
    clearReplayEvents(gameId);
  }
}