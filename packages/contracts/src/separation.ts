import type { BlendMode, LayerId, Point, RGBA } from "./primitives";
import type { Histogram, HueName } from "./histogram";

export interface SeparationSettings {
  colors: 6 | 12;
  includeGray: boolean;
  smartMerge: boolean;
  smartMergeThreshold: number; // default 2
}

// Closed, serializable union reconciled with filter-system.md.
// Halftoning is intentionally absent (Decision 2, blueprint Section 10).
export type FilterSpec =
  | { kind: "overlay"; rgba: RGBA }
  | { kind: "saturation"; value: number } // -1..1, UI maps -100..100 by /100
  | { kind: "levels"; minInput: number; gamma: number; maxInput: number; minOutput: number; maxOutput: number }
  | { kind: "curves"; nodes: Point[]; linear: boolean }
  | { kind: "separate-hue"; hue: HueName; arc: 30 | 60; quadtone: boolean }
  | { kind: "separate-black" | "separate-gray" | "separate-white" | "separate-whitebase"; quadtone: boolean }
  | { kind: "blend"; mode: BlendMode };

export interface PlatePlan {
  id: LayerId;
  name: string;
  filter: FilterSpec;
  overlay?: RGBA | false;
  visible: boolean;
  blendMode?: BlendMode;
}

export interface MergePlan {
  sourceName: string;
  targetName: string;
}

export interface SeparationPlan {
  sourceLayerId: LayerId;
  plates: PlatePlan[];
  merges: MergePlan[];
}

// Pure: takes a histogram and produces a plan but does not merge layers
// itself. Merge *execution* belongs to core, because it requires real
// layer objects.
export interface SeparationPlanner {
  plan(input: {
    sourceLayerId: LayerId;
    histogram: Histogram;
    settings: SeparationSettings;
  }): SeparationPlan;
}
