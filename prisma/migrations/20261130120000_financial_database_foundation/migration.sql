-- AlterTable + Backfill
ALTER TABLE "lhb_seat" ADD COLUMN "stock_code" VARCHAR(20);
ALTER TABLE "lhb_stock" ADD COLUMN "stock_code" VARCHAR(20);

UPDATE "lhb_stock" SET "stock_code" = UPPER("market") || "code";

UPDATE "lhb_seat" s SET "stock_code" = b."stock_code"
FROM "lhb_stock" b
WHERE s."code" = b."code" AND s."date" = b."date" AND s."trade_id" = b."trade_id";

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "lhb_stock" WHERE "stock_code" IS NULL)
    OR EXISTS (SELECT 1 FROM "lhb_seat" WHERE "stock_code" IS NULL) THEN
    RAISE EXCEPTION '龙虎榜 fullCode 回填不完整，请先检查裸码/席位关联';
  END IF;
END $$;

INSERT INTO "stock_dict" ("code", "market", "name", "type", "is_active", "created_at", "updated_at")
SELECT DISTINCT "stock_code", UPPER("market"), "name", 'stock', true, NOW(), NOW()
FROM "lhb_stock"
ON CONFLICT ("code") DO NOTHING;

ALTER TABLE "lhb_stock" ALTER COLUMN "stock_code" SET NOT NULL;
ALTER TABLE "lhb_seat" ALTER COLUMN "stock_code" SET NOT NULL;

-- CreateTable
CREATE TABLE "trading_calendar" (
    "exchange" VARCHAR(10) NOT NULL,
    "date" DATE NOT NULL,
    "is_open" BOOLEAN NOT NULL,
    "phases_json" JSONB,
    "source" VARCHAR(40) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMPTZ(0) NOT NULL,

    CONSTRAINT "trading_calendar_pkey" PRIMARY KEY ("exchange","date")
);

