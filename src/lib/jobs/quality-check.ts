import prisma from '@/lib/prisma';
import { recordQualityIssues, startIngestionRun, finishIngestionRun } from '@/lib/ingestion';
import { toUtcDate } from '@/lib/date';

export const runQualityCheck = async (date: string) => {
  const runId = await startIngestionRun({ source: 'local', dataset: 'quality_check', parameters: { date } });
  const target = toUtcDate(date);
  const issues: Parameters<typeof recordQualityIssues>[1] = [];
  try {
    const [expected, bars, legacy, factors] = await Promise.all([
      prisma.stockDict.count({ where: { isActive: true, type: 'stock' } }),
      prisma.dailyBar.findMany({ where: { date: target, isFinal: true } }),
      prisma.stockTrade.findMany({ where: { date: target } }),
      prisma.adjustmentFactor.findMany({ where: { date: target } })
    ]);
    const coverage = expected > 0 ? bars.length / expected : 0;
    if (coverage < 0.85) {
      issues.push({
        ruleKey: 'daily_coverage', entityType: 'market', entityKey: 'CN', tradeDate: target,
        severity: 'critical', detail: { expected, actual: bars.length, coverage }
      });
    }
    for (const bar of bars) {
      if (bar.open == null || bar.close == null || bar.high == null || bar.low == null) {
        issues.push({
          ruleKey: 'ohlc_missing', entityType: 'stock', entityKey: bar.stockCode, tradeDate: target,
          severity: 'warning', detail: { open: bar.open, close: bar.close, high: bar.high, low: bar.low }
        });
      } else if (bar.low > bar.high || bar.open < bar.low || bar.open > bar.high || bar.close < bar.low || bar.close > bar.high) {
        issues.push({
          ruleKey: 'ohlc_invalid', entityType: 'stock', entityKey: bar.stockCode, tradeDate: target,
          severity: 'critical', detail: { open: bar.open, close: bar.close, high: bar.high, low: bar.low }
        });
      }
      if ((bar.volumeShares ?? 0n) < 0n || (bar.amountCny != null && bar.amountCny.lt(0))) {
        issues.push({
          ruleKey: 'negative_volume_amount', entityType: 'stock', entityKey: bar.stockCode, tradeDate: target,
          severity: 'critical', detail: { volumeShares: bar.volumeShares?.toString(), amountCny: bar.amountCny?.toString() }
        });
      }
    }
    const factorCodes = new Set(factors.map(row => row.stockCode));
    const missingFactors = bars.filter(bar => !factorCodes.has(bar.stockCode));
    if (missingFactors.length > 0) {
      issues.push({
        ruleKey: 'adjustment_factor_missing', entityType: 'market', entityKey: 'CN', tradeDate: target,
        severity: 'warning', detail: { count: missingFactors.length, sample: missingFactors.slice(0, 20).map(bar => bar.stockCode) }
      });
    }
    const legacyMap = new Map(legacy.map(row => [row.stockCode, row.current]));
    for (const bar of bars) {
      const other = legacyMap.get(bar.stockCode);
      if (bar.close == null || other == null || bar.close === 0) continue;
      const difference = Math.abs(bar.close - other) / Math.abs(bar.close);
      if (difference > 0.001) {
        issues.push({
          ruleKey: 'legacy_price_mismatch', entityType: 'stock', entityKey: bar.stockCode, tradeDate: target,
          severity: 'warning', detail: { dailyBar: bar.close, stockTrade: other, difference }
        });
      }
    }
    await prisma.dataQualityIssue.updateMany({
      where: { tradeDate: target, status: 'open' },
      data: { status: 'resolved', resolvedAt: new Date() }
    });
    await recordQualityIssues(runId, issues);
    await finishIngestionRun(runId, 'success', { rowsRead: bars.length, rowsWritten: issues.length });
    return { checked: bars.length, issues: issues.length, coverage };
  } catch (error) {
    await finishIngestionRun(runId, 'failed', {}, error);
    throw error;
  }
};
