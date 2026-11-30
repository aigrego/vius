-- CreateTable
CREATE TABLE "factor_definition" (
    "id" TEXT NOT NULL,
    "user_id" TEXT,
    "owner_key" VARCHAR(64) NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "version" INTEGER NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "category" VARCHAR(40) NOT NULL,
    "description" TEXT,
    "expression" JSONB NOT NULL,
    "dependencies" JSONB NOT NULL,
    "daily_universe" JSONB,
    "status" VARCHAR(15) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(0) NOT NULL,

    CONSTRAINT "factor_definition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "factor_run" (
    "id" TEXT NOT NULL,
    "factor_version_id" TEXT NOT NULL,
    "user_id" TEXT,
    "trigger" VARCHAR(15) NOT NULL,
    "universe" JSONB NOT NULL,
    "universe_snapshot" JSONB NOT NULL,
    "from_date" DATE NOT NULL,
    "to_date" DATE NOT NULL,
    "input_manifest" JSONB,
    "input_watermark" VARCHAR(64),
    "status" VARCHAR(20) NOT NULL DEFAULT 'queued',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "row_count" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "duration_ms" INTEGER,
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(0),
    "finished_at" TIMESTAMPTZ(0),

    CONSTRAINT "factor_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "factor_value" (
    "id" BIGSERIAL NOT NULL,
    "factor_version_id" TEXT NOT NULL,
    "stock_code" VARCHAR(20) NOT NULL,
    "date" DATE NOT NULL,
    "value" DOUBLE PRECISION,
    "null_reason" VARCHAR(120),
    "input_watermark" VARCHAR(64) NOT NULL,
    "calculated_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "factor_value_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "factor_analysis_run" (
    "id" TEXT NOT NULL,
    "factor_run_id" TEXT NOT NULL,
    "factor_version_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "parameters" JSONB NOT NULL,
    "input_watermark" VARCHAR(64) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'queued',
    "summary" JSONB,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(0),
    "finished_at" TIMESTAMPTZ(0),

    CONSTRAINT "factor_analysis_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "factor_analysis_point" (
    "id" BIGSERIAL NOT NULL,
    "analysis_run_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "forward_date" DATE NOT NULL,
    "ic" DOUBLE PRECISION,
    "rank_ic" DOUBLE PRECISION,
    "group_returns" JSONB NOT NULL,
    "group_turnovers" JSONB NOT NULL,
    "sample_size" INTEGER NOT NULL,

    CONSTRAINT "factor_analysis_point_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "strategy_definition" (
    "id" TEXT NOT NULL,
    "user_id" TEXT,
    "owner_key" VARCHAR(64) NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "version" INTEGER NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" TEXT,
    "config" JSONB NOT NULL,
    "status" VARCHAR(15) NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(0) NOT NULL,

    CONSTRAINT "strategy_definition_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backtest_run" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "strategy_version_id" TEXT NOT NULL,
    "strategy_snapshot" JSONB NOT NULL,
    "universe_snapshot" JSONB NOT NULL,
    "from_date" DATE NOT NULL,
    "to_date" DATE NOT NULL,
    "benchmark_code" VARCHAR(20),
    "initial_capital" DECIMAL(30,6) NOT NULL,
    "cost_config" JSONB NOT NULL,
    "input_manifest" JSONB,
    "input_watermark" VARCHAR(64),
    "factor_watermarks" JSONB,
    "engine_version" VARCHAR(30) NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'queued',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "quality_warnings" JSONB,
    "error" TEXT,
    "cancel_requested_at" TIMESTAMPTZ(0),
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ(0),
    "finished_at" TIMESTAMPTZ(0),

    CONSTRAINT "backtest_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backtest_order" (
    "id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "stock_code" VARCHAR(20) NOT NULL,
    "signal_date" DATE NOT NULL,
    "execution_date" DATE NOT NULL,
    "side" VARCHAR(4) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "status" VARCHAR(15) NOT NULL DEFAULT 'queued',
    "reason" VARCHAR(80) NOT NULL,
    "rejection_reason" VARCHAR(200),
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "executed_at" TIMESTAMPTZ(0),

    CONSTRAINT "backtest_order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backtest_trade" (
    "id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "order_id" TEXT,
    "stock_code" VARCHAR(20) NOT NULL,
    "signal_date" DATE NOT NULL,
    "trade_date" DATE NOT NULL,
    "traded_at" TIMESTAMPTZ(0) NOT NULL,
    "side" VARCHAR(4) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "raw_open_price" DECIMAL(24,6) NOT NULL,
    "executed_price" DECIMAL(24,6) NOT NULL,
    "gross_amount" DECIMAL(30,6) NOT NULL,
    "commission" DECIMAL(30,6) NOT NULL,
    "stamp_duty" DECIMAL(30,6) NOT NULL DEFAULT 0,
    "total_fee" DECIMAL(30,6) NOT NULL,
    "reason" VARCHAR(80) NOT NULL,
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "backtest_trade_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backtest_position" (
    "id" TEXT NOT NULL,
    "run_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "stock_code" VARCHAR(20) NOT NULL,
    "sequence" INTEGER NOT NULL,
    "status" VARCHAR(10) NOT NULL DEFAULT 'open',
    "opened_at" DATE NOT NULL,
    "closed_at" DATE,
    "quantity" INTEGER NOT NULL,
    "cost_cny" DECIMAL(30,6) NOT NULL,
    "realized_pnl" DECIMAL(30,6) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(0) NOT NULL,

    CONSTRAINT "backtest_position_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backtest_holding_daily" (
    "id" BIGSERIAL NOT NULL,
    "run_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "stock_code" VARCHAR(20) NOT NULL,
    "date" DATE NOT NULL,
    "quantity" INTEGER NOT NULL,
    "average_cost" DECIMAL(24,6) NOT NULL,
    "close_price" DECIMAL(24,6) NOT NULL,
    "market_value" DECIMAL(30,6) NOT NULL,
    "unrealized_pnl" DECIMAL(30,6) NOT NULL,

    CONSTRAINT "backtest_holding_daily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backtest_daily_metric" (
    "id" BIGSERIAL NOT NULL,
    "run_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "cash" DECIMAL(30,6) NOT NULL,
    "market_value" DECIMAL(30,6) NOT NULL,
    "equity" DECIMAL(30,6) NOT NULL,
    "realized_pnl" DECIMAL(30,6) NOT NULL,
    "unrealized_pnl" DECIMAL(30,6) NOT NULL,
    "exposure" DOUBLE PRECISION NOT NULL,
    "drawdown" DOUBLE PRECISION NOT NULL,
    "benchmark_value" DECIMAL(30,6),

    CONSTRAINT "backtest_daily_metric_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "backtest_summary" (
    "run_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "final_equity" DECIMAL(30,6) NOT NULL,
    "total_return" DOUBLE PRECISION,
    "annualized_return" DOUBLE PRECISION,
    "max_drawdown" DOUBLE PRECISION,
    "volatility" DOUBLE PRECISION,
    "sharpe" DOUBLE PRECISION,
    "win_rate" DOUBLE PRECISION,
    "profit_loss_ratio" DOUBLE PRECISION,
    "trade_count" INTEGER NOT NULL DEFAULT 0,
    "turnover" DOUBLE PRECISION,
    "benchmark_return" DOUBLE PRECISION,
    "excess_return" DOUBLE PRECISION,
    "metrics" JSONB,
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "backtest_summary_pkey" PRIMARY KEY ("run_id")
);

-- CreateTable
CREATE TABLE "backtest_log" (
    "id" BIGSERIAL NOT NULL,
    "run_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "trade_date" DATE,
    "level" VARCHAR(10) NOT NULL,
    "event" VARCHAR(80) NOT NULL,
    "message" TEXT NOT NULL,
    "detail" JSONB,
    "created_at" TIMESTAMPTZ(0) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "backtest_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "factor_definition_user_id_status_key_idx" ON "factor_definition"("user_id", "status", "key");

-- CreateIndex
CREATE UNIQUE INDEX "factor_definition_owner_key_key_version_key" ON "factor_definition"("owner_key", "key", "version");

-- CreateIndex
CREATE INDEX "factor_run_user_id_created_at_idx" ON "factor_run"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "factor_run_factor_version_id_input_watermark_idx" ON "factor_run"("factor_version_id", "input_watermark");

-- CreateIndex
CREATE INDEX "factor_run_status_created_at_idx" ON "factor_run"("status", "created_at");

-- CreateIndex
CREATE INDEX "factor_value_factor_version_id_input_watermark_date_idx" ON "factor_value"("factor_version_id", "input_watermark", "date");

-- CreateIndex
CREATE INDEX "factor_value_stock_code_date_idx" ON "factor_value"("stock_code", "date");

-- CreateIndex
CREATE UNIQUE INDEX "factor_value_factor_version_id_stock_code_date_input_waterm_key" ON "factor_value"("factor_version_id", "stock_code", "date", "input_watermark");

-- CreateIndex
CREATE INDEX "factor_analysis_run_user_id_created_at_idx" ON "factor_analysis_run"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "factor_analysis_point_analysis_run_id_date_key" ON "factor_analysis_point"("analysis_run_id", "date");

-- CreateIndex
CREATE INDEX "strategy_definition_user_id_status_key_idx" ON "strategy_definition"("user_id", "status", "key");

-- CreateIndex
CREATE UNIQUE INDEX "strategy_definition_owner_key_key_version_key" ON "strategy_definition"("owner_key", "key", "version");

-- CreateIndex
CREATE INDEX "backtest_run_user_id_created_at_idx" ON "backtest_run"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "backtest_run_status_created_at_idx" ON "backtest_run"("status", "created_at");

-- CreateIndex
CREATE INDEX "backtest_order_run_id_execution_date_status_idx" ON "backtest_order"("run_id", "execution_date", "status");

-- CreateIndex
CREATE INDEX "backtest_order_user_id_created_at_idx" ON "backtest_order"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "backtest_trade_order_id_key" ON "backtest_trade"("order_id");

-- CreateIndex
CREATE INDEX "backtest_trade_run_id_trade_date_idx" ON "backtest_trade"("run_id", "trade_date");

-- CreateIndex
CREATE INDEX "backtest_trade_user_id_created_at_idx" ON "backtest_trade"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "backtest_position_run_id_status_idx" ON "backtest_position"("run_id", "status");

-- CreateIndex
CREATE INDEX "backtest_position_user_id_created_at_idx" ON "backtest_position"("user_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "backtest_position_run_id_stock_code_sequence_key" ON "backtest_position"("run_id", "stock_code", "sequence");

-- CreateIndex
CREATE INDEX "backtest_holding_daily_user_id_date_idx" ON "backtest_holding_daily"("user_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "backtest_holding_daily_run_id_date_stock_code_key" ON "backtest_holding_daily"("run_id", "date", "stock_code");

-- CreateIndex
CREATE INDEX "backtest_daily_metric_user_id_date_idx" ON "backtest_daily_metric"("user_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "backtest_daily_metric_run_id_date_key" ON "backtest_daily_metric"("run_id", "date");

-- CreateIndex
CREATE INDEX "backtest_summary_user_id_created_at_idx" ON "backtest_summary"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "backtest_log_run_id_id_idx" ON "backtest_log"("run_id", "id");

-- CreateIndex
CREATE INDEX "backtest_log_user_id_created_at_idx" ON "backtest_log"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "factor_definition" ADD CONSTRAINT "factor_definition_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "factor_run" ADD CONSTRAINT "factor_run_factor_version_id_fkey" FOREIGN KEY ("factor_version_id") REFERENCES "factor_definition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "factor_run" ADD CONSTRAINT "factor_run_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "factor_value" ADD CONSTRAINT "factor_value_factor_version_id_fkey" FOREIGN KEY ("factor_version_id") REFERENCES "factor_definition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "factor_value" ADD CONSTRAINT "factor_value_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "factor_analysis_run" ADD CONSTRAINT "factor_analysis_run_factor_run_id_fkey" FOREIGN KEY ("factor_run_id") REFERENCES "factor_run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "factor_analysis_run" ADD CONSTRAINT "factor_analysis_run_factor_version_id_fkey" FOREIGN KEY ("factor_version_id") REFERENCES "factor_definition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "factor_analysis_run" ADD CONSTRAINT "factor_analysis_run_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "factor_analysis_point" ADD CONSTRAINT "factor_analysis_point_analysis_run_id_fkey" FOREIGN KEY ("analysis_run_id") REFERENCES "factor_analysis_run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "strategy_definition" ADD CONSTRAINT "strategy_definition_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_run" ADD CONSTRAINT "backtest_run_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_run" ADD CONSTRAINT "backtest_run_strategy_version_id_fkey" FOREIGN KEY ("strategy_version_id") REFERENCES "strategy_definition"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_order" ADD CONSTRAINT "backtest_order_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "backtest_run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_order" ADD CONSTRAINT "backtest_order_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_trade" ADD CONSTRAINT "backtest_trade_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "backtest_run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_trade" ADD CONSTRAINT "backtest_trade_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "backtest_order"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_trade" ADD CONSTRAINT "backtest_trade_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_position" ADD CONSTRAINT "backtest_position_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "backtest_run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_position" ADD CONSTRAINT "backtest_position_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_holding_daily" ADD CONSTRAINT "backtest_holding_daily_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "backtest_run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_holding_daily" ADD CONSTRAINT "backtest_holding_daily_stock_code_fkey" FOREIGN KEY ("stock_code") REFERENCES "stock_dict"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_daily_metric" ADD CONSTRAINT "backtest_daily_metric_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "backtest_run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_summary" ADD CONSTRAINT "backtest_summary_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "backtest_run"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "backtest_log" ADD CONSTRAINT "backtest_log_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "backtest_run"("id") ON DELETE CASCADE ON UPDATE CASCADE;
