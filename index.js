const puppeteer = require("puppeteer");

const {
  loginModule,
  navigation,
  enrollSubjectsModule,
} = require("./modules");
const setupLogging = require("./utility/logger");
const { avisar } = require("./utility/alerta");
const startStatusServer = require("./utility/statusServer");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Auto {
  _url = process.env.UMB_URL || "https://aulanet.umb.edu.co/aulanet_jh/login.php?sale=1&u=umb";
  _username = "";
  _password = "";

  // Reinicio ante crash / sesión caída
  // Reinicia sin límite, con espera creciente. Solo se rinde si la clave nunca funcionó,
  // para no bloquear la cuenta a punta de intentos.
  _restartDelayMs = 5_000;
  _maxRestartDelayMs = 60_000;
  _maxLoginRejected = 3;
  _loggedInOnce = false;

  constructor(username, password) {
    this._username = username;
    this._password = password;
  }

  /** Un intento completo: abrir Chrome → login → navegar → inscribir (hasta terminar o crashear). */
  async _runOnce(statusServer) {
    const browser = await puppeteer.launch({
      headless: true,
      args: ["--window-size=1280,900", "--window-position=0,0"],
    });

    try {
      const page = await browser.newPage();
      await page.setViewport({ width: 1920, height: 1080 });
      await page.goto(this._url, { waitUntil: "domcontentloaded", timeout: 120_000 });

      // Paso 1-3: login y navegación hasta la pantalla de matrícula.
      await loginModule(this._username, this._password, page);
      this._loggedInOnce = true;
      const onWaiting = ({ tries, text }) => {
        this._failures = 0; // AulaNet respondió: no es una falla
        statusServer.update({ state: "waiting", cycle: tries, subjects: [], lastError: text });
      };
      await navigation.enterMatricula(page, { onWaiting });

      // Paso 4: inscripción automática. Reporta estado al dashboard/log en cada ciclo.
      // Lanza FatalRestart si la sesión se cae → lo captura main() para reiniciar desde 0.
      await enrollSubjectsModule(page, {
        onStatus: (status) => {
          if (!status.lastError) this._failures = 0;
          statusServer.update(status);
        },
        onWaiting,
      });

      // Éxito: dejamos el navegador principal ABIERTO (no browser.close()).
      return { done: true };
    } catch (error) {
      const network = /net::|ERR_|Navigation timeout/.test(error.message);
      // Caída del sitio o de internet: solo aviso. Cualquier otra falla repetida: sirena.
      if (this._failures >= (network ? 9 : 3)) {
        await avisar({
          codigo: network ? "sitio-caido" : "falla-repetida", sirena: !network, page: (await browser.pages().catch(() => [])).at(-1),
          titulo: network ? "AulaNet o internet no responden" : "El bot falla una y otra vez",
          detalle: `${this._failures + 1} fallas seguidas. Última: ${error.message}`,
        });
      }
      // Fallo fatal en este intento: cerrar Chrome para reiniciar limpio.
      console.error("  Cerrando Chrome para reiniciar limpio…");
      await browser.close().catch(() => {});
      throw error;
    }
  }

  /** Abre una segunda ventana de Chrome, pequeña, con el dashboard de estado. */
  async _openMonitor(url) {
    try {
      // --app abre una ventana mínima (sin barra de pestañas) directo en la URL.
      return await puppeteer.launch({
        headless: false,
        defaultViewport: null,
        args: [`--app=${url}`, "--window-size=340,470", "--window-position=1560,40"],
      });
    } catch (error) {
      console.error("  No se pudo abrir la ventana monitor:", error.message);
      return null;
    }
  }

  async main() {
    setupLogging("files"); // console.log/error → también a files/log_*.txt
    const statusServer = await startStatusServer(Number(process.env.UMB_PUERTO) || 4599, "files");
    console.log(`📊 Dashboard de estado: ${statusServer.url}`);
    if (!process.env.UMB_SIN_MONITOR) await this._openMonitor(statusServer.url);

    this._failures = 0;
    let rejected = 0; // rechazos de la clave
    for (let attempt = 1; ; attempt++) {
      try {
        if (attempt > 1) {
          console.log(`\n🔄 Reinicio #${attempt - 1}: abriendo Chrome desde cero…`);
          statusServer.update({ state: "restarting", cycle: 0, subjects: [] });
        }
        await this._runOnce(statusServer);
        console.log("\n✅ Flujo completo. Navegador principal y monitor quedan abiertos.");
        return; // terminado con éxito
      } catch (error) {
        console.error(`\n💥 Intento ${attempt} falló:`, error.message);
        statusServer.update({ state: "restarting", cycle: 0, subjects: [], lastError: error.message });
        if (error instanceof navigation.LoginRejected && !this._loggedInOnce && ++rejected >= this._maxLoginRejected) {
          console.error("\n🛑 AulaNet rechazó el ingreso 3 veces. Me detengo para no bloquear la cuenta: revisa usuario y clave.");
          statusServer.update({ state: "session-lost", cycle: 0, subjects: [], lastError: error.message });
          await avisar({ codigo: "clave-rechazada", titulo: "AulaNet rechazó el usuario o la contraseña", detalle: "El bot se detuvo.", sirena: true });
          process.exit(1);
        }
        const delay = Math.min(this._restartDelayMs * 2 ** this._failures++, this._maxRestartDelayMs);
        console.log(`   Reintentando en ${delay / 1000}s…`);
        await sleep(delay);
      }
    }
  }
}

// leer parametros de linea de comandos (con respaldo en variables de entorno)
const args = process.argv.slice(2);
const username = args[0] ?? process.env.UMB_USERNAME;
const password = args[1] ?? process.env.UMB_PASSWORD;

if (!username || !password) {
  console.error("Faltan las credenciales. Uso:");
  console.error("  node index.js <codigo_estudiantil> <contraseña>");
  console.error("o define las variables de entorno UMB_USERNAME y UMB_PASSWORD.");
  process.exit(1);
}

const instance = new Auto(username, password);
instance
  .main()
  .then(() => {
    console.log("Supervisor finalizado.");
  })
  .catch((error) => {
    console.error("Error no controlado en el supervisor:", error);
  });
