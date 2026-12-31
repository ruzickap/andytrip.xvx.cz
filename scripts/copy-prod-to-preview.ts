// Clone the production D1 and R2 media into the preview, then apply the pull request migrations.
// Production is only read. Run with `mise run copy-prod-to-preview` (needs a MODE=preview build
// and CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID).
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Must match the names in cloudflare.config.ts
const SRC = "andytrip-xvx-cz";
const DST = "andytrip-xvx-cz-preview";

type Row = Record<string, unknown>;
type SchemaObject = { name: string; type: string; sql: string };
type Edge = { child: string; parent: string };
type R2Object = { key: string; etag: string; http_metadata?: { contentType?: string } };

const tmp = mkdtempSync(join(tmpdir(), "copy-prod-to-preview-"));

/** Runs `pnpm exec <args>` and returns stdout and stderr; throws on a non-zero exit. */
function exec(args: string[]): { stdout: string; stderr: string } {
	const result = spawnSync("pnpm", ["exec", ...args], { encoding: "utf8", maxBuffer: 1 << 30 });
	if (result.status !== 0) {
		throw new Error(
			`pnpm exec ${args.slice(0, 4).join(" ")} failed:\n${result.stderr}${result.stdout}`,
		);
	}
	return { stdout: result.stdout, stderr: result.stderr };
}

/** Runs a `cf` command and parses its JSON output. */
function cf<T>(...args: string[]): T {
	return JSON.parse(exec(["cf", ...args]).stdout) as T;
}

/** Runs a `wrangler` command with its output shown in the log. */
function wrangler(...args: string[]): void {
	execFileSync("pnpm", ["exec", "wrangler", ...args], {
		stdio: "inherit",
		env: { ...process.env, WRANGLER_HIDE_BANNER: "true" },
	});
}

function query<T = Row>(d1Uuid: string, sql: string): T[] {
	return cf<{ results: T[] }[]>("d1", "query", d1Uuid, "--body", JSON.stringify({ sql }))[0]
		.results;
}

function d1Uuid(name: string): string | undefined {
	return cf<{ uuid: string; name: string }[]>("d1", "list", "--name", name).find(
		(db) => db.name === name,
	)?.uuid;
}

const SKIP = `name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name <> '_cf_KV'`;
const FTS = `SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL%'`;

/** Regular tables: no internal, FTS or FTS shadow tables (those come with their FTS table). */
function tables(d1: string): { names: string[]; edges: Edge[] } {
	const rows = query<{ name: string; sql: string }>(
		d1,
		`SELECT name, sql FROM sqlite_master t WHERE type = 'table' AND ${SKIP} AND sql NOT LIKE 'CREATE VIRTUAL%'
		 AND NOT EXISTS (SELECT 1 FROM (${FTS}) v WHERE t.name LIKE v.name || '\\_%' ESCAPE '\\')`,
	);
	// Foreign keys from CREATE TABLE: D1 allows pragma_foreign_key_list() only with a literal table name
	const edges = rows.flatMap(({ name, sql }) =>
		[...sql.matchAll(/\breferences\s+"?(\w+)"?/gi)]
			.map((match) => ({ child: name, parent: match[1] }))
			.filter((edge) => edge.parent !== name),
	);
	return { names: rows.map((row) => row.name), edges };
}

/** Drop order: tables no remaining table references go first; a foreign key cycle keeps its order. */
function dropOrder(names: string[], edges: Edge[]): string[] {
	const order: string[] = [];
	let rest = [...names];
	while (rest.length > 0) {
		const free = rest.filter(
			(table) => !edges.some((e) => e.parent === table && rest.includes(e.child)),
		);
		const next = free.length > 0 ? free : rest;
		order.push(...next);
		rest = rest.filter((table) => !next.includes(table));
	}
	return order;
}

/** Fills each FTS table with the statement of its AFTER INSERT trigger (NEW.<column> -> <table>.<column>). */
function ftsFill(triggers: SchemaObject[], ftsTables: Set<string>): string[] {
	const pattern =
		/AFTER INSERT ON "?(\w+)"?\s+(?:WHEN\s+([\s\S]*?)\s+)?BEGIN\s+INSERT OR REPLACE INTO "?(\w+)"?\s*\(([^)]*)\)\s*VALUES\s*\(([\s\S]*)\);\s*END\s*$/;
	return triggers.flatMap(({ sql }) => {
		const match = pattern.exec(sql);
		if (!match || !ftsTables.has(match[3])) return [];
		const [, table, when = "1", fts, columns, values] = match;
		// Qualified, so a column named like a json_tree() column (e.g. value) still means the table column
		const unNew = (s: string) => s.replace(/\bNEW\./g, `"${table}".`);
		return [
			`INSERT INTO "${fts}"(${columns}) SELECT ${unNew(values)} FROM "${table}" WHERE ${unNew(when)};`,
		];
	});
}

