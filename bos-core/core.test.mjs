import assert from 'node:assert/strict';
import test from 'node:test';
import { setup, ack, finding } from './fixtures.mjs';
const fails=(code,fn)=>assert.throws(fn,{code});
const fresh=()=>{
  const bos=setup({now:()=> '2026-12-12T17:00:00Z'});
  for(const role of ['employee','coworker','plant','safety','owner','mechanic'])bos.acknowledge('ridge-'+role,'quarry',ack);
  return bos;
};
const invoke=(b,role,module,action,data,site='quarry')=>b.invoke(role.startsWith('cedar')?role:'ridge-'+role,site,module,action,data);
test('first sign-in requires each checkpoint and initials; current version is enforced and completion is durable within the store',()=>{
  const b=setup();
  fails('SIGN_IN_REQUIRED',()=>b.enter('bad','quarry'));
  assert.equal(b.enter('ridge-employee','quarry').needsAcknowledgment,true);
  fails('ACKNOWLEDGMENT_REQUIRED',()=>invoke(b,'employee','shift','checkIn'));
  fails('ACK_VERSION_CHANGED',()=>b.acknowledge('ridge-employee','quarry',{...ack,version:'0'}));
  fails('COMPLETE_ALL_CHECKPOINTS',()=>b.acknowledge('ridge-employee','quarry',{...ack,checks:[ack.checks[0],ack.checks[0],ack.checks[2]]}));
  fails('INITIALS_REQUIRED',()=>b.acknowledge('ridge-employee','quarry',{...ack,initials:'Q'}));
  assert.deepEqual(b.acknowledge('ridge-employee','quarry',ack),b.acknowledge('ridge-employee','quarry',{...ack,initials:'ZZ'}));
  assert.deepEqual(b.enter('ridge-employee','quarry').modules,['inspections','training','shift','dashboard']);
});
test('shift and training are independent modules; practice does not claim a certification',()=>{
  const b=fresh();
  fails('NO_OPEN_SHIFT',()=>invoke(b,'employee','shift','checkOut'));
  const start=invoke(b,'employee','shift','checkIn');
  assert.deepEqual(start,invoke(b,'employee','shift','checkIn'));
  assert.ok(invoke(b,'employee','shift','checkOut').end);
  fails('REFRESHER_INCOMPLETE',()=>invoke(b,'employee','training','complete',{lesson:'field-safety-refresher',answer:'continue',reviewed:true}));
  assert.equal(invoke(b,'employee','training','complete',{lesson:'field-safety-refresher',answer:'hold-and-report',reviewed:true}).practiceOnly,true);
  assert.equal(invoke(b,'coworker','training','mine').length,0);
});
test('RED is authoritative, evidence is required, retry is exactly once and conflicting reuse is denied',()=>{
  const b=fresh();
  fails('DEMO_PHOTO_REQUIRED',()=>invoke(b,'employee','inspections','submit',{...finding,photos:[]}));
  const entry=invoke(b,'employee','inspections','submit',{...finding,severity:'GREEN'});
  assert.equal(entry.severity,'RED');
  assert.deepEqual(invoke(b,'employee','inspections','submit',finding),{...entry,replayed:true});
  fails('REQUEST_CONFLICT',()=>invoke(b,'employee','inspections','submit',{...finding,notes:'Changed'}));
  assert.equal(b.audit('ridge-plant','quarry').filter(e=>e.action==='inspections.red-raised').length,1);
  for(const r of ['plant','safety'])assert.equal(invoke(b,r,'inspections','inbox').length,1);
  fails('FINDING_NOT_FOUND',()=>invoke(b,'coworker','inspections','get',{id:entry.id}));
});
test('assignment, photo and independent sign-off hold the asset until verified; owner is read only',()=>{
  const b=fresh(),{id}=invoke(b,'employee','inspections','submit',finding);
  fails('INVALID_TRANSITION',()=>invoke(b,'plant','inspections','approve',{id,notes:'Early'}));
  fails('ACKNOWLEDGE_BEFORE_ASSIGNING',()=>invoke(b,'plant','inspections','assign',{id,assignee:'casey',due:'2026-12-13'}));
  invoke(b,'plant','inspections','acknowledge',{id});
  fails('ASSIGNEE_NOT_ELIGIBLE',()=>invoke(b,'plant','inspections','assign',{id,assignee:'taylor',due:'2026-12-13'}));
  fails('DUE_DATE_REQUIRED',()=>invoke(b,'plant','inspections','assign',{id,assignee:'morgan',due:'2026-02-30'}));
  invoke(b,'plant','inspections','assign',{id,assignee:'morgan',due:'2026-12-13'});
  fails('NOT_ASSIGNED',()=>invoke(b,'safety','inspections','repair',{id,notes:'Done',photo:'fixture:after'}));
  fails('DEMO_PHOTO_REQUIRED',()=>invoke(b,'plant','inspections','repair',{id,notes:'Repaired'}));
  assert.equal(invoke(b,'plant','inspections','repair',{id,notes:'Repaired',photo:'fixture:after'}).hold,true);
  fails('INDEPENDENT_APPROVAL_REQUIRED',()=>invoke(b,'plant','inspections','approve',{id,notes:'Checked'}));
  fails('ROLE_DENIED',()=>invoke(b,'owner','inspections','approve',{id,notes:'Checked'}));
  fails('VERIFICATION_NOTES_REQUIRED',()=>invoke(b,'safety','inspections','approve',{id,notes:' '}));
  assert.equal(invoke(b,'safety','inspections','approve',{id,notes:'Independently checked'}).hold,false);
  assert.equal(invoke(b,'employee','inspections','get',{id}).status,'closed');
  assert.equal(invoke(b,'owner','dashboard','overview').inspections.closed,1);
});
test('optional modules and summary limits remain site- and tenant-scoped',()=>{
  const b=fresh(),{id}=invoke(b,'employee','inspections','submit',finding);
  fails('SITE_ACCESS_DENIED',()=>invoke(b,'plant','dashboard','overview',{},'yard'));
  fails('ROLE_DENIED',()=>invoke(b,'employee','dashboard','overview'));
  b.acknowledge('ridge-owner','yard',ack);
  assert.equal(invoke(b,'owner','dashboard','overview',{},'yard').inspections,null);
  fails('MODULE_DISABLED',()=>invoke(b,'owner','inspections','get',{id},'yard'));
  b.acknowledge('cedar-employee','quarry',ack);
  fails('FINDING_NOT_FOUND',()=>invoke(b,'cedar-employee','inspections','get',{id}));
  const source=invoke(b,'owner','inspections','get',{id});source.hold=false;
  assert.equal(invoke(b,'owner','inspections','get',{id}).hold,true);
});
test('stationary and safety checks distinguish routine, follow-up and RED',()=>{
  const b=fresh();
  assert.equal(invoke(b,'employee','inspections','submit',{...finding,type:'stationary',check:'pass',photos:[]}).severity,'GREEN');
  assert.equal(invoke(b,'employee','inspections','submit',{...finding,requestId:'2',type:'safety',check:'housekeeping'}).severity,'YELLOW');
  assert.equal(invoke(b,'plant','inspections','inbox').length,0);
});
test('the same site action stays visible across manager handoff until independent approval',()=>{
  const b=fresh();
  const {id}=invoke(b,'employee','inspections','submit',{...finding,type:'stationary',check:'missing_guard',photos:['fixture:guard-before','fixture:guard-context']});
  assert.deepEqual(invoke(b,'plant','inspections','actionRequired').map(x=>[x.id,x.status]),[[id,'open']]);
  invoke(b,'plant','inspections','acknowledge',{id});
  assert.equal(invoke(b,'safety','inspections','actionRequired')[0].status,'acknowledged');
  invoke(b,'plant','inspections','assign',{id,assignee:'casey',due:'2026-12-13'});
  invoke(b,'mechanic','inspections','repair',{id,notes:'Guard secured',photo:'fixture:guard-after'});
  const [handoff]=invoke(b,'owner','dashboard','overview').inspections.actionRequired;
  assert.deepEqual([handoff.id,handoff.assignee,handoff.status,handoff.hold],[id,'casey','awaiting-verification',true]);
  assert.ok(!Object.hasOwn(handoff,'evidence'));
  invoke(b,'safety','inspections','approve',{id,notes:'Verified before and after evidence'});
  assert.deepEqual(invoke(b,'plant','inspections','actionRequired'),[]);
  assert.deepEqual(b.audit('ridge-plant','quarry').filter(x=>x.recordId===id).map(x=>[x.action,x.actor,x.siteId]),[
    ['inspections.red-raised','alex','quarry'],['inspections.alert-acknowledged','morgan','quarry'],
    ['inspections.assigned','morgan','quarry'],['inspections.repair-recorded','casey','quarry'],
    ['inspections.verified-closed','robin','quarry']
  ]);
});
