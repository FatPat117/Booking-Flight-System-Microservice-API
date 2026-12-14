import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { DataSource, QueryFailedError } from "typeorm";

import { parsePostgresConfig } from "../../src/postgres/config.js";
import { AddReportIndexes1790533600000 } from "../../src/postgres/migrations/1790533600000-AddReportIndexes.js";
import { revertReportIndexes } from "../../src/postgres/revert-report-indexes.js";

const targetIndex = "idx_audit_logs_target_occurred";
const interruptedIndex = "idx_audit_logs_occurred";
const flightIndex = "idx_flights_departure";
const indexNames = [targetIndex, interruptedIndex, flightIndex];

function hasSqlState(code: string) {
  return (error: unknown) => error instanceof QueryFailedError && error.driverError.code === code;
}

async function interruptBuild(dataSource: DataSource, schema: string): Promise<void> {
  const writer = dataSource.createQueryRunner();
  const builder = dataSource.createQueryRunner();
  try {
    await writer.startTransaction();
    // Compatible with starting CREATE INDEX CONCURRENTLY, but makes the
    // build wait for this transaction after publishing its invalid entry.
    await writer.query(`LOCK TABLE "${schema}"."audit_logs" IN ROW EXCLUSIVE MODE`);
    await builder.query("SET statement_timeout = '10s'");
    const [{ pid }] = await builder.query("SELECT pg_backend_pid() AS pid") as [{ pid: number }];
    const build = builder.query(`CREATE INDEX CONCURRENTLY "${interruptedIndex}"
      ON "${schema}"."audit_logs" ("occurred_at" DESC, "id" DESC)`);
    const outcome = build.then(() => undefined, (error: unknown) => error);
    try {
      let invalid = false;
      for (let attempt = 0; attempt < 100 && !invalid; attempt += 1) {
        const rows = await writer.query(`SELECT NOT indisvalid AS invalid FROM pg_index
          WHERE indexrelid = to_regclass($1)`, [`${schema}.${interruptedIndex}`]) as { invalid: boolean }[];
        invalid = rows[0]?.invalid === true;
        if (!invalid) await delay(25);
      }
      assert.equal(invalid, true, "the concurrent build should publish an invalid index before waiting");
      const [{ cancelled }] = await writer.query("SELECT pg_cancel_backend($1) AS cancelled", [pid]) as
        [{ cancelled: boolean }];
      assert.equal(cancelled, true);
      assert.equal(hasSqlState("57014")(await outcome), true, "PostgreSQL must cancel the build");
    } finally {
      await writer.rollbackTransaction();
      await outcome;
    }
  } finally {
    if (writer.isTransactionActive) await writer.rollbackTransaction();
    await builder.release();
    await writer.release();
  }
}

