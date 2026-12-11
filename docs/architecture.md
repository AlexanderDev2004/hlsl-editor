# Architecture — HLSL = GLSL Graph Editor (MVP 1)

## Pipeline

```
Graph Editor (Effect UI SVG, apps/web)
  ↓  Messages (add/move/connect/...)
Graph Model (packages/graph — nodes/edges/ports, positions)
  ↓
Type System (packages/shader-types — float..float4, canConnect)
  ↓
Validation (packages/shader-compiler/validate — structured errors)
  ↓
Graph IR (packages/shader-compiler/ir — no UI state)
  ↓
HLSL Generator (packages/shader-compiler/hlsl-gen — deterministic, CSE)
  ↓
GLSL Generator (packages/shader-compiler/glsl-gen — same IR, GLSL ES 3.00)
  ↓
HLSL / GLSL Code (Shader Code panel + copy)
  ↓ (GLSL only)
WebGL2 Preview (apps/web/editor/preview.ts — sphere/plane/box, uniforms, textures)
```

## Package boundaries

- `packages/shader-types`: `HlslType`, `canConnect`, `describeType`, `FUTURE_TYPES` (bool/int/uint/half/matrix/texture/sampler → always reject in MVP1 with clear message). No dependencies.
- `packages/graph`: `Graph/Node/Port/Edge` types, `createGraph/addNode/removeNode/addEdge/removeEdge/setNodeParam/setNodePosition`, `topoSort`, `detectCycle`, `serialize(v1)/deserialize+migrate`. Depends on `shader-types` for port types only.
- `packages/shader-nodes`: `NodeDefinition` registry + MVP1 defs: `Float,Float2,Float3,Float4,UV,Time,Add,Subtract,Multiply,Divide,DotProduct,Frac,Length,Step,Custom,Split,Combine,Reroute,FragmentOutput,Preview,SampleTexture2D,SampleCubemap,NormalVector,WorldPosition,MainLightDirection,Camera`. Each def: `inputs/outputs/defaults`. Depends on `graph` + `shader-types`.
- `packages/shader-compiler`: `validate(graph,registry)→CompilerError[]`, `toIR→IR`, `generate(graph,target)→{code}|{errors}`. Depends on `graph/shader-nodes/shader-types/glsl`. Pure functions; no Effect, no UI framework.
- `packages/hlsl`: string helpers (`floatLit`, `vecCtor`, `swizzle`). Reserved for HLSL-specific boilerplate.
- `packages/glsl`: GLSL ES 3.00 helpers (`HLSL_TO_GLSL` type map, literals, constructors, swizzles). No codegen; the emitter lives in `shader-compiler`.
- `packages/wgsl`: stub type map only (`float→f32` etc.), no codegen — MVP3 seam.
- `apps/web` (Effect UI): `Model/Message/update/view`, SVG canvas, Shader Code panel with HLSL/GLSL tabs, Problems panel, undo/redo (graph snapshots), localStorage + JSON import/export Commands, and the live WebGL2 preview (`src/editor/preview.ts`). Imports pure packages; never the reverse.

## Domain model (MVP1)

- Graph: `{ version:1, nodes: Node[], edges: Edge[], outputNodeId: string|null }`.
- Node: `{ id, type, position:{x,y}, params: Record<string,number|number[]> }` (ports derived from registry + params; stored ports optional for serialization compat).
- Port (derived): `{ id:`${nodeId}:${name}`, name, direction:'in'|'out', valueType:HlslType, required:boolean, defaultValue? }`.
- Edge: `{ id, source:{nodeId,port}, target:{nodeId,port} }`. Invariants: one edge per input port; both endpoints exist; output→input direction; no self-loop; `canConnect` passes; acyclic.

## Type conversion (MVP1)

- Pass: exact match; `float→float2/3/4` (emit `floatN(s,s,...)` splat at use site).
- Reject: `floatN→float`, `floatN→floatM` (N≠M), any future type. Error: `Type mismatch: Expected {expected}, Received {actual}` + `InvalidConnection/TypeMismatch` code with `nodeId/portId`.

## IR (UI-free)

```ts
interface IRNode {
  id: string;
  op: NodeType;
  outType: HlslType;
  inputs: (IRRef | Literal)[];
}
interface IR {
  nodes: IRNode[];
  output: { nodeId: string; source: IRRef };
  varOf: Record<string, string>;
}
```

Built by topo walk from `FragmentOutput`; nodes unreachable from output excluded (but reported as unused, not errors). Sorted by node id at each level for determinism.

## HLSL and GLSL generation

