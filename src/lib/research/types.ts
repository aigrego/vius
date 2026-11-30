export type UniverseSpec =
  | { type: 'all_a' }
  | { type: 'watchlist' }
  | { type: 'custom'; codes: string[] }
  | { type: 'plate'; plateCode: string };

export interface UniverseInterval {
  stockCode: string;
  from: string;
  to: string | null;
}

export interface StatusInterval extends UniverseInterval {
  status: string;
}

export interface UniverseSnapshot {
  spec: UniverseSpec;
  ownerId: string;
  codes: string[];
  from: string;
  to: string;
  static: boolean;
  listedDates: Record<string, string | null>;
  intervals: UniverseInterval[];
  inactiveIntervals: UniverseInterval[];
  riskIntervals: StatusInterval[];
  warnings: string[];
}

export interface ResearchBar {
  stockCode: string;
  date: string;
  open: number | null;
  close: number | null;
  prevClose: number | null;
  high: number | null;
  low: number | null;
  volume: number | null;
  amount: number | null;
  turnover: number | null;
  source: string;
  revision: number;
  isFinal: boolean;
  adjustmentFactor: number;
  adjustedOpen: number | null;
  adjustedClose: number | null;
  adjustedHigh: number | null;
  adjustedLow: number | null;
}

export interface ResearchValuation {
  stockCode: string;
  date: string;
  peTtm: number | null;
  peDynamic: number | null;
  pb: number | null;
}

export interface ResearchFinancialFact {
  metric: string;
  statement: string;
  value: number;
  unit: string;
  scope: string;
}

export interface ResearchFinancialReport {
  id: string;
  stockCode: string;
  reportPeriod: string;
  announcedAt: string;
  revision: number;
  source: string;
  facts: ResearchFinancialFact[];
}

export interface ResearchCorporateAction {
  id: string;
  stockCode: string;
  exDate: string;
  actionType: string;
  announcedAt: string | null;
  source: string;
  payload: unknown;
}

export interface InputTableManifest {
  rows: number;
  sha256: string;
  firstDate?: string | null;
  lastDate?: string | null;
  maxRevision?: number | null;
  maxIngestedAt?: string | null;
}

export interface ResearchInputManifest {
  version: 1;
  watermark: string;
  tables: Record<string, InputTableManifest>;
}

export interface ResearchDataset {
  universe: UniverseSnapshot;
  from: string;
  to: string;
  loadFrom: string;
  tradingDays: string[];
  bars: ResearchBar[];
  valuations: ResearchValuation[];
  reports: ResearchFinancialReport[];
  corporateActions: ResearchCorporateAction[];
  manifest: ResearchInputManifest;
  warnings: string[];
}

export type FactorField =
  | 'open' | 'high' | 'low' | 'close' | 'volume' | 'amount' | 'turnover'
  | 'pe_ttm' | 'pe_dynamic' | 'pb' | 'roe';

export type FactorNode =
  | { kind: 'const'; value: number }
  | { kind: 'field'; field: FactorField }
  | { kind: 'factor'; key: string; version: number }
  | { kind: 'call'; op: string; args: FactorNode[]; window?: number; bins?: number };

export interface FactorResult {
  value: number | null;
  reason: string | null;
}

export type FactorMatrix = Map<string, Map<string, FactorResult>>;

export const dateOnly = (value: Date | string): string => typeof value === 'string' ? value.slice(0, 10) : value.toISOString().slice(0, 10);
export const closeCutoff = (date: string): Date => new Date(`${date}T07:00:00.000Z`);
