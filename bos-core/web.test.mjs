import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';
import {randomInt} from 'node:crypto';
import {fileURLToPath} from 'node:url';
test('local walkthrough serves the UI and executes the actual Core flow',async()=>{
  const port=randomInt(22000,54000), origin='http://127.0.0.1:'+port;
  const child=spawn(process.execPath,[fileURLToPath(new URL('./web.mjs',import.meta.url))],{env:{...process.env,PORT:String(port)},stdio:['ignore','pipe','pipe']});
  try{
    await new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('BOS demo did not start')),5000);
      child.once('exit',code=>{clearTimeout(timeout);reject(Error('BOS exited: '+code));});
      child.stdout.once('data',()=>{clearTimeout(timeout);resolve();});
    });
    const html=await (await fetch(origin)).text();
    for(const marker of ['BOS Core','Welcome to Ridgeback Materials','data-step="approve"'])assert.ok(html.includes(marker),marker);
    const call=async(step,input={},valid=true)=>{
      const res=await fetch(origin+'/demo',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({step,...input})});
      assert.equal(res.ok,valid);return res.json();
    };
    assert.equal((await call('red',{},false)).error,'ACKNOWLEDGMENT_REQUIRED');
    for(const role of ['employee','plant','mechanic','safety','owner']){
      assert.equal((await call('signin',{role})).needsAcknowledgment,true);
      await call('acknowledge',{role,version:'1',initials:'QA',checks:['safe-work','red-hold','company-record']});
    }
    for(const s of ['shiftIn','training','stationary','safety'])await call(s);
    assert.equal((await call('red')).severity,'RED');
    assert.equal((await call('plantInbox')).length,1);
    assert.equal((await call('safetyInbox')).length,1);
    assert.equal((await call('assign')).assignee,'casey');
    assert.equal((await call('repair')).hold,true);
    assert.equal((await call('actionRequired'))[0].status,'awaiting-verification');
    assert.equal((await call('approve')).hold,false);
    assert.equal((await call('receipt')).status,'closed');
    assert.deepEqual(await call('actionRequired'),[]);
    assert.equal((await call('dashboard')).inspections.closed,1);
    assert.ok((await call('shiftOut')).end);
    assert.equal((await fetch(origin+'/demo',{method:'POST',headers:{origin:'http://example.invalid','content-type':'application/json'},body:'{"step":"reset"}'})).status,404);
    await call('reset');
    assert.equal((await call('signin',{role:'employee'})).needsAcknowledgment,true);
  }finally{child.kill();}
});
