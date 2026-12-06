-- Read-only administrator check for an isolated rehearsal database only.
-- No record IDs or employee/asset details are returned.
with counts as (
 select
  (select count(*)::int from b23_workflow.inspections where reporting_mine_id is null) as unscoped_native_inspections,
  (select count(*)::int from b23_workflow.findings where source_id is null and reporting_mine_id is null) as unscoped_native_findings,
  (select count(*)::int from b23_workflow.findings where source_id is not null and reporting_mine_id is null) as unscoped_imported_findings,
  (select count(*)::int from b23_workflow.findings f left join b23_workflow.safety_triage t on t.finding_id=f.id
    where f.reporting_mine_id is null and f.state<>'closed' and (f.severity='high' or t.final='red')) as unscoped_open_red_findings,
  (select count(*)::int from b23_workflow.red_alerts a join b23_workflow.findings f on f.id=a.finding_id
    where f.reporting_mine_id is null and f.state<>'closed' and a.acknowledged_at is null) as unscoped_pending_open_red_alerts
)
select *,
 (unscoped_native_inspections=0 and unscoped_native_findings=0 and unscoped_imported_findings=0
  and unscoped_open_red_findings=0 and unscoped_pending_open_red_alerts=0) as ownership_cutover_gate_passed
from counts;
