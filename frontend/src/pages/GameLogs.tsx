import { useState, useEffect } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import axios from 'axios'

interface GameLog {
  id: string
  gameId: string
  playerId: string | null
  action: string
  data: any
  timestamp: string
  player?: {
    nickname: string
  }
}

export default function GameLogs() {
  const { gameId } = useParams<{ gameId: string }>()
  const navigate = useNavigate()
  const [logs, setLogs] = useState<GameLog[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    fetchLogs()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId])

  const fetchLogs = async () => {
    try {
      setLoading(true)
      const token = localStorage.getItem('token')
      const response = await axios.get(`/api/games/${gameId}/logs`, {
        headers: { Authorization: `Bearer ${token}` }
      })
      setLogs(response.data)
    } catch (error) {
      console.error('Failed to fetch logs', error)
    } finally {
      setLoading(false)
    }
  }

  const formatTimestamp = (timestamp: string) => {
    const date = new Date(timestamp)
    return date.toLocaleTimeString('ru-RU', { 
      hour: '2-digit', 
      minute: '2-digit',
      second: '2-digit'
    })
  }

  const getActionDescription = (log: GameLog) => {
    const playerName = log.player?.nickname || 'System'
    
    switch (log.action) {
      case 'GAME_STARTED':
        return `Игра началась (Раунд ${log.data?.round})`
      case 'DEAL_CARDS':
        return `Разданы карты (${log.data?.deckSize} в колоде, ${log.data?.talon} в прикупе)`
      case 'BID':
        return `${playerName} сделал ставку: ${log.data?.amount}`
      case 'PASS':
        return `${playerName} пас`
      case 'TAKE_TALON':
        return `${playerName} взял прикуп (${log.data?.cards} карт)`
      case 'DISCARD_CARDS':
        return `${playerName} сбросил ${log.data?.cards?.length} карт`
      case 'DECLARE_FINAL_BID':
        return `${playerName} объявил финальную ставку: ${log.data?.amount}`
      case 'PLAY_CARD':
        return `${playerName} сыграл ${log.data?.card?.rank}${log.data?.card?.suit === 'hearts' ? '♥' : log.data?.card?.suit === 'diamonds' ? '♦' : log.data?.card?.suit === 'clubs' ? '♣' : '♠'}`
      case 'FINISH_TRICK':
        return `Взятку выиграл ${playerName} (${log.data?.points} очков)`
      case 'SCORE_ROUND':
        return `Раунд ${log.data?.round} завершен. Ставка ${log.data?.bid}: ${log.data?.bidMade ? 'выполнена' : 'не выполнена'}`
      case 'GAME_OVER':
        return `Игра окончена! Победитель: ${playerName} (${log.data?.score} очков)`
      case 'AUTOMATIC_REDEAL':
        return 'Автоматическая пересдача (4 девятки или <14 очков)'
      case 'GOLDEN_KON':
        return `Золотой Кон активен (раздача ${log.data?.round ?? '?'} из ${log.data?.rounds ?? 3}, ×${log.data?.multiplier ?? 2})`
      case 'GOLDEN_KON_SUCCESS':
        return `Золотой Кон: заказчик выполнил заказ (${log.data?.bid})`
      case 'GOLDEN_KON_RESET':
        return `Золотой Кон: заказы не выполнены — счёт, болты и росписи обнулены`
      case 'GOLDEN_KON_FINISHED':
        return `Золотой Кон завершён — игра продолжается по обычным правилам`
      case 'FOUR_NINES':
        return `${playerName} имеет 4 девятки! (${log.data?.penalty})`
      case 'BARREL':
        return `${playerName} на бочке (${log.data?.score} очков, попытка ${log.data?.barrelAttempts})`
      case 'BOLT':
        return `${playerName} получил болт${(log.data?.increment ?? 1) > 1 ? ` ×${log.data.increment}` : ''}! (всего ${log.data?.bolts})`
      case 'WRITE_OFF':
        return `${playerName} записался (роспись)! Счет сброшен до 0.`
      case 'MARRIAGE_DECLARED':
        return `${playerName} объявил марьяж в ${log.data?.suit} (${log.data?.points} очков)`
      default:
        return log.data?.description || `${log.action}`
    }
  }

  return (
    <div className="min-h-screen bg-gray-900 text-white">
      {/* Header */}
      <header className="bg-gray-800 shadow-lg">
        <div className="container mx-auto px-4 py-4 flex justify-between items-center">
          <h1 className="text-2xl font-bold">Логи игры</h1>
          <div className="flex items-center gap-4">
            <button
              onClick={() => navigate(`/replay/${gameId}`)}
              className="bg-blue-600 hover:bg-blue-700 px-4 py-2 rounded-lg transition font-medium"
            >
              ▶ Проиграть партию
            </button>
            <button
              onClick={() => navigate(`/game/${gameId}`)}
              className="bg-gray-700 hover:bg-gray-600 px-4 py-2 rounded-lg transition"
            >
              Назад к игре
            </button>
            <button
              onClick={() => navigate('/')}
              className="bg-gray-700 hover:bg-gray-600 px-4 py-2 rounded-lg transition"
            >
              В лобби
            </button>
          </div>
        </div>
      </header>

      <main className="container mx-auto px-4 py-8">
        <div className="bg-gray-800 rounded-lg p-6">
          <h2 className="text-xl font-semibold mb-4">Game ID: {gameId?.slice(0, 8)}</h2>
          
          {loading ? (
            <div className="text-center py-12 text-gray-400">
              Загрузка логов...
            </div>
          ) : logs.length === 0 ? (
            <div className="text-center py-12 text-gray-400">
              Логи не найдены
            </div>
          ) : (
            <div className="space-y-2 max-h-screen overflow-y-auto">
              {logs.map((log, index) => (
                <div
                  key={log.id || index}
                  className="bg-gray-700 rounded p-3 flex justify-between items-center"
                >
                  <div className="flex-1">
                    <span className="text-sm text-gray-300">
                      {getActionDescription(log)}
                    </span>
                  </div>
                  <div className="text-xs text-gray-500 ml-4">
                    {formatTimestamp(log.timestamp)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  )
}