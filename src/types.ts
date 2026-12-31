import * as THREE from 'three';

export type GameState = 'menu' | 'flying' | 'observing' | 'victory' | 'gameover';

export type CameraMode = 'fpv' | 'chase' | 'observer';

export type WeatherMode = 'day' | 'night' | 'storm';

export type ObsZoom = 1 | 4 | 8;

export type ThermalPolarity = 'whot' | 'bhot';

export type DroneType = 'kamikaze' | 'bomber' | 'recon' | 'reaper';

export type UpgradeKey = 'battery' | 'motors' | 'antenna' | 'warhead';

export type UpgradeLevel = 1 | 2 | 3;

export type WarheadType = 'heat' | 'thermobaric' | 'fragmentation';

export interface WarheadSpec {
  id: WarheadType;
  name: string;
  shortName: string;
  unlockCost: number;
  accent: string;
  armorRadiusMult: number;
  infantryRadiusMult: number;
  tag: string;
  description: string;
}

export const WARHEAD_SPECS: Record<WarheadType, WarheadSpec> = {
  heat: {
    id: 'heat',
    name: 'Ojiva HEAT Antitanque',
    shortName: 'HEAT',
    unlockCost: 0,
    accent: '#f59e0b',
    armorRadiusMult: 1.0,
    infantryRadiusMult: 1.0,
    tag: 'Carga Hueca · Perforante',
    description: 'Chorro metálico de alta penetración contra blindaje reactivo y jaulas antidrones.',
  },
  thermobaric: {
    id: 'thermobaric',
    name: 'Ojiva Termobárica',
    shortName: 'TERMOBÁRICA',
    unlockCost: 750,
    accent: '#ef4444',
    armorRadiusMult: 1.45,
    infantryRadiusMult: 1.35,
    tag: '+45% Radio · Onda Expansiva',
    description: 'Nube aerosol de sobrepresión extrema que arrasa blindados cercanos y búnkeres.',
  },
  fragmentation: {
    id: 'fragmentation',
    name: 'Ojiva de Fragmentación',
    shortName: 'FRAGMENTACIÓN',
    unlockCost: 600,
    accent: '#38bdf8',
    armorRadiusMult: 1.12,
    infantryRadiusMult: 1.85,
    tag: '+85% Metralla · Anti-AA/Inf.',
    description: 'Corona de 2,400 fragmentos de tungsteno ideal contra escuadras, C-RAM y vehículos ligeros.',
  },
};

export interface DroneSpec {
  id: DroneType;
  name: string;
  shortName: string;
  maxSpeedKmh: number;
  tag: string;
  accent: string;
  unlockCost: number;
  unlockWave: number;
  description: string;
}

export const DRONE_SPECS: Record<DroneType, DroneSpec> = {
  kamikaze: {
    id: 'kamikaze',
    name: 'FPV Kamikaze Interceptor',
    shortName: 'KAMIKAZE',
    maxSpeedKmh: 195,
    tag: '195 KM/H · Carga RPG',
    accent: '#e65100',
    unlockCost: 0,
    unlockWave: 1,
    description: 'Chasis ligero de carbono con carga hueca RPG-7 para picadas extremas ultra ágiles.',
  },
  recon: {
    id: 'recon',
    name: 'Nocturno / Térmico Recon',
    shortName: 'RECON IR',
    maxSpeedKmh: 125,
    tag: 'Térmica IR · LQ 100%',
    accent: '#65a30d',
    unlockCost: 1000,
    unlockWave: 2,
    description: 'Visión térmica automática de alto contraste y enlace digital inmune a interferencias EW.',
  },
  bomber: {
    id: 'bomber',
    name: 'Bombardero Pesado (6R)',
    shortName: 'BOMBARDERO',
    maxSpeedKmh: 92,
    tag: 'Hexacóptero · 3 Granadas',
    accent: '#94a3b8',
    unlockCost: 2500,
    unlockWave: 3,
    description: 'Hexacóptero estable de gran altura con cámara ventral y bastidor de 3 granadas antitanque.',
  },
  reaper: {
    id: 'reaper',
    name: 'UCAV Reaper (Misiles)',
    shortName: 'REAPER',
    maxSpeedKmh: 145,
    tag: 'Ala Fija · 4 Misiles AGM',
    accent: '#b8bec4',
    unlockCost: 0,
    unlockWave: 1,
    description: 'Dron militar de ala fija tipo MQ-9 Reaper con crucero constante, estelas alares y 4 misiles guiados aire-tierra.',
  },
};

