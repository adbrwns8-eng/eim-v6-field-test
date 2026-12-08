import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs/promises';
const client=await fs.readFile(new URL('../b23-workflow-client.js',import.meta.url),'utf8');
const origin='https://bos-build23-staging-ilsmlkl1d-adbrwns8-1393.vercel.app';
const opt=origin+'/inspection.html?mode=vehicle&photo-transport=binary';
const path='/functions/v1/b23-manager-workflow';
const input={asset_id:'synthetic-asset',request_id:'synthetic-request',
 answers:[{status:'deficient',mime:'image/png',data_base64:'TVlQSE9UTw==',supporting_photo:{mime:'image/jpeg',data_base64:'TVlQSE9UTw=='}}]};
function run(address,{token='synthetic-session',responses=[]}={}){
 const requests=[];const items=new Map(token?[['bosB23WorkflowSession',token]]:[]);
 const window={};
 vm.runInNewContext(client,{window,location:new URL(address),URLSearchParams,
  sessionStorage:{getItem:k=>items.get(k),setItem:(k,v)=>items.set(k,v),removeItem:k=>items.delete(k)},
  fetch:async(url,init)=>{requests.push({url:new URL(url),action:JSON.parse(init.body).action,init});
   const response=responses.shift();if(response instanceof Error)throw response;
   return response||{ok:true,json:async()=>({receipt:null})};
  }
 });
 return {api:window.BOSWorkflow.api,requests};
}
for(const [url,suffix] of [
 [opt,'-qa-photo-binary'],[origin+'/inspection.html',''],
 [origin+'/manager.html?photo-transport=binary',''],
 [origin+'/inspection.html?photo-transport=binary&photo-transport=binary',''],
 ['https://bos-build23-staging-unlisted-adbrwns8-1393.vercel.app/inspection.html?photo-transport=binary',''],
 ['http'+opt.slice(5),''],
 ['https://adbrwns8-eng.github.io/eim-v6-field-test/inspection.html?photo-transport=binary','']
]){
 const {api,requests}=run(url);await api('submit',input);assert.equal(requests[0].url.pathname,path+suffix);
 assert.equal(requests[0].init.redirect,'error');
}
for(const inputOther of [{...input,answers:Array(16).fill({status:'pass'})},
 {...input,answers:[...Array(14).fill({status:'pass'}),...Array(2).fill(input.answers[0])]},
 {...input,answers:[{...input.answers[0],supporting_photo:{...input.answers[0].supporting_photo,mime:'image/svg+xml'}}]}]){
 const {api,requests}=run(opt);await api('submit',inputOther);assert.equal(requests[0].url.pathname,path);
}
const {api,requests}=run(opt,{responses:[new Error('connection interrupted')]});
await assert.rejects(api('submit',input),e=>e.retryable);
await api('receipt',{request_id:input.request_id});await api('get',{id:'synthetic-finding'});
assert.deepEqual(requests.map(r=>[r.url.pathname,r.action]),[[path+'-qa-photo-binary','submit'],[path,'receipt'],[path,'get']]);
assert.equal(JSON.parse(requests[0].init.body).data.request_id,input.request_id);
const noToken=run(opt,{token:''});await noToken.api('submit',input);assert.equal(noToken.requests[0].url.pathname,path);
console.log('Photo transport: explicit opt-in, shape compatibility, recovery routing, and default behavior passed.');
