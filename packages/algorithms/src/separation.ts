/**
 * Legacy InkSeps separation planner — restored from recovered SeparateCanvasEffect.
 *
 * Plate stacks (index 0 = bottom of layer stack):
 *
 *   6-color:
 *     WhiteBase · Red · Yellow · Green · Cyan · Blue · Magenta
 *     · [Gray] · Black · White
 *
 *   12-color:
 *     WhiteBase · Red · Orange · Yellow · Lime · Green · Mint
 *     · Cyan · Azure · Blue · Violet · Magenta · Rose · [Gray] · Black · White
 *
 * Smart-merge rules (settings.smartMerge === true):
 *   - Hue plates with histogram split === 0 are dropped from the plate list.
 *   - Hue plates with 0 < split ≤ smartMergeThreshold are emitted as MergePlan
 *     entries, targeting the immediate previous hue (wrapping first→last).  If
 *     the immediate previous hue was removed (split === 0), the immediate next
 *     hue (wrapping last→first) is used as fallback.
 *   - Non-hue plates (WhiteBase, Black, White, Gray) are never dropped or merged
 *     by hue-split rules.
 *
 * References: docs/separation-engine.md §6-Color Separation, §Smart Merge
 */

import type {
  FilterSpec,
  HueName,
  MergePlan,
  PlatePlan,
  RGBA,
  SeparationPlan,
  SeparationPlanner,
} from "@sfn-ink-suite/contracts";
import { SIX_HUE_NAMES, TWELVE_HUE_NAMES } from "@sfn-ink-suite/contracts";
import { generateId } from "@sfn-ink-suite/shared";

// ─── Overlay color table ──────────────────────────────────────────────────────
// White and WhiteBase have no overlay color (legacy: overlayRgba = false).
// They are absent from this map; the planner sets overlay = false for those plates.

const OVERLAY: Readonly<Partial<Record<string, RGBA>>> = {
  Red:      [1, 0, 0, 1],
  Orange:   [1, 0.5, 0, 1],
  Yellow:   [1, 1, 0, 1],
  Lime:     [0.5, 1, 0, 1],
  Green:    [0, 1, 0, 1],
  Mint:     [0, 1, 0.5, 1],
  Cyan:     [0, 1, 1, 1],
  Azure:    [0, 0.5, 1, 1],
  Blue:     [0, 0, 1, 1],
  Violet:   [0.5, 0, 1, 1],
  Magenta:  [1, 0, 1, 1],
  Rose:     [1, 0, 0.5, 1],
  Gray:     [0.5, 0.5, 0.5, 1],
  Black:    [0, 0, 0, 1],
  // White:    omitted (no overlay)
  // WhiteBase: omitted (no overlay)
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makePlate(name: string, filter: FilterSpec): PlatePlan {
  const plate: PlatePlan = {
    id: generateId(),
    name,
    filter,
    visible: true,
    blendMode: "normal",
  };
  const overlay = OVERLAY[name];
  plate.overlay = overlay !== undefined ? overlay : false;
  return plate;
}

// ─── Smart-merge computation ──────────────────────────────────────────────────

/**
 * Compute merge plans from the full ordered hue-name list and their histogram
 * split values, following the recovered smartMergeHueSplits behavior:
 *
 *   for each hue at index i where split > 0 AND (split ≤ threshold OR split === 2):
 *     target = immediate previous hue (wrapping), if its split > 0
 *     else  = immediate next hue (wrapping), if its split > 0
 *     else  = no merge emitted
 *
 * Legacy special rule: split === 2 always triggers a merge, even when
 * threshold is 0 or 1.
 */
function computeMerges(
  hueNames: readonly HueName[],
  splits: readonly number[],
  threshold: number,
): MergePlan[] {
  const n = hueNames.length;
  const merges: MergePlan[] = [];

  for (let i = 0; i < n; i++) {
    const split = splits[i] ?? 0;
    if (!(split > 0 && (split <= threshold || split === 2))) continue;

    const sourceName = hueNames[i]!;

    // Preference: immediate previous (wraps index 0 → n-1)
    const prevIdx = (i - 1 + n) % n;
    if ((splits[prevIdx] ?? 0) > 0) {
      merges.push({ sourceName, targetName: hueNames[prevIdx]! });
      continue;
    }

    // Fallback: immediate next (wraps index n-1 → 0)
    const nextIdx = (i + 1) % n;
    if ((splits[nextIdx] ?? 0) > 0) {
      merges.push({ sourceName, targetName: hueNames[nextIdx]! });
    }
  }

  return merges;
}

// ─── Planner ─────────────────────────────────────────────────────────────────

export const separationPlanner: SeparationPlanner = {
  plan({ sourceLayerId, histogram, settings }): SeparationPlan {
    const { colors, includeGray, smartMerge, smartMergeThreshold } = settings;

    if (colors !== 6 && colors !== 12) {
      throw new Error(
        `@sfn-ink-suite/algorithms: unsupported separation mode "${String(colors)}". ` +
        `Only 6 and 12 are supported.`,
      );
    }

    const hueNames = colors === 6 ? SIX_HUE_NAMES : TWELVE_HUE_NAMES;
    const arc: 30 | 60 = colors === 6 ? 60 : 30;
    const splits: readonly number[] =
      colors === 6 ? histogram.sixHueSplits : histogram.twelveHueSplits;

    const plates: PlatePlan[] = [];

    // ── 1. WhiteBase (always first) ──────────────────────────────────────────
    plates.push(makePlate(
      "WhiteBase",
      { kind: "separate-whitebase", quadtone: includeGray },
    ));

    // ── 2. Hue plates ────────────────────────────────────────────────────────
    // When smartMerge is enabled, hue plates with a histogram split of exactly
    // zero are dropped before any layer objects are created (recovered behavior:
    // "remove zero split hue filters/names" precedes clone/effect creation).
    for (let i = 0; i < hueNames.length; i++) {
      const hue = hueNames[i]!;
      if (smartMerge && (splits[i] ?? 0) === 0) continue;

      plates.push(makePlate(
        hue,
        { kind: "separate-hue", hue, arc, quadtone: false },
      ));
    }

    // ── 3. Gray (immediately before Black, only when includeGray is true) ────
    if (includeGray) {
      plates.push(makePlate(
        "Gray",
        { kind: "separate-gray", quadtone: false },
      ));
    }

    // ── 4. Black ─────────────────────────────────────────────────────────────
    plates.push(makePlate(
      "Black",
      { kind: "separate-black", quadtone: includeGray },
    ));

    // ── 5. White (always last) ───────────────────────────────────────────────
    plates.push(makePlate(
      "White",
      { kind: "separate-white", quadtone: false },
    ));

    // ── 6. Smart-merge plans ─────────────────────────────────────────────────
    const merges: MergePlan[] = smartMerge
      ? computeMerges(hueNames, splits, smartMergeThreshold)
      : [];

    return { sourceLayerId, plates, merges };
  },
};
