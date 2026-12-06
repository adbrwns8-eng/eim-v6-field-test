'use strict';
(() => {
 const $=id=>document.getElementById(id),api=BOSWorkflow.api;
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 let home,record,busy=false;
 const iso=id=>$(id).value?new Date($(id).value).toISOString():null;
 const local=value=>{if(!value)return '';const d=new Date(value);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16);};

 function status(text,button,error=false){const msg=$('status');if(button&&button.getClientRects().length)button.insertAdjacentElement('afterend',msg);else if(button&&!$('detail').hidden)$('state').insertAdjacentElement('afterend',msg);else document.querySelector('main').append(msg);msg.classList.toggle('action-error',error);msg.textContent=text;}
 async function run(work,button){if(busy)return;busy=true;document.querySelectorAll('button').forEach(b=>b.disabled=true);try{await work();}catch(error){status(error.message,button,true);}finally{busy=false;document.querySelectorAll('button').forEach(b=>b.disabled=false);}}
 const missingIds=['assignee','starts','due','controls','plan','comment','photo','taken-by','completion-text','verification-comment'];
 function warn(id,message){const field=$(id);let hint=$(id+'-warning');if(!hint){hint=document.createElement('p');hint.id=id+'-warning';hint.className='field-warning';field.closest('label').insertAdjacentElement('afterend',hint);}
  hint.textContent=message||'';if(message){field.setAttribute('aria-invalid','true');field.setAttribute('aria-describedby',hint.id);}else{field.removeAttribute('aria-invalid');field.removeAttribute('aria-describedby');}}
 function dates(errors){if($('starts').value&&$('due').value&&new Date($('due').value)<new Date($('starts').value))errors.due='Deadline must be at or after the planned start.';}
 function act(id,required,work,extra){const b=$(id);b.onclick=()=>{if(busy)return;const errors={};for(const [field,msg] of Object.entries(required)){if(!$(field).value.trim())errors[field]=msg;else warn(field);}
  if(extra)extra(errors);
  Object.entries(errors).forEach(([field,msg])=>warn(field,msg));const first=Object.keys(errors)[0];if(first){status(Object.keys(errors).length===1?errors[first]:'Fill in the highlighted fields.',b,true);$(first).focus();return;}return run(()=>work(b),b);};}
 for(const id of missingIds)for(const event of ['input','change'])$(id).addEventListener(event,()=>{if($(id).hasAttribute('aria-invalid')){warn(id);if(!$('detail').querySelector('[aria-invalid="true"]'))status('');}});
 async function renderAlerts(){
  const inbox=await api('red_alerts');
  $('alert-panel').hidden=!inbox.can_view;
  if(!inbox.can_view)return false;
  $('alert-state').textContent=inbox.alerts.length?'Pending acknowledgments appear first.':'No RED alerts routed to you.';
  $('alert-list').innerHTML=inbox.alerts.map(a=>'<article><strong>RED · Finding #'+esc(a.number)+' · '+esc(a.mine_name)+'</strong><p>'+esc(a.description)+'</p><p>'+esc(a.state)+'</p>'+
   (a.routing_status==='partial'?'<p>Routing incomplete. Follow the site escalation procedure.</p>':'')+
   (a.acknowledged_at?'<small>Acknowledged '+esc(a.acknowledged_at)+'</small>':'<button class="alert-ack" data-id="'+esc(a.id)+'">Acknowledge RED alert</button>')+
   (home?.user.can_manage?'<button class="alert-open" data-id="'+esc(a.finding_id)+'">Open corrective finding</button>':'')+'</article>').join('');
  document.querySelectorAll('.alert-ack').forEach(button=>button.onclick=()=>run(async()=>{await api('red_alert_ack',{id:button.dataset.id});await renderAlerts();status('RED alert acknowledged.');}));
  document.querySelectorAll('.alert-open').forEach(button=>button.onclick=()=>run(()=>open(button.dataset.id)));
  return true;
 }
 async function load(){
  try{home=await api('home');}catch(error){$('count').textContent='—';if(!BOSWorkflow.hasSession()){$('workspace').hidden=true;$('detail').hidden=true;$('login').hidden=false;}throw error;}
  let canSeeAlerts=false;
  try{canSeeAlerts=await renderAlerts();}catch{
   $('alert-panel').hidden=false;$('alert-list').textContent='';$('alert-state').textContent='RED alert inbox unavailable. Follow the site escalation procedure.';
  }
  if(!home.user.can_manage&&!canSeeAlerts){$('workspace').hidden=true;$('detail').hidden=true;record=null;throw Error('Plant Manager, Rotation Manager, or Safety Manager authorization required.');}
  $('manager-count').hidden=!home.user.can_manage;$('manager-queue').hidden=!home.user.can_manage;
  $('login').hidden=true;$('workspace').hidden=false;$('who').textContent=home.user.name+' · '+home.user.role;
  if(!home.user.can_manage){$('detail').hidden=true;record=null;return;}
  $('count').textContent=home.action_required===null?'—':home.action_required;
  $('legacy-warning').textContent=home.legacy_reconciliation_required?'Some historical corrective actions require reviewed reconciliation before they can be edited here.':'';
  $('inspections').innerHTML=home.inspections.length?home.inspections.map(i=>'<p>'+esc(i.asset_code)+' · '+esc(i.submitted_at)+' · '+esc(i.finding_count)+' deficiency finding(s)</p>').join(''):'<p>No submitted Build 23 inspections in your authorized facilities.</p>';
  $('queue').innerHTML=home.findings.length?home.findings.map(f=>'<article><button class="open" data-id="'+esc(f.id)+'">Finding #'+esc(f.number)+' · '+esc(f.asset_code)+' · '+esc(f.state)+'</button></article>').join(''):'<p>No findings in your authorized facilities.</p>';
  document.querySelectorAll('.open').forEach(button=>button.onclick=()=>run(()=>open(button.dataset.id)));
 }
 async function open(id){record=await api('get',{id});for(const field of missingIds)if($(field+'-warning'))warn(field);$('verification-comment').value='';status('');render();}
 function render(){
  $('detail').hidden=false;$('finding-title').textContent='Finding #'+record.number;
  $('finding-text').textContent=record.description;
  $('restriction').textContent=record.restriction;
  $('safety-level').textContent=record.safety_level?'Safety classification: '+record.safety_level.toUpperCase():'';
  $('facility').textContent=record.asset.mine_name||record.asset.mine_id;
  $('state').textContent=record.state;
  $('plan').value=record.plan||'';$('controls').value=record.controls||'';
  $('starts').value=local(record.starts_at);$('due').value=local(record.due_at);
  $('assignee').innerHTML=home.assignees.filter(a=>a.mine_id===record.asset.mine_id).map(a=>'<option value="'+esc(a.id)+'">'+esc(a.name)+'</option>').join('');
  if(record.assigned_to)$('assignee').value=record.assigned_to;
  for(const [id,cap] of [['ack','ack'],['assignment','assign'],['planning','plan'],['completion','complete'],['verification','verify'],['commenting','comment']])$(id).hidden=!record.capabilities[cap];
  $('history').innerHTML=record.history.map(e=>'<li>'+esc(e.event)+' · '+esc(e.actor_id)+' · '+esc(e.created_at)+'</li>').join('');
  $('comments').innerHTML=record.comments.map(c=>'<p>'+esc(c.body)+' <small>'+esc(c.actor_id)+'</small></p>').join('');
  $('photos').innerHTML=record.evidence.map(p=>'<figure><img width="200" alt="'+esc(p.kind)+' repair evidence" src="data:'+esc(p.mime)+';base64,'+esc(p.data_base64.replace(/\s/g,''))+'"><figcaption>'+esc(p.kind)+' · Taken by '+esc(p.taken_by)+' · '+esc(p.note)+'</figcaption></figure>').join('');
 }
 async function change(action,data={},button){
  const id=record.id;
  record={...record,...await api(action,{id,revision:record.revision,...data})};
  if(record.state==='closed'&&record.safety_level)record.safety_level='green';
  try{await load();render();status('Saved: '+action+'.',button);}catch(error){render();status('Saved: '+action+'. Queue refresh failed: '+error.message,button,true);}
 }
 async function initial(){await load();const id=new URLSearchParams(location.search).get('finding');if(id&&home.user.can_manage)await open(id);}
 $('signin').onclick=()=>run(async()=>{await BOSWorkflow.signIn($('pin').value);$('pin').value='';await initial();status('Authorized facility queues loaded.');});
 $('refresh').onclick=()=>run(async()=>{await load();if(record)await open(record.id);status('Queues refreshed.');});
 $('logout').onclick=()=>run(async()=>{await BOSWorkflow.signOut();record=null;$('detail').hidden=true;$('workspace').hidden=true;$('login').hidden=false;status('Signed out.');});
 $('ack').onclick=()=>run(()=>change('ack'));
 act('comment-save',{comment:'Enter a manager comment.'},async b=>{await change('comment',{body:$('comment').value.trim()},b);$('comment').value='';});
 const schedule={starts:'Set a planned start.',due:'Set a deadline.'};
 act('assign',{assignee:'Choose a responsible manager.',...schedule},b=>change('assign',{assignee_id:$('assignee').value,starts_at:iso('starts'),due_at:iso('due')},b),dates);
 act('save-plan',{...schedule,controls:'Enter the immediate controls.',plan:'Enter the action plan.'},b=>change('plan',{plan:$('plan').value.trim(),controls:$('controls').value.trim(),starts_at:iso('starts'),due_at:iso('due')},b),dates);
 act('upload',{photo:'Choose an after-repair photo.','taken-by':'Enter the photographer’s name.'},async b=>{await change('evidence',{...await BOSWorkflow.photo($('photo').files[0]),kind:'after',taken_by:$('taken-by').value.trim(),note:$('photo-note').value.trim()},b);$('photo').value='';});
 act('complete',{'completion-text':'Enter a repair description.'},b=>change('complete',{completion:$('completion-text').value.trim()},b));
 for(const [id,decision] of [['approve','approved'],['reject','rejected']])act(id,{'verification-comment':'Enter a verification comment.'},b=>change('verify',{decision,body:$('verification-comment').value.trim()},b));
 setInterval(()=>{if(!document.hidden&&!$('workspace').hidden&&!busy&&BOSWorkflow.hasSession()&&(home?.user.role==='Safety Manager'||home?.user.role==='Plant Manager'))renderAlerts().catch(()=>{$('alert-state').textContent='RED alert refresh failed. Follow the site escalation procedure.';});},30000);
 if(BOSWorkflow.hasSession())run(initial);
})();
