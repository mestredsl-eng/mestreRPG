#!/usr/bin/env node
// Teste E2E da UI de XP em lote (Issue #185 item 3) — Playwright real.
// Cobre: visibilidade mestre/jogador/espectador, cancelamento, lote válido,
// arquivado ausente, ficha não selada (403 backend), retries idempotentes,
// sequência A→B→A entre campanhas/abas, payload alterado, duplo clique e mobile.
// Servidor + SQLite + site/dist descartáveis.
import { chromium } from "playwright";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  abrirDb, sessao, criarCenario, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

const DIR = dirTeste("xp-lote-ui");
const BANCO = `${DIR}/mestre-rpg-teste.db`;
await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://127.0.0.1:${porta}`;
const proc = subirServidor(porta, {
  banco: BANCO,
  arquivos: `${DIR}/arq`,
  backups: `${DIR}/bks`,
});

const resultados = [];
const ok = (nome, cond, extra = "") => {
  resultados.push({ nome, ok: !!cond });
  console.log(`${cond ? "ok" : "FALHOU"} ${nome}${extra ? " — " + extra : ""}`);
};

try {
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, {
    campanha: "Campanha XP Lote UI",
    jogadores: { j1: "jogador_lote1", j2: "jogador_lote2" },
  });
  const { campId, cookieMestre, jogadores, novoPersonagem, membMestre, adminId } = c;

  // Fixture de personagens:
  //  - 2 ativos selados (j1), 1 ativo selado (mestre) → lote válido
  //  - 1 arquivado selado → NÃO deve aparecer na lista
  //  - 1 ativo NÃO selado → backend deve rejeitar com ficha_nao_selada
  const selar = (id) => {
    const w = abrirDb(BANCO);
    const p = w.prepare("select data from characters where id=?").get(id);
    const d = JSON.parse(p.data);
    d.__pontos = { bonus: 0, historico: [], selo: { em: new Date().toISOString(), autorId: "teste", autorNome: "Teste" } };
    w.prepare("update characters set data=? where id=?").run(JSON.stringify(d), id);
    w.close();
  };
  const charA = novoPersonagem(jogadores.j1.membershipId, "Herói A"); selar(charA);
  const charB = novoPersonagem(jogadores.j1.membershipId, "Heroína B"); selar(charB);
  const charM = novoPersonagem(membMestre, "Mestre Personagem"); selar(charM);
  const charArq = novoPersonagem(jogadores.j1.membershipId, "Arquivado X"); selar(charArq);
  { const w = abrirDb(BANCO); w.prepare("update characters set status='arquivado' where id=?").run(charArq); w.close(); }
  const charSemSelo = novoPersonagem(jogadores.j2.membershipId, "Sem Selo"); // sem __pontos.selo

  // Segunda campanha do MESMO mestre para provar isolamento do cache por campaignId.
  const criacaoCampanhaB = await req(BASE, "POST", "/campaigns", {
    cookie: cookieMestre,
    body: { name: "Campanha B Independente" },
  });
  if (criacaoCampanhaB.status !== 201 && criacaoCampanhaB.status !== 200) {
    throw new Error("criar segunda campanha falhou: " + JSON.stringify(criacaoCampanhaB.json));
  }
  const campBId = criacaoCampanhaB.json?.campanha?.id;
  if (!campBId || campBId === campId) throw new Error("segunda campanha sem ID próprio");
  let charCampB;
  {
    const w = abrirDb(BANCO);
    const agora = Date.now();
    const membroMestreB = w.prepare("select id from memberships where campaign_id=? and user_id=?").get(campBId, adminId)?.id;
    if (!membroMestreB) throw new Error("membership mestre da segunda campanha ausente");
    const rs = w.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campBId);
    if (!rs) {
      const id = crypto.randomUUID();
      w.prepare("insert into rule_sets (id,campaign_id,name,version,is_active,config,created_at,updated_at) values (?,?,?,?,1,?,?,?)")
        .run(id, campBId, "Regras da campanha", 1, "{}", agora, agora);
    }
    const tplId = crypto.randomUUID(), verId = crypto.randomUUID();
    const estrutura = {
      versao: 1,
      secoes: [{ id: "s1", titulo: "Atributos", ordem: 0, campos: [{ id: "for", label: "FOR", tipo: "inteiro", semantico: "atributo" }] }],
      pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
    };
    w.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
      .run(tplId, campBId, "Ficha Teste B", null, adminId, agora, agora);
    w.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
      .run(verId, tplId, JSON.stringify(estrutura), agora, agora);
    w.prepare("update sheet_templates set current_version_id=? where id=?").run(verId, tplId);
    charCampB = crypto.randomUUID();
    const data = {
      for: 5,
      __pontos: { bonus: 0, historico: [], selo: { em: new Date().toISOString(), autorId: "teste", autorNome: "Teste" } },
    };
    w.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(charCampB, campBId, membroMestreB, verId, "Personagem B", JSON.stringify(data), "{}", "aprovada", 0, agora, agora);
    w.close();
  }

  // Espectador: membership role='espectador'
  const espUid = crypto.randomUUID();
  {
    const w = abrirDb(BANCO);
    const agora = Date.now();
    w.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
      .run(espUid, "espectador_lote", "Espectador Lote", "x", agora, agora);
    w.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'espectador','ativo',?,?,?)")
      .run(crypto.randomUUID(), campId, espUid, agora, agora, agora);
    w.close();
  }
  const cookieEsp = sessao(BANCO, espUid).split("=").slice(1).join("=");
  const cookieJ1 = jogadores.j1.cookie.split("=").slice(1).join("=");

  const browser = await chromium.launch();
  const ctx = (cookie) => browser.newContext().then((c2) => {
    return c2.addCookies([{ name: "mestre_rpg_session", value: cookie, url: BASE }]).then(() => c2);
  });

  const abrirPersonagens = async (page) => {
    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Campanhas" }).first().click();
    await page.locator(".cartao-campanha", { hasText: "Campanha XP Lote UI" }).click();
    await page.getByRole("tab", { name: "Personagens", exact: true }).click();
    await page.waitForSelector("text=Herói A", { timeout: 15000 });
  };

  // ---------- 1. Mestre vê a ação; Jogador e Espectador não ----------
  {
    const cM = await ctx(cookieMestre.split("=").slice(1).join("="));
    const p = await cM.newPage();
    await abrirPersonagens(p);
    ok("UI. mestre vê botão XP em lote", await p.getByRole("button", { name: "XP em lote" }).count() === 1);
    await cM.close();
  }
  {
    const cJ = await ctx(cookieJ1);
    const p = await cJ.newPage();
    await abrirPersonagens(p);
    ok("UI. jogador NÃO vê botão XP em lote", await p.getByRole("button", { name: "XP em lote" }).count() === 0);
    ok("UI. jogador vê Novo personagem", await p.getByRole("button", { name: /Novo personagem/ }).count() >= 1);
    await cJ.close();
  }
  {
    const cE = await ctx(cookieEsp);
    const p = await cE.newPage();
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).first().click();
    await p.locator(".cartao-campanha", { hasText: "Campanha XP Lote UI" }).click();
    ok("UI. espectador não tem aba Personagens", await p.getByRole("tab", { name: "Personagens", exact: true }).count() === 0);
    await cE.close();
  }

  // ---------- 2. Fluxo mestre: cancelamento + lote válido ----------
  let requestIdEnviado = null;
  {
    const cM = await ctx(cookieMestre.split("=").slice(1).join("="));
    const p = await cM.newPage();
    p.on("request", (r) => {
      if (r.url().includes("/xp-lote") && r.method() === "POST") {
        try { requestIdEnviado = JSON.parse(r.postData() || "{}").requestId ?? null; } catch {}
      }
    });
    await abrirPersonagens(p);
    await p.getByRole("button", { name: "XP em lote" }).click();
    await p.waitForSelector(".modal-fundo", { timeout: 10000 });
    ok("UI. modal abre", await p.locator(".modal-fundo .modal").count() === 1);

    // Arquivado não aparece na lista do modal
    const lista = await p.locator(".xp-lote-item").allTextContents();
    ok("UI. arquivado ausente da seleção", !lista.some((t) => t.includes("Arquivado X")), lista.join("|"));
    ok("UI. não selado aparece (backend decide)", lista.some((t) => t.includes("Sem Selo")));

    // Cancelar não envia nada
    await p.getByRole("button", { name: "Cancelar" }).click();
    await p.waitForSelector(".modal-fundo", { state: "detached", timeout: 5000 }).catch(() => {});
    ok("UI. cancelar fecha sem POST", await p.locator(".modal-fundo").count() === 0);

    // Reabre e monta lote: Herói A=15, Heroína B=25, motivo
    await p.getByRole("button", { name: "XP em lote" }).click();
    await p.waitForSelector(".modal-fundo");
    const marcar = async (nome) => {
      await p.locator(".xp-lote-item", { hasText: nome }).locator('input[type="checkbox"]').check();
    };
    await marcar("Herói A");
    await marcar("Heroína B");
    await p.locator('input[aria-label="Quantidade de XP para Herói A"]').fill("15");
    await p.locator('input[aria-label="Quantidade de XP para Heroína B"]').fill("25");
    await p.locator('input[aria-label="Motivo da concessão"]').fill("Sessão 3 — conclusão");

    // Botão desabilitado sem motivo? (motivo já preenchido) — segue p/ revisão
    await p.getByRole("button", { name: "Revisar e confirmar" }).click();
    await p.waitForSelector("text=Confirmar concessão de XP");
    const resumo = await p.locator(".modal-fundo").textContent();
    ok("UI. confirmação mostra totais", resumo.includes("2 personagem(ns)") && resumo.includes("40 XP no total"), resumo.slice(0, 120));

    // Duplo clique: dois cliques rápidos — só um lote deve existir
    const btnConfirmar = p.getByRole("button", { name: "Confirmar concessão", exact: true });
    await btnConfirmar.click();
    await btnConfirmar.click({ force: true }).catch(() => {});
    await p.waitForSelector("text=XP concedido", { timeout: 15000 });
    ok("UI. resultado exibido", (await p.locator(".modal-fundo").textContent()).includes("40 XP"));
    ok("UI. requestId UUID enviado", /^[0-9a-f-]{36}$/i.test(requestIdEnviado ?? ""), requestIdEnviado);
    await p.getByRole("button", { name: "Fechar" }).click();
    await cM.close();
  }

  // Verifica saldos via API (personagem dono pode ler /progressao)
  {
    const rA = await req(BASE, "GET", `/characters/${charA}/progressao`, { cookie: `mestre_rpg_session=${cookieJ1}` });
    const rB = await req(BASE, "GET", `/characters/${charB}/progressao`, { cookie: `mestre_rpg_session=${cookieJ1}` });
    ok("API. saldo Herói A = 15", rA.json?.xp?.saldo === 15, `saldo=${rA.json?.xp?.saldo}`);
    ok("API. saldo Heroína B = 25", rB.json?.xp?.saldo === 25, `saldo=${rB.json?.xp?.saldo}`);
    const w = abrirDb(BANCO);
    const n = w.prepare("select count(*) n from xp_lotes where campaign_id=?").get(campId).n;
    w.close();
    ok("API. exatamente 1 lote persistido (sem duplicar por duplo clique)", n === 1, `n=${n}`);
  }

  // ---------- 3. Ficha não selada → erro do backend, sem sucesso falso ----------
  {
    const cM = await ctx(cookieMestre.split("=").slice(1).join("="));
    const p = await cM.newPage();
    await abrirPersonagens(p);
    await p.getByRole("button", { name: "XP em lote" }).click();
    await p.waitForSelector(".modal-fundo");
    await p.locator(".xp-lote-item", { hasText: "Sem Selo" }).locator('input[type="checkbox"]').check();
    await p.locator('input[aria-label="Quantidade de XP para Sem Selo"]').fill("10");
    await p.locator('input[aria-label="Motivo da concessão"]').fill("Teste selo");
    await p.getByRole("button", { name: "Revisar e confirmar" }).click();
    await p.getByRole("button", { name: "Confirmar concessão" }).click();
    await p.waitForSelector(".modal-fundo .erro", { timeout: 15000 });
    const erroTxt = await p.locator(".modal-fundo .erro").textContent();
    ok("UI. ficha não selada mostra erro do backend", /selo/i.test(erroTxt), erroTxt);
    ok("UI. sem falso sucesso", await p.locator("text=XP concedido").count() === 0);
    // CSS: item com erro de campo recebe destaque visual dedicado
    const itemErro = p.locator(".xp-lote-item.erro-campo");
    ok("CSS. item com erro marcado (.erro-campo)", await itemErro.count() === 1);
    if (await itemErro.count()) {
      const cs = await itemErro.evaluate((el) => {
        const s = getComputedStyle(el);
        return { border: s.borderColor, bg: s.backgroundColor };
      });
      ok("CSS. .erro-campo tem borda de erro", /172|125|46/.test(cs.border), JSON.stringify(cs));
    }
    await cM.close();
  }

  // ---------- 4. Retry após fechar/reabrir: intenção idempotente ----------
  {
    const cM = await ctx(cookieMestre.split("=").slice(1).join("="));
    const p = await cM.newPage();
    let abortou = false;
    const requestIds = [];
    await p.route("**/xp-lote", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      try { requestIds.push(JSON.parse(route.request().postData() || "{}").requestId ?? null); } catch { requestIds.push(null); }
      if (!abortou) {
        abortou = true;
        // O servidor confirma o commit; só a resposta ao navegador é perdida.
        await route.fetch();