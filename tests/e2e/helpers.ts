import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  type APIRequestContext,
  type BrowserContext,
  test as base,
  expect,
  type Locator,
  type Page,
} from "@playwright/test";
import { generate } from "otplib";

/**
 * Better Auth rate-limits per client IP (3 sign-ins per 10 seconds, among
 * others) and every test runs from the same machine. Each authentication
 * request therefore gets its own made-up client IP, so the limits do not
 * interfere with the tests. The limit itself is not what these tests cover.
 */
const octet = () => Math.floor(Math.random() * 254) + 1;

/** Applies the randomized `x-forwarded-for` header to any extra browser context. */
export async function attachRandomAuthIp(
  context: BrowserContext,
): Promise<void> {
  await context.route("**/api/auth/**", (route) =>
    route.continue({
      headers: {
        ...route.request().headers(),
        "x-forwarded-for": `10.${octet()}.${octet()}.${octet()}`,
      },
    }),
  );
}

export const test = base.extend({
  context: async ({ context }, use) => {
    await attachRandomAuthIp(context);
    await use(context);
  },
});

export const PASSWORD = "correct horse battery staple";

/** Fictitious address: nothing here is a real person. */
export function newEmail(): string {
  return `e2e-${randomUUID()}@example.test`;
}

type OutboxMessage = { to: string; subject: string; text: string };

function readOutbox(): OutboxMessage[] {
  try {
    return readFileSync(process.env.EMAIL_OUTBOX_FILE ?? "", "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as OutboxMessage);
  } catch {
    return [];
  }
}

/** The verification link of the latest email sent to `email`. */
export async function verificationLinkFor(email: string): Promise<string> {
  return emailLinkFor(email, "Confirma tu correo electrónico");
}

/** The password reset link of the latest reset email sent to `email`. */
export async function resetPasswordLinkFor(email: string): Promise<string> {
  return emailLinkFor(email, "Restablece tu contraseña");
}

function verificationsFor(email: string) {
  return readOutbox().filter(
    (m) => m.to === email && m.subject === "Confirma tu correo electrónico",
  );
}

/** How many verification emails `email` has got. */
export function verificationCountFor(email: string): number {
  return verificationsFor(email).length;
}

/** The text of the latest verification email sent to `email`. */
export function verificationTextFor(email: string): string {
  return verificationsFor(email).at(-1)?.text ?? "";
}

async function emailLinkFor(email: string, subject: string): Promise<string> {
  let link = "";
  await expect
    .poll(
      () => {
        const message = readOutbox()
          .filter((m) => m.to === email && m.subject === subject)
          .at(-1);
        link = message?.text.match(/https?:\/\/\S+/)?.[0] ?? "";
        return link;
      },
      { message: `email "${subject}" in the outbox` },
    )
    .not.toBe("");
  return link;
}

/** Fills the sign-up form and waits for the "check your email" page. */
export async function signUp(page: Page, email: string): Promise<void> {
  await page.goto("/registro");
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expectPath(page, "/registro/revisa-tu-correo");
}

/** Sign-up plus opening the email link; ends on the student area. */
export async function signUpAndVerify(
  page: Page,
  email: string,
): Promise<void> {
  await signUp(page, email);
  await page.goto(await verificationLinkFor(email));
  await expectPath(page, "/estudiante");
  declareAccount(page.context().request);
}

const declaring = new WeakSet<APIRequestContext>();

/**
 * Makes the writes a test sends on its own name the signed-in account, as the
 * pages do. What the pages themselves send is left alone.
 */
function declareAccount(request: APIRequestContext): void {
  if (declaring.has(request)) return;
  declaring.add(request);
  for (const method of ["post", "put", "patch", "delete"] as const) {
    const send = request[method].bind(request);
    request[method] = async (url, options) => {
      const session = await (await request.get("/api/auth/get-session")).json();
      return send(url, {
        ...options,
        headers: {
          ...(session ? { "x-page-account": session.user.id } : {}),
          ...options?.headers,
        },
      });
    };
  }
}

/**
 * Finds the university in the welcome. The base is shared, so the list can be
 * long: then it is searched first.
 */
export async function findWelcomeUniversity(
  page: Page,
  name: string,
): Promise<Locator> {
  const radio = page.getByRole("radio", { name: new RegExp(name) });
  const search = page.getByRole("searchbox", { name: "Buscar universidad" });
  await expect(radio.or(search).first()).toBeVisible();
  if (await search.isVisible()) {
    // Right after a load, what is typed before React arrives does not filter.
    await expect(async () => {
      await search.fill("");
      await search.fill(name);
      await expect(radio).toBeVisible({ timeout: 1000 });
    }).toPass();
  }
  return radio;
}

export async function chooseWelcomeUniversity(
  page: Page,
  name: string,
): Promise<void> {
  await (await findWelcomeUniversity(page, name)).check();
}

export async function signOut(page: Page): Promise<void> {
  // Students have it in the account menu; other people, in the header.
  const account = page.getByRole("button", { name: /^Tu cuenta/ });
  const button = page.getByRole("button", { name: "Cerrar sesión" });
  await expect(account.or(button).first()).toBeVisible();
  if (await account.isVisible()) await account.click();
  await button.click();
  await expectPath(page, "/entrar");
}

/** Submits the sign-in form (already on the page, or goes to `path`). */
export async function signIn(
  page: Page,
  email: string,
  path = "/entrar",
): Promise<void> {
  await page.goto(path);
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();
}

/**
 * A TOTP code for `secret`, `windowsAhead` 30-second windows from now. The
 * server accepts the adjacent window and does not take the same code twice, so
 * tests that need a second code use the next window instead of waiting.
 */
export async function totp(secret: string, windowsAhead = 0): Promise<string> {
  return generate({
    secret,
    epoch: Math.floor(Date.now() / 1000) + windowsAhead * 30,
  });
}

/** Asserts the pathname of the current page (the query string is ignored). */
export async function expectPath(page: Page, pathname: string): Promise<void> {
  await expect(page).toHaveURL((url) => url.pathname === pathname);
}

export async function expectRecommendationNotice(
  page: Page,
  title: string,
): Promise<void> {
  // The App Router can retain a previous page in a hidden subtree. Count the
  // notes exposed by the current page and require its exact title to be visible.
  const titleText = page.getByText(title, { exact: true });
  const notice = page.getByRole("main").getByRole("note").filter({
    has: titleText,
  });
  await expect(notice).toHaveCount(1);
  await expect(notice.getByText(title, { exact: true })).toBeVisible();
}

export async function activateMfa(page: Page) {
  const enableForm = page.getByRole("form", {
    name: "Activar la verificación en dos pasos",
  });
  await enableForm.getByLabel("Contraseña").fill(PASSWORD);
  await enableForm
    .getByRole("button", { name: "Activar verificación en dos pasos" })
    .click();
  const secret = (
    (await page.getByTestId("totp-secret").textContent()) ?? ""
  ).trim();
  await page.getByLabel("Código de 6 dígitos").fill(await totp(secret));
  await page.getByRole("button", { name: "Confirmar y activar" }).click();
  await page.getByRole("button", { name: "Ya los he guardado" }).click();
}

/**
 * Waits until the finite animations of the page have finished, so axe
 * measures colours as they end up and not halfway through a fade (the
 * evidence of the home and the detail of the Motor fade in). Infinite ones,
 * such as skeletons, are not waited for.
 */
export async function waitForAnimations(page: Page): Promise<void> {
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (a) =>
          a.playState !== "running" ||
          a.effect?.getTiming().iterations === Number.POSITIVE_INFINITY,
      ),
  );
}
