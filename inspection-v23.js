'use strict';
(() => {
 const $=id=>document.getElementById(id),api=BOSWorkflow.api;
 const mode=(new URLSearchParams(location.search).get('mode')||'vehicle')==='vehicle'?'vehicle':'plant';
 const recovery=window.BOSInspectionRecovery;
 const labels=['Lights / Reflectors','Steps / Access Points','Handrails / Grab Handles','Fenders / Body Condition','Mirrors / Windows / Visibility','Tires / Wheels / Tracks','Fluid Levels / Leaks','Hydraulic Hoses / Lines','Brakes / Parking Brake','Steering / Controls','Horn / Backup Alarm','Seat Belt / Operator Restraint','Fire Extinguisher','Guards / Shields','Attachments / Couplers','General Housekeeping / Cab'];
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 let assets=[],answers={},inspection,requestId=crypto.randomUUID(),busy=false,pending=null,pendingUncertain=false;
 const levelOptions='<option value="">Choose a severity</option><option value="yellow">YELLOW — corrective action</option><option value="orange">ORANGE — prompt review</option><option value="red">RED — immediate danger / out of service</option>';
 const levels={yellow:1,orange:2,red:3};
 const lockForm=locked=>document.querySelectorAll('#checklist input,#checklist textarea,#checklist select,#checklist button,#description,#reported-level,#photo,#supporting-photo').forEach(el=>{el.disabled=locked;});
 $('title').textContent=mode==='vehicle'?'Equipment / Vehicle Inspection':'Plant / Area Deficiency';
 async function start(){try{
  if(!BOSWorkflow.hasSession())await BOSWorkflow.signIn($('pin').value.trim());
  $('pin').value='';
  const prior=recovery?.read(mode);
  if(prior?.otherMode){
   $('msg').textContent='An earlier submission is waiting to be checked in the other inspection form.';
   const link=document.createElement('a');link.href='?mode='+prior.otherMode;link.textContent=' Open that inspection form.';
   $('msg').append(link);return;
  }
  if(prior?.id){
   requestId=prior.id;
   const status=await api('receipt',{request_id:requestId});
   if(status.receipt){
    $('login').classList.add('hidden');
    displayReceipt(status.receipt);return;
   }
   $('selectMsg').textContent='No saved receipt found for this session. If retrying the previous inspection, re-enter that inspection and reselect its photos. Nothing has been saved from the form on this device.';
  }
  assets=(await api('assets')).filter(a=>a.kind===(mode==='vehicle'?'vehicle':'plant'));
  $('equipment').innerHTML='<option value="">Select...</option>'+assets.map(a=>'<option value="'+esc(a.id)+'">'+esc(a.code)+' — '+esc(a.description)+'</option>').join('');
  $('login').classList.add('hidden');$('selectCard').classList.remove('hidden');
 }catch(error){$('msg').textContent=error.message;}}
 $('go').onclick=start;
 $('begin').onclick=()=>{
  if(!$('equipment').value)return $('selectMsg').textContent='Select equipment in your facility.';
  $('selectCard').classList.add('hidden');
  if(mode!=='vehicle')return $('findingForm').classList.remove('hidden');
  $('vehicleName').textContent=assets.find(a=>a.id===$('equipment').value).code;
  $('checklist').innerHTML=labels.map((label,i)=>'<div class="item" data-i="'+i+'"><h3>'+label+'</h3><div class="choices">'+['pass','deficient','na'].map(value=>'<button data-value="'+value+'">'+value.toUpperCase()+'</button>').join('')+'</div><div class="def hidden"><label>Deficiency description<textarea class="dtext" placeholder="Describe the component, location, and impact on safe operation."></textarea></label><label>Observed severity <select class="dlevel">'+levelOptions+'</select></label><label>Required photo<input type="file" class="dphoto" accept="image/*" capture="environment"></label><label>Optional supporting photo<input type="file" class="dsupporting" accept="image/*" capture="environment"></label></div></div>').join('');
  document.querySelectorAll('.item').forEach((row,i)=>row.querySelectorAll('button').forEach(button=>button.onclick=()=>{
   answers[i]=button.dataset.value;row.querySelectorAll('button').forEach(b=>b.classList.toggle('selected',b===button));row.querySelector('.def').classList.toggle('hidden',answers[i]!=='deficient');
  }));$('vehicleChecklist').classList.remove('hidden');
 };
 async function submit(vehicle){if(busy)return;busy=true;const message=vehicle?$('vehicleMsg'):$('submitMsg'),button=vehicle?$('finishVehicle'):$('submit');button.disabled=true;
  try {
   if(!pending){
   const rows=[];
   const photoCount=vehicle?Object.entries(answers).reduce((count,[i,status])=>status!=='deficient'?count:count+1+(document.querySelector('.item[data-i="'+i+'"] .dsupporting').files[0]?1:0),0):
    1+($('supporting-photo').files[0]?1:0);
   const photoTarget=Math.min(300000,Math.floor(5400000/Math.max(photoCount,1)));
   async function images(primary,supporting){
    const photos=await BOSWorkflow.photo(primary,photoTarget);
    if(supporting)photos.supporting_photo=await BOSWorkflow.photo(supporting,photoTarget);
    return photos;
   }
   if(vehicle){for(let i=0;i<labels.length;i++){
    if(!answers[i])throw Error('Complete every checklist item.');
    const row={status:answers[i]};
    if(row.status==='deficient'){
     const element=document.querySelector('.item[data-i="'+i+'"]');
     const description=element.querySelector('.dtext').value.trim();if(!description)throw Error('Describe each deficiency.');
     Object.assign(row,{description:labels[i]+': '+description,reported_level:element.querySelector('.dlevel').value||'red'},await images(element.querySelector('.dphoto').files[0],element.querySelector('.dsupporting').files[0]));
    }rows.push(row);
   }}else{
    if(!$('description').value.trim())throw Error('Describe the deficiency.');
    rows.push({status:'deficient',description:$('description').value.trim(),reported_level:$('reported-level').value||'red',...await images($('photo').files[0],$('supporting-photo').files[0])});
   }
   pending={asset_id:$('equipment').value,request_id:requestId,answers:rows};
   }
   const retain=recovery?.remember(mode,requestId);
   try{
    const result=await (recovery?.submit?recovery.submit(api,pending,pendingUncertain):api('submit',pending));
    pending=null;pendingUncertain=false;
    displayReceipt(result);
   }catch(error){
    if(!error.retryable && /retry differs/i.test(error.message)){
     const status=await api('receipt',{request_id:requestId});
     if(status.receipt){pending=null;displayReceipt(status.receipt);return;}
    }
    if(!retain&&error.retryable)error.message+=' Reload recovery is unavailable; keep this tab open.';
    throw error;
   }
  }catch(error){if(pending&&error.retryable){pendingUncertain=true;lockForm(true);message.textContent=error.message+' Tap submit again to check whether it saved before resending your photos. For urgent hazards, follow site procedures now; do not wait for the app.';}else{pending=null;pendingUncertain=false;lockForm(false);message.textContent=error.message;}}finally{busy=false;button.disabled=false;}
 }
 function displayReceipt(result){
   inspection=result.inspection_id;
   $('vehicleChecklist').classList.add('hidden');$('findingForm').classList.add('hidden');
   if(result.findings.length){
    const severity=result.findings.reduce((highest,f)=>levels[f.safety_level||'red']>levels[highest]?f.safety_level||'red':highest,'yellow');
    $('result').classList.remove('hidden');$('result').classList.add(severity);
    $('severity').textContent={red:'RED — DO NOT OPERATE',orange:'ORANGE — PROMPT CORRECTIVE REVIEW',yellow:'YELLOW — CORRECTIVE ACTION REQUIRED'}[severity];
    const routingComplete=result.findings.filter(f=>(f.safety_level||'red')==='red').every(f=>f.red_alert_routing==='in_app');
    $('instruction').textContent=severity==='red'?
      'Stop use and follow site procedures. Contact Safety and Plant Management directly; do not wait for an app acknowledgment.'+(routingComplete?' In-app alerts were recorded.':' The app could not confirm routing to both required roles.') :
      'Deficiencies recorded. Keep restrictions in place pending corrective review. This is not clearance to operate.';
   }
   else{recovery?.clear(requestId);$('done').classList.remove('hidden');$('doneText').textContent='All-pass / N/A inspection saved.';}
 }
 $('finishVehicle').onclick=()=>submit(true);$('submit').onclick=()=>submit(false);
 $('ack').onclick=async()=>{if(busy)return;busy=true;try{await api('acknowledge',{inspection_id:inspection});recovery?.clear(requestId);$('result').classList.add('hidden');$('done').classList.remove('hidden');$('doneText').textContent='Inspection and acknowledgment saved.';}catch(error){$('instruction').textContent=error.message;}finally{busy=false;}};
 if(BOSWorkflow.hasSession())start();
})();
