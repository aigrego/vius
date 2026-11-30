import prisma from '@/lib/prisma';
import type { FactorNode, UniverseSpec } from './types';
import { factorDependencies } from './ast';

const field = (name: 'open' | 'high' | 'low' | 'close' | 'volume' | 'amount' | 'turnover' | 'pe_ttm' | 'pe_dynamic' | 'pb' | 'roe'): FactorNode => ({ kind: 'field', field: name });
const call = (op: string, args: FactorNode[], window?: number, bins?: number): FactorNode => ({ kind: 'call', op, args, ...(window != null ? { window } : {}), ...(bins != null ? { bins } : {}) });
const ref = (key: string, version = 1): FactorNode => ({ kind: 'factor', key, version });

export interface BuiltinFactor {
  key: string;
  name: string;
  category: string;
  description: string;
  expression: FactorNode;
}

export const BUILTIN_FACTORS: BuiltinFactor[] = [
  { key: 'return_1d', name: '1日收益率', category: '动量', description: '后复权收盘价的一日收益率', expression: call('PCT_CHANGE', [field('close')], 1) },
  { key: 'momentum_20d', name: '20日动量', category: '动量', description: '后复权收盘价相对20个交易观察日前的收益率', expression: call('PCT_CHANGE', [field('close')], 20) },
  { key: 'volume_ratio_20d', name: '20日量比', category: '量价', description: '当日成交量 / 此前20个交易观察日平均成交量', expression: call('DIV', [field('volume'), call('MA', [call('REF', [field('volume')], 1)], 20)]) },
  { key: 'price_position_120d', name: '120日价格位置', category: '量价', description: '(后复权收盘-120日最低)/(120日最高-120日最低)', expression: call('DIV', [call('SUB', [field('close'), call('LLV', [field('low')], 120)]), call('SUB', [call('HHV', [field('high')], 120), call('LLV', [field('low')], 120)])]) },
  { key: 'volatility_20d', name: '20日收益波动率', category: '风险', description: '20个交易观察日的日收益率总体标准差，未年化', expression: call('STD', [call('PCT_CHANGE', [field('close')], 1)], 20) },
  { key: 'turnover_20d', name: '20日平均换手率', category: '流动性', description: '包含当日的20个交易观察日平均换手率（%）', expression: call('MA', [field('turnover')], 20) },
  { key: 'pe_ttm', name: 'PE TTM', category: '估值', description: '每日滚动市盈率', expression: field('pe_ttm') },
  { key: 'pb', name: 'PB', category: '估值', description: '每日市净率', expression: field('pb') },
  { key: 'roe_latest', name: '最新可见ROE', category: '财务', description: '按公告时间可见的最新报告期ROE，保留源单位（通常为%）', expression: field('roe') },
  { key: 'momentum_20d_rank', name: '20日动量横截面排名', category: '横截面', description: '20日动量在同一交易日股票池中的百分位排名', expression: call('RANK', [ref('momentum_20d')]) },
];

export async function ensureBuiltinFactors() {
  const dailyUniverse: UniverseSpec = { type: 'all_a' };
  const rows = [];
  for (const factor of BUILTIN_FACTORS) {
    rows.push(await prisma.factorDefinition.upsert({
      where: { ownerKey_key_version: { ownerKey: '*', key: factor.key, version: 1 } },
      create: {
        ownerKey: '*', ownerId: null, key: factor.key, version: 1,
        name: factor.name, category: factor.category, description: factor.description,
        expression: factor.expression as never,
        dependencies: factorDependencies(factor.expression),
        dailyUniverse: dailyUniverse as never,
        status: 'active',
      },
      update: {},
    }));
  }
  return rows;
}
