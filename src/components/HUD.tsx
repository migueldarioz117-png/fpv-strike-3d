import React, { useState } from 'react';
import {
  Eye,
  Flame,
  Crosshair,
  Maximize2,
  Minimize2,
  Video,
  Anchor,
  AlignCenter,
  ChevronDown,
  Bomb,
  Wrench,
  Lock,
  Trophy,
  Coins,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Moon,
  CloudRain,
  Volume2,
  VolumeX,
  Radio,
  Sparkles,
} from 'lucide-react';
import {
  TargetMarker,
  CameraMode,
  WeatherMode,
  ObsZoom,
  ThermalPolarity,
  DroneType,
  DRONE_SPECS,
  UpgradeLevel,
} from '../types';
import { getBatteryVoltageRange } from '../utils/progression';

interface HUDProps {
  speed: number;
  altitude: number;
  pitchDeg: number;
  rollDeg: number;
  headingDeg: number;
  motorLoad: number;
  currentAmps: number;
  flightTimeSec: number;
  battery: number;
  batteryLevel: UpgradeLevel;
  rssi: number;
  thermalMode: boolean;
  thermalPolarity: ThermalPolarity;
  onCycleThermalPolarity: () => void;
  weatherMode: WeatherMode;
  cameraMode: CameraMode;
  droneType: DroneType;
  unlockedDrones: Record<DroneType, boolean>;
  bombsLeft: number;
  hoverActive: boolean;
  wave: number;
  highScore: number;
  credits: number;
  onOpenHangar: (tab?: 'drones' | 'upgrades') => void;
  onSelectDrone: (type: DroneType) => void;
  onToggleThermal: () => void;
  onCycleWeather: () => void;
  radioEnabled: boolean;
  onToggleRadio: () => void;
  onToggleCameraMode: () => void;
  onToggleObserver: () => void;
  onTriggerHover: () => void;
  onLevelDrone: () => void;
  onStrikeStart: () => void;
  onStrikeEnd: () => void;
  isObserving: boolean;
  isImpactObserver: boolean;
  obsZoom: ObsZoom;
  onSelectObsZoom: (zoom: ObsZoom) => void;
  obsLaserRange: number | null;
  obsGimbalAz: number;
  obsGimbalEl: number;
  obsGridCoord: string;
  isDiving: boolean;
  lockedTargetId: string | null;
  noSignalFlash: boolean;
  lastHitLabel: string | null;
  observerTimer: number;
  targetsRemaining: number;
  totalTargets: number;
  score: number;
  baseIntegrity: number;
  baseAlert: boolean;
  baseThreatDist: number | null;
  baseJamLevel: number;
  jammerDisabled: boolean;
  aaRadarAlert: 'idle' | 'tracking' | 'firing';
  droneIntegrity: number;
  damageHitFlash: boolean;
  flareCount: number;
  enemyMissileAlert: boolean;
  divertedNotice: boolean;
  onDeployFlares: () => void;
  towerSubtitle: string | null;
  targetMarkers: TargetMarker[];
}

