// Local presentation harness. This is deliberately not a production HTTP/auth adapter.
import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {setup, finding} from './fixtures.mjs';

let core=setup();
let lastFinding=null;
const actors={employee:'ridge-employee',plant:'ridge-plant',mechanic:'ridge-mechanic',safety:'ridge-safety',owner:'ridge-owner'};
const site='quarry', use=(who,mod,action,input)=>core.invoke(actors[who],site,mod,action,input);
const due=()=>new Date(Date.now()+86400000).toISOString().slice(0,10);
const steps={
  signin:({role})=>core.enter(actors[role],site),
  acknowledge:({role,...input})=>core.acknowledge(actors[role],site,input),
  shiftIn:()=>use('employee','shift','checkIn'),
  training:()=>use('employee','training','complete',{lesson:'field-safety-refresher',answer:'hold-and-report',reviewed:true}),
  stationary:()=>use('employee','inspections','submit',{...finding,requestId:'stationary',asset:'CV-01',type:'stationary',check:'pass',notes:'Demo conveyor check passed.',photos:[]}),
  safety:()=>use('employee','inspections','submit',{...finding,requestId:'site-safety',type:'safety',asset:'North shop',check:'housekeeping',notes:'Demo housekeeping follow-up.',photos:['fixture:shop-before']}),
  red:()=>{const result=use('employee','inspections','submit',finding);lastFinding=result.id;return result;},
  actionRequired:()=>use('plant','inspections','actionRequired'),
  plantInbox:()=>use('plant','inspections','inbox'),
  safetyInbox:()=>use('safety','inspections','inbox'),
  assign:()=>{ use('plant','inspections','acknowledge',{id:lastFinding}); return use('plant','inspections','assign',{id:lastFinding,assignee:'casey',due:due()}); },
  repair:()=>use('mechanic','inspections','repair',{id:lastFinding,notes:'Brake repaired; demo function check recorded.',photo:'fixture:loader-after'}),
  approve:()=>{use('safety','inspections','acknowledge',{id:lastFinding});return use('safety','inspections','approve',{id:lastFinding,notes:'Independent review of simulated repair and evidence.'});},
  receipt:()=>use('employee','inspections','get',{id:lastFinding}),
  dashboard:()=>use('owner','dashboard','overview'),
  shiftOut:()=>use('employee','shift','checkOut'),
  reset:()=>{core=setup();lastFinding=null;return {message:'Fictional run reset.'};}
};
const port=Number(process.env.PORT??'8731');
const host='127.0.0.1:'+port;
const server=createServer(async(req,res)=>{
  if(req.headers.host!==host) {res.writeHead(421).end();return;}
  const guard={"Cache-Control":"no-store","Content-Security-Policy":"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'","X-Content-Type-Options":"nosniff"};
  if(req.method==='GET'&&req.url==='/'){
    res.writeHead(200,{...guard,'Content-Type':'text/html; charset=utf-8'});
    createReadStream(new URL('./walkthrough.html',import.meta.url)).pipe(res);return;
  }
  if(req.method==='POST'&&req.url==='/demo'&&req.headers.origin==='http://'+host&&String(req.headers['content-type']).startsWith('application/json')){
    try{
      let input='';for await(const part of req){input+=part;if(input.length>4096)throw Error('INPUT_TOO_LARGE');}
      const {step,...data}=JSON.parse(input);
      if(!Object.hasOwn(steps,step))throw Error('UNKNOWN_DEMO_STEP');
      const output=steps[step](data);
      res.writeHead(200,{...guard,'Content-Type':'application/json'}).end(JSON.stringify(output));return;
    }catch(error){res.writeHead(400,{...guard,'Content-Type':'application/json'}).end(JSON.stringify({error:error.code||'UNAVAILABLE_DEMO_STEP'}));return;}
  }
  res.writeHead(404,guard).end();
});
server.listen(port,'127.0.0.1',()=>console.log('BOS Core demonstration: http://'+host));
