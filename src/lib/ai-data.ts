import prisma from '@/lib/prisma';
import { hashPayload } from '@/lib/ingestion';

export type AiProvider = 'serper' | 'miaoxiang';

const postJson = async (url: string, headers: Record<string, string>, body: object) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) throw new Error(`AI 数据接口 HTTP ${response.status}`);
  return response.json();
};

export const queryAiData = async (provider: AiProvider, query: string) => {
  const startedAt = Date.now();
  try {
    if (provider === 'serper') {
      const apiKey = process.env.SERPER_API_KEY;
      if (!apiKey) throw new Error('未配置 SERPER_API_KEY');
      const json = await postJson('https://google.serper.dev/search', { 'X-API-KEY': apiKey }, { q: query, num: 10 });
      const searchedAt = new Date();
      const organic: { link?: unknown; title?: unknown; snippet?: unknown }[] = Array.isArray(json?.organic) ? json.organic : [];
      await prisma.searchResult.createMany({
        data: organic.map((item, index) => ({
          provider,
          query,
          resultHash: hashPayload({ query, url: item.link, searchedAt }),
          url: String(item.link ?? ''),
          title: typeof item.title === 'string' ? item.title : null,
          snippet: typeof item.snippet === 'string' ? item.snippet : null,
          rank: index + 1,
          searchedAt
        })),
        skipDuplicates: true
      });
      await prisma.aiQueryLog.create({
        data: { provider, query, response: json, latencyMs: Date.now() - startedAt, status: 'success' }
      });
      return json;
    }
    const url = process.env.MIAOXIANG_API_URL;
    const apiKey = process.env.MIAOXIANG_API_KEY;
    if (!url || !apiKey) throw new Error('未配置 MIAOXIANG_API_URL / MIAOXIANG_API_KEY');
    const json = await postJson(url, { Authorization: `Bearer ${apiKey}` }, { query });
    await prisma.aiQueryLog.create({
      data: { provider, query, response: json, latencyMs: Date.now() - startedAt, status: 'success' }
    });
    return json;
  } catch (error) {
    await prisma.aiQueryLog.create({
      data: {
        provider,
        query,
        latencyMs: Date.now() - startedAt,
        status: 'failed',
        error: (error instanceof Error ? error.message : String(error)).slice(0, 2000)
      }
    });
    throw error;
  }
};
