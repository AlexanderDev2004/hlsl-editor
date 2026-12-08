// GLSL ES 3.00 string helpers. The graph type system keeps HLSL names
// (float2..float4); this package maps them to GLSL and emits GLSL syntax.

import type { HlslType } from "@hlsl-editor/shader-types";

export type GlslType = "float" | "vec2" | "vec3" | "vec4";

export const HLSL_TO_GLSL: Record<HlslType, GlslType> = {
  float: "float",
  float2: "vec2",
  float3: "vec3",
  float4: "vec4",
};

export function glslType(type: HlslType): GlslType {
  return HLSL_TO_GLSL[type];
}

export function floatLit(value: number): string {
  if (!Number.isFinite(value)) {
    throw new Error(`Non-finite float literal: ${value}`);
  }
  const text = value.toString();
  return text.includes(".") || text.includes("e") || text.includes("E") ? text : `${text}.0`;
}

export function splatCtor(type: GlslType, scalarExpr: string): string {
  const count = type === "float" ? 1 : Number(type.slice("vec".length));
  if (type === "float") {
    return scalarExpr;
  }
  return `${type}(${Array.from({ length: count }, () => scalarExpr).join(", ")})`;
}

export function vecCtor(type: GlslType, components: Array<string>): string {
  if (type === "float") {
    if (components.length !== 1) {
      throw new Error(`float needs 1 component, got ${components.length}`);
    }
    return components[0] as string;
  }
  return `${type}(${components.join(", ")})`;
}

const SWIZZLE = ["x", "y", "z", "w"] as const;

export function swizzleRead(varName: string, index: 0 | 1 | 2 | 3): string {
  return `${varName}.${SWIZZLE[index]}`;
}