test("report indexes recover a partial concurrent build and survive run → revert → run", async (t) => {
  const { database, host, port, username, password } = parsePostgresConfig(process.env);
  assert.equal(database, "booking_test", "this migration experiment uses booking_test only");
  const schema = `report_indexes_${crypto.randomUUID().replaceAll("-", "")}`;
  const dataSource = new DataSource({
    type: "postgres", database, host, port, username, password, schema,
    extra: { options: `-c search_path=${schema},public` },
    migrations: [AddReportIndexes1790533600000],
    migrationsTransactionMode: "each",
  });

  await dataSource.initialize();
  let createdSchema = false;
  try {
    const [{ name }] = await dataSource.query("SELECT current_database() AS name") as [{ name: string }];
    assert.equal(name, "booking_test");
    const [{ server_version: version }] = await dataSource.query("SHOW server_version") as [{ server_version: string }];
    t.diagnostic(`Database: ${name}; PostgreSQL ${version}; isolated schema: ${schema}`);
    await dataSource.query(`CREATE SCHEMA "${schema}"`);
    createdSchema = true;
    await dataSource.query(`CREATE TABLE "${schema}"."audit_logs" (
      id int, target_type text, target_id text, occurred_at timestamptz)`);
    await dataSource.query(`CREATE TABLE "${schema}"."flights" (id int, departure_at timestamptz)`);

    async function indexes() {
      return dataSource.query(`SELECT idx.relname AS name, idx.oid::text AS oid, i.indisvalid AS valid,
          pg_get_indexdef(idx.oid) AS definition
        FROM pg_index i JOIN pg_class idx ON idx.oid = i.indexrelid
        JOIN pg_namespace ns ON ns.oid = idx.relnamespace
        WHERE ns.nspname = $1 AND idx.relname = ANY($2::text[]) ORDER BY idx.relname`, [schema, indexNames]) as
        Promise<{ name: string; oid: string; valid: boolean; definition: string }[]>;
    }

    await dataSource.query(`CREATE INDEX CONCURRENTLY "${targetIndex}"
      ON "${schema}"."audit_logs" ("target_type", "target_id", "occurred_at" DESC, "id" DESC)`);
    await interruptBuild(dataSource, schema);
    const partial = await indexes();
    assert.deepEqual(partial.map(({ name, valid }) => [name, valid]), [
      [interruptedIndex, false], [targetIndex, true],
    ]);
    t.diagnostic(`After cancellation (57014): ${partial.map(({ name, oid, valid }) => `${name} oid=${oid} valid=${valid}`).join(", ")}; ${flightIndex} absent`);

    await dataSource.query(`CREATE INDEX CONCURRENTLY IF NOT EXISTS "${interruptedIndex}"
      ON "${schema}"."audit_logs" ("occurred_at" DESC, "id" DESC)`);
    assert.deepEqual(await indexes(), partial, "IF NOT EXISTS leaves the invalid index and its OID in place");
    t.diagnostic("IF NOT EXISTS returned normally; the invalid index's OID and validity were unchanged");

    const [migration] = await dataSource.runMigrations();
    assert.equal(migration?.name, "AddReportIndexes1790533600000");
    const repaired = await indexes();
    assert.deepEqual(repaired.map(({ name, valid }) => [name, valid]), [
      [interruptedIndex, true], [targetIndex, true], [flightIndex, true],
    ]);
    assert.equal(repaired[1]?.oid, partial[1]?.oid, "preserve the valid index already built");
    assert.notEqual(repaired[0]?.oid, partial[0]?.oid, "replace the cancelled build's index");
    assert.equal(repaired[0]?.definition, partial[0]?.definition, "restore the same definition");
    t.diagnostic(`After recovery: ${repaired.map(({ name, oid, valid }) => `${name} oid=${oid} valid=${valid}`).join(", ")}`);

    const runner = dataSource.createQueryRunner();
    try {
      await new AddReportIndexes1790533600000().up(runner);
      assert.deepEqual(await indexes(), repaired, "a direct up retry preserves all valid indexes");
    } finally {
      await runner.release();
    }

    await assert.rejects(dataSource.undoLastMigration(), hasSqlState("25001"));
    assert.deepEqual(await indexes(), repaired, "default TypeORM revert cannot run concurrent DDL");
    t.diagnostic("Default TypeORM revert rejected with 25001; all three indexes still exist");
    await revertReportIndexes(dataSource);
    assert.deepEqual(await indexes(), []);
    assert.equal(await dataSource.showMigrations(), true);
    await assert.rejects(revertReportIndexes(dataSource), /latest applied migration is none/);
    assert.equal((await dataSource.runMigrations())[0]?.name, migration.name);
    assert.deepEqual((await indexes()).map(({ definition, valid }) => ({ definition, valid })),
      repaired.map(({ definition, valid }) => ({ definition, valid })));
    assert.equal(await dataSource.showMigrations(), false);
    t.diagnostic("Explicit non-transactional revert removed all three indexes; run restored all three and the migration history row");

    // Simulate an interrupted down after its first index was dropped.
    await dataSource.query(`DROP INDEX CONCURRENTLY "${schema}"."${flightIndex}"`);
    await revertReportIndexes(dataSource);
    assert.deepEqual(await indexes(), []);

    // A same-name index with different keys must not be adopted or deleted.
    await dataSource.query(`CREATE INDEX "${targetIndex}" ON "${schema}"."audit_logs" ("id")`);
    const unrelated = await indexes();
    await assert.rejects(dataSource.runMigrations(), /has an unexpected definition/);
    assert.deepEqual(await indexes(), unrelated);
  } finally {
    try {
      if (createdSchema) await dataSource.query(`DROP SCHEMA "${schema}" CASCADE`);
    } finally {
      await dataSource.destroy();
    }
  }
});
