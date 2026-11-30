import prisma from '@/lib/prisma';
import { finishIngestionRun, hashPayload, saveRawPayload, startIngestionRun, updateIngestionCursor } from '@/lib/ingestion';
import { toFullCode } from '@/lib/stock-code';
import { upsertStockDicts } from '@/model/StockDict';

const SOURCE = 'eastmoney_ann';

const parseTime = (value: unknown, fallback: unknown): Date => {
  const text = String(value ?? fallback ?? '').replace(' ', 'T').replace(/:(\d{3})$/, '.$1');
  const date = new Date(`${text}+08:00`);
  return Number.isFinite(date.getTime()) ? date : new Date();
};

export const syncAnnouncements = async (): Promise<{ fetched: number; inserted: number }> => {
  const runId = await startIngestionRun({ source: SOURCE, dataset: 'announcement' });
  try {
    const cursor = await prisma.ingestionCursor.findUnique({
      where: { source_dataset_partitionKey: { source: SOURCE, dataset: 'announcement', partitionKey: '*' } }
    });
    const previous = (cursor?.cursor as { latest?: string } | null)?.latest;
    const begin = previous?.slice(0, 10) ?? new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    const items: any[] = [];
    for (let page = 1; page <= 5; page++) {
      const params = new URLSearchParams({
        sr: '-1', page_size: '100', page_index: String(page), ann_type: 'A',
        client_source: 'web', f_node: '0', s_node: '0', begin_time: begin
      });
      const response = await fetch(`https://np-anotice-stock.eastmoney.com/api/security/ann?${params}`, {
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://data.eastmoney.com/' }
      });
      if (!response.ok) throw new Error(`公告接口 HTTP ${response.status}`);
      const json = await response.json();
      const list = json?.data?.list;
      if (!Array.isArray(list) || list.length === 0) break;
      items.push(...list);
      await saveRawPayload({ runId, source: SOURCE, dataset: 'announcement_page', externalId: `${begin}:${page}`, payload: json });
      if (list.length < 100) break;
    }

    const dictItems = new Map<string, { code: string; name: string; market: string }>();
    const rows = items.flatMap(item => {
      if (typeof item?.art_code !== 'string' || typeof item?.title !== 'string') return [];
      const codes = Array.isArray(item.codes) ? item.codes : [];
      const links = codes.flatMap((code: any) => {
        if (typeof code?.stock_code !== 'string') return [];
        const market = code.market_code === '1' ? 'sh' : /^(4|8)/.test(code.stock_code) ? 'bj' : 'sz';
        const stockCode = toFullCode(code.stock_code, market);
        const name = String(code.short_name ?? code.stock_code);
        dictItems.set(stockCode, { code: stockCode, name, market: market.toUpperCase() });
        return [{ stockCode }];
      });
      return [{
        source: SOURCE,
        externalId: item.art_code,
        title: item.title,
        url: `https://data.eastmoney.com/notices/detail/${codes[0]?.stock_code ?? ''}/${item.art_code}.html`,
        payloadHash: hashPayload(item),
        publishedAt: parseTime(item.display_time, item.notice_date),
        links
      }];
    });
    await upsertStockDicts([...dictItems.values()]);
    const createResult = await prisma.announcement.createMany({
      data: rows.map(row => ({
        source: row.source,
        externalId: row.externalId,
        title: row.title,
        url: row.url,
        payloadHash: row.payloadHash,
        publishedAt: row.publishedAt
      })),
      skipDuplicates: true
    });
    const externalIds = rows.map(row => row.externalId);
    const saved = await prisma.announcement.findMany({
      where: { source: SOURCE, externalId: { in: externalIds } },
      select: { id: true, externalId: true }
    });
    const idMap = new Map(saved.map(row => [row.externalId, row.id]));
    const links = rows.flatMap(row => row.links.map((link: { stockCode: string }) => ({
      announcementId: idMap.get(row.externalId)!,
      stockCode: link.stockCode
    }))).filter(row => Number.isFinite(row.announcementId));
    await prisma.announcementStock.createMany({ data: links, skipDuplicates: true });
    const latest = rows.reduce<Date | null>((max, row) => !max || row.publishedAt > max ? row.publishedAt : max, null);
    if (latest) await updateIngestionCursor({ source: SOURCE, dataset: 'announcement', cursor: { latest: latest.toISOString() } });
    await finishIngestionRun(runId, 'success', { rowsRead: rows.length, rowsWritten: createResult.count });
    return { fetched: items.length, inserted: createResult.count };
  } catch (error) {
    await finishIngestionRun(runId, 'failed', {}, error);
    throw error;
  }
};
