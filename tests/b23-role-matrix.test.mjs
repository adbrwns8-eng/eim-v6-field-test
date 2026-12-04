import assert from 'node:assert/strict';
import {workflowFixture, id, photo} from './manager-workflow-fixture.mjs';

// Documented job titles are not a grant of corrective-work authority. These
// fixtures verify the matrix at the real Build 23 Edge/RPC boundary only.
const roles = [
  ['Employee', false, 'employee', false, 10],
  ['New Miner', false, 'employee', false, 11],
  ['Lead', true, 'manager', false, 10],
  ['Shift Supervisor', true, 'manager', false, 11],
  ['Mechanic', true, 'manager', false, 10],
  ['Mechanic Manager', true, 'manager', false, 11],
  ['Inventory Manager', true, 'manager', false, 10],
  ['Safety Manager', true, 'manager', false, 11],
  ['HR Manager', true, 'manager', false, 10],
  ['Off-Site Manager', true, 'manager', false, 11],
  ['Owner', true, 'manager', false, 10],
  ['Plant Manager', true, 'manager', true, 11],
  ['Rotation Manager', true, 'manager', true, 10],
  ['On-Rotation Manager', true, 'manager', true, 11],
  ['Plant Manager', false, 'manager', false, 10],
  ['Rotation Manager', true, 'employee', false, 11],
  ['Plant Manager', true, 'manager', true, null],
];

const app = await workflowFixture();
try {
  const answers = Array.from({length:16}, (_, i) => i === 0
    ? {status:'deficient', description:'Guard is missing from moving drive', ...photo}
    : {status:'pass'});
  const originalEmployee = await app.login('444444');
  const borlandManager = await app.login('555555');
  const [jk, borland] = await Promise.all([
    app.call('submit', {asset_id:id(20), request_id:id(29001), answers}, originalEmployee),
    app.call('submit', {asset_id:id(22), request_id:id(29002), answers}, borlandManager),
  ]);
  const findings = {10:jk.findings[0].id, 11:borland.findings[0].id};
  assert.ok(findings[10] && findings[11]);

  for (const [idx, [title, flag, access, canManage, site]] of roles.entries()) {
    const employee = id(29100 + idx);
    const pin = String(791000 + idx);
    await app.db.exec('reset role');
    try {
      await app.db.query(
        "insert into public.employees(id,pin,first_name,last_name,active,is_manager,role,access_level,organization_id) values($1,$2,'Synthetic','Role',true,$3,$4,$5,$6)",
        [employee, pin, flag, title, access, id(100)]);
      if (site) await app.db.query('insert into b23_workflow.members values($1,$2)', [employee,id(site)]);
    } finally { await app.db.exec('set role service_role'); }

    const token = await app.login(pin);
    const [home, assets] = await Promise.all([app.call('home',{},token), app.call('assets',{},token)]);
    const label = `${title} (${flag}/${access}/${site ?? 'unassigned'})`;
    assert.equal(home.user.can_manage, canManage, label);
    assert.deepEqual(new Set(assets.map(a => a.id)),
      new Set(site === 10 ? [id(20),id(21)] : site === 11 ? [id(22)] : []), label);
    assert.deepEqual(new Set(home.findings.filter(f => Object.values(findings).includes(f.id)).map(f => f.id)),
      new Set(canManage && site ? [findings[site]] : []), label);
    assert.equal(home.assignees.length === 0, !canManage || !site, label);
    if (title === 'Owner') {
      await assert.rejects(app.call('submit',{asset_id:id(20),request_id:id(29777),answers},token),{status:403},'Owner is an updates-only role');
      await assert.rejects(app.call('acknowledge',{inspection_id:jk.inspection_id},token),{status:403},'Owner cannot mutate inspection acknowledgments');
    }
    for (const candidateSite of [10,11]) {
      if (canManage && site === candidateSite) {
        assert.equal((await app.call('get',{id:findings[candidateSite]},token)).id,findings[candidateSite],label);
      } else {
        await assert.rejects(app.call('get',{id:findings[candidateSite]},token), {status:403}, label);
        await assert.rejects(app.call('ack',{id:findings[candidateSite],revision:1},token), {status:403}, label);
      }
    }
  }
  console.log(`${roles.length} Build 23 role/membership scenarios passed (synthetic Edge/RPC; asset visibility, manager queue, assignment visibility, scoped finding read/ack). Not proof of separate role modules or hosted permissions.`);
} finally { await app.db.close(); }
