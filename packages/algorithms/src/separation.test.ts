/**
 * packages/algorithms/src/separation.test.ts
 *
 * Comprehensive tests for the legacy SeparationPlanner.
 * Covers: plate order, filter kinds, arcs, quadtone rules, overlay values,
 * smart-merge (zero removal, threshold merging, neighbor preference, wrap),
 * and mode validation.
 */

import { describe, expect, it } from "vitest";
import type { Histogram } from "@sfn-ink-suite/contracts";
import { separationPlanner } from "./index";

// ─── Test helpers ─────────────────────────────────────────────────────────────

type SixSplits = [number, number, number, number, number, number];
type TwelveSplits = [
  number, number, number, number, number, number,
  number, number, number, number, number, number,
];

const UNIFORM_6: SixSplits = [100, 100, 100, 100, 100, 100];
const UNIFORM_12: TwelveSplits = [100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100];
const ALL_ZERO_6: SixSplits = [0, 0, 0, 0, 0, 0];

function makeHistogram(
  sixHueSplits: SixSplits = UNIFORM_6,
  twelveHueSplits: TwelveSplits = UNIFORM_12,
): Histogram {
  return {
    white: 0,
    black: 0,
    gray: 0,
    transparent: 0,
    hueDegrees: new Float32Array(360),
    sixHueSplits,
    twelveHueSplits,
  };
}

const BASE_6 = {
  colors: 6 as const,
  includeGray: false,
  smartMerge: false,
  smartMergeThreshold: 2,
};

const BASE_12 = {
  colors: 12 as const,
  includeGray: false,
  smartMerge: false,
  smartMergeThreshold: 2,
};

// ─── 6-color plate stack ──────────────────────────────────────────────────────

describe("SeparationPlanner — 6-color plate stack", () => {
  it("produces the exact legacy 6-color plate order (no gray)", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: BASE_6,
    });
    expect(plates.map((p) => p.name)).toEqual([
      "WhiteBase", "Red", "Yellow", "Green", "Cyan", "Blue", "Magenta", "Black", "White",
    ]);
  });

  it("inserts Gray immediately before Black when includeGray=true", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: { ...BASE_6, includeGray: true },
    });
    expect(plates.map((p) => p.name)).toEqual([
      "WhiteBase", "Red", "Yellow", "Green", "Cyan", "Blue", "Magenta", "Gray", "Black", "White",
    ]);
    const names = plates.map((p) => p.name);
    expect(names.indexOf("Gray")).toBe(names.indexOf("Black") - 1);
  });

  it("uses arc=60 for all hue plates", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: BASE_6,
    });
    const huePlates = plates.filter((p) => p.filter.kind === "separate-hue");
    expect(huePlates).toHaveLength(6);
    for (const plate of huePlates) {
      expect(plate.filter).toMatchObject({ kind: "separate-hue", arc: 60 });
    }
  });

  it("does not include an Original plate", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: BASE_6,
    });
    expect(plates.every((p) => p.name !== "Original")).toBe(true);
  });
});

// ─── 12-color plate stack ─────────────────────────────────────────────────────

describe("SeparationPlanner — 12-color plate stack", () => {
  it("produces the exact legacy 12-color plate order (no gray)", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(UNIFORM_6, UNIFORM_12),
      settings: BASE_12,
    });
    expect(plates.map((p) => p.name)).toEqual([
      "WhiteBase",
      "Red", "Orange", "Yellow", "Lime", "Green", "Mint",
      "Cyan", "Azure", "Blue", "Violet", "Magenta", "Rose",
      "Black", "White",
    ]);
  });

  it("inserts Gray immediately before Black when includeGray=true (12-color)", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(UNIFORM_6, UNIFORM_12),
      settings: { ...BASE_12, includeGray: true },
    });
    const names = plates.map((p) => p.name);
    expect(names.indexOf("Gray")).toBeGreaterThan(-1);
    expect(names.indexOf("Gray")).toBe(names.indexOf("Black") - 1);
  });

  it("uses arc=30 for all hue plates", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(UNIFORM_6, UNIFORM_12),
      settings: BASE_12,
    });
    const huePlates = plates.filter((p) => p.filter.kind === "separate-hue");
    expect(huePlates).toHaveLength(12);
    for (const plate of huePlates) {
      expect(plate.filter).toMatchObject({ kind: "separate-hue", arc: 30 });
    }
  });

  it("does not include an Original plate (12-color)", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(UNIFORM_6, UNIFORM_12),
      settings: BASE_12,
    });
    expect(plates.every((p) => p.name !== "Original")).toBe(true);
  });
});

