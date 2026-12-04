import { Microscope } from 'lucide-react';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { CompositeCanvas, useComposite } from '../features/composite';
import { ExportButton } from '../features/export';
import { FocusPlaneCanvas, InspectionPanel, type InspectionMode } from '../features/inspection';
import { regionFromSelection, RegionOverlay, RegionPanel } from '../features/regions';
import { SequencePanel } from '../features/sequence';
import { origin } from '../shared/document';
import { emptyStack, stackReducer } from '../app/stackReducer';
import { Viewport } from '../app/Viewport';
import {
  CountingPanel, CountingStage, useCountingBench, renderScenarioFrames,
  SCENARIOS, MISSING_GAP_SCENARIO, type ScenarioSeed,
} from '../features/counting';

type ViewMode = 'counting' | 'composite' | 'inspection' | 'sources';

export function Workspace() {
  const [stack, dispatch] = useReducer(stackReducer, emptyStack);
  const [mode, setMode] = useState<ViewMode>('counting');
  const [inspection, setInspection] = useState<InspectionMode>('overlay');
  const [selectionFrame, setSelectionFrame] = useState<string>();
  const [scenarioBusy, setScenarioBusy] = useState<string>('');
  const [scenarioId, setScenarioId] = useState<string>(MISSING_GAP_SCENARIO.id);
  const scenarioTicket = useRef(0);

  const bench = useCountingBench(stack.offsets);

  const reference = stack.frames[0];
  const active = stack.frames.find(frame => frame.id === stack.activeId);
  const activeIndex = stack.frames.findIndex(frame => frame.id === stack.activeId);
  const offset = active ? stack.offsets[active.id] ?? origin : origin;
  const editing = !!active && selectionFrame === active.id;
  const { value, previous, pending, error } = useComposite(stack);
  const coverage = value && value.covered / (value.width * value.height);

  const loadScenario = useCallback(async (seed: ScenarioSeed) => {
    const ticket = ++scenarioTicket.current;
    setScenarioBusy(seed.id);
    try {
      const frames = await renderScenarioFrames(seed);
      if (ticket !== scenarioTicket.current) return;
      dispatch({ type: 'replace', frames });
      bench.loadSeed(seed);
      setScenarioId(seed.id);
      setMode('counting');
    } catch (cause) {
      console.error('示例加载失败', cause);
    } finally {
      if (ticket === scenarioTicket.current) setScenarioBusy('');
    }
  }, [bench]);

  // Boot the headline missing-frame example so the counting bench is alive on
  // first paint (the sequence panel no longer auto-loads the calcite stack).
  useEffect(() => {
    void loadScenario(MISSING_GAP_SCENARIO);
    return () => { scenarioTicket.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSequenceCommand = useCallback((command: Parameters<typeof dispatch>[0]) => {
    if (command.type === 'select') {
      setSelectionFrame(undefined);
      if (mode === 'counting') bench.setStageView('frame');
      else setMode('inspection');
    }
    if (command.type === 'replace') {
      setSelectionFrame(undefined);
      bench.clearContours();
    }
    dispatch(command);
  }, [mode, bench]);

  const openContourFrame = useCallback((frameId: string) => {
    dispatch({ type: 'select', id: frameId });
    bench.setStageView('frame');
  }, [bench]);

  const title = mode === 'counting'
    ? '计数台 · 沿焦序列核对颗粒身份'
    : mode === 'inspection' ? active?.name ?? '焦平面'
      : mode === 'sources' ? '像素来源' : '焦点合成';

  return <div className="workspace">
    <header className="masthead">
      <div className="brand"><span className="brand-symbol"><Microscope size={23} strokeWidth={1.65} /></span>
        <div><h1>焦栈 · 颗粒计数台</h1><p>焦点序列身份核对 · 合并轮廓面积分配 · 可证计数区间</p></div>
      </div>
      <ExportButton value={value} sourceName={reference?.name} />
    </header>
    <main className="work-area">
      <SequencePanel stack={stack} dispatch={handleSequenceCommand} />
      <Viewport size={reference} title={title} mode={mode} setMode={setMode} pending={pending} error={error} editing={editing}>
        {mode === 'counting' && (
          <CountingStage
            bench={bench}
            composite={value ?? previous}
            activeFrame={active}
            frameIndex={Math.max(0, activeIndex)}
            offsets={stack.offsets}
          />
        )}
        {mode !== 'counting' && reference && active && (mode === 'inspection'
          ? <FocusPlaneCanvas reference={reference} active={active} offset={offset} mode={inspection} />
          : <CompositeCanvas value={value ?? previous} sourceMap={mode === 'sources'} />)}
        {mode !== 'counting' && reference && <RegionOverlay key={reference.id} size={reference} regions={stack.regions} editing={editing}
          add={bounds => {
            if (!active) return;
            dispatch({ type: 'region.add', region: regionFromSelection(bounds, active) });
            setSelectionFrame(undefined);
            setMode('composite');
          }} />}
      </Viewport>
      {mode === 'counting' ? (
        <CountingPanel
          bench={bench}
          composite={value ?? previous}
          scenarioTitle={SCENARIOS.find(s => s.id === scenarioId)?.title ?? '自定义焦序列'}
          scenarioId={scenarioId}
          onLoadScenario={seed => void loadScenario(seed)}
          scenarioBusy={!!scenarioBusy}
          onOpenContourFrame={openContourFrame}
        />
      ) : (
        <aside className="tools" aria-label="检查与区域工具">
          <InspectionPanel active={active} reference={reference} offset={offset} mode={inspection} dispatch={dispatch}
            inspect={next => { setInspection(next); setMode('inspection'); }} />
          <RegionPanel stack={stack} active={active} value={value} editing={editing} dispatch={dispatch}
            toggle={() => setSelectionFrame(editing ? undefined : active?.id)} />
        </aside>
      )}
    </main>
    <footer className="workspace-footer">
      <span className="mono">FOCAL STACK · COUNTING BENCH</span>
      <span>{stack.frames.length} 张照片 <span className="divider">/</span> {mode === 'counting' ? `${bench.contours.length} 个轮廓 · 约束 ${bench.constraints.length} 条` : `${stack.regions.length} 个区域`}</span>
      <span className="coverage">{bench.displayed ? `可证计数 ${bench.displayed.lower}–${bench.displayed.upper}` : coverage === undefined ? '—' : `像素覆盖 ${(coverage * 100).toFixed(1)}%`}</span>
    </footer>
  </div>;
}
