import { 
  WebSocketGateway, 
  WebSocketServer, 
  OnGatewayConnection, 
  OnGatewayDisconnect,
  SubscribeMessage,
  ConnectedSocket,
  MessageBody
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Logger, Injectable, OnModuleInit } from '@nestjs/common';
import { GameService } from './game/game.service';
import { 
  getReplayEvents,
  canDeclareMarriageInTrick
} from '../../game-engine/src/game-engine.js';
import {
  chooseBid,
  chooseCard,
  chooseDiscard,
  chooseFinalBid,
  chooseMarriage,
} from '../../game-engine/src/strategy.js';
import { getValidCards } from '../../game-engine/src/trick.js';
import { GameState, GamePhase } from '../../game-engine/src/types.js';

@WebSocketGateway({
  cors: {
    origin: '*',
  },
  namespace: '/game',
})
export class AppGateway implements OnGatewayConnection, OnGatewayDisconnect, OnModuleInit {
  @WebSocketServer()
  server: Server;
  
  private readonly logger = new Logger('AppGateway');
  
  // Store player socket mappings
  private playerSockets: Map<string, string> = new Map(); // playerId -> socketId
  private socketPlayers: Map<string, string> = new Map(); // socketId -> playerId
  
  // Store bot timeouts
  private botTimeouts: Map<string, NodeJS.Timeout> = new Map();

  constructor(private gameService: GameService) {}

  onModuleInit() {
    this.logger.log('AppGateway initialized');
  }

  handleConnection(client: Socket) {
    this.logger.log(`Client connected: ${client.id}`);
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
    
    // Handle player disconnection
    const playerId = this.socketPlayers.get(client.id);
    if (playerId) {
      this.playerSockets.delete(playerId);
      this.socketPlayers.delete(client.id);
      this.logger.log(`Player ${playerId} disconnected`);
    }
  }

  @SubscribeMessage('join_game')
  async handleJoinGame(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { gameId: string; playerId: string; nickname: string }
  ) {
    this.logger.log(`Player ${data.nickname} (${data.playerId}) joining game ${data.gameId}`);
    
    // Join the game room for broadcasting
    client.join(data.gameId);
    
    // Map player to socket
    this.playerSockets.set(data.playerId, client.id);
    this.socketPlayers.set(client.id, data.playerId);
    
    // Get game state from service
    let gameState = this.gameService.getGameState(data.gameId);
    
    if (!gameState) {
      client.emit('error', { message: 'Game not found' });
      return { event: 'error', data: { message: 'Game not found' } };
    }
    
    // Add player to game if not already in it
    const existingPlayer = gameState.players.find(p => p.id === data.playerId);
    if (!existingPlayer) {
      gameState.players.push({
        id: data.playerId,
        nickname: data.nickname,
        score: 0,
        hand: [],
        tricksWon: 0,
        isOnBarrel: false,
        barrelAttempts: 0,
        bolts: 0,
        penalties: 0,
        marriagePoints: 0
      });
      this.gameService.setGameState(data.gameId, gameState);
      this.logger.log(`Added player ${data.nickname} to game ${data.gameId}`);
    } else {
      // Update nickname if needed
      existingPlayer.nickname = data.nickname;
    }
    
    // Send current game state to the player
    client.emit('game_state', gameState);
    
    // Broadcast updated game state to all players in the game
    this.broadcastGameState(data.gameId);
    
    return { event: 'joined_game', data: { success: true, gameId: data.gameId } };
  }

  /**
   * Broadcast game state to all connected players in a game
   */
  private broadcastGameState(gameId: string): void {
    const gameState = this.gameService.getGameState(gameId);
    if (!gameState) return;
    
    // Send to all connected players
    for (const player of gameState.players) {
      const socketId = this.playerSockets.get(player.id);
      if (socketId) {
        this.server.to(socketId).emit('game_state', gameState);
      }
    }
  }

  @SubscribeMessage('update_rules')
  async handleUpdateRules(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { gameId: string; playerId: string; rules: any }
  ) {
    const gameState = this.gameService.getGameState(data.gameId);
    if (!gameState) return { event: 'error', data: { message: 'Game not found' } };
    if (gameState.phase !== GamePhase.WAITING) {
      return { event: 'error', data: { message: 'Rules are locked after the game starts' } };
    }
    // Менять настройки может только создатель стола (первый игрок).
    if (gameState.players[0]?.id !== data.playerId) {
      return { event: 'error', data: { message: 'Only the game creator can change rules' } };
    }
    await this.gameService.updateRules(data.gameId, data.rules);
    this.broadcastGameState(data.gameId);
    this.logger.log(`Rules updated for game ${data.gameId}`);
    return { event: 'rules_updated', data: { success: true } };
  }

