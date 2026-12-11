# HLSL = GLSL Editor

## 1. Project

HLSL = GLSL Editor is a web-based **dual-target visual shader graph editor**.
Users build a small shader graph from typed nodes, the graph is validated, and
deterministic **HLSL** or **GLSL ES 3.00** code is generated from the same graph.
The generated GLSL is rendered live on a WebGL2 sphere, plane, or box in the viewport, so the
graph, the code, and the material stay in sync.
It is a clean, extensible foundation — not a full Unity Shader Graph clone.

## 2. Goal

Visually create a small shader graph, validate types and connections, generate
either HLSL or GLSL from one source of truth, and see the GLSL result on a
lit sphere while editing. The pipeline is:

```
Graph -> Type System -> Validation -> Graph IR -> HLSL / GLSL Generators
                                                   -> WebGL2 Preview (GLSL)
```

The graph/compiler engine is framework-independent (plain TypeScript packages)
so a different frontend could reuse it later. Effect UI is the application/UI
layer only.

## 3. Tech Stack

| Tool           | Version (verified)          | Notes                                                     |
| -------------- | --------------------------- | --------------------------------------------------------- |
| Effect UI      | pkg.pr.new snapshot 9a74c82 | Effect-native UI framework (`@effect/ui`); public preview |
| TypeScript     | 7.0.2                       | `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`  |
| Effect         | 4.1.6 (app), 4.0.1 (infra)  | App runtime, Commands, Schema; Alchemy stack              |
| Vite           | 8.3.3                       | dev + build, `@tailwindcss/vite`                          |
| Tailwind CSS   | 4.3.3                       | developer-tool styling                                    |
| pnpm           | 12.10.1                     | workspace monorepo                                        |
| Vitest         | 5.0.3                       | unit + Effect UI story/scene tests (`happy-dom`)          |
| Oxlint / Oxfmt | 1.87.0 / 0.66.0             | `pnpm lint`, `pnpm format`                                |
| Alchemy        | 2.0.0-beta.81               | `Cloudflare.Website.Vite` resource, `infra/alchemy.ts`    |
| Cloudflare     | Workers static assets       | SPA fallback to `index.html`; target domain below         |

## 4. Requirements

- **Node.js**: 22 LTS. The Alchemy CLI requires >= 22.15 (it refuses to
  run on older 22.x). This repo was built with Node v22.14.0 — upgrade
  before running `alchemy` commands.
- **pnpm**: 12.10.1 (`corepack` or standalone install).
- **Git**: any recent version.
- **Cloudflare account**: only needed for deployment (`alchemy login` +
  a zone for the custom domain). Not needed for development, tests, or build.

No secrets, tokens, or credentials are stored in this repo.

## 5. Installation

```sh
cd hlsl-editor
pnpm install
```

## 6. Development

Run the web application locally (Vite dev server):

```sh
pnpm dev
# or: pnpm --filter web dev
```

Open the printed `http://localhost:<port>/` URL. A lit demo material
(Normal Vector + Main Light Direction -> Dot Product -> Multiply by Float4 ->
Fragment Output) is seeded on first run, so the viewport has something real to
show. Clear site data or click New to start from an empty graph. Import
`examples/tiling-grid.json` to load the 5x5 tiling-circle lesson from the
renderBucket tutorial, or `examples/custom-tiling-grid.json` to load the same
material through the Custom HLSL node. You can also open
`/?example=tiling-grid`, `/?example=custom-tiling-grid`, or
`/?example=lit-material` to load a shipped example directly; the query is
removed after loading so a reload falls back to your saved graph. Use the
Sphere/Plane/Box toggle above the viewport to inspect 2D patterns on a flat quad
or the material on a 3D cube.

## 7. Build

Production build of the web app:

```sh
pnpm build
# preview the production bundle:
pnpm preview
```

## 8. Deployment

`infra/alchemy.ts` declares a `Cloudflare.Website.Vite` resource with
`rootDir: "apps/web"` and SPA not-found handling. Alchemy runs the app's own
Vite build and serves the output from a Worker; deep links fall back to
`index.html`.

```sh
pnpm deploy        # alchemy deploy infra/alchemy.ts
pnpm dev:infra     # alchemy dev infra/alchemy.ts (local, with HMR)
```

Expected domain: **https://hlsleditor.alexanderar.com**

To enable it, add `domain: "hlsleditor.alexanderar.com"` to the resource in
`infra/alchemy.ts` (already present as a comment). Prerequisites:

