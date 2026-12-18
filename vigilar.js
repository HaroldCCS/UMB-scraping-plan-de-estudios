/**
 * Lo ejecuta Claude en segundo plano: termina (y así lo despierta) en cuanto el bot registra un
 * aviso nuevo, o si el bot se cae o se congela (en ese caso también hace sonar la sirena).
 *   node vigilar.js [bytes ya leídos de eventos.jsonl]
 */
const fs = require("fs");
const path = require("path");
const { avisar } = require("./utility/alerta");
const { execSync } = require("child_process");

const EVENTS = path.join(__dirname, "files", "eventos.jsonl");
const STATUS = path.join(__dirname, "files", "status.json");
const size = () => { try { return fs.statSync(EVENTS).size; } catch { return 0; } };
const from = process.argv[2] === undefined ? size() : Number(process.argv[2]);
const botAlive = () => { try { execSync("pgrep -f '^node index.js'"); return true; } catch { return false; } };
const frozen = () => {
  try { const s = JSON.parse(fs.readFileSync(STATUS, "utf8")); return !s.done && Date.now() - s.updatedAt > 5 * 60_000; } catch { return false; }
};

(async () => {
  let bad = 0;
  for (;;) {
    if (size() > from) {
      await new Promise((r) => setTimeout(r, 3000)); // junta avisos casi simultáneos
      const end = size();
      console.log(fs.readFileSync(EVENTS).subarray(from, end).toString());
      console.log(`Siguiente: node vigilar.js ${end}`);
      return;
    }
    // Varias revisiones seguidas, para no alarmar por un reinicio o al despertar el Mac.
    const problem = !botAlive() ? "El bot se detuvo" : frozen() ? "El bot lleva más de 5 minutos sin responder" : null;
    bad = problem ? bad + 1 : 0;
    if (bad >= 12) { await avisar({ codigo: "bot-caido", titulo: problem, sirena: true }); bad = 0; }
    await new Promise((r) => setTimeout(r, 5000));
  }
})();
