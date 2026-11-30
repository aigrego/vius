import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireRouteAccess } from '@/lib/route-perm';
import { findVisibleFactor } from '@/lib/research/definition-service';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireRouteAccess('/factors');
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!await findVisibleFactor(id, auth.uid)) return NextResponse.json({ code: 404, data: null, message: '因子不存在' }, { status: 404 });
  const params = request.nextUrl.searchParams;
  const runId = params.get('runId');
  if (!runId) return NextResponse.json({ code: 400, data: null, message: '缺少 runId' }, { status: 400 });
  const run = await prisma.factorRun.findFirst({ where: { id: runId, factorVersionId: id, OR: [{ ownerId: auth.uid }, { ownerId: null }] } });
  if (!run) return NextResponse.json({ code: 404, data: null, message: '因子运行不存在' }, { status: 404 });
  if (!run.inputWatermark) return NextResponse.json({ code: 400, data: null, message: '因子运行尚未完成输入计算' }, { status: 400 });
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  const pageSize = Math.min(200, Math.max(1, Number.parseInt(params.get('pageSize') ?? '50', 10) || 50));
  const code = params.get('code')?.trim().toUpperCase();
  const date = params.get('date')?.trim();
  const where = {
    factorVersionId: id, inputWatermark: run.inputWatermark,
    ...(code ? { stockCode: { contains: code } } : {}),
    ...(date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? { date: new Date(`${date}T00:00:00.000Z`) } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.factorValue.count({ where }),
    prisma.factorValue.findMany({ where, orderBy: [{ date: 'desc' }, { stockCode: 'asc' }], skip: (page - 1) * pageSize, take: pageSize }),
  ]);
  return NextResponse.json({ code: 200, data: { total, page, pageSize, run, rows: rows.map(row => ({ ...row, id: row.id.toString() })) }, message: '请求成功' });
}
