import { GameState } from '../types/replay';

interface ReplayTableProps {
  gameState: GameState | null;
  currentStep: number;
  totalSteps: number;
  logs: any[];
}

const SUIT_SYMBOLS: Record<string, string> = {
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
  spades: '♠',
};

const SUIT_COLORS: Record<string, string> = {
  hearts: 'text-red-600',
  diamonds: 'text-red-600',
  clubs: 'text-black',
  spades: 'text-black',
};

function CardComponent({ card, small = false }: { card: any; small?: boolean }) {
  const suitSymbol = SUIT_SYMBOLS[card.suit] || card.suit;
  const suitColor = SUIT_COLORS[card.suit] || 'text-black';
  
  return (
    <div className={`bg-white text-black rounded-lg flex flex-col items-center justify-center border border-gray-300 shadow-md ${
      small ? 'w-12 h-16 p-1' : 'w-16 h-24 p-2'
    }`}>
      <div className={`font-bold ${small ? 'text-sm' : 'text-lg'}`}>{card.rank}</div>
      <div className={`${suitColor} ${small ? 'text-lg' : 'text-2xl'}`}>{suitSymbol}</div>
      {card.value && !small && (
        <div className="text-xs text-gray-600">{card.value}pts</div>
      )}
    </div>
  );
}

export default function ReplayTable({ gameState, currentStep, totalSteps, logs }: ReplayTableProps) {
  if (!gameState) {
    return (
      <div className="bg-gray-800 rounded-lg p-8 text-center text-gray-400">
        <div className="text-xl mb-2">Загрузка...</div>
        <div>Выберите шаг для просмотра состояния игры</div>
      </div>
    );
  }

  const currentLog = logs[currentStep];
  const trumpSuit = gameState.trumpSuit;

  return (
    <div className="space-y-6">
      {/* Game Info Header */}
      <div className="bg-gray-800 rounded-lg p-4">
        <div className="flex justify-between items-center mb-2">
          <div className="flex gap-4 items-center">
            <span className="text-gray-300">Раунд: <span className="text-white font-bold">{gameState.roundNumber}</span></span>
            <span className="text-gray-300">Фаза: <span className="text-white font-bold">{gameState.phase}</span></span>
            {trumpSuit && (
              <span className="text-gray-300">
                Козырь: <span className={`font-bold ${SUIT_COLORS[trumpSuit]}`}>
                  {SUIT_SYMBOLS[trumpSuit]} {trumpSuit}
                </span>
              </span>
            )}
          </div>
          {gameState.bid > 0 && (
            <div className="text-xl font-bold text-yellow-400">
              Ставка: {gameState.bid}
            </div>
          )}
        </div>
        
        {/* Step Info */}
        <div className="text-sm text-gray-400">
          Шаг {currentStep + 1} из {totalSteps}
          {currentLog && (
            <span className="ml-4">
              Действие: <span className="text-blue-400">{currentLog.action}</span>
            </span>
          )}
        </div>
      </div>

      {/* Players and Their Hands - ALL CARDS VISIBLE */}
      <div className="grid grid-cols-3 gap-4">
        {gameState.players.map((player, index) => (
          <div
            key={player.id}
            className={`bg-gray-800 rounded-lg p-4 ${
              index === gameState.currentPlayerIndex ? 'ring-2 ring-blue-500' : ''
            }`}
          >
            {/* Player Info */}
            <div className="flex justify-between items-center mb-3">
              <div>
                <div className="font-medium text-white flex items-center gap-2">
                  {player.nickname}
                  {index === gameState.currentPlayerIndex && (
                    <span className="text-xs bg-blue-600 px-2 py-1 rounded">Ходит</span>
                  )}
                </div>
                <div className="text-sm text-gray-400">
                  Счет: <span className="text-white">{player.score}</span>
                </div>
              </div>
              <div className="text-right text-sm">
                {player.isOnBarrel && (
                  <div className="text-yellow-500">🛢 Бочка</div>
                )}
                <div className="text-gray-400">Взяток: {player.tricksWon}</div>
                {player.bolts > 0 && (
                  <div className="text-red-400">Болты: {player.bolts}</div>
                )}
              </div>
            </div>

            {/* Player's Hand - ALL CARDS VISIBLE IN REPLAY */}
            <div className="border-t border-gray-700 pt-3">
              <div className="text-xs text-gray-400 mb-2">Карт: {player.hand.length}</div>
              <div className="flex gap-1 flex-wrap">
                {player.hand
                  .sort((a: any, b: any) => {
                    // Sort by suit then rank
                    const suitOrder = ['spades', 'clubs', 'diamonds', 'hearts'];
                    const rankOrder = ['9', 'J', 'Q', 'K', '10', 'A'];
                    const suitDiff = suitOrder.indexOf(a.suit) - suitOrder.indexOf(b.suit);
                    if (suitDiff !== 0) return suitDiff;
                    return rankOrder.indexOf(a.rank) - rankOrder.indexOf(b.rank);
                  })
                  .map((card: any, cardIndex: number) => (
                    <CardComponent key={cardIndex} card={card} small />
                  ))}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Current Trick */}
      {gameState.currentTrick && gameState.currentTrick.length > 0 && (
        <div className="bg-gray-800 rounded-lg p-6">
          <h3 className="text-lg font-semibold mb-4 text-white">Текущая взятка</h3>
          <div className="flex gap-4 justify-center">
            {gameState.currentTrick.map((cardInTrick: any, index: number) => {
              const player = gameState.players.find(p => p.id === cardInTrick.playerId);
              return (
                <div key={index} className="text-center">
                  <div className="text-sm text-gray-300 mb-2">{player?.nickname}</div>
                  <CardComponent card={cardInTrick.card} />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Talon - VISIBLE IN REPLAY */}
      {gameState.talon && gameState.talon.length > 0 && (
        <div className="bg-gray-800 rounded-lg p-6">
          <h3 className="text-lg font-semibold mb-4 text-white">Прикуп ({gameState.talon.length} карт)</h3>
          <div className="flex gap-2 justify-center">
            {gameState.talon.map((card: any, index: number) => (
              <CardComponent key={index} card={card} />
            ))}
          </div>
        </div>
      )}

      {/* Completed Tricks History */}
      {gameState.tricks && gameState.tricks.length > 0 && (
        <div className="bg-gray-800 rounded-lg p-4">
          <h3 className="text-lg font-semibold mb-2 text-white">История взяток ({gameState.tricks.length})</h3>
          <div className="max-h-40 overflow-y-auto space-y-2">
            {gameState.tricks.map((trick: any, index: number) => {
              const winner = gameState.players.find(p => p.id === trick.winnerId);
              return (
                <div key={index} className="bg-gray-700 rounded p-2 text-sm">
                  <span className="text-gray-300">Взятка {index + 1}: </span>
                  <span className="text-white">{winner?.nickname}</span>
                  <span className="text-yellow-400 ml-2">{trick.points} очков</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Current Action Description */}
      {currentLog && (
        <div className="bg-gray-800 rounded-lg p-4">
          <h3 className="text-lg font-semibold mb-2 text-white">Описание действия</h3>
          <div className="text-gray-300">
            {currentLog.description || currentLog.data?.description || `${currentLog.action}`}
          </div>
          {currentLog.data && (
            <pre className="mt-2 text-xs text-gray-400 bg-gray-900 p-2 rounded overflow-x-auto">
              {JSON.stringify(currentLog.data, null, 2)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}