import { useState, useEffect, useRef, useCallback } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { io, Socket } from 'socket.io-client'
import { useAuth } from '../hooks/useAuth'
import GameRulesForm from '../components/GameRulesForm'
import { GameRules, normalizeRules } from '../types/gameRules'

interface GameState {
  id: string
  status: string
  phase: string
  players: {
    id: string
    nickname: string
    score: number
    hand: any[]
    tricksWon: number
    isOnBarrel: boolean
  }[]
  currentPlayerIndex: number
  bid: number
  bidderId: string | null
  bidActions?: { playerId: string; action: 'bid' | 'pass'; amount?: number }[]
  trumpSuit: string | null
  tricks: any[]
  currentTrick: any[]
  talon: any[]
  talonPoints?: number
  roundNumber: number
  logs: any[]
  rules: Record<string, any>
}

// Константы очков за браки
const MARRIAGE_POINTS = {
  hearts: { notrump: 100, trump: 100 },
  diamonds: { notrump: 80, trump: 80 },
  clubs: { notrump: 60, trump: 60 },
  spades: { notrump: 40, trump: 40 }
} as const;

// Функция проверки брака
const hasMarriage = (hand: any[], suit: string): boolean => {
  const suitCards = hand.filter((c: any) => c.suit === suit);
  const hasKing = suitCards.some((c: any) => c.rank === 'K');
  const hasQueen = suitCards.some((c: any) => c.rank === 'Q');
  return hasKing && hasQueen;
};

// Сравнение карт по масти и достоинству
const sameCard = (a: any, b: any): boolean =>
  !!a && !!b && a.rank === b.rank && a.suit === b.suit;

