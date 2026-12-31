import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import {
  GameState,
  CameraMode,
  WeatherMode,
  ObsZoom,
  ThermalPolarity,
  DroneType,
  DRONE_SPECS,
  Target,
  TargetMarker,
  Soldier,
  GameStats,
  PlayerProgress,
  UpgradeKey,
  WarheadType,
  WARHEAD_SPECS,
} from './types';
import { HUD } from './components/HUD';
import { Controls } from './components/Controls';
import { MainMenu } from './components/MainMenu';
import { GameOverModal } from './components/GameOverModal';
import { HangarModal, HangarTab } from './components/HangarModal';
import { soundManager } from './utils/audio';
import {
  CREDITS_PER_APC,
  CREDITS_PER_TANK,
  applyWaveUnlocks,
  getAgilityMultiplier,
  getAntennaJamFactor,
  getBatteryDrainMultiplier,
  getBlastRadiusMeters,
  getInfantrySplashBonus,
  getKamikazeSplashRadius,
  getUpgradeCost,
  getUpgradedMaxSpeedKmh,
  loadProgress,
  saveProgress,
} from './utils/progression';
import { createProceduralTextures, ProceduralTextureSet } from './game/textures';
import {
  groundHeightAt,
  buildTankModel,
  buildAPCModel,
  buildSoldier,
  buildInstancedTrees,
  buildBattlefieldDetails,
  buildMilitaryBase,
  BASE_GATE_Z,
  BASE_CENTER_Z,
  BASE_ALERT_DIST,
  BaseBonusAsset,
  BaseAATurretRig,
  buildFPVDrone,
  buildBomberHexDrone,
  buildReconDrone,
  buildReaperUCAV,
  buildReaperMissile,
  buildFallingGrenade,
  DroneBuildResult,
  ReaperDroneBuildResult,
} from './game/models';
import { applyTwoHandedRiflePose, loadAndUpgradeSoldiersGLB, setSoldierAction } from './game/soldierLoader';

// Pre-allocated scratch math helpers (zero GC inside animation loop)
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _vecC = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _right = new THREE.Vector3();
const _projVec = new THREE.Vector3();
const _ray = new THREE.Ray();
const _hitPoint = new THREE.Vector3();
const _upAxis = new THREE.Vector3(0, 1, 0);
const _expBox = new THREE.Box3();
const _aaQuat = new THREE.Quaternion();
const _aaBeamDir = new THREE.Vector3();
const _cornerVec = new THREE.Vector3();
const _tankFwd = new THREE.Vector3();
const _hitRel = new THREE.Vector3();
const _inNorm = new THREE.Vector3();
const _hatchPos = new THREE.Vector3();
const _turretWorldQuat = new THREE.Quaternion();
const _bounceNormal = new THREE.Vector3();