export interface PlayerProgress {
  highScore: number;
  maxWave: number;
  credits: number;
  unlockedDrones: Record<DroneType, boolean>;
  upgrades: Record<UpgradeKey, UpgradeLevel>;
  selectedDrone: DroneType;
  unlockedWarheads: Record<WarheadType, boolean>;
  selectedWarhead: WarheadType;
}

export interface Target {
  id: string;
  type: 'tank' | 'apc';
  position: { x: number; y: number; z: number };
  rotation: number;
  speed: number;
  waypointIndex: number;
  health: number;
  maxHealth: number;
  destroyed: boolean;
  mesh: THREE.Group;
  turret?: THREE.Group;
  wheels?: THREE.Object3D[];
  trackTex?: THREE.CanvasTexture;
  fireCooldown?: number;
  burnTime: number;
  breached?: boolean;
  escaping?: boolean;
  escapeTargetX?: number;
  escapeTargetZ?: number;
  cookOffActive?: boolean;
  cookOffTimer?: number;
  cookOffPopped?: boolean;
  cookOffSmokeAccum?: number;
  cookOffHissStage?: number;
  turretOrigPos?: THREE.Vector3;
  turretOrigRot?: THREE.Euler;
  turretVel?: THREE.Vector3;
  turretRotVel?: THREE.Vector3;
  turretFlying?: boolean;
  turretBounced?: boolean;
  formationSlotX?: number;
  formationEvadeDir?: number;
  smokeScreenTimer?: number;
  smokeCooldown?: number;
  smokeEmitAccum?: number;
  lockExposureSec?: number;
  hasAPS?: boolean;
  apsCharges?: number;
  apsMaxCharges?: number;
  apsGroup?: THREE.Group;
  apsBeaconMat?: THREE.MeshBasicMaterial;
  box: THREE.Box3;
}

export interface TargetMarker {
  id: string;
  type: 'tank' | 'apc';
  x: number;
  y: number;
  boxW?: number;
  boxH?: number;
  speedKmh?: number;
  label?: string;
  distance: number;
  visible: boolean;
  locked: boolean;
  hasAPS?: boolean;
  apsActive?: boolean;
  smokeActive?: boolean;
}

export interface Soldier {
  mesh: THREE.Group;
  bodyGroup: THREE.Group;
  leftLeg: THREE.Object3D;
  rightLeg: THREE.Object3D;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  muzzleFlash: THREE.Mesh;
  muzzleWorldOffset: THREE.Vector3;
  homePos: THREE.Vector3;
  coverPos: THREE.Vector3;
  escortTargetId?: string;
  escortOffset?: THREE.Vector3;
  patrolOffset: number;
  patrolSpeed: number;
  patrolDir: number;
  phase: number;
  inCover: boolean;
  coverBlend: number;
  fireCooldown: number;
  burstLeft: number;
  muzzleFlashTimer: number;
  mixer?: THREE.AnimationMixer;
  actions?: {
    idle?: THREE.AnimationAction;
    walk?: THREE.AnimationAction;
    run?: THREE.AnimationAction;
  };
  currentActionName?: 'idle' | 'walk' | 'run' | 'crouch';
  isGltf?: boolean;
  fleeDir?: THREE.Vector3;
  dead?: boolean;
  deathVel?: THREE.Vector3;
  deathRotVel?: THREE.Vector3;
  deathAge?: number;
  hitbox?: THREE.Box3;
  spineBone?: THREE.Object3D;
  rightArmBone?: THREE.Object3D;
  rightForeArmBone?: THREE.Object3D;
  rightHandBone?: THREE.Object3D;
  leftArmBone?: THREE.Object3D;
  leftForeArmBone?: THREE.Object3D;
  leftHandBone?: THREE.Object3D;
  rifleGripRight?: THREE.Object3D;
  rifleGripLeft?: THREE.Object3D;
  aimPitch?: number;
  fixedElevationY?: number;
}

export interface GameStats {
  score: number;
  targetsDestroyed: number;
  totalTargets: number;
  dronesUsed: number;
  accuracy: number;
  wave: number;
  enemySpeedKmh: number;
  waveBonus: number;
  waveCredits: number;
  isNewRecord: boolean;
  highScore: number;
  maxWave: number;
  baseIntegrity?: number;
  baseDefeated?: boolean;
}
