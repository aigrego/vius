'use client';

import * as React from 'react';
import { FlaskConical, Play, Plus, RefreshCw } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SegBtn } from '@/components/ui/segmented';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { DEFAULT_UNIVERSE, UniverseFields, universeLabel, universePayload, type UniverseValue } from '@/components/research/UniverseFields';

interface Definition {
  id: string;
  ownerId: string | null;
  ownerKey: string;
  key: string;
  version: number;
  name: string;
  category: string;
  description: string | null;
  expression: unknown;
  dependencies: unknown;
  dailyUniverse: unknown;
  status: string;
  createdAt: string;
}
interface Run {
  id: string;
  factorVersionId: string;
  ownerId: string | null;
  trigger: string;
  universe: unknown;
  fromDate: string;
  toDate: string;
  inputWatermark: string | null;
  status: string;
  progress: number;
  rowCount: number;
  error: string | null;
  durationMs: number | null;
  createdAt: string;
}
interface ValueRow { id: string; stockCode: string; date: string; value: number | null; nullReason: string | null }
interface AnalysisItem {
  id: string;
  factorVersionId: string;
  status: string;
  summary: Record<string, unknown> | null;
  parameters: Record<string, unknown>;
  error: string | null;
  createdAt: string;
  factorVersion?: { key: string; name: string; version: number };
  points?: AnalysisPoint[];
}
interface AnalysisPoint { date: string; forwardDate: string; ic: number | null; rankIc: number | null; groupReturns: Record<string, number | null>; groupTurnovers: Record<string, number | null>; sampleSize: number }

type Tab = 'overview' | 'values' | 'runs' | 'analysis';
const EXAMPLE = { kind: 'call', op: 'PCT_CHANGE', args: [{ kind: 'field', field: 'close' }], window: 20 };
const localDate = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA');
const time = (value: string | null) => value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '-';
const metric = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? `${(value * 100).toFixed(2)}%` : '-';

async function requestJson(url: string, options?: RequestInit) {
  const response = await fetch(url, options);
  const json = await response.json().catch(() => null);
  if (!response.ok || json?.code !== 200) throw new Error(json?.message || `请求失败 (${response.status})`);
  return json.data;
}

