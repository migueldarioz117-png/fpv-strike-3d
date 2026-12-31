import React, { useState, useEffect } from 'react';
import {
  X,
  Lock,
  Check,
  BatteryCharging,
  Gauge,
  Bomb,
  Coins,
  Wrench,
  Crosshair,
  ShieldCheck,
  Trophy,
  Radio,
  Flame,
  Zap,
} from 'lucide-react';
import {
  DroneType,
  DRONE_SPECS,
  PlayerProgress,
  UpgradeKey,
  WarheadType,
  WARHEAD_SPECS,
} from '../types';
import {
  UPGRADE_SPECS,
  getUpgradeCost,
  getUpgradedMaxSpeedKmh,
  getBatteryVoltageRange,
  getAntennaLinkPowerPct,
  getBlastRadiusMeters,
} from '../utils/progression';
import { HangarViewport3D } from './HangarViewport3D';

export type HangarTab = 'drones' | 'upgrades';

interface HangarModalProps {
  isOpen: boolean;
  initialTab?: HangarTab;
  progress: PlayerProgress;
  activeDrone: DroneType;
  onClose: () => void;
  onSelectDrone: (type: DroneType) => void;
  onUnlockDrone: (type: DroneType) => void;
  onBuyUpgrade: (key: UpgradeKey) => void;
  onSelectWarhead: (warhead: WarheadType) => void;
  onUnlockWarhead: (warhead: WarheadType) => void;
}

const DRONE_ORDER: DroneType[] = ['kamikaze', 'recon', 'bomber', 'reaper'];
const UPGRADE_ORDER: UpgradeKey[] = ['motors', 'battery', 'antenna', 'warhead'];
const WARHEAD_ORDER: WarheadType[] = ['heat', 'thermobaric', 'fragmentation'];

const UPGRADE_ICONS: Record<UpgradeKey, React.FC<{ className?: string }>> = {
  motors: Gauge,
  battery: BatteryCharging,
  antenna: Radio,
  warhead: Bomb,
};

const WARHEAD_ICONS: Record<WarheadType, React.FC<{ className?: string; style?: React.CSSProperties }>> = {
  heat: Crosshair,
  thermobaric: Flame,
  fragmentation: Zap,
};

