// 盘中快照任务：竞价与连续竞价时段（北京时间 9:15-15:00，午休跳过）每 10 秒由 scheduler 触发
// 只刷新关注股集合（股票池 ∪ 持仓中 ∪ 指数）的当日兼容行，并追加 quote_snapshot 事件供 1 分钟聚合
// 全市场原始日线由 daily-close 16:05 同步；其他股票的当日价走 trade-penetration 穿透式回源
// 收盘后的正式原始日线由 sync-daily 写入 daily_bar，本任务只负责盘中快照与兼容表刷新

import prisma from '@/lib/prisma';
import { fetchRealtimeQuotes, type RealtimeQuote } from '@/lib/realtime';
import { parseFullCode } from '@/lib/stock-code';
import { getIndexDicts } from '@/model/StockDict';
import { replaceSnapshots } from '@/model/StockTrade';
import { isMarketDataCollectionNow } from '@/lib/trading-calendar';
import { saveQuoteSnapshots } from '@/model/Quote';

// 实时行情 → replaceSnapshots 输入行。
// realtime 的 close 字段语义是昨收 → prevClose；成交量单位不统一（sina=股，其他=手），sina 源 ÷100
const quoteToRow = (quote: RealtimeQuote, fullCode: string) => ({
  stockCode: fullCode,
  open: quote.open,
  current: quote.current,
  prevClose: quote.close,
  high: quote.high,
  low: quote.low,
  changePct: quote.changePct,
  volume: quote.source === 'sina' ? quote.volume / 100 : quote.volume,
  amount: quote.amount
});

// 关注股集合：股票池全部 ∪ 持仓中 ∪ 指数字典
export const getWatchedFullCodes = async (): Promise<string[]> => {
  const [watchRows, positionRows, indexDicts] = await Promise.all([
    prisma.watchlist.findMany({ select: { stockCode: true }, distinct: ['stockCode'] }),
    prisma.position.findMany({ where: { status: 'holding' }, select: { stockCode: true }, distinct: ['stockCode'] }),
    getIndexDicts()
  ]);
  const set = new Set<string>();
  for (const r of watchRows) set.add(r.stockCode);
  for (const r of positionRows) set.add(r.stockCode);
  for (const d of indexDicts) set.add(d.code);
  return [...set];
};

// 进程内防重入（每 10 秒调度，上一轮未跑完则跳过本轮）
let running = false;

export const syncSnapshot = async (): Promise<{ watched: number }> => {
  // 竞价与连续竞价时段执行，节假日和午休由交易日历/交易阶段过滤
  if (!(await isMarketDataCollectionNow())) {
    return { watched: 0 };
  }
  if (running) {
    console.log('[sync-snapshot] 上一轮未结束，跳过本轮');
    return { watched: 0 };
  }
  running = true;
  try {
    // fullCode → 裸代码 + 小写市场 hints 调实时行情多源
    const fullCodes = await getWatchedFullCodes();
    if (fullCodes.length === 0) return { watched: 0 };
    const parsed = fullCodes.map(fc => parseFullCode(fc));
    const quotes = await fetchRealtimeQuotes(
      parsed.map(p => p.code),
      parsed.map(p => p.market.toLowerCase())
    );
    // 行情返回的是大写裸代码，按裸代码反查 fullCode（A股各市场号段不重叠，不会撞码）
    const fullCodeByBare = new Map(parsed.map((p, i) => [p.code.toUpperCase(), fullCodes[i]!]));
    const rows = quotes.flatMap(q => {
      const fullCode = fullCodeByBare.get(q.code.toUpperCase());
      return fullCode ? [quoteToRow(q, fullCode)] : [];
    });
    const watched = await replaceSnapshots(rows);
    const quoteTime = new Date();
    await saveQuoteSnapshots(quotes.flatMap(q => {
      const fullCode = fullCodeByBare.get(q.code.toUpperCase());
      if (!fullCode) return [];
      const finite = (value: number) => Number.isFinite(value) ? value : null;
      return [{
        stockCode: fullCode,
        quoteTime,
        source: q.source,
        last: finite(q.current),
        open: finite(q.open),
        high: finite(q.high),
        low: finite(q.low),
        prevClose: finite(q.close),
        volumeShares: Number.isFinite(q.volume)
          ? BigInt(Math.round(q.source === 'sina' ? q.volume : q.volume * 100))
          : null,
        amountCny: finite(q.amount)
      }];
    }));
    return { watched };
  } finally {
    running = false;
  }
};
