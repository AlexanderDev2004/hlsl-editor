// Deterministic HLSL emitter. Same IR -> byte-identical code.
// No code is emitted for invalid graphs (callers check validate first).

import type { ParamValue } from "@hlsl-editor/graph";
import { floatLit, splatCtor, swizzleRead, vecCtor } from "@hlsl-editor/hlsl";
import type { HlslType } from "@hlsl-editor/shader-types";

import type { GraphIR, IRNode } from "./ir";

const MATH_OP: Record<string, string> = {
  Add: "+",
  Subtract: "-",
  Multiply: "*",
  Divide: "/",
};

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
    return `float4(${expr}, 0.0)`;
  }
  if (from === "float2") {
    return `float4(${expr}, 0.0, 0.0)`;
  }
  return `float4(${expr})`;
}

function numParam(value: ParamValue | undefined, fallback: number): number {
  return typeof value === "number" ? value : fallback;
}

// Texture/sampler naming follows the HLSL "sampler_" + texture-name pairing
// convention so the default sampler binds by name in effect-style setups.
function texName(node: IRNode): string {
  return `Tex${node.variable.slice(1)}`;
}

function samplerName(node: IRNode): string {
  return `sampler_${texName(node)}`;
}

function enumParam(node: IRNode, key: string, fallback: number): number {
  return numParam(node.params[key], fallback);
}

// Normal-map unpack in tangent space: RGB maps from [0,1] to [-1,1] and is
// normalized; alpha passes through untouched. A float4 signature keeps the
// sampled texel in one expression (no duplicate texture fetch).
const UNPACK_NORMAL = [
  "float4 unpackNormal(float4 c)",
  "{",
  "    return float4(normalize(c.rgb * 2.0 - 1.0), c.a);",
  "}",
  "",
].join("\n");

// The sRGB→linear transfer used when a 2D sample's Space is Linear, per the
// sRGB standard (c <= 0.04045 ? c/12.92 : ((c+0.055)/1.055)^2.4). The HLSL
// ternary applies per component when the condition is a vector; alpha is
// preserved.
const SRGB_TO_LINEAR = [
  "float4 srgbToLinear(float4 c)",
  "{",
  "    float3 rgb = c.rgb <= 0.04045 ? c.rgb / 12.92 : pow((c.rgb + 0.055) / 1.055, 2.4);",
  "    return float4(rgb, c.a);",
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
      return vecCtor("float2", [x, y]);
    }
    case "Float3": {
      const x = floatLit(numParam(node.params["x"], 0));
      const y = floatLit(numParam(node.params["y"], 0));
      const z = floatLit(numParam(node.params["z"], 0));
      return vecCtor("float3", [x, y, z]);
    }
    case "Float4": {
      const x = floatLit(numParam(node.params["x"], 0));
      const y = floatLit(numParam(node.params["y"], 0));
      const z = floatLit(numParam(node.params["z"], 0));
      const w = floatLit(numParam(node.params["w"], 0));
      return vecCtor("float4", [x, y, z, w]);
    }
    case "UV":
      return "_Uv";
    case "Time":
      return "_Time";
    case "WorldPosition":
      return "_WorldPosition";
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
      // Validation guarantees equal component counts, so no splat is
      // applied: dot(a, b) maps 1:1 onto the HLSL intrinsic.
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
      return `frac(${portRef(ir, src.fromNodeId, src.fromPort)})`;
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
          ? "float4(0.0, 0.0, 0.0, 0.0)"
          : toVec4(portRef(ir, input.fromNodeId, input.fromPort), input.fromType);
      });
      return `${customFunctionName(node)}(${args.join(", ")})`;
    }
    case "SampleTexture2D": {
      const uv = node.inputs["UV"];
      const uvExpr = uv === undefined ? "_Uv" : portRef(ir, uv.fromNodeId, uv.fromPort);
      const sample = `${texName(node)}.Sample(${samplerName(node)}, ${uvExpr})`;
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
      return `${texName(node)}.Sample(${samplerName(node)}, normalize(${portRef(ir, dir.fromNodeId, dir.fromPort)}))`;
    }
    case "NormalVector": {
      // Object-space transforms the interpolated world-space normal through
      // the inverse world matrix (standard float4x4 matrix, float3x3 slice).
      return enumParam(node, "Space", 1) === 0
        ? `normalize(mul((float3x3) _WorldToObject, _WorldNormal))`
        : `normalize(_WorldNormal)`;
    }
    case "MainLightDirection":
      return `normalize(_MainLightDirection)`;
    case "Camera":
      // Transparent: never emitted here; portRef resolves uniforms per port.
      throw new Error(`Camera emits no expression (${node.id})`);
    case "Split": {
      // Split itself emits nothing; consumers read components off its var.
      // Its variable holds the full input vector copy for downstream swizzles.
      const src = node.inputs["in"];
      if (src === undefined) {
        throw new Error(`Missing input for ${node.id}`);
      }
      return portRef(ir, src.fromNodeId, src.fromPort);
    }
    case "Preview": {
      // Preview materializes its input into a named intermediate so the
      // value stays inspectable in GPU debuggers (RenderDoc, PIX, NSight).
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
        // Combine inputs are scalar floats; if a vector arrives (via splat
        // edge it is already float) — but guard: extract .x when needed.
        parts.push(inp.fromType === "float" ? v : swizzleRead(v, 0));
      }
      return vecCtor(node.outType, parts);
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

