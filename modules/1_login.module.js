const { isAtLogin, frameByName, LoginRejected, sleep } = require("./navigation");
const { rememberDialog } = require("../utility/alerta");

/** Ingresa y espera el menú lateral. Lanza LoginRejected si AulaNet devuelve al formulario. */
async function loginModule(username, password, page) {
  await page.waitForSelector("#codigo", { timeout: 90_000 });
  // Los avisos del sitio (alert/confirm) se registran y se aceptan. Una sola vez por página.
  page.on("dialog", async (dialog) => {
    console.log(`  💬 Aviso de AulaNet: ${dialog.message()}`);
    rememberDialog(dialog.message());
    await sleep(300);
    await dialog.accept().catch(() => {});
  });

  await page.type("#codigo", username);
  await page.type("#clave", password);
  await Promise.all([
    page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 120_000 }),
    page.click('input[name="Submit"]'),
  ]);

  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    const left = frameByName(page, "leftFrame");
    if (left && await left.$('a[href*="registro_academico.php"]').catch(() => null)) {
      console.log("Sesión iniciada:", await page.title());
      return;
    }
    if (await isAtLogin(page)) throw new LoginRejected("AulaNet no aceptó el ingreso (¿usuario o contraseña?)");
    await sleep(300);
  }
  throw new Error("Ingresé pero no cargó el menú de AulaNet");
}

module.exports = loginModule;
