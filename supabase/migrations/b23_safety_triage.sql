-- Additive Build 23 safety triage. Does not clear an operational hold or deliver external messages.
-- This migration must follow b23_manager_workflow.sql.
create table b23_workflow.safety_triage (
 finding_id uuid primary key references b23_workflow.findings(id),
 mine_id uuid not null references public.mines(id),
 reported text not null check(reported in ('red','orange','yellow')),
 suggested text not null check(suggested in ('red','orange','yellow')),
 final text not null check(final in ('red','orange','yellow')),
 routing_status text not null check(routing_status in ('not_required','in_app','partial','unrouted')),
 created_at timestamptz not null default clock_timestamp()
);
create table b23_workflow.red_alerts (
 id uuid primary key default gen_random_uuid(),
 finding_id uuid not null references b23_workflow.safety_triage(finding_id),
 recipient_id uuid not null references public.employees(id),
 recipient_role text not null check(recipient_role in ('Plant Manager','Safety Manager')),
 created_at timestamptz not null default clock_timestamp(),
 acknowledged_at timestamptz,
 unique(finding_id,recipient_id)
);
create index b23_red_alerts_recipient_created on b23_workflow.red_alerts(recipient_id,created_at desc);
alter table b23_workflow.safety_triage enable row level security;
alter table b23_workflow.red_alerts enable row level security;
revoke all on b23_workflow.safety_triage,b23_workflow.red_alerts from public,anon,authenticated;
grant select,insert,update on b23_workflow.safety_triage,b23_workflow.red_alerts to service_role;

create function b23_workflow.suggest_safety_level(description text) returns text
language plpgsql immutable set search_path='' as $$
declare s text:=lower(regexp_replace(btrim(coalesce(description,'')),'[[:space:]]+',' ','g'));
begin
 -- Only a narrow, self-contained and positively verified brake description is treated as past.
 -- No broad 'fixed' or 'tested' suppression: an independent incident in the same report still wins.
 if s ~ '^([[:alpha:] /]+: )?(parking |service )?brakes? (were )?(repaired|replaced|fixed|corrected) and (tested|verified)( successfully)?[.!]?$' then return 'yellow'; end if;
 if s ~ '\mbrakes?\M.{0,38}\m(failed|failure|not holding|inoperative|not working|do not work|does not work|no pressure|won''t hold|will not hold|cannot hold|can''t stop)\M'
 or s ~ '\m(failed|inoperative|nonfunctional|non-functional) ((parking|service) brakes?|brakes)\M(?! (light|lights|lamp|lamps|indicator|sensor|switch)\M)'
 or s ~ '\m(no brakes|loss of (steering|braking) (control|response)|lost (steering|braking)|cannot steer|can''t steer|uncontrolled movement|runaway|rollaway|roll away|arc flash|arcing|electrocution|electrical shock|structural collapse|imminent collapse|immediate danger)\M'
 or s ~ '\msteering\M.{0,38}\m(failed|inoperative|not responding|unresponsive|control lost|will not turn)\M'
 or s ~ '\m(live|energized)\M.{0,50}\m(exposed|bare|loose|damaged|electrical|wire|wires|wiring|conductor|conductors)\M'
 or s ~ '\m(exposed|bare|loose|damaged|wire|wires|wiring|conductor|conductors)\M.{0,50}\m(live|energized)\M'
 or s ~ '\m(exposed|bare)\M.{0,30}\m(wire|wires|wiring|conductor|conductors)\M'
 or (s ~ '\m(guard|guarding|barrier)\M' and s ~ '\m(missing|removed|open|broken)\M' and s ~ '\m(moving|rotating|energized|running|nip point)\M')
 or (s ~ '\m(hydraulic|fuel)\M' and s ~ '\m(leak|leaking|spray|spraying|rupture|ruptured)\M' and s ~ '\m(hot|exhaust|ignition|fire)\M') then return 'red'; end if;
 if s ~ '\m(hanging|loose|detached|falling|leak|leaking|crack|broken|missing|damaged)\M' then return 'orange'; end if;
 return 'yellow';
end $$;

create function b23_workflow.red_recipient(actor jsonb) returns boolean
language sql immutable set search_path='' as $$
 select coalesce((actor->>'is_manager')::boolean and actor->>'access_level'='manager'
   and actor->>'role' in ('Plant Manager','Safety Manager'),false)
$$;

-- Preserve the current state-transition implementation and require the same service-only caller.
-- The wrapper and core execute in the same transaction.
alter function public.b23_manager_workflow(text,text,jsonb) rename to b23_manager_workflow_core_v1;
create function public.b23_manager_workflow(p_action text,p_token text default null,p_data jsonb default '{}')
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
   where f.inspection_id=i.id),'[]'::jsonb)) into receipt
  from b23_workflow.inspections i where i.reporter_id=(actor->>'id')::uuid
   and i.request_id=(p_data->>'request_id')::uuid and b23_workflow.scope(actor,i.asset_id);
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
     and to_jsonb(m)->>'organization_id'=actor->>'organization_id'
     order by (r.acknowledged_at is not null),r.created_at limit 100) s;
   return jsonb_build_object('can_view',true,'alerts',result);
  end if;
  select r.id into alert_id from b23_workflow.red_alerts r
   join b23_workflow.safety_triage t on t.finding_id=r.finding_id join public.mines m on m.id=t.mine_id
   join b23_workflow.members membership on membership.mine_id=m.id and membership.employee_id=r.recipient_id
   where r.id=(p_data->>'id')::uuid and r.recipient_id=(actor->>'id')::uuid and r.recipient_role=actor->>'role' and m.active
   and to_jsonb(m)->>'organization_id'=actor->>'organization_id';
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
   select f.id,a.mine_id,v.answer from
    (select id,asset_id,row_number() over(order by number) as n from b23_workflow.findings where inspection_id=(result->>'inspection_id')::uuid) f
   join b23_workflow.assets a on a.id=f.asset_id join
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
     where e.active and b23_workflow.red_recipient(to_jsonb(e)) and to_jsonb(e)->>'organization_id'=actor->>'organization_id';
    select count(distinct recipient_role) into roles_count from b23_workflow.red_alerts where finding_id=x.id;
    routing:=case roles_count when 0 then 'unrouted' when 1 then 'partial' else 'in_app' end;
    update b23_workflow.safety_triage set routing_status=routing where finding_id=x.id;
   else
    routing:='not_required';
    update b23_workflow.findings set severity='moderate' where id=x.id;
   end if;
   insert into b23_workflow.events(finding_id,actor_id,event,detail) values(x.id,(actor->>'id')::uuid,'safety_triaged',
    jsonb_build_object('reported_level',reported,'suggested_level',suggested,'final_level',final,'routing_status',routing,'mine_id',x.mine_id,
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

revoke all on function b23_workflow.suggest_safety_level(text),b23_workflow.red_recipient(jsonb) from public,anon,authenticated;
grant execute on function b23_workflow.suggest_safety_level(text),b23_workflow.red_recipient(jsonb) to service_role;
revoke all on function public.b23_manager_workflow(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.b23_manager_workflow(text,text,jsonb) to service_role;
