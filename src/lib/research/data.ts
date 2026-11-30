import { createHash } from 'node:crypto';
import type { DailyBar, FinancialFact, FinancialReport, ValuationDaily } from '@prisma/client';
import prisma from '@/lib/prisma';
import { toUtcDate } from '@/lib/date';
import {
  closeCutoff, dateOnly,
  type InputTableManifest, type ResearchBar, type ResearchCorporateAction,
  type ResearchDataset, type ResearchFinancialReport, type ResearchInputManifest,
  type ResearchValuation, type UniverseSnapshot,
} from './types';

const CODE_BATCH = 400;

async function inCodeBatches<T>(codes: string[], query: (batch: string[]) => Promise<T[]>): Promise<T[]> {
  const output: T[] = [];
  for (let index = 0; index < codes.length; index += CODE_BATCH) {
    output.push(...await query(codes.slice(index, index + CODE_BATCH)));
  }
  return output;
}

function canonical(value: unknown): unknown {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'object') {
    const object = value as { constructor?: { name?: string }; toString?: () => string };
    if (object.constructor?.name === 'Decimal') return value.toString();
  }
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => [key, canonical(item)]));
  }
  return value;
}

const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');

function tableManifest(
  rows: unknown[],
  dateFields: string[] = [],
  revisionField?: string,
  ingestedField?: string,
): InputTableManifest {
  const dates = rows.flatMap(row => {
    const record = row as Record<string, unknown>;
    return dateFields.flatMap(field => {
      const value = record[field];
      return value instanceof Date ? [dateOnly(value)] : typeof value === 'string' ? [value.slice(0, 10)] : [];
    });
  }).sort();
  const revisions = revisionField ? rows.map(row => Number((row as Record<string, unknown>)[revisionField] ?? 0)) : [];
  const ingested = ingestedField ? rows.flatMap(row => {
    const value = (row as Record<string, unknown>)[ingestedField];
    return value instanceof Date ? [value.toISOString()] : [];
  }).sort() : [];
  return {
    rows: rows.length,
    sha256: hash(rows),
    firstDate: dates[0] ?? null,
    lastDate: dates.at(-1) ?? null,
    maxRevision: revisions.length ? revisions.reduce((maximum, value) => Math.max(maximum, value), 0) : null,
    maxIngestedAt: ingested.at(-1) ?? null,
  };
}

export function buildResearchManifest(universe: UniverseSnapshot, tables: Record<string, InputTableManifest>): ResearchInputManifest {
  return {
    version: 1,
    tables,
    watermark: hash({ version: 1, universe, tables }),
  };
}

export async function getTradingDays(from: string, to: string): Promise<string[]> {
  if (from > to) throw new Error('开始日期不能晚于结束日期');
  const rows = await prisma.tradingCalendar.findMany({
    where: { exchange: 'CN', date: { gte: toUtcDate(from), lte: toUtcDate(to) } },
    orderBy: { date: 'asc' },
  });
  const expected = Math.round((toUtcDate(to).getTime() - toUtcDate(from).getTime()) / 86_400_000) + 1;
  if (rows.length !== expected) {
    throw new Error(`交易日历覆盖不完整：${from}~${to} 应有 ${expected} 天，实际 ${rows.length} 天`);
  }
  const days = rows.filter(row => row.isOpen).map(row => dateOnly(row.date));
  if (!days.length) throw new Error('所选区间没有交易日');
  return days;
}

interface LoadOptions {
  lookbackDays?: number;
  includeReports?: boolean;
  includeCorporateActions?: boolean;
}

