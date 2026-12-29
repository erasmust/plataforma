import AxeBuilder from "@axe-core/playwright";
import { grantTeamRole } from "@ea/identity";
import { expect, type Page } from "@playwright/test";
import pg from "pg";
import {
  expectPath,
  newEmail,
  signOut,
  signUpAndVerify,
  test,
  waitForAnimations,
} from "./helpers.ts";
import { saveProfile, seedStudies } from "./student-catalog-seed.ts";

async function expectNoAxeViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => n.target.join(" ")),
    })),
  ).toEqual([]);
}

test.describe("student frame (M6-02)", () => {
  test("the sidebar marks the current section and hides sections without data", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signUpAndVerify(page, newEmail());
    // The welcome of a new account has no menu; the other pages keep it.
    await page.goto("/estudiante/plazos");

    const nav = page.getByRole("navigation", { name: "Principal" });
    await expect(nav.getByRole("link", { name: "Calendario" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    const links = [
      ["Inicio", "/estudiante"],
      ["Destinos", "/estudiante/comparar"],
      ["Plan de estudios", "/estudiante/plan"],
      ["Tu semestre", "/estudiante/plan"],
      ["Asignaturas", "/estudiante/asignaturas"],
      ["Tus análisis", "/estudiante/analisis"],
      ["Mis propuestas", "/estudiante/propuestas"],
      ["Documentos", "/estudiante/documentos"],
      ["Calendario", "/estudiante/plazos"],
      ["Fuentes", "/estudiante/fuentes"],
    ] as const;
    // The pages of a section show while it is open, and only then.
    const tools = [
      "Tu semestre",
      "Asignaturas",
      "Tus análisis",
      "Mis propuestas",
      "Documentos",
    ];
    const pages = [
      ["Tabla", "/estudiante/comparar"],
      ["Mapa", "/estudiante/comparar/mapa"],
      ["Guardados", "/estudiante/comparar/guardados"],
      ["Comparar", "/estudiante/comparar/frente-a-frente"],
    ] as const;
    await expect(nav.getByRole("link")).toHaveText(
      links.map(([name]) => name).filter((name) => !tools.includes(name)),
    );
    await nav.getByRole("link", { name: "Plan de estudios" }).click();
    await expectPath(page, "/estudiante/plan");
    await expect(nav.getByRole("link")).toHaveText(links.map(([name]) => name));
    for (const [name, path] of links) {
      const link = nav.getByRole("link", { name, exact: true });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute("href", path);
    }
    await nav.getByRole("link", { name: "Destinos", exact: true }).click();
    for (const [name, path] of pages) {
      const link = nav.getByRole("link", { name, exact: true });
      await link.click();
      await expectPath(page, path);
      await expect(link).toHaveAttribute("aria-current", "page");
      await expect(
        nav.getByRole("link", { name: "Destinos", exact: true }),
      ).toHaveAttribute("aria-current", "true");
      await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
    }
    await nav.getByRole("link", { name: "Plan de estudios" }).click();
    await expectPath(page, "/estudiante/plan");
    for (const name of ["Mensajes", "Histórico", "Becas y costes", "Erasmo"]) {
      await expect(page.getByRole("link", { name })).toHaveCount(0);
    }

    // Without a saved profile the sidebar asks for it and invents nothing.
    const account = page.getByRole("button", { name: /^Tu cuenta/ });
    await account.click();
    await expect(
      page
        .getByRole("dialog", { name: "Tu cuenta" })
        .getByRole("link", { name: /^Tu perfil/ }),
    ).toContainText("Complétalo para empezar");
    await page.keyboard.press("Escape");
    await expect(account).toBeFocused();

    // The student area has its own frame: one main landmark, no public header.
    await expect(page.getByRole("main")).toHaveCount(1);
    await expect(page.getByRole("banner")).toHaveCount(0);
    await expectNoAxeViolations(page);

    await nav.getByRole("link", { name: "Tus análisis" }).click();
    await expectPath(page, "/estudiante/analisis");
    await expect(
      nav.getByRole("link", { name: "Tus análisis" }),
    ).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "Inicio" })).not.toHaveAttribute(
      "aria-current",
      "page",
    );

    await signOut(page);
  });

  test("an unknown address says so in Spanish and offers a way out", async ({
    page,
  }) => {
    const title = "No encontramos esta página";
    const home = page
      .getByRole("main")
      .getByRole("link", { name: "Volver al inicio" });
    const open = async (path: string) => {
      const response = await page.goto(path);
      await expect(
        page.getByRole("heading", { level: 1, name: title }),
      ).toBeVisible();
      await expect(page.getByRole("main")).toHaveCount(1);
      return response?.status();
    };

    expect(await open("/no-existe")).toBe(404);
    await expect(page).toHaveTitle(new RegExp(title));
    await expect(page.getByRole("banner")).toBeVisible();
    await expect(home).toHaveAttribute("href", "/");
    await expectNoAxeViolations(page);

    // Without a session the student area asks for one, whatever the address.
    await page.goto("/estudiante/no-existe");
    await expect(page).toHaveURL(/\/entrar/);

    // In the student area the menu stays.
    await signUpAndVerify(page, newEmail());
    expect(await open("/estudiante/no-existe")).toBe(404);
    await expect(
      page.getByRole("navigation", { name: "Principal" }),
    ).toBeVisible();
    await expect(home).toHaveAttribute("href", "/estudiante");
    await expectNoAxeViolations(page);
  });

  test("the theme choice applies at once, survives a reload and can follow the system again", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signUpAndVerify(page, newEmail());
    // The welcome of a new account has no menu; the other pages keep it.
    await page.goto("/estudiante/plazos");
    const html = page.locator("html");
    await expect(html).not.toHaveAttribute("data-theme", /.+/);
    // People click the visible label; the radio itself is visually hidden.
    const theme = page.getByRole("group", { name: "Tema" });
    const account = page.getByRole("button", { name: /^Tu cuenta/ });

    await account.click();
    await theme.getByText("Oscuro").click();
    await expect(html).toHaveAttribute("data-theme", "dark");
    // The theme attribute changes before the search button finishes fading.
    await waitForAnimations(page);
    await expectNoAxeViolations(page);

    await page.reload();
    await expect(html).toHaveAttribute("data-theme", "dark");
    await account.click();
    await expect(page.getByRole("radio", { name: "Oscuro" })).toBeChecked();

    await theme.getByText("Sistema").click();
    await expect(html).not.toHaveAttribute("data-theme", /.+/);
    await page.reload();
    await expect(html).not.toHaveAttribute("data-theme", /.+/);
  });

  test("on a phone the menu opens as a dialog and closes with Escape or after navigating", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signUpAndVerify(page, newEmail());
    // «Inicio» with a profile: without one it is the welcome, with no menu.
    await saveProfile(page, await seedStudies("Universidad del Menú"));
    await page.goto("/estudiante");

    const menu = page.getByRole("dialog", { name: "Principal" });
    await expect(menu).toBeHidden();
    const open = page.getByRole("button", { name: "Abrir menú" });
    await open.click();
    await expect(menu).toBeVisible();
    await expect(
      menu.getByRole("button", { name: "Cerrar menú" }),
    ).toBeFocused();
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(open).toBeFocused();

    // Choosing the current route does not change the pathname.
    await page.keyboard.press("Enter");
    // Logo, account and then the sections.
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(
      menu.getByRole("button", { name: /^Tu cuenta/ }),
    ).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(
      menu.getByRole("link", { name: "Inicio", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(menu).toBeHidden();
    await expect(open).toBeFocused();

    await open.click();
    await menu.getByRole("link", { name: "Plan de estudios" }).click();
    await expectPath(page, "/estudiante/plan");
    await open.click();
    await menu.getByRole("link", { name: "Mis propuestas" }).click();
    await expectPath(page, "/estudiante/propuestas");
    await expect(menu).toBeHidden();

    await open.click();
    await expect(menu).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator("dialog:modal")).toHaveCount(0);
    await expect(
      page
        .getByRole("navigation", { name: "Principal" })
        .getByRole("link", { name: "Mis propuestas" }),
    ).toBeFocused();
  });

  test("the account menu closes when the keyboard leaves it, and paper drops the bars", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signUpAndVerify(page, newEmail());
    await page.goto("/estudiante/plazos");
    await page.getByRole("button", { name: /^Tu cuenta/ }).click();
    const settings = page.getByRole("link", { name: "Ajustes" });
    await expect(settings).toBeVisible();
    await page.getByRole("main").getByRole("link").first().focus();
    await expect(settings).toBeHidden();

    // The bars are fixed on a phone: on paper they would cover the text.
    await page.setViewportSize({ width: 390, height: 844 });
    const bar = page.getByRole("navigation", { name: "Secciones" });
    await expect(bar).toBeVisible();
    await page.emulateMedia({ media: "print", colorScheme: "dark" });
    await expect(bar).toBeHidden();
    await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
    await page.emulateMedia({ media: "screen", colorScheme: "light" });

    // Zoomed to 400 % there is no height for them either.
    await page.setViewportSize({ width: 320, height: 256 });
    await expect(page.locator("[data-student-bar]")).toHaveCSS(
      "position",
      "static",
    );
    await page.setViewportSize({ width: 1440, height: 900 });

    // With forced colours a filled button keeps an edge.
    await page.emulateMedia({ forcedColors: "active" });
    await page.goto("/estudiante/documentos");
    await expect(page.locator("main a.bg-action").first()).toHaveCSS(
      "border-top-width",
      "1px",
    );
  });

  test("the command palette finds sections with the keyboard and gives the focus back (M6-07)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signUpAndVerify(page, newEmail());
    await page.goto("/estudiante/propuestas");

    const trigger = page.getByRole("button", {
      name: /Buscar asignatura, destino o sección/,
    });
    await trigger.click();
    const palette = page.getByRole("dialog", { name: "Buscar en tu área" });
    const input = palette.getByRole("combobox", {
      name: "Buscar asignatura, destino o sección",
    });
    await expect(input).toBeFocused();
    // Without anything typed, the sections are there.
    await expect(
      palette.getByRole("option", { name: "Destinos" }),
    ).toBeVisible();
    await expect(palette.getByRole("option")).toHaveCount(17);
    // An opacity transition made the section heading fail contrast mid-entry.
    await expect(palette).not.toHaveCSS("transition-property", /opacity|all/);
    await expectNoAxeViolations(page);

    for (const [query, name] of [
      ["Explorador de destinos", "Destinos"],
      ["Asignaturas de origen", "Plan de estudios"],
      ["seleccion", "Plan de estudios"],
      ["plazos", "Calendario"],
      ["catalogo", "Catálogo"],
      ["citas", "Fuentes"],
      ["analisis", "Tus análisis"],
    ] as const) {
      await input.fill(query);
      await expect(
        palette.getByRole("option", { name, exact: true }),
      ).toHaveAttribute("aria-selected", "true");
    }

    // Accents do not matter; both «contexto academico» and «perfil» find it.
    await input.fill("contexto academico");
    // The last option always asks Erasmo what was typed.
    await expect(palette.getByRole("option")).toHaveText([
      "Mi perfil",
      "Preguntar a Erasmo: «contexto academico»",
    ]);
    await expect(
      palette.getByRole("option", { name: "Mi perfil" }),
    ).toBeVisible();
    await input.fill("perfil");
    await expect(
      palette.getByRole("option", { name: "Mi perfil" }),
    ).toBeVisible();
    await input.fill("zzz");
    await expect(palette.getByText("Nada coincide con «zzz».")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(palette).toBeHidden();
    await expect(trigger).toBeFocused();

    // ⌘K or Ctrl+K opens it anywhere; Enter follows the selected option.
    await page.keyboard.press("ControlOrMeta+k");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");
    await input.fill("motor");
    await expect(
      palette.getByRole("option", { name: "Tus análisis" }),
    ).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter");
    await expectPath(page, "/estudiante/analisis");
  });

  test("a menu opened before the page is ready stays open", async ({
    page,
  }) => {
    await signUpAndVerify(page, newEmail());
    let release = () => {};
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/_next/static/**/*.js*", async (route) => {
      await ready;
      await route.continue();
    });
    await page.goto("/estudiante/plazos", { waitUntil: "commit" });
    const account = page.getByRole("button", { name: /^Tu cuenta/ });
    await account.click();
    const menu = page.getByRole("dialog", { name: "Tu cuenta" });
    await expect(menu).toBeVisible();
    release();
    // React has arrived once it knows the button.
    await expect
      .poll(() =>
        account.evaluate((el) =>
          Object.keys(el).some((key) => key.startsWith("__reactProps")),
        ),
      )
      .toBe(true);
    await page.waitForLoadState("networkidle");
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  });

  test("the five sections work by keyboard from the sidebar and the palette", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signUpAndVerify(page, newEmail());
    // The welcome of a new account has no menu; the other pages keep it.
    await page.goto("/estudiante/plazos");
    const nav = page.getByRole("navigation", { name: "Principal" });
    for (const [current, next, path] of [
      ["Inicio", "Destinos", "/estudiante/comparar"],
      ["Comparar", "Plan de estudios", "/estudiante/plan"],
      ["Documentos", "Calendario", "/estudiante/plazos"],
    ] as const) {
      await nav.getByRole("link", { name: current, exact: true }).focus();
      await page.keyboard.press("Tab");
      const link = nav.getByRole("link", { name: next, exact: true });
      await expect(link).toBeFocused();
      await page.keyboard.press("Enter");
      await expectPath(page, path);
      // Its first page, listed below it, is the page itself.
      await expect(link).toHaveAttribute(
        "aria-current",
        next === "Calendario" ? "page" : "true",
      );
    }
    await page.keyboard.press("ControlOrMeta+k");
    const input = page.getByRole("combobox", {
      name: "Buscar asignatura, destino o sección",
    });
    await expect(input).toBeFocused();
    await input.fill("fuentes");
    await page.keyboard.press("Enter");
    await expectPath(page, "/estudiante/fuentes");
  });
});

