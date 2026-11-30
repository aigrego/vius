'use client';

import * as React from 'react';
import Link from 'next/link';
import { Plus, RefreshCw, Settings2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { universeLabel } from '@/components/research/UniverseFields';

interface Strategy {
  id: string;
  ownerId: string | null;
  ownerKey: string;
  key: string;
  version: number;
  name: string;
  description: string | null;
  config: Record<string, unknown>;
  status: string;
  createdAt: string;
}

const DEFAULT_CONFIG = {
  universe: { type: 'watchlist' },
  filters: [
    { key: 'volume_ratio_20d', version: 1, op: 'gte', value: 2 },
    { key: 'price_position_120d', version: 1, op: 'lte', value: 0.2 },
  ],
  sort: { key: 'volume_ratio_20d', version: 1, direction: 'desc' },
  maxPositions: 10, weighting: 'equal', maxWeight: 1, holdingDays: 5, rebalanceDays: 1,
  benchmarkCode: 'SH000300', riskFreeRate: 0,
  costs: { commissionRate: 0.0003, minCommission: 5, stampDutyRate: 0.0005, slippageBps: 0, dividendTaxRate: 0 },
};

async function requestJson(url: string, options?: RequestInit) {
  const response = await fetch(url, options);
  const json = await response.json().catch(() => null);
  if (!response.ok || json?.code !== 200) throw new Error(json?.message || '请求失败');
  return json.data;
}

export default function StrategiesPage() {
  const [strategies, setStrategies] = React.useState<Strategy[]>([]);
  const [selectedId, setSelectedId] = React.useState('');
  const [canWrite, setCanWrite] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [editorOpen, setEditorOpen] = React.useState(false);
  const [mode, setMode] = React.useState<'create' | 'version'>('create');
  const [key, setKey] = React.useState('my_strategy');
  const [name, setName] = React.useState('我的策略');
  const [description, setDescription] = React.useState('');
  const [config, setConfig] = React.useState(JSON.stringify(DEFAULT_CONFIG, null, 2));
  const [saving, setSaving] = React.useState(false);
  const selected = strategies.find(item => item.id === selectedId) ?? null;

  const load = React.useCallback(async () => {
    try {
      const data = await requestJson('/api/strategies');
      setStrategies(data);
      setSelectedId(old => old && data.some((item: Strategy) => item.id === old) ? old : data[0]?.id ?? '');
      setError(null);
    } catch (reason) { setError(reason instanceof Error ? reason.message : '策略加载失败'); }
  }, []);
  React.useEffect(() => {
    void load();
    void requestJson('/api/auth/permissions').then(data => setCanWrite(data.levels?.['/strategies'] === 'rw')).catch(() => {});
  }, [load]);

  const openEditor = (nextMode: 'create' | 'version') => {
    setMode(nextMode);
    setKey(nextMode === 'version' ? selected?.key ?? '' : 'my_strategy');
    setName(nextMode === 'version' ? selected?.name ?? '' : '我的策略');
    setDescription(nextMode === 'version' ? selected?.description ?? '' : '');
    setConfig(JSON.stringify(nextMode === 'version' ? selected?.config ?? DEFAULT_CONFIG : DEFAULT_CONFIG, null, 2));
    setEditorOpen(true);
  };
  const save = async () => {
    setSaving(true);
    try {
      const data = await requestJson(mode === 'create' ? '/api/strategies' : `/api/strategies/${selectedId}/versions`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key, name, description, config: JSON.parse(config) }),
      });
      setSelectedId(data.id);
      setEditorOpen(false);
      setNotice(mode === 'create' ? '策略已创建' : `已创建不可变版本 v${data.version}`);
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : '保存失败'); }
    finally { setSaving(false); }
  };

  return (
    <div className="min-h-screen bg-bg p-6">
      <header className="mb-5 flex items-center justify-between"><div><h1 className="text-[22px] font-semibold">策略管理</h1><p className="mt-1 text-[13px] text-fg-3">受限配置、精确因子版本和不可变策略快照</p></div><div className="flex gap-2"><Button variant="secondary" size="sm" onClick={() => void load()}><RefreshCw size={14} className="mr-1" />刷新</Button>{canWrite && <Button size="sm" onClick={() => openEditor('create')}><Plus size={14} className="mr-1" />新建策略</Button>}</div></header>
      {(error || notice) && <div className={`mb-4 rounded border px-3 py-2 text-xs ${error ? 'border-danger/30 text-danger' : 'border-success/30 text-success'}`}>{error ?? notice}<button className="ml-3 underline" onClick={() => { setError(null); setNotice(null); }}>关闭</button></div>}
      <div className="flex gap-4">
        <aside className="w-[270px] flex-none rounded-lg border border-border bg-surface p-3"><div className="max-h-[calc(100vh-170px)] space-y-1 overflow-y-auto">{strategies.map(item => <button type="button" key={item.id} onClick={() => setSelectedId(item.id)} className={`w-full rounded-md px-3 py-2 text-left ${selectedId === item.id ? 'bg-surface-2 text-brand-blue' : 'hover:bg-surface-2'}`}><div className="flex items-center gap-2"><span className="truncate text-[13px] font-medium">{item.name}</span><Badge tone={item.ownerKey === '*' ? 'blue' : 'neutral'}>v{item.version}</Badge></div><div className="mt-1 truncate font-mono text-[10px] text-fg-3">{item.key}</div></button>)}</div></aside>
        <main className="min-w-0 flex-1 space-y-4">{selected ? <>
          <div className="flex flex-wrap items-center justify-between gap-3"><div><div className="flex items-center gap-2"><Settings2 size={18} className="text-brand-blue" /><h2 className="text-lg font-semibold">{selected.name}</h2><Badge tone={selected.ownerKey === '*' ? 'blue' : 'neutral'}>{selected.ownerKey === '*' ? '内置只读' : '我的策略'}</Badge><Badge tone={selected.status === 'active' ? 'success' : 'neutral'}>{selected.status}</Badge></div><p className="mt-1 font-mono text-xs text-fg-3">{selected.key} · v{selected.version}</p></div><div className="flex gap-2">{canWrite && selected.ownerKey !== '*' && <Button variant="secondary" size="sm" onClick={() => openEditor('version')}>创建新版本</Button>}<Link href={`/backtests?strategy=${selected.id}`}><Button size="sm">发起回测</Button></Link></div></div>
          <Card><CardContent className="p-4"><h3 className="text-sm font-semibold">策略说明</h3><p className="mt-2 text-sm text-fg-2">{selected.description ?? '暂无描述'}</p><div className="mt-4 grid gap-3 text-xs md:grid-cols-4"><Summary label="股票池" value={universeLabel(selected.config.universe)} /><Summary label="最大持仓" value={String(selected.config.maxPositions ?? '-')} /><Summary label="持有交易日" value={String(selected.config.holdingDays ?? '-')} /><Summary label="调仓周期" value={`${String(selected.config.rebalanceDays ?? '-')} 日`} /></div></CardContent></Card>
          <Card><CardContent className="p-4"><h3 className="mb-2 text-sm font-semibold">受限策略配置</h3><pre className="max-h-[620px] overflow-auto rounded-lg bg-bg p-4 font-mono text-xs leading-relaxed">{JSON.stringify(selected.config, null, 2)}</pre></CardContent></Card>
        </> : <div className="py-20 text-center text-sm text-fg-3">暂无策略</div>}</main>
      </div>
      <Dialog open={editorOpen} onOpenChange={setEditorOpen}><DialogContent className="max-w-3xl p-5"><h3 className="text-lg font-semibold">{mode === 'create' ? '新建策略' : '创建不可变新版本'}</h3><div className="mt-4 grid grid-cols-2 gap-3"><div><Label>Key</Label><Input disabled={mode === 'version'} value={key} onChange={event => setKey(event.target.value)} className="font-mono" /></div><div><Label>名称</Label><Input value={name} onChange={event => setName(event.target.value)} /></div></div><div className="mt-3"><Label>描述</Label><Input value={description} onChange={event => setDescription(event.target.value)} /></div><div className="mt-3"><Label>配置 JSON</Label><Textarea value={config} onChange={event => setConfig(event.target.value)} className="mt-1 min-h-[400px] font-mono text-xs" /><p className="mt-1 text-[11px] text-fg-3">仅支持白名单字段；执行方式固定为 T 日信号、T+1 开盘成交。</p></div><div className="mt-5 flex justify-end gap-2"><Button variant="secondary" onClick={() => setEditorOpen(false)}>取消</Button><Button disabled={saving} onClick={() => void save()}>{saving ? '保存中…' : '保存版本'}</Button></div></DialogContent></Dialog>
    </div>
  );
}
function Summary({ label, value }: { label: string; value: string }) { return <div><div className="text-fg-3">{label}</div><div className="mt-1 font-medium">{value}</div></div>; }
