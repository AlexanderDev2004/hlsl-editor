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
  how shortcuts are displayed (`Ctrl+G` vs `⌘G`). Custom bindings persist in
  browser storage and load on start.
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