- Emit `float _0 = 2.0;`-style lets in topo order, then a typed output assignment. Same graph → byte-identical output per target. Invalid graph → return errors, emit nothing.
- HLSL ends in `float4 main(...) : SV_Target`; when the graph reads stage inputs, the entry point gains `_Uv : TEXCOORD0`, `_WorldNormal : NORMAL`, and `_WorldPosition : TEXCOORD1`. GLSL ES 3.00 starts with `#version 300 es`, declares `in` varyings for the same inputs, one `out vec4 fragColor`, and ends in `void main()`.
- Shared semantics: scalar splats, Split swizzles, transparent reroutes/camera, dot, texture sampling (UV defaults to UV0 when unconnected), normal unpack (alpha preserved), sRGB transfer (alpha preserved), stage inputs, and scene uniforms.
- Language mapping: `float2→vec2`, `float3→vec3`, `float4→vec4`; HLSL `Texture2D`+`SamplerState` become GLSL `sampler2D`; `TextureCube` becomes `samplerCube`; `.Sample` becomes `texture()`. Texture uniform names stay `TexN`; scene uniforms become `uCameraPosition`, `uWorldToObject`, `uMainLightDirection`, `uTime`. Normal Vector reads the interpolated `vWorldNormal` (object space through `uWorldToObject`); Camera Direction is the per-fragment view vector `normalize(uCameraPosition - vWorldPosition)`.
- Both emitters consume the same `GraphIR`. The UI's selected target is `Model.shaderTarget`; Copy uses the selected target and its filename (`fragment.hlsl` / `fragment.glsl`).
- Custom nodes emit a target-specific helper (`float customNode_N(float4 in0..in3)`) containing the `hlsl` or `glsl` param. The four inputs accept `float..float4` and widen to `float4` at the call site; the output is `float`. `generate` returns a node-scoped `InvalidGraph` error when the active target's code is empty.
- Example: `Float(2) ─┐ ├─Multiply→FragmentOutput` / `Float(5) ─┘` gives `float _0 = 2.0; float _1 = 5.0; float _2 = _0 * _1; …` in HLSL and `float v0 = 2.0; float v1 = 5.0; float v2 = v0 * v1; …` in GLSL.

## Live preview ABI

`apps/web/src/editor/preview.ts` compiles the generated GLSL with WebGL2 and renders a sphere, plane, or box. The plane uses linear UVs (`0..1` across the quad) so tiling and texture examples are not distorted by sphere wrapping; the box uses six quads with flat per-face normals and a full UV tile per face. The host side of the contract:

- Vertex stage outputs: `vUv` (`vec2`), `vWorldNormal` (`vec3`), `vWorldPosition` (`vec3`).
- Per-frame uniforms: `uCameraPosition`, `uWorldToObject`, `uMainLightDirection`, `uTime`.
- Textures: `TexN`; the editor binds a procedural checker to `sampler2D` and a flat cubemap to `samplerCube`.
- The renderer keeps the last successfully linked program while the graph is invalid, so editing a broken wire does not blank the viewport.

## Errors

`{ code: 'InvalidConnection'|'TypeMismatch'|'MissingRequiredInput'|'MissingOutput'|'InvalidGraph'|'CycleDetected', message, nodeId?, portId? }`. UI highlights node/port by id.

## Undo/redo & persistence

- History: stack of serialized graphs (cap 100), push on commit ops (add/delete/move-end/value/connect/disconnect); move drag pushes once on pointer-up.
- Persistence: `localStorage key hlsl-editor:graph:v1`; Export downloads `graph.json`; Import validates version + migrates. Editor settings (`hlsl-editor:settings:v1`) store shortcut bindings, the last Sphere/Plane/Box preview mesh, and the Nodes/Split/Code workspace mode; `hlsl-editor:preview-camera:v1` stores yaw, pitch, and zoom distance. The Learn page stores its own bilingual progress in `hlsl-editor:learn:v1`.
- Example links: `LoadInitialGraph` checks `?example=<id>` on startup against `apps/web/src/editor/examples.ts`, applies the example graph without writing storage, then removes the query with `history.replaceState`. A normal startup falls back to the saved graph. Learn practice links open these URLs in a new tab and add `target=hlsl|glsl` from the active track; that target applies to the tab without persisting settings.

## Future seams

- MVP2: texture picking/upload, editable light/environment, compile logs in Problems, fullscreen viewport; the live GLSL preview already exists in `apps/web/src/editor/preview.ts`.
- MVP3: `wgsl/` codegen + WebGPU preview canvas behind feature flag; engine untouched.
- MVP4: functions/structs/matrices — registry + type enum extensions only.
