/**
 * packages/core/src/index.test.ts
 *
 * Phase 8 tests for FlatGlCoreEngine.
 *
 * All tests inject a fake in-memory renderer and a minimal fake planner so
 * the suite runs headlessly in Node without @flat-gl/core.
 *
 * All tests that exercise structural engine behaviour (not pixel content) also
 * inject `minimalDecoder` explicitly — the production default is
 * `browserImageDecoder` which calls `createImageBitmap` and therefore cannot
 * run in Node.
 */
import { describe, expect, it } from "vitest";
import type {
  CoreEvent,
  Histogram,
  ImageDecoder,
  ImageRepresentation,
  RenderLayer,
  Renderer,
  SeparationPlanner,
} from "@sfn-ink-suite/contracts";
import { createCoreEngine } from "./index";

// ─── Fake renderer ────────────────────────────────────────────────────────────

function makeFakeRenderer(): Renderer & { destroyed: boolean; layerCount(): number } {
  let counter = 0;
  const layers = new Map<string, RenderLayer>();
  let destroyed = false;

  return {
    get destroyed() {
      return destroyed;
    },
    layerCount() {
      return layers.size;
    },
    createSurface() {
      throw new Error("createSurface not expected in these tests");
    },
    async createLayer(_source) {
      const id = `rl-${++counter}`;
      const rl: RenderLayer = { id, name: "Layer", visible: true, zIndex: 0, filters: [] };
      layers.set(id, rl);
      return rl;
    },
    async applyFilters(rl, filters) {
      rl.filters = filters;
    },
    setVisibility(rl, visible) {
      rl.visible = visible;
    },
    async merge(source, _target) {
      layers.delete(source.id);
    },
    async clone(rl) {
      const id = `rl-${++counter}`;
      const cloned: RenderLayer = { ...rl, id, filters: [...rl.filters] };
      layers.set(id, cloned);
      return cloned;
    },
    extractPixels() {
      return new Uint8Array(4);
    },
    removeLayer(rl) {
      layers.delete(rl.id);
    },
    destroy() {
      layers.clear();
      destroyed = true;
    },
  };
}

// ─── Fake planners ────────────────────────────────────────────────────────────

const twoPlatesPlanner: SeparationPlanner = {
  plan({ sourceLayerId }) {
    return {
      sourceLayerId,
      plates: [
        {
          id: "p1",
          name: "Cyan",
          filter: { kind: "separate-hue", hue: "Cyan", arc: 60, quadtone: false },
          overlay: [0, 1, 1, 1],
          visible: true,
          blendMode: "normal",
        },
        {
          id: "p2",
          name: "WhiteBase",
          filter: { kind: "separate-whitebase", quadtone: false },
          visible: false,
          blendMode: "normal",
        },
      ],
      merges: [],
    };
  },
};

const noPlatesPlanner: SeparationPlanner = {
  plan({ sourceLayerId }) {
    return { sourceLayerId, plates: [], merges: [] };
  },
};

