// Deterministic GLSL ES 3.00 emitter (WebGL2 / OpenGL ES 3.0 target).
// Same IR as the HLSL emitter, so both languages share validation and graph
// semantics. Same IR -> byte-identical code.

import type { ParamValue } from "@hlsl-editor/graph";
import { floatLit, glslType, splatCtor, swizzleRead, vecCtor } from "@hlsl-editor/glsl";
import type { HlslType } from "@hlsl-editor/shader-types";

import type { GraphIR, IRNode } from "./ir";

const MATH_OP: Record<string, string> = {
  Add: "+",
  Subtract: "-",
  Multiply: "*",
  Divide: "/",
};

const CAMERA_POSITION = "uCameraPosition";
const WORLD_TO_OBJECT = "uWorldToObject";
const MAIN_LIGHT_DIRECTION = "uMainLightDirection";
const TIME = "uTime";
const STAGE_UV = "vUv";
const STAGE_WORLD_NORMAL = "vWorldNormal";
const STAGE_WORLD_POSITION = "vWorldPosition";
const CUSTOM_INPUTS = ["in0", "in1", "in2", "in3"] as const;

function customFunctionName(node: IRNode): string {
  return `customNode_${node.variable.replace(/[^A-Za-z0-9]/g, "")}`;
}

function indentBlock(code: string, indent: string): string {
  return code
    .split("\n")
    .map((line) => (line.length === 0 ? "" : `${indent}${line}`))
    .join("\n");
}

// Custom node inputs are float4 so any port can accept float..float4; widen
// scalar/vector sources at the call site.
function toVec4(expr: string, from: HlslType): string {
  if (from === "float4") {
    return expr;
  }
  if (from === "float3") {
    return `vec4(${expr}, 0.0)`;
  }
  if (from === "float2") {
    return `vec4(${expr}, 0.0, 0.0)`;
  }
  return `vec4(${expr})`;
}

function numParam(value: ParamValue | undefined, fallback: number): number {
  return typeof value === "number" ? value : fallback;
}

function enumParam(node: IRNode, key: string, fallback: number): number {
  return numParam(node.params[key], fallback);
}

// IR names are language-neutral. GLSL output uses its own `vN` locals;
// textures keep the HLSL-facing name (`TexN`) so hosts can bind the same
// texture slot in both targets.
function variableOf(node: IRNode): string {
  return `v${node.variable.slice(1)}`;
}

function texName(node: IRNode): string {
  return `Tex${node.variable.slice(1)}`;
}

// Normal-map unpack in tangent space: RGB maps from [0,1] to [-1,1] and is
// normalized; alpha passes through untouched.
const UNPACK_NORMAL = [
  "vec4 unpackNormal(vec4 c)",
  "{",
  "    return vec4(normalize(c.rgb * 2.0 - 1.0), c.a);",
  "}",
  "",
].join("\n");

// The sRGB→linear transfer per the sRGB standard
// (c <= 0.04045 ? c/12.92 : ((c+0.055)/1.055)^2.4). GLSL has no vector
// ternary, so `mix` selects per component; alpha is preserved.
const SRGB_TO_LINEAR = [
  "vec4 srgbToLinear(vec4 c)",
  "{",
  "    vec3 low = c.rgb / 12.92;",
  "    vec3 high = pow((c.rgb + 0.055) / 1.055, vec3(2.4));",
  "    vec3 rgb = mix(low, high, 1.0 - step(c.rgb, vec3(0.04045)));",
  "    return vec4(rgb, c.a);",
  "}",
  "",
].join("\n");

