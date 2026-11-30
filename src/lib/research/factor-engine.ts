import type { FactorDefinition } from '@prisma/client';
import prisma from '@/lib/prisma';
import { factorDependencies, parseFactorExpression } from './ast';
import { codesForDate } from './universe';
import { closeCutoff, type FactorMatrix, type FactorNode, type FactorResult, type ResearchDataset, type ResearchFinancialReport } from './types';

export type FactorDefinitionLike = Pick<FactorDefinition, 'id' | 'ownerKey' | 'key' | 'version' | 'expression'>;

type Matrix = FactorMatrix;
const nullResult = (reason: string): FactorResult => ({ value: null, reason });
const valid = (value: number | null, reason: string | null = null): FactorResult => ({ value: value != null && Number.isFinite(value) ? value : null, reason: value != null && Number.isFinite(value) ? reason : reason ?? 'non_finite' });
const resultValue = (result: FactorResult | undefined): number | null => result?.value ?? null;

function definitionKey(definition: FactorDefinitionLike): string {
  return `${definition.ownerKey}:${definition.key}:${definition.version}`;
}

export async function loadFactorClosure(root: FactorDefinitionLike): Promise<FactorDefinitionLike[]> {
  const definitions = new Map<string, FactorDefinitionLike>();
  const ordered: FactorDefinitionLike[] = [];
  const visiting = new Set<string>();
  const visit = async (definition: FactorDefinitionLike): Promise<void> => {
    const identity = definitionKey(definition);
    if (definitions.has(identity)) return;
    if (visiting.has(identity)) throw new Error(`因子依赖存在循环: ${identity}`);
    visiting.add(identity);
    const expression = parseFactorExpression(definition.expression);
    for (const dependency of factorDependencies(expression)) {
      let child: FactorDefinitionLike | null = null;
      if (definition.ownerKey !== '*') {
        child = await prisma.factorDefinition.findUnique({ where: { ownerKey_key_version: { ownerKey: definition.ownerKey, ...dependency } } });
      }
      child ??= await prisma.factorDefinition.findUnique({ where: { ownerKey_key_version: { ownerKey: '*', ...dependency } } });
      if (!child) throw new Error(`依赖因子不存在或不可访问: ${dependency.key} v${dependency.version}`);
      await visit(child);
    }
    visiting.delete(identity);
    definitions.set(identity, definition);
    ordered.push(definition);
  };
  await visit(root);
  return ordered;
}

function resolveReference(current: FactorDefinitionLike, key: string, version: number, definitions: Map<string, FactorDefinitionLike>): FactorDefinitionLike {
  const own = definitions.get(`${current.ownerKey}:${key}:${version}`);
  const builtin = definitions.get(`*:${key}:${version}`);
  const result = own ?? builtin;
  if (!result) throw new Error(`计算依赖未加载: ${key} v${version}`);
  return result;
}

function barValue(bar: ResearchDataset['bars'][number] | undefined, field: string): FactorResult {
  if (!bar) return nullResult('suspended_or_no_bar');
  const values: Record<string, number | null> = {
    open: bar.adjustedOpen, high: bar.adjustedHigh, low: bar.adjustedLow, close: bar.adjustedClose,
    volume: bar.volume, amount: bar.amount, turnover: bar.turnover,
  };
  return values[field] == null ? nullResult(`field_${field}_missing`) : valid(values[field]!);
}

function latestRoe(reports: ResearchFinancialReport[] | undefined, date: string): FactorResult {
  if (!reports?.length) return nullResult('financial_report_missing');
  const cutoff = closeCutoff(date).getTime();
  let selected: ResearchFinancialReport | null = null;
  for (const report of reports) {
    const announced = new Date(report.announcedAt).getTime();
    if (!Number.isFinite(announced) || announced > cutoff) continue;
    if (!selected || report.reportPeriod > selected.reportPeriod
      || (report.reportPeriod === selected.reportPeriod && announced > new Date(selected.announcedAt).getTime())
      || (report.reportPeriod === selected.reportPeriod && announced === new Date(selected.announcedAt).getTime() && report.revision > selected.revision)) {
      selected = report;
    }
  }
  if (!selected) return nullResult('financial_not_visible');
  const aliases = ['ROEJQ', 'WEIGHTAVG_ROE', 'ROE_WEIGHT', 'ROE_AVG', 'ROE'];
  const fact = selected.facts.find(item => item.statement === 'indicator' && aliases.includes(item.metric.toUpperCase()) && Number.isFinite(item.value));
  return fact ? valid(fact.value) : nullResult('roe_metric_missing');
}

function resultMatrix(dataset: ResearchDataset, dates: string[], value: (code: string, date: string) => FactorResult): Matrix {
  const matrix: Matrix = new Map();
  for (const code of dataset.universe.codes) {
    const byDate = new Map<string, FactorResult>();
    for (const date of dates) byDate.set(date, value(code, date));
    matrix.set(code, byDate);
  }
  return matrix;
}

