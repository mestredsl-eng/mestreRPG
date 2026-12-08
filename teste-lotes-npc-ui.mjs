#!/usr/bin/env node
// Teste E2E UI — painel operacional de lotes de NPCs (#411, Dono 7276203950 §4).
// Cobre o que a TELA prova: seção visível só ao mestre, criação de lote
// pelo formulário, commit materializando NPCs e cancelamento. O backend
// já é coberto por teste-npc-lotes.mjs — aqui só a superfície React.
import crypto from "node:crypto";
import { chromium } from "playwright";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, encerrarServidor, limparDir, comDb, abrirDb,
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
  // Ficha mínima do cenário não expressa o pacote digital de NPC
  // (#527/#528): sem campo conhecimento + regra 'computador', ~90%
  // dos itens do lote falham deterministicamente. Mesma ampliação
  // de fixture de teste-npc-lotes.mjs.
  {
    const dbw = abrirDb(BANCO);
    try {
      const tpl = dbw.prepare("select current_version_id from sheet_templates where campaign_id=? and is_active=1 and is_default=1").get(campId);
      const ver = dbw.prepare("select structure from sheet_versions where id=?").get(tpl.current_version_id);
      const estrutura = JSON.parse(ver.structure);
      estrutura.secoes[0].campos.push({
        id: "conhecimento", label: "Conhecimentos", tipo: "selecao_nivel",
        semantico: "conhecimento", regraKind: "conhecimento",
      });
      dbw.prepare("update sheet_versions set structure=? where id=?").run(JSON.stringify(estrutura), tpl.current_version_id);
      const regras = dbw.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
      const agora = Date.now();
      dbw.prepare("insert into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
        .run(crypto.randomUUID(), regras.id, "conhecimento", "computador", "Computador", "Tecnologia e computação", null, JSON.stringify({ disponivel: true }), agora, agora);
    } finally { dbw.close(); }
  }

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

    // M1c: retry de criação com falha de rede reutiliza o MESMO requestId
    // (idempotência — Dono 7281921186 §3). Intercepta o POST: 1ª tentativa
    // aborta (simula timeout), 2ª continua e registra o requestId.
    await secao.getByRole("button", { name: "Novo lote" }).click();
    await secao.getByLabel("Quantidade de NPCs").fill("7");
    const reqIds = [];
    let falharProximo = true;
    await p.route("**/api/campaigns/*/npc/lotes", async (route, req) => {
      if (req.method() !== "POST") return route.continue();
      reqIds.push(JSON.parse(req.postData() ?? "{}").requestId);
      if (falharProximo) { falharProximo = false; return route.abort(); }
      return route.continue();
    });
    await secao.getByRole("button", { name: "Criar lote" }).click();
    await p.waitForTimeout(1200);
    ok("M1c. 1ª tentativa falhou e formulário segue aberto", reqIds.length === 1 && await secao.getByRole("button", { name: "Criar lote" }).count() === 1);
    await secao.getByRole("button", { name: "Criar lote" }).click();
    await p.waitForTimeout(1500);
    await p.unroute("**/api/campaigns/*/npc/lotes");
    ok("M1c. retry enviou requestId idêntico", reqIds.length === 2 && reqIds[0] === reqIds[1], JSON.stringify(reqIds));
    const nLotesReq = comDb(BANCO, (db) => db.prepare("select count(*) n from npc_lotes where campaign_id=? and request_id=?").get(campId, reqIds[1] ?? "").n);
    ok("M1c. um único lote para o requestId", nLotesReq === 1, `lotes=${nLotesReq}`);
    ok("M1c. lote 0/7 aparece uma vez", await secao.locator("li", { hasText: "0/7 NPCs" }).count() === 1);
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
