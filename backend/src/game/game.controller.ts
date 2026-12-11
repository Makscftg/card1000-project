import { Controller, Get, Post, Body, Param, UseGuards } from '@nestjs/common';
import { GameService } from './game.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Req } from '@nestjs/common';
import { Request } from 'express';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';

@ApiTags('games')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('games')
export class GameController {
  constructor(private gameService: GameService) {}

  @Post('create')
  @ApiOperation({ summary: 'Create a new game' })
  @ApiResponse({ status: 201, description: 'Game created successfully' })
  async createGame(@Req() req: Request, @Body() body: { rules?: any }) {
    const userId = (req.user as any).userId;
    return this.gameService.createGame(userId, body.rules);
  }

  @Get()
  @ApiOperation({ summary: 'Get all active games' })
  @ApiResponse({ status: 200, description: 'List of active games' })
  async getAllGames() {
    return this.gameService.getAllGames();
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get game state' })
  @ApiResponse({ status: 200, description: 'Game state returned' })
  async getGame(@Param('id') gameId: string) {
    const gameState = this.gameService.getGameState(gameId);
    if (!gameState) {
      return { error: 'Game not found' };
    }
    return gameState;
  }

  @Post(':id/join')
  @ApiOperation({ summary: 'Join a game' })
  @ApiResponse({ status: 200, description: 'Joined game successfully' })
  async joinGame(
    @Param('id') gameId: string,
    @Req() req: Request,
    @Body() body: { nickname: string }
  ) {
    const userId = (req.user as any).userId;
    return this.gameService.joinGame(gameId, userId, body.nickname);
  }

  @Post(':id/start')
  @ApiOperation({ summary: 'Start a new round' })
  @ApiResponse({ status: 200, description: 'Round started' })
  async startRound(@Param('id') gameId: string) {
    return this.gameService.startRound(gameId);
  }

  @Get(':id/logs')
  @ApiOperation({ summary: 'Get game logs for replay' })
  @ApiResponse({ status: 200, description: 'Game logs returned' })
  async getLogs(@Param('id') gameId: string) {
    return this.gameService.getGameLogs(gameId);
  }
}