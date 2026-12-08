-- Apply after b23_manager_workflow.sql and b23_safety_triage.sql.
-- Historical records do not inherit an asset's current facility.
-- Legacy source mine/org fields must be approved as reporting-time data before hosted application.
-- No changes are made to original legacy rows, and unproven records are retained in quarantine.
alter table b23_workflow.inspections
 add column reporting_mine_id uuid references public.mines(id),
 add column reporting_organization_id uuid,
 add column reporting_asset_code text,
 add column reporting_asset_description text,
 add constraint b23_inspections_reporting_pair check ((reporting_mine_id is null)=(reporting_organization_id is null));
alter table b23_workflow.findings
 add column reporting_mine_id uuid references public.mines(id),
 add column reporting_organization_id uuid,
 add column reporting_asset_code text,
 add column reporting_asset_description text,
 add constraint b23_findings_reporting_pair check ((reporting_mine_id is null)=(reporting_organization_id is null));
create index b23_inspections_reporting_idx on b23_workflow.inspections(reporting_organization_id,reporting_mine_id);
create index b23_findings_reporting_idx on b23_workflow.findings(reporting_organization_id,reporting_mine_id);

-- The original legacy finding can supply both historical fields. Existing native
-- findings/inspections did not freeze the organization; neither live membership
-- nor the separate triage mine alone is admissible evidence. Leave them unmapped.
do $$
begin
 if to_regclass('public.findings') is not null then
  execute $backfill$
   update b23_workflow.findings dest
   set reporting_mine_id=m.id,
       reporting_organization_id=(to_jsonb(m)->>'organization_id')::uuid,
       reporting_asset_code=nullif(to_jsonb(src)->>'asset_code',''),
       reporting_asset_description=nullif(to_jsonb(src)->>'asset_description','')
   from public.findings src join public.mines m
    on to_jsonb(src)->>'mine_id'=m.id::text
    and to_jsonb(src)->>'organization_id'=to_jsonb(m)->>'organization_id'
   where src.id=dest.source_id
   and coalesce(to_jsonb(src)->>'vehicle_asset_id',to_jsonb(src)->>'equipment_id')=dest.asset_id::text
   and (to_jsonb(src)->>'vehicle_asset_id' is null or to_jsonb(src)->>'equipment_id' is null
        or to_jsonb(src)->>'vehicle_asset_id'=to_jsonb(src)->>'equipment_id')
  $backfill$;
 end if;
end $$;

create function b23_workflow.freeze_reporting_ownership() returns trigger
language plpgsql set search_path='' as $$
begin
 if tg_op='INSERT' then
  if new.reporting_mine_id is null or new.reporting_organization_id is null then
   raise exception 'New records require a reporting ownership snapshot';
  end if;
  return new;
 end if;
 if (new.reporting_mine_id,new.reporting_organization_id,new.reporting_asset_code,new.reporting_asset_description)
    is distinct from
    (old.reporting_mine_id,old.reporting_organization_id,old.reporting_asset_code,old.reporting_asset_description) then
  raise exception 'Reporting ownership is immutable; reviewed reconciliation required';
 end if;
 return new;
end $$;
create trigger b23_inspection_reporting_immutable before insert or update of reporting_mine_id,reporting_organization_id,reporting_asset_code,reporting_asset_description
 on b23_workflow.inspections for each row execute function b23_workflow.freeze_reporting_ownership();
create trigger b23_finding_reporting_immutable before insert or update of reporting_mine_id,reporting_organization_id,reporting_asset_code,reporting_asset_description
 on b23_workflow.findings for each row execute function b23_workflow.freeze_reporting_ownership();

create function b23_workflow.reporting_scope(e jsonb, report_mine uuid, report_org uuid) returns boolean
language sql stable set search_path='' as $$
 select exists(select 1 from public.mines m join b23_workflow.members s on s.mine_id=m.id
 where m.id=report_mine and s.employee_id=(e->>'id')::uuid
 and report_org::text=e->>'organization_id' and to_jsonb(m)->>'organization_id'=report_org::text
 and coalesce((to_jsonb(m)->>'active')::boolean,false))
$$;
revoke all on function b23_workflow.freeze_reporting_ownership(),b23_workflow.reporting_scope(jsonb,uuid,uuid) from public,anon,authenticated;
grant execute on function b23_workflow.reporting_scope(jsonb,uuid,uuid) to service_role;


