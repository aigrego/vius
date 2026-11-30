import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { runWithConcurrency } from '@/lib/eastmoney';
import { finishIngestionRun, hashPayload, saveRawPayload, startIngestionRun, updateIngestionCursor } from '@/lib/ingestion';

const SOURCE = 'eastmoney_f10';
const HOST = 'https://emweb.securities.eastmoney.com/PC_HSF10/NewFinanceAnalysis';
const META = new Set([
  'SECUCODE', 'SECURITY_CODE', 'SECURITY_NAME_ABBR', 'ORG_CODE', 'ORG_TYPE', 'REPORT_DATE',
  'REPORT_TYPE', 'REPORT_DATE_NAME', 'SECURITY_TYPE_CODE', 'NOTICE_DATE', 'UPDATE_DATE',
  'CURRENCY', 'REPORT_YEAR', 'LISTING_STATE', 'OPINION_TYPE', 'OSOPINION_TYPE', 'IS_BZ'
]);

type StatementData = {
  indicator: any;
  balance: any;
  income: any;
  cashflow: any;
};

const fetchJson = async (path: string) => {
  const response = await fetch(`${HOST}/${path}`, {
    signal: AbortSignal.timeout(8000),
    headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://emweb.securities.eastmoney.com' }
  });
  if (!response.ok) throw new Error(`F10 HTTP ${response.status}`);
  return response.json();
};

const fetchStatement = async (endpoint: string, fullCode: string, reportDate: string) => {
  for (const companyType of [4, 3, 2, 1]) {
    const json = await fetchJson(
      `${endpoint}?companyType=${companyType}&reportDateType=0&reportType=1&dates=${reportDate}&code=${fullCode}`
    );
    if (Array.isArray(json?.data) && json.data.length > 0) return json.data[0];
  }
  return null;
};

const unitOf = (statement: string, metric: string) => {
  if (metric.endsWith('_YOY') || metric.endsWith('TZ')) return '%';
  if (metric.includes('EPS')) return 'CNY/share';
  return statement === 'indicator' ? 'raw' : 'CNY';
};

const factsOf = (reportId: string, data: StatementData) => {
  const rows: Prisma.FinancialFactCreateManyInput[] = [];
  for (const statement of ['indicator', 'balance', 'income', 'cashflow'] as const) {
    const source = data[statement];
    if (!source || typeof source !== 'object') continue;
    for (const [metric, raw] of Object.entries(source)) {
      if (META.has(metric) || typeof raw !== 'number' || !Number.isFinite(raw)) continue;
      rows.push({ reportId, statement, metric, value: new Prisma.Decimal(raw), unit: unitOf(statement, metric) });
    }
  }
  return rows;
};

const syncOne = async (fullCode: string): Promise<{ reports: number; facts: number; payload: unknown }> => {
  const indicatorJson = await fetchJson(`ZYZBAjaxNew?type=0&code=${fullCode}`);
  const indicators = Array.isArray(indicatorJson?.data) ? indicatorJson.data.slice(0, 8) : [];
  let reports = 0;
  let facts = 0;
  const statementPayload: unknown[] = [];
  for (const indicator of indicators) {
    if (typeof indicator?.REPORT_DATE !== 'string') continue;
    const reportPeriod = indicator.REPORT_DATE.slice(0, 10);
    const [balance, income, cashflow] = await Promise.all([
      fetchStatement('zcfzbAjaxNew', fullCode, reportPeriod),
      fetchStatement('lrbAjaxNew', fullCode, reportPeriod),
      fetchStatement('xjllbAjaxNew', fullCode, reportPeriod)
    ]);
    const data: StatementData = { indicator, balance, income, cashflow };
    statementPayload.push(data);
    const rawHash = hashPayload(data);
    const duplicate = await prisma.financialReport.findFirst({
      where: { stockCode: fullCode, reportPeriod: new Date(`${reportPeriod}T00:00:00.000Z`), rawHash },
      select: { id: true }
    });
    if (duplicate) continue;
    const previous = await prisma.financialReport.aggregate({
      where: {
        stockCode: fullCode,
        reportPeriod: new Date(`${reportPeriod}T00:00:00.000Z`),
        reportType: String(indicator.REPORT_TYPE ?? 'unknown'),
        source: SOURCE
      },
      _max: { revision: true }
    });
    const announcedText = String(indicator.NOTICE_DATE ?? indicator.UPDATE_DATE ?? reportPeriod).slice(0, 10);
    const report = await prisma.financialReport.create({
      data: {
        stockCode: fullCode,
        reportPeriod: new Date(`${reportPeriod}T00:00:00.000Z`),
        announcedAt: new Date(`${announcedText}T00:00:00+08:00`),
        reportType: String(indicator.REPORT_TYPE ?? 'unknown'),
        revision: (previous._max.revision ?? -1) + 1,
        source: SOURCE,
        currency: typeof indicator.CURRENCY === 'string' ? indicator.CURRENCY : 'CNY',
        rawHash
      }
    });
    const rows = factsOf(report.id, data);
    if (rows.length > 0) await prisma.financialFact.createMany({ data: rows, skipDuplicates: true });
    reports += 1;
    facts += rows.length;
  }
  return { reports, facts, payload: { indicators, statements: statementPayload } };
};

export const syncFinancialDisclosures = async (limit = 10) => {
  const runId = await startIngestionRun({ source: SOURCE, dataset: 'financial_report', parameters: { limit } });
  try {
    const cursor = await prisma.ingestionCursor.findUnique({
      where: { source_dataset_partitionKey: { source: SOURCE, dataset: 'financial_rotation', partitionKey: '*' } }
    });
    const lastCode = (cursor?.cursor as { lastCode?: string } | null)?.lastCode ?? '';
    const stocks = await prisma.stockDict.findMany({
      where: { isActive: true, type: 'stock' },
      select: { code: true },
      orderBy: { code: 'asc' }
    });
    let selected = stocks.filter(stock => stock.code > lastCode).slice(0, limit);
    if (selected.length < limit) selected = [...selected, ...stocks.slice(0, limit - selected.length)];
    let reports = 0;
    let facts = 0;
    await runWithConcurrency(selected, 2, async stock => {
      try {
        const result = await syncOne(stock.code);
        reports += result.reports;
        facts += result.facts;
        await saveRawPayload({
          runId,
          source: SOURCE,
          dataset: 'financial_report',
          externalId: stock.code,
          payload: result.payload as Prisma.InputJsonValue
        });
      } catch (error) {
        console.error(`[financial] ${stock.code} 同步失败:`, error);
      }
    }, 500);
    const newLastCode = selected[selected.length - 1]?.code ?? lastCode;
    if (newLastCode) await updateIngestionCursor({ source: SOURCE, dataset: 'financial_rotation', cursor: { lastCode: newLastCode } });
    await finishIngestionRun(runId, 'success', { rowsRead: selected.length, rowsWritten: facts });
    return { stocks: selected.length, reports, facts };
  } catch (error) {
    await finishIngestionRun(runId, 'failed', {}, error);
    throw error;
  }
};
