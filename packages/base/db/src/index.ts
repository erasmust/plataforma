/** Database access: connection pool and migrations. Tables belong to each module. */
export const moduleInfo = { name: "db", layer: "base" } as const;

export {
  closeDb,
  createDb,
  createPool,
  type Db,
  type DbTransaction,
  getAdminDb,
  getDb,
} from "./client.ts";
export { runMigrations } from "./migrate.ts";
export { grantRuntimeAccess } from "./runtime-access.ts";