export const HUD: React.FC<HUDProps> = ({
  speed,
  altitude,
  pitchDeg,
  rollDeg,
  headingDeg,
  motorLoad,
  currentAmps,
  flightTimeSec,
  battery,
  batteryLevel,
  rssi,
  thermalMode,
  thermalPolarity,
  onCycleThermalPolarity,
  weatherMode,
  cameraMode,
  droneType,
  unlockedDrones,
  bombsLeft,
  hoverActive,
  wave,
  highScore,
  credits,
  onOpenHangar,
  onSelectDrone,
  onToggleThermal,
  onCycleWeather,
  radioEnabled,
  onToggleRadio,
  onToggleCameraMode,
  onToggleObserver,
  onTriggerHover,
  onLevelDrone,
  onStrikeStart,
  onStrikeEnd,
  isObserving,
  isImpactObserver,
  obsZoom,
  onSelectObsZoom,
  obsLaserRange,
  obsGimbalAz,
  obsGimbalEl,
  obsGridCoord,
  isDiving,
  lockedTargetId,
  noSignalFlash,
  lastHitLabel,
  observerTimer,
  targetsRemaining,
  totalTargets,
  score,
  baseIntegrity,
  baseAlert,
  baseThreatDist,
  baseJamLevel,
  jammerDisabled,
  aaRadarAlert,
  droneIntegrity,
  damageHitFlash,
  flareCount,
  enemyMissileAlert,
  divertedNotice,
  onDeployFlares,
  towerSubtitle,
  targetMarkers,
}) => {
  const signalQuality = droneType === 'recon' ? 100 : Math.max(8, Math.min(99, Math.round(rssi * 100)));
  const voltRange = getBatteryVoltageRange(batteryLevel);
  const cellCount = batteryLevel === 3 ? 6 : batteryLevel === 2 ? 5 : 4;
  const sagVolts = motorLoad * (droneType === 'reaper' ? 0.55 : droneType === 'kamikaze' ? 1.25 : 1.05);
  const loadedVoltage = Math.max(voltRange.min - 0.4, voltRange.min + battery * voltRange.span - sagVolts);
  const cellVoltage = loadedVoltage / cellCount;
  const voltage = loadedVoltage.toFixed(1) + 'V';
  const cellVoltageText = `${cellVoltage.toFixed(2)}V`;
  const highLoadSag = sagVolts > 0.65 && battery >= 0.2;
  const flyMins = String(Math.floor(flightTimeSec / 60)).padStart(2, '0');
  const flyRemSecs = String(flightTimeSec % 60).padStart(2, '0');
  const flightTimerText = `${flyMins}:${flyRemSecs}`;
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [droneMenuOpen, setDroneMenuOpen] = useState(false);

  const normalizedHeading = ((Math.round(headingDeg) % 360) + 360) % 360;
  const cardinalDirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const cardinalLabel = cardinalDirs[Math.round(normalizedHeading / 45) % 8];

  const activeCompassHeading = isObserving && !isImpactObserver ? obsGimbalAz : normalizedHeading;
  const activeCardinalLabel = cardinalDirs[Math.round(activeCompassHeading / 45) % 8];
  const obsPodActive = isObserving && !isImpactObserver && !noSignalFlash;

  const damageLevel = Math.max(0, Math.min(1, 1 - droneIntegrity));
  const integrityPct = Math.max(0, Math.min(100, Math.round(droneIntegrity * 100)));
  const hasLockedTarget = Boolean(lockedTargetId);
  const isBomber = droneType === 'bomber';
  const isReaper = droneType === 'reaper';
  const isKamikaze = droneType === 'kamikaze';
  const isBaseJammed = droneType !== 'recon' && !jammerDisabled && baseJamLevel > 0.08;
  const lowAltStaticThreshold = isKamikaze ? 9.5 : 6.5;
  const lowSignal =
    (droneType !== 'recon' && (signalQuality < 55 || isBaseJammed || altitude < lowAltStaticThreshold || battery < 0.18)) ||
    damageLevel > 0.15 ||
    damageHitFlash;
  const currentSpec = DRONE_SPECS[droneType];

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        const lockFn = (screen.orientation as unknown as { lock?: (o: string) => Promise<void> } | undefined)?.lock;
        if (lockFn) {
          await lockFn.call(screen.orientation, 'landscape').catch(() => {});
        }
        setIsFullscreen(true);
      } else if (document.exitFullscreen) {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // Ignore unsupported fullscreen errors
    }
  };

  return (
    <div className="fixed inset-0 pointer-events-none select-none z-10 font-mono text-white osd-text">
      {/* Subtle FPV / EO Pod lens vignette */}
      <div
        className="absolute inset-0 fpv-vignette pointer-events-none"
        style={{ opacity: cameraMode === 'chase' && !isObserving ? 0.32 : thermalMode || isObserving ? 0.88 : 1 }}
      />

      {/* Peripheral speed-blur & motion streaks when diving or flying at high speed */}
      {(isDiving || speed > 31) && !isObserving && !noSignalFlash && (
        <div
          className="absolute inset-0 dive-speed-blur pointer-events-none transition-opacity duration-150"
          style={{
            opacity: Math.min(
              0.88,
              (isDiving ? 0.45 : 0) + Math.max(0, (speed - 31) / 20) * 0.62,
            ),
          }}
        />
      )}

      {/* Realistic IR FLIR sensor grain & clickable White-Hot / Black-Hot polarity switch */}
      {thermalMode && (
        <>
          <div className="absolute inset-0 ir-sensor-noise opacity-15 mix-blend-screen pointer-events-none" />
          <button
            onClick={onCycleThermalPolarity}
            className={`absolute top-11 left-2.5 px-2 py-0.5 rounded border text-[9px] sm:text-[10px] tracking-[0.18em] font-black pointer-events-auto cursor-pointer z-30 transition-colors ${
              thermalPolarity === 'bhot'
                ? 'bg-white text-black border-zinc-400'
                : 'bg-black/80 text-white border-white/50 hover:bg-zinc-900'
            }`}
            title="Alternar polaridad FLIR White-Hot / Black-Hot (Tecla P)"
          >
            FLIR · {thermalPolarity === 'bhot' ? 'BHOT' : 'WHOT'}
          </button>
        </>
      )}

      {/* Brief crimson impact vignette when AA tracers or SAM shrapnel hit the airframe */}
      {damageHitFlash && !noSignalFlash && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(255,40,30,0.06) 42%, rgba(220,25,20,0.52) 100%)',
          }}
        />
      )}

      {/* Progressive shattered camera lens cracks when struck by AA fire */}
      {damageLevel > 0.08 && !isImpactObserver && !noSignalFlash && (
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none z-20"
          viewBox="0 0 1000 562"
          preserveAspectRatio="none"
        >
          {/* Tier 1: upper-left & lower-right hairline lens fractures */}
          <g stroke="rgba(235,245,255,0.72)" strokeWidth="1.4" fill="none" strokeLinecap="round">
            <path d="M 14,18 L 94,76 L 148,132 L 198,162" />
            <path d="M 94,76 L 132,64 L 188,82" />
            <path d="M 148,132 L 116,178 L 128,224" />
            <path d="M 982,542 L 908,484 L 844,446 L 802,412" />
            <path d="M 908,484 L 938,442 L 964,404" />
          </g>
          {/* Tier 2: spiderweb fractures & horizontal digital sync tear */}
          {damageLevel > 0.34 && (
            <g stroke="rgba(255,255,255,0.78)" strokeWidth="1.5" fill="none" strokeLinecap="round">
              <path d="M 974,26 L 892,88 L 832,148 L 788,186" />
              <path d="M 892,88 L 845,74 L 792,92" />
              <path d="M 832,148 L 866,198 L 852,248" />
              <path d="M 28,538 L 118,468 L 186,422" />
              <path d="M 118,468 L 82,420 L 68,378" />
              <line x1="0" y1="184" x2="290" y2="184" stroke="rgba(255,255,255,0.28)" strokeWidth="2.5" />
            </g>
          )}
          {/* Tier 3: severe peripheral fracture web & amber glitch scanlines */}
          {damageLevel > 0.64 && (
            <g stroke="rgba(255,248,235,0.85)" strokeWidth="1.8" fill="none" strokeLinecap="round">
              <path d="M 198,162 L 265,204 L 308,226" />
              <path d="M 788,186 L 730,224 L 692,244" />
              <path d="M 802,412 L 738,372 L 696,356" />
              <path d="M 186,422 L 246,384 L 294,366" />
              <line x1="690" y1="396" x2="1000" y2="396" stroke="rgba(255,140,80,0.34)" strokeWidth="3" />
              <line x1="40" y1="96" x2="410" y2="96" stroke="rgba(255,255,255,0.24)" strokeWidth="2" />
            </g>
          )}
        </svg>
      )}

      {/* Analog static interference (progressive EW jamming + low altitude ground Fresnel fade + AA damage static) */}
      {(lowSignal || noSignalFlash) && (
        <div
          className="absolute inset-0 fpv-static pointer-events-none"
          style={{
            opacity: noSignalFlash
              ? 0.74
              : Math.min(
                  0.85,
                  (droneType !== 'recon'
                    ? (altitude < lowAltStaticThreshold
                        ? ((lowAltStaticThreshold - Math.max(0, altitude)) / lowAltStaticThreshold) * (isKamikaze ? 0.56 : 0.42)
                        : 0) +
                      (signalQuality < 55 ? ((55 - signalQuality) / 47) * 0.36 : 0) +
                      baseJamLevel * (isKamikaze ? 0.52 : 0.42)
                    : 0) +
                    damageLevel * 0.42 +
                    (damageHitFlash ? 0.38 : 0),
                ),
          }}
        />
      )}

      {/* Brief Signal Lost / Target Hit Banner on impact */}
      {noSignalFlash && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/30">
          <div className="px-6 py-3 border-2 border-red-500 bg-black/85 text-center">
            <div className="text-lg sm:text-xl font-black tracking-[0.22em] text-red-400">
              {isReaper ? 'IMPACTO DE MISIL' : isBomber ? 'IMPACTO DIRECTO' : 'NO SIGNAL - TARGET HIT'}
            </div>
            <div className="text-[11px] text-amber-300 font-bold tracking-widest mt-1">
              {lastHitLabel ?? `+${250 + (wave - 1) * 50} PTS`}
            </div>
          </div>
        </div>
      )}

      {/* Top OSD Bar */}
      <div className="absolute top-2 left-2 right-2 flex items-center justify-between gap-1 bg-black/60 px-2 sm:px-3 py-1 rounded-lg border border-white/25 text-[9px] sm:text-[11px] pointer-events-auto z-40">
        {/* Left: Telemetry + Record & Credits */}
        <div className="flex items-center space-x-2 sm:space-x-3">
          <span>
            <strong className={signalQuality < 40 ? 'text-red-400' : 'text-emerald-400'}>LQ</strong>{' '}
            {signalQuality}%
          </span>
          <span>
            <strong
              className={
                cellVoltage < 3.45
                  ? 'text-red-400 animate-pulse'
                  : cellVoltage < 3.65 || highLoadSag
                    ? 'text-amber-300'
                    : 'text-emerald-400'
              }
            >
              BAT
            </strong>{' '}
            <span className={highLoadSag ? 'text-amber-200' : ''}>
              {cellVoltageText}/C
            </span>
            <span className="hidden xl:inline text-white/60 ml-1">({voltage})</span>
          </span>
          <span className="hidden md:inline text-sky-200/95 tabular-nums font-bold">
            {currentAmps.toFixed(0)}A
          </span>
          <span className="hidden lg:inline text-white/85 tabular-nums">
            {flightTimerText}
          </span>
          <span
            className={`font-bold tabular-nums ${
              integrityPct <= 35 ? 'text-red-400 animate-pulse' : integrityPct <= 70 ? 'text-amber-300' : 'text-emerald-300'
            }`}
            title="Integridad Estructural del Dron"
          >
            EST {integrityPct}%
          </span>
          {isBomber && (
            <span className="text-amber-300 font-bold">
              GRAN {bombsLeft}/3
            </span>
          )}
          {isReaper && (
            <span className="text-sky-300 font-bold">
              AGM {bombsLeft}/4
            </span>
          )}
          <span className="hidden md:flex items-center space-x-1 text-zinc-200 border-l border-white/15 pl-2.5">
            <Trophy className="w-3 h-3 text-amber-300" />
            <span className="text-[9px] text-zinc-400">RÉC</span>
            <strong className="tabular-nums text-amber-200">{highScore.toLocaleString('es-ES')}</strong>
          </span>
          <span className="flex items-center space-x-1 text-amber-300 border-l border-white/15 pl-2">
            <Coins className="w-3 h-3 shrink-0" />
            <strong className="tabular-nums">{credits.toLocaleString('es-ES')}</strong>
            <span className="hidden sm:inline text-[9px]">CR</span>
          </span>
        </div>

        {/* Center: Flight Numbers */}
        <div className="hidden sm:flex items-center space-x-3 md:space-x-5">
          <div className="text-center leading-tight">
            <span className="text-[8px] text-white/65 block">SPD</span>
            <span className="font-bold text-xs tabular-nums">
              {Math.round(speed * 3.6)} <span className="text-[8px] font-normal">KM/H</span>
            </span>
          </div>
          <div className="text-center leading-tight">
            <span className="text-[8px] text-white/65 block">ALT</span>
            <span className="font-bold text-xs tabular-nums">
              {Math.max(0, altitude).toFixed(1)} <span className="text-[8px] font-normal">M</span>
            </span>
          </div>
          <div className="text-center leading-tight">
            <span className="text-[8px] text-white/65 block">PTS</span>
            <span className="font-bold text-xs text-amber-300 tabular-nums">{score}</span>
          </div>
        </div>

        {/* Compact mobile speed/alt/pts */}
        <div className="flex sm:hidden items-center space-x-2 text-[9px] tabular-nums">
          <span className="font-bold">{Math.round(speed * 3.6)}k</span>
          <span className="text-white/80">{Math.max(0, altitude).toFixed(0)}m</span>
          <span className="text-amber-300 font-bold">{score}</span>
        </div>

        {/* Right: Quick DRON switch + HANGAR button + Wave + Armor + Fullscreen */}
        <div className="flex items-center space-x-1 sm:space-x-1.5 relative">
          <button
            onClick={() => setDroneMenuOpen((prev) => !prev)}
            className="flex items-center space-x-0.5 px-1.5 sm:px-2 py-1 rounded border text-[9px] sm:text-[10px] font-bold bg-zinc-900/95 hover:bg-zinc-800 cursor-pointer"
            style={{ borderColor: currentSpec.accent, color: currentSpec.accent }}
            title="Cambiar modelo de dron"
          >
            <span>DRON</span>
            <ChevronDown className="w-3 h-3" />
          </button>

          {droneMenuOpen && (
            <div className="absolute top-full right-0 mt-1.5 w-64 bg-zinc-950/95 border border-white/30 rounded-xl p-1.5 shadow-2xl space-y-1 z-50">
              {(Object.keys(DRONE_SPECS) as DroneType[]).map((key) => {
                const spec = DRONE_SPECS[key];
                const selected = key === droneType;
                const unlocked = unlockedDrones[key];
                return (
                  <button
                    key={key}
                    onClick={() => {
                      setDroneMenuOpen(false);
                      if (unlocked) {
                        onSelectDrone(key);
                      } else {
                        onOpenHangar('drones');
                      }
                    }}
                    className={`w-full text-left px-2.5 py-2 rounded-lg border cursor-pointer transition-colors ${
                      selected
                        ? 'bg-zinc-800 border-white/60 text-white'
                        : unlocked
                          ? 'bg-zinc-900/80 border-white/10 text-zinc-300 hover:bg-zinc-800/80'
                          : 'bg-zinc-950 border-white/10 text-zinc-500 hover:bg-zinc-900'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="font-black text-[11px]"
                        style={{ color: unlocked ? spec.accent : '#71717a' }}
                      >
                        {spec.name}
                      </span>
                      {selected ? (
                        <span className="text-[9px] text-emerald-400 font-bold">ACTIVO</span>
                      ) : !unlocked ? (
                        <span className="flex items-center space-x-0.5 text-[9px] text-amber-300 font-bold">
                          <Lock className="w-2.5 h-2.5" />
                          <span>{spec.unlockCost}</span>
                        </span>
                      ) : null}
                    </div>
                    <div className="text-[9px] text-zinc-400 mt-0.5">
                      {unlocked ? spec.tag : `Desbloquear: ${spec.unlockCost.toLocaleString('es-ES')} CR o OL-${spec.unlockWave}`}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <button
            onClick={() => {
              setDroneMenuOpen(false);
              onOpenHangar('upgrades');
            }}
            className="flex items-center space-x-1 px-1.5 sm:px-2 py-1 rounded border border-emerald-400/60 bg-emerald-950/75 hover:bg-emerald-900 text-emerald-300 text-[9px] sm:text-[10px] font-black cursor-pointer"
            title="Abrir Hangar y Mejoras (Pausa el juego)"
          >
            <Wrench className="w-3 h-3 shrink-0" />
            <span>HANGAR</span>
          </button>

          <button
            onClick={onCycleWeather}
            className={`flex items-center space-x-1 px-1.5 sm:px-2 py-1 rounded border text-[9px] sm:text-[10px] font-black cursor-pointer transition-colors ${
              weatherMode === 'night'
                ? 'border-sky-400/70 bg-slate-950/90 hover:bg-slate-900 text-sky-300'
                : weatherMode === 'storm'
                  ? 'border-slate-300/60 bg-slate-800/85 hover:bg-slate-700 text-slate-200'
                  : 'border-amber-300/60 bg-amber-950/65 hover:bg-amber-900/75 text-amber-200'
            }`}
            title="Cambiar Hora / Clima (DÍA / NOCHE / TORMENTA)"
          >
            {weatherMode === 'night' ? (
              <Moon className="w-3 h-3 shrink-0" />
            ) : weatherMode === 'storm' ? (
              <CloudRain className="w-3 h-3 shrink-0" />
            ) : (
              <Sun className="w-3 h-3 shrink-0" />
            )}
            <span>
              {weatherMode === 'night' ? 'NOCHE' : weatherMode === 'storm' ? 'TORMENTA' : 'DÍA'}
            </span>
          </button>

          <span className="bg-black/65 px-1.5 py-0.5 rounded border border-orange-400/45 text-[9px] sm:text-[10px] text-orange-300 font-bold">
            OL-{wave}
          </span>
          <span className="bg-black/65 px-1.5 py-0.5 rounded border border-white/25 text-[9px] sm:text-[10px]">
            <span className="hidden md:inline">ARMOR </span>
            <strong className="text-red-400">{targetsRemaining}/{totalTargets}</strong>
          </span>
          <span
            className={`hidden sm:flex items-center space-x-1 bg-black/65 px-1.5 py-0.5 rounded border text-[9px] sm:text-[10px] ${
              baseAlert || baseIntegrity <= 50
                ? 'border-red-500/80 text-red-300'
                : 'border-emerald-400/45 text-emerald-300'
            }`}
            title="Contención ante Base Enemiga"
          >
            {baseAlert || baseIntegrity <= 50 ? (
              <ShieldAlert className="w-3 h-3 text-red-400 shrink-0" />
            ) : (
              <ShieldCheck className="w-3 h-3 text-emerald-400 shrink-0" />
            )}
            <span className="w-10 h-1.5 bg-zinc-800 rounded-full overflow-hidden inline-block">
              <span
                className={`block h-full transition-all duration-300 ${
                  baseIntegrity <= 50 ? 'bg-red-500' : 'bg-emerald-400'
                }`}
                style={{ width: `${Math.max(0, Math.min(100, baseIntegrity))}%` }}
              />
            </span>
            <strong className="tabular-nums">{baseIntegrity}%</strong>
          </span>
          <button
            onClick={onToggleRadio}
            className={`flex items-center space-x-1 px-1.5 py-1 rounded border text-[9px] sm:text-[10px] font-bold cursor-pointer transition-colors ${
              radioEnabled
                ? 'bg-black/65 hover:bg-zinc-800 border-emerald-400/50 text-emerald-300'
                : 'bg-red-950/75 hover:bg-red-900/80 border-red-400/60 text-red-300'
            }`}
            title={radioEnabled ? 'Silenciar Radio Táctica (MUTE RADIO)' : 'Activar Radio Táctica'}
          >
            {radioEnabled ? <Volume2 className="w-3.5 h-3.5 shrink-0" /> : <VolumeX className="w-3.5 h-3.5 shrink-0" />}
            <span className="hidden lg:inline">{radioEnabled ? 'RADIO' : 'MUTE'}</span>
          </button>

          <button
            onClick={toggleFullscreen}
            className="p-1 bg-black/65 hover:bg-zinc-800 border border-white/30 rounded text-white cursor-pointer"
            title="Pantalla Completa"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Military Top Compass Tape (tracks Drone Heading or OBS Gimbal Azimuth) */}
      {!isImpactObserver && !noSignalFlash && (
        <div className="fixed top-10 sm:top-11 left-1/2 -translate-x-1/2 z-20 pointer-events-none flex flex-col items-center">
          <div className="relative w-[205px] sm:w-[270px] h-6 overflow-hidden rounded bg-black/45 border border-white/20">
            {/* Center bearing box */}
            <div className="absolute left-1/2 -translate-x-1/2 top-0.5 z-10 px-1.5 py-px bg-black/85 border border-emerald-400/70 rounded text-[9px] font-black text-emerald-300 tabular-nums leading-none">
              {obsPodActive ? 'GIM ' : ''}
              {String(activeCompassHeading).padStart(3, '0')}° {activeCardinalLabel}
            </div>
            {/* Scrolling degree & cardinal ticks (±55° window) */}
            {Array.from({ length: 24 }, (_, idx) => {
              const tickDeg = idx * 15;
              const diff = ((tickDeg - activeCompassHeading + 540) % 360) - 180;
              if (Math.abs(diff) > 58) return null;
              const pct = 50 + (diff / 58) * 46;
              const cardIdx = tickDeg % 45 === 0 ? (tickDeg / 45) % 8 : -1;
              const label = cardIdx >= 0 ? cardinalDirs[cardIdx] : `${String(tickDeg).padStart(3, '0')}`;
              const isMajor = tickDeg % 45 === 0;
              return (
                <div
                  key={tickDeg}
                  className="absolute bottom-0.5 -translate-x-1/2 flex flex-col items-center leading-none"
                  style={{ left: `${pct}%` }}
                >
                  <span
                    className={`text-[7px] sm:text-[8px] tabular-nums mb-0.5 ${
                      isMajor ? 'text-white font-black' : 'text-white/55 font-medium'
                    }`}
                  >
                    {label}
                  </span>
                  <div className={`w-px ${isMajor ? 'h-1.5 bg-white/85' : 'h-1 bg-white/40'}`} />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Vertically stacked [TORRE TÁCTICA] subtitle & HUD alert banners */}
      {!noSignalFlash &&
        ((Boolean(towerSubtitle) && radioEnabled) ||
          baseAlert ||
          (enemyMissileAlert && !isImpactObserver) ||
          (divertedNotice && !isImpactObserver) ||
          (aaRadarAlert !== 'idle' && !isImpactObserver) ||
          isBaseJammed ||
          (damageLevel > 0.35 && !isImpactObserver)) && (
          <div
            className={`fixed left-2 right-2 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-30 pointer-events-none flex flex-col items-center gap-1.5 ${
              obsPodActive ? 'top-[6.25rem]' : isImpactObserver ? 'top-24' : 'top-[4.35rem] sm:top-[4.65rem]'
            }`}
          >
            {towerSubtitle && radioEnabled && (
              <div className="flex items-center space-x-2 px-3 py-1 rounded-lg bg-slate-950/75 border border-sky-400/55 text-sky-100 text-[10px] sm:text-xs font-semibold tracking-wide text-center max-w-xl shadow-lg">
                <Radio className="w-3.5 h-3.5 text-sky-400 shrink-0 animate-pulse" />
                <span>
                  <strong className="text-sky-300 font-black mr-1.5">[TORRE TÁCTICA]:</strong>
                  {towerSubtitle}
                </span>
              </div>
            )}

            {enemyMissileAlert && !isImpactObserver && (
              <div className="flex items-center space-x-2 px-3 py-1 rounded-lg bg-red-900/95 border-2 border-amber-300 text-amber-100 text-[10px] sm:text-xs font-black tracking-wider text-center animate-pulse max-w-full shadow-lg">
                <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0" />
                <span>¡MISIL ENEMIGO EN APROXIMACIÓN! — PULSA BENGALAS</span>
              </div>
            )}

            {divertedNotice && !isImpactObserver && (
              <div className="flex items-center space-x-2 px-3 py-1 rounded-lg bg-emerald-950/90 border border-emerald-400 text-emerald-200 text-[10px] sm:text-xs font-black tracking-wider text-center max-w-full">
                <Sparkles className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                <span>BENGALAS / CHAFF DESPLEGADAS · MISIL DESVIADO</span>
              </div>
            )}

            {baseAlert && (
              <div className="flex items-center space-x-2 px-3 py-1 rounded-lg bg-red-950/90 border border-red-400/90 text-red-100 text-[10px] sm:text-xs font-black tracking-wider text-center animate-pulse max-w-full">
                <ShieldAlert className="w-3.5 h-3.5 text-red-300 shrink-0" />
                <span>
                  {baseThreatDist !== null && baseThreatDist <= 1
                    ? '¡ENEMIGO DENTRO DE LA BASE! RUMBO AL HANGAR'
                    : `¡ESCAPE INMINENTE! ENEMIGO A ${baseThreatDist !== null ? `${Math.round(baseThreatDist)}M` : '<50M'} DE SU BASE`}
                </span>
              </div>
            )}

            {aaRadarAlert !== 'idle' && !isImpactObserver && (
              <div
                className={`flex items-center space-x-2 px-3 py-1 rounded-lg border text-[10px] sm:text-xs font-black tracking-wider text-center max-w-full ${
                  aaRadarAlert === 'firing'
                    ? 'bg-red-900/95 border-red-400 text-red-50 animate-pulse'
                    : 'bg-red-950/90 border-orange-400 text-orange-100'
                }`}
              >
                <ShieldAlert className="w-3.5 h-3.5 text-orange-300 shrink-0" />
                <span>¡ALERTA RADAR AA - BAJA ALTITUD!</span>
                <span className="hidden sm:inline text-[9px] text-amber-200 border-l border-white/25 pl-2">
                  {aaRadarAlert === 'firing' ? 'FUEGO C-RAM · DESCIENDE <12M' : 'FIJACIÓN · DESCIENDE <12M'}
                </span>
              </div>
            )}

            {damageLevel > 0.35 && !isImpactObserver && (
              <div className="px-2.5 py-0.5 rounded bg-red-950/85 border border-red-400/75 text-red-200 text-[9px] sm:text-[10px] font-black tracking-widest text-center">
                {damageLevel > 0.65
                  ? `DAÑO CRÍTICO EN MOTOR Y ROTORES · ESTABILIDAD REDUCIDA (${integrityPct}%)`
                  : `FUSELAJE DAÑADO · PÉRDIDA DE POTENCIA (${integrityPct}%)`}
              </div>
            )}

            {isBaseJammed && (
              <div className="px-2.5 py-0.5 rounded bg-amber-950/90 border border-amber-400/80 text-amber-200 text-[9px] sm:text-[10px] font-black tracking-widest text-center max-w-full">
                JAMMING BASE · DESTRUYE ANTENA COMMS ({signalQuality}% LQ)
              </div>
            )}
          </div>
        )}

      {/* Target Markers: thin diamond in flight HUD, OR full dynamic 3D Bounding Tracking Brackets in OBS Pod */}
      {!isImpactObserver && (() => {
        const visibleMarkers = targetMarkers.filter((m) => m.visible);
        let labelMarkerId: string | null = visibleMarkers.find((m) => m.locked)?.id ?? null;
        if (!labelMarkerId && visibleMarkers.length > 0) {
          let bestDist = Infinity;
          for (const m of visibleMarkers) {
            const centerDist = Math.hypot(m.x - 50, m.y - 50);
            if (centerDist < bestDist) {
              bestDist = centerDist;
              labelMarkerId = m.id;
            }
          }
        }
        return visibleMarkers.map((marker) => {
          const isLocked = marker.locked;
          const showDistance = marker.id === labelMarkerId || obsPodActive;

          if (obsPodActive) {
            const wPct = marker.boxW ?? 6.5;
            const hPct = marker.boxH ?? 6.5;
            const bracketColor = isLocked
              ? marker.apsActive
                ? 'border-sky-400 shadow-[0_0_10px_rgba(56,189,248,0.85)]'
                : 'border-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.8)]'
              : marker.apsActive
                ? 'border-sky-300/80'
                : 'border-white/55';
            return (
              <div
                key={marker.id}
                className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none"
                style={{
                  left: `${marker.x}%`,
                  top: `${marker.y}%`,
                  width: `${wPct}%`,
                  height: `${hPct}%`,
                  minWidth: '32px',
                  minHeight: '32px',
                }}
              >
                {/* Full green/cyan Target Lock frame + bold corner brackets on closest-to-center locked vehicle */}
                {isLocked && (
                  <div
                    className={`absolute inset-0 border ${
                      marker.apsActive
                        ? 'border-sky-400/75 bg-sky-400/10'
                        : 'border-emerald-400/70 bg-emerald-400/10'
                    }`}
                  />
                )}
                <span className={`absolute top-0 left-0 w-3 h-3 border-t-2 border-l-2 ${bracketColor}`} />
                <span className={`absolute top-0 right-0 w-3 h-3 border-t-2 border-r-2 ${bracketColor}`} />
                <span className={`absolute bottom-0 left-0 w-3 h-3 border-b-2 border-l-2 ${bracketColor}`} />
                <span className={`absolute bottom-0 right-0 w-3 h-3 border-b-2 border-r-2 ${bracketColor}`} />

                {(isLocked || marker.apsActive || marker.smokeActive) && (
                  <div
                    className={`absolute -top-4 left-1/2 -translate-x-1/2 whitespace-nowrap px-1.5 py-px border text-[8px] font-black tracking-wider leading-none ${
                      marker.apsActive
                        ? 'bg-sky-950/95 border-sky-400 text-sky-200'
                        : marker.smokeActive
                          ? 'bg-amber-950/90 border-amber-300 text-amber-200'
                          : 'bg-emerald-950/90 border-emerald-400 text-emerald-300'
                    }`}
                  >
                    {isLocked ? `LOCK · ${marker.label ?? 'TGT'}` : marker.apsActive ? 'APS ACTIVO' : 'HUMO'}
                    {isLocked && marker.smokeActive ? ' · HUMO' : ''}
                  </div>
                )}
                {showDistance && (
                  <div
                    className={`absolute -bottom-3.5 left-1/2 -translate-x-1/2 whitespace-nowrap text-[8px] font-bold tabular-nums leading-none ${
                      marker.apsActive ? 'text-sky-300' : isLocked ? 'text-emerald-300' : 'text-white/75'
                    }`}
                  >
                    {Math.round(marker.distance)}M{isLocked && marker.speedKmh !== undefined ? ` · ${marker.speedKmh}K` : ''}
                  </div>
                )}
              </div>
            );
          }

          return (
            <div
              key={marker.id}
              className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center pointer-events-none"
              style={{ left: `${marker.x}%`, top: `${marker.y}%` }}
            >
              <div
                className={`rotate-45 ${
                  marker.apsActive
                    ? isLocked
                      ? 'w-4 h-4 border-2 border-sky-300 lock-diamond-blink'
                      : 'w-3 h-3 border-2 border-sky-400/90'
                    : isLocked
                      ? 'w-4 h-4 border-2 border-red-400 lock-diamond-blink'
                      : 'w-2.5 h-2.5 border border-red-500/80'
                }`}
              />
              {(showDistance || marker.apsActive || marker.smokeActive) && (
                <span
                  className={`text-[9px] leading-none mt-1 tabular-nums whitespace-nowrap ${
                    marker.apsActive
                      ? 'text-sky-300 font-black'
                      : marker.smokeActive
                        ? 'text-amber-200 font-bold'
                        : isLocked
                          ? 'text-red-300/95 font-bold'
                          : 'text-white/80 font-medium'
                  }`}
                >
                  {marker.apsActive ? 'APS · ' : marker.smokeActive ? 'HUMO · ' : ''}
                  {Math.round(marker.distance)}m
                </span>
              )}
            </div>
          );
        });
      })()}

      {/* Center FPV Goggles Dynamic Artificial Horizon & Betaflight-style Telemetry Brackets */}
      {!isImpactObserver && !obsPodActive && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          {isBomber ? (
            <div className="relative w-40 h-32 flex items-center justify-center">
              <div className="w-16 h-16 rounded-full border border-dashed border-amber-300/70 flex items-center justify-center">
                <div className="w-1.5 h-1.5 rounded-full bg-amber-300/90" />
              </div>
            </div>
          ) : (
            <div className="relative w-64 sm:w-80 h-44 flex items-center justify-center">
              {/* Clipped Dynamic Artificial Horizon Ladder (rotates with roll, shifts with pitch) */}
              <div className="relative w-48 sm:w-56 h-36 overflow-hidden flex items-center justify-center">
                <div
                  className="relative w-44 h-44 flex items-center justify-center"
                  style={{
                    transform: `rotate(${(-rollDeg).toFixed(1)}deg) translateY(${Math.max(-42, Math.min(42, pitchDeg * 1.15)).toFixed(1)}px)`,
                  }}
                >
                  {/* +15 deg upper pitch rung */}
                  <div className="absolute top-[52px] w-24 flex items-center justify-between text-[8px] font-bold text-white/65 tabular-nums">
                    <span className="w-6 border-t border-dashed border-white/60 pt-0.5">+15</span>
                    <span className="w-6 border-t border-dashed border-white/60 pt-0.5 text-right">+15</span>
                  </div>

                  {/* 0 deg Main Horizon Reference Line with wing carets */}
                  <div className="absolute top-1/2 -translate-y-1/2 w-36 flex items-center justify-between">
                    <div className="flex items-center">
                      <div className="w-10 h-px bg-white/80" />
                      <div className="w-px h-1.5 bg-white/80" />
                    </div>
                    <div className="flex items-center">
                      <div className="w-px h-1.5 bg-white/80" />
                      <div className="w-10 h-px bg-white/80" />
                    </div>
                  </div>

                  {/* -15 deg lower pitch rung */}
                  <div className="absolute bottom-[52px] w-24 flex items-center justify-between text-[8px] font-bold text-amber-200/65 tabular-nums">
                    <span className="w-6 border-b border-dashed border-amber-200/60 pb-0.5">-15</span>
                    <span className="w-6 border-b border-dashed border-amber-200/60 pb-0.5 text-right">-15</span>
                  </div>
                </div>
              </div>

              {/* Left FPV Goggles OSD Cluster: Cell Voltage, Current Draw & Flight Timer */}
              {cameraMode === 'fpv' && (
                <div className="absolute -left-5 sm:-left-10 top-1/2 -translate-y-1/2 flex flex-col items-start gap-0.5 text-[9px] sm:text-[10px] font-bold tabular-nums leading-tight">
                  <span
                    className={
                      cellVoltage < 3.45
                        ? 'text-red-400 animate-pulse'
                        : cellVoltage < 3.65 || highLoadSag
                          ? 'text-amber-300'
                          : 'text-white/90'
                    }
                  >
                    {cellCount}S {cellVoltageText}
                  </span>
                  <span className="text-sky-200/90">{currentAmps.toFixed(1)}A</span>
                  <span className="text-white/80">T {flightTimerText}</span>
                </div>
              )}

              {/* Right FPV Goggles OSD Cluster: Altitude, Ground Speed, Pitch & Low-Alt/Jam Warning */}
              {cameraMode === 'fpv' && (
                <div className="absolute -right-5 sm:-right-10 top-1/2 -translate-y-1/2 flex flex-col items-end gap-0.5 text-[9px] sm:text-[10px] font-bold tabular-nums leading-tight">
                  <span className={altitude < 6 ? 'text-amber-300 animate-pulse' : 'text-white/90'}>
                    {Math.max(0, altitude).toFixed(1)}M
                  </span>
                  <span className="text-emerald-300/95">{Math.round(speed * 3.6)}KM/H</span>
                  <span className="text-white/75">{Math.round(pitchDeg)}°</span>
                </div>
              )}
            </div>
          )}

          {/* Bottom-center FPV static alert tag when flying low or near EW jammer */}
          {cameraMode === 'fpv' && droneType !== 'recon' && (altitude < lowAltStaticThreshold || isBaseJammed) && !noSignalFlash && (
            <div className="absolute bottom-[5.4rem] px-2 py-0.5 bg-black/65 border border-amber-400/60 text-amber-300 text-[9px] font-black tracking-[0.18em]">
              {isBaseJammed ? 'INTERFERENCIA EW · ESTÁTICA ANALÓGICA' : 'BAJA ALTITUD · FRESNEL STATIC'}
            </div>
          )}

          <div className="absolute flex items-center justify-center">
            <Crosshair
              className={`w-7 h-7 ${
                isBomber
                  ? 'text-amber-300/85'
                  : isDiving || hasLockedTarget
                    ? 'text-red-400/95'
                    : 'text-white/85'
              }`}
            />
          </div>
        </div>
      )}

      {/* OBS EO/FLIR Stabilized Ventral Pod Reticle + Optical Zoom Selector (1X / 4X / 8X) + Laser Telemetry */}
      {obsPodActive && (
        <>
          {/* Top Pod Bar: Stabilized Sensor Status + Zoom Cycle & 1X / 4X / 8X Selector */}
          <div className="fixed top-[4.15rem] sm:top-[4.4rem] left-1/2 -translate-x-1/2 z-30 flex items-center gap-1.5 bg-black/75 border border-emerald-400/50 rounded-lg px-2 py-1 pointer-events-auto">
            <button
              onClick={() => onSelectObsZoom(obsZoom === 1 ? 4 : obsZoom === 4 ? 8 : 1)}
              className="px-1.5 py-0.5 rounded border border-emerald-400/60 bg-emerald-950/80 hover:bg-emerald-900 text-[9px] sm:text-[10px] font-black tracking-wider text-emerald-300 cursor-pointer"
              title="Cambiar Zoom (1x / 4x / 8x · Tecla Z)"
            >
              ZOOM {obsZoom}X
            </button>
            <div className="flex items-center gap-1">
              {([1, 4, 8] as ObsZoom[]).map((z) => (
                <button
                  key={z}
                  onClick={() => onSelectObsZoom(z)}
                  className={`px-2 py-0.5 rounded border text-[9px] sm:text-[10px] font-black tabular-nums cursor-pointer transition-colors ${
                    obsZoom === z
                      ? 'bg-emerald-400 text-black border-emerald-200'
                      : 'bg-zinc-900/90 text-emerald-200 border-emerald-400/40 hover:bg-zinc-800'
                  }`}
                  title={`Zoom óptico ${z}x (Tecla Z / Rueda)`}
                >
                  {z}X
                </button>
              ))}
            </div>
            <span className="text-[9px] sm:text-[10px] tabular-nums text-zinc-300 border-l border-white/20 pl-1.5">
              EL {obsGimbalEl}°
            </span>
          </div>

          {/* Center Laser Rangefinder Reticle & Outer Field-of-View Crop Frame */}
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div
              className="relative flex items-center justify-center transition-all duration-150"
              style={{
                width: obsZoom === 8 ? '182px' : obsZoom === 4 ? '216px' : '260px',
                height: obsZoom === 8 ? '128px' : obsZoom === 4 ? '152px' : '178px',
              }}
            >
              {/* 4 FOV corner brackets */}
              <span className="absolute top-0 left-0 w-4 h-4 border-t-2 border-l-2 border-white/75" />
              <span className="absolute top-0 right-0 w-4 h-4 border-t-2 border-r-2 border-white/75" />
              <span className="absolute bottom-0 left-0 w-4 h-4 border-b-2 border-l-2 border-white/75" />
              <span className="absolute bottom-0 right-0 w-4 h-4 border-b-2 border-r-2 border-white/75" />

              {/* Center MIL-dot laser cross */}
              <div className="relative w-24 h-24 flex items-center justify-center">
                <div className="absolute left-0 w-8 h-px bg-white/85" />
                <div className="absolute right-0 w-8 h-px bg-white/85" />
                <div className="absolute top-0 h-8 w-px bg-white/85" />
                <div className="absolute bottom-0 h-8 w-px bg-white/85" />
                {/* Stadiametric range hash ticks */}
                <div className="absolute top-5 w-2 h-px bg-white/65" />
                <div className="absolute bottom-5 w-2 h-px bg-white/65" />
                <div className="absolute left-5 h-2 w-px bg-white/65" />
                <div className="absolute right-5 h-2 w-px bg-white/65" />
                {/* Central laser designator box */}
                <div
                  className={`w-3.5 h-3.5 border ${
                    hasLockedTarget ? 'border-emerald-400 bg-emerald-400/25' : 'border-white/85'
                  }`}
                />
                <div className={`w-1 h-1 rounded-full ${hasLockedTarget ? 'bg-emerald-300' : 'bg-white'}`} />
              </div>

              {/* Laser Rangefinder & Coordinates directly under reticle */}
              <div className="absolute -bottom-8 left-1/2 -translate-x-1/2 flex items-center gap-2 whitespace-nowrap bg-black/70 border border-white/25 px-2 py-0.5 rounded text-[9px] sm:text-[10px] tabular-nums">
                <span className={hasLockedTarget ? 'text-emerald-300 font-black' : 'text-sky-200 font-bold'}>
                  LRF {obsLaserRange !== null ? `${obsLaserRange}M` : '---'}
                </span>
                <span className="text-white/75 border-l border-white/20 pl-1.5">{obsGridCoord}</span>
                {hasLockedTarget && (
                  <span className="text-emerald-300 font-black border-l border-white/20 pl-1.5">TARGET LOCK</span>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Post-Impact Wreck Observer Mode Banner */}
      {isImpactObserver && !noSignalFlash && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 bg-black/80 border border-sky-400/80 text-sky-200 px-4 py-1.5 rounded-lg flex items-center space-x-2">
          <Eye className="w-4 h-4 text-sky-300" />
          <span className="font-bold text-[11px] tracking-wider">
            OBSERVADOR — {observerTimer.toFixed(1)}s
          </span>
        </div>
      )}

      {/* Bottom Center Action Dock strictly bounded between joysticks */}
      <div className="fixed bottom-2.5 left-[116px] right-[116px] sm:left-[130px] sm:right-[130px] flex items-center justify-center pointer-events-none z-30">
        <div className="flex items-center justify-start sm:justify-center gap-1 sm:gap-1.5 bg-black/65 border border-white/20 px-1.5 py-1.5 rounded-2xl pointer-events-auto max-w-full overflow-x-auto no-scrollbar">
          <button
            onClick={onTriggerHover}
            className={`flex flex-col lg:flex-row items-center justify-center gap-0.5 lg:gap-1 px-2 sm:px-2.5 py-1.5 rounded-xl border text-[9px] sm:text-[10px] font-bold min-w-[42px] sm:min-w-[50px] cursor-pointer ${
              hoverActive
                ? 'bg-emerald-500 text-black border-emerald-200'
                : 'bg-zinc-900/90 text-emerald-300 border-emerald-400/50 hover:bg-zinc-800'
            }`}
            title="Estacionario (HOVER)"
          >
            <Anchor className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span>HOVER</span>
          </button>

          <button
            onClick={onToggleCameraMode}
            className={`flex flex-col lg:flex-row items-center justify-center gap-0.5 lg:gap-1 px-2 sm:px-2.5 py-1.5 rounded-xl border text-[9px] sm:text-[10px] font-bold min-w-[42px] sm:min-w-[50px] cursor-pointer ${
              cameraMode === 'chase'
                ? 'bg-orange-600 text-white border-orange-300'
                : 'bg-zinc-900/90 text-orange-200 border-orange-400/50 hover:bg-zinc-800'
            }`}
            title="Alternar cámara FPV / 3ª Persona"
          >
            <Video className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span>{cameraMode === 'chase' ? '3ª P' : 'FPV'}</span>
          </button>

          <button
            onClick={onToggleObserver}
            className={`flex flex-col lg:flex-row items-center justify-center gap-0.5 lg:gap-1 px-2 sm:px-2.5 py-1.5 rounded-xl border text-[9px] sm:text-[10px] font-bold min-w-[42px] sm:min-w-[50px] cursor-pointer ${
              isObserving
                ? 'bg-sky-500 text-black border-sky-200'
                : 'bg-zinc-900/90 text-sky-200 border-sky-400/50 hover:bg-zinc-800'
            }`}
            title="Vista Observador"
          >
            <Eye className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span>OBS</span>
          </button>

          {!isImpactObserver && (
            <button
              onPointerDown={(e) => {
                e.stopPropagation();
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  // ignore
                }
                onStrikeStart();
              }}
              onPointerUp={(e) => {
                e.stopPropagation();
                onStrikeEnd();
              }}
              onPointerCancel={(e) => {
                e.stopPropagation();
                onStrikeEnd();
              }}
              onLostPointerCapture={() => {
                onStrikeEnd();
              }}
              className={`flex flex-col lg:flex-row items-center justify-center gap-0.5 lg:gap-1.5 px-3 sm:px-4 py-1.5 rounded-xl font-black text-[9px] sm:text-[11px] tracking-wider border-2 min-w-[56px] sm:min-w-[74px] touch-none cursor-pointer ${
                isBomber
                  ? bombsLeft > 0
                    ? 'bg-amber-500 hover:bg-amber-400 text-black border-amber-200'
                    : 'bg-zinc-800 text-zinc-400 border-zinc-600'
                  : isReaper
                    ? bombsLeft > 0
                      ? hasLockedTarget
                        ? 'bg-red-600 hover:bg-red-500 text-white border-amber-300'
                        : 'bg-sky-600 hover:bg-sky-500 text-white border-sky-200'
                      : 'bg-zinc-800 text-zinc-400 border-zinc-600'
                    : isDiving
                      ? 'bg-red-500 text-white border-yellow-300 scale-95'
                      : hasLockedTarget
                        ? 'bg-red-600 text-white border-red-200'
                        : 'bg-red-700/95 hover:bg-red-600 text-white border-red-300'
              }`}
              title={
                isBomber
                  ? 'Soltar granada antitanque'
                  : isReaper
                    ? 'Lanzar misil aire-tierra guiado'
                    : 'Mantén para picada asistida / pulsa cerca para detonar'
              }
            >
              {isBomber ? <Bomb className="w-4 h-4 shrink-0" /> : <Crosshair className="w-4 h-4 shrink-0" />}
              <span>
                {isBomber
                  ? `DROP ${bombsLeft}`
                  : isReaper
                    ? bombsLeft > 0
                      ? `MISIL ${bombsLeft}`
                      : 'RECARGA'
                    : isDiving
                      ? 'DIVE'
                      : 'STRIKE'}
              </span>
            </button>
          )}

          {!isImpactObserver && (
            <button
              onClick={onDeployFlares}
              disabled={flareCount <= 0}
              className={`flex flex-col lg:flex-row items-center justify-center gap-0.5 lg:gap-1 px-2 sm:px-2.5 py-1.5 rounded-xl border text-[9px] sm:text-[10px] font-black min-w-[46px] sm:min-w-[66px] cursor-pointer transition-colors ${
                flareCount <= 0
                  ? 'bg-zinc-900/80 text-zinc-500 border-zinc-700 cursor-not-allowed'
                  : enemyMissileAlert
                    ? 'bg-amber-400 text-black border-white animate-pulse shadow-[0_0_12px_rgba(251,191,36,0.8)]'
                    : 'bg-amber-950/85 hover:bg-amber-900 text-amber-200 border-amber-400/65'
              }`}
              title="Desplegar Bengalas / Chaff para desviar misiles enemigos (Tecla X / F)"
            >
              <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
              <span className="whitespace-nowrap">
                <span className="hidden md:inline">BENGALAS </span>
                <span className="md:hidden">CHAFF </span>
                {flareCount}
              </span>
            </button>
          )}

          <button
            onClick={onLevelDrone}
            className="flex flex-col lg:flex-row items-center justify-center gap-0.5 lg:gap-1 px-2 sm:px-2.5 py-1.5 rounded-xl border text-[9px] sm:text-[10px] font-bold min-w-[42px] sm:min-w-[50px] bg-zinc-900/90 text-white border-white/35 hover:bg-zinc-800 cursor-pointer"
            title="Nivelar horizonte del dron"
          >
            <AlignCenter className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span>NIVEL</span>
          </button>

          <button
            onClick={onToggleThermal}
            className={`flex flex-col lg:flex-row items-center justify-center gap-0.5 lg:gap-1 px-2 sm:px-2.5 py-1.5 rounded-xl border text-[9px] sm:text-[10px] font-bold min-w-[38px] sm:min-w-[46px] cursor-pointer ${
              thermalMode
                ? 'bg-amber-400 text-black border-amber-200'
                : 'bg-zinc-900/90 text-amber-200 border-amber-400/45 hover:bg-zinc-800'
            }`}
            title="Cámara Térmica"
          >
            <Flame className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span>IR</span>
          </button>
        </div>
      </div>
    </div>
  );
};