const mergesPlanner: SeparationPlanner = {
  plan({ sourceLayerId }) {
    return {
      sourceLayerId,
      plates: [
        {
          id: "p1",
          name: "Cyan",
          filter: { kind: "separate-hue", hue: "Cyan", arc: 60, quadtone: false },
          visible: true,
          blendMode: "normal",
        },
        {
          id: "p2",
          name: "Blue",
          filter: { kind: "separate-hue", hue: "Blue", arc: 60, quadtone: false },
          visible: true,
          blendMode: "normal",
        },
      ],
      merges: [{ sourceName: "Blue", targetName: "Cyan" }],
    };
  },
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

const TEST_FILE = new File([new Uint8Array(4)], "test.png", { type: "image/png" });

/**
 * Minimal noop decoder — FOR TESTS ONLY.
 *
 * Returns a 1×1 transparent pixel without calling any browser APIs.
 * Inject this (or makeFakeDecoder) when testing structural engine behaviour
 * that does not depend on real pixel content.
 *
 * The production engine defaults to `browserImageDecoder`; this constant
 * exists solely to keep legacy structural tests running in Node.
 */
const minimalDecoder: ImageDecoder = {
  async decode(source: File | Blob): Promise<ImageRepresentation> {
    return {
      width: 1,
      height: 1,
      rgba: new Uint8Array([0, 0, 0, 0]),
      mimeType: source instanceof File ? source.type : "image/unknown",
      sourceName: source instanceof File ? source.name : "blob",
    };
  },
};

// ─── open ─────────────────────────────────────────────────────────────────────

describe("FlatGlCoreEngine — open", () => {
  it("returns a project with a single Original layer", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner , decoder: minimalDecoder });
    const project = await engine.open(TEST_FILE);

    expect(project.name).toBe("test.png");
    expect(project.layers).toHaveLength(1);
    expect(project.layers[0]?.name).toBe("Original");
    expect(project.layers[0]?.sourceKind).toBe("original");
    expect(project.layers[0]?.visible).toBe(true);
  });

  it("emits project.opened", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner , decoder: minimalDecoder });
    const events: CoreEvent[] = [];
    engine.on((e) => events.push(e));

    const project = await engine.open(TEST_FILE);

    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ type: "project.opened", projectId: project.id });
  });

  it("replaces a previous project without destroying the renderer", async () => {
    const renderer = makeFakeRenderer();
    const engine = createCoreEngine({ renderer, planner: noPlatesPlanner , decoder: minimalDecoder });

    await engine.open(TEST_FILE);
    const second = await engine.open(new File([new Uint8Array(4)], "second.png", { type: "image/png" }));

    expect(second.name).toBe("second.png");
    expect(renderer.destroyed).toBe(false);
  });
});

// ─── separate ────────────────────────────────────────────────────────────────

describe("FlatGlCoreEngine — separate", () => {
  it("adds plate layers and records updated settings", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: twoPlatesPlanner , decoder: minimalDecoder });

    await engine.open(TEST_FILE);
    const project = await engine.separate({
      colors: 6,
      includeGray: false,
      smartMerge: false,
      smartMergeThreshold: 2,
    });

    // Original (hidden) + 2 plates = 3 layers
    expect(project.layers).toHaveLength(3);
    expect(project.layers[0]?.name).toBe("Original");
    expect(project.layers[0]?.visible).toBe(false); // hidden post-separation
    expect(project.layers[1]?.name).toBe("Cyan");
    expect(project.layers[2]?.name).toBe("WhiteBase");
    expect(project.settings.colors).toBe(6);
  });

  it("applies linear-burn to non-white-family plates", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: twoPlatesPlanner , decoder: minimalDecoder });

    await engine.open(TEST_FILE);
    const project = await engine.separate({
      colors: 6,
      includeGray: false,
      smartMerge: false,
      smartMergeThreshold: 2,
    });

    const cyanPlate = project.layers.find((l) => l.name === "Cyan");
    expect(cyanPlate?.blendMode).toBe("linear-burn");
  });

  it("hides white-family plates (separate-whitebase)", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: twoPlatesPlanner , decoder: minimalDecoder });

    await engine.open(TEST_FILE);
    const project = await engine.separate({
      colors: 6,
      includeGray: false,
      smartMerge: false,
      smartMergeThreshold: 2,
    });

    const whiteBasePlate = project.layers.find((l) => l.name === "WhiteBase");
    expect(whiteBasePlate?.visible).toBe(false);
    expect(whiteBasePlate?.blendMode).toBeUndefined();
  });

  it("executes smart-merge passes and removes the merged source plate", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: mergesPlanner , decoder: minimalDecoder });

    await engine.open(TEST_FILE);
    const project = await engine.separate({
      colors: 12,
      includeGray: false,
      smartMerge: true,
      smartMergeThreshold: 2,
    });

    // Blue merged into Cyan → only Original + Cyan remain
    expect(project.layers).toHaveLength(2);
    expect(project.layers[0]?.name).toBe("Original");
    expect(project.layers[1]?.name).toBe("Cyan");
  });

  it("replaces plates on a second separate call", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: twoPlatesPlanner , decoder: minimalDecoder });

    await engine.open(TEST_FILE);
    await engine.separate({ colors: 6, includeGray: false, smartMerge: false, smartMergeThreshold: 2 });
    const project = await engine.separate({
      colors: 12,
      includeGray: true,
      smartMerge: false,
      smartMergeThreshold: 2,
    });

    // Still Original + 2 plates (fake planner always returns 2)
    expect(project.layers).toHaveLength(3);
    expect(project.settings.colors).toBe(12);
  });

  it("emits effect.applied:separate", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: twoPlatesPlanner , decoder: minimalDecoder });
    const events: CoreEvent[] = [];
    engine.on((e) => events.push(e));

    await engine.open(TEST_FILE);
    events.length = 0; // discard the open event
    await engine.separate({ colors: 6, includeGray: false, smartMerge: false, smartMergeThreshold: 2 });

    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ type: "effect.applied", effect: "separate" });
  });

  it("throws when called before open()", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: twoPlatesPlanner , decoder: minimalDecoder });
    await expect(
      engine.separate({ colors: 6, includeGray: false, smartMerge: false, smartMergeThreshold: 2 }),
    ).rejects.toThrow(/requires an open project/i);
  });
});