test.describe("one frame for the whole student product", () => {
  test("a student keeps the menu, the search and the left edge in every section", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signUpAndVerify(page, newEmail());
    const nav = page.getByRole("navigation", { name: "Principal" });
    const heading = page.getByRole("main").getByRole("heading", { level: 1 });
    for (const path of [
      "/estudiante/comparar",
      "/estudiante/plan",
      "/estudiante/asignaturas",
      "/estudiante/analisis",
      "/estudiante/propuestas",
      "/estudiante/documentos",
      "/estudiante/plazos",
      "/catalogo",
      "/cuenta/seguridad",
    ]) {
      await page.goto(path);
      await expect(nav).toBeVisible();
      await expect(page.getByRole("main")).toHaveCount(1);
      await expect(page.getByRole("banner")).toHaveCount(0);
      await expect(heading).toBeVisible();
      // The page itself, not its title: an empty state can be a padded card.
      const content = page.locator(
        "main > div > div:last-child > :visible, main > div > h1",
      );
      // Settings are a narrower column in the middle, as in the design (M6-25).
      expect((await content.first().boundingBox())?.x, path).toBe(
        path === "/cuenta/seguridad" ? 388 : 272,
      );
    }

    const logo = page.getByRole("link", { name: "erasmust, ir al inicio" });
    expect((await logo.boundingBox())?.x).toBe(10);
    await page.getByRole("button", { name: /^Tu cuenta/ }).click();
    const security = page.getByRole("link", { name: "Ajustes" });
    await expect(security).toHaveAttribute("aria-current", "page");
    await expect(heading).toHaveText("Ajustes");
    await expectNoAxeViolations(page);
    await page.keyboard.press("Escape");
    for (const width of [1440, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          ),
        )
        .toBeLessThanOrEqual(0);
    }
    const confirm = page.getByRole("checkbox");
    const box = await confirm.boundingBox();
    expect(box?.width).toBe(20);
    expect(box?.height).toBe(20);
    const label = await page.locator("label", { has: confirm }).boundingBox();
    expect(label?.height).toBeGreaterThanOrEqual(44);
    await page.keyboard.press("ControlOrMeta+k");
    await expect(
      page.getByRole("dialog", { name: "Buscar en tu área" }),
    ).toBeVisible();
  });

  test("a visitor never sees the student menu", async ({ page }) => {
    await page.goto("/catalogo");
    await expect(page.getByRole("banner")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Catálogo público", level: 1 }),
    ).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await expect(page.locator('a[href^="/estudiante"]')).toHaveCount(0);
    await page.goto("/cuenta/seguridad");
    await expectPath(page, "/entrar");
  });

  test("someone in the team who is not a student never sees the student menu", async ({
    page,
  }) => {
    const email = newEmail();
    await signUpAndVerify(page, email);
    await grantTeamRole({ email });
    const db = new pg.Pool({
      connectionString: process.env.DATABASE_ADMIN_URL,
    });
    try {
      const { rowCount } = await db.query(
        `UPDATE identity.membership SET revoked_at = now()
         WHERE role = 'student' AND user_id =
           (SELECT id FROM identity."user" WHERE email = $1)`,
        [email],
      );
      expect(rowCount).toBe(1);
    } finally {
      await db.end();
    }
    for (const [path, title] of [
      ["/catalogo", "Catálogo público"],
      ["/cuenta/seguridad", "Ajustes"],
    ] as const) {
      await page.goto(path);
      await expect(
        page.getByRole("heading", { name: title, level: 1 }),
      ).toBeVisible();
      await expect(page.getByRole("banner")).toBeVisible();
      await expect(
        page.getByRole("navigation", { name: "Principal" }),
      ).toHaveCount(0);
      await expect(page.locator('a[href^="/estudiante"]')).toHaveCount(0);
      await expect(page.getByRole("button", { name: /Busca/ })).toHaveCount(0);
    }
  });
});

