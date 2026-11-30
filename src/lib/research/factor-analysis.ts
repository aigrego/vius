import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { factorLookback, parseFactorExpression } from './ast';
import { loadResearchData } from './data';
import { rankWithTies, loadFactorClosure } from './factor-engine';
import { resolveUniverse } from './universe';
import type { ResearchBar, ResearchDataset, UniverseSnapshot } from './types';

export interface AnalysisParams {
  rebalanceDays: number;
  direction: 1 | -1;
  groups: number;
  icType: 'pearson' | 'spearman' | 'both';
  benchmarkCode?: string;
}

export function parseAnalysisParams(input: unknown): AnalysisParams {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('检验参数格式不正确');
  const value = input as Record<string, unknown>;
  const rebalanceDays = Number(value.rebalanceDays ?? 5);
  const direction = Number(value.direction ?? 1);
  const groups = Number(value.groups ?? 5);
  const icType = String(value.icType ?? 'both');
  if (!Number.isInteger(rebalanceDays) || rebalanceDays < 1 || rebalanceDays > 60) throw new Error('调仓周期须为 1–60 个交易日');
  if (direction !== 1 && direction !== -1) throw new Error('方向只能为 1 或 -1');
  if (!Number.isInteger(groups) || groups < 2 || groups > 20) throw new Error('分组数须为 2–20');
  if (!['pearson', 'spearman', 'both'].includes(icType)) throw new Error('IC 类型仅支持 pearson/spearman/both');
  const benchmarkCode = typeof value.benchmarkCode === 'string' && value.benchmarkCode ? value.benchmarkCode.toUpperCase() : undefined;
  if (benchmarkCode && !/^(SH|SZ|BJ)\d{6}$/.test(benchmarkCode)) throw new Error('基准代码格式不正确');
  return { rebalanceDays, direction: direction as 1 | -1, groups, icType: icType as AnalysisParams['icType'], benchmarkCode };
}

const mean = (values: number[]): number | null => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const std = (values: number[]): number | null => {
  if (!values.length) return null;
  const average = mean(values)!;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / values.length);
};

export function pearson(left: number[], right: number[]): number | null {
  if (left.length !== right.length || left.length < 2) return null;
  const leftMean = mean(left)!;
  const rightMean = mean(right)!;
  let numerator = 0;
  let leftVariance = 0;
  let rightVariance = 0;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]! - leftMean;
    const b = right[index]! - rightMean;
    numerator += a * b;
    leftVariance += a * a;
    rightVariance += b * b;
  }
  return leftVariance > 0 && rightVariance > 0 ? numerator / Math.sqrt(leftVariance * rightVariance) : null;
}

function informationRatio(values: number[], periods: number): number | null {
  const average = mean(values);
  const deviation = std(values);
  return average != null && deviation != null && deviation > 0 ? average / deviation * Math.sqrt(252 / periods) : null;
}

export interface AnalysisPointResult {
  date: string;
  forwardDate: string;
  ic: number | null;
  rankIc: number | null;
  groupReturns: Record<string, number | null>;
  groupTurnovers: Record<string, number | null>;
  sampleSize: number;
}

