# Agent Development Notes

HLSL/GLSL graph editor (MVP 1) with an Unreal Engine Material Editor-style
shell: title bar, toolbar, left Viewport/Details dock, center graph, bottom
Stats/HLSL/GLSL/Problems/Log tabs, and right-hand expression palette.

Pure domain lives in workspace packages
(`@hlsl-editor/*`) with zero UI-framework imports; `src/editor/*` is the only
UI layer.

## Effect UI

The app uses Effect UI from a pinned pkg.pr.new snapshot:

- `effect@4.1.6`
- `@effect/ui@https://pkg.pr.new/Effect-TS/ui/@effect/ui@9a74c82`
- `@effect/ui-kit` is not used.

`src/editor/app.ts` defines the mounted `Html.component`; `src/entry.ts` mounts
it with `BrowserHost.mount` and `Layer.launch`. The existing view was written
against a builder-style `h.div([attrs], [children])` builder, so
`src/editor/legacy-html.ts` translates those calls, attributes and events to
Effect UI builders. Keep new UI code in that adapter style until the view is
ported directly.

## Live WebGL preview

`src/editor/preview.ts` owns the WebGL2 renderer. `App.update` calls
`syncPreview(generate(graph, 'glsl'), model.previewMesh)`; an invalid graph
passes `null`, which keeps the last successfully linked program. The renderer
owns sphere, plane, and box meshes; the plane uses linear UVs and a front-on
default camera so 2D tiling is not distorted, and the box uses six quads with
flat per-face normals and a three-quarter default view. `enablePreview()` is
called only in `entry.ts`, so happy-dom tests render the canvas without creating
a GL context. The viewport canvas is `#preview-canvas`; `#preview-error` shows
compile/link messages.

The preview ABI is `vUv`, `vWorldNormal`, `vWorldPosition` from the vertex
stage; `uCameraPosition`, `uWorldToObject`, `uMainLightDirection`, and `uTime`
per frame; `TexN` samplers, bound to a procedural checker for 2D textures and a
flat cubemap for cube textures. The viewport always renders GLSL, even when the
code panel target is HLSL.

## Gotchas

- `$.run()` returns a new step. `App.update` must return that step, not the
  bare model, or commands returned by `update` never run.
- Document keyboard payloads use `event.ctrl`, `event.meta`, `event.alt`,
  `event.shift`, not DOM `ctrlKey` fields.
- Shortcut bindings are case-insensitive: compare them with `bindingsEqual`.
- `Schema` takes tuples (`Schema.Union([...])`) and positional records
  (`Schema.Record(k, v)`); error catching is `Effect.catch` (not `catchAll`).
- Model absence uses `Schema.Option`; `h.empty` is a value, not a function.
- App code uses `modifyFields` (nested for sub-records), never spread in
  updaters.

## Tests

- `src/story.test.ts` runs pure update stories through `src/editor/story-harness.ts`.
- `src/scene.test.ts` drives the real App through `src/scene-harness.ts` and
  Effect UI `HtmlScene`. Pointer-drag and context-menu flows that `HtmlScene`
  does not expose are verified in a browser.

## Project Notes

- Layout: the UE shell lives in `src/editor/view.ts`; `src/unreal.css` carries
  the scoped Unreal palette and density. Palette clicks add the chosen node at
  the viewport center; bottom tabs switch code targets or show stats/problems/logs.
- Edges: hover a wire to highlight it and the two nodes it connects; click a
  wire to select it and press `Delete` to remove it. Removing a wire keeps its
  nodes, so the same ports can be connected again.
- Editing: numeric values in the Inspector; invalid connections rejected
  with human-readable errors (`Type mismatch: Expected ..., Received ...`).
- Panels: Shader Code (HLSL/GLSL tabs, copy button for the selected target,
  clear error state), Problems list (click an id to select the node), status
  bar.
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
- Workspace modes: `editorMode` is `nodes`, `split`, or `code`. Split places a
  Custom code panel beside the graph; Code hides the graph and palette and gives
  the panel the center. The panel edits the selected Custom node's active
  HLSL/GLSL param through `OnInput`, so code and node params stay in sync.
- Learning hub: `apps/web/public/learn.html`, `learn.css`, `learn.js`, and
  `learn-data.js` form a static bilingual study page. The title bar's Learn
  button runs the `OpenLearn` Command and opens the page in a new tab. Its
  Socratic drill stores language, track, skill levels, queue, and review state
  in `localStorage` key `hlsl-editor:learn:v1`; it is independent of editor
  state.
- Learn practice links: each skill maps to an example id in
  `learn-data.js` (`custom-tiling-grid`, `tiling-grid`, or `lit-material`).
  The link opens `/?example=<id>` in a new tab. `LoadInitialGraph` resolves the
  id through `src/editor/examples.ts`, applies it without writing storage, and
  removes the query with `history.replaceState`, so a reload uses the saved
  graph. Only Save persists the example. Learn also passes `target=hlsl` or
  `target=glsl` from the active track; the load applies that target for the tab
  without changing saved settings.
- Example graphs: `examples/*.json` are imported as text by
  `src/editor/examples.ts`; keep the Learn ids and the `EXAMPLES` keys in sync.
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
- Log panel: a session console under the canvas. Every connection attempt
  (success or rejected with its reason), node add/delete, param edit,
  save/load/import, copy, and Play run is logged with a level — error,
  warning, success, info, system — newest first, capped at 200 entries.
  The header shows error/warning counts; Clear empties it and the toolbar
  Log button (or the panel's ✕) toggles it. Logs are session-only: they are
  not saved, exported, or undoable.
- Tests: type system, graph, validation, HLSL + GLSL generation (incl.
  determinism, entry points, texture/scene bindings, and unused-node
  exclusion), numeric evaluation, and Effect UI story/scene tests.
- Tiling: `Frac`, `Length`, and `Step` reproduce the renderBucket lesson.
  Import `examples/tiling-grid.json` for the 5x5 circle grid, then edit the
  grid-size Float2 or radius Float in the Inspector.
- Custom code: `Custom` has four optional float4 inputs (`in0..in3`), a float
  output, and `hlsl`/`glsl` string params edited in Details. Emitters inline a
  `customNode_N` helper; missing code for the active target is a node-scoped
  error. `examples/custom-tiling-grid.json` uses the default tiling code.
  Params can be numbers, number arrays, or strings; imports cap strings at
  20000 characters.