1. `alchemy login` (or `pnpm alchemy login`) with the Cloudflare account.
2. The `alexanderar.com` zone exists in that account (Alchemy provisions
   DNS + certificate from the hostname).
3. Node >= 22.15 for the Alchemy CLI.

The checked-in config deploys without the domain (workers.dev URL) and
typechecks cleanly; no live deploy has been performed yet.

## 9. Project Structure

```
hlsl-editor/
  apps/web/               # Effect UI SPA: Model/Message/update/view, SVG canvas
    src/editor/           # model.ts message.ts commands.ts update.ts view.ts subscriptions.ts
    src/editor/preview.ts # WebGL2 live viewport (sphere/plane/box, shaders, uniforms, textures)
    src/main.ts           # pure app surface (tests import this, never entry.ts)
    src/entry.ts          # BrowserHost.mount + Layer.launch (side effects only here)
  examples/
    tiling-grid.json      # 5x5 tiling-circle material (Import from the toolbar)
    custom-tiling-grid.json # Same grid through the Custom HLSL node
  packages/
    shader-types/         # float..float4, canConnect, future-type rejections
    graph/                # Graph/Node/Port/Edge, topo sort, cycle detection, v1 serialization
    shader-nodes/         # registry + MVP1 node definitions
    shader-compiler/      # validate -> IR -> deterministic HLSL + GLSL (pure, UI-free)
    hlsl/                 # HLSL string helpers (literals, constructors, swizzles)
    glsl/                 # GLSL ES 3.00 helpers + HLSL-to-GLSL type map
    wgsl/                 # MVP3 seam: type map only, no codegen
  infra/alchemy.ts        # Cloudflare deployment (statically validated)
  docs/research.md        # Phase-0 research + sources
  docs/architecture.md    # package boundaries, IR, error model
```

`packages/*` never import Effect UI. `apps/web` never leaks viewport/selection
into the compiler — the IR carries no UI state.

## 10. Architecture

```
Graph Editor (Effect UI SVG canvas)
  -> Graph Model (nodes, edges, ports, params)
  -> Type System (exact match; float -> float2/3/4 splat; all else rejected)
  -> Validation (InvalidConnection, TypeMismatch, MissingRequiredInput,
                 MissingOutput, InvalidGraph, CycleDetected)
  -> Graph IR (dependency-ordered, UI-free)
  -> HLSL Generator (topo walk from Fragment Output, CSE via _n lets,
                      byte-identical output for the same graph)
  -> GLSL Generator (same IR, GLSL ES 3.00 for WebGL2 / OpenGL ES 3.0,
                      byte-identical output for the same graph)
  -> Live WebGL2 Preview (sphere/plane/box + generated GLSL; recompiles on every edit)
```

The generated HLSL file is a complete pixel shader: the body is wrapped in a
`float4 main(...) : SV_Target` entry point per the HLSL docs (SV_Target marks
the render-target output; `main` is the default entry point for fxc/dxc). When
the graph reads stage inputs, the entry point gains the matching parameters:
`_Uv : TEXCOORD0`, `_WorldNormal : NORMAL`, and `_WorldPosition : TEXCOORD1`.
The generated GLSL file is a complete WebGL2/OpenGL ES 3.00 fragment shader:
`#version 300 es`, `precision highp float`, `in` varyings for the same stage
inputs, one `out vec4 fragColor`, and a `void main()`. Both emitters run the
same validation and IR, so a graph valid for one target is valid for the other.

The viewport always previews GLSL: `apps/web/src/editor/preview.ts` compiles the
generated fragment shader with WebGL2, supplies a standard vertex shader
(`vUv`, `vWorldNormal`, `vWorldPosition`), binds the declared uniforms and
procedural textures, and updates `uTime` every frame. Invalid graphs keep the
last good program, so the preview does not blank while a wire is being fixed.

The bottom panel has Stats, HLSL, GLSL, Problems, and Log tabs. Switching
HLSL/GLSL does not edit the graph; the selected target is what the Copy button
copies (`fragment.hlsl` or `fragment.glsl`).

### GLSL bindings

Texture samplers keep the HLSL-facing name so the same texture slot binds in
both targets. Scene inputs use a `u` prefix in GLSL so their names are clearly
separate from locals:

