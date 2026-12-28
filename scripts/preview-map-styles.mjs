// TEMPORÁRIO: desenha os estilos novos e os atuais do mapa do motoboy com os dados reais do Mapbox.
//   node scripts/preview-map-styles.mjs <arquivo .env.local> <pasta de saída>
// O token só passa pela memória e pelas consultas ao Mapbox; nada dele é escrito.
import { mkdirSync, readFileSync } from "node:fs";
import http from "node:http";
import { chromium } from "@playwright/test";

const [envFile, out] = process.argv.slice(2);
const env = Object.fromEntries(readFileSync(envFile, "utf8").split(/\r?\n/).map((line) => line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"#]*)"?/))
  .filter(Boolean).map((m) => [m[1], m[2].trim()]));
const token = env.NEXT_PUBLIC_MAPBOX_MAP_TOKEN;
if (!token) throw new Error("NEXT_PUBLIC_MAPBOX_MAP_TOKEN não está no arquivo");
mkdirSync(out, { recursive: true });
const file = (path) => readFileSync(new URL(path, import.meta.url));
const server = http.createServer((request, response) => {
  const files = { "/gl.js": ["text/javascript", "../node_modules/mapbox-gl/dist/mapbox-gl.js"], "/gl.css": ["text/css", "../node_modules/mapbox-gl/dist/mapbox-gl.css"] };
  const [type, path] = files[request.url] ?? [];
  response.writeHead(200, { "content-type": type ?? "text/html" });
  response.end(path ? file(path) : '<link rel="stylesheet" href="/gl.css"><style>body{margin:0}</style><div id="m"></div><script src="/gl.js"></script>');
});
await new Promise((done) => server.listen(3000, done));
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 420, height: 640 }, deviceScaleFactor: 2 });
const clean = (text) => text.replaceAll(token, "***").replace(/access_token=[^&\s"]+/g, "access_token=***");
page.on("console", (message) => { if (message.type() === "error") console.log("console:", clean(message.text()).slice(0, 300)); });
await page.goto("http://localhost:3000/");
const views = [["cheio", 393, 608, [-46.84066, -23.00298], 12.06], ["faixa", 358, 164, [-46.84066, -23.0049], 12.4], ["perto", 393, 608, [-46.8371, -23.001], 16.5]];
for (const [theme, old] of [["escuro", "dark-v11"], ["claro", "streets-v12"]]) {
  const own = JSON.parse(file(`../supabase/map-styles/rpm-motoboy-${theme}.json`));
  for (const [when, style] of [["antes", `mapbox://styles/mapbox/${old}`], ["depois", own]]) for (const [name, width, height, center, zoom] of views) {
    const errors = await page.evaluate(({ style, width, height, center, zoom, token }) => new Promise((done) => {
      const box = document.getElementById("m"); box.innerHTML = ""; box.className = ""; box.style.cssText = `width:${width}px;height:${height}px`;
      mapboxgl.accessToken = token;
      const errors = [];
      const map = new mapboxgl.Map({ container: box, style, center, zoom, projection: "mercator", fadeDuration: 0, interactive: false });
      map.on("error", (event) => errors.push(String(event.error?.message ?? event.error)));
      map.once("idle", () => done(errors)); setTimeout(() => done([...errors, "tempo esgotado"]), 40000);
    }), { style, width, height, center, zoom, token });
    await page.locator("#m").screenshot({ path: `${out}/${name}-${theme}-${when}.jpg`, type: "jpeg", quality: 88 });
    console.log(name, theme, when, errors.length ? clean(errors.slice(0, 3).join(" | ")) : "ok");
  }
}
await browser.close(); server.close();
