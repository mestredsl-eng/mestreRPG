// Homologação FILHO E2E — ambientação fotográfica (#132, PR #417).
// Vetores próprios: login com fundo fotográfico, capa determinística por
// campanha (FNV-1a — reimplementado aqui p/ conferir o src esperado),
// lazy loading, fallback onError, crédito do fotógrafo e mobile 390.
import { chromium } from "playwright";
import { mkdtempSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario, encerrarServidor } from "./teste-base.mjs";

const DIR = mkdtempSync(join(tmpdir(), "mrpg-hom-ambiente-filho-"));
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const SHOTS = join(DIR, "shots");
mkdirSync(SHOTS, { recursive: true });
await prepararBanco(BANCO);
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
await esperarSaudavel(BASE, proc);

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

// FNV-1a 32-bit — mesma função de site/src/ambientes.ts
// O catálogo cresce a cada leva visual (#422: 33 refs) — deriva os photo ids
// direto do fonte para não quebrar a cada ampliação.
const fonte = readFileSync(new URL("./site/src/ambientes.ts", import.meta.url), "utf8");
const IDS = [...fonte.matchAll(/id: "([^"]+)"/g)].map((m) => m[1]);
// #471 f17e7bb4: catálogo auto-hospedado — imagem = path local
// /ambientes/<id>.jpg (zero hotlink externo, ordem Dono).
const URLS = [...fonte.matchAll(/imagem: "([^"]+)"/g)].map((m) => m[1]);
if (!URLS.length || URLS.length !== IDS.length) {
  console.error(`catalogo ambientes.ts inconsistente: ${IDS.length} ids / ${URLS.length} fotos`);
  process.exit(1);
}
// todo imagem é path local e o arquivo existe em site/public
const externas = URLS.filter((u) => /^https?:\/\//.test(u));
const faltando = URLS.filter((u) => !existsSync(new URL(`./site/public${u}`, import.meta.url)));
if (externas.length || faltando.length) {
  console.error(`catalogo quebrado: ${externas.length} hotlinks / ${faltando.length} arquivos ausentes (${faltando.slice(0, 3).join(",")})`);
  process.exit(1);
}
function ambienteEsperado(id) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return URLS[h % URLS.length];
}

const browser = await chromium.launch();
try {
  const c = await criarCenario(BASE, BANCO, { campanha: "Campanha Visual FILHO" });
  const CID = c.campId;

  sec("Login — fundo fotográfico");
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.waitForTimeout(1200);
    const login = p.locator(".login-ambiente");
    t("container login-ambiente monta", await login.count() === 1, `count=${await login.count()}`);
    // fundo vem de --imagem-login (imagem de rua-na-neblina = AMBIENTE_LOGIN)
    const estilo = await login.evaluate((el) => getComputedStyle(el, "::before").backgroundImage);
    t("::before tem background-image fotográfico", estilo.includes("/ambientes/") || estilo.includes("linear-gradient"), estilo.slice(0, 120));
    t("painel de login legível presente", await p.locator(".login-ambiente-painel").count() === 1);
    t("zero pageerror login", erros.length === 0, erros.join("|"));
    await p.screenshot({ path: join(SHOTS, "login-1366.png") });
    await ctx.close();
  }

  sec("Campanhas — capa determinística por campanha");
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: c.cookieMestre.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(1200);
    const card = p.locator(".cartao-campanha").filter({ hasText: "Campanha Visual FILHO" }).first();
    t("cartão da campanha visível", await card.count() === 1);
    const img = card.locator("img.cartao-campanha-fundo");
    t("img de fundo presente", await img.count() === 1);
    const src = await img.getAttribute("src");
    const esperado = ambienteEsperado(CID);
    t(`src determinístico FNV → ${esperado}`, src?.includes(esperado), src);
    t("loading=lazy", (await img.getAttribute("loading")) === "lazy");
    t("alt vazio (decorativo)", (await img.getAttribute("alt")) === "");
    t("conteúdo do cartão acima do fundo", await card.locator(".cartao-campanha-conteudo").count() === 1);
    // determinismo: recarregar → mesmo src
    await p.reload({ waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(1000);
    const src2 = await p.locator(".cartao-campanha").filter({ hasText: "Campanha Visual FILHO" }).locator("img.cartao-campanha-fundo").getAttribute("src");
    t("mesmo src após reload (determinístico)", src === src2, `${src} vs ${src2}`);
    t("zero pageerror campanhas", erros.length === 0, erros.join("|"));
    await p.screenshot({ path: join(SHOTS, "campanhas-1366.png") });
    await ctx.close();
  }

  sec("Fallback — imagem quebrada não quebra o cartão");
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: c.cookieMestre.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    // simula asset local fora: aborta requests p/ /ambientes/*.jpg
    await p.route("**/ambientes/**", (route) => route.abort());
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(1200);
    const card = p.locator(".cartao-campanha").filter({ hasText: "Campanha Visual FILHO" }).first();
    t("cartão continua funcional sem CDN", await card.count() === 1);
    const img = card.locator("img.cartao-campanha-fundo");
    const display = await img.evaluate((el) => getComputedStyle(el).display);
    t("onError esconde img quebrada (display:none)", display === "none", display);
    t("texto do cartão segue legível", await card.getByText("Campanha Visual FILHO").count() >= 1);
    t("zero pageerror offline", erros.length === 0, erros.join("|"));
    await p.screenshot({ path: join(SHOTS, "campanhas-offline-1366.png") });
    await ctx.close();
  }

  sec("Mobile 390 — login + cartão");
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.waitForTimeout(1200);
    t("login mobile monta", await p.locator(".login-ambiente").count() === 1);
    await ctx.addCookies([{ name: "mestre_rpg_session", value: c.cookieMestre.split("=")[1], url: BASE }]);
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(1200);
    t("cartão mobile com img", await p.locator(".cartao-campanha img.cartao-campanha-fundo").count() >= 1);
    t("zero pageerror mobile", erros.length === 0, erros.join("|"));
    await p.screenshot({ path: join(SHOTS, "login-390.png") });
    await ctx.close();
  }
} finally {
  await browser.close();
  await encerrarServidor(proc);
}
console.log(`\n${pass} ok, ${fail} falhas — shots em ${SHOTS}`);
process.exit(fail ? 1 : 0);
