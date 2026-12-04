import type { Pt } from './geometry';

/** A traced / extracted contour on one focus frame. Coordinates are frame-local. */
export type Contour = {
  id: string;
  frameId: string;
  /** Index of the owning frame inside the loaded stack (frame order). */
  frameIndex: number;
  /**
   * Layer coordinate of the focal plane. Equal to frameIndex for a complete
   * stack; a stack with missing shots uses e.g. [0, 1, 3, 4] so drift budget
   * across a gap scales with the number of skipped layers.
   */
  layer: number;
  name: string;
  points: Pt[];
  /** Pixel area measured by scanline rasterization of the polygon. */
  area: number;
  /** Area-weighted centroid in frame-local coordinates. */
  centroid: Pt;
  source: 'trace' | 'detect' | 'scenario';
  /** Frame pixel dimensions (defaults to the loaded reference frame). */
  width?: number;
  height?: number;
};

export type CountParams = {
  /** Allowed center drift (px) per adjacent focal layer. */
  driftPerLayer: number;
  /** Minimum visible area of a single particle (px^2). */
  areaMin: number;
  /** Maximum visible area of a single particle (px^2). */
  areaMax: number;
};

export type PairKind = 'same' | 'separate';

/** User-confirmed relation between two contours. */
export type PairConstraint = {
  id: string;
  a: string;
  b: string;
  kind: PairKind;
};

/** One particle identity: an ordered chain of contour ids across layers. */
export type TrackWitness = {
  id: string;
  contourIds: string[];
};

export type ContourAllocation = {
  contourId: string;
  area: number;
  /** Number of tracks (particles) jointly explaining this contour. */
  multiplicity: number;
  /** Lower bound on multiplicity from union <= sum of per-particle maxima. */
  minMultiplicity: number;
  /** Sum of the anchor areas of the covering tracks. */
  anchorSum: number;
  /** Overlap pixels that the allocation requires (shared pixels counted once). */
  overlapRequired: number;
  /** Geometrically allocable overlap area from the tracks' footprints. */
  overlapRoom: number;
  feasible: boolean;
  reason?: string;
};

export type Assignment = {
  tracks: TrackWitness[];
  /** contourId -> number of tracks covering it. */
  cover: Record<string, number>;
  allocations: Record<string, ContourAllocation>;
  /** Human-readable per-link drift checks across gaps. */
  linkChecks: LinkCheck[];
};

export type LinkCheck = {
  from: string;
  to: string;
  gap: number;
  distance: number;
  budget: number;
  ok: boolean;
};

export type Conflict = {
  code:
    | 'AREA_TOO_SMALL'
    | 'MULTIPLICITY'
    | 'OVERLAP_BUDGET'
    | 'DRIFT'
    | 'PAIR_SAME_UNREACHABLE'
    | 'PAIR_CONTRADICTION'
    | 'NO_CONTOURS';
  message: string;
  contourIds?: string[];
  pairIds?: string[];
};

export type SolveSuccess = {
  ok: true;
  /** Provable minimum number of distinct particles. */
  lower: number;
  /** Provable maximum number of distinct particles. */
  upper: number;
  minAssignment: Assignment;
  maxAssignment: Assignment;
  /** All distinct feasible counts found (for the range bar). */
  counts: number[];
  /** Number of DFS states explored (transparency / performance). */
  explored: number;
  /** True if the search hit its safety cap (bounds then are not certified). */
  truncated: boolean;
};

export type SolveFailure = {
  ok: false;
  conflicts: Conflict[];
};

export type SolveResult = SolveSuccess | SolveFailure;

export type EndpointKind = 'lower' | 'upper';
