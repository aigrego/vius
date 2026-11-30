'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

export interface UniverseValue {
  type: 'all_a' | 'watchlist' | 'custom' | 'plate';
  codesText?: string;
  plateCode?: string;
}

export const DEFAULT_UNIVERSE: UniverseValue = { type: 'all_a', codesText: '', plateCode: '' };

export function universePayload(value: UniverseValue): unknown {
  if (value.type === 'custom') return { type: 'custom', codes: (value.codesText ?? '').split(/[\s,，]+/).map(code => code.trim()).filter(Boolean) };
  if (value.type === 'plate') return { type: 'plate', plateCode: value.plateCode?.trim() };
  return { type: value.type };
}

export function universeLabel(value: unknown): string {
  if (!value || typeof value !== 'object') return '-';
  const spec = value as { type?: string; codes?: string[]; plateCode?: string };
  if (spec.type === 'all_a') return '全A';
  if (spec.type === 'watchlist') return '我的关注股';
  if (spec.type === 'custom') return `自定义 ${spec.codes?.length ?? 0} 只`;
  if (spec.type === 'plate') return `板块 ${spec.plateCode ?? ''}`;
  return '-';
}

export function UniverseFields({ value, onChange, idPrefix = 'universe' }: { value: UniverseValue; onChange: (value: UniverseValue) => void; idPrefix?: string }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={`${idPrefix}-type`}>股票池</Label>
      <Select value={value.type} onValueChange={type => onChange({ ...value, type: type as UniverseValue['type'] })}>
        <SelectTrigger id={`${idPrefix}-type`} className="w-full" />
        <SelectContent>
          <SelectItem value="all_a">全A（按历史上市/状态）</SelectItem>
          <SelectItem value="watchlist">我的关注股（运行时冻结）</SelectItem>
          <SelectItem value="custom">自定义代码</SelectItem>
          <SelectItem value="plate">板块历史成分</SelectItem>
        </SelectContent>
      </Select>
      {value.type === 'custom' && (
        <Textarea value={value.codesText ?? ''} onChange={event => onChange({ ...value, codesText: event.target.value })} placeholder="SH600519, SZ000001, BJ430047；也支持 6 位裸码" className="min-h-[88px] font-mono text-xs" />
      )}
      {value.type === 'plate' && (
        <Input value={value.plateCode ?? ''} onChange={event => onChange({ ...value, plateCode: event.target.value })} placeholder="qq:pt0124 或 xgb:886001" className="font-mono text-xs" />
      )}
      <p className="text-[11px] leading-relaxed text-fg-3">板块仅使用库内生效区间；无历史成分时明确返回空结果，不用当前成分回填历史。</p>
    </div>
  );
}