export default function FactorsPage() {
  const [definitions, setDefinitions] = React.useState<Definition[]>([]);
  const [runs, setRuns] = React.useState<Run[]>([]);
  const [selectedId, setSelectedId] = React.useState('');
  const [tab, setTab] = React.useState<Tab>('overview');
  const [canWrite, setCanWrite] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState('');
  const [runOpen, setRunOpen] = React.useState(false);
  const [runUniverse, setRunUniverse] = React.useState<UniverseValue>(DEFAULT_UNIVERSE);
  const [runFrom, setRunFrom] = React.useState(localDate(-365));
  const [runTo, setRunTo] = React.useState(localDate());
  const [submitting, setSubmitting] = React.useState(false);
  const [editor, setEditor] = React.useState<{ open: boolean; mode: 'create' | 'version' }>({ open: false, mode: 'create' });
  const [editorKey, setEditorKey] = React.useState('custom_factor');
  const [editorName, setEditorName] = React.useState('自定义因子');
  const [editorCategory, setEditorCategory] = React.useState('自定义');
  const [editorExpression, setEditorExpression] = React.useState(JSON.stringify(EXAMPLE, null, 2));
  const [editorScheduled, setEditorScheduled] = React.useState(false);
  const [editorUniverse, setEditorUniverse] = React.useState<UniverseValue>(DEFAULT_UNIVERSE);
  const [activeRunId, setActiveRunId] = React.useState('');
  const [values, setValues] = React.useState<ValueRow[]>([]);
  const [valueTotal, setValueTotal] = React.useState(0);
  const [valuePage, setValuePage] = React.useState(1);
  const [valueCode, setValueCode] = React.useState('');
  const [analyses, setAnalyses] = React.useState<AnalysisItem[]>([]);
  const [analysisId, setAnalysisId] = React.useState('');
  const [analysis, setAnalysis] = React.useState<AnalysisItem | null>(null);
  const [analysisOpen, setAnalysisOpen] = React.useState(false);
  const [analysisRunId, setAnalysisRunId] = React.useState('');
  const [rebalanceDays, setRebalanceDays] = React.useState(5);
  const [direction, setDirection] = React.useState(1);
  const [groups, setGroups] = React.useState(5);
  const [icType, setIcType] = React.useState('both');
  const [benchmarkCode, setBenchmarkCode] = React.useState('SH000300');

  const selected = definitions.find(item => item.id === selectedId) ?? null;
  const selectedRuns = React.useMemo(() => runs.filter(item => item.factorVersionId === selectedId), [runs, selectedId]);

  const loadDefinitions = React.useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const data = await requestJson('/api/factors');
      setDefinitions(data.definitions);
      setRuns(data.runs);
      setSelectedId(old => old && data.definitions.some((item: Definition) => item.id === old) ? old : data.definitions[0]?.id ?? '');
      setError(null);
    } catch (reason) { setError(reason instanceof Error ? reason.message : '因子加载失败'); }
    finally { if (!quiet) setLoading(false); }
  }, []);

  React.useEffect(() => {
    void loadDefinitions();
    void requestJson('/api/auth/permissions').then(data => setCanWrite(data.levels?.['/factors'] === 'rw')).catch(() => {});
  }, [loadDefinitions]);

  React.useEffect(() => {
    if (!selectedRuns.some(item => ['queued', 'running'].includes(item.status))) return;
    const timer = setInterval(() => void loadDefinitions(true), 2500);
    return () => clearInterval(timer);
  }, [loadDefinitions, selectedRuns]);

  React.useEffect(() => {
    const successful = selectedRuns.find(item => item.status === 'success');
    setActiveRunId(old => selectedRuns.some(item => item.id === old) ? old : successful?.id ?? selectedRuns[0]?.id ?? '');
    setValuePage(1);
  }, [selectedId, selectedRuns]);

  const loadValues = React.useCallback(async () => {
    if (!activeRunId || !selectedId) { setValues([]); return; }
    try {
      const params = new URLSearchParams({ runId: activeRunId, page: String(valuePage), pageSize: '50' });
      if (valueCode) params.set('code', valueCode);
      const data = await requestJson(`/api/factors/${selectedId}/values?${params}`);
      setValues(data.rows);
      setValueTotal(data.total);
    } catch (reason) { setError(reason instanceof Error ? reason.message : '因子值加载失败'); }
  }, [activeRunId, selectedId, valueCode, valuePage]);
  React.useEffect(() => { if (tab === 'values') void loadValues(); }, [loadValues, tab]);

  const loadAnalyses = React.useCallback(async () => {
    try {
      const data = await requestJson('/api/factor-analyses');
      setAnalyses(data);
      setAnalysisId(old => old && data.some((item: AnalysisItem) => item.id === old) ? old : data[0]?.id ?? '');
    } catch (reason) { setError(reason instanceof Error ? reason.message : '检验列表加载失败'); }
  }, []);
  React.useEffect(() => { if (tab === 'analysis') void loadAnalyses(); }, [loadAnalyses, tab]);
  React.useEffect(() => {
    if (!analysisId) { setAnalysis(null); return; }
    let stopped = false;
    const load = async () => {
      try {
        const data = await requestJson(`/api/factor-analyses/${analysisId}`);
        if (!stopped) setAnalysis(data);
      } catch (reason) { if (!stopped) setError(reason instanceof Error ? reason.message : '检验详情加载失败'); }
    };
    void load();
    const timer = setInterval(() => { if (!stopped && analysis?.status !== 'success' && analysis?.status !== 'failed') void load(); }, 2000);
    return () => { stopped = true; clearInterval(timer); };
  }, [analysisId, analysis?.status]);

  const openEditor = (mode: 'create' | 'version') => {
    setEditor({ open: true, mode });
    setEditorKey(mode === 'version' ? selected?.key ?? '' : 'custom_factor');
    setEditorName(mode === 'version' ? selected?.name ?? '' : '自定义因子');
    setEditorCategory(mode === 'version' ? selected?.category ?? '自定义' : '自定义');
    setEditorExpression(JSON.stringify(mode === 'version' ? selected?.expression ?? EXAMPLE : EXAMPLE, null, 2));
    setEditorScheduled(Boolean(mode === 'version' && selected?.dailyUniverse));
    setEditorUniverse(DEFAULT_UNIVERSE);
  };

  const submitEditor = async () => {
    setSubmitting(true);
    try {
      const body = {
        key: editorKey, name: editorName, category: editorCategory,
        expression: JSON.parse(editorExpression), dailyUniverse: editorScheduled ? universePayload(editorUniverse) : null,
      };
      const url = editor.mode === 'create' ? '/api/factors' : `/api/factors/${selectedId}/versions`;
      const data = await requestJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      setEditor({ ...editor, open: false });
      setSelectedId(data.id);
      setNotice(editor.mode === 'create' ? '因子已创建' : `已创建不可变版本 v${data.version}`);
      await loadDefinitions(true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : '保存失败'); }
    finally { setSubmitting(false); }
  };

  const submitRun = async () => {
    setSubmitting(true);
    try {
      const data = await requestJson(`/api/factors/${selectedId}/runs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: runFrom, to: runTo, universe: universePayload(runUniverse) }) });
      setRunOpen(false);
      setActiveRunId(data.id);
      setTab('runs');
      setNotice('因子运行已进入队列');
      await loadDefinitions(true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : '运行创建失败'); }
    finally { setSubmitting(false); }
  };

  const openAnalysis = (runId: string) => {
    setAnalysisRunId(runId);
    setAnalysisOpen(true);
  };
  const submitAnalysis = async () => {
    setSubmitting(true);
    try {
      const data = await requestJson('/api/factor-analyses', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ factorRunId: analysisRunId, parameters: { rebalanceDays, direction, groups, icType, benchmarkCode: benchmarkCode || undefined } }) });
      setAnalysisOpen(false);
      setAnalysisId(data.id);
      setTab('analysis');
      setNotice('因子检验已创建');
    } catch (reason) { setError(reason instanceof Error ? reason.message : '检验创建失败'); }
    finally { setSubmitting(false); }
  };

  const visibleDefinitions = definitions.filter(item => !search || `${item.name}${item.key}${item.category}`.toLowerCase().includes(search.toLowerCase()));
  const groupChart = React.useMemo(() => buildGroupChart(analysis?.points ?? []), [analysis]);
  const turnoverChart = React.useMemo(() => (analysis?.points ?? []).map(point => ({ date: point.date.slice(0, 10), turnover: average(Object.values(point.groupTurnovers)) })), [analysis]);
  const summary = analysis?.summary ?? {};

  return (
    <div className="min-h-screen bg-bg p-6">
      <header className="mb-5 flex items-center justify-between">
        <div><h1 className="text-[22px] font-semibold">因子研究</h1><p className="mt-1 text-[13px] text-fg-3">版本化表达式、点时因子值与 IC / 分组检验</p></div>
        <div className="flex gap-2"><Button variant="secondary" size="sm" onClick={() => void loadDefinitions()}><RefreshCw size={14} className="mr-1" />刷新</Button>{canWrite && <Button size="sm" onClick={() => openEditor('create')}><Plus size={14} className="mr-1" />新建因子</Button>}</div>
      </header>
      {(error || notice) && <div className={`mb-4 rounded border px-3 py-2 text-xs ${error ? 'border-danger/30 text-danger' : 'border-success/30 text-success'}`}>{error ?? notice}<button className="ml-3 underline" onClick={() => { setError(null); setNotice(null); }}>关闭</button></div>}
      <div className="flex gap-4">
        <aside className="w-[250px] flex-none rounded-lg border border-border bg-surface p-3">
          <Input value={search} onChange={event => setSearch(event.target.value)} placeholder="搜索名称 / key / 分类" className="mb-3 h-8 text-xs" />
          <div className="max-h-[calc(100vh-210px)] space-y-1 overflow-y-auto">
            {visibleDefinitions.map(item => <button type="button" key={item.id} onClick={() => { setSelectedId(item.id); setTab('overview'); }} className={`w-full rounded-md px-3 py-2 text-left ${selectedId === item.id ? 'bg-surface-2 text-brand-blue' : 'hover:bg-surface-2'}`}>
              <div className="flex items-center gap-1.5"><span className="truncate text-[13px] font-medium">{item.name}</span><Badge tone={item.ownerKey === '*' ? 'blue' : 'neutral'}>v{item.version}</Badge></div>
              <div className="mt-1 truncate font-mono text-[10px] text-fg-3">{item.key} · {item.category}</div>
            </button>)}
            {!loading && !visibleDefinitions.length && <div className="py-8 text-center text-xs text-fg-3">无匹配因子</div>}
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          {selected ? <>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div><div className="flex items-center gap-2"><FlaskConical size={18} className="text-brand-blue" /><h2 className="text-lg font-semibold">{selected.name}</h2><Badge tone={selected.ownerKey === '*' ? 'blue' : 'neutral'}>{selected.ownerKey === '*' ? '内置只读' : '我的因子'}</Badge><Badge tone={selected.status === 'active' ? 'success' : 'neutral'}>{selected.status}</Badge></div><p className="mt-1 font-mono text-xs text-fg-3">{selected.key} · v{selected.version} · {time(selected.createdAt)}</p></div>
              {canWrite && <div className="flex gap-2">{selected.ownerKey !== '*' && <Button variant="secondary" size="sm" onClick={() => openEditor('version')}>创建新版本</Button>}<Button size="sm" onClick={() => setRunOpen(true)}><Play size={13} className="mr-1" />运行因子</Button></div>}
            </div>
            <div className="mb-4 inline-flex gap-0.5 rounded-lg bg-surface-2 p-1">
              {([['overview', '定义'], ['values', '因子值'], ['runs', '运行记录'], ['analysis', '因子检验']] as [Tab, string][]).map(([key, label]) => <SegBtn key={key} active={tab === key} onClick={() => setTab(key)}>{label}</SegBtn>)}
            </div>

            {tab === 'overview' && <div className="space-y-4">
              <Card><CardContent className="p-4"><h3 className="mb-2 text-sm font-semibold">说明</h3><p className="text-sm text-fg-2">{selected.description ?? '暂无描述'}</p><div className="mt-3 grid gap-3 text-xs md:grid-cols-2"><div><span className="text-fg-3">依赖：</span><span className="font-mono">{JSON.stringify(selected.dependencies)}</span></div><div><span className="text-fg-3">每日计算：</span>{selected.dailyUniverse ? universeLabel(selected.dailyUniverse) : '不自动运行'}</div></div></CardContent></Card>
              <Card><CardContent className="p-4"><h3 className="mb-2 text-sm font-semibold">受限表达式 JSON AST</h3><pre className="max-h-[520px] overflow-auto rounded-lg bg-bg p-4 font-mono text-xs leading-relaxed text-fg-2">{JSON.stringify(selected.expression, null, 2)}</pre></CardContent></Card>
            </div>}

            {tab === 'values' && <Card><CardContent className="p-0">
              <div className="flex flex-wrap items-center gap-2 border-b border-border p-3"><Select value={activeRunId} onValueChange={value => { setActiveRunId(value); setValuePage(1); }}><SelectTrigger className="h-8 w-[300px]" placeholder="选择运行" /><SelectContent>{selectedRuns.filter(item => item.status === 'success').map(item => <SelectItem key={item.id} value={item.id}>{item.fromDate.slice(0, 10)}~{item.toDate.slice(0, 10)} · {item.inputWatermark?.slice(0, 8)}</SelectItem>)}</SelectContent></Select><Input value={valueCode} onChange={event => { setValueCode(event.target.value); setValuePage(1); }} placeholder="筛选股票代码" className="h-8 w-[180px] text-xs" /><span className="ml-auto text-xs text-fg-3">共 {valueTotal} 行（含空值原因）</span></div>
              <Table><TableHeader><TableRow><TableHead>日期</TableHead><TableHead>股票代码</TableHead><TableHead className="text-right">因子值</TableHead><TableHead>空值原因</TableHead><TableHead>输入水印</TableHead></TableRow></TableHeader><TableBody>
                {values.map(row => <TableRow key={row.id}><TableCell>{row.date.slice(0, 10)}</TableCell><TableCell className="font-mono">{row.stockCode}</TableCell><TableCell className="text-right font-mono">{row.value == null ? '-' : Number.isFinite(row.value) ? row.value.toPrecision(8) : '-'}</TableCell><TableCell className="text-xs text-fg-3">{row.nullReason ?? '-'}</TableCell><TableCell className="font-mono text-[10px] text-fg-3">{selectedRuns.find(item => item.id === activeRunId)?.inputWatermark?.slice(0, 16)}…</TableCell></TableRow>)}
                {!values.length && <TableRow><TableCell colSpan={5} className="py-10 text-center text-xs text-fg-3">请选择成功运行；若暂无值，请先运行因子</TableCell></TableRow>}
              </TableBody></Table>
              <div className="flex items-center justify-end gap-2 border-t border-border p-3"><Button size="sm" variant="secondary" disabled={valuePage <= 1} onClick={() => setValuePage(old => old - 1)}>上一页</Button><span className="text-xs text-fg-3">{valuePage} / {Math.max(1, Math.ceil(valueTotal / 50))}</span><Button size="sm" variant="secondary" disabled={valuePage >= Math.ceil(valueTotal / 50)} onClick={() => setValuePage(old => old + 1)}>下一页</Button></div>
            </CardContent></Card>}

            {tab === 'runs' && <Card><CardContent className="p-0"><Table><TableHeader><TableRow><TableHead>创建时间</TableHead><TableHead>股票池 / 区间</TableHead><TableHead>状态</TableHead><TableHead>进度 / 行数</TableHead><TableHead>输入水印</TableHead><TableHead>耗时</TableHead><TableHead>操作</TableHead></TableRow></TableHeader><TableBody>
              {selectedRuns.map(run => <React.Fragment key={run.id}><TableRow><TableCell className="text-xs">{time(run.createdAt)}<div className="text-[10px] text-fg-3">{run.trigger}</div></TableCell><TableCell className="text-xs">{universeLabel(run.universe)}<div className="font-mono text-[10px] text-fg-3">{run.fromDate.slice(0, 10)} ~ {run.toDate.slice(0, 10)}</div></TableCell><TableCell><Badge tone={run.status === 'success' ? 'success' : run.status === 'failed' ? 'danger' : 'blue'}>{run.status}</Badge></TableCell><TableCell className="font-mono text-xs">{run.progress}% / {run.rowCount}</TableCell><TableCell className="font-mono text-[10px]">{run.inputWatermark ? `${run.inputWatermark.slice(0, 16)}…` : '-'}</TableCell><TableCell className="text-xs">{run.durationMs == null ? '-' : `${(run.durationMs / 1000).toFixed(1)}s`}</TableCell><TableCell><div className="flex gap-1">{run.status === 'success' && <><Button size="sm" variant="ghost" onClick={() => { setActiveRunId(run.id); setTab('values'); }}>值</Button>{canWrite && <Button size="sm" variant="ghost" onClick={() => openAnalysis(run.id)}>检验</Button>}</>}</div></TableCell></TableRow>{run.error && <TableRow className="bg-danger/5"><TableCell colSpan={7} className="text-xs text-danger">{run.error}</TableCell></TableRow>}</React.Fragment>)}
              {!selectedRuns.length && <TableRow><TableCell colSpan={7} className="py-10 text-center text-xs text-fg-3">暂无运行记录</TableCell></TableRow>}
            </TableBody></Table></CardContent></Card>}

            {tab === 'analysis' && <div className="grid gap-4 xl:grid-cols-[230px_1fr]">
              <Card><CardContent className="p-2"><div className="mb-2 px-2 py-1 text-xs font-semibold text-fg-3">检验记录</div>{analyses.map(item => <button type="button" key={item.id} onClick={() => setAnalysisId(item.id)} className={`mb-1 w-full rounded p-2 text-left text-xs ${analysisId === item.id ? 'bg-surface-2 text-brand-blue' : 'hover:bg-surface-2'}`}><div className="font-medium">{item.factorVersion?.name ?? '因子检验'}</div><div className="mt-1 text-[10px] text-fg-3">{time(item.createdAt)} · {item.status}</div></button>)}{!analyses.length && <div className="p-4 text-center text-xs text-fg-3">暂无检验，请从成功运行发起</div>}</CardContent></Card>
              <div className="min-w-0 space-y-4">
                {analysis?.status === 'failed' && <div className="rounded border border-danger/30 p-3 text-xs text-danger">{analysis.error}</div>}
                {analysis && ['queued', 'running'].includes(analysis.status) && <div className="py-16 text-center text-sm text-fg-3">检验计算中…</div>}
                {analysis?.status === 'success' && <>
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Metric title="平均 IC" value={metric(summary.meanIC)} /><Metric title="平均 RankIC" value={metric(summary.meanRankIC)} /><Metric title="年化 IR" value={typeof summary.IR === 'number' ? summary.IR.toFixed(3) : '-'} /><Metric title="平均分组换手" value={metric(summary.averageTurnover)} /></div>
                  <ChartCard title="IC / RankIC 序列"><ResponsiveContainer width="100%" height={280}><LineChart data={analysis.points}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="date" tickFormatter={value => String(value).slice(0, 10)} /><YAxis /><Tooltip /><Legend /><Line type="monotone" dataKey="ic" name="IC" stroke="var(--brand-blue)" dot={false} /><Line type="monotone" dataKey="rankIc" name="RankIC" stroke="var(--up)" dot={false} /></LineChart></ResponsiveContainer></ChartCard>
                  <ChartCard title="分组累计收益（方向调整后 QN 为预期多头组）"><ResponsiveContainer width="100%" height={300}><LineChart data={groupChart}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="date" /><YAxis tickFormatter={value => `${(Number(value) * 100).toFixed(0)}%`} /><Tooltip /><Legend />{Object.keys(groupChart[0] ?? {}).filter(key => key.startsWith('Q')).map((key, index) => <Line key={key} type="monotone" dataKey={key} stroke={chartColor(index)} dot={false} />)}{groupChart[0]?.BENCHMARK != null && <Line type="monotone" dataKey="BENCHMARK" name="基准" stroke="var(--fg-3)" strokeDasharray="4 4" dot={false} />}</LineChart></ResponsiveContainer></ChartCard>
                  <ChartCard title="平均分组换手率"><ResponsiveContainer width="100%" height={240}><BarChart data={turnoverChart}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="date" /><YAxis tickFormatter={value => `${(Number(value) * 100).toFixed(0)}%`} /><Tooltip /><Bar dataKey="turnover" name="换手率" fill="var(--brand-blue)" /></BarChart></ResponsiveContainer></ChartCard>
                  <Card><CardContent className="p-4"><h3 className="mb-2 text-sm font-semibold">汇总与参数</h3><pre className="overflow-auto rounded bg-bg p-3 text-xs">{JSON.stringify(summary, null, 2)}</pre></CardContent></Card>
                </>}
                {!analysis && <div className="py-16 text-center text-sm text-fg-3">选择左侧检验记录</div>}
              </div>
            </div>}
          </> : <div className="py-20 text-center text-sm text-fg-3">{loading ? '加载中…' : '暂无因子'}</div>}
        </main>
      </div>

      <Dialog open={runOpen} onOpenChange={setRunOpen}><DialogContent className="max-w-lg p-5"><h3 className="text-lg font-semibold">运行 {selected?.name} v{selected?.version}</h3><div className="mt-4 grid grid-cols-2 gap-3"><div><Label>开始日期</Label><Input type="date" value={runFrom} onChange={event => setRunFrom(event.target.value)} /></div><div><Label>结束日期</Label><Input type="date" value={runTo} onChange={event => setRunTo(event.target.value)} /></div></div><div className="mt-4"><UniverseFields value={runUniverse} onChange={setRunUniverse} idPrefix="factor-run" /></div><div className="mt-5 flex justify-end gap-2"><Button variant="secondary" onClick={() => setRunOpen(false)}>取消</Button><Button disabled={submitting} onClick={() => void submitRun()}>{submitting ? '创建中…' : '创建运行'}</Button></div></DialogContent></Dialog>

      <Dialog open={editor.open} onOpenChange={open => setEditor(old => ({ ...old, open }))}><DialogContent className="max-w-2xl p-5"><h3 className="text-lg font-semibold">{editor.mode === 'create' ? '新建自定义因子' : '创建不可变新版本'}</h3><div className="mt-4 grid grid-cols-3 gap-3"><div><Label>Key</Label><Input disabled={editor.mode === 'version'} value={editorKey} onChange={event => setEditorKey(event.target.value)} className="font-mono" /></div><div><Label>名称</Label><Input value={editorName} onChange={event => setEditorName(event.target.value)} /></div><div><Label>分类</Label><Input value={editorCategory} onChange={event => setEditorCategory(event.target.value)} /></div></div><div className="mt-4"><Label>表达式 JSON AST</Label><Textarea value={editorExpression} onChange={event => setEditorExpression(event.target.value)} className="mt-1 min-h-[260px] font-mono text-xs" /></div><label className="mt-3 flex items-center gap-2 text-xs"><input type="checkbox" checked={editorScheduled} onChange={event => setEditorScheduled(event.target.checked)} />参与每日计算</label>{editorScheduled && <div className="mt-3"><UniverseFields value={editorUniverse} onChange={setEditorUniverse} idPrefix="factor-editor" /></div>}<div className="mt-5 flex justify-end gap-2"><Button variant="secondary" onClick={() => setEditor(old => ({ ...old, open: false }))}>取消</Button><Button disabled={submitting} onClick={() => void submitEditor()}>{submitting ? '保存中…' : '保存版本'}</Button></div></DialogContent></Dialog>

      <Dialog open={analysisOpen} onOpenChange={setAnalysisOpen}><DialogContent className="max-w-lg p-5"><h3 className="text-lg font-semibold">创建因子检验</h3><div className="mt-4 grid grid-cols-2 gap-3"><NumberField label="调仓周期（交易日）" value={rebalanceDays} onChange={setRebalanceDays} /><NumberField label="分组数" value={groups} onChange={setGroups} /><div><Label>方向</Label><Select value={String(direction)} onValueChange={value => setDirection(Number(value))}><SelectTrigger /><SelectContent><SelectItem value="1">因子越大越好</SelectItem><SelectItem value="-1">因子越小越好</SelectItem></SelectContent></Select></div><div><Label>IC 类型</Label><Select value={icType} onValueChange={setIcType}><SelectTrigger /><SelectContent><SelectItem value="both">IC + RankIC</SelectItem><SelectItem value="pearson">仅 Pearson IC</SelectItem><SelectItem value="spearman">仅 RankIC</SelectItem></SelectContent></Select></div><div className="col-span-2"><Label>基准 fullCode（可留空）</Label><Input value={benchmarkCode} onChange={event => setBenchmarkCode(event.target.value)} className="font-mono" /></div></div><div className="mt-5 flex justify-end gap-2"><Button variant="secondary" onClick={() => setAnalysisOpen(false)}>取消</Button><Button disabled={submitting} onClick={() => void submitAnalysis()}>{submitting ? '创建中…' : '开始检验'}</Button></div></DialogContent></Dialog>
    </div>
  );
}

function average(values: (number | null)[]): number | null { const present = values.filter((value): value is number => value != null); return present.length ? present.reduce((sum, value) => sum + value, 0) / present.length : null; }
function buildGroupChart(points: AnalysisPoint[]): Record<string, string | number | null>[] {
  const cumulative: Record<string, number> = {};
  return points.map(point => {
    const row: Record<string, string | number | null> = { date: point.date.slice(0, 10) };
    for (const [key, value] of Object.entries(point.groupReturns)) {
      if (value == null) { row[key] = null; continue; }
      cumulative[key] = (cumulative[key] ?? 1) * (1 + value);
      row[key] = cumulative[key]! - 1;
    }
    return row;
  });
}
const chartColor = (index: number) => ['#8b5cf6', '#3b82f6', '#06b6d4', '#f59e0b', '#ef4444', '#22c55e'][index % 6]!;
function Metric({ title, value }: { title: string; value: string }) { return <Card><CardContent className="p-3"><div className="text-xs text-fg-3">{title}</div><div className="mt-1 text-lg font-semibold">{value}</div></CardContent></Card>; }
function ChartCard({ title, children }: { title: string; children: React.ReactNode }) { return <Card><CardContent className="p-4"><h3 className="mb-3 text-sm font-semibold">{title}</h3>{children}</CardContent></Card>; }
function NumberField({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) { return <div><Label>{label}</Label><Input type="number" value={value} onChange={event => onChange(Number(event.target.value))} /></div>; }