export const HangarModal: React.FC<HangarModalProps> = ({
  isOpen,
  initialTab = 'upgrades',
  progress,
  activeDrone,
  onClose,
  onSelectDrone,
  onUnlockDrone,
  onBuyUpgrade,
  onSelectWarhead,
  onUnlockWarhead,
}) => {
  const [tab, setTab] = useState<HangarTab>(initialTab);

  useEffect(() => {
    if (isOpen) {
      setTab(initialTab);
    }
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  const formatNum = (n: number) => n.toLocaleString('es-ES');

  const speedKmh = getUpgradedMaxSpeedKmh(activeDrone, progress.upgrades.motors);
  const speedPct = Math.min(100, Math.round((speedKmh / 235) * 100));

  const battLevel = progress.upgrades.battery;
  const battRange = getBatteryVoltageRange(battLevel);
  const battMaxV = (battRange.min + battRange.span).toFixed(1);
  const battCellLabel = battLevel === 3 ? '6S' : battLevel === 2 ? '5S' : '4S';
  const battPct = battLevel === 3 ? 100 : battLevel === 2 ? 78 : 56;

  const activeWarhead = progress.selectedWarhead;
  const warheadSpec = WARHEAD_SPECS[activeWarhead];
  const blastRadius = getBlastRadiusMeters(progress.upgrades.warhead, activeWarhead);
  const blastPct = Math.min(100, Math.round((blastRadius / 21.8) * 100));

  const linkPct = getAntennaLinkPowerPct(activeDrone, progress.upgrades.antenna);
  const linkLabel =
    activeDrone === 'recon'
      ? '100% Inmune EW'
      : progress.upgrades.antenna === 3
        ? '96% · ELRS -80% Jam'
        : progress.upgrades.antenna === 2
          ? '78% · Patch -45% Jam'
          : '58% · Base';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-2 sm:p-3.5 select-none font-mono text-white">
      <div className="w-full max-w-5xl h-[93vh] bg-zinc-950 border border-emerald-500/40 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-2 bg-zinc-900 border-b border-white/15 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-400/50 flex items-center justify-center text-emerald-400">
              <Wrench className="w-4 h-4" />
            </div>
            <div className="leading-tight">
              <h2 className="text-sm sm:text-base font-black tracking-wider text-white">
                TALLER TÁCTICO 3D · HANGAR
              </h2>
              <div className="text-[10px] text-zinc-400">
                Inspección orbital, telemetría y arsenal de combate
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-950 border border-white/15 text-[11px]">
              <Trophy className="w-3.5 h-3.5 text-amber-300" />
              <span className="text-zinc-400">RÉCORD</span>
              <span className="font-bold text-amber-300 tabular-nums">
                {formatNum(progress.highScore)}
              </span>
            </div>

            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-950/70 border border-amber-400/55 text-[11px] sm:text-xs">
              <Coins className="w-3.5 h-3.5 text-amber-300" />
              <span className="hidden sm:inline text-amber-200/80 text-[10px]">PUNTOS</span>
              <span className="font-black text-amber-300 tabular-nums">
                {formatNum(progress.credits)} CR
              </span>
            </div>

            <button
              onClick={onClose}
              className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-white/20 text-white cursor-pointer"
              title="Cerrar y volver al vuelo"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Main 2-Column Tactical Workshop Body */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12 gap-3 p-3 overflow-y-auto md:overflow-hidden">
          {/* Left Column: 3D Illuminated Turntable + Quick Drone Switcher + 4 Real-Time Stats */}
          <div className="md:col-span-5 flex flex-col gap-2.5 min-h-0">
            <div className="flex-1 min-h-[195px]">
              <HangarViewport3D
                activeDrone={activeDrone}
                selectedWarhead={activeWarhead}
                upgrades={progress.upgrades}
              />
            </div>

            {/* Quick Aircraft Selector under 3D Stage */}
            <div className="grid grid-cols-4 gap-1.5 shrink-0">
              {DRONE_ORDER.map((type) => {
                const spec = DRONE_SPECS[type];
                const unlocked = progress.unlockedDrones[type];
                const isSelected = activeDrone === type;
                return (
                  <button
                    key={type}
                    onClick={() => (unlocked ? onSelectDrone(type) : setTab('drones'))}
                    className={`px-1.5 py-1.5 rounded-lg border text-[9px] font-black tracking-wide truncate cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-emerald-500/20 border-emerald-400 text-white'
                        : unlocked
                          ? 'bg-zinc-900 border-white/15 text-zinc-300 hover:bg-zinc-800'
                          : 'bg-zinc-950 border-white/10 text-zinc-500 hover:bg-zinc-900'
                    }`}
                    title={unlocked ? `Inspeccionar y equipar ${spec.name}` : `Desbloquear ${spec.name}`}
                  >
                    {!unlocked && <Lock className="w-2.5 h-2.5 inline mr-1 -mt-0.5" />}
                    {spec.shortName}
                  </button>
                );
              })}
            </div>

            {/* 4 Required Drone Telemetry Stat Bars */}
            <div className="bg-zinc-900/90 border border-white/15 rounded-xl p-2.5 space-y-2 shrink-0">
              <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-[10px]">
                {/* Velocidad */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-zinc-400 font-bold">VELOCIDAD</span>
                    <span className="text-emerald-300 font-black tabular-nums">{speedKmh} KM/H</span>
                  </div>
                  <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-emerald-400 transition-all duration-300"
                      style={{ width: `${speedPct}%` }}
                    />
                  </div>
                </div>

                {/* Batería 6S */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-zinc-400 font-bold">BATERÍA 6S</span>
                    <span className="text-amber-300 font-black tabular-nums">
                      {battCellLabel} · {battMaxV}V
                    </span>
                  </div>
                  <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-amber-400 transition-all duration-300"
                      style={{ width: `${battPct}%` }}
                    />
                  </div>
                </div>

                {/* Carga Explosiva */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-zinc-400 font-bold">CARGA EXPLOSIVA</span>
                    <span className="font-black tabular-nums" style={{ color: warheadSpec.accent }}>
                      {warheadSpec.shortName} · {blastRadius}M
                    </span>
                  </div>
                  <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className="h-full transition-all duration-300"
                      style={{ width: `${blastPct}%`, backgroundColor: warheadSpec.accent }}
                    />
                  </div>
                </div>

                {/* Potencia de Enlace LQ */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-zinc-400 font-bold">ENLACE LQ</span>
                    <span className="text-sky-300 font-black tabular-nums truncate ml-1">{linkLabel}</span>
                  </div>
                  <div className="h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-sky-400 transition-all duration-300"
                      style={{ width: `${linkPct}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Upgrades + Warhead Arsenal OR Aircraft Fleet */}
          <div className="md:col-span-7 flex flex-col min-h-0">
            {/* Segmented Mode Tabs */}
            <div className="grid grid-cols-2 gap-2 mb-2.5 shrink-0">
              <button
                onClick={() => setTab('upgrades')}
                className={`py-2 px-3 rounded-xl border text-[11px] font-black tracking-wider flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  tab === 'upgrades'
                    ? 'bg-amber-400 text-black border-amber-200'
                    : 'bg-zinc-900 text-zinc-300 border-white/15 hover:bg-zinc-800'
                }`}
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>MEJORAS Y OJIVAS</span>
              </button>

              <button
                onClick={() => setTab('drones')}
                className={`py-2 px-3 rounded-xl border text-[11px] font-black tracking-wider flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  tab === 'drones'
                    ? 'bg-emerald-500 text-black border-emerald-200'
                    : 'bg-zinc-900 text-zinc-300 border-white/15 hover:bg-zinc-800'
                }`}
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>FLOTA DE DRONES</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto pr-0.5 space-y-2.5">
              {tab === 'upgrades' ? (
                <>
                  {/* 2x2 Hardware Upgrades: Motors, 6S Battery, Anti-Jamming Antenna, Warhead Charge */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {UPGRADE_ORDER.map((key) => {
                      const spec = UPGRADE_SPECS[key];
                      const level = progress.upgrades[key];
                      const nextCost = getUpgradeCost(key, level);
                      const isMax = nextCost === null;
                      const canAfford = nextCost !== null && progress.credits >= nextCost;
                      const Icon = UPGRADE_ICONS[key];

                      return (
                        <div
                          key={key}
                          className={`rounded-xl border p-2.5 flex flex-col justify-between ${
                            isMax ? 'bg-zinc-900 border-emerald-400/50' : 'bg-zinc-900/85 border-white/15'
                          }`}
                        >
                          <div>
                            <div className="flex items-center justify-between mb-1.5">
                              <div className="flex items-center gap-2 min-w-0">
                                <div className="w-7 h-7 rounded-lg bg-amber-500/15 border border-amber-400/40 flex items-center justify-center text-amber-300 shrink-0">
                                  <Icon className="w-3.5 h-3.5" />
                                </div>
                                <div className="text-[11px] font-black text-white leading-tight truncate">
                                  {spec.name}
                                </div>
                              </div>
                              <div className="flex items-center gap-0.5 shrink-0 ml-1">
                                {[1, 2, 3].map((pip) => (
                                  <div
                                    key={pip}
                                    className={`w-3 h-1.5 rounded-sm border ${
                                      pip <= level
                                        ? 'bg-emerald-400 border-emerald-200'
                                        : 'bg-zinc-800 border-zinc-700'
                                    }`}
                                  />
                                ))}
                              </div>
                            </div>

                            <p className="text-[10px] text-zinc-400 leading-snug mb-1.5">
                              {spec.shortDesc}
                            </p>

                            <div className="flex items-center justify-between text-[9px] bg-zinc-950/90 border border-white/10 rounded-md px-2 py-1 mb-2 tabular-nums">
                              <span className="text-emerald-300 font-bold">
                                {spec.levelLabels[level - 1]}
                              </span>
                              {level < 3 && (
                                <span className="text-amber-300/90">
                                  → {level === 1 ? spec.levelLabels[1] : spec.levelLabels[2]}
                                </span>
                              )}
                            </div>
                          </div>

                          {isMax ? (
                            <div className="w-full py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-[10px] font-black flex items-center justify-center gap-1">
                              <ShieldCheck className="w-3.5 h-3.5" />
                              <span>NIVEL MÁXIMO</span>
                            </div>
                          ) : (
                            <button
                              onClick={() => onBuyUpgrade(key)}
                              disabled={!canAfford}
                              className={`w-full py-1.5 rounded-lg border text-[10px] font-black flex items-center justify-center gap-1.5 transition-colors ${
                                canAfford
                                  ? 'bg-amber-400 hover:bg-amber-300 text-black border-amber-200 cursor-pointer'
                                  : 'bg-zinc-900 text-zinc-500 border-white/10 cursor-not-allowed'
                              }`}
                            >
                              <Coins className="w-3 h-3" />
                              <span>MEJORAR · {formatNum(nextCost)} CR</span>
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Selectable / Unlockable Warhead Types: HEAT, Thermobaric, Fragmentation */}
                  <div className="pt-1">
                    <div className="flex items-center justify-between mb-1.5 px-0.5">
                      <span className="text-[11px] font-black tracking-wider text-zinc-200">
                        ARSENAL DE OJIVAS TÁCTICAS
                      </span>
                      <span className="text-[10px] text-zinc-400">
                        Activa: <strong style={{ color: warheadSpec.accent }}>{warheadSpec.shortName}</strong>
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {WARHEAD_ORDER.map((wKey) => {
                        const wSpec = WARHEAD_SPECS[wKey];
                        const unlocked = progress.unlockedWarheads[wKey];
                        const selected = activeWarhead === wKey;
                        const canAfford = progress.credits >= wSpec.unlockCost;
                        const WIcon = WARHEAD_ICONS[wKey];

                        return (
                          <div
                            key={wKey}
                            className={`rounded-xl border p-2.5 flex flex-col justify-between ${
                              selected
                                ? 'bg-zinc-900 border-emerald-400'
                                : 'bg-zinc-900/80 border-white/15'
                            }`}
                          >
                            <div>
                              <div className="flex items-center justify-between gap-1 mb-1">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <WIcon className="w-3.5 h-3.5 shrink-0" style={{ color: wSpec.accent }} />
                                  <span className="text-[11px] font-black truncate" style={{ color: wSpec.accent }}>
                                    {wSpec.shortName}
                                  </span>
                                </div>
                                {selected ? (
                                  <span className="text-[9px] font-black text-emerald-300">ACTIVA</span>
                                ) : !unlocked ? (
                                  <Lock className="w-3 h-3 text-zinc-500 shrink-0" />
                                ) : null}
                              </div>

                              <div className="text-[9px] font-bold text-zinc-300 mb-1">
                                {wSpec.tag}
                              </div>
                              <p className="text-[9px] text-zinc-400 leading-snug mb-2">
                                {wSpec.description}
                              </p>
                            </div>

                            {unlocked ? (
                              <button
                                onClick={() => onSelectWarhead(wKey)}
                                disabled={selected}
                                className={`w-full py-1.5 rounded-lg border text-[10px] font-black flex items-center justify-center gap-1 transition-colors ${
                                  selected
                                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/50 cursor-default'
                                    : 'bg-zinc-800 hover:bg-emerald-500 hover:text-black text-white border-white/20 cursor-pointer'
                                }`}
                              >
                                {selected ? (
                                  <>
                                    <Check className="w-3 h-3" />
                                    <span>EQUIPADA</span>
                                  </>
                                ) : (
                                  <span>EQUIPAR OJIVA</span>
                                )}
                              </button>
                            ) : (
                              <button
                                onClick={() => onUnlockWarhead(wKey)}
                                disabled={!canAfford}
                                className={`w-full py-1.5 rounded-lg border text-[10px] font-black flex items-center justify-center gap-1 transition-colors ${
                                  canAfford
                                    ? 'bg-amber-400 hover:bg-amber-300 text-black border-amber-200 cursor-pointer'
                                    : 'bg-zinc-900 text-zinc-500 border-white/10 cursor-not-allowed'
                                }`}
                              >
                                <Coins className="w-3 h-3" />
                                <span>COMPRAR · {formatNum(wSpec.unlockCost)} CR</span>
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {DRONE_ORDER.map((type) => {
                    const spec = DRONE_SPECS[type];
                    const unlocked = progress.unlockedDrones[type];
                    const isSelected = activeDrone === type;
                    const canAfford = progress.credits >= spec.unlockCost;
                    const topSpeedKmh = getUpgradedMaxSpeedKmh(type, progress.upgrades.motors);

                    return (
                      <div
                        key={type}
                        className={`rounded-xl border p-3 flex flex-col justify-between transition-colors ${
                          isSelected
                            ? 'bg-zinc-900 border-emerald-400'
                            : unlocked
                              ? 'bg-zinc-900/80 border-white/20'
                              : 'bg-zinc-950 border-white/10'
                        }`}
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2 mb-1">
                            <span className="text-xs font-black leading-tight" style={{ color: spec.accent }}>
                              {spec.name}
                            </span>
                            {isSelected ? (
                              <span className="text-[9px] font-black text-emerald-300 shrink-0">ACTIVO</span>
                            ) : !unlocked ? (
                              <Lock className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                            ) : null}
                          </div>

                          <div className="text-[10px] font-bold text-amber-300/90 mb-1.5">
                            {topSpeedKmh} KM/H ·{' '}
                            {type === 'reaper'
                              ? '4 Misiles AGM'
                              : type === 'bomber'
                                ? '3 Granadas'
                                : type === 'recon'
                                  ? 'IR + Anti-EW'
                                  : 'Carga RPG'}
                          </div>

                          <p className="text-[10px] text-zinc-400 leading-snug mb-3">{spec.description}</p>
                        </div>

                        {unlocked ? (
                          <button
                            onClick={() => onSelectDrone(type)}
                            disabled={isSelected}
                            className={`w-full py-2 rounded-lg border text-[11px] font-black flex items-center justify-center gap-1.5 transition-colors ${
                              isSelected
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/50 cursor-default'
                                : 'bg-zinc-800 hover:bg-emerald-500 hover:text-black text-white border-white/25 cursor-pointer'
                            }`}
                          >
                            {isSelected ? (
                              <>
                                <Check className="w-3.5 h-3.5" />
                                <span>EQUIPADO</span>
                              </>
                            ) : (
                              <span>EQUIPAR DRON</span>
                            )}
                          </button>
                        ) : (
                          <div className="space-y-1">
                            <button
                              onClick={() => onUnlockDrone(type)}
                              disabled={!canAfford}
                              className={`w-full py-2 rounded-lg border text-[11px] font-black flex items-center justify-center gap-1.5 transition-colors ${
                                canAfford
                                  ? 'bg-amber-400 hover:bg-amber-300 text-black border-amber-200 cursor-pointer'
                                  : 'bg-zinc-900 text-zinc-500 border-white/10 cursor-not-allowed'
                              }`}
                            >
                              <Coins className="w-3.5 h-3.5" />
                              <span>DESBLOQUEAR · {formatNum(spec.unlockCost)} CR</span>
                            </button>
                            <div className="text-[9px] text-center text-zinc-400">
                              o gratis al llegar a Oleada {spec.unlockWave}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-2 bg-zinc-900/90 border-t border-white/10 flex items-center justify-between text-[10px] shrink-0">
          <div className="text-zinc-400">
            Recompensas: <strong className="text-amber-300">+100 CR</strong> APC ·{' '}
            <strong className="text-amber-300">+250 CR</strong> Tanque ·{' '}
            <strong className="text-amber-300">+50 CR</strong> Infantería · Oleada máx.{' '}
            <strong className="text-white">{progress.maxWave}</strong>
          </div>
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black font-black text-[11px] border border-emerald-200 cursor-pointer"
          >
            VOLVER AL VUELO
          </button>
        </div>
      </div>
    </div>
  );
};
