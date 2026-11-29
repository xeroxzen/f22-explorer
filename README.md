# F-22 Raptor Interactive 3D Explorer

An educational, browser-based 3D explorer of the **Lockheed Martin F-22 Raptor**, built strictly from publicly available sources with transparent provenance labeling, procedural part-based geometry, interactive disassembly, cockpit & weapons-bay inspection, a twin F119-PW-100 start-up/spool teaching simulation, guided tours, and shareable deep links.

**Live demo:** <https://xeroxzen.github.io/f22-explorer/>

## Screenshots

| Guided Tour (Anatomy) | Cockpit 6-LCD Layout (Code One Sourced) | Afterburner & Mach Shock Diamonds |
| :---: | :---: | :---: |
| ![Anatomy Tour](docs/screenshots/phase5/desktop-tour-anatomy.png) | ![Cockpit View](docs/screenshots/phase5/desktop-deeplink-cockpit.png) | ![Afterburner Plume](docs/screenshots/phase5/desktop-ab-plume-new.png) |

| Weapons Bays (AIM-120 / JDAM / SDB) | Mil Power Heat Shimmer | Mobile Engine Sheet (Running) |
| :---: | :---: | :---: |
| ![Weapons Bays](docs/screenshots/phase3/desktop-bays-aim120.png) | ![Mil Shimmer](docs/screenshots/phase5/desktop-mil-shimmer.png) | ![Mobile Running](docs/screenshots/phase5/mobile-iphone-13-engine-running.png) |

## Provenance Label System

Much of the F-22 Raptor is classified. Rather than fabricating figures or hiding approximations, every specification, constant, and part displays an explicit provenance label:

- **`SOURCED`** — Directly traceable to a cited public source (USAF/NAVAIR fact sheets, Pratt & Whitney, Lockheed Martin *Code One* magazine, or public technical references) with URL/locator and access date. Any quoted snippet in content JSON must be marked `verbatim: true` and verified by hand.
- **`APPROXIMATE`** — Derived from public proportions, thrust classes, or secondary references; displayed with at most 2 significant figures (e.g., `~23,000 lbf (~100 kN)`).
- **`ASSUMED`** — Educational teaching parameter (e.g., engine start-sequence step timings, first-order spool lag constants, aerodynamic surface animation limits) explicitly documented in [`docs/ASSUMPTIONS.md`](docs/ASSUMPTIONS.md).
- **`COMPUTED`** — Output of a physics model evaluated on `SOURCED`/`ASSUMED` inputs (e.g., SAE ARP755 Brayton cycle station temperatures/pressures, aerodynamic skin heating, and Vortex Lattice Method lift/induced-drag/moment coefficients).
- **`NOT_PUBLICLY_DISCLOSED`** — Classified or unpublished areas (radar cross-section, operational tactical symbology, detailed F119 fuel/temperature schedules, seeker performance). Never fabricated.

### Live Provenance Counts (Auto-Generated)

