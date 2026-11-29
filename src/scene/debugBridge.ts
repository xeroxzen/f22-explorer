import * as THREE from 'three';
import { soundEngine } from '../audio/soundEngine.js';
import { findExactPartCollisionsAtExplode } from './f22Geometry.js';
import {
  useExplorerStore,
  type CameraPresetId,
  type ClipAxis,
  type QualityTier,
} from '../store/explorerStore.js';

interface RegisteredHitbox {
  readonly partId: string;
  readonly mesh: THREE.Object3D;
  readonly boundsMesh: THREE.Object3D;
}

const hitboxes = new Map<string, RegisteredHitbox>();
const SCRATCH_BOX3 = new THREE.Box3();
const SCRATCH_CORNER = new THREE.Vector3();
let activeCamera: THREE.Camera | null = null;
let activeCanvas: HTMLCanvasElement | null = null;
let activeScene: THREE.Scene | null = null;

// Pre-allocated ring buffer for zero-allocation frame timing
const MAX_FRAME_SAMPLES = 600;
const frameTimesBuf = new Float64Array(MAX_FRAME_SAMPLES);
let frameTimesCount = 0;
let frameTimesHead = 0;
let fpsFrames = 0;
let fpsStartMs = performance.now();
let lastMeasuredFps = 0;
let lastFrameStampMs = 0;
let lastDrawCalls = 0;
let lastTriangles = 0;

export function registerDebugHitbox(
  partId: string,
  mesh: THREE.Object3D | null,
  boundsMesh?: THREE.Object3D | null
): void {
  if (!import.meta.env.DEV) return;
  if (mesh) {
    hitboxes.set(partId, {
      partId,
      mesh,
      boundsMesh: boundsMesh ?? mesh,
    });
  } else {
    hitboxes.delete(partId);
  }
}

export function updateDebugFrame(
  camera: THREE.Camera,
  canvas: HTMLCanvasElement,
  renderInfo?: { readonly calls: number; readonly triangles: number },
  scene?: THREE.Scene | null
): void {
  if (!import.meta.env.DEV) return;
  activeCamera = camera;
  activeCanvas = canvas;
  if (scene !== undefined) {
    activeScene = scene;
  }
  if (renderInfo) {
    lastDrawCalls = renderInfo.calls;
    lastTriangles = renderInfo.triangles;
  }

  const now = performance.now();
  if (lastFrameStampMs > 0) {
    const dtMs = now - lastFrameStampMs;
    if (dtMs > 0 && dtMs < 2000) {
      frameTimesBuf[frameTimesHead] = dtMs;
      frameTimesHead = (frameTimesHead + 1) % MAX_FRAME_SAMPLES;
      if (frameTimesCount < MAX_FRAME_SAMPLES) frameTimesCount++;
    }
  }
  lastFrameStampMs = now;

  fpsFrames++;
  const elapsed = now - fpsStartMs;
  if (elapsed >= 500) {
    lastMeasuredFps = (fpsFrames * 1000) / elapsed;
  }
}

