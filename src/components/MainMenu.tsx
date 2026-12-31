import React from 'react';
import { Play, Volume2, VolumeX, Smartphone, Crosshair, Trophy, Coins, Wrench } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

interface MainMenuProps {
  onStart: () => void;
  onOpenHangar: () => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  highScore: number;
  maxWave: number;
  credits: number;
}

export const MainMenu: React.FC<MainMenuProps> = ({
  onStart,
  onOpenHangar,
  soundEnabled,
  onToggleSound,
  highScore,
  maxWave,
  credits,
}) => {
  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-zinc-950/78 text-white select-none p-2.5 sm:p-4">
      <div className="max-w-lg w-full max-h-[94%] overflow-y-auto no-scrollbar bg-zinc-900/95 border border-emerald-500/45 rounded-2xl p-4 sm:p-6 flex flex-col items-center text-center shadow-2xl">
        <div className="flex items-center space-x-2 text-emerald-300 bg-emerald-950/60 border border-emerald-500/35 px-3 py-1 rounded-md text-[11px] font-mono mb-2.5">
          <Smartphone className="w-3.5 h-3.5 rotate-90" />
          <span>MODO HORIZONTAL ACTIVO</span>
        </div>

        <div className="flex items-center space-x-2.5 mb-1">
          <Crosshair className="w-8 h-8 text-emerald-400" />
          <h1 className="text-2xl sm:text-3xl font-black tracking-wider text-white font-mono">
            FPV STRIKE 3D
          </h1>
        </div>
        <h2 className="text-xs tracking-[0.22em] text-emerald-400 uppercase mb-3 font-mono font-bold">
          ANTI-ARMOR
        </h2>

        {/* Persistent Progression Strip */}
        <div className="grid grid-cols-3 gap-2 w-full mb-3.5 font-mono text-[11px] bg-zinc-950/85 border border-white/15 rounded-xl p-2">
          <div className="flex flex-col items-center">
            <span className="text-[9px] text-zinc-400 flex items-center gap-1">
              <Trophy className="w-3 h-3 text-amber-300" />
              RÉCORD
            </span>
            <strong className="text-amber-300 tabular-nums">{highScore.toLocaleString('es-ES')}</strong>
          </div>
          <div className="flex flex-col items-center border-x border-white/10">
            <span className="text-[9px] text-zinc-400">OLEADA MÁX</span>
            <strong className="text-white tabular-nums">OL-{maxWave}</strong>
          </div>
          <div className="flex flex-col items-center">
            <span className="text-[9px] text-zinc-400 flex items-center gap-1">
              <Coins className="w-3 h-3 text-amber-400" />
              CRÉDITOS
            </span>
            <strong className="text-amber-300 tabular-nums">{credits.toLocaleString('es-ES')} CR</strong>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 w-full mb-4 text-left text-[11px] font-mono bg-zinc-950/75 p-3 rounded-xl border border-zinc-800">
          <div>
            <div className="text-emerald-400 font-bold mb-0.5">IZQ: ALT / YAW</div>
            <div className="text-zinc-400">Sube, baja y gira. Al soltar mantiene altura.</div>
          </div>
          <div>
            <div className="text-emerald-400 font-bold mb-0.5">DER: FWD / ROLL</div>
            <div className="text-zinc-400">Acelera hasta 235 KM/H con mejoras.</div>
          </div>
        </div>

        <div className="flex items-center space-x-2.5 w-full">
          <button
            onClick={onToggleSound}
            className="p-3 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-xl border border-zinc-700 cursor-pointer"
            title="Activar/Desactivar sonido"
          >
            {soundEnabled ? <Volume2 className="w-5 h-5 text-emerald-400" /> : <VolumeX className="w-5 h-5 text-red-400" />}
          </button>

          <button
            onClick={onOpenHangar}
            className="px-4 py-3 bg-amber-400/95 hover:bg-amber-300 text-black font-black text-sm rounded-xl border border-amber-200 flex items-center justify-center space-x-1.5 cursor-pointer active:scale-95"
          >
            <Wrench className="w-4 h-4" />
            <span>HANGAR</span>
          </button>

          <button
            onClick={onStart}
            className="flex-1 py-3 bg-emerald-500 hover:bg-emerald-400 text-black font-black text-sm sm:text-base rounded-xl border border-emerald-200 flex items-center justify-center space-x-2 cursor-pointer active:scale-95"
          >
            <Play className="w-5 h-5 fill-current" />
            <span>DESPEGAR</span>
          </button>
        </div>

        <PWAInstallButton />
      </div>
    </div>
  );
};