function exprFor(ir: GraphIR, node: IRNode): string {
  switch (node.op) {
    case "Float":
      return floatLit(numParam(node.params["value"], 0));
    case "Float2": {
      const x = floatLit(numParam(node.params["x"], 0));
      const y = floatLit(numParam(node.params["y"], 0));
      return vecCtor("vec2", [x, y]);
    }
    case "Float3": {
      const x = floatLit(numParam(node.params["x"], 0));
      const y = floatLit(numParam(node.params["y"], 0));
      const z = floatLit(numParam(node.params["z"], 0));
      return vecCtor("vec3", [x, y, z]);
    }
    case "Float4": {
      const x = floatLit(numParam(node.params["x"], 0));
      const y = floatLit(numParam(node.params["y"], 0));
      const z = floatLit(numParam(node.params["z"], 0));
      const w = floatLit(numParam(node.params["w"], 0));
      return vecCtor("vec4", [x, y, z, w]);
    }
    case "UV":
      return STAGE_UV;
    case "Time":
      return TIME;
    case "WorldPosition":
      return STAGE_WORLD_POSITION;
    case "Add":
    case "Subtract":
    case "Multiply":
    case "Divide": {
      const a = node.inputs["a"];
      const b = node.inputs["b"];
      if (a === undefined || b === undefined) {
        throw new Error(`Missing inputs for ${node.id}`);
      }
      const aExpr = withSplat(portRef(ir, a.fromNodeId, a.fromPort), a.fromType, node.outType);
      const bExpr = withSplat(portRef(ir, b.fromNodeId, b.fromPort), b.fromType, node.outType);
      return `${aExpr} ${MATH_OP[node.op] as string} ${bExpr}`;
    }
    case "DotProduct": {
      const a = node.inputs["a"];
      const b = node.inputs["b"];
      if (a === undefined || b === undefined) {
        throw new Error(`Missing inputs for ${node.id}`);
      }
      return `dot(${portRef(ir, a.fromNodeId, a.fromPort)}, ${portRef(ir, b.fromNodeId, b.fromPort)})`;
    }
    case "Frac": {
      const src = node.inputs["in"];
      if (src === undefined) {
        throw new Error(`Missing input for ${node.id}`);
      }
      return `fract(${portRef(ir, src.fromNodeId, src.fromPort)})`;
    }
    case "Length": {
      const src = node.inputs["in"];
      if (src === undefined) {
        throw new Error(`Missing input for ${node.id}`);
      }
      return `length(${portRef(ir, src.fromNodeId, src.fromPort)})`;
    }
    case "Step": {
      const edge = node.inputs["edge"];
      const x = node.inputs["x"];
      if (edge === undefined || x === undefined) {
        throw new Error(`Missing inputs for ${node.id}`);
      }
      return `step(${portRef(ir, edge.fromNodeId, edge.fromPort)}, ${portRef(ir, x.fromNodeId, x.fromPort)})`;
    }
    case "Custom": {
      const args = CUSTOM_INPUTS.map((name) => {
        const input = node.inputs[name];
        return input === undefined
          ? "vec4(0.0)"
          : toVec4(portRef(ir, input.fromNodeId, input.fromPort), input.fromType);
      });
      return `${customFunctionName(node)}(${args.join(", ")})`;
    }
    case "SampleTexture2D": {
      const uv = node.inputs["UV"];
      const uvExpr = uv === undefined ? STAGE_UV : portRef(ir, uv.fromNodeId, uv.fromPort);
      const sample = `texture(${texName(node)}, ${uvExpr})`;
      let value = sample;
      if (enumParam(node, "Type", 0) === 1) {
        value = `unpackNormal(${value})`;
      }
      if (enumParam(node, "Space", 0) === 1) {
        value = `srgbToLinear(${value})`;
      }
      return value;
    }
    case "SampleCubemap": {
      const dir = node.inputs["Dir"];
      if (dir === undefined) {
        throw new Error(`Missing input for ${node.id}`);
      }
      return `texture(${texName(node)}, normalize(${portRef(ir, dir.fromNodeId, dir.fromPort)}))`;
    }
    case "NormalVector":
      // Object-space: the host supplies uWorldToObject in GLSL's column-major
      // convention, so a plain matrix-vector product is the same transform the
      // HLSL emitter expresses with mul(). The normal itself is per-fragment,
      // interpolated from the vertex stage.
      return enumParam(node, "Space", 1) === 0
        ? `normalize(mat3(${WORLD_TO_OBJECT}) * ${STAGE_WORLD_NORMAL})`
        : `normalize(${STAGE_WORLD_NORMAL})`;
    case "MainLightDirection":
      return `normalize(${MAIN_LIGHT_DIRECTION})`;
    case "Camera":
      throw new Error(`Camera emits no expression (${node.id})`);
    case "Split": {
      const src = node.inputs["in"];
      if (src === undefined) {
        throw new Error(`Missing input for ${node.id}`);
      }
      return portRef(ir, src.fromNodeId, src.fromPort);
    }
    case "Preview": {
      const src = node.inputs["in"];
      if (src === undefined) {
        throw new Error(`Missing input for ${node.id}`);
      }
      return portRef(ir, src.fromNodeId, src.fromPort);
    }
    case "Combine": {
      const parts: Array<string> = [];
      for (const name of ["x", "y", "z", "w"] as const) {
        const inp = node.inputs[name];
        if (inp === undefined) {
          continue;
        }
        const v = portRef(ir, inp.fromNodeId, inp.fromPort);
        parts.push(inp.fromType === "float" ? v : swizzleRead(v, 0));
      }
      return vecCtor(glslType(node.outType), parts);
    }
    case "Reroute":
    case "NamedRerouteDeclaration":
    case "NamedRerouteUsage": {
      const src = node.inputs["in"];
      if (src === undefined) {
        throw new Error(`Missing input for ${node.id}`);
      }
      return portRef(ir, src.fromNodeId, src.fromPort);
    }
    case "FragmentOutput": {
      const src = node.inputs["color"];
      if (src === undefined) {
        throw new Error(`Missing color input for ${node.id}`);
      }
      return withSplat(portRef(ir, src.fromNodeId, src.fromPort), src.fromType, "float4");
    }
  }
}

