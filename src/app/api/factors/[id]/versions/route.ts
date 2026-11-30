import { NextRequest, NextResponse } from 'next/server';
import { requireRouteAccess } from '@/lib/route-perm';
import prisma from '@/lib/prisma';
import { createFactorVersion } from '@/lib/research/definition-service';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireRouteAccess('/factors', { write: true });
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const base = await prisma.factorDefinition.findUnique({ where: { id } });
  if (!base || base.ownerId !== auth.uid || base.ownerKey === '*') return NextResponse.json({ code: 404, data: null, message: '自定义因子不存在' }, { status: 404 });
  try {
    const body = await request.json() as Record<string, unknown>;
    const definition = await createFactorVersion(auth.uid, {
      key: base.key,
      name: body.name ?? base.name,
      category: body.category ?? base.category,
      description: body.description ?? base.description,
      expression: body.expression ?? base.expression,
      dailyUniverse: body.dailyUniverse === undefined ? base.dailyUniverse : body.dailyUniverse,
    }, base);
    return NextResponse.json({ code: 200, data: definition, message: `已创建 v${definition.version}` }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ code: 400, data: null, message: error instanceof Error ? error.message : '新版本创建失败' }, { status: 400 });
  }
}
