import prisma from '@/lib/prisma';
import { fetchClistAll } from '@/lib/eastmoney';
import { finishIngestionRun, saveRawPayload, startIngestionRun } from '@/lib/ingestion';
import { isOpenTradingDay } from '@/lib/trading-calendar';
import { toUtcDate } from '@/lib/date';
import { toFullCode } from '@/lib/stock-code';
import { upsertStockDicts } from '@/model/StockDict';

const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;

export const syncValuation = async (date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })) => {
  if (!(await isOpenTradingDay(date))) return { written: 0 };
  const runId = await startIngestionRun({ source: 'eastmoney', dataset: 'valuation_daily', parameters: { date } });
  try {
    const raw = await fetchClistAll('f12,f13,f14,f2,f20,f21,f9,f23,f115');
    await upsertStockDicts(raw.flatMap(item => {
      if (typeof item?.f12 !== 'string' || typeof item?.f14 !== 'string') return [];
      const market = item.f13 === 1 ? 'SH' : /^(4|8)/.test(item.f12) ? 'BJ' : 'SZ';
      return [{ code: toFullCode(item.f12, market), name: item.f14, market }];
    }));
    const rows = raw.flatMap(item => {
      if (typeof item?.f12 !== 'string') return [];
      const market = item.f13 === 1 ? 'sh' : /^(4|8)/.test(item.f12) ? 'bj' : 'sz';
      const price = num(item.f2);
      const totalMarketCap = num(item.f20);
      const floatMarketCap = num(item.f21);
      return [{
        stockCode: toFullCode(item.f12, market),
        peTtm: num(item.f115),
        peDynamic: num(item.f9),
        pb: num(item.f23),
        totalShares: price != null && price > 0 && totalMarketCap != null ? totalMarketCap / price : null,
        floatShares: price != null && price > 0 && floatMarketCap != null ? floatMarketCap / price : null,
        totalMarketCap,
        floatMarketCap
      }];
    });
    const target = toUtcDate(date);
    if (rows.length === 0) throw new Error(`${date} 估值接口返回空数据，保留既有记录`);
    await prisma.$transaction(async tx => {
      await tx.valuationDaily.deleteMany({ where: { date: target } });
      for (let start = 0; start < rows.length; start += 500) {
        await tx.valuationDaily.createMany({
          data: rows.slice(start, start + 500).map(row => ({ ...row, date: target, source: 'eastmoney' }))
        });
      }
    }, { timeout: 120_000, maxWait: 15_000 });
    await saveRawPayload({ runId, source: 'eastmoney', dataset: 'valuation_daily', externalId: date, payload: rows });
    await finishIngestionRun(runId, 'success', { rowsRead: rows.length, rowsWritten: rows.length });
    return { written: rows.length };
  } catch (error) {
    await finishIngestionRun(runId, 'failed', {}, error);
    throw error;
  }
};
