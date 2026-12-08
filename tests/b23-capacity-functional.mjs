import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { workflowFixture, id, photo } from './manager-workflow-fixture.mjs';

// Functional concurrency through the real request handler and migrations.
// Promises overlap at the handler, but embedded PGlite serializes database work.
// This uses no external network and is NOT hosted throughput/capacity evidence.
const tiers = process.argv.length === 2 ? [35, 50, 100] : process.argv.slice(2).map(Number);
assert.ok(tiers.every(n => [35, 50, 100].includes(n)), 'Supported synthetic tiers: 35, 50, 100');

const pass = () => ({ status: 'pass' });
const answers = (length, description) => Array.from({ length }, (_, i) =>
  i === 0 ? { status: 'deficient', description, ...photo } : pass());
const pause = description => ({ status: 'deficient', description });

async function phase(label, tasks) {
  const started = performance.now();
  const results = await Promise.allSettled(tasks.map(fn => Promise.resolve().then(fn)));
  const errors = results.flatMap((result, i) => result.status === 'rejected'
    ? [new Error(`${label} fixture #${i + 1}: ${result.reason}`, { cause: result.reason })] : []);
  if (errors.length) throw new AggregateError(errors, `${label}: ${errors.length}/${tasks.length} failed`);
  return { values: results.map(r => r.value), ms: Math.round(performance.now() - started) };
}