export function portRef(ir: GraphIR, fromNodeId: string, fromPort: string): string {
  const node = ir.nodes.find((n) => n.id === fromNodeId);
  if (node === undefined) {
    throw new Error(`Unknown IR node: ${fromNodeId}`);
  }
  const base = variableOf(node);
  if (node.op === "Split") {
    const idx = ["x", "y", "z", "w"].indexOf(fromPort);
    if (idx < 0) {
      throw new Error(`Invalid Split port: ${fromPort}`);
    }
    return swizzleRead(base, idx as 0 | 1 | 2 | 3);
  }
  if (node.op === "Camera") {
    if (fromPort === "Position") {
      return CAMERA_POSITION;
    }
    if (fromPort === "Direction") {
      // View direction, not the camera's forward axis: this is what fresnel
      // and rim-light graphs need.
      return `normalize(${CAMERA_POSITION} - ${STAGE_WORLD_POSITION})`;
    }
    throw new Error(`Invalid Camera port: ${fromPort}`);
  }
  if (node.op === "SampleTexture2D" || node.op === "SampleCubemap") {
    const idx = ["RGBA", "R", "G", "B", "A"].indexOf(fromPort);
    if (idx > 0) {
      return swizzleRead(base, (idx - 1) as 0 | 1 | 2 | 3);
    }
  }
  if (
    node.op === "Reroute" ||
    node.op === "NamedRerouteDeclaration" ||
    node.op === "NamedRerouteUsage"
  ) {
    const src = node.inputs["in"];
    if (src === undefined) {
      throw new Error(`Missing input for ${fromNodeId}`);
    }
    return portRef(ir, src.fromNodeId, src.fromPort);
  }
  return base;
}

function withSplat(varExpr: string, from: HlslType, to: HlslType): string {
  if (from === to) {
    return varExpr;
  }
  if (from === "float") {
    return splatCtor(glslType(to), varExpr);
  }
  throw new Error(`Cannot convert ${from} to ${to}`);
}

