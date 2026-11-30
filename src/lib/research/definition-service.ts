import { Prisma, type FactorDefinition } from '@prisma/client';
import prisma from '@/lib/prisma';
import { factorDependencies, parseFactorExpression } from './ast';
import { loadFactorClosure } from './factor-engine';
import { parseUniverse } from './universe';
import type { FactorNode } from './types';

export interface FactorInput {
  key: string;
  name: string;
  category: string;
  description?: string | null;
  expression: FactorNode;
  dailyUniverse?: unknown;
}

export function parseFactorInput(input: unknown): FactorInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('因子定义格式不正确');
  const value = input as Record<string, unknown>;
  const key = String(value.key ?? '').trim();
  const name = String(value.name ?? '').trim();
  const category = String(value.category ?? '自定义').trim();
  if (!/^[a-z][a-z0-9_]{1,79}$/.test(key)) throw new Error('key 须为小写字母开头的 2–80 位小写字母/数字/下划线');
  if (!name || name.length > 120 || !category || category.length > 40) throw new Error('名称或分类长度不正确');
  const expression = parseFactorExpression(value.expression);
  const dailyUniverse = value.dailyUniverse == null ? null : parseUniverse(value.dailyUniverse);
  return { key, name, category, description: typeof value.description === 'string' ? value.description.slice(0, 4000) : null, expression, dailyUniverse };
}

export async function findVisibleFactor(id: string, ownerId: string): Promise<FactorDefinition | null> {
  return prisma.factorDefinition.findFirst({ where: { id, OR: [{ ownerKey: '*' }, { ownerId }] } });
}

export async function createFactorVersion(ownerId: string, rawInput: unknown, base?: FactorDefinition): Promise<FactorDefinition> {
  const input = parseFactorInput(rawInput);
  if (base && (base.ownerId !== ownerId || base.ownerKey === '*')) throw new Error('内置因子或其他用户因子不可修改');
  if (base && input.key !== base.key) throw new Error('新建版本不能修改 key');
  if (!base) {
    const builtin = await prisma.factorDefinition.findFirst({ where: { ownerKey: '*', key: input.key }, select: { id: true } });
    if (builtin) throw new Error('该 key 已被内置因子使用');
  }
  const version = base ? (await prisma.factorDefinition.aggregate({ where: { ownerKey: ownerId, key: base.key }, _max: { version: true } }))._max.version! + 1 : 1;
  const candidate = { id: 'candidate', ownerKey: ownerId, key: input.key, version, expression: input.expression };
  for (const dependency of factorDependencies(input.expression)) {
    if (dependency.key === input.key && dependency.version === version) throw new Error('因子不能引用自身版本');
  }
  await loadFactorClosure(candidate);
  try {
    return await prisma.factorDefinition.create({
      data: {
        ownerId, ownerKey: ownerId, key: input.key, version, name: input.name, category: input.category,
        description: input.description, expression: input.expression as Prisma.InputJsonValue,
        dependencies: factorDependencies(input.expression),
        dailyUniverse: input.dailyUniverse == null ? Prisma.DbNull : input.dailyUniverse as Prisma.InputJsonValue,
        status: 'active',
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new Error('相同 key 和版本的因子已存在');
    throw error;
  }
}

export function dateRangeInput(from: unknown, to: unknown): { from: string; to: string } {
  if (typeof from !== 'string' || typeof to !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error('日期格式须为 YYYY-MM-DD');
  if (from > to) throw new Error('开始日期不能晚于结束日期');
  return { from, to };
}
