export { CountingStage } from './ui/CountingStage';
export { CountingPanel } from './ui/CountingPanel';
export { useCountingBench } from './model/useCountingBench';
export { renderScenarioFrames } from './model/scenarioFrames';
export { SCENARIOS, MISSING_GAP_SCENARIO, MERGE_SPLIT_SCENARIO, buildScenarioContours } from './model/scenario';
export type { ScenarioSeed, FrameSpec, BlobSpec } from './model/scenario';
export { solveCounting, checkNearestGrouping, pairCandidates } from './model/solver';
export type { CountingBench } from './model/useCountingBench';
export type { Contour, CountParams, PairConstraint, SolveResult, SolveSuccess, Assignment, EndpointKind } from './model/types';