async function sharedNetworkLogin(x, u) {
  // Both plants share one simulated egress address, a stricter fixture than
  // assigning each worker a distinct address. Only valid synthetic PINs are used.
  const response = await x.handler(new Request('https://synthetic.invalid/b23', {
    method: 'POST',
    headers: { Origin: 'https://adbrwns8-eng.github.io', 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.25' },
    body: JSON.stringify({ action: 'login', data: { pin: u.pin } }),
  }));
  const body = await response.json();
  assert.equal(response.status, 200, `valid login for synthetic employee ${u.index} at ${u.facility}: ${body.error ?? 'unknown error'}`);
  assert.equal(typeof body.token, 'string');
  return body.token;
}

async function runTier(n) {
  const x = await workflowFixture();
  try {
    const users = Array.from({ length: n }, (_, index) => {
      const site = index % 2;
      return { index, site, facility: site ? 'Borland' : 'JK Farms', uid: id(1000 + index), pin: String(800000 + index), requestID: id(2000 + index) };
    });
    await x.db.exec('reset role');
    for (const u of users) {
      await x.db.query(`insert into public.employees
        (id,pin,first_name,last_name,active,is_manager,role,access_level,organization_id)
        values ($1,$2,'Synthetic','Worker',true,false,'Employee','employee',$3)`, [u.uid,u.pin,id(100)]);
      await x.db.query('insert into b23_workflow.members values ($1,$2)', [u.uid,id(10+u.site)]);
    }
    // Add a local plant asset and one independent rotation reviewer at each site.
    await x.db.query('insert into b23_workflow.assets values ($1,$2,$3,$4,$5)', [id(24),id(11),'plant','PLANT-B','Synthetic Borland conveyor']);
    for (const site of [0, 1]) {
      const reviewerID = id(900 + site);
      await x.db.query(`insert into public.employees
        (id,pin,first_name,last_name,active,is_manager,role,access_level,organization_id)
        values ($1,$2,'Synthetic','Reviewer',true,true,'Rotation Manager','manager',$3)`, [reviewerID,String(900000+site),id(100)]);
      await x.db.query('insert into b23_workflow.members values($1,$2)',[reviewerID,id(10+site)]);
    }
    await x.db.exec('set role service_role');

    const login = await phase('shared-network legitimate login', users.map(u => () => sharedNetworkLogin(x, u)));
    assert.equal(new Set(login.values).size, n, 'each employee has a separate token');
    users.forEach((u, i) => { u.token = login.values[i]; });
    const description = 'Damaged guard needs repair';
    const managers = await Promise.all(['111111', '555555'].map(pin => x.login(pin)));
    const reviewers = await Promise.all(['900000', '900001'].map(pin => x.login(pin)));
    const employeeAssets = await phase('employee asset scope', users.map(u => async () => {
      const body = await x.call('assets', {}, u.token);
      const assets = Array.isArray(body) ? body : body.assets;
      assert.deepEqual(assets.map(a => a.id).sort(), (u.site ? [id(22), id(24)] : [id(20), id(21)]).sort());
    }));
    assert.equal(employeeAssets.values.length, n);

    for (const u of users) {
      const plant = u.index % 4 >= 2;
      u.payload = { asset_id: id(plant ? (u.site ? 24 : 21) : (u.site ? 22 : 20)), request_id: u.requestID, answers: answers(plant ? 1 : 16, description) };
    }
    const validationUsers = [users[0], users[1]];
    const validation = await phase('incomplete evidence rejected with no partial inspection', validationUsers.map(u => async () => {
      const bad = { ...u.payload, answers: u.payload.answers.map((a, i) => i === 1 ? pause('Damaged second guard with photo missing') : a) };
      await assert.rejects(x.call('submit', bad, u.token), { status: 400 }, 'missing second photo should reject submission');
      assert.equal((await x.call('home', {}, u.token)).inspections.length, 0, 'partially valid submission may not persist');
    }));
    assert.equal(validation.values.length, 2);

    const initial = await phase('photo-backed submissions with parallel duplicate retry', users.flatMap(u => [
      () => x.call('submit', u.payload, u.token),
      () => x.call('submit', u.payload, u.token),
    ]));
    const inspections = [];
    for (let i = 0; i < n; i++) {
      const [received, retry] = initial.values.slice(i * 2, i * 2 + 2);
      assert.ok(received.inspection_id);
      assert.equal(received.inspection_id, retry.inspection_id, 'overlapping retry returns original inspection');
      assert.equal(received.findings.length, 1);
      assert.deepEqual(received.findings, retry.findings, 'overlapping retry keeps the same finding');
      inspections.push(received);
    }
    assert.equal(new Set(inspections.map(r => r.inspection_id)).size, n, 'each worker created exactly one distinct inspection');

    const history = await phase('saved photo and worker dashboard after session recovery', users.map((u, i) => async () => {
      const result = inspections[i];
      const session = u.index < 2 ? await sharedNetworkLogin(x, u) : u.token;
      if (u.index < 2) {
        // Simulate a lost response by resending the committed payload from a fresh session.
        const replay = await x.call('submit', u.payload, session);
        assert.equal(replay.inspection_id, result.inspection_id);
      }
      await x.call('acknowledge', { inspection_id: result.inspection_id }, session);
      const home = await x.call('home', {}, session);
      assert.deepEqual(home.inspections.map(r => r.id), [result.inspection_id], 'other employees\' inspection rows must not appear');
      const detail = await x.call('get', { id: result.findings[0].id }, session);
      const before = detail.evidence.filter(e => e.kind === 'before');
      assert.equal(before.length, 1, 'retries may not duplicate context evidence');
      assert.equal(before[0].data_base64.replace(/\s/g,''), photo.data_base64, 'original photo bytes survive reload');
      assert.ok(detail.employee_acknowledged_at, 'employee acknowledgement survives reload');
    }));

    const dashboards = await Promise.all(managers.map(t => x.call('home', {}, t)));
    for (const site of [0, 1]) {
      const expected = inspections.filter((_, i) => users[i].site === site);
      assert.deepEqual(dashboards[site].inspections.map(r => r.id).sort(), expected.map(r => r.inspection_id).sort(), 'manager dashboard must contain just their assigned facility');
      assert.equal(dashboards[site].action_required, expected.length + (site === 0 ? 1 : 0), 'manager count includes only their scope and historical fixture');
    }

    await phase('independent manager repair and verification at both facilities', [0, 1].map(site => async () => {
      const manager = managers[site], reviewer = reviewers[site];
      const fid = inspections[site].findings[0].id;
      let finding = await x.call('get', { id: fid }, manager);
      const move = (action, token, data = {}) => x.call(action, { id: fid, revision: finding.revision, ...data }, token);
      const dates = { starts_at: new Date(Date.now()+60000).toISOString(), due_at: new Date(Date.now()+3600000).toISOString() };
      finding = await move('ack', manager);
      finding = await move('assign', manager, { assignee_id: id(900+site), ...dates });
      finding = await move('plan', reviewer, { plan: 'Replace guard', controls: 'Isolate equipment', ...dates });
      finding = await move('evidence', reviewer, { ...photo, kind: 'after', taken_by: 'Synthetic reviewer' });
      finding = await move('complete', reviewer, { completion: 'Guard replaced' });
      finding = await move('verify', manager, { decision: 'approved', body: 'Independent review confirmed repair' });
      assert.equal(finding.state, 'closed');
      assert.deepEqual(finding.evidence.map(e => e.kind).sort(), ['after', 'before']);
      assert.ok(finding.history.some(e => e.event === 'verify'));
    }));

    console.log(JSON.stringify({ tier:n, jk:Math.ceil(n/2), borland:Math.floor(n/2), unique_inspections:n,
      shared_network_logins:n, inspection_requests:2*n, recovered_sessions:2, missing_photo_recoveries:2,
      login_batch_ms:login.ms, submit_batch_ms:initial.ms, reload_batch_ms:history.ms,
      result:'PASS', scope:'embedded PGlite functional checks; not hosted throughput' }));
  } finally {
    await x.db.close();
  }
}

for (const n of tiers) {
  try { await runTier(n); }
  catch (error) {
    process.exitCode = 1;
    console.error(`FAIL synthetic tier ${n}`, error);
  }
}
