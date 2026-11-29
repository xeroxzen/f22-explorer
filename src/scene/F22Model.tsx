import { Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { Html, useGLTF } from '@react-three/drei';
import { AirflowOverlay } from './AirflowOverlay.js';
import { CockpitDetail } from './CockpitDetail.js';
import { ExhaustPlume } from './ExhaustPlume.js';
import { F119CutawayDetail, isF119CutawayPart } from './F119CutawayDetail.js';
import { WeaponsBaysDetail } from './WeaponsBaysDetail.js';
import {
  F22_BUILT_PARTS,
  SYSTEM_GROUP_COLORS,
  fsToZ,
  type BuiltPartMesh,
  type MaterialRole,
} from './f22Geometry.js';
import { registerDebugHitbox } from './debugBridge.js';
import { getComponentContent } from '../content/registry.js';
import { CONSTANTS_REGISTRY as R } from '../sim/config/registry.js';
import { useExplorerStore } from '../store/explorerStore.js';
import { useViewport } from '../ui/useViewport.js';

const DEG = Math.PI / 180;
const GLB_URL = `${import.meta.env.BASE_URL}models/f22-raptor-nlm.glb`;
const DRACO_PATH = `${import.meta.env.BASE_URL}draco/`;

const MATERIAL_PALETTE: Record<
  MaterialRole,
  { color: string; metalness: number; roughness: number; envMapIntensity?: number; opacity?: number }
> = {
  // RAM-coat dark neutral tactical grey (not blue-grey): low metalness, mid roughness
  'stealth-skin': { color: '#383a3e', metalness: 0.16, roughness: 0.50, envMapIntensity: 0.78 },
  'stealth-dark': { color: '#232528', metalness: 0.20, roughness: 0.56, envMapIntensity: 0.72 },
  'canopy-gold': { color: '#d4a238', metalness: 0.35, roughness: 0.08, envMapIntensity: 1.55, opacity: 0.68 },
  titanium: { color: '#8d96a2', metalness: 0.84, roughness: 0.30, envMapIntensity: 1.25 },
  'engine-core': { color: '#586270', metalness: 0.88, roughness: 0.24, envMapIntensity: 1.3 },
  'nozzle-ceramic': { color: '#2b313a', metalness: 0.82, roughness: 0.34, envMapIntensity: 1.2 },
  'bay-white': { color: '#cfd6de', metalness: 0.12, roughness: 0.58, envMapIntensity: 0.8 },
  'ordnance-body': { color: '#aeb7c2', metalness: 0.35, roughness: 0.44, envMapIntensity: 0.9 },
  'gear-strut': { color: '#bfc7d1', metalness: 0.80, roughness: 0.26, envMapIntensity: 1.2 },
  'cockpit-dark': { color: '#1f252e', metalness: 0.25, roughness: 0.68, envMapIntensity: 0.75 },
};

/**
 * Compute physical hinge pivot, target Euler [rx, ry, rz], and optional oleo translation offset
 * for articulating parts. Landing-gear pivots & deploy angles are derived from the GLB meshes
 * (which are authored stowed inside the wheel wells) via scripts/blender/split_f22_mesh.py.
 */
function getArticulationTarget(partId: string): {
  pivot: [number, number, number];
  rot: [number, number, number];
  posOffset?: [number, number, number];
} | null {
  const s = useExplorerStore.getState();
  if (s.explodeFactor > 0.05) return null;

  const nosePivot = R.F22_NOSE_GEAR_PIVOT_M.value;
  const mainPivot = R.F22_MAIN_GEAR_PIVOT_M.value;

  switch (partId) {
    case 'canopy':
      return {
        pivot: [0, 1.68, -3.76],
        rot: [s.canopyOpen ? R.F22_CANOPY_OPEN_DEG.value * DEG : 0, 0, 0],
      };
    case 'nose-landing-gear':
      return {
        pivot: [nosePivot[0], nosePivot[1], nosePivot[2]],
        rot: [s.gearDeployed ? R.F22_NOSE_GEAR_DEPLOY_DEG.value * DEG : 0, 0, 0],
      };
    case 'main-landing-gear-left':
      return {
        pivot: [-mainPivot[0], mainPivot[1], mainPivot[2]],
        rot: [0, 0, s.gearDeployed ? R.F22_MAIN_GEAR_DEPLOY_DEG.value * DEG : 0],
        posOffset: [0, s.gearDeployed ? R.F22_MAIN_GEAR_OLEO_EXT_M.value : 0, 0],
      };
    case 'main-landing-gear-right':
      return {
        pivot: [mainPivot[0], mainPivot[1], mainPivot[2]],
        rot: [0, 0, s.gearDeployed ? -R.F22_MAIN_GEAR_DEPLOY_DEG.value * DEG : 0],
        posOffset: [0, s.gearDeployed ? R.F22_MAIN_GEAR_OLEO_EXT_M.value : 0, 0],
      };
    case 'lef-left':
    case 'lef-right':
      return {
        pivot: [partId === 'lef-left' ? -4.3 : 4.3, 1.90, fsToZ(8.8)],
        rot: [-(s.flaps * R.F22_LEF_MAX_DEG.value) * DEG, 0, 0],
      };
    case 'flaperon-left':
      return {
        pivot: [-3.15, 1.92, fsToZ(13.1)],
        rot: [(s.flaps * 28 - s.stickRoll * 18) * DEG, 0, 0],
      };
    case 'flaperon-right':
      return {
        pivot: [3.15, 1.92, fsToZ(13.1)],
        rot: [(s.flaps * 28 + s.stickRoll * 18) * DEG, 0, 0],
      };
    case 'aileron-left':
      return {
        pivot: [-5.5, 1.87, fsToZ(12.6)],
        rot: [(-s.stickRoll * R.F22_AILERON_MAX_DEG.value) * DEG, 0, 0],
      };
    case 'aileron-right':
      return {
        pivot: [5.5, 1.87, fsToZ(12.6)],
        rot: [(s.stickRoll * R.F22_AILERON_MAX_DEG.value) * DEG, 0, 0],
      };
    case 'stabilator-left':
      return {
        pivot: [-1.80, 1.86, fsToZ(16.70)],
        rot: [
          ((s.stickPitch - s.stickRoll * 0.4) * R.F22_STABILATOR_MAX_DEG.value) * DEG,
          0,
          0,
        ],
      };
    case 'stabilator-right':
      return {
        pivot: [1.80, 1.86, fsToZ(16.70)],
        rot: [
          ((s.stickPitch + s.stickRoll * 0.4) * R.F22_STABILATOR_MAX_DEG.value) * DEG,
          0,
          0,
        ],
      };
    case 'rudder-left':
      return {
        pivot: [-2.15, 3.76, fsToZ(15.92)],
        rot: [0, (s.rudderYaw * R.F22_RUDDER_MAX_DEG.value - s.airbrake * 28) * DEG, 0],
      };
    case 'rudder-right':
      return {
        pivot: [2.15, 3.76, fsToZ(15.92)],
        rot: [0, (s.rudderYaw * R.F22_RUDDER_MAX_DEG.value + s.airbrake * 28) * DEG, 0],
      };
    case 'nozzle-2d-left':
    case 'nozzle-2d-right':
      return {
        pivot: [partId === 'nozzle-2d-left' ? -0.74 : 0.74, 0.90, 5.12],
        rot: [(-s.nozzlePitch * R.F119_NOZZLE_VECTOR_MAX_DEG.value) * DEG, 0, 0],
      };
    default:
      return null;
  }
}

interface PartNodeProps {
  readonly part: BuiltPartMesh;
  readonly gltfGeometry?: THREE.BufferGeometry | null;
  readonly clippingPlanes: readonly THREE.Plane[];
  readonly isPhone: boolean;
}

const STAGE1_LIFT_M = 1.15;

/**
 * Outward surface-normal unit vector for Stage 1 skin-panel lift (zero rotation, uniform distance).
 */
function getStage1NormalLift(part: BuiltPartMesh): [number, number, number] {
  const id = part.id;
  if (id === 'radome' || id === 'nose-avionics-bay') return [0, 0, -STAGE1_LIFT_M];
  if (id === 'nozzle-2d-left' || id === 'nozzle-2d-right') return [0, 0, STAGE1_LIFT_M];
  if (id === 'main-bay-doors' || id === 'side-bay-doors' || id === 'forward-fuselage') {
    return [0, -STAGE1_LIFT_M, 0];
  }
  if (id.endsWith('-left')) {
    if (id.includes('vertical-stabilizer') || id.includes('rudder')) {
      return [-STAGE1_LIFT_M * 0.85, STAGE1_LIFT_M * 0.52, 0];
    }
    return [-STAGE1_LIFT_M, 0, 0];
  }
  if (id.endsWith('-right')) {
    if (id.includes('vertical-stabilizer') || id.includes('rudder')) {
      return [STAGE1_LIFT_M * 0.85, STAGE1_LIFT_M * 0.52, 0];
    }
    return [STAGE1_LIFT_M, 0, 0];
  }
  // Dorsal spine panels (canopy, center-fuselage, aft-fuselage, tail-booms, refueling-receptacle)
  return [0, STAGE1_LIFT_M, 0];
}

function F22PartNode({ part, gltfGeometry, clippingPlanes, isPhone }: PartNodeProps) {
  const explodeGroupRef = useRef<THREE.Group>(null);
  const pivotRef = useRef<THREE.Group>(null);
  const selectedPartId = useExplorerStore((s) => s.selectedPartId);
  const hoveredPartId = useExplorerStore((s) => s.hoveredPartId);
  const showSystemTints = useExplorerStore((s) => s.showSystemTints);
  const showThermalColors = useExplorerStore((s) => s.showThermalColors);
  const explodeFactor = useExplorerStore((s) => s.explodeFactor);
  const xrayMode = useExplorerStore((s) => s.xrayMode);
  const cameraPreset = useExplorerStore((s) => s.cameraPreset);
  const mainBayOpen = useExplorerStore((s) => s.mainBayOpen);
  const sideBaysOpen = useExplorerStore((s) => s.sideBaysOpen);
  const gearDeployed = useExplorerStore((s) => s.gearDeployed);
  const clipAxis = useExplorerStore((s) => s.clipAxis);
  const hiddenPartIds = useExplorerStore((s) => s.hiddenPartIds);
  const isolatedPartId = useExplorerStore((s) => s.isolatedPartId);
  const selectPart = useExplorerStore((s) => s.selectPart);
  const setHoveredPart = useExplorerStore((s) => s.setHoveredPart);

  const isSelected = selectedPartId === part.id;
  const isHovered = hoveredPartId === part.id;

  // Hide procedural internal-only parts when exterior glTF is assembled (revealed in explode / X-ray / section cut)
  const internalOnlyHiddenWhenAssembled =
    !gltfGeometry &&
    part.id !== 'cockpit-displays-hud' &&
    explodeFactor <= 0.05 &&
    !xrayMode &&
    clipAxis === 'none';

  // Hide coarse placeholder cockpit boxes (and closed tub box) when inside detailed Cockpit Seat View
  const replacedByCockpitDetail =
    explodeFactor <= 0.05 &&
    cameraPreset === 'cockpit' &&
    (part.id === 'hotas-controls' ||
      part.id === 'cockpit-displays-hud' ||
      part.id === 'cockpit-tub' ||
      part.id === 'canopy');

  // Hide static closed door / generic ordnance cylinder when open-bay or open-gear-door assemblies take over
  const replacedByAnimatedBay =
    explodeFactor <= 0.05 &&
    ((part.id === 'main-bay-doors' && mainBayOpen) ||
      (part.id === 'side-bay-doors' && sideBaysOpen) ||
      (part.id === 'internal-ordnance-display' && mainBayOpen) ||
      ((part.id === 'nose-gear-doors' || part.id === 'main-gear-doors') && gearDeployed));

  const isHidden =
    internalOnlyHiddenWhenAssembled ||
    replacedByAnimatedBay ||
    hiddenPartIds.includes(part.id) ||
    (isolatedPartId !== null && isolatedPartId !== part.id);

  // Staged directional explode:
  //   Stage 1 (0.00 -> 0.33): Outer skin panels lift uniformly along their outward surface normals (zero rotation)
  //   Stage 2 (0.33 -> 0.66): Outer skin clears further & internal systems separate
  //   Stage 3 (0.66 -> 1.00): F119 engine cutaway stages slide apart axially
  const isEngineStage = isF119CutawayPart(part.id);
  const stage1Lift = useMemo(() => getStage1NormalLift(part), [part]);

  useFrame((_, delta) => {
    const g = explodeGroupRef.current;
    if (g) {
      const f = useExplorerStore.getState().explodeFactor;
      const alpha = Math.min(1, delta * 10);
      let tx = 0;
      let ty = 0;
      let tz = 0;
      if (part.isOuterSkin) {
        const t1 = Math.min(1, f / 0.33);
        const t2 = Math.max(0, Math.min(1, (f - 0.33) / 0.33));
        tx = stage1Lift[0] * t1 + (part.explode[0] - stage1Lift[0]) * t2;
        ty = stage1Lift[1] * t1 + (part.explode[1] - stage1Lift[1]) * t2;
        tz = stage1Lift[2] * t1 + (part.explode[2] - stage1Lift[2]) * t2;
      } else if (!isEngineStage) {
        const t2 = Math.max(0, Math.min(1, (f - 0.33) / 0.33));
        tx = part.explode[0] * t2;
        ty = part.explode[1] * t2;
        tz = part.explode[2] * t2;
      } else {
        const t3 = Math.max(0, Math.min(1, (f - 0.66) / 0.34));
        tx = part.explode[0] * t3;
        ty = part.explode[1] * t3;
        tz = part.explode[2] * t3;
      }
      g.position.x += (tx - g.position.x) * alpha;
      g.position.y += (ty - g.position.y) * alpha;
      g.position.z += (tz - g.position.z) * alpha;
    }

    const p = pivotRef.current;
    if (p) {
      const art = getArticulationTarget(part.id);
      const alpha = Math.min(1, delta * 9);
      const rx = art ? art.rot[0] : 0;
      const ry = art ? art.rot[1] : 0;
      const rz = art ? art.rot[2] : 0;
      p.rotation.x += (rx - p.rotation.x) * alpha;
      p.rotation.y += (ry - p.rotation.y) * alpha;
      p.rotation.z += (rz - p.rotation.z) * alpha;

      const basePivot = art ? art.pivot : [0, 0, 0];
      const off = art?.posOffset ?? [0, 0, 0];
      p.position.x += (basePivot[0] + off[0] - p.position.x) * alpha;
      p.position.y += (basePivot[1] + off[1] - p.position.y) * alpha;
      p.position.z += (basePivot[2] + off[2] - p.position.z) * alpha;

      // Expand 2D nozzle exit area with AB / power setting
      if (part.id === 'nozzle-2d-left' || part.id === 'nozzle-2d-right') {
        const es = useExplorerStore.getState().engineSim;
        const eng = part.id === 'nozzle-2d-left' ? es.left : es.right;
        const targetSy =
          useExplorerStore.getState().explodeFactor > 0.05
            ? 1
            : 0.88 + eng.nozzleOpenFraction * 0.44;
        p.scale.y += (targetSy - p.scale.y) * alpha;
      }
    }
  });

  // Snap initial articulation pose on mount so Gear Down starts resting cleanly on y = 0 at frame 1
  useEffect(() => {
    const p = pivotRef.current;
    if (!p) return;
    const art = getArticulationTarget(part.id);
    if (!art) return;
    const off = art.posOffset ?? [0, 0, 0];
    p.position.set(art.pivot[0] + off[0], art.pivot[1] + off[1], art.pivot[2] + off[2]);
    p.rotation.set(art.rot[0], art.rot[1], art.rot[2]);
  }, [part.id]);

  useEffect(() => {
    registerDebugHitbox(part.id, explodeGroupRef.current, explodeGroupRef.current);
    return () => registerDebugHitbox(part.id, null, null);
  }, [part.id]);

  const proceduralGeometry = useMemo(() => {
    if (gltfGeometry) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(part.positions, 3));
    geo.computeVertexNormals();
    return geo;
  }, [part.positions, gltfGeometry]);

  useEffect(() => {
    return () => proceduralGeometry?.dispose();
  }, [proceduralGeometry]);

  const geometry = gltfGeometry ?? proceduralGeometry!;

  const pal = MATERIAL_PALETTE[part.material];
  const groupInfo = SYSTEM_GROUP_COLORS[part.systemGroup];

  // Technical-illustration neutral metals by default; system tints ONLY when user enables toggle
  const blendedColor = useMemo(() => {
    const base = new THREE.Color(pal.color);
    if (showSystemTints && explodeFactor > 0.04) {
      const tint = new THREE.Color(groupInfo.tint);
      base.lerp(tint, Math.min(0.45, explodeFactor * 0.45));
    }
    return `#${base.getHexString()}`;
  }, [pal.color, groupInfo.tint, explodeFactor, showSystemTints]);

  const xrayGhost = xrayMode && part.isOuterSkin;
  // When Thermal Map is active on the F119 cutaway, dim non-engine airframe parts to ~30% so thermal colors dominate
  const thermalDimAirframe =
    showThermalColors && explodeFactor > 0.65 && !isEngineStage && cameraPreset === 'thermal-cutaway';
  const transparent = xrayGhost || thermalDimAirframe || pal.opacity !== undefined;
  const opacity = xrayGhost ? 0.18 : thermalDimAirframe ? 0.28 : (pal.opacity ?? 1);
  const emissive = isSelected ? '#0ea5e9' : isHovered ? '#38bdf8' : '#000000';
  const emissiveIntensity = isSelected ? 0.45 : isHovered ? 0.22 : 0;

  const showLeaderLabel =
    !isHidden &&
    cameraPreset !== 'cockpit' &&
    (isSelected || (!isPhone && isHovered && explodeFactor > 0.05));
  const content = showLeaderLabel ? getComponentContent(part.id) : null;

  const initArt = getArticulationTarget(part.id);
  const pivot: [number, number, number] = initArt ? initArt.pivot : [0, 0, 0];

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    selectPart(part.id);
  };

  const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    setHoveredPart(part.id);
    document.body.style.cursor = 'pointer';
  };

  const handlePointerOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (useExplorerStore.getState().hoveredPartId === part.id) {
      setHoveredPart(null);
      document.body.style.cursor = 'auto';
    }
  };

  return (
    <group
      ref={explodeGroupRef}
      name={part.id}
      visible={!isHidden}
      onClick={handleClick}
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
    >
      <group position={pivot} ref={pivotRef}>
        <group
          position={[
            -pivot[0],
            -pivot[1] + (!gltfGeometry && part.id !== 'cockpit-displays-hud' ? -0.82 : 0),
            -pivot[2],
          ]}
        >
          {isEngineStage ? (
            <F119CutawayDetail
              partId={part.id}
              clippingPlanes={clippingPlanes}
              isSelected={isSelected}
              isHovered={isHovered}
            />
          ) : (
            !replacedByCockpitDetail &&
            !(part.id === 'cockpit-displays-hud' && cameraPreset !== 'cockpit' && explodeFactor <= 0.05) && (
              <mesh geometry={geometry} castShadow receiveShadow>
                {part.material === 'canopy-gold' ? (
                  <meshPhysicalMaterial
                    color={blendedColor}
                    metalness={0.35}
                    roughness={0.08}
                    ior={1.52}
                    reflectivity={0.96}
                    clearcoat={1}
                    clearcoatRoughness={0.06}
                    envMapIntensity={1.55}
                    transparent
                    opacity={xrayGhost ? 0.16 : 0.68}
                    emissive={emissive}
                    emissiveIntensity={emissiveIntensity}
                    clippingPlanes={clippingPlanes as THREE.Plane[]}
                    side={THREE.DoubleSide}
                  />
                ) : (
                  <meshStandardMaterial
                    color={blendedColor}
                    metalness={pal.metalness}
                    roughness={pal.roughness}
                    envMapIntensity={pal.envMapIntensity ?? 1.0}
                    transparent={transparent}
                    opacity={opacity}
                    depthWrite={!xrayGhost && !thermalDimAirframe}
                    emissive={emissive}
                    emissiveIntensity={emissiveIntensity}
                    clippingPlanes={clippingPlanes as THREE.Plane[]}
                    clipShadows
                    side={clippingPlanes.length > 0 ? THREE.DoubleSide : THREE.FrontSide}
                  />
                )}
              </mesh>
            )
          )}

          {part.id === 'cockpit-displays-hud' && cameraPreset === 'cockpit' && (
            <CockpitDetail clippingPlanes={clippingPlanes} />
          )}
        </group>
      </group>

      {showLeaderLabel && content && (
        <Html
          position={[part.anchor[0], part.anchor[1] + 0.45, part.anchor[2]]}
          center
          style={{ pointerEvents: 'none' }}
        >
          <div className="leader-callout" data-testid={`leader-label-${part.id}`}>
            <span
              className="leader-dot"
              style={{ background: groupInfo.tint }}
            />
            <span className="leader-text">{content.title}</span>
          </div>
        </Html>
      )}
    </group>
  );
}

