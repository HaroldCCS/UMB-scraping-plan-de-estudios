/**
 * Sirena de ambulancia a todo volumen. Uso: node utility/sirena.js [segundos=180] [volumen=100]
 * Se detiene con ./silenciar.sh y al terminar devuelve el volumen que había.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync, spawn } = require("child_process");

const FILES = path.join(__dirname, "..", "files");
const PID = path.join(FILES, "sirena.pid");
const MUTE = path.join(FILES, "sirena_silenciada_hasta");
const seconds = Number(process.argv[2]) || 180;
const volume = process.argv[3] === undefined ? 100 : Number(process.argv[3]);
const osa = (script) => execFileSync("osascript", ["-e", script]).toString().trim();

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
try { if (Number(fs.readFileSync(MUTE, "utf8")) > Date.now()) process.exit(0); } catch { /* no silenciada */ }
try { if (alive(Number(fs.readFileSync(PID, "utf8")))) process.exit(0); } catch { /* no hay otra sonando */ }
fs.mkdirSync(FILES, { recursive: true });
fs.writeFileSync(PID, String(process.pid));

// Dos tonos alternados (960/770 Hz), 4 s por vuelta, WAV mono de 16 bits.
function wav() {
  const rate = 44100, n = rate * 4, data = Buffer.alloc(44 + n * 2);
  data.write("RIFF", 0); data.writeUInt32LE(36 + n * 2, 4); data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34);
  data.write("data", 36); data.writeUInt32LE(n * 2, 40);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    phase += (2 * Math.PI * (Math.floor(i / (rate / 2)) % 2 ? 770 : 960)) / rate;
    const s = Math.max(-1, Math.min(1, 1.6 * (Math.sin(phase) + 0.35 * Math.sin(3 * phase))));
    data.writeInt16LE(Math.round(s * 32000), 44 + i * 2);
  }
  return data;
}

const file = path.join(os.tmpdir(), "umb-sirena.wav");
fs.writeFileSync(file, wav());
let before = null;
try { before = { vol: osa("output volume of (get volume settings)"), muted: osa("output muted of (get volume settings)") }; } catch { /* sin control de volumen */ }
let player = null, ended = false;
function finish() {
  if (ended) return;
  ended = true;
  if (player) player.kill();
  try { if (before) osa(`set volume output volume ${before.vol} output muted ${before.muted}`); } catch { /* nada */ }
  fs.rmSync(PID, { force: true });
  process.exit(0);
}
process.on("SIGTERM", finish); process.on("SIGINT", finish);
setTimeout(finish, seconds * 1000);
(function loop() {
  if (ended) return;
  try { osa(`set volume output volume ${volume} output muted false`); } catch { /* nada */ }
  player = spawn("afplay", [file]);
  player.on("exit", () => setTimeout(loop, 50));
  player.on("error", finish);
})();