// Reference another node's variable from a downstream port, applying the
// Split swizzle when reading through a Split output port.
export function portRef(ir: GraphIR, fromNodeId: string, fromPort: string): string {
  const vars = new Map(ir.nodes.map((n) => [n.id, n.variable] as const));
  const node = ir.nodes.find((n) => n.id === fromNodeId);
  if (node === undefined) {
    throw new Error(`Unknown IR node: ${fromNodeId}`);
  }
  const base = vars.get(fromNodeId) as string;
  if (node.op === "Split") {
    const idx = ["x", "y", "z", "w"].indexOf(fromPort);
    if (idx < 0) {
      throw new Error(`Invalid Split port: ${fromPort}`);
    }
    // The Split variable already aliases the input vector.
    return swizzleRead(base, idx as 0 | 1 | 2 | 3);
  }
  if (node.op === "Camera") {
    // Camera is transparent: each output port resolves straight to a stage
    // value. Position stays raw; Direction is the per-fragment view vector.
    if (fromPort === "Position") {
      return "_CameraPosition";
    }
    if (fromPort === "Direction") {
      return "normalize(_CameraPosition - _WorldPosition)";
    }
    throw new Error(`Invalid Camera port: ${fromPort}`);
  }
  // Sample nodes expose RGBA plus per-component swizzle reads.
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
    // Reroutes are transparent: resolve straight through to the upstream
    // expression so the emitted code matches a direct wire.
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
    return splatCtor(to, varExpr);
  }
  throw new Error(`Cannot convert ${from} to ${to}`);
}

export function emitHLSL(ir: GraphIR): string {
  const lines: Array<string> = [];
  const decls: Array<string> = [];
  let needsUvParam = false;
  let needsWorldNormalParam = false;
  let needsWorldPositionParam = false;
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
      // Transparent: no variable, consumers reference the upstream directly.
      continue;
    }
    if (node.op === "Camera") {
      // Transparent: consumers reference the camera values per port.
      needsCameraPosition = true;
      needsWorldPositionParam = true;
      continue;
    }
    if (node.op === "SampleTexture2D") {
      decls.push(`Texture2D ${texName(node)};`, `SamplerState ${samplerName(node)};`);
      if (node.inputs["UV"] === undefined) {
        needsUvParam = true;
      }
      if (enumParam(node, "Type", 0) === 1) {
        needsNormalHelper = true;
      }
      if (enumParam(node, "Space", 0) === 1) {
        needsSrgbHelper = true;
      }
    } else if (node.op === "SampleCubemap") {
      decls.push(`TextureCube ${texName(node)};`, `SamplerState ${samplerName(node)};`);
    } else if (node.op === "NormalVector") {
      needsWorldNormalParam = true;
      if (enumParam(node, "Space", 1) === 0) {
        needsObjectTransform = true;
      }
    } else if (node.op === "WorldPosition") {
      needsWorldPositionParam = true;
    } else if (node.op === "UV") {
      needsUvParam = true;
    } else if (node.op === "Time") {
      needsTime = true;
    } else if (node.op === "MainLightDirection") {
      needsLightUniform = true;
    }
    if (node.op === "Custom") {
      const code = node.params["hlsl"];
      if (typeof code !== "string" || code.trim() === "") {
        throw new Error(`Custom node ${node.id} has no HLSL code.`);
      }
      customHelpers.push(
        `float ${customFunctionName(node)}(float4 in0, float4 in1, float4 in2, float4 in3)\n{\n${indentBlock(code, "    ")}\n}`,
      );
    }
    lines.push(`${node.outType} ${node.variable} = ${exprFor(ir, node)};`);
  }
  if (needsCameraPosition) {
    decls.push("float3 _CameraPosition;");
  }
  if (needsObjectTransform) {
    decls.push("float4x4 _WorldToObject;");
  }
  if (needsLightUniform) {
    decls.push("float3 _MainLightDirection;");
  }
  if (needsTime) {
    decls.push("float _Time;");
  }
  // External bindings first, then helper functions, then the entry point.
  const preamble: Array<string> = [];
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
  const out = ir.nodes.find((n) => n.id === ir.outputNodeId);
  if (out === undefined) {
    throw new Error("IR has no output node");
  }
  lines.push(`float4 ${ir.outputVar} = ${exprFor(ir, out)};`);
  lines.push(`return ${ir.outputVar};`);
  // A pixel shader needs an entry point whose return carries the SV_Target
  // semantic (the render target output). Stage inputs become entry-point
  // parameters with the semantics a host vertex shader writes: UV,
  // interpolated world normal, and interpolated world position. `main` is the
  // default entry-point name for fxc and dxc, so the file compiles without
  // extra flags.
  const params: Array<string> = [];
  if (needsUvParam) {
    params.push("float2 _Uv : TEXCOORD0");
  }
  if (needsWorldNormalParam) {
    params.push("float3 _WorldNormal : NORMAL");
  }
  if (needsWorldPositionParam) {
    params.push("float3 _WorldPosition : TEXCOORD1");
  }
  const signature =
    params.length === 0
      ? "float4 main() : SV_Target"
      : `float4 main(${params.join(", ")}) : SV_Target`;
  const body = lines.map((line) => `    ${line}`);
  return [...preamble, signature, "{", ...body, "}", ""].join("\n");
}
