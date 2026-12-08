import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {workflowFixture,id,photo} from './manager-workflow-fixture.mjs';

const gateSQL=await readFile(new URL('./sql/b23-reporting-rollout-gate.sql',import.meta.url),'utf8');
const app=await workflowFixture();
const {db,call,login}=app;
const admin=async(sql,params=[])=>{await db.exec('reset role');try{return await db.query(sql,params);}finally{await db.exec('set role service_role');}};
const denied=(name,data,token)=>assert.rejects(call(name,data,token),e=>e.status===403);
try {
 const jk=await login('111111'),rotation=await login('222222'),reviewer=await login('333333');
 const reporter=await login('444444'),borland=await login('555555'),outsider=await login('666666');
 const request={asset_id:id(20),request_id:id(93000),answers:Array.from({length:16},(_,n)=>n?{status:'pass'}:{status:'deficient',description:'Exposed energized conductors',reported_level:'red',...photo})};
 const original=await call('submit',request,reporter), findingID=original.findings[0].id;
 const alert=(await call('red_alerts',{},jk)).alerts.find(a=>a.finding_id===findingID);
 assert.ok(alert);
 await admin('update b23_workflow.assets set mine_id=$1,code=$2,description=$3 where id=$4',[id(11),'TRUCK-B REASSIGNED','Borland private description',id(20)]);
 assert.equal((await call('assets',{},reporter)).some(a=>a.id===id(20)),false);
 assert.equal((await call('assets',{},borland)).some(a=>a.id===id(20)),true);
 // First import after the move must trust explicit reporting-time ownership, not current asset membership.
 const jkHome=await call('home',{},jk);
 assert.ok(jkHome.findings.some(f=>f.id===findingID),'JK history must survive asset move');
 assert.ok(jkHome.findings.some(f=>f.id===id(30)),'Explicit legacy JK finding remains with JK');
 assert.ok(!JSON.stringify(jkHome).includes('TRUCK-B REASSIGNED'),'Historical list cannot read new asset label');
 const borlandHome=await call('home',{},borland);
 assert.ok(!borlandHome.findings.some(f=>[findingID,id(30)].includes(f.id)));
 assert.ok(!borlandHome.inspections.some(i=>i.id===original.inspection_id));
 assert.equal((await call('receipt',{request_id:request.request_id},reporter)).receipt.inspection_id,original.inspection_id);
 assert.equal((await call('submit',request,reporter)).inspection_id,original.inspection_id);
 assert.equal((await call('receipt',{request_id:request.request_id},jk)).receipt,null);
 await call('acknowledge',{inspection_id:original.inspection_id},reporter);
 await denied('get',{id:findingID},borland);
 await denied('get',{id:findingID},outsider);
 await denied('get',{id:id(30)},borland);
 let f=await call('get',{id:findingID},jk);
 assert.equal(f.asset.mine_id,id(10));
 assert.equal(f.asset.code,'TRUCK-A');
 assert.ok(!JSON.stringify(f).includes('Borland private description'));
 assert.ok(f.evidence.some(p=>p.data_base64.replace(/\s/g,'')===photo.data_base64));
 assert.ok(f.history.some(e=>e.event==='employee_acknowledged'));
 assert.ok((await call('red_alerts',{},jk)).alerts.some(a=>a.id===alert.id));
 assert.ok(!(await call('red_alerts',{},borland)).alerts.some(a=>a.finding_id===findingID));
 const newRequest={...request,request_id:id(93009)};
 await denied('submit',newRequest,reporter);
 const newInspection=await call('submit',newRequest,borland);
 const newFinding=newInspection.findings[0].id;
 assert.equal((await call('get',{id:newFinding},borland)).asset.mine_id,id(11));
 assert.ok((await call('red_alerts',{},borland)).alerts.some(a=>a.finding_id===newFinding));
 assert.ok(!(await call('red_alerts',{},jk)).alerts.some(a=>a.finding_id===newFinding));
 await denied('get',{id:newFinding},jk);
 await call('red_alert_ack',{id:alert.id},jk);
 f=await call('ack',{id:findingID,revision:f.revision},jk);
 const dates={starts_at:'2030-01-01T09:00:00Z',due_at:'2030-01-02T09:00:00Z'};
 await denied('assign',{id:findingID,revision:f.revision,assignee_id:id(5),...dates},jk);
 f=await call('assign',{id:findingID,revision:f.revision,assignee_id:id(2),...dates},jk);
 f=await call('plan',{id:findingID,revision:f.revision,plan:'Replace conductor cover',controls:'Stop use',...dates},rotation);
 f=await call('evidence',{id:findingID,revision:f.revision,...photo,kind:'after',taken_by:'Synthetic mechanic'},rotation);
 f=await call('complete',{id:findingID,revision:f.revision,completion:'Cover installed'},rotation);
 f=await call('verify',{id:findingID,revision:f.revision,decision:'approved',body:'Independent visual check'},reviewer);
 assert.equal(f.state,'closed');
 assert.ok(f.evidence.some(e=>e.kind==='after'));
 // Unknown historical facility is quarantined, not inferred from where its asset is today.
 await admin('insert into public.findings values($1,$2,$3,null,null,$4,$5,$6,$7)',[id(93010),id(100),id(20),'Unknown reporting facility','open','high','red']);
 for(const manager of [jk,borland]){
  const h=await call('home',{},manager);
  assert.ok(!h.findings.some(x=>x.id===id(93010)));
  assert.equal(h.action_required,null);
  assert.ok(h.legacy_reconciliation_required>0);
  await denied('get',{id:id(93010)},manager);
 }
 assert.deepEqual((await admin('select mine_id,status from public.findings where id=$1',[id(93010)])).rows,[{mine_id:null,status:'open'}]);
 assert.equal((await admin('select count(*)::int as n from b23_workflow.findings where source_id=$1',[id(93010)])).rows[0].n,0);
 await assert.rejects(admin('update b23_workflow.findings set reporting_mine_id=$1 where id=$2',[id(11),findingID]),/Reporting ownership is immutable/);
 assert.equal((await admin(gateSQL)).rows[0].ownership_cutover_gate_passed,true,'No unscoped prior B23 records in a clean installation');
 await assert.rejects(admin('insert into b23_workflow.inspections(reporter_id,asset_id,request_id,answers) values($1,$2,$3,$4::jsonb)',[id(4),id(20),id(93999),'[]']),/New records require a reporting ownership snapshot/);
 console.log('Reporting-time ownership: moved asset preserves JK history, receipt, evidence, RED, routing and closure; new inspection routes to Borland; missing legacy provenance quarantined.');
} finally {await db.close();}

