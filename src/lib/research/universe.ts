import prisma from '@/lib/prisma';
import { toUtcDate } from '@/lib/date';
import { isAShareFullCode, toFullCode } from '@/lib/stock-code';
import { dateOnly, type UniverseInterval, type UniverseSnapshot, type UniverseSpec } from './types';

export function parseUniverse(input: unknown): UniverseSpec {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('股票池配置格式不正确');
  const value = input as Record<string, unknown>;
  if (value.type === 'all_a' || value.type === 'watchlist') return { type: value.type };
  if (value.type === 'custom') {
    if (!Array.isArray(value.codes) || value.codes.length === 0 || value.codes.length > 10000) throw new Error('自定义股票池须包含 1–10000 个代码');
    const codes = [...new Set(value.codes.map(code => {
      if (typeof code !== 'string') throw new Error('股票代码格式不正确');
      const normalized = code.trim().toUpperCase();
      if (/^\d{6}$/.test(normalized)) return toFullCode(normalized);
      if (!isAShareFullCode(normalized)) throw new Error(`仅支持 A 股 fullCode: ${code}`);
      return normalized;
    }))].sort();
    return { type: 'custom', codes };
  }
  if (value.type === 'plate') {
    if (typeof value.plateCode !== 'string' || !/^(xgb|qq):[A-Za-z0-9_-]+$/.test(value.plateCode)) throw new Error('板块代码格式不正确');
    return { type: 'plate', plateCode: value.plateCode };
  }
  throw new Error('不支持的股票池类型；指数成分须有库内历史数据后另行接入');
}

export async function resolveUniverse(spec: UniverseSpec, ownerId: string, from: string, to: string): Promise<UniverseSnapshot> {
  const warnings: string[] = [];
  let codes: string[] = [];
  let intervals: UniverseInterval[] = [];
  if (spec.type === 'watchlist') {
    const rows = await prisma.watchlist.findMany({ where: { userId: ownerId }, select: { stockCode: true }, orderBy: { stockCode: 'asc' } });
    codes = rows.map(row => row.stockCode);
    if (!codes.length) warnings.push('当前用户关注股为空，本次运行将没有因子值');
  } else if (spec.type === 'custom') {
    codes = [...spec.codes];
  } else if (spec.type === 'plate') {
    const rows = await prisma.plateStockHistory.findMany({
      where: { plateCode: spec.plateCode, validFrom: { lte: toUtcDate(to) }, OR: [{ validTo: null }, { validTo: { gte: toUtcDate(from) } }] },
      orderBy: [{ stockCode: 'asc' }, { validFrom: 'asc' }],
    });
    codes = [...new Set(rows.map(row => row.stockCode))].sort();
    intervals = rows.map(row => ({ stockCode: row.stockCode, from: dateOnly(row.validFrom), to: row.validTo ? dateOnly(row.validTo) : null }));
    if (!codes.length) warnings.push(`板块 ${spec.plateCode} 在区间内没有历史成分记录，不使用当前成分代替`);
  } else {
    const rows = await prisma.stockDict.findMany({ where: { type: 'stock', market: { in: ['SH', 'SZ', 'BJ'] } }, select: { code: true }, orderBy: { code: 'asc' } });
    codes = rows.map(row => row.code);
  }
  if (!codes.length) {
    return { spec, ownerId, codes: [], from, to, static: spec.type !== 'plate', listedDates: {}, intervals, inactiveIntervals: [], riskIntervals: [], warnings };
  }
  const [stocks, statuses] = await Promise.all([
    prisma.stockDict.findMany({ where: { code: { in: codes } }, select: { code: true, listedDate: true, isActive: true } }),
    prisma.instrumentStatusHistory.findMany({
      where: { stockCode: { in: codes }, validFrom: { lte: toUtcDate(to) }, OR: [{ validTo: null }, { validTo: { gte: toUtcDate(from) } }] },
      orderBy: [{ stockCode: 'asc' }, { validFrom: 'asc' }],
    }),
  ]);
  const stockMap = new Map(stocks.map(row => [row.code, row]));
  if (spec.type === 'custom') {
    const missing = codes.filter(code => !stockMap.has(code));
    if (missing.length) throw new Error(`股票字典不存在: ${missing.slice(0, 10).join(',')}`);
  }
  const listedDates = Object.fromEntries(stocks.map(row => [row.code, row.listedDate ? dateOnly(row.listedDate) : null]));
  if (stocks.some(row => !row.listedDate)) warnings.push('部分股票缺少上市日期，窗口不足时将按实际日线数量返回空值');
  const inactiveIntervals = statuses
    .filter(row => ['inactive', 'delisted', 'suspended', 'halt'].includes(row.status))
    .map(row => ({ stockCode: row.stockCode, from: dateOnly(row.validFrom), to: row.validTo ? dateOnly(row.validTo) : null }));
  if (spec.type === 'all_a' && stocks.some(row => !row.isActive) && !inactiveIntervals.length) {
    warnings.push('部分退市证券缺少历史状态区间，全A结果可能存在幸存者/退市日期偏差');
  }
  const riskIntervals = statuses
    .filter(row => ['st', 'risk_warning', 'normal', 'risk_clear'].includes(row.status))
    .map(row => ({ stockCode: row.stockCode, from: dateOnly(row.validFrom), to: row.validTo ? dateOnly(row.validTo) : null, status: row.status }));
  return {
    spec, ownerId, codes: codes.filter(code => stockMap.has(code)), from, to,
    static: spec.type !== 'plate', listedDates, intervals, inactiveIntervals, riskIntervals, warnings,
  };
}

const inInterval = (date: string, intervals: UniverseInterval[], stockCode: string) =>
  intervals.some(interval => interval.stockCode === stockCode && interval.from <= date && (!interval.to || date < interval.to));

const matchesMembership = (snapshot: UniverseSnapshot, stockCode: string, date: string): boolean => {
  const listed = snapshot.listedDates[stockCode];
  if (listed && date < listed) return false;
  if (snapshot.spec.type === 'plate') return inInterval(date, snapshot.intervals, stockCode);
  return !inInterval(date, snapshot.inactiveIntervals, stockCode);
};

export function isUniverseMember(snapshot: UniverseSnapshot, stockCode: string, date: string): boolean {
  return snapshot.codes.includes(stockCode) && matchesMembership(snapshot, stockCode, date);
}

export function codesForDate(snapshot: UniverseSnapshot, date: string): string[] {
  return snapshot.codes.filter(code => matchesMembership(snapshot, code, date));
}
