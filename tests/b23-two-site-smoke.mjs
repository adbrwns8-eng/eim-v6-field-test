import assert from 'node:assert/strict';
import {workflowFixture,id,photo} from './manager-workflow-fixture.mjs';
const x=await workflowFixture();
try {
 await x.db.exec('reset role');
 await x.db.query("insert into public.employees(id,pin,first_name,last_name,active,is_manager,role,access_level,organization_id) values($1,'777777','Site','B',true,false,'Employee','employee',$2)",[id(7),id(100)]);
 await x.db.query('insert into b23_workflow.members values($1,$2)',[id(7),id(11)]);
 await x.db.exec('set role service_role');
 const [a,b]=await Promise.all([x.login('444444'),x.login('777777')]);
 const answers=Array.from({length:16},(_,i)=>i===0?{status:'deficient',description:'Synthetic guard defect',...photo}:{status:'pass'});
 const [ra,rb]=await Promise.all([x.call('submit',{asset_id:id(20),request_id:id(301),answers},a),x.call('submit',{asset_id:id(22),request_id:id(302),answers},b)]);
 assert.notEqual(ra.inspection_id,rb.inspection_id);
 assert.equal(ra.findings.length,1);assert.equal(rb.findings.length,1);
 await assert.rejects(x.call('get',{id:rb.findings[0].id},a),e=>e.status===403);
 await assert.rejects(x.call('get',{id:ra.findings[0].id},b),e=>e.status===403);
 console.log('Two-site concurrent submission and cross-site isolation passed');
} finally {await x.db.close();}
