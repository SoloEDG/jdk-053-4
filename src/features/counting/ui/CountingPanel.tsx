import { useMemo, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Download, GitBranch, Link2, Loader2,
  Sparkles, Split, Trash2, X,
} from 'lucide-react';
import type { Composite } from '../../../shared/document';
import { deliverDownload } from '../../export/model/download';
import { pairCandidates, checkNearestGrouping } from '../model/solver';
import { SCENARIOS, type ScenarioSeed } from '../model/scenario';
import type { CountingBench } from '../model/useCountingBench';
import { exportCountMap } from './exportCountMap';
import { TRACK_COLORS } from './CountingStage';

function labelOf(id: string, contours: { id: string }[]) {
  const i = contours.findIndex(c => c.id === id);
  return i >= 0 ? `#${i + 1}` : id.slice(0, 6);
}

function NumberField({ label, value, min, step, suffix, onChange }: {
  label: string; value: number; min: number; step: number; suffix?: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="param-field">
      <span>{label}{suffix && <em>{suffix}</em>}</span>
      <input
        type="number" inputMode="numeric" min={min} step={step} value={Number.isFinite(value) ? value : ''}
        onChange={event => { const v = event.currentTarget.valueAsNumber; if (Number.isFinite(v)) onChange(v); }}
      />
    </label>
  );
}