create or replace function b23_workflow.view_finding(f b23_workflow.findings, actor jsonb) returns jsonb language sql stable as $$
 select to_jsonb(f)||jsonb_build_object(
 'asset',jsonb_build_object('code',coalesce(f.reporting_asset_code,f.asset_id::text),'description',f.reporting_asset_description,
   'mine_id',f.reporting_mine_id,'mine_name',(select to_jsonb(m)->>'name' from public.mines m where m.id=f.reporting_mine_id)),
 'restriction',case when f.state='closed' then 'Verified closed' when f.severity='high' then 'RED — DO NOT OPERATE' else 'Restricted pending corrective review' end,
 'capabilities',jsonb_build_object(
  'ack',b23_workflow.manager(actor) and f.state<>'closed' and f.acknowledged_by is null,
  'assign',b23_workflow.manager(actor) and f.acknowledged_by is not null and f.state in ('new','assigned'),
  'plan',b23_workflow.manager(actor) and f.state='assigned' and f.assigned_to=(actor->>'id')::uuid,
  'complete',b23_workflow.manager(actor) and f.state='assigned' and f.assigned_to=(actor->>'id')::uuid and f.plan is not null,
  'verify',b23_workflow.manager(actor) and f.state='awaiting_verification' and f.completed_by<>(actor->>'id')::uuid,
  'comment',b23_workflow.manager(actor) and f.state<>'closed'),
 'comments',(select coalesce(jsonb_agg(to_jsonb(c) order by c.id),'[]') from b23_workflow.comments c where c.finding_id=f.id),
 'evidence',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'kind',p.kind,'actor_id',p.actor_id,'taken_by',p.taken_by,'note',p.note,'work_revision',p.work_revision,'mime',p.mime,'data_base64',encode(p.bytes,'base64')) order by p.created_at),'[]') from b23_workflow.evidence p where p.finding_id=f.id),
 'history',(select coalesce(jsonb_agg(to_jsonb(h) order by h.id),'[]') from b23_workflow.events h where h.finding_id=f.id))
$$;

