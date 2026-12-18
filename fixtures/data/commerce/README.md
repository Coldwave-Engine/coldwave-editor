# Fictional commerce fixtures

These sources describe a small fictional shop for testing the native Data workspace. Names, addresses, `example.invalid` emails, payment references and activity are invented. Use fresh, disposable local containers; never load these files into a user or production database.

| Driver     | Seed source      | Expected contents                                                                                                                                 |
| ---------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL | `postgres.sql`   | `commerce` schema: 24 customers, 24 products, 120 orders, 360 order items, 120 payments, 48 inventory rows; `order_summary` view returns 120 rows |
| Redis      | `redis.json`     | 6 `commerce:` keys: string, hash, list, set, sorted set and stream                                                                                |
| Couchbase  | `couchbase.json` | 144 documents: 24 `product::0001`–`product::0024` and 120 `order::1001`–`order::1120`                                                             |
| ClickHouse | `clickhouse.sql` | `commerce.order_events`, 360 analytics events                                                                                                     |

The engines share product and order identifiers, but their records serve different inspection workflows. They are not replicas with identical totals. PostgreSQL includes foreign keys, composite keys, indexes, nullable fields, timestamps, decimals, JSON and Unicode. Redis demonstrates each supported value type. Couchbase preserves nested documents. ClickHouse demonstrates ordered analytical rows and aggregation.

## Disposable Podman setup

Use the launcher; it only touches containers it owns:

```sh
scripts/data-ide-fixtures.sh start        # coldwave-ledger-qa-<driver>-<YYYYMMDD>, label coldwave.task=data-ide-<YYYYMMDD>
scripts/data-ide-fixtures.sh seed         # apply each fixture once; run against fresh containers only
scripts/data-ide-fixtures.sh env          # print the OPENIDEA_TEST_* exports for cargo
scripts/data-ide-fixtures.sh check        # verify identity, state and seeded counts
scripts/data-ide-fixtures.sh stop         # remove only this task's containers
```

Containers are named `coldwave-ledger-qa-<driver>-<YYYYMMDD>` and carry the label
`coldwave.task=data-ide-<YYYYMMDD>`; the script refuses to touch a same-named container without
that label. Service ports are published on `127.0.0.1` only, allowing the tool to assign
available ports (nested Podman hosts that force host networking reuse the service port directly;
make sure it is free first). Set `CONTAINER_TOOL=docker` for a Docker host, `DATA_IDE_TAG` to
pin the date suffix, and pass driver names to operate on a subset. Images are pinned in
`.github/tool-versions.env`. PostgreSQL and ClickHouse accept the SQL sources on the container's
standard input, and each `redis.json` argument array is passed as separate Redis client
arguments; the launcher does all of this. Replaying list and stream additions is not
idempotent: recreate the fixture or delete only the six declared fixture keys first. Never use
`FLUSHDB` or `FLUSHALL` against a shared server.

With the exports from `env` in place, run the live suites:

```sh
eval "$(scripts/data-ide-fixtures.sh env)"
cargo test -p ide-db --test postgres -- --ignored --test-threads=1   # one server: keep the schema-owning tests serial
cargo test -p ide-db --lib -- real_redis --ignored
cargo test -p ide-db --test clickhouse -- --ignored   # loopback HTTP via the exported gate
cargo test -p ide-db --lib -- clickhouse_cloud_transport --ignored
```

The SQL files create tables and are intentionally not destructive reset scripts. To start
again, `stop` and `start`: that removes only the exact task-owned container and its data.

The qualification setup used PostgreSQL 16, Redis 7.4, ClickHouse 25.8 and Couchbase Community
8.0.1 on ARM64. Couchbase is opt-in (`scripts/data-ide-fixtures.sh start couchbase`), needs a
container host with at least 4 GiB free, and has not been exercised on every development
machine — record the host it actually ran on when qualifying. It uses the data, index and query
services, 512 MiB data quota and 256 MiB index quota; the `commerce` bucket uses the `couchstore`
backend, a 128 MiB bucket quota and no replicas. The document path is `commerce._default._default`;
browsing requires the primary index the seed step creates. The launcher's synthetic credentials
are fixture configuration, never a real secret.

`couchbase.json` records are imported with their explicit IDs into the local fixture's default
collection, then its primary index is created. Setup may write fixture data; the adapter's
browse, document and console qualification paths are read-only. `check` counts the documents
before treating the setup as ready.

## PostgreSQL examples

Inspect orders with their customer, line items and calculated total:

```sql
SELECT o.order_id, c.display_name AS customer, o.status,
       COUNT(*) AS line_count,
       SUM(i.quantity * i.unit_price) AS total
FROM commerce.orders AS o
JOIN commerce.customers AS c USING (customer_id)
JOIN commerce.order_items AS i USING (order_id)
GROUP BY o.order_id, c.display_name, o.status
ORDER BY o.order_id;
```

Compare product sales with stock without multiplying inventory rows by order lines:

```sql
WITH sales AS (
  SELECT product_id, SUM(quantity) AS units_sold
  FROM commerce.order_items
  GROUP BY product_id
), stock AS (
  SELECT product_id, SUM(available - reserved) AS units_available
  FROM commerce.inventory
  GROUP BY product_id
)
SELECT p.sku, p.name, p.attributes->>'color' AS color,
       COALESCE(s.units_sold, 0) AS units_sold, st.units_available
FROM commerce.products AS p
LEFT JOIN sales AS s USING (product_id)
JOIN stock AS st USING (product_id)
ORDER BY p.product_id;
```

Use `EXPLAIN` on these SELECT statements to inspect plans. Test manual transactions and rollback only in the disposable PostgreSQL fixture. Redis and Couchbase do not expose SQL mutation or transaction actions in this workspace.

## Focused Couchbase qualification

The ignored adapter test requires explicit loopback configuration and a pre-seeded collection; missing configuration fails instead of silently passing. Set the password through the environment or a local secret source, without writing it into this file:

```sh
export OPENIDEA_TEST_COUCHBASE="127.0.0.1:<published-query-port>"
export OPENIDEA_TEST_COUCHBASE_PATH='["commerce","_default","_default"]'
export OPENIDEA_TEST_COUCHBASE_COUNT=144
export OPENIDEA_TEST_COUCHBASE_USER="<fixture-user>"
# Set OPENIDEA_TEST_COUCHBASE_PASSWORD to the synthetic fixture password.
cargo test -p ide-db --lib couchbase::tests::real_couchbase_namespaces_documents_pages_query_guards_and_reconnect -- --ignored --exact
```

This checks namespace discovery, all keyset pages, document JSON, prefix selection, bounded SELECT pages, count, rejected mutations/external calls, cancellation before dispatch, missing documents and reconnect cursor isolation. Synthetic HTTP tests separately cover in-flight cancellation, response bounds, precision, credential redaction and authorization errors. Passing these checks does not establish TLS, remote/SSH transport or native UI qualification; record those separately.
