# HLSL = GLSL Editor

A visual HLSL/GLSL shader graph editor built with [Effect UI](https://ui.effect.website) and [Effect](https://effect.website).

## Getting Started

```bash
pnpm install
pnpm dev
```

## Architecture

- `src/editor/` holds the Model, Messages, pure update, view and Effect UI App.
- `src/editor/legacy-html.ts` adapts the existing builder-style view to Effect UI builders.
- `src/scene-harness.ts` runs view tests through Effect UI's `HtmlScene`.

## Learn More

- [Effect UI](https://ui.effect.website)
- [Effect Documentation](https://effect.website)
