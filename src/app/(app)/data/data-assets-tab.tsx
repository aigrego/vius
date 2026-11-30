'use client';

import * as React from 'react';
import { Database, Search, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

interface Column { key: string; label: string; type: string }
interface Dataset {
  key: string;
  label: string;
  category: string;
  description: string;
  columns: Column[];
  filters: { code: boolean; date: boolean; source: boolean; keyword: boolean };
}
interface Row { __id: string; [key: string]: unknown }
interface Overview {
  total: number;
  stockCount: number | null;
  latestDataDate: string | null;
  lastSuccessAt: string | null;
  lastSuccessSource: string | null;
}
interface Filters { code: string; from: string; to: string; source: string; keyword: string }

const EMPTY_FILTERS: Filters = { code: '', from: '', to: '', source: '', keyword: '' };

const formatNumber = (value: number) => new Intl.NumberFormat('zh-CN').format(value);

function displayValue(value: unknown, type: string, detail = false): string {
  if (value == null || value === '') return '-';
  if (type === 'boolean') return value ? '是' : '否';
  if (type === 'date') return String(value).slice(0, 10);
  if (type === 'datetime') {
    const date = new Date(String(value));
    return Number.isFinite(date.getTime()) ? date.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }) : String(value);
  }
  if (type === 'number' || type === 'bigint' || type === 'decimal') {
    const text = String(value);
    const numeric = Number(text);
    return Number.isFinite(numeric) ? new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 6 }).format(numeric) : text;
  }
  if (type === 'json' && value && typeof value === 'object') {
    const summary = value as { preview?: string | null; bytes?: number };
    return summary.preview ?? `(${summary.bytes ?? 0} 字节)`;
  }
  const text = typeof value === 'object' ? JSON.stringify(value, null, detail ? 2 : 0) : String(value);
  return !detail && text.length > 180 ? `${text.slice(0, 180)}…` : text;
}

