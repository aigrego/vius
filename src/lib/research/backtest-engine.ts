import type { FactorMatrix, ResearchBar, ResearchDataset, UniverseSnapshot } from './types';
import type { CostConfig, StrategyConfig } from './strategy';

const MICRO = 1_000_000;
const CENT_PER_MICRO = 10_000;
const round = Math.round;
const toMicro = (value: number): number => round(value * MICRO);
const toCents = (value: number): number => round(value * 100);
const yuan = (cents: number): number => cents / 100;
const price = (micros: number): number => micros / MICRO;
const notional = (quantity: number, micros: number): number => round(quantity * micros / CENT_PER_MICRO);
const tradedAt = (date: string): string => new Date(`${date}T01:30:00.000Z`).toISOString();

export class BacktestCancelledError extends Error {
  constructor() { super('回测已取消'); this.name = 'BacktestCancelledError'; }
}

export interface EngineOrder {
  id: string;
  stockCode: string;
  signalDate: string;
  executionDate: string;
  side: 'buy' | 'sell';
  quantity: number;
  status: 'queued' | 'filled' | 'rejected';
  reason: string;
  rejectionReason: string | null;
  executedAt: string | null;
}
export interface EngineTrade {
  id: string;
  orderId: string;
  stockCode: string;
  signalDate: string;
  tradeDate: string;
  tradedAt: string;
  side: 'buy' | 'sell';
  quantity: number;
  rawOpenPrice: number;
  executedPrice: number;
  grossAmount: number;
  commission: number;
  stampDuty: number;
  totalFee: number;
  reason: string;
}
export interface EnginePosition {
  id: string;
  stockCode: string;
  sequence: number;
  status: 'open' | 'closed';
  openedAt: string;
  closedAt: string | null;
  quantity: number;
  costCny: number;
  realizedPnl: number;
  entryIndex: number;
  costCents: number;
  realizedCents: number;
}
export interface EngineHolding {
  stockCode: string;
  date: string;
  quantity: number;
  averageCost: number;
  closePrice: number;
  marketValue: number;
  unrealizedPnl: number;
}
export interface EngineDailyMetric {
  date: string;
  cash: number;
  marketValue: number;
  equity: number;
  realizedPnl: number;
  unrealizedPnl: number;
  exposure: number;
  drawdown: number;
  benchmarkValue: number | null;
}
export interface EngineLog {
  tradeDate: string | null;
  level: 'info' | 'warning' | 'error';
  event: string;
  message: string;
  detail?: Record<string, unknown>;
}
export interface BacktestEngineOutput {
  orders: EngineOrder[];
  trades: EngineTrade[];
  positions: EnginePosition[];
  holdings: EngineHolding[];
  dailyMetrics: EngineDailyMetric[];
  summary: Record<string, unknown>;
  logs: EngineLog[];
  warnings: string[];
}

interface BacktestEngineInput {
  runId: string;
  dataset: ResearchDataset;
  config: StrategyConfig;
  factors: Record<string, FactorMatrix>;
  initialCapital: number;
  benchmarkBars?: ResearchBar[];
  checkCancel?: () => Promise<boolean>;
  onProgress?: (completed: number, total: number) => Promise<void>;
}

const factorKey = (key: string, version: number) => `${key}:${version}`;
const mean = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const std = (values: number[]) => {
  if (!values.length) return null;
  const average = mean(values)!;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / values.length);
};

function feeOf(side: 'buy' | 'sell', quantity: number, micros: number, costs: CostConfig) {
  const gross = notional(quantity, micros);
  const commission = Math.max(round(gross * costs.commissionRate), toCents(costs.minCommission));
  const stampDuty = side === 'sell' ? round(gross * costs.stampDutyRate) : 0;
  return { gross, commission, stampDuty, total: commission + stampDuty };
}

function riskState(snapshot: UniverseSnapshot, stockCode: string, date: string): boolean | null {
  const states = snapshot.riskIntervals
    .filter(item => item.stockCode === stockCode && item.from <= date && (!item.to || date < item.to))
    .sort((a, b) => b.from.localeCompare(a.from));
  if (!states.length) return null;
  return ['st', 'risk_warning'].includes(states[0]!.status);
}

