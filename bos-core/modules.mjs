import { createHash } from 'node:crypto';
import { requireBos as req } from './runtime.mjs';
const role = (ctx, ...roles) => ctx.requireRole(...roles);
const member = ctx => role(ctx, 'employee', 'plant', 'safety', 'owner', 'mechanic');
function text(value, code, max = 500) {
  req(typeof value === 'string' && value.trim().length && value.trim().length <= max, code);
  return value.trim();
}
const record = (s, id) => {
  req(typeof id === 'string' && Object.hasOwn(s.rows, id), 'FINDING_NOT_FOUND');
  return s.rows[id];
};
const scoped = (c, row) => {
  member(c);
  req(['plant','safety','owner'].includes(c.actor.role) || row.reporter === c.actor.userId
      || (c.actor.role === 'mechanic' && row.assignee === c.actor.userId), 'FINDING_NOT_FOUND');
  return row;
};
const photo = ref => {
  req(typeof ref === 'string' && /^fixture:[a-z0-9][a-z0-9-]{0,70}$/.test(ref), 'DEMO_PHOTO_REQUIRED');
  return ref;
};
const date = value => {
  req(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !isNaN(Date.parse(value))
    && new Date(value).toISOString().slice(0,10) === value, 'DUE_DATE_REQUIRED');
  return value;
};
const actionList = (c, s) => {
  role(c,'plant','safety','owner');
  return Object.values(s.rows).filter(r=>r.hold).map(r=>({
    id:r.id, asset:r.asset, openedAt:r.createdAt, assignee:r.assignee??null, due:r.due??null,
    status:r.status==='open'&&Object.values(r.alerts).some(Boolean)?'acknowledged':r.status,
    hold:true, acknowledgments:Object.fromEntries(Object.entries(r.alerts).map(([k,v])=>[k,Boolean(v)]))
  }));
};
const checklist = Object.freeze({
  vehicle: Object.freeze({ pass: 'GREEN', service_brake_failed: 'RED', worn_tire: 'YELLOW' }),
  stationary: Object.freeze({ pass: 'GREEN', missing_guard: 'RED' }),
  safety: Object.freeze({ pass: 'GREEN', housekeeping: 'YELLOW', restricted_access_open: 'RED' })
});
export const inspection = {
  api: 1, id: 'inspections', init: () => ({ seq: 0, requests: {}, rows: {} }),
  summary(c, s) {
    role(c,'plant','safety','owner');
    const rows = Object.values(s.rows);
    return { submitted: rows.length, openRed: rows.filter(r => r.hold).length, closed: rows.filter(r => r.status === 'closed').length, actionRequired: actionList(c,s) };
  },
  actions: {
    submit(c,s,x) {
      role(c,'employee','plant','safety');
      req(Object.hasOwn(checklist,x.type) && Object.hasOwn(checklist[x.type],x.check),'UNKNOWN_CHECK');
      const severity = checklist[x.type][x.check], asset = text(x.asset,'ASSET_REQUIRED',100), notes = text(x.notes,'NOTES_REQUIRED');
      const photos = x.photos ?? [];
      req(Array.isArray(photos) && photos.length <= 2 && (severity === 'GREEN' || photos.length > 0),'DEMO_PHOTO_REQUIRED');
      const evidence = photos.map(photo);
      req(new Set(evidence).size === evidence.length, 'DUPLICATE_EVIDENCE');
      const hash = createHash('sha256').update(JSON.stringify([x.type,x.check,asset,notes,evidence])).digest('hex');
      const key = JSON.stringify([c.actor.userId,text(x.requestId,'REQUEST_ID_REQUIRED',100)]);
      const prev = s.requests[key];
      if (prev) { req(prev.hash === hash,'REQUEST_CONFLICT'); return { id: prev.id, severity, replayed: true }; }
      const id = 'I-' + ++s.seq;
      const hold = severity === 'RED';
      s.rows[id] = { id, reporter:c.actor.userId, type:x.type, check:x.check, asset, notes, severity,
        status: hold?'open':severity==='YELLOW'?'follow-up':'recorded', evidence, hold, alerts:hold?{plant:null,safety:null}:{}, createdAt:c.time };
      s.requests[key] = {id,hash}; c.audit(hold?'inspections.red-raised':'inspections.submitted',id);
      return {id,severity,replayed:false};
    },
    get(c,s,x) { return scoped(c,record(s,x.id)); },
    actionRequired(c,s) { return actionList(c,s); },
    inbox(c,s) { role(c,'plant','safety'); return Object.values(s.rows).filter(r=>Object.hasOwn(r.alerts,c.actor.role)&&r.hold); },
    acknowledge(c,s,x) {
      role(c,'plant','safety'); const r=record(s,x.id);
      req(r.hold && Object.hasOwn(r.alerts,c.actor.role),'ALERT_NOT_OPEN');
      if(!r.alerts[c.actor.role]) { r.alerts[c.actor.role] = {actor:c.actor.userId,at:c.time}; c.audit('inspections.alert-acknowledged',r.id); }
      return r;
    },
    assign(c,s,x) {
      role(c,'plant','safety'); const r=record(s,x.id);
      req(['open','assigned'].includes(r.status),'INVALID_TRANSITION');
      req(r.alerts[c.actor.role],'ACKNOWLEDGE_BEFORE_ASSIGNING');
      const assignee=text(x.assignee,'ASSIGNEE_REQUIRED',100);
      req(['mechanic','plant','safety'].includes(c.siteRole(assignee)),'ASSIGNEE_NOT_ELIGIBLE');
      r.assignee=assignee; r.due=date(x.due); r.status='assigned'; c.audit('inspections.assigned',r.id); return r;
    },
    repair(c,s,x) {
      role(c,'mechanic','plant','safety'); const r=record(s,x.id);
      req(r.status==='assigned','INVALID_TRANSITION');
      req(r.assignee===c.actor.userId,'NOT_ASSIGNED');
      r.repair={notes:text(x.notes,'REPAIR_NOTES_REQUIRED'),photo:photo(x.photo),by:c.actor.userId,at:c.time};
      r.status='awaiting-verification'; c.audit('inspections.repair-recorded',r.id); return r;
    },
    approve(c,s,x) {
      role(c,'plant','safety'); const r=record(s,x.id);
      req(r.status==='awaiting-verification','INVALID_TRANSITION');
      req(r.repair.by!==c.actor.userId,'INDEPENDENT_APPROVAL_REQUIRED');
      r.verification={notes:text(x.notes,'VERIFICATION_NOTES_REQUIRED'),by:c.actor.userId,at:c.time};
      r.status='closed'; r.hold=false; c.audit('inspections.verified-closed',r.id); return r;
    }
  }
};
export const training = {
  api:1,id:'training',init:()=>({entries:[]}),
  summary(c,s){role(c,'plant','safety','owner'); return {practiceCompletions:s.entries.length};},
  actions:{
    complete(c,s,x){
      role(c,'employee'); req(x.lesson==='field-safety-refresher' && x.answer==='hold-and-report' && x.reviewed===true,'REFRESHER_INCOMPLETE');
      const prior=s.entries.find(r=>r.employee===c.actor.userId && r.lesson===x.lesson);
      if(prior)return prior;
      const r={lesson:x.lesson,employee:c.actor.userId,at:c.time,practiceOnly:true};s.entries.push(r);c.audit('training.practice-completed',x.lesson);return r;
    },
    mine(c,s){member(c);return s.entries.filter(e=>e.employee===c.actor.userId);}
  }
};
export const shift = {
  api:1,id:'shift',init:()=>({rows:[]}),
  actions:{
    checkIn(c,s){member(c);const last=s.rows.findLast(r=>r.employee===c.actor.userId);if(last&&!last.end)return last;
      const r={employee:c.actor.userId,start:c.time,end:null};s.rows.push(r);c.audit('shift.checked-in');return r;
    },
    checkOut(c,s){member(c);const last=s.rows.findLast(r=>r.employee===c.actor.userId);req(last&&!last.end,'NO_OPEN_SHIFT');last.end=c.time;c.audit('shift.checked-out');return last;}
  }
};
export const dashboard = {
  api:1,id:'dashboard',init:()=>({}),
  actions:{overview(c){role(c,'plant','safety','owner');const result={site:c.actor.siteId};
    for(const id of ['inspections','training']) {
      try {result[id]=c.summary(id);} catch(e){ if(e.code!=='MODULE_DISABLED')throw e; result[id]=null; }
    }
    return result;
  }}
};
