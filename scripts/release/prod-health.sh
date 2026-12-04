#!/usr/bin/env bash
# Read-only production health check, run BEFORE cutting a release (and when a smoke check fails).
#
#   bash scripts/release/prod-health.sh            # needs the Supabase CLI linked to the project (supabase link)
#
# It only reads. It exits 1 when production is already unhealthy, so a release is not blamed for an existing incident:
#   - the newest career_proactive_runs row is an error, or no row in the last 30 minutes;
#   - a pg_cron job that is active failed more than half its runs in the last hour;
#   - connections are above 80% of max_connections.
# It also prints what is eating the database (pg_stat_statements top 5). Fixing anything here is the owner's call.
set -uo pipefail
# PROD_RO_DATABASE_URL (CI and the daily job): a read-only role's connection string, used with psql in a read-only
# transaction. Without it, the Supabase CLI linked to the project (a person's machine).
run_q() {
  if [ -n "${PROD_RO_DATABASE_URL:-}" ]; then
    PGOPTIONS="-c default_transaction_read_only=on -c statement_timeout=60000" \
      psql "$PROD_RO_DATABASE_URL" -X -q -v ON_ERROR_STOP=1 --csv -c "$1" 2>&1
  else
    supabase db query --linked -o csv "$1" 2>&1
  fi
}
q() {  # retries: under load, new logins time out
  local i out
  for i in 1 2 3 4; do
    out=$(timeout 150 bash -c "$(declare -f run_q); run_q \"\$1\"" _ "$1") && ! echo "$out" | grep -q "connection timeout" && { echo "$out" | grep -v "^Initialising"; return 0; }
    sleep 10
  done
  echo "QUERY FAILED: $out" >&2; return 1
}
bad=0
echo "== proactive job (newest run)"
r=$(q "select extract(epoch from now()-run_at)::int as age_s, coalesce(nullif(left(error,120),''),'ok') as status from public.career_proactive_runs order by run_at desc limit 1") || bad=1
echo "$r"
echo "$r" | tail -1 | awk -F, '$1>1800 || $2!="ok" {exit 1}' || { echo "UNHEALTHY: proactive"; bad=1; }
echo "== active cron jobs failing in the last hour"
f=$(q "select j.jobname, count(*) filter (where d.status='failed') failed, count(*) runs from cron.job j join cron.job_run_details d using (jobid) where j.active and d.start_time > now()-interval '1 hour' group by 1 having count(*) filter (where d.status='failed') * 2 > count(*) order by 2 desc") || bad=1
echo "$f"
[ "$(echo "$f" | wc -l | tr -d ' ')" -gt 1 ] && { echo "UNHEALTHY: failing schedules"; bad=1; }
echo "== connections"
c=$(q "select count(*) as conns, (select setting::int from pg_settings where name='max_connections') as max from pg_stat_activity") || bad=1
echo "$c"
echo "$c" | tail -1 | awk -F, '$1*10 > $2*8 {exit 1}' || { echo "UNHEALTHY: connections"; bad=1; }
echo "== top statements by total time"
q "select calls, round(mean_exec_time) as mean_ms, round(total_exec_time/1000) as total_s, left(regexp_replace(query,'\s+',' ','g'),90) as query from extensions.pg_stat_statements order by total_exec_time desc limit 5" || true
[ "$bad" -eq 0 ] && echo "HEALTHY" || echo "NOT HEALTHY: fix or get the owner's call before releasing"
exit "$bad"