export async function loadResearchData(
  universe: UniverseSnapshot,
  from: string,
  to: string,
  options: LoadOptions = {},
): Promise<ResearchDataset> {
  const tradingDays = await getTradingDays(from, to);
  const lookbackDays = Math.max(0, Math.floor(options.lookbackDays ?? 0));
  const lookback = lookbackDays ? await prisma.tradingCalendar.findMany({
    where: { exchange: 'CN', isOpen: true, date: { lt: toUtcDate(from) } },
    orderBy: { date: 'desc' }, take: lookbackDays,
  }) : [];
  const loadFrom = lookback.at(-1) ? dateOnly(lookback.at(-1)!.date) : from;
  if (!universe.codes.length) {
    const manifest = buildResearchManifest(universe, { trading_calendar: tableManifest(lookback, ['date']) });
    return { universe, from, to, loadFrom, tradingDays, bars: [], valuations: [], reports: [], corporateActions: [], manifest, warnings: [...universe.warnings] };
  }
  const codes = universe.codes;
  const [rawBars, rawFactors, rawValuations, rawReports, rawActions] = await Promise.all([
    inCodeBatches(codes, batch => prisma.dailyBar.findMany({
      where: { stockCode: { in: batch }, date: { gte: toUtcDate(loadFrom), lte: toUtcDate(to) }, isFinal: true },
      orderBy: [{ stockCode: 'asc' }, { date: 'asc' }],
    })),
    inCodeBatches(codes, batch => prisma.adjustmentFactor.findMany({
      where: { stockCode: { in: batch }, date: { gte: toUtcDate(loadFrom), lte: toUtcDate(to) } },
      orderBy: [{ stockCode: 'asc' }, { date: 'asc' }],
    })),
    inCodeBatches(codes, batch => prisma.valuationDaily.findMany({
      where: { stockCode: { in: batch }, date: { gte: toUtcDate(loadFrom), lte: toUtcDate(to) } },
      orderBy: [{ stockCode: 'asc' }, { date: 'asc' }],
    })),
    options.includeReports === false ? Promise.resolve([]) : inCodeBatches(codes, batch => prisma.financialReport.findMany({
      where: { stockCode: { in: batch }, announcedAt: { lte: closeCutoff(to) } },
      include: { facts: { orderBy: { id: 'asc' } } },
      orderBy: [{ stockCode: 'asc' }, { announcedAt: 'asc' }, { revision: 'asc' }],
    })),
    options.includeCorporateActions ? inCodeBatches(codes, batch => prisma.corporateAction.findMany({
      where: { stockCode: { in: batch }, exDate: { gte: toUtcDate(from), lte: toUtcDate(to) } },
      orderBy: [{ stockCode: 'asc' }, { exDate: 'asc' }, { id: 'asc' }],
    })) : Promise.resolve([]),
  ]);
  rawBars.sort((left, right) => left.stockCode.localeCompare(right.stockCode) || left.date.getTime() - right.date.getTime());
  const factorMap = new Map(rawFactors.map(row => [`${row.stockCode}:${dateOnly(row.date)}`, Number(row.factor)]));
  let lastStock = '';
  let lastFactor = 1;
  let missingFactors = 0;
  const bars: ResearchBar[] = rawBars.map((bar: DailyBar) => {
    if (bar.stockCode !== lastStock) { lastStock = bar.stockCode; lastFactor = 1; }
    const key = `${bar.stockCode}:${dateOnly(bar.date)}`;
    const exact = factorMap.get(key);
    if (exact != null && Number.isFinite(exact) && exact > 0) lastFactor = exact;
    else missingFactors += 1;
    const adjusted = (value: number | null) => value == null ? null : value * lastFactor;
    return {
      stockCode: bar.stockCode,
      date: dateOnly(bar.date),
      open: bar.open,
      close: bar.close,
      prevClose: bar.prevClose,
      high: bar.high,
      low: bar.low,
      volume: bar.volumeShares == null ? null : Number(bar.volumeShares),
      amount: bar.amountCny == null ? null : Number(bar.amountCny),
      turnover: bar.turnover,
      source: bar.source,
      revision: bar.revision,
      isFinal: bar.isFinal,
      adjustmentFactor: lastFactor,
      adjustedOpen: adjusted(bar.open),
      adjustedClose: adjusted(bar.close),
      adjustedHigh: adjusted(bar.high),
      adjustedLow: adjusted(bar.low),
    };
  });
  const valuations: ResearchValuation[] = rawValuations.map((row: ValuationDaily) => ({
    stockCode: row.stockCode, date: dateOnly(row.date), peTtm: row.peTtm, peDynamic: row.peDynamic, pb: row.pb,
  }));
  const reports: ResearchFinancialReport[] = rawReports.map((row: FinancialReport & { facts: FinancialFact[] }) => ({
    id: row.id, stockCode: row.stockCode, reportPeriod: dateOnly(row.reportPeriod), announcedAt: row.announcedAt.toISOString(),
    revision: row.revision, source: row.source,
    facts: row.facts.map(fact => ({ metric: fact.metric, statement: fact.statement, value: Number(fact.value), unit: fact.unit, scope: fact.scope })),
  }));
  const corporateActions: ResearchCorporateAction[] = rawActions.map(row => ({
    id: row.id, stockCode: row.stockCode, exDate: dateOnly(row.exDate), actionType: row.actionType,
    announcedAt: row.announcedAt?.toISOString() ?? null, source: row.source, payload: row.payload,
  }));
  const tables = {
    daily_bar: tableManifest(rawBars, ['date'], 'revision', 'ingestedAt'),
    adjustment_factor: tableManifest(rawFactors, ['date'], undefined, 'updatedAt'),
    valuation_daily: tableManifest(rawValuations, ['date'], undefined, 'ingestedAt'),
    financial_report: tableManifest(rawReports, ['reportPeriod'], 'revision', 'createdAt'),
    corporate_action: tableManifest(rawActions, ['exDate'], undefined, 'createdAt'),
    trading_calendar: tableManifest(lookback, ['date']),
  };
  const warnings = [...universe.warnings];
  if (missingFactors) warnings.push(`${missingFactors} 根日线缺少当日精确复权因子，已使用此前最近因子；无此前因子时使用 1`);
  if (options.includeReports !== false && codes.length && !reports.length) warnings.push('当前股票池没有可用财务报告版本，ROE 等财务因子将为空');
  return {
    universe, from, to, loadFrom, tradingDays, bars, valuations, reports, corporateActions,
    manifest: buildResearchManifest(universe, tables), warnings,
  };
}
