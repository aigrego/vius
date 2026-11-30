import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireRouteAccess } from '@/lib/route-perm';
import { dateRangeInput } from '@/lib/research/definition-service';
import { createBacktest } from '@/lib/research/backtest-runner';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireRouteAccess('/backtests');
  if (auth instanceof NextResponse) return auth;
  const runs = await prisma.backtestRun.findMany({
    where: { ownerId: auth.uid }, orderBy: { createdAt: 'desc' }, take: 200,
    include: {
      strategyVersion: { select: { key: true, name: true, version: true } },
      summary: { select: { finalEquity: true, totalReturn: true, maxDrawdown: true, sharpe: true } },
    },
  });
  return NextResponse.json({ code: 200, data: runs, message: '请求成功' });
}

export async function POST(request: NextRequest) {
  const auth = await requireRouteAccess('/backtests', { write: true });
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await request.json() as Record<string, unknown>;
    if (typeof body.strategyVersionId !== 'string') throw new Error('缺少 strategyVersionId');
    const range = dateRangeInput(body.from, body.to);
    const run = await createBacktest({
      ownerId: auth.uid, strategyVersionId: body.strategyVersionId, ...range,
      initialCapital: Number(body.initialCapital ?? 1000000), costs: body.costs,
      benchmarkCode: body.benchmarkCode === undefined ? undefined : body.benchmarkCode == null || body.benchmarkCode === '' ? null : String(body.benchmarkCode),
    });
    return NextResponse.json({ code: 200, data: run, message: '回测已加入队列' }, { status: 202 });
  } catch (error) {
    return NextResponse.json({ code: 400, data: null, message: error instanceof Error ? error.message : '回测创建失败' }, { status: 400 });
  }
}
