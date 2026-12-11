import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import GameRulesForm from '../components/GameRulesForm'
import { GameRules, DEFAULT_GAME_RULES, normalizeRules, toEngineRules } from '../types/gameRules'
import axios from 'axios'

interface Game {
  id: string
  status: string
  currentRound: number
  players: { id: string; nickname: string }[]
}

export default function GameLobby() {
  const [games, setGames] = useState<Game[]>([])
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [rules, setRules] = useState<GameRules>(() => {
    try {
      const saved = localStorage.getItem('gameRules')
      if (saved) return normalizeRules(JSON.parse(saved))
    } catch {}
    return { ...DEFAULT_GAME_RULES }
  })
  
  const { user, logout } = useAuth()
  const navigate = useNavigate()

  useEffect(() => {
    fetchGames()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const fetchGames = async () => {
    try {
      const token = localStorage.getItem('token')
      const response = await axios.get('/api/games', {
        headers: { Authorization: `Bearer ${token}` }
      })
      setGames(response.data)
    } catch (error) {
      console.error('Failed to fetch games', error)
    }
  }

  const handleCreateGame = async () => {
    try {
      const token = localStorage.getItem('token')
      // Запоминаем набор настроек для следующей комнаты.
      try { localStorage.setItem('gameRules', JSON.stringify(rules)) } catch {}
      const response = await axios.post('/api/games/create', { rules: toEngineRules(rules) }, {
        headers: { Authorization: `Bearer ${token}` }
      })
      const gameId = response.data.id
      navigate(`/game/${gameId}`)
    } catch (error) {
      console.error('Failed to create game', error)
    }
  }

  const handleJoinGame = (gameId: string) => {
    navigate(`/game/${gameId}`)
  }

  return (
    <div className="min-h-screen bg-gray-900 text-white">
      {/* Header */}
      <header className="bg-gray-800 shadow-lg">
        <div className="container mx-auto px-4 py-4 flex justify-between items-center">
          <h1 className="text-2xl font-bold">Thousand</h1>
          <div className="flex items-center gap-4">
            <span className="text-gray-300">{user?.nickname}</span>
            <button
              onClick={logout}
              className="bg-red-600 hover:bg-red-700 px-4 py-2 rounded-lg transition"
            >
              Logout
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="container mx-auto px-4 py-8">
        <div className="flex justify-between items-center mb-6">
          <h2 className="text-xl font-semibold">Game Lobby</h2>
          <button
            onClick={() => setShowCreateModal(true)}
            className="bg-blue-600 hover:bg-blue-700 px-6 py-2 rounded-lg transition"
          >
            Create Game
          </button>
        </div>

        {/* Games List */}
        <div className="grid gap-4">
          {games.length === 0 ? (
            <div className="text-center py-12 text-gray-400">
              No active games. Create one to start playing!
            </div>
          ) : (
            games.map(game => (
              <div
                key={game.id}
                className="bg-gray-800 p-4 rounded-lg flex justify-between items-center"
              >
                <div>
                  <span className="font-medium">Game {game.id.slice(0, 8)}</span>
                  <span className="ml-4 text-gray-400">
                    {game.players.length} players • {game.status}
                  </span>
                </div>
                <button
                  onClick={() => handleJoinGame(game.id)}
                  className="bg-green-600 hover:bg-green-700 px-4 py-2 rounded-lg transition"
                >
                  Join
                </button>
              </div>
            ))
          )}
        </div>
      </main>

      {/* Create Game Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-gray-800 p-6 rounded-lg w-[640px] max-h-[90vh] flex flex-col">
            <h3 className="text-xl font-bold mb-4">Create New Game</h3>
            <div className="flex-1 overflow-y-auto pr-1 mb-4">
              <GameRulesForm rules={rules} onChange={setRules} showPresets />
            </div>
            <div className="flex gap-4">
              <button
                onClick={() => setShowCreateModal(false)}
                className="flex-1 bg-gray-700 hover:bg-gray-600 py-2 rounded-lg transition"
              >
                Cancel
              </button>
              <button
                onClick={handleCreateGame}
                className="flex-1 bg-blue-600 hover:bg-blue-700 py-2 rounded-lg transition"
              >
                Create
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}