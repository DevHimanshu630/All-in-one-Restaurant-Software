#!/usr/bin/env bash
# After a restore drill: checks that the restored database is whole, by
# comparing it with the one the backup was taken from. Jira: RMS-327.
#
#   verify.sh <source database address> <restored database address>
source "$(dirname "$0")/lib.sh"
source_url="${1:-}"; restored_url="${2:-}"
[ -n "$source_url" ] && [ -n "$restored_url" ] || die "Give the source and the restored database addresses."
q() { pg psql --no-password -At -F'|' -c "$2" "$1"; }
failed=0
check() {
  local what="$1" sql="$2" a b
  a="$(q "$source_url" "$sql")"; b="$(q "$restored_url" "$sql")"
  if [ "$a" = "$b" ]; then echo "  ok    $what: $(echo "$b" | head -1 | cut -c1-60)"; else echo "  FAIL  $what: source [$a] restored [$b]"; failed=1; fi
}
echo "Comparing $(db_name "$source_url") with $(db_name "$restored_url")"
check "tables"                    "select count(*) from pg_tables where schemaname = 'public'"
check "migrations applied"        "select count(*), max(name) from kysely_migration"
check "row-level security rules"  "select count(*) from pg_policies where schemaname = 'public'"
check "tables with the rule forced" "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relrowsecurity and c.relforcerowsecurity"
check "ledger cannot be rewritten" "select count(*) from pg_trigger where tgname = 'stock_movements_immutable'"
check "restaurants"               "select count(*) from tenants"
check "users"                     "select count(*) from users"
check "bills and their total"     "select count(*), coalesce(sum(total_paise), 0) from bills"
check "stock movements"           "select count(*), coalesce(sum(quantity), 0) from stock_movements"
check "audit entries"             "select count(*) from audit_logs"
# The application account must still be unable to see anything without a restaurant set.
leak="$(q "$(echo "$restored_url" | sed -E "s#://[^@]+@#://${VERIFY_APP_ACCOUNT:-}@#")" "select count(*) from users" 2>/dev/null || echo skipped)"
if [ -n "${VERIFY_APP_ACCOUNT:-}" ]; then
  if [ "$leak" = "0" ]; then echo "  ok    the application account sees no rows without a restaurant set"; else echo "  FAIL  the application account sees $leak users without a restaurant set"; failed=1; fi
fi
[ "$failed" = "0" ] && echo "The restored database matches." || { echo "The restored database does NOT match."; exit 1; }
