import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireRouteAccess } from '@/lib/route-perm';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireRouteAccess('/backtests');
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const run = await prisma.backtestRun.findFirst({ where: { id, ownerId: auth.uid }, select: { id: true } });
  if (!run) return NextResponse.json({ code: 404, data: null, message: '回测不存在或无权限' }, { status: 404 });
  const params = request.nextUrl.searchParams;
  const view = params.get('view') ?? 'metrics';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  const pageSize = Math.min(200, Math.max(1, Number.parseInt(params.get('pageSize') ?? '100', 10) || 100));
  const skip = (page - 1) * pageSize;
  if (view === 'metrics') {
    const rows = await prisma.backtestDailyMetric.findMany({ where: { runId: id, ownerId: auth.uid }, orderBy: { date: 'asc' }, take: 10000 });
    return NextResponse.json({ code: 200, data: rows.map(row => ({ ...row, id: row.id.toString() })), message: '请求成功' });
  }
  if (view === 'positions') {
    const rows = await prisma.backtestPosition.findMany({ where: { runId: id, ownerId: auth.uid }, orderBy: [{ status: 'asc' }, { openedAt: 'desc' }, { stockCode: 'asc' }], take: 10000 });
    return NextResponse.json({ code: 200, data: rows, message: '请求成功' });
  }
  if (view === 'holdings') {
    const requestedDate = params.get('date');
    const date = requestedDate ? new Date(`${requestedDate}T00:00:00.000Z`) : (await prisma.backtestHoldingDaily.findFirst({ where: { runId: id }, orderBy: { date: 'desc' }, select: { date: true } }))?.date;
    if (!date) return NextResponse.json({ code: 200, data: { date: null, rows: [] }, message: '请求成功' });
    const rows = await prisma.backtestHoldingDaily.findMany({ where: { runId: id, ownerId: auth.uid, date }, orderBy: { stockCode: 'asc' } });
    return NextResponse.json({ code: 200, data: { date, rows: rows.map(row => ({ ...row, id: row.id.toString() })) }, message: '请求成功' });
  }
  if (view === 'orders') {
    const [total, rows] = await Promise.all([prisma.backtestOrder.count({ where: { runId: id, ownerId: auth.uid } }), prisma.backtestOrder.findMany({ where: { runId: id, ownerId: auth.uid }, orderBy: [{ executionDate: 'desc' }, { id: 'asc' }], skip, take: pageSize })]);
    return NextResponse.json({ code: 200, data: { total, page, pageSize, rows }, message: '请求成功' });
  }
  if (view === 'trades') {
    const [total, rows] = await Promise.all([prisma.backtestTrade.count({ where: { runId: id, ownerId: auth.uid } }), prisma.backtestTrade.findMany({ where: { runId: id, ownerId: auth.uid }, orderBy: [{ tradeDate: 'desc' }, { id: 'asc' }], skip, take: pageSize })]);
    return NextResponse.json({ code: 200, data: { total, page, pageSize, rows }, message: '请求成功' });
  }
  if (view === 'logs') {
    const [total, rows] = await Promise.all([prisma.backtestLog.count({ where: { runId: id, ownerId: auth.uid } }), prisma.backtestLog.findMany({ where: { runId: id, ownerId: auth.uid }, orderBy: { id: 'desc' }, skip, take: pageSize })]);
    return NextResponse.json({ code: 200, data: { total, page, pageSize, rows: rows.map(row => ({ ...row, id: row.id.toString() })) }, message: '请求成功' });
  }
  return NextResponse.json({ code: 400, data: null, message: '不支持的结果视图' }, { status: 400 });
}
