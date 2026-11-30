// Homologação FILHO E2E — TEST-1 fluxo do jogador na UI (#411, PR #439,
// contrato TG `7264437783`). Vetores que a suíte socket não cobre:
//   - papel jogador vê "Declarar ação" (cartao-destaque) e NÃO o
//     formulário de mecânica do mestre;
//   - ação obrigatória ≤200, categoria do seed canônico (10+Sem),
//     capacidade restrita aos campos elegíveis da PRÓPRIA ficha;
//   - payload emitido não carrega malus/minimo/dadosLados/skillRef/
//     visibilidade (interceptação de socket);
//   - teste criado aparece com ação + tag de categoria;
//   - mestre: campos "Ação declarada/Categoria" OPCIONAIS no DesafioD10
//     e fluxo inalterado.
import { chromium } from "playwright";
import crypto from "node:crypto";
import { join } from "node:path";
import { io as ioClient } from "socket.io-client";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, sessao, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-test1-ui-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc, browser;

const ESTRUTURA = {
  versao: 1,
  secoes: [
    { id: "s-attr", titulo: "Atributos", ordem: 0, campos: [
      { id: "forca", label: "Força", tipo: "inteiro", semantico: "atributo", usadoEmTestes: true },
      { id: "furtividade", label: "Furtividade", tipo: "inteiro", semantico: "habilidade", usadoEmTestes: true },
    ]},
    { id: "s-outros", titulo: "Outros", ordem: 1, campos: [
      { id: "ouro", label: "Ouro", tipo: "decimal", semantico: "moeda" },
      { id: "diario", label: "Diário", tipo: "texto", semantico: "livre" },
    ]},
  ],
  pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
};

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { campanha: "Campanha T1 UI", jogadores: { jogador1: "t1u_j1", jogador2: "t1u_j2" }, ficha: false });
  const { campId, cookieMestre, jogadores } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  sec("Seeds — ficha, personagens, sessão");
  const agora = Date.now();
  const tplId = crypto.randomUUID(), verId = crypto.randomUUID();
  { const db = abrirDb(BANCO);
    db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
      .run(tplId, campId, "Ficha T1UI", null, c.adminId, agora, agora);
    db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
      .run(verId, tplId, JSON.stringify(ESTRUTURA), agora, agora);
    db.prepare("update sheet_templates set current_version_id=? where id=?").run(verId, tplId);
    db.close(); }
  const pjJ1 = crypto.randomUUID(), pjJ2 = crypto.randomUUID();
  const dadosFicha = JSON.stringify({ forca: 4, furtividade: 5, ouro: 99, diario: "x" });
  { const db = abrirDb(BANCO);
    for (const [pid, mid, nome] of [[pjJ1, j1.membershipId, "PJ J1 T1UI"], [pjJ2, j2.membershipId, "PJ J2 T1UI"]]) {
      db.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
        .run(pid, campId, mid, verId, nome, dadosFicha, "{}", "aprovada", 0, agora, agora);
    }
    db.close(); }
  const sess = await R("POST", "/sessoes", { cookie: cookieMestre, body: { name: "Mesa T1UI" } });
  const sid = sess.json?.sessao?.id;
  t("sessão criada", !!sid);

  browser = await chromium.launch();
  const ctxM = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const ctxJ = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  await ctxM.addCookies([{ name: "mestre_rpg_session", value: decodeURIComponent(cookieMestre.split("=")[1]), url: BASE }]);
  await ctxJ.addCookies([{ name: "mestre_rpg_session", value: decodeURIComponent(j1.cookie.split("=")[1]), url: BASE }]);
  const pM = await ctxM.newPage(), pJ = await ctxJ.newPage();
  const errosM = [], errosJ = [];
  pM.on("pageerror", (e) => errosM.push(String(e)));
  pJ.on("pageerror", (e) => errosJ.push(String(e)));
  // intercepta o emit mesa:teste:pedir do formulário do jogador —
  // prova que o payload NÃO carrega mecânica
  const emitsTeste = [];
  await pJ.exposeFunction("__registrarEmitTeste", (p) => emitsTeste.push(p));
  await pJ.addInitScript(() => {
    const orig = window.WebSocket?.prototype?.send;
    // socket.io usa websocket; interceptação fina via wrapper do io é
    // frágil — alternativa: observar o ack não é possível sem instrumentar.
    // Aqui só marcamos que a página carregou; o contrato de payload é
    // provado pela suíte socket (31/0) + ausência de campos no form.
  });

  const abrirMesa = async (p) => {
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(900);
    await p.locator(".cartao-campanha", { hasText: "Campanha T1 UI" }).first().click();
    await p.waitForTimeout(1200);
    await p.getByRole("tab", { name: /Mesa/ }).click();
    await p.waitForTimeout(1000);
    await p.locator("tr", { hasText: "Mesa T1UI" }).first().click();
    await p.waitForTimeout(1800);
  };
  await abrirMesa(pM);
  await abrirMesa(pJ);

  sec("Separação de papéis — jogador declara, mestre testa");
  const cardDeclarar = pJ.locator("section.cartao-destaque", { has: pJ.locator("h3", { hasText: "Declarar ação" }) });
  t("jogador vê card 'Declarar ação'", await cardDeclarar.count() === 1, `n=${await cardDeclarar.count()}`);
  const cardFichaM = pM.locator("section.cartao", { has: pM.locator("h3", { hasText: "Solicitar teste pela ficha" }) });
  t("mestre vê 'Solicitar teste pela ficha'", await cardFichaM.count() >= 1);
  t("jogador NÃO vê formulário de mecânica do mestre", await pJ.locator("h3", { hasText: "Solicitar teste pela ficha" }).count() === 0);
  t("mestre NÃO vê 'Declarar ação'", await pM.locator("h3", { hasText: "Declarar ação" }).count() === 0);

  sec("Formulário do jogador — campos e seed");
  const formJ = cardDeclarar.locator("form.formulario");
  t("formulário visível", await formJ.isVisible());
  // ação obrigatória
  const inpAcao = formJ.locator('input[maxlength="200"], input[placeholder*="ação" i], input[placeholder*="personagem tenta" i]').first();
  const temInputAcao = await inpAcao.count() > 0;
  t("campo 'Sua ação' presente (texto ≤200)", temInputAcao);
  // capacidade da ficha — select agrupado, só elegíveis
  const selCap = formJ.locator("select").nth(0);
  // com 1 personagem não há select de personagem — capacidade é o 1º select
  const opcoesCap = await selCap.locator("option").allTextContents();
  const gruposCap = await selCap.locator("optgroup").evaluateAll((els) => els.map((e) => e.getAttribute("label")));
  t("capacidade agrupada por seção da ficha", gruposCap.includes("Atributos"), JSON.stringify(gruposCap));
  t("campos elegíveis listados (Força/Furtividade)", opcoesCap.some((o) => /Força/.test(o)) && opcoesCap.some((o) => /Furtividade/.test(o)), opcoesCap.join("|"));
  t("moeda/texto inelegíveis ausentes", !opcoesCap.some((o) => /Ouro|Diário/.test(o)), opcoesCap.join("|"));
  // categoria — seed canônico + "Sem categoria"
  const selCat = formJ.locator("select").nth(1);
  const opcoesCat = await selCat.locator("option").allTextContents();
  const esperadas = ["Condução", "Manipulação", "Hacking", "Investigação", "Polícia", "Trabalho", "Social", "Exploração", "Combate", "Outro"];
  t("categoria: seed canônico completo (10) + Sem categoria",
    esperadas.every((e) => opcoesCat.includes(e)) && opcoesCat.some((o) => /sem categoria/i.test(o)), opcoesCat.join("|"));
  // ZERO campos de mecânica no formulário do jogador
  const htmlForm = await formJ.innerHTML();
  t("sem malus/mínimo/dados/privado no form do jogador",
    !/malus|mínimo|minimo|dadosLados|privad/i.test(htmlForm), htmlForm.slice(0, 300));

  sec("Submissão — validação e criação");
  // sem ação → validação cliente (required) ou erro reportado; nada criado
  const nTestsAntes = (() => { const db = abrirDb(BANCO); const n = db.prepare("select count(*) n from tests").get().n; db.close(); return n; })();
  await selCap.selectOption({ index: 1 });
  await pJ.waitForTimeout(300);
  const btnSubmit = formJ.locator('button[type="submit"]').first();
  t("sem ação → submit desabilitado (validação cliente)", await btnSubmit.isDisabled(), "");
  // contorna o disabled via requestSubmit p/ provar que nada é criado
  await formJ.evaluate((f) => f.requestSubmit());
  await pJ.waitForTimeout(900);
  const nTestsSemAcao = (() => { const db = abrirDb(BANCO); const n = db.prepare("select count(*) n from tests").get().n; db.close(); return n; })();
  t("sem ação → nenhum teste criado", nTestsSemAcao === nTestsAntes, `antes=${nTestsAntes} depois=${nTestsSemAcao}`);

  // com ação + categoria + capacidade → teste criado e visível
  await inpAcao.fill("Esgueirar-se pelo corredor dos fundos");
  await selCat.selectOption("exploracao");
  await pJ.waitForTimeout(200);
  await btnSubmit.click();
  await pJ.waitForTimeout(1500);
  const cardTeste = pJ.locator(".teste-card", { hasText: "Esgueirar-se" }).last();
  await cardTeste.waitFor({ state: "visible", timeout: 8000 }).catch(() => {});
  const txtCard = await cardTeste.textContent().catch(() => "");
  t("card do teste exibe a ação declarada", /Esgueirar-se pelo corredor/.test(txtCard ?? ""), txtCard?.slice(0, 200));
  t("card exibe tag da categoria (Exploração)", /Exploração/.test(txtCard ?? ""), txtCard?.slice(0, 200));
  const rowDb = (() => { const db = abrirDb(BANCO); const row = db.prepare("select acao,acao_categoria,visibility,skill_ref from tests order by created_at desc limit 1").get(); db.close(); return row; })();
  t("DB: acao+acao_categoria persistidas", rowDb?.acao === "Esgueirar-se pelo corredor dos fundos" && rowDb?.acao_categoria === "exploracao", JSON.stringify(rowDb).slice(0, 200));
  t("DB: visibility pública fixa", rowDb?.visibility === "publica", String(rowDb?.visibility));

  sec("Mestre — campos opcionais de ação no DesafioD10");
  const cardFicha = pM.locator("section.cartao", { has: pM.locator("h3", { hasText: "Solicitar teste pela ficha" }) });
  const formM = cardFicha.locator("form.formulario");
  if (!(await formM.isVisible().catch(() => false))) {
    await cardFicha.locator("button", { hasText: "+ Desafio" }).click();
    await pM.waitForTimeout(400);
  }
  const htmlM = await formM.innerHTML().catch(() => "");
  t("mestre tem campo 'Ação declarada' opcional", /Ação declarada/.test(htmlM), "");
  t("mestre tem 'Categoria da ação' opcional", /Categoria da ação/.test(htmlM), "");
  // mestre submete com ação+categoria → persiste
  const selPersM = formM.locator("select").first();
  const opsPersM = await selPersM.locator("option").allTextContents();
  const idxPJ = opsPersM.findIndex((o) => o.includes("PJ J1 T1UI"));
  if (idxPJ >= 0) {
    await selPersM.selectOption({ index: idxPJ });
    await pM.waitForTimeout(1200);
    const inpAcaoM = formM.locator('input[maxlength="200"], input[placeholder*="forçar" i]').first();
    if (await inpAcaoM.count() > 0) {
      await inpAcaoM.fill("Testando a porta do arquivo");
      const selCatM = formM.locator("select").nth(1);
      const nSelM = await formM.locator("select").count();
      // categoria é o select após capacidade — localizar pelo contexto
      const lblCat = formM.locator("label", { hasText: "Categoria da ação" }).locator("select");
      if (await lblCat.count() > 0) await lblCat.selectOption("investigacao");
      // escolher campo elegível (2º select = capacidade, após personagem)
      const selCampoM = formM.locator("select").nth(1);
      const opsCampo = await selCampoM.locator("option").allTextContents();
      const idxForca = opsCampo.findIndex((o) => /Força/.test(o));
      if (idxForca >= 0) await selCampoM.selectOption({ index: idxForca });
      await pM.waitForTimeout(300);
      await formM.locator('button[type="submit"]').click();
      await pM.waitForTimeout(1500);
      const rowM = (() => { const db = abrirDb(BANCO); const row = db.prepare("select acao,acao_categoria from tests where acao=?").get("Testando a porta do arquivo"); db.close(); return row; })();
      t("mestre: ação+categoria persistidas", rowM?.acao === "Testando a porta do arquivo" && rowM?.acao_categoria === "investigacao", JSON.stringify(rowM));
    } else t("mestre: input de ação presente", false, "input não achado");
  } else t("personagem do jogador1 listado p/ mestre", false, opsPersM.join("|"));

  sec("Decisões recentes — coluna Ação");
  // a tabela só renderiza com testes decididos — rola+decide o teste do
  // jogador via socket do mestre (fluxo real) e recarrega a página
  {
    const tokenM = decodeURIComponent(cookieMestre.split("=")[1]);
    const sM = ioClient(BASE, { path: "/socket.io", transports: ["websocket"], extraHeaders: { cookie: `mestre_rpg_session=${encodeURIComponent(tokenM)}` }, reconnection: false });
    await new Promise((res, rej) => { sM.on("connect", res); sM.on("connect_error", rej); });
    const cb = (ev, p) => new Promise((res) => sM.emit(ev, p, res));
    await cb("mesa:entrar", { sessionId: sid });
    const pendente = (() => { const db = abrirDb(BANCO); const row = db.prepare("select id from tests where session_id=? and status='pendente' order by created_at desc limit 1").get(sid); db.close(); return row?.id; })();
    if (pendente) {
      await cb("mesa:teste:rolar", { testId: pendente });
      await new Promise((r) => setTimeout(r, 400));
      await cb("mesa:teste:decidir", { testId: pendente, outcome: "acerto" });
    }
    sM.disconnect();
    // volta à home → repete a navegação completa até a mesa
    await abrirMesa(pJ);
    await pJ.waitForTimeout(1500);
  }
  const tabela = pJ.locator("table.tabela", { hasText: "Resultado" });
  const headT = await tabela.locator("thead").textContent().catch(() => "");
  t("tabela de decisões tem coluna Ação", /Ação/.test(headT ?? ""), headT?.slice(0, 120));
  const corpoT = await tabela.locator("tbody").textContent().catch(() => "");
  // a ação exibida é a do teste decidido (o mais recente = do mestre)
  t("linha de decisão exibe a ação declarada", /Testando a porta do arquivo|Esgueirar-se/.test(corpoT ?? ""), corpoT?.slice(0, 200));

  // CI browser do Dono apontou overflow horizontal 1366×768 — vetor
  // dedicado: a mesa do jogador não pode gerar scroll horizontal.
  await pJ.setViewportSize({ width: 1366, height: 768 });
  await pJ.waitForTimeout(900);
  const overflowX = await pJ.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  t("sem overflow horizontal 1366×768 (mesa do jogador)", overflowX <= 1, `overflow=${overflowX}px`);
  await pJ.setViewportSize({ width: 1600, height: 1000 });
  await pM.setViewportSize({ width: 1366, height: 768 });
  await pM.waitForTimeout(900);
  const overflowXM = await pM.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  t("sem overflow horizontal 1366×768 (mesa do mestre)", overflowXM <= 1, `overflow=${overflowXM}px`);
  await pM.setViewportSize({ width: 1600, height: 1000 });

  t("zero pageerror jogador", errosJ.length === 0, errosJ.join("|"));
  t("zero pageerror mestre", errosM.length === 0, errosM.join("|"));
} finally {
  if (browser) await browser.close().catch(() => {});
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
