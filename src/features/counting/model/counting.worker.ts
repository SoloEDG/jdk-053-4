import { solveCounting, type OffsetMap } from './solver';
import type { Contour, CountParams, PairConstraint, SolveResult } from './types';

export type CountingRequest = {
  revision: number;
  contours: Contour[];
  params: CountParams;
  constraints: PairConstraint[];
  offsets: OffsetMap;
};

export type CountingResponse = { revision: number; result: SolveResult };

self.onmessage = (event: MessageEvent<CountingRequest>) => {
  const request = event.data;
  try {
    const result = solveCounting(request.contours, request.params, request.constraints, request.offsets);
    self.postMessage({ revision: request.revision, result } satisfies CountingResponse);
  } catch (cause) {
    self.postMessage({
      revision: request.revision,
      result: {
        ok: false,
        conflicts: [{ code: 'MULTIPLICITY', message: `求解器异常：${cause instanceof Error ? cause.message : String(cause)}` }],
      },
    } satisfies CountingResponse);
  }
};