export function limitRatio(stockCode: string, date: string, st: boolean | null): { board: string; normal: number; stRatio?: number } {
  const code = stockCode.slice(2);
  if (stockCode.startsWith('BJ')) return { board: 'BJ', normal: 0.3 };
  if (stockCode.startsWith('SH') && /^(688|689)/.test(code)) return { board: 'STAR', normal: 0.2 };
  if (stockCode.startsWith('SZ') && /^(300|301)/.test(code)) return { board: 'CHINEXT', normal: date >= '2020-08-24' ? 0.2 : 0.1 };
  return { board: 'MAIN', normal: st ? 0.05 : 0.1, stRatio: st == null ? 0.05 : undefined };
}

const limitPrice = (previousClose: number, ratio: number, up: boolean): number => round(round(previousClose * (1 + (up ? ratio : -ratio)) * 100) / 100 * MICRO);

export function openLimitVerdict(stockCode: string, date: string, side: 'buy' | 'sell', open: number, previousClose: number, st: boolean | null): string | null {
  const rule = limitRatio(stockCode, date, st);
  const openMicros = toMicro(open);
  const up = side === 'buy';
  const normalLimit = limitPrice(previousClose, rule.normal, up);
  if (rule.board !== 'MAIN' || st != null) return up ? (openMicros >= normalLimit ? 'open_limit_up' : null) : (openMicros <= normalLimit ? 'open_limit_down' : null);
  const stLimit = limitPrice(previousClose, rule.stRatio ?? 0.05, up);
  if (up) {
    if (openMicros >= normalLimit) return 'open_limit_up';
    if (openMicros >= stLimit) return 'limit_rule_unknown';
  } else {
    if (openMicros <= normalLimit) return 'open_limit_down';
    if (openMicros <= stLimit) return 'limit_rule_unknown';
  }
  return null;
}

function numericPayload(payload: unknown, names: string[]): number | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const row = payload as Record<string, unknown>;
  for (const name of names) {
    const value = Number(row[name]);
    if (Number.isFinite(value) && value !== 0) return value;
  }
  return null;
}

