import { describe, expect, it } from "vitest";
import { BRAND, readEnv } from "#/utils/brand";

describe("brand", () => {
  it("uses the smartoai.agents name and keeps the MIT foundation credit", () => {
    expect(BRAND.name).toBe("smartoai.agents");
    expect(BRAND.foundation.name).toBe("OpenHands");
    expect(BRAND.foundation.license).toBe("MIT");
    expect(BRAND.foundation.repoUrl).toBe("https://github.com/OpenHands/OpenHands");
    expect(BRAND.foundation.licenseUrl).toContain("/blob/main/LICENSE");
    expect(BRAND.supportEmail).toContain("smartoai.agents");
  });

  it("reads env values as trimmed strings or null", () => {
    expect(readEnv("  value  ")).toBe("value");
    expect(readEnv("   ")).toBeNull();
    expect(readEnv(undefined)).toBeNull();
  });
});
