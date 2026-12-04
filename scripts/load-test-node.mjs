// Alternativa nativa en Node.js (sin instalar k6) para la prueba de carga de 3+ minutos del HPA
// Uso: node scripts/load-test-node.mjs https://<tu-dominio>.cloudfront.net 200 40
const baseUrl = (process.argv[2] || 'http://localhost:8080').replace(/\/$/, '');
const durationSec = Number(process.argv[3] || 200);
const concurrency = Number(process.argv[4] || 40);

const targetUrl = `${baseUrl}/api/menu`;
const endTime = Date.now() + durationSec * 1000;
let total = 0;
let ok = 0;
let fail = 0;

console.log(`Iniciando prueba de carga contra ${targetUrl}`);
console.log(`Duración: ${durationSec}s | Concurrencia: ${concurrency} workers`);

async function worker() {
  while (Date.now() < endTime) {
    try {
      const res = await fetch(targetUrl);
      total++;
      if (res.ok) ok++;
      else fail++;
      await res.text();
    } catch {
      total++;
      fail++;
    }
  }
}

const reporter = setInterval(() => {
  const remaining = Math.max(0, Math.round((endTime - Date.now()) / 1000));
  console.log(`[${new Date().toISOString()}] Requests: ${total} (OK: ${ok}, Fail: ${fail}) | Restante: ${remaining}s`);
}, 10000);

await Promise.all(Array.from({ length: concurrency }, () => worker()));
clearInterval(reporter);
console.log(`Prueba finalizada. Total=${total}, OK=${ok}, Fail=${fail}`);
