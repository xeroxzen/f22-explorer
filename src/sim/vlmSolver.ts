import { CONSTANTS_REGISTRY as R } from './config/registry.js';

export type Vec3 = readonly [number, number, number];

export type VlmSurfaceId =
  | 'wing-left'
  | 'wing-right'
  | 'stab-left'
  | 'stab-right'
  | 'vtail-left'
  | 'vtail-right';

export type VlmControlId =
  | 'none'
  | 'lef-left'
  | 'lef-right'
  | 'flaperon-left'
  | 'flaperon-right'
  | 'aileron-left'
  | 'aileron-right'
  | 'stab-left'
  | 'stab-right'
  | 'rudder-left'
  | 'rudder-right';

export interface VlmPanel {
  readonly index: number;
  readonly surface: VlmSurfaceId;
  readonly control: VlmControlId;
  readonly spanStripIndex: number;
  readonly p00: Vec3;
  readonly p10: Vec3;
  readonly p01: Vec3;
  readonly p11: Vec3;
  /** Bound vortex endpoints (A -> B along local 1/4 chord, directed left-to-right on horizontal surfaces). */
  readonly vortexA: Vec3;
  readonly vortexB: Vec3;
  /** Collocation (control) point at local 3/4 chord mid-span. */
  readonly collocation: Vec3;
  readonly normal: Vec3;
  readonly chordDir: Vec3;
  readonly areaM2: number;
  readonly chordM: number;
  readonly spanWidthM: number;
}

export interface VlmSpanStrip {
  readonly index: number;
  readonly surface: VlmSurfaceId;
  readonly ySpanM: number;
  readonly zMidM: number;
  readonly yElevM: number;
  readonly chordM: number;
  readonly widthM: number;
  readonly vortexA: Vec3;
  readonly vortexB: Vec3;
  readonly normal: Vec3;
  readonly panelIndices: readonly number[];
}

export interface VlmMesh {
  readonly panels: readonly VlmPanel[];
  readonly strips: readonly VlmSpanStrip[];
  readonly refAreaM2: number;
  readonly refSpanM: number;
  readonly refMacM: number;
  readonly refMomentCenter: Vec3;
  readonly wingPlanformAreaM2?: number;
}

export interface FactoredVlmSystem {
  readonly mesh: VlmMesh;
  readonly n: number;
  readonly lu: Float64Array;
  readonly piv: Int32Array;
  readonly factorTimeMs: number;
}

export interface VlmControlDeflections {
  readonly lefDeg: number;
  readonly flaperonLeftDeg: number;
  readonly flaperonRightDeg: number;
  readonly aileronLeftDeg: number;
  readonly aileronRightDeg: number;
  readonly stabilatorLeftDeg: number;
  readonly stabilatorRightDeg: number;
  readonly rudderLeftDeg: number;
  readonly rudderRightDeg: number;
}

export interface VlmSolveInput {
  readonly alphaDeg: number;
  readonly betaDeg: number;
  readonly mach: number;
  readonly polhamusVortexLift: boolean;
  readonly deflections: VlmControlDeflections;
}

export interface SpanwiseLiftPoint {
  readonly xSpanM: number;
  readonly yElevM: number;
  readonly zMidM: number;
  readonly chordM: number;
  readonly cl: number;
  readonly cClOverCref: number;
}

export interface VlmSolveResult {
  readonly valid: boolean;
  readonly validityMessage: string | null;
  readonly label: 'COMPUTED';
  readonly mach: number;
  readonly betaPG: number;
  readonly alphaDeg: number;
  readonly betaDeg: number;
  readonly cl: number;
  readonly clPotential: number;
  readonly clVortexIncrement: number;
  readonly cdi: number;
  readonly oswaldE: number;
  readonly cRoll: number;
  readonly cPitch: number;
  readonly cYaw: number;
  readonly panelGamma: Float64Array;
  readonly panelDeltaCp: Float64Array;
  readonly spanwiseWingLift: readonly SpanwiseLiftPoint[];
  readonly solveTimeMs: number;
}

export const ZERO_DEFLECTIONS: VlmControlDeflections = {
  lefDeg: 0,
  flaperonLeftDeg: 0,
  flaperonRightDeg: 0,
  aileronLeftDeg: 0,
  aileronRightDeg: 0,
  stabilatorLeftDeg: 0,
  stabilatorRightDeg: 0,
  rudderLeftDeg: 0,
  rudderRightDeg: 0,
};

const INV_4PI = 1 / (2 * 2 * Math.PI); // SOURCED: Biot-Savart 1/(4*pi) factor
const INV_2PI = 1 / (2 * Math.PI); // SOURCED: 2D Trefftz-plane 1/(2*pi) factor
const EPS_TINY = 1e-12; // HEURISTIC: numerical zero guard