// ─── Filter kinds ─────────────────────────────────────────────────────────────

describe("SeparationPlanner — filter kinds for non-hue plates", () => {
  it("WhiteBase uses separate-whitebase", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: BASE_6,
    });
    expect(plates.find((p) => p.name === "WhiteBase")?.filter.kind).toBe("separate-whitebase");
  });

  it("Black uses separate-black", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: BASE_6,
    });
    expect(plates.find((p) => p.name === "Black")?.filter.kind).toBe("separate-black");
  });

  it("White uses separate-white", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: BASE_6,
    });
    expect(plates.find((p) => p.name === "White")?.filter.kind).toBe("separate-white");
  });

  it("Gray uses separate-gray", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: { ...BASE_6, includeGray: true },
    });
    expect(plates.find((p) => p.name === "Gray")?.filter.kind).toBe("separate-gray");
  });

  it("WhiteBase quadtone=false when includeGray=false", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: { ...BASE_6, includeGray: false },
    });
    expect(plates.find((p) => p.name === "WhiteBase")?.filter).toMatchObject({
      kind: "separate-whitebase",
      quadtone: false,
    });
  });

  it("WhiteBase quadtone=true when includeGray=true", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: { ...BASE_6, includeGray: true },
    });
    expect(plates.find((p) => p.name === "WhiteBase")?.filter).toMatchObject({
      kind: "separate-whitebase",
      quadtone: true,
    });
  });

  it("Black quadtone=false when includeGray=false", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: { ...BASE_6, includeGray: false },
    });
    expect(plates.find((p) => p.name === "Black")?.filter).toMatchObject({
      kind: "separate-black",
      quadtone: false,
    });
  });

  it("Black quadtone=true when includeGray=true", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: { ...BASE_6, includeGray: true },
    });
    expect(plates.find((p) => p.name === "Black")?.filter).toMatchObject({
      kind: "separate-black",
      quadtone: true,
    });
  });
});

// ─── Overlay colors ───────────────────────────────────────────────────────────

describe("SeparationPlanner — overlay colors", () => {
  it("White has no overlay (legacy: false)", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: BASE_6,
    });
    expect(plates.find((p) => p.name === "White")?.overlay).toBe(false);
  });

  it("WhiteBase has no overlay (legacy: false)", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: BASE_6,
    });
    expect(plates.find((p) => p.name === "WhiteBase")?.overlay).toBe(false);
  });

  it("Black overlay is [0, 0, 0, 1]", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: BASE_6,
    });
    expect(plates.find((p) => p.name === "Black")?.overlay).toEqual([0, 0, 0, 1]);
  });

  it("Cyan overlay is [0, 1, 1, 1]", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: BASE_6,
    });
    expect(plates.find((p) => p.name === "Cyan")?.overlay).toEqual([0, 1, 1, 1]);
  });

  it("Magenta overlay is [1, 0, 1, 1]", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: BASE_6,
    });
    expect(plates.find((p) => p.name === "Magenta")?.overlay).toEqual([1, 0, 1, 1]);
  });

  it("Gray overlay is [0.5, 0.5, 0.5, 1]", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(),
      settings: { ...BASE_6, includeGray: true },
    });
    expect(plates.find((p) => p.name === "Gray")?.overlay).toEqual([0.5, 0.5, 0.5, 1]);
  });

  it("Orange overlay is [1, 0.5, 0, 1] (12-color)", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(UNIFORM_6, UNIFORM_12),
      settings: BASE_12,
    });
    expect(plates.find((p) => p.name === "Orange")?.overlay).toEqual([1, 0.5, 0, 1]);
  });

  it("Azure overlay is [0, 0.5, 1, 1] (12-color)", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(UNIFORM_6, UNIFORM_12),
      settings: BASE_12,
    });
    expect(plates.find((p) => p.name === "Azure")?.overlay).toEqual([0, 0.5, 1, 1]);
  });
});

// ─── Smart merge — zero-split removal ────────────────────────────────────────

