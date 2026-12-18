-- Fictional analytics data. Use only in a disposable test server.
CREATE DATABASE IF NOT EXISTS commerce;
CREATE TABLE commerce.order_events (
  event_id UInt64,
  order_id UInt64,
  event_time DateTime('UTC'),
  event_name LowCardinality(String),
  channel LowCardinality(String),
  amount Decimal(12, 2),
  attributes String
) ENGINE = MergeTree ORDER BY (event_time, order_id, event_id);
INSERT INTO commerce.order_events
SELECT number + 1, 1001 + intDiv(number, 3),
  toDateTime('2026-11-01 08:00:00', 'UTC') + number * 3600,
  ['created', 'paid', 'shipped'][1 + number % 3],
  ['web', 'mobile'][1 + number % 2],
  toDecimal64(25 + (number % 90) * 3.25, 2),
  '{"fixture":true,"campaign":"autumn-demo"}'
FROM numbers(360);