export async function runDailyBacktest(input: BacktestEngineInput): Promise<BacktestEngineOutput> {
  const { dataset, config, runId } = input;
  const bars = new Map(dataset.bars.map(bar => [`${bar.stockCode}:${bar.date}`, bar]));
  const benchmark = new Map((input.benchmarkBars ?? []).map(bar => [bar.date, bar.close]));
  const orders: EngineOrder[] = [];
  const trades: EngineTrade[] = [];
  const positions: EnginePosition[] = [];
  const holdings: EngineHolding[] = [];
  const dailyMetrics: EngineDailyMetric[] = [];
  const logs: EngineLog[] = [];
  const warnings = [...dataset.warnings];
  const openPositions = new Map<string, EnginePosition>();
  let cash = toCents(input.initialCapital);
  let peak = cash;
  let realizedCents = 0;
  let orderSequence = 0;
  let tradeSequence = 0;
  let benchmarkBase: number | null = null;
  const lastClose = new Map<string, ResearchBar>();
  const sequenceByCode = new Map<string, number>();
  const log = (level: EngineLog['level'], event: string, message: string, tradeDate: string | null, detail?: Record<string, unknown>) => {
    logs.push({ level, event, message, tradeDate, ...(detail ? { detail } : {}) });
    if (level === 'warning') warnings.push(`${tradeDate ?? ''} ${message}`.trim());
  };
  const createOrder = (code: string, signalDate: string, executionDate: string, side: 'buy' | 'sell', quantity: number, reason: string) => {
    if (quantity <= 0) return;
    orderSequence += 1;
    orders.push({ id: `${runId}-O${String(orderSequence).padStart(8, '0')}`, stockCode: code, signalDate, executionDate, side, quantity, status: 'queued', reason, rejectionReason: null, executedAt: null });
  };
  const positionCostYuan = (position: EnginePosition) => yuan(position.costCents);

  for (let dayIndex = 0; dayIndex < dataset.tradingDays.length; dayIndex += 1) {
    if (input.checkCancel && await input.checkCancel()) throw new BacktestCancelledError();
    await new Promise<void>(resolve => setImmediate(resolve));
    const date = dataset.tradingDays[dayIndex]!;

    for (const action of dataset.corporateActions.filter(item => item.exDate === date).sort((a, b) => a.stockCode.localeCompare(b.stockCode) || a.id.localeCompare(b.id))) {
      const position = openPositions.get(action.stockCode);
      if (!position || position.quantity <= 0) continue;
      const cashPerTen = numericPayload(action.payload, ['PRETAX_BONUS_RMB', 'DIVIDEND_PER_10', 'CASH_DIVIDEND', 'DIVIDEND_RATIO']);
      const cashPerShare = numericPayload(action.payload, ['DIVIDEND_PER_SHARE', 'CASH_PER_SHARE']);
      const bonus = numericPayload(action.payload, ['BONUS_RATIO', 'BONUS_PER_10']) ?? 0;
      const transfer = numericPayload(action.payload, ['IT_RATIO', 'TRANSFER_RATIO', 'TRANSFER_PER_10']) ?? 0;
      let recognized = false;
      if (cashPerTen != null || cashPerShare != null) {
        recognized = true;
        const grossPerShare = cashPerShare ?? (cashPerTen ?? 0) / 10;
        const dividend = round(position.quantity * grossPerShare * (1 - config.costs.dividendTaxRate) * 100);
        cash += dividend;
        log('info', 'cash_dividend', `${action.stockCode} 现金分红入账 ${yuan(dividend).toFixed(2)} 元`, date, { actionId: action.id, grossPerShare, taxRate: config.costs.dividendTaxRate });
      }
      if (bonus !== 0 || transfer !== 0) {
        recognized = true;
        const exactAdditional = position.quantity * (bonus + transfer) / 10;
        const additional = Math.floor(exactAdditional + 1e-9);
        if (additional > 0) {
          position.quantity += additional;
          log('info', 'share_adjustment', `${action.stockCode} 送转增加 ${additional} 股，单位成本已重算`, date, { actionId: action.id, bonus, transfer });
        }
        if (Math.abs(exactAdditional - additional) > 1e-8) log('warning', 'fractional_share_rounding', `${action.stockCode} 送转零股按整数股向下取整`, date, { exactAdditional, recorded: additional });
      }
      if (!recognized) log('warning', 'unknown_corporate_action', `${action.stockCode} 公司行动 ${action.actionType} 无已识别现金/送转字段，未调整持仓`, date, { actionId: action.id });
    }

    const executable = orders.filter(order => order.executionDate === date && order.status === 'queued');
    const reject = (order: EngineOrder, reason: string) => {
      order.status = 'rejected';
      order.rejectionReason = reason;
      order.executedAt = tradedAt(date);
      log('warning', 'order_rejected', `${order.stockCode} ${order.side} 拒单：${reason}`, date, { orderId: order.id, quantity: order.quantity });
    };
    const execute = (order: EngineOrder): void => {
      const bar = bars.get(`${order.stockCode}:${date}`);
      if (!bar || bar.open == null || bar.open <= 0) { reject(order, 'no_open_bar'); return; }
      if (bar.prevClose == null || bar.prevClose <= 0) { reject(order, 'prev_close_missing'); return; }
      const st = riskState(dataset.universe, order.stockCode, date);
      if (limitRatio(order.stockCode, date, st).board === 'MAIN' && st == null) {
        log('warning', 'st_status_unknown', `${order.stockCode} 历史 ST 状态不明；仅在不影响限制价判断时继续`, date, { orderId: order.id });
      }
      const verdict = openLimitVerdict(order.stockCode, date, order.side, bar.open, bar.prevClose, st);
      if (verdict) { reject(order, verdict); return; }
      const micros = round(toMicro(bar.open) * (1 + (order.side === 'buy' ? 1 : -1) * config.costs.slippageBps / 10000));
      if (order.side === 'sell') {
        const position = openPositions.get(order.stockCode);
        if (!position || position.quantity <= 0) { reject(order, 'position_not_found'); return; }
        const fullExit = ['holding_exit', 'stop_loss', 'take_profit', 'rebalance_exit'].includes(order.reason);
        const quantity = fullExit ? position.quantity : Math.min(order.quantity, position.quantity);
        if (quantity !== position.quantity && quantity % 100 !== 0) { reject(order, 'odd_lot_partial_sell'); return; }
        if (quantity <= 0) { reject(order, 'position_not_found'); return; }
        const fees = feeOf('sell', quantity, micros, config.costs);
        const oldQuantity = position.quantity;
        const allocatedCost = quantity === oldQuantity ? position.costCents : round(position.costCents * quantity / oldQuantity);
        const proceeds = fees.gross - fees.total;
        cash += proceeds;
        position.quantity -= quantity;
        position.costCents -= allocatedCost;
        position.realizedCents += proceeds - allocatedCost;
        position.costCny = yuan(position.costCents);
        position.realizedPnl = yuan(position.realizedCents);
        realizedCents += proceeds - allocatedCost;
        if (position.quantity === 0) {
          position.status = 'closed';
          position.closedAt = date;
          position.costCents = 0;
          position.costCny = 0;
          openPositions.delete(order.stockCode);
        }
        order.status = 'filled';
        order.executedAt = tradedAt(date);
        tradeSequence += 1;
        trades.push({ id: `${runId}-T${String(tradeSequence).padStart(8, '0')}`, orderId: order.id, stockCode: order.stockCode, signalDate: order.signalDate, tradeDate: date, tradedAt: tradedAt(date), side: 'sell', quantity, rawOpenPrice: bar.open, executedPrice: price(micros), grossAmount: yuan(fees.gross), commission: yuan(fees.commission), stampDuty: yuan(fees.stampDuty), totalFee: yuan(fees.total), reason: order.reason });
        return;
      }
      if (order.quantity % 100 !== 0) { reject(order, 'buy_not_board_lot'); return; }
      let quantity = order.quantity;
      let fees = feeOf('buy', quantity, micros, config.costs);
      while (quantity > 0 && fees.gross + fees.total > cash) {
        quantity -= 100;
        if (quantity > 0) fees = feeOf('buy', quantity, micros, config.costs);
      }
      if (quantity <= 0) { reject(order, 'insufficient_cash'); return; }
      if (quantity !== order.quantity) log('warning', 'quantity_reduced_cash', `${order.stockCode} 买入数量因现金限制由 ${order.quantity} 调整为 ${quantity}`, date, { orderId: order.id });
      let position = openPositions.get(order.stockCode);
      if (!position) {
        const sequence = (sequenceByCode.get(order.stockCode) ?? 0) + 1;
        sequenceByCode.set(order.stockCode, sequence);
        position = { id: `${runId}-P${String(positions.length + 1).padStart(8, '0')}`, stockCode: order.stockCode, sequence, status: 'open', openedAt: date, closedAt: null, quantity: 0, costCny: 0, realizedPnl: 0, entryIndex: dayIndex, costCents: 0, realizedCents: 0 };
        positions.push(position);
        openPositions.set(order.stockCode, position);
      }
      position.quantity += quantity;
      position.costCents += fees.gross + fees.total;
      position.costCny = positionCostYuan(position);
      cash -= fees.gross + fees.total;
      order.status = 'filled';
      order.executedAt = tradedAt(date);
      tradeSequence += 1;
      trades.push({ id: `${runId}-T${String(tradeSequence).padStart(8, '0')}`, orderId: order.id, stockCode: order.stockCode, signalDate: order.signalDate, tradeDate: date, tradedAt: tradedAt(date), side: 'buy', quantity, rawOpenPrice: bar.open, executedPrice: price(micros), grossAmount: yuan(fees.gross), commission: yuan(fees.commission), stampDuty: yuan(fees.stampDuty), totalFee: yuan(fees.total), reason: order.reason });
    };
    for (const order of executable.filter(item => item.side === 'sell').sort((a, b) => a.stockCode.localeCompare(b.stockCode) || a.id.localeCompare(b.id))) execute(order);
    for (const order of executable.filter(item => item.side === 'buy').sort((a, b) => a.stockCode.localeCompare(b.stockCode) || a.id.localeCompare(b.id))) execute(order);
    if (cash < 0) throw new Error(`${date} 引擎现金不变量失败`);

    for (const bar of dataset.bars.filter(item => item.date === date && item.close != null)) lastClose.set(bar.stockCode, bar);
    let marketValue = 0;
    let unrealized = 0;
    for (const position of [...openPositions.values()].sort((a, b) => a.stockCode.localeCompare(b.stockCode))) {
      if (position.quantity < 0 || position.costCents < 0) throw new Error(`${date} 引擎持仓不变量失败`);
      const current = bars.get(`${position.stockCode}:${date}`);
      const valuation = current?.close != null ? current : lastClose.get(position.stockCode);
      if (!valuation?.close) throw new Error(`${date} ${position.stockCode} 缺少可用收盘估值，且没有此前价格`);
      if (current?.close == null) log('warning', 'stale_valuation', `${position.stockCode} 当日无收盘行情，使用 ${valuation.date} 收盘价估值，结果标记为不可信`, date);
      const value = notional(position.quantity, toMicro(valuation.close));
      const positionUnrealized = value - position.costCents;
      marketValue += value;
      unrealized += positionUnrealized;
      holdings.push({ stockCode: position.stockCode, date, quantity: position.quantity, averageCost: position.quantity ? yuan(position.costCents) / position.quantity : 0, closePrice: valuation.close, marketValue: yuan(value), unrealizedPnl: yuan(positionUnrealized) });
    }
    const equity = cash + marketValue;
    if (equity <= 0) throw new Error(`${date} 总净值不为正，无法继续回测`);
    peak = Math.max(peak, equity);
    const benchmarkClose = benchmark.get(date);
    if (benchmarkBase == null && benchmarkClose != null && benchmarkClose > 0) benchmarkBase = benchmarkClose;
    dailyMetrics.push({ date, cash: yuan(cash), marketValue: yuan(marketValue), equity: yuan(equity), realizedPnl: yuan(realizedCents), unrealizedPnl: yuan(unrealized), exposure: marketValue / equity, drawdown: equity / peak - 1, benchmarkValue: benchmarkBase && benchmarkClose != null ? input.initialCapital * benchmarkClose / benchmarkBase : null });
    log('info', 'day_complete', `${date} 收盘：净值 ${yuan(equity).toFixed(2)}，持仓 ${openPositions.size} 只`, date);

    const nextDate = dataset.tradingDays[dayIndex + 1];
    if (nextDate) {
      const exits = new Map<string, string>();
      for (const position of openPositions.values()) {
        const close = bars.get(`${position.stockCode}:${date}`)?.close ?? lastClose.get(position.stockCode)?.close;
        if (close == null || position.quantity <= 0) continue;
        const averageCost = yuan(position.costCents) / position.quantity;
        const change = close / averageCost - 1;
        if (config.stopLossPct != null && change <= -config.stopLossPct) exits.set(position.stockCode, 'stop_loss');
        else if (config.takeProfitPct != null && change >= config.takeProfitPct) exits.set(position.stockCode, 'take_profit');
        else if (dayIndex - position.entryIndex + 1 >= config.holdingDays) exits.set(position.stockCode, 'holding_exit');
      }
      if (dayIndex % config.rebalanceDays === 0) {
        let candidates = dataset.universe.codes.filter(code => {
          if (exits.has(code)) return false;
          const close = bars.get(`${code}:${date}`)?.close;
          if (close == null || close <= 0) return false;
          return config.filters.every(filter => {
            const value = input.factors[factorKey(filter.key, filter.version)]?.get(code)?.get(date)?.value;
            if (value == null) return false;
            if (filter.op === 'gt') return value > filter.value;
            if (filter.op === 'gte') return value >= filter.value;
            if (filter.op === 'lt') return value < filter.value;
            if (filter.op === 'lte') return value <= filter.value;
            return value === filter.value;
          });
        });
        if (config.sort) {
          const sort = config.sort;
          candidates = candidates.sort((left, right) => {
            const a = input.factors[factorKey(sort.key, sort.version)]?.get(left)?.get(date)?.value;
            const b = input.factors[factorKey(sort.key, sort.version)]?.get(right)?.get(date)?.value;
            if (a == null && b == null) return left.localeCompare(right);
            if (a == null) return 1;
            if (b == null) return -1;
            return (sort.direction === 'desc' ? b - a : a - b) || left.localeCompare(right);
          });
        } else candidates.sort();
        if (config.rebalanceMode === 'hold') {
          for (const [code, reason] of exits) createOrder(code, date, nextDate, 'sell', openPositions.get(code)?.quantity ?? 0, reason);
          const slots = Math.max(0, config.maxPositions - openPositions.size);
          const selected = candidates.filter(code => !openPositions.has(code)).slice(0, slots);
          const equalWeight = 1 / config.maxPositions;
          for (let selectedIndex = 0; selectedIndex < selected.length; selectedIndex += 1) {
            const code = selected[selectedIndex]!;
            const close = bars.get(`${code}:${date}`)!.close!;
            const configuredWeight = config.weighting === 'explicit' ? config.weights?.[selectedIndex] ?? 0 : equalWeight;
            const weight = Math.min(config.maxWeight, configuredWeight);
            const targetCents = Math.floor(equity * weight);
            const quantity = Math.floor((targetCents * CENT_PER_MICRO / toMicro(close)) / 100) * 100;
            createOrder(code, date, nextDate, 'buy', quantity, 'rebalance_buy');
          }
        } else {
          const selected = candidates.slice(0, config.maxPositions);
          const selectedSet = new Set(selected);
          for (const code of openPositions.keys()) if (!selectedSet.has(code) && !exits.has(code)) exits.set(code, 'rebalance_exit');
          for (const [code, reason] of exits) createOrder(code, date, nextDate, 'sell', openPositions.get(code)?.quantity ?? 0, reason);
          const equalWeight = selected.length ? 1 / selected.length : 0;
          for (let selectedIndex = 0; selectedIndex < selected.length; selectedIndex += 1) {
            const code = selected[selectedIndex]!;
            if (exits.has(code)) continue;
            const close = bars.get(`${code}:${date}`)!.close!;
            const configuredWeight = config.weighting === 'explicit' ? config.weights?.[selectedIndex] ?? 0 : equalWeight;
            const weight = Math.min(config.maxWeight, configuredWeight);
            const targetCents = Math.floor(equity * weight);
            const targetQuantity = Math.floor((targetCents * CENT_PER_MICRO / toMicro(close)) / 100) * 100;
            const currentQuantity = openPositions.get(code)?.quantity ?? 0;
            if (targetQuantity === 0 && currentQuantity > 0) createOrder(code, date, nextDate, 'sell', currentQuantity, 'rebalance_exit');
            else if (targetQuantity > currentQuantity) createOrder(code, date, nextDate, 'buy', Math.floor((targetQuantity - currentQuantity) / 100) * 100, 'rebalance_buy');
            else if (targetQuantity < currentQuantity) createOrder(code, date, nextDate, 'sell', Math.floor((currentQuantity - targetQuantity) / 100) * 100, 'rebalance_reduce');
          }
        }
      } else {
        for (const [code, reason] of exits) createOrder(code, date, nextDate, 'sell', openPositions.get(code)?.quantity ?? 0, reason);
      }
    }
    if (input.onProgress) await input.onProgress(dayIndex + 1, dataset.tradingDays.length);
  }

  if (!dailyMetrics.length) throw new Error('回测没有产生每日指标');
  const final = dailyMetrics.at(-1)!;
  const totalReturn = final.equity / input.initialCapital - 1;
  const annualizedReturn = final.equity > 0 && input.initialCapital > 0 ? Math.pow(final.equity / input.initialCapital, 252 / dailyMetrics.length) - 1 : null;
  const returns = dailyMetrics.slice(1).map((row, index) => row.equity / dailyMetrics[index]!.equity - 1).filter(Number.isFinite);
  const dailyMean = mean(returns);
  const dailyStd = std(returns);
  const closed = positions.filter(position => position.status === 'closed');
  const wins = closed.filter(position => position.realizedPnl > 0).map(position => position.realizedPnl);
  const losses = closed.filter(position => position.realizedPnl < 0).map(position => position.realizedPnl);
  const averageEquity = mean(dailyMetrics.map(row => row.equity));
  const grossTurnover = trades.reduce((sum, trade) => sum + trade.grossAmount, 0);
  const validBenchmark = dailyMetrics.filter(row => row.benchmarkValue != null);
  const benchmarkReturn = validBenchmark.length > 1 ? validBenchmark.at(-1)!.benchmarkValue! / validBenchmark[0]!.benchmarkValue! - 1 : null;
  const summary: Record<string, unknown> = {
    finalEquity: final.equity, totalReturn, annualizedReturn,
    maxDrawdown: Math.abs(Math.min(...dailyMetrics.map(row => row.drawdown))),
    volatility: dailyStd == null ? null : dailyStd * Math.sqrt(252),
    sharpe: dailyMean == null || dailyStd == null || dailyStd === 0 ? null : (dailyMean - config.riskFreeRate / 252) / dailyStd * Math.sqrt(252),
    winRate: closed.length ? wins.length / closed.length : null,
    profitLossRatio: wins.length && losses.length && mean(losses)! !== 0 ? mean(wins)! / Math.abs(mean(losses)!) : null,
    tradeCount: trades.length,
    turnover: averageEquity && averageEquity > 0 ? grossTurnover / (2 * averageEquity) : null,
    benchmarkReturn, excessReturn: benchmarkReturn == null ? null : totalReturn - benchmarkReturn,
    trusted: warnings.length === 0,
    metrics: { periods: dailyMetrics.length, closedPositions: closed.length, turnoverDefinition: '双边成交额 / (2 × 平均净值)', benchmarkObservations: validBenchmark.length },
  };
  return { orders, trades, positions, holdings, dailyMetrics, summary, logs, warnings: [...new Set(warnings)] };
}
