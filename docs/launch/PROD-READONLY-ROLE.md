# Read-only production role for health checks (owner runs this once)

Owner decision 2026-12-04: CI may read production through a read-only role kept as a GitHub secret; it never writes.

1. In the Supabase SQL editor (as postgres), create the role. Pick the password in your password manager; never paste it in chat.

```sql
create role trainee_health login password '<generated>' nosuperuser nocreatedb nocreaterole noinherit connection limit 3;
alter role trainee_health set default_transaction_read_only = on;
alter role trainee_health set statement_timeout = '60s';
grant pg_read_all_stats to trainee_health;            -- pg_stat_activity, pg_stat_statements
grant usage on schema public, cron, extensions to trainee_health;
grant select on public.career_proactive_runs to trainee_health;
grant select on cron.job, cron.job_run_details to trainee_health;
grant select on extensions.pg_stat_statements to trainee_health;
```

   It can read only those objects, cannot write (read-only transactions and no write grants), and holds at most 3
   connections.

2. Build the connection string from Project Settings → Database, using the session pooler (port 5432) or the direct host,
   not the transaction pooler (6543): `postgresql://trainee_health.<project-ref>:<password>@<host>:5432/postgres?sslmode=require`.

3. GitHub → repository Settings → Secrets and variables → Actions → New secret `PROD_RO_DATABASE_URL`.

4. Run the `prod-health` workflow once by hand (Actions → prod-health → Run workflow). Green means the check works;
   from then on it runs daily and before every deploy.

To revoke: `drop role trainee_health;` and delete the secret.
