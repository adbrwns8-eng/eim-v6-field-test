'use strict';
window.BOSInspectionRecovery = (() => {
 const key='bosB23PendingInspectionV1';
 const maxAge=12*60*60*1000;
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 function clear(id) {
  try {
   if(id===undefined || JSON.parse(sessionStorage.getItem(key)||'null')?.id===id) sessionStorage.removeItem(key);
  } catch {}
 }
 function read(mode){
  let raw;
  try { raw=JSON.parse(sessionStorage.getItem(key)||'null'); }
  catch { clear(); return null; }
  if(!raw) return null;
  const age=Date.now()-raw.at;
  if(!uuid.test(raw.id)||!Number.isFinite(raw.at)||age<0||age>maxAge){clear();return null;}
  if(raw.mode!==mode)return {otherMode:raw.mode==='vehicle'?'vehicle':'plant'};
  return {id:raw.id};
 }
 function remember(mode,id) {
  if(!uuid.test(id)||!['vehicle','plant'].includes(mode))return false;
  try {
   sessionStorage.setItem(key,JSON.stringify({id,at:Date.now(),mode}));
   return true;
  } catch {return false;}
 }
 async function submit(api,pending,checkFirst=false) {
  if(checkFirst){
   const status=await api('receipt',{request_id:pending.request_id});
   if(status.receipt)return status.receipt;
  }
  return api('submit',pending);
 }
 return {read,remember,clear,submit};
})();
