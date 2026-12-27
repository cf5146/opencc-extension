import { describe, expect, it } from "vitest";
import { decideOptimizationWinner } from "../scripts/opencc-feasibility/compare-build.mjs";
import { validateSmokeReport } from "../scripts/browser-smoke/run.mjs";

describe("remote WASM optimization gate", () => {
  const baseO2 = {
    label: "O2",
    wasmBytes: 670000,
    parityPassed: true,
    totalWarmMs: 500,
  };

  it("selects O3 when parity passes, speedup is measurable, and wasm growth is <= 15%", () => {
    const decision = decideOptimizationWinner(baseO2, {
      label: "O3",
      wasmBytes: 750000, // +11.94%
      parityPassed: true,
      totalWarmMs: 420, // +16% faster
    });
    expect(decision.winner).toBe("O3");
    expect(decision.withinSizeCap).toBe(true);
    expect(decision.faster).toBe(true);
    expect(decision.o3ParityPassed).toBe(true);
  });

  it("falls back to O2 when O3 wasm size grows beyond 15%", () => {
    const decision = decideOptimizationWinner(baseO2, {
      label: "O3",
      wasmBytes: 800000, // +19.4%
      parityPassed: true,
      totalWarmMs: 400,
    });
    expect(decision.winner).toBe("O2");
    expect(decision.withinSizeCap).toBe(false);
  });

  it("falls back to O2 when O3 fails parity or offers no measurable speedup", () => {
    expect(
      decideOptimizationWinner(baseO2, {
        label: "O3",
        wasmBytes: 680000,
        parityPassed: false,
        parityError: "mismatch on s2twp",
        totalWarmMs: 0,
      }),
    ).toMatchObject({ winner: "O2", o3ParityPassed: false, o3TotalMs: null, speedupPercent: null });

    expect(
      decideOptimizationWinner(baseO2, {
        label: "O3",
        wasmBytes: 680000,
        parityPassed: false,
        totalWarmMs: 350,
      }).winner,
    ).toBe("O2");

    expect(
      decideOptimizationWinner(baseO2, {
        label: "O3",
        wasmBytes: 680000,
        parityPassed: true,
        totalWarmMs: 498, // < 2% speedup
      }).winner,
    ).toBe("O2");
  });

  it("throws when O2 baseline itself fails parity", () => {
    expect(() =>
      decideOptimizationWinner(
        { ...baseO2, parityPassed: false },
        { label: "O3", wasmBytes: 680000, parityPassed: true, totalWarmMs: 400 },
      ),
    ).toThrow("O2 baseline failed");
  });
});

describe("browser smoke report validation", () => {
  const required = [
    "popup-preview",
    "strict-csp-page-conversion",
    "reload-free-config-switching",
    "iframe-manual-and-cross-origin-auto",
    "selection-conversion-preserves-element",
    "mmseg-on-demand-resource-loading",
  ];

  it("accepts a complete passing smoke report", () => {
    const report = {
      browser: "edge",
      allPass: true,
      checks: required.map((name) => ({ name, pass: true })),
    };
    expect(() => validateSmokeReport(report)).not.toThrow();
  });

  it("rejects missing, duplicate, renamed, or failing checks even if allPass is true", () => {
    expect(() =>
      validateSmokeReport({
        browser: "edge",
        allPass: true,
        checks: required.slice(0, 5).map((name) => ({ name, pass: true })),
      }),
    ).toThrow();

    expect(() =>
      validateSmokeReport({
        browser: "edge",
        allPass: true,
        checks: [...required.slice(0, 5), "popup-preview"].map((name) => ({ name, pass: true })),
      }),
    ).toThrow();

    expect(() =>
      validateSmokeReport({
        browser: "edge",
        allPass: true,
        checks: required.map((name, i) => ({ name, pass: i !== 0 })),
      }),
    ).toThrow();
  });
});