// ─── reset ────────────────────────────────────────────────────────────────────

describe("FlatGlCoreEngine — reset", () => {
  it("removes plates and restores Original visibility", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: twoPlatesPlanner , decoder: minimalDecoder });

    await engine.open(TEST_FILE);
    await engine.separate({ colors: 6, includeGray: false, smartMerge: false, smartMergeThreshold: 2 });
    const project = await engine.reset();

    expect(project.layers).toHaveLength(1);
    expect(project.layers[0]?.name).toBe("Original");
    expect(project.layers[0]?.visible).toBe(true);
  });

  it("preserves settings from the last separate() call", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: twoPlatesPlanner , decoder: minimalDecoder });

    await engine.open(TEST_FILE);
    await engine.separate({ colors: 12, includeGray: true, smartMerge: false, smartMergeThreshold: 2 });
    const project = await engine.reset();

    expect(project.settings.colors).toBe(12);
    expect(project.settings.includeGray).toBe(true);
  });

  it("throws when called before open()", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner , decoder: minimalDecoder });
    await expect(engine.reset()).rejects.toThrow(/requires an open project/i);
  });
});

// ─── clear ────────────────────────────────────────────────────────────────────

describe("FlatGlCoreEngine — clear", () => {
  it("discards the project and emits project.cleared", async () => {
    const renderer = makeFakeRenderer();
    const engine = createCoreEngine({ renderer, planner: twoPlatesPlanner , decoder: minimalDecoder });
    const events: CoreEvent[] = [];
    engine.on((e) => events.push(e));

    const project = await engine.open(TEST_FILE);
    await engine.separate({ colors: 6, includeGray: false, smartMerge: false, smartMergeThreshold: 2 });
    events.length = 0;
    engine.clear();

    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ type: "project.cleared", projectId: project.id });
    expect(renderer.layerCount()).toBe(0);
  });

  it("is a no-op when no project is open", () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner , decoder: minimalDecoder });
    expect(() => engine.clear()).not.toThrow();
  });
});

// ─── destroy ──────────────────────────────────────────────────────────────────