describe("SeparationPlanner — zero-split hue removal", () => {
  it("removes a zero-split hue plate when smartMerge is enabled", () => {
    // splits=[0,100,100,100,100,100] → Red removed
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram([0, 100, 100, 100, 100, 100]),
      settings: { ...BASE_6, smartMerge: true },
    });
    expect(plates.find((p) => p.name === "Red")).toBeUndefined();
    expect(plates.find((p) => p.name === "Yellow")).toBeDefined();
  });

  it("does NOT remove a zero-split hue plate when smartMerge is disabled", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram([0, 100, 100, 100, 100, 100]),
      settings: { ...BASE_6, smartMerge: false },
    });
    expect(plates.find((p) => p.name === "Red")).toBeDefined();
  });

  it("all hue plates removed when all splits are zero and smartMerge enabled", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(ALL_ZERO_6),
      settings: { ...BASE_6, smartMerge: true },
    });
    const hueNames = ["Red", "Yellow", "Green", "Cyan", "Blue", "Magenta"];
    for (const name of hueNames) {
      expect(plates.find((p) => p.name === name)).toBeUndefined();
    }
  });

  it("non-hue plates are never removed by zero-split logic (all splits zero)", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(ALL_ZERO_6),
      settings: { ...BASE_6, smartMerge: true },
    });
    expect(plates.find((p) => p.name === "WhiteBase")).toBeDefined();
    expect(plates.find((p) => p.name === "Black")).toBeDefined();
    expect(plates.find((p) => p.name === "White")).toBeDefined();
  });

  it("Gray is never removed by zero-split logic when includeGray=true", () => {
    const { plates } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram(ALL_ZERO_6),
      settings: { ...BASE_6, smartMerge: true, includeGray: true },
    });
    expect(plates.find((p) => p.name === "Gray")).toBeDefined();
  });
});

// ─── Smart merge — threshold-based merging ────────────────────────────────────

describe("SeparationPlanner — threshold-based smart merging", () => {
  it("split=1 merges when threshold=1 (threshold allows)", () => {
    // Yellow (idx 1) split=1; Red (idx 0) stable ← preferred previous
    const { merges } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram([100, 1, 100, 100, 100, 100]),
      settings: { ...BASE_6, smartMerge: true, smartMergeThreshold: 1 },
    });
    expect(merges).toHaveLength(1);
    expect(merges[0]).toEqual({ sourceName: "Yellow", targetName: "Red" });
  });

  it("split=1 does NOT merge when threshold=0 (threshold prevents it)", () => {
    const { merges } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram([100, 1, 100, 100, 100, 100]),
      settings: { ...BASE_6, smartMerge: true, smartMergeThreshold: 0 },
    });
    expect(merges).toHaveLength(0);
  });

  // Legacy special handling: the legacy default threshold of 2 causes split=2
  // plates to merge, which is the primary smart-merge use case in InkSeps.
  it("split=2 merges when threshold=2 (legacy default — legacy special handling)", () => {
    const { merges } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram([100, 2, 100, 100, 100, 100]),
      settings: { ...BASE_6, smartMerge: true, smartMergeThreshold: 2 },
    });
    expect(merges).toHaveLength(1);
    expect(merges[0]?.sourceName).toBe("Yellow");
  });

  it("split=2 merges when threshold=0 (legacy special rule: split===2 always merges)", () => {
    // Yellow (idx 1) split=2, threshold=0 → legacy rule forces merge to Red.
    const { merges } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram([100, 2, 100, 100, 100, 100]),
      settings: { ...BASE_6, smartMerge: true, smartMergeThreshold: 0 },
    });
    expect(merges).toHaveLength(1);
    expect(merges[0]).toEqual({ sourceName: "Yellow", targetName: "Red" });
  });

  it("split=2 merges when threshold=1 (legacy special rule: split===2 always merges)", () => {
    // Yellow (idx 1) split=2, threshold=1 → legacy rule forces merge to Red.
    const { merges } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram([100, 2, 100, 100, 100, 100]),
      settings: { ...BASE_6, smartMerge: true, smartMergeThreshold: 1 },
    });
    expect(merges).toHaveLength(1);
    expect(merges[0]).toEqual({ sourceName: "Yellow", targetName: "Red" });
  });

  it("split=3 does NOT merge when threshold=1 (split=3 has no special rule)", () => {
    const { merges } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram([100, 3, 100, 100, 100, 100]),
      settings: { ...BASE_6, smartMerge: true, smartMergeThreshold: 1 },
    });
    expect(merges).toHaveLength(0);
  });

  it("emits no merges when smartMerge is disabled, even with low splits", () => {
    const { merges } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram([1, 1, 1, 1, 1, 1]),
      settings: { ...BASE_6, smartMerge: false, smartMergeThreshold: 2 },
    });
    expect(merges).toHaveLength(0);
  });
});

