import { closeDb } from "@ea/db";
import { expect } from "@playwright/test";
import { captureJourneyEvidence } from "./evidence.ts";
import {
  expectPath,
  newEmail,
  PASSWORD,
  resetPasswordLinkFor,
  signIn,
  signOut,
  signUp,
  signUpAndVerify,
  test,
  verificationCountFor,
  verificationLinkFor,
  verificationTextFor,
} from "./helpers.ts";
import { seedStudies } from "./student-catalog-seed.ts";

// With the worker of the installed app, as in production (M6-40).
test.use({ serviceWorkers: "allow" });

test.afterAll(closeDb);

test("a visitor is sent to sign-in from the protected areas", async ({
  page,
}) => {
  await page.goto("/estudiante");
  await expect(page).toHaveURL(/\/entrar\?siguiente=%2Festudiante$/);
  await page.goto("/equipo");
  await expect(page).toHaveURL(/\/entrar\?siguiente=%2Fequipo$/);
  await page.goto("/cuenta/seguridad");
  await expect(page).toHaveURL(/\/entrar\?siguiente=%2Fcuenta%2Fseguridad$/);
});

test("sign-up, email link and sign-out", async ({ page }, testInfo) => {
  // With a single university the welcome would start at its degree.
  await seedStudies("Universidad de Entrada Uno");
  await seedStudies("Universidad de Entrada Dos");
  const email = newEmail();
  await signUp(page, email);
  await expect(
    page.getByRole("heading", { name: "Revisa tu correo", level: 1 }),
  ).toBeVisible();
  await captureJourneyEvidence(page, testInfo, "registration-check-email");
  await page.goto(await verificationLinkFor(email));
  await expectPath(page, "/estudiante");
  await expect(
    page.getByRole("heading", {
      name: "¿Dónde estudias?",
      level: 1,
    }),
  ).toBeVisible();
  await signOut(page);
  // The session is really gone.
  await page.goto("/estudiante");
  await expect(page).toHaveURL(/\/entrar\?siguiente=%2Festudiante$/);

  await signIn(page, email);
  await expectPath(page, "/estudiante");
});

test("a malformed address says what to fix", async ({ page }) => {
  await page.goto("/registro");
  await page.getByLabel("Correo electrónico").fill("ana@");
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Crear cuenta" }).click();
  await expect(
    page.getByRole("link", { name: "Escribe un correo electrónico válido." }),
  ).toHaveAttribute("href", "#email");
  await expect(page.getByLabel("Correo electrónico")).toHaveValue("ana@");
  await expectPath(page, "/registro");
});

test("an unverified user cannot sign in, with a generic message", async ({
  page,
}) => {
  const email = newEmail();
  await signUp(page, email);
  await verificationLinkFor(email); // the email exists, but it is not opened

  await signIn(page, email);
  const alert = page.locator('[role="alert"][data-slot="alert"]');
  await expect(alert).toContainText("No hemos podido iniciar sesión");
  await expect(alert).not.toContainText(/verific|existe|registrad/i);
  await expectPath(page, "/entrar");
  await expect(alert).toBeFocused();

  // A wrong password and an unknown email give the very same message.
  const message = (await alert.textContent()) ?? "";
  await page.getByLabel("Contraseña").fill(`${PASSWORD} wrong`);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(alert).toHaveText(message);
  await page.getByLabel("Correo electrónico").fill(newEmail());
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(alert).toHaveText(message);
});

test("signing up looks the same whether or not the address had an account", async ({
  page,
}) => {
  const confirmed = newEmail();
  await signUpAndVerify(page, confirmed);
  await signOut(page);
  const pending = newEmail();
  await signUp(page, pending);

  // Where it ends and everything it says, with the way back it offers.
  const seen = async (email: string) => {
    await signUp(page, email);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    return {
      url: page.url(),
      title: await page.title(),
      main: await page.locator("main").ariaSnapshot(),
    };
  };
  const unknown = await seen(newEmail());
  expect(unknown.main).toContain("Si el correo no tenía cuenta");
  expect(await seen(pending)).toEqual(unknown);
  expect(await seen(confirmed)).toEqual(unknown);
  // It has not signed anyone in either.
  await page.goto("/estudiante");
  await expectPath(page, "/entrar");
});

