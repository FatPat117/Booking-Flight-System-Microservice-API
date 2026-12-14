import "reflect-metadata";

import { parsePostgresConfig } from "./config.js";
import { createBookingDataSource } from "./data-source.js";
import { revertReportIndexes } from "./revert-report-indexes.js";

const args = process.argv.slice(2);
const revert = args.length === 1 && args[0] === "--revert-report-indexes";
if (args.length > 0 && !revert) {
  throw new Error("Expected no arguments or --revert-report-indexes");
}

const config = parsePostgresConfig(process.env);
const dataSource = createBookingDataSource(config);

await dataSource.initialize();
try {
  if (revert) {
    await revertReportIndexes(dataSource);
    console.log(JSON.stringify({ message: "report_indexes_reverted" }));
  } else {
    const executed = await dataSource.runMigrations();
    console.log(JSON.stringify({
      message: "migrations_completed",
      count: executed.length,
      names: executed.map((migration) => migration.name),
    }));
  }
} finally {
  await dataSource.destroy();
}