| Graph input          | HLSL                                             | GLSL                                          |
| -------------------- | ------------------------------------------------ | --------------------------------------------- |
| UV                   | `_Uv : TEXCOORD0`                                | `vUv`                                         |
| Normal Vector        | `_WorldNormal : NORMAL`                          | `vWorldNormal`                                |
| World Position       | `_WorldPosition : TEXCOORD1`                     | `vWorldPosition`                              |
| Camera Position      | `_CameraPosition`                                | `uCameraPosition`                             |
| Camera Direction     | `normalize(_CameraPosition - _WorldPosition)`    | `normalize(uCameraPosition - vWorldPosition)` |
| Main Light Direction | `_MainLightDirection`                            | `uMainLightDirection`                         |
| Time                 | `_Time`                                          | `uTime`                                       |
| World To Object      | `_WorldToObject`                                 | `uWorldToObject`                              |
| Sample Texture 2D    | `Texture2D TexN` + `SamplerState sampler_TexN`   | `uniform sampler2D TexN`                      |
| Sample Cubemap       | `TextureCube TexN` + `SamplerState sampler_TexN` | `uniform samplerCube TexN`                    |

Stage inputs are entry-point parameters in HLSL and `in` varyings in GLSL, so a
standalone fragment shader expects the host vertex stage to write them. Texture
uniform names stay `TexN` in both targets; when a 2D sample's UV port is
unconnected it uses UV0 (`_Uv` / `vUv`). The World To Object matrix is consumed
in each language's native convention: HLSL uses
`mul((float3x3) _WorldToObject, n)`, GLSL uses
`mat3(uWorldToObject) * n` with a column-major matrix.

Connections are made by clicking an output port then an input port.
`float -> floatN` inserts a splat constructor; `floatN -> float` is rejected
(use Split). Invalid graphs produce structured errors and no code.

Texture and scene nodes extend the set per the HLSL/D3D sampling docs:
Sample Texture 2D (Type Default/Normal unpacks a tangent-space normal map with
alpha preserved; Space Shader/Linear applies the sRGB transfer via an emitted
`srgbToLinear` helper that also preserves alpha), Sample Cubemap
(`TextureCube.Sample` / GLSL `texture` on a normalized direction), Dot Product
(`dot(a, b)`, operands must have equal length), Normal Vector (per-fragment
`_WorldNormal` / `vWorldNormal`, Space World/Object through the world-to-object
matrix), World Position, Time (host-updated seconds), Main Light Direction
(uniform `_MainLightDirection` / `uMainLightDirection`, normalized) and Camera
(raw position plus the per-fragment view direction
`normalize(_CameraPosition - _WorldPosition)` / the GLSL `u`/`v` equivalents).
The emitter declares only the textures/samplers/uniforms/varyings the reachable
graph uses, named after each node's variable. Sample nodes read GPU data and
scene inputs read per-fragment or engine-bound data, so the CPU-side Play/Preview
evaluation reports them as unevaluable instead of inventing values. Preview is a
debug passthrough that materializes its input into a named variable (inspectable
in RenderDoc/PIX) and shows the value as a live UNORM-clamped swatch on the card.

Reroute nodes (plain and named) are organizing constructs that are transparent
to the compiler: the emitter assigns them no variable and resolves consumers
straight to the upstream expression, so the generated code is byte-identical to
the same graph without them. Named-reroute declaration/usage pairs keep their
link as a hidden edge, which lets topo sort, reachability and cycle detection
work unchanged.

## 11. MVP 1

- Nodes: Float, Float2, Float3, Float4, UV, Time, Add, Subtract, Multiply,
  Divide, Dot Product, Frac, Length, Step, Custom, Split, Combine, Reroute,
  Fragment Output, Preview, Sample Texture 2D, Sample Cubemap, Normal Vector,
  World Position, Main Light Direction, Camera.
- Dual-target output: one validated graph emits deterministic HLSL or GLSL
  ES 3.00. The Shader Code panel switches targets; Copy takes the selected
  language (`fragment.hlsl` / `fragment.glsl`). GLSL uses `sampler2D` /
  `samplerCube`, `texture()`, and `u`-prefixed scene uniforms.
- Workspace modes: the toolbar's Mode toggle switches Nodes, Split, and Code.
  Split shows the graph and a Custom node code editor side by side; Code hides
  the graph and palette and gives the editor the full center. In the editor,
  HLSL/GLSL edits update the selected Custom node immediately, and node changes
  appear in the editor on the next render.
- Learn: the title bar's Learn button opens the bilingual `learn.html` study hub.
  It includes a HLSL/GLSL skill map, a short diagnostic, one-question-at-a-time
  Socratic practice with spaced review, curated official, free, and optional
  paid resources, and practice cards that open a matching example graph in the
  editor (`?example=tiling-grid`, `custom-tiling-grid`, or `lit-material`).
  The active Learn track is passed as `target=hlsl` or `target=glsl`, so the
  editor's generated code matches the lesson. Loading an example does not
  overwrite the saved graph until Save. Progress and language are saved in the
  learn page's storage.
