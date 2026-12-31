import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  DroneType,
  DRONE_SPECS,
  UpgradeKey,
  UpgradeLevel,
  WarheadType,
  WARHEAD_SPECS,
} from '../types';
import { createProceduralTextures } from '../game/textures';
import {
  buildFPVDrone,
  buildReconDrone,
  buildBomberHexDrone,
  buildReaperUCAV,
  DroneBuildResult,
} from '../game/models';

interface HangarViewport3DProps {
  activeDrone: DroneType;
  selectedWarhead: WarheadType;
  upgrades: Record<UpgradeKey, UpgradeLevel>;
}

export const HangarViewport3D: React.FC<HangarViewport3DProps> = ({
  activeDrone,
  selectedWarhead,
  upgrades,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const activeDroneRef = useRef<DroneType>(activeDrone);
  const warheadRef = useRef<WarheadType>(selectedWarhead);
  const upgradesRef = useRef(upgrades);
  const [contextLost, setContextLost] = useState(false);

  useEffect(() => {
    activeDroneRef.current = activeDrone;
  }, [activeDrone]);

  useEffect(() => {
    warheadRef.current = selectedWarhead;
  }, [selectedWarhead]);

  useEffect(() => {
    upgradesRef.current = upgrades;
  }, [upgrades]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', alpha: false });
    } catch {
      setContextLost(true);
      return;
    }

    const width = Math.max(240, container.clientWidth);
    const height = Math.max(180, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => setContextLost(false);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x090b0f);
    scene.fog = new THREE.FogExp2(0x090b0f, 0.045);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 60);
    camera.position.set(0, 2.35, 5.2);
    camera.lookAt(0, 0.48, 0);

    // Three-point tactical hangar studio lighting + overhead spot light
    const hemiLight = new THREE.HemisphereLight(0x9fb8d4, 0x181c22, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.1);
    keyLight.position.set(4.5, 7.2, 4.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 20;
    keyLight.shadow.camera.left = -4;
    keyLight.shadow.camera.right = 4;
    keyLight.shadow.camera.top = 4;
    keyLight.shadow.camera.bottom = -4;
    keyLight.shadow.bias = -0.0006;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.35);
    rimLight.position.set(-4.2, 3.6, -4.8);
    scene.add(rimLight);

    const overheadSpot = new THREE.SpotLight(0x34d399, 28, 18, Math.PI / 4.8, 0.55, 1.2);
    overheadSpot.position.set(0, 6.4, 0);
    overheadSpot.target.position.set(0, 0.2, 0);
    scene.add(overheadSpot);
    scene.add(overheadSpot.target);

    // Hangar floor + illuminated rotating turntable platform
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0d1016,
      roughness: 0.78,
      metalness: 0.35,
    });
    const floorMesh = new THREE.Mesh(new THREE.CircleGeometry(14, 48), floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = -0.34;
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    const gridHelper = new THREE.GridHelper(22, 22, 0x1e293b, 0x141b26);
    gridHelper.position.y = -0.335;
    scene.add(gridHelper);

    // Outer stationary pedestal base
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x181d25,
      roughness: 0.45,
      metalness: 0.75,
    });
    const basePedestal = new THREE.Mesh(new THREE.CylinderGeometry(2.42, 2.68, 0.22, 48), baseMat);
    basePedestal.position.y = -0.23;
    basePedestal.receiveShadow = true;
    scene.add(basePedestal);

    // Glowing LED halo rim ring around turntable
    const ledRingMat = new THREE.MeshBasicMaterial({ color: 0x34d399 });
    const ledRing = new THREE.Mesh(new THREE.TorusGeometry(2.36, 0.028, 12, 72), ledRingMat);
    ledRing.rotation.x = Math.PI / 2;
    ledRing.position.y = -0.11;
    scene.add(ledRing);

    // Subtle overhead light cone beam illuminating the turntable
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.055,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const lightCone = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 2.35, 6.2, 32, 1, true), coneMat);
    lightCone.position.y = 3.0;
    scene.add(lightCone);

    // Rotating turntable group (rotates deck markings + mounted drone together)
    const turntableGroup = new THREE.Group();
    scene.add(turntableGroup);

    const deckMat = new THREE.MeshStandardMaterial({
      color: 0x202731,
      roughness: 0.36,
      metalness: 0.72,
    });
    const deckDisc = new THREE.Mesh(new THREE.CylinderGeometry(2.26, 2.32, 0.12, 48), deckMat);
    deckDisc.position.y = -0.06;
    deckDisc.receiveShadow = true;
    turntableGroup.add(deckDisc);

    // Radial precision degree tick marks on the turntable deck
    const tickMat = new THREE.MeshBasicMaterial({ color: 0x64748b });
    const tickGeo = new THREE.BoxGeometry(0.025, 0.008, 0.16);
    for (let i = 0; i < 24; i++) {
      const angle = (i / 24) * Math.PI * 2;
      const tick = new THREE.Mesh(tickGeo, i % 6 === 0 ? ledRingMat : tickMat);
      tick.position.set(Math.sin(angle) * 2.04, 0.005, Math.cos(angle) * 2.04);
      tick.rotation.y = angle;
      turntableGroup.add(tick);
    }

    // Inner calibration ring on platform
    const innerRing = new THREE.Mesh(
      new THREE.RingGeometry(1.18, 1.22, 48),
      new THREE.MeshBasicMaterial({ color: 0x475569, side: THREE.DoubleSide }),
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.006;
    turntableGroup.add(innerRing);

    // Build all 4 selectable 3D drone models once
    const tex = createProceduralTextures(renderer.capabilities.getMaxAnisotropy());
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envRT = pmrem.fromEquirectangular(tex.skyMap);
    scene.environment = envRT.texture;
    if ('environmentIntensity' in scene) {
      (scene as THREE.Scene & { environmentIntensity: number }).environmentIntensity = 0.95;
    }
    pmrem.dispose();

    const droneRigs: Record<DroneType, DroneBuildResult> = {
      kamikaze: buildFPVDrone(tex),
      recon: buildReconDrone(tex),
      bomber: buildBomberHexDrone(tex),
      reaper: buildReaperUCAV(tex),
    };

    const droneSpecs3D: Record<DroneType, { scale: number; y: number }> = {
      kamikaze: { scale: 2.3, y: 0.62 },
      recon: { scale: 2.25, y: 0.62 },
      bomber: { scale: 1.48, y: 0.72 },
      reaper: { scale: 0.88, y: 0.76 },
    };

    (Object.keys(droneRigs) as DroneType[]).forEach((k) => {
      const rig = droneRigs[k];
      rig.group.scale.setScalar(droneSpecs3D[k].scale);
      rig.group.position.set(0, droneSpecs3D[k].y, 0);
      rig.group.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
      rig.group.visible = k === activeDroneRef.current;
      turntableGroup.add(rig.group);
    });

    // Interactive pointer drag to inspect drone manually
    let dragging = false;
    let lastPtrX = 0;
    let lastPtrY = 0;
    let camElevation = 2.2;
    let targetYaw = 0.45;
    let autoIdleWait = 0;

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      lastPtrX = e.clientX;
      lastPtrY = e.clientY;
      autoIdleWait = 1.6;
      try {
        renderer.domElement.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastPtrX;
      const dy = e.clientY - lastPtrY;
      lastPtrX = e.clientX;
      lastPtrY = e.clientY;
      targetYaw += dx * 0.012;
      camElevation = THREE.MathUtils.clamp(camElevation + dy * 0.01, 0.95, 4.1);
      autoIdleWait = 1.6;
    };
    const onPointerUp = () => {
      dragging = false;
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(240, Math.floor(entry.contentRect.width));
      const h = Math.max(180, Math.floor(entry.contentRect.height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    let disposed = false;
    let prevTime = performance.now();

    const animate = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - prevTime) / 1000, 0.08);
      prevTime = now;

      const curDrone = activeDroneRef.current;
      const curWarhead = warheadRef.current;

      // Sync visible drone & warhead accent illumination
      (Object.keys(droneRigs) as DroneType[]).forEach((k) => {
        const rig = droneRigs[k];
        const isCurrent = k === curDrone;
        rig.group.visible = isCurrent;
        if (isCurrent) {
          // Gentle floating hover breathing + idle prop spin
          rig.group.position.y = droneSpecs3D[k].y + Math.sin(now * 0.0022) * 0.035;
          for (let i = 0; i < rig.props.length; i++) {
            rig.props[i].rotation.y += (i % 2 === 0 ? 1 : -1) * 7.5 * dt;
          }
          if (k === 'reaper') {
            const rr = rig as typeof rig & {
              eoTurret?: THREE.Object3D;
              eoBallPivot?: THREE.Object3D;
              aileronLeft?: THREE.Object3D;
              aileronRight?: THREE.Object3D;
              ruddervatorLeft?: THREE.Object3D;
              ruddervatorRight?: THREE.Object3D;
              strobeWhiteMats?: THREE.MeshBasicMaterial[];
            };
            if (rr.eoTurret) rr.eoTurret.rotation.y = Math.sin(now * 0.0011) * 0.55;
            if (rr.eoBallPivot) rr.eoBallPivot.rotation.x = -0.18 + Math.cos(now * 0.0009) * 0.1;
            const ctrlSweep = Math.sin(now * 0.0016) * 0.28;
            if (rr.aileronLeft) rr.aileronLeft.rotation.x = ctrlSweep;
            if (rr.aileronRight) rr.aileronRight.rotation.x = -ctrlSweep;
            if (rr.ruddervatorLeft) rr.ruddervatorLeft.rotation.x = ctrlSweep * 0.65;
            if (rr.ruddervatorRight) rr.ruddervatorRight.rotation.x = -ctrlSweep * 0.65;
            if (rr.strobeWhiteMats) {
              const sc = (now * 0.001) % 1.45;
              const on = sc < 0.065 || (sc > 0.16 && sc < 0.225);
              rr.strobeWhiteMats.forEach((m) => m.color.setHex(on ? 0xffffff : 0x222933));
            }
          }
        }
      });

      const accentHex =
        curWarhead === 'thermobaric'
          ? 0xef4444
          : curWarhead === 'fragmentation'
            ? 0x38bdf8
            : new THREE.Color(DRONE_SPECS[curDrone].accent).getHex();
      ledRingMat.color.setHex(accentHex);
      coneMat.color.setHex(accentHex);
      overheadSpot.color.setHex(accentHex);

      if (autoIdleWait > 0) {
        autoIdleWait = Math.max(0, autoIdleWait - dt);
      } else if (!dragging) {
        targetYaw += dt * 0.62;
      }

      turntableGroup.rotation.y = THREE.MathUtils.damp(turntableGroup.rotation.y, targetYaw, 9, dt);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, camElevation, 7, dt);
      const camDist = curDrone === 'reaper' ? 5.6 : 4.7;
      camera.position.z = THREE.MathUtils.damp(camera.position.z, camDist, 7, dt);
      camera.lookAt(0, 0.5, 0);

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        if (mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mats.forEach((m) => m.dispose());
        }
      });
      tex.dispose();
      envRT.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, []);

  const warheadSpec = WARHEAD_SPECS[selectedWarhead];
  const droneSpec = DRONE_SPECS[activeDrone];

  return (
    <div className="relative w-full h-full min-h-[190px] bg-zinc-950 rounded-xl overflow-hidden border border-white/15">
      {contextLost ? (
        <div className="w-full h-full flex flex-col items-center justify-center text-center p-4 bg-zinc-950 text-zinc-300">
          <div className="text-xs font-black text-emerald-400">{droneSpec.name}</div>
          <div className="text-[11px] text-zinc-400 mt-1">Vista 3D en pausa · Ojiva {warheadSpec.shortName}</div>
        </div>
      ) : (
        <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing touch-none" />
      )}

      {/* Subtle semantic DOM overlay showing active model & warhead on the turntable */}
      <div className="absolute top-2.5 left-3 right-3 flex items-center justify-between pointer-events-none">
        <div>
          <div className="text-xs font-black tracking-wide" style={{ color: droneSpec.accent }}>
            {droneSpec.name}
          </div>
          <div className="text-[10px] text-zinc-400">
            Ojiva: <span className="font-bold text-white">{warheadSpec.shortName}</span> · Arrastra para rotar
          </div>
        </div>
        <div className="text-[10px] font-bold text-zinc-400 tabular-nums">
          N{upgrades.motors}/{upgrades.battery}/{upgrades.antenna}/{upgrades.warhead}
        </div>
      </div>
    </div>
  );
};