create or replace function b23_workflow.import_open(actor jsonb) returns integer language plpgsql as $$
declare raw jsonb; a b23_workflow.assets; report_mine uuid; report_org uuid; n integer:=0; busy boolean; inserted uuid;
begin
 if not b23_workflow.manager(actor) then return 0;end if;
 if to_regclass('public.findings') is null or to_regclass('public.corrective_actions') is null then raise exception 'Historical source contract unavailable; action count unavailable';end if;
 for raw in execute 'select to_jsonb(f) from public.findings f' loop
  if raw->>'status' in ('closed','cancelled') then continue;end if;
  if nullif(raw->>'organization_id','') is null then raise exception 'Historical organization data incomplete; action count unavailable';end if;
  if raw->>'organization_id' is distinct from actor->>'organization_id' then continue;end if;
  if nullif(raw->>'status','') is null or nullif(raw->>'id','') is null or nullif(raw->>'description','') is null then raise exception 'Historical source data incomplete; reconcile before use';end if;
  -- Unknown historical mine does not make today's asset location the owner.
  select m.id,(to_jsonb(m)->>'organization_id')::uuid into report_mine,report_org from public.mines m
   where m.id::text=raw->>'mine_id' and to_jsonb(m)->>'organization_id'=raw->>'organization_id';
  if not found then n:=n+1;continue;end if;
  if not b23_workflow.reporting_scope(actor,report_mine,report_org) then continue;end if;
  if raw->>'vehicle_asset_id' is not null and raw->>'equipment_id' is not null and raw->>'vehicle_asset_id'<>raw->>'equipment_id' then raise exception 'Historical asset mapping is ambiguous';end if;
  select * into a from b23_workflow.assets where id::text=coalesce(raw->>'vehicle_asset_id',raw->>'equipment_id');
  if not found then raise exception 'Historical facility mapping incomplete; action count unavailable';end if;
  if exists(select 1 from b23_workflow.findings f where f.source_id=(raw->>'id')::uuid) then
   if not exists(select 1 from b23_workflow.findings f where f.source_id=(raw->>'id')::uuid
      and f.reporting_mine_id=report_mine and f.reporting_organization_id=report_org and f.asset_id=a.id) then n:=n+1;end if;
   continue;
  end if;
  if raw->>'status'<>'open' then n:=n+1;continue;end if;
  busy:=false;
  if to_regclass('public.corrective_actions') is not null then
   execute 'select exists(select 1 from public.corrective_actions c where to_jsonb(c)->>''finding_id''=$1 and coalesce(to_jsonb(c)->>''status'','''') not in (''verified'',''closed'',''cancelled''))' into busy using raw->>'id';
  end if;
  if busy then n:=n+1;continue;end if;
  insert into b23_workflow.findings(id,source_id,asset_id,description,severity,reporting_mine_id,reporting_organization_id,reporting_asset_code,reporting_asset_description)
   values((raw->>'id')::uuid,(raw->>'id')::uuid,a.id,coalesce(raw->>'description','Historical deficiency'),
    case when lower(coalesce(raw->>'instruction_level',''))='red' or lower(coalesce(raw->>'current_severity','')) in ('high','critical') then 'high' else 'moderate' end,
    report_mine,report_org,nullif(raw->>'asset_code',''),nullif(raw->>'asset_description',''))
   on conflict do nothing returning id into inserted;
  if inserted is not null then
   insert into b23_workflow.events(finding_id,actor_id,event,detail) values(inserted,(actor->>'id')::uuid,'legacy_intake',
    jsonb_build_object('reporting_mine_id',report_mine,'reporting_organization_id',report_org));
  end if;
 end loop;
 return n;
end $$;

create or replace function public.b23_manager_workflow_core_v1(p_action text,p_token text default null,p_data jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare actor jsonb; target jsonb; f b23_workflow.findings; a b23_workflow.assets;
 i b23_workflow.inspections; answer jsonb; picture bytea; result jsonb; rows jsonb;
 key text; allowed text[]; assigned uuid; start_time timestamptz; finish_time timestamptz; legacy_busy integer; changed_rows integer; report_org uuid;
begin
 if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Object data required'; end if;
 if p_action='login' then return public.b23_onboarding('login',null,p_data); end if;
 select to_jsonb(e) into actor from b23_private.sessions s join public.employees e on e.id=s.employee_id
 where s.token_hash=encode(extensions.digest(coalesce(p_token,''),'sha256'),'hex') and s.expires_at>clock_timestamp() and e.active;
 if actor is null then raise exception using errcode='28000',message='Sign in again'; end if;
 if p_action='logout' then return public.b23_onboarding('logout',p_token,'{}'); end if;
 if nullif(actor->>'organization_id','') is null then raise exception using errcode='42501',message='Organization enrollment required'; end if;
 allowed:=case p_action
  when 'home' then array[]::text[] when 'assets' then array[]::text[]
  when 'submit' then array['asset_id','request_id','answers'] when 'acknowledge' then array['inspection_id']
  when 'get' then array['id'] when 'ack' then array['id','revision']
  when 'comment' then array['id','revision','body'] when 'assign' then array['id','revision','assignee_id','starts_at','due_at']
  when 'plan' then array['id','revision','plan','controls','starts_at','due_at']
  when 'evidence' then array['id','revision','kind','mime','data_base64','taken_by','note']
  when 'complete' then array['id','revision','completion'] when 'verify' then array['id','revision','decision','body']
  else null end;
 if allowed is null then raise exception 'Unknown action'; end if;
 for key in select jsonb_object_keys(p_data) loop
  if not key=any(allowed) then raise exception 'Unexpected field'; end if;
 end loop;
 if p_action='assets' then
  select coalesce(jsonb_agg(to_jsonb(x)),'[]') into result from b23_workflow.assets x where b23_workflow.scope(actor,x.id);
  return result;
 end if;
 if p_action='submit' then
  if nullif(p_data->>'request_id','') is null then raise exception 'Submission request ID required';end if;
  perform pg_advisory_xact_lock(hashtextextended((actor->>'id')||((p_data->>'request_id')::uuid)::text,0));
  select * into i from b23_workflow.inspections where reporter_id=(actor->>'id')::uuid and request_id=(p_data->>'request_id')::uuid;
  if found then
   if not b23_workflow.reporting_scope(actor,i.reporting_mine_id,i.reporting_organization_id) then
    raise exception using errcode='42501',message='Inspection unavailable';
   end if;
   if i.asset_id is distinct from (p_data->>'asset_id')::uuid or i.answers is distinct from p_data->'answers' then raise exception 'Submission retry differs'; end if;
  else
   -- Lock asset while capturing ownership; later movements govern only future submissions.
   select * into a from b23_workflow.assets where id=(p_data->>'asset_id')::uuid for share;
   if not found then raise exception using errcode='42501',message='Asset unavailable'; end if;
   select (to_jsonb(m)->>'organization_id')::uuid into report_org from public.mines m where m.id=a.mine_id;
   if not b23_workflow.reporting_scope(actor,a.mine_id,report_org) then raise exception using errcode='42501',message='Asset unavailable';end if;
   if jsonb_typeof(p_data->'answers') is distinct from 'array' or jsonb_array_length(p_data->'answers')<>(case when a.kind='vehicle' then 16 else 1 end) then raise exception 'Complete every inspection item'; end if;
   insert into b23_workflow.inspections(reporter_id,asset_id,request_id,answers,reporting_mine_id,reporting_organization_id,reporting_asset_code,reporting_asset_description)
    values((actor->>'id')::uuid,a.id,(p_data->>'request_id')::uuid,p_data->'answers',a.mine_id,report_org,a.code,a.description) returning * into i;
   for answer in select value from jsonb_array_elements(i.answers) loop
    if answer->>'status' not in ('pass','deficient','na') or answer->>'status' is null then raise exception 'Invalid inspection answer'; end if;
    if answer->>'status'='deficient' then
     if length(btrim(coalesce(answer->>'description','')))<1 or length(answer->>'description')>4000 then raise exception 'Deficiency description required'; end if;
     picture:=b23_workflow.photo(answer);
     -- No automated severity downgrade: new deficiencies remain RED until reviewed.
     insert into b23_workflow.findings(inspection_id,reporter_id,asset_id,description,severity,reporting_mine_id,reporting_organization_id,reporting_asset_code,reporting_asset_description)
      values(i.id,i.reporter_id,a.id,answer->>'description','high',i.reporting_mine_id,i.reporting_organization_id,i.reporting_asset_code,i.reporting_asset_description) returning * into f;
     insert into b23_workflow.evidence(finding_id,actor_id,work_revision,kind,mime,bytes,taken_by)
      values(f.id,i.reporter_id,f.work_revision,'before',answer->>'mime',picture,coalesce(actor->>'first_name','Employee'));
     insert into b23_workflow.events(finding_id,actor_id,event,detail)
      values(f.id,i.reporter_id,'submitted',jsonb_build_object('reporting_mine_id',i.reporting_mine_id,'reporting_organization_id',i.reporting_organization_id));
    end if;
   end loop;
  end if;
  return jsonb_build_object('inspection_id',i.id,'findings',(select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'number',x.number,'description',x.description,'restriction','RED — DO NOT OPERATE')),'[]') from b23_workflow.findings x where x.inspection_id=i.id));
 end if;
 if p_action='acknowledge' then
  select * into i from b23_workflow.inspections where id=(p_data->>'inspection_id')::uuid and reporter_id=(actor->>'id')::uuid and b23_workflow.reporting_scope(actor,reporting_mine_id,reporting_organization_id) for update;
  if not found then raise exception using errcode='42501',message='Inspection unavailable'; end if;
  for f in select * from b23_workflow.findings where inspection_id=i.id and reporting_mine_id=i.reporting_mine_id and reporting_organization_id=i.reporting_organization_id and employee_acknowledged_at is null for update loop
   update b23_workflow.findings set employee_acknowledged_at=clock_timestamp() where id=f.id;
   insert into b23_workflow.events(finding_id,actor_id,event) values(f.id,i.reporter_id,'employee_acknowledged');
  end loop;
  return '{"ok":true}';
 end if;
 if p_action='home' then
  legacy_busy:=b23_workflow.import_open(actor);
  -- Unmapped native records are never reported to a tenant. Their owner has
  -- not been established; a global count/boolean would expose cross-tenant state.
  select coalesce(jsonb_agg(to_jsonb(x)||jsonb_build_object('asset_code',coalesce(x.reporting_asset_code,x.asset_id::text)) order by x.created_at desc),'[]') into rows
   from b23_workflow.findings x
   where b23_workflow.reporting_scope(actor,x.reporting_mine_id,x.reporting_organization_id) and (b23_workflow.manager(actor) or x.reporter_id=(actor->>'id')::uuid);
  return jsonb_build_object('user',jsonb_build_object('id',actor->>'id','name',concat_ws(' ',actor->>'first_name',actor->>'last_name'),'role',actor->>'role','can_manage',b23_workflow.manager(actor)),
   'inspections',(select coalesce(jsonb_agg(jsonb_build_object('id',s.id,'submitted_at',s.submitted_at,'asset_code',coalesce(s.reporting_asset_code,s.asset_id::text),'finding_count',(select count(*) from b23_workflow.findings history_finding where history_finding.inspection_id=s.id and history_finding.reporting_mine_id=s.reporting_mine_id and history_finding.reporting_organization_id=s.reporting_organization_id)) order by s.submitted_at desc),'[]') from b23_workflow.inspections s where b23_workflow.reporting_scope(actor,s.reporting_mine_id,s.reporting_organization_id) and (b23_workflow.manager(actor) or s.reporter_id=(actor->>'id')::uuid)),
   'findings',rows,'legacy_reconciliation_required',legacy_busy,'action_required',case when legacy_busy>0 then null else (select count(*) from jsonb_array_elements(rows) x where x->>'state'<>'closed' and b23_workflow.manager(actor) and
    (x->>'state'='new' or x->>'assigned_to'=actor->>'id' and x->>'state'='assigned' or x->>'state'='awaiting_verification' and x->>'completed_by'<>actor->>'id')) end,
   'assignees',(select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'name',concat_ws(' ',e.first_name,e.last_name),'mine_id',m.mine_id)),'[]') from public.employees e join b23_workflow.members m on m.employee_id=e.id
    where b23_workflow.manager(actor) and e.active and b23_workflow.manager(to_jsonb(e)) and to_jsonb(e)->>'organization_id'=actor->>'organization_id'
     and exists(select 1 from b23_workflow.members own where own.employee_id=(actor->>'id')::uuid and own.mine_id=m.mine_id)));
 end if;
 select * into f from b23_workflow.findings where id=(p_data->>'id')::uuid and b23_workflow.reporting_scope(actor,reporting_mine_id,reporting_organization_id)
  and (b23_workflow.manager(actor) or reporter_id=(actor->>'id')::uuid) for update;
 if not found then raise exception using errcode='42501',message='Finding unavailable'; end if;
 if p_action='get' then return b23_workflow.view_finding(f,actor); end if;
 if not b23_workflow.manager(actor) then raise exception using errcode='42501',message='Manager authorization required'; end if;
 if f.state='closed' then raise exception 'Closed findings are immutable'; end if;
 if (p_data->>'revision')::integer is distinct from f.revision then raise exception using errcode='40001',message='Finding changed; refresh before editing'; end if;
 if p_action='ack' and f.acknowledged_by is null then
  update b23_workflow.findings set acknowledged_by=(actor->>'id')::uuid where id=f.id;
 elsif p_action='comment' then
  if length(btrim(coalesce(p_data->>'body','')))<1 or length(p_data->>'body')>4000 then raise exception 'Comment required (up to 4000 characters)'; end if;
  insert into b23_workflow.comments(finding_id,actor_id,body) values(f.id,(actor->>'id')::uuid,btrim(p_data->>'body'));
 elsif p_action in ('assign','plan') and f.acknowledged_by is not null and f.state in ('new','assigned') then
  start_time:=(p_data->>'starts_at')::timestamptz; finish_time:=(p_data->>'due_at')::timestamptz;
  if start_time is null or finish_time is null or finish_time<start_time then raise exception 'Valid start and deadline required'; end if;
  if p_action='assign' then
   assigned:=(p_data->>'assignee_id')::uuid;
   select to_jsonb(e) into target from public.employees e where e.id=assigned and e.active and b23_workflow.manager(to_jsonb(e)) and to_jsonb(e)->>'organization_id'=actor->>'organization_id' and b23_workflow.reporting_scope(to_jsonb(e),f.reporting_mine_id,f.reporting_organization_id);
   if target is null then raise exception using errcode='42501',message='Assignee is not authorized for this facility'; end if;
   update b23_workflow.findings set assigned_to=assigned,state='assigned',starts_at=start_time,due_at=finish_time,
    work_revision=work_revision+1,plan=null,completion=null,completed_by=null where id=f.id;
  else
   if f.assigned_to is distinct from (actor->>'id')::uuid or nullif(btrim(p_data->>'plan'),'') is null or nullif(btrim(p_data->>'controls'),'') is null then raise exception 'Assigned manager, plan and controls required'; end if;
   if length(p_data->>'plan')>4000 or length(p_data->>'controls')>4000 then raise exception 'Plan too long'; end if;
   update b23_workflow.findings set plan=p_data->>'plan',controls=p_data->>'controls',starts_at=start_time,due_at=finish_time where id=f.id;
  end if;
 elsif p_action='evidence' and f.state='assigned' and f.assigned_to=(actor->>'id')::uuid then
  if p_data->>'kind' not in ('before','after') or nullif(btrim(p_data->>'taken_by'),'') is null then raise exception 'Photo type and photographer required'; end if;
  picture:=b23_workflow.photo(p_data);
  insert into b23_workflow.evidence(finding_id,actor_id,work_revision,kind,mime,bytes,taken_by,note)
   values(f.id,(actor->>'id')::uuid,f.work_revision,p_data->>'kind',p_data->>'mime',picture,p_data->>'taken_by',coalesce(p_data->>'note',''));
 elsif p_action='complete' and f.state='assigned' and f.assigned_to=(actor->>'id')::uuid and f.plan is not null then
  if nullif(btrim(p_data->>'completion'),'') is null then raise exception 'Repair description required'; end if;
  if not exists(select 1 from b23_workflow.evidence e where e.finding_id=f.id and e.work_revision=f.work_revision and e.kind='after' and e.actor_id=f.assigned_to) then raise exception 'Current After Repair photo required'; end if;
  update b23_workflow.findings set state='awaiting_verification',completion=p_data->>'completion',completed_by=(actor->>'id')::uuid where id=f.id;
 elsif p_action='verify' and f.state='awaiting_verification' and f.completed_by<>(actor->>'id')::uuid then
  if p_data->>'decision' not in ('approved','rejected') or nullif(btrim(p_data->>'body'),'') is null then raise exception 'Verification decision and comment required'; end if;
  insert into b23_workflow.comments(finding_id,actor_id,body) values(f.id,(actor->>'id')::uuid,p_data->>'body');
  update b23_workflow.findings set state=case when p_data->>'decision'='approved' then 'closed' else 'assigned' end,
   work_revision=work_revision+case when p_data->>'decision'='rejected' then 1 else 0 end where id=f.id;
 else raise exception using errcode='42501',message='Action unavailable for this manager or state';
 end if;
 update b23_workflow.findings set revision=revision+1 where id=f.id returning * into f;
 if f.source_id is not null then
  execute 'update public.findings set status=(jsonb_populate_record(null::public.findings,$1)).status
   where id=$2 and to_jsonb(findings)->>''organization_id''=$3
   and coalesce(to_jsonb(findings)->>''vehicle_asset_id'',to_jsonb(findings)->>''equipment_id'')=$4
   and to_jsonb(findings)->>''mine_id''=$5
   and (to_jsonb(findings)->>''vehicle_asset_id'' is null or to_jsonb(findings)->>''equipment_id'' is null
      or to_jsonb(findings)->>''vehicle_asset_id''=to_jsonb(findings)->>''equipment_id'')
   and to_jsonb(findings)->>''status''<>''closed'''
   using jsonb_build_object('status',case f.state when 'new' then 'open' when 'awaiting_verification' then 'pending_verification' else f.state end),f.source_id,f.reporting_organization_id::text,f.asset_id::text,f.reporting_mine_id::text;
  get diagnostics changed_rows = row_count;
  if changed_rows<>1 then raise exception 'Historical finding changed scope or state; reconcile before editing'; end if;
 end if;
 insert into b23_workflow.events(finding_id,actor_id,event,detail) values(f.id,(actor->>'id')::uuid,p_action,p_data-'data_base64');
 return b23_workflow.view_finding(f,actor);