describe("FlatGlCoreEngine — destroy", () => {
  it("destroys the renderer and emits project.destroyed", async () => {
    const renderer = makeFakeRenderer();
    const engine = createCoreEngine({ renderer, planner: noPlatesPlanner , decoder: minimalDecoder });
    const events: CoreEvent[] = [];
    engine.on((e) => events.push(e));

    const project = await engine.open(TEST_FILE);
    events.length = 0;
    engine.destroy();

    expect(renderer.destroyed).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({ type: "project.destroyed", projectId: project.id });
  });

  it("destroys renderer but does not emit when no project is open", () => {
    const renderer = makeFakeRenderer();
    const engine = createCoreEngine({ renderer, planner: noPlatesPlanner , decoder: minimalDecoder });
    const events: CoreEvent[] = [];
    engine.on((e) => events.push(e));

    engine.destroy();

    expect(renderer.destroyed).toBe(true);
    expect(events).toHaveLength(0);
  });
});

// ─── on (event subscription) ──────────────────────────────────────────────────

describe("FlatGlCoreEngine — on", () => {
  it("returns an unsubscribe function that stops further events", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner , decoder: minimalDecoder });
    const events: CoreEvent[] = [];

    const unsubscribe = engine.on((e) => events.push(e));
    unsubscribe();

    await engine.open(TEST_FILE); // would emit project.opened
    expect(events).toHaveLength(0);
  });
});

// ─── unimplemented stubs ──────────────────────────────────────────────────────

describe("FlatGlCoreEngine — unimplemented stubs", () => {
  it("toggleGray throws not-implemented", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner , decoder: minimalDecoder });
    await expect(engine.toggleGray(true)).rejects.toThrow(/not implemented/i);
  });

  it("setFilter throws not-implemented", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner , decoder: minimalDecoder });
    await expect(
      engine.setFilter("lid", { kind: "overlay", rgba: [1, 0, 0, 1] }),
    ).rejects.toThrow(/not implemented/i);
  });

  it("removeFilter throws not-implemented", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner , decoder: minimalDecoder });
    await expect(engine.removeFilter("lid", "overlay")).rejects.toThrow(/not implemented/i);
  });

  it("setLayerVisibility throws not-implemented", () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner , decoder: minimalDecoder });
    expect(() => engine.setLayerVisibility("lid", true)).toThrow(/not implemented/i);
  });

  it("renameLayer throws not-implemented", () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner , decoder: minimalDecoder });
    expect(() => engine.renameLayer("lid", "NewName")).toThrow(/not implemented/i);
  });

  it("mergeLayers throws not-implemented", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner , decoder: minimalDecoder });
    await expect(engine.mergeLayers("a", "b")).rejects.toThrow(/not implemented/i);
  });

  it("removeLayer throws not-implemented", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner , decoder: minimalDecoder });
    await expect(engine.removeLayer("lid")).rejects.toThrow(/not implemented/i);
  });

  it("exportLayer throws not-implemented", async () => {
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner , decoder: minimalDecoder });
    await expect(
      engine.exportLayer("lid", { mimeType: "image/png", bitDepth: 8, colorType: 6, xPPU: 2835, yPPU: 2835 }),
    ).rejects.toThrow(/not implemented/i);
  });
});

// ─── Decoder helpers ──────────────────────────────────────────────────────────

/**
 * Build a fake ImageDecoder that returns a preset ImageRepresentation.
 * No browser APIs are used; safe in Node test environment.
 */
function makeFakeDecoder(
  width: number,
  height: number,
  rgba: Uint8Array,
): ImageDecoder {
  return {
    async decode(source: File | Blob): Promise<ImageRepresentation> {
      return {
        width,
        height,
        rgba,
        mimeType: source instanceof File ? source.type : "image/unknown",
        sourceName: source instanceof File ? source.name : "blob",
      };
    },
  };
}

/** Build a solid-color RGBA buffer of size width × height. */
function solidRgba(width: number, height: number, r: number, g: number, b: number, a = 255): Uint8Array {
  const buf = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    buf[i * 4 + 0] = r;
    buf[i * 4 + 1] = g;
    buf[i * 4 + 2] = b;
    buf[i * 4 + 3] = a;
  }
  return buf;
}

