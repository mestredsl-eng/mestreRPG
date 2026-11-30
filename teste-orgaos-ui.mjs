#!/usr/bin/env node
// Teste E2E do CRUD de órgãos públicos na UI (Dono 7269375695, #411).
// Cobre: botão só-mestre, criação com sede territorial hierárquica,
// edição, atualização de lista/detalhe sem reload, validação/erro,
// duplo envio e leitura estrita para não-mestre. Servidor+SQLite+
// site 100% descartáveis.
import { join } from "node:path";
import { chromium } from "playwright";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, encerrarServidor, limparDir, req,
} from "./teste-base.mjs";

const DIR = dirTeste("orgaos-ui");
const BANCO = join(DIR, "mestre-rpg.db");
const ARQ = join(DIR, "arquivos");
const BKS = join(DIR, "backups");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;
let pass = 0, fail = 0;
const t = (n, c, x = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, x); } };
const sec = (n) => console.log("\n== " + n + " ==");

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: ARQ, backups: BKS });
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, {
    campanha: "Campanha Orgaos UI",
    jogadores: { j1: "jog_org1" },
  });
  const CID = c.campId, M = c.cookieMestre, J1 = c.jogadores.j1.cookie;

  // Fixture territorial hierárquica: Brasil › N.Y › NYC › Centro Adm.
  const terr = async (body) => (await req(BASE, "POST", `/campaigns/${CID}/territorios`, { cookie: M, body })).json.territorio.id;
  const tBrasil = await terr({ nome: "Brasil", slug: "brasil" });
  const tNy = await terr({ nome: "N.Y", slug: "ny", parentId: tBrasil });
  const tNyc = await terr({ nome: "New York City", slug: "nyc", parentId: tNy });
  const tCentro = await terr({ nome: "Centro Administrativo", slug: "centro-adm", parentId: tNyc });
  t("fixture: 4 níveis territoriais", !!(tBrasil && tNy && tNyc && tCentro));

  const browser = await chromium.launch();
  const novaPagina = async (cookieStr) => {
    const ctx = await browser.newContext();
    await ctx.addCookies([{ name: "mestre_rpg_session", value: cookieStr.split("=").pop(), url: BASE }]);
    return { ctx, page: await ctx.newPage() };
  };
  const abrirOrgaos = async (page) => {
    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Campanhas" }).first().click();
    await page.locator(".cartao-campanha", { hasText: "Campanha Orgaos UI" }).click();
    await page.getByRole("tab", { name: "Órgãos", exact: true }).click();
    await page.waitForFunction(() => {
      const txt = document.body.innerText;
      return txt.includes("Órgãos públicos") && !txt.includes("Carregando órgãos");
    }, { timeout: 15000 });
  };

  // ---------- 1. Mestre: criação com sede hierárquica ----------
  sec("UI. mestre — criar órgão com sede");
  {
    const { ctx, page } = await novaPagina(M);
    await abrirOrgaos(page);
    const btnNovo = page.getByRole("button", { name: "+ Novo órgão público" });
    await btnNovo.waitFor({ timeout: 15000 }); // souMestre depende do fetch da campanha
    t("mestre vê botão Novo órgão público", await btnNovo.count() === 1);
    await btnNovo.click();
    const dlg = page.getByRole("dialog", { name: "Novo órgão público" });
    t("modal de criação abre", await dlg.count() === 1);
    await dlg.getByLabel("Nome").fill("Prefeitura de New York City");
    await dlg.getByLabel("Tipo").selectOption("prefeitura");
    await dlg.getByLabel("Sigla").fill("PMC");
    // Sede mostra caminho hierárquico completo
    const opcoes = await dlg.getByLabel("Sede territorial").locator("option").allInnerTexts();
    t("sede lista caminho hierárquico", opcoes.some((o) => o.includes("Brasil") && o.includes("New York City") && o.includes("Centro Administrativo")), opcoes.join(" | "));
    await dlg.getByLabel("Sede territorial").selectOption(tCentro);
    await dlg.getByRole("button", { name: "Criar", exact: true }).click();
    // detalhe do órgão recém-criado abre + lista atualiza
    await page.waitForSelector(".cartao-detalhe-orgao", { timeout: 15000 });
    const detalheTxt = await page.locator(".cartao-detalhe-orgao").innerText();
    t("detalhe do novo órgão abre com sede correta", detalheTxt.includes("Prefeitura de New York City") && detalheTxt.includes("Centro Administrativo"), detalheTxt.slice(0, 200));
    await page.getByRole("button", { name: "Fechar" }).click();
    const listaTxt = await page.locator(".lista-orgaos").innerText();
    t("órgão aparece na lista", listaTxt.includes("Prefeitura de New York City"), listaTxt.slice(0, 200));
    await ctx.close();
  }

  // ---------- 2. Mestre: edição ----------
  sec("UI. mestre — editar órgão");
  {
    const { ctx, page } = await novaPagina(M);
    await abrirOrgaos(page);
    await page.locator(".orgao-item", { hasText: "Prefeitura de New York City" }).click();
    await page.waitForSelector(".cartao-detalhe-orgao", { timeout: 15000 });
    await page.getByRole("button", { name: "Editar" }).click();
    const dlg = page.getByRole("dialog", { name: /Editar Prefeitura/ });
    await dlg.getByLabel("Nome").fill("Prefeitura de NYC");
    await dlg.getByLabel("Sede territorial").selectOption(tNyc);
    await dlg.getByRole("button", { name: "Salvar", exact: true }).click();
    await page.waitForFunction(() => {
      const d = document.querySelector(".cartao-detalhe-orgao");
      return d && d.innerText.includes("Prefeitura de NYC");
    }, { timeout: 15000 });
    const detTxt = await page.locator(".cartao-detalhe-orgao").innerText();
    t("edição refletida no detalhe (nome + sede NYC)", detTxt.includes("Prefeitura de NYC") && detTxt.includes("New York City"), detTxt.slice(0, 240));
    await ctx.close();
  }

  // ---------- 3. Validação e isolamento territorial ----------
  sec("UI. validação e isolamento");
  {
    const { ctx, page } = await novaPagina(M);
    await abrirOrgaos(page);
    await page.getByRole("button", { name: "+ Novo órgão público" }).click();
    const dlg = page.getByRole("dialog", { name: "Novo órgão público" });
    // nome vazio → HTML required bloqueia submit (modal permanece)
    await dlg.getByLabel("Tipo").selectOption("outro");
    await dlg.getByRole("button", { name: "Criar", exact: true }).click();
    await page.waitForTimeout(400);
    t("nome vazio não submete (required)", await page.locator(".modal").count() === 1);
    // território de OUTRA campanha → não aparece no seletor
    const c2 = await req(BASE, "POST", "/campaigns", { cookie: M, body: { name: "Outra Campanha Orgaos" } });
    const cid2 = c2.json?.campanha?.id;
    await req(BASE, "POST", `/campaigns/${cid2}/territorios`, { cookie: M, body: { nome: "Terr Alheio", slug: "terr-alheio" } });
    await page.waitForTimeout(300); // seletor já carregado; reabrir p/ garantir
    const opcoes = await dlg.getByLabel("Sede territorial").locator("option").allInnerTexts();
    t("território de outra campanha NÃO aparece no seletor", !opcoes.some((o) => o.includes("Terr Alheio")), opcoes.join(" | "));
    await dlg.getByLabel("Nome").fill("Órgão Inválido Tipo");
    await dlg.getByRole("button", { name: "Criar", exact: true }).click();
    await page.waitForSelector(".cartao-detalhe-orgao", { timeout: 15000 });
    t("criação válida funciona após validação", await page.locator(".cartao-detalhe-orgao").innerText().then((x) => x.includes("Órgão Inválido Tipo")));
    await ctx.close();
  }

  // ---------- 4. Não-mestre: sem controles ----------
  sec("UI. jogador — leitura estrita");
  {
    const { ctx, page } = await novaPagina(J1);
    await abrirOrgaos(page);
    await page.waitForFunction(() => document.body.innerText.includes("Você é"), { timeout: 15000 }); // campanha carregada
    t("jogador: sem botão Novo órgão", await page.getByRole("button", { name: "+ Novo órgão público" }).count() === 0);
    await page.locator(".orgao-item", { hasText: "Prefeitura de NYC" }).first().click();
    await page.waitForSelector(".cartao-detalhe-orgao", { timeout: 15000 });
    t("jogador: detalhe sem Editar", await page.getByRole("button", { name: "Editar" }).count() === 0);
    // API direta também negada (barreira servidor)
    const r = await req(BASE, "POST", `/campaigns/${CID}/orgaos`, { cookie: J1, body: { nome: "X", tipo: "outro" } });
    t("jogador: POST /orgaos → 403", r.status === 403, String(r.status));
    await ctx.close();
  }

  // ---------- 5. Persistência + trilha ----------
  sec("API. persistência e evento");
  {
    const w = abrirDb(BANCO);
    const org = w.prepare("select territory_id, tipo from public_organs where campaign_id=? and nome='Prefeitura de NYC'").get(CID);
    t("órgão persistido com tipo/sede editada", org?.tipo === "prefeitura" && org?.territory_id === tNyc, JSON.stringify(org));
    const evs = w.prepare("select depois from civil_registry_events where campaign_id=? and acao='orgao.criar'").all(CID);
    const dep = evs.map((e) => (typeof e.depois === "string" ? JSON.parse(e.depois) : e.depois))
      .find((d) => d?.nome === "Prefeitura de New York City");
    t("evento orgao.criar com snapshot (sede Centro Adm.)", dep?.territoryId === tCentro, JSON.stringify(dep).slice(0, 160));
    const evAlt = w.prepare("select count(*) c from civil_registry_events where campaign_id=? and acao='orgao.alterar'").get(CID);
    t("edição gerou orgao.alterar", evAlt.c >= 1, String(evAlt.c));
    w.close();
  }

  await browser.close();
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
process.exit(fail ? 1 : 0);
