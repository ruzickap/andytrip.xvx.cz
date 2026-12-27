#!/usr/bin/env bash
set -euo pipefail
# Clone the production D1 and R2 media into the preview, then apply the pull request migrations.
# Names must match cloudflare.config.ts.
SRC="andytrip-xvx-cz"
DST="andytrip-xvx-cz-preview"
TMP=$(mktemp -d)
trap 'rm -rf "${TMP}"' EXIT

cf() { pnpm exec cf "$@"; }
query() { cf d1 query "$1" --body "$(jq -nc --arg s "$2" '{sql: $s}')" | jq -c '.[0].results'; }
d1_uuid() { cf d1 list --name "$1" | jq -r --arg n "$1" '.[] | select(.name == $n) | .uuid'; }

SRC_D1=$(d1_uuid "${SRC}")
if [[ -z "${SRC_D1}" ]]; then
  echo "Production database ${SRC} does not exist yet - nothing to copy"
  exit 0
fi
DST_D1=$(d1_uuid "${DST}")
[[ -n "${DST_D1}" ]] || {
  echo "Preview database ${DST} not found - deploy the preview first" >&2; exit 1
}

# Preview passkeys are bound to the preview domain: keep them for users with the same email in production
COLS=$(query "${DST_D1}" "SELECT group_concat('quote(c.\"' || name || '\") AS \"' || name || '\"', ', ') AS c FROM pragma_table_info('credentials')" | jq -r '.[0].c')
query "${DST_D1}" "SELECT ${COLS}, quote(u.email) AS email FROM credentials c JOIN users u ON u.id = c.user_id" > "${TMP}/passkeys.json"

# D1 export can't handle FTS5 virtual tables: export the other tables, recreate the search index from its triggers
SKIP="name NOT LIKE 'sqlite\_%' ESCAPE '\' AND name <> '_cf_KV'"
FTS="SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL%'"
# Regular tables: no internal, FTS or FTS shadow tables (dropped and recreated with their FTS table)
tables() { query "$1" "SELECT name FROM sqlite_master t WHERE type = 'table' AND ${SKIP} AND sql NOT LIKE 'CREATE VIRTUAL%' AND NOT EXISTS (SELECT 1 FROM (${FTS}) v WHERE t.name LIKE v.name || '\_%' ESCAPE '\')" | jq -r '.[].name'; }
mapfile -t TABLES < <(tables "${SRC_D1}")
query "${SRC_D1}" "SELECT name, type, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND (type IN ('index', 'view', 'trigger') OR sql LIKE 'CREATE VIRTUAL%')" > "${TMP}/ddl.json"
pnpm exec wrangler d1 export "${SRC}" --remote --output "${TMP}/data.sql" "${TABLES[@]/#/--table=}"

# Dropping a table checks its foreign keys, so drop referencing tables first
mapfile -t DST_TABLES < <(tables "${DST_D1}")
# One query per table: D1 allows pragma_foreign_key_list() only with a literal table name
# and a compound SELECT of all tables exceeds its term limit
for TABLE in "${DST_TABLES[@]}"; do
  query "${DST_D1}" "SELECT '${TABLE}' AS child, \"table\" AS parent FROM pragma_foreign_key_list('${TABLE}') WHERE \"table\" <> '${TABLE}'"
done | jq -s 'add | unique' > "${TMP}/edges.json"

