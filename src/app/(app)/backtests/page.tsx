'use client';

import * as React from 'react';
import Link from 'next/link';
import { Play, Plus, RefreshCw, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { universeLabel } from '@/components/research/UniverseFields';

interface Strategy { id: string; key: string; name: string; version: number; ownerKey: string; config: Record<string, unknown> }
interface BacktestRun {
  id: string;
  status: string;
  progress: number;
  fromDate: string;
  toDate: string;
  initialCapital: string;
  benchmarkCode: string | null;
  inputWatermark: string | null;
  engineVersion: string;
  error: string | null;
  qualityWarnings: string[] | null;
  createdAt: string;
  strategySnapshot: { config?: Record<string, unknown> };
  strategyVersion: Strategy;
  summary: { totalReturn: number | null; maxDrawdown: number | null; sharpe: number | null } | null;
}
const localDate = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA');
const time = (value: string | null) => value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '-';
const percent = (value: number | null | undefined) => value == null ? '-' : `${(value * 100).toFixed(2)}%`;
const money = (value: string | number) => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(Number(value));
async function requestJson(url: string, options?: RequestInit) { const response = await fetch(url, options); const json = await response.json().catch(() => null); if (!response.ok || json?.code !== 200) throw new Error(json?.message || '请求失败'); return json.data; }

export default function BacktestsPage() {
  const [runs, setRuns] = React.useState<BacktestRun[]>([]);
  const [strategies, setStrategies] = React.useState<Strategy[]>([]);
  const [canWrite, setCanWrite] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [strategyId, setStrategyId] = React.useState('');
  const [from, setFrom] = React.useState(localDate(-180));
  const [to, setTo] = React.useState(localDate());
  const [initialCapital, setInitialCapital] = React.useState(1000000);
  const [benchmarkCode, setBenchmarkCode] = React.useState('SH000300');
  const [commissionRate, setCommissionRate] = React.useState(0.0003);
  const [minCommission, setMinCommission] = React.useState(5);
  const [stampDutyRate, setStampDutyRate] = React.useState(0.0005);
  const [slippageBps, setSlippageBps] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  const loadRuns = React.useCallback(async () => { try { setRuns(await requestJson('/api/backtests')); setError(null); } catch (reason) { setError(reason instanceof Error ? reason.message : '回测列表加载失败'); } }, []);
  React.useEffect(() => {
    void loadRuns();
    void requestJson('/api/auth/permissions').then(data => setCanWrite(data.levels?.['/backtests'] === 'rw')).catch(() => {});
    void requestJson('/api/strategies').then(data => {
      setStrategies(data);
      const preselect = new URLSearchParams(window.location.search).get('strategy');
      setStrategyId(preselect && data.some((item: Strategy) => item.id === preselect) ? preselect : data[0]?.id ?? '');
    }).catch((reason: Error) => setError(reason.message));
  }, [loadRuns]);
  React.useEffect(() => {
    if (!runs.some(run => ['queued', 'running', 'cancel_requested'].includes(run.status))) return;
    const timer = setInterval(() => void loadRuns(), 2000);
    return () => clearInterval(timer);
  }, [loadRuns, runs]);

  const openCreate = () => {
    const strategy = strategies.find(item => item.id === strategyId) ?? strategies[0];
    const costs = strategy?.config.costs as Record<string, number> | undefined;
    if (costs) { setCommissionRate(costs.commissionRate); setMinCommission(costs.minCommission); setStampDutyRate(costs.stampDutyRate); setSlippageBps(costs.slippageBps); }
    setBenchmarkCode(String(strategy?.config.benchmarkCode ?? ''));
    setOpen(true);
  };
  const create = async () => {
    setSubmitting(true);
    try {
      await requestJson('/api/backtests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ strategyVersionId: strategyId, from, to, initialCapital, benchmarkCode: benchmarkCode || null, costs: { commissionRate, minCommission, stampDutyRate, slippageBps } }) });
      setOpen(false); setNotice('回测已加入单 worker 队列'); await loadRuns();
    } catch (reason) { setError(reason instanceof Error ? reason.message : '回测创建失败'); }
    finally { setSubmitting(false); }
  };
  const cancel = async (id: string) => {
    try { const data = await requestJson(`/api/backtests/${id}/cancel`, { method: 'POST' }); setNotice(data?.message ?? '已请求取消'); await loadRuns(); } catch (reason) { setError(reason instanceof Error ? reason.message : '取消失败'); }
  };

  return (
    <div className="min-h-screen bg-bg p-6">
      <header className="mb-5 flex items-center justify-between"><div><h1 className="text-[22px] font-semibold">日线回测</h1><p className="mt-1 text-[13px] text-fg-3">仅做多 · T 日收盘信号 · T+1 未复权开盘成交</p></div><div className="flex gap-2"><Button variant="secondary" size="sm" onClick={() => void loadRuns()}><RefreshCw size={14} className="mr-1" />刷新</Button>{canWrite && <Button size="sm" onClick={openCreate}><Plus size={14} className="mr-1" />创建回测</Button>}</div></header>
      {(error || notice) && <div className={`mb-4 rounded border px-3 py-2 text-xs ${error ? 'border-danger/30 text-danger' : 'border-success/30 text-success'}`}>{error ?? notice}<button className="ml-3 underline" onClick={() => { setError(null); setNotice(null); }}>关闭</button></div>}
      <Card><CardContent className="p-0"><Table><TableHeader><TableRow><TableHead>策略 / 创建时间</TableHead><TableHead>区间 / 股票池</TableHead><TableHead>初始资金 / 基准</TableHead><TableHead>状态 / 进度</TableHead><TableHead className="text-right">总收益</TableHead><TableHead className="text-right">最大回撤</TableHead><TableHead className="text-right">夏普</TableHead><TableHead>水印 / 引擎</TableHead><TableHead>操作</TableHead></TableRow></TableHeader><TableBody>
        {runs.map(run => <React.Fragment key={run.id}><TableRow><TableCell><Link href={`/backtests/${run.id}`} className="font-medium hover:text-brand-blue hover:underline">{run.strategyVersion.name} v{run.strategyVersion.version}</Link><div className="mt-1 text-[10px] text-fg-3">{time(run.createdAt)}</div></TableCell><TableCell className="text-xs">{run.fromDate.slice(0, 10)} ~ {run.toDate.slice(0, 10)}<div className="mt-1 text-fg-3">{universeLabel(run.strategySnapshot.config?.universe)}</div></TableCell><TableCell className="font-mono text-xs">¥{money(run.initialCapital)}<div className="mt-1 text-fg-3">{run.benchmarkCode ?? '无基准'}</div></TableCell><TableCell><Badge tone={run.status === 'success' ? 'success' : run.status === 'failed' ? 'danger' : run.status === 'cancelled' ? 'neutral' : 'blue'}>{run.status}</Badge><div className="mt-2 h-1.5 w-[110px] rounded bg-surface-2"><div className="h-full rounded bg-brand-blue" style={{ width: `${run.progress}%` }} /></div><div className="mt-1 text-[10px] text-fg-3">{run.progress}%</div></TableCell><TableCell className={`text-right font-mono ${Number(run.summary?.totalReturn) > 0 ? 'text-up' : Number(run.summary?.totalReturn) < 0 ? 'text-down' : ''}`}>{percent(run.summary?.totalReturn)}</TableCell><TableCell className="text-right font-mono">{percent(run.summary?.maxDrawdown)}</TableCell><TableCell className="text-right font-mono">{run.summary?.sharpe?.toFixed(3) ?? '-'}</TableCell><TableCell className="font-mono text-[10px]">{run.inputWatermark ? `${run.inputWatermark.slice(0, 12)}…` : '-'}<div className="mt-1 text-fg-3">{run.engineVersion}</div></TableCell><TableCell><div className="flex gap-1"><Link href={`/backtests/${run.id}`}><Button variant="ghost" size="sm">详情</Button></Link>{canWrite && ['queued', 'running'].includes(run.status) && <Button variant="ghost" size="sm" onClick={() => void cancel(run.id)}><X size={12} />取消</Button>}</div></TableCell></TableRow>{run.error && <TableRow className="bg-danger/5"><TableCell colSpan={9} className="text-xs text-danger">{run.error}</TableCell></TableRow>}</React.Fragment>)}
        {!runs.length && <TableRow><TableCell colSpan={9} className="py-14 text-center text-sm text-fg-3"><Play className="mx-auto mb-2 text-fg-3" />暂无回测，请从内置基线或自定义策略创建</TableCell></TableRow>}
      </TableBody></Table></CardContent></Card>

      <Dialog open={open} onOpenChange={setOpen}><DialogContent className="max-w-2xl p-5"><h3 className="text-lg font-semibold">创建日线回测</h3><div className="mt-4 grid grid-cols-2 gap-3"><div className="col-span-2"><Label>策略版本</Label><Select value={strategyId} onValueChange={setStrategyId}><SelectTrigger /><SelectContent>{strategies.map(item => <SelectItem key={item.id} value={item.id}>{item.name} v{item.version}{item.ownerKey === '*' ? '（内置）' : ''}</SelectItem>)}</SelectContent></Select></div><div><Label>开始日期</Label><Input type="date" value={from} onChange={event => setFrom(event.target.value)} /></div><div><Label>结束日期</Label><Input type="date" value={to} onChange={event => setTo(event.target.value)} /></div><div><Label>初始资金（元）</Label><Input type="number" value={initialCapital} onChange={event => setInitialCapital(Number(event.target.value))} /></div><div><Label>基准 fullCode</Label><Input value={benchmarkCode} onChange={event => setBenchmarkCode(event.target.value)} placeholder="留空表示无基准" className="font-mono" /></div></div><div className="mt-4 border-t border-border pt-4"><h4 className="mb-3 text-sm font-semibold">费用与滑点（本次运行快照）</h4><div className="grid grid-cols-2 gap-3 md:grid-cols-4"><NumberField label="佣金费率" value={commissionRate} step="0.0001" onChange={setCommissionRate} /><NumberField label="最低佣金" value={minCommission} onChange={setMinCommission} /><NumberField label="卖出印花税率" value={stampDutyRate} step="0.0001" onChange={setStampDutyRate} /><NumberField label="滑点 bps" value={slippageBps} onChange={setSlippageBps} /></div></div><p className="mt-4 text-[11px] leading-relaxed text-fg-3">数据修订会生成新输入水印；缺行情、未知公司行动、历史 ST 不明或低覆盖率会显示可信度警告，不会把完成状态等同于结果可信。</p><div className="mt-5 flex justify-end gap-2"><Button variant="secondary" onClick={() => setOpen(false)}>取消</Button><Button disabled={submitting || !strategyId} onClick={() => void create()}>{submitting ? '创建中…' : '加入队列'}</Button></div></DialogContent></Dialog>
    </div>
  );
}
function NumberField({ label, value, onChange, step = '1' }: { label: string; value: number; onChange: (value: number) => void; step?: string }) { return <div><Label>{label}</Label><Input type="number" step={step} value={value} onChange={event => onChange(Number(event.target.value))} /></div>; }