  @SubscribeMessage('start_game')
  handleStartGame(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { gameId: string }
  ) {
    this.logger.log(`Starting game ${data.gameId}`);
    
    let gameState = this.gameService.getGameState(data.gameId);
    if (!gameState) {
      client.emit('error', { message: 'Game not found' });
      return;
    }
    
    // Check minimum players (need at least 3 for Thousand)
    if (gameState.players.length < 3) {
      const needed = 3 - gameState.players.length;
      this.addBots(gameState, needed);
      this.logger.log(`Added ${needed} bots to game ${data.gameId}`);
    }
    
    // Clear any existing bot timeouts
    const existingTimeout = this.botTimeouts.get(data.gameId);
    if (existingTimeout) {
      clearTimeout(existingTimeout);
    }
    
    // Use service method to start game (saves state to DB)
    const newState = this.gameService.startRound(data.gameId);
    
    // Broadcast new state to all players
    this.broadcastGameState(data.gameId);
    
    // Start bot AI if it's a bot's turn
    this.scheduleBotAction(data.gameId);
  }

  /**
   * Add bot players to fill the game
   */
  private addBots(gameState: GameState, count: number): void {
    const botNames = ['Bot Alice', 'Bot Bob', 'Bot Charlie', 'Bot Diana'];
    const existingBots = gameState.players.filter(p => p.id.startsWith('bot_')).length;
    
    for (let i = 0; i < count && (existingBots + i) < botNames.length; i++) {
      const botId = `bot_${Date.now()}_${i}`;
      gameState.players.push({
        id: botId,
        nickname: botNames[existingBots + i],
        score: 0,
        hand: [],
        tricksWon: 0,
        isOnBarrel: false,
        barrelAttempts: 0,
        bolts: 0,
        penalties: 0,
        marriagePoints: 0
      });
      this.logger.log(`Added bot: ${botNames[existingBots + i]} (${botId})`);
    }
  }

  /**
   * Schedule a bot action if it's a bot's turn
   */
  private scheduleBotAction(gameId: string, delay: number = 1000): void {
    // Clear any existing timeout for this game
    const existingTimeout = this.botTimeouts.get(gameId);
    if (existingTimeout) {
      clearTimeout(existingTimeout);
    }
    
    const timeout = setTimeout(() => {
      this.processBotTurn(gameId);
    }, delay);
    
    this.botTimeouts.set(gameId, timeout);
  }

  /**
   * Process bot's turn
   */
  private processBotTurn(gameId: string): void {
    const gameState = this.gameService.getGameState(gameId);
    if (!gameState) return;
    
    const currentPlayer = gameState.players[gameState.currentPlayerIndex];
    
    // Check if current player is a bot
    if (!currentPlayer.id.startsWith('bot_')) {
      return; // Not a bot's turn
    }
    
    this.logger.log(`Bot ${currentPlayer.nickname} taking turn in phase: ${gameState.phase}`);
    
    try {
      let newState: GameState | null = null;
      
      switch (gameState.phase) {
        case GamePhase.BIDDING:
          newState = this.botBidding(gameState, currentPlayer);
          break;
          
        case GamePhase.TALON_OPEN:
          newState = this.botTakeTalon(gameState, currentPlayer);
          break;
          
        case GamePhase.GIVE_CARDS:
          newState = this.botGiveCards(gameState, currentPlayer);
          break;
          
        case GamePhase.DECLARE_FINAL_BID:
          newState = this.botDeclareFinalBid(gameState, currentPlayer);
          break;
          
        case GamePhase.TRICK_PLAYING: {
          // Сначала (только когда бот ведёт взятку) пробуем объявить брак,
          // затем всё равно ходим картой: declareMarriage ход не завершает.
          const marriageSuit = this.botDeclareMarriage(gameState, currentPlayer);
          if (marriageSuit) {
            // Масть стала козырем — играем K или Q, чтобы получить бонус
            // (см. finishTrick в движке). Если карты нет — обычный ход.
            newState = this.botPlayMarriageCard(gameState, currentPlayer, marriageSuit)
              || this.botPlayCard(gameState, currentPlayer);
          } else {
            newState = this.botPlayCard(gameState, currentPlayer);
          }
          break;
        }
      }
      
      if (newState) {
        // State is already saved in the service methods
        this.broadcastGameState(gameId);
        
        // Schedule next bot action if needed
        this.scheduleBotAction(gameId);
      }
    } catch (error) {
      this.logger.error(`Bot error: ${error.message}`);
    }
  }