- Live viewport: the left Viewport renders the generated GLSL on a WebGL2
  sphere, plane, or box. The toolbar's Sphere/Plane/Box toggle switches meshes;
  the plane uses linear UVs so tiling and texture examples are not wrapped
  around the sphere, and the box uses flat per-face normals. Every graph edit
  recompiles the program (invalid graphs keep the last good one), drag orbits
  the camera, the wheel zooms, and the renderer binds the declared uniforms plus
  a procedural checker/cubemap. `uTime` updates every frame; 2D textures use UV0
  when their UV port is empty.
- Canvas: create, move (drag), delete, connect, select, zoom (slider/reset),
  pan (middle-drag). Left-drag on empty canvas draws a marquee that selects
  every node it overlaps. Ports are color-coded by type; invalid edges and
  nodes are highlighted red.
- Add nodes from the right-hand Unreal-style palette, or right-click empty
  canvas for a Unreal-Blueprint-style menu: a search box plus the node list, inserting the
  chosen node at the click point.
- Reroute nodes (Unreal-style organization): double-click a wire to insert a
  small pass-through reroute at that point, then drag it to reshape the wire.
  Reroutes are transparent to validation and codegen — the generated code is
  byte-identical to a direct wire. Right-click a reroute (or use its
  Inspector) to convert it to a Named Reroute, add usages, rename it, and
  select its usages/declaration. A named reroute keeps its link as a hidden
  edge, so it is likewise fully transparent in both targets.
- Align & Distribute: with two or more nodes selected, the node context menu
  aligns them left/center/right and top/middle/bottom; with three or more it
  distributes them horizontally or vertically.
- Collapse Nodes: select nodes and press Collapse to hide them behind one
  named container; boundary wires are re-anchored to the container while the
  members stay in the graph, so validation and codegen are unchanged. Rename
  it in the Inspector or Expand to restore the members.
- Copy/paste: `Ctrl/Cmd+C` copies the selected nodes and the wires between
  them, `Ctrl/Cmd+V` pastes duplicates (fresh ids, cascading offset) and
  selects them.
- Grouping: select nodes and press `Ctrl/Cmd+G` (or the Group button) to wrap
  them in a named, colored comment box. Rename and recolor it in the
  Inspector (8 preset swatches, or `Custom…` for a honeycomb picker with
  hex/RGB fields), drag its header to move every member, or press
  `Ctrl/Cmd+Shift+G` (or Ungroup) to remove the frame. A node belongs to at
  most one group; deleting its last member removes the group.
- Node status indicator: every node shows a derived status
  (`initial`/`success`/`warning`/`error`), with `loading` simulated from the
  toolbar in `border` or `overlay` variant.
- Minimap: a thumbnail of the graph and the current viewport, closable with
  its `×` button and reopened with the arrow button.
- Edges: hover a wire to highlight it and the two nodes it connects; click a
  wire to select it and press `Delete` to remove it. Removing a wire keeps its
  nodes, so the same ports can be connected again.
- Editing: numeric values in the Inspector; invalid connections rejected
  with human-readable errors (`Type mismatch: Expected ..., Received ...`).
- Unreal-style shell: title bar and toolbar, left viewport and Details dock,
  center Material Graph with Stats/HLSL/GLSL/Problems/Log tabs, and the
  right-hand expression palette. Problems can be clicked to select the node;
  the status bar shows the latest action.
- Keyboard: `Delete`/`Backspace` delete, `Ctrl/Cmd+C`/`Ctrl/Cmd+V` copy/paste,
  `Ctrl/Cmd+G` group, `Ctrl/Cmd+Shift+G` ungroup, `Ctrl/Cmd+Z` undo,
  `Ctrl/Cmd+Shift+Z` or `Ctrl/Cmd+Y` redo, `Esc` cancels a pending wire and
  closes the add-node menu. Bindings are suppressed while typing in inputs.
- Settings: the Settings button opens a panel listing every command. Click
  Record and press the keys to rebind; a conflicting binding is rejected, Esc
  cancels recording, and each row has a Reset. A Windows/macOS toggle controls
  how shortcuts are displayed (`Ctrl+G` vs `⌘G`). Custom bindings, the last
  Sphere/Plane/Box preview mesh, the preview camera orbit/zoom, and the
  Nodes/Split/Code workspace mode persist in browser storage and load on start.