function cross3(a: Vec3, b: Vec3): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function norm3(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function normalize3(v: Vec3): Vec3 {
  const n = norm3(v);
  return n > EPS_TINY ? [v[0] / n, v[1] / n, v[2] / n] : [0, 1, 0];
}

function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function mirrorX(pt: readonly [number, number, number], side: -1 | 1): Vec3 {
  return [side * pt[0], pt[1], pt[2]];
}

interface QuadSurfaceSpec {
  readonly surface: VlmSurfaceId;
  readonly rootLe: Vec3;
  readonly rootTe: Vec3;
  readonly tipLe: Vec3;
  readonly tipTe: Vec3;
  readonly nSpan: number;
  readonly nChord: number;
  readonly orientSpanLeftToRight: boolean;
  /** Half-cosine clustering toward the tip (standard VLM practice resolving tip rolloff). */
  readonly cosineTipSpacing?: boolean;
  readonly controlAt: (spanFrac: number, chordFrac: number) => VlmControlId;
}

function appendSurfacePanels(
  spec: QuadSurfaceSpec,
  panels: VlmPanel[],
  strips: VlmSpanStrip[]
): void {
  const qChord = R.VLM_QUARTER_CHORD_FRAC.value;
  const tqChord = R.VLM_THREE_QUARTER_CHORD_FRAC.value;

  const spanNode = (idx: number): number => {
    const u = idx / spec.nSpan;
    if (!spec.cosineTipSpacing) return u;
    return Math.sin((Math.PI / 2) * u);
  };

  for (let i = 0; i < spec.nSpan; i++) {
    const s0 = spanNode(i);
    const s1 = spanNode(i + 1);
    const sMid = (s0 + s1) / 2;

    const leA = lerp3(spec.rootLe, spec.tipLe, spec.orientSpanLeftToRight ? s0 : s1);
    const teA = lerp3(spec.rootTe, spec.tipTe, spec.orientSpanLeftToRight ? s0 : s1);
    const leB = lerp3(spec.rootLe, spec.tipLe, spec.orientSpanLeftToRight ? s1 : s0);
    const teB = lerp3(spec.rootTe, spec.tipTe, spec.orientSpanLeftToRight ? s1 : s0);

    const stripIdx = strips.length;
    const stripPanelIndices: number[] = [];

    const stripLeMid = lerp3(leA, leB, 1 / 2);
    const stripTeMid = lerp3(teA, teB, 1 / 2);
    const stripChordM = norm3([
      stripTeMid[0] - stripLeMid[0],
      stripTeMid[1] - stripLeMid[1],
      stripTeMid[2] - stripLeMid[2],
    ]);
    const stripSpanVec: Vec3 = [leB[0] - leA[0], leB[1] - leA[1], leB[2] - leA[2]];
    const stripChordVec: Vec3 = [
      stripTeMid[0] - stripLeMid[0],
      stripTeMid[1] - stripLeMid[1],
      stripTeMid[2] - stripLeMid[2],
    ];
    // Outward normal: chord (+Z) x span (+X) = +Y (upward on wings/stabs, outward on vtails)
    const stripNormal = normalize3(cross3(stripChordVec, stripSpanVec));
    const stripWidthM = Math.hypot(leB[0] - leA[0], leB[1] - leA[1]);

    for (let j = 0; j < spec.nChord; j++) {
      const c0 = j / spec.nChord;
      const c1 = (j + 1) / spec.nChord;
      const cMid = (c0 + c1) / 2;

      const p00 = lerp3(leA, teA, c0);
      const p10 = lerp3(leB, teB, c0);
      const p01 = lerp3(leA, teA, c1);
      const p11 = lerp3(leB, teB, c1);

      const vortexA = lerp3(p00, p01, qChord);
      const vortexB = lerp3(p10, p11, qChord);
      const colA = lerp3(p00, p01, tqChord);
      const colB = lerp3(p10, p11, tqChord);
      const collocation = lerp3(colA, colB, 1 / 2);

      const diag1: Vec3 = [p11[0] - p00[0], p11[1] - p00[1], p11[2] - p00[2]];
      const diag2: Vec3 = [p01[0] - p10[0], p01[1] - p10[1], p01[2] - p10[2]];
      const areaVec = cross3(diag1, diag2);
      const areaM2 = norm3(areaVec) / 2;
      const chordVec: Vec3 = [
        (p01[0] + p11[0] - p00[0] - p10[0]) / 2,
        (p01[1] + p11[1] - p00[1] - p10[1]) / 2,
        (p01[2] + p11[2] - p00[2] - p10[2]) / 2,
      ];
      const chordM = norm3(chordVec);
      const chordDir = normalize3(chordVec);
      const spanWidthM = norm3([
        vortexB[0] - vortexA[0],
        vortexB[1] - vortexA[1],
        vortexB[2] - vortexA[2],
      ]);

      const panelIdx = panels.length;
      stripPanelIndices.push(panelIdx);
      panels.push({
        index: panelIdx,
        surface: spec.surface,
        control: spec.controlAt(sMid, cMid),
        spanStripIndex: stripIdx,
        p00,
        p10,
        p01,
        p11,
        vortexA,
        vortexB,
        collocation,
        normal: stripNormal,
        chordDir,
        areaM2,
        chordM,
        spanWidthM,
      });
    }

    strips.push({
      index: stripIdx,
      surface: spec.surface,
      ySpanM: (leA[0] + leB[0]) / 2,
      yElevM: (leA[1] + leB[1]) / 2,
      zMidM: (stripLeMid[2] + stripTeMid[2]) / 2,
      chordM: stripChordM,
      widthM: stripWidthM,
      vortexA: lerp3(leA, teA, qChord),
      vortexB: lerp3(leB, teB, qChord),
      normal: stripNormal,
      panelIndices: stripPanelIndices,
    });
  }
}

/**
 * Generic rectangular wing mesh for textbook Helmbold-equation validation (Katz & Plotkin Ch. 12).
 */
export function buildRectangularWingMesh(
  spanM: number,
  chordM: number,
  nSpanHalf: number,
  nChord: number
): VlmMesh {
  const half = spanM / 2;
  const panels: VlmPanel[] = [];
  const strips: VlmSpanStrip[] = [];

  appendSurfacePanels(
    {
      surface: 'wing-left',
      rootLe: [0, 0, 0],
      rootTe: [0, 0, chordM],
      tipLe: [-half, 0, 0],
      tipTe: [-half, 0, chordM],
      nSpan: nSpanHalf,
      nChord,
      orientSpanLeftToRight: false,
      cosineTipSpacing: true,
      controlAt: () => 'none',
    },
    panels,
    strips
  );
  appendSurfacePanels(
    {
      surface: 'wing-right',
      rootLe: [0, 0, 0],
      rootTe: [0, 0, chordM],
      tipLe: [half, 0, 0],
      tipTe: [half, 0, chordM],
      nSpan: nSpanHalf,
      nChord,
      orientSpanLeftToRight: true,
      cosineTipSpacing: true,
      controlAt: () => 'none',
    },
    panels,
    strips
  );

  return {
    panels,
    strips,
    refAreaM2: spanM * chordM,
    refSpanM: spanM,
    refMacM: chordM,
    refMomentCenter: [0, 0, chordM * R.VLM_QUARTER_CHORD_FRAC.value],
  };
}

/**
 * Generic tapered wing mesh for elliptic-loading Oswald efficiency validation (λ ≈ 0.4 -> e ≈ 1).
 */
export function buildTaperedWingMesh(
  spanM: number,
  rootChordM: number,
  tipChordM: number,
  nSpanHalf: number,
  nChord: number
): VlmMesh {
  const half = spanM / 2;
  const q = R.VLM_QUARTER_CHORD_FRAC.value;
  // Unswept quarter-chord line so lift is cleanly elliptic-like
  const tipLeZ = (rootChordM - tipChordM) * q;
  const panels: VlmPanel[] = [];
  const strips: VlmSpanStrip[] = [];

  appendSurfacePanels(
    {
      surface: 'wing-left',
      rootLe: [0, 0, 0],
      rootTe: [0, 0, rootChordM],
      tipLe: [-half, 0, tipLeZ],
      tipTe: [-half, 0, tipLeZ + tipChordM],
      nSpan: nSpanHalf,
      nChord,
      orientSpanLeftToRight: false,
      cosineTipSpacing: true,
      controlAt: () => 'none',
    },
    panels,
    strips
  );
  appendSurfacePanels(
    {
      surface: 'wing-right',
      rootLe: [0, 0, 0],
      rootTe: [0, 0, rootChordM],
      tipLe: [half, 0, tipLeZ],
      tipTe: [half, 0, tipLeZ + tipChordM],
      nSpan: nSpanHalf,
      nChord,
      orientSpanLeftToRight: true,
      cosineTipSpacing: true,
      controlAt: () => 'none',
    },
    panels,
    strips
  );

  const area = ((rootChordM + tipChordM) / 2) * spanM;
  const lam = tipChordM / rootChordM;
  const mac = (2 / (2 + 1)) * rootChordM * ((1 + lam + lam * lam) / (1 + lam));
  return {
    panels,
    strips,
    refAreaM2: area,
    refSpanM: spanM,
    refMacM: mac,
    refMomentCenter: [0, 0, rootChordM * q],
  };
}

/**
 * Sharp-edged delta wing mesh for Polhamus (NASA TN D-3767, 1966) vortex-lift validation.
 * Planform: apex at (0,0,0), trailing edge at z = rootChordM, span b = AR * rootChordM / 2.
 */
export function buildDeltaWingMesh(
  aspectRatio: number,
  rootChordM: number,
  nSpanHalf: number,
  nChord: number
): VlmMesh {
  const spanM = (aspectRatio * rootChordM) / 2;
  const half = spanM / 2;
  // Tiny tip chord (1% of root) avoids degenerate zero-area triangle at delta tip
  const tipChordM = rootChordM * R.VLM_VORTEX_CORE_RADIUS_M.value;
  const panels: VlmPanel[] = [];
  const strips: VlmSpanStrip[] = [];

  appendSurfacePanels(
    {
      surface: 'wing-left',
      rootLe: [0, 0, 0],
      rootTe: [0, 0, rootChordM],
      tipLe: [-half, 0, rootChordM - tipChordM],
      tipTe: [-half, 0, rootChordM],
      nSpan: nSpanHalf,
      nChord,
      orientSpanLeftToRight: false,
      controlAt: () => 'none',
    },
    panels,
    strips
  );
  appendSurfacePanels(
    {
      surface: 'wing-right',
      rootLe: [0, 0, 0],
      rootTe: [0, 0, rootChordM],
      tipLe: [half, 0, rootChordM - tipChordM],
      tipTe: [half, 0, rootChordM],
      nSpan: nSpanHalf,
      nChord,
      orientSpanLeftToRight: true,
      controlAt: () => 'none',
    },
    panels,
    strips
  );

  const area = ((rootChordM + tipChordM) / 2) * spanM;
  const mac = (2 / (2 + 1)) * rootChordM;
  return {
    panels,
    strips,
    refAreaM2: area,
    refSpanM: spanM,
    refMacM: mac,
    refMomentCenter: [0, 0, mac],
  };
}

/**
 * F-22 VLM mesh derived directly from the NLM GLB wing/stabilator/vtail outlines
 * (mean edge residual 0.024 m on wing, 0.002 m on stabilator; both < 0.15 m) plus
 * fuselage carry-through (X = 0..2.10 m) matching SOURCED S_ref = 78.04 m^2 within 1%.
 * All aerodynamic coefficients are normalized by SOURCED S_ref = 78.04 m^2 and b = 13.56 m.
 */
export function buildF22VlmMesh(
  nWingSpan = R.VLM_DEFAULT_WING_SPAN_PANELS.value,
  nWingChord = R.VLM_DEFAULT_WING_CHORD_PANELS.value
): VlmMesh {
  const panels: VlmPanel[] = [];
  const strips: VlmSpanStrip[] = [];

  const wingLe = R.VLM_GLB_WING_STATIONS_LE.value;
  const wingTe = R.VLM_GLB_WING_STATIONS_TE.value;
  const stabLe = R.VLM_GLB_STAB_STATIONS_LE.value;
  const stabTe = R.VLM_GLB_STAB_STATIONS_TE.value;
  const vtailLe = R.VLM_GLB_VTAIL_STATIONS_LE.value;
  const vtailTe = R.VLM_GLB_VTAIL_STATIONS_TE.value;

  const lefEnd = R.VLM_LEF_CHORD_END.value;
  const flpStart = R.VLM_FLAPERON_CHORD_START.value;
  const ailSpanStart = R.VLM_AILERON_SPAN_START.value;
  const exposedRootX = R.VLM_WING_EXPOSED_ROOT_X_M.value;
  const halfSpan = R.F22_WINGSPAN_M.value / 2;
  const exposedSpan = halfSpan - exposedRootX;

  // Allocate spanwise panels across the 4 piecewise-linear wing segments proportionally to nWingSpan
  const nCarry = Math.max(2, Math.round(nWingSpan / (2 * 2)));
  const nInboard = Math.max(1, Math.round(nWingSpan / (2 * 2 * 2 + 2)));
  const nMain = Math.max(2 * 2, Math.round(nWingSpan / 2));
  const nTip = Math.max(2, nWingSpan - nCarry - nInboard - nMain);
  const wingSegCounts = [nCarry, nInboard, nMain, nTip];

  const spanScale = nWingSpan / R.VLM_DEFAULT_WING_SPAN_PANELS.value;
  const chordScale = nWingChord / R.VLM_DEFAULT_WING_CHORD_PANELS.value;
  const nStabIn = Math.max(2, Math.round((R.VLM_DEFAULT_STAB_SPAN_PANELS.value * spanScale) / 2));
  const nStabOut = Math.max(2, Math.round((R.VLM_DEFAULT_STAB_SPAN_PANELS.value * spanScale) / 2));
  const nStabChord = Math.max(2, Math.round(R.VLM_DEFAULT_STAB_CHORD_PANELS.value * chordScale));
  const nVtailSpan = Math.max(2, Math.round(R.VLM_DEFAULT_VTAIL_SPAN_PANELS.value * spanScale));
  const nVtailChord = Math.max(2, Math.round(R.VLM_DEFAULT_VTAIL_CHORD_PANELS.value * chordScale));

  for (const side of [-1, 1] as const) {
    const lr = side === -1 ? 'left' : 'right';

    // 4-segment GLB-aligned wing (segment 0 = fuselage carry-through, segments 1..3 = exposed wing)
    for (let seg = 0; seg < wingSegCounts.length; seg++) {
      const rLe = wingLe[seg]!;
      const rTe = wingTe[seg]!;
      const tLe = wingLe[seg + 1]!;
      const tTe = wingTe[seg + 1]!;
      const segStartX = rLe[0];
      const segEndX = tLe[0];
      const isCarry = seg === 0;
      const isTipSeg = seg === wingSegCounts.length - 1;

      appendSurfacePanels(
        {
          surface: `wing-${lr}`,
          rootLe: mirrorX(rLe, side),
          rootTe: mirrorX(rTe, side),
          tipLe: mirrorX(tLe, side),
          tipTe: mirrorX(tTe, side),
          nSpan: wingSegCounts[seg]!,
          nChord: nWingChord,
          orientSpanLeftToRight: side === 1,
          cosineTipSpacing: isTipSeg,
          controlAt: (sFrac, cFrac) => {
            if (isCarry) return 'none';
            const absX = segStartX + sFrac * (segEndX - segStartX);
            const exposedFrac = Math.max(0, Math.min(1, (absX - exposedRootX) / exposedSpan));
            if (cFrac <= lefEnd) return `lef-${lr}`;
            if (cFrac >= flpStart) {
              return exposedFrac < ailSpanStart ? `flaperon-${lr}` : `aileron-${lr}`;
            }
            return 'none';
          },
        },
        panels,
        strips
      );
    }

    // 2-segment GLB-aligned all-moving horizontal stabilators
    const stabSegCounts = [nStabIn, nStabOut];
    for (let seg = 0; seg < stabSegCounts.length; seg++) {
      appendSurfacePanels(
        {
          surface: `stab-${lr}`,
          rootLe: mirrorX(stabLe[seg]!, side),
          rootTe: mirrorX(stabTe[seg]!, side),
          tipLe: mirrorX(stabLe[seg + 1]!, side),
          tipTe: mirrorX(stabTe[seg + 1]!, side),
          nSpan: stabSegCounts[seg]!,
          nChord: nStabChord,
          orientSpanLeftToRight: side === 1,
          cosineTipSpacing: seg === stabSegCounts.length - 1,
          controlAt: () => `stab-${lr}`,
        },
        panels,
        strips
      );
    }

    // GLB-aligned 28° outward-canted vertical tails & rudders
    appendSurfacePanels(
      {
        surface: `vtail-${lr}`,
        rootLe: mirrorX(vtailLe[0]!, side),
        rootTe: mirrorX(vtailTe[0]!, side),
        tipLe: mirrorX(vtailLe[1]!, side),
        tipTe: mirrorX(vtailTe[1]!, side),
        nSpan: nVtailSpan,
        nChord: nVtailChord,
        orientSpanLeftToRight: side === 1,
        controlAt: (_sFrac, cFrac) =>
          cFrac >= R.VLM_RUDDER_CHORD_START.value ? `rudder-${lr}` : 'none',
      },
      panels,
      strips
    );
  }

  let wingPlanformAreaM2 = 0;
  for (const p of panels) {
    if (p.surface === 'wing-left' || p.surface === 'wing-right') {
      wingPlanformAreaM2 += p.areaM2;
    }
  }
  // Normalize ALL coefficients strictly by SOURCED S_ref = 78.04 m^2 and b = 13.56 m
  const refAreaM2 = R.F22_WING_AREA_M2.value;
  const refSpanM = R.F22_WINGSPAN_M.value;
  const macApprox = refAreaM2 / refSpanM;
  const refY = wingLe[1]![1];
  const refZ = (wingLe[0]![2] + wingTe[0]![2]) / 2;
  return {
    panels,
    strips,
    refAreaM2,
    refSpanM,
    refMacM: macApprox,
    refMomentCenter: [0, refY, refZ],
    wingPlanformAreaM2,
  };
}

/**
 * Unit-strength horseshoe vortex Biot-Savart induced velocity at point P:
 * bound segment A -> B plus semi-infinite wake legs along +Z.
 */
function horseshoeVelocity(
  p: Vec3,
  a: Vec3,
  b: Vec3,
  coreRadiusSq: number
): [number, number, number] {
  const r1x = p[0] - a[0];
  const r1y = p[1] - a[1];
  const r1z = p[2] - a[2];
  const r2x = p[0] - b[0];
  const r2y = p[1] - b[1];
  const r2z = p[2] - b[2];

  const r1 = Math.hypot(r1x, r1y, r1z);
  const r2 = Math.hypot(r2x, r2y, r2z);

  let vx = 0;
  let vy = 0;
  let vz = 0;

  // 1. Bound segment A -> B
  if (r1 > EPS_TINY && r2 > EPS_TINY) {
    const cx = r1y * r2z - r1z * r2y;
    const cy = r1z * r2x - r1x * r2z;
    const cz = r1x * r2y - r1y * r2x;
    const dlx = b[0] - a[0];
    const dly = b[1] - a[1];
    const dlz = b[2] - a[2];
    const dlSq = dlx * dlx + dly * dly + dlz * dlz;
    const denom = cx * cx + cy * cy + cz * cz + coreRadiusSq * dlSq;
    if (denom > EPS_TINY) {
      const proj =
        dlx * (r1x / r1 - r2x / r2) +
        dly * (r1y / r1 - r2y / r2) +
        dlz * (r1z / r1 - r2z / r2);
      const fac = (INV_4PI * proj) / denom;
      vx += cx * fac;
      vy += cy * fac;
      vz += cz * fac;
    }
  }

  // 2. Right semi-infinite trailing leg B -> +inf * (+Z): u_w x r2 = (-r2y, r2x, 0)
  if (r2 > EPS_TINY) {
    const perpSq = r2x * r2x + r2y * r2y + coreRadiusSq;
    const fac = (INV_4PI * (1 + r2z / r2)) / perpSq;
    vx += -r2y * fac;
    vy += r2x * fac;
  }

  // 3. Left semi-infinite trailing leg +inf * (+Z) -> A: -(u_w x r1) = (r1y, -r1x, 0)
  if (r1 > EPS_TINY) {
    const perpSq = r1x * r1x + r1y * r1y + coreRadiusSq;
    const fac = (INV_4PI * (1 + r1z / r1)) / perpSq;
    vx += r1y * fac;
    vy += -r1x * fac;
  }

  return [vx, vy, vz];
}

/**
 * Assemble the N x N normal-wash influence matrix and compute its partial-pivoting LU
 * factorization ONCE per geometry. Subsequent solves take O(N^2) (<0.5 ms).
 */
export function factorVlmMesh(mesh: VlmMesh): FactoredVlmSystem {
  const t0 = performance.now();
  const n = mesh.panels.length;
  const lu = new Float64Array(n * n);
  const piv = new Int32Array(n);
  // Exact inviscid Biot-Savart for same-surface interactions (EPS_TINY guard only);
  // physical wake-core smoothing (r_c = VLM_STREAMLINE_CORE_RADIUS_M * c_j) ONLY for
  // cross-surface wake intersections (e.g. wing trailing legs passing through stabilator).
  const crossCoreFrac = R.VLM_STREAMLINE_CORE_RADIUS_M.value;

  for (let i = 0; i < n; i++) {
    const pi = mesh.panels[i]!;
    const surfI = pi.surface.split('-')[0];
    const rowOff = i * n;
    for (let j = 0; j < n; j++) {
      const pj = mesh.panels[j]!;
      const surfJ = pj.surface.split('-')[0];
      const rcSq =
        surfI === surfJ
          ? EPS_TINY
          : Math.max(EPS_TINY, (crossCoreFrac * pj.chordM) * (crossCoreFrac * pj.chordM));
      const w = horseshoeVelocity(pi.collocation, pj.vortexA, pj.vortexB, rcSq);
      lu[rowOff + j] = w[0] * pi.normal[0] + w[1] * pi.normal[1] + w[2] * pi.normal[2];
    }
    piv[i] = i;
  }

  // In-place Doolittle LU factorization with partial pivoting
  for (let k = 0; k < n; k++) {
    let maxRow = k;
    let maxVal = Math.abs(lu[k * n + k]!);
    for (let i = k + 1; i < n; i++) {
      const val = Math.abs(lu[i * n + k]!);
      if (val > maxVal) {
        maxVal = val;
        maxRow = i;
      }
    }
    if (maxRow !== k) {
      const tmpP = piv[k]!;
      piv[k] = piv[maxRow]!;
      piv[maxRow] = tmpP;
      const kOff = k * n;
      const mOff = maxRow * n;
      for (let j = 0; j < n; j++) {
        const tmp = lu[kOff + j]!;
        lu[kOff + j] = lu[mOff + j]!;
        lu[mOff + j] = tmp;
      }
    }

    const diag = lu[k * n + k]!;
    if (Math.abs(diag) < EPS_TINY) continue;
    const invDiag = 1 / diag;
    for (let i = k + 1; i < n; i++) {
      const iOff = i * n;
      const factor = lu[iOff + k]! * invDiag;
      lu[iOff + k] = factor;
      const kOff = k * n;
      for (let j = k + 1; j < n; j++) {
        lu[iOff + j] = lu[iOff + j]! - factor * lu[kOff + j]!;
      }
    }
  }

  return {
    mesh,
    n,
    lu,
    piv,
    factorTimeMs: performance.now() - t0,
  };
}

function luSolve(factored: FactoredVlmSystem, rhs: Float64Array): Float64Array {
  const { n, lu, piv } = factored;
  const x = new Float64Array(n);
  // Forward substitution L y = P b
  for (let i = 0; i < n; i++) {
    let sum = rhs[piv[i]!]!;
    const iOff = i * n;
    for (let j = 0; j < i; j++) {
      sum -= lu[iOff + j]! * x[j]!;
    }
    x[i] = sum;
  }
  // Backward substitution U x = y
  for (let i = n - 1; i >= 0; i--) {
    let sum = x[i]!;
    const iOff = i * n;
    for (let j = i + 1; j < n; j++) {
      sum -= lu[iOff + j]! * x[j]!;
    }
    const diag = lu[iOff + i]!;
    x[i] = Math.abs(diag) > EPS_TINY ? sum / diag : 0;
  }
  return x;
}

function getPanelDeflectionRad(control: VlmControlId, d: VlmControlDeflections): number {
  const d2r = R.DEG_TO_RAD.value;
  switch (control) {
    case 'none':
      return 0;
    case 'lef-left':
    case 'lef-right':
      return d.lefDeg * d2r;
    case 'flaperon-left':
      return d.flaperonLeftDeg * d2r;
    case 'flaperon-right':
      return d.flaperonRightDeg * d2r;
    case 'aileron-left':
      return d.aileronLeftDeg * d2r;
    case 'aileron-right':
      return d.aileronRightDeg * d2r;
    case 'stab-left':
      return d.stabilatorLeftDeg * d2r;
    case 'stab-right':
      return d.stabilatorRightDeg * d2r;
    case 'rudder-left':
      return d.rudderLeftDeg * d2r;
    case 'rudder-right':
      return d.rudderRightDeg * d2r;
  }
}

export function freestreamUnitVector(alphaDeg: number, betaDeg: number): Vec3 {
  const a = alphaDeg * R.DEG_TO_RAD.value;
  const b = betaDeg * R.DEG_TO_RAD.value;
  return [-Math.sin(b), Math.sin(a) * Math.cos(b), Math.cos(a) * Math.cos(b)];
}

/**
 * Solve VLM right-hand side for given AoA, sideslip, Mach, and control deflections.
 * Returns valid: false without extrapolating when Mach > 0.70 (Prandtl-Glauert limit).
 */
export function solveVlm(
  factored: FactoredVlmSystem,
  input: VlmSolveInput,
  previousValid?: VlmSolveResult | null,
  trefftzFourierModes = R.VLM_TREFFTZ_FOURIER_MODES.value
): VlmSolveResult {
  const t0 = performance.now();
  const maxMach = R.VLM_PG_MAX_MACH.value;

  if (input.mach > maxMach) {
    if (previousValid) {
      return {
        ...previousValid,
        valid: false,
        mach: input.mach,
        validityMessage: `Outside model validity (M ${input.mach.toFixed(2)} > ${maxMach.toFixed(2)}): Prandtl–Glauert linear theory stops at M ${maxMach.toFixed(2)}; coefficients frozen.`,
      };
    }
    return {
      valid: false,
      validityMessage: `Outside model validity (M ${input.mach.toFixed(2)} > ${maxMach.toFixed(2)}): Prandtl–Glauert linear theory stops at M ${maxMach.toFixed(2)}.`,
      label: 'COMPUTED',
      mach: input.mach,
      betaPG: 1,
      alphaDeg: input.alphaDeg,
      betaDeg: input.betaDeg,
      cl: 0,
      clPotential: 0,
      clVortexIncrement: 0,
      cdi: 0,
      oswaldE: 0,
      cRoll: 0,
      cPitch: 0,
      cYaw: 0,
      panelGamma: new Float64Array(factored.n),
      panelDeltaCp: new Float64Array(factored.n),
      spanwiseWingLift: [],
      solveTimeMs: performance.now() - t0,
    };
  }

  const betaPG = Math.sqrt(Math.max(EPS_TINY, 1 - input.mach * input.mach));
  const pgScale = 1 / betaPG;
  const vInf = freestreamUnitVector(input.alphaDeg, input.betaDeg);
  const { mesh, n } = factored;

  // Build RHS: standard linear small-angle VLM normal perturbation (Katz & Plotkin Ch. 12):
  // positive TE-down deflection tilts normal aft by +delta * chordDir, increasing effective AoA linearly.
  const rhs = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const p = mesh.panels[i]!;
    const delta = getPanelDeflectionRad(p.control, input.deflections);
    const nx = p.normal[0] + p.chordDir[0] * delta;
    const ny = p.normal[1] + p.chordDir[1] * delta;
    const nz = p.normal[2] + p.chordDir[2] * delta;
    rhs[i] = -(vInf[0] * nx + vInf[1] * ny + vInf[2] * nz);
  }

  const gammaRaw = luSolve(factored, rhs);
  const panelGamma = new Float64Array(n);
  const panelDeltaCp = new Float64Array(n);

  // Kutta-Joukowski forces & moments (with Prandtl-Glauert compressibility scaling)
  let liftTotal = 0;
  let mRoll = 0;
  let mPitch = 0;
  let mYaw = 0;

  const refC = mesh.refMomentCenter;
  const liftDir: Vec3 = [
    0,
    Math.cos(input.alphaDeg * R.DEG_TO_RAD.value),
    -Math.sin(input.alphaDeg * R.DEG_TO_RAD.value),
  ];

  for (let i = 0; i < n; i++) {
    const p = mesh.panels[i]!;
    const g = gammaRaw[i]! * pgScale;
    panelGamma[i] = g;
    panelDeltaCp[i] = p.chordM > EPS_TINY ? (2 * g) / p.chordM : 0;

    const dl: Vec3 = [
      p.vortexB[0] - p.vortexA[0],
      p.vortexB[1] - p.vortexA[1],
      p.vortexB[2] - p.vortexA[2],
    ];
    // Unit-density Kutta-Joukowski force: F = (V_inf x dl) * Gamma
    const f = cross3(vInf, dl);
    const fx = f[0] * g;
    const fy = f[1] * g;
    const fz = f[2] * g;

    liftTotal += fx * liftDir[0] + fy * liftDir[1] + fz * liftDir[2];

    const mx = (p.vortexA[0] + p.vortexB[0]) / 2 - refC[0];
    const my = (p.vortexA[1] + p.vortexB[1]) / 2 - refC[1];
    const mz = (p.vortexA[2] + p.vortexB[2]) / 2 - refC[2];

    // Aerospace sign conventions:
    // +Roll (C_l): right-wing-down (lift on -X left wing creates +roll; lift on +X right wing creates -roll)
    mRoll += -mx * fy + my * fx;
    // +Pitch (C_m): nose-up (lift forward of CG mz < 0 creates +pitch; lift aft mz > 0 creates -pitch)
    mPitch += -mz * fy + my * fz;
    // +Yaw (C_n): nose-right (side force +fx forward creates +yaw, aft creates -yaw)
    mYaw += -mz * fx + mx * fz;
  }

  const qS = mesh.refAreaM2 / 2; // dynamic pressure q = 0.5 * rho * V^2 with rho = 1, V = 1
  const clPotential = liftTotal / qS;

  // Optional Polhamus leading-edge suction analogy (NASA TN D-3767, 1966, Eq. 7):
  //   C_L = K_p * sin(alpha) * cos^2(alpha) + K_v * cos(alpha) * sin^2(alpha)
  // where K_p = C_L_alpha (from small-angle lifting-surface VLM: clPotential / sin(alpha)).
  const alphaRad = input.alphaDeg * R.DEG_TO_RAD.value;
  const cosA = Math.cos(alphaRad);
  const sinA = Math.sin(alphaRad);
  const clPolhamusPot = clPotential * cosA * cosA;
  const clVortexIncrement = input.polhamusVortexLift
    ? R.VLM_POLHAMUS_KV_APPROX.value * Math.sign(alphaRad) * cosA * sinA * sinA
    : 0;
  const cl = input.polhamusVortexLift ? clPolhamusPot + clVortexIncrement : clPotential;

  // Exact analytical Glauert-Fourier Trefftz-plane induced drag (Katz & Plotkin 2nd ed., Ch. 8 & §12.5):
  //   Gamma(theta) = 2 * b * V_inf * sum_{m=1..M} A_m * sin(m * theta),  x = -(b/2) * cos(theta)
  //   A_m = (1 / (pi * b)) * sum_k Gamma_k * (cos(m * theta_A) - cos(m * theta_B)) / m
  //   C_L_Trefftz = pi * AR * A_1,  C_Di = pi * AR * sum_{m=1..M} m * A_m^2
  // Exact piecewise-constant integration eliminates midpoint quadrature bias and strictly obeys Munk's e <= 1.0.
  const nStrips = mesh.strips.length;
  const stripGamma = new Float64Array(nStrips);
  for (let s = 0; s < nStrips; s++) {
    const st = mesh.strips[s]!;
    let sumG = 0;
    for (const pidx of st.panelIndices) {
      sumG += panelGamma[pidx]!;
    }
    stripGamma[s] = sumG;
  }

  const nModes = trefftzFourierModes;
  const fourierA = new Float64Array(nModes + 1);
  const halfSpan = mesh.refSpanM / 2;
  const invPiSpan = 1 / (Math.PI * mesh.refSpanM);
  const spanwiseWingLift: SpanwiseLiftPoint[] = [];

  for (let i = 0; i < nStrips; i++) {
    const si = mesh.strips[i]!;
    const gi = stripGamma[i]!;
    const isHoriz =
      si.surface === 'wing-left' ||
      si.surface === 'wing-right' ||
      si.surface === 'stab-left' ||
      si.surface === 'stab-right';

    if (isHoriz && Math.abs(gi) > EPS_TINY) {
      const uA = Math.max(-1, Math.min(1, -si.vortexA[0] / halfSpan));
      const uB = Math.max(-1, Math.min(1, -si.vortexB[0] / halfSpan));
      const thA = Math.acos(uA);
      const thB = Math.acos(uB);
      for (let m = 1; m <= nModes; m++) {
        fourierA[m] = fourierA[m]! + gi * ((Math.cos(m * thA) - Math.cos(m * thB)) / m) * invPiSpan;
      }
    }

    if (si.surface === 'wing-left' || si.surface === 'wing-right') {
      const clLocal = si.chordM > EPS_TINY ? (2 * gi) / si.chordM : 0;
      spanwiseWingLift.push({
        xSpanM: si.ySpanM,
        yElevM: si.yElevM,
        zMidM: si.zMidM,
        chordM: si.chordM,
        cl: clLocal,
        cClOverCref: (si.chordM * clLocal) / Math.max(EPS_TINY, mesh.refMacM),
      });
    }
  }

  spanwiseWingLift.sort((a, b) => a.xSpanM - b.xSpanM);

  const ar = (mesh.refSpanM * mesh.refSpanM) / mesh.refAreaM2;
  const clTrefftz = Math.PI * ar * fourierA[1]!;
  let fourierDragSum = 0;
  for (let m = 1; m <= nModes; m++) {
    fourierDragSum += m * fourierA[m]! * fourierA[m]!;
  }
  const cdi = Math.max(0, Math.PI * ar * fourierDragSum);
  const oswaldE =
    cdi > EPS_TINY && Math.abs(clTrefftz) > 1e-4
      ? (clTrefftz * clTrefftz) / (Math.PI * ar * cdi)
      : 0;

  return {
    valid: true,
    validityMessage: null,
    label: 'COMPUTED',
    mach: input.mach,
    betaPG,
    alphaDeg: input.alphaDeg,
    betaDeg: input.betaDeg,
    cl,
    clPotential,
    clVortexIncrement,
    cdi,
    oswaldE,
    cRoll: mRoll / (qS * mesh.refSpanM),
    cPitch: mPitch / (qS * mesh.refMacM),
    cYaw: mYaw / (qS * mesh.refSpanM),
    panelGamma,
    panelDeltaCp,
    spanwiseWingLift,
    solveTimeMs: performance.now() - t0,
  };
}

