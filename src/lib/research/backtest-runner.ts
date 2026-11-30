import { createHash } from 'node:crypto';
import { Prisma, type FactorDefinition } from '@prisma/client';
import prisma from '@/lib/prisma';
import { toUtcDate } from '@/lib/date';
import { factorLookback, parseFactorExpression } from './ast';
import { loadResearchData } from './data';
import { loadFactorClosure, targetFactorResults } from './factor-engine';
import { computeFactorForDataset } from './factor-runner';
import { BacktestCancelledError, runDailyBacktest } from './backtest-engine';
import { findVisibleStrategy, parseStrategyConfig, requiredFactors, type StrategyConfig } from './strategy';
import { resolveUniverse, codesForDate } from './universe';
import type { FactorMatrix, ResearchBar, UniverseSnapshot } from './types';

export const BACKTEST_ENGINE_VERSION = 'vius-daily-1.0.0';
const globalState = globalThis as unknown as { __viusBacktestWorkerRunning?: boolean };
const sha256 = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export async function createBacktest(input: {
  ownerId: string;
  strategyVersionId: string;
  from: string;
  to: string;
  initialCapital: number;
  costs?: unknown;
  benchmarkCode?: string | null;
}) {
  if (!Number.isFinite(input.initialCapital) || input.initialCapital <= 0 || input.initialCapital > 1e12) throw new Error('初始资金须大于0且不超过1万亿元');
  const strategy = await findVisibleStrategy(input.strategyVersionId, input.ownerId);
  if (!strategy) throw new Error('策略不存在或无权限');
  const base = parseStrategyConfig(strategy.config);
  const config = parseStrategyConfig({
    ...base,
    costs: input.costs ? { ...base.costs, ...(input.costs as Record<string, unknown>) } : base.costs,
    benchmarkCode: input.benchmarkCode === undefined ? base.benchmarkCode : input.benchmarkCode,
  });
  const universe = await resolveUniverse(config.universe, input.ownerId, input.from, input.to);
  const run = await prisma.backtestRun.create({
    data: {
      ownerId: input.ownerId, strategyVersionId: strategy.id,
      strategySnapshot: { id: strategy.id, key: strategy.key, version: strategy.version, name: strategy.name, config } as unknown as Prisma.InputJsonValue,
      universeSnapshot: universe as unknown as Prisma.InputJsonValue,
      fromDate: toUtcDate(input.from), toDate: toUtcDate(input.to), benchmarkCode: config.benchmarkCode,
      initialCapital: input.initialCapital.toFixed(6), costConfig: config.costs as unknown as Prisma.InputJsonValue,
      engineVersion: BACKTEST_ENGINE_VERSION, status: 'queued',
    },
  });
  kickBacktestWorker();
  return run;
}

async function resolveFactorDefinitions(config: StrategyConfig, ownerId: string): Promise<FactorDefinition[]> {
  const definitions: FactorDefinition[] = [];
  for (const selector of requiredFactors(config)) {
    const definition = await prisma.factorDefinition.findFirst({
      where: { key: selector.key, version: selector.version, OR: [{ ownerId }, { ownerKey: '*' }] },
      orderBy: { ownerKey: 'desc' },
    });
    if (!definition) throw new Error(`策略因子不存在或不可访问: ${selector.key} v${selector.version}`);
    definitions.push(definition);
  }
  return definitions;
}

async function persistBacktestFactor(run: { id: string; ownerId: string; fromDate: Date; toDate: Date; universeSnapshot: unknown }, definition: FactorDefinition, dataset: Awaited<ReturnType<typeof loadResearchData>>) {
  const factorRun = await prisma.factorRun.create({
    data: {
      factorVersionId: definition.id, ownerId: run.ownerId, trigger: 'backtest',
      universe: dataset.universe.spec as unknown as Prisma.InputJsonValue,
      universeSnapshot: run.universeSnapshot as Prisma.InputJsonValue,
      fromDate: run.fromDate, toDate: run.toDate,
      inputManifest: dataset.manifest as unknown as Prisma.InputJsonValue,
      inputWatermark: dataset.manifest.watermark, status: 'running', startedAt: new Date(), progress: 20,
    },
  });
  try {
    const matrix = await computeFactorForDataset(definition, dataset);
    const rows = targetFactorResults(matrix, dataset);
    for (let index = 0; index < rows.length; index += 1000) {
      await prisma.factorValue.createMany({
        data: rows.slice(index, index + 1000).map(row => ({ factorVersionId: definition.id, stockCode: row.stockCode, date: toUtcDate(row.date), value: row.value, nullReason: row.nullReason, inputWatermark: dataset.manifest.watermark })),
        skipDuplicates: true,
      });
    }
    await prisma.factorRun.update({ where: { id: factorRun.id }, data: { status: 'success', progress: 100, rowCount: rows.length, finishedAt: new Date() } });
    return { matrix, runId: factorRun.id, watermark: dataset.manifest.watermark };
  } catch (error) {
    await prisma.factorRun.update({ where: { id: factorRun.id }, data: { status: 'failed', error: (error instanceof Error ? error.message : String(error)).slice(0, 4000), finishedAt: new Date() } });
    throw error;
  }
}