- Undo/redo for add, delete, move, group/ungroup, value change, connect
  (history is graph-only, capped at 100).
- Save to browser storage, load on start, New, Export JSON, Import JSON
  (`{version: 1, nodes, edges, outputNodeId, rerouteNames, collapsed}`).
  Imported params are sanitized against the node registry: unknown keys and
  non-finite numbers fall back to defaults, so a hand-edited file can never
  produce non-numeric shader source.
- Play: runs the graph numerically and previews the Fragment Output color in
  a modal — clamped swatch over a checkerboard, raw RGBA readout, hex. Any
  graph edit closes the preview; Esc or the backdrop closes it too.
- Log tab: a session console in the bottom panel. Every connection attempt
  (success or rejected with its reason), node add/delete, param edit,
  save/load/import, copy, and Play run is logged with a level — error,
  warning, success, info, system — newest first, capped at 200 entries.
  Clear empties it; the toolbar Log button or the bottom Log tab opens it.
  Logs are session-only: they are not saved, exported, or undoable.
- Tiling math: `Frac`, `Length`, and `Step` reproduce the renderBucket HLSL
  lesson. `examples/tiling-grid.json` is the 5x5 circle grid:
  `frac(UV * gridSize)`, `length(position - frac(...))`, then
  `step(distance, radius)`. Import it from the toolbar or open
  `/?example=tiling-grid`, then edit grid size or radius in the Inspector to see
  the grid change live.
- Lit material example: `examples/lit-material.json` connects Normal Vector and
  Main Light Direction through Dot Product, multiplies by a Float4 color, and
  writes Fragment Output. It is the example behind the Learn page's lighting
  practice card (`/?example=lit-material`).
- Custom code: the `Custom HLSL` node has four `float4` inputs (`in0..in3`), a
  `float` output, and separate HLSL/GLSL code fields. Missing code for the
  active target is a Problems error; the GLSL field drives the live viewport.
  Import `examples/custom-tiling-grid.json` for the default tiling code, then
  edit either field in Details or the larger Split/Code editor.
- 216 tests: type system, graph, validation, HLSL + GLSL generation (incl.
  determinism, entry points, stage inputs, texture/scene/tiling/custom
  bindings, and unused-node exclusion), numeric evaluation, Effect UI
  story/scene tests.

## 12. MVP Roadmap

### MVP 1 — Graph -> HLSL + GLSL (this repo state)

Foundation above. No backend, no auth, no database. HLSL and GLSL ES 3.00
are equal first-class targets of the same validated graph and IR.

### MVP 2 — Texture workflow and preview controls

Add texture picking/upload, editable light direction and environment, shader
compile logs in Problems, and a fullscreen viewport. The existing CPU Play
preview stays as the no-GPU fallback.

### MVP 3 — WebGPU/WGSL live preview

WGSL codegen in `packages/wgsl` (type map already stubbed) + WebGPU canvas
preview behind a feature flag. Engine packages stay untouched.

### MVP 4 — Advanced shader editor capabilities

Functions, structs, matrices, multi-pass graphs, richer validation.
Registry + type-enum extensions only; no MVP 1 rewrites expected.

## Known limitations

- Node 22.14.0 works for dev/test/build, but the Alchemy CLI requires
  > = 22.15 — upgrade Node before deploying.
- Dragging a node and releasing outside the canvas can leave a drag active;
  click the canvas to reset it (no pointer-capture yet).
- Pan/zoom are screen-pixel approximations; pinch/wheel gestures are not
  bound (zoom via slider/Reset button).
- `pnpm -r test` prints PowerShell `RemoteException` noise on Windows when
  tools write to stderr; test results themselves are authoritative.
- The live viewport previews GLSL only. HLSL is export-only because browsers
  cannot compile D3D shaders; a host must supply `_Uv`, `_WorldNormal`, and
  `_WorldPosition` from its vertex stage.
- The viewport binds a procedural checker to every `sampler2D` and a flat
  cubemap to every `samplerCube`; texture picking is MVP 2. The light direction
  is fixed, and the preview mesh is a sphere, plane, or box (Sphere/Plane/Box
  toggle in the viewport toolbar).
- GLSL matrices are column-major; HLSL matrices are row-major. The host must
  upload `uWorldToObject` in the convention native to each target.
- Collapse is visual: the member nodes stay in the graph, so a collapsed
  container re-anchors boundary wires rather than exposing its own subgraph
  input/output ports (no collapse-to-function).
