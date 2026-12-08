#!/usr/bin/env bash
# Functional test only. Starts a disposable loopback PostgreSQL instance per tier.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
: "${PGBIN:?Set PGBIN to the bin directory for local PostgreSQL 17+}"
: "${BOS_TEST_PG_DRIVER:?Set BOS_TEST_PG_DRIVER to an absolute path to the local pg module}"
if [[ $# -eq 0 ]]; then set -- 35 50 100; fi
failed=0
for tier in "$@"; do
  case "$tier" in 35|50|100) ;; *) printf 'Unsupported tier: %s\n' "$tier" >&2; exit 2 ;; esac
  (
    work=$(mktemp -d "${TMPDIR:-/tmp}/bos-b23-pg.XXXXXXXX") || exit 1
    export BOS_SYNTHETIC_DB_PASSWORD
    BOS_SYNTHETIC_DB_PASSWORD=$(openssl rand -hex 32) || exit 1
    (umask 077; printf '%s\n' "$BOS_SYNTHETIC_DB_PASSWORD" > "$work/password")
    port=$(node -e "const s=require('node:net').createServer(); s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")
    opts=()
    if [[ -n "${PGSHARE:-}" ]]; then opts=(-L "$PGSHARE"); fi
    trap 'if [[ -f "$work/data/postmaster.pid" ]]; then "$PGBIN/pg_ctl" -D "$work/data" -m fast -w stop >/dev/null 2>&1; fi; rm -rf -- "$work"' EXIT
    "$PGBIN/initdb" -D "$work/data" "${opts[@]}" --auth-local=reject --auth-host=scram-sha-256 --pwfile="$work/password" --no-locale --username=postgres > "$work/init.log" 2>&1 || { cat "$work/init.log"; exit 1; }
    rm -- "$work/password"
    "$PGBIN/pg_ctl" -D "$work/data" -l "$work/server.log" -o "-c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c max_connections=125 -p $port" -w start || { cat "$work/server.log"; exit 1; }
    node "$root/tests/b23-local-postgres-runner.mjs" "$port" "$BOS_TEST_PG_DRIVER" "$tier"
  ) || failed=1
done
exit "$failed"
