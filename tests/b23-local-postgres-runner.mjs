import assert from 'node:assert/strict';
import { createRequire, registerHooks } from 'node:module';
import { resolve } from 'node:path';

const [portArg, pgDriver, tierArg] = process.argv.slice(2);
const tier = Number(tierArg);
const port = Number(portArg);
assert.ok(port > 1024 && port < 65536 && [35,50,100].includes(tier) && process.env.BOS_SYNTHETIC_DB_PASSWORD, 'Expected an isolated loopback port, local driver path, 35|50|100 and temporary password');
const require = createRequire(import.meta.url);
const { Client, Pool } = require(resolve(pgDriver));
process.argv = [process.argv[0], 'tests/b23-capacity-functional.mjs', String(tier)];

class LocalPostgres {
  static #opened = false;
  #role = 'admin';
  #pending = 0;
  #peakPending = 0;
  #checkedOut = 0;
  #peakCheckedOut = 0;
  #successfulConnections = new Set();
  constructor() {
    assert.equal(LocalPostgres.#opened, false, 'Use a fresh local cluster for each tier');
    LocalPostgres.#opened = true;
    const config = { host: '127.0.0.1', user: 'postgres', database: 'postgres', port, password: process.env.BOS_SYNTHETIC_DB_PASSWORD };
    this.admin = new Client(config);
    this.ready = this.admin.connect();
    this.pool = new Pool({ ...config, options:'-c role=service_role', max:tier });
    this.pool.on('connect', client => this.#successfulConnections.add(client.processID));
    this.pool.on('acquire', () => { this.#checkedOut++; this.#peakCheckedOut=Math.max(this.#peakCheckedOut,this.#checkedOut); });
    this.pool.on('release', () => { this.#checkedOut--; });
  }
  async exec(sql) {
    await this.ready;
    if (/^\s*reset role\s*;?\s*$/i.test(sql)) { this.#role='admin'; return; }
    if (/^\s*set role service_role\s*;?\s*$/i.test(sql)) { this.#role='service'; return; }
    const roleSuffix = /(?:^|;)\s*set role service_role\s*;?\s*$/i;
    if (roleSuffix.test(sql)) {
      await this.admin.query(sql.replace(roleSuffix,';'));
      this.#role='service';
      return;
    }
    return this.query(sql);
  }
  async query(sql, args) {
    await this.ready;
    if (this.#role==='admin') return this.admin.query(sql,args);
    this.#pending++;
    this.#peakPending=Math.max(this.#peakPending,this.#pending);
    try { return await this.pool.query(sql,args); } finally { this.#pending--; }
  }
  async close() {
    console.log(JSON.stringify({tier, distinct_postgres_backend_sessions:this.#successfulConnections.size, peak_checked_out_postgres_connections:this.#peakCheckedOut, peak_simultaneous_driver_queries:this.#peakPending, scope:'local PostgreSQL over isolated loopback; not hosted capacity'}));
    await Promise.allSettled([this.pool.end(),this.admin.end()]);
    assert.equal(this.#peakCheckedOut,tier,'Exercise a full pool of concurrent independent PostgreSQL sessions');
  }
}

globalThis.BosLocalPostgres = LocalPostgres;
registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (url.endsWith('/tests/fixture.mjs')) {
      let source = result.source.toString();
      source = source.replace("import {PGlite} from '@electric-sql/pglite';", "const PGlite = globalThis.BosLocalPostgres;");
      source = source.replace(/create function extensions\.digest\(text,text\)[^\n]+\ncreate function extensions\.gen_random_bytes\(integer\)[^\n]+\n/, 'create extension pgcrypto with schema extensions;\n');
      return { ...result, source };
    }
    if (url.endsWith('/tests/b23-capacity-functional.mjs')) {
      return { ...result, source:result.source.toString().replace('embedded PGlite functional checks; not hosted throughput','native PostgreSQL functional checks; not hosted throughput') };
    }
    return result;
  },
});
await import('./b23-capacity-functional.mjs');