export default function GameTable() {
  const { gameId } = useParams<{ gameId: string }>()
  const { user } = useAuth()
  const navigate = useNavigate()
  const [gameState, setGameState] = useState<GameState | null>(null)
  const [socket, setSocket] = useState<Socket | null>(null)
  const socketRef = useRef<Socket | null>(null)

  // State for give_cards phase
  // Передача карт «в область игрока»: карта лежит в зоне адресата,
  // подтверждение — одной кнопкой. pendingGiveCard — карта, ждущая адресата.
  const [giveAssignments, setGiveAssignments] = useState<Record<string, any>>({})
  const [pendingGiveCard, setPendingGiveCard] = useState<any>(null)

  // Марьяж: автоматически или кнопкой (выбор игрока, запоминается).
  const [marriageMode, setMarriageMode] = useState<'auto' | 'manual'>(() => {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('marriageMode') : null
    return saved === 'manual' ? 'manual' : 'auto'
  })
  const declaredMarriagesRef = useRef<string[]>([])
  const autoMarriageTrickRef = useRef<number>(-1)

  // State for declare_final_bid phase
  const [finalBidAmount, setFinalBidAmount] = useState<number>(0)

  // State for trick end delay
  const [showTrickEndDelay, setShowTrickEndDelay] = useState<boolean>(false)
  const [lastCompletedTrick, setLastCompletedTrick] = useState<any[]>([])
  const previousTricksLengthRef = useRef<number>(0)
  const trickEndTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Ширина области руки — чтобы наложение карт включалось только при нехватке места.
  const handBoxRef = useRef<HTMLDivElement | null>(null)
  const [handWidth, setHandWidth] = useState(0)
  const setHandBox = useCallback((el: HTMLDivElement | null) => {
    handBoxRef.current = el
    if (el) {
      const w = el.clientWidth
      setHandWidth((prev) => (prev === w ? prev : w))
    }
  }, [])

  // State for score history table (last 10 rounds)
  const [scoreHistory, setScoreHistory] = useState<Array<{
    roundNumber: number
    scores: Record<string, number>
  }>>([])

  // Calculate max possible bid based on hand (only marriages + 120)
  const calculateMaxPossibleBid = (hand: any[], trumpSuit: string | null): number => {
    let marriagePoints = 0
    const suits: ('hearts' | 'diamonds' | 'clubs' | 'spades')[] = 
      ['hearts', 'diamonds', 'clubs', 'spades']
    
    for (const suit of suits) {
      if (hasMarriage(hand, suit)) {
        const isTrump = suit === trumpSuit
        marriagePoints += MARRIAGE_POINTS[suit][isTrump ? 'trump' : 'notrump']
      }
    }
    
    return 120 + marriagePoints
  }

  // Generate valid bids
  const generateValidBids = (currentBid: number, maxBid: number): number[] => {
    const bids: number[] = []
    const minBid = Math.max(100, currentBid)
    
    for (let bid = minBid; bid <= maxBid; bid += 5) {
      bids.push(bid)
    }
    
    return bids
  }

  // Get valid bid amounts for UI (based on current bid and max possible)
  const getValidBidAmounts = (): number[] => {
    if (!gameState) return []
    const currentBid = gameState.bid || 0
    const minBid = Math.max(100, currentBid + 5) // Ставка должна быть строго больше текущей
    const maxBid = currentPlayer ? calculateMaxPossibleBid(currentPlayer.hand, gameState.trumpSuit) : 200
    return generateValidBids(minBid, Math.min(maxBid, 300))
  }

  useEffect(() => {
    // Connect to WebSocket
    const newSocket = io('/game', {
      transports: ['websocket'],
      query: { token: localStorage.getItem('token') }
    })

    socketRef.current = newSocket
    setSocket(newSocket)

    // Join game
    newSocket.emit('join_game', {
      gameId,
      playerId: user?.id,
      nickname: user?.nickname
    })

    // Listen for game state updates
    newSocket.on('game_state', (state: GameState) => {
      setGameState(state)
      // Reset selection states when phase changes
      setFinalBidAmount(state.bid > 0 ? state.bid : 100)
    })

    newSocket.on('error', (error: any) => {
      console.error('Socket error:', error)
    })

    return () => {
      newSocket.close()
    }
  }, [gameId, user])

  // Effect to track score history for last 10 rounds
  useEffect(() => {
    if (!gameState) return

    const currentRoundNumber = gameState.roundNumber
    
    // Only update when we have a valid round number
    if (currentRoundNumber > 0) {
      // Calculate current scores for all players (using player.score which contains round scores)
      const currentScores: Record<string, number> = {}
      gameState.players.forEach(player => {
        currentScores[player.id] = player.score
      })

      // Check if we already have an entry for this round
      const hasEntryForRound = scoreHistory.some(entry => entry.roundNumber === currentRoundNumber)
      
      if (!hasEntryForRound) {
        // Add new entry to the beginning of history (newest first)
        const newEntry = {
          roundNumber: currentRoundNumber,
          scores: currentScores
        }

        setScoreHistory(prev => {
          const updated = [newEntry, ...prev]
          // Keep only last 10 entries
          return updated.slice(0, 10)
        })
      }
    }
  }, [gameState?.roundNumber, gameState?.players])

  // Сбрасываем previousTricksLengthRef при смене раунда
  useEffect(() => {
    if (gameState) {
      previousTricksLengthRef.current = gameState.tricks.length;
    }
  }, [gameState?.roundNumber]);

  const handleStartGame = () => {
    if (socket) {
      socket.emit('start_game', { gameId })
    }
  }

  const handlePlaceBid = (amount: number) => {
    if (socket) {
      socket.emit('place_bid', {
        gameId,
        playerId: user?.id,
        amount
      })
    }
  }

  const handlePassBid = () => {
    if (socket) {
      socket.emit('pass_bid', {
        gameId,
        playerId: user?.id
      })
    }
  }

  const handleTakeTalon = () => {
    if (socket) {
      socket.emit('take_talon', {
        gameId,
        playerId: user?.id
      })
    }
  }

  const handleGiveCards = () => {
    if (!socket || !leftOpponent || !rightOpponent) return
    const cardL = giveAssignments[leftOpponent.id]
    const cardR = giveAssignments[rightOpponent.id]
    if (!cardL || !cardR) return
    socket.emit('give_cards', {
      gameId,
      playerId: user?.id,
      cards: [cardL, cardR],
      targetPlayerIds: [leftOpponent.id, rightOpponent.id],
    })
  }

  const handleDeclareFinalBid = () => {
    if (socket && finalBidAmount >= (gameState?.bid || 0)) {
      socket.emit('declare_final_bid', {
        gameId,
        playerId: user?.id,
        amount: finalBidAmount
      })
    }
  }


  const handleWriteOff = () => {
    if (socket) {
      socket.emit('write_off', { gameId, playerId: user?.id })
    }
  }

  const handleRequestRedeal = () => {
    if (socket) {
      socket.emit('request_redeal', { gameId, playerId: user?.id })
    }
  }

  // Play a card
  const handlePlayCard = (card: any) => {
    if (socket && isCurrentPlayer && gameState?.phase === 'trick_playing') {
      socket.emit('play_card', {
        gameId,
        playerId: user?.id,
        card
      })
    }
  }

  // Declare marriage
  const handleDeclareMarriage = (suit: string) => {
    if (socket && isCurrentPlayer && gameState?.phase === 'trick_playing' && !declaredMarriagesRef.current.includes(suit)) {
      declaredMarriagesRef.current.push(suit)
      socket.emit('declare_marriage', {
        gameId,
        playerId: user?.id,
        suit
      })
    }
  }

  // Calculate points from tricks won by a player (includes card points and marriage bonuses)
  const calculateTrickPoints = (playerId: string): number => {
    if (!gameState) return 0
    
    let totalPoints = 0
    for (const trick of gameState.tricks) {
      // Очки за карты получает winnerId
      if (trick.winnerId === playerId) {
        totalPoints += trick.points
      }
      // Бонус за марьяж получает marriageBonusOwnerId
      if (trick.marriageBonusOwnerId === playerId) {
        totalPoints += trick.marriagePoints || 0
      }
    }
    return totalPoints
  }

  // Check if player has a marriage in hand and may legally declare it now
  const getAvailableMarriages = () => {
    if (!currentPlayer || !gameState) return []

    // Брак объявляется только на своём ходу, в фазе розыгрыша,
    // когда игрок ведёт взятку (первый в текущей взятке), и —
    // по умолчанию — уже выиграв хотя бы одну взятку.
    if (!isCurrentPlayer) return []
    if (gameState.phase !== 'trick_playing') return []
    if (gameState.currentTrick.length > 0) return []
    if (!gameState.rules?.marriageFromFirstTrick && (currentPlayer.tricksWon ?? 0) === 0) return []

    const suits: string[] = ['hearts', 'diamonds', 'clubs', 'spades']
    const marriages: string[] = []
    
    for (const suit of suits) {
      const suitCards = currentPlayer.hand.filter((c: any) => c.suit === suit)
      const hasKing = suitCards.some((c: any) => c.rank === 'K')
      const hasQueen = suitCards.some((c: any) => c.rank === 'Q')
      
      if (hasKing && hasQueen) {
        marriages.push(suit)
      }
    }
    
    return marriages.filter((s) => !declaredMarriagesRef.current.includes(s))
  }

  // Effect to handle trick end delay.
  // Зависим ТОЛЬКО от числа взяток: раньше в зависимостях была вся
  // gameState.tricks, из-за чего каждое обновление состояния (ход бота и т.п.)
  // отменяло таймер через cleanup, новый запуск видел «уже обработано» и не
  // ставил новый таймер — плашка «Последняя взятка» висела до конца раунда.
  useEffect(() => {
    if (!gameState) return;

    const currentTricksLength = gameState.tricks.length;
    
    // Check if a trick was just completed (tricks length increased)
    if (currentTricksLength > previousTricksLengthRef.current && currentTricksLength > 0) {
      // A trick was completed, show delay
      // Save the last completed trick
      const lastTrick = gameState.tricks[currentTricksLength - 1];
      setLastCompletedTrick(lastTrick.cards || []);
      
      setShowTrickEndDelay(true);
      
      // Update previous tricks length immediately to prevent re-trigger
      previousTricksLengthRef.current = currentTricksLength;
      
      // Показываем последнюю взятку 2 секунды (или до нажатия «Далее»).
      // Таймер не отменяем в cleanup: эффект перезапускается на каждом
      // обновлении состояния, а отменённый таймер оставлял плашку навсегда.
      if (trickEndTimerRef.current) clearTimeout(trickEndTimerRef.current);
      trickEndTimerRef.current = setTimeout(() => {
        setShowTrickEndDelay(false);
        setLastCompletedTrick([]);
        trickEndTimerRef.current = null;
      }, 2000);
    }
  }, [gameState?.tricks.length]);

  // Убираем таймер при размонтировании компонента
  useEffect(() => () => {
    if (trickEndTimerRef.current) clearTimeout(trickEndTimerRef.current);
  }, []);

  // Пересчитываем ширину руки при изменении окна.
  useEffect(() => {
    const onResize = () => {
      const el = handBoxRef.current
      if (el) setHandWidth(el.clientWidth)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, []);

  // Сбрасываем расстановку карт при смене фазы/раунда.
  useEffect(() => {
    if (gameState?.phase !== 'give_cards') {
      setGiveAssignments({})
      setPendingGiveCard(null)
    }
  }, [gameState?.phase, gameState?.roundNumber]);

  // Новый раунд — марьяжи снова можно объявлять.
  useEffect(() => {
    declaredMarriagesRef.current = []
    autoMarriageTrickRef.current = -1
  }, [gameState?.roundNumber]);

  // Марьяж в режиме «авто»: объявляем сами, когда ведём взятку.
  // Условия те же, что у кнопки (свой ход, первая карта в взятке,
  // правило о взятке), поэтому решение всегда легально.
  useEffect(() => {
    if (!gameState || marriageMode !== 'auto') return
    if (gameState.phase !== 'trick_playing') return
    if (gameState.currentTrick.length > 0) return
    // Автоматом объявляем не больше одного брака за взятку: иначе за один
    // заход можно объявить все браки подряд и несколько раз сменить козырь.
    if (autoMarriageTrickRef.current === gameState.tricks.length) return
    const myIdx = gameState.players.findIndex((p: any) => p.id === user?.id)
    if (myIdx === -1 || gameState.currentPlayerIndex !== myIdx) return
    const me = gameState.players[myIdx]
    if (!gameState.rules?.marriageFromFirstTrick && (me.tricksWon ?? 0) === 0) return

    const suits = ['hearts', 'diamonds', 'clubs', 'spades']
    const available = suits.filter((suit) => {
      const cards = me.hand.filter((c: any) => c.suit === suit)
      const hasK = cards.some((c: any) => c.rank === 'K')
      const hasQ = cards.some((c: any) => c.rank === 'Q')
      return hasK && hasQ && !declaredMarriagesRef.current.includes(suit)
    })
    if (!available.length) return

    const suit = available[0]
    declaredMarriagesRef.current.push(suit)
    autoMarriageTrickRef.current = gameState.tricks.length
    socketRef.current?.emit('declare_marriage', { gameId, playerId: user?.id, suit })
  }, [gameState, marriageMode, user?.id, gameId]);

  // Переключение режима марьяжа (запоминаем выбор).
  const switchMarriageMode = (mode: 'auto' | 'manual') => {
    setMarriageMode(mode)
    try { localStorage.setItem('marriageMode', mode) } catch {}
  }

  // Передача карт: клик по карте в руке → карта «в руке», клик по игроку →
  // карта уезжает в его зону. Повторный клик по карте в зоне возвращает её.
  const pickGiveCard = (card: any) => {
    const owner = Object.keys(giveAssignments).find((pid) => sameCard(giveAssignments[pid], card))
    if (owner) {
      setGiveAssignments((prev) => {
        const next = { ...prev }
        delete next[owner]
        return next
      })
      setPendingGiveCard(null)
      return
    }
    setPendingGiveCard((prev: any) => (sameCard(prev, card) ? null : card))
  }

  const assignGiveCard = (playerId: string) => {
    if (!pendingGiveCard) return
    setGiveAssignments((prev) => {
      const next: Record<string, any> = {}
      // одну и ту же карту нельзя отдать двоим
      for (const pid of Object.keys(prev)) {
        if (!sameCard(prev[pid], pendingGiveCard)) next[pid] = prev[pid]
      }
      next[playerId] = pendingGiveCard
      return next
    })
    setPendingGiveCard(null)
  }

  if (!gameState) {
    return (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center">
        <div className="text-white text-xl">Loading game...</div>
      </div>
    )
  }

  const currentPlayer = gameState.players.find(p => p.id === user?.id)
  const isCurrentPlayer = gameState.players[gameState.currentPlayerIndex]?.id === user?.id

  // Соседи по часовой стрелке, считая ОТ МОЕГО места за столом.
  // Порядок хода в движке — players[i+1], поэтому «следующий» должен сидеть
  // слева сверху (я внизу → левый → правый = по часовой стрелке).
  // Раньше соседи брались по порядку массива players, и если я садился не
  // первым, ход визуально шёл против часовой.
  const mySeatIndex = gameState.players.findIndex(p => p.id === user?.id)
  const seatAt = (offset: number) => {
    if (mySeatIndex === -1) return null
    return gameState.players[(mySeatIndex + offset) % gameState.players.length]
  }
  const leftOpponent = seatAt(1) || gameState.players.filter(p => p.id !== user?.id)[0]
  const rightOpponent = seatAt(2) || gameState.players.filter(p => p.id !== user?.id)[1]
  const thirdOpponent = seatAt(3) || null
  const opponentPlayers = [leftOpponent, rightOpponent].filter(Boolean)
  // Для 4 игроков — третий соперник слева по центру.
  const leftCenterOpponent = gameState.players.length > 3 ? thirdOpponent : null

  // Calculate max possible bid for current player
  const maxPossibleBid = currentPlayer && gameState
    ? calculateMaxPossibleBid(currentPlayer.hand, gameState.trumpSuit)
    : 200

  // Generate valid bids for select
  const validBids = gameState
    ? generateValidBids(gameState.bid, Math.min(maxPossibleBid, 300))
    : []

  const currentTurn = gameState.players[gameState.currentPlayerIndex]

  // Настройки партии: правит только создатель (первый за столом) до старта.
  const isCreator = gameState.players[0]?.id === user?.id
  const canEditRules = isCreator && gameState.phase === 'waiting'
  const rulesForm = normalizeRules(gameState.rules as Partial<GameRules>)
  const handleRulesChange = (next: GameRules) => {
    socketRef.current?.emit('update_rules', { gameId, playerId: user?.id, rules: next })
  }

  const suitSym = (s: string) => s === 'hearts' ? '♥' : s === 'diamonds' ? '♦' : s === 'clubs' ? '♣' : '♠'

  const phaseAction = (p: any) => {
    if (!p || gameState.players[gameState.currentPlayerIndex]?.id !== p.id) return ''
    switch (gameState.phase) {
      case 'waiting': return 'ждёт старта'
      case 'bidding': return 'торгуется'
      case 'talon_open': return 'берёт прикуп'
      case 'give_cards': return 'сдаёт карты'
      case 'declare_final_bid': return 'делает финальную ставку'
      case 'trick_playing': return 'выбирает карту'
      default: return ''
    }
  }

  const isRedSuit = (s: string) => s === 'hearts' || s === 'diamonds'

  // Карты, которые сейчас показываем: обычная взятка или последняя сыгранная
  // (2 секунды после завершения — чтобы было видно последний ход). Если в новой
  // взятке уже есть карты, показываем только её.
  const showLastTrick = showTrickEndDelay && lastCompletedTrick.length > 0 && gameState.currentTrick.length === 0
  const shownTrick = showLastTrick ? lastCompletedTrick : gameState.currentTrick

  // Подпись зоны зависит от ФАКТИЧЕСКОГО порядка ходов, а не от имени игрока
  const orderLabel = (player: any) => {
    const i = shownTrick.findIndex((x: any) => x.playerId === player?.id)
    if (i === -1) return 'ждёт хода'
    return i === 0 ? 'ЗАХОД' : i === 1 ? '2-я карта' : '3-я карта'
  }

  // Фиксированная зона карты игрока (всегда одного размера, не «дышит»)
  const cardZone = (player: any, pos: string) => {
    const c = shownTrick.find((x: any) => x.playerId === player?.id)
    const label = orderLabel(player)
    return (
      <div className={`absolute ${pos} flex flex-col items-center`}>
        <div className="text-[11px] text-gray-300 whitespace-nowrap mb-1">
          {player?.nickname} · {label}
        </div>
        <div className={`w-[84px] h-32 rounded-lg flex items-center justify-center shadow-lg text-2xl font-bold ${
          c ? `bg-white ${isRedSuit(c.card.suit) ? 'text-red-600' : 'text-black'}` : 'border-2 border-dashed border-gray-500 text-gray-500 text-sm'
        }`}>
          {c ? `${c.card.rank}${suitSym(c.card.suit)}` : '—'}
        </div>
      </div>
    )
  }

  // Панель соперника в углу — фиксированной ширины
  const playerPanel = (player: any) => {
    if (!player) return null
    const idx = gameState.players.findIndex((p) => p.id === player.id)
    const active = gameState.currentPlayerIndex === idx
    const done = gameState.currentTrick.some((c: any) => c.playerId === player.id)
    const act = phaseAction(player)
    return (
      <div className={`w-72 rounded-2xl p-3 border-2 transition-all ${
        active ? 'border-green-400 shadow-lg shadow-green-500/30 bg-gray-800/95' : 'border-gray-600 bg-gray-800/90'
      }`}>
        <div className="flex items-center gap-2 mb-2 flex-wrap">
          <span className="font-bold text-white text-base flex-1 truncate">{player.nickname}</span>
          {player.isOnBarrel && <span className="text-yellow-400 text-xs font-bold border border-yellow-400 rounded px-1">🛢 Barrel</span>}
          <span className={`text-xs font-bold rounded-full px-2 py-1 whitespace-nowrap ${
            active ? 'bg-green-500 text-green-950' : done ? 'bg-blue-900/70 text-blue-200' : 'bg-gray-700 text-gray-300'
          }`}>
            {active ? '▶ ходит сейчас' : done ? 'сходил' : 'ждёт'}
          </span>
        </div>
        <div className="grid grid-cols-3 gap-1 text-xs text-gray-400">
          <div>Score: <span className="text-white font-bold">{player.score}</span></div>
          <div>Tricks: <span className="text-white font-bold">{player.tricksWon}</span></div>
          <div>Round: <span className="text-green-400 font-bold">{calculateTrickPoints(player.id)}</span></div>
        </div>
        {act && <div className="mt-1 text-xs text-blue-300 font-bold">{act}</div>}
      </div>
    )
  }

  // Область игрока в торгах — как у карт, у каждого своя фиксированная зона.
  // Пока игрок не сказал ни слова, видно «Ожидание ставки». После решения
  // меняется только его зона: либо сумма ставки, либо «пас».
  const bidZone = (player: any, pos: string) => {
    if (!player) return null
    const idx = gameState.players.findIndex((p: any) => p.id === player.id)
    const active = gameState.currentPlayerIndex === idx
    const said = (gameState.bidActions || []).find((a: any) => a.playerId === player.id)
    const state = said ? said.action : 'waiting'
    return (
      <div className={`absolute ${pos} flex flex-col items-center`} data-bid-zone={player.id} data-bid-state={state}>
        <div className="text-[11px] text-gray-300 whitespace-nowrap mb-1" data-bid-name>
          {player.nickname}{active ? ' · думает' : ''}
        </div>
        <div data-bid-value className={`w-32 h-20 rounded-lg flex flex-col items-center justify-center shadow-lg border-2 ${
          active
            ? 'border-green-400 bg-gray-800/95'
            : said
              ? (said.action === 'pass' ? 'border-gray-600 bg-gray-900/80' : 'border-blue-700 bg-blue-950/80')
              : 'border-dashed border-gray-600 bg-gray-900/40'
        }`}>
          {!said ? (
            <span className="text-gray-400 text-[11px] text-center px-2">Ожидание ставки</span>
          ) : said.action === 'pass' ? (
            <span className="text-red-400 font-bold text-lg">пас</span>
          ) : (
            <>
              <span className="text-yellow-400 font-extrabold text-2xl leading-none">{said.amount}</span>
              <span className="text-gray-400 text-[10px] mt-1">очков</span>
            </>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-950 via-gray-900 to-green-950">
      <div className="mx-auto max-w-[1400px] px-4 py-3">
        <div className="flex gap-3 items-start flex-col xl:flex-row">
          <div className="flex-1 min-w-0">

            {/* HUD — фиксированной высоты, вся текущая информация */}
            <header className="h-[74px] shrink-0 bg-gray-900/80 border border-gray-700 rounded-xl shadow-lg px-4 flex items-center gap-x-5 gap-y-1 mb-3 overflow-hidden">
              <div className="shrink-0">
                <div className="text-gray-500 text-[10px] uppercase">Раунд</div>
                <div className="text-yellow-400 text-2xl font-extrabold leading-none">Round {gameState.roundNumber}</div>
              </div>
              <div className="shrink-0">
                <div className="text-gray-500 text-[10px] uppercase">Фаза</div>
                <div className="text-white text-lg font-bold leading-none">Phase: {gameState.phase}</div>
              </div>
              {gameState.trumpSuit && (
                <div className="shrink-0">
                  <div className="text-gray-500 text-[10px] uppercase">Козырь</div>
                  <div className="text-white text-lg font-bold leading-none">Trump: {suitSym(gameState.trumpSuit)} {gameState.trumpSuit}</div>
                </div>
              )}
              {gameState.bid > 0 && (
                <div className="shrink-0">
                  <div className="text-gray-500 text-[10px] uppercase">Ставка</div>
                  <div className="text-yellow-400 text-lg font-bold leading-none">Bid: {gameState.bid}</div>
                </div>
              )}
              <div className="ml-auto shrink-0 flex items-center gap-2 bg-blue-950/60 border border-blue-800 rounded-lg px-3 py-2">
                <span className="w-2.5 h-2.5 rounded-full bg-green-400"></span>
                <span className="text-white font-bold text-sm">{currentTurn ? currentTurn.nickname : '—'} — ходит сейчас</span>
              </div>
              <button onClick={() => navigate('/')} className="shrink-0 bg-gray-700 hover:bg-gray-600 px-3 py-2 rounded-lg text-white text-sm">Back to Lobby</button>
            </header>

            {/* Стол — жёстко зафиксированные зоны */}
            <main className="relative h-[720px] rounded-2xl border-4 border-amber-900/40 shadow-2xl overflow-hidden bg-[radial-gradient(circle_at_50%_40%,#12724a,#0f5132_45%,#0a3b26)]">

              {/* верхние углы */}
              <div className="absolute left-4 top-4">{playerPanel(opponentPlayers[0])}</div>
              <div className="absolute right-4 top-4">{playerPanel(opponentPlayers[1])}</div>
              {leftCenterOpponent && <div className="absolute left-4 top-40">{playerPanel(leftCenterOpponent)}</div>}

              {/* три фиксированные зоны для карт в центре */}
              {gameState.phase === 'trick_playing' && (
                <>
                  <div className="absolute left-1/2 top-[118px] -translate-x-1/2 text-xs font-bold whitespace-nowrap ${
                    showLastTrick ? 'text-yellow-400' : 'text-gray-300'
                  }">
                    {showLastTrick ? 'Последняя взятка' : 'Текущая взятка'}
                  </div>
                  <div className="absolute left-1/2 top-[150px] -translate-x-1/2 w-[420px] h-[330px]">
                    {cardZone(leftOpponent, 'left-0 top-0')}
                    {cardZone(rightOpponent, 'right-0 top-0')}
                    {cardZone(currentPlayer, 'left-1/2 -translate-x-1/2 bottom-0')}
                  </div>
                  {showLastTrick && (
                    <button
                      onClick={() => { setShowTrickEndDelay(false); setLastCompletedTrick([]) }}
                      className="absolute left-1/2 top-[440px] -translate-x-1/2 bg-yellow-600 hover:bg-yellow-700 text-white text-xs font-bold px-4 py-1 rounded-lg"
                    >
                      Далее
                    </button>
                  )}
                </>
              )}

              {/* передача карт: карты кладутся в зону адресата, затем подтверждение */}
              {gameState.phase === 'give_cards' && (
                <>
                  <div className="absolute left-1/2 top-[104px] -translate-x-1/2 text-xs font-bold text-yellow-300 whitespace-nowrap">
                    {isCurrentPlayer
                      ? 'Передача карт: выберите карту в руке, затем кликните по игроку'
                      : 'Соперник передаёт карты'}
                  </div>
                  <div className="absolute left-1/2 top-[140px] -translate-x-1/2 w-[560px] flex justify-between items-start">
                    {[leftOpponent, rightOpponent].map((p: any, i: number) => {
                      const assigned = p ? giveAssignments[p.id] : null
                      const canPlace = isCurrentPlayer && !!pendingGiveCard && !assigned
                      return (
                        <div key={p?.id || i} className="flex flex-col items-center w-44">
                          <div className="text-[11px] text-gray-300 whitespace-nowrap mb-1">{p?.nickname || '—'}</div>
                          <button
                            type="button"
                            data-give-zone={p?.id || ''}
                            data-give-filled={assigned ? '1' : '0'}
                            disabled={!isCurrentPlayer || (!assigned && !pendingGiveCard)}
                            onClick={() => {
                              if (!p || !isCurrentPlayer) return
                              if (assigned) pickGiveCard(assigned)
                              else if (pendingGiveCard) assignGiveCard(p.id)
                            }}
                            className={`w-24 h-32 rounded-lg flex items-center justify-center border-2 shadow-lg ${
                              assigned
                                ? 'bg-white border-gray-300'
                                : canPlace
                                  ? 'border-green-400 bg-green-900/40 hover:bg-green-800/50'
                                  : 'border-dashed border-gray-600 bg-gray-900/40'
                            } ${isCurrentPlayer && (assigned || canPlace) ? 'cursor-pointer' : 'cursor-default'}`}
                          >
                            {assigned ? (
                              <div className="flex flex-col items-center">
                                <span className={`text-2xl font-bold ${assigned.suit === 'hearts' || assigned.suit === 'diamonds' ? 'text-red-600' : 'text-black'}`}>
                                  {assigned.rank}{suitSym(assigned.suit)}
                                </span>
                                <span className="text-[10px] text-gray-500 mt-1">вернуть</span>
                              </div>
                            ) : (
                              <span className="text-gray-400 text-[10px] text-center px-2">
                                {canPlace ? 'положить сюда' : 'пусто'}
                              </span>
                            )}
                          </button>
                        </div>
                      )
                    })}
                  </div>
                  <div className="absolute left-1/2 top-[360px] -translate-x-1/2 text-xs text-gray-300 whitespace-nowrap"
                    data-give-pending={pendingGiveCard ? '1' : '0'}>
                    {pendingGiveCard
                      ? `Выбрана карта ${pendingGiveCard.rank}${suitSym(pendingGiveCard.suit)} — кликните по игроку`
                      : 'Обе карты размещены? Нажмите «Передать карты» справа.'}
                  </div>
                </>
              )}

              {/* торги: у каждого игрока своя фиксированная зона, карт нет */}
              {gameState.phase === 'bidding' && (
                <>
                  <div className="absolute left-1/2 top-[118px] -translate-x-1/2 text-xs font-bold text-gray-300 whitespace-nowrap">
                    Торги
                  </div>
                  <div className="absolute left-1/2 top-[150px] -translate-x-1/2 w-[360px] h-[290px]">
                    {bidZone(leftOpponent, 'left-0 top-0')}
                    {bidZone(rightOpponent, 'right-0 top-0')}
                    {bidZone(currentPlayer, 'left-1/2 -translate-x-1/2 bottom-0')}
                  </div>
                </>
              )}

              {/* прикуп */}
              {gameState.phase === 'talon_open' && gameState.talon.length > 0 && (
                <div className="absolute left-1/2 top-[250px] -translate-x-1/2 flex gap-2">
                  {gameState.talon.map((_c: any, i: number) => (
                    <div key={i} className="bg-blue-800 rounded w-12 h-16 flex items-center justify-center text-2xl text-white">?</div>
                  ))}
                </div>
              )}

              {/* нижняя панель — фиксированной высоты, не двигается */}
              {currentPlayer && (() => {
                // Карты в руке: показываем максимально крупно. Наложение
                // включается ТОЛЬКО если все карты не влезают в ширину панели.
                const CARD_W = 84
                const MAX_GAP = 8
                const SUIT_EXTRA = 10
                const hand = currentPlayer.hand
                const n = hand.length
                let step = CARD_W + MAX_GAP
                if (n > 1 && handWidth > 0) {
                  let boundaries = 0
                  for (let i = 1; i < n; i++) if (hand[i].suit !== hand[i - 1].suit) boundaries++
                  const avail = handWidth - CARD_W - boundaries * SUIT_EXTRA
                  step = Math.min(CARD_W + MAX_GAP, avail / (n - 1))
                  step = Math.max(step, 20)
                }
                return (
                <section className={`absolute left-4 right-4 bottom-4 h-[240px] rounded-2xl border-2 bg-gray-800/95 overflow-hidden ${
                  isCurrentPlayer ? 'border-green-400' : 'border-gray-600'
                }`}>
                  <div className="h-full p-2 flex gap-2 items-center">

                    {/* слева — компактная сводка, без пустых промежутков */}
                    <div className="w-[104px] shrink-0 text-[11px] text-gray-400 leading-tight">
                      <div className="font-bold text-white text-xs truncate mb-1" title={currentPlayer.nickname}>{currentPlayer.nickname}</div>
                      <div className="flex justify-between"><span>Очки</span><b className="text-white tabular-nums">{currentPlayer.score}</b></div>
                      <div className="flex justify-between"><span>Взятки</span><b className="text-white tabular-nums">{currentPlayer.tricksWon}</b></div>
                      <div className="flex justify-between"><span>Раунд</span><b className="text-green-400 tabular-nums">{calculateTrickPoints(currentPlayer.id)}</b></div>
                      {gameState.phase === 'trick_playing' && isCurrentPlayer && (
                        <div className="mt-1 text-green-400 font-bold">▶ ваш ход</div>
                      )}
                    </div>

                    {/* центр — вся свободная ширина отдана картам */}
                    <div ref={setHandBox} className="flex-1 min-w-0 flex items-center justify-center overflow-hidden" data-hand-row>
                      {hand.map((card: any, index: number) => {
                        const assigned = Object.values(giveAssignments).some((c: any) => sameCard(c, card))
                        const isPending = sameCard(pendingGiveCard, card)
                        const prev = index > 0 ? hand[index - 1] : null
                        const newSuit = prev && prev.suit !== card.suit
                        const isRed = card.suit === 'hearts' || card.suit === 'diamonds'
                        const inGivePhase = gameState.phase === 'give_cards' && isCurrentPlayer
                        const ml = index === 0 ? 0 : step + (newSuit ? SUIT_EXTRA : 0) - CARD_W
                        return (
                          <button key={index}
                            data-hand-card={`${card.rank}${card.suit}`}
                            data-assigned={assigned ? '1' : '0'}
                            onClick={() => {
                              if (inGivePhase) pickGiveCard(card)
                              else if (gameState.phase === 'trick_playing' && isCurrentPlayer) handlePlayCard(card)
                            }}
                            disabled={!isCurrentPlayer ||
                              (gameState.phase !== 'give_cards' && gameState.phase !== 'trick_playing')}
                            style={{ marginLeft: `${ml}px` }}
                            className={`relative bg-white rounded-lg p-2 w-[84px] h-32 shrink-0 flex flex-col items-center justify-center shadow-md transition-transform duration-150 ${
                              isCurrentPlayer && (gameState.phase === 'give_cards' || gameState.phase === 'trick_playing')
                                ? 'hover:bg-gray-100 cursor-pointer hover:z-30 hover:-translate-y-2' : 'opacity-60 cursor-not-allowed'
                            } ${assigned ? 'opacity-40 ring-2 ring-green-500' : ''} ${
                              isPending ? 'ring-4 ring-yellow-500 bg-yellow-50 z-20' : ''
                            }`}>
                            <div className={`text-2xl font-bold ${isRed ? 'text-red-600' : 'text-black'}`}>
                              {card.rank}{suitSym(card.suit)}
                            </div>
                            <div className="text-[10px] text-gray-500">{card.value}pt</div>
                          </button>
                        )
                      })}
                    </div>

                    {/* справа — только действия, компактно */}
                    <div className="w-[168px] shrink-0 flex flex-col gap-1 justify-center">
                      {gameState.phase === 'waiting' && isCurrentPlayer && (
                        <button onClick={handleStartGame} className="bg-green-600 hover:bg-green-700 px-3 py-2 rounded-lg font-bold text-white text-sm">Start Game</button>
                      )}
                      {gameState.phase === 'bidding' && isCurrentPlayer && (() => {
                        // Движок не принимает ставки при счёте −120 и ниже
                        // (кроме открытия торгов за 100). Убираем «мёртвые» кнопки,
                        // иначе клики уходят в пустоту и торг «залипает».
                        const lowScore = (currentPlayer?.score ?? 0) <= -120;
                        const canOpenAt100 = gameState.bid === 0;
                        const hideBids = lowScore && !canOpenAt100;
                        return (
                          <>
                            {hideBids ? (
                              <div className="text-[10px] text-rose-300 leading-tight">Счёт −120 или ниже: торговаться нельзя</div>
                            ) : (
                              <div className="flex gap-1 flex-wrap justify-start max-h-[150px] overflow-y-auto">
                                {getValidBidAmounts()
                                  .filter((bid: number) => !(lowScore && bid !== 100))
                                  .slice(0, 12)
                                  .map((bid: number) => (
                                    <button key={bid} onClick={() => handlePlaceBid(bid)} className="bg-blue-600 hover:bg-blue-700 px-2 py-1 rounded font-bold text-white text-xs tabular-nums">{bid}</button>
                                  ))}
                              </div>
                            )}
                            <button onClick={handlePassBid} className="bg-gray-600 hover:bg-gray-700 px-3 py-1.5 rounded-lg font-bold text-white text-sm">Пас</button>
                          </>
                        )
                      })()}
                      {gameState.phase === 'talon_open' && isCurrentPlayer && (
                        <button onClick={handleTakeTalon} className="bg-yellow-600 hover:bg-yellow-700 px-3 py-2 rounded-lg font-bold text-white text-sm">Взять прикуп</button>
                      )}
                      {gameState.phase === 'give_cards' && isCurrentPlayer && (() => {
                        const placed = [leftOpponent, rightOpponent].filter((p: any) => p && giveAssignments[p.id]).length
                        const ready = placed === 2
                        return (
                          <>
                            <button onClick={handleGiveCards} disabled={!ready}
                              className={`px-3 py-2 rounded-lg font-bold text-white text-sm ${
                                ready ? 'bg-green-600 hover:bg-green-700' : 'bg-green-800 opacity-50 cursor-not-allowed'
                              }`}>
                              Передать ({placed}/2)
                            </button>
                            {gameState.rules?.writeOffEnabled !== false && gameState.bidderId === user?.id && (
                              <button onClick={handleWriteOff} data-writeoff="1"
                                className="px-3 py-1.5 rounded-lg font-bold text-white text-xs bg-rose-700 hover:bg-rose-600">
                                Расписаться
                              </button>
                            )}
                            {gameState.rules?.redealTalonUnder5 === true
                              && gameState.bidderId === user?.id
                              && gameState.bid === 100
                              && (gameState.talonPoints ?? 99) < 5 && (
                              <button onClick={handleRequestRedeal} data-redeal="1"
                                className="px-3 py-1.5 rounded-lg font-bold text-white text-xs bg-sky-700 hover:bg-sky-600">
                                Пересдача (прикуп {(gameState.talonPoints ?? 0)})
                              </button>
                            )}
                          </>
                        )
                      })()}
                      {gameState.phase === 'declare_final_bid' && isCurrentPlayer && (
                        <>
                          <select value={finalBidAmount} onChange={(e) => setFinalBidAmount(Number(e.target.value))}
                            className="bg-gray-700 text-white px-2 py-1.5 rounded-lg w-full text-sm">
                            {validBids.map((bid) => <option key={bid} value={bid}>{bid}</option>)}
                          </select>
                          <button onClick={handleDeclareFinalBid} disabled={finalBidAmount < (gameState?.bid || 0)}
                            className={`px-2 py-1.5 rounded-lg font-bold text-white text-xs ${
                              finalBidAmount >= (gameState?.bid || 0) ? 'bg-purple-600 hover:bg-purple-700' : 'bg-purple-900 opacity-50 cursor-not-allowed'
                            }`}>
                            Заказ {finalBidAmount}
                          </button>
                          {gameState.rules?.writeOffEnabled !== false && gameState.bidderId === user?.id && (
                            <button onClick={handleWriteOff} data-writeoff="1"
                              className="px-2 py-1.5 rounded-lg font-bold text-white text-xs bg-rose-700 hover:bg-rose-600">
                              Расписаться
                            </button>
                          )}
                        </>
                      )}
                      {gameState.phase === 'trick_playing' && (
                        <>
                          <div className="flex items-center gap-1 text-[10px] text-gray-300">
                            <span>Марьяж</span>
                            <button
                              onClick={() => switchMarriageMode('auto')}
                              className={`px-1.5 py-0.5 rounded font-bold ${
                                marriageMode === 'auto' ? 'bg-yellow-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
                              }`}
                            >
                              авто
                            </button>
                            <button
                              onClick={() => switchMarriageMode('manual')}
                              className={`px-1.5 py-0.5 rounded font-bold ${
                                marriageMode === 'manual' ? 'bg-yellow-600 text-white' : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
                              }`}
                            >
                              вручную
                            </button>
                          </div>
                          {marriageMode === 'manual' && isCurrentPlayer && getAvailableMarriages().length > 0 && (
                            <div className="flex gap-1 flex-wrap">
                              {getAvailableMarriages().map((suit) => (
                                <button key={suit} onClick={() => handleDeclareMarriage(suit)}
                                  className="bg-yellow-600 hover:bg-yellow-700 px-2 py-1 rounded font-bold text-white text-xs">
                                  {suitSym(suit)}
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </section>
                )
              })()}

              {/* Совместимость с автопилотом: разбор текущей взятки по DOM */}
              <div className="sr-only">
                <h3>Current Trick</h3>
                <div>
                  {gameState.currentTrick.map((c: any, i: number) => (
                    <div key={i}>{c.card.rank}{suitSym(c.card.suit)}</div>
                  ))}
                </div>
              </div>
            </main>
          </div>

          <div className="w-full xl:w-72 flex-none space-y-3">
          {/* История раундов: нарастающий итог, свежие сверху */}
          <details open className="rounded-xl border border-gray-700 bg-gray-800/90 overflow-hidden shadow-lg">
            <summary className="bg-gray-900 px-3 py-2 cursor-pointer">
              <div className="font-bold text-white text-sm">История раундов</div>
              <div className="text-[10px] text-gray-400">нарастающий итог · последние сверху</div>
            </summary>
            <div className="max-h-[420px] overflow-y-auto">
              {scoreHistory.length > 0 ? (
                <table className="w-full text-xs">
                  <thead className="bg-gray-700/60 sticky top-0">
                    <tr>
                      <th className="px-1 py-1 text-gray-300">#</th>
                      {gameState.players.map((player) => (
                        <th key={player.id} className="px-1 py-1 text-gray-300 whitespace-nowrap">
                          {player.nickname.length > 6 ? player.nickname.slice(0, 6) + '…' : player.nickname}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {scoreHistory.map((entry, index) => {
                      // entry.roundNumber = N — это итог раунда N-1
                      // (запись создаётся при переходе к раунду N).
                      // Поэтому подпись = N-1: первая запись — стартовое
                      // состояние «#0», затем раунды 1, 2, ...
                      const shownRound = entry.roundNumber - 1
                      return (
                        <tr key={index} className={index % 2 === 0 ? 'bg-gray-800/60' : 'bg-gray-800/30'}>
                          <td className="px-1 py-1 text-yellow-400 text-center font-bold border-b border-gray-700">#{shownRound}</td>
                          {gameState.players.map((player) => (
                            <td key={player.id} className="px-1 py-1 text-center text-white font-mono border-b border-gray-700">
                              {shownRound === 0 ? '' : (entry.scores[player.id] ?? 0)}
                            </td>
                          ))}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              ) : (
                <div className="px-3 py-6 text-center text-gray-500 text-xs">No rounds completed yet</div>
              )}
            </div>
          </details>

          {/* Настройки партии: создатель правит до старта, остальные смотрят */}
          <details className="rounded-xl border border-gray-700 bg-gray-800/90 overflow-hidden shadow-lg">
            <summary className="bg-gray-900 px-3 py-2 cursor-pointer">
              <div className="font-bold text-white text-sm">Настройки партии</div>
              <div className="text-[10px] text-gray-400">
                {canEditRules ? 'можно менять до старта' : 'только просмотр'}
              </div>
            </summary>
            <div className="p-2 max-h-[420px] overflow-y-auto">
              <GameRulesForm
                rules={rulesForm}
                onChange={handleRulesChange}
                disabled={!canEditRules}
              />
            </div>
          </details>
          </div>
        </div>
      </div>
    </div>
  )
}
