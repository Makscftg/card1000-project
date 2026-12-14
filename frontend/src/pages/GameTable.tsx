import { useState, useEffect, useRef } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { io, Socket } from 'socket.io-client'
import { useAuth } from '../hooks/useAuth'
import GameRulesForm from '../components/GameRulesForm'
import { GameRules, normalizeRules } from '../types/gameRules'
import '../table.css'

interface GamePlayer {
  id: string
  nickname: string
  score: number
  hand: any[]
  tricksWon: number
  isOnBarrel: boolean
  bolts?: number
  writeOffs?: number
  barrelAttempts?: number
  barrelSlides?: number
}

// Компактные маркеры состояния игрока, запоминаемые вместе с итогом раунда.
interface RoundMark {
  barrels: number        // накопительное число заходов на бочку
  barrelAttempts: number // попытки текущей бочки
  onBarrel: boolean
  bolts: number
  writeOffs: number
}

interface GameState {
  id: string
  status: string
  phase: string
  players: GamePlayer[]
  dealerIndex: number
  currentPlayerIndex: number
  bid: number
  bidderId: string | null
  bidActions?: { playerId: string; action: 'bid' | 'pass'; amount?: number }[]
  trumpSuit: string | null
  trumpDeclarerId?: string | null
  tricks: any[]
  currentTrick: any[]
  talon: any[]
  talonPoints?: number
  roundNumber: number
  goldenKon?: boolean
  goldenKonRound?: number
  goldenKonSuccess?: boolean
  goldenKonCycles?: number
  logs: any[]
  rules: Record<string, any>
}

const MARRIAGE_POINTS = {
  hearts: { notrump: 100, trump: 100 },
  diamonds: { notrump: 80, trump: 80 },
  clubs: { notrump: 60, trump: 60 },
  spades: { notrump: 40, trump: 40 }
} as const

const PHASE_RU: Record<string, string> = {
  waiting: 'Ожидание',
  dealing: 'Раздача',
  bidding: 'Торги',
  talon_open: 'Прикуп',
  give_cards: 'Снос',
  declare_final_bid: 'Заказ',
  trick_playing: 'Розыгрыш',
  scoring: 'Подсчёт',
  round_finished: 'Финал'
}

const SUIT_ORDER = ['hearts', 'diamonds', 'clubs', 'spades']
const RANK_SORT: Record<string, number> = { '9': 0, 'J': 1, 'Q': 2, 'K': 3, '10': 4, 'A': 5 }

const sortHandForDisplay = (hand: any[], order: 'asc' | 'desc'): any[] =>
  [...hand].sort((a, b) => {
    const suitDiff = SUIT_ORDER.indexOf(a.suit) - SUIT_ORDER.indexOf(b.suit)
    if (suitDiff !== 0) return suitDiff
    const rankDiff = (RANK_SORT[a.rank] ?? 0) - (RANK_SORT[b.rank] ?? 0)
    return order === 'asc' ? rankDiff : -rankDiff
  })

const hasMarriage = (hand: any[], suit: string): boolean => {
  const suitCards = hand.filter((c: any) => c.suit === suit)
  return suitCards.some((c: any) => c.rank === 'K') && suitCards.some((c: any) => c.rank === 'Q')
}

const sameCard = (a: any, b: any): boolean =>
  !!a && !!b && a.rank === b.rank && a.suit === b.suit

// Мини-бочка: контур + полоски, равные числу потраченных попыток (0..3).
const barrelGlyph = (attempts: number, dim: boolean, key: number) => (
  <svg key={key} className={`tt-rm-barrel ${dim ? 'is-dim' : ''}`} viewBox="0 0 10 12" aria-hidden="true">
    <path d="M2 1 Q0 6 2 11 L8 11 Q10 6 8 1 Z" fill="rgba(197,139,255,.12)" stroke="currentColor" strokeWidth={1.2} />
    {attempts >= 1 && <path d="M2.4 9.6 H7.6" stroke="currentColor" strokeWidth={1} />}
    {attempts >= 2 && <path d="M1.9 7.2 H8.1" stroke="currentColor" strokeWidth={1} />}
    {attempts >= 3 && <path d="M2.4 4.8 H7.6" stroke="currentColor" strokeWidth={1} />}
  </svg>
)