/** Lists R2 objects (key, etag, content type), without EmDash JSON backups of the site. */
function listObjects(bucket: string): Map<string, { etag: string; type: string }> {
	const objects = new Map<string, { etag: string; type: string }>();
	let cursor: string | undefined;
	do {
		const { stdout, stderr } = exec([
			"cf",
			"r2",
			"objects",
			"list",
			"--bucket-name",
			bucket,
			"--per-page",
			"1000",
			...(cursor ? ["--cursor", cursor] : []),
		]);
		for (const object of JSON.parse(stdout) as R2Object[]) {
			if (object.key.startsWith("backups/")) continue;
			objects.set(object.key, {
				etag: object.etag,
				type: object.http_metadata?.contentType ?? "application/octet-stream",
			});
		}
		// The pagination cursor is only printed on stderr
		const info = /^result_info: (.*)$/m.exec(stderr);
		const page = info ? (JSON.parse(info[1]) as { is_truncated?: boolean; cursor?: string }) : {};
		cursor = page.is_truncated ? page.cursor : undefined;
	} while (cursor);
	return objects;
}

function copyDatabase(srcD1: string, dstD1: string): void {
	// Preview passkeys are bound to the preview domain: keep them for users with the same email in production
	const credentialColumns = query<{ name: string }>(
		dstD1,
		"SELECT name FROM pragma_table_info('credentials')",
	).map((row) => row.name);
	const passkeys = query<Record<string, string>>(
		dstD1,
		`SELECT ${credentialColumns.map((c) => `quote(c."${c}") AS "${c}"`).join(", ")}, quote(u.email) AS email
		 FROM credentials c JOIN users u ON u.id = c.user_id`,
	);
	// Written before the preview tables are dropped, so a failed run keeps it (see the end of the file)
	const passkeysFile = join(tmp, "passkeys.sql");
	const passkeyInserts = passkeys.map(({ email, ...credential }) => {
		const columns = Object.keys(credential);
		const values = columns.map((c) => (c === "user_id" ? "u.id" : credential[c]));
		return `INSERT OR IGNORE INTO credentials (${columns.map((c) => `"${c}"`).join(", ")})
			SELECT ${values.join(", ")} FROM users u WHERE u.email = ${email};`;
	});
	writeFileSync(passkeysFile, `${passkeyInserts.join("\n")}\n`);

	// D1 export can't handle FTS5 virtual tables: export the other tables, recreate the search index from its triggers
	const source = tables(srcD1);
	const ddl = query<SchemaObject>(
		srcD1,
		`SELECT name, type, sql FROM sqlite_master
		 WHERE sql IS NOT NULL AND (type IN ('index', 'view', 'trigger') OR sql LIKE 'CREATE VIRTUAL%')`,
	);
	// Analytics tables (cookieless-analytics `ca_*`) are copied empty: their rows would spend the
	// account's daily D1 rows written (Free: 100,000) on every preview deploy, but the tables must exist
	// because the copied `options` hold the plugin's schema version (it then won't create them)
	const isAnalytics = (table: string) => table.startsWith("ca_");
	const analyticsTables = source.names.filter(isAnalytics);
	const dataFile = join(tmp, "data.sql");
	wrangler(
		"d1",
		"export",
		SRC,
		"--remote",
		"--output",
		dataFile,
		...source.names.filter((t) => !isAnalytics(t)).map((t) => `--table=${t}`),
	);
	const schemaFile = join(tmp, "analytics-schema.sql");
	// Without --table the export would take every table
	if (analyticsTables.length > 0) {
		wrangler(
			"d1",
			"export",
			SRC,
			"--remote",
			"--no-data",
			"--output",
			schemaFile,
			...analyticsTables.map((t) => `--table=${t}`),
		);
	}
	const data = [
		...readFileSync(dataFile, "utf8").split("\n"),
		...(analyticsTables.length > 0 ? readFileSync(schemaFile, "utf8").split("\n") : []),
	];
	const tableOf = (line: string) => /^INSERT INTO "([^"]+)"/.exec(line)?.[1] ?? "";
	// shortcut: D1 rejects statements of 100,000 bytes or more and the export writes a row per INSERT -
	// such a row stops the copy before the preview is touched; insert those rows with bound parameters if it happens
	const tooBig = new Set(data.filter((line) => Buffer.byteLength(line) >= 100_000).map(tableOf));
	if (tooBig.size > 0) {
		throw new Error(`Rows over the D1 statement limit (100 KB) in: ${[...tooBig].join(", ")}`);
	}
	// A large import commits in parts, so deferred foreign keys don't help: insert referenced tables first
	const insertRank = new Map(
		dropOrder(source.names, source.edges)
			.reverse()
			.map((table, i) => [table, i]),
	);

	// Dropping a table checks its foreign keys, so drop referencing tables first
	const preview = tables(dstD1);
	const previewObjects = query<{ type: string; name: string }>(
		dstD1,
		`SELECT type, name FROM sqlite_master WHERE ${SKIP} AND (type IN ('trigger', 'view') OR sql LIKE 'CREATE VIRTUAL%')
		 ORDER BY type = 'table'`,
	);

	const ftsTables = ddl.filter((o) => o.type === "table");
	const ftsInserts = ftsFill(
		ddl.filter((o) => o.type === "trigger"),
		new Set(ftsTables.map((o) => o.name)),
	);
	if (ftsInserts.length !== ftsTables.length) {
		throw new Error(
			`Only ${ftsInserts.length} of ${ftsTables.length} search (FTS) tables can be filled - EmDash changed its FTS triggers, update ftsFill()`,
		);
	}
	const clone = [
		"PRAGMA defer_foreign_keys = TRUE;",
		...previewObjects.map((o) => `DROP ${o.type.toUpperCase()} IF EXISTS "${o.name}";`),
		...dropOrder(preview.names, preview.edges).map((table) => `DROP TABLE IF EXISTS "${table}";`),
		// Tables first, then data: the export creates them alphabetically, before tables they reference
		...data.filter((line) => line.startsWith("CREATE TABLE ")),
		...data
			.filter((line) => line.startsWith("INSERT INTO "))
			.sort((a, b) => (insertRank.get(tableOf(a)) ?? 0) - (insertRank.get(tableOf(b)) ?? 0)),
		...ftsTables.map((o) => `${o.sql};`),
		...ftsInserts,
		...ddl.filter((o) => o.type === "index" || o.type === "view").map((o) => `${o.sql};`),
		...ddl.filter((o) => o.type === "trigger").map((o) => `${o.sql};`),
	];
	const cloneFile = join(tmp, "clone.sql");
	writeFileSync(cloneFile, `${clone.join("\n")}\n`);
	wrangler("d1", "execute", DST, "--remote", "--yes", "--file", cloneFile);

	// The copy has the production schema - apply the migrations of this pull request on top
	execFileSync("mise", ["run", "migrate"], {
		stdio: "inherit",
		env: { ...process.env, MODE: "preview" },
	});

	if (passkeyInserts.length > 0) {
		wrangler("d1", "execute", DST, "--remote", "--yes", "--file", passkeysFile);
	}
}