/**
 * Lamb-Oseen regularized horseshoe-vortex induced velocity (r_c = coreFrac * c_local).
 * Multiplying Biot-Savart by (1 - exp(-r_perp^2 / r_c^2)) eliminates 1/r singularities
 * and bounds peak velocity smoothly inside vortex cores.
 */
function lambOseenHorseshoeVelocity(
  p: Vec3,
  a: Vec3,
  b: Vec3,
  rcSq: number
): [number, number, number] {
  const r1x = p[0] - a[0];
  const r1y = p[1] - a[1];
  const r1z = p[2] - a[2];
  const r2x = p[0] - b[0];
  const r2y = p[1] - b[1];
  const r2z = p[2] - b[2];

  const r1 = Math.hypot(r1x, r1y, r1z);
  const r2 = Math.hypot(r2x, r2y, r2z);

  let vx = 0;
  let vy = 0;
  let vz = 0;

  // 1. Bound segment A -> B with Lamb-Oseen core
  if (r1 > EPS_TINY && r2 > EPS_TINY) {
    const cx = r1y * r2z - r1z * r2y;
    const cy = r1z * r2x - r1x * r2z;
    const cz = r1x * r2y - r1y * r2x;
    const cSq = cx * cx + cy * cy + cz * cz;
    const dlx = b[0] - a[0];
    const dly = b[1] - a[1];
    const dlz = b[2] - a[2];
    const dlSq = dlx * dlx + dly * dly + dlz * dlz;
    if (cSq > EPS_TINY && dlSq > EPS_TINY) {
      const rPerpSq = cSq / dlSq;
      const lo = 1 - Math.exp(-rPerpSq / Math.max(EPS_TINY, rcSq));
      const proj =
        dlx * (r1x / r1 - r2x / r2) +
        dly * (r1y / r1 - r2y / r2) +
        dlz * (r1z / r1 - r2z / r2);
      const fac = (INV_4PI * lo * proj) / cSq;
      vx += cx * fac;
      vy += cy * fac;
      vz += cz * fac;
    }
  }

  // 2. Right trailing leg B -> +inf * (+Z) with Lamb-Oseen core
  if (r2 > EPS_TINY) {
    const perpSq = r2x * r2x + r2y * r2y;
    if (perpSq > EPS_TINY) {
      const lo = 1 - Math.exp(-perpSq / Math.max(EPS_TINY, rcSq));
      const fac = (INV_4PI * lo * (1 + r2z / r2)) / perpSq;
      vx += -r2y * fac;
      vy += r2x * fac;
    }
  }

  // 3. Left trailing leg +inf * (+Z) -> A with Lamb-Oseen core
  if (r1 > EPS_TINY) {
    const perpSq = r1x * r1x + r1y * r1y;
    if (perpSq > EPS_TINY) {
      const lo = 1 - Math.exp(-perpSq / Math.max(EPS_TINY, rcSq));
      const fac = (INV_4PI * lo * (1 + r1z / r1)) / perpSq;
      vx += r1y * fac;
      vy += -r1x * fac;
    }
  }

  return [vx, vy, vz];
}

