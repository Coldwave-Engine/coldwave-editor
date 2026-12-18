#!/usr/bin/env bash
# Disposable fixture containers for the Data workspace live tests.
#
# Containers are named coldwave-ledger-qa-<driver>-<YYYYMMDD> and labelled
# coldwave.task=data-ide-<YYYYMMDD>; the script only touches containers whose
# exact name it owns and whose label matches. Service ports are published on
# 127.0.0.1 only with ephemeral host ports. Seeds are the fictional files in
# fixtures/data/commerce; never load them into a user or production database.
#
#   scripts/data-ide-fixtures.sh start [drivers...]   create containers (default: postgres redis clickhouse)
#   scripts/data-ide-fixtures.sh seed  [drivers...]   apply the matching seed once
#   scripts/data-ide-fixtures.sh env   [drivers...]   print the OPENIDEA_TEST_* exports for cargo
#   scripts/data-ide-fixtures.sh check [drivers...]   verify identity, state and seeded counts
#   scripts/data-ide-fixtures.sh stop  [drivers...]   remove only this task's containers
#
# The couchbase driver is opt-in and needs a Podman/Docker host with at least
# 4 GiB free; this is NOT exercised on every development machine — record on
# which host it actually ran when qualifying.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
tool="${CONTAINER_TOOL:-podman}"
tag="${DATA_IDE_TAG:-$(date +%Y%m%d)}"
label_key="coldwave.task"
label="data-ide-$tag"
seed_password="fixture-password"

image_for() {
  local pin
  pin="$(sed -n "s/^FIXTURE_$1=//p" "$root/.github/tool-versions.env")"
  [ -n "$pin" ] || { echo "FIXTURE_$1 is not pinned in .github/tool-versions.env" >&2; exit 1; }
  printf '%s' "$pin"
}

name_for() { printf 'coldwave-ledger-qa-%s-%s' "$1" "$tag"; }

default_port() {
  case "$1" in
    postgres) echo 5432 ;;
    redis) echo 6379 ;;
    clickhouse) echo 8123 ;;
    couchbase) echo 8093 ;;
    *) echo "unknown driver: $1" >&2; exit 1 ;;
  esac
}

# Host port serving the driver's service: the container port directly when the
# container runs in the host network (some nested Podman setups force it and
# break bridge networking), otherwise the ephemeral published port.
published_port() {
  local name="$1" port="$2" mode bound
  mode="$($tool inspect -f '{{.HostConfig.NetworkMode}}' "$name")"
  if [ "$mode" = host ]; then printf '%s' "$port"; return 0; fi
  bound="$($tool port "$name" "$port/tcp" | head -n 1)"
  [ -n "$bound" ] || return 1
  printf '%s' "${bound##*:}"
}

owned() {
  local name="$1" current
  if ! $tool inspect "$name" >/dev/null 2>&1; then
    echo "$name does not exist; run start first" >&2
    return 1
  fi
  current="$($tool inspect -f "{{ index .Config.Labels \"$label_key\" }}" "$name")"
  if [ "$current" != "$label" ]; then
    echo "$name exists without the $label_key=$label label; refusing to touch it" >&2
    return 1
  fi
  return 0
}

running_port() {
  local name="$1" port="$2" state bound
  owned "$name" || return 1
  state="$($tool inspect -f '{{ .State.Running }}' "$name")"
  [ "$state" = "true" ] || { echo "$name is not running; run start first" >&2; return 1; }
  bound="$(published_port "$name" "$port")" || { echo "$name publishes no host port for $port/tcp" >&2; return 1; }
  printf '%s' "$bound"
}

await_ready() {
  local name="$1" probe="$2" attempt
  for attempt in $(seq 1 60); do
    if $tool exec "$name" sh -c "$probe" >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  echo "$name did not become ready (probe: $probe)" >&2
  exit 1
}

drivers_default="postgres redis clickhouse"
drivers() {
  if [ "$#" -gt 1 ]; then shift; printf '%s' "$*"; else printf '%s' "$drivers_default"; fi
}

start_driver() {
  local driver="$1" name image port
  name="$(name_for "$driver")"
  if $tool inspect "$name" >/dev/null 2>&1; then
    owned "$name"
    echo "$name already exists"
    return
  fi
  case "$driver" in
    postgres)
      image="docker.io/library/postgres:$(image_for POSTGRES)"
      $tool run -d --name "$name" --label "$label_key=$label" \
        -e POSTGRES_PASSWORD="$seed_password" -e POSTGRES_USER=postgres \
        -p 127.0.0.1::5432 "$image" >/dev/null
      await_ready "$name" "pg_isready -U postgres"
      ;;
    redis)
      image="docker.io/library/redis:$(image_for REDIS)"
      $tool run -d --name "$name" --label "$label_key=$label" \
        -p 127.0.0.1::6379 "$image" >/dev/null
      await_ready "$name" "redis-cli ping"
      ;;
    clickhouse)
      image="docker.io/clickhouse/clickhouse-server:$(image_for CLICKHOUSE)"
      $tool run -d --name "$name" --label "$label_key=$label" \
        -p 127.0.0.1::8123 "$image" >/dev/null
      await_ready "$name" "clickhouse-client --query 'SELECT 1'"
      ;;
    couchbase)
      image="docker.io/couchbase/server:$(image_for COUCHBASE)"
      echo "couchbase needs a container host with >= 4 GiB free" >&2
      $tool run -d --name "$name" --label "$label_key=$label" \
        -p 127.0.0.1::8091 -p 127.0.0.1::8093 "$image" >/dev/null
      await_ready "$name" "curl -fsS -o /dev/null http://127.0.0.1:8091/pools"
      couchbase_setup "$name"
      couchbase_bucket "$name"
      await_ready "$name" "curl -fsS -u 'Administrator:$seed_password' -d 'statement=SELECT 1' http://127.0.0.1:8093/query/service"
      ;;
    *) echo "unknown driver: $driver" >&2; exit 1 ;;
  esac
  port="$(running_port "$name" "$(default_port "$driver")")"
  echo "started $name (reachable on 127.0.0.1:$port)"
}

