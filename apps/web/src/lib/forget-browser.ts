import { DESTINATION_COOKIE } from "../app/estudiante/shell/current-destination";
import { welcomeAnswers } from "./welcome-answers";

/** What the browser keeps of a student goes with their session. */
export function forgetStudent(): void {
  welcomeAnswers.forget();
  if (typeof document === "undefined") return;
  // biome-ignore lint/suspicious/noDocumentCookie: Cookie Store is missing in browsers that Next supports.
  document.cookie = `${DESTINATION_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
}
