'use strict';
window.BOSWorkflow = (() => {
 const host=location.hostname;
 const stagingHost=host==='bos-build23-staging.vercel.app'||host==='bos-build23-staging-adbrwns8-1393.vercel.app'||
  /^bos-build23-staging-[a-z0-9-]+-adbrwns8-1393[.]vercel[.]app$/.test(host);
 const project=stagingHost?'gozfmtzbblkoypzbwvbu':host==='adbrwns8-eng.github.io'?'abnydnnafyosrakkgajy':null;
 const endpoint=project?'https://'+project+'.supabase.co/functions/v1/b23-manager-workflow':null;
 // Explicitly scoped experiment. Server-side QA membership remains authoritative.
 const binaryHosts=new Set([
  'bos-build23-staging-ilsmlkl1d-adbrwns8-1393.vercel.app',
  'bos-build23-staging-73uqvkfn6-adbrwns8-1393.vercel.app'
 ]);
 const optIn=new URLSearchParams(location.search).getAll('photo-transport');
 const binaryEndpoint=stagingHost&&binaryHosts.has(host)&&location.protocol==='https:'&&!location.port&&
  /\/inspection[.]html$/.test(location.pathname)&&optIn.length===1&&optIn[0]==='binary'
  ? 'https://'+project+'.supabase.co/functions/v1/b23-manager-workflow-qa-photo-binary' : null;
 const isPhoto=value=>value&&['image/jpeg','image/png'].includes(value.mime)&&typeof value.data_base64==='string'&&
  value.data_base64.length>0&&value.data_base64.length<=2796204;
 function supportsBinary(data){
  if(!data || Object.keys(data).some(key=>!['asset_id','request_id','answers'].includes(key))||
    !Array.isArray(data.answers)||![1,16].includes(data.answers.length))return false;
  let deficient=0;
  for(const row of data.answers){
   if(!row||!['pass','na','deficient'].includes(row.status))return false;
   if(row.status!=='deficient'){
    if(Object.hasOwn(row,'data_base64')||Object.hasOwn(row,'supporting_photo'))return false;
    continue;
   }
   if(++deficient>1||!isPhoto(row))return false;
   if(Object.hasOwn(row,'supporting_photo')&&(!isPhoto(row.supporting_photo)||
      Object.keys(row.supporting_photo).some(key=>!['mime','data_base64'].includes(key))))return false;
  }
  return deficient===1;
 }
 const key='bosB23WorkflowSession';
 async function api(action,data={}) {
  const token=sessionStorage.getItem(key)||'';
  if(!endpoint)throw Error('No Build 23 service is configured for this website.');
  // Choose once from the original form. A failed/ambiguous native write is never
  // replayed through the legacy route; receipt lookup always uses the normal API.
  const destination=token&&binaryEndpoint&&action==='submit'&&supportsBinary(data)?binaryEndpoint:endpoint;
  let response;
  try{response=await fetch(destination,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({action,data})});}
  catch{throw Object.assign(Error('Could not reach the workflow service.'),{retryable:true});}
  let result;try{result=await response.json();}catch{throw Object.assign(Error('Workflow service did not return a valid response.'),{retryable:response.ok||response.status>=500});}
  if(response.status===401)sessionStorage.removeItem(key);
  if(!response.ok||result.error)throw Object.assign(Error(result.error||'Workflow request failed'),{retryable:response.status>=500});
  return result;
 }
 async function signIn(pin){const result=await api('login',{pin});sessionStorage.setItem(key,result.token);return result;}
 async function signOut(){try{await api('logout');}finally{sessionStorage.removeItem(key);}}
 const PHOTO_TARGET_BYTES=300000;
 const encodePhoto=file=>new Promise((resolve,reject)=>{
  const reader=new FileReader();reader.onerror=()=>reject(Error('Could not read photo.'));
  reader.onload=()=>{const data=String(reader.result).split(',')[1];if(data)resolve({mime:file.type,data_base64:data});else reject(Error('Could not read photo.'));};reader.readAsDataURL(file);
 });
 async function photo(file,maxBytes=PHOTO_TARGET_BYTES){
  const target=Number.isInteger(maxBytes)?Math.max(150000,Math.min(PHOTO_TARGET_BYTES,maxBytes)):PHOTO_TARGET_BYTES;
  if(!file||!file.size)throw Error('Take or select a photo for each deficiency.');
  if(file.size>25000000)throw Error('Photo exceeds 25 MB. Choose a smaller photo.');
  const allowed=['image/png','image/jpeg'].includes(file.type);
  if(allowed&&file.size<=target)return encodePhoto(file);
  if(file.type&&!file.type.startsWith('image/'))throw Error('Select a camera image, PNG or JPEG.');
  if(file.type==='image/svg+xml')throw Error('Select a camera image, PNG or JPEG.');
  const url=URL.createObjectURL(file);
  try{
   const source=new Image();
   await new Promise((resolve,reject)=>{source.onload=resolve;source.onerror=()=>reject(Error('This phone could not decode the photo. Retake it or export it as JPEG.'));source.src=url;});
   const width=source.naturalWidth,height=source.naturalHeight;
   if(!width||!height)throw Error('Photo has invalid dimensions.');
   const canvas=document.createElement('canvas'),context=canvas.getContext('2d');
   if(!context)throw Error('Photo conversion is not available. Select a smaller PNG or JPEG.');
   for(const [maxEdge,quality] of [[1600,.82],[1600,.68],[1280,.70],[1024,.65],[800,.60]]){
    const scale=Math.min(1,maxEdge/Math.max(width,height));
    canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
    context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(source,0,0,canvas.width,canvas.height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
    if(blob&&blob.type==='image/jpeg'&&blob.size<=target)return await encodePhoto(blob);
   }
   throw Error('The photo is too detailed for this form. Retake a close, clear photo of the deficiency.');
  }finally{URL.revokeObjectURL(url);}
 }
 return {api,signIn,signOut,photo,hasSession:()=>!!sessionStorage.getItem(key)};
})();
