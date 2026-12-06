import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {workflowFixture,id,photo} from './manager-workflow-fixture.mjs';

const source=await readFile(new URL('../b23-inspection-recovery.js',import.meta.url),'utf8');
const data=new Map();
const scope={window:{},sessionStorage:{getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)}};
vm.createContext(scope);
vm.runInContext(source,scope);
const first=scope.window.BOSInspectionRecovery;
const requestID=id(92000);
assert.equal(first.read('vehicle'),null);
assert.equal(first.remember('vehicle',requestID),true);
vm.runInContext(source,scope);
const again=scope.window.BOSInspectionRecovery;
assert.equal(again.read('vehicle').id,requestID);
assert.equal(again.read('plant').otherMode,'vehicle');
assert.equal(Object.keys(JSON.parse([...data.values()][0])).sort().join(','),'at,id,mode');
again.clear(id(1));
assert.equal(again.read('vehicle').id,requestID);
again.clear(requestID);
assert.equal(again.read('vehicle'),null);
again.remember('vehicle',requestID);
for (const k of data.keys()) data.set(k,JSON.stringify({id:requestID,mode:'vehicle',at:Date.now()-13*60*60*1000}));
assert.equal(again.read('vehicle'),null);
assert.equal(data.size,0);

const draft={request_id:requestID,answers:[{data_base64:'synthetic-photo'}]};
const saved={inspection_id:id(92002),findings:[]};
for (const [checkFirst, receipt, expected] of [
 [false,null,['submit']], [true,saved,['receipt']], [true,null,['receipt','submit']],
]){
 const actions=[];
 const api=async (action,payload)=>{
  actions.push(action);
  if(action==='receipt'){assert.deepEqual({...payload},{request_id:requestID});return {receipt};}
  assert.equal(payload,draft);return saved;
 };
 assert.equal(await again.submit(api,draft,checkFirst),saved);
 assert.deepEqual(actions,expected);
}
const receiptFailure=Object.assign(Error('Service unavailable'),{retryable:true});
await assert.rejects(again.submit(async action=>{
 assert.equal(action,'receipt');throw receiptFailure;
},draft,true),e=>e===receiptFailure);

const app=await workflowFixture();
try {
 const worker=await app.login('444444');
 const other=await app.login('555555');
 const sameFacility=await app.login('111111');
 const missing={request_id:requestID};
 assert.equal((await app.call('receipt',missing,worker)).receipt,null);
 const payload={asset_id:id(20),request_id:requestID,answers:Array.from({length:16},(_,n)=>n?{status:'pass'}:{status:'deficient',description:'Confirmed energized wire is exposed at the panel',reported_level:'yellow',...photo})};
 const recorded=await app.call('submit',payload,worker);
 const received=(await app.call('receipt',missing,worker)).receipt;
 assert.equal(received.inspection_id,recorded.inspection_id);
 assert.equal(received.findings[0].id,recorded.findings[0].id);
 assert.equal(received.findings[0].safety_level,'red');
 assert.ok(!JSON.stringify(received).includes(photo.data_base64));
 assert.equal((await app.call('receipt',missing,other)).receipt,null);
 assert.equal((await app.call('receipt',missing,sameFacility)).receipt,null);
 assert.equal((await app.call('submit',payload,worker)).inspection_id,recorded.inspection_id);
 await app.call('acknowledge',{inspection_id:received.inspection_id},worker);
 await app.call('acknowledge',{inspection_id:received.inspection_id},worker);
 const clean={...payload,request_id:id(92001),answers:payload.answers.map(()=>({status:'pass'}))};
 const pass=await app.call('submit',clean,worker);
 assert.deepEqual((await app.call('receipt',{request_id:clean.request_id},worker)).receipt,{inspection_id:pass.inspection_id,findings:[]});
 await app.db.exec('reset role');
 await app.db.query('delete from b23_workflow.members where employee_id=$1 and mine_id=$2',[id(4),id(10)]);
 await app.db.exec('set role service_role');
 assert.equal((await app.call('receipt',missing,worker)).receipt,null);
 console.log('Inspection receipt checks passed: minimal browser marker, TTL, lost-response same-reporter recovery, duplicate/ack idempotency, all-pass receipt, and current facility scoping.');
} finally {await app.db.close();}