export default function GameTable() {
  const { gameId } = useParams<{ gameId: string }>()
  const { user } = useAuth()
  const navigate = useNavigate()

  const [gameState, setGameState] = useState<GameState | null>(null)
  const [socket, setSocket] = useState<Socket | null>(null)
  const socketRef = useRef<Socket | null>(null)
  const [drawer, setDrawer] = useState<'score' | 'rules' | null>(null)

  const [giveAssignments, setGiveAssignments] = useState<Record<string, any>>({})
  const [pendingGiveCard, setPendingGiveCard] = useState<any>(null)

  const [marriageMode, setMarriageMode] = useState<'auto' | 'manual'>(() => {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('marriageMode') : null
    return saved === 'manual' ? 'manual' : 'auto'
  })
  const [queuedMarriage, setQueuedMarriage] = useState<string | null>(null)
  const [handOrder, setHandOrder] = useState<'asc' | 'desc'>(() => {
    const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('handOrder') : null
    return saved === 'desc' ? 'desc' : 'asc'
  })
  const declaredMarriagesRef = useRef<string[]>([])

  const [finalBidAmount, setFinalBidAmount] = useState<number>(0)

  const [showTrickEndDelay, setShowTrickEndDelay] = useState<boolean>(false)
  const [lastCompletedTrick, setLastCompletedTrick] = useState<any[]>([])
  const previousTricksLengthRef = useRef<number>(0)
  const trickEndTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [scoreHistory, setScoreHistory] = useState<Array<{
    roundNumber: number
    scores: Record<string, number>
    marks: Record<string, RoundMark>
    writeOffLimit: number
  }>>([])

  const calculateMaxPossibleBid = (hand: any[], trumpSuit: string | null): number => {
    let marriagePoints = 0
    const suits: ('hearts' | 'diamonds' | 'clubs' | 'spades')[] =
      ['hearts', 'diamonds', 'clubs', 'spades']
    for (const suit of suits) {
      if (hasMarriage(hand, suit)) {
        marriagePoints += MARRIAGE_POINTS[suit][suit === trumpSuit ? 'trump' : 'notrump']
      }
    }
    // Тузовый марьяж тоже даёт право торговаться выше: 4 туза = +200.
    const aceMarriageOn = gameState?.rules?.aceMarriage && gameState.rules.aceMarriage !== 'off'
    if (aceMarriageOn && hand.filter((c: any) => c.rank === 'A').length === 4) {
      marriagePoints += 200
    }
    return 120 + marriagePoints
  }

  const generateValidBids = (currentBid: number, maxBid: number): number[] => {
    const bids: number[] = []
    const minBid = Math.max(100, currentBid)
    for (let bid = minBid; bid <= maxBid; bid += 5) bids.push(bid)
    return bids
  }

  const getValidBidAmounts = (): number[] => {
    if (!gameState) return []
    const currentBid = gameState.bid || 0
    const minBid = Math.max(100, currentBid + 5)
    const maxBid = currentPlayer ? calculateMaxPossibleBid(currentPlayer.hand, gameState.trumpSuit) : 200
    return generateValidBids(minBid, Math.min(maxBid, 620))
  }

  useEffect(() => {
    const newSocket = io('/game', {
      transports: ['websocket'],
      query: { token: localStorage.getItem('token') }
    })
    socketRef.current = newSocket
    setSocket(newSocket)
    newSocket.emit('join_game', {
      gameId,
      playerId: user?.id,
      nickname: user?.nickname
    })
    newSocket.on('game_state', (state: GameState) => {
      setGameState(state)
      setFinalBidAmount(state.bid > 0 ? state.bid : 100)
    })
    newSocket.on('error', (error: any) => console.error('Socket error:', error))
    return () => { newSocket.close() }
  }, [gameId, user])

  // История раундов: в финале добавляем запись за последний сыгранный раунд.
  useEffect(() => {
    if (!gameState) return
    const round = gameState.roundNumber
    if (round <= 0) return
    const key = gameState.status === 'finished' ? round + 1 : round
    const currentScores: Record<string, number> = {}
    const currentMarks: Record<string, RoundMark> = {}
    gameState.players.forEach(p => {
      currentScores[p.id] = p.score
      // Счётчик бочек = уже случившиеся скатывания + текущий заход.
      // При падении на ноль движок обнуляет barrelSlides — иконки исчезают.
      currentMarks[p.id] = {
        barrels: (p.barrelSlides ?? 0) + (p.isOnBarrel ? 1 : 0),
        barrelAttempts: p.barrelAttempts ?? 0,
        onBarrel: !!p.isOnBarrel,
        bolts: p.bolts ?? 0,
        writeOffs: p.writeOffs ?? 0
      }
    })

    setScoreHistory(prev => {
      if (prev.some(entry => entry.roundNumber === key)) return prev
      return [{
        roundNumber: key,
        scores: currentScores,
        marks: currentMarks,
        writeOffLimit: gameState.rules?.writeOffLimit ?? 0
      }, ...prev].slice(0, 12)
    })
  }, [gameState?.roundNumber, gameState?.players, gameState?.status])

  useEffect(() => {
    if (gameState) previousTricksLengthRef.current = gameState.tricks.length
  }, [gameState?.roundNumber])

  const handleStartGame = () => {
    if (socket) socket.emit('start_game', { gameId })
  }

  const handlePlaceBid = (amount: number) => {
    if (socket) socket.emit('place_bid', { gameId, playerId: user?.id, amount })
  }

  const handlePassBid = () => {
    if (socket) socket.emit('pass_bid', { gameId, playerId: user?.id })
  }

  const handleTakeTalon = () => {
    if (socket) socket.emit('take_talon', { gameId, playerId: user?.id })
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
      targetPlayerIds: [leftOpponent.id, rightOpponent.id]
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
    if (socket) socket.emit('write_off', { gameId, playerId: user?.id })
  }

  const handleRequestRedeal = () => {
    if (socket) socket.emit('request_redeal', { gameId, playerId: user?.id })
  }

  const handlePlayCard = (card: any) => {
    if (!socket || !isCurrentPlayer || gameState?.phase !== 'trick_playing') return

    const me = gameState.players.find(p => p.id === user?.id)
    const leading = gameState.currentTrick.length === 0
    const isMarriageCard = leading && (card.rank === 'K' || card.rank === 'Q')
    const hasMarriageInHand = !!me && hasMarriage(me.hand, card.suit)
    const marriageAllowed = gameState.rules?.marriageFromFirstTrick || (me?.tricksWon ?? 0) > 0
    const alreadyDeclared = declaredMarriagesRef.current.includes(card.suit)
    const shouldDeclare = isMarriageCard && hasMarriageInHand && marriageAllowed && !alreadyDeclared &&
      (marriageMode === 'auto' || queuedMarriage === card.suit)

    if (shouldDeclare) {
      // Козырем масть становится только в момент хода картой марьяжа (K или Q).
      declaredMarriagesRef.current.push(card.suit)
      socket.emit('declare_marriage', { gameId, playerId: user?.id, suit: card.suit })
    }

    setQueuedMarriage(null)
    socket.emit('play_card', { gameId, playerId: user?.id, card })
  }

  const handleDeclareMarriage = (suit: string) => {
    if (!isCurrentPlayer || gameState?.phase !== 'trick_playing') return
    if (!getAvailableMarriages().includes(suit)) return
    setQueuedMarriage(prev => prev === suit ? null : suit)
  }

  const calculateTrickPoints = (playerId: string): number => {
    if (!gameState) return 0
    let total = 0
    for (const trick of gameState.tricks) {
      if (trick.winnerId === playerId) total += trick.points || 0
      if (trick.marriageBonusOwnerId === playerId) total += trick.marriagePoints || 0
    }
    return total
  }

  const getAvailableMarriages = () => {
    if (!currentPlayer || !gameState) return []
    if (!isCurrentPlayer) return []
    if (gameState.phase !== 'trick_playing') return []
    if (gameState.currentTrick.length > 0) return []
    if (!gameState.rules?.marriageFromFirstTrick && (currentPlayer.tricksWon ?? 0) === 0) return []
    const suits = ['hearts', 'diamonds', 'clubs', 'spades']
    return suits.filter(suit => {
      const cards = currentPlayer.hand.filter((c: any) => c.suit === suit)
      return cards.some((c: any) => c.rank === 'K') &&
        cards.some((c: any) => c.rank === 'Q') &&
        !declaredMarriagesRef.current.includes(suit)
    })
  }

  useEffect(() => {
    if (!gameState) return
    const currentTricksLength = gameState.tricks.length
    if (currentTricksLength > previousTricksLengthRef.current && currentTricksLength > 0) {
      const lastTrick = gameState.tricks[currentTricksLength - 1]
      setLastCompletedTrick(lastTrick.cards || [])
      setShowTrickEndDelay(true)
      previousTricksLengthRef.current = currentTricksLength
      if (trickEndTimerRef.current) clearTimeout(trickEndTimerRef.current)
      trickEndTimerRef.current = setTimeout(() => {
        setShowTrickEndDelay(false)
        setLastCompletedTrick([])
        trickEndTimerRef.current = null
      }, 2000)
    }
  }, [gameState?.tricks.length])

  useEffect(() => () => {
    if (trickEndTimerRef.current) clearTimeout(trickEndTimerRef.current)
  }, [])

  useEffect(() => {
    if (gameState?.phase !== 'give_cards') {
      setGiveAssignments({})
      setPendingGiveCard(null)
    }
  }, [gameState?.phase, gameState?.roundNumber])

  useEffect(() => {
    declaredMarriagesRef.current = []
    setQueuedMarriage(null)
  }, [gameState?.roundNumber])

  useEffect(() => {
    if (gameState?.phase !== 'trick_playing') setQueuedMarriage(null)
  }, [gameState?.phase])

  const switchMarriageMode = (mode: 'auto' | 'manual') => {
    setMarriageMode(mode)
    setQueuedMarriage(null)
    try { localStorage.setItem('marriageMode', mode) } catch { /* noop */ }
  }

  const pickGiveCard = (card: any) => {
    const owner = Object.keys(giveAssignments).find(pid => sameCard(giveAssignments[pid], card))
    if (owner) {
      setGiveAssignments(prev => {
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
    setGiveAssignments(prev => {
      const next: Record<string, any> = {}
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
  const visibleHand = sortHandForDisplay(
    (currentPlayer?.hand || []).filter((card: any) =>
      !Object.values(giveAssignments).some((assigned: any) => sameCard(assigned, card))
    ),
    handOrder
  )
  const toggleHandOrder = () => {
    const next = handOrder === 'asc' ? 'desc' : 'asc'
    setHandOrder(next)
    try { localStorage.setItem('handOrder', next) } catch { /* noop */ }
  }
  const isCurrentPlayer = gameState.players[gameState.currentPlayerIndex]?.id === user?.id

  const mySeatIndex = gameState.players.findIndex(p => p.id === user?.id)
  const seatAt = (offset: number) => {
    if (mySeatIndex === -1) return null
    return gameState.players[(mySeatIndex + offset) % gameState.players.length]
  }
  const leftOpponent = seatAt(1) || gameState.players.filter(p => p.id !== user?.id)[0]
  const rightOpponent = seatAt(2) || gameState.players.filter(p => p.id !== user?.id)[1]
  const thirdOpponent = gameState.players.length > 3 ? seatAt(3) : null

  const maxPossibleBid = currentPlayer && gameState
    ? calculateMaxPossibleBid(currentPlayer.hand, gameState.trumpSuit)
    : 200
  const validBids = generateValidBids(gameState.bid, Math.min(maxPossibleBid, 620))
  const currentTurn = gameState.players[gameState.currentPlayerIndex]
  const trumpDeclarer = gameState.trumpDeclarerId
    ? gameState.players.find(p => p.id === gameState.trumpDeclarerId)
    : undefined

  const writeOffLimit = gameState.rules?.writeOffLimit ?? 0
  const writeOffsUsed = currentPlayer?.writeOffs ?? 0
  const writeOffIncrement = gameState.goldenKon ? 2 : 1
  const writeOffLimitReached = writeOffLimit > 0 && writeOffsUsed + writeOffIncrement > writeOffLimit
  const canWriteOff = gameState.rules?.writeOffEnabled !== false &&
    gameState.bidderId === user?.id && !writeOffLimitReached

  const isCreator = gameState.players[0]?.id === user?.id
  const canEditRules = isCreator && gameState.phase === 'waiting'
  const rulesForm = normalizeRules(gameState.rules as Partial<GameRules>)
  const handleRulesChange = (next: GameRules) => {
    socketRef.current?.emit('update_rules', { gameId, playerId: user?.id, rules: next })
  }

  const suitSym = (s: string) => s === 'hearts' ? '♥' : s === 'diamonds' ? '♦' : s === 'clubs' ? '♣' : '♠'
  const shortName = (name: string) => name.length > 8 ? name.slice(0, 8) + '…' : name
  const avatarClass = (player: GamePlayer) => {
    if (player.id === user?.id) return 'tt-avatar-me'
    return gameState.players.indexOf(player) % 2 === 0 ? 'tt-avatar-a' : 'tt-avatar-b'
  }
  const initials = (player: GamePlayer) => {
    if (player.id === user?.id) return 'ВЫ'
    return player.nickname.slice(0, 2).toUpperCase()
  }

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

  const showLastTrick = showTrickEndDelay && lastCompletedTrick.length > 0 && gameState.currentTrick.length === 0
  const shownTrick = showLastTrick ? lastCompletedTrick : gameState.currentTrick
  const lastTrickWinnerId = showLastTrick
    ? gameState.tricks[gameState.tricks.length - 1]?.winnerId
    : null

  const trickPoints = gameState.currentTrick.reduce((sum: number, x: any) => sum + (x.card?.value || 0), 0)
  const barrelLimit = gameState.rules?.barrelAttempts ?? 3

  // ---------- визуальные блоки ----------

  const cardView = (card: any, extra = '') => (
    <div className={`tt-card suit-${card.suit} ${extra}`}>
      <span className="tt-corner"><b>{card.rank}</b><i>{suitSym(card.suit)}</i></span>
      <span className="tt-big-suit">{suitSym(card.suit)}</span>
      <span className="tt-corner tt-corner-b"><b>{card.rank}</b><i>{suitSym(card.suit)}</i></span>
    </div>
  )

  const seatPanel = (player: GamePlayer | null | undefined, pos: 'left' | 'right' | 'self' | 'extra') => {
    if (!player) return null
    const idx = gameState.players.findIndex(p => p.id === player.id)
    const active = gameState.currentPlayerIndex === idx
    const barrelChip = player.isOnBarrel
      ? `бочка ${player.barrelAttempts ?? 0}/${barrelLimit}`
      : (player.barrelSlides ?? 0) > 0
        ? `скаты ${player.barrelSlides}`
        : 'бочка —'
    return (
      <article className={`tt-seat tt-seat-${pos} ${active ? 'is-active' : ''}`}>
        <div className={`tt-avatar ${avatarClass(player)}`}>{initials(player)}</div>
        <div className="tt-seat-body">
          <div className="tt-seat-top">
            <span className="tt-seat-name" title={player.nickname}>{player.nickname}</span>
            <span className={`tt-turn-dot ${active ? 'is-on' : ''}`} />
          </div>
          <div className="tt-seat-score">{player.score}</div>
          <div className="tt-seat-roles">
            {gameState.dealerIndex === idx && <span className="tt-mini-chip">раздающий</span>}
            {gameState.bidderId === player.id && <span className="tt-mini-chip is-gold">заказчик</span>}
            {gameState.trumpDeclarerId === player.id && gameState.trumpSuit && (
              <span className="tt-mini-chip is-gold">козырь {suitSym(gameState.trumpSuit)}</span>
            )}
          </div>
          <div className="tt-seat-stats">
            <span className="tt-stat">взятки {player.tricksWon}</span>
            <span className="tt-stat">очки взяток {calculateTrickPoints(player.id)}</span>
            <span className="tt-stat tt-stat-bolts">болты {player.bolts ?? 0}</span>
            <span className="tt-stat tt-stat-writeoffs">
              росписи {player.writeOffs ?? 0}{(gameState.rules?.writeOffLimit ?? 0) > 0 ? `/${gameState.rules.writeOffLimit}` : ''}
            </span>
            <span className="tt-stat tt-stat-barrel">{barrelChip}</span>
          </div>
          {phaseAction(player) && <div className="tt-seat-action">{phaseAction(player)}</div>}
        </div>
      </article>
    )
  }

  const standingsView = () => {
    const ranked = [...gameState.players].sort((a, b) => b.score - a.score)
    const top = ranked[0]?.score ?? 0
    return (
      <div className="tt-standings">
        {ranked.map((player, place) => {
          const pct = Math.max(0, Math.min(100, (player.score / 1000) * 100))
          const cls = [
            'tt-standing',
            player.score === top ? 'is-leader' : '',
            player.score < 0 ? 'is-negative' : '',
            player.id === user?.id ? 'is-you' : ''
          ].filter(Boolean).join(' ')
          return (
            <div className={cls} key={player.id}>
              <span className="tt-stand-place" title="место">{place + 1}</span>
              <div className={`tt-stand-avatar ${avatarClass(player)}`}>{initials(player)}</div>
              <div className="tt-stand-body">
                <div className="tt-stand-top">
                  <span className="tt-stand-name">{player.nickname}</span>
                  <span className="tt-stand-score">{player.score}</span>
                </div>
                <div className="tt-stand-bar"><i style={{ width: `${pct}%` }} /></div>
              </div>
              <span className="tt-stand-tricks" title="взятки">{player.tricksWon}</span>
            </div>
          )
        })}
      </div>
    )
  }

  const roundMarkCell = (entry: (typeof scoreHistory)[number], player: GamePlayer) => {
    const mark = entry.marks?.[player.id]
    const barrelCount = Math.min(mark?.barrels ?? 0, barrelLimit)
    const boltCount = Math.min(mark?.bolts ?? 0, 3)
    const writeOffs = mark?.writeOffs ?? 0
    const woLimit = entry.writeOffLimit ?? 0
    return (
      <span className="tt-rm-cell" style={{ ['--tt-bm' as any]: barrelLimit }}>
        <span
          className="tt-rm-barrels"
          title={barrelCount > 0 ? `бочек ${barrelCount}, попыток ${mark?.barrelAttempts ?? 0}/${barrelLimit}` : undefined}
        >
          {Array.from({ length: barrelCount }, (_, i) =>
            barrelGlyph(i === barrelCount - 1 ? (mark?.barrelAttempts ?? 0) : 3, !mark?.onBarrel, i)
          )}
        </span>
        <span className="tt-rm-score">{entry.scores[player.id] ?? 0}</span>
        <span className="tt-rm-after">
          <span className="tt-rm-bolts" title={boltCount > 0 ? `болты ${boltCount}` : undefined}>
            {Array.from({ length: boltCount }, (_, i) => (
              <i key={i} className={`tt-rm-bolt ${i % 2 === 0 ? 'is-r' : 'is-l'}`}>T</i>
            ))}
          </span>
          <span
            className="tt-rm-wo"
            title={writeOffs > 0 ? `росписи ${writeOffs}${woLimit > 0 ? `/${woLimit}` : ''}` : undefined}
          >
            {writeOffs > 0 && (
              <><b>Р</b><sup>{writeOffs}</sup>{woLimit > 0 && <span>/{woLimit}</span>}</>
            )}
          </span>
        </span>
      </span>
    )
  }

  const roundsView = () => (
    <div className="tt-rounds-scroll">
      {scoreHistory.length > 0 ? (
        <table className="tt-rounds-table tt-rm">
          <thead>
            <tr>
              <th>№</th>
              {gameState.players.map(p => (
                <th key={p.id}>{shortName(p.nickname)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {scoreHistory.map((entry, index) => {
              const shown = entry.roundNumber - 1
              const cls = index === 0 && gameState.status === 'finished'
                ? 'is-final'
                : index === 0 ? 'is-current' : ''
              return (
                <tr className={cls} key={index}>
                  <td>{shown}</td>
                  {gameState.players.map(p => (
                    <td key={p.id}>{shown === 0 ? '' : roundMarkCell(entry, p)}</td>
                  ))}
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : (
        <div className="tt-empty">Пока нет завершённых раундов</div>
      )}
    </div>
  )

  const zonesView = () => {
    if (gameState.phase === 'bidding') {
      const bidSlot = (player: GamePlayer | null | undefined, pos: 'left' | 'right' | 'me') => {
        if (!player) return null
        const idx = gameState.players.findIndex(p => p.id === player.id)
        const active = gameState.currentPlayerIndex === idx
        const said = (gameState.bidActions || []).find((a: any) => a.playerId === player.id)
        const state = said ? said.action : 'waiting'
        const debugPos = pos === 'me' ? 'bottom-0' : pos === 'right' ? 'right-0' : 'left-0'
        return (
          <div
            className={`tt-slot tt-slot-${pos} ${debugPos} ${active ? 'is-active' : ''}`}
            data-bid-zone={player.id}
            data-bid-state={state}
          >
            <div className="tt-slot-who" data-bid-name>
              <span className={`tt-slot-avatar ${avatarClass(player)}`}>{initials(player)}</span>
              <span>{shortName(player.nickname)}{active ? ' · думает' : ''}</span>
            </div>
            <div className={`tt-bid-zone ${active ? 'is-active' : said ? (said.action === 'pass' ? 'is-pass' : 'is-bid') : ''}`} data-bid-value>
              {!said ? (
                <span className="tt-bid-wait">Ожидание ставки</span>
              ) : said.action === 'pass' ? (
                <span className="tt-bid-pass">пас</span>
              ) : (
                <>
                  <span className="tt-bid-amount">{said.amount}</span>
                  <span className="tt-bid-sub">очков</span>
                </>
              )}
            </div>
          </div>
        )
      }
      return (
        <>
          {bidSlot(leftOpponent, 'left')}
          {bidSlot(rightOpponent, 'right')}
          {bidSlot(currentPlayer, 'me')}
        </>
      )
    }

    if (gameState.phase === 'give_cards') {
      const giveSlot = (player: GamePlayer | null | undefined, pos: 'left' | 'right') => {
        if (!player) return null
        const assigned = giveAssignments[player.id]
        const canPlace = isCurrentPlayer && !!pendingGiveCard && !assigned
        return (
          <div className={`tt-slot tt-slot-${pos}`}>
            <div className="tt-slot-who">
              <span className={`tt-slot-avatar ${avatarClass(player)}`}>{initials(player)}</span>
              <span>{shortName(player.nickname)}</span>
            </div>
            <button
              type="button"
              data-give-zone={player.id}
              data-give-filled={assigned ? '1' : '0'}
              disabled={!isCurrentPlayer || (!assigned && !pendingGiveCard)}
              className={`tt-give-zone ${assigned ? 'is-filled' : canPlace ? 'is-ready' : ''}`}
              onClick={() => {
                if (!isCurrentPlayer) return
                if (assigned) pickGiveCard(assigned)
                else if (pendingGiveCard) assignGiveCard(player.id)
              }}
            >
              {assigned ? cardView(assigned) : <span>{canPlace ? 'положить сюда' : 'пусто'}</span>}
            </button>
            <div className="tt-slot-tag">{assigned ? 'вернуть' : ''}</div>
          </div>
        )
      }
      return (
        <>
          {giveSlot(leftOpponent, 'left')}
          {giveSlot(rightOpponent, 'right')}
          <div className="tt-slot tt-slot-me">
            <div className="tt-slot-who"><span className="tt-slot-avatar tt-avatar-me">ВЫ</span><span>Вы</span></div>
            <div className="tt-slot-card">
              <span>{pendingGiveCard ? `${pendingGiveCard.rank}${suitSym(pendingGiveCard.suit)} выбрана` : 'выберите карту'}</span>
            </div>
            <div className="tt-slot-tag">зона сноса</div>
          </div>
        </>
      )
    }

    if (gameState.phase === 'trick_playing' || gameState.phase === 'round_finished') {
      const trickSlot = (player: GamePlayer | null | undefined, pos: 'left' | 'right' | 'me') => {
        if (!player) return null
        const played = shownTrick.find((x: any) => x.playerId === player.id)
        const winning = !!lastTrickWinnerId && lastTrickWinnerId === player.id
        const label = played
          ? shownTrick.findIndex((x: any) => x.playerId === player.id) === 0 ? 'заход' : 'карта в взятке'
          : 'ждёт карту'
        return (
          <div className={`tt-slot tt-slot-${pos} ${winning ? 'is-winning' : ''} ${player.id === user?.id ? 'is-you' : ''}`}>
            <div className="tt-slot-who">
              <span className={`tt-slot-avatar ${avatarClass(player)}`}>{initials(player)}</span>
              <span>{shortName(player.nickname)}</span>
            </div>
            <div className={`tt-slot-card ${played ? 'has-card' : ''}`}>
              {played ? cardView(played.card) : <span>{label}</span>}
            </div>
            <div className="tt-slot-tag">{winning ? 'забирает' : played ? label : ''}</div>
          </div>
        )
      }
      return (
        <>
          {trickSlot(leftOpponent, 'left')}
          {trickSlot(rightOpponent, 'right')}
          {trickSlot(currentPlayer, 'me')}
          {thirdOpponent && <div className="tt-slot tt-slot-extra">
            <div className="tt-slot-who"><span className="tt-slot-avatar tt-avatar-b">{initials(thirdOpponent)}</span><span>{shortName(thirdOpponent.nickname)}</span></div>
            <div className="tt-slot-card"><span>четвёртый игрок</span></div>
          </div>}
        </>
      )
    }

    if (gameState.phase === 'talon_open') {
      return (
        <div className="tt-slot tt-slot-me">
          <div className="tt-slot-who"><span className="tt-slot-avatar tt-avatar-a">?</span><span>Прикуп</span></div>
          <div className="tt-slot-card">
            <div className="tt-card-back">?</div>
          </div>
          <div className="tt-slot-tag">{gameState.talon.length} карты</div>
        </div>
      )
    }

    if (gameState.phase === 'declare_final_bid') {
      return (
        <div className="tt-slot tt-slot-me">
          <div className="tt-slot-who"><span className="tt-slot-avatar tt-avatar-me">ВЫ</span><span>Финальная ставка</span></div>
          <div className="tt-slot-card"><span>заказ {gameState.bid}</span></div>
          <div className="tt-slot-tag">{gameState.players.find(p => p.id === gameState.bidderId)?.nickname || '—'}</div>
        </div>
      )
    }

    return (
      <div className="tt-slot tt-slot-me">
        <div className="tt-slot-card"><span>ожидание начала партии</span></div>
      </div>
    )
  }

  const dockView = () => {
    switch (gameState.phase) {
      case 'waiting':
        return (
          <div className="tt-panel">
            <div className="tt-dock-head"><span className="tt-dock-title">Лобби стола</span><b>{gameState.players.length}/3</b></div>
            <div className="tt-dock-row">
              {isCurrentPlayer ? (
                <button className="tt-action tt-action-green" onClick={handleStartGame}>Start Game</button>
              ) : (
                <span className="tt-hint">Ждём, пока создатель начнёт партию</span>
              )}
            </div>
          </div>
        )

      case 'bidding': {
        const lowScore = (currentPlayer?.score ?? 0) <= -120
        const canOpenAt100 = gameState.bid === 0
        const hideBids = lowScore && !canOpenAt100
        return (
          <div className="tt-panel">
            <div className="tt-dock-head">
              <span className="tt-dock-title">Торги</span>
              <b>{gameState.bid}</b>
              <span>{gameState.players.find(p => p.id === gameState.bidderId)?.nickname || '—'}</span>
            </div>
            {isCurrentPlayer ? (
              <>
                {hideBids ? (
                  <div className="tt-hint">Счёт −120 или ниже: торговаться нельзя</div>
                ) : (
                  <div className="tt-bid-grid">
                    {getValidBidAmounts()
                      .filter(bid => !(lowScore && bid !== 100))
                      .slice(0, 12)
                      .map(bid => (
                        <button key={bid} className="tt-bid-btn" onClick={() => handlePlaceBid(bid)}>{bid}</button>
                      ))}
                  </div>
                )}
                <div className="tt-dock-row">
                  <button className="tt-bid-btn tt-bid-pass" onClick={handlePassBid}>Пас</button>
                </div>
                <div className="tt-hint">Минимум {Math.max(100, gameState.bid + 5)} · шаг 5</div>
              </>
            ) : (
              <div className="tt-hint">Ход: {currentTurn?.nickname || '—'}</div>
            )}
          </div>
        )
      }

      case 'talon_open':
        return (
          <div className="tt-panel">
            <div className="tt-dock-head"><span className="tt-dock-title">Прикуп</span><b>{gameState.talon.length}</b></div>
            <div className="tt-dock-row">
              {isCurrentPlayer ? (
                <button className="tt-action tt-action-gold" onClick={handleTakeTalon}>Взять прикуп</button>
              ) : (
                <span className="tt-hint">Ждём, пока заказчик возьмёт прикуп</span>
              )}
            </div>
          </div>
        )

      case 'give_cards': {
        const placed = [leftOpponent, rightOpponent].filter(p => p && giveAssignments[p.id]).length
        return (
          <div className="tt-panel">
            <div className="tt-dock-head"><span className="tt-dock-title">Снос</span><b>{placed}/2</b></div>
            {isCurrentPlayer && (
              <div className="tt-dock-row">
                <button
                  className="tt-action tt-action-green"
                  disabled={placed !== 2}
                  onClick={handleGiveCards}
                >
                  Передать ({placed}/2)
                </button>
                {canWriteOff && (
                  <button className="tt-action tt-action-rose" data-writeoff="1" onClick={handleWriteOff}>Расписаться</button>
                )}
                {gameState.bidderId === user?.id && writeOffLimit > 0 && (
                  <span className="tt-hint" data-writeoff-state={writeOffLimitReached ? 'limit' : 'ok'}>
                    {writeOffLimitReached
                      ? 'Лимит росписей исчерпан'
                      : `Росписи: ${writeOffsUsed}/${writeOffLimit}${gameState.goldenKon ? ' · на золотом кону роспись = 2' : ''}`}
                  </span>
                )}
                {gameState.rules?.redealTalonUnder5 === true &&
                  gameState.bidderId === user?.id &&
                  gameState.bid === 100 &&
                  (gameState.talonPoints ?? 99) < 5 && (
                    <button className="tt-action tt-action-sky" data-redeal="1" onClick={handleRequestRedeal}>
                      Пересдача (прикуп {gameState.talonPoints ?? 0})
                    </button>
                  )}
              </div>
            )}
            <div className="tt-hint" data-give-pending={pendingGiveCard ? '1' : '0'}>
              {pendingGiveCard
                ? `Выбрана ${pendingGiveCard.rank}${suitSym(pendingGiveCard.suit)} — кликните по игроку`
                : 'Кликните карту в руке, затем зону игрока'}
            </div>
          </div>
        )
      }

      case 'declare_final_bid':
        return (
          <div className="tt-panel">
            <div className="tt-dock-head"><span className="tt-dock-title">Финальная ставка</span><b>{gameState.bid}</b></div>
            {isCurrentPlayer && (
              <div className="tt-dock-row">
                <select
                  className="tt-select"
                  value={finalBidAmount}
                  onChange={e => setFinalBidAmount(Number(e.target.value))}
                >
                  {validBids.map(bid => <option key={bid} value={bid}>{bid}</option>)}
                </select>
                <button
                  className="tt-action tt-action-purple"
                  disabled={finalBidAmount < (gameState.bid || 0)}
                  onClick={handleDeclareFinalBid}
                >
                  Заказ {finalBidAmount}
                </button>
                {canWriteOff && (
                  <button className="tt-action tt-action-rose" data-writeoff="1" onClick={handleWriteOff}>Расписаться</button>
                )}
                {gameState.bidderId === user?.id && writeOffLimit > 0 && (
                  <span className="tt-hint" data-writeoff-state={writeOffLimitReached ? 'limit' : 'ok'}>
                    {writeOffLimitReached
                      ? 'Лимит росписей исчерпан'
                      : `Росписи: ${writeOffsUsed}/${writeOffLimit}${gameState.goldenKon ? ' · на золотом кону роспись = 2' : ''}`}
                  </span>
                )}
              </div>
            )}
          </div>
        )

      case 'trick_playing':
        return (
          <>
            <div className="tt-panel">
              <div className="tt-summary-top">
                <span>{showLastTrick ? 'Последняя взятка' : `Взятка ${gameState.tricks.length + 1} из 8`}</span>
                <span className="tt-summary-points">{trickPoints} очков</span>
              </div>
              <div className="tt-summary-lead">
                {showLastTrick
                  ? `Забирает ${gameState.players.find(p => p.id === lastTrickWinnerId)?.nickname || '—'}`
                  : `Ход: ${currentTurn?.nickname || '—'}`}
              </div>
              <div className="tt-summary-bar"><i style={{ width: `${Math.min(100, (gameState.tricks.length / 8) * 100)}%` }} /></div>
              <div className="tt-dock-row">
                <span className="tt-marriage">Марьяж</span>
                <button className={`tt-seg ${marriageMode === 'auto' ? 'is-on' : ''}`} onClick={() => switchMarriageMode('auto')}>авто</button>
                <button className={`tt-seg ${marriageMode === 'manual' ? 'is-on' : ''}`} onClick={() => switchMarriageMode('manual')}>вручную</button>
                {marriageMode === 'manual' && isCurrentPlayer && getAvailableMarriages().map(suit => (
                  <button
                    key={suit}
                    className={`tt-bid-btn ${queuedMarriage === suit ? 'is-on' : ''}`}
                    title="Объявить марьяж и сыграть K или Q этой масти"
                    onClick={() => handleDeclareMarriage(suit)}
                  >
                    {suitSym(suit)}
                  </button>
                ))}
                {marriageMode === 'manual' && queuedMarriage && (
                  <span className="tt-hint">сыграйте K или Q {suitSym(queuedMarriage)}</span>
                )}
                {showLastTrick && (
                  <button
                    className="tt-action tt-action-gold"
                    onClick={() => { setShowTrickEndDelay(false); setLastCompletedTrick([]) }}
                  >
                    Далее
                  </button>
                )}
              </div>
            </div>
            <div className="tt-turn-banner">
              <span className="tt-pulse" />
              <span>{isCurrentPlayer ? 'Ваш ход · выберите карту' : `Ход ${currentTurn?.nickname || '—'}`}</span>
            </div>
          </>
        )

      default:
        return (
          <div className="tt-panel">
            <div className="tt-hint">
              {gameState.phase === 'round_finished' ? 'Партия завершена' : gameState.phase}
            </div>
          </div>
        )
    }
  }

  const finalWinner = gameState.status === 'finished'
    ? [...gameState.players].sort((a, b) => b.score - a.score)[0]
    : null

  return (
    <div className="tt-root">
      <header className="tt-topbar">
        <div className="tt-brand">
          <div className="tt-brand-mark">1000</div>
          <div>
            <div className="tt-brand-name">Тысяча</div>
            <div className="tt-brand-sub">онлайн-стол</div>
          </div>
        </div>

        <div className="tt-hud">
          <div className="tt-chip"><span>Раунд</span><b>{gameState.roundNumber}</b></div>
          {gameState.goldenKon && (
            <div className="tt-chip tt-chip-bid" data-golden-kon="1" title="Золотой кон: очки, болты и росписи удваиваются">
              <span>Золотой кон</span>
              <b>×{gameState.rules?.goldenKonMultiplier ?? 2}</b>
              <small>
                {gameState.goldenKonRound ?? 1}/{gameState.rules?.goldenKonRounds ?? 3}
                {gameState.goldenKonSuccess ? ' · заказ взят' : ''}
              </small>
            </div>
          )}
          <div className="tt-chip"><span>Фаза</span><b>{PHASE_RU[gameState.phase] || gameState.phase}</b></div>
          {gameState.trumpSuit && (
            <div className="tt-chip">
              <span>Козырь</span>
              <b className="tt-suit-red">{suitSym(gameState.trumpSuit)}</b>
              <small>{trumpDeclarer?.nickname || '—'}</small>
            </div>
          )}
          {gameState.bid > 0 && (
            <div className="tt-chip tt-chip-bid">
              <span>Заявка</span><b>{gameState.bid}</b>
              <small>{gameState.players.find(p => p.id === gameState.bidderId)?.nickname || '—'}</small>
            </div>
          )}
        </div>

        <div className="tt-actions">
          <button className="tt-btn tt-btn-score" onClick={() => setDrawer('score')}>Счёт</button>
          <button className="tt-btn" onClick={() => setDrawer('rules')}>Правила</button>
          <button className="tt-btn tt-btn-lobby" onClick={() => navigate('/')}>В лобби</button>
        </div>

        {/*DOM-контракт для автопилота: он ищет Phase:, Round:, Trump: и Tricks: в тексте страницы.*/}
        <div className="tt-sr">
          Phase: {gameState.phase} · Round {gameState.roundNumber} ·
          Trump: {gameState.trumpSuit ? `${suitSym(gameState.trumpSuit)} ${gameState.trumpSuit}` : ''} ·
          Tricks: {gameState.players.reduce((sum, p) => sum + (p.tricksWon || 0), 0)}
        </div>
      </header>

      <main className="tt-stage">
        <section className="tt-felt">
          <div className="tt-watermark">1000</div>
          <div className="tt-ring" />

          <div className="tt-talon">
            <div className="tt-card-back tt-talon-card">1000</div>
            <div className="tt-talon-caption">
              <span>Прикуп</span>
              {gameState.trumpSuit && (
                <span className="tt-trump-pill">
                  {suitSym(gameState.trumpSuit)} козырь
                  {trumpDeclarer ? ` · ${shortName(trumpDeclarer.nickname)}` : ''}
                </span>
              )}
            </div>
          </div>

          {seatPanel(leftOpponent, 'left')}
          {seatPanel(rightOpponent, 'right')}
          {gameState.players.length > 3 && seatPanel(thirdOpponent, 'extra')}
          {seatPanel(currentPlayer, 'self')}

          <div className="tt-zones">{zonesView()}</div>
          <div className="tt-dock">{dockView()}</div>

          {/* Совместимость с автопилотом: разбор текущей взятки по DOM */}
          <div className="tt-sr">
            <h3>Current Trick</h3>
            <div>
              {gameState.currentTrick.map((c: any, i: number) => (
                <div key={i}>{c.card.rank}{suitSym(c.card.suit)}</div>
              ))}
            </div>
          </div>
        </section>

        <aside className="tt-scoreboard">
          <section className="tt-panel-card">
            <div className="tt-panel-head">
              <div><div className="tt-eyebrow">счёт партии</div><h3>Кто где</h3></div>
              <span className="tt-target-chip">до 1000</span>
            </div>
            {standingsView()}
          </section>
          <section className="tt-panel-card tt-rounds-card">
            <div className="tt-panel-head">
              <div><div className="tt-eyebrow">нарастающий итог</div><h3>История раундов</h3></div>
              <span className="tt-live-chip"><i />live</span>
            </div>
            {roundsView()}
          </section>
        </aside>
      </main>

      <footer className="tt-hand-zone">
        <div className="tt-hand-head">
          <div className="tt-hand-title">
            Ваша рука <span>{visibleHand.length} карт</span>
          </div>
          <div className="tt-hand-tools">
            <button
              className="tt-seg"
              onClick={toggleHandOrder}
              title="Порядок карт в мастях: от младшей к старшей или наоборот"
            >
              {handOrder === 'asc' ? '9 → A' : 'A → 9'}
            </button>
            <span className="tt-hand-state">
              {gameState.phase === 'trick_playing'
                ? isCurrentPlayer ? 'можно ходить' : 'ход соперника'
                : gameState.phase === 'give_cards' ? 'выберите карту для сноса'
                  : PHASE_RU[gameState.phase] || gameState.phase}
            </span>
          </div>
        </div>
        <div className="tt-hand" data-hand-row>
          {visibleHand.map((card: any, index: number) => {
            const assigned = Object.values(giveAssignments).some((c: any) => sameCard(c, card))
            const pending = sameCard(pendingGiveCard, card)
            const inGivePhase = gameState.phase === 'give_cards' && isCurrentPlayer
            const playable = isCurrentPlayer &&
              (gameState.phase === 'give_cards' || gameState.phase === 'trick_playing')
            const suitStart = index > 0 && visibleHand[index - 1].suit !== card.suit
            return (
              <button
                key={index}
                data-hand-card={`${card.rank}${card.suit}`}
                data-assigned={assigned ? '1' : '0'}
                disabled={!playable}
                className={[
                  'tt-card',
                  'tt-hand-card',
                  `suit-${card.suit}`,
                  playable ? 'is-playable' : 'is-locked',
                  assigned ? 'is-assigned' : '',
                  pending ? 'is-pending' : '',
                  suitStart ? 'is-suit-start' : ''
                ].filter(Boolean).join(' ')}
                onClick={() => {
                  if (inGivePhase) pickGiveCard(card)
                  else if (gameState.phase === 'trick_playing' && isCurrentPlayer) handlePlayCard(card)
                }}
              >
                <span className="tt-corner"><b>{card.rank}</b><i>{suitSym(card.suit)}</i></span>
                <span className="tt-big-suit">{suitSym(card.suit)}</span>
                <span className="tt-corner tt-corner-b"><b>{card.rank}</b><i>{suitSym(card.suit)}</i></span>
                <span className="tt-pt">{card.value}pt</span>
              </button>
            )
          })}
        </div>
      </footer>

      {drawer && (
        <aside className="tt-drawer">
          <div className="tt-drawer-backdrop" onClick={() => setDrawer(null)} />
          <div className="tt-drawer-panel">
            <div className="tt-drawer-head">
              <div>
                <div className="tt-eyebrow">стол · раунд {gameState.roundNumber}</div>
                <h3>{drawer === 'score' ? 'Счёт и история' : 'Правила партии'}</h3>
              </div>
              <button className="tt-icon-x" onClick={() => setDrawer(null)} aria-label="Закрыть">×</button>
            </div>
            <div className="tt-drawer-tabs">
              <button className={`tt-drawer-tab ${drawer === 'score' ? 'is-active' : ''}`} onClick={() => setDrawer('score')}>Счёт</button>
              <button className={`tt-drawer-tab ${drawer === 'rules' ? 'is-active' : ''}`} onClick={() => setDrawer('rules')}>Правила</button>
            </div>
            {drawer === 'score' ? (
              <>
                <p className="tt-drawer-lead">Текущий счёт и последние раунды. На широком экране эта панель видна постоянно.</p>
                {standingsView()}
                <div className="tt-drawer-rounds">{roundsView()}</div>
              </>
            ) : (
              <>
                <p className="tt-drawer-lead">
                  {canEditRules ? 'Настройки создателя стола. Можно менять до старта.' : 'Настройки партии доступны только создателю до старта.'}
                </p>
                <GameRulesForm rules={rulesForm} onChange={handleRulesChange} disabled={!canEditRules} />
              </>
            )}
          </div>
        </aside>
      )}

      {finalWinner && (
        <div className="tt-final-backdrop">
          <div className="tt-final-card">
            <div className="tt-eyebrow">партия завершена</div>
            <h2>Победитель</h2>
            <div className="tt-final-winner">{finalWinner.nickname}</div>
            <div className="tt-final-score">{finalWinner.score} очков</div>
            <table className="tt-rounds-table">
              <thead><tr><th>#</th><th>Игрок</th><th>Очки</th></tr></thead>
              <tbody>
                {[...gameState.players].sort((a, b) => b.score - a.score).map((p, i) => (
                  <tr key={p.id} className={i === 0 ? 'is-final' : ''}>
                    <td>{i + 1}</td>
                    <td style={{ textAlign: 'right' }}>{p.nickname}</td>
                    <td>{p.score}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="tt-final-actions">
              <button className="tt-btn" onClick={() => navigate('/')}>В лобби</button>
              <button className="tt-action tt-action-gold" onClick={() => navigate(`/game/${gameId}/logs`)}>Смотреть реплей</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
