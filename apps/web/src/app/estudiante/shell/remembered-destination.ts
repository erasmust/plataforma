import { cookies } from "next/headers";
import { DESTINATION_COOKIE, destinationIn } from "./current-destination";

/** The destination this browser says the account opened or chose last. */
export async function rememberedDestination(
  accountId: string,
): Promise<string | null> {
  const store = await cookies();
  return destinationIn(store.get(DESTINATION_COOKIE)?.value, accountId);
}
