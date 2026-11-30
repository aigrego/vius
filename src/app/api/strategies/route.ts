import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireRouteAccess } from '@/lib/route-perm';
import { createStrategyVersion, ensureBuiltinStrategy } from '@/lib/research/strategy';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireRouteAccess('/strategies');
  if (auth instanceof NextResponse) return auth;
  try {
    await ensureBuiltinStrategy();
    const definitions = await prisma.strategyDefinition.findMany({ where: { OR: [{ ownerId: auth.uid }, { ownerKey: '*' }] }, orderBy: [{ key: 'asc' }, { version: 'desc' }] });
    return NextResponse.json({ code: 200, data: definitions, message: '请求成功' });
  } catch (error) {
    console.error('[api/strategies] 查询失败:', error);
    return NextResponse.json({ code: 500, data: null, message: '策略列表查询失败' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireRouteAccess('/strategies', { write: true });
  if (auth instanceof NextResponse) return auth;
  try {
    await ensureBuiltinStrategy();
    const definition = await createStrategyVersion(auth.uid, await request.json());
    return NextResponse.json({ code: 200, data: definition, message: '策略已创建' }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ code: 400, data: null, message: error instanceof Error ? error.message : '策略创建失败' }, { status: 400 });
  }
}