-- CreateTable
CREATE TABLE "instrument_status_history" (
    "id" TEXT NOT NULL,
    "stock_code" VARCHAR(20) NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "source" VARCHAR(40) NOT NULL,
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "instrument_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "instrument_identifier" (
    "id" TEXT NOT NULL,
    "stock_code" VARCHAR(20) NOT NULL,
    "source" VARCHAR(40) NOT NULL,
    "market" VARCHAR(10) NOT NULL,
    "external_code" VARCHAR(40) NOT NULL,
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "instrument_identifier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "corporate_action" (
    "id" TEXT NOT NULL,
    "stock_code" VARCHAR(20) NOT NULL,
    "external_id" VARCHAR(100) NOT NULL,
    "ex_date" DATE NOT NULL,
    "action_type" VARCHAR(30) NOT NULL,
    "payload" JSONB NOT NULL,
    "announced_at" TIMESTAMPTZ(0),
    "source" VARCHAR(40) NOT NULL,
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "corporate_action_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ingestion_run" (
    "id" TEXT NOT NULL,
    "cron_run_id" INTEGER,
    "source" VARCHAR(40) NOT NULL,
    "dataset" VARCHAR(60) NOT NULL,
    "parameters" JSONB,
    "cursor_before" JSONB,
    "cursor_after" JSONB,
    "request_count" INTEGER NOT NULL DEFAULT 0,
    "rows_read" INTEGER NOT NULL DEFAULT 0,
    "rows_written" INTEGER NOT NULL DEFAULT 0,
    "rows_rejected" INTEGER NOT NULL DEFAULT 0,
    "status" VARCHAR(10) NOT NULL,
    "message" TEXT,
    "started_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(0),

    CONSTRAINT "ingestion_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ingestion_cursor" (
    "source" VARCHAR(40) NOT NULL,
    "dataset" VARCHAR(60) NOT NULL,
    "partition_key" VARCHAR(60) NOT NULL DEFAULT '*',
    "cursor" JSONB NOT NULL,
    "updated_at" TIMESTAMPTZ(0) NOT NULL,

    CONSTRAINT "ingestion_cursor_pkey" PRIMARY KEY ("source","dataset","partition_key")
);

-- CreateTable
CREATE TABLE "raw_payload" (
    "id" TEXT NOT NULL,
    "run_id" TEXT,
    "source" VARCHAR(40) NOT NULL,
    "dataset" VARCHAR(60) NOT NULL,
    "external_id" VARCHAR(100),
    "payload_hash" VARCHAR(64) NOT NULL,
    "payload" JSONB,
    "storage_uri" VARCHAR(500),
    "schema_version" VARCHAR(20) NOT NULL,
    "source_published_at" TIMESTAMPTZ(0),
    "ingested_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "raw_payload_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_quality_issue" (
    "id" TEXT NOT NULL,
    "run_id" TEXT,
    "rule_key" VARCHAR(60) NOT NULL,
    "entity_type" VARCHAR(30) NOT NULL,
    "entity_key" VARCHAR(100) NOT NULL,
    "trade_date" DATE,
    "severity" VARCHAR(10) NOT NULL,
    "detail" JSONB NOT NULL,
    "status" VARCHAR(15) NOT NULL DEFAULT 'open',
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ(0),

    CONSTRAINT "data_quality_issue_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "daily_bar" (
    "id" BIGSERIAL NOT NULL,
    "stock_code" VARCHAR(20) NOT NULL,
    "date" DATE NOT NULL,
    "open" DOUBLE PRECISION,
    "close" DOUBLE PRECISION,
    "prev_close" DOUBLE PRECISION,
    "high" DOUBLE PRECISION,
    "low" DOUBLE PRECISION,
    "change_pct" DOUBLE PRECISION,
    "volume_shares" BIGINT,
    "amount_cny" DECIMAL(24,4),
    "turnover" DOUBLE PRECISION,
    "source" VARCHAR(40) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "is_final" BOOLEAN NOT NULL DEFAULT false,
    "ingested_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "daily_bar_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adjustment_factor" (
    "stock_code" VARCHAR(20) NOT NULL,
    "date" DATE NOT NULL,
    "factor" DECIMAL(24,10) NOT NULL,
    "source" VARCHAR(40) NOT NULL,
    "updated_at" TIMESTAMPTZ(0) NOT NULL,

    CONSTRAINT "adjustment_factor_pkey" PRIMARY KEY ("stock_code","date")
);

-- CreateTable
CREATE TABLE "quote_snapshot" (
    "id" BIGSERIAL NOT NULL,
    "stock_code" VARCHAR(20) NOT NULL,
    "quote_time" TIMESTAMPTZ(0) NOT NULL,
    "source" VARCHAR(40) NOT NULL,
    "last" DOUBLE PRECISION,
    "open" DOUBLE PRECISION,
    "high" DOUBLE PRECISION,
    "low" DOUBLE PRECISION,
    "prev_close" DOUBLE PRECISION,
    "volume_shares" BIGINT,
    "amount_cny" DECIMAL(24,4),
    "orderbook_json" JSONB,
    "ingested_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quote_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bar_1m" (
    "id" BIGSERIAL NOT NULL,
    "stock_code" VARCHAR(20) NOT NULL,
    "bar_time" TIMESTAMPTZ(0) NOT NULL,
    "open" DOUBLE PRECISION NOT NULL,
    "high" DOUBLE PRECISION NOT NULL,
    "low" DOUBLE PRECISION NOT NULL,
    "close" DOUBLE PRECISION NOT NULL,
    "volume_shares" BIGINT NOT NULL DEFAULT 0,
    "amount_cny" DECIMAL(24,4) NOT NULL DEFAULT 0,
    "source" VARCHAR(40) NOT NULL,
    "is_final" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ(0) NOT NULL,

    CONSTRAINT "bar_1m_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "valuation_daily" (
    "stock_code" VARCHAR(20) NOT NULL,
    "date" DATE NOT NULL,
    "pe_ttm" DOUBLE PRECISION,
    "pe_dynamic" DOUBLE PRECISION,
    "pb" DOUBLE PRECISION,
    "total_shares" DECIMAL(24,4),
    "float_shares" DECIMAL(24,4),
    "total_market_cap" DECIMAL(24,4),
    "float_market_cap" DECIMAL(24,4),
    "source" VARCHAR(40) NOT NULL,
    "ingested_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "valuation_daily_pkey" PRIMARY KEY ("stock_code","date")
);

-- CreateTable
CREATE TABLE "fund_flow" (
    "id" BIGSERIAL NOT NULL,
    "stock_code" VARCHAR(20) NOT NULL,
    "period" VARCHAR(10) NOT NULL,
    "flow_time" TIMESTAMPTZ(0) NOT NULL,
    "main_net" DECIMAL(24,4),
    "super_large_net" DECIMAL(24,4),
    "large_net" DECIMAL(24,4),
    "medium_net" DECIMAL(24,4),
    "small_net" DECIMAL(24,4),
    "source" VARCHAR(40) NOT NULL,
    "ingested_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fund_flow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sector_flow" (
    "plate_code" VARCHAR(40) NOT NULL,
    "period" VARCHAR(10) NOT NULL,
    "flow_time" TIMESTAMPTZ(0) NOT NULL,
    "change_pct" DOUBLE PRECISION,
    "amount" DECIMAL(24,4),
    "main_net" DECIMAL(24,4),
    "source" VARCHAR(40) NOT NULL,
    "ingested_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sector_flow_pkey" PRIMARY KEY ("plate_code","period","flow_time")
);

-- CreateTable
CREATE TABLE "limit_pool_event" (
    "id" BIGSERIAL NOT NULL,
    "stock_code" VARCHAR(20) NOT NULL,
    "event_time" TIMESTAMPTZ(0) NOT NULL,
    "event_type" VARCHAR(20) NOT NULL,
    "limit_price" DOUBLE PRECISION,
    "first_seal_at" TIMESTAMPTZ(0),
    "last_seal_at" TIMESTAMPTZ(0),
    "open_count" INTEGER,
    "streak_days" INTEGER,
    "reason" VARCHAR(255),
    "payload" JSONB,
    "source" VARCHAR(40) NOT NULL,
    "ingested_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "limit_pool_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "limit_pool_daily" (
    "stock_code" VARCHAR(20) NOT NULL,
    "date" DATE NOT NULL,
    "kind" VARCHAR(20) NOT NULL,
    "limit_price" DOUBLE PRECISION,
    "first_seal_at" TIMESTAMPTZ(0),
    "last_seal_at" TIMESTAMPTZ(0),
    "open_count" INTEGER,
    "streak_days" INTEGER,
    "reason" VARCHAR(255),
    "source" VARCHAR(40) NOT NULL,
    "ingested_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "limit_pool_daily_pkey" PRIMARY KEY ("stock_code","date","kind")
);

-- CreateTable
CREATE TABLE "seat_dict" (
    "code" VARCHAR(64) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "is_hot_money" BOOLEAN NOT NULL DEFAULT false,
    "tags" JSONB,
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(0) NOT NULL,

    CONSTRAINT "seat_dict_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "seat_alias" (
    "id" TEXT NOT NULL,
    "seat_code" VARCHAR(64) NOT NULL,
    "alias" VARCHAR(150) NOT NULL,
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seat_alias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lhb_player_daily" (
    "seat_code" VARCHAR(64) NOT NULL,
    "date" DATE NOT NULL,
    "appearances" INTEGER NOT NULL DEFAULT 0,
    "buy_amt" DECIMAL(24,4) NOT NULL DEFAULT 0,
    "sell_amt" DECIMAL(24,4) NOT NULL DEFAULT 0,
    "net_amt" DECIMAL(24,4) NOT NULL DEFAULT 0,
    "win_rate" DOUBLE PRECISION,
    "window_days" INTEGER NOT NULL DEFAULT 20,
    "formula_version" VARCHAR(20) NOT NULL DEFAULT 'v1',

    CONSTRAINT "lhb_player_daily_pkey" PRIMARY KEY ("seat_code","date","window_days")
);

-- CreateTable
CREATE TABLE "market_emotion_daily" (
    "date" DATE NOT NULL,
    "advancing" INTEGER NOT NULL DEFAULT 0,
    "declining" INTEGER NOT NULL DEFAULT 0,
    "unchanged" INTEGER NOT NULL DEFAULT 0,
    "limit_up" INTEGER NOT NULL DEFAULT 0,
    "limit_down" INTEGER NOT NULL DEFAULT 0,
    "broken_limit" INTEGER NOT NULL DEFAULT 0,
    "max_streak" INTEGER NOT NULL DEFAULT 0,
    "total_amount" DECIMAL(26,4),
    "median_change_pct" DOUBLE PRECISION,
    "score" DOUBLE PRECISION,
    "formula_version" VARCHAR(20) NOT NULL DEFAULT 'v1',
    "input_watermark" VARCHAR(100) NOT NULL,
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "market_emotion_daily_pkey" PRIMARY KEY ("date")
);

-- CreateTable
CREATE TABLE "financial_report" (
    "id" TEXT NOT NULL,
    "stock_code" VARCHAR(20) NOT NULL,
    "report_period" DATE NOT NULL,
    "announced_at" TIMESTAMPTZ(0) NOT NULL,
    "report_type" VARCHAR(30) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "source" VARCHAR(40) NOT NULL,
    "currency" VARCHAR(10) NOT NULL DEFAULT 'CNY',
    "raw_hash" VARCHAR(64),
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "financial_report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_fact" (
    "id" BIGSERIAL NOT NULL,
    "report_id" TEXT NOT NULL,
    "statement" VARCHAR(20) NOT NULL,
    "metric" VARCHAR(80) NOT NULL,
    "value" DECIMAL(30,6) NOT NULL,
    "unit" VARCHAR(20) NOT NULL DEFAULT 'CNY',
    "scope" VARCHAR(30) NOT NULL DEFAULT 'consolidated',

    CONSTRAINT "financial_fact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announcement" (
    "id" SERIAL NOT NULL,
    "source" VARCHAR(40) NOT NULL,
    "external_id" VARCHAR(100) NOT NULL,
    "title" VARCHAR(500) NOT NULL,
    "url" VARCHAR(500) NOT NULL,
    "content" TEXT,
    "payload_hash" VARCHAR(64) NOT NULL,
    "published_at" TIMESTAMPTZ(0) NOT NULL,
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "announcement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announcement_stock" (
    "id" SERIAL NOT NULL,
    "announcement_id" INTEGER NOT NULL,
    "stock_code" VARCHAR(20) NOT NULL,

    CONSTRAINT "announcement_stock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "search_result" (
    "id" BIGSERIAL NOT NULL,
    "provider" VARCHAR(40) NOT NULL,
    "query" VARCHAR(500) NOT NULL,
    "result_hash" VARCHAR(64) NOT NULL,
    "url" VARCHAR(1000) NOT NULL,
    "title" VARCHAR(500),
    "snippet" TEXT,
    "rank" INTEGER,
    "searched_at" TIMESTAMPTZ(0) NOT NULL,

    CONSTRAINT "search_result_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_query_log" (
    "id" TEXT NOT NULL,
    "provider" VARCHAR(40) NOT NULL,
    "query" TEXT NOT NULL,
    "normalized_params" JSONB,
    "response" JSONB,
    "quota_used" INTEGER,
    "latency_ms" INTEGER,
    "status" VARCHAR(15) NOT NULL,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_query_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "strategy_candidate" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "stock_code" VARCHAR(20) NOT NULL,
    "strategy_key" VARCHAR(60) NOT NULL,
    "strategy_version" VARCHAR(20) NOT NULL,
    "score" DOUBLE PRECISION,
    "detail" JSONB,
    "generated_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "strategy_candidate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plate_stock_history" (
    "id" BIGSERIAL NOT NULL,
    "plate_code" VARCHAR(40) NOT NULL,
    "stock_code" VARCHAR(20) NOT NULL,
    "valid_from" DATE NOT NULL,
    "valid_to" DATE,
    "source" VARCHAR(40) NOT NULL,

    CONSTRAINT "plate_stock_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "trading_calendar_date_is_open_idx" ON "trading_calendar"("date", "is_open");

-- CreateIndex
CREATE INDEX "instrument_status_history_stock_code_valid_to_idx" ON "instrument_status_history"("stock_code", "valid_to");

-- CreateIndex
CREATE UNIQUE INDEX "instrument_status_history_stock_code_valid_from_status_key" ON "instrument_status_history"("stock_code", "valid_from", "status");

-- CreateIndex
CREATE INDEX "instrument_identifier_stock_code_idx" ON "instrument_identifier"("stock_code");

-- CreateIndex
CREATE UNIQUE INDEX "instrument_identifier_source_market_external_code_key" ON "instrument_identifier"("source", "market", "external_code");

-- CreateIndex
CREATE INDEX "corporate_action_stock_code_ex_date_idx" ON "corporate_action"("stock_code", "ex_date");

-- CreateIndex
CREATE UNIQUE INDEX "corporate_action_source_external_id_key" ON "corporate_action"("source", "external_id");

-- CreateIndex
CREATE INDEX "ingestion_run_source_dataset_started_at_idx" ON "ingestion_run"("source", "dataset", "started_at");

-- CreateIndex
CREATE INDEX "raw_payload_dataset_external_id_idx" ON "raw_payload"("dataset", "external_id");

-- CreateIndex
CREATE UNIQUE INDEX "raw_payload_source_dataset_payload_hash_key" ON "raw_payload"("source", "dataset", "payload_hash");

-- CreateIndex
CREATE INDEX "data_quality_issue_rule_key_status_created_at_idx" ON "data_quality_issue"("rule_key", "status", "created_at");

-- CreateIndex
CREATE INDEX "data_quality_issue_entity_type_entity_key_trade_date_idx" ON "data_quality_issue"("entity_type", "entity_key", "trade_date");

-- CreateIndex
CREATE INDEX "daily_bar_date_is_final_idx" ON "daily_bar"("date", "is_final");

-- CreateIndex
CREATE UNIQUE INDEX "daily_bar_stock_code_date_key" ON "daily_bar"("stock_code", "date");

-- CreateIndex
CREATE INDEX "adjustment_factor_date_idx" ON "adjustment_factor"("date");

-- CreateIndex
CREATE INDEX "quote_snapshot_quote_time_idx" ON "quote_snapshot"("quote_time");

-- CreateIndex
CREATE INDEX "quote_snapshot_stock_code_quote_time_idx" ON "quote_snapshot"("stock_code", "quote_time");

-- CreateIndex
CREATE UNIQUE INDEX "quote_snapshot_stock_code_quote_time_source_key" ON "quote_snapshot"("stock_code", "quote_time", "source");

-- CreateIndex
CREATE INDEX "bar_1m_bar_time_is_final_idx" ON "bar_1m"("bar_time", "is_final");

-- CreateIndex
CREATE UNIQUE INDEX "bar_1m_stock_code_bar_time_key" ON "bar_1m"("stock_code", "bar_time");

-- CreateIndex
CREATE INDEX "valuation_daily_date_idx" ON "valuation_daily"("date");

-- CreateIndex
CREATE INDEX "fund_flow_flow_time_period_idx" ON "fund_flow"("flow_time", "period");

-- CreateIndex
CREATE UNIQUE INDEX "fund_flow_stock_code_period_flow_time_key" ON "fund_flow"("stock_code", "period", "flow_time");

-- CreateIndex
CREATE INDEX "sector_flow_flow_time_idx" ON "sector_flow"("flow_time");

-- CreateIndex
CREATE INDEX "limit_pool_event_event_time_event_type_idx" ON "limit_pool_event"("event_time", "event_type");

-- CreateIndex
CREATE UNIQUE INDEX "limit_pool_event_stock_code_event_time_event_type_key" ON "limit_pool_event"("stock_code", "event_time", "event_type");

-- CreateIndex
CREATE INDEX "limit_pool_daily_date_kind_idx" ON "limit_pool_daily"("date", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "seat_alias_alias_key" ON "seat_alias"("alias");

-- CreateIndex
CREATE INDEX "seat_alias_seat_code_idx" ON "seat_alias"("seat_code");

-- CreateIndex
CREATE INDEX "lhb_player_daily_date_idx" ON "lhb_player_daily"("date");

-- CreateIndex
CREATE INDEX "market_emotion_daily_created_at_idx" ON "market_emotion_daily"("created_at");

-- CreateIndex
CREATE INDEX "financial_report_stock_code_announced_at_idx" ON "financial_report"("stock_code", "announced_at");

-- CreateIndex
CREATE UNIQUE INDEX "financial_report_stock_code_report_period_report_type_revis_key" ON "financial_report"("stock_code", "report_period", "report_type", "revision", "source");

-- CreateIndex
CREATE INDEX "financial_fact_metric_statement_idx" ON "financial_fact"("metric", "statement");

-- CreateIndex
CREATE UNIQUE INDEX "financial_fact_report_id_statement_metric_scope_key" ON "financial_fact"("report_id", "statement", "metric", "scope");

-- CreateIndex
CREATE INDEX "announcement_published_at_idx" ON "announcement"("published_at");

-- CreateIndex
CREATE UNIQUE INDEX "announcement_source_external_id_key" ON "announcement"("source", "external_id");

-- CreateIndex
CREATE INDEX "announcement_stock_stock_code_idx" ON "announcement_stock"("stock_code");

-- CreateIndex
CREATE UNIQUE INDEX "announcement_stock_announcement_id_stock_code_key" ON "announcement_stock"("announcement_id", "stock_code");

-- CreateIndex
CREATE INDEX "search_result_query_searched_at_idx" ON "search_result"("query", "searched_at");

-- CreateIndex
CREATE UNIQUE INDEX "search_result_provider_result_hash_key" ON "search_result"("provider", "result_hash");

-- CreateIndex
CREATE INDEX "ai_query_log_provider_created_at_idx" ON "ai_query_log"("provider", "created_at");

-- CreateIndex
CREATE INDEX "strategy_candidate_user_id_strategy_key_generated_at_idx" ON "strategy_candidate"("user_id", "strategy_key", "generated_at");

-- CreateIndex
CREATE INDEX "strategy_candidate_stock_code_generated_at_idx" ON "strategy_candidate"("stock_code", "generated_at");

-- CreateIndex
CREATE INDEX "plate_stock_history_stock_code_valid_to_idx" ON "plate_stock_history"("stock_code", "valid_to");

-- CreateIndex
CREATE UNIQUE INDEX "plate_stock_history_plate_code_stock_code_valid_from_key" ON "plate_stock_history"("plate_code", "stock_code", "valid_from");

-- CreateIndex
CREATE UNIQUE INDEX "lhb_seat_stock_code_date_trade_id_direction_rank_key" ON "lhb_seat"("stock_code", "date", "trade_id", "direction", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "lhb_stock_stock_code_date_trade_id_key" ON "lhb_stock"("stock_code", "date", "trade_id");

-- AddForeignKey
ALTER TABLE "lhb_stock" ADD CONSTRAINT "lhb_stock_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lhb_seat" ADD CONSTRAINT "lhb_seat_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "instrument_status_history" ADD CONSTRAINT "instrument_status_history_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "instrument_identifier" ADD CONSTRAINT "instrument_identifier_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "corporate_action" ADD CONSTRAINT "corporate_action_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ingestion_run" ADD CONSTRAINT "ingestion_run_cron_run_id_fkey" FOREIGN KEY ("cron_run_id") REFERENCES "cron_run"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_payload" ADD CONSTRAINT "raw_payload_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "ingestion_run"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "data_quality_issue" ADD CONSTRAINT "data_quality_issue_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "ingestion_run"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "daily_bar" ADD CONSTRAINT "daily_bar_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "adjustment_factor" ADD CONSTRAINT "adjustment_factor_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quote_snapshot" ADD CONSTRAINT "quote_snapshot_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bar_1m" ADD CONSTRAINT "bar_1m_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "valuation_daily" ADD CONSTRAINT "valuation_daily_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fund_flow" ADD CONSTRAINT "fund_flow_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sector_flow" ADD CONSTRAINT "sector_flow_plate_code_fkey" FOREIGN KEY ("plate_code") REFERENCES "plate"("code") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "limit_pool_event" ADD CONSTRAINT "limit_pool_event_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "limit_pool_daily" ADD CONSTRAINT "limit_pool_daily_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seat_alias" ADD CONSTRAINT "seat_alias_seat_code_fkey" FOREIGN KEY ("seat_code") REFERENCES "seat_dict"("code") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lhb_player_daily" ADD CONSTRAINT "lhb_player_daily_seat_code_fkey" FOREIGN KEY ("seat_code") REFERENCES "seat_dict"("code") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_report" ADD CONSTRAINT "financial_report_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "financial_fact" ADD CONSTRAINT "financial_fact_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "financial_report"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_stock" ADD CONSTRAINT "announcement_stock_announcement_id_fkey" FOREIGN KEY ("announcement_id") REFERENCES "announcement"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_stock" ADD CONSTRAINT "announcement_stock_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "strategy_candidate" ADD CONSTRAINT "strategy_candidate_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "strategy_candidate" ADD CONSTRAINT "strategy_candidate_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plate_stock_history" ADD CONSTRAINT "plate_stock_history_plate_code_fkey" FOREIGN KEY ("plate_code") REFERENCES "plate"("code") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plate_stock_history" ADD CONSTRAINT "plate_stock_history_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
