import assert from 'node:assert/strict';
import {workflowFixture,id,photo} from './manager-workflow-fixture.mjs';
const x=await workflowFixture();
try {
 await x.db.exec('reset role');
 const users=[];
 for(let i=0;i<10;i++){
  const uid=id(1000+i),pin=String(800000+i),site=i%2;
  await x.db.query("insert into public.employees(id,pin,first_name,last_name,active,is_manager,role,access_level,organization_id) values($1,$2,'Synthetic','Worker',true,false,'Employee','employee',$3)",[uid,pin,id(100)]);
  await x.db.query('insert into b23_workflow.members values($1,$2)',[uid,id(10+site)]);
  users.push({uid,pin,site});
 }
 await x.db.exec('set role service_role');
 const tokens=await Promise.all(users.map(u=>x.login(u.pin)));
 const answers=Array.from({length:16},(_,i)=>i===0?{status:'deficient',description:'Synthetic guard defect',...photo}:{status:'pass'});
 const submit=(u,i)=>x.call('submit',{asset_id:id(u.site?22:20),request_id:id(500+i),answers},tokens[i]);
 const results=await Promise.all(users.map(submit));
 assert.equal(new Set(results.map(r=>r.inspection_id)).size,10);
 for(const r of results)assert.equal(r.findings.length,1);
 const retries=await Promise.all(users.map(submit));
 for(let i=0;i<10;i++)assert.equal(retries[i].inspection_id,results[i].inspection_id);
 const managers=await Promise.all([x.login('111111'),x.login('555555')]);
 for(let i=0;i<10;i++){
  const u=users[i],r=results[i],fid=r.findings[0].id;
  assert.equal((await x.call('get',{id:fid},managers[u.site])).id,fid);
  await assert.rejects(x.call('get',{id:fid},managers[1-u.site]),e=>e.status===403);
  await assert.rejects(x.call('ack',{id:fid,revision:1},managers[1-u.site]),e=>e.status===403);
  await assert.rejects(x.call('acknowledge',{inspection_id:r.inspection_id},tokens[(i+1)%10]),e=>e.status===403);
  await x.call('acknowledge',{inspection_id:r.inspection_id},tokens[i]);
 }
 const homes=await Promise.all(managers.map(t=>x.call('home',{},t)));
 assert.equal(homes[0].action_required,6); // five new plus historical fixture
 assert.equal(homes[1].action_required,5);
 console.log('Ten synthetic sessions: submissions, retries, bidirectional manager isolation, employee acknowledgment and exact counters passed; shared embedded DB, not hosted load evidence');
} finally {await x.db.close();}
