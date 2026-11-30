import { Prisma, type StrategyDefinition } from '@prisma/client';
import prisma from '@/lib/prisma';
import { ensureBuiltinFactors } from './builtins';
import { parseUniverse } from './universe';
import type { UniverseSpec } from './types';

export interface CostConfig {
  commissionRate: number;
  minCommission: number;
  stampDutyRate: number;
  slippageBps: number;
  dividendTaxRate: number;
}
export interface FactorSelector { key: string; version: number }
export interface StrategyFilter extends FactorSelector { op: 'gt' | 'gte' | 'lt' | 'lte' | 'eq'; value: number }
export interface StrategyConfig {
  universe: UniverseSpec;
  filters: StrategyFilter[];
  sort?: FactorSelector & { direction: 'asc' | 'desc' };
  maxPositions: number;
  weighting: 'equal' | 'explicit';
  weights?: number[];
  maxWeight: number;
  holdingDays: number;
  stopLossPct?: number;
  takeProfitPct?: number;
  rebalanceDays: number;
  rebalanceMode: 'hold' | 'target';
  benchmarkCode: string | null;
  riskFreeRate: number;
  costs: CostConfig;
}

export const DEFAULT_COSTS: CostConfig = { commissionRate: 0.0003, minCommission: 5, stampDutyRate: 0.0005, slippageBps: 0, dividendTaxRate: 0 };
export const BASELINE_CONFIG: StrategyConfig = {
  universe: { type: 'all_a' },
  filters: [
    { key: 'volume_ratio_20d', version: 1, op: 'gte', value: 2 },
    { key: 'price_position_120d', version: 1, op: 'lte', value: 0.2 },
  ],
  sort: { key: 'volume_ratio_20d', version: 1, direction: 'desc' },
  maxPositions: 10, weighting: 'equal', maxWeight: 1, holdingDays: 5, rebalanceDays: 1, rebalanceMode: 'hold',
  benchmarkCode: 'SH000300', riskFreeRate: 0, costs: DEFAULT_COSTS,
};

const finite = (value: unknown, name: string, min = -Infinity, max = Infinity): number => {
  const number = Number(value);
  if (!Number.isFinite(number) || number < min || number > max) throw new Error(`${name}数值或范围不正确`);
  return number;
};
const integer = (value: unknown, name: string, min: number, max: number): number => {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw new Error(`${name}须为 ${min}–${max} 的整数`);
  return number;
};
const selector = (value: unknown): FactorSelector => {
  if (!value || typeof value !== 'object') throw new Error('因子引用格式不正确');
  const row = value as Record<string, unknown>;
  const key = String(row.key ?? '');
  if (!/^[a-z][a-z0-9_]{1,79}$/.test(key)) throw new Error('因子 key 格式不正确');
  return { key, version: integer(row.version, '因子版本', 1, 100000) };
};
const exactKeys = (row: Record<string, unknown>, allowed: string[]) => {
  for (const key of Object.keys(row)) if (!allowed.includes(key)) throw new Error(`策略配置包含未知字段: ${key}`);
};

export function parseStrategyConfig(input: unknown): StrategyConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('策略配置格式不正确');
  const row = input as Record<string, unknown>;
  exactKeys(row, ['universe', 'filters', 'sort', 'maxPositions', 'weighting', 'weights', 'maxWeight', 'holdingDays', 'stopLossPct', 'takeProfitPct', 'rebalanceDays', 'rebalanceMode', 'benchmarkCode', 'riskFreeRate', 'costs', 'execution']);
  if (row.execution != null && row.execution !== 'next_open') throw new Error('首版仅支持 next_open');
  if (!Array.isArray(row.filters) || row.filters.length > 20) throw new Error('因子过滤最多 20 条');
  const filters = row.filters.map(raw => {
    if (!raw || typeof raw !== 'object') throw new Error('因子过滤格式不正确');
    const item = raw as Record<string, unknown>;
    exactKeys(item, ['key', 'version', 'op', 'value']);
    const op = String(item.op);
    if (!['gt', 'gte', 'lt', 'lte', 'eq'].includes(op)) throw new Error('过滤操作符不支持');
    return { ...selector(item), op: op as StrategyFilter['op'], value: finite(item.value, '过滤阈值') };
  });
  let sort: StrategyConfig['sort'];
  if (row.sort != null) {
    if (typeof row.sort !== 'object') throw new Error('排序配置不正确');
    const item = row.sort as Record<string, unknown>;
    exactKeys(item, ['key', 'version', 'direction']);
    if (item.direction !== 'asc' && item.direction !== 'desc') throw new Error('排序方向仅支持 asc/desc');
    sort = { ...selector(item), direction: item.direction };
  }
  const weighting = String(row.weighting ?? 'equal');
  if (weighting !== 'equal' && weighting !== 'explicit') throw new Error('权重方式仅支持 equal/explicit');
  let weights: number[] | undefined;
  if (weighting === 'explicit') {
    if (!Array.isArray(row.weights) || !row.weights.length || row.weights.length > 100) throw new Error('指定权重须为 1–100 项数组');
    weights = row.weights.map(value => finite(value, '权重', 0, 1));
    if (weights.some(value => value <= 0) || weights.reduce((sum, value) => sum + value, 0) > 1 + 1e-10) throw new Error('指定权重须大于0且总和不超过1');
  }
  const benchmarkCode = row.benchmarkCode == null || row.benchmarkCode === '' ? null : String(row.benchmarkCode).toUpperCase();
  const rebalanceMode = String(row.rebalanceMode ?? 'hold');
  if (rebalanceMode !== 'hold' && rebalanceMode !== 'target') throw new Error('调仓模式仅支持 hold/target');
  if (benchmarkCode && !/^(SH|SZ|BJ)\d{6}$/.test(benchmarkCode)) throw new Error('基准代码格式不正确');
  const rawCosts = (row.costs ?? DEFAULT_COSTS) as Record<string, unknown>;
  if (!rawCosts || typeof rawCosts !== 'object') throw new Error('费用配置不正确');
  exactKeys(rawCosts, ['commissionRate', 'minCommission', 'stampDutyRate', 'slippageBps', 'dividendTaxRate']);
  const costs: CostConfig = {
    commissionRate: finite(rawCosts.commissionRate ?? DEFAULT_COSTS.commissionRate, '佣金费率', 0, 0.1),
    minCommission: finite(rawCosts.minCommission ?? DEFAULT_COSTS.minCommission, '最低佣金', 0, 100000),
    stampDutyRate: finite(rawCosts.stampDutyRate ?? DEFAULT_COSTS.stampDutyRate, '印花税率', 0, 0.1),
    slippageBps: finite(rawCosts.slippageBps ?? DEFAULT_COSTS.slippageBps, '滑点bps', 0, 10000),
    dividendTaxRate: finite(rawCosts.dividendTaxRate ?? DEFAULT_COSTS.dividendTaxRate, '红利税率', 0, 1),
  };
  return {
    universe: parseUniverse(row.universe), filters, sort,
    maxPositions: integer(row.maxPositions ?? 10, '最大持仓', 1, 100),
    weighting, weights,
    maxWeight: finite(row.maxWeight ?? 1, '单票权重上限', 0.0001, 1),
    holdingDays: integer(row.holdingDays ?? 5, '持有交易日', 1, 250),
    ...(row.stopLossPct != null ? { stopLossPct: finite(row.stopLossPct, '止损比例', 0.0001, 1) } : {}),
    ...(row.takeProfitPct != null ? { takeProfitPct: finite(row.takeProfitPct, '止盈比例', 0.0001, 10) } : {}),
    rebalanceDays: integer(row.rebalanceDays ?? 1, '调仓周期', 1, 60),
    rebalanceMode: rebalanceMode as 'hold' | 'target',
    benchmarkCode,
    riskFreeRate: finite(row.riskFreeRate ?? 0, '无风险利率', -1, 1),
    costs,
  };
}

