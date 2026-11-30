'use client';

import * as React from 'react';
import { AlertTriangle, CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

interface IngestionRun {
  id: string;
  source: string;
  dataset: string;
  status: string;
  requestCount: number;
  rowsRead: number;
  rowsWritten: number;
  rowsRejected: number;
  cursorAfter: unknown;
  message: string | null;
  startedAt: string;
  finishedAt: string | null;
  _count: { rawPayloads: number; qualityIssues: number };
}
interface QualityIssue {
  id: string;
  runId: string | null;
  ruleKey: string;
  entityType: string;
  entityKey: string;
  tradeDate: string | null;
  severity: string;
  status: string;
  detail: unknown;
  createdAt: string;
}
interface Cursor { source: string; dataset: string; partitionKey: string; cursor: unknown; updatedAt: string }
interface CronRun { id: number; jobId: string; trigger: string; status: string; message: string | null; startedAt: string; finishedAt: string | null }
interface LineageData {
  runs: IngestionRun[];
  issues: QualityIssue[];
  cursors: Cursor[];
  cronRuns: CronRun[];
  sources: string[];
  datasets: string[];
}

const time = (value: string | null) => value ? new Date(value).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : '-';
const jsonPreview = (value: unknown) => {
  if (value == null) return '-';
  const text = JSON.stringify(value);
  return text.length > 180 ? `${text.slice(0, 180)}…` : text;
};

export function DataLineageTab() {
  const [data, setData] = React.useState<LineageData | null>(null);
  const [source, setSource] = React.useState('all');
  const [dataset, setDataset] = React.useState('all');
  const [status, setStatus] = React.useState('all');
  const [issueStatus, setIssueStatus] = React.useState('all');
  const [keyword, setKeyword] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (source !== 'all') params.set('source', source);
      if (dataset !== 'all') params.set('dataset', dataset);
      if (status !== 'all') params.set('status', status);
      if (issueStatus !== 'all') params.set('issueStatus', issueStatus);
      const response = await fetch(`/api/data/lineage?${params}`);
      const json = await response.json();
      if (!response.ok || json.code !== 200) throw new Error(json.message || '质量与血缘加载失败');
      setData(json.data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '质量与血缘加载失败');
    } finally {
      setLoading(false);
    }
  }, [dataset, issueStatus, source, status]);

  React.useEffect(() => { void load(); }, [load]);

  const counts = React.useMemo(() => ({
    running: data?.runs.filter(item => item.status === 'running').length ?? 0,
    failed: data?.runs.filter(item => item.status === 'failed').length ?? 0,
    openIssues: data?.issues.filter(item => item.status === 'open').length ?? 0,
    written: data?.runs.reduce((sum, item) => sum + item.rowsWritten, 0) ?? 0,
  }), [data]);
  const filteredRuns = data?.runs.filter(item => !keyword || `${item.source}${item.dataset}${item.message ?? ''}`.toLowerCase().includes(keyword.toLowerCase())) ?? [];

  return (
    <div className="space-y-4">
      <div><h2 className="text-[16px] font-semibold">数据质量与采集血缘</h2><p className="mt-1 text-xs text-fg-3">追踪每次采集的输入水位、读写行数、质量异常与原始证据数量</p></div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard label="最近运行中" value={counts.running} icon={<RefreshCw size={16} />} />
        <MetricCard label="最近失败" value={counts.failed} icon={<XCircle size={16} />} tone="danger" />
        <MetricCard label="未解决异常" value={counts.openIssues} icon={<AlertTriangle size={16} />} tone="warning" />
        <MetricCard label="本页写入行数" value={counts.written} icon={<CheckCircle2 size={16} />} tone="success" />
      </div>

      <Card><CardContent className="flex flex-wrap items-center gap-2 p-3">
        <Select value={source} onValueChange={setSource}><SelectTrigger className="h-8 w-[150px]" /><SelectContent><SelectItem value="all">全部数据源</SelectItem>{data?.sources.map(item => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select>
        <Select value={dataset} onValueChange={setDataset}><SelectTrigger className="h-8 w-[190px]" /><SelectContent><SelectItem value="all">全部数据集</SelectItem>{data?.datasets.map(item => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select>
        <Select value={status} onValueChange={setStatus}><SelectTrigger className="h-8 w-[120px]" /><SelectContent><SelectItem value="all">全部状态</SelectItem>{['running', 'success', 'failed'].map(item => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select>
        <Input value={keyword} onChange={event => setKeyword(event.target.value)} placeholder="筛选当前结果" className="h-8 w-[180px] text-xs" />
        <Button size="sm" variant="secondary" onClick={() => void load()} disabled={loading}><RefreshCw size={13} className={`mr-1 ${loading ? 'animate-spin' : ''}`} />刷新</Button>
      </CardContent></Card>
      {error && <div className="rounded border border-danger/30 bg-danger/5 p-3 text-xs text-danger">{error}</div>}

      <Card><CardContent className="p-0">
        <SectionTitle title="采集运行" subtitle="最近 100 条；参数、水位与 JSON 均在接口侧脱敏" />
        <Table><TableHeader><TableRow><TableHead>开始时间</TableHead><TableHead>数据源 / 数据集</TableHead><TableHead>状态</TableHead><TableHead className="text-right">请求</TableHead><TableHead className="text-right">读取 / 写入 / 拒绝</TableHead><TableHead>输入水位</TableHead><TableHead className="text-right">证据 / 异常</TableHead><TableHead>消息</TableHead></TableRow></TableHeader>
          <TableBody>{filteredRuns.map(run => <TableRow key={run.id}>
            <TableCell className="whitespace-nowrap text-xs">{time(run.startedAt)}<div className="text-[10px] text-fg-3">结束 {time(run.finishedAt)}</div></TableCell>
            <TableCell><div className="font-medium">{run.source}</div><div className="font-mono text-[11px] text-fg-3">{run.dataset}</div></TableCell>
            <TableCell><StatusBadge status={run.status} /></TableCell><TableCell className="text-right font-mono">{run.requestCount}</TableCell>
            <TableCell className="whitespace-nowrap text-right font-mono">{run.rowsRead} / {run.rowsWritten} / <span className={run.rowsRejected ? 'text-danger' : ''}>{run.rowsRejected}</span></TableCell>
            <TableCell className="max-w-[210px] truncate font-mono text-[10px]" title={jsonPreview(run.cursorAfter)}>{jsonPreview(run.cursorAfter)}</TableCell>
            <TableCell className="text-right font-mono">{run._count.rawPayloads} / {run._count.qualityIssues}</TableCell>
            <TableCell className="max-w-[200px] truncate text-xs" title={run.message ?? ''}>{run.message ?? '-'}</TableCell>
          </TableRow>)}{!loading && filteredRuns.length === 0 && <EmptyRow cols={8} text="暂无采集运行记录" />}{loading && <EmptyRow cols={8} text="加载中…" />}</TableBody>
        </Table>
      </CardContent></Card>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card><CardContent className="p-0"><SectionTitle title="质量异常" subtitle="最近 100 条" action={<Select value={issueStatus} onValueChange={setIssueStatus}><SelectTrigger className="h-7 w-[110px]" /><SelectContent><SelectItem value="all">全部状态</SelectItem><SelectItem value="open">未解决</SelectItem><SelectItem value="resolved">已解决</SelectItem></SelectContent></Select>} />
          <Table><TableHeader><TableRow><TableHead>时间 / 规则</TableHead><TableHead>实体</TableHead><TableHead>级别 / 状态</TableHead><TableHead>详情</TableHead></TableRow></TableHeader><TableBody>
            {data?.issues.map(issue => <TableRow key={issue.id}><TableCell className="text-xs">{time(issue.createdAt)}<div className="font-mono text-[11px]">{issue.ruleKey}</div></TableCell><TableCell className="text-xs">{issue.entityType}<div className="font-mono text-[11px]">{issue.entityKey}</div></TableCell><TableCell><Badge tone={issue.severity === 'critical' ? 'danger' : 'warning'}>{issue.severity}</Badge><div className="mt-1 text-[11px] text-fg-3">{issue.status}</div></TableCell><TableCell className="max-w-[240px] truncate font-mono text-[10px]" title={jsonPreview(issue.detail)}>{jsonPreview(issue.detail)}</TableCell></TableRow>)}
            {!loading && !data?.issues.length && <EmptyRow cols={4} text="暂无质量异常" />}
          </TableBody></Table>
        </CardContent></Card>

        <Card><CardContent className="p-0"><SectionTitle title="当前采集水位" subtitle="按数据源、数据集和分区保存" />
          <Table><TableHeader><TableRow><TableHead>数据源 / 数据集</TableHead><TableHead>分区</TableHead><TableHead>水位</TableHead><TableHead>更新时间</TableHead></TableRow></TableHeader><TableBody>
            {data?.cursors.map(item => <TableRow key={`${item.source}:${item.dataset}:${item.partitionKey}`}><TableCell><div>{item.source}</div><div className="font-mono text-[11px] text-fg-3">{item.dataset}</div></TableCell><TableCell className="font-mono text-xs">{item.partitionKey}</TableCell><TableCell className="max-w-[200px] truncate font-mono text-[10px]" title={jsonPreview(item.cursor)}>{jsonPreview(item.cursor)}</TableCell><TableCell className="whitespace-nowrap text-xs">{time(item.updatedAt)}</TableCell></TableRow>)}
            {!loading && !data?.cursors.length && <EmptyRow cols={4} text="暂无采集水位" />}
          </TableBody></Table>
        </CardContent></Card>
      </div>

      <Card><CardContent className="p-0"><SectionTitle title="定时任务运行" subtitle="最近 50 条 cron_run，与回测独立运行记录分离" />
        <Table><TableHeader><TableRow><TableHead>ID</TableHead><TableHead>任务</TableHead><TableHead>触发</TableHead><TableHead>状态</TableHead><TableHead>开始 / 结束</TableHead><TableHead>消息</TableHead></TableRow></TableHeader><TableBody>
          {data?.cronRuns.map(run => <TableRow key={run.id}><TableCell className="font-mono">{run.id}</TableCell><TableCell className="font-mono">{run.jobId}</TableCell><TableCell>{run.trigger}</TableCell><TableCell><StatusBadge status={run.status} /></TableCell><TableCell className="text-xs">{time(run.startedAt)}<div className="text-fg-3">{time(run.finishedAt)}</div></TableCell><TableCell className="max-w-[320px] truncate text-xs">{run.message ?? '-'}</TableCell></TableRow>)}
          {!loading && !data?.cronRuns.length && <EmptyRow cols={6} text="暂无定时任务运行记录" />}
        </TableBody></Table>
      </CardContent></Card>
    </div>
  );
}

function MetricCard({ label, value, icon, tone = 'neutral' }: { label: string; value: number; icon: React.ReactNode; tone?: string }) {
  return <Card><CardContent className="flex items-center justify-between p-4"><div><div className="text-xs text-fg-3">{label}</div><div className={`mt-1 text-xl font-semibold ${tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning' : tone === 'success' ? 'text-success' : ''}`}>{value}</div></div><span className="text-fg-3">{icon}</span></CardContent></Card>;
}
function SectionTitle({ title, subtitle, action }: { title: string; subtitle: string; action?: React.ReactNode }) {
  return <div className="flex items-center justify-between border-b border-border px-4 py-3"><div><h3 className="text-sm font-semibold">{title}</h3><p className="mt-0.5 text-[11px] text-fg-3">{subtitle}</p></div>{action}</div>;
}
function StatusBadge({ status }: { status: string }) {
  return <Badge tone={status === 'success' ? 'success' : status === 'failed' ? 'danger' : status === 'running' ? 'blue' : 'neutral'}>{status}</Badge>;
}
function EmptyRow({ cols, text }: { cols: number; text: string }) {
  return <TableRow><TableCell colSpan={cols} className="py-8 text-center text-xs text-fg-3">{text}</TableCell></TableRow>;
}
