import { expect, type Page } from "@playwright/test";
import {
  activateMfa,
  expectPath,
  newEmail,
  PASSWORD,
  resetPasswordLinkFor,
  signIn,
  signOut,
  signUpAndVerify,
  test,
} from "./helpers.ts";

// With the worker of the installed app, as in production (M6-40).
test.use({ serviceWorkers: "allow" });

// When the request never reaches the server, the account forms say so, keep
// what was typed and can be sent again without reloading the page.

const NETWORK = /No hemos podido conectar\. Comprueba tu conexión/;
const alert = (page: Page) => page.locator('[role="alert"][data-slot="alert"]');

/** Cuts every authentication request until the returned function is called. */
async function cutNetwork(page: Page) {
  await page.route("**/api/auth/**", (route) =>
    route.abort("internetdisconnected"),
  );
  return () => page.unroute("**/api/auth/**");
}

async function submitOffline(page: Page, button: string) {
  const restore = await cutNetwork(page);
  await page.getByRole("button", { name: button }).click();
  await expect(alert(page)).toContainText(NETWORK);
  await expect(alert(page)).toBeFocused();
  await expect(page.getByRole("button", { name: button })).toBeEnabled();
  await restore();
}

test("sign-up, recovery, reset and sign-in recover from a lost connection", async ({
  page,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await signOut(page);

  await page.goto("/registro");
  const other = newEmail();
  await page.getByLabel("Correo electrónico").fill(other);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await submitOffline(page, "Crear cuenta");
  await expect(page.getByLabel("Correo electrónico")).toHaveValue(other);
  await expect(page.getByLabel("Contraseña")).toHaveValue(PASSWORD);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expectPath(page, "/registro/revisa-tu-correo");

  await page.goto("/recuperar-contrasena");
  // The same whether the address has an account or not.
  await page.getByLabel("Correo electrónico").fill(newEmail());
  await submitOffline(page, "Enviar enlace");
  const unknown = await alert(page).textContent();
  await page.getByLabel("Correo electrónico").fill(email);
  await submitOffline(page, "Enviar enlace");
  expect(await alert(page).textContent()).toBe(unknown);
  await expect(page.getByLabel("Correo electrónico")).toHaveValue(email);
  await page.getByRole("button", { name: "Enviar enlace" }).click();

  // The link's token is no longer in the URL: a reload would lose it.
  await page.goto(await resetPasswordLinkFor(email));
  const newPassword = page.getByLabel("Nueva contraseña", { exact: true });
  await newPassword.fill(PASSWORD);
  await submitOffline(page, "Guardar nueva contraseña");
  await expect(newPassword).toHaveValue(PASSWORD);
  await page.getByRole("button", { name: "Guardar nueva contraseña" }).click();
  await expect(alert(page)).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Guardar nueva contraseña" }),
  ).toHaveCount(0);

  await page.goto("/entrar");
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await submitOffline(page, "Entrar");
  await expect(page.getByLabel("Correo electrónico")).toHaveValue(email);
  await expect(page.getByLabel("Contraseña")).toHaveValue(PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expectPath(page, "/estudiante");
});

test("the second factor recovers from a lost connection", async ({ page }) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await page.goto("/cuenta/seguridad");

  const enable = page.getByRole("form", {
    name: "Activar la verificación en dos pasos",
  });
  await enable.getByLabel("Contraseña").fill(PASSWORD);
  await submitOffline(page, "Activar verificación en dos pasos");
  await expect(enable.getByLabel("Contraseña")).toHaveValue(PASSWORD);

  await enable
    .getByRole("button", { name: "Activar verificación en dos pasos" })
    .click();
  const code = page.getByLabel("Código de 6 dígitos");
  await code.fill("123456");
  await submitOffline(page, "Confirmar y activar");
  await expect(code).toHaveValue("123456");

  // Start again to finish the set-up with a valid code.
  await page.reload();
  await activateMfa(page);
  for (const [form, button] of [
    [
      "Generar nuevos códigos de respaldo",
      "Generar nuevos códigos de respaldo",
    ],
    [
      "Desactivar la verificación en dos pasos",
      "Desactivar verificación en dos pasos",
    ],
  ] as const) {
    const region = page.getByRole("form", { name: form });
    await region.getByLabel("Contraseña").fill(PASSWORD);
    const restore = await cutNetwork(page);
    await region.getByRole("button", { name: button }).click();
    await expect(region.getByRole("alert")).toContainText(NETWORK);
    await expect(region.getByLabel("Contraseña")).toHaveValue(PASSWORD);
    await expect(region.getByRole("button", { name: button })).toBeEnabled();
    await restore();
  }

  await page.goto("/estudiante");
  await signOut(page);
  await signIn(page, email);
  await expectPath(page, "/entrar/verificacion");
  await code.fill("123456");
  await submitOffline(page, "Verificar");
  await expect(code).toHaveValue("123456");
});

