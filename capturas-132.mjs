#!/usr/bin/env node
// Capturas do protótipo #132 (shell global + Campanhas, spec TG 7271393350).
// Sobe o servidor do checkout, cria cenário com 1 campanha, autentica como
// mestre e captura painel → campanhas → detalhe nos 3 viewports do harness
// do FILHO (1366×768, 768×1024, 390×844). Uso: node capturas-132.mjs [saidaDir]
import { chromium } from "playwright";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, encerrarServidor, limparDir,
} from "./teste-base.mjs";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const SAIDA = process.argv[2] || join(process.cwd(), "capturas-132");
mkdirSync(SAIDA, { recursive: true });

const DIR = dirTeste("capturas-132");
const BANCO = `${DIR}/mestre-rpg-teste.db`;
await prepararBanco(BANCO);

const porta = await portaLivre();
const BASE = `http://127.0.0.1:${porta}`;
const proc = subirServidor(porta, { banco: BANCO, arquivos: `${DIR}/arq`, backups: `${DIR}/bks` });

const VIEWPORTS = [
  { nome: "1366x768", width: 1366, height: 768 },
  { nome: "768x1024", width: 768, height: 1024 },
  { nome: "390x844", width: 390, height: 844 },
];

let browser = null;
try {
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { campanha: "Crônicas do Vazio" });
  const cookie = c.cookieMestre.split("=").slice(1).join("=");

  browser = await chromium.launch();
  for (const vp of VIEWPORTS) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: cookie, url: BASE }]);
    const page = await ctx.newPage();
    const erros = [];
    page.on("pageerror", (e) => erros.push(String(e)));

    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.screenshot({ path: join(SAIDA, `${vp.nome}-1-painel.png`), fullPage: false });

    await page.getByRole("button", { name: "Campanhas" }).first().click();
    await page.locator(".cartao-campanha").first().waitFor({ timeout: 10000 });
    await page.screenshot({ path: join(SAIDA, `${vp.nome}-2-campanhas.png`), fullPage: false });

    await page.locator(".cartao-campanha").first().click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(SAIDA, `${vp.nome}-3-detalhe.png`), fullPage: false });

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    console.log(`${vp.nome}: capturas ok, pageerrors=${erros.length}, overflowX=${overflow}px${erros.length ? " ERROS:" + erros.join("|") : ""}`);
    await ctx.close();
  }
} finally {
  if (browser) await browser.close();
  await encerrarServidor(proc);
  limparDir(DIR);
}