  /**
   * Bot logic for bidding
   */
  private botBidding(gameState: GameState, bot: any): GameState {
    const bid = chooseBid(gameState, bot);
    if (bid === null) {
      this.logger.log(`Bot ${bot.nickname} passes at ${gameState.bid}`);
      return this.gameService.passBid(gameState.id, bot.id);
    }
    this.logger.log(`Bot ${bot.nickname} bids ${bid}`);
    return this.gameService.placeBid(gameState.id, bot.id, bid);
  }

  /**
   * Bot declares a marriage when it is leading the trick and it is legal.
   * Returns the declared suit, or null if no marriage was declared.
   * NOTE: declareMarriage does not end the turn — a card still has to be played.
   */
  private botDeclareMarriage(gameState: GameState, bot: any): string | null {
    const suit = chooseMarriage(gameState, bot);
    if (!suit) return null;
    this.gameService.declareMarriage(gameState.id, bot.id, suit);
    this.logger.log(`Bot ${bot.nickname} declares marriage in ${suit}`);
    return suit;
  }

  /**
   * Plays K or Q of the declared marriage suit to earn the bonus.
   * Returns the new state, or null if there is no suitable card.
   */
  private botPlayMarriageCard(gameState: GameState, bot: any, suit: string): GameState | null {
    const card = bot.hand.find((c: any) => c.suit === suit && (c.rank === 'K' || c.rank === 'Q'));
    if (!card) return null;
    this.logger.log(`Bot ${bot.nickname} plays ${card.rank}${card.suit} (marriage bonus)`);
    return this.gameService.playCard(gameState.id, bot.id, card);
  }

  /**
   * Bot logic for playing cards (общая стратегия с автопилотом).
   */
  private botPlayCard(gameState: GameState, bot: any): GameState {
    const card = chooseCard(gameState, bot);
    if (!card) return gameState;
    this.logger.log(`Bot ${bot.nickname} plays ${card.rank}${card.suit}`);
    return this.gameService.playCard(gameState.id, bot.id, card);
  }

  /**
   * Bot logic for taking talon
   */
  private botTakeTalon(gameState: GameState, bot: any): GameState {
    this.logger.log(`Bot ${bot.nickname} takes talon`);
    return this.gameService.takeTalon(gameState.id, bot.id);
  }

  /**
   * Bot logic for giving cards to opponents
   */
  private botGiveCards(gameState: GameState, bot: any): GameState {
    // Пустой прикуп при заказе 100 — бот требует пересдачу, если правило включено.
    if (gameState.rules.redealTalonUnder5 && gameState.bid === 100 && (gameState.talonPoints ?? 99) < 5) {
      this.logger.log(`Bot ${bot.nickname} requests redeal (talon ${gameState.talonPoints})`);
      return this.gameService.requestTalonRedeal(gameState.id, bot.id);
    }

    const cardsToGive = chooseDiscard(bot.hand, gameState.trumpSuit, 2);
    const targetPlayerIds = gameState.players
      .filter((p: any) => p.id !== bot.id)
      .map((p: any) => p.id);

    this.logger.log(`Bot ${bot.nickname} gives ${cardsToGive.length} cards to opponents`);
    return this.gameService.giveCards(gameState.id, bot.id, cardsToGive, targetPlayerIds);
  }

  /**
   * Bot logic for declaring final bid
   */
  private botDeclareFinalBid(gameState: GameState, bot: any): GameState {
    const finalBid = chooseFinalBid(gameState, bot);
    this.logger.log(`Bot ${bot.nickname} declares final bid: ${finalBid}`);
    return this.gameService.declareFinalBid(gameState.id, bot.id, finalBid);
  }

  @SubscribeMessage('place_bid')
  handlePlaceBid(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { gameId: string; playerId: string; amount: number }
  ) {
    this.logger.log(`Player ${data.playerId} bidding ${data.amount} in game ${data.gameId}`);
    
    try {
      const newState = this.gameService.placeBid(data.gameId, data.playerId, data.amount);
      
      // Broadcast new state
      this.broadcastGameState(data.gameId);
      
      // Schedule bot action if needed
      this.scheduleBotAction(data.gameId);
    } catch (error) {
      client.emit('error', { message: error.message });
    }
  }

  @SubscribeMessage('pass_bid')
  handlePassBid(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { gameId: string; playerId: string }
  ) {
    this.logger.log(`Player ${data.playerId} passed in game ${data.gameId}`);
    
    try {
      const newState = this.gameService.passBid(data.gameId, data.playerId);
      
      // Broadcast new state
      this.broadcastGameState(data.gameId);
      
      // Schedule bot action if needed
      this.scheduleBotAction(data.gameId);
    } catch (error) {
      client.emit('error', { message: error.message });
    }
  }

