#!/usr/bin/env node
// Medição do fix tablet #454: nav em linha única (topo ~56px) em todos os
// viewports + card de campanha ativável por teclado real (h3 > button).
import { chromium } from "playwright";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, encerrarServidor, limparDir,
} from "./teste-base.mjs";

const DIR = dirTeste("mede-132");
const BANCO = `${DIR}/mestre-rpg-teste.db`;
await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://127.0.0.1:${porta}`;
const proc = subirServidor(porta, { banco: BANCO, arquivos: `${DIR}/arq`, backups: `${DIR}/bks` });

let browser = null;
let falhas = 0;
const t = (ok, msg) => { console.log((ok ? "ok  " : "FALHA") + " " + msg); if (!ok) falhas++; };

try {
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { campanha: "Crônicas do Vazio" });
  const cookie = c.cookieMestre.split("=").slice(1).join("=");
  browser = await chromium.launch();

  for (const vp of [
    { nome: "1366x768", width: 1366, height: 768 },
    { nome: "768x1024", width: 768, height: 1024 },
    { nome: "390x844", width: 390, height: 844 },
  ]) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: cookie, url: BASE }]);
    const page = await ctx.newPage();
    await page.goto(BASE, { waitUntil: "networkidle" });
    const m = await page.evaluate(() => {
      const topo = document.querySelector(".topo").getBoundingClientRect();
      const nav = document.querySelector(".topo-nav");
      const util = document.querySelector(".topo-nav-util");
      const prim = document.querySelector(".topo-nav-primaria");
      const r = (el) => el ? el.getBoundingClientRect() : null;
      return {
        topoH: topo.height,
        topoLinhas: Math.round(topo.height / 56),
        navScrollW: nav ? nav.scrollWidth : 0,
        navClientW: nav ? nav.clientWidth : 0,
        navRect: r(nav), utilRect: r(util), primRect: r(prim),
        overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    });
    t(m.topoH <= 60, `${vp.nome}: topo em linha única (h=${m.topoH.toFixed(0)}px)`);
    t(m.overflowX <= 0, `${vp.nome}: sem overflowX (${m.overflowX}px)`);
    t(m.navRect && m.utilRect && Math.abs(m.navRect.top - m.utilRect.top) < 8, `${vp.nome}: nav e util na mesma linha`);
    await page.getByRole("button", { name: "Campanhas" }).first().click();
    await page.locator(".cartao-campanha").first().waitFor({ timeout: 10000 });
    const card = await page.evaluate(() => {
      const h3 = document.querySelector(".cartao-campanha-nome");
      const btn = h3 && h3.querySelector("button");
      return { temH3: !!h3, botaoReal: !!btn, h3TemRoleButton: h3?.closest("[role=button]") !== null };
    });
    t(card.temH3 && card.botaoReal && !card.h3TemRoleButton, `${vp.nome}: h3 preservado com button real (sem role=button na section)`);
    // teclado: focar o botão do card e Enter abre detalhe (h2 + Voltar)
    await page.locator(".cartao-campanha-nome button").first().focus();
    await page.keyboard.press("Enter");
    const abriu = await page.getByRole("button", { name: "Voltar" }).first()
      .waitFor({ timeout: 5000 }).then(() => true).catch(() => false);
    t(abriu, `${vp.nome}: Enter no botão do card abre a campanha`);
    await ctx.close();
  }
} finally {
  if (browser) await browser.close();
  await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(falhas === 0 ? "\nTODAS OK" : `\n${falhas} FALHAS`);
process.exit(falhas === 0 ? 0 : 1);
