import { addEdge, addNode, createGraph } from "@hlsl-editor/graph";
import { createNodeOfType } from "@hlsl-editor/shader-nodes";
import { describe, expect, test } from "vitest";

import { generate } from "./index";

function floatNode(id: string, value: number) {
  return createNodeOfType("Float", id, { x: 0, y: 0 }, { value });
}

function outputNode(id: string) {
  return createNodeOfType("FragmentOutput", id, { x: 400, y: 0 }, {});
}

function edge(id: string, from: string, fromPort: string, to: string, toPort: string) {
  return {
    id,
    source: { nodeId: from, port: fromPort },
    target: { nodeId: to, port: toPort },
  };
}

function glsl(g: ReturnType<typeof createGraph>): string {
  const res = generate(g, "glsl");
  expect(res.ok).toBe(true);
  if (!res.ok) {
    throw new Error(res.errors.map((e) => e.message).join("\n"));
  }
  return res.code;
}

describe("glsl generation", () => {
  test("simple Float graph emits a WebGL2 fragment shader", () => {
    let g = createGraph();
    g = addNode(g, floatNode("a", 2));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "a", "out", "out", "color"));
    const code = glsl(g);
    expect(code.startsWith("#version 300 es\n")).toBe(true);
    expect(code).toContain("precision highp float;");
    expect(code).toContain("out vec4 fragColor;");
    expect(code).toContain("void main()");
    expect(code).toContain("float v0 = 2.0;");
    expect(code).toContain("fragColor = vec4(v0, v0, v0, v0);");
    expect(code).not.toContain("SV_Target");
    expect(code).not.toContain("float4");
  });

  test("arithmetic composes with GLSL scalar and vector types", () => {
    let g = createGraph();
    g = addNode(g, floatNode("a", 2));
    g = addNode(g, floatNode("b", 5));
    g = addNode(g, createNodeOfType("Multiply", "mul", { x: 100, y: 0 }, {}));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "a", "out", "mul", "a"));
    g = addEdge(g, edge("e2", "b", "out", "mul", "b"));
    g = addEdge(g, edge("e3", "mul", "out", "out", "color"));
    const code = glsl(g);
    expect(code).toContain("float v2 = v0 * v1;");
    expect(code).toContain("fragColor = vec4(v2, v2, v2, v2);");
  });

  test("constructors and Split swizzles use GLSL syntax", () => {
    let g = createGraph();
    g = addNode(g, createNodeOfType("Float2", "v", { x: 0, y: 0 }, { x: 1, y: 2 }));
    g = addNode(g, createNodeOfType("Split", "split", { x: 0, y: 0 }, {}));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "v", "out", "split", "in"));
    g = addEdge(g, edge("e2", "split", "x", "out", "color"));
    const code = glsl(g);
    expect(code).toContain("vec2 v0 = vec2(1.0, 2.0);");
    expect(code).toContain("vec2 v1 = v0;");
    expect(code).toContain("fragColor = vec4(v1.x, v1.x, v1.x, v1.x);");
  });

  test("dot product emits the GLSL intrinsic", () => {
    let g = createGraph();
    g = addNode(g, createNodeOfType("Float3", "a", { x: 0, y: 0 }, { x: 1, y: 2, z: 3 }));
    g = addNode(g, createNodeOfType("Float3", "b", { x: 0, y: 0 }, { x: 4, y: 5, z: 6 }));
    g = addNode(g, createNodeOfType("DotProduct", "dot", { x: 0, y: 0 }, {}));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "a", "out", "dot", "a"));
    g = addEdge(g, edge("e2", "b", "out", "dot", "b"));
    g = addEdge(g, edge("e3", "dot", "out", "out", "color"));
    const code = glsl(g);
    expect(code).toContain("float v2 = dot(v0, v1);");
    expect(code).toContain("fragColor = vec4(v2, v2, v2, v2);");
  });

  function sampleGraph(params: Record<string, number | Array<number>>) {
    let g = createGraph();
    g = addNode(g, createNodeOfType("Float2", "uv", { x: 0, y: 0 }, { x: 0.5, y: 0.5 }));
    g = addNode(g, createNodeOfType("SampleTexture2D", "s", { x: 0, y: 0 }, params));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "uv", "out", "s", "UV"));
    g = addEdge(g, edge("e2", "s", "RGBA", "out", "color"));
    return g;
  }

  test("texture sampling uses sampler2D and texture()", () => {
    const code = glsl(sampleGraph({ Type: 0, Space: 0 }));
    expect(code).toContain("uniform sampler2D Tex1;");
    expect(code).toContain("vec4 v1 = texture(Tex1, v0);");
    expect(code).toContain("fragColor = v1;");
    expect(code).not.toContain("SamplerState");
    expect(code).not.toContain("srgbToLinear");
  });

  test("normal maps unpack in tangent space", () => {
    const code = glsl(sampleGraph({ Type: 1, Space: 0 }));
    expect(code).toContain("vec4 unpackNormal(vec4 c)");
    expect(code).toContain("vec4 v1 = unpackNormal(texture(Tex1, v0));");
  });

  test("linear space emits the sRGB transfer helper once", () => {
    const code = glsl(sampleGraph({ Type: 0, Space: 1 }));
    expect(code).toContain("vec4 srgbToLinear(vec4 c)");
    expect(code.match(/srgbToLinear\(/g)?.length).toBe(2);
    expect(code).toContain("vec4 v1 = srgbToLinear(texture(Tex1, v0));");
  });

  test("normal and linear compose without losing alpha", () => {
    const code = glsl(sampleGraph({ Type: 1, Space: 1 }));
    expect(code).toContain("vec4 v1 = srgbToLinear(unpackNormal(texture(Tex1, v0)));");
    expect(code).toContain("return vec4(rgb, c.a);");
  });

  test("component outputs swizzle the sampled vec4", () => {
    let g = createGraph();
    g = addNode(g, createNodeOfType("Float2", "uv", { x: 0, y: 0 }, {}));
    g = addNode(g, createNodeOfType("SampleTexture2D", "s", { x: 0, y: 0 }, {}));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "uv", "out", "s", "UV"));
    g = addEdge(g, edge("e2", "s", "B", "out", "color"));
    const code = glsl(g);
    expect(code).toContain("fragColor = vec4(v1.z, v1.z, v1.z, v1.z);");
  });

  test("cubemap sampling normalizes the direction", () => {
    let g = createGraph();
    g = addNode(g, createNodeOfType("Float3", "dir", { x: 0, y: 0 }, { x: 0, y: 1, z: 0 }));
    g = addNode(g, createNodeOfType("SampleCubemap", "cube", { x: 0, y: 0 }, {}));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "dir", "out", "cube", "Dir"));
    g = addEdge(g, edge("e2", "cube", "RGBA", "out", "color"));
    const code = glsl(g);
    expect(code).toContain("uniform samplerCube Tex1;");
    expect(code).toContain("vec4 v1 = texture(Tex1, normalize(v0));");
  });

  function sceneGraph(
    type: "NormalVector" | "MainLightDirection",
    params: Record<string, number | Array<number>> = {},
  ) {
    let g = createGraph();
    g = addNode(g, createNodeOfType(type, "src", { x: 0, y: 0 }, params));
    g = addNode(g, createNodeOfType("Split", "split", { x: 0, y: 0 }, {}));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "src", "out", "split", "in"));
    g = addEdge(g, edge("e2", "split", "x", "out", "color"));
    return g;
  }

  test("world-space normals read the interpolated GLSL varying", () => {
    const code = glsl(sceneGraph("NormalVector"));
    expect(code).toContain("in vec3 vWorldNormal;");
    expect(code).toContain("vec3 v0 = normalize(vWorldNormal);");
    expect(code).toContain("vec3 v1 = v0;");
    expect(code).toContain("fragColor = vec4(v1.x, v1.x, v1.x, v1.x);");
    expect(code).not.toContain("uWorldToObject");
  });

  test("object-space normals transform through the world-to-object matrix", () => {
    const code = glsl(sceneGraph("NormalVector", { Space: 0 }));
    expect(code).toContain("uniform mat4 uWorldToObject;");
    expect(code).toContain("vec3 v0 = normalize(mat3(uWorldToObject) * vWorldNormal);");
  });

  test("main light direction is a normalized uniform", () => {
    const code = glsl(sceneGraph("MainLightDirection"));
    expect(code).toContain("uniform vec3 uMainLightDirection;");
    expect(code).toContain("vec3 v0 = normalize(uMainLightDirection);");
  });

  test("camera ports resolve to GLSL uniforms without a node variable", () => {
    let g = createGraph();
    g = addNode(g, createNodeOfType("Camera", "cam", { x: 0, y: 0 }, {}));
    g = addNode(g, createNodeOfType("Split", "split", { x: 0, y: 0 }, {}));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "cam", "Position", "split", "in"));
    g = addEdge(g, edge("e2", "split", "x", "out", "color"));
    const code = glsl(g);
    expect(code).toContain("uniform vec3 uCameraPosition;");
    expect(code).toContain("in vec3 vWorldPosition;");
    expect(code).not.toContain("uCameraDirection");
    expect(code).toContain("vec3 v0 = uCameraPosition;");
    expect(code).toContain("fragColor = vec4(v0.x, v0.x, v0.x, v0.x);");
  });

  test("camera direction is the per-fragment view vector", () => {
    let g = createGraph();
    g = addNode(g, createNodeOfType("Camera", "cam", { x: 0, y: 0 }, {}));
    g = addNode(g, createNodeOfType("Split", "split", { x: 0, y: 0 }, {}));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "cam", "Direction", "split", "in"));
    g = addEdge(g, edge("e2", "split", "x", "out", "color"));
    expect(glsl(g)).toContain("vec3 v0 = normalize(uCameraPosition - vWorldPosition);");
  });

  test("UV is a per-fragment varying", () => {
    let g = createGraph();
    g = addNode(g, createNodeOfType("UV", "uv", { x: 0, y: 0 }, {}));
    g = addNode(g, createNodeOfType("Split", "split", { x: 0, y: 0 }, {}));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "uv", "out", "split", "in"));
    g = addEdge(g, edge("e2", "split", "x", "out", "color"));
    const code = glsl(g);
    expect(code).toContain("in vec2 vUv;");
    expect(code).toContain("vec2 v0 = vUv;");
    expect(code).toContain("vec2 v1 = v0;");
    expect(code).toContain("fragColor = vec4(v1.x, v1.x, v1.x, v1.x);");
  });

  test("Time is a host-updated uniform", () => {
    let g = createGraph();
    g = addNode(g, createNodeOfType("Time", "time", { x: 0, y: 0 }, {}));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "time", "out", "out", "color"));
    const code = glsl(g);
    expect(code).toContain("uniform float uTime;");
    expect(code).toContain("float v0 = uTime;");
    expect(code).toContain("fragColor = vec4(v0, v0, v0, v0);");
  });

  test("World Position is a per-fragment varying", () => {
    let g = createGraph();
    g = addNode(g, createNodeOfType("WorldPosition", "pos", { x: 0, y: 0 }, {}));
    g = addNode(g, createNodeOfType("Split", "split", { x: 0, y: 0 }, {}));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "pos", "out", "split", "in"));
    g = addEdge(g, edge("e2", "split", "x", "out", "color"));
    const code = glsl(g);
    expect(code).toContain("in vec3 vWorldPosition;");
    expect(code).toContain("vec3 v0 = vWorldPosition;");
  });

  test("texture sampling defaults to UV0 when UV is unconnected", () => {
    let g = createGraph();
    g = addNode(g, createNodeOfType("SampleTexture2D", "tex", { x: 0, y: 0 }, {}));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "tex", "RGBA", "out", "color"));
    const code = glsl(g);
    expect(code).toContain("in vec2 vUv;");
    expect(code).toContain("uniform sampler2D Tex0;");
    expect(code).toContain("texture(Tex0, vUv)");
  });

  test("lit material composes a normal, a light, and a color", () => {
    let g = createGraph();
    g = addNode(g, createNodeOfType("NormalVector", "n", { x: 0, y: 0 }, {}));
    g = addNode(g, createNodeOfType("MainLightDirection", "l", { x: 0, y: 0 }, {}));
    g = addNode(g, createNodeOfType("DotProduct", "d", { x: 0, y: 0 }, {}));
    g = addNode(
      g,
      createNodeOfType("Float4", "c", { x: 0, y: 0 }, { x: 0.9, y: 0.45, z: 0.2, w: 1 }),
    );
    g = addNode(g, createNodeOfType("Multiply", "m", { x: 0, y: 0 }, {}));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "n", "out", "d", "a"));
    g = addEdge(g, edge("e2", "l", "out", "d", "b"));
    g = addEdge(g, edge("e3", "d", "out", "m", "a"));
    g = addEdge(g, edge("e4", "c", "out", "m", "b"));
    g = addEdge(g, edge("e5", "m", "out", "out", "color"));
    const code = glsl(g);
    expect(code).toContain("in vec3 vWorldNormal;");
    expect(code).toContain("uniform vec3 uMainLightDirection;");
    expect(code).toContain("normalize(vWorldNormal)");
    expect(code).toContain("normalize(uMainLightDirection)");
    expect(code).toMatch(/float v\d+ = dot\(v\d+, v\d+\);/);
    expect(code).toContain("vec4(0.9, 0.45, 0.2, 1.0)");
    expect(code).toContain("fragColor =");
  });

  test("tiling grid composes frac, length, and step", () => {
    let g = createGraph();
    g = addNode(g, createNodeOfType("UV", "uv", { x: 0, y: 0 }, {}));
    g = addNode(g, createNodeOfType("Float2", "grid", { x: 0, y: 0 }, { x: 5, y: 5 }));
    g = addNode(g, createNodeOfType("Multiply", "mul", { x: 0, y: 0 }, {}));
    g = addNode(g, createNodeOfType("Frac", "frac", { x: 0, y: 0 }, {}));
    g = addNode(g, createNodeOfType("Float2", "center", { x: 0, y: 0 }, { x: 0.5, y: 0.5 }));
    g = addNode(g, createNodeOfType("Subtract", "sub", { x: 0, y: 0 }, {}));
    g = addNode(g, createNodeOfType("Length", "len", { x: 0, y: 0 }, {}));
    g = addNode(g, createNodeOfType("Float", "radius", { x: 0, y: 0 }, { value: 0.3 }));
    g = addNode(g, createNodeOfType("Step", "step", { x: 0, y: 0 }, {}));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "uv", "out", "mul", "a"));
    g = addEdge(g, edge("e2", "grid", "out", "mul", "b"));
    g = addEdge(g, edge("e3", "mul", "out", "frac", "in"));
    g = addEdge(g, edge("e4", "center", "out", "sub", "a"));
    g = addEdge(g, edge("e5", "frac", "out", "sub", "b"));
    g = addEdge(g, edge("e6", "sub", "out", "len", "in"));
    g = addEdge(g, edge("e7", "len", "out", "step", "edge"));
    g = addEdge(g, edge("e8", "radius", "out", "step", "x"));
    g = addEdge(g, edge("e9", "step", "out", "out", "color"));
    const code = glsl(g);
    expect(code).toContain("in vec2 vUv;");
    expect(code).toContain("fract(");
    expect(code).toContain("length(");
    expect(code).toContain("step(");
    expect(code).toContain("vec2(5.0, 5.0)");
    expect(code).toContain("vec2(0.5, 0.5)");
    expect(code).toContain("fragColor = vec4(");
  });

  test("reroutes stay transparent to GLSL codegen", () => {
    let direct = createGraph();
    direct = addNode(direct, floatNode("a", 1));
    direct = addNode(direct, outputNode("out"));
    direct = addEdge(direct, edge("e1", "a", "out", "out", "color"));

    let rerouted = createGraph();
    rerouted = addNode(rerouted, floatNode("a", 1));
    rerouted = addNode(rerouted, createNodeOfType("Reroute", "r", { x: 0, y: 0 }, {}));
    rerouted = addNode(rerouted, outputNode("out"));
    rerouted = addEdge(rerouted, edge("e1", "a", "out", "r", "in"));
    rerouted = addEdge(rerouted, edge("e2", "r", "out", "out", "color"));

    expect(glsl(rerouted)).toBe(glsl(direct));
  });

  test("preview materializes a typed copy", () => {
    let g = createGraph();
    g = addNode(g, floatNode("a", 0.25));
    g = addNode(g, createNodeOfType("Preview", "p", { x: 0, y: 0 }, {}));
    g = addNode(g, outputNode("out"));
    g = addEdge(g, edge("e1", "a", "out", "p", "in"));
    g = addEdge(g, edge("e2", "p", "out", "out", "color"));
    const code = glsl(g);
    expect(code).toContain("float v1 = v0;");
    expect(code).toContain("fragColor = vec4(v1, v1, v1, v1);");
  });

  test("GLSL output is deterministic", () => {
    const g = sampleGraph({ Type: 1, Space: 1 });
    expect(glsl(g)).toBe(glsl(g));
  });

  test("invalid graphs generate no GLSL", () => {
    const g = addNode(createGraph(), floatNode("a", 1));
    const res = generate(g, "glsl");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.length).toBeGreaterThan(0);
    }
  });

  test("both targets accept the same graph and emit their own entry point", () => {
    const g = sampleGraph({ Type: 0, Space: 0 });
    const hlsl = generate(g);
    const glslCode = generate(g, "glsl");
    expect(hlsl.ok).toBe(true);
    expect(glslCode.ok).toBe(true);
    if (hlsl.ok && glslCode.ok) {
      expect(hlsl.code).toContain("float4 main() : SV_Target");
      expect(hlsl.code).toContain("Texture2D Tex1;");
      expect(glslCode.code).toContain("void main()");
      expect(glslCode.code).toContain("uniform sampler2D Tex1;");
    }
  });
});
