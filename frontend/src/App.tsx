import { Routes, Route, Navigate } from 'react-router-dom'
import LoginPage from './pages/LoginPage'
import RegisterPage from './pages/RegisterPage'
import GameLobby from './pages/GameLobby'
import GameTable from './pages/GameTable'
import GameLogs from './pages/GameLogs'
import GameReplay from './pages/GameReplay'
import { useAuth } from './hooks/useAuth'

function App() {
  const { isAuthenticated, isLoading } = useAuth()

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gray-900 flex items-center justify-center">
        <div className="text-white text-xl">Loading...</div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-900 text-white">
      <Routes>
        <Route 
          path="/login" 
          element={isAuthenticated ? <Navigate to="/" replace /> : <LoginPage />} 
        />
        <Route 
          path="/register" 
          element={isAuthenticated ? <Navigate to="/" replace /> : <RegisterPage />} 
        />
        <Route 
          path="/" 
          element={isAuthenticated ? <GameLobby /> : <Navigate to="/login" replace />} 
        />
        <Route 
          path="/game/:gameId" 
          element={isAuthenticated ? <GameTable /> : <Navigate to="/login" replace />} 
        />
        <Route 
          path="/game/:gameId/logs" 
          element={isAuthenticated ? <GameLogs /> : <Navigate to="/login" replace />} 
        />
        <Route 
          path="/replay/:gameId" 
          element={isAuthenticated ? <GameReplay /> : <Navigate to="/login" replace />} 
        />
      </Routes>
    </div>
  )
}

export default App