import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        onClick={install}
        className="w-full mt-2.5 py-2 px-3 rounded-xl bg-zinc-800/90 hover:bg-zinc-700 border border-emerald-500/40 text-emerald-300 text-xs font-mono font-bold flex items-center justify-center gap-2 cursor-pointer transition active:scale-95"
      >
        <Download className="w-3.5 h-3.5" />
        <span>INSTALAR APP (OFFLINE)</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          onClick={() => setShowIOSGuide(true)}
          className="w-full mt-2.5 py-2 px-3 rounded-xl bg-zinc-800/90 hover:bg-zinc-700 border border-emerald-500/40 text-emerald-300 text-xs font-mono font-bold flex items-center justify-center gap-2 cursor-pointer transition active:scale-95"
        >
          <Share className="w-3.5 h-3.5" />
          <span>INSTALAR EN iOS</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
            <div className="w-full max-w-xs rounded-2xl bg-zinc-900 border border-emerald-500/40 p-4 text-left shadow-2xl">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-black font-mono text-emerald-300">INSTALAR FPV STRIKE 3D</h3>
                <button
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1 rounded-lg bg-zinc-800 text-zinc-300 hover:bg-zinc-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-zinc-300 leading-relaxed font-mono">
                1. Pulsa <strong className="text-white">Compartir</strong> en la barra de Safari.<br />
                2. Selecciona <strong className="text-white">Añadir a pantalla de inicio</strong>.<br />
                3. Ábrelo desde el icono para jugar a pantalla completa y sin conexión.
              </p>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