/**
 * Supporting landing-gear hardware (APPROXIMATE parametric assemblies matching GLB wheel wells):
 * - Gear Down: one single coaxial titanium oleo strut + V-shaped scissor torque link per main leg
 *   connecting the GLB wheel-well attachment directly to the deployed wheel axle (±1.356, -0.865, 2.437),
 *   plus thin (2.2 cm <= 3 cm) ExtrudeGeometry hinged stealth-serrated bay doors rotating about the
 *   wheel-well edges (no box geometry).
 * - Gear Up on ground (non-Airflow mode): 3-point hydraulic maintenance jacks supporting the jet.
 */
function LandingGearSupportDetails({
  clippingPlanes,
}: {
  readonly clippingPlanes: readonly THREE.Plane[];
}) {
  const gearDeployed = useExplorerStore((s) => s.gearDeployed);
  const explodeFactor = useExplorerStore((s) => s.explodeFactor);
  const activeMode = useExplorerStore((s) => s.activeMode);

  // Thin (2.2 cm <= 3 cm) parametric hinged gear-door panels sized to GLB wheel-well outlines (APPROXIMATE)
  const { mainDoorGeo, noseDoorGeo } = useMemo(() => {
    const thicknessM = 0.022;
    const mainShape = new THREE.Shape();
    mainShape.moveTo(-0.66, 0);
    mainShape.lineTo(0.66, 0);
    mainShape.lineTo(0.58, -0.68);
    mainShape.lineTo(-0.58, -0.68);
    mainShape.closePath();
    const mGeo = new THREE.ExtrudeGeometry(mainShape, {
      depth: thicknessM,
      bevelEnabled: false,
    });
    // Align panel thickness along X, length along Z, hanging height along -Y from hinge edge (y = 0)
    mGeo.rotateY(Math.PI / 2);
    mGeo.translate(-thicknessM / 2, 0, 0);

    const noseShape = new THREE.Shape();
    noseShape.moveTo(-0.70, 0);
    noseShape.lineTo(0.70, 0);
    noseShape.lineTo(0.64, -0.48);
    noseShape.lineTo(-0.64, -0.48);
    noseShape.closePath();
    const nGeo = new THREE.ExtrudeGeometry(noseShape, {
      depth: thicknessM,
      bevelEnabled: false,
    });
    nGeo.rotateY(Math.PI / 2);
    nGeo.translate(-thicknessM / 2, 0, 0);

    return { mainDoorGeo: mGeo, noseDoorGeo: nGeo };
  }, []);

  useEffect(() => {
    return () => {
      mainDoorGeo.dispose();
      noseDoorGeo.dispose();
    };
  }, [mainDoorGeo, noseDoorGeo]);

  if (explodeFactor > 0.05) return null;

  const liftY = R.F22_GROUND_LIFT_Y_M.value;
  const mainPivot = R.F22_MAIN_GEAR_PIVOT_M.value;
  const showJacks = !gearDeployed && activeMode !== 'airflow';

  return (
    <group name="landing-gear-support-details">
      {gearDeployed && (
        <>
          {/* Main landing gear: ONE single coaxial oleo strut + scissor torque link per leg + thin hinged door */}
          {([-1, 1] as const).map((side) => (
            <group key={side}>
              {/* Single coaxial oleo strut from wheel-well ceiling (y=+0.42) directly to deployed axle (x=±1.356, y=-0.865) */}
              <group position={[side * 1.356, 0, mainPivot[2]]}>
                <mesh position={[0, -0.22, 0]} castShadow>
                  <cylinderGeometry args={[0.052, 0.044, 1.28, 12]} />
                  <meshStandardMaterial
                    color="#bfc7d1"
                    metalness={0.84}
                    roughness={0.24}
                    clippingPlanes={clippingPlanes as THREE.Plane[]}
                  />
                </mesh>
                {/* V-shaped scissor torque link on aft face of oleo strut */}
                <mesh position={[0, -0.46, 0.085]} rotation={[0.58, 0, 0]} castShadow>
                  <cylinderGeometry args={[0.016, 0.016, 0.24, 8]} />
                  <meshStandardMaterial
                    color="#94a3b8"
                    metalness={0.82}
                    roughness={0.28}
                    clippingPlanes={clippingPlanes as THREE.Plane[]}
                  />
                </mesh>
                <mesh position={[0, -0.64, 0.085]} rotation={[-0.58, 0, 0]} castShadow>
                  <cylinderGeometry args={[0.016, 0.016, 0.24, 8]} />
                  <meshStandardMaterial
                    color="#94a3b8"
                    metalness={0.82}
                    roughness={0.28}
                    clippingPlanes={clippingPlanes as THREE.Plane[]}
                  />
                </mesh>
              </group>

              {/* Thin (2.2 cm) main gear bay door hinged at outer wheel-well edge, hanging roughly vertical */}
              <group position={[side * 1.68, 0.08, mainPivot[2]]} rotation={[0, 0, side * 0.10]}>
                <mesh geometry={mainDoorGeo} castShadow receiveShadow>
                  <meshStandardMaterial
                    color="#383a3e"
                    metalness={0.16}
                    roughness={0.5}
                    clippingPlanes={clippingPlanes as THREE.Plane[]}
                  />
                </mesh>
              </group>
            </group>
          ))}

          {/* Thin (2.2 cm) twin nose gear bay doors hinged at nose wheel-well edges, hanging roughly vertical */}
          {([-1, 1] as const).map((side) => (
            <group
              key={`nose-door-${side}`}
              position={[side * 0.34, 0.06, -4.18]}
              rotation={[0, 0, side * 0.08]}
            >
              <mesh geometry={noseDoorGeo} castShadow receiveShadow>
                <meshStandardMaterial
                  color="#383a3e"
                  metalness={0.16}
                  roughness={0.5}
                  clippingPlanes={clippingPlanes as THREE.Plane[]}
                />
              </mesh>
            </group>
          ))}
        </>
      )}

      {/* Ground maintenance jacks when Gear Up indoors/apron (hidden in Airflow in-flight mode) */}
      {showJacks && (
        <group name="maintenance-jacks">
          {(
            [
              [0, -4.1],
              [-1.45, 2.43],
              [1.45, 2.43],
            ] as const
          ).map(([jx, jz], idx) => (
            <group key={idx} position={[jx, -liftY, jz]}>
              {/* Tripod base ring */}
              <mesh position={[0, 0.04, 0]} castShadow receiveShadow>
                <cylinderGeometry args={[0.26, 0.34, 0.08, 12]} />
                <meshStandardMaterial color="#d97706" metalness={0.35} roughness={0.5} />
              </mesh>
              {/* Hydraulic jack column */}
              <mesh position={[0, liftY * 0.48, 0]} castShadow>
                <cylinderGeometry args={[0.07, 0.09, liftY * 0.88, 12]} />
                <meshStandardMaterial color="#f59e0b" metalness={0.35} roughness={0.45} />
              </mesh>
              {/* Upper steel jack ram contacting airframe jacking pad */}
              <mesh position={[0, liftY - 0.08, 0]} castShadow>
                <cylinderGeometry args={[0.045, 0.045, 0.24, 10]} />
                <meshStandardMaterial color="#cbd5e1" metalness={0.85} roughness={0.22} />
              </mesh>
            </group>
          ))}
        </group>
      )}
    </group>
  );
}

