import type { MigrationInterface, QueryRunner } from "typeorm";

export const REPORT_INDEX_MIGRATION_NAME = "AddReportIndexes1790533600000";

const reportIndexes = [
  { name: "idx_audit_logs_target_occurred", table: "audit_logs", keys: "target_type, target_id, occurred_at DESC, id DESC" },
  { name: "idx_audit_logs_occurred", table: "audit_logs", keys: "occurred_at DESC, id DESC" },
  { name: "idx_flights_departure", table: "flights", keys: "departure_at, id" },
] as const;

async function findReportIndex(queryRunner: QueryRunner, index: (typeof reportIndexes)[number]) {
  // Resolve the table through search_path, then look for the index name in
  // that table's schema. PostgreSQL quotes the qualified DDL identifiers.
  const [state] = await queryRunner.query(`
    SELECT format('%I.%I', ns.nspname, tbl.relname) AS "tableName",
           format('%I.%I', ns.nspname, $2::text) AS "indexName",
           idx.oid IS NOT NULL AS "present",
           i.indisvalid AS "valid",
           i.indrelid = tbl.oid AND pg_get_indexdef(i.indexrelid) IN (
             format('CREATE INDEX %I ON %I.%I USING btree (%s)', $2, ns.nspname, tbl.relname, $3::text),
             format('CREATE INDEX %I ON %I USING btree (%s)', $2, tbl.relname, $3::text)
           ) AS "matches"
    FROM pg_class tbl
    JOIN pg_namespace ns ON ns.oid = tbl.relnamespace
    LEFT JOIN pg_class idx ON idx.relnamespace = ns.oid AND idx.relname = $2
    LEFT JOIN pg_index i ON i.indexrelid = idx.oid
    WHERE tbl.oid = to_regclass($1)
  `, [index.table, index.name, index.keys]) as {
    tableName: string;
    indexName: string;
    present: boolean;
    valid: boolean | null;
    matches: boolean | null;
  }[];

  if (state === undefined) throw new Error(`Missing table for report index: ${index.table}`);
  if (state.present && !state.matches) {
    throw new Error(`Report index ${state.indexName} has an unexpected definition`);
  }
  return state;
}

/**
 * Day 53 (Decision 19). The indexes the admin reports read through, shaped
 * by their queries — the Day 38 decision coming due: audit_logs had no index
 * because nothing read it (CreateAuditLogs), and now the audit log query
 * does.
 *
 * - `idx_audit_logs_target_occurred`: one target's entries, newest first
 *   (`target_type = $ AND target_id = $ ORDER BY occurred_at DESC, id DESC`),
 *   the keyset `(occurred_at, id) < (…)` continuing inside it.
 * - `idx_audit_logs_occurred`: a time range, newest first. Actor and action
 *   get no index: they only narrow what one of these two finds.
 * - `idx_flights_departure`: the load factor's widened UTC window over every
 *   route (idx_flights_route_departure starts with the origin, so it cannot
 *   serve "all routes"), with `id` for its keyset.
 *
 * CONCURRENTLY allows ordinary writes during the build and requires running
 * outside a transaction. Each successful build survives an interruption.
 * On retry, keep matching valid indexes and rebuild matching invalid ones.
 */
export class AddReportIndexes1790533600000 implements MigrationInterface {
  name = REPORT_INDEX_MIGRATION_NAME;
  transaction = false as const;

  public async up(queryRunner: QueryRunner): Promise<void> {
    for (const index of reportIndexes) {
      const state = await findReportIndex(queryRunner, index);
      if (state.valid) continue;
      if (state.present) await queryRunner.query(`DROP INDEX CONCURRENTLY ${state.indexName}`);
      await queryRunner.query(`CREATE INDEX CONCURRENTLY "${index.name}"
        ON ${state.tableName} (${index.keys})`);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    for (const index of [...reportIndexes].reverse()) {
      const state = await findReportIndex(queryRunner, index);
      if (state.present) await queryRunner.query(`DROP INDEX CONCURRENTLY ${state.indexName}`);
    }
  }
}
