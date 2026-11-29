import fs from 'node:fs';
import path from 'node:path';
import { ALL_COMPONENTS } from '../src/content/registry.js';
import { CONSTANTS_REGISTRY as R, REGISTRY_ENTRIES } from '../src/sim/config/registry.js';
import { buildF22VlmMesh } from '../src/sim/vlmSolver.js';

const START_MARKER = '<!-- BEGIN GENERATED: LABEL_COUNTS -->';
const END_MARKER = '<!-- END GENERATED: LABEL_COUNTS -->';
const VLM_START_MARKER = '<!-- BEGIN GENERATED: VLM_MESH_BREAKDOWN -->';
const VLM_END_MARKER = '<!-- END GENERATED: VLM_MESH_BREAKDOWN -->';

export function renderReadmeLabelCountsMarkdown(): string {
  const regCounts = { SOURCED: 0, APPROXIMATE: 0, ASSUMED: 0, COMPUTED: 0 };
  for (const e of REGISTRY_ENTRIES) {
    if (e.label === 'SOURCED') regCounts.SOURCED++;
    else if (e.label === 'APPROXIMATE') regCounts.APPROXIMATE++;
    else if (e.label === 'COMPUTED') regCounts.COMPUTED++;
    else regCounts.ASSUMED++;
  }

  const partExistence = {
    SOURCED: 0,
    APPROXIMATE: 0,
    ASSUMED: 0,
    COMPUTED: 0,
    NOT_PUBLICLY_DISCLOSED: 0,
  };
  const partGeometry = {
    SOURCED: 0,
    APPROXIMATE: 0,
    ASSUMED: 0,
    COMPUTED: 0,
    NOT_PUBLICLY_DISCLOSED: 0,
  };
  const specCounts = {
    SOURCED: 0,
    APPROXIMATE: 0,
    ASSUMED: 0,
    COMPUTED: 0,
    NOT_PUBLICLY_DISCLOSED: 0,
  };

  for (const p of ALL_COMPONENTS) {
    partExistence[p.existenceLabel]++;
    partGeometry[p.geometryLabel]++;
    for (const s of p.specs) {
      specCounts[s.status]++;
    }
  }

  const totalSpecs =
    specCounts.SOURCED +
    specCounts.APPROXIMATE +
    specCounts.ASSUMED +
    specCounts.COMPUTED +
    specCounts.NOT_PUBLICLY_DISCLOSED;

  return [
    START_MARKER,
    '<!-- Auto-generated from src/sim/config/registry.ts and src/content/parts/*.json via `pnpm docs:readme`. Do not edit by hand. -->',
    '',
    '| Dataset | Total | `SOURCED` | `APPROXIMATE` | `ASSUMED` | `COMPUTED` | `NOT_PUBLICLY_DISCLOSED` |',
    '| :--- | :---: | :---: | :---: | :---: | :---: | :---: |',
    `| Simulation & Model Registry (\`src/sim/config/registry.ts\`) | **${REGISTRY_ENTRIES.length}** | ${regCounts.SOURCED} | ${regCounts.APPROXIMATE} | ${regCounts.ASSUMED} | ${regCounts.COMPUTED} | 0 |`,
    `| Parts — Existence Provenance (\`src/content/parts/*.json\`) | **${ALL_COMPONENTS.length}** | ${partExistence.SOURCED} | ${partExistence.APPROXIMATE} | ${partExistence.ASSUMED} | ${partExistence.COMPUTED} | ${partExistence.NOT_PUBLICLY_DISCLOSED} |`,
    `| Parts — Geometry Provenance (\`src/content/parts/*.json\`) | **${ALL_COMPONENTS.length}** | ${partGeometry.SOURCED} | ${partGeometry.APPROXIMATE} | ${partGeometry.ASSUMED} | ${partGeometry.COMPUTED} | ${partGeometry.NOT_PUBLICLY_DISCLOSED} |`,
    `| Component Inspector Specs | **${totalSpecs}** | ${specCounts.SOURCED} | ${specCounts.APPROXIMATE} | ${specCounts.ASSUMED} | ${specCounts.COMPUTED} | ${specCounts.NOT_PUBLICLY_DISCLOSED} |`,
    '',
    END_MARKER,
  ].join('\n');
}

export function renderReadmeVlmMeshMarkdown(): string {
  const mesh = buildF22VlmMesh();
  const counts = { wing: 0, stab: 0, vtail: 0 };
  for (const p of mesh.panels) {
    if (p.surface.startsWith('wing-')) counts.wing++;
    else if (p.surface.startsWith('stab-')) counts.stab++;
    else if (p.surface.startsWith('vtail-')) counts.vtail++;
  }
  const total = mesh.panels.length;
  const ws = R.VLM_DEFAULT_WING_SPAN_PANELS.value;
  const wc = R.VLM_DEFAULT_WING_CHORD_PANELS.value;
  const ss = R.VLM_DEFAULT_STAB_SPAN_PANELS.value;
  const sc = R.VLM_DEFAULT_STAB_CHORD_PANELS.value;
  const vs = R.VLM_DEFAULT_VTAIL_SPAN_PANELS.value;
  const vc = R.VLM_DEFAULT_VTAIL_CHORD_PANELS.value;

  return [
    VLM_START_MARKER,
    '<!-- Auto-generated from src/sim/config/registry.ts and buildF22VlmMesh() via `pnpm docs:readme`. Do not edit by hand. -->',
    '',
    '| Surface | Panels per Half (span × chord) | Halves | Total Panels |',
    '| :--- | :---: | :---: | :---: |',
    `| Main Wing (incl. carry-through) | \`${ws} × ${wc}\` (${ws * wc}) | 2 | **${counts.wing}** |`,
    `| Horizontal Stabilators | \`${ss} × ${sc}\` (${ss * sc}) | 2 | **${counts.stab}** |`,
    `| Canted Vertical Tails | \`${vs} × ${vc}\` (${vs * vc}) | 2 | **${counts.vtail}** |`,
    `| **Total Default VLM Mesh** | — | — | **${total}** |`,
    '',
    VLM_END_MARKER,
  ].join('\n');
}

function replaceBlock(doc: string, startMarker: string, endMarker: string, replacement: string): string {
  const startIdx = doc.indexOf(startMarker);
  const endIdx = doc.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    throw new Error(`README.md is missing ${startMarker} / ${endMarker} markers`);
  }
  return doc.slice(0, startIdx) + replacement + doc.slice(endIdx + endMarker.length);
}

function main() {
  const checkOnly = process.argv.includes('--check');
  const readmePath = path.resolve(process.cwd(), 'README.md');
  const current = fs.readFileSync(readmePath, 'utf8');
  let next = replaceBlock(current, START_MARKER, END_MARKER, renderReadmeLabelCountsMarkdown());
  next = replaceBlock(next, VLM_START_MARKER, VLM_END_MARKER, renderReadmeVlmMeshMarkdown());

  if (checkOnly) {
    if (next !== current) {
      console.error('README.md generated sections are out of sync! Run `pnpm docs:readme`.');
      process.exit(1);
    }
    console.log('README.md generated sections are in sync with registry and content JSONs.');
    return;
  }

  fs.writeFileSync(readmePath, next, 'utf8');
  console.log('Updated README.md generated sections from registry and content JSONs.');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