function F22ModelInner({
  clippingPlanes,
  isPhone,
}: {
  readonly clippingPlanes: readonly THREE.Plane[];
  readonly isPhone: boolean;
}) {
  // Load Draco-compressed NLM CC-BY 4.0 glTF exterior (33 split parts) with local decoder
  const gltf = useGLTF(GLB_URL, DRACO_PATH);

  const gltfPartMap = useMemo(() => {
    const map = new Map<string, THREE.BufferGeometry>();
    gltf.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh && mesh.geometry && mesh.name) {
        map.set(mesh.name, mesh.geometry);
      }
    });
    return map;
  }, [gltf.scene]);

  return (
    <group name="f22-airframe" position={[0, R.F22_GROUND_LIFT_Y_M.value, 0]}>
      {F22_BUILT_PARTS.map((part) => (
        <F22PartNode
          key={part.id}
          part={part}
          gltfGeometry={gltfPartMap.get(part.id) ?? null}
          clippingPlanes={clippingPlanes}
          isPhone={isPhone}
        />
      ))}
      <LandingGearSupportDetails clippingPlanes={clippingPlanes} />
      <WeaponsBaysDetail clippingPlanes={clippingPlanes} />
      <ExhaustPlume clippingPlanes={clippingPlanes} />
      <AirflowOverlay />
    </group>
  );
}

export function F22Model() {
  const { isPhone } = useViewport();
  const clipAxis = useExplorerStore((s) => s.clipAxis);
  const clipPosition = useExplorerStore((s) => s.clipPosition);

  const clippingPlanes = useMemo(() => {
    if (clipAxis === 'none') return [];
    const normal =
      clipAxis === 'x'
        ? new THREE.Vector3(-1, 0, 0)
        : clipAxis === 'y'
          ? new THREE.Vector3(0, -1, 0)
          : new THREE.Vector3(0, 0, -1);
    return [new THREE.Plane(normal, clipPosition)];
  }, [clipAxis, clipPosition]);

  return (
    <Suspense fallback={null}>
      <F22ModelInner clippingPlanes={clippingPlanes} isPhone={isPhone} />
    </Suspense>
  );
}