export function analyzeFactorValues(
  dataset: ResearchDataset,
  values: { stockCode: string; date: string; value: number | null }[],
  params: AnalysisParams,
  benchmarkBars: ResearchBar[] = [],
) {
  const factorMap = new Map(values.map(row => [`${row.stockCode}:${row.date}`, row.value]));
  const closeMap = new Map(dataset.bars.map(bar => [`${bar.stockCode}:${bar.date}`, bar.adjustedClose]));
  const benchmarkClose = new Map(benchmarkBars.map(bar => [bar.date, bar.adjustedClose]));
  const points: AnalysisPointResult[] = [];
  const previousGroups = new Map<string, Set<string>>();
  let omittedTail = 0;
  for (let index = 0; index < dataset.tradingDays.length; index += params.rebalanceDays) {
    if (index + params.rebalanceDays >= dataset.tradingDays.length) { omittedTail += 1; break; }
    const date = dataset.tradingDays[index]!;
    const forwardDate = dataset.tradingDays[index + params.rebalanceDays]!;
    const samples = dataset.universe.codes.flatMap(code => {
      const raw = factorMap.get(`${code}:${date}`);
      const current = closeMap.get(`${code}:${date}`);
      const forward = closeMap.get(`${code}:${forwardDate}`);
      return raw != null && Number.isFinite(raw) && current != null && current !== 0 && forward != null
        ? [{ code, factor: raw * params.direction, forwardReturn: forward / current - 1 }]
        : [];
    });
    if (!samples.length) continue;
    const factors = samples.map(item => item.factor);
    const returns = samples.map(item => item.forwardReturn);
    const factorRanks = rankWithTies(factors);
    const returnRanks = rankWithTies(returns);
    const rankIc = pearson(factorRanks.map(value => value ?? Number.NaN).filter(Number.isFinite), returnRanks.map(value => value ?? Number.NaN).filter(Number.isFinite));
    const ic = pearson(factors, returns);
    const ordered = [...samples].sort((a, b) => a.factor - b.factor || a.code.localeCompare(b.code));
    const groupReturns: Record<string, number | null> = {};
    const groupTurnovers: Record<string, number | null> = {};
    const currentGroups = new Map<string, Set<string>>();
    for (let group = 0; group < params.groups; group += 1) {
      const key = `Q${group + 1}`;
      const start = Math.floor(group * ordered.length / params.groups);
      const end = Math.floor((group + 1) * ordered.length / params.groups);
      const members = ordered.slice(start, end);
      groupReturns[key] = mean(members.map(item => item.forwardReturn));
      currentGroups.set(key, new Set(members.map(item => item.code)));
      const previous = previousGroups.get(key);
      groupTurnovers[key] = previous && previous.size
        ? 1 - members.filter(item => previous.has(item.code)).length / previous.size
        : null;
    }
    const benchmarkCurrent = benchmarkClose.get(date);
    const benchmarkForward = benchmarkClose.get(forwardDate);
    if (benchmarkCurrent != null && benchmarkCurrent !== 0 && benchmarkForward != null) groupReturns.BENCHMARK = benchmarkForward / benchmarkCurrent - 1;
    points.push({ date, forwardDate, ic, rankIc, groupReturns, groupTurnovers, sampleSize: samples.length });
    previousGroups.clear();
    for (const [key, members] of currentGroups) previousGroups.set(key, members);
  }
  const icValues = points.map(point => point.ic).filter((value): value is number => value != null);
  const rankValues = points.map(point => point.rankIc).filter((value): value is number => value != null);
  const groupCumulative: Record<string, number | null> = {};
  for (let group = 0; group < params.groups; group += 1) {
    const key = `Q${group + 1}`;
    const series = points.map(point => point.groupReturns[key]).filter((value): value is number => value != null);
    groupCumulative[key] = series.length ? series.reduce((total, value) => total * (1 + value), 1) - 1 : null;
  }
  const benchmarkSeries = points.map(point => point.groupReturns.BENCHMARK).filter((value): value is number => value != null);
  const benchmarkCumulative = benchmarkSeries.length ? benchmarkSeries.reduce((total, value) => total * (1 + value), 1) - 1 : null;
  const top = groupCumulative[`Q${params.groups}`];
  const turnovers = points.flatMap(point => Object.values(point.groupTurnovers)).filter((value): value is number => value != null);
  return {
    points,
    summary: {
      meanIC: mean(icValues), meanRankIC: mean(rankValues),
      IR: informationRatio(icValues, params.rebalanceDays),
      rankIR: informationRatio(rankValues, params.rebalanceDays),
      groupCumulative, averageTurnover: mean(turnovers),
      benchmarkCumulative, excessCumulative: top != null && benchmarkCumulative != null ? top - benchmarkCumulative : null,
      observations: points.length, omittedTail, parameters: params,
    },
  };
}