couchbase_setup() {
  local name="$1"
  $tool exec "$name" couchbase-cli cluster-init \
    -c 127.0.0.1 \
    --cluster-username Administrator \
    --cluster-password "$seed_password" \
    --services data,index,query \
    --cluster-ramsize 512 \
    --cluster-index-ramsize 256 >/dev/null
}

couchbase_bucket() {
  local name="$1"
  $tool exec "$name" couchbase-cli bucket-create \
    -c 127.0.0.1 \
    -u Administrator \
    -p "$seed_password" \
    --bucket commerce \
    --bucket-type couchbase \
    --storage-backend couchstore \
    --bucket-ramsize 128 \
    --bucket-replica 0 \
    --wait >/dev/null
}

seed_driver() {
  local driver="$1" name
  name="$(name_for "$driver")"
  owned "$name"
  case "$driver" in
    postgres)
      $tool exec -i "$name" psql -v ON_ERROR_STOP=1 -U postgres -d postgres < "$root/fixtures/data/commerce/postgres.sql"
      ;;
    redis)
      node -e '
        const [name, file, tool] = process.argv.slice(1);
        const { execFileSync } = require("node:child_process");
        for (const args of JSON.parse(require("node:fs").readFileSync(file, "utf8")))
          execFileSync(tool, ["exec", name, "redis-cli", ...args], { stdio: "inherit" });
      ' "$name" "$root/fixtures/data/commerce/redis.json" "$tool"
      ;;
    clickhouse)
      $tool exec -i "$name" clickhouse-client --multiquery < "$root/fixtures/data/commerce/clickhouse.sql"
      ;;
    couchbase)
      local jsonl=/tmp/coldwave-couchbase-$tag.jsonl
      node -e '
        const [file, out] = process.argv.slice(1);
        const records = JSON.parse(require("node:fs").readFileSync(file, "utf8"));
        require("node:fs").writeFileSync(
          out,
          records.map((r) => JSON.stringify({ _cb_fixture_id: r.id, ...r.body })).join("\n") + "\n",
        );
      ' "$root/fixtures/data/commerce/couchbase.json" "$jsonl"
      $tool cp "$jsonl" "$name:/tmp/commerce.jsonl"
      $tool exec "$name" rm -rf /tmp/commerce-import
      $tool exec "$name" cbimport json -c couchbase://127.0.0.1 -u Administrator -p "$seed_password" \
        -b commerce --format lines -g '%_cb_fixture_id%' --ignore-fields _cb_fixture_id -d file:///tmp/commerce.jsonl >/dev/null
      $tool exec "$name" curl -fsS -u "Administrator:$seed_password" \
        -d 'statement=CREATE PRIMARY INDEX IF NOT EXISTS ON `commerce`.`_default`.`_default`' \
        http://127.0.0.1:8093/query/service >/dev/null
      rm -f "$jsonl"
      ;;
    *) echo "unknown driver: $driver" >&2; exit 1 ;;
  esac
  echo "seeded $name"
}

