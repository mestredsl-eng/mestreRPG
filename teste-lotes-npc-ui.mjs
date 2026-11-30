#!/usr/bin/env node
// Teste E2E UI — painel operacional de lotes de NPCs (#411, Dono 7276203950 §4).
// Cobre o que a TELA prova: seção visível só ao mestre, criação de lote
// pelo formulário, commit materializando NPCs e cancelamento. O backend
// já é coberto por teste-npc-lotes.mjs — aqui só a superfície React.
import { chromium } from "playwright";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, encerrarServidor, limparDir, comDb,
} from "./teste-base.mjs";

const DIR = dirTeste("lotes-npc-ui");
const BANCO = `${DIR}/mestre-rpg-teste.db`;
await prepararBanco(BANCO);

const resultados = [];
const ok = (nome, cond, extra = "") => {
  resultados.push({ nome, ok: !!cond });
  console.log(`${cond ? "ok" : "FALHOU"} ${nome}${extra ? " — " + extra : ""}`);
};

const porta = await portaLivre();
const BASE = `http://127.0.0.1:${porta}`;
const proc = subirServidor(porta, { banco: BANCO, arquivos: `${DIR}/arq`, backups: `${DIR}/bks` });

let browser = null;
try {
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, {
    campanha: "Campanha Lotes UI",
    jogadores: { j1: "lotes_jogador1" },
  });
  const { campId, cookieMestre, jogadores } = c;
  ok("cenário criado", !!cookieMestre && !!campId && !!jogadores.j1);

  const cookieDe = (cookie) => cookie.split("=").slice(1).join("=");
  browser = await chromium.launch();
  const ctx = async (cookie) => {
    const cx = await browser.newContext();
    await cx.addCookies([{ name: "mestre_rpg_session", value: cookieDe(cookie), url: BASE }]);
    return cx;
  };
  const abrirPersonagens = async (page) => {
    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Campanhas" }).first().click();
    await page.locator(".cartao-campanha", { hasText: "Campanha Lotes UI" }).first().click();
    await page.locator(".abas").waitFor({ timeout: 15000 });
    await page.getByRole("tab", { name: "Personagens" }).click();
    await page.waitForTimeout(800);
  };

  // ---------- M1: mestre vê o painel e cria lote pela UI ----------
  {
    const cx = await ctx(cookieMestre);
    const p = await cx.newPage();
    await abrirPersonagens(p);

    const secao = p.locator('section[aria-label="Lotes de NPCs"]');
    await secao.waitFor({ timeout: 15000 });
    ok("M1. seção Lotes de NPCs visível ao mestre", await secao.count() === 1);
    ok("M1. estado vazio inicial", await secao.getByText("Nenhum lote criado").count() === 1);

    await secao.getByRole("button", { name: "Novo lote" }).click();
    await secao.getByLabel("Quantidade de NPCs").fill("6");
    await secao.getByLabel("Perfil do lote").selectOption("cidadao");
    await secao.getByLabel("Tamanho do bloco").fill("10");
    await secao.getByLabel("Diretório público do lote").selectOption("todos_privados");
    await secao.getByRole("button", { name: "Criar lote" }).click();
    await p.waitForTimeout(1200);

    const loteNaTela = secao.locator("li", { hasText: "Cidadão comum" });
    ok("M1. lote criado aparece na lista", await loteNaTela.count() === 1);
    ok("M1. status Confirmado + 0/6", await loteNaTela.getByText(/Confirmado/).count() === 1
      && await loteNaTela.getByText("0/6 NPCs").count() === 1);

    const nAntes = comDb(BANCO, (db) => db.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n);
    await loteNaTela.getByRole("button", { name: "Processar" }).click();
    await p.waitForTimeout(2500);
    const nDepois = comDb(BANCO, (db) => db.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n);
    ok("M1. commit materializa 6 NPCs", nDepois - nAntes === 6, `${nAntes}→${nDepois}`);
    ok("M1. lote concluído na tela", await secao.getByText(/Concluído/).count() >= 1);

    // segundo lote → cancelar pela UI
    await secao.getByRole("button", { name: "Novo lote" }).click();
    await secao.getByLabel("Quantidade de NPCs").fill("4");
    await secao.getByRole("button", { name: "Criar lote" }).click();
    await p.waitForTimeout(1200);
    const lote2 = secao.locator("li", { hasText: "0/4 NPCs" }).first();
    await lote2.getByRole("button", { name: "Cancelar" }).click();
    await p.waitForTimeout(1200);
    ok("M1. lote cancelado aparece Cancelado", await secao.getByText(/Cancelado/).count() >= 1);
    await cx.close();
  }

  // ---------- M2: jogador NÃO vê o painel ----------
  {
    const cx = await ctx(jogadores.j1.cookie);
    const p = await cx.newPage();
    await abrirPersonagens(p);
    ok("M2. jogador não vê seção Lotes de NPCs", await p.locator('section[aria-label="Lotes de NPCs"]').count() === 0);
    await cx.close();
  }
} finally {
  if (browser) await browser.close();
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
const falhas = resultados.filter((r) => !r.ok);
console.log(`\n===== ${resultados.length - falhas.length} passaram / ${falhas.length} falharam =====`);
process.exit(falhas.length ? 1 : 0);
