import type { FactorField, FactorNode } from './types';

const FIELDS = new Set<FactorField>(['open', 'high', 'low', 'close', 'volume', 'amount', 'turnover', 'pe_ttm', 'pe_dynamic', 'pb', 'roe']);
const UNARY_SERIES = new Set(['REF', 'PCT_CHANGE']);
const ROLLING = new Set(['MA', 'STD', 'HHV', 'LLV', 'SUM']);
const BINARY = new Set(['ADD', 'SUB', 'MUL', 'DIV', 'GT', 'GTE', 'LT', 'LTE', 'EQ']);
const CROSS_SECTION = new Set(['RANK', 'ZSCORE', 'QUANTILE']);
const KEY = /^[a-z][a-z0-9_]{1,79}$/;

const exactKeys = (value: Record<string, unknown>, allowed: string[]) => {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new Error(`表达式包含未知字段: ${key}`);
};

export function parseFactorExpression(input: unknown): FactorNode {
  let nodes = 0;
  const visit = (raw: unknown, depth: number): FactorNode => {
    nodes += 1;
    if (depth > 32 || nodes > 256) throw new Error('表达式嵌套或节点数超过上限');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('表达式节点须为对象');
    const value = raw as Record<string, unknown>;
    if (value.kind === 'const') {
      exactKeys(value, ['kind', 'value']);
      if (typeof value.value !== 'number' || !Number.isFinite(value.value)) throw new Error('常量须为有限数值');
      return { kind: 'const', value: value.value };
    }
    if (value.kind === 'field') {
      exactKeys(value, ['kind', 'field']);
      if (typeof value.field !== 'string' || !FIELDS.has(value.field as FactorField)) throw new Error(`不支持的字段: ${String(value.field)}`);
      return { kind: 'field', field: value.field as FactorField };
    }
    if (value.kind === 'factor') {
      exactKeys(value, ['kind', 'key', 'version']);
      if (typeof value.key !== 'string' || !KEY.test(value.key) || !Number.isInteger(value.version) || Number(value.version) < 1) throw new Error('因子引用须含合法 key 和正整数版本');
      return { kind: 'factor', key: value.key, version: Number(value.version) };
    }
    if (value.kind !== 'call') throw new Error(`不支持的节点类型: ${String(value.kind)}`);
    exactKeys(value, ['kind', 'op', 'args', 'window', 'bins']);
    if (typeof value.op !== 'string' || !Array.isArray(value.args)) throw new Error('算子调用格式不正确');
    const op = value.op.toUpperCase();
    if (!UNARY_SERIES.has(op) && !ROLLING.has(op) && !BINARY.has(op) && !CROSS_SECTION.has(op)) throw new Error(`不支持的算子: ${op}`);
    const args = value.args.map(arg => visit(arg, depth + 1));
    const expected = BINARY.has(op) ? 2 : 1;
    if (args.length !== expected) throw new Error(`${op} 需要 ${expected} 个参数`);
    let window: number | undefined;
    if (value.window != null) {
      if (!Number.isInteger(value.window) || Number(value.window) < 1 || Number(value.window) > 1000) throw new Error('窗口须为 1–1000 的整数');
      window = Number(value.window);
    }
    if (UNARY_SERIES.has(op)) window ??= 1;
    if (ROLLING.has(op) && window == null) throw new Error(`${op} 必须指定窗口`);
    if (!UNARY_SERIES.has(op) && !ROLLING.has(op) && value.window != null) throw new Error(`${op} 不接受窗口参数`);
    let bins: number | undefined;
    if (op === 'QUANTILE') {
      if (!Number.isInteger(value.bins) || Number(value.bins) < 2 || Number(value.bins) > 20) throw new Error('QUANTILE 分组须为 2–20 的整数');
      bins = Number(value.bins);
    } else if (value.bins != null) throw new Error(`${op} 不接受 bins 参数`);
    return { kind: 'call', op, args, ...(window != null ? { window } : {}), ...(bins != null ? { bins } : {}) };
  };
  return visit(input, 0);
}

export function factorDependencies(node: FactorNode): { key: string; version: number }[] {
  const found = new Map<string, { key: string; version: number }>();
  const visit = (current: FactorNode) => {
    if (current.kind === 'factor') found.set(`${current.key}:${current.version}`, { key: current.key, version: current.version });
    if (current.kind === 'call') current.args.forEach(visit);
  };
  visit(node);
  return [...found.values()];
}

export function factorLookback(node: FactorNode): number {
  if (node.kind !== 'call') return 0;
  const children = node.args.map(factorLookback);
  if (UNARY_SERIES.has(node.op)) return (node.window ?? 1) + (children[0] ?? 0);
  if (ROLLING.has(node.op)) return Math.max(0, (node.window ?? 1) - 1) + (children[0] ?? 0);
  return Math.max(0, ...children);
}