test.describe("student navigation on a small touch screen", () => {
  test.use({
    viewport: { width: 320, height: 640 },
    isMobile: true,
    hasTouch: true,
    colorScheme: "dark",
    reducedMotion: "reduce",
  });

  test("the bottom bar reaches the main sections and marks the open one", async ({
    page,
  }) => {
    await signUpAndVerify(page, newEmail());
    // «Inicio» with a profile: without one it is the welcome, with no menu.
    await saveProfile(page, await seedStudies("Universidad del Menú"));
    await page.goto("/estudiante");
    const bar = page.getByRole("navigation", { name: "Secciones" });
    await expect(bar.getByRole("link")).toHaveCount(4);
    for (const [name, path] of [
      ["Destinos", "/estudiante/comparar"],
      ["Plan de estudios", "/estudiante/plan"],
      ["Calendario", "/estudiante/plazos"],
      ["Inicio", "/estudiante"],
    ] as const) {
      const link = bar.getByRole("link", { name, exact: true });
      await link.tap();
      await expectPath(page, path);
      await expect(link).toHaveAttribute(
        "aria-current",
        name === "Destinos" || name === "Plan de estudios" ? "true" : "page",
      );
      await expect(bar.locator("[aria-current]")).toHaveCount(1);
      const box = await link.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect(box?.width).toBeGreaterThanOrEqual(44);
    }
    await expectNoAxeViolations(page);

    // The last control of a page can scroll clear of the bar.
    await page.goto("/estudiante/propuestas");
    await expect(
      bar.getByRole("link", { name: "Plan de estudios" }),
    ).toHaveAttribute("aria-current", "true");
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    const control = page.locator("main a, main button").last();
    await expect(control).toBeVisible();
    await expect(bar).toBeVisible();
    const last = await control.boundingBox();
    const top = await bar.boundingBox();
    if (!last || !top) throw new Error("the control and the bar need a box");
    expect(last.y + last.height).toBeLessThanOrEqual(top.y);
  });

  test("the drawer and palette reach the same routes in dark mode with reduced motion", async ({
    page,
  }) => {
    await signUpAndVerify(page, newEmail());
    // «Inicio» with a profile: without one it is the welcome, with no menu.
    await saveProfile(page, await seedStudies("Universidad del Menú"));
    await page.goto("/estudiante");
    const search = page.getByRole("button", { name: "Buscar en tu área" });
    await search.tap();
    const palette = page.getByRole("dialog", { name: "Buscar en tu área" });
    await expect(palette.getByRole("combobox")).toBeFocused();
    await expect(palette).toHaveCSS("transition-duration", "0s");
    expect(
      await palette.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await expectNoAxeViolations(page);
    await palette.getByRole("option", { name: "Plan de estudios" }).tap();
    await expectPath(page, "/estudiante/plan");
    const menu = page.getByRole("dialog", { name: "Principal" });
    for (const [name, path] of [
      ["Inicio", "/estudiante"],
      ["Destinos", "/estudiante/comparar"],
      ["Calendario", "/estudiante/plazos"],
      ["Fuentes", "/estudiante/fuentes"],
    ] as const) {
      await page.getByRole("button", { name: "Abrir menú" }).tap();
      const link = menu.getByRole("link", { name, exact: true });
      await expect(link).toHaveAttribute("href", path);
      await link.tap();
      await expectPath(page, path);
      await expect(menu).toBeHidden();
    }
  });
});