test("signing out and deleting the account recover from a lost connection", async ({
  page,
}) => {
  await signUpAndVerify(page, newEmail());
  await page.goto("/cuenta/seguridad");
  const main = page.getByRole("main");

  let restore = await cutNetwork(page);
  const out = main.getByRole("button", { name: "Cerrar sesión" });
  await out.click();
  await expect(main.getByRole("alert")).toContainText(
    "No hemos podido confirmar que la sesión se haya cerrado",
  );
  await expect(out).toBeEnabled();
  await expectPath(page, "/cuenta/seguridad");
  await restore();

  // The same action in the menu of the student area.
  restore = await cutNetwork(page);
  await page.getByRole("button", { name: /^Tu cuenta/ }).click();
  const menu = page.locator("[popover]:popover-open");
  await menu.getByRole("button", { name: "Cerrar sesión" }).click();
  await expect(menu.getByRole("alert")).toContainText(
    "No hemos podido confirmar que la sesión se haya cerrado",
  );
  await restore();
  await page.keyboard.press("Escape");

  const form = page.getByRole("form", { name: "Eliminar cuenta" });
  const password = form.getByLabel(
    "Contraseña actual para confirmar el borrado",
  );
  await password.fill(PASSWORD);
  await form.getByRole("checkbox").check();
  await submitOffline(page, "Eliminar cuenta definitivamente");
  await expect(password).toHaveValue(PASSWORD);
  await expect(form.getByRole("checkbox")).toBeChecked();
  await form
    .getByRole("button", { name: "Eliminar cuenta definitivamente" })
    .click();
  await expectPath(page, "/cuenta/eliminada");
});

test("sign-in does not blame the address or the password when the server fails", async ({
  page,
}) => {
  const registered = newEmail();
  await signUpAndVerify(page, registered);
  await signOut(page);
  await page.route("**/api/auth/sign-in/email", (route) =>
    route.fulfill({ status: 500, body: "" }),
  );
  const seen: (string | null)[] = [];
  for (const email of [registered, newEmail()]) {
    await signIn(page, email);
    await expect(alert(page)).toContainText("por un problema nuestro");
    await expect(alert(page)).not.toContainText(/comprueba|contraseña|correo/i);
    await expect(page.getByLabel("Correo electrónico")).toHaveValue(email);
    await expect(page.getByRole("button", { name: "Entrar" })).toBeEnabled();
    seen.push(await alert(page).textContent());
  }
  expect(seen[0]).toBe(seen[1]);
});

test("an older browser signs in, writes, sees a lost connection and signs out", async ({
  page,
}) => {
  // Added after the oldest browsers that Next supports, or optional for us.
  await page.addInitScript(() => {
    delete (AbortSignal as { any?: unknown }).any;
    delete (Response as { json?: unknown }).json;
    delete (URLSearchParams.prototype as { size?: unknown }).size;
    delete (window as { BroadcastChannel?: unknown }).BroadcastChannel;
  });
  const email = newEmail();
  await signUpAndVerify(page, email);
  await signOut(page);
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await submitOffline(page, "Entrar");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expectPath(page, "/estudiante");
  await expect(page.locator("main").getByRole("heading").first()).toBeVisible();
  await signOut(page);
});

// Before the page is ready the browser sends the form by itself.
test("a form sent before the page is ready keeps the password out of the address", async ({
  browser,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  for (const path of ["/entrar", "/registro"]) {
    await page.goto(path);
    await page.locator('input[name="email"]').fill("ficticia@example.test");
    await page.locator('input[name="password"]').fill(PASSWORD);
    const sent = page.waitForRequest(
      (request) => request.isNavigationRequest() && request.method() === "POST",
    );
    await page.locator('form button[type="submit"]').click();
    await sent;
    await expect(page.locator('input[name="password"]')).toHaveValue("");
    const url = new URL(page.url());
    expect([url.pathname, url.search]).toEqual([path, ""]);
  }
  await context.close();
});