test("a confirmation link that does not work says how to get another", async ({
  page,
}) => {
  const email = newEmail();
  await signUp(page, email);
  // The same page for every address: it never says whether it had an account.
  await expect(
    page.getByText("Si el correo no tenía cuenta, te hemos enviado un enlace"),
  ).toBeVisible();
  const openBroken = async (link: string) => {
    const broken = new URL(link);
    broken.searchParams.set("token", `${broken.searchParams.get("token")}x`);
    await page.goto(broken.toString());
    await expectPath(page, "/entrar");
  };
  const link = await verificationLinkFor(email);
  // A confirmed account signs in instead of getting another link.
  expect(verificationTextFor(email)).toContain(
    "Si ya no funciona y tu cuenta sigue sin confirmar, entra",
  );
  await openBroken(link);
  const notice = page.getByRole("status").filter({
    hasText: "El enlace de confirmación no ha funcionado",
  });
  await expect(notice).toBeVisible();

  // Signing in sends another link, and that one works.
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(PASSWORD);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.locator('[role="alert"][data-slot="alert"]')).toContainText(
    "busca en tu bandeja el enlace más reciente",
  );
  await expect(notice).toHaveCount(0);
  // Counted, not compared: two links made in the same second are identical.
  await expect.poll(() => verificationCountFor(email)).toBe(2);
  const second = await verificationLinkFor(email);
  // If that one fails too, the way out is explained again.
  await openBroken(second);
  await expect(notice).toBeVisible();
  await page.goto(second);
  await expectPath(page, "/estudiante");
});

test("a student gets 403 in the team area", async ({ page }) => {
  await signUpAndVerify(page, newEmail());
  const response = await page.goto("/equipo");
  expect(response?.status()).toBe(403);
  await expect(
    page.getByRole("heading", { name: "No tienes acceso a esta página" }),
  ).toBeVisible();
});