export function requiredFactors(config: StrategyConfig): FactorSelector[] {
  const map = new Map<string, FactorSelector>();
  for (const item of [...config.filters, ...(config.sort ? [config.sort] : [])]) map.set(`${item.key}:${item.version}`, { key: item.key, version: item.version });
  return [...map.values()];
}

export async function assertStrategyFactorsVisible(config: StrategyConfig, ownerId: string): Promise<void> {
  for (const factor of requiredFactors(config)) {
    const found = await prisma.factorDefinition.findFirst({ where: { key: factor.key, version: factor.version, OR: [{ ownerId }, { ownerKey: '*' }] } });
    if (!found) throw new Error(`策略依赖因子不存在或不可访问: ${factor.key} v${factor.version}`);
  }
}

export async function ensureBuiltinStrategy(): Promise<StrategyDefinition> {
  await ensureBuiltinFactors();
  return prisma.strategyDefinition.upsert({
    where: { ownerKey_key_version: { ownerKey: '*', key: 'bottom_volume_baseline', version: 1 } },
    create: {
      ownerKey: '*', ownerId: null, key: 'bottom_volume_baseline', version: 1,
      name: '底部放量基线策略', description: '20日量比≥2 且120日价格位置≤0.2；T+1开盘等权买入，最多10只，持有5个交易日',
      config: BASELINE_CONFIG as unknown as Prisma.InputJsonValue, status: 'active',
    },
    update: {},
  });
}

export async function findVisibleStrategy(id: string, ownerId: string): Promise<StrategyDefinition | null> {
  return prisma.strategyDefinition.findFirst({ where: { id, OR: [{ ownerId }, { ownerKey: '*' }] } });
}

export async function createStrategyVersion(ownerId: string, input: unknown, base?: StrategyDefinition): Promise<StrategyDefinition> {
  if (!input || typeof input !== 'object') throw new Error('策略定义格式不正确');
  const row = input as Record<string, unknown>;
  const key = String(row.key ?? base?.key ?? '').trim();
  const name = String(row.name ?? base?.name ?? '').trim();
  if (!/^[a-z][a-z0-9_]{1,79}$/.test(key) || !name || name.length > 120) throw new Error('策略 key 或名称不正确');
  if (base && (base.ownerId !== ownerId || base.ownerKey === '*')) throw new Error('内置或他人策略不可修改');
  if (base && key !== base.key) throw new Error('新版本不能修改 key');
  if (!base && await prisma.strategyDefinition.findFirst({ where: { ownerKey: '*', key }, select: { id: true } })) throw new Error('该 key 已被内置策略使用');
  const config = parseStrategyConfig(row.config ?? base?.config);
  await assertStrategyFactorsVisible(config, ownerId);
  const version = base ? (await prisma.strategyDefinition.aggregate({ where: { ownerKey: ownerId, key: base.key }, _max: { version: true } }))._max.version! + 1 : 1;
  return prisma.strategyDefinition.create({
    data: { ownerId, ownerKey: ownerId, key, version, name, description: typeof row.description === 'string' ? row.description.slice(0, 4000) : base?.description, config: config as unknown as Prisma.InputJsonValue },
  });
}
