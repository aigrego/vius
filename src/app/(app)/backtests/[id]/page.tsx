'use client';

import * as React from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, RefreshCw, X } from 'lucide-react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { SegBtn } from '@/components/ui/segmented';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { universeLabel } from '@/components/research/UniverseFields';

interface Run {
  id: string;
  status: string;
  progress: number;
  fromDate: string;
  toDate: string;
  initialCapital: string;
  benchmarkCode: string | null;
  costConfig: Record<string, unknown>;
  inputWatermark: string | null;
  factorWatermarks: unknown;
  engineVersion: string;
  error: string | null;
  qualityWarnings: string[] | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  strategySnapshot: { name?: string; version?: number; config?: Record<string, unknown> };
  strategyVersion: { name: string; key: string; version: number };
  summary: Summary | null;
}
interface Summary { finalEquity: string; totalReturn: number | null; annualizedReturn: number | null; maxDrawdown: number | null; volatility: number | null; sharpe: number | null; winRate: number | null; profitLossRatio: number | null; tradeCount: number; turnover: number | null; benchmarkReturn: number | null; excessReturn: number | null; metrics: Record<string, unknown> }
interface MetricRow { id: string; date: string; cash: string; marketValue: string; equity: string; realizedPnl: string; unrealizedPnl: string; exposure: number; drawdown: number; benchmarkValue: string | null }
interface OrderRow { id: string; stockCode: string; signalDate: string; executionDate: string; side: string; quantity: number; status: string; reason: string; rejectionReason: string | null }
interface TradeRow { id: string; stockCode: string; signalDate: string; tradeDate: string; side: string; quantity: number; rawOpenPrice: string; executedPrice: string; grossAmount: string; totalFee: string; reason: string }
interface PositionRow { id: string; stockCode: string; status: string; openedAt: string; closedAt: string | null; quantity: number; costCny: string; realizedPnl: string }
interface HoldingRow { id: string; stockCode: string; date: string; quantity: number; averageCost: string; closePrice: string; marketValue: string; unrealizedPnl: string }
interface LogRow { id: string; tradeDate: string | null; level: string; event: string; message: string; detail: unknown; createdAt: string }
type Tab = 'overview' | 'metrics' | 'orders' | 'trades' | 'positions' | 'holdings' | 'logs';

const time = (value: string | null) => value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '-';
const number = (value: unknown, digits = 2) => Number.isFinite(Number(value)) ? Number(value).toLocaleString('zh-CN', { maximumFractionDigits: digits }) : '-';
const percent = (value: unknown) => value == null ? '-' : `${(Number(value) * 100).toFixed(2)}%`;
async function requestJson(url: string, options?: RequestInit) { const response = await fetch(url, options); const json = await response.json().catch(() => null); if (!response.ok || json?.code !== 200) throw new Error(json?.message || '请求失败'); return json.data; }

