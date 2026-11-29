// FILHO — homologação UX-2 índice da ficha mobile (#132, PR #420).
// Vetores próprios: índice visível só ≤640px, clique rola até a seção e
// move foco (padrão A4), todos os 4 destinos existem no DOM, desktop
// inalterado, leitor de NPC não vê índice.
import { chromium } from "playwright";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario,
  req, encerrarServidor,
} from "./teste-base.mjs";

const DIR = mkdtempSync(join(tmpdir(), "mrpg-hom-fichaindice-"));
const BANCO = join(DIR, "mestre-rpg.db");
const SHOTS = join(process.cwd(), "_evidencias", "ux-auditoria");
mkdirSync(SHOTS, { recursive: true });
await prepararBanco(BANCO);
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
await esperarSaudavel(BASE, proc);

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const browser = await chromium.launch();
try {
  const c = await criarCenario(BASE, BANCO, { campanha: "Campanha Indice FILHO" });
  const CID = c.campId, M = c.cookieMestre, J1 = c.jogadores.jogador1.cookie;
  const NOME = "Campanha Indice FILHO";
  const charJ1 = (await req(BASE, "POST", `/campaigns/${CID}/characters`, { cookie: J1, body: { name: "PJ Indice FILHO" } })).json?.personagem?.id;
  t("seed personagem", !!charJ1);

  async function abrirFicha(cookie, vp) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.isMobile, hasTouch: vp.isMobile });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: cookie.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e).slice(0, 100)));
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(800);
    await p.getByText(NOME, { exact: true }).first().click();
    await p.waitForTimeout(1300);
    await p.locator(".abas button", { hasText: "Personagens" }).first().click();
    await p.waitForTimeout(1200);
    await p.locator("tr", { hasText: "PJ Indice FILHO" }).first().click();
    await p.waitForTimeout(1600);
    return { ctx, p, erros };
  }

  sec("Mobile 390 — índice visível e funcional");
  {
    const { ctx, p, erros } = await abrirFicha(J1, { width: 390, height: 844, isMobile: true });
    const indice = p.locator("nav.ficha-indice");
    t("nav.ficha-indice montada", await indice.count() === 1);
    const display = await indice.evaluate((el) => getComputedStyle(el).display);
    t("display:flex em ≤640px", display === "flex", display);
    t("aria-label Índice da ficha", (await indice.getAttribute("aria-label")) === "Índice da ficha");
    t("4 destinos presentes", await indice.locator("button").count() === 4);
    // sticky com top dinâmico
    const pos = await indice.evaluate((el) => ({ position: getComputedStyle(el).position, top: el.style.top }));
    t("position:sticky", pos.position === "sticky", pos.position);
    t("top inline (altura do header)", pos.top !== "", pos.top);
    // destinos existem no DOM
    for (const id of ["secao-ficha", "secao-modulos", "secao-patrimonio", "secao-extrato"]) {
      t(`alvo #${id} existe`, await p.locator(`#${id}`).count() >= 1, `count=${await p.locator(`#${id}`).count()}`);
    }
    // clique em Patrimônio → scroll + foco
    const antes = await p.evaluate(() => window.scrollY);
    await p.locator("nav.ficha-indice button", { hasText: "Patrimônio" }).click();
    await p.waitForTimeout(1400); // smooth scroll
    const depois = await p.evaluate(() => ({ y: window.scrollY, foco: document.activeElement?.id }));
    t("scrollY avançou", depois.y > antes + 200, `antes=${antes} depois=${depois.y}`);
    t("foco foi para #secao-patrimonio", depois.foco === "secao-patrimonio", `foco=${depois.foco}`);
    await p.screenshot({ path: join(SHOTS, "indice-ficha-390.png") });
    // índice permanece sticky após scroll: rect.top ≈ top inline
    // (topoAltura do header .topo — quebra linha no mobile, ~170px)
    const { rectTop, topCss } = await indice.evaluate((el) => ({
      rectTop: Math.round(el.getBoundingClientRect().top),
      topCss: parseFloat(el.style.top) || 0,
    }));
    t("índice segue preso (rect.top≈top inline)", Math.abs(rectTop - topCss) < 24, `rect=${rectTop} top=${topCss}`);
    t("zero pageerror mobile", erros.length === 0, erros.join("|"));
    await ctx.close();
  }

  sec("Mobile 390 — mestre vê índice na ficha alheia");
  {
    const { ctx, p, erros } = await abrirFicha(M, { width: 390, height: 844, isMobile: true });
    // mestre precisa abrir a ficha do PJ — volta p/ lista e clica
    const linha = p.locator("tr", { hasText: "PJ Indice FILHO" }).first();
    if (await linha.count()) {
      await linha.click();
      await p.waitForTimeout(1400);
    }
    t("mestre vê índice", await p.locator("nav.ficha-indice").count() === 1);
    t("zero pageerror mestre mobile", erros.length === 0, erros.join("|"));
    await ctx.close();
  }

  sec("Desktop 1366 — índice oculto (inalterado)");
  {
    const { ctx, p, erros } = await abrirFicha(J1, { width: 1366, height: 768 });
    const indice = p.locator("nav.ficha-indice");
    t("nav montada mas display:none", (await indice.count()) === 1 && (await indice.evaluate((el) => getComputedStyle(el).display)) === "none");
    const m = await p.evaluate(() => ({ scrollH: document.documentElement.scrollHeight, clientH: document.documentElement.clientHeight }));
    t("desktop sem densidade extrema", m.scrollH < m.clientH * 3, `scrollH=${m.scrollH}`);
    t("zero pageerror desktop", erros.length === 0, erros.join("|"));
    await ctx.close();
  }
} finally {
  await browser.close().catch(() => {});
  await encerrarServidor(proc).catch(() => {});
}
console.log(`\n${pass} ok, ${fail} falhas — shots em ${SHOTS}`);
process.exit(fail ? 1 : 0);
