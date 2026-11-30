import prisma from '@/lib/prisma';
import { finishIngestionRun, saveRawPayload, startIngestionRun } from '@/lib/ingestion';
import { toUtcDate } from '@/lib/date';
import { toFullCode } from '@/lib/stock-code';
import { upsertStockDicts } from '@/model/StockDict';

const BASE = 'https://push2ex.eastmoney.com';
const TOKEN = '7eea3edcaed734bea9cbfc24409ed989';
const TYPES = [
  { endpoint: 'getTopicZTPool', kind: 'limit_up' },
  { endpoint: 'getTopicZBPool', kind: 'broken_limit' },
  { endpoint: 'getTopicDTPool', kind: 'limit_down' }
] as const;

type PoolItem = {
  stockCode: string;
  name: string;
  market: string;
  kind: string;
  limitPrice: number | null;
  firstSealAt: Date | null;
  lastSealAt: Date | null;
  openCount: number | null;
  streakDays: number | null;
  reason: string | null;
  payload: object;
};

const numberOrNull = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;

const poolTime = (date: string, value: unknown): Date | null => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const text = String(Math.trunc(value)).padStart(6, '0');
  return new Date(`${date}T${text.slice(0, 2)}:${text.slice(2, 4)}:${text.slice(4, 6)}+08:00`);
};

const parsePool = (rows: any[], kind: string): PoolItem[] => rows.flatMap(row => {
  if (typeof row?.c !== 'string' || typeof row?.n !== 'string') return [];
  const market = /^(4|8)/.test(row.c) ? 'bj' : row.m === 1 ? 'sh' : 'sz';
  return [{
    stockCode: toFullCode(row.c, market),
    name: row.n,
    market: market.toUpperCase(),
    kind,
    limitPrice: numberOrNull(row.ztp ?? row.dtp) ?? (numberOrNull(row.p) == null ? null : row.p / 1000),
    firstSealAt: null,
    lastSealAt: null,
    openCount: numberOrNull(row.zbc),
    streakDays: numberOrNull(row.lbc ?? row.zttj?.ct),
    reason: typeof row.hybk === 'string' ? row.hybk : null,
    payload: row
  }];
});

const fetchPool = async (endpoint: string, date: string): Promise<any[]> => {
  const rows: any[] = [];
  let page = 0;
  while (true) {
    const url = `${BASE}/${endpoint}?ut=${TOKEN}&dpt=wz.ztzt&Pageindex=${page}&pagesize=1000&sort=fbt:asc&date=${date.replaceAll('-', '')}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(6000), headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!response.ok) throw new Error(`${endpoint} HTTP ${response.status}`);
    const json = await response.json();
    const pool = json?.data?.pool;
    if (!Array.isArray(pool) || pool.length === 0) break;
    rows.push(...pool);
    const total = Number(json?.data?.tc ?? rows.length);
    if (rows.length >= total) break;
    page += 1;
  }
  return rows;
};

export const syncLimitPool = async (date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })) => {
  const runId = await startIngestionRun({ source: 'eastmoney', dataset: 'limit_pool', parameters: { date } });
  try {
    const responses = await Promise.all(TYPES.map(async type => ({ type, rows: await fetchPool(type.endpoint, date) })));
    const items = responses.flatMap(({ type, rows }) => parsePool(rows, type.kind).map(item => ({
      ...item,
      firstSealAt: poolTime(date, (item.payload as any).fbt),
      lastSealAt: poolTime(date, (item.payload as any).lbt)
    })));
    if (items.length === 0) {
      await finishIngestionRun(runId, 'success', { requestCount: responses.length, rowsRead: 0, rowsWritten: 0 });
      return { written: 0 };
    }
    await upsertStockDicts(items.map(item => ({ code: item.stockCode, name: item.name, market: item.market })));
    const now = new Date();
    const target = toUtcDate(date);
    await prisma.$transaction(async tx => {
      await tx.limitPoolDaily.deleteMany({ where: { date: target } });
      await tx.limitPoolEvent.createMany({
        data: items.map(item => ({
          stockCode: item.stockCode,
          eventTime: now,
          eventType: item.kind,
          limitPrice: item.limitPrice,
          firstSealAt: item.firstSealAt,
          lastSealAt: item.lastSealAt,
          openCount: item.openCount,
          streakDays: item.streakDays,
          reason: item.reason,
          payload: item.payload,
          source: 'eastmoney'
        })),
        skipDuplicates: true
      });
      await tx.limitPoolDaily.createMany({
        data: items.map(item => ({
          stockCode: item.stockCode,
          date: target,
          kind: item.kind,
          limitPrice: item.limitPrice,
          firstSealAt: item.firstSealAt,
          lastSealAt: item.lastSealAt,
          openCount: item.openCount,
          streakDays: item.streakDays,
          reason: item.reason,
          source: 'eastmoney'
        })),
        skipDuplicates: true
      });
    }, { timeout: 120_000, maxWait: 15_000 });
    await saveRawPayload({ runId, source: 'eastmoney', dataset: 'limit_pool', externalId: date, payload: responses });
    await finishIngestionRun(runId, 'success', { requestCount: responses.length, rowsRead: items.length, rowsWritten: items.length });
    return { written: items.length };
  } catch (error) {
    await finishIngestionRun(runId, 'failed', {}, error);
    throw error;
  }
};
