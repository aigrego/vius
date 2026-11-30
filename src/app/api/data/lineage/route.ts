import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/app/api/cron/require-admin';
import prisma from '@/lib/prisma';
import { sanitizeJson } from '@/server/datasets/registry';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  try {
    const params = request.nextUrl.searchParams;
    const source = params.get('source')?.trim();
    const dataset = params.get('dataset')?.trim();
    const status = params.get('status')?.trim();
    const issueStatus = params.get('issueStatus')?.trim();
    const runWhere = {
      ...(source ? { source } : {}),
      ...(dataset ? { dataset } : {}),
      ...(status ? { status } : {}),
    };
    const [runs, issues, cursors, cronRuns, sources, datasets] = await Promise.all([
      prisma.ingestionRun.findMany({
        where: runWhere,
        orderBy: { startedAt: 'desc' }, take: 100,
        select: {
          id: true, cronRunId: true, source: true, dataset: true, parameters: true,
          cursorBefore: true, cursorAfter: true, requestCount: true, rowsRead: true,
          rowsWritten: true, rowsRejected: true, status: true, message: true,
          startedAt: true, finishedAt: true,
          _count: { select: { rawPayloads: true, qualityIssues: true } },
        },
      }),
      prisma.dataQualityIssue.findMany({
        where: {
          ...(issueStatus ? { status: issueStatus } : {}),
          ...(dataset ? { run: { dataset } } : {}),
          ...(source ? { run: { source } } : {}),
        },
        orderBy: { createdAt: 'desc' }, take: 100,
        select: { id: true, runId: true, ruleKey: true, entityType: true, entityKey: true, tradeDate: true, severity: true, detail: true, status: true, createdAt: true, resolvedAt: true },
      }),
      prisma.ingestionCursor.findMany({ orderBy: { updatedAt: 'desc' }, take: 100 }),
      prisma.cronRun.findMany({ where: status ? { status } : {}, orderBy: { startedAt: 'desc' }, take: 50 }),
      prisma.ingestionRun.findMany({ distinct: ['source'], select: { source: true }, orderBy: { source: 'asc' } }),
      prisma.ingestionRun.findMany({ distinct: ['dataset'], select: { dataset: true }, orderBy: { dataset: 'asc' } }),
    ]);
    return NextResponse.json({
      code: 200,
      data: {
        runs: runs.map(run => ({
          ...run,
          parameters: sanitizeJson(run.parameters),
          cursorBefore: sanitizeJson(run.cursorBefore),
          cursorAfter: sanitizeJson(run.cursorAfter),
        })),
        issues: issues.map(issue => ({ ...issue, detail: sanitizeJson(issue.detail) })),
        cursors: cursors.map(cursor => ({ ...cursor, cursor: sanitizeJson(cursor.cursor) })),
        cronRuns,
        sources: sources.map(item => item.source),
        datasets: datasets.map(item => item.dataset),
      },
      message: '请求成功',
    });
  } catch (error) {
    console.error('[api/data] 血缘查询失败:', error);
    return NextResponse.json({ code: 500, data: null, message: '质量与血缘查询失败' }, { status: 500 });
  }
}