export async function executeFactorAnalysis(analysisId: string): Promise<void> {
  try {
    const analysis = await prisma.factorAnalysisRun.findUnique({ where: { id: analysisId }, include: { factorRun: true, factorVersion: true } });
    if (!analysis) throw new Error('因子检验不存在');
    await prisma.factorAnalysisRun.update({ where: { id: analysisId }, data: { status: 'running', startedAt: new Date(), error: null } });
    const params = parseAnalysisParams(analysis.parameters);
    const run = analysis.factorRun;
    if (!run.inputWatermark) throw new Error('因子运行尚未产生输入水印');
    const universe = run.universeSnapshot as unknown as UniverseSnapshot;
    const closure = await loadFactorClosure(analysis.factorVersion);
    const lookback = Math.max(...closure.map(definition => factorLookback(parseFactorExpression(definition.expression))), 0);
    const dataset = await loadResearchData(universe, run.fromDate.toISOString().slice(0, 10), run.toDate.toISOString().slice(0, 10), { lookbackDays: Math.min(1000, lookback + 5), includeReports: true });
    if (dataset.manifest.watermark !== run.inputWatermark) throw new Error('因子运行后的输入数据已修订，请重新运行因子后再检验');
    const rows = await prisma.factorValue.findMany({
      where: { factorVersionId: analysis.factorVersionId, inputWatermark: run.inputWatermark, date: { gte: run.fromDate, lte: run.toDate } },
      orderBy: [{ date: 'asc' }, { stockCode: 'asc' }],
    });
    let benchmarkBars: ResearchBar[] = [];
    if (params.benchmarkCode && !universe.codes.includes(params.benchmarkCode)) {
      const benchmarkUniverse = await resolveUniverse({ type: 'custom', codes: [params.benchmarkCode] }, analysis.ownerId, run.fromDate.toISOString().slice(0, 10), run.toDate.toISOString().slice(0, 10));
      benchmarkBars = (await loadResearchData(benchmarkUniverse, run.fromDate.toISOString().slice(0, 10), run.toDate.toISOString().slice(0, 10), { includeReports: false })).bars;
    } else if (params.benchmarkCode) benchmarkBars = dataset.bars.filter(bar => bar.stockCode === params.benchmarkCode);
    const result = analyzeFactorValues(dataset, rows.map(row => ({ stockCode: row.stockCode, date: row.date.toISOString().slice(0, 10), value: row.value })), params, benchmarkBars);
    await prisma.$transaction(async tx => {
      await tx.factorAnalysisPoint.deleteMany({ where: { analysisRunId: analysisId } });
      if (result.points.length) await tx.factorAnalysisPoint.createMany({
        data: result.points.map(point => ({
          analysisRunId: analysisId, date: new Date(`${point.date}T00:00:00.000Z`), forwardDate: new Date(`${point.forwardDate}T00:00:00.000Z`),
          ic: params.icType === 'spearman' ? null : point.ic,
          rankIc: params.icType === 'pearson' ? null : point.rankIc,
          groupReturns: point.groupReturns as Prisma.InputJsonValue,
          groupTurnovers: point.groupTurnovers as Prisma.InputJsonValue,
          sampleSize: point.sampleSize,
        })),
      });
      await tx.factorAnalysisRun.update({ where: { id: analysisId }, data: { status: 'success', summary: result.summary as unknown as Prisma.InputJsonValue, finishedAt: new Date() } });
    });
  } catch (error) {
    await prisma.factorAnalysisRun.update({ where: { id: analysisId }, data: { status: 'failed', error: (error instanceof Error ? error.message : String(error)).slice(0, 4000), finishedAt: new Date() } }).catch(() => {});
    throw error;
  }
}

export function startFactorAnalysis(analysisId: string): void {
  void executeFactorAnalysis(analysisId).catch(error => console.error(`[factor-analysis] ${analysisId} 失败:`, error));
}
