import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireRouteAccess } from '@/lib/route-perm';
import { createStrategyVersion } from '@/lib/research/strategy';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireRouteAccess('/strategies', { write: true });
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const base = await prisma.strategyDefinition.findUnique({ where: { id } });
  if (!base || base.ownerId !== auth.uid || base.ownerKey === '*') return NextResponse.json({ code: 404, data: null, message: '自定义策略不存在' }, { status: 404 });
  try {
    const body = await request.json() as Record<string, unknown>;
    const definition = await createStrategyVersion(auth.uid, { key: base.key, name: body.name ?? base.name, description: body.description ?? base.description, config: body.config ?? base.config }, base);
    return NextResponse.json({ code: 200, data: definition, message: `已创建 v${definition.version}` }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ code: 400, data: null, message: error instanceof Error ? error.message : '新版本创建失败' }, { status: 400 });
  }
}
