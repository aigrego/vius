import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireRouteAccess } from '@/lib/route-perm';

export const dynamic = 'force-dynamic';

export async function GET(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireRouteAccess('/factors');
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const analysis = await prisma.factorAnalysisRun.findFirst({
    where: { id, ownerId: auth.uid },
    include: {
      factorVersion: { select: { id: true, key: true, name: true, version: true } },
      points: { orderBy: { date: 'asc' } },
    },
  });
  if (!analysis) return NextResponse.json({ code: 404, data: null, message: '因子检验不存在或无权限' }, { status: 404 });
  return NextResponse.json({
    code: 200,
    data: { ...analysis, points: analysis.points.map(point => ({ ...point, id: point.id.toString() })) },
    message: '请求成功',
  });
}