function timeSeries(node: FactorNode & { kind: 'call' }, child: Matrix, dataset: ResearchDataset, stockDates: Map<string, string[]>): Matrix {
  const matrix: Matrix = new Map();
  const window = node.window ?? 1;
  for (const [code, dates] of stockDates) {
    const childDates = child.get(code) ?? new Map<string, FactorResult>();
    const output = new Map<string, FactorResult>();
    for (let index = 0; index < dates.length; index += 1) {
      const date = dates[index]!;
      if (node.op === 'REF' || node.op === 'PCT_CHANGE') {
        const previousIndex = index - window;
        if (previousIndex < 0) { output.set(date, nullResult('insufficient_window')); continue; }
        const current = childDates.get(date);
        const previous = childDates.get(dates[previousIndex]!);
        if (node.op === 'REF') {
          output.set(date, previous?.value == null ? nullResult(previous?.reason ?? 'reference_missing') : valid(previous.value));
          continue;
        }
        if (current?.value == null || previous?.value == null) { output.set(date, nullResult(current?.reason ?? previous?.reason ?? 'change_input_missing')); continue; }
        if (previous.value === 0) { output.set(date, nullResult('division_by_zero')); continue; }
        output.set(date, valid(current.value / previous.value - 1));
        continue;
      }
      if (index + 1 < window) { output.set(date, nullResult('insufficient_window')); continue; }
      const values: number[] = [];
      let reason: string | null = null;
      for (let cursor = index - window + 1; cursor <= index; cursor += 1) {
        const result = childDates.get(dates[cursor]!);
        if (result?.value == null) { reason = result?.reason ?? 'window_input_missing'; break; }
        values.push(result.value);
      }
      if (reason || values.length !== window) { output.set(date, nullResult(reason ?? 'window_incomplete')); continue; }
      if (node.op === 'MA') output.set(date, valid(values.reduce((sum, value) => sum + value, 0) / window));
      else if (node.op === 'SUM') output.set(date, valid(values.reduce((sum, value) => sum + value, 0)));
      else if (node.op === 'HHV') output.set(date, valid(Math.max(...values)));
      else if (node.op === 'LLV') output.set(date, valid(Math.min(...values)));
      else {
        const mean = values.reduce((sum, value) => sum + value, 0) / window;
        output.set(date, valid(Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / window)));
      }
    }
    matrix.set(code, output);
  }
  return matrix;
}

function arithmetic(op: string, left: FactorResult | undefined, right: FactorResult | undefined): FactorResult {
  if (left?.value == null || right?.value == null) return nullResult(left?.reason ?? right?.reason ?? 'arithmetic_input_missing');
  const a = left.value;
  const b = right.value;
  if (op === 'DIV' && b === 0) return nullResult('division_by_zero');
  const values: Record<string, () => number> = {
    ADD: () => a + b, SUB: () => a - b, MUL: () => a * b, DIV: () => a / b,
    GT: () => a > b ? 1 : 0, GTE: () => a >= b ? 1 : 0, LT: () => a < b ? 1 : 0,
    LTE: () => a <= b ? 1 : 0, EQ: () => a === b ? 1 : 0,
  };
  return valid(values[op]?.() ?? Number.NaN);
}

function ranks(values: number[]): (number | null)[] {
  const present = values.map((value, index) => ({ value, index })).filter(item => Number.isFinite(item.value)).sort((a, b) => a.value - b.value || a.index - b.index);
  const output: (number | null)[] = Array(values.length).fill(null);
  const denominator = Math.max(1, present.length - 1);
  let cursor = 0;
  while (cursor < present.length) {
    let end = cursor + 1;
    while (end < present.length && present[end]!.value === present[cursor]!.value) end += 1;
    const averagePosition = (cursor + end - 1) / 2;
    const rank = present.length === 1 ? 1 : averagePosition / denominator;
    for (let index = cursor; index < end; index += 1) output[present[index]!.index] = rank;
    cursor = end;
  }
  return output;
}

export function rankWithTies(values: number[]): (number | null)[] {
  return ranks(values);
}

function crossSection(node: FactorNode & { kind: 'call' }, child: Matrix, dataset: ResearchDataset, dates: string[], codesByDate: Map<string, string[]>): Matrix {
  const matrix: Matrix = new Map(dataset.universe.codes.map(code => [code, new Map<string, FactorResult>()]));
  for (const date of dates) {
    const codes = codesByDate.get(date) ?? [];
    const raw = codes.map(code => resultValue(child.get(code)?.get(date)));
    const present = raw.filter((value): value is number => value != null && Number.isFinite(value));
    const ranked = ranks(raw.map(value => value ?? Number.NaN));
    const mean = present.length ? present.reduce((sum, value) => sum + value, 0) / present.length : 0;
    const variance = present.length ? present.reduce((sum, value) => sum + (value - mean) ** 2, 0) / present.length : 0;
    for (let index = 0; index < codes.length; index += 1) {
      const code = codes[index]!;
      const original = child.get(code)?.get(date);
      let result: FactorResult;
      if (raw[index] == null) result = nullResult(original?.reason ?? 'cross_section_input_missing');
      else if (node.op === 'RANK') result = valid(ranked[index]);
      else if (node.op === 'QUANTILE') result = valid(Math.min((node.bins ?? 2) - 1, Math.floor((ranked[index] ?? 0) * (node.bins ?? 2))));
      else if (variance === 0) result = nullResult('zero_variance');
      else result = valid((raw[index]! - mean) / Math.sqrt(variance));
      matrix.get(code)!.set(date, result);
    }
  }
  return matrix;
}

