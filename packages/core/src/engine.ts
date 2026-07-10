/**
 * packages/core/src/engine.ts
 *
 * Phase 8 first draft of FlatGlCoreEngine.
 *
 * Implemented: open / separate / reset / clear / destroy / on
 * Stubs (Phase 8+): toggleGray / setFilter / removeFilter /
 *                   setLayerVisibility / renameLayer / mergeLayers /
 *                   removeLayer / exportLayer
 *
 * Pixel-parity commitment: separation visibility and blend-mode rules
 * mirror the recovered SeparateLayerEffect behaviour documented in
 * docs/separation-engine.md.  White-family plates (separate-white,
 * separate-whitebase) start hidden; all other plates use linear-burn.
 *
 * NOTE: Project.size is 0×0 until GL pixel extraction is validated in
 * Phase 8 (see tryComputeHistogram).  The planner's Black/White plates
 * also need corrected filter kinds for full pixel parity — that fix
 * belongs in packages/algorithms, not here.
 */
import type {
  BlendMode,
  CoreEngine,
  CoreEvent,
  FilterSpec,
  Histogram,
  ImageExportOptions,
  LayerId,
  LayerModel,
  Project,
  ProjectId,
  RenderLayer,
  Renderer,
  SeparationPlan,
  SeparationPlanner,
  SeparationSettings,
  Size,
} from "@sfn-ink-suite/contracts";
import { histogramService, separationPlanner as defaultPlanner } from "@sfn-ink-suite/algorithms";
import { createFlatGlRenderer } from "@sfn-ink-suite/renderer";
import { generateId } from "@sfn-ink-suite/shared";

// ─── Internal state ──────────────────────────────────────────────────────────

/**
 * Mutable runtime state for one open project.
 * Replaced wholesale by open(); mutated in-place by separate/reset.
 */
interface ProjectState {
  /** In-flight project snapshot; snapshot() returns a shallow copy. */
  project: Project;
  /**
   * Maps contract LayerId → live RenderLayer for every active layer.
   * Entries are added by open/separate and removed by merge/remove/clear.
   */
  renderLayers: Map<LayerId, RenderLayer>;
  /**
   * The "Original" source layer.  Kept alive (hidden) after separation
   * and made visible again on reset.
   */
  originalLayerId: LayerId;
}

// ─── Constants ───────────────────────────────────────────────────────────────

const DEFAULT_SETTINGS: Readonly<SeparationSettings> = {
  colors: 6,
  includeGray: false,
  smartMerge: false,
  smartMergeThreshold: 2,
};

/**
 * Filter kinds whose plates must start hidden.
 * Recovery: SeparateLayerEffect sets layer.visible = false for white-family
 * filters (docs/separation-engine.md §SeparateLayerEffect Behavior).
 */
const WHITE_FAMILY_FILTER_KINDS = new Set<FilterSpec["kind"]>([
  "separate-white",
  "separate-whitebase",
]);

// ─── Helpers ─────────────────────────────────────────────────────────────────

const NOT_IMPLEMENTED_YET = (fn: string): never => {
  throw new Error(`@sfn-ink-suite/core: CoreEngine.${fn} is not implemented yet (Phase 8+).`);
};

/**
 * Build an immutable LayerModel from a live RenderLayer plus plan overrides.
 * Overrides take precedence over what the renderer reports, because plan
 * metadata (name, sourceKind, overlay) is authoritative for the contract.
 */
function toLayerModel(
  rl: RenderLayer,
  overrides: Partial<Pick<LayerModel, "name" | "sourceKind" | "overlay" | "zIndex" | "blendMode">>,
): LayerModel {
  return {
    id: rl.id,
    name: overrides.name ?? rl.name,
    visible: rl.visible,
    zIndex: overrides.zIndex ?? rl.zIndex,
    blendMode: overrides.blendMode ?? rl.blendMode,
    filters: [...rl.filters],
    sourceKind: overrides.sourceKind ?? "original",
    overlay: overrides.overlay,
  };
}

