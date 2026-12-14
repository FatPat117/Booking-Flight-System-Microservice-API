import { MigrationExecutor, type DataSource } from "typeorm";

import { REPORT_INDEX_MIGRATION_NAME } from "./migrations/1790533600000-AddReportIndexes.js";

export async function revertReportIndexes(dataSource: DataSource): Promise<void> {
  const [latest] = await new MigrationExecutor(dataSource).getExecutedMigrations();
  if (latest?.name !== REPORT_INDEX_MIGRATION_NAME) {
    throw new Error(`Cannot revert report indexes: latest applied migration is ${latest?.name ?? "none"}`);
  }

  // TypeORM 0.3.31 applies the transaction override on up, but its undo
  // path uses the executor-wide mode when deciding to start a transaction.
  await dataSource.undoLastMigration({ transaction: "none" });
}
