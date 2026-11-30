import prisma from '@/lib/prisma';
import { fetchAStockList } from '@/lib/eastmoney';
import { finishIngestionRun, saveRawPayload, startIngestionRun } from '@/lib/ingestion';
import { toFullCode } from '@/lib/stock-code';
import { toUtcDate } from '@/lib/date';
import { markInactiveDictsExcept, upsertStockDicts } from '@/model/StockDict';

export const syncInstruments = async () => {
  const runId = await startIngestionRun({ source: 'eastmoney', dataset: 'instrument' });
  try {
    const list = await fetchAStockList();
    const items = list.map(stock => ({
      code: toFullCode(stock.code, stock.market),
      name: stock.name,
      market: stock.market.toUpperCase()
    }));
    const before = await prisma.stockDict.findMany({ where: { type: 'stock' }, select: { code: true, name: true, isActive: true } });
    const oldStatus = new Map(before.map(row => [row.code, row.isActive]));
    const oldStocks = new Map(before.map(row => [row.code, row]));
    const itemCodes = new Set(items.map(item => item.code));
    await upsertStockDicts(items);
    const inactivated = await markInactiveDictsExcept(items.map(item => item.code));
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
    const target = toUtcDate(today);
    const changes = [
      ...items.filter(item => oldStatus.get(item.code) !== true).map(item => ({ stockCode: item.code, status: 'active' })),
      ...before.filter(row => row.isActive && !itemCodes.has(row.code)).map(row => ({ stockCode: row.code, status: 'inactive' }))
    ];
    const isSt = (name: string) => /^\*?ST/i.test(name.trim());
    const riskChanges = items.flatMap(item => {
      const old = oldStocks.get(item.code);
      const next = isSt(item.name);
      const previous = old ? isSt(old.name) : null;
      return previous === null || previous !== next ? [{ stockCode: item.code, status: next ? 'st' : 'normal' }] : [];
    });
    if (changes.length > 0 || riskChanges.length > 0) {
      await prisma.$transaction(async tx => {
        if (changes.length > 0) await tx.instrumentStatusHistory.updateMany({
          where: { stockCode: { in: changes.map(change => change.stockCode) }, status: { in: ['active', 'inactive'] }, validTo: null },
          data: { validTo: target }
        });
        if (riskChanges.length > 0) await tx.instrumentStatusHistory.updateMany({
          where: { stockCode: { in: riskChanges.map(change => change.stockCode) }, status: { in: ['st', 'normal', 'risk_warning', 'risk_clear'] }, validTo: null },
          data: { validTo: target }
        });
        await tx.instrumentStatusHistory.createMany({
          data: [...changes, ...riskChanges].map(change => ({ ...change, validFrom: target, source: 'eastmoney' })),
          skipDuplicates: true
        });
      });
    }
    await prisma.instrumentIdentifier.createMany({
      data: list.map(stock => ({
        stockCode: toFullCode(stock.code, stock.market),
        source: 'eastmoney',
        market: stock.market.toUpperCase(),
        externalCode: stock.code
      })),
      skipDuplicates: true
    });
    await saveRawPayload({ runId, source: 'eastmoney', dataset: 'instrument', externalId: today, payload: list.map(stock => ({ code: stock.code, name: stock.name, market: stock.market })) });
    await finishIngestionRun(runId, 'success', { rowsRead: items.length, rowsWritten: items.length + inactivated });
    return { stocks: items.length, inactivated, statusChanges: changes.length, riskStatusChanges: riskChanges.length };
  } catch (error) {
    await finishIngestionRun(runId, 'failed', {}, error);
    throw error;
  }
};