  @SubscribeMessage('play_card')
  handlePlayCard(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { gameId: string; playerId: string; card: any }
  ) {
    this.logger.log(`Player ${data.playerId} playing card in game ${data.gameId}`);
    
    try {
      const newState = this.gameService.playCard(data.gameId, data.playerId, data.card);
      
      // Broadcast new state
      this.broadcastGameState(data.gameId);
      
      // Schedule bot action if needed
      this.scheduleBotAction(data.gameId);
    } catch (error) {
      client.emit('error', { message: error.message });
    }
  }

  @SubscribeMessage('declare_marriage')
  handleDeclareMarriage(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { gameId: string; playerId: string; suit: string }
  ) {
    this.logger.log(`Player ${data.playerId} declaring marriage in ${data.suit}`);
    
    try {
      const newState = this.gameService.declareMarriage(data.gameId, data.playerId, data.suit);
      
      // Broadcast new state
      this.broadcastGameState(data.gameId);
      
      // Schedule bot action if needed
      this.scheduleBotAction(data.gameId);
    } catch (error) {
      client.emit('error', { message: error.message });
    }
  }

  @SubscribeMessage('take_talon')
  handleTakeTalon(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { gameId: string; playerId: string }
  ) {
    this.logger.log(`Player ${data.playerId} taking talon in game ${data.gameId}`);
    
    try {
      const newState = this.gameService.takeTalon(data.gameId, data.playerId);
      
      // Broadcast new state
      this.broadcastGameState(data.gameId);
      
      // Schedule bot action if needed
      this.scheduleBotAction(data.gameId);
    } catch (error) {
      client.emit('error', { message: error.message });
    }
  }

  @SubscribeMessage('give_cards')
  handleGiveCards(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { gameId: string; playerId: string; cards: any[]; targetPlayerIds: string[] }
  ) {
    this.logger.log(`Player ${data.playerId} giving cards in game ${data.gameId}`);
    
    try {
      const newState = this.gameService.giveCards(data.gameId, data.playerId, data.cards, data.targetPlayerIds);
      
      // Broadcast new state
      this.broadcastGameState(data.gameId);
      
      // Schedule bot action if needed
      this.scheduleBotAction(data.gameId);
    } catch (error) {
      client.emit('error', { message: error.message });
    }
  }

  @SubscribeMessage('request_redeal')
  handleRequestRedeal(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { gameId: string; playerId: string }
  ) {
    this.logger.log(`Player ${data.playerId} requests talon redeal in game ${data.gameId}`);

    try {
      this.gameService.requestTalonRedeal(data.gameId, data.playerId);
      this.broadcastGameState(data.gameId);
      this.scheduleBotAction(data.gameId);
    } catch (error) {
      client.emit('error', { message: error.message });
    }
  }

  @SubscribeMessage('write_off')
  handleWriteOff(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { gameId: string; playerId: string }
  ) {
    this.logger.log(`Player ${data.playerId} writing off game ${data.gameId}`);

    try {
      this.gameService.writeOff(data.gameId, data.playerId);
      this.broadcastGameState(data.gameId);
      this.scheduleBotAction(data.gameId);
    } catch (error) {
      client.emit('error', { message: error.message });
    }
  }

  @SubscribeMessage('declare_final_bid')
  handleDeclareFinalBid(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { gameId: string; playerId: string; amount: number }
  ) {
    this.logger.log(`Player ${data.playerId} declaring final bid ${data.amount} in game ${data.gameId}`);
    
    try {
      const newState = this.gameService.declareFinalBid(data.gameId, data.playerId, data.amount);
      
      // Broadcast new state
      this.broadcastGameState(data.gameId);
      
      // Schedule bot action if needed
      this.scheduleBotAction(data.gameId);
    } catch (error) {
      client.emit('error', { message: error.message });
    }
  }

  @SubscribeMessage('get_replay')
  handleGetReplay(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { gameId: string }
  ) {
    this.logger.log(`Getting replay for game ${data.gameId}`);
    
    try {
      const events = getReplayEvents(data.gameId);
      client.emit('replay_data', events);
    } catch (error) {
      client.emit('error', { message: error.message });
    }
  }

  @SubscribeMessage('get_game_state')
  handleGetGameState(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { gameId: string }
  ) {
    const gameState = this.gameService.getGameState(data.gameId);
    if (!gameState) {
      client.emit('error', { message: 'Game not found' });
      return;
    }
    
    client.emit('game_state', gameState);
  }
}