{
  echo "PRAGMA defer_foreign_keys = TRUE;"
  query "${DST_D1}" "SELECT type, name FROM sqlite_master WHERE ${SKIP} AND (type IN ('trigger', 'view') OR sql LIKE 'CREATE VIRTUAL%') ORDER BY type = 'table'" |
    jq -r '.[] | "DROP \(.type | ascii_upcase) IF EXISTS \"\(.name)\";"'
  # Repeatedly drop the tables no remaining table references (a foreign key cycle drops the rest as is)
  printf '%s\n' "${DST_TABLES[@]}" | jq -R . | jq -rs --slurpfile edges "${TMP}/edges.json" '
    [., []] | until(.[0] == [];
      .[0] as $rest
      | [$rest[] | select(. as $t | any($edges[0][]; .parent == $t and (.child as $c | $rest | index($c) != null)) | not)] as $free
      | if $free == [] then [[], .[1] + $rest] else [$rest - $free, .[1] + $free] end)
    | .[1][] | "DROP TABLE IF EXISTS \"\(.)\";"'
  # Tables first, then data: the export creates them alphabetically, before tables they reference
  grep '^CREATE TABLE ' "${TMP}/data.sql"
  grep -v -e '^PRAGMA defer_foreign_keys' -e '^CREATE TABLE ' "${TMP}/data.sql"
  jq -r '.[] | select(.type == "table") | "\(.sql);"' "${TMP}/ddl.json"
  # Fill each FTS table with the statement of its AFTER INSERT trigger (NEW.<column> -> <column>)
  jq -c '.[] | select(.type == "trigger") | .sql' "${TMP}/ddl.json" |
    FTS_TABLES=$(jq -r '[.[] | select(.type == "table") | .name] | join(" ")' "${TMP}/ddl.json") perl -MJSON::PP -ne '
      my %fts = map { $_ => 1 } split " ", $ENV{FTS_TABLES};
      my $sql = JSON::PP->new->allow_nonref->decode($_);
      next unless $sql =~ /AFTER INSERT ON "?(\w+)"?\s+(?:WHEN\s+(.*?)\s+)?BEGIN\s+INSERT OR REPLACE INTO "?(\w+)"?\s*\(([^)]*)\)\s*VALUES\s*\((.*)\);\s*END\s*$/s;
      my ($tbl, $when, $target, $cols, $vals) = ($1, $2 // "1", $3, $4, $5);
      next unless $fts{$target};
      s/\bNEW\.//g for $when, $vals;
      print "INSERT INTO \"$target\"($cols) SELECT $vals FROM \"$tbl\" WHERE $when;\n";
    '
  jq -r '.[] | select(.type == "index" or .type == "view") | "\(.sql);"' "${TMP}/ddl.json"
  jq -r '.[] | select(.type == "trigger") | "\(.sql);"' "${TMP}/ddl.json"
} > "${TMP}/clone.sql"
pnpm exec wrangler d1 execute "${DST}" --remote --yes --file "${TMP}/clone.sql"

# The copy has the production schema - apply the migrations of this pull request on top
MODE=preview mise run migrate

jq -r '.[] | to_entries as $e
  | "INSERT OR IGNORE INTO credentials (" + ([$e[] | select(.key != "email") | "\"\(.key)\""] | join(", "))
  + ") SELECT " + ([$e[] | select(.key != "email") | if .key == "user_id" then "u.id" else .value end] | join(", "))
  + " FROM users u WHERE u.email = " + .email + ";"' "${TMP}/passkeys.json" > "${TMP}/passkeys.sql"
if [[ -s "${TMP}/passkeys.sql" ]]; then
  pnpm exec wrangler d1 execute "${DST}" --remote --yes --file "${TMP}/passkeys.sql"
fi

# Media: R2 has no copy between buckets in the API - download and upload what differs, delete the rest
# (backups/ holds EmDash JSON backups of each site, not media)
list_objects() {
  local CURSOR=""
  while :; do
    cf r2 objects list --bucket-name "$1" --per-page 1000 ${CURSOR:+--cursor "${CURSOR}"} 2> "${TMP}/info" |
      jq -r '.[] | select(.key | startswith("backups/") | not) | [.key, .etag, (.http_metadata.contentType // "application/octet-stream")] | @tsv'
    CURSOR=$(sed -n 's/^result_info: //p' "${TMP}/info" | jq -r 'select(.is_truncated) | .cursor // empty')
    [[ -n "${CURSOR}" ]] || break
  done
}
list_objects "${SRC}-media" | sort > "${TMP}/src.tsv"
list_objects "${DST}-media" | sort > "${TMP}/dst.tsv"
comm -23 "${TMP}/src.tsv" "${TMP}/dst.tsv" | while IFS=$'\t' read -r KEY _ TYPE; do
  cf r2 objects get "${KEY}" --bucket-name "${SRC}-media" > "${TMP}/object"
  cf r2 objects put "${KEY}" --bucket-name "${DST}-media" --content-type "${TYPE}" --file "${TMP}/object" > /dev/null
done
comm -13 <(cut -f1 "${TMP}/src.tsv") <(cut -f1 "${TMP}/dst.tsv") |
  jq -Rs -c 'split("\n") | map(select(. != "")) | . as $k | range(0; length; 1000) | $k[.:. + 1000]' |
  while read -r KEYS; do cf r2 objects bulk-delete --bucket-name "${DST}-media" --force --body "${KEYS}" > /dev/null; done