// ─── open — decoder wiring ────────────────────────────────────────────────────

describe("FlatGlCoreEngine — open with injected decoder", () => {
  it("stores real width and height from injected decoder", async () => {
    const rgba = new Uint8Array(100 * 80 * 4); // all transparent
    const decoder = makeFakeDecoder(100, 80, rgba);
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner, decoder });

    const project = await engine.open(TEST_FILE);

    expect(project.size).toEqual({ width: 100, height: 80 });
  });

  it("rejects open when decoder returns 0×0 dimensions", async () => {
    const decoder = makeFakeDecoder(0, 0, new Uint8Array(0));
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner, decoder });

    await expect(engine.open(TEST_FILE)).rejects.toThrow(/invalid.*dimension|0×0|width.*height/i);
  });

  it("rejects open when RGBA length does not match width × height × 4", async () => {
    // width=10, height=10 → expected 400 bytes; supply only 16
    const decoder = makeFakeDecoder(10, 10, new Uint8Array(16));
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner, decoder });

    await expect(engine.open(TEST_FILE)).rejects.toThrow(/rgba.*length|mismatch/i);
  });

  it("open replacement releases the previous renderer layer", async () => {
    const renderer = makeFakeRenderer();
    const rgba = new Uint8Array(1 * 1 * 4);
    const decoder = makeFakeDecoder(1, 1, rgba);
    const engine = createCoreEngine({ renderer, planner: noPlatesPlanner, decoder });

    await engine.open(TEST_FILE);
    expect(renderer.layerCount()).toBe(1);

    await engine.open(new File([new Uint8Array(4)], "second.png", { type: "image/png" }));
    // Previous layer is released; only the new Original layer remains.
    expect(renderer.layerCount()).toBe(1);
  });
});

// ─── separate — real histogram ────────────────────────────────────────────────