async function loadBenchmark(config: StrategyConfig, universe: UniverseSnapshot, dataset: Awaited<ReturnType<typeof loadResearchData>>, ownerId: string): Promise<{ bars: ResearchBar[]; warnings: string[] }> {
  if (!config.benchmarkCode) return { bars: [], warnings: ['未设置基准，基准与超额指标为空'] };
  try {
    if (universe.codes.includes(config.benchmarkCode)) {
      const bars = dataset.bars.filter(bar => bar.stockCode === config.benchmarkCode);
      return { bars, warnings: bars.length ? [] : [`基准 ${config.benchmarkCode} 在股票池内没有行情`] };
    }
    const benchmarkUniverse = await resolveUniverse({ type: 'custom', codes: [config.benchmarkCode] }, ownerId, dataset.from, dataset.to);
    const benchmarkData = await loadResearchData(benchmarkUniverse, dataset.from, dataset.to, { includeReports: false });
    return { bars: benchmarkData.bars, warnings: benchmarkData.bars.length ? benchmarkData.warnings : [`基准 ${config.benchmarkCode} 无可用最终日线，基准指标保持为空`] };
  } catch (error) {
    return { bars: [], warnings: [`基准 ${config.benchmarkCode} 加载失败：${error instanceof Error ? error.message : String(error)}`] };
  }
}