export function CountingPanel({ bench, composite, scenarioTitle, scenarioId, onLoadScenario, scenarioBusy, onOpenContourFrame }: {
  bench: CountingBench;
  composite?: Composite;
  scenarioTitle: string;
  scenarioId: string;
  onLoadScenario: (seed: ScenarioSeed) => void;
  scenarioBusy: boolean;
  onOpenContourFrame: (frameId: string) => void;
}) {
  const [exporting, setExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState('');

  const candidates = useMemo(
    () => pairCandidates(bench.contours, bench.params, bench.offsets),
    [bench.contours, bench.params, bench.offsets],
  );
  const nearest = useMemo(
    () => checkNearestGrouping(bench.contours, bench.params, bench.offsets),
    [bench.contours, bench.params, bench.offsets],
  );

  const displayed = bench.displayed;
  const selected = bench.selectedContour;

  async function handleExport() {
    if (exporting) return;
    setExporting(true);
    setExportStatus('');
    try {
      const blob = await exportCountMap(bench, composite, scenarioTitle);
      deliverDownload(blob, `count-map-${scenarioId}`);
      setExportStatus('计数图 PNG 已导出（含未定范围）');
    } catch (cause) {
      setExportStatus(cause instanceof Error ? cause.message : '导出失败');
    } finally {
      setExporting(false);
      window.setTimeout(() => setExportStatus(''), 4000);
    }
  }

  return (
    <aside className="tools counting-panel" aria-label="颗粒身份计数台">
      <section className="tool-section count-section">
        <div className="panel-heading"><Sparkles size={16} /><h2>计数台 · 身份核对</h2></div>
        <p className="panel-message">沿焦序列核对轮廓身份：合并轮廓可由多颗共同解释，共享像素只计一次。</p>
        <div className="scenario-buttons">
          {SCENARIOS.map(seed => (
            <button key={seed.id} type="button" className={`outlined scenario-button${scenarioId === seed.id ? ' active' : ''}`}
              disabled={scenarioBusy} onClick={() => onLoadScenario(seed)} title={seed.tagline}>
              {scenarioBusy && scenarioId === seed.id ? <Loader2 size={14} className="spin" /> : <GitBranch size={14} />}
              <span>{seed.id === 'missing-gap' ? '缺拍示例：最近配对面积冲突' : '合并—分开：5 焦层全帧'}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="tool-section count-section">
        <div className="form-caption"><span>核对参数</span><span className="mono">约束模型</span></div>
        <div className="param-grid">
          <NumberField label="中心漂移" suffix="px / 层" value={bench.params.driftPerLayer} min={1} step={1}
            onChange={v => bench.updateParams({ driftPerLayer: Math.max(1, Math.round(v)) })} />
          <NumberField label="面积下限" suffix="px²" value={bench.params.areaMin} min={1} step={50}
            onChange={v => bench.updateParams({ areaMin: Math.max(1, Math.round(v)) })} />
          <NumberField label="面积上限" suffix="px²" value={bench.params.areaMax} min={1} step={50}
            onChange={v => bench.updateParams({ areaMax: Math.max(1, Math.round(v)) })} />
        </div>
        <p className="param-hint">缺拍跨层时漂移预算按层距倍数累加；面积区间用于合并轮廓的像素分配与重叠核算。</p>
      </section>

      <section className="tool-section count-section">
        <div className="panel-heading"><GitBranch size={16} /><h2>整片计数上下界</h2>
          {bench.pending && <Loader2 size={14} className="spin count-pending" />}
        </div>

        {displayed ? (
          <>
            <div className="bounds-card">
              <div className="bounds-range mono">
                <span className="bounds-lower">{displayed.lower}</span>
                <span className="bounds-dash">–</span>
                <span className="bounds-upper">{displayed.upper}</span>
              </div>
              <div className="bounds-caption">可证颗粒数区间 · 两端均有可实现归属</div>
              <div className="bounds-meta mono">
                穷举 {displayed.counts.length} 种计数 · {displayed.explored} 个关系组合
                {displayed.truncated && <span className="warn-text"> · 触及枚举上限</span>}
              </div>
              <div className="segmented endpoint-switch">
                <button type="button" aria-pressed={bench.endpoint === 'lower'} onClick={() => bench.setEndpoint('lower')}>下界归属 {displayed.lower}</button>
                <button type="button" aria-pressed={bench.endpoint === 'upper'} onClick={() => bench.setEndpoint('upper')}>上界归属 {displayed.upper}</button>
              </div>
            </div>

            {bench.conflict && (
              <div className="conflict-banner" role="alert">
                <AlertTriangle size={15} />
                <div className="conflict-body">
                  <strong>新确认组合无解，已保留上次结论 [{displayed.lower}–{displayed.upper}]</strong>
                  {bench.conflict.conflicts.slice(0, 2).map((c, i) => <p key={i}>{c.message}</p>)}
                  <button type="button" className="text-button conflict-undo" onClick={bench.undoLastConstraint}><X size={13} /> 撤销最近一条确认后重算</button>
                </div>
              </div>
            )}
          </>
        ) : (
          <div className="bounds-empty">
            {bench.conflict ? (
              <div className="conflict-banner" role="alert">
                <AlertTriangle size={15} />
                <div className="conflict-body">
                  <strong>当前参数下没有相容结果</strong>
                  {bench.conflict.conflicts.slice(0, 3).map((c, i) => <p key={i}>{c.message}</p>)}
                </div>
              </div>
            ) : (
              <p className="panel-message">在原片上描出轮廓（或载入示例）后，这里会给出可证计数上下界。</p>
            )}
          </div>
        )}
      </section>

      <section className="tool-section count-section">
        <div className="panel-heading"><Link2 size={16} /><h2>两端身份归属</h2></div>
        {selected ? (
          <div className="selected-detail">
            <div className="selected-title"><span className="region-index">{labelOf(selected.id, bench.contours)}</span>
              <span title={selected.name}>{selected.name}</span></div>
            <div className="mono selected-meta">面积 {selected.area} px² · 中心 ({Math.round(selected.centroid.x)}, {Math.round(selected.centroid.y)}) · 第 {selected.layer + 1} 层</div>
            {(['lower', 'upper'] as const).map(kind => {
              const a = displayed ? (kind === 'lower' ? displayed.minAssignment : displayed.maxAssignment) : undefined;
              const tracks = a?.tracks.filter(t => t.contourIds.includes(selected.id)) ?? [];
              return (
                <div key={kind} className="endpoint-chain">
                  <span className="endpoint-tag">{kind === 'lower' ? '下界方案' : '上界方案'}</span>
                  {tracks.length === 0 ? <span className="muted">未出现</span> : tracks.map(t => {
                    const ti = a!.tracks.indexOf(t);
                    return (
                      <span key={t.id} className="chain-track" style={{ borderColor: TRACK_COLORS[ti % TRACK_COLORS.length] }}>
                        <i style={{ background: TRACK_COLORS[ti % TRACK_COLORS.length] }} />
                        {t.contourIds.map(id => labelOf(id, bench.contours)).join(' → ')}
                      </span>
                    );
                  })}
                </div>
              );
            })}
            <div className="pair-actions">
              <button type="button" className="outlined" onClick={() => bench.beginPairPick('same', selected.id)}><Link2 size={14} /> 确认与另一对同颗</button>
              <button type="button" className="outlined danger-outline" onClick={() => bench.beginPairPick('separate', selected.id)}><Split size={14} /> 确认两颗必分</button>
            </div>
            {bench.pairPick && (
              <p className="pair-pick-hint">已选 {labelOf(bench.pairPick.aId, bench.contours)}，请在合成图上点击另一个轮廓；<button type="button" className="text-button" onClick={bench.cancelPairPick}>取消</button></p>
            )}
          </div>
        ) : (
          <p className="panel-message">点击合成图或下方轮廓清单中的任意轮廓，可对照它在下界 / 上界方案中的身份链；随后可强制确认「同颗」或「必分」并重算。</p>
        )}

        {bench.constraints.length > 0 && (
          <ol className="constraint-list">
            {bench.constraints.map(k => (
              <li key={k.id}>
                <span className={`constraint-kind ${k.kind}`}>{k.kind === 'same' ? <Link2 size={12} /> : <Split size={12} />}{k.kind === 'same' ? '同颗' : '必分'}</span>
                <span className="mono">{labelOf(k.a, bench.contours)} ↔ {labelOf(k.b, bench.contours)}</span>
                <button type="button" className="icon-button" aria-label="删除确认" onClick={() => bench.removeConstraint(k.id)}><Trash2 size={13} /></button>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="tool-section count-section">
        <div className="panel-heading"><CheckCircle2 size={16} /><h2>最近配对核对</h2><span className="count">{candidates.length} 条邻接</span></div>
        <ol className="pair-table">
          {candidates.map((c, i) => (
            <li key={`${c.fromId}-${c.toId}-${i}`} className={c.crossGap ? 'cross-gap' : ''}>
              <span className="pair-names" title={`${c.fromName} → ${c.toName}`}>{labelOf(c.fromId, bench.contours)} → {labelOf(c.toId, bench.contours)}</span>
              {c.crossGap && <span className="gap-tag">缺拍跨 {c.gap} 层</span>}
              <span className={`mono pair-drift ${c.ok ? 'ok' : 'bad'}`}>{c.distance}/{c.budget}px</span>
              <span className={`pair-flag ${c.ok ? 'ok' : 'bad'}`}>{c.ok ? '✓' : '✗'}</span>
            </li>
          ))}
        </ol>
        {nearest.conflicts.length > 0 ? (
          <div className="pair-audit warn">
            <AlertTriangle size={14} />
            <p>{nearest.conflicts[0].message}</p>
          </div>
        ) : bench.contours.length > 0 ? (
          <div className="pair-audit ok"><CheckCircle2 size={14} /><p>最近配对组合通过漂移与面积分配核对。</p></div>
        ) : null}
        <p className="param-hint">逐条配对都满足漂移，并不保证整组归属在面积上相容；冲突会使该组合被排除并重算上下界。</p>
      </section>

      <section className="tool-section count-section">
        <div className="panel-heading"><GitBranch size={16} /><h2>轮廓清单</h2><span className="count">{bench.contours.length}</span></div>
        {bench.contours.length === 0 ? (
          <p className="panel-message">暂无轮廓。切换到「原片描轮廓」，用鼠标沿亮轮廓点击或拖动画出闭合轮廓。</p>
        ) : (
          <ol className="contour-list">
            {bench.contours.map((c, i) => (
              <li key={c.id} className={c.id === bench.selectedId ? 'selected' : ''}>
                <button type="button" className="contour-row" onClick={() => { bench.selectContour(c.id); bench.setStageView('frame'); onOpenContourFrame(c.frameId); }}>
                  <span className="region-index">{i + 1}</span>
                  <span className="contour-desc"><span title={c.name}>{c.name}</span><span className="mono">L{c.layer} · {c.area} px² · ({Math.round(c.centroid.x)},{Math.round(c.centroid.y)})</span></span>
                </button>
                <button type="button" className="icon-button" aria-label={`删除轮廓 ${i + 1}`} onClick={() => bench.removeContour(c.id)}><Trash2 size={14} /></button>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="tool-section count-section export-section">
        <button type="button" className="primary export-count-btn" disabled={!displayed || exporting} onClick={() => void handleExport()}>
          {exporting ? <Loader2 size={16} className="spin" /> : <Download size={16} />}
          {exporting ? '正在绘制计数图…' : '导出计数图（含未定范围）'}
        </button>
        {exportStatus && <p role="status" className="export-status-line">{exportStatus}</p>}
      </section>
    </aside>
  );
}
