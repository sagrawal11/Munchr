-- Row count and content hash for every app table, to prove a restore brought back exactly what was backed up
-- (Q02, docs/rollout.md). Read-only. Run it before the backup and after the restore, then diff the two outputs:
--   psql "$DB" -X -A -t -F ' ' -f scripts/db-fingerprint.sql > before.txt
select n.nspname || '.' || c.relname as table_name,
  (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text as row_count,
  (xpath('/row/h/text()', query_to_xml(format('select md5(coalesce(string_agg(t::text, %L order by t::text), %L)) as h from %I.%I t',
    '|', '', n.nspname, c.relname), false, true, '')))[1]::text as content_md5
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r'
  and (n.nspname = 'public' or (n.nspname = 'auth' and c.relname in ('users', 'identities')))
order by 1;