async function executeBacktest(runId: string): Promise<void> {
  try {
    const run = await prisma.backtestRun.findUnique({ where: { id: runId } });
    if (!run || run.status !== 'queued') return;
    const snapshot = run.strategySnapshot as unknown as { config: unknown };
    const config = parseStrategyConfig(snapshot.config);
    await prisma.backtestRun.update({ where: { id: runId }, data: { status: 'running', startedAt: new Date(), progress: 2, error: null } });
    const universe = run.universeSnapshot as unknown as UniverseSnapshot;
    const definitions = await resolveFactorDefinitions(config, run.ownerId);
    const closures = await Promise.all(definitions.map(definition => loadFactorClosure(definition)));
    const lookback = Math.max(0, ...closures.flat().map(definition => factorLookback(parseFactorExpression(definition.expression))));
    const from = run.fromDate.toISOString().slice(0, 10);
    const to = run.toDate.toISOString().slice(0, 10);
    const dataset = await loadResearchData(universe, from, to, { lookbackDays: Math.min(1000, lookback + 5), includeReports: true, includeCorporateActions: true });
    if (!dataset.bars.length) throw new Error('所选股票池和区间没有最终日线，无法回测');
    const qualityWarnings = [...dataset.warnings];
    const criticalIssues = await prisma.dataQualityIssue.findMany({ where: { status: 'open', severity: 'critical', tradeDate: { gte: run.fromDate, lte: run.toDate } }, take: 100, select: { ruleKey: true, entityKey: true, tradeDate: true } });
    if (criticalIssues.length) qualityWarnings.push(`区间内存在 ${criticalIssues.length} 条未解决严重质量异常：${criticalIssues.slice(0, 5).map(issue => issue.ruleKey).join(',')}`);
    const barsByDate = new Map<string, ResearchBar[]>();
    for (const bar of dataset.bars) {
      const rows = barsByDate.get(bar.date) ?? [];
      rows.push(bar);
      barsByDate.set(bar.date, rows);
    }
    let lowCoverageDays = 0;
    for (const date of dataset.tradingDays) {
      const expectedCodes = codesForDate(universe, date);
      const expectedSet = new Set(expectedCodes);
      const actual = (barsByDate.get(date) ?? []).filter(bar => expectedSet.has(bar.stockCode)).length;
      if (expectedCodes.length > 0 && actual / expectedCodes.length < 0.85) lowCoverageDays += 1;
    }
    if (lowCoverageDays) qualityWarnings.push(`${lowCoverageDays} 个交易日股票池最终日线覆盖率低于85%，收益仅在质量门槛通过的区间有解释意义`);
    const benchmark = await loadBenchmark(config, universe, dataset, run.ownerId);
    qualityWarnings.push(...benchmark.warnings);
    const inputWatermark = sha256({ research: dataset.manifest, benchmark: benchmark.bars, config, initialCapital: run.initialCapital.toString() });
    const inputManifest = {
      research: dataset.manifest,
      benchmark: { rows: benchmark.bars.length, sha256: sha256(benchmark.bars), code: config.benchmarkCode },
      config, initialCapital: run.initialCapital.toString(), watermark: inputWatermark,
    };
    await prisma.backtestRun.update({ where: { id: runId }, data: { inputWatermark, inputManifest: inputManifest as unknown as Prisma.InputJsonValue, qualityWarnings, progress: 12 } });

    const factors: Record<string, FactorMatrix> = {};
    const factorWatermarks: Record<string, { runId: string; watermark: string }> = {};
    for (let index = 0; index < definitions.length; index += 1) {
      const definition = definitions[index]!;
      const result = await persistBacktestFactor(run, definition, dataset);
      factors[`${definition.key}:${definition.version}`] = result.matrix;
      factorWatermarks[`${definition.key}:${definition.version}`] = { runId: result.runId, watermark: result.watermark };
      await prisma.backtestRun.update({ where: { id: runId }, data: { progress: 12 + roundProgress((index + 1) / definitions.length * 28) } });
    }
    const output = await runDailyBacktest({
      runId, dataset, config, factors, initialCapital: Number(run.initialCapital), benchmarkBars: benchmark.bars,
      checkCancel: async () => (await prisma.backtestRun.findUnique({ where: { id: runId }, select: { status: true } }))?.status === 'cancel_requested',
      onProgress: async (completed, total) => {
        await prisma.backtestRun.update({ where: { id: runId }, data: { progress: 40 + roundProgress(completed / total * 55) } });
      },
    });
    const allWarnings = [...new Set([...qualityWarnings, ...output.warnings])];
    for (const warning of qualityWarnings) {
      output.logs.push({ tradeDate: null, level: 'warning', event: 'input_quality', message: warning });
    }
    await prisma.$transaction(async tx => {
      if (output.orders.length) await tx.backtestOrder.createMany({ data: output.orders.map(order => ({
        id: order.id, runId, ownerId: run.ownerId, stockCode: order.stockCode, signalDate: toUtcDate(order.signalDate), executionDate: toUtcDate(order.executionDate), side: order.side, quantity: order.quantity,
        status: order.status, reason: order.reason, rejectionReason: order.rejectionReason, executedAt: order.executedAt ? new Date(order.executedAt) : null,
      })) });
      if (output.trades.length) await tx.backtestTrade.createMany({ data: output.trades.map(trade => ({
        id: trade.id, runId, ownerId: run.ownerId, orderId: trade.orderId, stockCode: trade.stockCode, signalDate: toUtcDate(trade.signalDate), tradeDate: toUtcDate(trade.tradeDate), tradedAt: new Date(trade.tradedAt), side: trade.side,
        quantity: trade.quantity, rawOpenPrice: trade.rawOpenPrice.toFixed(6), executedPrice: trade.executedPrice.toFixed(6), grossAmount: trade.grossAmount.toFixed(6), commission: trade.commission.toFixed(6), stampDuty: trade.stampDuty.toFixed(6), totalFee: trade.totalFee.toFixed(6), reason: trade.reason,
      })) });
      if (output.positions.length) await tx.backtestPosition.createMany({ data: output.positions.map(position => ({
        id: position.id, runId, ownerId: run.ownerId, stockCode: position.stockCode, sequence: position.sequence, status: position.status, openedAt: toUtcDate(position.openedAt), closedAt: position.closedAt ? toUtcDate(position.closedAt) : null,
        quantity: position.quantity, costCny: position.costCny.toFixed(6), realizedPnl: position.realizedPnl.toFixed(6), createdAt: new Date(), updatedAt: new Date(),
      })) });
      if (output.holdings.length) await tx.backtestHoldingDaily.createMany({ data: output.holdings.map(holding => ({
        runId, ownerId: run.ownerId, stockCode: holding.stockCode, date: toUtcDate(holding.date), quantity: holding.quantity, averageCost: holding.averageCost.toFixed(6), closePrice: holding.closePrice.toFixed(6), marketValue: holding.marketValue.toFixed(6), unrealizedPnl: holding.unrealizedPnl.toFixed(6),
      })) });
      await tx.backtestDailyMetric.createMany({ data: output.dailyMetrics.map(row => ({
        runId, ownerId: run.ownerId, date: toUtcDate(row.date), cash: row.cash.toFixed(6), marketValue: row.marketValue.toFixed(6), equity: row.equity.toFixed(6), realizedPnl: row.realizedPnl.toFixed(6), unrealizedPnl: row.unrealizedPnl.toFixed(6), exposure: row.exposure, drawdown: row.drawdown, benchmarkValue: row.benchmarkValue?.toFixed(6) ?? null,
      })) });
      if (output.logs.length) await tx.backtestLog.createMany({ data: output.logs.map(log => ({
        runId, ownerId: run.ownerId, tradeDate: log.tradeDate ? toUtcDate(log.tradeDate) : null, level: log.level, event: log.event, message: log.message, ...(log.detail ? { detail: log.detail as Prisma.InputJsonValue } : {}),
      })) });
      await tx.backtestSummary.create({ data: {
        runId, ownerId: run.ownerId, finalEquity: Number(output.summary.finalEquity).toFixed(6), totalReturn: output.summary.totalReturn as number, annualizedReturn: output.summary.annualizedReturn as number | null,
        maxDrawdown: output.summary.maxDrawdown as number | null, volatility: output.summary.volatility as number | null, sharpe: output.summary.sharpe as number | null,
        winRate: output.summary.winRate as number | null, profitLossRatio: output.summary.profitLossRatio as number | null, tradeCount: output.summary.tradeCount as number,
        turnover: output.summary.turnover as number | null, benchmarkReturn: output.summary.benchmarkReturn as number | null, excessReturn: output.summary.excessReturn as number | null,
        metrics: { ...(output.summary.metrics as Record<string, unknown>), trusted: allWarnings.length === 0 } as Prisma.InputJsonValue,
      } });
      await tx.backtestRun.update({ where: { id: runId }, data: { status: 'success', progress: 100, factorWatermarks, qualityWarnings: allWarnings, finishedAt: new Date(), error: null } });
    }, { timeout: 120_000, maxWait: 15_000 });
  } catch (error) {
    const cancelled = error instanceof BacktestCancelledError;
    await prisma.backtestRun.update({ where: { id: runId }, data: { status: cancelled ? 'cancelled' : 'failed', error: cancelled ? null : (error instanceof Error ? error.message : String(error)).slice(0, 4000), finishedAt: new Date() } }).catch(() => {});
    if (!cancelled) console.error(`[backtest] ${runId} 失败:`, error);
  }
}

const roundProgress = (value: number) => Math.max(0, Math.min(100, Math.round(value)));

export function kickBacktestWorker(): void {
  if (globalState.__viusBacktestWorkerRunning) return;
  globalState.__viusBacktestWorkerRunning = true;
  void (async () => {
    try {
      while (true) {
        const next = await prisma.backtestRun.findFirst({ where: { status: 'queued' }, orderBy: { createdAt: 'asc' }, select: { id: true } });
        if (!next) break;
        await executeBacktest(next.id);
      }
    } catch (error) {
      console.error('[backtest] worker 异常:', error);
    } finally {
      globalState.__viusBacktestWorkerRunning = false;
    }
  })().catch(error => {
    globalState.__viusBacktestWorkerRunning = false;
    console.error('[backtest] worker 未捕获异常:', error);
  });
}

export async function recoverInterruptedBacktests(): Promise<void> {
  await prisma.backtestRun.updateMany({ where: { status: { in: ['running', 'cancel_requested'] } }, data: { status: 'failed', error: '进程重启，回测运行中断', finishedAt: new Date() } });
  kickBacktestWorker();
}