end $$;

create or replace function public.b23_manager_workflow(p_action text,p_token text default null,p_data jsonb default '{}')
returns jsonb language plpgsql security invoker set search_path='' as $$
declare actor jsonb; result jsonb; receipt jsonb; report jsonb; x record; triage_row b23_workflow.safety_triage;
 prior boolean; reported text; suggested text; final text; routing text; roles_count integer; alert_id uuid; changed integer; additional bytea;
begin
 if p_action not in ('submit','acknowledge','receipt','red_alerts','red_alert_ack','get') then
  return public.b23_manager_workflow_core_v1(p_action,p_token,p_data);
 end if;
 if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Object data required'; end if;
 select to_jsonb(e) into actor from b23_private.sessions s join public.employees e on e.id=s.employee_id
 where s.token_hash=encode(extensions.digest(coalesce(p_token,''),'sha256'),'hex') and s.expires_at>clock_timestamp() and e.active;
 if actor is null then raise exception using errcode='28000',message='Sign in again'; end if;
 if nullif(actor->>'organization_id','') is null then raise exception using errcode='42501',message='Organization enrollment required'; end if;
 -- Owner is an updates-only role, even when assigned to a facility.
 if p_action in ('submit','acknowledge') and lower(btrim(coalesce(actor->>'role','')))='owner' then
  raise exception using errcode='42501',message='Owners cannot submit or acknowledge inspections';
 end if;
 if p_action='acknowledge' then return public.b23_manager_workflow_core_v1(p_action,p_token,p_data);end if;
 if p_action='receipt' then
  if p_data-'request_id'<>'{}'::jsonb or nullif(p_data->>'request_id','') is null then raise exception 'Request ID required';end if;
  select jsonb_build_object('inspection_id',i.id,'findings',coalesce((
   select jsonb_agg(jsonb_build_object('id',f.id,'safety_level',coalesce(s.final,'red'),
      'red_alert_routing',s.routing_status) order by f.number)
   from b23_workflow.findings f left join b23_workflow.safety_triage s on s.finding_id=f.id
   where f.inspection_id=i.id and f.reporting_mine_id=i.reporting_mine_id and f.reporting_organization_id=i.reporting_organization_id),'[]'::jsonb)) into receipt
  from b23_workflow.inspections i where i.reporter_id=(actor->>'id')::uuid
   and i.request_id=(p_data->>'request_id')::uuid and b23_workflow.reporting_scope(actor,i.reporting_mine_id,i.reporting_organization_id);
  return jsonb_build_object('receipt',receipt);
 end if;
 if p_action='get' then
  result:=public.b23_manager_workflow_core_v1(p_action,p_token,p_data);
  select * into triage_row from b23_workflow.safety_triage where finding_id=(result->>'id')::uuid;
  if found then result:=result||jsonb_build_object('safety_level',case when result->>'state'='closed' then 'green' else triage_row.final end,
   'reported_level',triage_row.reported,'suggested_level',triage_row.suggested,'red_alert_routing',triage_row.routing_status);end if;
  if not b23_workflow.manager(actor) then
   result:=result||jsonb_build_object('history',(select coalesce(jsonb_agg(value||jsonb_build_object('detail',(value->'detail')-'recipient_ids') order by ord),'[]')
    from jsonb_array_elements(result->'history') with ordinality as h(value,ord) where value->>'event'<>'red_alert_acknowledged'));
  end if;
  return result;
 end if;
 if p_action in ('red_alerts','red_alert_ack') then
  if (p_action='red_alerts' and p_data<>'{}'::jsonb) or (p_action='red_alert_ack' and (p_data-'id')<>'{}'::jsonb) then
   raise exception 'Unexpected field'; end if;
  if not b23_workflow.red_recipient(actor) then
   if p_action='red_alerts' then return '{"can_view":false,"alerts":[]}';end if;
   raise exception using errcode='42501',message='Alert unavailable';
  end if;
  if p_action='red_alerts' then
   select coalesce(jsonb_agg(to_jsonb(s) order by (s.acknowledged_at is not null),s.created_at),'[]') into result
   from (select r.id,r.finding_id,r.created_at,r.acknowledged_at,f.number,f.description,m.name as mine_name,
      f.state,t.routing_status
     from b23_workflow.red_alerts r join b23_workflow.safety_triage t on t.finding_id=r.finding_id
     join b23_workflow.findings f on f.id=t.finding_id join public.mines m on m.id=t.mine_id
     join b23_workflow.members membership on membership.mine_id=m.id and membership.employee_id=r.recipient_id
     where r.recipient_id=(actor->>'id')::uuid and r.recipient_role=actor->>'role' and m.active
     and f.reporting_mine_id=t.mine_id and b23_workflow.reporting_scope(actor,f.reporting_mine_id,f.reporting_organization_id)
     order by (r.acknowledged_at is not null),r.created_at limit 100) s;
   return jsonb_build_object('can_view',true,'alerts',result);
  end if;
  select r.id into alert_id from b23_workflow.red_alerts r
   join b23_workflow.safety_triage t on t.finding_id=r.finding_id join public.mines m on m.id=t.mine_id
   join b23_workflow.findings f on f.id=t.finding_id
   join b23_workflow.members membership on membership.mine_id=m.id and membership.employee_id=r.recipient_id
   where r.id=(p_data->>'id')::uuid and r.recipient_id=(actor->>'id')::uuid and r.recipient_role=actor->>'role' and m.active
   and f.reporting_mine_id=t.mine_id and b23_workflow.reporting_scope(actor,f.reporting_mine_id,f.reporting_organization_id);
  if not found then raise exception using errcode='42501',message='Alert unavailable';end if;
  update b23_workflow.red_alerts set acknowledged_at=clock_timestamp() where id=alert_id and acknowledged_at is null;
  get diagnostics changed=row_count;
  if changed=1 then
   insert into b23_workflow.events(finding_id,actor_id,event,detail)
   select finding_id,recipient_id,'red_alert_acknowledged',jsonb_build_object('alert_id',id,'role',recipient_role) from b23_workflow.red_alerts where id=alert_id;
  end if;
  return '{"ok":true}';
 end if;

 -- Use the core's existing per-reporter/request lock and distinguish already-recorded legacy requests.
 if nullif(p_data->>'request_id','') is not null then
  perform pg_advisory_xact_lock(hashtextextended((actor->>'id')||((p_data->>'request_id')::uuid)::text,0));
 end if;
 select exists(select 1 from b23_workflow.inspections where reporter_id=(actor->>'id')::uuid and request_id=(p_data->>'request_id')::uuid) into prior;
 result:=public.b23_manager_workflow_core_v1(p_action,p_token,p_data);
 if not prior then
  -- Finding numbers retain the insert order used by the core for deficient answers.
  for x in
   select f.id,f.reporting_mine_id as mine_id,f.reporting_organization_id,v.answer from
    (select id,reporting_mine_id,reporting_organization_id,row_number() over(order by number) as n from b23_workflow.findings where inspection_id=(result->>'inspection_id')::uuid) f
   join
    (select answer,row_number() over(order by ord) as n from jsonb_array_elements(p_data->'answers') with ordinality as entries(answer,ord) where answer->>'status'='deficient') v using(n)
  loop
   report:=x.answer;
   if report ? 'supporting_photo' then
    if jsonb_typeof(report->'supporting_photo') is distinct from 'object' then raise exception 'Optional supporting photo is invalid';end if;
    if ((report->'supporting_photo')-'mime'-'data_base64')<>'{}'::jsonb then raise exception 'Optional supporting photo has unexpected fields';end if;
    additional:=b23_workflow.photo(report->'supporting_photo');
    insert into b23_workflow.evidence(finding_id,actor_id,work_revision,kind,mime,bytes,taken_by,note)
    values(x.id,(actor->>'id')::uuid,1,'before',report->'supporting_photo'->>'mime',additional,coalesce(actor->>'first_name','Employee'),'Supporting inspection photo');
   end if;
   -- Existing clients omit reported_level; preserve their all-RED behavior until reviewed.
   reported:=coalesce(report->>'reported_level','red');
   if reported not in ('red','orange','yellow') then raise exception 'Choose RED, ORANGE, or YELLOW for each deficiency';end if;
   suggested:=b23_workflow.suggest_safety_level(report->>'description');
   final:=case when 'red' in (reported,suggested) then 'red'
     when 'orange' in (reported,suggested) then 'orange' else 'yellow' end;
   insert into b23_workflow.safety_triage(finding_id,mine_id,reported,suggested,final,routing_status)
   values(x.id,x.mine_id,reported,suggested,final,case when final='red' then 'unrouted' else 'not_required' end);
   if final='red' then
    insert into b23_workflow.red_alerts(finding_id,recipient_id,recipient_role)
    select x.id,e.id,to_jsonb(e)->>'role' from public.employees e
     join b23_workflow.members m on m.employee_id=e.id and m.mine_id=x.mine_id
     where e.active and b23_workflow.red_recipient(to_jsonb(e)) and to_jsonb(e)->>'organization_id'=x.reporting_organization_id::text;
    select count(distinct recipient_role) into roles_count from b23_workflow.red_alerts where finding_id=x.id;
    routing:=case roles_count when 0 then 'unrouted' when 1 then 'partial' else 'in_app' end;
    update b23_workflow.safety_triage set routing_status=routing where finding_id=x.id;
   else
    routing:='not_required';
    update b23_workflow.findings set severity='moderate' where id=x.id;
   end if;
   insert into b23_workflow.events(finding_id,actor_id,event,detail) values(x.id,(actor->>'id')::uuid,'safety_triaged',
    jsonb_build_object('reported_level',reported,'suggested_level',suggested,'final_level',final,'routing_status',routing,'mine_id',x.mine_id,'reporting_organization_id',x.reporting_organization_id,
     'recipient_ids',(select coalesce(jsonb_agg(recipient_id order by recipient_id),'[]') from b23_workflow.red_alerts where finding_id=x.id)));
  end loop;
 end if;
 select coalesce(jsonb_agg(entry||jsonb_build_object('safety_level',coalesce(s.final,'red'),
  'reported_level',s.reported,'suggested_level',s.suggested,'red_alert_routing',s.routing_status,
  'restriction',case when s.final in ('orange','yellow') then 'Restricted pending corrective review' else 'RED — DO NOT OPERATE' end) order by ord),'[]') into receipt
 from jsonb_array_elements(result->'findings') with ordinality as finding(entry,ord)
 left join b23_workflow.safety_triage s on s.finding_id=(entry->>'id')::uuid;
 return result||jsonb_build_object('findings',receipt);
end $$;
