import prisma from '@/lib/prisma';
import { fetchClistAll } from '@/lib/eastmoney';
import { finishIngestionRun, saveRawPayload, startIngestionRun } from '@/lib/ingestion';
import { isContinuousAuctionNow, isOpenTradingDay } from '@/lib/trading-calendar';
import { parseFullCode, toFullCode } from '@/lib/stock-code';
import { getWatchedFullCodes } from '@/lib/jobs/sync-snapshot';
import { upsertStockDicts } from '@/model/StockDict';

const FIELDS = 'f12,f13,f14,f62,f66,f72,f78,f84';
const HOSTS = ['https://push2.eastmoney.com', 'https://push2delay.eastmoney.com'];

type FlowRow = {
  stockCode: string;
  mainNet: number | null;
  superLargeNet: number | null;
  largeNet: number | null;
  mediumNet: number | null;
  smallNet: number | null;
};

const num = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;

const parseRows = (rows: any[]): FlowRow[] => rows.flatMap(row => {
  if (typeof row?.f12 !== 'string') return [];
  const market = row.f13 === 1 ? 'sh' : /^(4|8)/.test(row.f12) ? 'bj' : 'sz';
  return [{
    stockCode: toFullCode(row.f12, market),
    mainNet: num(row.f62),
    superLargeNet: num(row.f66),
    largeNet: num(row.f72),
    mediumNet: num(row.f78),
    smallNet: num(row.f84)
  }];
});

const fetchWatchedRows = async (fullCodes: string[]): Promise<FlowRow[]> => {
  const secids = fullCodes.map(fullCode => {
    const { market, code } = parseFullCode(fullCode);
    return `${market === 'SH' ? '1' : '0'}.${code}`;
  });
  for (const host of HOSTS) {
    try {
      const response = await fetch(`${host}/api/qt/ulist.np/get?fltt=2&fields=${FIELDS}&secids=${secids.join(',')}`, {
        signal: AbortSignal.timeout(5000),
        headers: { Referer: 'https://quote.eastmoney.com', 'User-Agent': 'Mozilla/5.0' }
      });
      if (!response.ok) continue;
      const json = await response.json();
      const rows = Array.isArray(json?.data?.diff) ? json.data.diff : [];
      return parseRows(rows);
    } catch {
      // 尝试下一镜像
    }
  }
  throw new Error('资金流接口全部镜像不可用');
};

const saveRows = async (rows: FlowRow[], period: '1d' | '5m', flowTime: Date) => {
  if (rows.length === 0) return 0;
  await prisma.$transaction(async tx => {
    await tx.fundFlow.deleteMany({
      where: { stockCode: { in: rows.map(row => row.stockCode) }, period, flowTime }
    });
    for (let start = 0; start < rows.length; start += 500) {
      await tx.fundFlow.createMany({
        data: rows.slice(start, start + 500).map(row => ({ ...row, period, flowTime, source: 'eastmoney' }))
      });
    }
  }, { timeout: 120_000, maxWait: 15_000 });
  return rows.length;
};

export const syncFundFlowWatchlist = async (): Promise<{ written: number }> => {
  if (!(await isContinuousAuctionNow())) return { written: 0 };
  const runId = await startIngestionRun({ source: 'eastmoney', dataset: 'fund_flow_watchlist' });
  try {
    const rows = await fetchWatchedRows(await getWatchedFullCodes());
    const flowTime = new Date();
    const written = await saveRows(rows, '5m', flowTime);
    await saveRawPayload({ runId, source: 'eastmoney', dataset: 'fund_flow_watchlist', payload: rows });
    await finishIngestionRun(runId, 'success', { requestCount: 1, rowsRead: rows.length, rowsWritten: written });
    return { written };
  } catch (error) {
    await finishIngestionRun(runId, 'failed', {}, error);
    throw error;
  }
};

export const syncFundFlowDaily = async (date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })) => {
  if (!(await isOpenTradingDay(date))) return { written: 0 };
  const runId = await startIngestionRun({ source: 'eastmoney', dataset: 'fund_flow_daily', parameters: { date } });
  try {
    const raw = await fetchClistAll(FIELDS);
    await upsertStockDicts(raw.flatMap(item => {
      if (typeof item?.f12 !== 'string' || typeof item?.f14 !== 'string') return [];
      const market = item.f13 === 1 ? 'SH' : /^(4|8)/.test(item.f12) ? 'BJ' : 'SZ';
      return [{ code: toFullCode(item.f12, market), name: item.f14, market }];
    }));
    const rows = parseRows(raw);
    const flowTime = new Date(`${date}T15:00:00+08:00`);
    const written = await saveRows(rows, '1d', flowTime);
    await saveRawPayload({
      runId,
      source: 'eastmoney',
      dataset: 'fund_flow_daily',
      externalId: date,
      payload: rows,
      sourcePublishedAt: flowTime
    });
    await finishIngestionRun(runId, 'success', { rowsRead: rows.length, rowsWritten: written });
    return { written };
  } catch (error) {
    await finishIngestionRun(runId, 'failed', {}, error);
    throw error;
  }
};