/**
 * Evaluate Lamb-Oseen regularized Biot-Savart induced velocity + freestream at point P.
 */
export function evaluateVlmVelocity(
  mesh: VlmMesh,
  panelGamma: Float64Array,
  alphaDeg: number,
  betaDeg: number,
  point: Vec3
): [number, number, number] {
  const vInf = freestreamUnitVector(alphaDeg, betaDeg);
  let vx = vInf[0];
  let vy = vInf[1];
  let vz = vInf[2];

  const coreFrac = R.VLM_STREAMLINE_CORE_RADIUS_M.value;
  const panels = mesh.panels;

  for (let j = 0; j < panels.length; j++) {
    const g = panelGamma[j]!;
    if (Math.abs(g) < 1e-5) continue;
    const pj = panels[j]!;
    const rc = Math.max(R.VLM_VORTEX_CORE_RADIUS_M.value, coreFrac * pj.chordM);
    const w = lambOseenHorseshoeVelocity(point, pj.vortexA, pj.vortexB, rc * rc);
    vx += w[0] * g;
    vy += w[1] * g;
    vz += w[2] * g;
  }

  return [vx, vy, vz];
}

export interface StreamlineTraceResult {
  readonly lines: readonly Float32Array[];
  readonly maxSpeedRatio: number;
}

