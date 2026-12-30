import AxeBuilder from "@axe-core/playwright";
import { closeDb } from "@ea/db";
import { closeJobs } from "@ea/jobs";
import { expect } from "@playwright/test";
import { seedDemo } from "../../apps/worker/src/commands/seed-demo-scenario.ts";
import { captureJourneyEvidence } from "./evidence.ts";
import { newEmail, signUpAndVerify, test } from "./helpers.ts";

test.afterAll(async () => {
  await closeJobs();
  await closeDb();
});

test("the saved draft keeps its balance when the student changes the selection", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const email = newEmail();
  await signUpAndVerify(page, email);
  await seedDemo(email);
  await page.goto("/estudiante/propuestas");
  // How much of the selection is in it is said once, with the state.
  const selection = page.getByRole("region", {
    name: /Balance de la propuesta/,
  });
  const leftOut = page.getByRole("region", {
    name: "Todavía fuera de la propuesta",
  });
  // And the credits of the proposal, in its document.
  const balance = page
    .getByRole("main")
    .getByRole("definition")
    .filter({ hasText: "en origen" });
  await expect(selection).toContainText(
    "Has unido 18 de los 30 ECTS que elegiste.",
  );
  await expect(
    selection.getByRole("link", { name: "Ver lo que queda fuera" }),
  ).toHaveAttribute("href", "#fuera");
  await expect(leftOut).toContainText("Redes I");
  await expect(leftOut).toContainText("Ingeniería del Software");
  await expect(balance).toHaveText("18 ECTS en destino por 18 ECTS en origen");
  const draft = page.url();
  await captureJourneyEvidence(page, testInfo, "proposal-selection-before");

  await page.goto("/estudiante/asignaturas");
  const stats = page.getByRole("checkbox", { name: /Estadística II/ });
  await expect(stats).toBeChecked();
  for (const name of [
    /Redes I/,
    /Sistemas Operativos/,
    /Ingeniería del Software/,
    /Inteligencia Artificial/,
  ]) {
    await page.getByRole("checkbox", { name }).uncheck();
  }
  await captureJourneyEvidence(page, testInfo, "proposal-selection-change");
  await page.getByRole("button", { name: "Guardar selección" }).click();
  await expect(page).toHaveURL(/asignaturas=guardadas$/);
  await page.goto(draft);
  await expect(selection).toContainText("Has unido los 6 ECTS que elegiste.");
  await expect(balance).toHaveText("18 ECTS en destino por 18 ECTS en origen");
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await expect(selection).toBeVisible();
      await captureJourneyEvidence(
        page,
        testInfo,
        `proposal-selection-${width}-${colorScheme}`,
      );
      const { violations } = await new AxeBuilder({ page })
        .include("#balance")
        .include("section[aria-labelledby=comprobaciones]")
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      expect(violations).toEqual([]);
    }
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/estudiante/asignaturas");
  await stats.uncheck();
  await page.getByRole("button", { name: "Guardar selección" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Vaciar selección" })
    .click();
  await expect(page).toHaveURL(/asignaturas=vaciadas$/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(draft);
  await expect(selection).toContainText(
    "No se puede comprobar cuántos créditos de los que elegiste están unidos.",
  );
  await expect(selection).not.toContainText(/\d+ de (los )?\d+/);
  await captureJourneyEvidence(page, testInfo, "proposal-selection-empty");
});