export function installDebugHook(): void {
  if (!import.meta.env.DEV) return;
  const w = window as unknown as Record<string, unknown>;
  if (w['__f22debug']) return;

  w['__f22debug'] = {
    resetFps() {
      fpsFrames = 0;
      fpsStartMs = performance.now();
      lastMeasuredFps = 0;
      lastFrameStampMs = 0;
      frameTimesCount = 0;
      frameTimesHead = 0;
    },
    getPerfMetrics() {
      const sorted = Array.from(frameTimesBuf.subarray(0, frameTimesCount)).sort(
        (a, b) => a - b
      );
      const p50 = sorted.length > 0 ? sorted[Math.floor(sorted.length * 0.5)]! : 0;
      const p95 = sorted.length > 0 ? sorted[Math.floor(sorted.length * 0.95)]! : 0;
      const elapsed = performance.now() - fpsStartMs;
      const fps =
        elapsed > 100 && fpsFrames > 0
          ? (fpsFrames * 1000) / elapsed
          : lastMeasuredFps;
      return {
        fps,
        p50FrameMs: p50,
        p95FrameMs: p95,
        drawCalls: lastDrawCalls,
        triangles: lastTriangles,
        samples: sorted.length,
      };
    },
    getState() {
      const s = useExplorerStore.getState();
      return {
        sceneReady: s.sceneReady,
        qualityTier: s.qualityTier,
        soundMuted: s.soundMuted,
        selectedPartId: s.selectedPartId,
        showInspector: s.showInspector,
        showPartTree: s.showPartTree,
        explodeFactor: s.explodeFactor,
        xrayMode: s.xrayMode,
        clipAxis: s.clipAxis,
        clipPosition: s.clipPosition,
        bottomSheetHeightPx: s.bottomSheetHeightPx,
        rightDrawerWidthPx: s.rightDrawerWidthPx,
        mobileControlsHidden: s.mobileControlsHidden,
        enginePhase: s.engineSim.phase,
        engineOutdoors: s.engineSim.outdoors,
        leftThrustLbf: s.engineSim.left.thrustLbf,
        rightThrustLbf: s.engineSim.right.thrustLbf,
        afterburnerOn: s.engineSim.left.afterburnerOn,
        registeredHitboxes: Array.from(hitboxes.keys()),
      };
    },
    tickEngineSim(dtS: number) {
      useExplorerStore.getState().tickEngineSim(dtS);
    },
    setEnginePreset(preset: 'off' | 'mid-start' | 'idle' | 'mil' | 'ab') {
      useExplorerStore.getState().setEnginePreset(preset);
    },
    getSoundState() {
      return soundEngine.getDebugState();
    },
    setQualityTier(tier: QualityTier) {
      useExplorerStore.getState().setQualityTier(tier);
    },
    selectPart(partId: string | null) {
      useExplorerStore.getState().selectPart(partId);
    },
    setShowInspector(open: boolean) {
      useExplorerStore.getState().setShowInspector(open);
    },
    setShowPartTree(open: boolean) {
      useExplorerStore.getState().setShowPartTree(open);
    },
    setExplodeFactor(v: number) {
      useExplorerStore.getState().setExplodeFactor(v);
    },
    setXrayMode(enabled: boolean) {
      useExplorerStore.getState().setXrayMode(enabled);
    },
    setClipAxis(axis: ClipAxis) {
      useExplorerStore.getState().setClipAxis(axis);
    },
    setCameraPreset(preset: CameraPresetId) {
      useExplorerStore.getState().setCameraPreset(preset);
    },
    setMobileControlsHidden(hidden: boolean) {
      useExplorerStore.getState().setMobileControlsHidden(hidden);
    },
    getCameraPosition() {
      if (!activeCamera) return null;
      return {
        x: activeCamera.position.x,
        y: activeCamera.position.y,
        z: activeCamera.position.z,
      };
    },
    getPartScreenBounds(partId: string) {
      if (!activeCamera || !activeCanvas) return null;
      const entry = hitboxes.get(partId);
      if (!entry) return null;
      activeCamera.updateMatrixWorld();
      entry.boundsMesh.updateMatrixWorld(true);
      SCRATCH_BOX3.setFromObject(entry.boundsMesh);
      if (SCRATCH_BOX3.isEmpty()) return null;

      const rect = activeCanvas.getBoundingClientRect();
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let anyInFront = false;

      const { min, max } = SCRATCH_BOX3;
      for (let ix = 0; ix < 2; ix++) {
        for (let iy = 0; iy < 2; iy++) {
          for (let iz = 0; iz < 2; iz++) {
            SCRATCH_CORNER.set(
              ix ? max.x : min.x,
              iy ? max.y : min.y,
              iz ? max.z : min.z
            ).project(activeCamera);
            if (SCRATCH_CORNER.z >= -1 && SCRATCH_CORNER.z <= 1) {
              anyInFront = true;
            }
            const sx = rect.left + ((SCRATCH_CORNER.x + 1) / 2) * rect.width;
            const sy = rect.top + ((-SCRATCH_CORNER.y + 1) / 2) * rect.height;
            if (sx < minX) minX = sx;
            if (sx > maxX) maxX = sx;
            if (sy < minY) minY = sy;
            if (sy > maxY) maxY = sy;
          }
        }
      }

      return {
        x: minX,
        y: minY,
        width: Math.max(0, maxX - minX),
        height: Math.max(0, maxY - minY),
        inFront: anyInFront,
      };
    },
    /**
     * Exact 3D Separating Axis Theorem (SAT) collision check across all 44 parts
     * at the current explode factor.
     */
    checkPartIntersections(toleranceM = 0.005) {
      if (!activeScene) return [];
      const factor = useExplorerStore.getState().explodeFactor;
      return findExactPartCollisionsAtExplode(factor, toleranceM);
    },
    getPlumeMeshOpacities() {
      if (!activeScene) return [];
      const plumeRoot = activeScene.getObjectByName('f119-exhaust-plumes');
      if (!plumeRoot) return [];
      const out: Array<{ transparent: boolean; opacity: number }> = [];
      plumeRoot.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh || !mesh.visible) return;
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (m) {
            out.push({
              transparent: Boolean(m.transparent),
              opacity: typeof m.opacity === 'number' ? m.opacity : 1,
            });
          }
        }
      });
      return out;
    },
    getLoadedStoresViewportCoverage() {
      if (!activeScene || !activeCamera || !activeCanvas) {
        return { count: 0, minCoverage: 0, avgCoverage: 0, coverages: [] as number[] };
      }
      const baysRoot = activeScene.getObjectByName('animated-weapons-bays');
      if (!baysRoot) {
        return { count: 0, minCoverage: 0, avgCoverage: 0, coverages: [] as number[] };
      }
      activeCamera.updateMatrixWorld();
      baysRoot.updateMatrixWorld(true);
      const rect = activeCanvas.getBoundingClientRect();
      const coverages: number[] = [];

      baysRoot.traverse((obj) => {
        if (!obj.userData?.loadedStore) return;
        SCRATCH_BOX3.setFromObject(obj);
        if (SCRATCH_BOX3.isEmpty()) return;

        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        const { min, max } = SCRATCH_BOX3;
        for (let ix = 0; ix < 2; ix++) {
          for (let iy = 0; iy < 2; iy++) {
            for (let iz = 0; iz < 2; iz++) {
              SCRATCH_CORNER.set(
                ix ? max.x : min.x,
                iy ? max.y : min.y,
                iz ? max.z : min.z
              ).project(activeCamera!);
              const sx = rect.left + ((SCRATCH_CORNER.x + 1) / 2) * rect.width;
              const sy = rect.top + ((-SCRATCH_CORNER.y + 1) / 2) * rect.height;
              if (sx < minX) minX = sx;
              if (sx > maxX) maxX = sx;
              if (sy < minY) minY = sy;
              if (sy > maxY) maxY = sy;
            }
          }
        }
        const totalArea = Math.max(1e-6, (maxX - minX) * (maxY - minY));
        const interW = Math.max(0, Math.min(maxX, rect.right) - Math.max(minX, rect.left));
        const interH = Math.max(0, Math.min(maxY, rect.bottom) - Math.max(minY, rect.top));
        coverages.push((interW * interH) / totalArea);
      });

      const minCoverage = coverages.length > 0 ? Math.min(...coverages) : 0;
      const avgCoverage =
        coverages.length > 0
          ? coverages.reduce((sum, v) => sum + v, 0) / coverages.length
          : 0;
      return { count: coverages.length, minCoverage, avgCoverage, coverages };
    },
    getPartWorldBounds(partId: string) {
      const hb = hitboxes.get(partId);
      if (!hb || !activeCamera || !activeCanvas) return null;
      hb.boundsMesh.updateWorldMatrix(true, true);
      // Compute exact vertex-level world AABB (Box3.setFromObject only transforms the 8 corners
      // of an unrotated local AABB, adding ~7 cm of empty corner inflation on rotated round tyres).
      SCRATCH_BOX3.makeEmpty();
      hb.boundsMesh.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh || !mesh.geometry) return;
        const pos = mesh.geometry.getAttribute('position');
        if (!pos) return;
        for (let i = 0; i < pos.count; i++) {
          SCRATCH_CORNER.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
          SCRATCH_BOX3.expandByPoint(SCRATCH_CORNER);
        }
      });
      if (SCRATCH_BOX3.isEmpty()) return null;

      let visible = true;
      let cur: THREE.Object3D | null = hb.boundsMesh;
      while (cur) {
        if (!cur.visible) {
          visible = false;
          break;
        }
        cur = cur.parent;
      }

      const rect = activeCanvas.getBoundingClientRect();
      let minSx = Infinity;
      let maxSx = -Infinity;
      let minSy = Infinity;
      let maxSy = -Infinity;
      const { min, max } = SCRATCH_BOX3;
      for (let ix = 0; ix < 2; ix++) {
        for (let iy = 0; iy < 2; iy++) {
          for (let iz = 0; iz < 2; iz++) {
            SCRATCH_CORNER.set(
              ix ? max.x : min.x,
              iy ? max.y : min.y,
              iz ? max.z : min.z
            ).project(activeCamera);
            const sx = rect.left + ((SCRATCH_CORNER.x + 1) / 2) * rect.width;
            const sy = rect.top + ((-SCRATCH_CORNER.y + 1) / 2) * rect.height;
            if (sx < minSx) minSx = sx;
            if (sx > maxSx) maxSx = sx;
            if (sy < minSy) minSy = sy;
            if (sy > maxSy) maxSy = sy;
          }
        }
      }
      const inViewport =
        maxSx >= rect.left && minSx <= rect.right && maxSy >= rect.top && minSy <= rect.bottom;

      return {
        minX: min.x,
        maxX: max.x,
        minY: min.y,
        maxY: max.y,
        minZ: min.z,
        maxZ: max.z,
        visible,
        inViewport,
      };
    },
    getAirframeViewportCoverage() {
      if (!activeScene || !activeCamera || !activeCanvas) return null;
      const rect = activeCanvas.getBoundingClientRect();
      // Compute tight world bounds across all exterior airframe parts (excluding plumes/streamlines)
      const box = new THREE.Box3();
      for (const id of [
        'radome',
        'forward-fuselage',
        'center-fuselage',
        'aft-fuselage',
        'wing-left',
        'wing-right',
        'stabilator-left',
        'stabilator-right',
        'vertical-stabilizer-left',
        'vertical-stabilizer-right',
        'nose-landing-gear',
        'main-landing-gear-left',
        'main-landing-gear-right',
      ]) {
        const hb = hitboxes.get(id);
        if (!hb) continue;
        hb.boundsMesh.updateWorldMatrix(true, true);
        box.expandByObject(hb.boundsMesh);
      }
      if (box.isEmpty()) return null;

      let minSx = Infinity;
      let maxSx = -Infinity;
      let minSy = Infinity;
      let maxSy = -Infinity;
      const { min, max } = box;
      for (let ix = 0; ix < 2; ix++) {
        for (let iy = 0; iy < 2; iy++) {
          for (let iz = 0; iz < 2; iz++) {
            SCRATCH_CORNER.set(
              ix ? max.x : min.x,
              iy ? max.y : min.y,
              iz ? max.z : min.z
            ).project(activeCamera);
            const sx = rect.left + ((SCRATCH_CORNER.x + 1) / 2) * rect.width;
            const sy = rect.top + ((-SCRATCH_CORNER.y + 1) / 2) * rect.height;
            if (sx < minSx) minSx = sx;
            if (sx > maxSx) maxSx = sx;
            if (sy < minSy) minSy = sy;
            if (sy > maxSy) maxSy = sy;
          }
        }
      }
      const fullyInside =
        minSx >= rect.left - 2 &&
        maxSx <= rect.right + 2 &&
        minSy >= rect.top - 2 &&
        maxSy <= rect.bottom + 2;
      return { fullyInside, minSx, maxSx, minSy, maxSy, width: rect.width, height: rect.height };
    },
  };
}