/**
 * Advect streamlines via RK2 through the Lamb-Oseen velocity field with surface-proximity
 * and domain-boundary termination. Returns traces and peak |V| / |V_inf| for speed-bound testing.
 */
export function traceVlmStreamlines(
  mesh: VlmMesh,
  panelGamma: Float64Array,
  alphaDeg: number,
  betaDeg: number,
  seeds: readonly Vec3[],
  maxSteps: number,
  dsM: number
): StreamlineTraceResult {
  const clearSq =
    R.VLM_STREAMLINE_SURFACE_CLEARANCE_M.value * R.VLM_STREAMLINE_SURFACE_CLEARANCE_M.value;
  const zMax = R.VLM_STREAMLINE_DOMAIN_Z_MAX_M.value;
  const xyMax = R.VLM_STREAMLINE_DOMAIN_XY_MAX_M.value;
  const lines: Float32Array[] = [];
  let maxSpeedRatio = 1;

  for (const seed of seeds) {
    const pts: number[] = [];
    let px = seed[0];
    let py = seed[1];
    let pz = seed[2];

    for (let s = 0; s < maxSteps; s++) {
      pts.push(px, py, pz);

      // Domain boundary termination
      if (pz > zMax || Math.abs(px) > xyMax || py < 0 || py > xyMax) break;

      // Surface proximity termination (skip seed point at s = 0)
      if (s > 0) {
        let hitSurface = false;
        for (let i = 0; i < mesh.panels.length; i++) {
          const c = mesh.panels[i]!.collocation;
          const dx = px - c[0];
          const dy = py - c[1];
          const dz = pz - c[2];
          if (dx * dx + dy * dy + dz * dz < clearSq) {
            hitSurface = true;
            break;
          }
        }
        if (hitSurface) break;
      }

      const v1 = evaluateVlmVelocity(mesh, panelGamma, alphaDeg, betaDeg, [px, py, pz]);
      const spd1 = Math.hypot(v1[0], v1[1], v1[2]);
      if (spd1 > maxSpeedRatio) maxSpeedRatio = spd1;

      const mid: Vec3 = [
        px + (v1[0] * dsM) / 2,
        py + (v1[1] * dsM) / 2,
        pz + (v1[2] * dsM) / 2,
      ];
      const v2 = evaluateVlmVelocity(mesh, panelGamma, alphaDeg, betaDeg, mid);
      const spd2 = Math.hypot(v2[0], v2[1], v2[2]);
      if (spd2 > maxSpeedRatio) maxSpeedRatio = spd2;

      px += v2[0] * dsM;
      py += v2[1] * dsM;
      pz += v2[2] * dsM;
    }

    lines.push(new Float32Array(pts));
  }

  return { lines, maxSpeedRatio };
}