// ─── Smart merge — neighbor selection ────────────────────────────────────────

describe("SeparationPlanner — neighbor preference and wrap behavior", () => {
  it("prefers previous neighbor over next when both are available", () => {
    // Yellow (idx 1) split=1; Red (idx 0) and Green (idx 2) both stable.
    // Previous = Red; Next = Green → should pick Red.
    const { merges } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram([100, 1, 100, 100, 100, 100]),
      settings: { ...BASE_6, smartMerge: true, smartMergeThreshold: 2 },
    });
    expect(merges[0]).toEqual({ sourceName: "Yellow", targetName: "Red" });
  });

  it("uses next neighbor as fallback when immediate previous was removed (zero split)", () => {
    // Yellow (idx 1) split=1; Red (idx 0) removed (split=0); Green (idx 2) stable.
    const { merges } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram([0, 1, 100, 100, 100, 100]),
      settings: { ...BASE_6, smartMerge: true, smartMergeThreshold: 2 },
    });
    expect(merges[0]).toEqual({ sourceName: "Yellow", targetName: "Green" });
  });

  it("wraps from Red (first hue, idx 0) to Magenta (last hue, idx 5) as previous", () => {
    // Red (idx 0) split=1; previous wraps to Magenta (idx 5) which is stable.
    const { merges } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram([1, 100, 100, 100, 100, 100]),
      settings: { ...BASE_6, smartMerge: true, smartMergeThreshold: 2 },
    });
    expect(merges[0]).toEqual({ sourceName: "Red", targetName: "Magenta" });
  });

  it("wraps from Magenta (last hue, idx 5) to Red (first hue, idx 0) as next fallback", () => {
    // Magenta (idx 5) split=1; Blue (idx 4) removed → previous is missing.
    // Next wraps to Red (idx 0) which is stable.
    const { merges } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram([100, 100, 100, 100, 0, 1]),
      settings: { ...BASE_6, smartMerge: true, smartMergeThreshold: 2 },
    });
    expect(merges[0]).toEqual({ sourceName: "Magenta", targetName: "Red" });
  });

  it("emits multiple merge plans in hue-name order", () => {
    // Red (idx 0) and Yellow (idx 1) both split=1 with threshold=2.
    // Red → previous Magenta (idx 5); Yellow → previous Red (idx 0).
    const { merges } = separationPlanner.plan({
      sourceLayerId: "src",
      histogram: makeHistogram([1, 1, 100, 100, 100, 100]),
      settings: { ...BASE_6, smartMerge: true, smartMergeThreshold: 2 },
    });
    expect(merges).toHaveLength(2);
    expect(merges[0]).toEqual({ sourceName: "Red", targetName: "Magenta" });
    expect(merges[1]).toEqual({ sourceName: "Yellow", targetName: "Red" });
  });
});

// ─── Mode validation ──────────────────────────────────────────────────────────

describe("SeparationPlanner — mode validation", () => {
  it("throws for unsupported integer mode (7)", () => {
    expect(() =>
      separationPlanner.plan({
        sourceLayerId: "src",
        histogram: makeHistogram(),
        settings: {
          colors: 7 as 6 | 12,
          includeGray: false,
          smartMerge: false,
          smartMergeThreshold: 2,
        },
      }),
    ).toThrow(/unsupported separation mode/i);
  });

  it("throws for mode 0", () => {
    expect(() =>
      separationPlanner.plan({
        sourceLayerId: "src",
        histogram: makeHistogram(),
        settings: {
          colors: 0 as 6 | 12,
          includeGray: false,
          smartMerge: false,
          smartMergeThreshold: 2,
        },
      }),
    ).toThrow(/unsupported separation mode/i);
  });

  it("accepts mode 6", () => {
    expect(() =>
      separationPlanner.plan({
        sourceLayerId: "src",
        histogram: makeHistogram(),
        settings: BASE_6,
      }),
    ).not.toThrow();
  });

  it("accepts mode 12", () => {
    expect(() =>
      separationPlanner.plan({
        sourceLayerId: "src",
        histogram: makeHistogram(UNIFORM_6, UNIFORM_12),
        settings: BASE_12,
      }),
    ).not.toThrow();
  });
});