export function evaluateFactorWithDefinitions(root: FactorDefinitionLike, closure: FactorDefinitionLike[], dataset: ResearchDataset): Matrix {
  const definitions = new Map(closure.map(definition => [definitionKey(definition), definition]));
  const calculated = new Map<string, Matrix>();
  const dates = [...new Set([...dataset.bars.map(bar => bar.date), ...dataset.tradingDays])].sort();
  const codesByDate = new Map(dates.map(date => [date, codesForDate(dataset.universe, date)]));
  const codeSetsByDate = new Map([...codesByDate].map(([date, codes]) => [date, new Set(codes)]));
  const barMap = new Map(dataset.bars.map(bar => [`${bar.stockCode}:${bar.date}`, bar]));
  const stockDates = new Map<string, string[]>();
  for (const bar of dataset.bars) {
    const list = stockDates.get(bar.stockCode) ?? [];
    if (list.at(-1) !== bar.date) list.push(bar.date);
    stockDates.set(bar.stockCode, list);
  }
  const valuationMap = new Map(dataset.valuations.map(row => [`${row.stockCode}:${row.date}`, row]));
  const reportsByCode = new Map<string, ResearchFinancialReport[]>();
  for (const report of dataset.reports) {
    const list = reportsByCode.get(report.stockCode) ?? [];
    list.push(report);
    reportsByCode.set(report.stockCode, list);
  }
  const evaluate = (definition: FactorDefinitionLike, node: FactorNode): Matrix => {
    if (node.kind === 'const') return resultMatrix(dataset, dates, () => valid(node.value));
    if (node.kind === 'field') {
      return resultMatrix(dataset, dates, (code, date) => {
        if (!codeSetsByDate.get(date)?.has(code)) return nullResult('not_in_universe');
        if (node.field === 'roe') return latestRoe(reportsByCode.get(code), date);
        if (node.field.startsWith('pe_') || node.field === 'pb') {
          const valuation = valuationMap.get(`${code}:${date}`);
          const key = node.field === 'pe_ttm' ? 'peTtm' : node.field === 'pe_dynamic' ? 'peDynamic' : 'pb';
          return valuation?.[key] == null ? nullResult('valuation_missing') : valid(valuation[key]);
        }
        return barValue(barMap.get(`${code}:${date}`), node.field);
      });
    }
    if (node.kind === 'factor') {
      const dependency = resolveReference(definition, node.key, node.version, definitions);
      const matrix = calculated.get(definitionKey(dependency));
      if (!matrix) throw new Error(`依赖尚未计算: ${node.key} v${node.version}`);
      return matrix;
    }
    if (['REF', 'PCT_CHANGE', 'MA', 'STD', 'HHV', 'LLV', 'SUM'].includes(node.op)) {
      return timeSeries(node, evaluate(definition, node.args[0]!), dataset, stockDates);
    }
    if (['RANK', 'ZSCORE', 'QUANTILE'].includes(node.op)) {
      return crossSection(node, evaluate(definition, node.args[0]!), dataset, dates, codesByDate);
    }
    const left = evaluate(definition, node.args[0]!);
    const right = evaluate(definition, node.args[1]!);
    return resultMatrix(dataset, dates, (code, date) => arithmetic(node.op, left.get(code)?.get(date), right.get(code)?.get(date)));
  };
  for (const definition of closure) {
    calculated.set(definitionKey(definition), evaluate(definition, parseFactorExpression(definition.expression)));
  }
  const rootMatrix = calculated.get(definitionKey(root));
  if (!rootMatrix) throw new Error('根因子未计算');
  return rootMatrix;
}

export function targetFactorResults(matrix: Matrix, dataset: ResearchDataset): { stockCode: string; date: string; value: number | null; nullReason: string | null }[] {
  const rows: { stockCode: string; date: string; value: number | null; nullReason: string | null }[] = [];
  const codesByDate = new Map(dataset.tradingDays.map(date => [date, codesForDate(dataset.universe, date)]));
  for (const date of dataset.tradingDays) {
    for (const code of codesByDate.get(date) ?? []) {
      const result = matrix.get(code)?.get(date) ?? nullResult('suspended_or_no_bar');
      rows.push({ stockCode: code, date, value: result.value, nullReason: result.value == null ? result.reason ?? 'unknown_null' : null });
    }
  }
  return rows;
}