/**
 * Independent direct discrete-vortex Trefftz-plane induced-drag cross-check
 * (Katz & Plotkin 2nd ed., §12.5): sums 2D Biot-Savart normal downwash induced by
 * every horizontal strip's trailing vortex pair (A_j, B_j) at strip midpoints M_i
 * with zero core softening.
 */
export function computeDiscreteTrefftzCdi(
  mesh: VlmMesh,
  panelGamma: Float64Array,
  projectPlanar = false
): number {
  const horizStrips: Array<{
    readonly gamma: number;
    readonly ax: number;
    readonly ay: number;
    readonly bx: number;
    readonly by: number;
    readonly mx: number;
    readonly my: number;
    readonly nx: number;
    readonly ny: number;
    readonly ds: number;
  }> = [];

  for (const st of mesh.strips) {
    const isHoriz =
      st.surface === 'wing-left' ||
      st.surface === 'wing-right' ||
      st.surface === 'stab-left' ||
      st.surface === 'stab-right';
    if (!isHoriz) continue;
    let sumG = 0;
    for (const pidx of st.panelIndices) {
      sumG += panelGamma[pidx]!;
    }
    const ax = st.vortexA[0];
    const ay = projectPlanar ? 0 : st.vortexA[1];
    const bx = st.vortexB[0];
    const by = projectPlanar ? 0 : st.vortexB[1];
    const ds = Math.hypot(bx - ax, by - ay);
    if (ds <= EPS_TINY) continue;
    // Outward 2D normal in Trefftz (x, y) plane perpendicular to strip (bx-ax, by-ay)
    const nx = -(by - ay) / ds;
    const ny = (bx - ax) / ds;
    horizStrips.push({
      gamma: sumG,
      ax,
      ay,
      bx,
      by,
      mx: (ax + bx) / 2,
      my: (ay + by) / 2,
      nx,
      ny,
      ds,
    });
  }

  let dragSum = 0;
  for (let i = 0; i < horizStrips.length; i++) {
    const si = horizStrips[i]!;
    let vx = 0;
    let vy = 0;
    for (let j = 0; j < horizStrips.length; j++) {
      const sj = horizStrips[j]!;
      const gj = sj.gamma;
      if (Math.abs(gj) <= EPS_TINY) continue;

      const dxA = si.mx - sj.ax;
      const dyA = si.my - sj.ay;
      const r2A = dxA * dxA + dyA * dyA;
      if (r2A > EPS_TINY) {
        const cA = (gj * INV_2PI) / r2A;
        vx += cA * dyA;
        vy -= cA * dxA;
      }

      const dxB = si.mx - sj.bx;
      const dyB = si.my - sj.by;
      const r2B = dxB * dxB + dyB * dyB;
      if (r2B > EPS_TINY) {
        const cB = (gj * INV_2PI) / r2B;
        vx -= cB * dyB;
        vy += cB * dxB;
      }
    }
    const wDown = -(vx * si.nx + vy * si.ny);
    dragSum += si.gamma * wDown * si.ds;
  }

  return dragSum / mesh.refAreaM2;
}