export function emitGLSL(ir: GraphIR): string {
  const lines: Array<string> = [];
  const decls: Array<string> = [];
  let needsUv = false;
  let needsWorldNormal = false;
  let needsWorldPosition = false;
  let needsObjectTransform = false;
  let needsLightUniform = false;
  let needsCameraPosition = false;
  let needsTime = false;
  let needsSrgbHelper = false;
  let needsNormalHelper = false;
  const customHelpers: Array<string> = [];
  for (const node of ir.nodes) {
    if (node.op === "FragmentOutput") {
      continue;
    }
    if (
      node.op === "Reroute" ||
      node.op === "NamedRerouteDeclaration" ||
      node.op === "NamedRerouteUsage"
    ) {
      continue;
    }
    if (node.op === "Camera") {
      needsCameraPosition = true;
      needsWorldPosition = true;
      continue;
    }
    if (node.op === "SampleTexture2D") {
      decls.push(`uniform sampler2D ${texName(node)};`);
      if (node.inputs["UV"] === undefined) {
        needsUv = true;
      }
      if (enumParam(node, "Type", 0) === 1) {
        needsNormalHelper = true;
      }
      if (enumParam(node, "Space", 0) === 1) {
        needsSrgbHelper = true;
      }
    } else if (node.op === "SampleCubemap") {
      decls.push(`uniform samplerCube ${texName(node)};`);
    } else if (node.op === "NormalVector") {
      needsWorldNormal = true;
      if (enumParam(node, "Space", 1) === 0) {
        needsObjectTransform = true;
      }
    } else if (node.op === "WorldPosition") {
      needsWorldPosition = true;
    } else if (node.op === "UV") {
      needsUv = true;
    } else if (node.op === "Time") {
      needsTime = true;
    } else if (node.op === "MainLightDirection") {
      needsLightUniform = true;
    }
    if (node.op === "Custom") {
      const code = node.params["glsl"];
      if (typeof code !== "string" || code.trim() === "") {
        throw new Error(`Custom node ${node.id} has no GLSL code.`);
      }
      customHelpers.push(
        `float ${customFunctionName(node)}(vec4 in0, vec4 in1, vec4 in2, vec4 in3)\n{\n${indentBlock(code, "    ")}\n}`,
      );
    }
    lines.push(`${glslType(node.outType)} ${variableOf(node)} = ${exprFor(ir, node)};`);
  }
  if (needsUv) {
    decls.push(`in vec2 ${STAGE_UV};`);
  }
  if (needsWorldNormal) {
    decls.push(`in vec3 ${STAGE_WORLD_NORMAL};`);
  }
  if (needsWorldPosition) {
    decls.push(`in vec3 ${STAGE_WORLD_POSITION};`);
  }
  if (needsCameraPosition) {
    decls.push(`uniform vec3 ${CAMERA_POSITION};`);
  }
  if (needsObjectTransform) {
    decls.push(`uniform mat4 ${WORLD_TO_OBJECT};`);
  }
  if (needsLightUniform) {
    decls.push(`uniform vec3 ${MAIN_LIGHT_DIRECTION};`);
  }
  if (needsTime) {
    decls.push(`uniform float ${TIME};`);
  }
  const out = ir.nodes.find((n) => n.id === ir.outputNodeId);
  if (out === undefined) {
    throw new Error("IR has no output node");
  }
  lines.push(`fragColor = ${exprFor(ir, out)};`);
  const body = lines.map((line) => `    ${line}`);
  const preamble: Array<string> = ["#version 300 es", "", "precision highp float;", ""];
  if (decls.length > 0) {
    preamble.push(...decls, "");
  }
  if (needsSrgbHelper) {
    preamble.push(SRGB_TO_LINEAR);
  }
  if (needsNormalHelper) {
    preamble.push(UNPACK_NORMAL);
  }
  if (customHelpers.length > 0) {
    preamble.push(...customHelpers, "");
  }
  preamble.push("out vec4 fragColor;", "");
  return [...preamble, "void main()", "{", ...body, "}", ""].join("\n");
}
