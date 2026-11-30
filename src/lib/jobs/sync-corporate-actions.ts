import prisma from '@/lib/prisma';
import { fetchDatacenter } from '@/lib/lhb';
import { finishIngestionRun, startIngestionRun } from '@/lib/ingestion';
import { toFullCode } from '@/lib/stock-code';
import { upsertStockDicts } from '@/model/StockDict';
import { syncDailyStocks } from '@/lib/jobs/sync-daily';

const SOURCE = 'eastmoney_dividend';

const dateValue = (value: unknown): Date | null => {
  if (typeof value !== 'string' || !value) return null;
  const date = new Date(`${value.slice(0, 10)}T00:00:00+08:00`);
  return Number.isFinite(date.getTime()) ? date : null;
};

export const syncCorporateActions = async (): Promise<{ fetched: number; changed: number; recalculated: number }> => {
  const runId = await startIngestionRun({ source: SOURCE, dataset: 'corporate_action' });
  try {
    const from = new Date(Date.now() - 120 * 86_400_000).toISOString().slice(0, 10);
    const base: Record<string, string> = {
      reportName: 'RPT_SHAREBONUS_DET',
      columns: 'ALL',
      sortColumns: 'EX_DIVIDEND_DATE',
      sortTypes: '-1',
      pageSize: '500',
      filter: `(EX_DIVIDEND_DATE>='${from}')`
    };
    const first = await fetchDatacenter({ ...base, pageNumber: '1' });
    const raw = [...first.data];
    for (let page = 2; page <= first.pages; page++) {
      raw.push(...(await fetchDatacenter({ ...base, pageNumber: String(page) })).data);
    }
    const rows = raw.flatMap(item => {
      const exDate = dateValue(item.EX_DIVIDEND_DATE);
      if (typeof item.SECURITY_CODE !== 'string' || !exDate) return [];
      const suffix = String(item.SECUCODE ?? '').split('.')[1]?.toUpperCase();
      const market = suffix === 'SH' || suffix === 'SS' ? 'sh' : suffix === 'BJ' ? 'bj' : 'sz';
      const stockCode = toFullCode(item.SECURITY_CODE, market);
      const externalId = `${item.SECURITY_CODE}:${exDate.toISOString().slice(0, 10)}:${item.NOTICE_DATE ?? ''}`;
      const actionType = Number(item.IT_RATIO) > 0 ? 'transfer' : Number(item.BONUS_RATIO) > 0 ? 'bonus' : 'dividend';
      return [{
        stockCode,
        externalId,
        exDate,
        actionType,
        payload: item,
        announcedAt: dateValue(item.NOTICE_DATE),
        source: SOURCE,
        name: String(item.SECURITY_NAME_ABBR ?? item.SECURITY_CODE),
        market: market.toUpperCase()
      }];
    });
    await upsertStockDicts(rows.map(row => ({ code: row.stockCode, name: row.name, market: row.market })));
    const existing = await prisma.corporateAction.findMany({
      where: { source: SOURCE, externalId: { in: rows.map(row => row.externalId) } },
      select: { externalId: true, payload: true }
    });
    const existingMap = new Map(existing.map(row => [row.externalId, JSON.stringify(row.payload)]));
    const changedCodes = new Set<string>();
    for (const row of rows) {
      if (existingMap.get(row.externalId) !== JSON.stringify(row.payload)) changedCodes.add(row.stockCode);
      await prisma.corporateAction.upsert({
        where: { source_externalId: { source: SOURCE, externalId: row.externalId } },
        create: {
          stockCode: row.stockCode,
          externalId: row.externalId,
          exDate: row.exDate,
          actionType: row.actionType,
          payload: row.payload,
          announcedAt: row.announcedAt,
          source: SOURCE
        },
        update: {
          actionType: row.actionType,
          payload: row.payload,
          announcedAt: row.announcedAt
        }
      });
    }
    let recalculated = 0;
    if (changedCodes.size > 0) {
      const result = await syncDailyStocks({ onlyBackfillCodes: [...changedCodes] });
      recalculated = result.backfilled;
    }
    await finishIngestionRun(runId, 'success', {
      requestCount: first.pages,
      rowsRead: rows.length,
      rowsWritten: changedCodes.size
    });
    return { fetched: rows.length, changed: changedCodes.size, recalculated };
  } catch (error) {
    await finishIngestionRun(runId, 'failed', {}, error);
    throw error;
  }
};