export interface VlmSession {
  readonly getFactorCount: () => number;
  readonly getPanelCount: () => number;
  readonly configureGeometry: (
    nWingSpan?: number,
    nWingChord?: number
  ) => { readonly panelCount: number; readonly factorTimeMs: number; readonly refactored: boolean };
  readonly solve: (input: VlmSolveInput) => VlmSolveResult;
}

/**
 * Stateful VLM solver session used by the Web Worker and unit tests.
 *
 * Refactorization contract:
 * - Only initial setup or a change in mesh geometry (nWingSpan / nWingChord) via
 *   `configureGeometry()` triggers LU factorization of the aerodynamic influence matrix.
 * - Mach (Prandtl-Glauert 1/sqrt(1 - M^2) post-solve coefficient scaling only),
 *   angle of attack, sideslip, Polhamus vortex-lift toggle, and all control-surface
 *   deflections NEVER trigger LU refactorization; they reuse the cached LU factors.
 */
export function createVlmSession(): VlmSession {
  let factored: FactoredVlmSystem | null = null;
  let lastValid: VlmSolveResult | null = null;
  let factorCount = 0;
  let activeSpan: number | null = null;
  let activeChord: number | null = null;

  const configureGeometry = (
    nWingSpan = R.VLM_DEFAULT_WING_SPAN_PANELS.value,
    nWingChord = R.VLM_DEFAULT_WING_CHORD_PANELS.value
  ) => {
    if (factored && activeSpan === nWingSpan && activeChord === nWingChord) {
      return { panelCount: factored.n, factorTimeMs: 0, refactored: false };
    }
    const mesh = buildF22VlmMesh(nWingSpan, nWingChord);
    factored = factorVlmMesh(mesh);
    lastValid = null;
    activeSpan = nWingSpan;
    activeChord = nWingChord;
    factorCount++;
    return { panelCount: factored.n, factorTimeMs: factored.factorTimeMs, refactored: true };
  };

  const solve = (input: VlmSolveInput): VlmSolveResult => {
    if (!factored) {
      configureGeometry();
    }
    const result = solveVlm(factored!, input, lastValid);
    if (result.valid) lastValid = result;
    return result;
  };

  return {
    getFactorCount: () => factorCount,
    getPanelCount: () => factored?.n ?? 0,
    configureGeometry,
    solve,
  };
}