/**
 * Extract pixels from a render layer and compute its histogram.
 * Returns null when @flat-gl/core is unavailable (headless Node, Phase 7
 * constraint).  The caller falls back to an empty histogram so that
 * separation can proceed structurally; Phase 8 must validate pixel output
 * against golden fixtures once the GL runtime is available.
 */
function tryComputeHistogram(
  renderer: Renderer,
  renderLayer: RenderLayer,
  size: Size,
): Histogram | null {
  if (size.width === 0 || size.height === 0) {
    return null; // size unknown before GL is confirmed in Phase 8
  }
  try {
    const pixels = renderer.extractPixels(renderLayer, size);
    return histogramService.calculate(pixels, size.width, size.height);
  } catch {
    // @flat-gl/core not available in headless Node; deferred to Phase 8.
    return null;
  }
}

/** Empty-histogram fallback used when GL pixel extraction is unavailable. */
function emptyHistogram(): Histogram {
  return {
    white: 0,
    black: 0,
    gray: 0,
    transparent: 0,
    hueDegrees: new Float32Array(360),
    sixHueSplits: [0, 0, 0, 0, 0, 0],
    twelveHueSplits: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// ─── Dependency injection ────────────────────────────────────────────────────

export interface CoreEngineDependencies {
  /** Renderer override — defaults to a new FlatGlRendererAdapter. */
  renderer?: Renderer;
  /** Planner override — defaults to algorithms/separationPlanner. */
  planner?: SeparationPlanner;
}

// ─── Engine ──────────────────────────────────────────────────────────────────

export class FlatGlCoreEngine implements CoreEngine {
  private readonly renderer: Renderer;
  private readonly planner: SeparationPlanner;

  /** Current project state, or null when no project is open. */
  private state: ProjectState | null = null;

  /** Registered CoreEvent listeners. */
  private readonly listeners = new Set<(event: CoreEvent) => void>();

  constructor(deps: CoreEngineDependencies = {}) {
    this.renderer = deps.renderer ?? createFlatGlRenderer();
    this.planner = deps.planner ?? defaultPlanner;
  }

  // ── open ──────────────────────────────────────────────────────────────────

  /**
   * Load an image file and create a project containing a single "Original"
   * layer.  Any previously open project is silently discarded first.
   */
  async open(source: File): Promise<Project> {
    // Discard any previous project without emitting project.cleared.
    this.releaseState();

    const renderLayer = await this.renderer.createLayer(source);

    const projectId: ProjectId = generateId();
    // Project size starts at 0×0; GL dimensions will be confirmed in Phase 8.
    const size: Size = { width: 0, height: 0 };

    const originalModel = toLayerModel(renderLayer, {
      name: "Original",
      sourceKind: "original",
      zIndex: 0,
    });

    const project: Project = {
      id: projectId,
      name: source.name,
      size,
      layers: [originalModel],
      settings: { ...DEFAULT_SETTINGS },
    };

    this.state = {
      project,
      renderLayers: new Map([[renderLayer.id, renderLayer]]),
      originalLayerId: renderLayer.id,
    };

    this.emit({ type: "project.opened", projectId });
    return this.snapshot();
  }

  // ── separate ──────────────────────────────────────────────────────────────

  /**
   * Apply color separation to the currently open image.
   *
   * Steps:
   *  1. Remove any existing separation plates (Original is always kept).
   *  2. Compute histogram for smart-merge decisions (fallback: empty).
   *  3. Ask SeparationPlanner for a declarative SeparationPlan.
   *  4. Clone Original for each plate; apply its separation filter plus
   *     the legacy visibility/blend rules from SeparateLayerEffect:
   *       - white-family filters → layer.visible = false, no blend filter
   *       - all other filters    → layer.blendMode = linear-burn
   *  5. Execute smart-merge passes from the plan.
   *  6. Hide Original (legacy: source.visible = false post-separation).
   *  7. Rebuild the project layer list from surviving render layers.
   */
  async separate(settings: SeparationSettings): Promise<Project> {
    const state = this.requireState("separate");
    const { originalLayerId } = state;

    const originalRL = state.renderLayers.get(originalLayerId);
    if (!originalRL) {
      throw new Error(`@sfn-ink-suite/core: original render layer ${originalLayerId} is missing.`);
    }

    // 1. Remove previous plates; keep Original.
    this.removePlates(state);

    // 2. Histogram (best-effort; empty fallback preserves structural correctness).
    const histogram =
      tryComputeHistogram(this.renderer, originalRL, state.project.size) ?? emptyHistogram();

    // 3. Separation plan.
    const plan: SeparationPlan = this.planner.plan({
      sourceLayerId: originalLayerId,
      histogram,
      settings,
    });

    // 4. Clone Original for each plate; apply separation filter + legacy rules.
    const plateNameToRL = new Map<string, RenderLayer>();
    const plateModels: LayerModel[] = [];

    for (let i = 0; i < plan.plates.length; i++) {
      const plate = plan.plates[i]!;
      const plateRL = await this.renderer.clone(originalRL);

      const isWhiteFamily = WHITE_FAMILY_FILTER_KINDS.has(plate.filter.kind);
      const blendMode: BlendMode | undefined = isWhiteFamily ? undefined : "linear-burn";

      // Build the filter list for this plate.
      const filters: FilterSpec[] = [plate.filter];
      if (blendMode) {
        filters.push({ kind: "blend", mode: blendMode });
      }
      await this.renderer.applyFilters(plateRL, filters);

      // Visibility: white-family plates start hidden (SeparateLayerEffect recovery).
      const visible = !isWhiteFamily;
      this.renderer.setVisibility(plateRL, visible);

      state.renderLayers.set(plateRL.id, plateRL);
      plateNameToRL.set(plate.name, plateRL);

      plateModels.push(
        toLayerModel(plateRL, {
          name: plate.name,
          sourceKind: "plate",
          overlay: plate.overlay,
          zIndex: i + 1,
          blendMode,
        }),
      );
    }

    // 5. Smart-merge: merge sparse plates into their neighbours.
    for (const merge of plan.merges) {
      const sourceRL = plateNameToRL.get(merge.sourceName);
      const targetRL = plateNameToRL.get(merge.targetName);

      if (!sourceRL || !targetRL) {
        // Named plate not found (zero-bucket hue or already merged) — skip.
        continue;
      }

      await this.renderer.merge(sourceRL, targetRL, "linear-burn");
      state.renderLayers.delete(sourceRL.id);
      plateNameToRL.delete(merge.sourceName);
    }

    // 6. Hide Original (legacy: source.visible = false after separation).
    this.renderer.setVisibility(originalRL, false);

    // 7. Rebuild layer list: Original at z=0, surviving plates in plan order.
    const originalModel = toLayerModel(originalRL, {
      name: "Original",
      sourceKind: "original",
      zIndex: 0,
    });
    const survivingPlateModels = plateModels.filter((m) => state.renderLayers.has(m.id));

    state.project = {
      ...state.project,
      layers: [originalModel, ...survivingPlateModels],
      settings,
    };

    this.emit({ type: "effect.applied", effect: "separate" });
    return this.snapshot();
  }

  // ── reset ─────────────────────────────────────────────────────────────────

  /**
   * Remove all separation plates and restore the Original layer to its
   * pre-separation visibility.  Settings are preserved (the user is likely
   * about to re-separate with the same options).
   */
  async reset(): Promise<Project> {
    const state = this.requireState("reset");

    this.removePlates(state);

    const originalRL = state.renderLayers.get(state.originalLayerId);
    if (!originalRL) {
      throw new Error(
        `@sfn-ink-suite/core: original render layer ${state.originalLayerId} is missing.`,
      );
    }

    this.renderer.setVisibility(originalRL, true);

    const originalModel = toLayerModel(originalRL, {
      name: "Original",
      sourceKind: "original",
      zIndex: 0,
    });

    state.project = {
      ...state.project,
      layers: [originalModel],
    };

    return this.snapshot();
  }

  // ── clear ─────────────────────────────────────────────────────────────────

  /** Discard the current project and all its render layers. */
  clear(): void {
    if (!this.state) return;

    const { id: projectId } = this.state.project;
    this.releaseState();
    this.emit({ type: "project.cleared", projectId });
  }

  // ── destroy ───────────────────────────────────────────────────────────────

  /** Release all resources and permanently destroy the underlying renderer. */
  destroy(): void {
    const projectId = this.state?.project.id;

    this.releaseState();
    this.renderer.destroy();

    // Emit before clearing listeners so subscribers see the final event.
    if (projectId) {
      this.emit({ type: "project.destroyed", projectId });
    }

    this.listeners.clear();
  }

  // ── on ────────────────────────────────────────────────────────────────────

  /**
   * Subscribe to CoreEvents emitted by this engine.
   * Returns an unsubscribe function; call it once to stop receiving events.
   */
  on(listener: (event: CoreEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  // ── Phase 8+ stubs ────────────────────────────────────────────────────────

  async toggleGray(_enabled: boolean): Promise<Project> {
    return NOT_IMPLEMENTED_YET("toggleGray");
  }

  async setFilter(_layerId: LayerId, _filter: FilterSpec): Promise<void> {
    return NOT_IMPLEMENTED_YET("setFilter");
  }

  async removeFilter(_layerId: LayerId, _kind: FilterSpec["kind"]): Promise<void> {
    return NOT_IMPLEMENTED_YET("removeFilter");
  }

  setLayerVisibility(_layerId: LayerId, _visible: boolean): void {
    return NOT_IMPLEMENTED_YET("setLayerVisibility");
  }

  renameLayer(_layerId: LayerId, _name: string): void {
    return NOT_IMPLEMENTED_YET("renameLayer");
  }

  async mergeLayers(_sourceId: LayerId, _targetId: LayerId, _blendMode?: BlendMode): Promise<void> {
    return NOT_IMPLEMENTED_YET("mergeLayers");
  }

  async removeLayer(_layerId: LayerId): Promise<void> {
    return NOT_IMPLEMENTED_YET("removeLayer");
  }

  async exportLayer(_layerId: LayerId, _options: ImageExportOptions): Promise<Uint8Array> {
    return NOT_IMPLEMENTED_YET("exportLayer");
  }

  // ── Private helpers ───────────────────────────────────────────────────────

  /** Shallow-copy the current project so callers cannot mutate engine state. */
  private snapshot(): Project {
    const { project } = this.requireState("snapshot");
    return { ...project, layers: [...project.layers] };
  }

  /** Throws with a descriptive message when no project is open. */
  private requireState(fn: string): ProjectState {
    if (!this.state) {
      throw new Error(
        `@sfn-ink-suite/core: CoreEngine.${fn} requires an open project (call open() first).`,
      );
    }
    return this.state;
  }

  /**
   * Remove every render layer except the Original from the registry and
   * from the renderer.  Iterates a snapshot to avoid mutating the Map while
   * looping.
   */
  private removePlates(state: ProjectState): void {
    const toRemove = [...state.renderLayers.keys()].filter(
      (id) => id !== state.originalLayerId,
    );
    for (const id of toRemove) {
      const rl = state.renderLayers.get(id);
      if (rl) this.renderer.removeLayer(rl);
      state.renderLayers.delete(id);
    }
  }

  /**
   * Destroy all tracked render layers and null the project state.
   * Does NOT destroy the renderer itself — that is only done in destroy().
   * State is nulled first so any reentrant call is a no-op.
   */
  private releaseState(): void {
    if (!this.state) return;
    const layers = [...this.state.renderLayers.values()];
    this.state = null;
    for (const rl of layers) {
      this.renderer.removeLayer(rl);
    }
  }

  /** Fan-out a CoreEvent to every registered listener. */
  private emit(event: CoreEvent): void {
    for (const fn of this.listeners) {
      fn(event);
    }
  }
}

export function createCoreEngine(deps?: CoreEngineDependencies): CoreEngine {
  return new FlatGlCoreEngine(deps ?? {});
}