// Military LWIR/FLIR Thermal Post-Processing Shader (White-Hot / Black-Hot + unsharp contours + sensor micro-noise)
const FLIRThermalShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uInvert: { value: 0 },
    uResolution: { value: new THREE.Vector2(1280, 720) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uInvert;
    uniform vec2 uResolution;
    varying vec2 vUv;

    float luma(vec3 c) {
      return dot(c, vec3(0.2126, 0.7152, 0.0722));
    }

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 texel = 1.15 / max(uResolution, vec2(1.0));
      float c  = luma(texture2D(tDiffuse, vUv).rgb);
      float n1 = luma(texture2D(tDiffuse, vUv + vec2( texel.x, 0.0)).rgb);
      float n2 = luma(texture2D(tDiffuse, vUv + vec2(-texel.x, 0.0)).rgb);
      float n3 = luma(texture2D(tDiffuse, vUv + vec2(0.0,  texel.y)).rgb);
      float n4 = luma(texture2D(tDiffuse, vUv + vec2(0.0, -texel.y)).rgb);

      float avgN = (n1 + n2 + n3 + n4) * 0.25;
      float detail = clamp((c - avgN) * 1.55, -0.14, 0.22);

      // Map cold terrain cleanly into deep dark charcoal while pushing engines/enemies/explosions to pure incandescent white
      float coldTone = pow(clamp(c * 0.85, 0.0, 1.0), 1.48) * 0.24;
      float hotSignature = smoothstep(0.24, 0.86, c) * 0.88;
      float thermal = clamp(coldTone + hotSignature + detail, 0.0, 1.0);

      // Subtle FLIR micro-bolometer noise & horizontal FPN lines
      float grain = (hash12(floor(vUv * uResolution * 0.65) + fract(uTime * 17.3)) - 0.5) * 0.04;
      float scan = sin(vUv.y * uResolution.y * 1.1) * 0.01;
      thermal = clamp(thermal + grain + scan, 0.0, 1.0);

      // Pure black-and-white monochrome FLIR image (White-Hot default, Black-Hot when inverted)
      if (uInvert > 0.5) {
        thermal = 1.0 - thermal;
      }
      gl_FragColor = vec4(vec3(thermal), 1.0);
    }
  `,
};

function smoothTurn(cur: number, targetYaw: number, rate: number, stepDt: number) {
  const diff = ((targetYaw - cur + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
  return cur + diff * Math.min(1, rate * stepDt);
}

interface SmokeParticle {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  startScale: number;
  growRate: number;
  startOpacity: number;
}

interface DebrisParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  age: number;
  maxAge: number;
}

interface OriginalMatState {
  color: THREE.Color;
  emissive: THREE.Color;
  emissiveIntensity: number;
  roughness: number;
  metalness: number;
}

interface FallingBomb {
  mesh: THREE.Group;
  vel: THREE.Vector3;
  age: number;
}

interface GuidedMissile {
  mesh: THREE.Group;
  vel: THREE.Vector3;
  targetTank: Target | null;
  targetPos: THREE.Vector3;
  age: number;
  smokeAccum: number;
}

interface TracerBolt {
  mesh: THREE.Object3D;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  isHeavy: boolean;
  whizzed?: boolean;
}

interface FlareDecoy {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  smokeAccum: number;
}

interface EnemySamMissile {
  mesh: THREE.Group;
  vel: THREE.Vector3;
  age: number;
  smokeAccum: number;
  diverted: boolean;
  decoyTargetPos: THREE.Vector3 | null;
}

const TOTAL_TARGETS = 5;
const getWaveSpeedKmh = (wave: number) => Math.min(68, 25 + (wave - 1) * 8);
const getWaveSpeedMs = (wave: number) => getWaveSpeedKmh(wave) / 3.6;

export default function App() {
  const containerRef = useRef<HTMLDivElement>(null);

  const [progress, setProgress] = useState<PlayerProgress>(() => loadProgress());
  const [hangarOpen, setHangarOpen] = useState(false);
  const [hangarTab, setHangarTab] = useState<HangarTab>('drones');

  const [gameState, setGameState] = useState<GameState>('menu');
  const [isPortraitRotated, setIsPortraitRotated] = useState(() =>
    typeof window !== 'undefined' ? window.innerHeight > window.innerWidth : false,
  );
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [radioEnabled, setRadioEnabled] = useState(true);
  const [towerSubtitle, setTowerSubtitle] = useState<string | null>(null);
  const [thermalMode, setThermalMode] = useState(false);
  const [thermalPolarity, setThermalPolarity] = useState<ThermalPolarity>('whot');
  const [weatherMode, setWeatherMode] = useState<WeatherMode>('day');
  const [cameraMode, setCameraMode] = useState<CameraMode>('fpv');
  const [droneType, setDroneType] = useState<DroneType>(() => {
    const p = loadProgress();
    return p.unlockedDrones[p.selectedDrone] ? p.selectedDrone : 'kamikaze';
  });
  const [bombsLeft, setBombsLeft] = useState(3);
  const [hoverActive, setHoverActive] = useState(false);
  const [wave, setWave] = useState(1);
  const [isObserving, setIsObserving] = useState(false);
  const [obsZoom, setObsZoom] = useState<ObsZoom>(1);
  const [obsLaserRange, setObsLaserRange] = useState<number | null>(null);
  const [obsGimbalAz, setObsGimbalAz] = useState(0);
  const [obsGimbalEl, setObsGimbalEl] = useState(-24);
  const [obsGridCoord, setObsGridCoord] = useState("48°14'N 37°42'E");
  const [hasGpuComposer, setHasGpuComposer] = useState(true);
  const [isDiving, setIsDiving] = useState(false);
  const [lockedTargetId, setLockedTargetId] = useState<string | null>(null);
  const [noSignalFlash, setNoSignalFlash] = useState(false);
  const [lastHitLabel, setLastHitLabel] = useState<string | null>(null);
  const [observerTimer, setObserverTimer] = useState(3.0);

  // Telemetry state (throttled ~16Hz to avoid React re-render overhead)
  const [speed, setSpeed] = useState(0);
  const [altitude, setAltitude] = useState(35);
  const [pitchDeg, setPitchDeg] = useState(0);
  const [rollDeg, setRollDeg] = useState(0);
  const [headingDeg, setHeadingDeg] = useState(0);
  const [motorLoad, setMotorLoad] = useState(0);
  const [currentAmps, setCurrentAmps] = useState(0);
  const [flightTimeSec, setFlightTimeSec] = useState(0);
  const [battery, setBattery] = useState(1.0);
  const [rssi, setRssi] = useState(0.98);
  const [targetsRemaining, setTargetsRemaining] = useState(TOTAL_TARGETS);
  const [score, setScore] = useState(0);
  const [baseIntegrity, setBaseIntegrity] = useState(100);
  const [baseAlert, setBaseAlert] = useState(false);
  const [baseThreatDist, setBaseThreatDist] = useState<number | null>(null);
  const [baseJamLevel, setBaseJamLevel] = useState(0);
  const [jammerDisabled, setJammerDisabled] = useState(false);
  const [aaRadarAlert, setAaRadarAlert] = useState<'idle' | 'tracking' | 'firing'>('idle');
  const [droneIntegrity, setDroneIntegrity] = useState(1.0);
  const [damageHitFlash, setDamageHitFlash] = useState(false);
  const [flareCount, setFlareCount] = useState(4);
  const [enemyMissileAlert, setEnemyMissileAlert] = useState(false);
  const [divertedNotice, setDivertedNotice] = useState(false);
  const [targetMarkers, setTargetMarkers] = useState<TargetMarker[]>([]);
  const [stats, setStats] = useState<GameStats>(() => {
    const p = loadProgress();
    return {
      score: 0,
      targetsDestroyed: 0,
      totalTargets: TOTAL_TARGETS,
      dronesUsed: 1,
      accuracy: 100,
      wave: 1,
      enemySpeedKmh: 25,
      waveBonus: 500,
      waveCredits: 0,
      isNewRecord: false,
      highScore: p.highScore,
      maxWave: p.maxWave,
    };
  });

  // Mutable simulation refs (never re-create renderer on state change)
  const progressRef = useRef<PlayerProgress>(progress);
  const hangarOpenRef = useRef(false);
  const scoreRef = useRef(0);
  const waveCreditsRef = useRef(0);
  const baseIntegrityRef = useRef(100);
  const baseAlertRef = useRef(false);
  const baseThreatDistRef = useRef<number | null>(null);
  const baseBreachedIdsRef = useRef<Set<string>>(new Set());
  const runStartHighScoreRef = useRef(progress.highScore);
  const gameStateRef = useRef<GameState>('menu');
  const soundEnabledRef = useRef(true);
  const lowBatteryWarnedRef = useRef(false);
  const reaperGreetPendingRef = useRef(false);
  const thermalModeRef = useRef(false);
  const thermalPolarityRef = useRef<ThermalPolarity>('whot');
  const weatherModeRef = useRef<WeatherMode>('day');
  const cameraModeRef = useRef<CameraMode>('fpv');
  const droneTypeRef = useRef<DroneType>(droneType);
  const bombsLeftRef = useRef(3);
  const bomberResupplyRef = useRef(0);
  const hoverActiveRef = useRef(false);
  const waveRef = useRef(1);
  const isObservingRef = useRef(false);
  const obsZoomRef = useRef<ObsZoom>(1);
  const obsGimbalYawRef = useRef(0);
  const obsGimbalPitchRef = useRef(-0.42);
  const obsManualSlewRef = useRef(0);
  const obsDragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });
  const isDivingRef = useRef(false);
  const lockedTargetIdRef = useRef<string | null>(null);
  const prevLockedTargetIdRef = useRef<string | null>(null);

  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const observerCameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const texturesRef = useRef<ProceduralTextureSet | null>(null);
  const droneRigsRef = useRef<Record<DroneType, DroneBuildResult | null>>({
    kamikaze: null,
    bomber: null,
    recon: null,
    reaper: null,
  });
  const reaperRigRef = useRef<ReaperDroneBuildResult | null>(null);
  const reaperGearDeployRef = useRef(0);
  const bomberBombMeshesRef = useRef<THREE.Object3D[]>([]);
  const reaperMissileMeshesRef = useRef<THREE.Object3D[]>([]);
  const bombRingMeshRef = useRef<THREE.Mesh | null>(null);
  const fallingBombsRef = useRef<FallingBomb[]>([]);
  const guidedMissilesRef = useRef<GuidedMissile[]>([]);
  const resetWingTrailsRef = useRef<() => void>(() => {});
  const groundMeshRef = useRef<THREE.Mesh | null>(null);
  const roadMeshRef = useRef<THREE.Mesh | null>(null);
  const matBackupRef = useRef<Map<THREE.Material, OriginalMatState>>(new Map());
  const skyBgRef = useRef<THREE.Texture | null>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);
  const sunLightRef = useRef<THREE.DirectionalLight | null>(null);
  const rimLightRef = useRef<THREE.DirectionalLight | null>(null);
  const nightSkyGroupRef = useRef<THREE.Group | null>(null);
  const rainLinesRef = useRef<THREE.LineSegments | null>(null);
  const rainPositionsRef = useRef<Float32Array | null>(null);
  const dustMatRef = useRef<THREE.PointsMaterial | null>(null);
  const nearDustMatRef = useRef<THREE.PointsMaterial | null>(null);
  const syncAtmosphereRef = useRef<() => void>(() => {});
  const flashLightRef = useRef<THREE.PointLight | null>(null);
  const bloomPassRef = useRef<UnrealBloomPass | null>(null);
  const flirPassRef = useRef<ShaderPass | null>(null);
  const envMapsRef = useRef<{
    day: THREE.WebGLRenderTarget;
    night: THREE.WebGLRenderTarget;
    storm: THREE.WebGLRenderTarget;
  } | null>(null);
  const missilePlumeGeoRef = useRef<THREE.ConeGeometry | null>(null);
  const missilePlumeCoreGeoRef = useRef<THREE.ConeGeometry | null>(null);
  const missilePlumeMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const missilePlumeCoreMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const blastRingsRef = useRef<{ mesh: THREE.Mesh; age: number; maxAge: number; maxScale: number }[]>([]);
  const blastRingGeoRef = useRef<THREE.RingGeometry | null>(null);

  // Flight state
  const dronePos = useRef(new THREE.Vector3(0, 35, 195));
  const prevDronePos = useRef(new THREE.Vector3(0, 35, 195));
  const droneVel = useRef(new THREE.Vector3(0, 0, -14));
  const droneRot = useRef({ pitch: -0.14, yaw: 0, roll: 0 });
  const leftStickRef = useRef({ throttle: 0, yaw: 0 });
  const rightStickRef = useRef({ pitch: 0, roll: 0 });
  const keysRef = useRef<Set<string>>(new Set());

  const batteryRef = useRef(1.0);
  const droneIntegrityRef = useRef(1.0);
  const damageWarnedRef = useRef(false);
  const damageSmokeAccumRef = useRef(0);
  const flareCountRef = useRef(4);
  const flareReloadTimerRef = useRef(0);
  const flaresRef = useRef<FlareDecoy[]>([]);
  const flareGeoRef = useRef<THREE.SphereGeometry | null>(null);
  const flareMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const enemyMissilesRef = useRef<EnemySamMissile[]>([]);
  const samFireCooldownRef = useRef(6.0);
  const samAlertSoundTimerRef = useRef(0);
  const enemyMissileAlertRef = useRef(false);
  const hitJamTimerRef = useRef(0);
  const tracersRef = useRef<TracerBolt[]>([]);
  const tracerGeoRef = useRef<THREE.BoxGeometry | null>(null);
  const tracerAaTrailGeoRef = useRef<THREE.BoxGeometry | null>(null);
  const tracerYellowMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const tracerRedMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const tracerAaCoreMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const tracerAaYellowMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const tracerAaTrailMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const cameraShakeRef = useRef(0);
  const observerFocusRef = useRef(new THREE.Vector3(0, 2.5, 0));
  const observerAngleRef = useRef(0.6);
  const observerCountdownRef = useRef(0);
  const slowMoTimerRef = useRef(0);
  const lastStrikeAtRef = useRef(0);
  const flightTimeRef = useRef(0);
  const autoReturnAfterObserveRef = useRef(false);
  const uiSyncTimerRef = useRef(0);
  const smokeEmitAccumRef = useRef(0);
  const fpvLagRef = useRef({ pitch: 0, roll: 0, dip: 0 });
  const chaseCamPosRef = useRef(new THREE.Vector3(0, 36, 198));

  const targetsRef = useRef<Target[]>([]);
  const baseAssetsRef = useRef<BaseBonusAsset[]>([]);
  const hangarTargetsRef = useRef<Array<{ id: string; doorX: number; insideX: number; z: number }>>([]);
  const baseDefenseCooldownRef = useRef(1.2);
  const jammerDestroyedRef = useRef(false);
  const aaRigRef = useRef<BaseAATurretRig | null>(null);
  const aaDestroyedRef = useRef(false);
  const aaLockTimerRef = useRef(0);
  const aaLockSourceRef = useRef<'none' | 'altitude' | 'beam'>('none');
  const aaFireCooldownRef = useRef(0);
  const aaFlashTimersRef = useRef<[number, number]>([0, 0]);
  const aaGatlingSpinRef = useRef(0);
  const aaSmokeAccumRef = useRef(0);
  const aaRoundIdxRef = useRef(0);
  const aaRwrTimerRef = useRef(0);
  const aaRadarAlertRef = useRef<'idle' | 'tracking' | 'firing'>('idle');
  const soldiersRef = useRef<Soldier[]>([]);
  const smokeParticlesRef = useRef<SmokeParticle[]>([]);
  const debrisParticlesRef = useRef<DebrisParticle[]>([]);
  const debrisGeoRef = useRef<THREE.BoxGeometry | null>(null);
  const debrisMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const sparkMatRef = useRef<THREE.MeshBasicMaterial | null>(null);
  const cratersRef = useRef<THREE.Mesh[]>([]);
  const craterGeoRef = useRef<THREE.PlaneGeometry | null>(null);
  const craterMatRef = useRef<THREE.MeshBasicMaterial | null>(null);

  // Keep refs synced with React state
  useEffect(() => {
    gameStateRef.current = gameState;
  }, [gameState]);
  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
    soundManager.enabled = soundEnabled;
    if (!soundEnabled) {
      soundManager.stopAll();
    } else if (gameStateRef.current === 'flying' && !hangarOpenRef.current) {
      soundManager.startEngineSound(droneTypeRef.current === 'reaper');
    }
  }, [soundEnabled]);
  useEffect(() => {
    soundManager.setRadioEnabled(radioEnabled);
  }, [radioEnabled]);
  useEffect(() => {
    soundManager.onSubtitleChange = setTowerSubtitle;
    return () => {
      soundManager.onSubtitleChange = null;
    };
  }, []);
  useEffect(() => {
    thermalModeRef.current = thermalMode;
  }, [thermalMode]);
  useEffect(() => {
    thermalPolarityRef.current = thermalPolarity;
  }, [thermalPolarity]);
  useEffect(() => {
    weatherModeRef.current = weatherMode;
  }, [weatherMode]);
  useEffect(() => {
    cameraModeRef.current = cameraMode;
  }, [cameraMode]);
  useEffect(() => {
    hoverActiveRef.current = hoverActive;
  }, [hoverActive]);
  useEffect(() => {
    waveRef.current = wave;
  }, [wave]);
  useEffect(() => {
    isObservingRef.current = isObserving;
  }, [isObserving]);
  useEffect(() => {
    obsZoomRef.current = obsZoom;
  }, [obsZoom]);
  useEffect(() => {
    hangarOpenRef.current = hangarOpen;
  }, [hangarOpen]);

  const updateProgress = useCallback((updater: (prev: PlayerProgress) => PlayerProgress) => {
    const next = applyWaveUnlocks(updater(progressRef.current));
    progressRef.current = next;
    saveProgress(next);
    setProgress(next);
    return next;
  }, []);

  // Spawn helpers using current targets
  const aimDroneAtNearestTarget = useCallback((waveOverride?: number) => {
    const activeWave = waveOverride ?? waveRef.current;
    const approachDist = 195 + Math.min(100, (activeWave - 1) * 25);
    const alive = targetsRef.current.filter((t) => !t.destroyed && !t.breached);
    const refTarget = alive[0];
    const isReaper = droneTypeRef.current === 'reaper';
    if (refTarget) {
      const tx = refTarget.position.x;
      const tz = refTarget.position.z;
      const spawnX = tx;
      const spawnZ = tz + approachDist;
      const minAgl = isReaper ? 55 : 35;
      const spawnY = Math.max(groundHeightAt(spawnX, spawnZ) + minAgl, minAgl);
      dronePos.current.set(spawnX, spawnY, spawnZ);
      prevDronePos.current.copy(dronePos.current);
      const dx = tx - spawnX;
      const dz = tz - spawnZ;
      const distXZ = Math.hypot(dx, dz) || 1;
      const dy = (refTarget.position.y + 2.8) - spawnY;
      const cruiseSpd = isReaper ? 31 : 14;
      droneRot.current.yaw = Math.atan2(-dx, -dz);
      droneRot.current.pitch = isReaper ? -0.04 : Math.max(-0.5, Math.min(0.25, Math.atan2(dy, distXZ)));
      droneRot.current.roll = 0;
      droneVel.current.set((dx / distXZ) * cruiseSpd, 0, (dz / distXZ) * cruiseSpd);
    } else {
      const spawnY = isReaper ? 55 : 35;
      const cruiseSpd = isReaper ? 31 : 14;
      dronePos.current.set(0, spawnY, approachDist);
      prevDronePos.current.copy(dronePos.current);
      droneRot.current = { pitch: isReaper ? -0.04 : -0.14, yaw: 0, roll: 0 };
      droneVel.current.set(0, 0, -cruiseSpd);
    }
    resetWingTrailsRef.current();
    leftStickRef.current = { throttle: 0, yaw: 0 };
    rightStickRef.current = { pitch: 0, roll: 0 };
    batteryRef.current = 1.0;
    lowBatteryWarnedRef.current = false;
    setBattery(1.0);
    droneIntegrityRef.current = 1.0;
    damageWarnedRef.current = false;
    damageSmokeAccumRef.current = 0;
    setDroneIntegrity(1.0);
    setDamageHitFlash(false);
    enemyMissileAlertRef.current = false;
    setEnemyMissileAlert(false);
    samFireCooldownRef.current = 5.5;
    hoverActiveRef.current = false;
    setHoverActive(false);
    isDivingRef.current = false;
    setIsDiving(false);
    lockedTargetIdRef.current = null;
    prevLockedTargetIdRef.current = null;
    setLockedTargetId(null);
  }, []);

  const resetConvoyAndSoldiers = useCallback((waveOverride?: number) => {
    const activeWave = waveOverride ?? waveRef.current;
    const waveSpeed = getWaveSpeedMs(activeWave);
    // Wave 1-2: staggered road column; Wave 3+: tight armored chevron/wedge spearhead
    const isWedge = activeWave >= 3;
    const zPositions = isWedge ? [0, -46, -46, -112, -112] : [0, -68, -138, -210, -282];
    const xSlots = isWedge ? [0, -6.2, 6.2, -5.0, 5.0] : [-2.8, 2.8, -2.8, 2.8, -2.8];
    baseBreachedIdsRef.current.clear();
    baseDefenseCooldownRef.current = 1.2;
    jammerDestroyedRef.current = false;
    setJammerDisabled(false);
    setBaseJamLevel(0);
    aaDestroyedRef.current = false;
    aaLockTimerRef.current = 0;
    aaLockSourceRef.current = 'none';
    aaFireCooldownRef.current = 0;
    aaFlashTimersRef.current = [0, 0];
    aaGatlingSpinRef.current = 0;
    aaSmokeAccumRef.current = 0;
    aaRoundIdxRef.current = 0;
    aaRwrTimerRef.current = 0;
    aaRadarAlertRef.current = 'idle';
    setAaRadarAlert('idle');
    soundManager.updateCRAMFire(false, 999);
    if (sceneRef.current && cratersRef.current.length > 0) {
      cratersRef.current.forEach((cr) => sceneRef.current?.remove(cr));
      cratersRef.current = [];
    }
    if (aaRigRef.current) {
      const rig = aaRigRef.current;
      const isNightNow = weatherModeRef.current === 'night';
      rig.spotLight.visible = true;
      rig.spotLight.color.setHex(0xfff2c2);
      rig.spotLight.intensity = isNightNow ? 86 : 28;
      rig.beamCone.visible = true;
      const beamMat = rig.beamCone.material as THREE.MeshBasicMaterial;
      beamMat.color.setHex(0xfff2c2);
      beamMat.opacity = isNightNow ? 0.14 : 0.08;
      (rig.lensMesh.material as THREE.MeshBasicMaterial).color.setHex(0xfff2c2);
      rig.gatlingSpinGroup.rotation.z = 0;
      rig.muzzleFlashes.forEach((f) => {
        f.visible = false;
      });
      rig.yawGroup.rotation.y = 0;
      rig.pitchGroup.rotation.x = 0.36;
    }
    baseAssetsRef.current.forEach((asset) => {
      asset.destroyed = false;
      asset.burnTime = 0;
      asset.mesh.rotation.copy(asset.origRot);
      asset.mesh.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const m = child as THREE.Mesh;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          mats.forEach((mat) => {
            const backup = matBackupRef.current.get(mat);
            if (backup && mat instanceof THREE.MeshStandardMaterial) {
              mat.color.copy(backup.color);
              mat.emissive.copy(backup.emissive);
              mat.emissiveIntensity = backup.emissiveIntensity;
              mat.roughness = backup.roughness;
              mat.metalness = backup.metalness;
            }
          });
        }
      });
    });
    targetsRef.current.forEach((t, idx) => {
      t.destroyed = false;
      t.breached = false;
      t.escaping = false;
      t.escapeTargetX = undefined;
      t.escapeTargetZ = undefined;
      t.health = t.type === 'tank' ? 2 : 1;
      t.maxHealth = t.type === 'tank' ? 2 : 1;
      t.burnTime = 0;
      t.cookOffActive = false;
      t.cookOffTimer = 0;
      t.cookOffPopped = false;
      t.cookOffSmokeAccum = 0;
      t.cookOffHissStage = 0;
      t.turretFlying = false;
      t.turretBounced = false;
      t.turretVel = undefined;
      t.turretRotVel = undefined;
      if (t.turret) {
        if (t.turret.parent !== t.mesh) {
          t.mesh.add(t.turret);
        }
        if (t.turretOrigPos) t.turret.position.copy(t.turretOrigPos);
        if (t.turretOrigRot) t.turret.rotation.copy(t.turretOrigRot);
      }
      const hasAPS = t.type === 'tank' && ((activeWave >= 2 && idx === 0) || (activeWave >= 3 && idx === 2));
      t.hasAPS = hasAPS;
      t.apsMaxCharges = hasAPS ? 1 : 0;
      t.apsCharges = hasAPS ? 1 : 0;
      if (t.apsGroup) t.apsGroup.visible = hasAPS;
      if (t.apsBeaconMat) t.apsBeaconMat.color.setHex(hasAPS ? 0x38bdf8 : 0x22262c);
      t.formationSlotX = xSlots[idx] ?? (idx % 2 === 0 ? -2.8 : 2.8);
      t.formationEvadeDir = idx % 2 === 0 ? 1 : -1;
      t.smokeScreenTimer = 0;
      t.smokeCooldown = 0;
      t.smokeEmitAccum = 0;
      t.lockExposureSec = 0;
      t.speed = waveSpeed;
      t.position.x = t.formationSlotX;
      t.position.z = zPositions[idx] ?? -idx * 70;
      t.position.y = groundHeightAt(t.position.x, t.position.z);
      t.mesh.visible = true;
      t.mesh.rotation.set(0, 0, 0);
      t.mesh.position.set(t.position.x, t.position.y, t.position.z);
      // Restore original colors
      t.mesh.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const m = child as THREE.Mesh;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          mats.forEach((mat) => {
            const backup = matBackupRef.current.get(mat);
            if (backup && mat instanceof THREE.MeshStandardMaterial) {
              mat.color.copy(backup.color);
              mat.emissive.copy(backup.emissive);
              mat.emissiveIntensity = backup.emissiveIntensity;
              mat.roughness = backup.roughness;
              mat.metalness = backup.metalness;
            }
          });
        }
      });
    });

    soldiersRef.current.forEach((s) => {
      s.dead = false;
      s.deathVel = undefined;
      s.deathRotVel = undefined;
      s.deathAge = 0;
      s.inCover = false;
      s.coverBlend = 0;
      s.muzzleFlash.visible = false;
      s.muzzleFlashTimer = 0;
      s.fireCooldown = 0.8 + Math.random() * 2.2;
      s.burstLeft = 0;
      s.mesh.position.copy(s.homePos);
      s.mesh.rotation.set(0, 0, 0);
      s.bodyGroup.position.set(0, 0, 0);
      s.bodyGroup.rotation.set(0, 0, 0);
      if (s.isGltf) setSoldierAction(s, 'walk', 0.12, 1.0);
    });

    if (sceneRef.current && tracersRef.current.length > 0) {
      tracersRef.current.forEach((tr) => sceneRef.current?.remove(tr.mesh));
      tracersRef.current = [];
    }
    if (sceneRef.current && flaresRef.current.length > 0) {
      flaresRef.current.forEach((fl) => sceneRef.current?.remove(fl.mesh));
      flaresRef.current = [];
    }
    if (sceneRef.current && enemyMissilesRef.current.length > 0) {
      enemyMissilesRef.current.forEach((ms) => sceneRef.current?.remove(ms.mesh));
      enemyMissilesRef.current = [];
    }
    hitJamTimerRef.current = 0;
    flareCountRef.current = 4;
    flareReloadTimerRef.current = 0;
    setFlareCount(4);
    samFireCooldownRef.current = 6.0;
    enemyMissileAlertRef.current = false;
    setEnemyMissileAlert(false);

    if (sceneRef.current && fallingBombsRef.current.length > 0) {
      fallingBombsRef.current.forEach((b) => sceneRef.current?.remove(b.mesh));
      fallingBombsRef.current = [];
    }
    if (sceneRef.current && guidedMissilesRef.current.length > 0) {
      guidedMissilesRef.current.forEach((m) => sceneRef.current?.remove(m.mesh));
      guidedMissilesRef.current = [];
    }
    resetWingTrailsRef.current();
    const ammoCap = droneTypeRef.current === 'reaper' ? 4 : 3;
    bombsLeftRef.current = ammoCap;
    bomberResupplyRef.current = 0;
    setBombsLeft(ammoCap);
    bomberBombMeshesRef.current.forEach((m) => {
      m.visible = true;
    });
    reaperMissileMeshesRef.current.forEach((m) => {
      m.visible = true;
    });
    syncAtmosphereRef.current();
  }, []);

  const spawnSmokePuff = useCallback(
    (
      pos: THREE.Vector3,
      isFire: boolean,
      scale: number,
      life: number,
      opacity: number,
      vy: number,
      spread = 2.0,
      tintColor?: number,
    ) => {
      const scene = sceneRef.current;
      const tex = texturesRef.current;
      if (!scene || !tex) return;
      if (smokeParticlesRef.current.length > 380) return;

      const puffColor = isFire
        ? new THREE.Color(
            thermalModeRef.current ? 0xffffff : (tintColor ?? 0xffb347),
          ).multiplyScalar(thermalModeRef.current ? 1.65 : 1.95)
        : new THREE.Color(thermalModeRef.current ? 0xe2e2e2 : (tintColor ?? 0x1e1d1c));
      const mat = new THREE.SpriteMaterial({
        map: isFire ? tex.fireSprite : tex.smokeSprite,
        color: puffColor,
        transparent: true,
        opacity,
        depthWrite: false,
        toneMapped: !isFire,
        blending: isFire ? THREE.AdditiveBlending : THREE.NormalBlending,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.position.set(
        pos.x + (Math.random() - 0.5) * spread,
        pos.y + Math.random() * 0.8,
        pos.z + (Math.random() - 0.5) * spread,
      );
      sprite.scale.set(scale, scale, 1);
      scene.add(sprite);

      smokeParticlesRef.current.push({
        sprite,
        vel: new THREE.Vector3((Math.random() - 0.5) * spread * 1.4, vy, (Math.random() - 0.5) * spread * 1.4),
        age: 0,
        maxAge: life,
        startScale: scale,
        growRate: isFire ? scale * 1.2 : scale * 2.1,
        startOpacity: opacity,
      });
    },
    [],
  );

  const spawnExplosion = useCallback(
    (pos: THREE.Vector3, directHit: boolean) => {
      const scene = sceneRef.current;
      if (!scene || !debrisGeoRef.current || !debrisMatRef.current || !sparkMatRef.current) return;

      // Intense dynamic point light burst illuminating nearby ground, tanks & ruins
      if (flashLightRef.current) {
        flashLightRef.current.position.set(pos.x, pos.y + 4.5, pos.z);
        flashLightRef.current.color.setHex(thermalModeRef.current ? 0xffffff : 0xffaa3b);
        const nightBoost = !thermalModeRef.current && weatherModeRef.current === 'night' ? 1.55 : 1.0;
        flashLightRef.current.intensity = (directHit ? 145 : 70) * nightBoost;
      }

      // Distance-attenuated explosion shockwave camera shake
      const activeCam =
        isObservingRef.current || gameStateRef.current === 'observing'
          ? observerCameraRef.current
          : cameraRef.current;
      if (activeCam) {
        const camDist = pos.distanceTo(activeCam.position);
        if (camDist < 420) {
          const shockImpulse = (directHit ? 28 : 14) / Math.max(12, camDist);
          cameraShakeRef.current = Math.max(
            cameraShakeRef.current,
            THREE.MathUtils.clamp(shockImpulse, 0.05, 1.38),
          );
        }
      }

      // Expanding fiery ground shockwave ring + secondary atmospheric pressure wave
      if (blastRingGeoRef.current) {
        const ringMat = new THREE.MeshBasicMaterial({
          color: thermalModeRef.current ? 0xffffff : 0xffcf7a,
          transparent: true,
          opacity: directHit ? 0.88 : 0.62,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const ring = new THREE.Mesh(blastRingGeoRef.current, ringMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(pos.x, groundHeightAt(pos.x, pos.z) + 0.35, pos.z);
        scene.add(ring);
        blastRingsRef.current.push({
          mesh: ring,
          age: 0,
          maxAge: directHit ? 0.62 : 0.42,
          maxScale: directHit ? 22 : 11,
        });

        const pressureMat = new THREE.MeshBasicMaterial({
          color: thermalModeRef.current ? 0xffffff : 0xf4f8ff,
          transparent: true,
          opacity: directHit ? 0.42 : 0.28,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const pressureRing = new THREE.Mesh(blastRingGeoRef.current, pressureMat);
        pressureRing.rotation.x = -Math.PI / 2;
        pressureRing.position.set(pos.x, Math.max(pos.y, groundHeightAt(pos.x, pos.z) + 0.85), pos.z);
        scene.add(pressureRing);
        blastRingsRef.current.push({
          mesh: pressureRing,
          age: 0,
          maxAge: directHit ? 0.86 : 0.56,
          maxScale: directHit ? 38 : 19,
        });
      }

      // Stamp persistent dark scorched blast crater onto the ground (FIFO capped for mobile FPS)
      if (craterGeoRef.current && craterMatRef.current) {
        if (cratersRef.current.length >= 28) {
          const oldest = cratersRef.current.shift();
          if (oldest) scene.remove(oldest);
        }
        const crater = new THREE.Mesh(craterGeoRef.current, craterMatRef.current);
        const size = directHit ? 9.5 + Math.random() * 3.5 : 5.4 + Math.random() * 2.2;
        crater.scale.set(size, size, 1);
        crater.rotation.z = Math.random() * Math.PI * 2;
        crater.position.set(pos.x, groundHeightAt(pos.x, pos.z) + 0.08, pos.z);
        scene.add(crater);
        cratersRef.current.push(crater);
      }

      // Blinding white-hot inner fireball core
      for (let i = 0; i < (directHit ? 4 : 2); i++) {
        spawnSmokePuff(
          pos,
          true,
          directHit ? 5.5 + Math.random() * 4.5 : 3.2 + Math.random() * 2.2,
          0.32 + Math.random() * 0.2,
          1.0,
          3.5 + Math.random() * 4.5,
          1.4,
          0xfff6d8,
        );
      }

      // Layered orange fireball puffs
      for (let i = 0; i < (directHit ? 12 : 6); i++) {
        spawnSmokePuff(
          pos,
          true,
          directHit ? 6.5 + Math.random() * 6.5 : 3.8 + Math.random() * 3.2,
          0.65 + Math.random() * 0.5,
          0.95,
          5.5 + Math.random() * 9.5,
          3.2,
        );
      }

      // Tall dense oily black smoke column rising into the sky
      for (let i = 0; i < (directHit ? 30 : 12); i++) {
        spawnSmokePuff(
          pos,
          false,
          directHit ? 5.6 + Math.random() * 5.4 : 3.4 + Math.random() * 2.8,
          3.6 + Math.random() * 3.0,
          0.9,
          8.5 + Math.random() * 8.0,
          4.2,
          0x141312,
        );
      }

      // Flying metal debris & glowing sparks with gravity arcs
      const pieceCount = directHit ? 34 : 14;
      for (let i = 0; i < pieceCount; i++) {
        const isSpark = i % 2 === 0;
        const m = new THREE.Mesh(debrisGeoRef.current, isSpark ? sparkMatRef.current : debrisMatRef.current);
        m.position.copy(pos).y += 1.6;
        const s = isSpark ? 0.35 + Math.random() * 0.45 : 0.75 + Math.random() * 1.2;
        m.scale.set(s, s * (isSpark ? 0.38 : 0.65), s);
        scene.add(m);
        const speed = 11 + Math.random() * (directHit ? 28 : 14);
        const theta = Math.random() * Math.PI * 2;
        debrisParticlesRef.current.push({
          mesh: m,
          vel: new THREE.Vector3(Math.cos(theta) * speed, 13 + Math.random() * (directHit ? 22 : 13), Math.sin(theta) * speed),
          rotVel: new THREE.Vector3(Math.random() * 12, Math.random() * 12, Math.random() * 12),
          age: 0,
          maxAge: isSpark ? 1.0 + Math.random() * 0.65 : 2.5 + Math.random() * 1.3,
        });
      }
    },
    [spawnSmokePuff],
  );

  const blackenObject = useCallback((obj: THREE.Object3D) => {
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        if (m.material instanceof THREE.MeshStandardMaterial) {
          m.material.color.setHex(0x161412);
          m.material.roughness = 0.98;
          m.material.metalness = 0.12;
        }
      }
    });
  }, []);

  const blackenVehicle = useCallback(
    (target: Target) => {
      blackenObject(target.mesh);
    },
    [blackenObject],
  );

  const spawnRicochetSparks = useCallback(
    (pos: THREE.Vector3, outNormal: THREE.Vector3) => {
      const scene = sceneRef.current;
      if (!scene || !debrisGeoRef.current || !sparkMatRef.current) return;
      spawnSmokePuff(pos, true, 2.2, 0.25, 0.96, 2.4, 0.9, 0xfff0aa);
      spawnSmokePuff(pos, false, 2.4, 1.35, 0.52, 2.8, 1.2, 0xc7c2b8);
      const baseDir = outNormal.clone();
      if (baseDir.lengthSq() < 0.01) baseDir.set(0, 0.65, 0.75);
      baseDir.normalize();
      for (let i = 0; i < 20; i++) {
        const sp = new THREE.Mesh(debrisGeoRef.current, sparkMatRef.current);
        sp.position.copy(pos);
        const sc = 0.24 + Math.random() * 0.3;
        sp.scale.set(sc * 0.55, sc * 0.4, sc * 1.9);
        scene.add(sp);
        const vel = baseDir
          .clone()
          .multiplyScalar(18 + Math.random() * 24)
          .add(new THREE.Vector3((Math.random() - 0.5) * 18, 6 + Math.random() * 14, (Math.random() - 0.5) * 18));
        debrisParticlesRef.current.push({
          mesh: sp,
          vel,
          rotVel: new THREE.Vector3(Math.random() * 16, Math.random() * 16, Math.random() * 16),
          age: 0,
          maxAge: 0.45 + Math.random() * 0.45,
        });
      }
    },
    [spawnSmokePuff],
  );

  const startTankCookOff = useCallback(
    (target: Target) => {
      target.destroyed = true;
      target.burnTime = 0.01;
      target.health = 0;
      blackenVehicle(target);
      if (target.type === 'tank') {
        target.cookOffActive = true;
        target.cookOffTimer = 0;
        target.cookOffPopped = false;
        target.cookOffSmokeAccum = 0;
        target.cookOffHissStage = 1;
        target.turretFlying = false;
        target.turretBounced = false;
        if (soundEnabledRef.current) {
          const dist = Math.hypot(
            target.position.x - dronePos.current.x,
            target.position.z - dronePos.current.z,
          );
          soundManager.playCookOffHiss(dist);
        }
      }
    },
    [blackenVehicle],
  );

  const evaluateDirectionalArmorHit = useCallback(
    (
      target: Target,
      hitPos: THREE.Vector3,
      incomingVel: THREE.Vector3 | null,
      warheadType: WarheadType,
      isSplash: boolean,
      isBomb: boolean,
    ): {
      destroyed: boolean;
      ricochet: boolean;
      armorCracked: boolean;
      critical: boolean;
      bonusPts: number;
      label: string;
      radioLine?: string;
      bounceNormal: THREE.Vector3;
    } => {
      _tankFwd.set(0, 0, -1).applyAxisAngle(_upAxis, target.mesh.rotation.y).normalize();
      _hitRel.set(hitPos.x - target.position.x, 0, hitPos.z - target.position.z);
      if (_hitRel.lengthSq() > 0.04) {
        _hitRel.normalize();
      } else {
        _hitRel.copy(_tankFwd);
      }

      const frontDot = _hitRel.dot(_tankFwd);
      let hasVel = false;
      let inFwdDot = 0;
      if (incomingVel && incomingVel.lengthSq() > 0.25) {
        _inNorm.copy(incomingVel).normalize();
        hasVel = true;
        inFwdDot = _inNorm.x * _tankFwd.x + _inNorm.z * _tankFwd.z;
      }

      _bounceNormal.copy(_tankFwd).multiplyScalar(frontDot >= 0 ? 1 : -1).add(new THREE.Vector3(0, 0.55, 0)).normalize();

      // Light APCs are penetrated immediately from any angle
      if (target.type !== 'tank') {
        return {
          destroyed: true,
          ricochet: false,
          armorCracked: false,
          critical: false,
          bonusPts: 0,
          label: 'APC DESTRUIDO',
          bounceNormal: _bounceNormal.clone(),
        };
      }

      const isTopAttack = isBomb || hitPos.y > target.position.y + 2.38 || (hasVel && _inNorm.y < -0.5);
      const isRearAttack = !isTopAttack && (frontDot < -0.32 || (hasVel && inFwdDot > 0.55 && frontDot < 0.15));
      const isFrontAttack = !isTopAttack && !isRearAttack && (frontDot > 0.34 || (hasVel && inFwdDot < -0.52 && frontDot > -0.1));

      // Top-Attack & Rear engine deck hits ALWAYS cause immediate critical destruction
      if (isTopAttack) {
        return {
          destroyed: true,
          ricochet: false,
          armorCracked: false,
          critical: true,
          bonusPts: 120,
          label: 'CRÍTICO · TOP-ATTACK',
          radioLine: 'Impacto superior crítico. Blindaje penetrado.',
          bounceNormal: _bounceNormal.clone(),
        };
      }
      if (isRearAttack) {
        return {
          destroyed: true,
          ricochet: false,
          armorCracked: false,
          critical: true,
          bonusPts: 100,
          label: 'CRÍTICO · MOTOR TRASERO',
          radioLine: 'Impacto trasero crítico en motor.',
          bounceNormal: _bounceNormal.clone(),
        };
      }

      // Splash damage on intact tanks chips front/ERA armor instead of free one-shot
      if (isSplash && target.health >= 2) {
        const horizDist = Math.hypot(hitPos.x - target.position.x, hitPos.z - target.position.z);
        if (horizDist > 3.6 && warheadType !== 'thermobaric') {
          target.health = 1;
          return {
            destroyed: false,
            ricochet: false,
            armorCracked: true,
            critical: false,
            bonusPts: 0,
            label: 'BLINDAJE DAÑADO 1/2',
            bounceNormal: _bounceNormal.clone(),
          };
        }
      }

      // Frontal armor check on intact tank: can ricochet or require a second missile/drone
      if (isFrontAttack && target.health >= 2) {
        const ricochetChance = isSplash ? 0.5 : warheadType === 'heat' ? 0.22 : 0.45;
        if (Math.random() < ricochetChance) {
          return {
            destroyed: false,
            ricochet: true,
            armorCracked: false,
            critical: false,
            bonusPts: 0,
            label: '¡REBOTE FRONTAL! ATACA ARRIBA O ATRÁS',
            radioLine: 'Rebote frontal. Blindaje intacto, ataque por arriba o por detrás.',
            bounceNormal: _tankFwd.clone().add(new THREE.Vector3(0, 0.55, 0)).normalize(),
          };
        }
        target.health = 1;
        return {
          destroyed: false,
          ricochet: false,
          armorCracked: true,
          critical: false,
          bonusPts: 0,
          label: 'IMPACTO FRONTAL · 1/2 BLINDAJE',
          radioLine: 'Blindaje frontal debilitado. Se requiere segundo impacto.',
          bounceNormal: _tankFwd.clone().add(new THREE.Vector3(0, 0.45, 0)).normalize(),
        };
      }

      // Second frontal hit or side flank penetration destroys the tank
      return {
        destroyed: true,
        ricochet: false,
        armorCracked: false,
        critical: false,
        bonusPts: 0,
        label: isFrontAttack ? 'BLINDAJE FRONTAL ROTO' : 'FLANCO PERFORADO',
        bounceNormal: _bounceNormal.clone(),
      };
    },
    [],
  );

  const deployTacticalSmokeScreen = useCallback(
    (target: Target) => {
      if (target.destroyed || target.breached) return;
      if ((target.smokeCooldown ?? 0) > 0) return;

      target.smokeScreenTimer = 6.5;
      target.smokeCooldown = 16.0;
      target.smokeEmitAccum = 0;
      target.formationEvadeDir = Math.random() < 0.5 ? -1 : 1;

      const fwd = _tankFwd.set(0, 0, -1).applyAxisAngle(_upAxis, target.mesh.rotation.y).normalize();
      const rightX = -fwd.z;
      const rightZ = fwd.x;

      // Twin launcher bursts ahead-left and ahead-right of turret smoke dischargers
      [-1, 1].forEach((side) => {
        const canisterPos = new THREE.Vector3(
          target.position.x + fwd.x * 4.4 + rightX * side * 3.1,
          target.position.y + 1.85,
          target.position.z + fwd.z * 4.4 + rightZ * side * 3.1,
        );
        spawnSmokePuff(canisterPos, true, 1.9, 0.25, 0.92, 1.6, 0.7, 0xffefad);
        for (let k = 0; k < 5; k++) {
          const p = canisterPos.clone().add(
            new THREE.Vector3((Math.random() - 0.5) * 3.8, Math.random() * 1.6, (Math.random() - 0.5) * 3.8),
          );
          spawnSmokePuff(p, false, 6.2 + Math.random() * 2.8, 1.55 + Math.random() * 0.9, 0.86, 4.8 + Math.random() * 2.0, 2.2, 0xe8edf2);
        }
      });

      const dCam = Math.hypot(target.position.x - dronePos.current.x, target.position.z - dronePos.current.z);
      if (soundEnabledRef.current) {
        soundManager.playSmokePop(dCam);
        soundManager.speakTactical('¡Alerta! Blindado desplegó cortina de humo táctico.', {
          priority: false,
          cooldownMs: 4200,
          key: 'enemy_smoke',
        });
      }
    },
    [spawnSmokePuff],
  );

  const triggerAPSIntercept = useCallback(
    (target: Target, interceptPos: THREE.Vector3) => {
      target.apsCharges = Math.max(0, (target.apsCharges ?? 0) - 1);
      if (target.apsBeaconMat && target.apsCharges <= 0) {
        target.apsBeaconMat.color.setHex(0x22262c);
      }

      const scene = sceneRef.current;
      // Glowing cyan/white hard-kill airburst & expanding ring
      spawnSmokePuff(interceptPos, true, 5.2, 0.35, 1.0, 3.6, 1.6, 0x93f5ff);
      spawnSmokePuff(interceptPos, true, 3.8, 0.25, 0.98, 2.5, 1.2, 0xffffff);
      spawnSmokePuff(interceptPos, false, 4.6, 1.4, 0.82, 3.4, 1.5, 0xdce7f2);

      if (scene && blastRingGeoRef.current) {
        const ringMat = new THREE.MeshBasicMaterial({
          color: thermalModeRef.current ? 0xffffff : 0x38bdf8,
          transparent: true,
          opacity: 0.92,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const ring = new THREE.Mesh(blastRingGeoRef.current, ringMat);
        ring.position.copy(interceptPos);
        ring.lookAt(interceptPos.x + 1, interceptPos.y + 0.5, interceptPos.z + 1);
        scene.add(ring);
        blastRingsRef.current.push({
          mesh: ring,
          age: 0,
          maxAge: 0.42,
          maxScale: 13.5,
        });
      }

      if (scene && debrisGeoRef.current && sparkMatRef.current) {
        // Interceptor bolt streak from turret roof toward interception point
        const turretPos = new THREE.Vector3(target.position.x, target.position.y + 2.95, target.position.z);
        const dir = interceptPos.clone().sub(turretPos);
        const bolt = new THREE.Mesh(debrisGeoRef.current, new THREE.MeshBasicMaterial({ color: 0x7df9ff }));
        bolt.position.copy(turretPos).lerp(interceptPos, 0.5);
        bolt.scale.set(0.32, 0.32, Math.max(2.0, dir.length() * 0.9));
        bolt.lookAt(interceptPos);
        scene.add(bolt);
        debrisParticlesRef.current.push({
          mesh: bolt,
          vel: dir.normalize().multiplyScalar(28),
          rotVel: new THREE.Vector3(0, 0, 0),
          age: 0,
          maxAge: 0.18,
        });

        for (let k = 0; k < 18; k++) {
          const sp = new THREE.Mesh(debrisGeoRef.current, sparkMatRef.current);
          sp.position.copy(interceptPos);
          const sc = 0.28 + Math.random() * 0.28;
          sp.scale.set(sc, sc * 0.4, sc * 1.4);
          scene.add(sp);
          const theta = Math.random() * Math.PI * 2;
          const spd = 14 + Math.random() * 24;
          debrisParticlesRef.current.push({
            mesh: sp,
            vel: new THREE.Vector3(Math.cos(theta) * spd, (Math.random() - 0.2) * 20, Math.sin(theta) * spd),
            rotVel: new THREE.Vector3(Math.random() * 14, Math.random() * 14, Math.random() * 14),
            age: 0,
            maxAge: 0.42 + Math.random() * 0.35,
          });
        }
      }

      cameraShakeRef.current = Math.max(cameraShakeRef.current, 0.82);
      setLastHitLabel('¡APS INTERCEPTÓ! ATACA ARRIBA O EN PICADO');
      setNoSignalFlash(true);
      window.setTimeout(() => setNoSignalFlash(false), 540);
      if (soundEnabledRef.current) {
        soundManager.playAPSIntercept();
        soundManager.speakTactical(
          '¡Defensa activa APS interceptó el impacto! Ataque desde arriba o en picado rápido.',
          { priority: true, cooldownMs: 1800, key: 'aps_intercept' },
        );
      }
    },
    [spawnSmokePuff],
  );

  const applyBaseAssetsBlast = useCallback(
    (blastPos: THREE.Vector3, radius: number, directAsset?: BaseBonusAsset | null) => {
      let count = 0;
      let pts = 0;
      let credits = 0;
      let hitFuel = false;
      let disabledJammer = false;
      let destroyedAA = false;
      let lastLabel = '';

      for (const asset of baseAssetsRef.current) {
        if (asset.destroyed) continue;
        const distToBox = asset.box.distanceToPoint(blastPos);
        const effRadius = asset.isFuel ? radius + 3.5 : asset.kind === 'hangar' ? radius + 2.5 : radius;
        if (asset !== directAsset && distToBox > effRadius) continue;

        asset.destroyed = true;
        asset.burnTime = 0.01;
        blackenObject(asset.mesh);
        count += 1;
        pts += asset.points;
        credits += asset.credits;
        lastLabel = asset.label;

        if (asset.kind === 'aa') {
          destroyedAA = true;
          aaDestroyedRef.current = true;
          aaLockTimerRef.current = 0;
          aaLockSourceRef.current = 'none';
          aaGatlingSpinRef.current = 0;
          aaRadarAlertRef.current = 'idle';
          setAaRadarAlert('idle');
          soundManager.updateCRAMFire(false, 999);
          if (aaRigRef.current) {
            const rig = aaRigRef.current;
            rig.spotLight.visible = false;
            rig.beamCone.visible = false;
            rig.muzzleFlashes.forEach((f) => {
              f.visible = false;
            });
            rig.pitchGroup.rotation.x = -0.15;
          }
          spawnExplosion(asset.position.clone().setY(asset.position.y + 1.0), true);
          spawnSmokePuff(asset.position.clone().setY(asset.position.y + 1.5), true, 14, 1.0, 0.92, 6.4, 3.8);
          cameraShakeRef.current = Math.max(cameraShakeRef.current, 2.0);
        } else if (asset.kind === 'comms') {
          jammerDestroyedRef.current = true;
          disabledJammer = true;
          setJammerDisabled(true);
          setBaseJamLevel(0);
          asset.mesh.rotation.z = 0.28;
          asset.mesh.rotation.x = 0.14;
          spawnExplosion(asset.position.clone(), true);
          cameraShakeRef.current = Math.max(cameraShakeRef.current, 1.85);
        } else if (asset.kind === 'hangar') {
          spawnExplosion(asset.position.clone(), true);
          spawnSmokePuff(asset.position.clone().setY(6.5), true, 16, 1.0, 0.92, 6.8, 5.0);
          cameraShakeRef.current = Math.max(cameraShakeRef.current, 1.9);
        } else if (asset.isFuel) {
          hitFuel = true;
          spawnExplosion(asset.position.clone().setY(asset.position.y + 1.8), true);
          spawnSmokePuff(asset.position.clone().setY(asset.position.y + 2.5), true, 16, 1.05, 0.95, 7.2, 5.2);
          cameraShakeRef.current = Math.max(cameraShakeRef.current, 1.9);
        }
      }
      return { count, pts, credits, hitFuel, disabledJammer, destroyedAA, lastLabel };
    },
    [blackenObject, spawnExplosion, spawnSmokePuff],
  );

  const applyInfantryBlast = useCallback(
    (blastPos: THREE.Vector3, radius: number, directSoldier?: Soldier | null): number => {
      const scene = sceneRef.current;
      let killed = 0;

      for (const s of soldiersRef.current) {
        if (s.dead) continue;
        const dx = s.mesh.position.x - blastPos.x;
        const dz = s.mesh.position.z - blastPos.z;
        const distXZ = Math.hypot(dx, dz);
        const isHit = s === directSoldier || distXZ <= radius;
        if (!isHit) continue;

        s.dead = true;
        s.deathAge = 0;
        s.muzzleFlash.visible = false;
        s.muzzleFlashTimer = 0;
        s.burstLeft = 0;
        // Fade/stop skeletal animation smoothly so knockback fall pose reads clearly
        if (s.mixer) {
          s.mixer.stopAllAction();
          s.currentActionName = undefined;
        }

        const dirX = distXZ > 0.1 ? dx / distXZ : (Math.random() - 0.5) * 2;
        const dirZ = distXZ > 0.1 ? dz / distXZ : (Math.random() - 0.5) * 2;
        const impulse = s === directSoldier ? 13.5 : THREE.MathUtils.clamp((1 - distXZ / Math.max(1, radius)) * 12 + 4, 4, 13);
        s.deathVel = new THREE.Vector3(dirX * impulse, 6.5 + Math.random() * 5.5, dirZ * impulse);
        s.deathRotVel = new THREE.Vector3(
          (Math.random() > 0.5 ? 1 : -1) * (4.2 + Math.random() * 2.5),
          (Math.random() - 0.5) * 3.0,
          (Math.random() - 0.5) * 4.2,
        );

        // Localized dust, dark smoke & bright sparks burst on soldier impact
        const puffPos = s.mesh.position.clone();
        puffPos.y += 1.0;
        spawnSmokePuff(puffPos, false, 3.0 + Math.random() * 1.4, 1.8, 0.7, 3.8, 1.4, 0x7a6b55);
        spawnSmokePuff(puffPos, false, 2.4 + Math.random() * 1.2, 2.2, 0.72, 4.6, 1.2, 0x1d1b19);
        spawnSmokePuff(puffPos, true, 2.2, 0.45, 0.9, 3.5, 1.0, 0xffd27a);
        if (scene && debrisGeoRef.current && sparkMatRef.current) {
          for (let k = 0; k < 7; k++) {
            const sp = new THREE.Mesh(debrisGeoRef.current, sparkMatRef.current);
            sp.position.copy(puffPos);
            const sc = 0.28 + Math.random() * 0.25;
            sp.scale.set(sc, sc * 0.4, sc);
            scene.add(sp);
            const theta = Math.random() * Math.PI * 2;
            const spd = 6 + Math.random() * 11;
            debrisParticlesRef.current.push({
              mesh: sp,
              vel: new THREE.Vector3(Math.cos(theta) * spd, 6 + Math.random() * 10, Math.sin(theta) * spd),
              rotVel: new THREE.Vector3(Math.random() * 10, Math.random() * 10, Math.random() * 10),
              age: 0,
              maxAge: 0.7 + Math.random() * 0.45,
            });
          }
        }
        killed += 1;
      }
      return killed;
    },
    [spawnSmokePuff],
  );

  const triggerImpactSequence = useCallback(
    (
      impactPos: THREE.Vector3,
      targetHit: Target | null,
      soldierHit?: Soldier | null,
      bonusAssetHit?: BaseBonusAsset | null,
      fromStrike?: boolean,
    ) => {
      if (gameStateRef.current !== 'flying') return;
      gameStateRef.current = 'observing';

      const wasStrike =
        Boolean(fromStrike) ||
        isDivingRef.current ||
        performance.now() - lastStrikeAtRef.current < 1600;

      const incomingDroneVel = droneVel.current.clone();
      isDivingRef.current = false;
      setIsDiving(false);
      droneVel.current.set(0, 0, 0);
      cameraShakeRef.current = wasStrike
        ? 2.4
        : targetHit || bonusAssetHit
          ? 1.8
          : soldierHit
            ? 1.25
            : 0.95;

      if (wasStrike) {
        slowMoTimerRef.current = 1.0;
      }

      if (soundEnabledRef.current) {
        soundManager.playExplosion();
      }
      try {
        if (navigator.vibrate) {
          navigator.vibrate(
            wasStrike || targetHit || bonusAssetHit ? [90, 30, 140] : soldierHit ? [50, 25, 65] : 50,
          );
        }
      } catch {
        // ignore
      }

      const warheadLvl = progressRef.current.upgrades.warhead;
      const warheadType = progressRef.current.selectedWarhead;
      const splashRad = getKamikazeSplashRadius(warheadLvl, warheadType);
      const infMult = getInfantrySplashBonus(warheadType);
      const infantryRadius = Math.max(11.5, splashRad + 4.5) * infMult;
      const soldiersDown = applyInfantryBlast(impactPos, infantryRadius, soldierHit);
      const soldierPts = soldiersDown * 75;
      const soldierCredits = soldiersDown * 50;
      const baseRes = applyBaseAssetsBlast(
        impactPos,
        Math.max(9.5, splashRad + 3.0) * (warheadType === 'thermobaric' ? 1.25 : 1.0),
        bonusAssetHit,
      );

      // Extra warhead visual signature (Thermobaric mega-fireball vs Fragmentation tungsten shrapnel fan)
      if (warheadType === 'thermobaric') {
        spawnSmokePuff(impactPos, true, 18, 1.15, 0.98, 8.2, 5.2, 0xff7b29);
        spawnSmokePuff(impactPos, false, 11, 4.2, 0.9, 10.2, 5.5, 0x161412);
      } else if (warheadType === 'fragmentation' && sceneRef.current && debrisGeoRef.current && sparkMatRef.current) {
        for (let k = 0; k < 20; k++) {
          const sp = new THREE.Mesh(debrisGeoRef.current, sparkMatRef.current);
          sp.position.copy(impactPos).y += 1.4;
          const sc = 0.42 + Math.random() * 0.45;
          sp.scale.set(sc, sc * 0.35, sc * 1.4);
          sceneRef.current.add(sp);
          const theta = (k / 20) * Math.PI * 2 + Math.random() * 0.25;
          const spd = 24 + Math.random() * 24;
          debrisParticlesRef.current.push({
            mesh: sp,
            vel: new THREE.Vector3(Math.cos(theta) * spd, 8 + Math.random() * 14, Math.sin(theta) * spd),
            rotVel: new THREE.Vector3(Math.random() * 14, Math.random() * 14, Math.random() * 14),
            age: 0,
            maxAge: 0.85 + Math.random() * 0.55,
          });
        }
      }

      if (targetHit) {
        // Check heavy tank APS (hard-kill intercepts shallow slow hit unless Top-Attack or fast dive/STRIKE)
        const inSpeed = incomingDroneVel.length();
        const inNormY = inSpeed > 0.5 ? incomingDroneVel.y / inSpeed : 0;
        const bypassedAPS =
          wasStrike || inSpeed >= 46 || inNormY < -0.45 || impactPos.y > targetHit.position.y + 2.45;
        const apsBlocked =
          Boolean(targetHit.hasAPS && (targetHit.apsCharges ?? 0) > 0) && !bypassedAPS;

        let directRes: ReturnType<typeof evaluateDirectionalArmorHit>;
        const destroyedList: Target[] = [];
        let critBonusPts = 0;

        if (apsBlocked) {
          const shieldPt = impactPos.clone().add(new THREE.Vector3(0, 1.1, 0));
          triggerAPSIntercept(targetHit, shieldPt);
          directRes = {
            destroyed: false,
            ricochet: true,
            armorCracked: false,
            critical: false,
            bonusPts: 0,
            label: '¡APS INTERCEPTÓ! PICA RÁPIDO O ATACA ARRIBA',
            bounceNormal: new THREE.Vector3(0, 0.7, 0.7),
          };
        } else {
          directRes = evaluateDirectionalArmorHit(
            targetHit,
            impactPos,
            incomingDroneVel,
            warheadType,
            false,
            false,
          );
          if (directRes.destroyed) {
            startTankCookOff(targetHit);
            destroyedList.push(targetHit);
            critBonusPts += directRes.bonusPts;
          } else {
            spawnRicochetSparks(impactPos, directRes.bounceNormal);
            if (soundEnabledRef.current) {
              soundManager.playRicochet();
            }
            spawnSmokePuff(impactPos, true, 4.0, 0.45, 0.92, 3.2, 1.4, 0xffd27a);
          }
        }

        // Upgraded thermobaric / shaped-charge warhead damages/destroys nearby armor in blast radius
        if (splashRad > 0) {
          for (const other of targetsRef.current) {
            if (other === targetHit || other.destroyed || other.breached) continue;
            if (Math.hypot(other.position.x - impactPos.x, other.position.z - impactPos.z) <= splashRad) {
              const sRes = evaluateDirectionalArmorHit(other, impactPos, null, warheadType, true, false);
              if (sRes.destroyed) {
                startTankCookOff(other);
                destroyedList.push(other);
                critBonusPts += sRes.bonusPts;
              } else {
                spawnRicochetSparks(
                  new THREE.Vector3(other.position.x, other.position.y + 1.9, other.position.z),
                  sRes.bounceNormal,
                );
              }
            }
          }
        }

        observerFocusRef.current.set(targetHit.position.x, targetHit.position.y + 2.4, targetHit.position.z);
        spawnExplosion(impactPos, directRes.destroyed);
        if (directRes.destroyed && warheadLvl >= 2) {
          spawnSmokePuff(impactPos, true, warheadLvl === 3 ? 16 : 11, 0.95, 0.9, 6.5, 4.5);
        }

        const hitsCount = destroyedList.length;
        const heatBonusCr = warheadType === 'heat' ? hitsCount * 35 : 0;
        const heatBonusPts = warheadType === 'heat' ? hitsCount * 60 : 0;
        const armorCrackPts = !directRes.destroyed && directRes.armorCracked ? 60 : 0;
        const earnedCredits =
          destroyedList.reduce((sum, t) => sum + (t.type === 'tank' ? CREDITS_PER_TANK : CREDITS_PER_APC), 0) +
          soldierCredits +
          baseRes.credits +
          heatBonusCr;
        const hitPoints =
          hitsCount * (250 + (waveRef.current - 1) * 50) +
          soldierPts +
          baseRes.pts +
          heatBonusPts +
          critBonusPts +
          armorCrackPts;
        const newScore = scoreRef.current + hitPoints;
        scoreRef.current = newScore;
        waveCreditsRef.current += earnedCredits;

        const updatedProg = updateProgress((p) => ({
          ...p,
          credits: p.credits + earnedCredits,
          highScore: Math.max(p.highScore, newScore),
        }));

        if (!directRes.destroyed && hitsCount === 0 && baseRes.count === 0 && soldiersDown === 0) {
          setLastHitLabel(directRes.label);
        } else {
          const armorTag = directRes.critical || !directRes.destroyed ? `${directRes.label} · ` : '';
          setLastHitLabel(
            soldiersDown > 0
              ? `${armorTag}+${hitPoints} PTS · +${earnedCredits} CR (${soldiersDown} INF)`
              : `${armorTag}+${hitPoints} PTS · +${earnedCredits} CR`,
          );
        }
        setNoSignalFlash(true);
        window.setTimeout(() => setNoSignalFlash(false), 750);

        const remaining = targetsRef.current.filter((t) => !t.destroyed && !t.breached).length;
        setTargetsRemaining(remaining);
        setScore(newScore);
        setStats((st) => ({
          ...st,
          targetsDestroyed: st.targetsDestroyed + hitsCount,
          score: newScore,
          waveCredits: waveCreditsRef.current,
          highScore: updatedProg.highScore,
          isNewRecord: newScore > runStartHighScoreRef.current,
        }));
        if (soundEnabledRef.current) {
          if (baseRes.destroyedAA) {
            soundManager.speakTactical('Defensa antiaérea neutralizada. Espacio aéreo despejado.', {
              priority: true,
              key: 'aa_down',
            });
          } else if (directRes.radioLine) {
            soundManager.speakTactical(directRes.radioLine, {
              priority: true,
              cooldownMs: 900,
              key: directRes.destroyed ? 'kill' : 'armor',
            });
          } else if (hitsCount > 0) {
            soundManager.speakTactical('Impacto confirmado. Objetivo blindado destruido.', {
              priority: true,
              cooldownMs: 900,
              key: 'kill',
            });
          }
        }
      } else {
        observerFocusRef.current.copy(bonusAssetHit ? bonusAssetHit.position.clone().setY(2.4) : impactPos);
        spawnExplosion(impactPos, baseRes.count > 0 || soldiersDown > 0);
        if (baseRes.count > 0 || soldiersDown > 0) {
          const totalPts = baseRes.pts + soldierPts;
          const totalCr = baseRes.credits + soldierCredits;
          const newScore = scoreRef.current + totalPts;
          scoreRef.current = newScore;
          waveCreditsRef.current += totalCr;
          const updatedProg = updateProgress((p) => ({
            ...p,
            credits: p.credits + totalCr,
            highScore: Math.max(p.highScore, newScore),
          }));
          const tag = baseRes.destroyedAA
            ? '¡DEFENSAS AA DESTRUIDAS! · '
            : baseRes.disabledJammer
              ? '¡JAMMER DESTRUIDO! LQ RESTAURADO · '
              : baseRes.count > 0
                ? `${baseRes.lastLabel} · `
                : '';
          setLastHitLabel(
            soldiersDown > 0
              ? `${tag}+${totalPts} PTS · +${totalCr} CR (${soldiersDown} INF)`
              : `${tag}+${totalPts} PTS · +${totalCr} CR`,
          );
          setNoSignalFlash(true);
          window.setTimeout(() => setNoSignalFlash(false), 750);
          setScore(newScore);
          setStats((st) => ({
            ...st,
            score: newScore,
            waveCredits: waveCreditsRef.current,
            highScore: updatedProg.highScore,
            isNewRecord: newScore > runStartHighScoreRef.current,
          }));
          if (baseRes.destroyedAA && soundEnabledRef.current) {
            soundManager.speakTactical('Defensa antiaérea neutralizada. Espacio aéreo despejado.', {
              priority: true,
              key: 'aa_down',
            });
          }
        }
      }

      // Massive multi-layered STRIKE detonation (giant fireball, double shockwave, flash core & towering smoke plume)
      if (wasStrike) {
        spawnExplosion(impactPos, true);
        if (flashLightRef.current) {
          flashLightRef.current.intensity = Math.max(flashLightRef.current.intensity, 225);
        }
        for (let k = 0; k < 5; k++) {
          spawnSmokePuff(impactPos, true, 9.5 + k * 2.2, 0.45 + k * 0.08, 1.0, 5.5 + k * 1.4, 2.2, 0xfff8de);
        }
        for (let k = 0; k < 10; k++) {
          spawnSmokePuff(impactPos, true, 10 + Math.random() * 7.5, 0.95 + Math.random() * 0.55, 0.98, 7.5 + Math.random() * 9.0, 4.4);
        }
        for (let k = 0; k < 16; k++) {
          spawnSmokePuff(impactPos, false, 8.2 + Math.random() * 5.5, 4.2 + Math.random() * 2.8, 0.94, 10.5 + Math.random() * 8.5, 5.2, 0x121110);
        }
        if (sceneRef.current && blastRingGeoRef.current) {
          const megaRingMat = new THREE.MeshBasicMaterial({
            color: thermalModeRef.current ? 0xffffff : 0xffdf99,
            transparent: true,
            opacity: 0.92,
            side: THREE.DoubleSide,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          });
          const megaRing = new THREE.Mesh(blastRingGeoRef.current, megaRingMat);
          megaRing.rotation.x = -Math.PI / 2;
          megaRing.position.set(impactPos.x, groundHeightAt(impactPos.x, impactPos.z) + 0.55, impactPos.z);
          sceneRef.current.add(megaRing);
          blastRingsRef.current.push({
            mesh: megaRing,
            age: 0,
            maxAge: 1.05,
            maxScale: 48,
          });
        }
      }

      // Switch to aerial observer camera for 3.0 seconds watching the burning wreck
      observerAngleRef.current = 0.55;
      observerCountdownRef.current = wasStrike ? 3.4 : 3.0;
      autoReturnAfterObserveRef.current = true;
      setObserverTimer(wasStrike ? 3.4 : 3.0);
      setIsObserving(true);
      setGameState('observing');
    },
    [
      applyBaseAssetsBlast,
      applyInfantryBlast,
      evaluateDirectionalArmorHit,
      spawnExplosion,
      spawnRicochetSparks,
      spawnSmokePuff,
      startTankCookOff,
      triggerAPSIntercept,
      updateProgress,
    ],
  );

  // Triggered when pressing red STRIKE / DROP button
  const handleStrikeStart = useCallback(() => {
    if (gameStateRef.current !== 'flying') return;

    // Heavy Bomber: release one anti-tank grenade straight from the belly rack
    if (droneTypeRef.current === 'bomber') {
      if (bombsLeftRef.current <= 0) return;
      const scene = sceneRef.current;
      if (!scene) return;
      const slotIdx = 3 - bombsLeftRef.current;
      if (bomberBombMeshesRef.current[slotIdx]) {
        bomberBombMeshesRef.current[slotIdx].visible = false;
      }
      bombsLeftRef.current -= 1;
      setBombsLeft(bombsLeftRef.current);

      const bombMesh = buildFallingGrenade();
      bombMesh.scale.setScalar(1.65);
      bombMesh.position.set(dronePos.current.x, dronePos.current.y - 1.1, dronePos.current.z);
      scene.add(bombMesh);
      fallingBombsRef.current.push({
        mesh: bombMesh,
        vel: new THREE.Vector3(droneVel.current.x * 0.55, -2.0, droneVel.current.z * 0.55),
        age: 0,
      });

      if (bombsLeftRef.current === 0) {
        bomberResupplyRef.current = 2.6;
      }
      if (soundEnabledRef.current) {
        soundManager.playBeep(440, 0.08);
      }
      try {
        if (navigator.vibrate) navigator.vibrate(30);
      } catch {
        // ignore
      }
      return;
    }

    // UCAV Reaper: fire one laser/radar-guided AGM missile from underwing pylon toward aimed tank, building, or ground point
    if (droneTypeRef.current === 'reaper') {
      if (bombsLeftRef.current <= 0) return;
      const scene = sceneRef.current;
      const cam = isObservingRef.current ? observerCameraRef.current : cameraRef.current;
      if (!scene || !cam) return;

      const slotIdx = 4 - bombsLeftRef.current;
      const pylonMesh = reaperMissileMeshesRef.current[slotIdx];
      const launchPos = new THREE.Vector3();
      if (pylonMesh && reaperRigRef.current?.group.visible) {
        pylonMesh.getWorldPosition(launchPos);
        pylonMesh.visible = false;
      } else {
        if (pylonMesh) pylonMesh.visible = false;
        const sideOffset = slotIdx % 2 === 0 ? -1.1 : 1.1;
        _right.set(1, 0, 0).applyAxisAngle(_upAxis, droneRot.current.yaw);
        launchPos.copy(dronePos.current).addScaledVector(_right, sideOffset);
        launchPos.y -= 0.45;
      }

      bombsLeftRef.current -= 1;
      setBombsLeft(bombsLeftRef.current);

      // Determine aim ray from active camera center
      const aimOrigin = _vecA.copy(cam.position);
      const aimDir = _vecB;
      cam.getWorldDirection(aimDir);
      _ray.origin.copy(aimOrigin);
      _ray.direction.copy(aimDir);

      // Priority 1: HUD crosshair locked enemy vehicle
      let targetTank: Target | null = null;
      if (lockedTargetIdRef.current) {
        targetTank =
          targetsRef.current.find((t) => t.id === lockedTargetIdRef.current && !t.destroyed && !t.breached) ?? null;
      }

      // Priority 2: closest alive vehicle or enemy base building/turret along camera aim ray
      const targetPos = new THREE.Vector3();
      if (targetTank) {
        targetPos.set(targetTank.position.x, targetTank.position.y + 2.2, targetTank.position.z);
      } else {
        let bestAlongDist = Infinity;
        let foundPoint: THREE.Vector3 | null = null;

        for (const t of targetsRef.current) {
          if (t.destroyed || t.breached) continue;
          _vecC.set(t.position.x, t.position.y + 2.2, t.position.z);
          const dPerp = _ray.distanceToPoint(_vecC);
          const dCam = aimOrigin.distanceTo(_vecC);
          if (dPerp < 14 && dCam < bestAlongDist && _vecC.clone().sub(aimOrigin).dot(aimDir) > 10) {
            bestAlongDist = dCam;
            targetTank = t;
            foundPoint = _vecC.clone();
          }
        }

        for (const asset of baseAssetsRef.current) {
          if (asset.destroyed) continue;
          const center = asset.box.getCenter(_vecC);
          const dPerp = _ray.distanceToPoint(center);
          const dCam = aimOrigin.distanceTo(center);
          const tol = asset.kind === 'hangar' ? 16 : 11;
          if (dPerp < tol && dCam < bestAlongDist && center.clone().sub(aimOrigin).dot(aimDir) > 10) {
            bestAlongDist = dCam;
            targetTank = null;
            foundPoint = center.clone();
          }
        }

        if (foundPoint) {
          targetPos.copy(foundPoint);
        } else {
          // Raymarch to aimed ground spot (up to 680m)
          let hitGround = false;
          for (let d = 24; d <= 680; d += 12) {
            _vecC.copy(aimOrigin).addScaledVector(aimDir, d);
            const gySample = groundHeightAt(_vecC.x, _vecC.z);
            if (_vecC.y <= gySample + 1.0) {
              targetPos.set(_vecC.x, gySample + 0.4, _vecC.z);
              hitGround = true;
              break;
            }
          }
          if (!hitGround) {
            targetPos.copy(aimOrigin).addScaledVector(aimDir, 420);
            targetPos.y = groundHeightAt(targetPos.x, targetPos.z) + 0.5;
          }
        }
      }

      const missileMesh = buildReaperMissile();
      if (
        missilePlumeGeoRef.current &&
        missilePlumeCoreGeoRef.current &&
        missilePlumeMatRef.current &&
        missilePlumeCoreMatRef.current
      ) {
        const outerPlume = new THREE.Mesh(missilePlumeGeoRef.current, missilePlumeMatRef.current);
        outerPlume.position.z = 0.78;
        missileMesh.add(outerPlume);
        const corePlume = new THREE.Mesh(missilePlumeCoreGeoRef.current, missilePlumeCoreMatRef.current);
        corePlume.position.z = 0.64;
        missileMesh.add(corePlume);
      }
      missileMesh.scale.setScalar(1.4);
      missileMesh.position.copy(launchPos);
      _forward.set(0, Math.sin(droneRot.current.pitch), -Math.cos(droneRot.current.pitch)).applyAxisAngle(_upAxis, droneRot.current.yaw).normalize();
      missileMesh.lookAt(_vecC.copy(launchPos).sub(_forward));
      scene.add(missileMesh);

      const initVel = droneVel.current.clone().addScaledVector(_forward, 48);
      guidedMissilesRef.current.push({
        mesh: missileMesh,
        vel: initVel,
        targetTank,
        targetPos,
        age: 0,
        smokeAccum: 0,
      });

      // Fiery rocket ignition flash & dense white/gray launch smoke under wing pylon
      spawnSmokePuff(launchPos, true, 3.4, 0.28, 0.98, 0.9, 0.5, 0xfff3c4);
      spawnSmokePuff(launchPos, true, 2.8, 0.36, 0.95, 1.1, 0.7, 0xffb74d);
      spawnSmokePuff(launchPos, false, 2.8, 1.35, 0.8, 1.6, 0.85, 0xe5ebf2);
      spawnSmokePuff(launchPos, false, 2.4, 1.7, 0.68, 2.1, 1.1, 0x9da7b3);
      cameraShakeRef.current = Math.max(cameraShakeRef.current, 0.2);

      if (bombsLeftRef.current === 0) {
        bomberResupplyRef.current = 3.2;
      }
      if (soundEnabledRef.current) {
        soundManager.playMissileLaunch();
        soundManager.speakTactical('Misil fuera. Mantenga seguimiento.', { priority: false, key: 'missile_launch' });
      }
      try {
        if (navigator.vibrate) navigator.vibrate(32);
      } catch {
        // ignore
      }
      return;
    }

    // Kamikaze / Recon: mark STRIKE active and check immediate proximity detonation
    lastStrikeAtRef.current = performance.now();
    let closeHit: Target | null = null;
    for (const t of targetsRef.current) {
      if (t.destroyed || t.breached) continue;
      _vecA.set(t.position.x, t.position.y + 2.2, t.position.z);
      if (dronePos.current.distanceTo(_vecA) < 16) {
        closeHit = t;
        break;
      }
    }
    if (closeHit) {
      triggerImpactSequence(dronePos.current.clone(), closeHit, null, null, true);
      return;
    }

    // Kamikaze / Recon: if fired from OBS belly pod, exit OBS and begin assisted dive toward laser target
    if (isObservingRef.current) {
      isObservingRef.current = false;
      setIsObserving(false);
    }

    // Lock nearest alive target if none locked yet, then start assisted terminal dive
    if (!lockedTargetIdRef.current) {
      let best: Target | null = null;
      let bestDist = Infinity;
      for (const t of targetsRef.current) {
        if (t.destroyed || t.breached) continue;
        _vecA.set(t.position.x, t.position.y + 2.5, t.position.z);
        const d = dronePos.current.distanceTo(_vecA);
        if (d < bestDist) {
          bestDist = d;
          best = t;
        }
      }
      if (best) {
        lockedTargetIdRef.current = best.id;
        setLockedTargetId(best.id);
      }
    }
    hoverActiveRef.current = false;
    setHoverActive(false);
    isDivingRef.current = true;
    setIsDiving(true);
    try {
      if (navigator.vibrate) navigator.vibrate(25);
    } catch {
      // ignore
    }
  }, [triggerImpactSequence]);

  const handleStrikeEnd = useCallback(() => {
    isDivingRef.current = false;
    setIsDiving(false);
  }, []);

  const handleToggleCameraMode = useCallback(() => {
    if (gameStateRef.current === 'observing' && autoReturnAfterObserveRef.current) return;
    setIsObserving(false);
    setCameraMode((prev) => (prev === 'chase' ? 'fpv' : 'chase'));
  }, []);

  const handleToggleObserver = useCallback(() => {
    if (gameStateRef.current === 'observing' && autoReturnAfterObserveRef.current) return;
    setIsObserving((prev) => {
      const next = !prev;
      if (next) {
        isDivingRef.current = false;
        setIsDiving(false);
        obsZoomRef.current = 1;
        setObsZoom(1);
        obsManualSlewRef.current = 0;

        // Point ventral EO/FLIR gimbal toward locked or closest forward target
        const focus =
          (lockedTargetIdRef.current
            ? targetsRef.current.find((t) => t.id === lockedTargetIdRef.current && !t.destroyed && !t.breached)
            : null) ??
          targetsRef.current.find((t) => !t.destroyed && !t.breached);

        if (focus) {
          const dx = focus.position.x - dronePos.current.x;
          const dy = focus.position.y + 1.8 - (dronePos.current.y - 0.65);
          const dz = focus.position.z - dronePos.current.z;
          const horiz = Math.hypot(dx, dz) || 1;
          obsGimbalYawRef.current = Math.atan2(-dx, -dz);
          obsGimbalPitchRef.current = THREE.MathUtils.clamp(Math.atan2(dy, horiz), -1.42, 0.14);
        } else {
          obsGimbalYawRef.current = droneRot.current.yaw;
          obsGimbalPitchRef.current = -0.44;
        }
        if (soundEnabledRef.current) soundManager.playBeep(760, 0.05);
      } else if (soundEnabledRef.current) {
        soundManager.playBeep(520, 0.045);
      }
      return next;
    });
  }, []);

  const handleSelectObsZoom = useCallback((nextZoom: ObsZoom) => {
    obsZoomRef.current = nextZoom;
    setObsZoom(nextZoom);
    if (soundEnabledRef.current) {
      soundManager.playBeep(nextZoom === 8 ? 1120 : nextZoom === 4 ? 880 : 660, 0.045);
    }
  }, []);

  const handleCycleObsZoom = useCallback(() => {
    const next: ObsZoom = obsZoomRef.current === 1 ? 4 : obsZoomRef.current === 4 ? 8 : 1;
    handleSelectObsZoom(next);
  }, [handleSelectObsZoom]);

  const handleToggleThermal = useCallback(() => {
    setThermalMode((prev) => {
      const next = !prev;
      if (next) {
        thermalPolarityRef.current = 'whot';
        setThermalPolarity('whot');
        if (flirPassRef.current) {
          flirPassRef.current.uniforms.uInvert.value = 0.0;
        }
      }
      return next;
    });
  }, []);

  const handleCycleThermalPolarity = useCallback(() => {
    setThermalPolarity((prev) => {
      const next: ThermalPolarity = prev === 'whot' ? 'bhot' : 'whot';
      thermalPolarityRef.current = next;
      if (flirPassRef.current) {
        flirPassRef.current.uniforms.uInvert.value = next === 'bhot' ? 1.0 : 0.0;
      }
      if (soundEnabledRef.current) soundManager.playBeep(next === 'whot' ? 900 : 720, 0.045);
      return next;
    });
  }, []);

  const handleTriggerHover = useCallback(() => {
    if (droneTypeRef.current === 'reaper') {
      droneRot.current.pitch = 0;
      droneRot.current.roll = 0;
      if (soundEnabledRef.current) soundManager.playBeep(680, 0.06);
      return;
    }
    setHoverActive((prev) => {
      const next = !prev;
      hoverActiveRef.current = next;
      if (next) {
        droneVel.current.set(0, 0, 0);
        isDivingRef.current = false;
        setIsDiving(false);
      }
      if (soundEnabledRef.current) {
        soundManager.playBeep(next ? 740 : 520, 0.06);
      }
      return next;
    });
  }, []);

  const handleSelectDrone = useCallback(
    (nextType: DroneType) => {
      if (!progressRef.current.unlockedDrones[nextType]) {
        setHangarTab('drones');
        setHangarOpen(true);
        return;
      }

      droneTypeRef.current = nextType;
      setDroneType(nextType);
      updateProgress((p) => ({ ...p, selectedDrone: nextType }));
      isDivingRef.current = false;
      setIsDiving(false);
      hoverActiveRef.current = false;
      setHoverActive(false);
      setIsObserving(false);

      if (nextType === 'kamikaze') {
        setCameraMode('fpv');
        setThermalMode(false);
      } else if (nextType === 'recon') {
        setCameraMode('fpv');
        setThermalMode(true);
      } else if (nextType === 'bomber') {
        setCameraMode('fpv');
        bombsLeftRef.current = 3;
        bomberResupplyRef.current = 0;
        setBombsLeft(3);
        bomberBombMeshesRef.current.forEach((m) => {
          m.visible = true;
        });
        const gy = groundHeightAt(dronePos.current.x, dronePos.current.z);
        if (dronePos.current.y - gy < 32) {
          dronePos.current.y = gy + 48;
        }
        droneRot.current.pitch = 0;
        droneRot.current.roll = 0;
      } else if (nextType === 'reaper') {
        bombsLeftRef.current = 4;
        bomberResupplyRef.current = 0;
        setBombsLeft(4);
        reaperMissileMeshesRef.current.forEach((m) => {
          m.visible = true;
        });
        const gy = groundHeightAt(dronePos.current.x, dronePos.current.z);
        if (dronePos.current.y - gy < 38) {
          dronePos.current.y = gy + 54;
        }
        droneRot.current.pitch = -0.04;
        droneRot.current.roll = 0;
        _forward.set(0, 0, -1).applyAxisAngle(_upAxis, droneRot.current.yaw);
        droneVel.current.copy(_forward).multiplyScalar(31);
        resetWingTrailsRef.current();
        setCameraMode('chase');
      }

      if (soundEnabledRef.current) {
        if (gameStateRef.current === 'flying' && !hangarOpenRef.current) {
          soundManager.startEngineSound(nextType === 'reaper');
          if (nextType === 'reaper') {
            reaperGreetPendingRef.current = false;
            soundManager.speakTactical('Enlace satelital establecido. Sistemas AGM listos, buena caza.', {
              priority: true,
              cooldownMs: 1200,
              key: 'reaper_ready',
            });
          }
        } else if (nextType === 'reaper') {
          reaperGreetPendingRef.current = true;
        } else {
          reaperGreetPendingRef.current = false;
        }
        soundManager.playBeep(
          nextType === 'recon' ? 1240 : nextType === 'reaper' ? 780 : nextType === 'bomber' ? 620 : 940,
          0.08,
        );
      }
    },
    [updateProgress],
  );

  const handleOpenHangar = useCallback((tab: HangarTab = 'upgrades') => {
    leftStickRef.current = { throttle: 0, yaw: 0 };
    rightStickRef.current = { pitch: 0, roll: 0 };
    isDivingRef.current = false;
    setIsDiving(false);
    hangarOpenRef.current = true;
    setHangarTab(tab);
    setHangarOpen(true);
    soundManager.stopAll();
  }, []);

  const handleCloseHangar = useCallback(() => {
    hangarOpenRef.current = false;
    setHangarOpen(false);
    if (gameStateRef.current === 'flying' && soundEnabledRef.current) {
      soundManager.startEngineSound(droneTypeRef.current === 'reaper');
      if (droneTypeRef.current === 'reaper' && reaperGreetPendingRef.current) {
        reaperGreetPendingRef.current = false;
        soundManager.speakTactical('Enlace satelital establecido. Sistemas AGM listos, buena caza.', {
          priority: true,
          cooldownMs: 1200,
          key: 'reaper_ready',
        });
      }
    }
  }, []);

  const handleUnlockDrone = useCallback(
    (type: DroneType) => {
      const spec = DRONE_SPECS[type];
      if (progressRef.current.unlockedDrones[type]) return;
      if (progressRef.current.credits < spec.unlockCost) return;

      updateProgress((p) => ({
        ...p,
        credits: p.credits - spec.unlockCost,
        unlockedDrones: {
          ...p.unlockedDrones,
          [type]: true,
        },
        selectedDrone: type,
      }));
      handleSelectDrone(type);
      if (soundEnabledRef.current) {
        soundManager.playBeep(1180, 0.14);
      }
    },
    [handleSelectDrone, updateProgress],
  );

  const handleBuyUpgrade = useCallback(
    (key: UpgradeKey) => {
      const current = progressRef.current.upgrades[key];
      const cost = getUpgradeCost(key, current);
      if (cost === null || progressRef.current.credits < cost) return;

      const nextLevel = (current + 1) as 2 | 3;
      updateProgress((p) => ({
        ...p,
        credits: p.credits - cost,
        upgrades: {
          ...p.upgrades,
          [key]: nextLevel,
        },
      }));
      if (soundEnabledRef.current) {
        soundManager.playBeep(1040 + nextLevel * 120, 0.12);
      }
    },
    [updateProgress],
  );

  const handleSelectWarhead = useCallback(
    (warhead: WarheadType) => {
      if (!progressRef.current.unlockedWarheads[warhead]) return;
      updateProgress((p) => ({ ...p, selectedWarhead: warhead }));
      if (soundEnabledRef.current) {
        soundManager.playBeep(warhead === 'thermobaric' ? 680 : warhead === 'fragmentation' ? 1060 : 880, 0.09);
      }
    },
    [updateProgress],
  );

  const handleUnlockWarhead = useCallback(
    (warhead: WarheadType) => {
      const spec = WARHEAD_SPECS[warhead];
      if (progressRef.current.unlockedWarheads[warhead]) return;
      if (progressRef.current.credits < spec.unlockCost) return;

      updateProgress((p) => ({
        ...p,
        credits: p.credits - spec.unlockCost,
        unlockedWarheads: {
          ...p.unlockedWarheads,
          [warhead]: true,
        },
        selectedWarhead: warhead,
      }));
      if (soundEnabledRef.current) {
        soundManager.playBeep(1220, 0.14);
      }
    },
    [updateProgress],
  );

  const handleLevelDrone = useCallback(() => {
    droneRot.current.pitch = 0;
    droneRot.current.roll = 0;
    droneVel.current.y = 0;
    if (soundEnabledRef.current) {
      soundManager.playBeep(980, 0.06);
    }
  }, []);

  const handleDeployFlares = useCallback(() => {
    if (gameStateRef.current !== 'flying') return;
    if (flareCountRef.current <= 0) return;
    const scene = sceneRef.current;
    if (!scene || !flareGeoRef.current || !flareMatRef.current) return;

    flareCountRef.current -= 1;
    setFlareCount(flareCountRef.current);
    if (flareReloadTimerRef.current <= 0) {
      flareReloadTimerRef.current = 9.0;
    }

    _forward.set(0, 0, -1).applyAxisAngle(_upAxis, droneRot.current.yaw);
    _right.set(1, 0, 0).applyAxisAngle(_upAxis, droneRot.current.yaw);

    // Eject 8 blazing decoy flares + reflective chaff canisters in a classic defensive V-fan
    const decoyPositions: THREE.Vector3[] = [];
    for (let i = 0; i < 8; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const spreadIdx = Math.floor(i / 2);
      const flareMesh = new THREE.Mesh(flareGeoRef.current, flareMatRef.current);
      flareMesh.position.copy(dronePos.current);
      flareMesh.position.y -= 0.45;
      flareMesh.position.addScaledVector(_right, side * (0.4 + spreadIdx * 0.25));
      flareMesh.position.addScaledVector(_forward, -0.55 - spreadIdx * 0.2);
      scene.add(flareMesh);

      const latSpeed = side * (9 + spreadIdx * 4.5 + Math.random() * 2.5);
      const backSpeed = -8 - Math.random() * 6;
      const vel = new THREE.Vector3()
        .addScaledVector(_right, latSpeed)
        .addScaledVector(_forward, backSpeed);
      vel.y = -3.5 - Math.random() * 4.5;
      vel.addScaledVector(droneVel.current, 0.38);

      flaresRef.current.push({
        mesh: flareMesh,
        vel,
        age: 0,
        maxAge: 2.35 + Math.random() * 0.45,
        smokeAccum: 0,
      });
      decoyPositions.push(flareMesh.position.clone());
    }

    // Divert active enemy SAM missiles onto the burning decoys & briefly scramble C-RAM lock
    let divertedAny = false;
    for (let i = 0; i < enemyMissilesRef.current.length; i++) {
      const ms = enemyMissilesRef.current[i];
      if (ms.diverted) continue;
      if (ms.mesh.position.distanceTo(dronePos.current) < 340) {
        ms.diverted = true;
        ms.decoyTargetPos = (decoyPositions[i % decoyPositions.length] ?? dronePos.current).clone();
        divertedAny = true;
      }
    }
    if (aaLockTimerRef.current > 0.25) {
      aaLockTimerRef.current = 0.25;
    }

    if (divertedAny) {
      setDivertedNotice(true);
      window.setTimeout(() => setDivertedNotice(false), 1500);
    }

    if (soundEnabledRef.current) {
      soundManager.playFlareDeploy();
      if (divertedAny) {
        soundManager.speakTactical('Bengalas desplegadas. Misil enemigo desviado.', {
          priority: true,
          cooldownMs: 2200,
          key: 'flare_divert',
        });
      }
    }
    try {
      if (navigator.vibrate) navigator.vibrate([25, 25, 35]);
    } catch {
      // ignore
    }
  }, []);

  const handleStartGame = useCallback(() => {
    if (typeof document !== 'undefined' && ('ontouchstart' in window || navigator.maxTouchPoints > 0)) {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        document.documentElement
          .requestFullscreen()
          .then(() => {
            const lockFn = (screen.orientation as unknown as { lock?: (o: string) => Promise<void> } | undefined)?.lock;
            if (lockFn) lockFn.call(screen.orientation, 'landscape').catch(() => {});
          })
          .catch(() => {});
      } else {
        const lockFn = (screen.orientation as unknown as { lock?: (o: string) => Promise<void> } | undefined)?.lock;
        if (lockFn) lockFn.call(screen.orientation, 'landscape').catch(() => {});
      }
    }
    waveRef.current = 1;
    scoreRef.current = 0;
    waveCreditsRef.current = 0;
    baseIntegrityRef.current = 100;
    baseAlertRef.current = false;
    baseThreatDistRef.current = null;
    runStartHighScoreRef.current = progressRef.current.highScore;
    setWave(1);
    resetConvoyAndSoldiers(1);
    aimDroneAtNearestTarget(1);
    setScore(0);
    setBaseIntegrity(100);
    setBaseAlert(false);
    setBaseThreatDist(null);
    setTargetsRemaining(TOTAL_TARGETS);
    slowMoTimerRef.current = 0;
    flightTimeRef.current = 0;
    setFlightTimeSec(0);
    setCurrentAmps(0);
    setNoSignalFlash(false);
    setIsObserving(false);
    setCameraMode(droneTypeRef.current === 'reaper' ? 'chase' : 'fpv');
    setHangarOpen(false);
    hangarOpenRef.current = false;
    setStats({
      score: 0,
      targetsDestroyed: 0,
      totalTargets: TOTAL_TARGETS,
      dronesUsed: 1,
      accuracy: 100,
      wave: 1,
      enemySpeedKmh: getWaveSpeedKmh(1),
      waveBonus: 500,
      waveCredits: 0,
      isNewRecord: false,
      highScore: progressRef.current.highScore,
      maxWave: progressRef.current.maxWave,
      baseIntegrity: 100,
      baseDefeated: false,
    });
    setGameState('flying');
    if (soundEnabledRef.current) {
      soundManager.startEngineSound(droneTypeRef.current === 'reaper');
      if (droneTypeRef.current === 'reaper') {
        soundManager.speakTactical('Enlace satelital establecido. Sistemas AGM listos, buena caza.', {
          priority: true,
          cooldownMs: 1200,
          key: 'reaper_ready',
        });
      }
    }
  }, [aimDroneAtNearestTarget, resetConvoyAndSoldiers]);

  const handleNextWave = useCallback(() => {
    const nextW = waveRef.current + 1;
    const speedKmh = getWaveSpeedKmh(nextW);
    waveRef.current = nextW;
    waveCreditsRef.current = 0;
    baseIntegrityRef.current = 100;
    baseAlertRef.current = false;
    baseThreatDistRef.current = null;
    setWave(nextW);
    setBaseIntegrity(100);
    setBaseAlert(false);
    setBaseThreatDist(null);

    const updatedProg = updateProgress((p) => ({
      ...p,
      maxWave: Math.max(p.maxWave, nextW),
    }));

    resetConvoyAndSoldiers(nextW);
    aimDroneAtNearestTarget(nextW);
    setTargetsRemaining(TOTAL_TARGETS);
    slowMoTimerRef.current = 0;
    flightTimeRef.current = 0;
    setFlightTimeSec(0);
    setCurrentAmps(0);
    setNoSignalFlash(false);
    setIsObserving(false);
    setCameraMode(droneTypeRef.current === 'reaper' ? 'chase' : 'fpv');
    setHangarOpen(false);
    hangarOpenRef.current = false;
    setStats((st) => ({
      ...st,
      targetsDestroyed: 0,
      totalTargets: TOTAL_TARGETS,
      wave: nextW,
      enemySpeedKmh: speedKmh,
      waveBonus: nextW * 500,
      waveCredits: 0,
      highScore: updatedProg.highScore,
      maxWave: updatedProg.maxWave,
      isNewRecord: scoreRef.current > runStartHighScoreRef.current,
      baseIntegrity: 100,
      baseDefeated: false,
    }));
    setGameState('flying');
    if (soundEnabledRef.current) {
      soundManager.startEngineSound(droneTypeRef.current === 'reaper');
      soundManager.playBeep(1120, 0.12);
      if (droneTypeRef.current === 'reaper') {
        soundManager.speakTactical('Enlace satelital establecido. Sistemas AGM listos, buena caza.', {
          priority: true,
          cooldownMs: 1200,
          key: 'reaper_ready',
        });
      }
    }
  }, [aimDroneAtNearestTarget, resetConvoyAndSoldiers, updateProgress]);

  const handleCycleWeather = useCallback(() => {
    setWeatherMode((prev) => (prev === 'day' ? 'night' : prev === 'night' ? 'storm' : 'day'));
    if (soundEnabledRef.current) {
      soundManager.playBeep(880, 0.05);
    }
  }, []);

  // Unified Weather (DÍA / NOCHE / TORMENTA) + Thermal IR visual controller
  const applyAtmosphereAndThermal = useCallback((isThermal: boolean, weather: WeatherMode) => {
    const scene = sceneRef.current;
    const renderer = rendererRef.current;
    const tex = texturesRef.current;
    const hemiLight = hemiLightRef.current;
    const sunLight = sunLightRef.current;
    const rimLight = rimLightRef.current;
    if (!scene || !tex) return;

    const isNight = weather === 'night';
    const isStorm = weather === 'storm';

    if (nightSkyGroupRef.current) {
      nightSkyGroupRef.current.visible = !isThermal && isNight;
    }
    if (rainLinesRef.current) {
      rainLinesRef.current.visible = !isThermal && isStorm;
    }

    if (flirPassRef.current) {
      flirPassRef.current.enabled = isThermal;
      flirPassRef.current.uniforms.uInvert.value = thermalPolarityRef.current === 'bhot' ? 1.0 : 0.0;
    }

    if (isThermal) {
      scene.background = new THREE.Color(0x030406);
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.setHex(0x030406);
        scene.fog.density = 0.00062;
      }
      if (hemiLight) {
        hemiLight.color.setHex(0x555f6d);
        hemiLight.groundColor.setHex(0x14171d);
        hemiLight.intensity = 0.36;
      }
      if (sunLight) {
        sunLight.color.setHex(0x98a2b0);
        sunLight.intensity = 0.32;
      }
      if (rimLight) {
        rimLight.color.setHex(0x404a56);
        rimLight.intensity = 0.14;
      }
      if (envMapsRef.current) {
        scene.environment = envMapsRef.current.day.texture;
      }
      if ('environmentIntensity' in scene) {
        (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 0.08;
      }
      if (renderer) renderer.toneMappingExposure = 0.9;
      if (bloomPassRef.current) {
        bloomPassRef.current.strength = 0.58;
        bloomPassRef.current.radius = 0.38;
        bloomPassRef.current.threshold = 0.72;
      }
      sparkMatRef.current?.color.setRGB(3.2, 3.2, 3.2);
      tracerYellowMatRef.current?.color.setRGB(2.8, 2.8, 2.8);
      tracerRedMatRef.current?.color.setRGB(2.8, 2.8, 2.8);
      tracerAaCoreMatRef.current?.color.setHex(0xffffff);
      tracerAaCoreMatRef.current?.emissive.setHex(0xffffff);
      tracerAaYellowMatRef.current?.color.setHex(0xffffff);
      tracerAaYellowMatRef.current?.emissive.setHex(0xffffff);
      tracerAaTrailMatRef.current?.color.setRGB(2.2, 2.2, 2.2);
      if (dustMatRef.current) {
        dustMatRef.current.color.setHex(0x4a525d);
        dustMatRef.current.opacity = 0.1;
      }
      if (nearDustMatRef.current) {
        nearDustMatRef.current.color.setHex(0x6e7886);
        nearDustMatRef.current.opacity = 0.04;
      }
    } else if (isNight) {
      scene.background = tex.nightSkyMap;
      if (envMapsRef.current) {
        scene.environment = envMapsRef.current.night.texture;
      }
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.setHex(0x0a111e);
        scene.fog.density = 0.00145;
      }
      if (hemiLight) {
        hemiLight.color.setHex(0x1b2d4a);
        hemiLight.groundColor.setHex(0x080c14);
        hemiLight.intensity = 0.28;
      }
      if (sunLight) {
        sunLight.color.setHex(0x8eb8ff);
        sunLight.intensity = 0.25;
      }
      if (rimLight) {
        rimLight.color.setHex(0x28436e);
        rimLight.intensity = 0.14;
      }
      if ('environmentIntensity' in scene) {
        (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 0.42;
      }
      if (renderer) renderer.toneMappingExposure = 0.86;
      if (bloomPassRef.current) {
        bloomPassRef.current.strength = 0.56;
        bloomPassRef.current.radius = 0.42;
        bloomPassRef.current.threshold = 0.72;
      }
      sparkMatRef.current?.color.setRGB(3.1, 2.45, 1.05);
      tracerYellowMatRef.current?.color.setRGB(2.9, 2.35, 0.72);
      tracerRedMatRef.current?.color.setRGB(3.0, 0.48, 0.22);
      tracerAaCoreMatRef.current?.color.setHex(0xff6b2b);
      tracerAaCoreMatRef.current?.emissive.setHex(0xff3808);
      tracerAaYellowMatRef.current?.color.setHex(0xfff08a);
      tracerAaYellowMatRef.current?.emissive.setHex(0xffc420);
      tracerAaTrailMatRef.current?.color.setRGB(2.4, 1.15, 0.35);
      if (dustMatRef.current) {
        dustMatRef.current.color.setHex(0x3a4a63);
        dustMatRef.current.opacity = 0.16;
      }
      if (nearDustMatRef.current) {
        nearDustMatRef.current.color.setHex(0x6c88b0);
        nearDustMatRef.current.opacity = 0.12;
      }
    } else if (isStorm) {
      scene.background = tex.stormSkyMap;
      if (envMapsRef.current) {
        scene.environment = envMapsRef.current.storm.texture;
      }
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.setHex(0x76808a);
        scene.fog.density = 0.0036;
      }
      if (hemiLight) {
        hemiLight.color.setHex(0x8c96a2);
        hemiLight.groundColor.setHex(0x424950);
        hemiLight.intensity = 0.78;
      }
      if (sunLight) {
        sunLight.color.setHex(0xc8d2dc);
        sunLight.intensity = 0.52;
      }
      if (rimLight) {
        rimLight.color.setHex(0x6e7b88);
        rimLight.intensity = 0.26;
      }
      if ('environmentIntensity' in scene) {
        (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 0.72;
      }
      if (renderer) renderer.toneMappingExposure = 0.84;
      if (bloomPassRef.current) {
        bloomPassRef.current.strength = 0.32;
        bloomPassRef.current.radius = 0.36;
        bloomPassRef.current.threshold = 0.82;
      }
      sparkMatRef.current?.color.setRGB(3.0, 2.4, 1.0);
      tracerYellowMatRef.current?.color.setRGB(2.8, 2.2, 0.72);
      tracerRedMatRef.current?.color.setRGB(2.9, 0.45, 0.22);
      tracerAaCoreMatRef.current?.color.setHex(0xff6b2b);
      tracerAaCoreMatRef.current?.emissive.setHex(0xff3808);
      tracerAaYellowMatRef.current?.color.setHex(0xfff08a);
      tracerAaYellowMatRef.current?.emissive.setHex(0xffc420);
      tracerAaTrailMatRef.current?.color.setRGB(2.2, 1.08, 0.34);
      if (dustMatRef.current) {
        dustMatRef.current.color.setHex(0x98a2ac);
        dustMatRef.current.opacity = 0.24;
      }
      if (nearDustMatRef.current) {
        nearDustMatRef.current.color.setHex(0xa8b4c0);
        nearDustMatRef.current.opacity = 0.14;
      }
    } else {
      scene.background = skyBgRef.current ?? tex.skyMap;
      if (envMapsRef.current) {
        scene.environment = envMapsRef.current.day.texture;
      }
      if (scene.fog instanceof THREE.FogExp2) {
        scene.fog.color.setHex(0x88a4bd);
        scene.fog.density = 0.00052;
      }
      if (hemiLight) {
        hemiLight.color.setHex(0xc2dcf4);
        hemiLight.groundColor.setHex(0x6b624d);
        hemiLight.intensity = 1.02;
      }
      if (sunLight) {
        sunLight.color.setHex(0xffe8c8);
        sunLight.intensity = 1.75;
      }
      if (rimLight) {
        rimLight.color.setHex(0x88a8cc);
        rimLight.intensity = 0.42;
      }
      if ('environmentIntensity' in scene) {
        (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 1.15;
      }
      if (renderer) renderer.toneMappingExposure = 0.9;
      if (bloomPassRef.current) {
        bloomPassRef.current.strength = 0.34;
        bloomPassRef.current.radius = 0.36;
        bloomPassRef.current.threshold = 0.82;
      }
      sparkMatRef.current?.color.setRGB(3.0, 2.4, 1.0);
      tracerYellowMatRef.current?.color.setRGB(2.8, 2.2, 0.72);
      tracerRedMatRef.current?.color.setRGB(2.9, 0.45, 0.22);
      tracerAaCoreMatRef.current?.color.setHex(0xff6b2b);
      tracerAaCoreMatRef.current?.emissive.setHex(0xff2a00);
      tracerAaYellowMatRef.current?.color.setHex(0xfff08a);
      tracerAaYellowMatRef.current?.emissive.setHex(0xffc420);
      tracerAaTrailMatRef.current?.color.setRGB(2.2, 1.08, 0.34);
      if (dustMatRef.current) {
        dustMatRef.current.color.setHex(0xd8cfc0);
        dustMatRef.current.opacity = 0.34;
      }
      if (nearDustMatRef.current) {
        nearDustMatRef.current.color.setHex(0xffe4ad);
        nearDustMatRef.current.opacity = 0.42;
      }
    }

    // Adapt C-RAM searchlight strength to night visibility
    if (aaRigRef.current && !aaDestroyedRef.current) {
      aaRigRef.current.spotLight.intensity = !isThermal && isNight ? 86 : 28;
    }

    // Collect highest thermal intensity per shared Material before applying so cold meshes never overwrite hot parts
    const hotMatIntensity = new Map<THREE.Material, number>();
    if (isThermal) {
      scene.traverse((child) => {
        if (!(child as THREE.Mesh).isMesh) return;
        const mesh = child as THREE.Mesh;
        if (!mesh.userData.thermalHot || !(mesh.material instanceof THREE.MeshStandardMaterial)) return;
        const intensity = (mesh.userData.thermalIntensity as number) ?? 2.2;
        const prev = hotMatIntensity.get(mesh.material) ?? 0;
        if (intensity > prev) hotMatIntensity.set(mesh.material, intensity);
      });
    }

    scene.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      const mesh = child as THREE.Mesh;
      if (mesh === groundMeshRef.current || mesh === roadMeshRef.current) {
        if (mesh.material instanceof THREE.MeshStandardMaterial) {
          const bk = matBackupRef.current.get(mesh.material);
          if (isThermal) {
            mesh.material.color.setHex(mesh === roadMeshRef.current ? 0x12151b : 0x090b0f);
          } else if (bk) {
            mesh.material.color.copy(bk.color);
          }
        }
        return;
      }
      if (!(mesh.material instanceof THREE.MeshStandardMaterial)) return;
      const mat = mesh.material;
      const bk = matBackupRef.current.get(mat);
      if (!bk) return;

      if (isThermal) {
        const hotVal = hotMatIntensity.get(mat);
        if (hotVal !== undefined) {
          mat.emissive.setHex(0xffffff);
          mat.emissiveIntensity = hotVal;
        } else {
          mat.emissive.setHex(0x06080b);
          mat.emissiveIntensity = 0.025;
        }
      } else {
        mat.emissive.copy(bk.emissive);
        // Make HQ warm lit windows & exterior lamps glow vividly at night
        if (isNight && bk.emissiveIntensity >= 0.35 && bk.emissive.r > 0.5) {
          mat.emissiveIntensity = Math.max(bk.emissiveIntensity * 2.4, 2.5);
        } else {
          mat.emissiveIntensity = bk.emissiveIntensity;
        }
      }
    });
  }, []);

  useEffect(() => {
    syncAtmosphereRef.current = () => applyAtmosphereAndThermal(thermalModeRef.current, weatherModeRef.current);
    applyAtmosphereAndThermal(thermalMode, weatherMode);
  }, [thermalMode, weatherMode, applyAtmosphereAndThermal]);

  // Keyboard shortcuts for desktop testing (WASD / Arrows / Q-E / Space hold for dive / Z OBS Zoom / P IR Polarity)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === ' ') {
        e.preventDefault();
        if (!keysRef.current.has(' ')) handleStrikeStart();
      }
      if (k === 't') handleToggleThermal();
      if (k === 'p' && thermalModeRef.current) handleCycleThermalPolarity();
      if (k === 'o') handleToggleObserver();
      if (k === 'z' && isObservingRef.current) handleCycleObsZoom();
      if (k === 'v' || k === 'c') handleToggleCameraMode();
      if (k === 'x' || k === 'f') handleDeployFlares();
      keysRef.current.add(k);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      keysRef.current.delete(k);
      if (k === ' ') handleStrikeEnd();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    handleCycleObsZoom,
    handleCycleThermalPolarity,
    handleDeployFlares,
    handleStrikeEnd,
    handleStrikeStart,
    handleToggleCameraMode,
    handleToggleObserver,
    handleToggleThermal,
  ]);

  // Initialize Three.js Scene ONCE
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    container.innerHTML = '';

    // Software WebGL detection (cost guard only)
    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return false;
      }
    })();

    const isPortraitInit = window.innerHeight > window.innerWidth;
    const width = isPortraitInit ? window.innerHeight : window.innerWidth;
    const height = isPortraitInit ? window.innerWidth : window.innerHeight;
    setIsPortraitRotated(isPortraitInit);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
    });
    const isMobileViewport = width < 900 || 'ontouchstart' in window;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.90;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, isMobileViewport ? 1.5 : 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    // Procedural Canvas PBR Textures
    const tex = createProceduralTextures(renderer.capabilities.getMaxAnisotropy());
    texturesRef.current = tex;

    const scene = new THREE.Scene();
    scene.background = tex.skyMap;
    skyBgRef.current = tex.skyMap;
    scene.fog = new THREE.FogExp2(0x88a4bd, 0.00052);
    sceneRef.current = scene;

    // Bake procedural sky & horizon PMREM reflection cubemaps for Day, Night, and Storm modes
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const dayEnvRT = pmrem.fromEquirectangular(tex.skyMap);
    const nightEnvRT = pmrem.fromEquirectangular(tex.nightSkyMap);
    const stormEnvRT = pmrem.fromEquirectangular(tex.stormSkyMap);
    envMapsRef.current = { day: dayEnvRT, night: nightEnvRT, storm: stormEnvRT };
    scene.environment = dayEnvRT.texture;
    if ('environmentIntensity' in scene) {
      (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 1.15;
    }
    pmrem.dispose();

    const sunVec = new THREE.Vector3();
    const sunPhi = THREE.MathUtils.degToRad(90 - 24);
    const sunTheta = THREE.MathUtils.degToRad(-112);
    sunVec.setFromSphericalCoords(1, sunPhi, sunTheta);

    // 105° Wide-Angle FPV Camera (near=0.08 keeps front orange arm tips crisp with zero clipping)
    const camera = new THREE.PerspectiveCamera(105, width / height, 0.08, 2200);
    cameraRef.current = camera;

    const observerCamera = new THREE.PerspectiveCamera(56, width / height, 0.4, 2400);
    observerCamera.position.set(28, 32, 36);
    observerCamera.lookAt(0, 2, 0);
    observerCameraRef.current = observerCamera;

    // Post-processing pipeline: RenderPass + controlled UnrealBloomPass + FLIRThermalShader + OutputPass
    let composer: EffectComposer | null = null;
    let renderPass: RenderPass | null = null;
    let bloomPass: UnrealBloomPass | null = null;
    let flirPass: ShaderPass | null = null;
    setHasGpuComposer(!isSoftwareGl);
    if (!isSoftwareGl) {
      composer = new EffectComposer(renderer);
      renderPass = new RenderPass(scene, camera);
      composer.addPass(renderPass);
      bloomPass = new UnrealBloomPass(
        new THREE.Vector2(width, height),
        0.34, // subtle cinematic HDR glow for nav lights, missile motors, tracers & explosions
        0.36, // tight radius so sky and terrain stay crisp
        0.82, // high threshold: only HDR emissive sources bloom
      );
      bloomPassRef.current = bloomPass;
      composer.addPass(bloomPass);

      flirPass = new ShaderPass(FLIRThermalShader);
      flirPass.enabled = thermalModeRef.current;
      flirPass.uniforms.uInvert.value = thermalPolarityRef.current === 'bhot' ? 1.0 : 0.0;
      flirPass.uniforms.uResolution.value.set(width, height);
      flirPassRef.current = flirPass;
      composer.addPass(flirPass);

      composer.addPass(new OutputPass());
    } else {
      flirPassRef.current = null;
    }

    // Balanced PBR Lighting Rig: lifted HemisphereLight illuminates trench interiors & backlit tree foliage
    const hemiLight = new THREE.HemisphereLight(0xc2dcf4, 0x6b624d, 1.02);
    scene.add(hemiLight);
    hemiLightRef.current = hemiLight;

    const sunLight = new THREE.DirectionalLight(0xffe8c8, 1.75);
    sunLight.position.copy(sunVec).multiplyScalar(380);
    sunLight.castShadow = !isSoftwareGl;
    const shadowRes = isMobileViewport ? 1024 : 2048;
    sunLight.shadow.mapSize.width = shadowRes;
    sunLight.shadow.mapSize.height = shadowRes;
    sunLight.shadow.camera.near = 20;
    sunLight.shadow.camera.far = 960;
    const d = 200;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.04;
    scene.add(sunLight);
    scene.add(sunLight.target);
    sunLightRef.current = sunLight;

    // Cool sky rim fill opposite the sun so shadowed canopies & vehicle silhouettes stay legible
    const rimLight = new THREE.DirectionalLight(0x88a8cc, 0.42);
    rimLight.position.copy(sunVec).multiplyScalar(-240);
    rimLight.position.y = Math.max(85, rimLight.position.y);
    scene.add(rimLight);
    rimLightRef.current = rimLight;

    // Tactical Night Sky elements: subtle 3D starfield + cool bluish full moon (#0a111e night)
    const nightSkyGroup = new THREE.Group();
    nightSkyGroup.visible = false;
    const starCount = 560;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(0.08 + Math.random() * 0.92);
      const radius = 880 + Math.random() * 70;
      starPositions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = radius * Math.cos(phi);
      starPositions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xd4e5ff,
      size: 2.3,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      fog: false,
      sizeAttenuation: true,
    });
    const starPoints = new THREE.Points(starGeo, starMat);
    nightSkyGroup.add(starPoints);

    const moonGeo = new THREE.SphereGeometry(24, 18, 14);
    const moonMat = new THREE.MeshBasicMaterial({ color: 0xcbe3ff, fog: false });
    const moonMesh = new THREE.Mesh(moonGeo, moonMat);
    moonMesh.position.set(-220, 315, -760);
    nightSkyGroup.add(moonMesh);

    const moonHaloMat = new THREE.SpriteMaterial({
      map: tex.smokeSprite,
      color: 0x6ea6f5,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const moonHalo = new THREE.Sprite(moonHaloMat);
    moonHalo.position.copy(moonMesh.position);
    moonHalo.scale.set(145, 145, 1);
    nightSkyGroup.add(moonHalo);
    scene.add(nightSkyGroup);
    nightSkyGroupRef.current = nightSkyGroup;

    // Storm / Drizzle falling rain streaks around active camera (1 draw call)
    const rainCount = 420;
    const rainPositions = new Float32Array(rainCount * 6);
    for (let i = 0; i < rainCount; i++) {
      const rx = (Math.random() - 0.5) * 38;
      const ry = (Math.random() - 0.5) * 24;
      const rz = (Math.random() - 0.5) * 38;
      rainPositions[i * 6] = rx;
      rainPositions[i * 6 + 1] = ry;
      rainPositions[i * 6 + 2] = rz;
      rainPositions[i * 6 + 3] = rx - 0.14;
      rainPositions[i * 6 + 4] = ry - 0.92;
      rainPositions[i * 6 + 5] = rz - 0.08;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: 0xc2d0de,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    const rainLines = new THREE.LineSegments(rainGeo, rainMat);
    rainLines.frustumCulled = false;
    rainLines.visible = false;
    scene.add(rainLines);
    rainLinesRef.current = rainLines;
    rainPositionsRef.current = rainPositions;

    // Airborne atmospheric dust & drifting smoke motes
    const dustCount = 420;
    const dustPositions = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i++) {
      dustPositions[i * 3] = (Math.random() - 0.5) * 420;
      dustPositions[i * 3 + 1] = 2 + Math.random() * 58;
      dustPositions[i * 3 + 2] = -360 + Math.random() * 580;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
    const dustMat = new THREE.PointsMaterial({
      color: 0xd8cfc0,
      size: 0.72,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      sizeAttenuation: true,
    });
    dustMatRef.current = dustMat;
    const dustPoints = new THREE.Points(dustGeo, dustMat);
    scene.add(dustPoints);

    // Near-ground sunlit golden dust motes drifting across low FPV sightlines
    const nearDustCount = 260;
    const nearDustPositions = new Float32Array(nearDustCount * 3);
    for (let i = 0; i < nearDustCount; i++) {
      nearDustPositions[i * 3] = (Math.random() - 0.5) * 140;
      nearDustPositions[i * 3 + 1] = 0.6 + Math.random() * 8.5;
      nearDustPositions[i * 3 + 2] = -320 + Math.random() * 520;
    }
    const nearDustGeo = new THREE.BufferGeometry();
    nearDustGeo.setAttribute('position', new THREE.BufferAttribute(nearDustPositions, 3));
    const nearDustMat = new THREE.PointsMaterial({
      color: 0xffe4ad,
      size: 0.42,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    });
    nearDustMatRef.current = nearDustMat;
    const nearDustPoints = new THREE.Points(nearDustGeo, nearDustMat);
    scene.add(nearDustPoints);

    // Reusable high-impact explosion flash light (illuminates nearby ground & armor)
    const flashLight = new THREE.PointLight(0xffaa3b, 0, 240, 1.35);
    scene.add(flashLight);
    flashLightRef.current = flashLight;

    // Open-Field Terrain with deterministic height map
    const groundGeo = new THREE.PlaneGeometry(1800, 1800, 96, 96);
    groundGeo.rotateX(-Math.PI / 2);
    const posAttr = groundGeo.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const vx = posAttr.getX(i);
      const vz = posAttr.getZ(i);
      posAttr.setY(i, groundHeightAt(vx, vz));
    }
    groundGeo.computeVertexNormals();

    const groundMat = new THREE.MeshStandardMaterial({
      map: tex.fieldMap,
      bumpMap: tex.fieldBump,
      bumpScale: 0.42,
      normalMap: tex.fieldNormal,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: tex.fieldRoughness,
      roughness: 0.92,
      metalness: 0.04,
    });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.receiveShadow = true;
    scene.add(ground);
    groundMeshRef.current = ground;

    // Rural Muddy Dirt Road conforming to ground crown, ending flush at the Military Base gate (BASE_GATE_Z = -460)
    const roadLen = 1260;
    const roadGeo = new THREE.PlaneGeometry(22, roadLen, 16, 76);
    roadGeo.rotateX(-Math.PI / 2);
    roadGeo.translate(0, 0, BASE_GATE_Z + roadLen / 2);
    const rPos = roadGeo.attributes.position;
    for (let i = 0; i < rPos.count; i++) {
      const rx = rPos.getX(i);
      const rz = rPos.getZ(i);
      rPos.setY(i, groundHeightAt(rx, rz) + 0.07);
    }
    roadGeo.computeVertexNormals();
    const roadMat = new THREE.MeshStandardMaterial({
      map: tex.roadMap,
      bumpMap: tex.roadBump,
      bumpScale: 0.55,
      normalMap: tex.roadNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: tex.roadRoughness,
      roughness: 0.9,
      metalness: 0.06,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const road = new THREE.Mesh(roadGeo, roadMat);
    road.receiveShadow = true;
    scene.add(road);
    roadMeshRef.current = road;

    // Instanced branching autumn trees, zig-zag sandbag trenches, puddles, craters, poles, fences, Military Base HQ
    buildInstancedTrees(scene, tex);
    const { trenchCoverPoints } = buildBattlefieldDetails(scene, tex);
    const militaryBase = buildMilitaryBase(scene, tex);

    // Build all 4 selectable drone rigs once (zero stutter on instant switch)
    const kamikazeRig = buildFPVDrone(tex);
    const bomberRig = buildBomberHexDrone(tex);
    const reconRig = buildReconDrone(tex);
    const reaperRig = buildReaperUCAV(tex);
    kamikazeRig.group.visible = false;
    bomberRig.group.visible = false;
    reconRig.group.visible = false;
    reaperRig.group.visible = false;
    scene.add(kamikazeRig.group, bomberRig.group, reconRig.group, reaperRig.group);
    droneRigsRef.current = {
      kamikaze: kamikazeRig,
      bomber: bomberRig,
      recon: reconRig,
      reaper: reaperRig,
    };
    reaperRigRef.current = reaperRig;
    bomberBombMeshesRef.current = bomberRig.bombMeshes;
    reaperMissileMeshesRef.current = reaperRig.missileMeshes;

    // White wingtip condensation ribbon trails for MQ-9 Reaper UCAV (28-segment triangle strip per wingtip)
    const trailSegs = 28;
    const createWingTrail = () => {
      const geo = new THREE.BufferGeometry();
      const pos = new Float32Array(trailSegs * 2 * 3);
      const col = new Float32Array(trailSegs * 2 * 3);
      const idx: number[] = [];
      for (let i = 0; i < trailSegs - 1; i++) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        idx.push(a, b, c, b, d, c);
      }
      geo.setIndex(idx);
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const mat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.46,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.visible = false;
      scene.add(mesh);
      const history: THREE.Vector3[] = Array.from({ length: trailSegs }, () => new THREE.Vector3());
      const rightHistory: THREE.Vector3[] = Array.from({ length: trailSegs }, () => new THREE.Vector3(1, 0, 0));
      return { geo, mat, mesh, history, rightHistory, initialized: false };
    };
    const wingTrailL = createWingTrail();
    const wingTrailR = createWingTrail();
    let wingTrailAccum = 0;
    const resetWingTrails = () => {
      wingTrailL.initialized = false;
      wingTrailR.initialized = false;
      wingTrailL.mesh.visible = false;
      wingTrailR.mesh.visible = false;
    };
    resetWingTrailsRef.current = resetWingTrails;

    // Ground drop-zone aiming ring visible beneath the Heavy Bomber
    const ringGeo = new THREE.RingGeometry(4.4, 5.4, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const bombRing = new THREE.Mesh(ringGeo, ringMat);
    bombRing.visible = false;
    scene.add(bombRing);
    bombRingMeshRef.current = bombRing;

    // Shared debris, scorched blast crater, shockwave ring & AA tracer geometries/materials (zero GC per burst)
    blastRingGeoRef.current = new THREE.RingGeometry(0.55, 1.25, 28);
    const craterGeo = new THREE.PlaneGeometry(1, 1);
    craterGeo.rotateX(-Math.PI / 2);
    craterGeoRef.current = craterGeo;
    craterMatRef.current = new THREE.MeshBasicMaterial({
      map: tex.craterMap,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    debrisGeoRef.current = new THREE.BoxGeometry(0.45, 0.35, 0.6);
    debrisMatRef.current = new THREE.MeshStandardMaterial({ color: 0x262624, roughness: 0.72, metalness: 0.65 });
    sparkMatRef.current = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.0, 2.4, 1.0),
      toneMapped: false,
    });
    flareGeoRef.current = new THREE.SphereGeometry(0.28, 8, 8);
    flareMatRef.current = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.6, 3.2, 2.1),
      toneMapped: false,
    });
    tracerGeoRef.current = new THREE.BoxGeometry(0.11, 0.11, 5.2);
    tracerAaTrailGeoRef.current = new THREE.BoxGeometry(0.24, 0.24, 8.8);
    tracerYellowMatRef.current = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.8, 2.2, 0.72),
      toneMapped: false,
    });
    tracerRedMatRef.current = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.9, 0.45, 0.22),
      toneMapped: false,
    });
    tracerAaCoreMatRef.current = new THREE.MeshStandardMaterial({
      color: 0xff3b18,
      emissive: new THREE.Color(0xff5c1a),
      emissiveIntensity: 5.2,
      roughness: 0.2,
      metalness: 0.1,
    });
    tracerAaYellowMatRef.current = new THREE.MeshStandardMaterial({
      color: 0xffe66b,
      emissive: new THREE.Color(0xffbb30),
      emissiveIntensity: 5.0,
      roughness: 0.2,
      metalness: 0.1,
    });
    tracerAaTrailMatRef.current = new THREE.MeshBasicMaterial({
      color: new THREE.Color(2.2, 1.08, 0.34),
      transparent: true,
      opacity: 0.76,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    // Shared HDR rocket motor exhaust flame cones (attached only to launched missiles in flight)
    const plumeOuterGeo = new THREE.ConeGeometry(0.068, 0.56, 12);
    plumeOuterGeo.rotateX(Math.PI / 2);
    const plumeCoreGeo = new THREE.ConeGeometry(0.036, 0.3, 10);
    plumeCoreGeo.rotateX(Math.PI / 2);
    missilePlumeGeoRef.current = plumeOuterGeo;
    missilePlumeCoreGeoRef.current = plumeCoreGeo;
    missilePlumeMatRef.current = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.2, 1.35, 0.32),
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    missilePlumeCoreMatRef.current = new THREE.MeshBasicMaterial({
      color: new THREE.Color(4.0, 3.6, 2.4),
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });

    // Build Enemy Convoy: 3 T-72/T-90 Tanks (APS kit mounted & toggled on Wave 2+) & 2 BMP/BTR APCs
    const convoySpecs = [
      { type: 'tank' as const, x: -2.8, z: 0 },
      { type: 'apc' as const, x: 2.8, z: -68 },
      { type: 'tank' as const, x: -2.8, z: -138 },
      { type: 'apc' as const, x: 2.8, z: -210 },
      { type: 'tank' as const, x: -2.8, z: -282 },
    ];
    const newTargets: Target[] = convoySpecs.map((cfg, idx) => {
      const built = cfg.type === 'tank' ? buildTankModel(tex) : buildAPCModel(tex);
      const y = groundHeightAt(cfg.x, cfg.z);
      built.group.position.set(cfg.x, y, cfg.z);
      scene.add(built.group);

      // Attach procedural Active Protection System (APS) Trophy/Arena pods & beacon to tank turrets
      let apsGroup: THREE.Group | undefined;
      let apsBeaconMat: THREE.MeshBasicMaterial | undefined;
      if (cfg.type === 'tank' && built.turret) {
        apsGroup = new THREE.Group();
        const podMat = new THREE.MeshStandardMaterial({ color: 0x2a2f35, roughness: 0.45, metalness: 0.72 });
        apsBeaconMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
        [-1, 1].forEach((side) => {
          // Flat APS radar panel on turret flank
          const radar = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.36, 0.62), podMat);
          radar.position.set(side * 1.72, 0.68, -0.32);
          radar.rotation.y = side * -0.22;
          apsGroup!.add(radar);
          // Angled interceptor launcher tube pod
          const launcher = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 0.56, 8), podMat);
          launcher.rotation.z = side * 0.75;
          launcher.rotation.x = -0.35;
          launcher.position.set(side * 1.52, 1.02, 0.12);
          apsGroup!.add(launcher);
        });
        // Roof active APS status ring/beacon
        const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.13, 10), apsBeaconMat);
        beacon.position.set(0, 1.18, -0.68);
        apsGroup.add(beacon);
        apsGroup.visible = false;
        built.turret.add(apsGroup);
      }

      return {
        id: `target-${idx}`,
        type: cfg.type,
        position: { x: cfg.x, y, z: cfg.z },
        rotation: 0,
        speed: getWaveSpeedMs(1),
        waypointIndex: idx,
        health: cfg.type === 'tank' ? 2 : 1,
        maxHealth: cfg.type === 'tank' ? 2 : 1,
        destroyed: false,
        mesh: built.group,
        turret: built.turret,
        turretOrigPos: built.turret ? built.turret.position.clone() : undefined,
        turretOrigRot: built.turret ? built.turret.rotation.clone() : undefined,
        wheels: built.wheels,
        burnTime: 0,
        formationSlotX: cfg.x,
        formationEvadeDir: idx % 2 === 0 ? 1 : -1,
        smokeScreenTimer: 0,
        smokeCooldown: 0,
        smokeEmitAccum: 0,
        lockExposureSec: 0,
        hasAPS: false,
        apsCharges: 0,
        apsMaxCharges: 0,
        apsGroup,
        apsBeaconMat,
        box: new THREE.Box3(),
      };
    });
    targetsRef.current = newTargets;

    // Build 14 active enemy soldiers: 10 in sandbag trenches + 4 escorting the armored convoy
    const soldiers: Soldier[] = [];
    trenchCoverPoints.forEach((coverPt, i) => {
      if (soldiers.length >= 10) return;
      if (i % 3 === 1) return;
      const side = coverPt.x < 0 ? 1 : -1;
      const homeX = coverPt.x + side * (4.8 + (i % 2) * 1.4);
      const homeZ = coverPt.z + ((i % 2) - 0.5) * 4;
      const homePos = new THREE.Vector3(homeX, groundHeightAt(homeX, homeZ), homeZ);
      const soldier = buildSoldier(tex, homePos, coverPt, 4.5);
      scene.add(soldier.mesh);
      soldiers.push(soldier);
    });

    // 4 infantry escorts advancing alongside tanks/APCs on road shoulders
    const escortConfigs = [
      { targetIdx: 0, ox: -5.4, oz: 2.2 },
      { targetIdx: 1, ox: 5.2, oz: -1.6 },
      { targetIdx: 2, ox: -5.5, oz: -2.0 },
      { targetIdx: 3, ox: 5.3, oz: 1.8 },
    ];
    escortConfigs.forEach(({ targetIdx, ox, oz }) => {
      const target = newTargets[targetIdx];
      if (!target) return;
      const hx = target.position.x + ox;
      const hz = target.position.z + oz;
      const hy = groundHeightAt(hx, hz);
      const homePos = new THREE.Vector3(hx, hy, hz);
      const soldier = buildSoldier(tex, homePos, homePos.clone(), 0, target.id, new THREE.Vector3(ox, 0, oz));
      scene.add(soldier.mesh);
      soldiers.push(soldier);
    });

    // 4 entrance/courtyard defenders + watchtower rooftop guards firing down/up at the drone
    const baseGarrisonConfigs: Array<{ hx: number; hz: number; cx: number; cz: number; patrol: number; fixedY?: number }> = [
      { hx: -14.5, hz: BASE_GATE_Z + 1.4, cx: -15.2, cz: BASE_GATE_Z + 2.4, patrol: 2.2 },
      { hx: 14.5, hz: BASE_GATE_Z + 1.4, cx: 15.2, cz: BASE_GATE_Z + 2.4, patrol: 2.2 },
      { hx: -8.5, hz: BASE_GATE_Z - 34, cx: -10.0, cz: BASE_GATE_Z - 32, patrol: 4.0 },
      { hx: 9.5, hz: BASE_GATE_Z - 30, cx: 11.0, cz: BASE_GATE_Z - 28, patrol: 4.0 },
      ...militaryBase.watchtowerGuardSpots.slice(0, 2).map((spot) => ({
        hx: spot.x,
        hz: spot.z,
        cx: spot.x,
        cz: spot.z,
        patrol: 0.75,
        fixedY: spot.y,
      })),
    ];
    baseGarrisonConfigs.forEach(({ hx, hz, cx, cz, patrol, fixedY }) => {
      const yHome = fixedY ?? groundHeightAt(hx, hz);
      const yCover = fixedY ?? groundHeightAt(cx, cz);
      const homePos = new THREE.Vector3(hx, yHome, hz);
      const coverPos = new THREE.Vector3(cx, yCover, cz);
      const soldier = buildSoldier(tex, homePos, coverPos, patrol);
      if (fixedY !== undefined) soldier.fixedElevationY = fixedY;
      scene.add(soldier.mesh);
      soldiers.push(soldier);
    });

    baseAssetsRef.current = militaryBase.bonusAssets;
    hangarTargetsRef.current = militaryBase.hangarTargets;
    aaRigRef.current = militaryBase.aaTurret;
    soldiersRef.current = soldiers;

    // Backup original material colors/emissive for clean Thermal & Restart restores
    const backupMap = new Map<THREE.Material, OriginalMatState>();
    scene.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mat = (child as THREE.Mesh).material;
        if (mat instanceof THREE.MeshStandardMaterial && !backupMap.has(mat)) {
          backupMap.set(mat, {
            color: mat.color.clone(),
            emissive: mat.emissive.clone(),
            emissiveIntensity: mat.emissiveIntensity,
            roughness: mat.roughness,
            metalness: mat.metalness,
          });
        }
      }
    });
    matBackupRef.current = backupMap;

    // Asynchronously upgrade all 14 soldiers to rigged GLB human models with SkeletonUtils.clone() & AnimationMixer
    loadAndUpgradeSoldiersGLB(
      soldiers,
      tex,
      backupMap,
      () => thermalModeRef.current,
      () => disposed,
    );

    // Initial menu overview shot framing the convoy
    camera.position.set(16, 18, 36);
    camera.lookAt(0, 2.5, -18);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Resize & orientation listener (keeps scene strictly horizontal/landscape)
    const handleResize = () => {
      const iw = window.innerWidth;
      const ih = window.innerHeight;
      const portrait = ih > iw;
      const w = portrait ? ih : iw;
      const h = portrait ? iw : ih;
      setIsPortraitRotated(portrait);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      observerCamera.aspect = w / h;
      observerCamera.updateProjectionMatrix();
      renderer.setSize(w, h);
      composer?.setSize(w, h);
      bloomPass?.resolution.set(w, h);
      flirPass?.uniforms.uResolution.value.set(w, h);
    };
    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleResize);

    // Direct touch/mouse gimbal slew & optical wheel zoom in OBS mode
    const onCanvasPointerDown = (e: PointerEvent) => {
      if (!isObservingRef.current || gameStateRef.current !== 'flying') return;
      obsDragRef.current = { active: true, x: e.clientX, y: e.clientY };
    };
    const onCanvasPointerMove = (e: PointerEvent) => {
      if (!obsDragRef.current.active || !isObservingRef.current || gameStateRef.current !== 'flying') return;
      const dx = e.clientX - obsDragRef.current.x;
      const dy = e.clientY - obsDragRef.current.y;
      obsDragRef.current.x = e.clientX;
      obsDragRef.current.y = e.clientY;
      const sens = 0.0038 / obsZoomRef.current;
      obsGimbalYawRef.current -= dx * sens;
      obsGimbalPitchRef.current = THREE.MathUtils.clamp(obsGimbalPitchRef.current - dy * sens, -1.48, 0.16);
      obsManualSlewRef.current = 0.55;
    };
    const onCanvasPointerUp = () => {
      obsDragRef.current.active = false;
    };
    const onCanvasWheel = (e: WheelEvent) => {
      if (!isObservingRef.current || gameStateRef.current !== 'flying') return;
      e.preventDefault();
      if (e.deltaY < 0) {
        const next: ObsZoom = obsZoomRef.current === 1 ? 4 : 8;
        if (next !== obsZoomRef.current) {
          obsZoomRef.current = next;
          setObsZoom(next);
          if (soundEnabledRef.current) soundManager.playBeep(next === 8 ? 1120 : 880, 0.04);
        }
      } else if (e.deltaY > 0) {
        const next: ObsZoom = obsZoomRef.current === 8 ? 4 : 1;
        if (next !== obsZoomRef.current) {
          obsZoomRef.current = next;
          setObsZoom(next);
          if (soundEnabledRef.current) soundManager.playBeep(next === 4 ? 880 : 660, 0.04);
        }
      }
    };
    renderer.domElement.addEventListener('pointerdown', onCanvasPointerDown);
    window.addEventListener('pointermove', onCanvasPointerMove);
    window.addEventListener('pointerup', onCanvasPointerUp);
    renderer.domElement.addEventListener('wheel', onCanvasWheel, { passive: false });

    // Continuous game loop (GPU: rAF, software WebGL: afterDraw pacing)
    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (status === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const rawDt = Math.min((now - lastTime) / 1000, 0.08);
      lastTime = now;

      let timeScale = 1.0;
      if (slowMoTimerRef.current > 0) {
        slowMoTimerRef.current = Math.max(0, slowMoTimerRef.current - rawDt);
        timeScale = 0.22;
      }
      const dt = rawDt * timeScale;

      const state = gameStateRef.current;

      // Freeze simulation cleanly while Hangar modal is open (keeps last rendered frame crisp)
      if (hangarOpenRef.current) {
        const activeCamera = isObservingRef.current || state === 'observing' ? observerCamera : camera;
        if (composer && renderPass) {
          renderPass.camera = activeCamera;
          composer.render();
        } else {
          renderer.render(scene, activeCamera);
        }
        if (isSoftwareGl) afterDraw(tick);
        else frameId = requestAnimationFrame(tick);
        return;
      }

      // Active drone rig selection & upgraded specs
      const activeType = droneTypeRef.current;
      const rigs = droneRigsRef.current;
      const activeRig = rigs[activeType] ?? rigs.kamikaze;
      const upgrades = progressRef.current.upgrades;
      const activeMaxSpeedMs = getUpgradedMaxSpeedKmh(activeType, upgrades.motors) / 3.6;
      const agilityMult = getAgilityMultiplier(upgrades.motors);
      (['kamikaze', 'bomber', 'recon', 'reaper'] as DroneType[]).forEach((k) => {
        if (rigs[k] && k !== activeType) {
          rigs[k]!.group.visible = false;
        }
      });

      const speedNorm = THREE.MathUtils.clamp(droneVel.current.length() / activeMaxSpeedMs, 0, 1);
      const diveBoost = isDivingRef.current ? 1.0 : 0;
      const throttleMag = Math.min(
        1,
        Math.max(
          speedNorm,
          diveBoost,
          Math.hypot(leftStickRef.current.throttle, rightStickRef.current.pitch, rightStickRef.current.roll),
        ),
      );
      if (activeRig) {
        const propRpm = 34 + throttleMag * (activeType === 'bomber' ? 38 : 62);
        for (let i = 0; i < activeRig.props.length; i++) {
          activeRig.props[i].rotation.y += (i % 2 === 0 ? 1 : -1) * propRpm * dt;
        }
        const blurOpacity = 0.24 + throttleMag * 0.56;
        for (let i = 0; i < activeRig.blurDiscs.length; i++) {
          const bm = activeRig.blurDiscs[i].material as THREE.MeshBasicMaterial;
          bm.opacity = blurOpacity;
          activeRig.blurDiscs[i].rotation.y += (i % 2 === 0 ? 1 : -1) * 18 * dt;
        }
      }

      // Dynamic explosion flash light decay
      if (flashLightRef.current && flashLightRef.current.intensity > 0.1) {
        flashLightRef.current.intensity = THREE.MathUtils.damp(flashLightRef.current.intensity, 0, 4.8, dt);
      }

      // Texel-snapped shadow frustum tracking so PCFSoftShadowMap stays crisp everywhere (road to enemy base)
      const snapX = Math.round(dronePos.current.x / 16) * 16;
      const snapZ = Math.round(dronePos.current.z / 16) * 16;
      if (sunLight.target.position.x !== snapX || sunLight.target.position.z !== snapZ) {
        sunLight.target.position.set(snapX, 0, snapZ);
        sunLight.position.set(snapX + sunVec.x * 380, sunVec.y * 380, snapZ + sunVec.z * 380);
        sunLight.target.updateMatrixWorld();
      }

      // Move convoy & animate wheels / dust / burning wrecks
      smokeEmitAccumRef.current += dt;
      const shouldEmitSmoke = smokeEmitAccumRef.current >= 0.11;
      if (shouldEmitSmoke) smokeEmitAccumRef.current = 0;

      for (const target of targetsRef.current) {
        if (target.destroyed) {
          target.burnTime += dt;

          // Realistic tank ammunition Cook-off (2.0s pressurized hatch flame jet -> secondary explosion -> flying turret toss)
          if (target.cookOffActive) {
            target.cookOffTimer = (target.cookOffTimer ?? 0) + dt;
            if (!target.cookOffPopped) {
              // World hatch position on top of turret (or fallback above hull)
              if (target.turret) {
                target.turret.getWorldPosition(_hatchPos);
                _hatchPos.y += 1.05;
              } else {
                _hatchPos.set(target.position.x, target.position.y + 2.95, target.position.z);
              }

              target.cookOffSmokeAccum = (target.cookOffSmokeAccum ?? 0) + dt;
              if (target.cookOffSmokeAccum >= 0.055) {
                target.cookOffSmokeAccum = 0;
                const intensity = Math.min(1, 0.45 + target.cookOffTimer / 2.0);
                // Pressurized vertical white-orange flame jet out of the hatch
                spawnSmokePuff(
                  _hatchPos,
                  true,
                  2.4 + intensity * 2.8,
                  6.8 + intensity * 7.2,
                  0.96,
                  0.65 + intensity * 0.45,
                  0.55,
                  Math.random() < 0.35 ? 0xfff0aa : 0xff7b22,
                );
                // Thick oily black smoke plume rising rapidly
                spawnSmokePuff(_hatchPos, false, 4.4 + intensity * 2.4, 5.2 + intensity * 3.0, 0.88, 6.2, 2.4, 0x151412);
                // Fast vertical propellant sparks erupting out of hatch
                if (debrisGeoRef.current && sparkMatRef.current) {
                  for (let sk = 0; sk < 2; sk++) {
                    const sp = new THREE.Mesh(debrisGeoRef.current, sparkMatRef.current);
                    sp.position.copy(_hatchPos);
                    const sc = 0.22 + Math.random() * 0.26;
                    sp.scale.set(sc * 0.6, sc * 1.4, sc * 0.6);
                    scene.add(sp);
                    debrisParticlesRef.current.push({
                      mesh: sp,
                      vel: new THREE.Vector3(
                        (Math.random() - 0.5) * 9,
                        12 + Math.random() * 14 * (0.7 + intensity * 0.6),
                        (Math.random() - 0.5) * 9,
                      ),
                      rotVel: new THREE.Vector3(Math.random() * 14, Math.random() * 14, Math.random() * 14),
                      age: 0,
                      maxAge: 0.48 + Math.random() * 0.45,
                    });
                  }
                }
              }

              // Secondary hiss/crackle audio bursts as pressure builds
              const stage = target.cookOffHissStage ?? 0;
              if ((stage < 2 && target.cookOffTimer >= 0.72) || (stage < 3 && target.cookOffTimer >= 1.42)) {
                target.cookOffHissStage = target.cookOffTimer >= 1.42 ? 3 : 2;
                if (soundEnabledRef.current) {
                  const dCam = Math.hypot(
                    target.position.x - camera.position.x,
                    target.position.z - camera.position.z,
                  );
                  soundManager.playCookOffHiss(dCam);
                }
              }

              // At t = 2.0s: catastrophic secondary detonation launches the turret skyward!
              if (target.cookOffTimer >= 2.0) {
                target.cookOffPopped = true;
                const blastOrigin = _hatchPos.clone();
                spawnExplosion(blastOrigin, true);
                spawnSmokePuff(blastOrigin, true, 13.5, 1.0, 0.99, 6.2, 4.2, 0xfff3c4);
                spawnSmokePuff(blastOrigin, false, 9.2, 4.4, 0.92, 9.8, 4.6, 0x11100f);

                const distToCam = camera.position.distanceTo(blastOrigin);
                const shockShake = THREE.MathUtils.clamp(2.2 * (1 - distToCam / 260), 0.35, 2.2);
                cameraShakeRef.current = Math.max(cameraShakeRef.current, shockShake);

                if (soundEnabledRef.current) {
                  soundManager.playExplosion();
                  soundManager.speakTactical('Explosión secundaria confirmada. Torreta proyectada.', {
                    cooldownMs: 2800,
                    key: 'cookoff',
                  });
                }

                // Detach turret from hull into world space and toss high into the air
                if (target.turret) {
                  target.turret.getWorldPosition(_hatchPos);
                  target.turret.getWorldQuaternion(_turretWorldQuat);
                  scene.add(target.turret);
                  target.turret.position.copy(_hatchPos);
                  target.turret.quaternion.copy(_turretWorldQuat);
                  target.turretFlying = true;
                  target.turretBounced = false;
                  target.turretVel = new THREE.Vector3(
                    (Math.random() - 0.5) * 9.5,
                    22 + Math.random() * 8.5,
                    (Math.random() - 0.5) * 9.5,
                  );
                  target.turretRotVel = new THREE.Vector3(
                    (Math.random() - 0.5) * 9.0,
                    (Math.random() - 0.5) * 5.0,
                    (Math.random() - 0.5) * 9.0,
                  );
                }
              }
            } else if (target.turret && target.turretFlying && target.turretVel && target.turretRotVel) {
              // Ballistic flying turret simulation with gravity, tumbling spin, smoke trail, and bounce
              target.turretVel.y -= 18.5 * dt;
              target.turret.position.addScaledVector(target.turretVel, dt);
              target.turret.rotation.x += target.turretRotVel.x * dt;
              target.turret.rotation.y += target.turretRotVel.y * dt;
              target.turret.rotation.z += target.turretRotVel.z * dt;
              if (shouldEmitSmoke) {
                spawnSmokePuff(target.turret.position, false, 2.8, 1.4, 0.62, 3.2, 1.3, 0x1b1917);
              }
              const floorY = groundHeightAt(target.turret.position.x, target.turret.position.z) + 0.38;
              if (target.turret.position.y <= floorY) {
                target.turret.position.y = floorY;
                if (!target.turretBounced && target.turretVel.y < -5.5) {
                  target.turretBounced = true;
                  target.turretVel.y = -target.turretVel.y * 0.24;
                  target.turretVel.x *= 0.42;
                  target.turretVel.z *= 0.42;
                  target.turretRotVel.multiplyScalar(0.35);
                  spawnSmokePuff(target.turret.position, false, 4.8, 2.2, 0.68, 2.6, 1.8, 0x87775f);
                } else {
                  target.turretFlying = false;
                  target.turretVel.set(0, 0, 0);
                  target.turretRotVel.set(0, 0, 0);
                  spawnSmokePuff(target.turret.position, false, 5.4, 1.8, 0.65, 2.8, 2.0, 0x6b5f4b);
                }
              }
            }
          }

          if (shouldEmitSmoke) {
            _vecA.set(target.position.x, target.position.y + 2.4, target.position.z);
            spawnSmokePuff(_vecA, false, 4.2, 3.8, 0.72, 6.2, 2.2);
            if (target.burnTime < 22) {
              spawnSmokePuff(_vecA, true, 2.8, 0.7, 0.75, 4.5, 1.4);
            }
          }
          continue;
        }
        if (target.breached) {
          // Escaped enemy armor sheltered safely inside an Enemy HQ hangar
          continue;
        }

        // Crossed base entrance gate -> steer toward an Enemy Hangar to escape!
        if (!target.escaping && target.position.z <= BASE_GATE_Z + 1) {
          target.escaping = true;
          if (soundEnabledRef.current) {
            soundManager.speakTactical('Advertencia, blindado enemigo ingresando a su base.', {
              priority: true,
              cooldownMs: 8000,
              key: 'base_entry',
            });
          }
          const hangars = hangarTargetsRef.current;
          const preferredIdx = target.waypointIndex % Math.max(1, hangars.length);
          const intactHangar =
            hangars.find((h, hi) => hi === preferredIdx && !baseAssetsRef.current.find((a) => a.id === h.id)?.destroyed) ??
            hangars.find((h) => !baseAssetsRef.current.find((a) => a.id === h.id)?.destroyed) ??
            hangars[preferredIdx];
          target.escapeTargetX = intactHangar ? intactHangar.insideX : target.waypointIndex % 2 === 0 ? -35 : 35;
          target.escapeTargetZ = intactHangar ? intactHangar.z : -500;
        }

        // Update tactical smoke cooldown, sustained-lock counter & APS status beacon pulse
        if ((target.smokeCooldown ?? 0) > 0) {
          target.smokeCooldown = Math.max(0, (target.smokeCooldown ?? 0) - dt);
        }
        if ((target.smokeScreenTimer ?? 0) > 0) {
          target.smokeScreenTimer = Math.max(0, (target.smokeScreenTimer ?? 0) - dt);
          target.smokeEmitAccum = (target.smokeEmitAccum ?? 0) + dt;
          if (target.smokeEmitAccum >= 0.22) {
            target.smokeEmitAccum = 0;
            const fwdS = _tankFwd.set(0, 0, -1).applyAxisAngle(_upAxis, target.mesh.rotation.y);
            _vecA.set(
              target.position.x + fwdS.x * 2.4 + (Math.random() - 0.5) * 4.5,
              target.position.y + 1.6 + Math.random() * 1.1,
              target.position.z + fwdS.z * 2.4 + (Math.random() - 0.5) * 4.5,
            );
            spawnSmokePuff(_vecA, false, 6.4 + Math.random() * 2.2, 1.35, 0.78, 4.4, 2.0, 0xe6ecf2);
          }
        }
        // Deploy tactical smoke automatically if Reaper/OBS holds lock continuously on target
        if (
          state === 'flying' &&
          (activeType === 'reaper' || isObservingRef.current) &&
          lockedTargetIdRef.current === target.id &&
          (target.smokeCooldown ?? 0) <= 0
        ) {
          target.lockExposureSec = (target.lockExposureSec ?? 0) + dt;
          if (target.lockExposureSec >= 1.85) {
            target.lockExposureSec = 0;
            deployTacticalSmokeScreen(target);
          }
        } else {
          target.lockExposureSec = Math.max(0, (target.lockExposureSec ?? 0) - dt * 0.6);
        }
        if (target.hasAPS && target.apsBeaconMat) {
          if ((target.apsCharges ?? 0) > 0) {
            const pulse = 0.5 + 0.5 * Math.sin(now * 0.009 + target.waypointIndex);
            target.apsBeaconMat.color.setRGB(0.2 + pulse * 0.45, 0.74 + pulse * 0.24, 0.98);
          } else {
            target.apsBeaconMat.color.setHex(0x22262c);
          }
        }

        if (target.escaping && target.escapeTargetX !== undefined && target.escapeTargetZ !== undefined) {
          const dxE = target.escapeTargetX - target.position.x;
          const dzE = target.escapeTargetZ - target.position.z;
          const distE = Math.hypot(dxE, dzE) || 0.001;
          const step = target.speed * 1.15 * dt;
          target.position.x += (dxE / distE) * Math.min(distE, step);
          target.position.z += (dzE / distE) * Math.min(distE, step);
          target.position.y = groundHeightAt(target.position.x, target.position.z);
          target.mesh.position.set(target.position.x, target.position.y, target.position.z);
          const desiredYaw = Math.atan2(-dxE, -dzE);
          const diffYaw = ((desiredYaw - target.mesh.rotation.y + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
          target.mesh.rotation.y += diffYaw * Math.min(1, 3.8 * dt);
        } else {
          // Tactical road formation steering + obstacle avoidance around destroyed convoy wrecks
          let desiredX = target.formationSlotX ?? target.position.x;
          if ((target.smokeScreenTimer ?? 0) > 0) {
            desiredX += (target.formationEvadeDir ?? 1) * 3.1;
          }
          // Steer cleanly around burning wrecks blocking the road lane ahead
          for (const other of targetsRef.current) {
            if (other === target || !other.destroyed) continue;
            const dzAhead = target.position.z - other.position.z;
            if (dzAhead > 2 && dzAhead < 34 && Math.abs(desiredX - other.position.x) < 4.6) {
              const passSide = other.position.x >= 0 ? -1 : 1;
              desiredX = other.position.x + passSide * 5.8;
            }
          }
          desiredX = THREE.MathUtils.clamp(desiredX, -8.5, 8.5);
          const dxF = desiredX - target.position.x;
          const latStep = THREE.MathUtils.clamp(dxF * 1.35, -3.4, 3.4);
          const prevX = target.position.x;
          const prevZ = target.position.z;
          const speedBoost = (target.smokeScreenTimer ?? 0) > 0 ? 1.18 : 1.0;
          target.position.x += latStep * dt;
          target.position.z -= target.speed * speedBoost * dt;
          target.position.y = groundHeightAt(target.position.x, target.position.z);
          target.mesh.position.set(target.position.x, target.position.y, target.position.z);
          const mvX = target.position.x - prevX;
          const mvZ = target.position.z - prevZ;
          const desiredYaw = Math.hypot(mvX, mvZ) > 0.001 ? Math.atan2(-mvX, -mvZ) : 0;
          const diffYaw = ((desiredYaw - target.mesh.rotation.y + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
          target.mesh.rotation.y += diffYaw * Math.min(1, 3.2 * dt);
        }

        // Rotate wheels/sprockets
        if (target.wheels) {
          const rotDelta = (target.speed * dt) / 0.55;
          for (let w = 0; w < target.wheels.length; w++) {
            target.wheels[w].rotation.x -= rotDelta;
          }
        }

        // Gentle turret scan sweep
        if (target.turret) {
          target.turret.rotation.y = Math.sin(now * 0.0004 + target.waypointIndex * 1.4) * 0.22;
        }

        // Scroll shared moving tank tread texture smoothly with convoy velocity
        if (target.waypointIndex === 0 && !target.destroyed) {
          tex.trackMap.offset.y -= target.speed * dt * 0.42;
        }

        // APCs fire heavy red 30mm AA tracer bursts when drone enters < 180m
        if (state === 'flying' && target.type === 'apc' && !target.destroyed) {
          const apcDist = dronePos.current.distanceTo(_vecA.set(target.position.x, target.position.y + 2.8, target.position.z));
          if (apcDist < 180) {
            target.fireCooldown = (target.fireCooldown ?? 1.8) - dt;
            if (target.fireCooldown <= 0 && tracerGeoRef.current && tracerRedMatRef.current) {
              target.fireCooldown = 2.0 + Math.random() * 1.4;
              if (tracersRef.current.length < 36) {
                const bolt = new THREE.Mesh(tracerGeoRef.current, tracerRedMatRef.current);
                bolt.scale.set(1.45, 1.45, 1.5);
                bolt.position.set(target.position.x, target.position.y + 3.1, target.position.z);
                const droneSpeed = droneVel.current.length();
                const spread = 2.4 + Math.min(18, droneSpeed * 0.34);
                _vecB.set(
                  dronePos.current.x + (Math.random() - 0.5) * spread,
                  dronePos.current.y + (Math.random() - 0.5) * spread * 0.7,
                  dronePos.current.z + (Math.random() - 0.5) * spread,
                );
                bolt.lookAt(_vecB);
                const dir = _vecC.subVectors(_vecB, bolt.position).normalize().multiplyScalar(195).clone();
                scene.add(bolt);
                tracersRef.current.push({ mesh: bolt, vel: dir, age: 0, maxAge: 1.4, isHeavy: true });
                if (soundEnabledRef.current) soundManager.playGunfireBurst(apcDist, true);
              }
            }
          }
        }

        // Rich twin-track dust wake rising behind moving armored vehicles
        if (shouldEmitSmoke && Math.random() < 0.85) {
          const trackOffset = target.type === 'tank' ? 1.85 : 1.75;
          const dustTint = Math.random() < 0.5 ? 0x8f8068 : 0x7b6c56;
          _vecA.set(target.position.x - trackOffset, target.position.y + 0.65, target.position.z + 4.9);
          spawnSmokePuff(_vecA, false, 3.1 + Math.random() * 1.1, 1.9, 0.36, 1.85, 1.5, dustTint);
          if (Math.random() < 0.72) {
            _vecA.set(target.position.x + trackOffset, target.position.y + 0.65, target.position.z + 4.9);
            spawnSmokePuff(_vecA, false, 3.1 + Math.random() * 1.1, 1.9, 0.34, 1.85, 1.5, dustTint);
          }
        }
      }

      // Emit smoke & fire from destroyed sabotage assets inside Enemy Base (trucks, hangars, fuel, comms mast)
      for (const asset of baseAssetsRef.current) {
        if (!asset.destroyed) continue;
        asset.burnTime += dt;
        if (shouldEmitSmoke) {
          const smokeScale = asset.kind === 'hangar' ? 6.8 : asset.isFuel ? 6.0 : 3.8;
          const smokeSpread = asset.kind === 'hangar' ? 5.2 : asset.isFuel ? 3.2 : 1.8;
          _vecA.set(asset.position.x, asset.position.y + (asset.kind === 'hangar' ? 4.5 : asset.isFuel ? 2.6 : 1.8), asset.position.z);
          spawnSmokePuff(_vecA, false, smokeScale, 3.8, 0.74, 6.4, smokeSpread);
          if (asset.burnTime < 24) {
            spawnSmokePuff(_vecA, true, asset.kind === 'hangar' || asset.isFuel ? 4.4 : 2.4, 0.75, 0.78, 4.8, smokeSpread * 0.7);
          }
        }
      }

      // Enemy Base Watchtowers open heavy red AA tracer fire when drone nears perimeter (< 175m) while AA defenses remain online
      if (state === 'flying' && !aaDestroyedRef.current && militaryBase.watchtowerPositions.length > 0) {
        const distToBase = dronePos.current.distanceTo(_vecA.set(0, 12, BASE_CENTER_Z));
        if (distToBase < 175) {
          baseDefenseCooldownRef.current -= dt;
          if (baseDefenseCooldownRef.current <= 0 && tracerGeoRef.current && tracerRedMatRef.current) {
            baseDefenseCooldownRef.current = 1.25 + Math.random() * 0.95;
            let bestTower = militaryBase.watchtowerPositions[0];
            let bestTDist = Infinity;
            for (let i = 0; i < militaryBase.watchtowerPositions.length; i++) {
              const tp = militaryBase.watchtowerPositions[i];
              const d = tp.distanceTo(dronePos.current);
              if (d < bestTDist) {
                bestTDist = d;
                bestTower = tp;
              }
            }
            if (tracersRef.current.length < 36) {
              const bolt = new THREE.Mesh(tracerGeoRef.current, tracerRedMatRef.current);
              bolt.scale.set(1.4, 1.4, 1.45);
              bolt.position.copy(bestTower);
              const droneSpeed = droneVel.current.length();
              const spread = 2.6 + Math.min(18, droneSpeed * 0.36);
              _vecB.set(
                dronePos.current.x + (Math.random() - 0.5) * spread,
                dronePos.current.y + (Math.random() - 0.5) * spread * 0.7,
                dronePos.current.z + (Math.random() - 0.5) * spread,
              );
              bolt.lookAt(_vecB);
              const dir = _vecC.subVectors(_vecB, bolt.position).normalize().multiplyScalar(195).clone();
              scene.add(bolt);
              tracersRef.current.push({ mesh: bolt, vel: dir, age: 0, maxAge: 1.45, isHeavy: true });
              if (soundEnabledRef.current) soundManager.playGunfireBurst(bestTDist, true);
            }
          }
        }
      }

      // Rooftop Enemy HQ C-RAM / Phalanx CIWS: subtle spotlight sweep, >12m AGL / beam detection, 1.5s lock & continuous BRRRRRRRT Gatling stream
      const aaTurret = militaryBase.aaTurret;
      if (!aaDestroyedRef.current) {
        if (aaFlashTimersRef.current[0] > 0) {
          aaFlashTimersRef.current[0] -= dt;
          if (aaFlashTimersRef.current[0] <= 0 && aaTurret.muzzleFlashes[0]) {
            aaTurret.muzzleFlashes[0].visible = false;
          }
        }

        const distToAA = dronePos.current.distanceTo(aaTurret.worldOrigin);
        const altAGL = dronePos.current.y - groundHeightAt(dronePos.current.x, dronePos.current.z);

        // Check if drone enters the sweeping volumetric spotlight cone (< 145m)
        aaTurret.pitchGroup.getWorldQuaternion(_aaQuat);
        _aaBeamDir.set(0, 0, -1).applyQuaternion(_aaQuat);
        _vecC.subVectors(dronePos.current, aaTurret.worldOrigin).normalize();
        const inSearchBeam = distToAA < 145 && _aaBeamDir.dot(_vecC) > Math.cos(0.24);

        // Occlusion check behind Enemy Hangars when flying low
        let occludedByObstacle = false;
        if (distToAA < 260) {
          _ray.set(aaTurret.worldOrigin, _vecC);
          for (const asset of baseAssetsRef.current) {
            if (asset.destroyed || asset.kind !== 'hangar') continue;
            if (_ray.intersectBox(asset.box, _hitPoint)) {
              if (_hitPoint.distanceTo(aaTurret.worldOrigin) < distToAA - 1.5) {
                occludedByObstacle = true;
                break;
              }
            }
          }
        }

        let detectedByAA = false;
        if (state === 'flying' && distToAA < 250 && !occludedByObstacle) {
          if (altAGL > 12) {
            detectedByAA = true;
            aaLockSourceRef.current = 'altitude';
          } else if (aaLockSourceRef.current === 'altitude') {
            detectedByAA = false;
            aaLockSourceRef.current = 'none';
          } else if (aaLockSourceRef.current === 'beam') {
            detectedByAA = altAGL > 6.5 && inSearchBeam;
            if (!detectedByAA) aaLockSourceRef.current = 'none';
          } else if (inSearchBeam && altAGL > 6.5) {
            detectedByAA = true;
            aaLockSourceRef.current = 'beam';
          }
        } else {
          aaLockSourceRef.current = 'none';
        }

        const beamMat = aaTurret.beamCone.material as THREE.MeshBasicMaterial;
        const lensMat = aaTurret.lensMesh.material as THREE.MeshBasicMaterial;
        let nextAaAlert: 'idle' | 'tracking' | 'firing' = 'idle';
        let isCramFiringNow = false;

        aaTurret.radarGroup.rotation.y += dt * (detectedByAA ? 6.5 : 1.8);

        if (detectedByAA) {
          const dx = dronePos.current.x - aaTurret.worldOrigin.x;
          const dy = dronePos.current.y - aaTurret.worldOrigin.y;
          const dz = dronePos.current.z - aaTurret.worldOrigin.z;
          const horiz = Math.hypot(dx, dz) || 1;
          const desiredYaw = Math.atan2(-dx, -dz);
          const desiredPitch = THREE.MathUtils.clamp(Math.atan2(dy, horiz), -0.1, 1.35);

          aaTurret.yawGroup.rotation.y = smoothTurn(aaTurret.yawGroup.rotation.y, desiredYaw, 5.6, dt);
          aaTurret.pitchGroup.rotation.x = THREE.MathUtils.damp(aaTurret.pitchGroup.rotation.x, desiredPitch, 5.8, dt);

          // Subtle orange/red spotlight beam so screen stays clear & readable
          const isNightMode = !thermalModeRef.current && weatherModeRef.current === 'night';
          aaTurret.spotLight.color.setHex(0xff5228);
          aaTurret.spotLight.intensity = isNightMode ? 88 : 28;
          beamMat.color.setHex(0xff5228);
          beamMat.opacity = isNightMode ? 0.16 : 0.1;
          lensMat.color.setHex(0xff5c2b);

          aaLockTimerRef.current += dt;
          const isFiringPhase = aaLockTimerRef.current >= 1.5;
          nextAaAlert = isFiringPhase ? 'firing' : 'tracking';

          // Cockpit RWR warning chirp
          aaRwrTimerRef.current -= dt;
          if (aaRwrTimerRef.current <= 0) {
            aaRwrTimerRef.current = isFiringPhase ? 0.34 : 0.62;
            if (soundEnabledRef.current) soundManager.playRWRWarning(isFiringPhase);
          }

          if (isFiringPhase) {
            isCramFiringNow = true;
            aaGatlingSpinRef.current = THREE.MathUtils.damp(aaGatlingSpinRef.current, 52, 12, dt);

            // Continuous C-RAM "BRRRRRRRT" roar
            if (soundEnabledRef.current) soundManager.updateCRAMFire(true, distToAA);

            // Continuous muzzle smoke stream from rotating Vulcan barrels
            aaSmokeAccumRef.current += dt;
            if (aaSmokeAccumRef.current >= 0.08 && aaTurret.muzzleTips[0]) {
              aaSmokeAccumRef.current = 0;
              aaTurret.muzzleTips[0].getWorldPosition(_vecA);
              spawnSmokePuff(_vecA, false, 1.65, 1.15, 0.45, 2.2, 0.65, 0x76797d);
            }

            // Ultra-high cadence (~30 rounds/sec) stream of incandescent yellow/red tracers
            aaFireCooldownRef.current -= dt;
            if (
              aaFireCooldownRef.current <= 0 &&
              tracerGeoRef.current &&
              tracerAaTrailGeoRef.current &&
              tracerAaCoreMatRef.current &&
              tracerAaYellowMatRef.current &&
              tracerAaTrailMatRef.current
            ) {
              aaFireCooldownRef.current = 0.034;

              // Flickering Gatling muzzle flash star
              if (aaTurret.muzzleFlashes[0]) {
                const mf = aaTurret.muzzleFlashes[0];
                mf.visible = true;
                mf.rotation.z = Math.random() * Math.PI * 2;
                const sc = 0.85 + Math.random() * 0.55;
                mf.scale.set(sc, sc, 2.4 + Math.random() * 1.1);
                aaFlashTimersRef.current[0] = 0.045;
              }

              if (aaTurret.muzzleTips[0] && tracersRef.current.length < 85) {
                aaTurret.muzzleTips[0].getWorldPosition(_vecA);
                const roundNum = aaRoundIdxRef.current++;
                const coreMat = roundNum % 2 === 0 ? tracerAaYellowMatRef.current : tracerAaCoreMatRef.current;
                const bolt = new THREE.Mesh(tracerGeoRef.current, coreMat);
                bolt.scale.set(1.35, 1.35, 1.65);

                // Add glowing additive streak on every 2nd round for a dense tracer stream with peak FPS
                if (roundNum % 2 === 0) {
                  const trail = new THREE.Mesh(tracerAaTrailGeoRef.current, tracerAaTrailMatRef.current);
                  trail.position.z = -3.4;
                  bolt.add(trail);
                }

                bolt.position.copy(_vecA);
                const droneSpeed = droneVel.current.length();
                const spread = 2.4 + Math.min(18, droneSpeed * 0.34);
                _vecB.set(
                  dronePos.current.x + (Math.random() - 0.5) * spread,
                  dronePos.current.y + (Math.random() - 0.5) * spread * 0.72,
                  dronePos.current.z + (Math.random() - 0.5) * spread,
                );
                bolt.lookAt(_vecB);
                const dir = _vecC.subVectors(_vecB, bolt.position).normalize().multiplyScalar(240).clone();
                scene.add(bolt);
                tracersRef.current.push({ mesh: bolt, vel: dir, age: 0, maxAge: 1.45, isHeavy: true });
              }
            }
          } else {
            // Spooling up Gatling rotor during 1.5s radar lock!
            aaGatlingSpinRef.current = THREE.MathUtils.damp(aaGatlingSpinRef.current, 16, 6, dt);
          }
        } else {
          aaLockTimerRef.current = 0;
          aaRwrTimerRef.current = 0;
          aaSmokeAccumRef.current = 0;
          nextAaAlert = 'idle';
          aaGatlingSpinRef.current = THREE.MathUtils.damp(aaGatlingSpinRef.current, 0, 4.5, dt);

          const isNightMode = !thermalModeRef.current && weatherModeRef.current === 'night';
          aaTurret.spotLight.color.setHex(0xfff2c2);
          aaTurret.spotLight.intensity = isNightMode ? 86 : 28;
          beamMat.color.setHex(0xfff2c2);
          beamMat.opacity = isNightMode ? 0.14 : 0.08;
          lensMat.color.setHex(0xfff2c2);

          const sweepYaw = Math.sin(now * 0.00055) * 2.15;
          const sweepPitch = 0.34 + Math.sin(now * 0.0011) * 0.18;
          aaTurret.yawGroup.rotation.y = smoothTurn(aaTurret.yawGroup.rotation.y, sweepYaw, 2.2, dt);
          aaTurret.pitchGroup.rotation.x = THREE.MathUtils.damp(aaTurret.pitchGroup.rotation.x, sweepPitch, 3.2, dt);
        }

        if (!isCramFiringNow || !soundEnabledRef.current) {
          soundManager.updateCRAMFire(false, 999);
        }

        if (aaGatlingSpinRef.current > 0.05) {
          aaTurret.gatlingSpinGroup.rotation.z += aaGatlingSpinRef.current * dt;
        }

        if (nextAaAlert !== aaRadarAlertRef.current) {
          if (aaRadarAlertRef.current === 'idle' && (nextAaAlert === 'tracking' || nextAaAlert === 'firing') && soundEnabledRef.current) {
            soundManager.speakTactical(
              'Alerta crítica, radar enemigo fijado. Descienda por debajo de doce metros de inmediato.',
              {
                priority: true,
                cooldownMs: 7000,
                key: 'aa_lock',
              },
            );
          }
          aaRadarAlertRef.current = nextAaAlert;
          setAaRadarAlert(nextAaAlert);
        }
      } else if (aaRadarAlertRef.current !== 'idle') {
        aaRadarAlertRef.current = 'idle';
        setAaRadarAlert('idle');
      }

      // Enemy AA / APC Surface-to-Air Guided Missiles (divertible with BENGALAS / CHAFF)
      if (state === 'flying') {
        samFireCooldownRef.current -= dt;
        const droneAglSam = dronePos.current.y - groundHeightAt(dronePos.current.x, dronePos.current.z);
        if (samFireCooldownRef.current <= 0 && enemyMissilesRef.current.length < 2 && droneAglSam > 10) {
          let launchPos: THREE.Vector3 | null = null;
          const distBaseAA = dronePos.current.distanceTo(aaTurret.worldOrigin);
          if (!aaDestroyedRef.current && distBaseAA > 65 && distBaseAA < 380) {
            launchPos = aaTurret.worldOrigin.clone();
            launchPos.y += 2.2;
          } else {
            for (const t of targetsRef.current) {
              if (t.destroyed || t.breached || t.type !== 'apc') continue;
              const apcD = dronePos.current.distanceTo(_vecA.set(t.position.x, t.position.y + 3, t.position.z));
              if (apcD > 70 && apcD < 245) {
                launchPos = new THREE.Vector3(t.position.x, t.position.y + 3.4, t.position.z);
                break;
              }
            }
          }

          if (launchPos) {
            samFireCooldownRef.current = Math.max(7.0, 12.5 - waveRef.current * 0.75);
            const samMesh = buildReaperMissile();
            if (
              missilePlumeGeoRef.current &&
              missilePlumeCoreGeoRef.current &&
              missilePlumeMatRef.current &&
              missilePlumeCoreMatRef.current
            ) {
              const outerPlume = new THREE.Mesh(missilePlumeGeoRef.current, missilePlumeMatRef.current);
              outerPlume.position.z = 0.78;
              samMesh.add(outerPlume);
              const corePlume = new THREE.Mesh(missilePlumeCoreGeoRef.current, missilePlumeCoreMatRef.current);
              corePlume.position.z = 0.64;
              samMesh.add(corePlume);
            }
            samMesh.scale.setScalar(1.3);
            samMesh.position.copy(launchPos);
            const initDir = _vecB
              .subVectors(dronePos.current, launchPos)
              .add(new THREE.Vector3(0, 16, 0))
              .normalize();
            const samVel = initDir.multiplyScalar(58).clone();
            samMesh.lookAt(_vecC.copy(launchPos).sub(samVel));
            scene.add(samMesh);

            enemyMissilesRef.current.push({
              mesh: samMesh,
              vel: samVel,
              age: 0,
              smokeAccum: 0,
              diverted: false,
              decoyTargetPos: null,
            });
            spawnSmokePuff(launchPos, true, 3.2, 0.3, 0.95, 2.2, 0.8, 0xffaa3a);
            spawnSmokePuff(launchPos, false, 3.0, 1.4, 0.75, 2.4, 1.0, 0xd8dce0);

            if (soundEnabledRef.current) {
              soundManager.playMissileIncomingAlert();
              soundManager.speakTactical('¡Alerta, misil antiaéreo en aproximación! ¡Despliegue bengalas!', {
                priority: true,
                cooldownMs: 5500,
                key: 'sam_incoming',
              });
            }
          } else {
            samFireCooldownRef.current = 1.6;
          }
        }
      }

      // Animate Enemy Base radar, flag flutter, searchlight sweep & blinking beacons
      militaryBase.radarDish.rotation.y += dt * 0.85;
      militaryBase.flagMesh.rotation.y = Math.sin(now * 0.0032) * 0.14;
      for (let i = 0; i < militaryBase.beacons.length; i++) {
        const b = militaryBase.beacons[i];
        const pulse = Math.sin(now * 0.0065 + i * 1.3);
        const on = pulse > 0.15;
        b.scale.setScalar(on ? 1.25 : 0.72);
        const bMat = b.material as THREE.MeshBasicMaterial;
        bMat.color.setHex(on ? (baseAlertRef.current ? 0xff453a : 0xff2b20) : 0x5c110d);
      }
      for (let i = 0; i < militaryBase.searchlights.length; i++) {
        const baseYaw = [0.42, -0.42, 2.6, -2.6][i] ?? 0;
        militaryBase.searchlights[i].rotation.y = baseYaw + Math.sin(now * 0.00055 + i * 1.7) * 0.28;
      }

      // Convoy Interception Check: alert when enemy armor nears gate or drives toward hangars; escape inside hangar costs bonus & mission pts
      if (state === 'flying' || state === 'observing') {
        let closestDistToGate: number | null = null;
        let breachedNow = false;
        for (const target of targetsRef.current) {
          if (target.destroyed || target.breached) continue;
          const distToGate = Math.max(0, target.position.z - BASE_GATE_Z);
          if (target.escaping || distToGate <= BASE_ALERT_DIST) {
            if (closestDistToGate === null || distToGate < closestDistToGate) {
              closestDistToGate = distToGate;
            }
          }
          const distToHangar =
            target.escaping && target.escapeTargetX !== undefined && target.escapeTargetZ !== undefined
              ? Math.hypot(target.escapeTargetX - target.position.x, target.escapeTargetZ - target.position.z)
              : Infinity;

          if (target.escaping && distToHangar <= 5.5 && !baseBreachedIdsRef.current.has(target.id)) {
            baseBreachedIdsRef.current.add(target.id);
            target.breached = true;
            target.escaping = false;
            target.mesh.visible = false;
            cameraShakeRef.current = Math.max(cameraShakeRef.current, 0.75);
            if (soundEnabledRef.current) soundManager.playBeep(320, 0.28);

            const nextIntegrity = Math.max(0, baseIntegrityRef.current - 50);
            baseIntegrityRef.current = nextIntegrity;
            setBaseIntegrity(nextIntegrity);

            const penalizedScore = Math.max(0, scoreRef.current - 250);
            scoreRef.current = penalizedScore;
            setScore(penalizedScore);

            const remaining = targetsRef.current.filter((t) => !t.destroyed && !t.breached).length;
            setTargetsRemaining(remaining);
            setLastHitLabel('¡BLINDADO REFUGIADO EN HANGAR! -50% · -250 PTS');
            breachedNow = true;

            if (nextIntegrity <= 0) {
              soundManager.stopAll();
              setStats((st) => ({
                ...st,
                score: penalizedScore,
                targetsDestroyed: targetsRef.current.filter((t) => t.destroyed && !t.breached).length,
                wave: waveRef.current,
                waveBonus: 0,
                waveCredits: waveCreditsRef.current,
                baseIntegrity: 0,
                baseDefeated: true,
              }));
              setGameState('gameover');
              break;
            }
          }
        }
        const alertActive = closestDistToGate !== null;
        if (alertActive !== baseAlertRef.current) {
          baseAlertRef.current = alertActive;
          setBaseAlert(alertActive);
        }
        const roundedDist = closestDistToGate !== null ? Math.round(closestDistToGate) : null;
        if (roundedDist !== baseThreatDistRef.current) {
          baseThreatDistRef.current = roundedDist;
          setBaseThreatDist(roundedDist);
        }
        if (breachedNow && baseIntegrityRef.current > 0) {
          const remaining = targetsRef.current.filter((t) => !t.destroyed && !t.breached).length;
          if (remaining === 0) {
            soundManager.stopAll();
            setStats((st) => ({
              ...st,
              score: scoreRef.current,
              wave: waveRef.current,
              waveBonus: baseIntegrityRef.current < 100 ? 0 : waveRef.current * 500,
              waveCredits: waveCreditsRef.current,
              baseIntegrity: baseIntegrityRef.current,
              baseDefeated: false,
            }));
            setGameState('victory');
          }
        }
      }

      // Animate 14 enemy soldiers (trench patrol, convoy escort, aim skyward & fire AA tracers < 80m, knockback physics on hit)
      for (const s of soldiersRef.current) {
        // Knockback fall physics for soldiers struck by drone/explosion
        if (s.dead) {
          s.deathAge = (s.deathAge ?? 0) + dt;
          if (s.deathVel) {
            s.deathVel.y -= 24 * dt;
            s.mesh.position.addScaledVector(s.deathVel, dt);
            const floorY = groundHeightAt(s.mesh.position.x, s.mesh.position.z) + 0.14;
            if (s.mesh.position.y <= floorY) {
              s.mesh.position.y = floorY;
              s.deathVel.y *= -0.25;
              s.deathVel.x *= 0.62;
              s.deathVel.z *= 0.62;
              if (Math.abs(s.deathVel.y) < 0.8 && Math.hypot(s.deathVel.x, s.deathVel.z) < 0.5) {
                s.deathVel.set(0, 0, 0);
              }
            }
          }
          if (s.deathRotVel) {
            const settle = s.deathAge < 0.9 ? 1 : Math.max(0, 1 - (s.deathAge - 0.9) * 1.4);
            s.bodyGroup.rotation.x = THREE.MathUtils.lerp(s.bodyGroup.rotation.x, -Math.PI * 0.48, Math.min(1, dt * 6.5));
            s.bodyGroup.rotation.z += s.deathRotVel.z * dt * settle * 0.35;
          }
          s.bodyGroup.position.y = THREE.MathUtils.lerp(s.bodyGroup.position.y, 0.08, Math.min(1, dt * 6));
          continue;
        }

        if (s.muzzleFlashTimer > 0) {
          s.muzzleFlashTimer -= dt;
          if (s.muzzleFlashTimer <= 0) s.muzzleFlash.visible = false;
        }

        const prevX = s.mesh.position.x;
        const prevZ = s.mesh.position.z;

        const distToDrone = s.mesh.position.distanceTo(dronePos.current);
        // Watchtower guards engage at longer range (115m) and hold position on tower deck
        const engaging = state === 'flying' && distToDrone < (s.fixedElevationY !== undefined ? 115 : 80);
        const alertReact = state === 'flying' && distToDrone < 55;
        s.inCover = alertReact && !s.escortTargetId && s.fixedElevationY === undefined;

        let desiredAnim: 'idle' | 'walk' | 'run' = 'walk';
        let isCrouching = false;

        if (s.escortTargetId && s.escortOffset) {
          const escortTarget = targetsRef.current.find((t) => t.id === s.escortTargetId);
          if (escortTarget && !escortTarget.destroyed) {
            // Sprint wider outward when drone swoops very close (< 55m), otherwise walk with convoy
            const spreadMult = alertReact ? 1.55 : 1.0;
            const tx = escortTarget.position.x + s.escortOffset.x * spreadMult;
            const tz = escortTarget.position.z + s.escortOffset.z + (alertReact ? 2.8 : 0);
            const dxMove = tx - s.mesh.position.x;
            const dzMove = tz - s.mesh.position.z;
            const moveDist = Math.hypot(dxMove, dzMove);
            const lerpRate = alertReact ? 4.2 : 2.6;
            s.mesh.position.x = THREE.MathUtils.lerp(s.mesh.position.x, tx, Math.min(1, dt * lerpRate));
            s.mesh.position.z = THREE.MathUtils.lerp(s.mesh.position.z, tz, Math.min(1, dt * lerpRate));
            s.mesh.position.y = groundHeightAt(s.mesh.position.x, s.mesh.position.z);
            s.phase += dt * (alertReact ? 4.4 : 2.8);
            desiredAnim = alertReact && moveDist > 0.3 ? 'run' : 'walk';
            if (!engaging && moveDist > 0.12) {
              s.mesh.rotation.y = smoothTurn(s.mesh.rotation.y, Math.atan2(-dxMove, -dzMove), 8.5, dt);
            }
          } else {
            s.mesh.position.y = groundHeightAt(s.mesh.position.x, s.mesh.position.z);
            desiredAnim = 'idle';
          }
        } else if (s.inCover) {
          const distXZ = Math.hypot(s.coverPos.x - s.mesh.position.x, s.coverPos.z - s.mesh.position.z);
          if (distXZ > 0.75) {
            // Sprint rapidly toward trench duckboards & sandbag parapet
            const dxC = s.coverPos.x - s.mesh.position.x;
            const dzC = s.coverPos.z - s.mesh.position.z;
            const stepLen = Math.min(distXZ, dt * 4.9);
            s.mesh.position.x += (dxC / distXZ) * stepLen;
            s.mesh.position.z += (dzC / distXZ) * stepLen;
            const groundY = groundHeightAt(s.mesh.position.x, s.mesh.position.z);
            const trenchBlend = 1 - THREE.MathUtils.clamp((distXZ - 0.75) / 2.2, 0, 1);
            s.mesh.position.y = THREE.MathUtils.lerp(groundY, s.coverPos.y, trenchBlend);
            desiredAnim = 'run';
            if (!engaging) {
              s.mesh.rotation.y = smoothTurn(s.mesh.rotation.y, Math.atan2(-dxC, -dzC), 10, dt);
            }
          } else {
            // Planted flush on wooden duckboards (coverPos.y = gy + 0.18), crouched behind sandbags
            s.mesh.position.y = s.coverPos.y;
            isCrouching = true;
            desiredAnim = 'idle';
          }
        } else {
          // Normal patrol (seated accurately on groundHeightAt or watchtower deck fixedElevationY)
          s.phase += dt * s.patrolSpeed;
          const targetZ = s.homePos.z + Math.sin(s.phase * 0.45) * s.patrolOffset;
          const dx = s.homePos.x - s.mesh.position.x;
          const dz = targetZ - s.mesh.position.z;
          s.mesh.position.x = THREE.MathUtils.lerp(s.mesh.position.x, s.homePos.x, Math.min(1, dt * 1.5));
          s.mesh.position.z = targetZ;
          s.mesh.position.y = s.fixedElevationY ?? groundHeightAt(s.mesh.position.x, s.mesh.position.z);
          desiredAnim = !engaging && Math.hypot(dx, dz) > 0.004 ? 'walk' : 'idle';
          if (!engaging && Math.hypot(dx, dz) > 0.005) {
            s.mesh.rotation.y = smoothTurn(s.mesh.rotation.y, Math.atan2(-dx, -dz), 7.5, dt);
          }
        }

        // Measure actual horizontal ground speed to synchronize AnimationMixer stride without foot skating
        const moveSpeed = Math.hypot(s.mesh.position.x - prevX, s.mesh.position.z - prevZ) / Math.max(dt, 0.001);
        if (desiredAnim === 'run' && moveSpeed < 0.25) desiredAnim = 'idle';
        if (desiredAnim === 'walk' && moveSpeed < 0.1) desiredAnim = 'idle';

        s.coverBlend = THREE.MathUtils.damp(s.coverBlend, isCrouching ? 1 : 0, isCrouching ? 6.0 : 2.5, dt);

        // Aim rifle upward toward the sky when drone is inside 80m!
        if (engaging) {
          const dx = dronePos.current.x - s.mesh.position.x;
          const dz = dronePos.current.z - s.mesh.position.z;
          const dy = dronePos.current.y - (s.mesh.position.y + 1.45);
          const horiz = Math.hypot(dx, dz) || 1;
          // Turn toward drone when firing/idle; keep facing forward while darting to cover
          if (desiredAnim !== 'run' || distToDrone < 38) {
            s.mesh.rotation.y = smoothTurn(s.mesh.rotation.y, Math.atan2(-dx, -dz), 9.0, dt);
          }
          const aimPitch = Math.max(0.15, Math.min(1.25, Math.atan2(dy, horiz)));
          s.aimPitch = THREE.MathUtils.damp(s.aimPitch ?? -0.06, aimPitch, 8, dt);
          s.rightArm.rotation.x = s.aimPitch;
          if (!s.isGltf) {
            s.leftArm.rotation.x = THREE.MathUtils.damp(s.leftArm.rotation.x, 1.18 + s.aimPitch * 0.68, 8, dt);
          }

          // Staggered anti-air rifle bursts with muzzle flash + yellow/red tracers
          s.fireCooldown -= dt;
          if (s.fireCooldown <= 0 && tracerGeoRef.current && tracerYellowMatRef.current && tracerRedMatRef.current) {
            if (s.burstLeft <= 0) {
              s.burstLeft = 2;
              s.fireCooldown = 1.6 + Math.random() * 2.4;
              if (soundEnabledRef.current) soundManager.playGunfireBurst(distToDrone, false);
            } else {
              s.burstLeft -= 1;
              s.fireCooldown = 0.14;
              s.muzzleFlash.visible = true;
              s.muzzleFlashTimer = 0.065;
              if (tracersRef.current.length < 36) {
                const mat = Math.random() > 0.35 ? tracerYellowMatRef.current : tracerRedMatRef.current;
                const bolt = new THREE.Mesh(tracerGeoRef.current, mat);
                s.muzzleFlash.getWorldPosition(_vecA);
                bolt.position.copy(_vecA);
                const droneSpeed = droneVel.current.length();
                // Flying fast (>25 m/s) or maneuvering makes tracers miss wide!
                const spread = 2.8 + Math.min(20, droneSpeed * 0.42);
                _vecB.set(
                  dronePos.current.x + (Math.random() - 0.5) * spread,
                  dronePos.current.y + (Math.random() - 0.5) * spread * 0.75,
                  dronePos.current.z + (Math.random() - 0.5) * spread,
                );
                bolt.lookAt(_vecB);
                const dir = _vecC.subVectors(_vecB, bolt.position).normalize().multiplyScalar(168).clone();
                scene.add(bolt);
                tracersRef.current.push({ mesh: bolt, vel: dir, age: 0, maxAge: 1.35, isHeavy: false });
              }
            }
          }
        } else {
          // Low-ready tactical rifle carry while patrolling or running
          s.aimPitch = THREE.MathUtils.damp(s.aimPitch ?? -0.06, -0.06, 5, dt);
          s.rightArm.rotation.x = s.aimPitch;
          if (!s.isGltf) {
            s.leftArm.rotation.x = THREE.MathUtils.damp(s.leftArm.rotation.x, 1.18, 5, dt);
          }
        }

        // Drive independent GLB AnimationMixer synchronized directly to actual movement velocity
        if (s.isGltf && s.mixer) {
          const animSpeed =
            desiredAnim === 'run'
              ? THREE.MathUtils.clamp(moveSpeed / 4.2, 0.55, 1.75)
              : desiredAnim === 'walk'
                ? THREE.MathUtils.clamp(moveSpeed / 1.85, 0.38, 1.85)
                : 1.0;
          setSoldierAction(s, desiredAnim, 0.2, animSpeed);
          s.mixer.update(dt);
          // Apply two-handed shoulder/foregrip pose & upper-torso skyward aim on top of mixer pose
          applyTwoHandedRiflePose(s, s.aimPitch ?? -0.06, engaging);
        } else {
          const walkSwing = isCrouching || desiredAnim === 'idle'
            ? 0
            : Math.sin(s.phase * (desiredAnim === 'run' ? 6.2 : 3.6)) * (desiredAnim === 'run' ? 0.65 : 0.42);
          s.leftLeg.rotation.x = walkSwing;
          s.rightLeg.rotation.x = -walkSwing;
        }
        // Gentle crouch offset (-0.34m) keeps feet grounded and glowing helmet/shoulders visible behind sandbags
        s.bodyGroup.position.y = THREE.MathUtils.lerp(0, -0.34, s.coverBlend);
        s.bodyGroup.rotation.x = THREE.MathUtils.lerp(0, s.isGltf ? 0.34 : 0.3, s.coverBlend);
      }

      // Update enemy AA tracer bolts & tactical slow/straight-flight hit risk
      if (hitJamTimerRef.current > 0) {
        hitJamTimerRef.current = Math.max(0, hitJamTimerRef.current - dt);
      }
      for (let i = tracersRef.current.length - 1; i >= 0; i--) {
        const tr = tracersRef.current[i];
        tr.age += dt;
        tr.mesh.position.addScaledVector(tr.vel, dt);

        if (state === 'flying') {
          const trDist = tr.mesh.position.distanceTo(dronePos.current);
          if (trDist < 2.8) {
            scene.remove(tr.mesh);
            tracersRef.current.splice(i, 1);

            // Tracer impact inflicts structural damage, battery drain, LQ static glitch & spark shower
            const dmg = tr.isHeavy ? 0.16 : 0.10;
            const nextIntegrity = Math.max(0, droneIntegrityRef.current - dmg);
            droneIntegrityRef.current = nextIntegrity;
            setDroneIntegrity(nextIntegrity);
            setDamageHitFlash(true);
            window.setTimeout(() => setDamageHitFlash(false), 180);

            const batLoss = tr.isHeavy ? 0.04 : 0.02;
            batteryRef.current = Math.max(0.05, batteryRef.current - batLoss);
            hitJamTimerRef.current = tr.isHeavy ? 1.05 : 0.65;
            cameraShakeRef.current = Math.max(cameraShakeRef.current, tr.isHeavy ? 0.58 : 0.36);

            // Burst metallic sparks & dark puff right off the damaged drone airframe
            if (debrisGeoRef.current && sparkMatRef.current) {
              for (let sp = 0; sp < 9; sp++) {
                const spark = new THREE.Mesh(debrisGeoRef.current, sparkMatRef.current);
                spark.position.copy(dronePos.current);
                const ss = 0.22 + Math.random() * 0.24;
                spark.scale.set(ss, ss * 0.35, ss);
                scene.add(spark);
                const theta = Math.random() * Math.PI * 2;
                const spd = 7 + Math.random() * 14;
                debrisParticlesRef.current.push({
                  mesh: spark,
                  vel: new THREE.Vector3(Math.cos(theta) * spd, 2 + Math.random() * 7, Math.sin(theta) * spd),
                  rotVel: new THREE.Vector3(Math.random() * 16, Math.random() * 16, Math.random() * 16),
                  age: 0,
                  maxAge: 0.45 + Math.random() * 0.35,
                });
              }
            }
            spawnSmokePuff(dronePos.current, false, 1.4, 0.7, 0.72, 1.2, 0.6, 0x1b1a19);

            if (soundEnabledRef.current) {
              soundManager.playBulletHit();
              if (nextIntegrity > 0 && nextIntegrity <= 0.65 && !damageWarnedRef.current) {
                damageWarnedRef.current = true;
                soundManager.speakTactical('Impacto antiaéreo recibido. Daños en motor y estabilización.', {
                  priority: true,
                  cooldownMs: 6000,
                  key: 'drone_damaged',
                });
              }
            }
            if (nextIntegrity <= 0) {
              triggerImpactSequence(dronePos.current.clone(), null);
            }
            continue;
          }
          if (!tr.whizzed && trDist < 12.5) {
            tr.whizzed = true;
            if (soundEnabledRef.current) soundManager.playBulletWhiz(trDist);
          }
        }

        if (tr.age >= tr.maxAge || tr.mesh.position.y < groundHeightAt(tr.mesh.position.x, tr.mesh.position.z)) {
          scene.remove(tr.mesh);
          tracersRef.current.splice(i, 1);
        }
      }

      // Menu showcase gentle orbit around convoy
      if (state === 'menu') {
        const orbitT = now * 0.00018;
        camera.position.set(Math.sin(orbitT) * 28, 16 + Math.sin(orbitT * 2) * 2, Math.cos(orbitT) * 34 + 6);
        camera.lookAt(0, 2.5, -24);
        if (activeRig) activeRig.group.visible = false;
        if (bombRingMeshRef.current) bombRingMeshRef.current.visible = false;
        wingTrailL.mesh.visible = false;
        wingTrailR.mesh.visible = false;
      }

      // Active FPV Flight Simulation
      if (state === 'flying') {
        // Combine touch joysticks + keyboard fallback
        const keys = keysRef.current;
        const kbThrottle = (keys.has('e') ? 1 : 0) - (keys.has('q') ? 1 : 0);
        const kbYaw = (keys.has('d') ? 1 : 0) - (keys.has('a') ? 1 : 0);
        const kbPitch = (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0);
        const kbRoll = (keys.has('arrowright') ? 1 : 0) - (keys.has('arrowleft') ? 1 : 0);

        const throttle = THREE.MathUtils.clamp(leftStickRef.current.throttle + kbThrottle, -1, 1);
        const yawInput = THREE.MathUtils.clamp(leftStickRef.current.yaw + kbYaw, -1, 1);
        const pitchInput = THREE.MathUtils.clamp(rightStickRef.current.pitch + kbPitch, -1, 1);
        const rollInput = THREE.MathUtils.clamp(rightStickRef.current.roll + kbRoll, -1, 1);

        prevDronePos.current.copy(dronePos.current);

        // Auto-release explicit HOVER lock if pilot moves sticks
        if (
          hoverActiveRef.current &&
          (Math.abs(throttle) > 0.05 || Math.abs(pitchInput) > 0.05 || Math.abs(rollInput) > 0.05 || isDivingRef.current)
        ) {
          hoverActiveRef.current = false;
          setHoverActive(false);
        }

        // Battery drain scales with wave difficulty & LiPo battery upgrade (Lv 1..3)
        const drainScale = (1 + (waveRef.current - 1) * 0.12) * getBatteryDrainMultiplier(upgrades.battery);
        batteryRef.current = Math.max(0, batteryRef.current - dt * (isDivingRef.current ? 0.024 : 0.011) * drainScale);
        if (!lowBatteryWarnedRef.current && batteryRef.current > 0 && batteryRef.current < 0.2) {
          lowBatteryWarnedRef.current = true;
          if (soundEnabledRef.current) {
            soundManager.speakTactical('Nivel de batería crítico. Regrese a la base.', {
              priority: true,
              key: 'low_bat',
            });
          }
        }
        if (batteryRef.current <= 0) {
          triggerImpactSequence(dronePos.current.clone(), null);
        }

        // Terminal Dive Assist (while holding STRIKE)
        let activeLockTarget: Target | null = null;
        if (isDivingRef.current && lockedTargetIdRef.current) {
          activeLockTarget = targetsRef.current.find((t) => t.id === lockedTargetIdRef.current && !t.destroyed && !t.breached) ?? null;
          if (!activeLockTarget) {
            activeLockTarget = targetsRef.current.find((t) => !t.destroyed && !t.breached) ?? null;
            lockedTargetIdRef.current = activeLockTarget ? activeLockTarget.id : null;
          }
        }

        // Progressive airframe damage effects: continuous engine smoke, sparks, speed drop & control instability
        const damageLevel = Math.max(0, 1 - droneIntegrityRef.current);
        const effMaxSpeedMs = activeMaxSpeedMs * (1 - damageLevel * 0.42);
        if (damageLevel > 0.12) {
          damageSmokeAccumRef.current += dt * (0.7 + damageLevel * 2.2);
          if (damageSmokeAccumRef.current >= 0.065) {
            damageSmokeAccumRef.current = 0;
            _forward.set(0, 0, -1).applyAxisAngle(_upAxis, droneRot.current.yaw);
            _vecA.copy(dronePos.current).addScaledVector(_forward, -0.75);
            _vecA.y -= 0.18;
            spawnSmokePuff(
              _vecA,
              false,
              0.85 + damageLevel * 1.35,
              0.9 + damageLevel * 0.9,
              0.42 + damageLevel * 0.4,
              1.1 + damageLevel * 1.4,
              0.32,
              damageLevel > 0.5 ? 0x181716 : 0x3b3a38,
            );
            if (damageLevel > 0.34 && Math.random() < damageLevel * 0.55) {
              spawnSmokePuff(_vecA, true, 0.55 + damageLevel * 0.5, 0.14, 0.95, 0.4, 0.25, 0xffaa3b);
            }
          }
        }

        // Slow flare/chaff cartridge recharge when below max 4 salvos
        if (flareCountRef.current < 4 && flareReloadTimerRef.current > 0) {
          flareReloadTimerRef.current -= dt;
          if (flareReloadTimerRef.current <= 0) {
            flareCountRef.current = Math.min(4, flareCountRef.current + 1);
            setFlareCount(flareCountRef.current);
            flareReloadTimerRef.current = flareCountRef.current < 4 ? 9.0 : 0;
            if (soundEnabledRef.current) soundManager.playBeep(820, 0.05);
          }
        }

        // Turbulence wobble induced by damaged rotors / wings
        const dmgRollWobble =
          damageLevel > 0.12
            ? Math.sin(now * 0.011) * damageLevel * 0.26 + Math.cos(now * 0.024) * damageLevel * 0.14
            : 0;
        const dmgPitchWobble =
          damageLevel > 0.12 ? Math.sin(now * 0.009 + 1.1) * damageLevel * 0.14 : 0;

        if (activeType === 'reaper') {
          // Fixed-Wing UCAV Aerodynamics: constant forward cruise airspeed + coordinated pylon orbit in OBS pod mode
          const obsPylonRoll = isObservingRef.current && Math.abs(rollInput) < 0.06 && Math.abs(yawInput) < 0.06 ? -0.22 : 0;
          const steerInput = isObservingRef.current
            ? THREE.MathUtils.clamp(yawInput * 0.85, -1, 1)
            : THREE.MathUtils.clamp(rollInput + yawInput * 0.85, -1, 1);
          const targetRoll = (obsPylonRoll || -steerInput * 0.64) + dmgRollWobble * 0.8; // smooth bank up to ~36 deg
          droneRot.current.roll = THREE.MathUtils.damp(droneRot.current.roll, targetRoll, 5.2, dt);

          const turnRate = 0.96 * agilityMult * (1 - damageLevel * 0.25);
          droneRot.current.yaw += droneRot.current.roll * turnRate * dt;

          // Throttle climbs/descends; hold safe altitude >= 36m when using ventral targeting pod
          const curAgl = dronePos.current.y - groundHeightAt(dronePos.current.x, dronePos.current.z);
          const safeMinAgl = isObservingRef.current ? 36 : 14;
          const pitchDrive = isObservingRef.current ? 0 : pitchInput;
          let targetPitch = THREE.MathUtils.clamp(throttle * 0.48 - pitchDrive * 0.14 + dmgPitchWobble, -0.52, 0.52);
          if (curAgl < safeMinAgl && targetPitch < 0.08) {
            targetPitch = Math.max(targetPitch, (safeMinAgl - curAgl) * 0.035);
          }
          droneRot.current.pitch = THREE.MathUtils.damp(droneRot.current.pitch, targetPitch, 4.4, dt);

          // Steady cruise speed (never stalls, degrades gradually with damage)
          const cruiseSpeed = effMaxSpeedMs * (0.76 + Math.max(-0.14, pitchDrive * 0.24));
          _forward
            .set(0, Math.sin(droneRot.current.pitch), -Math.cos(droneRot.current.pitch))
            .applyAxisAngle(_upAxis, droneRot.current.yaw)
            .normalize();
          _vecC.copy(_forward).multiplyScalar(cruiseSpeed);
          droneVel.current.lerp(_vecC, Math.min(1, 5.2 * dt));
          dronePos.current.addScaledVector(droneVel.current, dt);

          // Auto-resupply 4 AGM missiles once rack is empty
          if (bombsLeftRef.current === 0 && bomberResupplyRef.current > 0) {
            bomberResupplyRef.current -= dt;
            if (bomberResupplyRef.current <= 0) {
              bombsLeftRef.current = 4;
              setBombsLeft(4);
              reaperMissileMeshesRef.current.forEach((m) => {
                m.visible = true;
              });
              if (soundEnabledRef.current) soundManager.playBeep(920, 0.08);
            }
          }
        } else if (isDivingRef.current && activeLockTarget && activeType !== 'bomber') {
          // Aim directly at center of turret / cope cage + small player trim
          _vecA.set(
            activeLockTarget.position.x + rollInput * 3.0,
            activeLockTarget.position.y + 3.1 + throttle * 2.5,
            activeLockTarget.position.z,
          );
          _vecB.subVectors(_vecA, dronePos.current);
          const dist = _vecB.length();
          if (dist > 0.1) _vecB.divideScalar(dist);

          // Accelerate smoothly to active drone top speed (Kamikaze dives even harder on STRIKE)
          const diveSpeedBoost = activeType === 'kamikaze' ? 1.15 : 1.0;
          _vecC.copy(_vecB).multiplyScalar(effMaxSpeedMs * diveSpeedBoost);
          droneVel.current.lerp(_vecC, Math.min(1, (activeType === 'kamikaze' ? 9.8 : 7.5) * dt));
          dronePos.current.addScaledVector(droneVel.current, dt);

          const horiz = Math.hypot(_vecB.x, _vecB.z) || 0.001;
          const desiredYaw = Math.atan2(-_vecB.x, -_vecB.z);
          const yawDiff = ((desiredYaw - droneRot.current.yaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
          const desiredPitch = Math.atan2(_vecB.y, horiz);
          droneRot.current.yaw = THREE.MathUtils.damp(droneRot.current.yaw, droneRot.current.yaw + yawDiff, activeType === 'kamikaze' ? 11.5 : 8.5, dt);
          droneRot.current.pitch = THREE.MathUtils.damp(droneRot.current.pitch, desiredPitch + dmgPitchWobble * 0.5, activeType === 'kamikaze' ? 11.5 : 8.5, dt);
          droneRot.current.roll = THREE.MathUtils.damp(droneRot.current.roll, -rollInput * (activeType === 'kamikaze' ? 0.62 : 0.4) + dmgRollWobble, 10, dt);
        } else if (isObservingRef.current) {
          // OBS Ventral EO/FLIR Pod mode: auto-stabilize multirotor platform while left stick allows climb/heading trim
          const yawRate = (activeType === 'bomber' ? 1.15 : 1.55) * agilityMult;
          droneRot.current.yaw -= yawInput * yawRate * dt;
          droneRot.current.pitch = THREE.MathUtils.damp(droneRot.current.pitch, dmgPitchWobble * 0.4, 7.5, dt);
          droneRot.current.roll = THREE.MathUtils.damp(droneRot.current.roll, dmgRollWobble * 0.4, 7.5, dt);
          droneVel.current.lerp(_vecC.set(0, 0, 0), Math.min(1, 6.5 * dt));
          dronePos.current.addScaledVector(droneVel.current, dt);
          dronePos.current.y += throttle * 20 * dt;
        } else {
          // Manual Mode 2 flight: Kamikaze gets hyper-agile racing physics & aggressive forward tilt
          const isKamikaze = activeType === 'kamikaze';
          const yawRate = (activeType === 'bomber' ? 1.3 : activeType === 'recon' ? 1.6 : 2.85) * agilityMult * (1 - damageLevel * 0.2);
          droneRot.current.yaw -= (yawInput - damageLevel * 0.14 * Math.sin(now * 0.005)) * yawRate * dt;

          const maxTilt = activeType === 'bomber' ? 0.2 : isKamikaze ? 0.78 : 0.48;
          const maxRollTilt = activeType === 'bomber' ? 0.24 : isKamikaze ? 0.82 : 0.55;
          const targetVisualPitch = -pitchInput * maxTilt + dmgPitchWobble;
          const targetVisualRoll = -rollInput * maxRollTilt + dmgRollWobble;
          droneRot.current.pitch = THREE.MathUtils.damp(droneRot.current.pitch, targetVisualPitch, isKamikaze ? 11.5 : 7.0, dt);
          droneRot.current.roll = THREE.MathUtils.damp(droneRot.current.roll, targetVisualRoll, isKamikaze ? 13.0 : 8.5, dt);

          _forward.set(0, 0, -1).applyAxisAngle(_upAxis, droneRot.current.yaw);
          _right.set(1, 0, 0).applyAxisAngle(_upAxis, droneRot.current.yaw);

          // Right stick UP -> forward up to active drone max speed; HOVER holds zero velocity
          if (hoverActiveRef.current) {
            droneVel.current.lerp(_vecC.set(0, 0, 0), Math.min(1, 9.5 * dt));
          } else {
            _vecC
              .copy(_forward)
              .multiplyScalar(pitchInput * effMaxSpeedMs)
              .addScaledVector(_right, rollInput * (activeType === 'bomber' ? 16 : isKamikaze ? 30 : 22) * agilityMult * (1 - damageLevel * 0.35));
            droneVel.current.lerp(_vecC, Math.min(1, (activeType === 'bomber' ? 3.2 : isKamikaze ? 7.8 : 4.5) * agilityMult * dt));
          }
          dronePos.current.addScaledVector(droneVel.current, dt);

          // Left stick UP -> climb, DOWN -> descend, release -> Auto-Hover (damaged motors lose climb authority slightly)
          dronePos.current.y += (throttle * (isKamikaze ? 31 : 24) * (1 - damageLevel * 0.28) - damageLevel * 1.4) * dt;
        }

        // Auto-resupply bomber grenades once rack is empty
        if (activeType === 'bomber' && bombsLeftRef.current === 0 && bomberResupplyRef.current > 0) {
          bomberResupplyRef.current -= dt;
          if (bomberResupplyRef.current <= 0) {
            bombsLeftRef.current = 3;
            setBombsLeft(3);
            bomberBombMeshesRef.current.forEach((m) => {
              m.visible = true;
            });
            if (soundEnabledRef.current) soundManager.playBeep(880, 0.08);
          }
        }

        // Clamp arena altitude ceiling & check ground crash
        const gy = groundHeightAt(dronePos.current.x, dronePos.current.z);
        if (dronePos.current.y > 140) dronePos.current.y = 140;
        if (dronePos.current.y <= gy + 1.0) {
          dronePos.current.y = gy + 1.0;
          triggerImpactSequence(dronePos.current.clone(), null);
        }

        // Exact continuous 3D Box3 collision check (prev -> curr ray segment so high speed never tunnels)
        _vecB.subVectors(dronePos.current, prevDronePos.current);
        const segLen = _vecB.length();
        let hitTarget: Target | null = null;
        if (segLen > 0.0001) {
          _ray.origin.copy(prevDronePos.current);
          _ray.direction.copy(_vecB).divideScalar(segLen);
        }

        for (const target of targetsRef.current) {
          if (target.destroyed || target.breached) continue;
          target.box.setFromObject(target.mesh);
          _expBox.copy(target.box).expandByScalar(1.5);

          if (_expBox.containsPoint(dronePos.current)) {
            hitTarget = target;
            break;
          }
          if (segLen > 0.0001 && _ray.intersectBox(_expBox, _hitPoint)) {
            if (_hitPoint.distanceTo(prevDronePos.current) <= segLen + 0.5) {
              dronePos.current.copy(_hitPoint);
              hitTarget = target;
              break;
            }
          }
        }

        if (hitTarget) {
          triggerImpactSequence(dronePos.current.clone(), hitTarget);
        } else {
          // Check parked Enemy Base vehicles & fuel depot collision
          let hitBaseAsset: BaseBonusAsset | null = null;
          for (const asset of baseAssetsRef.current) {
            if (asset.destroyed) continue;
            _expBox.copy(asset.box).expandByScalar(1.4);
            if (_expBox.containsPoint(dronePos.current)) {
              hitBaseAsset = asset;
              break;
            }
            if (segLen > 0.0001 && _ray.intersectBox(_expBox, _hitPoint)) {
              if (_hitPoint.distanceTo(prevDronePos.current) <= segLen + 0.5) {
                dronePos.current.copy(_hitPoint);
                hitBaseAsset = asset;
                break;
              }
            }
          }

          if (hitBaseAsset) {
            triggerImpactSequence(dronePos.current.clone(), null, null, hitBaseAsset);
          } else {
            // Direct infantry hitbox check (responsive 1.8m x 2.2m expanded collision box)
            let hitSoldier: Soldier | null = null;
            for (const s of soldiersRef.current) {
              if (s.dead) continue;
              if (!s.hitbox) s.hitbox = new THREE.Box3();
              s.hitbox.min.set(s.mesh.position.x - 1.25, s.mesh.position.y - 0.1, s.mesh.position.z - 1.25);
              s.hitbox.max.set(s.mesh.position.x + 1.25, s.mesh.position.y + 2.2, s.mesh.position.z + 1.25);
              if (s.hitbox.containsPoint(dronePos.current)) {
                hitSoldier = s;
                break;
              }
              if (segLen > 0.0001 && _ray.intersectBox(s.hitbox, _hitPoint)) {
                if (_hitPoint.distanceTo(prevDronePos.current) <= segLen + 0.5) {
                  dronePos.current.copy(_hitPoint);
                  hitSoldier = s;
                  break;
                }
              }
            }
            if (hitSoldier) {
              triggerImpactSequence(dronePos.current.clone(), null, hitSoldier);
            }
          }
        }

        // Update active flight camera (FPV / Bomber Downward Dropper / 3rd-person Chase)
        flightTimeRef.current += rawDt;
        const curSpeed = droneVel.current.length();
        const isChase = cameraModeRef.current === 'chase' && !isObservingRef.current;
        const kamikazeSpeedFov =
          activeType === 'kamikaze' ? 110 + (curSpeed / activeMaxSpeedMs) * 6 + (isDivingRef.current ? 4 : 0) : 105;
        const targetFov = isChase ? (activeType === 'reaper' ? 76 : 72) : activeType === 'bomber' ? 88 : activeType === 'reaper' ? 86 : kamikazeSpeedFov;
        if (Math.abs(camera.fov - targetFov) > 0.15) {
          camera.fov = THREE.MathUtils.damp(camera.fov, targetFov, 7.5, dt);
          camera.updateProjectionMatrix();
        }

        // Dynamic inertia lag so front arms & guards tilt noticeably during maneuvers
        fpvLagRef.current.roll = THREE.MathUtils.damp(fpvLagRef.current.roll, -rollInput * 0.22 - yawInput * 0.09, 8.5, dt);
        fpvLagRef.current.pitch = THREE.MathUtils.damp(fpvLagRef.current.pitch, -pitchInput * 0.12 - (isDivingRef.current ? 0.09 : 0), 8.5, dt);
        fpvLagRef.current.dip = THREE.MathUtils.damp(fpvLagRef.current.dip, -throttle * 0.036 - (isDivingRef.current ? 0.024 : 0), 8.5, dt);

        if (activeRig) {
          const droneGroup = activeRig.group;
          const hideParts = activeRig.fpvHideParts;

          if (isChase) {
            droneGroup.scale.setScalar(activeType === 'reaper' ? 1.65 : activeType === 'bomber' ? 1.5 : 1.35);
            droneGroup.position.copy(dronePos.current);
            droneGroup.rotation.order = 'YXZ';
            droneGroup.rotation.y = droneRot.current.yaw;
            droneGroup.rotation.x = droneRot.current.pitch;
            droneGroup.rotation.z = droneRot.current.roll;
            droneGroup.visible = true;
            for (let i = 0; i < hideParts.length; i++) {
              hideParts[i].visible = true;
            }

            const chaseDist =
              (activeType === 'reaper' ? 6.6 : activeType === 'bomber' ? 4.2 : 2.65) +
              (curSpeed / activeMaxSpeedMs) * (activeType === 'reaper' ? 1.1 : 0.7);
            const chaseHeight =
              (activeType === 'reaper' ? 2.15 : activeType === 'bomber' ? 2.1 : 0.98) +
              (isDivingRef.current ? 0.25 : 0);
            _forward.set(0, 0, -1).applyAxisAngle(_upAxis, droneRot.current.yaw);
            _vecA
              .copy(dronePos.current)
              .addScaledVector(_forward, -chaseDist);
            _vecA.y += chaseHeight - droneRot.current.pitch * (activeType === 'reaper' ? 2.4 : 0.9);
            const chaseFloorY = groundHeightAt(_vecA.x, _vecA.z) + 1.2;
            if (_vecA.y < chaseFloorY) _vecA.y = chaseFloorY;

            const speedVib =
              curSpeed > 8
                ? Math.pow(Math.min(1.25, curSpeed / 44), 2) * (isDivingRef.current ? 0.045 : 0.02)
                : 0;
            chaseCamPosRef.current.lerp(_vecA, Math.min(1, 9.5 * dt));
            camera.position.copy(chaseCamPosRef.current);
            if (speedVib > 0) {
              camera.position.x += (Math.random() - 0.5) * speedVib * 0.65;
              camera.position.y += (Math.random() - 0.5) * speedVib * 0.65;
            }
            if (cameraShakeRef.current > 0.01) {
              camera.position.x += (Math.random() - 0.5) * cameraShakeRef.current * 0.5;
              camera.position.y += (Math.random() - 0.5) * cameraShakeRef.current * 0.5;
              cameraShakeRef.current = THREE.MathUtils.damp(cameraShakeRef.current, 0, 5, dt);
            }
            if (activeType === 'bomber') {
              _vecB.copy(dronePos.current);
              _vecB.y -= 2.2;
            } else {
              const lookAhead = activeType === 'reaper' ? 28 : 14;
              _vecB.copy(dronePos.current).addScaledVector(_forward, lookAhead);
              _vecB.y += Math.sin(droneRot.current.pitch) * lookAhead - (activeType === 'reaper' ? 0.9 : 0.35);
            }
            camera.lookAt(_vecB);
          } else {
            const speedVib =
              curSpeed > 8
                ? Math.pow(Math.min(1.25, curSpeed / 44), 2) * (isDivingRef.current ? 0.045 : 0.02)
                : 0;
            camera.position.copy(dronePos.current);
            if (speedVib > 0) {
              camera.position.x += (Math.random() - 0.5) * speedVib;
              camera.position.y += (Math.random() - 0.5) * speedVib;
            }
            if (cameraShakeRef.current > 0.01) {
              camera.position.x += (Math.random() - 0.5) * cameraShakeRef.current;
              camera.position.y += (Math.random() - 0.5) * cameraShakeRef.current;
              cameraShakeRef.current = THREE.MathUtils.damp(cameraShakeRef.current, 0, 5, dt);
            }
            camera.rotation.order = 'YXZ';
            camera.rotation.y = droneRot.current.yaw;
            // Heavy Bomber uses steep downward belly camera for precision grenade drops!
            camera.rotation.x = activeType === 'bomber' ? -1.3 : droneRot.current.pitch;
            camera.rotation.z =
              (activeType === 'bomber' ? 0 : droneRot.current.roll) +
              (speedVib > 0 ? (Math.random() - 0.5) * speedVib * 0.22 : 0) +
              (cameraShakeRef.current > 0.01 ? (Math.random() - 0.5) * cameraShakeRef.current * 0.06 : 0);

            _forward.set(0, 0, -1).applyAxisAngle(_upAxis, droneRot.current.yaw);
            chaseCamPosRef.current.copy(dronePos.current).addScaledVector(_forward, -5.2);
            chaseCamPosRef.current.y += 1.9;

            if (activeType === 'bomber' || activeType === 'reaper') {
              // Hide fuselage in nose EO/IR or belly view for crystal-clear targeting sightline
              droneGroup.visible = false;
            } else {
              droneGroup.scale.setScalar(1.0);
              droneGroup.position.copy(camera.position);
              droneGroup.rotation.copy(camera.rotation);
              droneGroup.translateY(-0.25 + fpvLagRef.current.dip);
              droneGroup.translateZ(0.16);
              droneGroup.rotateZ(fpvLagRef.current.roll);
              droneGroup.rotateX(fpvLagRef.current.pitch);
              droneGroup.visible = !isObservingRef.current;
              for (let i = 0; i < hideParts.length; i++) {
                hideParts[i].visible = isObservingRef.current;
              }
            }
          }
        }

        // Animate Ultra MQ-9 Reaper mechanical surfaces, retractable gear, FLIR turret, strobes & wingtip vortices
        if (activeType === 'reaper' && reaperRigRef.current) {
          const rRig = reaperRigRef.current;

          // 1. Articulated Wing Ailerons & Inverted V-Tail Ruddervators
          const steerCmd = THREE.MathUtils.clamp(rollInput + yawInput * 0.85, -1, 1);
          rRig.aileronLeft.rotation.x = THREE.MathUtils.damp(rRig.aileronLeft.rotation.x, steerCmd * 0.48, 13, dt);
          rRig.aileronRight.rotation.x = THREE.MathUtils.damp(rRig.aileronRight.rotation.x, -steerCmd * 0.48, 13, dt);
          const pitchCmd = THREE.MathUtils.clamp(-throttle * 0.9 + pitchInput * 0.45, -1, 1);
          rRig.ruddervatorLeft.rotation.x = THREE.MathUtils.damp(
            rRig.ruddervatorLeft.rotation.x,
            pitchCmd * 0.36 - steerCmd * 0.34,
            12,
            dt,
          );
          rRig.ruddervatorRight.rotation.x = THREE.MathUtils.damp(
            rRig.ruddervatorRight.rotation.x,
            pitchCmd * 0.36 + steerCmd * 0.34,
            12,
            dt,
          );

          // 2. Retractable Tricycle Landing Gear (deployed < 11m AGL, cleanly tucked into belly at altitude)
          const curAglGear = Math.max(0, dronePos.current.y - gy);
          const targetGear = curAglGear < 11 ? 1.0 : 0.0;
          reaperGearDeployRef.current = THREE.MathUtils.damp(reaperGearDeployRef.current, targetGear, 4.2, dt);
          const gDep = reaperGearDeployRef.current;
          rRig.gearNosePivot.rotation.x = -(1 - gDep) * 1.48;
          rRig.gearLeftPivot.rotation.z = (1 - gDep) * 1.42;
          rRig.gearRightPivot.rotation.z = -(1 - gDep) * 1.42;
          rRig.landingGearGroup.visible = gDep > 0.05;

          // 3. Under-nose Rotating Spherical EO/IR FLIR Turret (tracks locked target or sweeps smoothly)
          if (activeLockTarget) {
            const dxL = activeLockTarget.position.x - dronePos.current.x;
            const dyL = activeLockTarget.position.y + 1.8 - dronePos.current.y;
            const dzL = activeLockTarget.position.z - dronePos.current.z;
            const worldYawTo = Math.atan2(-dxL, -dzL);
            const relYaw =
              (((worldYawTo - droneRot.current.yaw + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
            const targetTurretYaw = THREE.MathUtils.clamp(relYaw, -1.25, 1.25);
            const targetTurretPitch = THREE.MathUtils.clamp(Math.atan2(dyL, Math.hypot(dxL, dzL) || 1), -0.95, 0.25);
            rRig.eoTurret.rotation.y = THREE.MathUtils.damp(rRig.eoTurret.rotation.y, targetTurretYaw, 6.5, dt);
            rRig.eoBallPivot.rotation.x = THREE.MathUtils.damp(rRig.eoBallPivot.rotation.x, targetTurretPitch, 6.5, dt);
          } else {
            rRig.eoTurret.rotation.y = THREE.MathUtils.damp(
              rRig.eoTurret.rotation.y,
              Math.sin(now * 0.0011) * 0.55,
              4.0,
              dt,
            );
            rRig.eoBallPivot.rotation.x = THREE.MathUtils.damp(
              rRig.eoBallPivot.rotation.x,
              -0.24 + Math.cos(now * 0.0008) * 0.08,
              4.0,
              dt,
            );
          }

          // 4. Aviation Double-Flash Anti-Collision Strobes & Wingtip Nav Lights (HDR values for UnrealBloomPass)
          const strobeCycle = (now * 0.001) % 1.45;
          const strobeOn = strobeCycle < 0.065 || (strobeCycle > 0.16 && strobeCycle < 0.225);
          for (let sm = 0; sm < rRig.strobeWhiteMats.length; sm++) {
            if (strobeOn) {
              rRig.strobeWhiteMats[sm].color.setRGB(3.4, 3.5, 3.8);
            } else {
              rRig.strobeWhiteMats[sm].color.setRGB(0.14, 0.16, 0.2);
            }
          }
          const navPulse = 0.8 + 0.22 * Math.sin(now * 0.004);
          rRig.navRedMat.color.setRGB(2.5 * navPulse, 0.16 * navPulse, 0.1 * navPulse);
          rRig.navGreenMat.color.setRGB(0.1 * navPulse, 2.4 * navPulse, 0.65 * navPulse);

          // 5. Dual velocity-blurred pusher disc opacity scaling with airspeed
          const speedRatio = THREE.MathUtils.clamp(curSpeed / Math.max(1, activeMaxSpeedMs), 0.25, 1.1);
          if (rRig.blurDiscs.length >= 2) {
            (rRig.blurDiscs[0].material as THREE.MeshBasicMaterial).opacity = 0.28 + speedRatio * 0.34;
            (rRig.blurDiscs[1].material as THREE.MeshBasicMaterial).opacity = 0.14 + speedRatio * 0.22;
            rRig.blurDiscs[1].rotation.y -= dt * 18 * speedRatio;
          }

          // 6. Wingtip condensation vortex ribbons (subtle in cruise, stronger during sharp banks/turns)
          if (rRig.group.visible && !isObservingRef.current) {
            rRig.group.updateMatrixWorld(true);
            rRig.wingTipLeft.getWorldPosition(_vecA);
            rRig.wingTipRight.getWorldPosition(_vecB);
            _right.set(1, 0, 0).applyEuler(rRig.group.rotation).normalize();
            const vortexStrength = THREE.MathUtils.clamp(
              0.24 + Math.abs(droneRot.current.roll) * 1.45 + Math.abs(droneRot.current.pitch) * 0.4,
              0.22,
              1.0,
            );

            const updateRibbon = (
              trail: typeof wingTrailL,
              tipPos: THREE.Vector3,
              shiftSample: boolean,
            ) => {
              if (!trail.initialized) {
                for (let s = 0; s < trailSegs; s++) {
                  trail.history[s].copy(tipPos);
                  trail.rightHistory[s].copy(_right);
                }
                trail.initialized = true;
              } else if (shiftSample) {
                for (let s = trailSegs - 1; s > 0; s--) {
                  trail.history[s].copy(trail.history[s - 1]);
                  trail.rightHistory[s].copy(trail.rightHistory[s - 1]);
                }
              }
              trail.history[0].copy(tipPos);
              trail.rightHistory[0].copy(_right);

              const posAttr = trail.geo.attributes.position as THREE.BufferAttribute;
              const colAttr = trail.geo.attributes.color as THREE.BufferAttribute;
              for (let s = 0; s < trailSegs; s++) {
                const tNorm = 1 - s / (trailSegs - 1);
                const halfW = (0.048 + 0.068 * vortexStrength) * Math.pow(tNorm, 0.72);
                const p = trail.history[s];
                const r = trail.rightHistory[s];
                posAttr.setXYZ(s * 2, p.x - r.x * halfW, p.y - r.y * halfW, p.z - r.z * halfW);
                posAttr.setXYZ(s * 2 + 1, p.x + r.x * halfW, p.y + r.y * halfW, p.z + r.z * halfW);
                const fade =
                  tNorm *
                  tNorm *
                  vortexStrength *
                  (weatherModeRef.current === 'night' && !thermalModeRef.current ? 0.34 : 0.88);
                colAttr.setXYZ(s * 2, fade, fade, fade);
                colAttr.setXYZ(s * 2 + 1, fade, fade, fade);
              }
              posAttr.needsUpdate = true;
              colAttr.needsUpdate = true;
              trail.mesh.visible = true;
            };

            wingTrailAccum += dt;
            const doShift = wingTrailAccum >= 0.022;
            if (doShift) wingTrailAccum = 0;
            updateRibbon(wingTrailL, _vecA, doShift);
            updateRibbon(wingTrailR, _vecB, doShift);
          } else {
            wingTrailL.mesh.visible = false;
            wingTrailR.mesh.visible = false;
          }
        } else {
          wingTrailL.mesh.visible = false;
          wingTrailR.mesh.visible = false;
        }

        // Update Bomber ground impact ring prediction
        if (bombRingMeshRef.current) {
          if (activeType === 'bomber' && !isObservingRef.current) {
            const alt = Math.max(1, dronePos.current.y - gy);
            const tFall = Math.sqrt((2 * alt) / 22);
            const px = dronePos.current.x + droneVel.current.x * 0.55 * tFall;
            const pz = dronePos.current.z + droneVel.current.z * 0.55 * tFall;
            const blastRadius = getBlastRadiusMeters(upgrades.warhead, progressRef.current.selectedWarhead);
            const ringScale = blastRadius / 7.4;
            bombRingMeshRef.current.scale.setScalar(ringScale);
            bombRingMeshRef.current.position.set(px, groundHeightAt(px, pz) + 0.35, pz);
            bombRingMeshRef.current.visible = true;
            let onTarget = false;
            for (const t of targetsRef.current) {
              if (t.destroyed || t.breached) continue;
              if (Math.hypot(t.position.x - px, t.position.z - pz) < blastRadius) {
                onTarget = true;
                break;
              }
            }
            if (!onTarget) {
              for (const asset of baseAssetsRef.current) {
                if (asset.destroyed) continue;
                _vecA.set(px, asset.position.y + 1.5, pz);
                if (asset.box.distanceToPoint(_vecA) < blastRadius + 2.0) {
                  onTarget = true;
                  break;
                }
              }
            }
            (bombRingMeshRef.current.material as THREE.MeshBasicMaterial).color.setHex(onTarget ? 0xff2b2b : 0xf59e0b);
          } else {
            bombRingMeshRef.current.visible = false;
          }
        }

        // Compute nearest alive target & Enemy Base EW Jammer RSSI drop (Recon is 100% immune; Antenna upgrades mitigate jamming!)
        let minTargetDist = Infinity;
        for (const t of targetsRef.current) {
          if (t.destroyed || t.breached) continue;
          const dist = dronePos.current.distanceTo(_vecA.set(t.position.x, t.position.y + 2, t.position.z));
          if (dist < minTargetDist) minTargetDist = dist;
        }
        const antennaFactor = getAntennaJamFactor(upgrades.antenna);
        const distToBaseJammer = dronePos.current.distanceTo(_vecA.set(-14, 14, BASE_CENTER_Z));
        const baseJamStrength =
          !jammerDestroyedRef.current && distToBaseJammer < 220
            ? THREE.MathUtils.clamp(1 - (distToBaseJammer - 45) / 175, 0, 1) * 0.72 * antennaFactor
            : 0;
        const jamPenalty = Math.max(
          minTargetDist < 32 ? (1 - minTargetDist / 32) * 0.42 * antennaFactor : 0,
          baseJamStrength,
        );
        const hitPenalty = hitJamTimerRef.current > 0 ? 0.34 * Math.max(0.55, antennaFactor) : 0;
        const altPenalty =
          dronePos.current.y - gy < 6 ? (1 - (dronePos.current.y - gy) / 6) * 0.25 * antennaFactor : 0;
        const rangeFactor = upgrades.antenna === 3 ? 3400 : upgrades.antenna === 2 ? 2750 : 2200;
        const currentRssi =
          activeType === 'recon'
            ? 1.0
            : THREE.MathUtils.clamp(
                0.98 - (dronePos.current.length() / rangeFactor) * 0.35 - jamPenalty - altPenalty - hitPenalty,
                0.12,
                0.99,
              );

        if (soundEnabledRef.current) {
          const isReaperActive = activeType === 'reaper';
          const isDivingAudio = isDivingRef.current || (isReaperActive && droneRot.current.pitch < -0.12);
          const throttleDrive = isReaperActive
            ? Math.min(
                1,
                Math.max(
                  0.22,
                  pitchInput > 0 ? 0.45 + pitchInput * 0.55 : Math.abs(throttle) * 0.35,
                  droneRot.current.pitch < -0.08 ? Math.min(1, (-droneRot.current.pitch) * 2.1) : 0,
                ),
              )
            : Math.min(1, Math.hypot(pitchInput, throttle) + (isDivingRef.current ? 0.65 : 0));
          soundManager.updateEngine(
            throttleDrive,
            curSpeed,
            currentRssi,
            isDivingAudio,
            isReaperActive,
          );
        }

        // Stabilized Ventral Belly Targeting Pod Camera (OBS mode during active flight)
        if (isObservingRef.current) {
          if (activeRig) activeRig.group.visible = false;
          if (obsManualSlewRef.current > 0) {
            obsManualSlewRef.current = Math.max(0, obsManualSlewRef.current - dt);
          }
          const isStickSlewing = Math.abs(rollInput) > 0.08 || Math.abs(pitchInput) > 0.08;
          if (isStickSlewing) {
            const slewSpeed = 1.45 / obsZoomRef.current;
            obsGimbalYawRef.current -= rollInput * slewSpeed * dt;
            obsGimbalPitchRef.current = THREE.MathUtils.clamp(
              obsGimbalPitchRef.current + pitchInput * slewSpeed * dt,
              -1.48,
              0.16,
            );
            obsManualSlewRef.current = 0.45;
          }

          const bellyDrop = activeType === 'reaper' ? 0.92 : activeType === 'bomber' ? 0.62 : 0.38;
          observerCamera.position.set(dronePos.current.x, dronePos.current.y - bellyDrop, dronePos.current.z);

          // Auto-track locked target smoothly unless pilot is actively slewing the pod
          if (obsManualSlewRef.current <= 0 && lockedTargetIdRef.current) {
            const trkTarget = targetsRef.current.find(
              (t) => t.id === lockedTargetIdRef.current && !t.destroyed && !t.breached,
            );
            if (trkTarget) {
              const dx = trkTarget.position.x - observerCamera.position.x;
              const dy = trkTarget.position.y + 1.8 - observerCamera.position.y;
              const dz = trkTarget.position.z - observerCamera.position.z;
              const horiz = Math.hypot(dx, dz) || 1;
              const desYaw = Math.atan2(-dx, -dz);
              const desPitch = THREE.MathUtils.clamp(Math.atan2(dy, horiz), -1.48, 0.16);
              obsGimbalYawRef.current = smoothTurn(obsGimbalYawRef.current, desYaw, 5.4, dt);
              obsGimbalPitchRef.current = THREE.MathUtils.damp(obsGimbalPitchRef.current, desPitch, 5.4, dt);
            }
          }

          const targetObsFov = 56 / obsZoomRef.current;
          if (Math.abs(observerCamera.fov - targetObsFov) > 0.08) {
            observerCamera.fov = THREE.MathUtils.damp(observerCamera.fov, targetObsFov, 11, dt);
            observerCamera.updateProjectionMatrix();
          }

          observerCamera.rotation.order = 'YXZ';
          observerCamera.rotation.y = obsGimbalYawRef.current;
          observerCamera.rotation.x = obsGimbalPitchRef.current;
          observerCamera.rotation.z = 0; // 100% 3-axis roll-stabilized EO/FLIR gimbal!
          observerCamera.updateMatrixWorld();
        }

        // Update auto-lock, 3D bounding tracking boxes, LRF rangefinder & UI telemetry at ~16 Hz
        uiSyncTimerRef.current += dt;
        if (uiSyncTimerRef.current >= 0.06) {
          uiSyncTimerRef.current = 0;

          const activeProjCam = isObservingRef.current ? observerCamera : camera;
          activeProjCam.updateMatrixWorld();

          let bestLock: string | null = null;
          let bestLockScore = isObservingRef.current ? 0.88 : 0.28; // OBS auto-locks closest vehicle to center; FPV uses tight center gate
          const markers: TargetMarker[] = [];

          for (const t of targetsRef.current) {
            if (t.destroyed || t.breached) continue;
            _projVec.set(t.position.x, t.position.y + 2.2, t.position.z);
            const dist = activeProjCam.position.distanceTo(_projVec);
            _projVec.project(activeProjCam);
            const inFront = _projVec.z > -1 && _projVec.z < 1;
            const visible = inFront && Math.abs(_projVec.x) <= 1.05 && Math.abs(_projVec.y) <= 1.05;

            if (inFront && !isDivingRef.current) {
              const ndcDist = Math.hypot(_projVec.x, _projVec.y);
              if (ndcDist < bestLockScore) {
                bestLockScore = ndcDist;
                bestLock = t.id;
              }
            }

            // Project 3D Box3 corners for military EO/FLIR Target Lock tracking rectangle (zero GC)
            let boxW: number | undefined;
            let boxH: number | undefined;
            if (visible && isObservingRef.current) {
              let minX = Infinity;
              let maxX = -Infinity;
              let minY = Infinity;
              let maxY = -Infinity;
              const bMin = t.box.min;
              const bMax = t.box.max;
              for (let c = 0; c < 8; c++) {
                _cornerVec.set(
                  c & 1 ? bMax.x : bMin.x,
                  c & 2 ? bMax.y : bMin.y,
                  c & 4 ? bMax.z : bMin.z,
                );
                _cornerVec.project(activeProjCam);
                if (_cornerVec.x < minX) minX = _cornerVec.x;
                if (_cornerVec.x > maxX) maxX = _cornerVec.x;
                if (_cornerVec.y < minY) minY = _cornerVec.y;
                if (_cornerVec.y > maxY) maxY = _cornerVec.y;
              }
              boxW = THREE.MathUtils.clamp((maxX - minX) * 50, 4.2, 42);
              boxH = THREE.MathUtils.clamp((maxY - minY) * 50, 4.2, 42);
            }

            markers.push({
              id: t.id,
              type: t.type,
              x: (_projVec.x * 0.5 + 0.5) * 100,
              y: (-_projVec.y * 0.5 + 0.5) * 100,
              boxW,
              boxH,
              speedKmh: Math.round(t.speed * 3.6),
              label: t.hasAPS ? 'T-90M APS' : t.type === 'tank' ? 'MBT T-90' : 'BTR-82A',
              distance: dist,
              visible,
              locked: false,
              hasAPS: t.hasAPS,
              apsActive: Boolean(t.hasAPS && (t.apsCharges ?? 0) > 0),
              smokeActive: (t.smokeScreenTimer ?? 0) > 0,
            });
          }

          if (!isDivingRef.current) {
            lockedTargetIdRef.current = bestLock;
          }
          const activeLockId = lockedTargetIdRef.current;
          if (activeLockId && activeLockId !== prevLockedTargetIdRef.current && soundEnabledRef.current) {
            soundManager.playLockBeep();
            soundManager.speakTactical('Objetivo fijado. Autorizado para abrir fuego.', {
              priority: false,
              cooldownMs: 3200,
              key: 'target_lock',
            });
          }
          prevLockedTargetIdRef.current = activeLockId;
          markers.forEach((m) => {
            m.locked = m.id === activeLockId;
          });

          // Laser Rangefinder (LRF) slant range & coordinates when ventral OBS gimbal is active
          if (isObservingRef.current) {
            _ray.origin.copy(observerCamera.position);
            observerCamera.getWorldDirection(_ray.direction);
            let laserDist: number | null = null;
            let hitX = observerCamera.position.x + _ray.direction.x * 300;
            let hitZ = observerCamera.position.z + _ray.direction.z * 300;

            for (const t of targetsRef.current) {
              if (t.destroyed || t.breached) continue;
              if (_ray.intersectBox(t.box, _hitPoint)) {
                const dHit = observerCamera.position.distanceTo(_hitPoint);
                if (laserDist === null || dHit < laserDist) {
                  laserDist = dHit;
                  hitX = _hitPoint.x;
                  hitZ = _hitPoint.z;
                }
              }
            }
            for (const asset of baseAssetsRef.current) {
              if (asset.destroyed) continue;
              if (_ray.intersectBox(asset.box, _hitPoint)) {
                const dHit = observerCamera.position.distanceTo(_hitPoint);
                if (laserDist === null || dHit < laserDist) {
                  laserDist = dHit;
                  hitX = _hitPoint.x;
                  hitZ = _hitPoint.z;
                }
              }
            }
            if (laserDist === null) {
              for (let dStep = 20; dStep <= 950; dStep += 14) {
                _vecC.copy(_ray.origin).addScaledVector(_ray.direction, dStep);
                if (_vecC.y <= groundHeightAt(_vecC.x, _vecC.z) + 0.3) {
                  laserDist = dStep;
                  hitX = _vecC.x;
                  hitZ = _vecC.z;
                  break;
                }
              }
            }
            setObsLaserRange(laserDist !== null ? Math.round(laserDist) : null);
            const gAz = ((Math.round(THREE.MathUtils.radToDeg(-obsGimbalYawRef.current)) % 360) + 360) % 360;
            const gEl = Math.round(THREE.MathUtils.radToDeg(obsGimbalPitchRef.current));
            setObsGimbalAz(gAz);
            setObsGimbalEl(gEl);
            const latMin = (14.2 + (-hitZ) * 0.002).toFixed(2);
            const lonMin = (42.5 + hitX * 0.002).toFixed(2);
            setObsGridCoord(`48°${latMin}'N 37°${lonMin}'E`);
          }

          const liveMotorLoad = THREE.MathUtils.clamp(
            Math.hypot(pitchInput, throttle, rollInput * 0.45) * 0.85 + (isDivingRef.current ? 0.35 : 0),
            0,
            1,
          );
          const baseAmps = activeType === 'reaper' ? 14 : activeType === 'bomber' ? 22 : activeType === 'kamikaze' ? 19 : 16;
          const maxAmps = activeType === 'reaper' ? 26 : activeType === 'bomber' ? 68 : activeType === 'kamikaze' ? 114 : 64;
          const liveAmps = baseAmps + liveMotorLoad * maxAmps + (isDivingRef.current ? 26 : 0);

          setLockedTargetId(activeLockId);
          setTargetMarkers(markers);
          setSpeed(curSpeed);
          setAltitude(Math.max(0, dronePos.current.y - gy));
          setPitchDeg(THREE.MathUtils.radToDeg(droneRot.current.pitch));
          setRollDeg(THREE.MathUtils.radToDeg(droneRot.current.roll));
          setHeadingDeg(((Math.round(THREE.MathUtils.radToDeg(-droneRot.current.yaw)) % 360) + 360) % 360);
          setMotorLoad(liveMotorLoad);
          setCurrentAmps(liveAmps);
          setFlightTimeSec(Math.floor(flightTimeRef.current));
          setBattery(batteryRef.current);
          setDroneIntegrity(droneIntegrityRef.current);
          setFlareCount(flareCountRef.current);
          setRssi(currentRssi);
          setBaseJamLevel(activeType === 'recon' ? 0 : baseJamStrength);
        }
      }

      // Post-impact wreck observation cam (only when gameState === 'observing', never overwrites ventral OBS pod!)
      if (state === 'observing') {
        observerAngleRef.current += dt * 0.28;
        const focus = observerFocusRef.current;
        const rad = 32;
        observerCamera.position.set(
          focus.x + Math.cos(observerAngleRef.current) * rad,
          focus.y + 22,
          focus.z + Math.sin(observerAngleRef.current) * rad,
        );
        if (Math.abs(observerCamera.fov - 56) > 0.2) {
          observerCamera.fov = 56;
          observerCamera.updateProjectionMatrix();
        }
        if (cameraShakeRef.current > 0.01) {
          observerCamera.position.x += (Math.random() - 0.5) * cameraShakeRef.current * 1.45;
          observerCamera.position.y += (Math.random() - 0.5) * cameraShakeRef.current * 1.25;
          observerCamera.position.z += (Math.random() - 0.5) * cameraShakeRef.current * 1.1;
          cameraShakeRef.current = THREE.MathUtils.damp(cameraShakeRef.current, 0, 4.0, dt);
        }
        observerCamera.lookAt(focus);
        if (activeRig) activeRig.group.visible = false;
        if (bombRingMeshRef.current) bombRingMeshRef.current.visible = false;
        observerCountdownRef.current -= rawDt * (slowMoTimerRef.current > 0 ? 0.5 : 1.0);
        if (observerCountdownRef.current <= 0) {
            autoReturnAfterObserveRef.current = false;
            setIsObserving(false);
            const alive = targetsRef.current.filter((t) => !t.destroyed && !t.breached).length;
            if (alive === 0) {
              soundManager.stopAll();
              const bonus = baseIntegrityRef.current < 100 ? 0 : waveRef.current * 500;
              const bonusCredits = Math.round(bonus * 0.4);
              waveCreditsRef.current += bonusCredits;
              const newScore = scoreRef.current + bonus;
              scoreRef.current = newScore;
              const nextUnlockedWave = waveRef.current + 1;
              const updatedProg = updateProgress((p) => ({
                ...p,
                credits: p.credits + bonusCredits,
                highScore: Math.max(p.highScore, newScore),
                maxWave: Math.max(p.maxWave, nextUnlockedWave),
              }));
              setScore(newScore);
              setStats((st) => ({
                ...st,
                wave: waveRef.current,
                waveBonus: bonus,
                enemySpeedKmh: getWaveSpeedKmh(waveRef.current),
                score: newScore,
                waveCredits: waveCreditsRef.current,
                highScore: updatedProg.highScore,
                maxWave: updatedProg.maxWave,
                isNewRecord: newScore > runStartHighScoreRef.current,
                baseIntegrity: baseIntegrityRef.current,
                baseDefeated: false,
              }));
              setGameState('victory');
            } else {
              aimDroneAtNearestTarget();
              setStats((st) => ({ ...st, dronesUsed: st.dronesUsed + 1 }));
              setGameState('flying');
            }
        } else {
          uiSyncTimerRef.current += dt;
          if (uiSyncTimerRef.current >= 0.1) {
            uiSyncTimerRef.current = 0;
            setObserverTimer(Math.max(0, observerCountdownRef.current));
          }
        }
      }

      // Update falling Bomber anti-tank grenades (gravity + tank splash detonation)
      for (let i = fallingBombsRef.current.length - 1; i >= 0; i--) {
        const fb = fallingBombsRef.current[i];
        fb.age += dt;
        fb.vel.y -= 22 * dt;
        fb.mesh.position.addScaledVector(fb.vel, dt);
        fb.mesh.rotation.x += dt * 1.4;

        const floorY = groundHeightAt(fb.mesh.position.x, fb.mesh.position.z) + 0.35;
        let hitSomething = fb.mesh.position.y <= floorY;
        if (!hitSomething) {
          for (const t of targetsRef.current) {
            if (t.destroyed || t.breached) continue;
            if (fb.mesh.position.distanceTo(_vecA.set(t.position.x, t.position.y + 2.1, t.position.z)) < 5.2) {
              hitSomething = true;
              break;
            }
          }
        }
        if (!hitSomething) {
          for (const asset of baseAssetsRef.current) {
            if (asset.destroyed) continue;
            if (asset.box.distanceToPoint(fb.mesh.position) < 4.5) {
              hitSomething = true;
              break;
            }
          }
        }

        if (hitSomething || fb.age > 10) {
          const blastPos = fb.mesh.position.clone();
          const bombVel = fb.vel.clone();
          scene.remove(fb.mesh);
          fallingBombsRef.current.splice(i, 1);

          const activeWh = progressRef.current.selectedWarhead;
          const blastRadius = getBlastRadiusMeters(upgrades.warhead, activeWh);
          const destroyedTargets: Target[] = [];
          let critBonusPts = 0;
          let armorTag = '';
          for (const t of targetsRef.current) {
            if (t.destroyed || t.breached) continue;
            if (Math.hypot(t.position.x - blastPos.x, t.position.z - blastPos.z) < blastRadius) {
              const hitRes = evaluateDirectionalArmorHit(t, blastPos, bombVel, activeWh, false, true);
              if (hitRes.destroyed) {
                startTankCookOff(t);
                destroyedTargets.push(t);
                critBonusPts += hitRes.bonusPts;
                if (hitRes.critical) armorTag = `${hitRes.label} · `;
              } else {
                spawnRicochetSparks(blastPos, hitRes.bounceNormal);
                if (!armorTag) armorTag = `${hitRes.label} · `;
              }
            }
          }
          const hits = destroyedTargets.length;
          const soldiersDown = applyInfantryBlast(blastPos, (blastRadius + 3.5) * getInfantrySplashBonus(activeWh));
          const soldierPts = soldiersDown * 75;
          const soldierCredits = soldiersDown * 50;
          const baseRes = applyBaseAssetsBlast(
            blastPos,
            (blastRadius + 2.5) * (activeWh === 'thermobaric' ? 1.2 : 1.0),
          );

          spawnExplosion(blastPos, hits > 0 || baseRes.count > 0 || soldiersDown > 0);
          if ((hits > 0 && upgrades.warhead >= 2) || activeWh === 'thermobaric') {
            spawnSmokePuff(blastPos, true, upgrades.warhead === 3 || activeWh === 'thermobaric' ? 16 : 11, 0.9, 0.9, 6.2, 4.2);
          }
          cameraShakeRef.current = hits > 0 || baseRes.hitFuel ? 1.45 : baseRes.count > 0 || soldiersDown > 0 ? 1.15 : 0.72;
          if (soundEnabledRef.current) {
            soundManager.playExplosion();
            if (baseRes.destroyedAA) {
              soundManager.speakTactical('Defensa antiaérea neutralizada. Espacio aéreo despejado.', {
                priority: true,
                key: 'aa_down',
              });
            } else if (hits > 0) {
              soundManager.speakTactical(
                armorTag.includes('TOP-ATTACK')
                  ? 'Impacto superior crítico. Tanque neutralizado.'
                  : 'Impacto confirmado. Objetivo blindado destruido.',
                {
                  priority: true,
                  cooldownMs: 900,
                  key: 'kill',
                },
              );
            }
          }

          if (hits > 0 || baseRes.count > 0 || soldiersDown > 0) {
            const pts = hits * (250 + (waveRef.current - 1) * 50) + soldierPts + baseRes.pts + critBonusPts;
            const earnedCredits =
              destroyedTargets.reduce((sum, t) => sum + (t.type === 'tank' ? CREDITS_PER_TANK : CREDITS_PER_APC), 0) +
              soldierCredits +
              baseRes.credits;
            const newScore = scoreRef.current + pts;
            scoreRef.current = newScore;
            waveCreditsRef.current += earnedCredits;
            const updatedProg = updateProgress((p) => ({
              ...p,
              credits: p.credits + earnedCredits,
              highScore: Math.max(p.highScore, newScore),
            }));

            const baseTag = baseRes.destroyedAA
              ? '¡DEFENSAS AA DESTRUIDAS! · '
              : baseRes.disabledJammer
                ? '¡JAMMER DESTRUIDO! LQ RESTAURADO · '
                : hits === 0 && baseRes.count > 0
                  ? `${baseRes.lastLabel} · `
                  : armorTag;
            setLastHitLabel(
              soldiersDown > 0
                ? `${baseTag}+${pts} PTS · +${earnedCredits} CR (${soldiersDown} INF)`
                : `${baseTag}+${pts} PTS · +${earnedCredits} CR`,
            );
            setNoSignalFlash(true);
            window.setTimeout(() => setNoSignalFlash(false), 680);
            const remaining = targetsRef.current.filter((t) => !t.destroyed && !t.breached).length;
            setTargetsRemaining(remaining);
            setScore(newScore);
            setStats((st) => ({
              ...st,
              targetsDestroyed: st.targetsDestroyed + hits,
              score: newScore,
              waveCredits: waveCreditsRef.current,
              highScore: updatedProg.highScore,
              isNewRecord: newScore > runStartHighScoreRef.current,
            }));
            if (remaining === 0 && gameStateRef.current === 'flying') {
              gameStateRef.current = 'observing';
              observerFocusRef.current.copy(blastPos);
              observerAngleRef.current = 0.55;
              observerCountdownRef.current = 3.0;
              autoReturnAfterObserveRef.current = true;
              setObserverTimer(3.0);
              setIsObserving(true);
              setGameState('observing');
            }
          }
        }
      }

      // Update MQ-9 Reaper Guided AGM Missiles (supersonic pursuit + dense white exhaust trail + massive blast)
      for (let i = guidedMissilesRef.current.length - 1; i >= 0; i--) {
        const gm = guidedMissilesRef.current[i];
        gm.age += dt;
        if (gm.targetTank && !gm.targetTank.destroyed && !gm.targetTank.breached) {
          gm.targetPos.set(gm.targetTank.position.x, gm.targetTank.position.y + 2.2, gm.targetTank.position.z);
          // Enemy detects incoming locked AGM missile -> immediately pops tactical smoke curtain!
          const detectDist = gm.mesh.position.distanceTo(gm.targetPos);
          if (gm.age > 0.1 && detectDist < 285 && (gm.targetTank.smokeCooldown ?? 0) <= 0) {
            deployTacticalSmokeScreen(gm.targetTank);
          }
          // Active smoke screen introduces slight optical/IR seeker drift on flat incoming missiles
          if ((gm.targetTank.smokeScreenTimer ?? 0) > 0) {
            gm.targetPos.x += Math.sin(now * 0.008 + i * 2.1) * 2.2;
            gm.targetPos.z += Math.cos(now * 0.007 + i * 1.7) * 1.6;
          }
        }

        // Proportional guidance steering & supersonic boost
        const targetSpeed = Math.min(195, 92 + gm.age * 165);
        _vecA.subVectors(gm.targetPos, gm.mesh.position);
        const distToAim = _vecA.length();
        if (distToAim > 0.2) {
          _vecA.divideScalar(distToAim).multiplyScalar(targetSpeed);
          gm.vel.lerp(_vecA, Math.min(1, 8.2 * dt));
        }
        gm.mesh.position.addScaledVector(gm.vel, dt);
        gm.mesh.lookAt(_vecB.copy(gm.mesh.position).sub(gm.vel));

        // Heavy Tank Hard-Kill APS Interception check (stops first shallow missile unless Top-Attack / steep dive)
        let interceptedByAPS = false;
        if (gm.age > 0.14) {
          for (const t of targetsRef.current) {
            if (t.destroyed || t.breached || !t.hasAPS || (t.apsCharges ?? 0) <= 0) continue;
            const dToTank = gm.mesh.position.distanceTo(_vecA.set(t.position.x, t.position.y + 2.3, t.position.z));
            if (dToTank < 20.0 && dToTank > 4.2) {
              _inNorm.copy(gm.vel).normalize();
              const horizD = Math.hypot(gm.mesh.position.x - t.position.x, gm.mesh.position.z - t.position.z);
              const isTopOrFastDive =
                _inNorm.y < -0.46 || (gm.mesh.position.y > t.position.y + 9.0 && horizD < 13.5);
              if (!isTopOrFastDive) {
                const interceptPt = gm.mesh.position.clone();
                scene.remove(gm.mesh);
                guidedMissilesRef.current.splice(i, 1);
                triggerAPSIntercept(t, interceptPt);
                interceptedByAPS = true;
                break;
              }
            }
          }
        }
        if (interceptedByAPS) continue;

        // Dense white/gray rocket smoke plume + fiery motor flame at tail
        gm.smokeAccum += dt;
        if (gm.smokeAccum >= 0.016) {
          gm.smokeAccum = 0;
          _vecC.copy(gm.vel).normalize();
          const tailPos = _vecB.copy(gm.mesh.position).addScaledVector(_vecC, -0.75);
          const puffColor = Math.random() > 0.36 ? 0xeef2f6 : 0x9ea7b2;
          spawnSmokePuff(tailPos, false, 2.25, 1.9, 0.78, 0.75, 0.4, puffColor);
          spawnSmokePuff(tailPos, true, 1.32, 0.16, 0.95, 0.15, 0.14, 0xff9e3d);
        }

        // Check missile impact with target, base asset, or ground
        const floorY = groundHeightAt(gm.mesh.position.x, gm.mesh.position.z) + 0.45;
        let hitSomething = distToAim < 4.5 || gm.mesh.position.y <= floorY;
        if (!hitSomething) {
          for (const t of targetsRef.current) {
            if (t.destroyed || t.breached) continue;
            if (gm.mesh.position.distanceTo(_vecA.set(t.position.x, t.position.y + 2.2, t.position.z)) < 5.6) {
              hitSomething = true;
              break;
            }
          }
        }
        if (!hitSomething) {
          for (const asset of baseAssetsRef.current) {
            if (asset.destroyed) continue;
            if (asset.box.distanceToPoint(gm.mesh.position) < 4.8) {
              hitSomething = true;
              break;
            }
          }
        }

        if (hitSomething || gm.age > 9.5) {
          const blastPos = gm.mesh.position.clone();
          const missileVel = gm.vel.clone();
          const primaryTarget =
            gm.targetTank && !gm.targetTank.destroyed && !gm.targetTank.breached ? gm.targetTank : null;
          scene.remove(gm.mesh);
          guidedMissilesRef.current.splice(i, 1);

          const activeWh = progressRef.current.selectedWarhead;
          const blastRadius = Math.max(12.5, getBlastRadiusMeters(upgrades.warhead, activeWh) * 1.45);
          const destroyedTargets: Target[] = [];
          let closestHitTarget: Target | null = primaryTarget;
          let closestDist = primaryTarget
            ? Math.hypot(primaryTarget.position.x - blastPos.x, primaryTarget.position.z - blastPos.z)
            : Infinity;
          if (!closestHitTarget || closestDist > blastRadius) {
            closestHitTarget = null;
            closestDist = Infinity;
            for (const t of targetsRef.current) {
              if (t.destroyed || t.breached) continue;
              const d = Math.hypot(t.position.x - blastPos.x, t.position.z - blastPos.z);
              if (d < blastRadius && d < closestDist) {
                closestDist = d;
                closestHitTarget = t;
              }
            }
          }

          let anyRicochet = false;
          let anyArmorCracked = false;
          let critBonusPts = 0;
          let armorFeedbackLabel = '';
          let armorRadioLine: string | undefined;

          if (closestHitTarget) {
            const directRes = evaluateDirectionalArmorHit(
              closestHitTarget,
              blastPos,
              missileVel,
              activeWh,
              false,
              false,
            );
            if (directRes.destroyed) {
              startTankCookOff(closestHitTarget);
              destroyedTargets.push(closestHitTarget);
              critBonusPts += directRes.bonusPts;
              if (directRes.critical) armorFeedbackLabel = directRes.label;
              if (directRes.radioLine) armorRadioLine = directRes.radioLine;
            } else {
              anyRicochet = directRes.ricochet;
              anyArmorCracked = directRes.armorCracked;
              armorFeedbackLabel = directRes.label;
              armorRadioLine = directRes.radioLine;
              spawnRicochetSparks(blastPos, directRes.bounceNormal);
            }
          }

          // Splash damage on other nearby armor inside blast radius
          if (!anyRicochet) {
            for (const t of targetsRef.current) {
              if (t === closestHitTarget || t.destroyed || t.breached) continue;
              if (Math.hypot(t.position.x - blastPos.x, t.position.z - blastPos.z) < blastRadius) {
                const sRes = evaluateDirectionalArmorHit(t, blastPos, null, activeWh, true, false);
                if (sRes.destroyed) {
                  startTankCookOff(t);
                  destroyedTargets.push(t);
                  critBonusPts += sRes.bonusPts;
                } else {
                  spawnRicochetSparks(new THREE.Vector3(t.position.x, t.position.y + 1.9, t.position.z), sRes.bounceNormal);
                }
              }
            }
          }

          const hits = destroyedTargets.length;
          const soldiersDown = anyRicochet
            ? 0
            : applyInfantryBlast(blastPos, (blastRadius + 4.0) * getInfantrySplashBonus(activeWh));
          const soldierPts = soldiersDown * 75;
          const soldierCredits = soldiersDown * 50;
          const baseRes = anyRicochet
            ? { count: 0, pts: 0, credits: 0, hitFuel: false, disabledJammer: false, destroyedAA: false, lastLabel: '' }
            : applyBaseAssetsBlast(blastPos, (blastRadius + 3.0) * (activeWh === 'thermobaric' ? 1.2 : 1.0));

          if (anyRicochet) {
            spawnSmokePuff(blastPos, true, 3.6, 0.35, 0.94, 2.8, 1.1, 0xffefad);
            cameraShakeRef.current = Math.max(cameraShakeRef.current, 0.52);
            if (soundEnabledRef.current) {
              soundManager.playRicochet();
              if (armorRadioLine) {
                soundManager.speakTactical(armorRadioLine, {
                  priority: true,
                  cooldownMs: 1400,
                  key: 'ricochet',
                });
              }
            }
            setLastHitLabel(armorFeedbackLabel || '¡REBOTE FRONTAL!');
            setNoSignalFlash(true);
            window.setTimeout(() => setNoSignalFlash(false), 380);
          } else {
            // Massive AGM warhead fireball + shockwave (or medium armor-crack burst)
            spawnExplosion(blastPos, hits > 0 || baseRes.count > 0);
            if (hits > 0 || baseRes.count > 0) {
              spawnSmokePuff(blastPos, true, 16, 1.05, 0.96, 6.8, 4.8);
            }
            cameraShakeRef.current = Math.max(
              cameraShakeRef.current,
              hits > 0 || baseRes.count > 0 ? 1.65 : anyArmorCracked ? 1.1 : 0.95,
            );
            if (soundEnabledRef.current) {
              if (anyArmorCracked && hits === 0) {
                soundManager.playRicochet();
              }
              soundManager.playExplosion();
              if (baseRes.destroyedAA) {
                soundManager.speakTactical('Defensa antiaérea neutralizada. Espacio aéreo despejado.', {
                  priority: true,
                  key: 'aa_down',
                });
              } else if (armorRadioLine) {
                soundManager.speakTactical(armorRadioLine, {
                  priority: true,
                  cooldownMs: 900,
                  key: hits > 0 ? 'kill' : 'armor',
                });
              } else if (hits > 0) {
                soundManager.speakTactical('Impacto confirmado. Objetivo blindado destruido.', {
                  priority: true,
                  cooldownMs: 900,
                  key: 'kill',
                });
              }
            }
          }

          if (hits > 0 || baseRes.count > 0 || soldiersDown > 0 || anyArmorCracked) {
            const armorCrackPts = anyArmorCracked && hits === 0 ? 60 : 0;
            const pts = hits * (250 + (waveRef.current - 1) * 50) + soldierPts + baseRes.pts + critBonusPts + armorCrackPts;
            const earnedCredits =
              destroyedTargets.reduce((sum, t) => sum + (t.type === 'tank' ? CREDITS_PER_TANK : CREDITS_PER_APC), 0) +
              soldierCredits +
              baseRes.credits;
            const newScore = scoreRef.current + pts;
            scoreRef.current = newScore;
            waveCreditsRef.current += earnedCredits;
            const updatedProg = updateProgress((p) => ({
              ...p,
              credits: p.credits + earnedCredits,
              highScore: Math.max(p.highScore, newScore),
            }));

            const baseTag = baseRes.destroyedAA
              ? '¡DEFENSAS AA DESTRUIDAS! · '
              : baseRes.disabledJammer
                ? '¡JAMMER DESTRUIDO! LQ RESTAURADO · '
                : hits === 0 && baseRes.count > 0
                  ? `${baseRes.lastLabel} · `
                  : armorFeedbackLabel
                    ? `${armorFeedbackLabel} · `
                    : '';
            setLastHitLabel(
              soldiersDown > 0
                ? `${baseTag}+${pts} PTS · +${earnedCredits} CR (${soldiersDown} INF)`
                : `${baseTag}+${pts} PTS · +${earnedCredits} CR`,
            );
            setNoSignalFlash(true);
            window.setTimeout(() => setNoSignalFlash(false), 680);
            const remaining = targetsRef.current.filter((t) => !t.destroyed && !t.breached).length;
            setTargetsRemaining(remaining);
            setScore(newScore);
            setStats((st) => ({
              ...st,
              targetsDestroyed: st.targetsDestroyed + hits,
              score: newScore,
              waveCredits: waveCreditsRef.current,
              highScore: updatedProg.highScore,
              isNewRecord: newScore > runStartHighScoreRef.current,
            }));
            if (remaining === 0 && gameStateRef.current === 'flying') {
              gameStateRef.current = 'observing';
              observerFocusRef.current.copy(blastPos);
              observerAngleRef.current = 0.55;
              observerCountdownRef.current = 3.0;
              autoReturnAfterObserveRef.current = true;
              setObserverTimer(3.0);
              setIsObserving(true);
              setGameState('observing');
            }
          }
        }
      }

      // Update deployed Decoy Flares & Reflective Chaff
      for (let i = flaresRef.current.length - 1; i >= 0; i--) {
        const fl = flaresRef.current[i];
        fl.age += dt;
        if (fl.age >= fl.maxAge || fl.mesh.position.y < groundHeightAt(fl.mesh.position.x, fl.mesh.position.z)) {
          scene.remove(fl.mesh);
          flaresRef.current.splice(i, 1);
          continue;
        }
        fl.vel.y -= 9.5 * dt;
        fl.vel.x *= 0.985;
        fl.vel.z *= 0.985;
        fl.mesh.position.addScaledVector(fl.vel, dt);
        fl.mesh.scale.setScalar(0.85 + Math.sin(now * 0.04 + i) * 0.25);

        fl.smokeAccum += dt;
        if (fl.smokeAccum >= 0.045) {
          fl.smokeAccum = 0;
          spawnSmokePuff(fl.mesh.position, true, 1.35, 0.2, 0.98, 0.3, 0.2, 0xffecaa);
          spawnSmokePuff(fl.mesh.position, false, 1.8, 1.15, 0.58, 0.85, 0.45, 0xf2f4f7);
        }
      }

      // Update Incoming Enemy AA / SAM Missiles (homing pursuit or diverted by Flares/Chaff)
      let anyTrackingSam = false;
      for (let i = enemyMissilesRef.current.length - 1; i >= 0; i--) {
        const ms = enemyMissilesRef.current[i];
        ms.age += dt;

        // Pick closest active decoy if diverted; otherwise home onto drone
        if (!ms.diverted && flaresRef.current.length > 0 && ms.mesh.position.distanceTo(dronePos.current) < 280) {
          ms.diverted = true;
          ms.decoyTargetPos = flaresRef.current[0].mesh.position.clone();
        }
        const steerTarget = ms.diverted && ms.decoyTargetPos ? ms.decoyTargetPos : dronePos.current;
        if (!ms.diverted) anyTrackingSam = true;

        _vecA.subVectors(steerTarget, ms.mesh.position);
        const dGoal = _vecA.length();
        const samSpeed = Math.min(132, 62 + ms.age * 78);
        if (dGoal > 0.2) {
          _vecA.divideScalar(dGoal).multiplyScalar(samSpeed);
          ms.vel.lerp(_vecA, Math.min(1, (ms.diverted ? 9.5 : 4.2) * dt));
        }
        ms.mesh.position.addScaledVector(ms.vel, dt);
        ms.mesh.lookAt(_vecB.copy(ms.mesh.position).sub(ms.vel));

        ms.smokeAccum += dt;
        if (ms.smokeAccum >= 0.025) {
          ms.smokeAccum = 0;
          _vecC.copy(ms.vel).normalize();
          const tail = _vecB.copy(ms.mesh.position).addScaledVector(_vecC, -0.6);
          spawnSmokePuff(tail, false, 1.85, 1.5, 0.72, 0.65, 0.35, 0xe8ecf0);
          spawnSmokePuff(tail, true, 1.1, 0.14, 0.95, 0.15, 0.14, 0xff7b29);
        }

        const groundY = groundHeightAt(ms.mesh.position.x, ms.mesh.position.z) + 0.4;
        const hitDrone = !ms.diverted && state === 'flying' && ms.mesh.position.distanceTo(dronePos.current) < 3.6;
        const hitDecoy = ms.diverted && dGoal < 5.5;

        if (hitDrone || hitDecoy || ms.mesh.position.y <= groundY || ms.age > 6.8) {
          const blastPos = ms.mesh.position.clone();
          scene.remove(ms.mesh);
          enemyMissilesRef.current.splice(i, 1);
          spawnExplosion(blastPos, hitDrone);
          if (soundEnabledRef.current) {
            soundManager.playBulletHit();
          }

          if (hitDrone) {
            const nextInt = Math.max(0, droneIntegrityRef.current - 0.55);
            droneIntegrityRef.current = nextInt;
            setDroneIntegrity(nextInt);
            setDamageHitFlash(true);
            window.setTimeout(() => setDamageHitFlash(false), 260);
            hitJamTimerRef.current = 1.4;
            cameraShakeRef.current = Math.max(cameraShakeRef.current, 1.35);
            if (nextInt <= 0) {
              triggerImpactSequence(dronePos.current.clone(), null);
            }
          }
        }
      }

      if (anyTrackingSam !== enemyMissileAlertRef.current) {
        enemyMissileAlertRef.current = anyTrackingSam;
        setEnemyMissileAlert(anyTrackingSam);
      }
      if (anyTrackingSam && state === 'flying') {
        samAlertSoundTimerRef.current -= dt;
        if (samAlertSoundTimerRef.current <= 0) {
          samAlertSoundTimerRef.current = 0.65;
          if (soundEnabledRef.current) soundManager.playMissileIncomingAlert();
        }
      } else {
        samAlertSoundTimerRef.current = 0;
      }

      // Update smoke & fire sprites
      for (let i = smokeParticlesRef.current.length - 1; i >= 0; i--) {
        const sp = smokeParticlesRef.current[i];
        sp.age += dt;
        if (sp.age >= sp.maxAge) {
          scene.remove(sp.sprite);
          sp.sprite.material.dispose();
          smokeParticlesRef.current.splice(i, 1);
          continue;
        }
        sp.sprite.position.addScaledVector(sp.vel, dt);
        sp.vel.x *= 0.98;
        sp.vel.z *= 0.98;
        const tNorm = sp.age / sp.maxAge;
        const sc = sp.startScale + sp.growRate * tNorm;
        sp.sprite.scale.set(sc, sc, 1);
        sp.sprite.material.opacity = sp.startOpacity * (1 - tNorm);
      }

      // Update flying metal debris & sparks
      for (let i = debrisParticlesRef.current.length - 1; i >= 0; i--) {
        const dp = debrisParticlesRef.current[i];
        dp.age += dt;
        if (dp.age >= dp.maxAge) {
          scene.remove(dp.mesh);
          debrisParticlesRef.current.splice(i, 1);
          continue;
        }
        dp.vel.y -= 26 * dt;
        dp.mesh.position.addScaledVector(dp.vel, dt);
        dp.mesh.rotation.x += dp.rotVel.x * dt;
        dp.mesh.rotation.y += dp.rotVel.y * dt;
        dp.mesh.rotation.z += dp.rotVel.z * dt;
        const floorY = groundHeightAt(dp.mesh.position.x, dp.mesh.position.z) + 0.2;
        if (dp.mesh.position.y < floorY) {
          dp.mesh.position.y = floorY;
          dp.vel.y *= -0.35;
          dp.vel.x *= 0.65;
          dp.vel.z *= 0.65;
        }
      }

      // Update expanding ground shockwave rings
      for (let i = blastRingsRef.current.length - 1; i >= 0; i--) {
        const br = blastRingsRef.current[i];
        br.age += dt;
        if (br.age >= br.maxAge) {
          scene.remove(br.mesh);
          (br.mesh.material as THREE.Material).dispose();
          blastRingsRef.current.splice(i, 1);
          continue;
        }
        const tNorm = br.age / br.maxAge;
        const sc = 1 + (br.maxScale - 1) * (1 - Math.pow(1 - tNorm, 2.4));
        br.mesh.scale.set(sc, sc, 1);
        (br.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - tNorm) * 0.85;
      }

      // Gently drift airborne steppe dust motes & low sunlit particles
      dustPoints.position.x = Math.sin(now * 0.00008) * 14;
      dustPoints.position.z = ((now * 0.0012) % 60) - 30;
      nearDustPoints.position.x = Math.cos(now * 0.00014) * 9;
      nearDustPoints.position.z = ((now * 0.0022) % 44) - 22;
      nearDustPoints.position.y = Math.sin(now * 0.00022) * 0.65;
      nearDustMat.opacity = thermalModeRef.current
        ? 0.06
        : weatherModeRef.current === 'night'
          ? 0.12
          : weatherModeRef.current === 'storm'
            ? 0.14
            : 0.42;

      const activeCamera = isObservingRef.current || state === 'observing' ? observerCamera : camera;

      // Animate falling rain streaks around active camera in Storm mode
      if (rainLines.visible) {
        rainLines.position.copy(activeCamera.position);
        const rainAttr = rainGeo.attributes.position as THREE.BufferAttribute;
        const arr = rainAttr.array as Float32Array;
        const dxRain = -4.2 * dt;
        const dyRain = -42 * dt;
        for (let i = 0; i < rainCount; i++) {
          const base = i * 6;
          let x = arr[base] + dxRain;
          let y = arr[base + 1] + dyRain;
          if (y < -12) {
            y += 24;
            x = (Math.random() - 0.5) * 38;
            const z = (Math.random() - 0.5) * 38;
            arr[base + 2] = z;
            arr[base + 5] = z - 0.08;
          }
          if (x < -19) x += 38;
          arr[base] = x;
          arr[base + 1] = y;
          arr[base + 3] = x - 0.14;
          arr[base + 4] = y - 0.92;
        }
        rainAttr.needsUpdate = true;
      }

      if (flirPass && flirPass.enabled) {
        flirPass.uniforms.uTime.value = now * 0.001;
        flirPass.uniforms.uInvert.value = thermalPolarityRef.current === 'bhot' ? 1.0 : 0.0;
      }

      if (composer && renderPass) {
        renderPass.camera = activeCamera;
        composer.render();
      } else {
        renderer.render(scene, activeCamera);
      }

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    };

    if (isSoftwareGl) afterDraw(tick);
    else frameId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      renderer.domElement.removeEventListener('pointerdown', onCanvasPointerDown);
      window.removeEventListener('pointermove', onCanvasPointerMove);
      window.removeEventListener('pointerup', onCanvasPointerUp);
      renderer.domElement.removeEventListener('wheel', onCanvasWheel);
      soundManager.stopAll();
      soldiersRef.current.forEach((s) => {
        s.mixer?.stopAllAction();
      });
      smokeParticlesRef.current.forEach((p) => {
        p.sprite.material.dispose();
        scene.remove(p.sprite);
      });
      smokeParticlesRef.current = [];
      fallingBombsRef.current.forEach((b) => scene.remove(b.mesh));
      fallingBombsRef.current = [];
      guidedMissilesRef.current.forEach((m) => scene.remove(m.mesh));
      guidedMissilesRef.current = [];
      wingTrailL.geo.dispose();
      wingTrailL.mat.dispose();
      wingTrailR.geo.dispose();
      wingTrailR.mat.dispose();
      tracersRef.current.forEach((tr) => scene.remove(tr.mesh));
      tracersRef.current = [];
      flaresRef.current.forEach((fl) => scene.remove(fl.mesh));
      flaresRef.current = [];
      enemyMissilesRef.current.forEach((ms) => scene.remove(ms.mesh));
      enemyMissilesRef.current = [];
      tracerGeoRef.current?.dispose();
      tracerAaTrailGeoRef.current?.dispose();
      tracerYellowMatRef.current?.dispose();
      tracerRedMatRef.current?.dispose();
      tracerAaCoreMatRef.current?.dispose();
      tracerAaYellowMatRef.current?.dispose();
      tracerAaTrailMatRef.current?.dispose();
      if (bombRingMeshRef.current) {
        bombRingMeshRef.current.geometry.dispose();
        (bombRingMeshRef.current.material as THREE.Material).dispose();
      }
      blastRingsRef.current.forEach((br) => {
        scene.remove(br.mesh);
        (br.mesh.material as THREE.Material).dispose();
      });
      blastRingsRef.current = [];
      blastRingGeoRef.current?.dispose();
      cratersRef.current.forEach((cr) => scene.remove(cr));
      cratersRef.current = [];
      craterGeoRef.current?.dispose();
      craterMatRef.current?.dispose();
      debrisParticlesRef.current = [];
      debrisGeoRef.current?.dispose();
      debrisMatRef.current?.dispose();
      sparkMatRef.current?.dispose();
      flareGeoRef.current?.dispose();
      flareMatRef.current?.dispose();
      composer?.dispose();
      bloomPass?.dispose();
      bloomPassRef.current = null;
      flirPass?.dispose();
      flirPassRef.current = null;
      dustGeo.dispose();
      dustMat.dispose();
      nearDustGeo.dispose();
      nearDustMat.dispose();
      starGeo.dispose();
      starMat.dispose();
      moonGeo.dispose();
      moonMat.dispose();
      moonHaloMat.dispose();
      rainGeo.dispose();
      rainMat.dispose();
      tex.dispose();
      dayEnvRT.dispose();
      nightEnvRT.dispose();
      stormEnvRT.dispose();
      envMapsRef.current = null;
      missilePlumeGeoRef.current?.dispose();
      missilePlumeCoreGeoRef.current?.dispose();
      missilePlumeMatRef.current?.dispose();
      missilePlumeCoreMatRef.current?.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [aimDroneAtNearestTarget, blackenVehicle, spawnExplosion, spawnSmokePuff, triggerImpactSequence, updateProgress]);

  const handleLeftControl = useCallback((throttle: number, yaw: number) => {
    leftStickRef.current.throttle = throttle;
    leftStickRef.current.yaw = yaw;
  }, []);

  const handleRightControl = useCallback((pitch: number, roll: number) => {
    rightStickRef.current.pitch = pitch;
    rightStickRef.current.roll = roll;
  }, []);

  return (
    <div
      className={
        isPortraitRotated
          ? 'fixed top-0 left-full w-[100dvh] h-[100dvw] origin-top-left rotate-90 overflow-hidden bg-transparent select-none'
          : 'relative w-screen h-screen overflow-hidden bg-transparent select-none'
      }
    >
      {/* Dedicated WebGL canvas container (fixed full-viewport landscape stage) */}
      <div
        ref={containerRef}
        className={`fixed inset-0 w-full h-full z-[1] ${
          thermalMode && !hasGpuComposer
            ? thermalPolarity === 'bhot'
              ? 'ir-thermal-canvas-bhot'
              : 'ir-thermal-canvas'
            : ''
        }`}
      />

      {gameState === 'menu' && (
        <MainMenu
          onStart={handleStartGame}
          onOpenHangar={() => handleOpenHangar('upgrades')}
          soundEnabled={soundEnabled}
          onToggleSound={() => setSoundEnabled((prev) => !prev)}
          highScore={progress.highScore}
          maxWave={progress.maxWave}
          credits={progress.credits}
        />
      )}

      {(gameState === 'flying' || gameState === 'observing') && (
        <>
          <HUD
            speed={speed}
            altitude={altitude}
            pitchDeg={pitchDeg}
            rollDeg={rollDeg}
            headingDeg={headingDeg}
            motorLoad={motorLoad}
            currentAmps={currentAmps}
            flightTimeSec={flightTimeSec}
            battery={battery}
            batteryLevel={progress.upgrades.battery}
            rssi={rssi}
            thermalMode={thermalMode}
            thermalPolarity={thermalPolarity}
            onCycleThermalPolarity={handleCycleThermalPolarity}
            weatherMode={weatherMode}
            cameraMode={cameraMode}
            droneType={droneType}
            unlockedDrones={progress.unlockedDrones}
            bombsLeft={bombsLeft}
            hoverActive={hoverActive}
            wave={wave}
            highScore={progress.highScore}
            credits={progress.credits}
            onOpenHangar={handleOpenHangar}
            onSelectDrone={handleSelectDrone}
            onToggleThermal={handleToggleThermal}
            onCycleWeather={handleCycleWeather}
            radioEnabled={radioEnabled}
            onToggleRadio={() => setRadioEnabled((prev) => !prev)}
            onToggleCameraMode={handleToggleCameraMode}
            onToggleObserver={handleToggleObserver}
            onTriggerHover={handleTriggerHover}
            onLevelDrone={handleLevelDrone}
            onStrikeStart={handleStrikeStart}
            onStrikeEnd={handleStrikeEnd}
            isObserving={isObserving}
            isImpactObserver={gameState === 'observing'}
            obsZoom={obsZoom}
            onSelectObsZoom={handleSelectObsZoom}
            obsLaserRange={obsLaserRange}
            obsGimbalAz={obsGimbalAz}
            obsGimbalEl={obsGimbalEl}
            obsGridCoord={obsGridCoord}
            isDiving={isDiving}
            lockedTargetId={lockedTargetId}
            noSignalFlash={noSignalFlash}
            lastHitLabel={lastHitLabel}
            observerTimer={observerTimer}
            targetsRemaining={targetsRemaining}
            totalTargets={stats.totalTargets}
            score={score}
            baseIntegrity={baseIntegrity}
            baseAlert={baseAlert}
            baseThreatDist={baseThreatDist}
            baseJamLevel={baseJamLevel}
            jammerDisabled={jammerDisabled}
            aaRadarAlert={aaRadarAlert}
            droneIntegrity={droneIntegrity}
            damageHitFlash={damageHitFlash}
            flareCount={flareCount}
            enemyMissileAlert={enemyMissileAlert}
            divertedNotice={divertedNotice}
            onDeployFlares={handleDeployFlares}
            towerSubtitle={towerSubtitle}
            targetMarkers={targetMarkers}
          />
          <Controls
            onLeftChange={handleLeftControl}
            onRightChange={handleRightControl}
            disabled={gameState === 'observing' || hangarOpen}
            rotatedLandscape={isPortraitRotated}
          />
        </>
      )}

      {(gameState === 'victory' || gameState === 'gameover') && (
        <GameOverModal
          victory={gameState === 'victory'}
          stats={stats}
          credits={progress.credits}
          onRestart={handleStartGame}
          onNextWave={handleNextWave}
          onOpenHangar={() => handleOpenHangar('upgrades')}
        />
      )}

      <HangarModal
        isOpen={hangarOpen}
        initialTab={hangarTab}
        progress={progress}
        activeDrone={droneType}
        onClose={handleCloseHangar}
        onSelectDrone={handleSelectDrone}
        onUnlockDrone={handleUnlockDrone}
        onBuyUpgrade={handleBuyUpgrade}
        onSelectWarhead={handleSelectWarhead}
        onUnlockWarhead={handleUnlockWarhead}
      />
    </div>
  );
}
