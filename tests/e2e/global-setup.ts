import { e2eSlot, recreateTestDatabase } from "../test-database.ts";

export default async function setup(): Promise<void> {
  await recreateTestDatabase(e2eSlot().database);
}
