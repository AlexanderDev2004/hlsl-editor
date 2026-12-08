import { describe, expect, test } from "vitest";

import { floatLit, glslType, splatCtor, swizzleRead, vecCtor } from "./index";

describe("glsl helpers", () => {
  test("HLSL vector types map to GLSL vectors", () => {
    expect(glslType("float")).toBe("float");
    expect(glslType("float2")).toBe("vec2");
    expect(glslType("float3")).toBe("vec3");
    expect(glslType("float4")).toBe("vec4");
  });

  test("float literals always carry a decimal point", () => {
    expect(floatLit(2)).toBe("2.0");
    expect(floatLit(-0.5)).toBe("-0.5");
    expect(floatLit(1e21)).toBe("1e+21");
  });

  test("splat constructors repeat the scalar", () => {
    expect(splatCtor("float", "a")).toBe("a");
    expect(splatCtor("vec2", "a")).toBe("vec2(a, a)");
    expect(splatCtor("vec3", "a")).toBe("vec3(a, a, a)");
    expect(splatCtor("vec4", "a")).toBe("vec4(a, a, a, a)");
  });

  test("vector constructors join components", () => {
    expect(vecCtor("vec2", ["1.0", "2.0"])).toBe("vec2(1.0, 2.0)");
    expect(vecCtor("float", ["1.0"])).toBe("1.0");
    expect(() => vecCtor("float", ["1.0", "2.0"])).toThrow("1 component");
  });

  test("swizzles read GLSL components", () => {
    expect(swizzleRead("v0", 0)).toBe("v0.x");
    expect(swizzleRead("v0", 3)).toBe("v0.w");
  });
});
