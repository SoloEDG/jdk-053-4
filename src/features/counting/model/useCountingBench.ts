import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Pt } from './geometry';
import { buildScenarioContours, type ScenarioSeed } from './scenario';
import type { CountingRequest, CountingResponse } from './counting.worker';
import type {
  Contour,
  CountParams,
  EndpointKind,
  PairConstraint,
  PairKind,
  SolveResult,
  SolveSuccess,
} from './types';

export const DEFAULT_PARAMS: CountParams = { driftPerLayer: 30, areaMin: 800, areaMax: 4000 };

export type PairPick = { kind: PairKind; aId: string } | null;
export type StageView = 'composite' | 'frame';

export function useCountingBench(offsets: Record<string, Pt>) {
  const [contours, setContours] = useState<Contour[]>([]);
  const [params, setParams] = useState<CountParams>(DEFAULT_PARAMS);
  const [constraints, setConstraints] = useState<PairConstraint[]>([]);
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [endpoint, setEndpoint] = useState<EndpointKind>('lower');
  const [stageView, setStageView] = useState<StageView>('composite');
  const [traceMode, setTraceMode] = useState(false);
  const [pairPick, setPairPick] = useState<PairPick>(null);

  const [result, setResult] = useState<SolveResult | undefined>(undefined);
  const [lastGood, setLastGood] = useState<SolveSuccess | undefined>(undefined);
  const [conflict, setConflict] = useState<Extract<SolveResult, { ok: false }> | undefined>(undefined);
  const [pending, setPending] = useState(false);

  const workerRef = useRef<Worker | null>(null);
  const revisionRef = useRef(0);

  useEffect(() => {
    const worker = new Worker(new URL('./counting.worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;
    worker.addEventListener('message', (event: MessageEvent<CountingResponse>) => {
      if (event.data.revision !== revisionRef.current) return;
      setPending(false);
      const next = event.data.result;
      setResult(next);
      if (next.ok) {
        setLastGood(next);
        setConflict(undefined);
      } else {
        // Keep the previous certified conclusion; surface the new conflict.
        setConflict(next);
      }
    });
    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  // Debounced solve whenever annotations / parameters / alignment change.
  useEffect(() => {
    if (contours.length === 0) {
      revisionRef.current++;
      setPending(false);
      setResult(undefined);
      setLastGood(undefined);
      setConflict(undefined);
      return;
    }
    const revision = ++revisionRef.current;
    setPending(true);
    const timer = window.setTimeout(() => {
      const request: CountingRequest = {
        revision,
        contours,
        params,
        constraints,
        offsets,
      };
      workerRef.current?.postMessage(request);
    }, 140);
    return () => window.clearTimeout(timer);
  }, [contours, params, constraints, offsets]);

  const updateParams = useCallback((patch: Partial<CountParams>) => {
    setParams(previous => ({ ...previous, ...patch }));
  }, []);

  const addContour = useCallback((contour: Contour) => {
    setContours(previous => [...previous, contour]);
    setSelectedId(contour.id);
  }, []);

  const removeContour = useCallback((id: string) => {
    setContours(previous => previous.filter(c => c.id !== id));
    setConstraints(previous => previous.filter(k => k.a !== id && k.b !== id));
    setSelectedId(current => (current === id ? undefined : current));
    setPairPick(null);
  }, []);

  const addConstraint = useCallback((kind: PairKind, a: string, b: string) => {
    if (a === b) return;
    setConstraints(previous => {
      if (previous.some(k => k.kind === kind && ((k.a === a && k.b === b) || (k.a === b && k.b === a)))) return previous;
      return [...previous, { id: crypto.randomUUID(), a, b, kind }];
    });
    setPairPick(null);
  }, []);

  const removeConstraint = useCallback((id: string) => {
    setConstraints(previous => previous.filter(k => k.id !== id));
  }, []);

  const undoLastConstraint = useCallback(() => {
    setConstraints(previous => previous.slice(0, -1));
  }, []);

  const beginPairPick = useCallback((kind: PairKind, aId: string) => {
    setPairPick({ kind, aId });
    setTraceMode(false);
    setStageView('composite');
  }, []);

  const cancelPairPick = useCallback(() => setPairPick(null), []);

  const clearSelection = useCallback(() => setSelectedId(undefined), []);
  const selectContour = useCallback((id?: string) => setSelectedId(id), []);

  const handleContourClick = useCallback((id: string) => {
    if (pairPick) {
      if (pairPick.aId !== id) addConstraint(pairPick.kind, pairPick.aId, id);
      else setPairPick(null);
      return;
    }
    setSelectedId(id);
  }, [pairPick, addConstraint]);

  const loadSeed = useCallback((seed: ScenarioSeed) => {
    setContours(buildScenarioContours(seed));
    setParams({ ...seed.params });
    setConstraints([]);
    setSelectedId(undefined);
    setPairPick(null);
    setEndpoint('lower');
    setStageView('composite');
    setTraceMode(false);
    setConflict(undefined);
    setResult(undefined);
    setLastGood(undefined);
  }, []);

  const clearContours = useCallback(() => {
    setContours([]);
    setConstraints([]);
    setSelectedId(undefined);
    setPairPick(null);
  }, []);

  const selectedContour = useMemo(() => contours.find(c => c.id === selectedId), [contours, selectedId]);

  // The displayed conclusion is the last certified success; a failed
  // recomputation leaves it on screen while the conflict is reported.
  const displayed: SolveSuccess | undefined = lastGood;

  return {
    contours, params, constraints, selectedId, selectedContour, offsets,
    endpoint, setEndpoint, stageView, setStageView, traceMode, setTraceMode,
    pairPick, conflict, pending, result, displayed,
    updateParams, addContour, removeContour, addConstraint, removeConstraint,
    undoLastConstraint, beginPairPick, cancelPairPick, clearSelection, selectContour, handleContourClick,
    loadSeed, clearContours,
  };
}

export type CountingBench = ReturnType<typeof useCountingBench>;