export function DataAssetsTab() {
  const [catalog, setCatalog] = React.useState<Dataset[]>([]);
  const [categories, setCategories] = React.useState<string[]>([]);
  const [category, setCategory] = React.useState('all');
  const [datasetSearch, setDatasetSearch] = React.useState('');
  const [selectedKey, setSelectedKey] = React.useState('');
  const [draft, setDraft] = React.useState<Filters>(EMPTY_FILTERS);
  const [filters, setFilters] = React.useState<Filters>(EMPTY_FILTERS);
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(20);
  const [columns, setColumns] = React.useState<Column[]>([]);
  const [rows, setRows] = React.useState<Row[]>([]);
  const [total, setTotal] = React.useState(0);
  const [overview, setOverview] = React.useState<Overview | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [detail, setDetail] = React.useState<{ columns: Column[]; row: Row } | null>(null);
  const [detailLoading, setDetailLoading] = React.useState(false);

  React.useEffect(() => {
    void (async () => {
      try {
        const response = await fetch('/api/data/datasets');
        const json = await response.json();
        if (!response.ok || json.code !== 200) throw new Error(json.message || '数据集目录加载失败');
        setCatalog(json.data.datasets);
        setCategories(json.data.categories);
        if (json.data.datasets[0]) setSelectedKey(json.data.datasets[0].key);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : '数据集目录加载失败');
      }
    })();
  }, []);

  const selected = catalog.find(item => item.key === selectedKey) ?? null;
  const queryString = React.useCallback((view: string, targetPage = page) => {
    const params = new URLSearchParams({ view, page: String(targetPage), pageSize: String(pageSize) });
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
    return params.toString();
  }, [filters, page, pageSize]);

  const load = React.useCallback(async () => {
    if (!selectedKey) return;
    setLoading(true);
    setError(null);
    try {
      const [listResponse, overviewResponse] = await Promise.all([
        fetch(`/api/data/datasets/${encodeURIComponent(selectedKey)}?${queryString('list')}`),
        fetch(`/api/data/datasets/${encodeURIComponent(selectedKey)}?${queryString('overview')}`),
      ]);
      const [listJson, overviewJson] = await Promise.all([listResponse.json(), overviewResponse.json()]);
      if (!listResponse.ok || listJson.code !== 200) throw new Error(listJson.message || '数据查询失败');
      if (!overviewResponse.ok || overviewJson.code !== 200) throw new Error(overviewJson.message || '概览查询失败');
      setRows(listJson.data.rows);
      setColumns(listJson.data.columns);
      setTotal(listJson.data.total);
      setOverview(overviewJson.data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '数据查询失败');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [queryString, selectedKey]);

  React.useEffect(() => { void load(); }, [load]);

  const selectDataset = (key: string) => {
    setSelectedKey(key);
    setDraft(EMPTY_FILTERS);
    setFilters(EMPTY_FILTERS);
    setPage(1);
    setDetail(null);
  };

  const openDetail = async (row: Row) => {
    setDetailLoading(true);
    try {
      const params = new URLSearchParams({ view: 'detail', id: row.__id });
      const response = await fetch(`/api/data/datasets/${encodeURIComponent(selectedKey)}?${params}`);
      const json = await response.json();
      if (!response.ok || json.code !== 200) throw new Error(json.message || '详情加载失败');
      setDetail(json.data);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '详情加载失败');
    } finally {
      setDetailLoading(false);
    }
  };

  const visibleDatasets = catalog.filter(item =>
    (category === 'all' || item.category === category)
    && (!datasetSearch || `${item.label}${item.description}${item.key}`.toLowerCase().includes(datasetSearch.toLowerCase())),
  );
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="flex min-h-[640px] gap-4">
      <aside className="w-[230px] flex-none rounded-lg border border-border bg-surface p-3">
        <div className="relative mb-2">
          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-fg-3" />
          <Input value={datasetSearch} onChange={event => setDatasetSearch(event.target.value)} placeholder="搜索数据集" className="h-8 pl-8 text-xs" />
        </div>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger className="mb-3 h-8 w-full text-xs" />
          <SelectContent>
            <SelectItem value="all">全部分类</SelectItem>
            {categories.map(item => <SelectItem key={item} value={item}>{item}</SelectItem>)}
          </SelectContent>
        </Select>
        <div className="max-h-[590px] space-y-0.5 overflow-y-auto">
          {visibleDatasets.map(item => (
            <button
              type="button" key={item.key} onClick={() => selectDataset(item.key)}
              className={`w-full rounded-md px-2.5 py-2 text-left text-[12.5px] transition-colors ${selectedKey === item.key ? 'bg-brand-blue-tint-8 font-medium text-brand-blue' : 'text-fg-2 hover:bg-surface-2'}`}
            >
              <span className="block truncate">{item.label}</span>
              <span className="mt-0.5 block truncate font-mono text-[10px] text-fg-3">{item.key}</span>
            </button>
          ))}
          {visibleDatasets.length === 0 && <div className="py-8 text-center text-xs text-fg-3">无匹配数据集</div>}
        </div>
      </aside>

      <section className="min-w-0 flex-1 space-y-4">
        {selected && (
          <>
            <div>
              <div className="flex items-center gap-2">
                <Database size={17} className="text-brand-blue" />
                <h2 className="text-[17px] font-semibold">{selected.label}</h2>
                <Badge tone="neutral">{selected.category}</Badge>
              </div>
              <p className="mt-1 text-xs text-fg-3">{selected.description} · {selected.key}</p>
            </div>

            <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
              <OverviewCard label="当前筛选行数" value={overview ? formatNumber(overview.total) : '-'} />
              <OverviewCard label="覆盖股票数" value={overview?.stockCount != null ? formatNumber(overview.stockCount) : '-'} />
              <OverviewCard label="最近数据日期" value={overview?.latestDataDate ? displayValue(overview.latestDataDate, 'datetime') : '-'} />
              <OverviewCard label="最近成功采集" value={overview?.lastSuccessAt ? displayValue(overview.lastSuccessAt, 'datetime') : '-'} hint={overview?.lastSuccessSource} />
            </div>

            <Card><CardContent className="flex flex-wrap items-end gap-2 p-3">
              {selected.filters.code && <FilterInput label="股票代码" value={draft.code} onChange={value => setDraft(old => ({ ...old, code: value }))} placeholder="SH600519 / 600519" />}
              {selected.filters.keyword && <FilterInput label="关键字" value={draft.keyword} onChange={value => setDraft(old => ({ ...old, keyword: value }))} placeholder="代码、名称或内容" />}
              {selected.filters.source && <FilterInput label="数据源" value={draft.source} onChange={value => setDraft(old => ({ ...old, source: value }))} placeholder="eastmoney" />}
              {selected.filters.date && (
                <>
                  <FilterInput label="开始日期" type="date" value={draft.from} onChange={value => setDraft(old => ({ ...old, from: value }))} />
                  <FilterInput label="结束日期" type="date" value={draft.to} onChange={value => setDraft(old => ({ ...old, to: value }))} />
                </>
              )}
              <Button size="sm" onClick={() => { setFilters(draft); setPage(1); }}><Search size={13} className="mr-1" />查询</Button>
              <Button size="sm" variant="ghost" onClick={() => { setDraft(EMPTY_FILTERS); setFilters(EMPTY_FILTERS); setPage(1); }}>重置</Button>
              <span className="ml-auto text-xs text-fg-3">共 {formatNumber(total)} 行</span>
            </CardContent></Card>

            <Card><CardContent className="p-0">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader><TableRow className="hover:bg-transparent">
                    {columns.map(column => <TableHead key={column.key} className="whitespace-nowrap">{column.label}</TableHead>)}
                    <TableHead className="w-[64px]">详情</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>
                    {rows.map(row => (
                      <TableRow key={row.__id} className="cursor-pointer" onClick={() => void openDetail(row)}>
                        {columns.map(column => <TableCell key={column.key} className="max-w-[260px] truncate whitespace-nowrap font-mono text-[12px]" title={displayValue(row[column.key], column.type)}>{displayValue(row[column.key], column.type)}</TableCell>)}
                        <TableCell><Button variant="ghost" size="sm" disabled={detailLoading}>查看</Button></TableCell>
                      </TableRow>
                    ))}
                    {!loading && rows.length === 0 && <TableRow><TableCell colSpan={columns.length + 1} className="py-12 text-center text-fg-3">{error ?? '当前筛选条件下暂无数据'}</TableCell></TableRow>}
                    {loading && <TableRow><TableCell colSpan={columns.length + 1} className="py-12 text-center text-fg-3">加载中…</TableCell></TableRow>}
                  </TableBody>
                </Table>
              </div>
              <div className="flex items-center justify-between border-t border-border px-3 py-2 text-xs">
                <div className="flex items-center gap-2 text-fg-3">每页
                  <Select value={String(pageSize)} onValueChange={value => { setPageSize(Number(value)); setPage(1); }}>
                    <SelectTrigger className="h-7 w-[70px]" /><SelectContent>{[20, 50, 100].map(size => <SelectItem key={size} value={String(size)}>{size}</SelectItem>)}</SelectContent>
                  </Select>条
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" size="sm" disabled={page <= 1 || loading} onClick={() => setPage(old => old - 1)}>上一页</Button>
                  <span className="text-fg-3">{page} / {totalPages}</span>
                  <Button variant="secondary" size="sm" disabled={page >= totalPages || loading} onClick={() => setPage(old => old + 1)}>下一页</Button>
                </div>
              </div>
            </CardContent></Card>
          </>
        )}
        {!selected && !error && <div className="py-20 text-center text-sm text-fg-3">正在加载数据集目录…</div>}
        {error && !selected && <div className="py-20 text-center text-sm text-danger">{error}</div>}
      </section>

      {detail && (
        <div className="fixed inset-0 z-[2000]">
          <button type="button" aria-label="关闭详情" className="absolute inset-0 bg-[rgba(11,18,32,0.45)]" onClick={() => setDetail(null)} />
          <aside role="dialog" aria-modal="true" className="absolute right-0 top-0 flex h-full w-[min(680px,94vw)] flex-col border-l border-border bg-surface shadow-4">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <div><h3 className="font-semibold">{selected?.label} · 行详情</h3><p className="mt-1 text-xs text-fg-3">大字段仅显示截断并脱敏的安全摘要</p></div>
              <Button variant="ghost" size="sm" onClick={() => setDetail(null)}><X size={16} /></Button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-5">
              {detail.columns.map(column => (
                <div key={column.key} className="grid grid-cols-[130px_1fr] gap-3 border-b border-border pb-3 text-xs last:border-0">
                  <div className="font-medium text-fg-3">{column.label}<div className="mt-0.5 font-mono text-[10px]">{column.key}</div></div>
                  <pre className="max-h-[280px] overflow-auto whitespace-pre-wrap break-all rounded bg-bg p-2 font-mono text-[11px] text-fg-2">{displayValue(detail.row[column.key], column.type, true)}</pre>
                </div>
              ))}
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

function OverviewCard({ label, value, hint }: { label: string; value: string; hint?: string | null }) {
  return <Card><CardContent className="p-3"><div className="text-xs text-fg-3">{label}</div><div className="mt-1 truncate text-[15px] font-semibold" title={value}>{value}</div>{hint && <div className="mt-0.5 truncate text-[10px] text-fg-3">{hint}</div>}</CardContent></Card>;
}

function FilterInput({ label, value, onChange, placeholder, type = 'text' }: { label: string; value: string; onChange: (value: string) => void; placeholder?: string; type?: string }) {
  return <label className="block"><span className="mb-1 block text-[11px] text-fg-3">{label}</span><Input type={type} value={value} placeholder={placeholder} onChange={event => onChange(event.target.value)} className="h-8 w-[150px] text-xs" /></label>;
}