<!-- BEGIN GENERATED: LABEL_COUNTS -->
<!-- Auto-generated from src/sim/config/registry.ts and src/content/parts/*.json via `pnpm docs:readme`. Do not edit by hand. -->

| Dataset | Total | `SOURCED` | `APPROXIMATE` | `ASSUMED` | `COMPUTED` | `NOT_PUBLICLY_DISCLOSED` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Simulation & Model Registry (`src/sim/config/registry.ts`) | **129** | 39 | 33 | 57 | 0 | 0 |
| Parts — Existence Provenance (`src/content/parts/*.json`) | **71** | 71 | 0 | 0 | 0 | 0 |
| Parts — Geometry Provenance (`src/content/parts/*.json`) | **71** | 1 | 41 | 29 | 0 | 0 |
| Component Inspector Specs | **153** | 91 | 10 | 17 | 0 | 35 |

<!-- END GENERATED: LABEL_COUNTS -->

## Features

- **44-part procedural disassembly:** Directional, system-tinted exploded view (`0–100%`), X-ray outer-skin ghosting, X/Y/Z section clipping planes, part tree, and dual-badge Inspector (`Existence` + `Geometry`). Automated 3D Separating Axis Theorem (SAT) tests verify zero unintended collisions at `0%` through `100%` explode.
- **Cockpit & Internal Weapons Bays:** Seat-level cockpit view framing all 6 color LCDs sized from Lockheed Martin *Code One* (`1 × 8×8 in` primary MFD, `3 × 6.5×6.5 in` secondary MFDs, `2 × 3×4 in` UFDs) + ICP + HUD + HOTAS + ACES II with generic educational schematics only. Animated main & side weapons bays with USAF/NAVAIR-scaled `AIM-120`, `AIM-9X`, `GBU-32 JDAM`, and `2 × BRU-61/A` racks (`4 × GBU-39B SDB` each).
- **Twin F119-PW-100 Start Sequence & Spool Model:** Pure-TypeScript state machine (`Battery → APU → AMAD Motoring → Ignition → Light-Off → Idle`, Engine 1 then Engine 2, with Abort/Shutdown), first-order spool lag, live cockpit Engine MFD + outside HUD, outdoor run-up pad relocation (no afterburner indoors), rectangular-exit translucent AB plumes with discrete fading Mach shock diamonds (visual approximation, not CFD), and procedural Web Audio (muted by default).
- **Guided Tours & Shareable Deep Links:** 3 skippable, resumable tours (*Anatomy*, *Cockpit*, *Engine Start*) pulling citations directly from the Inspector content registry, plus URL query deep links (`?cam=cockpit&part=...&engine=ab`) that restore steady-state views cleanly.
- **Accessibility & Performance:** Full keyboard navigation (`Tab`, `Escape`, `ArrowLeft`/`ArrowRight` in tours), visible `:focus-visible` rings, `prefers-reduced-motion` support, adaptive quality tier down-stepping on sustained frame drops, and mobile bottom-sheet layouts.

## Solver validation

The pure-TypeScript Horseshoe-Vortex VLM aerodynamic solver (`src/sim/vlmSolver.ts`, off-main-thread Web Worker, labeled `COMPUTED`) is validated against analytical lifting-line theory, published NASA wind-tunnel/suction-analogy figures, mesh/Fourier convergence checks, an independent discrete-vortex Trefftz-plane cross-check, and symmetry bounds in [`tests/vlm-validation.test.ts`](tests/vlm-validation.test.ts):

| Benchmark Case | Metric | Computed (VLM) | Expected / Published | Status | Source for Expected Value |
| :--- | :--- | :---: | :---: | :---: | :--- |
| Rectangular wing (`AR = 10`, `α = 5°`, `M = 0`) | Lift slope `C_Lα` | `4.886 /rad` | `~5.03 /rad` (`±5%`) | `2.8%` (PASS) | Glauert (1926) rectangular lifting-line (`2π / (1 + 2(1+τ)/AR)`, `τ ≈ 0.25`); Anderson Fig. 5.20 |
| Rectangular wing (`AR = 10`, `α = 5°`, `M = 0`) | Trefftz-plane `e` | `0.942` | `~0.93` (graph-read `±0.005`) | PASS (`[0.92, 0.95]`) | Glauert (1926); Anderson *Fundamentals of Aerodynamics* Fig. 5.20 (`e = 1/(1+δ)`) |
| Tapered wing (`AR = 8`, `λ = 0.4`, `α = 5°`, `M = 0`) | `C_Lα` & Trefftz-plane `e` | `4.791 /rad`, `e = 0.9901` | `4.909 /rad` (`±5%`), `e ∈ [0.97, 1.00]` | `2.4%` (PASS) | Helmbold formula (`2π·AR / (2 + √(4 + AR²))`); Bertin & Cummings 6th ed. Ch. 7; Anderson Fig. 5.20 |
| Tapered `AR = 8` convergence & Trefftz cross-check | Mesh `32→64`, Fourier `10→20`, Discrete `C_Di` (`ns=72`) | `Δe_mesh = 0.17%`, `Δe_M = 0.02%`, `ΔC_Di = 0.92%` | `< 0.5%`, `< 0.5%`, `< 1.0%` | PASS | Independent 2D discrete-vortex Trefftz-plane downwash sum (`Katz & Plotkin` §12.5) |
| F-22 GLB-derived planform (`S_ref = 78.04 m²`, `b = 13.56 m`, `32×8` default) | Wing planform area & clean `e` (`α = 4°`, `M = 0.3`) | `77.49 m²` (`-0.7%`), `C_L = 0.211`, `e = 0.993` (`M20`: `0.990`, `ΔM = 0.33%`) | Area within `±5%` of `78.04 m²`, `e ∈ [0.70, 1.00]` | PASS | USAF F-22 Fact Sheet (`840 ft² = 78.04 m²`, `44.5 ft = 13.56 m`, `AR = 2.36`); inviscid potential-flow `e` |
| F-22 symmetric flaperons (`+10° / +10°`, `α = 4°`) | Roll `C_l`, `ΔC_L` | `C_l = -2.65e-18`, `ΔC_L = +0.0720` | `\|C_l\| < 1e-6`, `ΔC_L > 0` | PASS | Exact port/starboard geometric symmetry |
| F-22 antisymmetric ailerons (`L +10° / R -10°`) | `ΔC_L`, Roll `C_l` | `ΔC_L = -8.33e-17`, `C_l = +0.01765` | `\|ΔC_L\| < 1e-4`, `C_l > 0.005` | PASS | Antisymmetric roll convention (left TE down → positive right-wing-down roll) |
| Sharp-edge delta wing (`AR = 1.0`, `α = 15°`, Polhamus on) | Total lift `C_L` | `0.519` | `~0.54` (graph-read `±0.005`, `±10%` test) | PASS | Polhamus (1966), NASA TN D-3767 Eq. (7) & Figs. 6, 9, 10 ([NTRS `19670003842`](https://ntrs.nasa.gov/api/citations/19670003842/downloads/19670003842.txt), fetched & verified) |
| Compressibility (`M = 0 → 0.70`, `M = 0.78`) | `C_L(M) / C_L(0)` & transonic freeze | Exact `1 / √(1 - M²)` to `M 0.70`; frozen `> M 0.70` | Valid `M ≤ 0.70` | PASS | Prandtl–Glauert compressibility rule (`β = √(1 - M²)`) |
| Lamb–Oseen streamlines (`α = 14°`, `z_seed = -10.5 m`) | Peak speed ratio `max \|V\| / V_∞` | `1.071` | `≤ 3.0` | PASS | Lamb–Oseen vortex core regularization (`r_c = 0.08·c`, `ASSUMED`) with surface/domain termination |

*Note on GLB surface fit & drag polar provenance:* The F-22 VLM wing, stabilator, and vertical-tail planform outlines are derived directly from the NLM GLB meshes (`public/models/f22-raptor-nlm.glb`), achieving a **mean edge residual of `0.024 m`** on the exposed wing and **`0.002 m`** on the stabilator (both `< 0.15 m`), so `ΔCp` renders directly on the actual wing and tail surfaces. Coefficients are normalized strictly by the `SOURCED` USAF `S_ref = 78.04 m²` and `b = 13.56 m` (`AR = 2.36`), while `src/scene/f22Geometry.ts` remains preserved as the parametric reference geometry. The actual F-22 drag polar is **`NOT_PUBLICLY_DISCLOSED`**; computed `e` reflects inviscid, attached potential flow only (viscous drag-due-to-lift and separation are not modelled).

*Default VLM Mesh Panel Breakdown (Auto-Generated):*

<!-- BEGIN GENERATED: VLM_MESH_BREAKDOWN -->
<!-- Auto-generated from src/sim/config/registry.ts and buildF22VlmMesh() via `pnpm docs:readme`. Do not edit by hand. -->

| Surface | Panels per Half (span × chord) | Halves | Total Panels |
| :--- | :---: | :---: | :---: |
| Main Wing (incl. carry-through) | `32 × 8` (256) | 2 | **512** |
| Horizontal Stabilators | `8 × 4` (32) | 2 | **64** |
| Canted Vertical Tails | `6 × 3` (18) | 2 | **36** |
| **Total Default VLM Mesh** | — | — | **612** |

<!-- END GENERATED: VLM_MESH_BREAKDOWN -->

*Default mesh solver benchmark:* Measured in Chromium on the `32×8` default mesh (one-time LU factorization runs off-main-thread in the Web Worker; Mach, AoA, sideslip, Polhamus, and control-surface changes reuse the factored matrix with zero refactorization): **Desktop (1× CPU):** LU `~206 ms`, RHS update **`0.60 ms`** median (`0.70 ms` p95); **Mobile (4× CPU throttle, iPhone 13 viewport):** LU `~884 ms`, RHS update **`2.90 ms`** median (`4.30 ms` p95, `< 5 ms`).

## Running Locally

```bash
pnpm install
pnpm dev              # Start Vite dev server
pnpm typecheck        # TypeScript strict check
pnpm test             # Vitest unit & invariant suite (AST literal guard, SAT collisions, aero-ref IoU, schema, engine sim)
HEADLESS=1 pnpm e2e   # Playwright desktop + mobile E2E suite (--reporter=list)
pnpm build            # Production build
pnpm docs:assumptions # Regenerate docs/ASSUMPTIONS.md from src/sim/config/registry.ts
pnpm docs:readme      # Regenerate README.md label counts table
```

## Primary Public Sources

- **USAF F-22 Raptor Official Fact Sheet** — <https://www.af.mil/About-Us/Fact-Sheets/Display/Article/104506/f-22-raptor/>
- **Pratt & Whitney F119-PW-100 Public Overview** — 35,000-lbf thrust class, ±20° 2D pitch thrust vectoring
- **Lockheed Martin *Code One* Magazine (June 15, 2006)** — *"The New Front Office"* by John Kent (`codeonemagazine.com`): F-22 cockpit LCD sizes (`1 × 8×8 in`, `3 × 6.5×6.5 in`, `2 × 3×4 in`)
- **USAF AIM-120 AMRAAM Fact Sheet** — <https://www.af.mil/About-Us/Fact-Sheets/Display/Article/104576/aim-120-amraam/>
- **NAVAIR AIM-9X Sidewinder Product Page** — <https://www.navair.navy.mil/product/AIM-9X-Sidewinder>
- **USAF Joint Direct Attack Munition (GBU-31/32/38) Fact Sheet** — <https://www.af.mil/About-Us/Fact-Sheets/Display/Article/104555/joint-direct-attack-munition-gbu-313238/>
- **USAF GBU-39B Small Diameter Bomb Fact Sheet** — <https://www.af.mil/About-Us/Fact-Sheets/Display/Article/104581/gbu-39b-small-diameter-bomb-weapon-system/>
- **Air & Space Forces Magazine — F-22 Raptor Almanac** — <https://www.airandspaceforces.com/weapons-platforms/f-22/>

## Vendored Foundation

Infrastructure modules (constants registry + AST literal guard, content-JSON schema validator, Web Audio acoustics engine, mobile bottom-sheet UI, and Playwright helpers) were vendored from [`falcon-9-simulator`](https://github.com/xeroxzen/falcon-9-simulator) (`v1.9.2`, commit `9de14bb`). All vendored files and modifications are tracked in [`VENDORED.md`](VENDORED.md).

## 3D Model & Environment Attribution

- **F-22 Exterior Mesh (`public/models/f22-raptor-nlm.glb`):** *"F22 Raptor FREE"* by **NLM** (`@NLM-Group`) — <https://sketchfab.com/3d-models/f22-raptor-free-2a64abf0866a405c865466c7642ca689> — licensed under **CC-BY 4.0** (<https://creativecommons.org/licenses/by/4.0/>, accessed & verified `2026-11-25`) — **modified (split into parts, re-materialed)** via [`scripts/blender/split_f22_mesh.py`](scripts/blender/split_f22_mesh.py). Labeled `APPROXIMATE` (not verified against engineering drawings).
- **Environment Maps (`public/hdri/`):** *Aircraft Workshop 01* & *Kloofendal 48d Partly Cloudy PureSky* from **Poly Haven** — **CC0 1.0** (accessed `2026-11-25`).

## Known Limitations

- **Third-party exterior geometry (`APPROXIMATE`):** The exterior glTF mesh is a modified CC-BY 4.0 artist model normalized to the 18.92 m USAF length, not verified against engineering drawings. Parametric reference planform dimensions remain in `src/scene/f22Geometry.ts` for future aerodynamics (`v1.3`).
- **Approximate engine & plume visuals:** The engine model is an educational first-order teaching simulation, and exhaust plumes/shock diamonds are procedural visual approximations (not CFD).
