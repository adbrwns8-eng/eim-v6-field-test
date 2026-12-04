# Build 23 verification

Run `npm ci` and `npm test` for the baseline, Build 23 real-migration/Edge fixture,
role-and-membership scenarios, and JK Farms/Borland 35/50/100 synthetic workload.
Run `npm run test:browser` where Playwright Chromium is available. The browser tests
intercept app network traffic and use the isolated database fixture.

The embedded workload overlaps requests at the app boundary, but PGlite uses one
database connection. The independent native database harness runs the same workflow
using separate pooled local connections and real pgcrypto. It is not a hosted capacity
test. With Node 24+, installed PostgreSQL 17+ binaries with pgcrypto, OpenSSL, and a
locally installed `pg` module, provide absolute paths and run:

```sh
PGBIN=/path/to/postgres/bin BOS_TEST_PG_DRIVER=/path/to/node_modules/pg \
  bash tests/run-b23-native-postgres.sh 35 50 100
```

For an extracted PostgreSQL installation, optionally set `PGSHARE` to its share path.
The launcher generates a random per-tier credential, binds to loopback only, starts
with an empty temporary database, and stops and removes it afterward. Never pass
hosted credentials. Batch elapsed times report local test behavior, not a service
guarantee. The role matrix covers the Build 23 corrective boundary, not every legacy
dashboard or the permissions of actual employee accounts.

Vercel serves the staging project with a connection allowlist for the staging
Supabase project only. Some older screens still expect the legacy service and
therefore are intentionally not usable as staging evidence. Do not treat a
Vercel Ready status as proof that the staging Edge function, SQL migrations,
employee scope, or real device workflows have been validated.

Owners cannot submit or acknowledge inspections through the Build 23 workflow.
This does not claim a separate owner updates dashboard or legacy-route parity.