function copyMedia(): void {
	// R2 has no copy between buckets in the API: download and upload what differs, delete the rest
	const source = listObjects(`${SRC}-media`);
	const preview = listObjects(`${DST}-media`);
	const objectFile = join(tmp, "object");
	for (const [key, { etag, type }] of source) {
		if (preview.get(key)?.etag === etag) continue;
		const body = execFileSync(
			"pnpm",
			["exec", "cf", "r2", "objects", "get", key, "--bucket-name", `${SRC}-media`],
			{
				maxBuffer: 1 << 30,
			},
		);
		writeFileSync(objectFile, body);
		exec([
			"cf",
			"r2",
			"objects",
			"put",
			key,
			"--bucket-name",
			`${DST}-media`,
			"--content-type",
			type,
			"--file",
			objectFile,
		]);
	}
	const stale = [...preview.keys()].filter((key) => !source.has(key));
	for (let i = 0; i < stale.length; i += 1000) {
		exec([
			"cf",
			"r2",
			"objects",
			"bulk-delete",
			"--bucket-name",
			`${DST}-media`,
			"--force",
			"--body",
			JSON.stringify(stale.slice(i, i + 1000)),
		]);
	}
	console.log(`Media: ${source.size} in production, ${stale.length} deleted from the preview`);
}

try {
	const srcD1 = d1Uuid(SRC);
	const dstD1 = d1Uuid(DST);
	if (!srcD1) {
		console.log(`Production database ${SRC} does not exist yet - nothing to copy`);
	} else if (!dstD1) {
		// The first preview deploy creates and migrates it; the next one copies production
		console.log(`Preview database ${DST} does not exist yet - nothing to copy into`);
	} else {
		copyDatabase(srcD1, dstD1);
		copyMedia();
	}
} catch (error) {
	console.error(`Kept ${tmp} - run its passkeys.sql on the preview to restore preview passkeys`);
	throw error;
}
rmSync(tmp, { recursive: true, force: true });