const preUpgrade=await workflowFixture({reportingOwnership:false});
try {
 const staff=await preUpgrade.login('444444'), manager=await preUpgrade.login('111111');
 const data={asset_id:id(20),request_id:id(93100),answers:Array.from({length:16},(_,n)=>n?{status:'pass'}:{status:'deficient',description:'Exposed energized conductors',reported_level:'red',...photo})};
 const old=await preUpgrade.call('submit',data,staff), oldFinding=old.findings[0].id;
 // Original legacy row has explicit preserved mine AND organization. Existing native triage has only mine.
 assert.ok((await preUpgrade.call('home',{},manager)).findings.some(f=>f.id===id(30)));
 assert.ok((await preUpgrade.call('red_alerts',{},manager)).alerts.some(a=>a.finding_id===oldFinding));
 await preUpgrade.db.exec('reset role');
 await preUpgrade.db.query('update b23_workflow.assets set mine_id=$1 where id=$2',[id(11),id(20)]);
 await preUpgrade.db.exec(await readFile(new URL('../supabase/migrations/b23_z_reporting_ownership.sql',import.meta.url),'utf8'));
 const preserved=(await preUpgrade.db.query('select reporting_mine_id,reporting_organization_id from b23_workflow.findings where id=$1',[oldFinding])).rows;
 assert.deepEqual(preserved,[{reporting_mine_id:null,reporting_organization_id:null}]);
 assert.equal((await preUpgrade.db.query('select count(*)::int as n from b23_workflow.evidence where finding_id=$1',[oldFinding])).rows[0].n,1);
 assert.deepEqual((await preUpgrade.db.query(gateSQL)).rows,[{
  unscoped_native_inspections:1,unscoped_native_findings:1,unscoped_imported_findings:0,
  unscoped_open_red_findings:1,unscoped_pending_open_red_alerts:2,ownership_cutover_gate_passed:false
 }],'Unresolved native history and RED alerts block cutover without disclosure to a tenant');
 await preUpgrade.db.exec('set role service_role');
 assert.equal((await preUpgrade.call('get',{id:id(30)},manager)).asset.mine_id,id(10));
 assert.ok(!(await preUpgrade.call('home',{},manager)).findings.some(f=>f.id===oldFinding));
 assert.ok(!(await preUpgrade.call('red_alerts',{},manager)).alerts.some(a=>a.finding_id===oldFinding));
 assert.equal((await preUpgrade.call('receipt',{request_id:data.request_id},staff)).receipt,null);
 console.log('Upgrade quarantine: legacy explicit mine/org backfilled without current asset inference; unproven native data/photos retained without receipt, history, or RED disclosure.');
} finally {await preUpgrade.db.close();}