describe("FlatGlCoreEngine — separate uses real histogram", () => {
  it("passes the exact calculated histogram to the planner (not empty)", async () => {
    // 2 pure-red pixels: histogram should have Red hue split > 0
    const rgba = solidRgba(2, 1, 255, 0, 0);
    const decoder = makeFakeDecoder(2, 1, rgba);
    let capturedHistogram: Histogram | null = null;

    const capturePlanner: SeparationPlanner = {
      plan({ histogram, sourceLayerId }) {
        capturedHistogram = histogram;
        return { sourceLayerId, plates: [], merges: [] };
      },
    };

    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: capturePlanner, decoder });
    await engine.open(TEST_FILE);
    await engine.separate({ colors: 6, includeGray: false, smartMerge: false, smartMergeThreshold: 2 });

    expect(capturedHistogram).not.toBeNull();
    // Red is sixHueSplits[0]; it must be > 0 for a pure red image.
    expect((capturedHistogram as Histogram).sixHueSplits[0]).toBeGreaterThan(0);
  });

  it("pure red image produces dominant Red split and zero for other hues", async () => {
    const rgba = solidRgba(10, 10, 255, 0, 0);
    const decoder = makeFakeDecoder(10, 10, rgba);
    let histogram: Histogram | null = null;

    const capturePlanner: SeparationPlanner = {
      plan({ histogram: h, sourceLayerId }) {
        histogram = h;
        return { sourceLayerId, plates: [], merges: [] };
      },
    };

    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: capturePlanner, decoder });
    await engine.open(TEST_FILE);
    await engine.separate({ colors: 6, includeGray: false, smartMerge: false, smartMergeThreshold: 2 });

    expect(histogram).not.toBeNull();
    const h = histogram as Histogram;
    expect(h.sixHueSplits[0]).toBe(100); // Red bucket = all 100 pixels
    for (let i = 1; i < 6; i++) {
      expect(h.sixHueSplits[i]).toBe(0);  // Yellow/Green/Cyan/Blue/Magenta = 0
    }
  });

  it("transparent pixels increment the transparent count in the histogram", async () => {
    // 1 opaque red + 1 fully transparent
    const rgba = new Uint8Array([255, 0, 0, 255, 0, 0, 0, 0]);
    const decoder = makeFakeDecoder(2, 1, rgba);
    let histogram: Histogram | null = null;

    const capturePlanner: SeparationPlanner = {
      plan({ histogram: h, sourceLayerId }) {
        histogram = h;
        return { sourceLayerId, plates: [], merges: [] };
      },
    };

    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: capturePlanner, decoder });
    await engine.open(TEST_FILE);
    await engine.separate({ colors: 6, includeGray: false, smartMerge: false, smartMergeThreshold: 2 });

    expect((histogram as Histogram).transparent).toBe(1);
  });

  it("smart merge uses real histogram — red-only image drops non-red hue plates", async () => {
    // All pixels pure red → Yellow/Green/Cyan/Blue/Magenta have split=0 → dropped by smartMerge
    const rgba = solidRgba(6, 1, 255, 0, 0);
    const decoder = makeFakeDecoder(6, 1, rgba);

    // Use the real separation planner so smart-merge logic runs against real histogram
    const { separationPlanner: realPlanner } = await import("@sfn-ink-suite/algorithms");
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: realPlanner, decoder });

    await engine.open(TEST_FILE);
    const project = await engine.separate({
      colors: 6,
      includeGray: false,
      smartMerge: true,
      smartMergeThreshold: 2,
    });

    // Non-red hue plates are dropped because their split count is 0
    expect(project.layers.find((l) => l.name === "Yellow")).toBeUndefined();
    expect(project.layers.find((l) => l.name === "Green")).toBeUndefined();
    expect(project.layers.find((l) => l.name === "Cyan")).toBeUndefined();
    expect(project.layers.find((l) => l.name === "Blue")).toBeUndefined();
    expect(project.layers.find((l) => l.name === "Magenta")).toBeUndefined();
    // Red plate is present (it has pixels)
    expect(project.layers.find((l) => l.name === "Red")).toBeDefined();
  });
});

// ─── Production decoder default regression ───────────────────────────────────

describe("FlatGlCoreEngine — production decoder default", () => {
  /**
   * Regression: engine without an explicit decoder must NOT silently return
   * a 1×1 transparent image for every file.
   *
   * The production default is browserImageDecoder (uses createImageBitmap).
   * In Node.js, createImageBitmap is undefined, so open() throws — proving
   * the 1×1 silent-fallback noopDecoder is no longer the default.
   *
   * If this test is ever run in a real browser environment and a fixture PNG
   * is supplied, open() should succeed and return real dimensions.
   */
  it("defaults to browserImageDecoder — throws in Node where createImageBitmap is absent", async () => {
    // No decoder injected: should use browserImageDecoder, not the 1×1 noopDecoder.
    const engine = createCoreEngine({ renderer: makeFakeRenderer(), planner: noPlatesPlanner });

    // In Node.js createImageBitmap is not defined, so the default decoder throws.
    // If noopDecoder were still the default, open() would silently succeed.
    await expect(engine.open(TEST_FILE)).rejects.toThrow(/createImageBitmap/i);
  });

  it("injecting minimalDecoder explicitly produces 1×1 — this is TEST-ONLY behaviour", async () => {
    // Documents that minimalDecoder (the legacy noop) is only acceptable in tests.
    // Production must never silently decode an arbitrary file as 1×1 transparent.
    const engine = createCoreEngine({
      renderer: makeFakeRenderer(),
      planner: noPlatesPlanner,
      decoder: minimalDecoder,
    });
    const project = await engine.open(TEST_FILE);
    // minimalDecoder produces 1×1 — this is the wrong behaviour for production.
    // The test documents it, but minimalDecoder must never be used outside tests.
    expect(project.size).toEqual({ width: 1, height: 1 });
  });
});
