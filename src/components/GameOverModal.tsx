import React from 'react';
import {
  Trophy,
  AlertCircle,
  RotateCcw,
  Target,
  Zap,
  ChevronRight,
  Gauge,
  Coins,
  Wrench,
  Sparkles,
} from 'lucide-react';
import { GameStats } from '../types';

interface GameOverModalProps {
  victory: boolean;
  stats: GameStats;
  credits: number;
  onRestart: () => void;
  onNextWave: () => void;
  onOpenHangar: () => void;
}

export const GameOverModal: React.FC<GameOverModalProps> = ({
  victory,
  stats,
  credits,
  onRestart,
  onNextWave,
  onOpenHangar,
}) => {
  const nextSpeedKmh = Math.min(68, stats.enemySpeedKmh + 8);
  const formatNum = (n: number) => n.toLocaleString('es-ES');

  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/82 text-white select-none p-2.5 sm:p-4">
      <div
        className={`max-w-md w-full max-h-[94%] overflow-y-auto no-scrollbar bg-zinc-900 border ${
          victory ? 'border-emerald-500/70' : 'border-red-500/60'
        } rounded-2xl p-3.5 sm:p-5 shadow-2xl flex flex-col items-center text-center`}
      >
        {stats.isNewRecord && (
          <div className="mb-2 px-3 py-1 rounded-full bg-amber-400/20 border border-amber-300 text-amber-300 text-[10px] font-mono font-black tracking-widest flex items-center space-x-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            <span>¡NUEVO RÉCORD PERSONAL!</span>
          </div>
        )}

        <div className="flex items-center space-x-2.5 mb-1">
          {victory ? (
            <div className="w-9 h-9 bg-emerald-500/20 border border-emerald-400 rounded-xl flex items-center justify-center text-emerald-400">
              <Trophy className="w-5 h-5" />
            </div>
          ) : (
            <div className="w-9 h-9 bg-red-500/20 border border-red-400 rounded-xl flex items-center justify-center text-red-400">
              <AlertCircle className="w-5 h-5" />
            </div>
          )}

          <div className="text-left">
            <h2
              className={`text-lg sm:text-xl font-black font-mono leading-tight ${
                victory ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {victory
                ? 'MISIÓN COMPLETADA'
                : stats.baseDefeated
                  ? 'REFUERZOS EN BASE ENEMIGA'
                  : 'MISIÓN FALLIDA'}
            </h2>
            <p className="text-zinc-300 text-[11px] font-mono">
              {victory
                ? `Oleada ${stats.wave} despejada — ARMOR 0/${stats.totalTargets}`
                : stats.baseDefeated
                  ? 'Los blindados enemigos alcanzaron su cuartel militar.'
                  : 'Se perdió el enlace con el dron.'}
            </p>
          </div>
        </div>

        <div className="w-full bg-zinc-950/90 border border-zinc-800 rounded-xl p-3 my-3 space-y-1.5 font-mono text-xs">
          <div className="flex justify-between items-center">
            <span className="text-zinc-400 flex items-center space-x-2">
              <Trophy className="w-3.5 h-3.5 text-amber-300" />
              <span>Puntuación / Récord</span>
            </span>
            <span className="font-bold tabular-nums">
              <span className="text-amber-300">{formatNum(stats.score)}</span>
              <span className="text-zinc-500"> / {formatNum(stats.highScore)}</span>
            </span>
          </div>

          <div className="flex justify-between items-center">
            <span className="text-zinc-400 flex items-center space-x-2">
              <Coins className="w-3.5 h-3.5 text-amber-400" />
              <span>Créditos ganados</span>
            </span>
            <span className="font-black text-amber-300 tabular-nums">
              +{formatNum(stats.waveCredits)} CR{' '}
              <span className="text-zinc-500 font-normal">({formatNum(credits)} tot.)</span>
            </span>
          </div>

          {victory && (
            <div className="flex justify-between items-center">
              <span className="text-zinc-400">
                {stats.waveBonus > 0 ? `Bono de oleada ${stats.wave}` : 'Bono perdido (blindado en hangar)'}
              </span>
              <span
                className={`font-bold tabular-nums ${
                  stats.waveBonus > 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {stats.waveBonus > 0 ? `+${formatNum(stats.waveBonus)}` : '0 PTS'}
              </span>
            </div>
          )}

          <div className="flex justify-between items-center">
            <span className="text-zinc-400 flex items-center space-x-2">
              <Target className="w-3.5 h-3.5 text-emerald-400" />
              <span>Blindados destruidos</span>
            </span>
            <span className="font-bold text-white tabular-nums">
              {stats.targetsDestroyed} / {stats.totalTargets}
            </span>
          </div>

          <div className="flex justify-between items-center">
            <span className="text-zinc-400 flex items-center space-x-2">
              <Zap className="w-3.5 h-3.5 text-sky-400" />
              <span>Drones lanzados · Oleada máx.</span>
            </span>
            <span className="font-bold text-white tabular-nums">
              {stats.dronesUsed} · OL-{stats.maxWave}
            </span>
          </div>

          <div className="flex justify-between items-center">
            <span className="text-zinc-400">Contención del Convoy</span>
            <span
              className={`font-bold tabular-nums ${
                (stats.baseIntegrity ?? 100) <= 50 ? 'text-red-400' : 'text-emerald-400'
              }`}
            >
              {stats.baseIntegrity ?? 100}%
            </span>
          </div>

          {victory && (
            <div className="flex justify-between items-center pt-1.5 border-t border-zinc-800/80 text-[11px]">
              <span className="text-orange-300 flex items-center space-x-1.5">
                <Gauge className="w-3.5 h-3.5" />
                <span>Próximo convoy (Oleada {stats.wave + 1})</span>
              </span>
              <span className="font-bold text-orange-300 tabular-nums">{nextSpeedKmh} KM/H</span>
            </div>
          )}
        </div>

        <div className="w-full space-y-2">
          {victory && (
            <button
              onClick={onNextWave}
              className="w-full py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-black text-sm rounded-xl border border-emerald-200 flex items-center justify-center space-x-2 cursor-pointer active:scale-95"
            >
              <span>SIGUIENTE OLEADA ({stats.wave + 1})</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={onOpenHangar}
              className="py-2.5 bg-amber-400/95 hover:bg-amber-300 text-black font-black text-xs rounded-xl border border-amber-200 flex items-center justify-center space-x-1.5 cursor-pointer active:scale-95"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>ABRIR HANGAR</span>
            </button>

            <button
              onClick={onRestart}
              className={`py-2.5 ${
                victory
                  ? 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border-zinc-600'
                  : 'bg-red-600 hover:bg-red-500 text-white border-red-300'
              } font-bold text-xs rounded-xl border flex items-center justify-center space-x-1.5 cursor-pointer active:scale-95`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{victory ? 'REINICIAR' : 'REINTENTAR'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