export default function BacktestDetailPage() {
  const params = useParams<{ id: string }>();
  const id = String(params.id);
  const [run, setRun] = React.useState<Run | null>(null);
  const [tab, setTab] = React.useState<Tab>('overview');
  const [metrics, setMetrics] = React.useState<MetricRow[]>([]);
  const [orders, setOrders] = React.useState<OrderRow[]>([]);
  const [trades, setTrades] = React.useState<TradeRow[]>([]);
  const [positions, setPositions] = React.useState<PositionRow[]>([]);
  const [holdings, setHoldings] = React.useState<HoldingRow[]>([]);
  const [holdingDate, setHoldingDate] = React.useState<string | null>(null);
  const [logs, setLogs] = React.useState<LogRow[]>([]);
  const [page, setPage] = React.useState(1);
  const [total, setTotal] = React.useState(0);
  const [canWrite, setCanWrite] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const loadRun = React.useCallback(async () => { try { setRun(await requestJson(`/api/backtests/${id}`)); } catch (reason) { setError(reason instanceof Error ? reason.message : '回测加载失败'); } }, [id]);
  React.useEffect(() => { void loadRun(); void requestJson('/api/auth/permissions').then(data => setCanWrite(data.levels?.['/backtests'] === 'rw')).catch(() => {}); }, [loadRun]);
  React.useEffect(() => { if (!run || !['queued', 'running', 'cancel_requested'].includes(run.status)) return; const timer = setInterval(() => void loadRun(), 1800); return () => clearInterval(timer); }, [loadRun, run]);

  const loadTab = React.useCallback(async () => {
    if (!run || run.status !== 'success') return;
    try {
      if (tab === 'overview' || tab === 'metrics') {
        if (!metrics.length) setMetrics(await requestJson(`/api/backtests/${id}/series?view=metrics`));
      } else if (tab === 'positions') setPositions(await requestJson(`/api/backtests/${id}/series?view=positions`));
      else if (tab === 'holdings') {
        const data = await requestJson(`/api/backtests/${id}/series?view=holdings`);
        setHoldings(data.rows); setHoldingDate(data.date);
      } else {
        const data = await requestJson(`/api/backtests/${id}/series?view=${tab}&page=${page}&pageSize=100`);
        setTotal(data.total);
        if (tab === 'orders') setOrders(data.rows);
        else if (tab === 'trades') setTrades(data.rows);
        else if (tab === 'logs') setLogs(data.rows);
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : '结果加载失败'); }
  }, [id, metrics.length, page, run, tab]);
  React.useEffect(() => { void loadTab(); }, [loadTab]);

  const cancel = async () => { try { await requestJson(`/api/backtests/${id}/cancel`, { method: 'POST' }); setNotice('已请求取消'); await loadRun(); } catch (reason) { setError(reason instanceof Error ? reason.message : '取消失败'); } };
  const chart = metrics.map(row => ({ date: row.date.slice(0, 10), equity: Number(row.equity), benchmark: row.benchmarkValue == null ? null : Number(row.benchmarkValue), drawdown: row.drawdown }));
  const summary = run?.summary;

  return (
    <div className="min-h-screen bg-bg p-6">
      <div className="mb-4"><Link href="/backtests" className="inline-flex items-center text-xs text-fg-3 hover:text-brand-blue"><ArrowLeft size={13} className="mr-1" />返回回测列表</Link></div>
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3"><div><div className="flex items-center gap-2"><h1 className="text-[22px] font-semibold">{run?.strategyVersion.name ?? '回测详情'} {run && `v${run.strategyVersion.version}`}</h1>{run && <Badge tone={run.status === 'success' ? 'success' : run.status === 'failed' ? 'danger' : 'blue'}>{run.status}</Badge>}</div><p className="mt-1 font-mono text-xs text-fg-3">{id}</p></div><div className="flex gap-2"><Button variant="secondary" size="sm" onClick={() => void loadRun()}><RefreshCw size={14} className="mr-1" />刷新</Button>{canWrite && run && ['queued', 'running'].includes(run.status) && <Button variant="secondary" size="sm" onClick={() => void cancel()}><X size={13} className="mr-1" />取消运行</Button>}</div></header>
      {(error || notice) && <div className={`mb-4 rounded border px-3 py-2 text-xs ${error ? 'border-danger/30 text-danger' : 'border-success/30 text-success'}`}>{error ?? notice}<button className="ml-3 underline" onClick={() => { setError(null); setNotice(null); }}>关闭</button></div>}
      {run?.error && <div className="mb-4 rounded border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{run.error}</div>}
      {run && ['queued', 'running', 'cancel_requested'].includes(run.status) && <Card><CardContent className="p-6"><div className="flex items-center justify-between text-sm"><span>运行进度</span><span className="font-mono">{run.progress}%</span></div><div className="mt-3 h-2 rounded bg-surface-2"><div className="h-full rounded bg-brand-blue transition-all" style={{ width: `${run.progress}%` }} /></div><p className="mt-3 text-xs text-fg-3">正在冻结输入、计算同版本因子并逐交易日执行；取消会在交易日边界生效。</p></CardContent></Card>}
      {run?.qualityWarnings?.length ? <div className="mb-4 rounded border border-warning/40 bg-warning/5 p-4"><h3 className="text-sm font-semibold text-warning">结果可信度警告（任务完成不代表结果可信）</h3><ul className="mt-2 max-h-[160px] list-disc space-y-1 overflow-auto pl-5 text-xs text-fg-2">{run.qualityWarnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul></div> : null}

      {run?.status === 'success' && summary && <>
        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8"><Metric title="最终净值" value={`¥${number(summary.finalEquity)}`} /><Metric title="总收益" value={percent(summary.totalReturn)} colored /><Metric title="年化收益" value={percent(summary.annualizedReturn)} /><Metric title="最大回撤" value={percent(summary.maxDrawdown)} /><Metric title="夏普" value={summary.sharpe?.toFixed(3) ?? '-'} /><Metric title="胜率" value={percent(summary.winRate)} /><Metric title="成交笔数" value={String(summary.tradeCount)} /><Metric title="超额收益" value={percent(summary.excessReturn)} colored /></div>
        <div className="mb-4 inline-flex flex-wrap gap-0.5 rounded-lg bg-surface-2 p-1">{([['overview', '概览'], ['metrics', '每日指标'], ['orders', '订单'], ['trades', '成交'], ['positions', '持仓周期'], ['holdings', '每日持仓'], ['logs', '日志']] as [Tab, string][]).map(([key, label]) => <SegBtn key={key} active={tab === key} onClick={() => { setTab(key); setPage(1); }}>{label}</SegBtn>)}</div>

        {tab === 'overview' && <div className="space-y-4">
          <Card><CardContent className="p-4"><h3 className="mb-3 text-sm font-semibold">策略与基准净值</h3><ResponsiveContainer width="100%" height={330}><LineChart data={chart}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="date" /><YAxis domain={['auto', 'auto']} tickFormatter={value => Number(value).toFixed(0)} /><Tooltip /><Legend /><Line type="monotone" dataKey="equity" name="策略净值" stroke="var(--brand-blue)" dot={false} /><Line type="monotone" dataKey="benchmark" name="基准净值" stroke="var(--fg-3)" strokeDasharray="4 4" dot={false} connectNulls={false} /></LineChart></ResponsiveContainer></CardContent></Card>
          <Card><CardContent className="p-4"><h3 className="mb-3 text-sm font-semibold">回撤曲线</h3><ResponsiveContainer width="100%" height={220}><LineChart data={chart}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="date" /><YAxis tickFormatter={value => `${(Number(value) * 100).toFixed(0)}%`} /><Tooltip /><Line type="monotone" dataKey="drawdown" name="回撤" stroke="var(--down)" dot={false} /></LineChart></ResponsiveContainer></CardContent></Card>
          <Card><CardContent className="p-4"><h3 className="mb-3 text-sm font-semibold">可复现参数</h3><div className="grid gap-3 text-xs md:grid-cols-3"><Param label="策略版本" value={`${run.strategyVersion.key} v${run.strategyVersion.version}`} /><Param label="输入水印" value={run.inputWatermark ?? '-'} mono /><Param label="引擎版本" value={run.engineVersion} mono /><Param label="区间 / 股票池" value={`${run.fromDate.slice(0, 10)}~${run.toDate.slice(0, 10)} · ${universeLabel(run.strategySnapshot.config?.universe)}`} /><Param label="初始资金" value={`¥${number(run.initialCapital)}`} /><Param label="基准" value={run.benchmarkCode ?? '无'} /><Param label="费用 / 滑点" value={JSON.stringify(run.costConfig)} mono /><Param label="因子水印" value={JSON.stringify(run.factorWatermarks)} mono /><Param label="起止时间" value={`${time(run.startedAt)} ~ ${time(run.finishedAt)}`} /></div><details className="mt-4"><summary className="cursor-pointer text-xs text-brand-blue">完整绩效与统计口径</summary><pre className="mt-2 overflow-auto rounded bg-bg p-3 text-xs">{JSON.stringify(summary, null, 2)}</pre></details></CardContent></Card>
        </div>}

        {tab === 'metrics' && <ResultCard title="每日净值指标" subtitle={`${metrics.length} 个交易日`}><Table><TableHeader><TableRow><TableHead>日期</TableHead><TableHead className="text-right">现金</TableHead><TableHead className="text-right">持仓市值</TableHead><TableHead className="text-right">总净值</TableHead><TableHead className="text-right">已实现 / 未实现盈亏</TableHead><TableHead className="text-right">仓位</TableHead><TableHead className="text-right">回撤</TableHead><TableHead className="text-right">基准净值</TableHead></TableRow></TableHeader><TableBody>{metrics.map(row => <TableRow key={row.id}><TableCell>{row.date.slice(0, 10)}</TableCell><TableCell className="text-right font-mono">{number(row.cash)}</TableCell><TableCell className="text-right font-mono">{number(row.marketValue)}</TableCell><TableCell className="text-right font-mono font-medium">{number(row.equity)}</TableCell><TableCell className="text-right font-mono">{number(row.realizedPnl)} / {number(row.unrealizedPnl)}</TableCell><TableCell className="text-right font-mono">{percent(row.exposure)}</TableCell><TableCell className="text-right font-mono text-down">{percent(row.drawdown)}</TableCell><TableCell className="text-right font-mono">{row.benchmarkValue ? number(row.benchmarkValue) : '-'}</TableCell></TableRow>)}</TableBody></Table></ResultCard>}

        {tab === 'orders' && <ResultCard title="目标订单与拒单" subtitle="开盘全成或拒单；现金不足可向下调整买入整手数量并留日志"><Table><TableHeader><TableRow><TableHead>信号日 / 执行日</TableHead><TableHead>股票</TableHead><TableHead>方向</TableHead><TableHead className="text-right">目标数量</TableHead><TableHead>状态</TableHead><TableHead>原因 / 拒单原因</TableHead></TableRow></TableHeader><TableBody>{orders.map(row => <TableRow key={row.id}><TableCell className="text-xs">{row.signalDate.slice(0, 10)}<div className="text-fg-3">{row.executionDate.slice(0, 10)}</div></TableCell><TableCell className="font-mono">{row.stockCode}</TableCell><TableCell>{row.side}</TableCell><TableCell className="text-right font-mono">{row.quantity}</TableCell><TableCell><Badge tone={row.status === 'filled' ? 'success' : row.status === 'rejected' ? 'danger' : 'blue'}>{row.status}</Badge></TableCell><TableCell className="text-xs">{row.reason}<div className="text-danger">{row.rejectionReason}</div></TableCell></TableRow>)}</TableBody></Table><Pager page={page} total={total} onPage={setPage} /></ResultCard>}
        {tab === 'trades' && <ResultCard title="成交记录" subtitle="原始开盘价与滑点后成交价分开保存"><Table><TableHeader><TableRow><TableHead>信号日 / 成交日</TableHead><TableHead>股票</TableHead><TableHead>方向 / 数量</TableHead><TableHead className="text-right">原始开盘</TableHead><TableHead className="text-right">成交价</TableHead><TableHead className="text-right">金额 / 费用</TableHead><TableHead>原因</TableHead></TableRow></TableHeader><TableBody>{trades.map(row => <TableRow key={row.id}><TableCell className="text-xs">{row.signalDate.slice(0, 10)}<div className="text-fg-3">{row.tradeDate.slice(0, 10)}</div></TableCell><TableCell className="font-mono">{row.stockCode}</TableCell><TableCell>{row.side} / {row.quantity}</TableCell><TableCell className="text-right font-mono">{number(row.rawOpenPrice, 6)}</TableCell><TableCell className="text-right font-mono">{number(row.executedPrice, 6)}</TableCell><TableCell className="text-right font-mono">{number(row.grossAmount)} / {number(row.totalFee)}</TableCell><TableCell className="text-xs">{row.reason}</TableCell></TableRow>)}</TableBody></Table><Pager page={page} total={total} onPage={setPage} /></ResultCard>}
        {tab === 'positions' && <ResultCard title="持仓周期" subtitle="包含当前持仓和已平仓周期，已实现盈亏含费用"><Table><TableHeader><TableRow><TableHead>股票</TableHead><TableHead>状态</TableHead><TableHead>开仓 / 平仓</TableHead><TableHead className="text-right">剩余数量</TableHead><TableHead className="text-right">剩余成本</TableHead><TableHead className="text-right">已实现盈亏</TableHead></TableRow></TableHeader><TableBody>{positions.map(row => <TableRow key={row.id}><TableCell className="font-mono">{row.stockCode}</TableCell><TableCell><Badge tone={row.status === 'open' ? 'blue' : 'neutral'}>{row.status}</Badge></TableCell><TableCell className="text-xs">{row.openedAt.slice(0, 10)}<div className="text-fg-3">{row.closedAt?.slice(0, 10) ?? '-'}</div></TableCell><TableCell className="text-right font-mono">{row.quantity}</TableCell><TableCell className="text-right font-mono">{number(row.costCny)}</TableCell><TableCell className={`text-right font-mono ${Number(row.realizedPnl) > 0 ? 'text-up' : Number(row.realizedPnl) < 0 ? 'text-down' : ''}`}>{number(row.realizedPnl)}</TableCell></TableRow>)}</TableBody></Table></ResultCard>}
        {tab === 'holdings' && <ResultCard title="每日持仓快照" subtitle={holdingDate ? `当前展示 ${holdingDate.slice(0, 10)}；详情 API 支持 date 参数查询历史` : '无持仓快照'}><Table><TableHeader><TableRow><TableHead>股票</TableHead><TableHead className="text-right">数量</TableHead><TableHead className="text-right">单位成本</TableHead><TableHead className="text-right">收盘价</TableHead><TableHead className="text-right">市值</TableHead><TableHead className="text-right">未实现盈亏</TableHead></TableRow></TableHeader><TableBody>{holdings.map(row => <TableRow key={row.id}><TableCell className="font-mono">{row.stockCode}</TableCell><TableCell className="text-right font-mono">{row.quantity}</TableCell><TableCell className="text-right font-mono">{number(row.averageCost, 6)}</TableCell><TableCell className="text-right font-mono">{number(row.closePrice, 6)}</TableCell><TableCell className="text-right font-mono">{number(row.marketValue)}</TableCell><TableCell className="text-right font-mono">{number(row.unrealizedPnl)}</TableCell></TableRow>)}</TableBody></Table></ResultCard>}
        {tab === 'logs' && <ResultCard title="运行日志" subtitle="包含拒单、公司行动、缺数据、估值和每日完成事件"><Table><TableHeader><TableRow><TableHead>时间 / 交易日</TableHead><TableHead>级别 / 事件</TableHead><TableHead>消息</TableHead><TableHead>详情</TableHead></TableRow></TableHeader><TableBody>{logs.map(row => <TableRow key={row.id}><TableCell className="whitespace-nowrap text-xs">{time(row.createdAt)}<div className="text-fg-3">{row.tradeDate?.slice(0, 10) ?? '-'}</div></TableCell><TableCell><Badge tone={row.level === 'warning' ? 'warning' : row.level === 'error' ? 'danger' : 'neutral'}>{row.level}</Badge><div className="mt-1 font-mono text-[10px]">{row.event}</div></TableCell><TableCell className="text-xs">{row.message}</TableCell><TableCell className="max-w-[300px] truncate font-mono text-[10px]" title={JSON.stringify(row.detail)}>{row.detail ? JSON.stringify(row.detail) : '-'}</TableCell></TableRow>)}</TableBody></Table><Pager page={page} total={total} onPage={setPage} /></ResultCard>}
      </>}
      {!run && !error && <div className="py-20 text-center text-sm text-fg-3">加载中…</div>}
    </div>
  );
}

function Metric({ title, value, colored = false }: { title: string; value: string; colored?: boolean }) { const numeric = Number.parseFloat(value); return <Card><CardContent className="p-3"><div className="text-[11px] text-fg-3">{title}</div><div className={`mt-1 truncate text-[15px] font-semibold ${colored && numeric > 0 ? 'text-up' : colored && numeric < 0 ? 'text-down' : ''}`}>{value}</div></CardContent></Card>; }
function Param({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) { return <div><div className="text-fg-3">{label}</div><div className={`mt-1 break-all ${mono ? 'font-mono text-[10px]' : 'font-medium'}`}>{value}</div></div>; }
function ResultCard({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) { return <Card><CardContent className="p-0"><div className="border-b border-border px-4 py-3"><h3 className="text-sm font-semibold">{title}</h3><p className="mt-1 text-[11px] text-fg-3">{subtitle}</p></div><div className="overflow-x-auto">{children}</div></CardContent></Card>; }
function Pager({ page, total, onPage }: { page: number; total: number; onPage: (page: number) => void }) { const pages = Math.max(1, Math.ceil(total / 100)); return <div className="flex items-center justify-end gap-2 border-t border-border p-3"><Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>上一页</Button><span className="text-xs text-fg-3">{page} / {pages} · {total} 条</span><Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>下一页</Button></div>; }