test("the sign-in form reports empty fields accessibly", async ({ page }) => {
  await page.goto("/entrar");
  await page.getByRole("button", { name: "Entrar" }).click();
  const alert = page.locator('[role="alert"][data-slot="alert"]');
  await expect(alert).toBeFocused();
  await expect(page.getByLabel("Correo electrónico")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  await expect(
    page.getByLabel("Correo electrónico"),
  ).toHaveAccessibleDescription("Escribe tu correo electrónico.");
});

test("the password can be shown and hidden without losing it", async ({
  page,
}) => {
  await page.goto("/entrar");
  const password = page.getByLabel("Contraseña");
  await password.fill(PASSWORD);
  await expect(password).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Mostrar la clave" }).click();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue(PASSWORD);
  await page.getByRole("button", { name: "Ocultar la clave" }).click();
  await expect(password).toHaveAttribute("type", "password");
  await expect(password).toHaveValue(PASSWORD);
  await expectPath(page, "/entrar");
});

test("on a phone the scene leaves the sign-in form in reach (M6-18)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/entrar");
  // Decorative, so it has no accessible name to look it up by.
  const scene = page.locator('img[src*="bled"]');
  await expect(scene).toBeVisible();
  await expect
    .poll(() =>
      scene.evaluate(
        (img: HTMLImageElement) => img.complete && img.naturalWidth,
      ),
    )
    .toBeGreaterThan(0);
  await expect(
    page.getByRole("button", { name: "Entrar", exact: true }),
  ).toBeInViewport({ ratio: 1 });
  for (const target of [
    page.getByRole("button", { name: "Mostrar la clave" }),
    page.getByRole("link", { name: "¿Has olvidado tu contraseña?" }),
    page.getByRole("link", { name: "Crear cuenta" }),
  ]) {
    const box = await target.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
    expect(box?.width).toBeGreaterThanOrEqual(44);
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

test("an external ?siguiente= is ignored after sign-in", async ({ page }) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await signOut(page);

  await signIn(page, email, "/entrar?siguiente=//evil.example");
  await expectPath(page, "/estudiante");
  await signOut(page);

  await signIn(page, email, "/entrar?siguiente=https://evil.example/x");
  await expectPath(page, "/estudiante");
  await signOut(page);

  // A local path is honored.
  await signIn(page, email, "/entrar?siguiente=/cuenta/seguridad");
  await expectPath(page, "/cuenta/seguridad");
});

test("a user can delete their account on request from security settings (S-07)", async ({
  page,
}) => {
  const email = newEmail();
  await signUpAndVerify(page, email);
  await page.goto("/cuenta/seguridad");

  const deleteForm = page.getByRole("form", { name: "Eliminar cuenta" });
  // S-17: the notice says what stays, before anything is deleted.
  await expect(
    page.getByText(/^No se borran tus análisis.*versiones de propuesta/),
  ).toBeVisible();
  // It only concerns who has been in the team.
  await expect(page.getByText(/como parte del equipo/)).toHaveCount(0);

  // Submitting without confirmation checkbox or password reports errors accessibly.
  await deleteForm
    .getByRole("button", { name: "Eliminar cuenta definitivamente" })
    .click();
  await expect(page.locator('[role="alert"][data-slot="alert"]')).toBeFocused();

  // Wrong password is rejected accessibly without deleting the account.
  await deleteForm
    .getByLabel("Contraseña actual para confirmar el borrado")
    .fill(`${PASSWORD} wrong`);
  await deleteForm.getByRole("checkbox").check();
  await deleteForm
    .getByRole("button", { name: "Eliminar cuenta definitivamente" })
    .click();
  await expect(page.locator('[role="alert"][data-slot="alert"]')).toBeFocused();
  await expectPath(page, "/cuenta/seguridad");

  // Valid password + confirmation deletes the account and ends on /cuenta/eliminada.
  await deleteForm
    .getByLabel("Contraseña actual para confirmar el borrado")
    .fill(PASSWORD);
  await deleteForm
    .getByRole("button", { name: "Eliminar cuenta definitivamente" })
    .click();
  await expectPath(page, "/cuenta/eliminada");
  await expect(
    page.getByRole("heading", { name: "Cuenta eliminada", level: 1 }),
  ).toBeVisible();

  // Protected areas redirect to sign-in, and the deleted credentials no longer work.
  await page.goto("/estudiante");
  await expect(page).toHaveURL(/\/entrar\?siguiente=%2Festudiante$/);
  await signIn(page, email);
  await expect(page.locator('[role="alert"][data-slot="alert"]')).toBeFocused();
  await expectPath(page, "/entrar");
});

test("password recovery via email resets the password and rejects the old one (S-05)", async ({
  page,
}) => {
  const email = newEmail();
  const newPassword = "new horse battery staple";
  await signUpAndVerify(page, email);
  await signOut(page);

  await page
    .getByRole("link", { name: "¿Has olvidado tu contraseña?" })
    .click();
  await expectPath(page, "/recuperar-contrasena");

  // Unknown emails get the exact same neutral confirmation (no enumeration).
  await page.getByLabel("Correo electrónico").fill(newEmail());
  await page.getByRole("button", { name: "Enviar enlace" }).click();
  await expect(
    page.getByRole("heading", { name: "Revisa tu correo", level: 1 }),
  ).toBeFocused();

  await page.goto("/recuperar-contrasena");
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByRole("button", { name: "Enviar enlace" }).click();
  await expect(
    page.getByRole("heading", { name: "Revisa tu correo", level: 1 }),
  ).toBeVisible();

  const resetLink = await resetPasswordLinkFor(email);
  await page.goto(resetLink);
  await expectPath(page, "/restablecer-contrasena");
  // The reset token is stripped from the browser URL once loaded.
  await expect(page).toHaveURL((url) => !url.searchParams.has("token"));

  // Too-short password is rejected accessibly.
  await page.getByLabel("Nueva contraseña", { exact: true }).fill("short");
  await page.getByRole("button", { name: "Guardar nueva contraseña" }).click();
  await expect(page.locator('[role="alert"][data-slot="alert"]')).toBeFocused();

  await page.getByLabel("Nueva contraseña", { exact: true }).fill(newPassword);
  await page.getByRole("button", { name: "Guardar nueva contraseña" }).click();
  await expect(
    page.getByRole("heading", { name: "Contraseña actualizada", level: 1 }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Ir a entrar" }).click();
  await expectPath(page, "/entrar");

  // Old password is rejected; new password enters the student area.
  await signIn(page, email);
  await expect(page.locator('[role="alert"][data-slot="alert"]')).toBeFocused();
  await expectPath(page, "/entrar");

  await page.getByLabel("Contraseña").fill(newPassword);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expectPath(page, "/estudiante");

  // Reusing the reset link reports it as invalid or expired.
  await page.goto(resetLink);
  await expectPath(page, "/restablecer-contrasena");
  await expect(
    page.getByRole("heading", { name: "Enlace no válido o caducado" }),
  ).toBeVisible();
});
