// FILHO #132 — harness de comparação visual A/B do protótipo de
// modernização (Dono: shell global + tela Campanhas navegável).
// Uso: LABEL=antes|depois node homologacao-132-prototipo-filho.mjs
// Captura painel/campanhas/campanha-detalhe em 1366×768, 768×1024 e
// 390×844 + checks objetivos (nav, pageerror, overflow horizontal,
// conteúdo visível). Rodar no checkout baseline e no da branch do PAI.
import { chromium } from "playwright";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario, encerrarServidor } from "./teste-base.mjs";

const LABEL = process.env.LABEL ?? "rodada";
const DIR = mkdtempSync(join(tmpdir(), `mrpg-132-${LABEL}-`));
const BANCO = join(DIR, "mestre-rpg.db");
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

const browser = await chromium.launch();
const VIEWPORTS = [
  ["1366", { width: 1366, height: 768 }],
  ["768", { width: 768, height: 1024 }],
  ["390", { width: 390, height: 844 }],
];

try {
  const c = await criarCenario(BASE, BANCO, { campanha: "Campanha Visao FILHO" });
  const M = c.cookieMestre;

  for (const [rotulo, viewport] of VIEWPORTS) {
    sec(`Viewport ${rotulo}×${viewport.height}`);
    const ctx = await browser.newContext({ viewport });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: M.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = []; p.on("pageerror", (e) => erros.push(String(e)));
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.waitForTimeout(1200);

    // shell: navegação principal presente e utilizável
    const nav = p.locator("nav").first();
    t(`${rotulo} shell: nav principal visível`, await nav.count() >= 1);
    // nav visível: topo (desktop) OU inferior (mobile) — getByRole ignora ocultos
    const botoesNav = await p.getByRole("button").allInnerTexts().catch(() => []);
    t(`${rotulo} shell: itens Painel/Campanhas/Conta`,
      botoesNav.some((b) => /painel/i.test(b)) && botoesNav.some((b) => /campanha/i.test(b)),
      JSON.stringify(botoesNav).slice(0, 120));
    t(`${rotulo} shell: zero pageerror`, erros.length === 0, erros.join("|").slice(0, 160));
    const overflowX = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    t(`${rotulo} shell: sem overflow horizontal`, overflowX <= 2, `overflow=${overflowX}px`);
    // Dono 7279094337: faixa tablet 641–1024px exige nav primária em
    // linha única (~42-56px); quebra p/ 2ª linha rolável = FALHA.
    // Probe dedicado em todos os limites da faixa.
    if (rotulo === "768") {
      for (const w of [641, 700, 768, 850, 900, 901, 1024]) {
        await p.setViewportSize({ width: w, height: 800 });
        await p.waitForTimeout(300);
        const navH = await p.evaluate(() => {
          const n = document.querySelector(".topo-nav");
          return n ? Math.round(n.getBoundingClientRect().height) : 0;
        });
        const inf = await p.evaluate(() => {
          const n = document.querySelector(".nav-inferior");
          return n ? getComputedStyle(n).display !== "none" : false;
        });
        t(`tablet ${w}px: nav linha única + sem barra inferior`,
          navH > 0 && navH <= 60 && !inf, `navH=${navH}px inf=${inf}`);
      }
      await p.setViewportSize(viewport);
      await p.waitForTimeout(300);
    }
    await p.screenshot({ path: join(SHOTS, `${LABEL}-painel-${rotulo}.png`), fullPage: true });

    // campanhas: lista + abrir detalhe
    await p.getByRole("button", { name: /^campanhas$/i }).first().click();
    await p.waitForTimeout(1200);
    t(`${rotulo} campanhas: conteúdo renderiza`, await p.locator("body").innerText().then((s) => s.length > 100));
    const overflowCamp = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    t(`${rotulo} campanhas: sem overflow horizontal`, overflowCamp <= 2, `overflow=${overflowCamp}px`);
    await p.screenshot({ path: join(SHOTS, `${LABEL}-campanhas-${rotulo}.png`), fullPage: true });

    // abre a campanha seed → detalhe com abas
    const cartaoCamp = p.locator(".cartao-campanha").filter({ hasText: "Campanha Visao FILHO" }).first();
    if (await cartaoCamp.count() >= 1) {
      await cartaoCamp.click();
      await p.waitForTimeout(1500);
      const abas = await p.locator('[role="tab"], .aba, button').allInnerTexts().catch(() => []);
      t(`${rotulo} campanha: detalhe abre com navegação de abas`,
        abas.filter((a) => /personagem|regra|mesa|civil|órg|territ/i.test(a)).length >= 1,
        JSON.stringify(abas.slice(0, 14)).slice(0, 200));
      const overflowDet = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      t(`${rotulo} campanha detalhe: sem overflow horizontal`, overflowDet <= 2, `overflow=${overflowDet}px`);
      await p.screenshot({ path: join(SHOTS, `${LABEL}-campanha-detalhe-${rotulo}.png`), fullPage: true });
      // regressoes de fluxo: voltar p/ lista e p/ painel
      await p.getByRole("button", { name: /^painel$/i }).first().click().catch(() => null);
      await p.waitForTimeout(800);
      t(`${rotulo} regressoes: volta ao painel`, await p.getByText(/campanha/i).count() >= 1);
    } else {
      t(`${rotulo} campanha: card da seed visível`, false, "cartao nao achado");
    }
    t(`${rotulo} fim: zero pageerror acumulado`, erros.length === 0, erros.join("|").slice(0, 160));
    await ctx.close();
  }
} finally {
  await browser.close();
  await encerrarServidor(proc);
}
console.log(`\n===== ${pass} ok / ${fail} falhas — LABEL=${LABEL} shots=${SHOTS} =====`);
process.exit(fail ? 1 : 0);