couchbase_count() {
  local name="$1"
  $tool exec "$name" curl -fsS -u "Administrator:$seed_password" \
    --data-urlencode 'statement=SELECT COUNT(*) AS count FROM `commerce`.`_default`.`_default`' \
    http://127.0.0.1:8093/query/service | node -e 'let d="";process.stdin.on("data",(c)=>d+=c).on("end",()=>{const r=JSON.parse(d);if(r.status!=="success")throw new Error(r.errors?.[0]?.message??"couchbase query failed");process.stdout.write(String(r.results[0].count));});'
}

env_driver() {
  local driver="$1" name port
  name="$(name_for "$driver")"
  case "$driver" in
    postgres)
      port="$(running_port "$name" 5432)"
      echo "export OPENIDEA_TEST_POSTGRES=127.0.0.1:$port:postgres:$seed_password"
      ;;
    redis)
      port="$(running_port "$name" 6379)"
      echo "export OPENIDEA_TEST_REDIS=127.0.0.1:$port"
      ;;
    clickhouse)
      port="$(running_port "$name" 8123)"
      echo "export OPENIDEA_TEST_CLICKHOUSE_HOST=127.0.0.1"
      echo "export OPENIDEA_TEST_CLICKHOUSE_PORT=$port"
      echo "export OPENIDEA_TEST_CLICKHOUSE_USER=default"
      echo "export OPENIDEA_TEST_CLICKHOUSE_PASSWORD="
      echo "export OPENIDEA_TEST_CLICKHOUSE_LOCAL_HTTP=1"
      ;;
    couchbase)
      port="$(running_port "$name" 8093)"
      echo "export OPENIDEA_TEST_COUCHBASE=127.0.0.1:$port"
      echo "export OPENIDEA_TEST_COUCHBASE_PATH='[\"commerce\",\"_default\",\"_default\"]'"
      echo "export OPENIDEA_TEST_COUCHBASE_COUNT=144"
      echo "export OPENIDEA_TEST_COUCHBASE_USER=Administrator"
      echo "export OPENIDEA_TEST_COUCHBASE_PASSWORD=$seed_password"
      ;;
    *) echo "unknown driver: $driver" >&2; exit 1 ;;
  esac
}

check_driver() {
  local driver="$1" name count
  name="$(name_for "$driver")"
  case "$driver" in
    postgres)
      running_port "$name" 5432 >/dev/null
      count="$($tool exec "$name" psql -tA -U postgres -d postgres -c 'SELECT count(*) FROM commerce.orders')"
      [ "$count" = "120" ] || { echo "$name: commerce.orders has $count rows, expected 120" >&2; exit 1; }
      ;;
    redis)
      running_port "$name" 6379 >/dev/null
      count="$($tool exec "$name" redis-cli --scan --pattern 'commerce:*' | wc -l | tr -d ' ')"
      [ "$count" = "6" ] || { echo "$name: $count commerce keys, expected 6" >&2; exit 1; }
      ;;
    clickhouse)
      running_port "$name" 8123 >/dev/null
      count="$($tool exec "$name" clickhouse-client --query 'SELECT count() FROM commerce.order_events')"
      [ "$count" = "360" ] || { echo "$name: commerce.order_events has $count rows, expected 360" >&2; exit 1; }
      ;;
    couchbase)
      running_port "$name" 8093 >/dev/null
      count="$(couchbase_count "$name")"
      [ "$count" = "144" ] || { echo "$name: commerce scope has $count documents, expected 144" >&2; exit 1; }
      ;;
    *) echo "unknown driver: $driver" >&2; exit 1 ;;
  esac
  echo "checked $name"
}

action="${1:-}"
driver_set="$(drivers "$@")"
case "$action" in
  start) for d in $driver_set; do start_driver "$d"; done ;;
  seed) for d in $driver_set; do seed_driver "$d"; done ;;
  env) for d in $driver_set; do env_driver "$d"; done ;;
  check) for d in $driver_set; do check_driver "$d"; done ;;
  stop)
    for d in $driver_set; do
      name="$(name_for "$d")"
      if $tool inspect "$name" >/dev/null 2>&1; then
        owned "$name"
        $tool rm -f "$name" >/dev/null
        echo "removed $name"
      else
        echo "$name was already absent"
      fi
    done
    ;;
  *) echo "usage: $(basename "$0") start|seed|env|check|stop [drivers...]" >&2; exit 2 ;;
esac
