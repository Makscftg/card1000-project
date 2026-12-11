import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import axios from 'axios';
import ReplayControls from '../components/ReplayControls';
import ReplayTable from '../components/ReplayTable';
import { ReplayLog } from '../types/replay';

export default function GameReplay() {
  const { gameId } = useParams<{ gameId: string }>();
  const navigate = useNavigate();
  
  const [logs, setLogs] = useState<ReplayLog[]>([]);
  const [currentStep, setCurrentStep] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1000); // ms per step
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  
  const intervalRef = useRef<number | null>(null);

  // Fetch replay data
  useEffect(() => {
    fetchReplayData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId]);

  // Handle auto-play
  useEffect(() => {
    if (isPlaying && currentStep < logs.length - 1) {
      intervalRef.current = window.setInterval(() => {
        setCurrentStep(prev => {
          if (prev >= logs.length - 1) {
            setIsPlaying(false);
            return prev;
          }
          return prev + 1;
        });
      }, playbackSpeed);
    } else {
      if (intervalRef.current) {
        window.clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    }

    return () => {
      if (intervalRef.current) {
        window.clearInterval(intervalRef.current);
      }
    };
  }, [isPlaying, currentStep, logs.length, playbackSpeed]);

  const fetchReplayData = async () => {
    try {
      setLoading(true);
      setError(null);
      const token = localStorage.getItem('token');
      const response = await axios.get(`/api/games/${gameId}/logs`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      
      // Filter out logs that have state (for debugging we want all, but if state is null we can't replay)
      const logsWithState = response.data.filter((log: ReplayLog) => log.state !== null);
      
      if (logsWithState.length === 0) {
        setError('Нет данных для проигрывания. Убедитесь, что игра была сыграна с сохранением состояния.');
      }
      
      setLogs(response.data); // Keep all logs for now (debugging)
      setCurrentStep(0);
    } catch (error: any) {
      console.error('Failed to fetch replay data', error);
      setError(error.response?.data?.message || 'Ошибка загрузки данных реплея');
    } finally {
      setLoading(false);
    }
  };

  const handlePlayPause = useCallback(() => {
    if (currentStep >= logs.length - 1) {
      // If at end, go to start
      setCurrentStep(0);
    }
    setIsPlaying(prev => !prev);
  }, [currentStep, logs.length]);

  const handleStop = useCallback(() => {
    setIsPlaying(false);
    setCurrentStep(0);
  }, []);

  const handleNext = useCallback(() => {
    if (currentStep < logs.length - 1) {
      setCurrentStep(prev => prev + 1);
    }
  }, [currentStep, logs.length]);

  const handlePrevious = useCallback(() => {
    if (currentStep > 0) {
      setCurrentStep(prev => prev - 1);
    }
  }, [currentStep]);

  const handleGoToStart = useCallback(() => {
    setIsPlaying(false);
    setCurrentStep(0);
  }, []);

  const handleGoToEnd = useCallback(() => {
    setIsPlaying(false);
    setCurrentStep(logs.length - 1);
  }, [logs.length]);

  const handleSeek = useCallback((step: number) => {
    setCurrentStep(step);
  }, []);

  const handleSpeedChange = useCallback((speed: number) => {
    setPlaybackSpeed(speed);
  }, []);

  // Get current game state from log
  const currentGameState = logs[currentStep]?.state || null;
  
  // Get action description
  const getActionDescription = (log: ReplayLog) => {
    switch (log.action) {
      case 'GAME_STARTED':
        return `Игра началась (Раунд ${log.data?.round})`;
      case 'DEAL_CARDS':
        return `Разданы карты`;
      case 'BID':
        return `Ставка: ${log.data?.amount}`;
      case 'PASS':
        return `Пас`;
      case 'TAKE_TALON':
        return `Взял прикуп`;
      case 'GIVE_CARDS':
        return `Отдал карты оппонентам`;
      case 'DECLARE_FINAL_BID':
        return `Финальная ставка: ${log.data?.amount}`;
      case 'PLAY_CARD':
        const suitSymbol = log.data?.card?.suit === 'hearts' ? '♥' : 
                         log.data?.card?.suit === 'diamonds' ? '♦' :
                         log.data?.card?.suit === 'clubs' ? '♣' : '♠';
        return `Сыграл ${log.data?.card?.rank}${suitSymbol}`;
      case 'FINISH_TRICK':
        return `Взятку выиграл (${log.data?.points} очков)`;
      case 'SCORE_ROUND':
        return `Раунд ${log.data?.round} завершен`;
      case 'GAME_OVER':
        return `Игра окончена!`;
      case 'MARRIAGE_DECLARED':
        return `Марьяж в ${log.data?.suit} (${log.data?.points} очков)`;
      default:
        return log.data?.description || log.action;
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gray-900 text-white flex items-center justify-center">
        <div className="text-xl">Загрузка данных реплея...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-900 text-white">
      {/* Header */}
      <header className="bg-gray-800 shadow-lg">
        <div className="container mx-auto px-4 py-4 flex justify-between items-center">
          <h1 className="text-2xl font-bold">Проигрыватель партий</h1>
          <div className="flex items-center gap-4">
            <button
              onClick={() => navigate(`/game-logs/${gameId}`)}
              className="bg-gray-700 hover:bg-gray-600 px-4 py-2 rounded-lg transition"
            >
              К списку логов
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
        {/* Error Display */}
        {error && (
          <div className="bg-red-900 border border-red-700 text-red-100 px-4 py-3 rounded-lg mb-6">
            {error}
          </div>
        )}

        {/* Game ID */}
        <div className="text-sm text-gray-400 mb-4">
          Game ID: {gameId?.slice(0, 8)}... | Всего шагов: {logs.length}
        </div>

        {/* Replay Controls */}
        <div className="mb-6">
          <ReplayControls
            currentStep={currentStep}
            totalSteps={logs.length}
            isPlaying={isPlaying}
            playbackSpeed={playbackSpeed}
            onPlayPause={handlePlayPause}
            onStop={handleStop}
            onNext={handleNext}
            onPrevious={handlePrevious}
            onGoToStart={handleGoToStart}
            onGoToEnd={handleGoToEnd}
            onSeek={handleSeek}
            onSpeedChange={handleSpeedChange}
          />
        </div>

        {/* Current Action Info */}
        {logs[currentStep] && (
          <div className="bg-gray-800 rounded-lg p-4 mb-6">
            <div className="flex justify-between items-center">
              <div>
                <span className="text-gray-400">Текущее действие: </span>
                <span className="text-white font-medium">
                  {getActionDescription(logs[currentStep])}
                </span>
              </div>
              <div className="text-sm text-gray-400">
                {new Date(logs[currentStep].timestamp).toLocaleTimeString('ru-RU')}
              </div>
            </div>
          </div>
        )}

        {/* Replay Table - Game State Visualization */}
        <ReplayTable
          gameState={currentGameState}
          currentStep={currentStep}
          totalSteps={logs.length}
          logs={logs}
        />

        {/* Action History Sidebar */}
        <div className="mt-6 bg-gray-800 rounded-lg p-4">
          <h3 className="text-lg font-semibold mb-4 text-white">История действий</h3>
          <div className="max-h-60 overflow-y-auto space-y-1">
            {logs.map((log, index) => (
              <div
                key={log.id || index}
                onClick={() => {
                  setIsPlaying(false);
                  setCurrentStep(index);
                }}
                className={`p-2 rounded cursor-pointer transition ${
                  index === currentStep
                    ? 'bg-blue-600 text-white'
                    : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
                }`}
              >
                <div className="flex justify-between items-center">
                  <span className="text-sm">
                    {getActionDescription(log)}
                  </span>
                  <span className="text-xs text-gray-400">
                    {new Date(log.timestamp).toLocaleTimeString('ru-RU', { 
                      minute: '2-digit', 
                      second: '2-digit' 
                    })}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}