#!/usr/bin/env node
// Teste E2E UI — aba "Trabalho" (#411 F6c, contrato TG 7295866399,
// GO Dono 7296803143). Cobre a superfície React: board global, candidatura
// pelo jogador, desistência, gestão de vagas pelo gestor/mestre e decisão
// aceitar/recusar com efeito no backend. Backend já coberto por
// teste-411-f6c-vagas.mjs (69/0) — aqui só o que a TELA prova.
import { chromium } from "playwright";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, encerrarServidor, limparDir, comDb, req,
  selecionarAbaCampanha,
} from "./teste-base.mjs";

const DIR = dirTeste("411-f6c-trabalho-ui");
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
    campanha: "Campanha Trabalho UI",
    jogadores: { j1: "trab_jogador1", j2: "trab_jogador2" },
  });
  const { campId, cookieMestre, jogadores } = c;
  const j1 = jogadores.j1, j2 = jogadores.j2;
  ok("cenário criado", !!cookieMestre && !!campId && !!j1 && !!j2);

  // ---------- seeds via API ----------
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const empA = (await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Padaria Central" } })).json?.id;
  let empresasExtrasCriadas = 0;
  for (let i = 1; i <= 26; i++) {
    const criada = await R("POST", "/companies", {
      cookie: cookieMestre, body: { name: `ZZ Empresa Trabalho ${String(i).padStart(2, "0")}` },
    });
    if (criada.status === 201) empresasExtrasCriadas++;
  }
  await R("POST", `/companies/${empA}/gestores`, { cookie: cookieMestre, body: { membershipId: j1.membershipId, role: "gestor" } });
  const charJ2 = c.novoPersonagem(j2.membershipId, "Candidato UI");
  const charJ2b = c.novoPersonagem(j2.membershipId, "Candidato UI B");
  ok("seeds: empresa+gestor+personagens", !!empA && !!charJ2 && !!charJ2b);

  const cookieDe = (cookie) => cookie.split("=").slice(1).join("=");
  browser = await chromium.launch();
  const ctx = async (cookie) => {
    const cx = await browser.newContext();
    await cx.addCookies([{ name: "mestre_rpg_session", value: cookieDe(cookie), url: BASE }]);
    return cx;
  };
  const abrirTrabalho = async (page, antesDeAbrirAba) => {
    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Campanhas" }).first().click();
    await page.locator(".cartao-campanha", { hasText: "Campanha Trabalho UI" }).first().click();
    await page.locator(".abas").waitFor({ timeout: 15000 });
    if (antesDeAbrirAba) await antesDeAbrirAba();
    await selecionarAbaCampanha(page, "Trabalho");
    await page.locator('section[aria-label="Vagas de emprego"]').waitFor({ timeout: 15000 });
  };
  const abrirGestao = async (page, nomeEmpresa = "Padaria Central") => {
    const section = page.locator('section[aria-label="Vagas da empresa"]');
    const linhaEmpresa = section.locator("li").filter({ hasText: nomeEmpresa });
    await linhaEmpresa.getByRole("button", { name: "Gerenciar vagas" }).click();
    await section.getByRole("button", { name: "Nova vaga" }).waitFor({ timeout: 15000 });
    return section;
  };

  // ---------- M1: mestre vê board vazio + gestão e publica vaga ----------
  {
    const cx = await ctx(cookieMestre);
    const p = await cx.newPage();
    const chamadasPersonagens = [];
    const chamadasDetalheEmpresa = [];
    await abrirTrabalho(p, async () => {
      await p.route(`**/campaigns/${campId}/characters**`, async (route) => {
        chamadasPersonagens.push(route.request().url());
        await route.continue();
      });
      await p.route(`**/campaigns/${campId}/companies/**`, async (route) => {
        const url = new URL(route.request().url());
        if (/\/companies\/[^/]+\/(vagas|candidaturas)$/.test(url.pathname)) chamadasDetalheEmpresa.push(url);
        await route.continue();
      });
    });
    ok("M1. Mestre não baixa a população de personagens ao abrir Trabalho", chamadasPersonagens.length === 0, chamadasPersonagens.join(" | "));
    ok("M1. carga inicial não consulta detalhes das empresas", chamadasDetalheEmpresa.length === 0);
    ok("M1. cenário cria 26 empresas extras", empresasExtrasCriadas === 26, String(empresasExtrasCriadas));
    await p.unroute(`**/campaigns/${campId}/characters**`);
    const board = p.locator('section[aria-label="Vagas de emprego"]');
    await board.waitFor({ timeout: 15000 });
    const filtroVazio = board.getByRole("combobox", { name: "Filtrar vagas por categoria profissional" });
    ok("M1. filtro de categoria aparece mesmo sem vagas", await filtroVazio.count() === 1);
    ok("M1. categorias padrão disponíveis com quadro vazio", await filtroVazio.locator('option[value="Saúde"]').count() === 1);
    const consultaVazia = await R("GET", "/trabalho/vagas?categoria=Saúde&limite=10&offset=0", { cookie: cookieMestre });
    ok("M1. filtro vazio é processado no servidor", consultaVazia.status === 200 && consultaVazia.json?.vagas?.length === 0 && consultaVazia.json?.paginacao?.total === 0);
    const consultaLimiteInvalido = await R("GET", "/trabalho/vagas?limite=101", { cookie: cookieMestre });
    ok("M1. limite de vagas acima do máximo → 400", consultaLimiteInvalido.status === 400);
    ok("M1. mestre vê aba Trabalho + board", await board.count() === 1);
    ok("M1. board vazio inicial", await board.getByText("Nenhuma vaga aberta").count() === 1);
    ok("M1. mestre NÃO vê 'Minhas candidaturas'", await p.locator('section[aria-label="Minhas candidaturas"]').count() === 0);
    const gestao = p.locator('section[aria-label="Vagas da empresa"]');
    await gestao.getByText("27 empresa(s) · mostrando 25 nesta página").waitFor({ timeout: 15000 });
    ok("M1. Mestre vê primeira página paginada de empresas",
      await gestao.count() === 1
        && await gestao.getByText("Padaria Central").count() === 1);
    const rotaEmpresas = `**/campaigns/${campId}/companies**`;
    await p.route(rotaEmpresas, async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith("/companies") && url.searchParams.get("offset") === "25") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ erro: "falha_simulada" }),
        });
        return;
      }
      await route.continue();
    });
    const respostaFalhaEmpresas = p.waitForResponse((resposta) => {
      const url = new URL(resposta.url());
      return url.pathname.endsWith("/companies") && url.searchParams.get("offset") === "25";
    });
    await gestao.getByRole("button", { name: "Próximas empresas" }).click();
    await respostaFalhaEmpresas;
    await gestao.getByRole("alert").waitFor({ timeout: 15000 });
    ok("M1. falha ao paginar não mantém empresas da página anterior acionáveis",
      await gestao.getByText("Padaria Central").count() === 0);
    await p.unroute(rotaEmpresas);
    await gestao.getByRole("button", { name: "Tentar novamente" }).click();
    await gestao.getByText("27 empresa(s) · mostrando 2 nesta página").waitFor({ timeout: 15000 });
    ok("M1. retry recupera a página de empresas após falha transitória",
      await gestao.getByText("27 empresa(s) · mostrando 2 nesta página").count() === 1);
    await gestao.getByRole("button", { name: "Empresas anteriores" }).click();
    const gestaoAberta = await abrirGestao(p);
    ok("M1. somente a empresa selecionada carrega detalhes",
      await gestaoAberta.getByRole("heading", { name: "Padaria Central" }).count() === 1
        && chamadasDetalheEmpresa.length >= 2
        && chamadasDetalheEmpresa.every((url) =>
          url.pathname === `/api/campaigns/${campId}/companies/${empA}/vagas`
          || url.pathname === `/api/campaigns/${campId}/companies/${empA}/candidaturas`));
    ok("M1. detalhes da gestão usam limites explícitos",
      chamadasDetalheEmpresa.some((url) => url.pathname.endsWith("/vagas")
        && url.searchParams.get("limite") === "25" && url.searchParams.get("offset") === "0")
        && chamadasDetalheEmpresa.some((url) => url.pathname.endsWith("/candidaturas")
          && url.searchParams.get("limite") === "50" && url.searchParams.get("offset") === "0"));

    await gestao.getByRole("button", { name: "Nova vaga" }).click();
    await gestao.getByLabel("Cargo").fill("Padeiro");
    await gestao.getByLabel("Categoria profissional").fill("Alimentação");
    await gestao.getByLabel("Descrição").fill("Turno da manhã");
    await gestao.getByLabel("Salário (R$)").fill("2500,00");
    await gestao.getByLabel("Periodicidade").selectOption("mensal");
    await gestao.getByRole("button", { name: "Publicar vaga" }).click();
    await p.waitForTimeout(1500);
    ok("M1. vaga publicada aparece na gestão", await gestao.getByText("Padeiro").count() >= 1);
    ok("M1. vaga aparece no board", await board.getByText("Padeiro").count() >= 1);
    ok("M1. categoria profissional aparece no board", await board.getByText("Alimentação").count() >= 1);
    const consultaCategoria = await R("GET", "/trabalho/vagas?categoria=Alimentação&limite=1&offset=0", { cookie: cookieMestre });
    ok("M1. filtro por categoria e paginação são aplicados no servidor",
      consultaCategoria.status === 200 && consultaCategoria.json?.vagas?.length === 1
        && consultaCategoria.json?.paginacao?.total === 1
        && consultaCategoria.json?.vagas?.[0]?.category === "Alimentação");
    const filtroCategoria = board.getByRole("combobox", { name: "Filtrar vagas por categoria profissional" });
    await filtroCategoria.selectOption("Alimentação");
    ok("M1. filtro mantém vagas da categoria selecionada", await board.getByText("Padeiro").count() >= 1);
    await filtroCategoria.selectOption("");
    ok("M1. filtro retorna a todas as categorias", await board.getByText("Padeiro").count() >= 1);
    ok("M1. salário formatado no board", await board.getByText(/R\$\s?2\.500,00/).count() >= 1);
    await cx.close();
  }

  // ---------- M2: jogador vê vaga, candidata, desiste ----------
  {
    const cx = await ctx(j2.cookie);
    const p = await cx.newPage();
    const consultasPersonagens = [];
    await abrirTrabalho(p, async () => {
      await p.route(`**/campaigns/${campId}/characters**`, async (route) => {
        consultasPersonagens.push(new URL(route.request().url()).searchParams);
        await route.continue();
      });
    });
    const consultaElegiveis = consultasPersonagens.find((params) => params.get("tipo") === "jogador");
    ok("M2. jogador consulta somente os próprios personagens por tipo e com limite", !!consultaElegiveis && consultaElegiveis.get("limite") === "100");
    await p.unroute(`**/campaigns/${campId}/characters**`);
    const board = p.locator('section[aria-label="Vagas de emprego"]');
    await board.waitFor({ timeout: 15000 });
    ok("M2. jogador vê a vaga no board", await board.getByText("Padeiro").count() >= 1);
    ok("M2. jogador vê 'Minhas candidaturas'", await p.locator('section[aria-label="Minhas candidaturas"]').count() === 1);
    ok("M2. jogador NÃO vê gestão", await p.locator('section[aria-label="Vagas da empresa"]').count() === 0);

    // dois personagens elegíveis → dois botões de candidatura
    const btnCandidatar = board.getByRole("button", { name: /Candidatar Candidato UI/ });
    ok("M2. botões de candidatura por personagem", await btnCandidatar.count() === 2, `n=${await btnCandidatar.count()}`);
    await board.getByRole("button", { name: "Candidatar Candidato UI B" }).click();
    await p.waitForTimeout(1500);
    ok("M2. candidatura aparece em Minhas candidaturas", await p.locator('section[aria-label="Minhas candidaturas"]').getByText(/Padeiro/).count() >= 1);
    ok("M2. board mostra status Pendente", await board.getByText(/Pendente/).count() >= 1);
    // botão some para o personagem já pendente
    ok("M2. botão some após candidatura pendente", await board.getByRole("button", { name: "Candidatar Candidato UI B" }).count() === 0);

    // desistir pela UI
    await p.locator('section[aria-label="Minhas candidaturas"]').getByRole("button", { name: "Desistir" }).click();
    await p.waitForTimeout(1500);
    ok("M2. após desistir mostra Desistida", await p.locator('section[aria-label="Minhas candidaturas"]').getByText(/Desistida/).count() >= 1);
    await cx.close();
  }

  // ---------- M3: gestor decide — aceitar cria vínculo ----------
  {
    const cx = await ctx(j1.cookie);
    const p = await cx.newPage();
    await abrirTrabalho(p);
    const gestao = await abrirGestao(p);
    ok("M3. gestor vê gestão da própria empresa",
      await gestao.getByRole("heading", { name: "Padaria Central (você é gestor)" }).count() === 1);

    // j2 se recandidata (desistiu antes) — via API para isolar a UI da decisão
    const vagaId = (await R("GET", "/trabalho/vagas", { cookie: j2.cookie })).json?.vagas?.find((v) => v.cargo === "Padeiro")?.id;
    await R("POST", `/companies/${empA}/vagas/${vagaId}/candidaturas`, { cookie: j2.cookie, body: { characterId: charJ2 } });
    // reload volta ao Painel (SPA) — re-navega até a aba Trabalho
    await abrirTrabalho(p);
    await abrirGestao(p);

    const cardVaga = gestao.locator("li", { hasText: "Padeiro" });
    ok("M3. gestor vê candidatura pendente do candidato", await cardVaga.getByText("Candidato UI").count() >= 1);
    await cardVaga.getByRole("button", { name: "Aceitar" }).click();
    await p.waitForTimeout(1500);
    const nEmp = comDb(BANCO, (db) => db.prepare("select count(*) n from employments where company_id=? and character_id=? and status='ativo'").get(empA, charJ2).n);
    ok("M3. aceite cria vínculo ativo", nEmp === 1, `n=${nEmp}`);
    ok("M3. status Aceita na tela", await cardVaga.getByText(/Aceita/).count() >= 1);
    await cx.close();
  }

  // ---------- M4: segunda vaga — recusar com motivo + fechar encerra pendente ----------
  {
    const cxM = await ctx(cookieMestre);
    const pm = await cxM.newPage();
    await abrirTrabalho(pm);
    const gestaoM = await abrirGestao(pm);
    await gestaoM.getByRole("button", { name: "Nova vaga" }).click();
    await gestaoM.getByLabel("Cargo").fill("Atendente");
    await gestaoM.getByLabel("Salário (R$)").fill("1800");
    await gestaoM.getByLabel("Periodicidade").selectOption("semanal");
    await gestaoM.getByRole("button", { name: "Publicar vaga" }).click();
    await pm.waitForTimeout(1500);
    await cxM.close();

    // j2 candidata Atendente com o outro personagem
    const cxJ = await ctx(j2.cookie);
    const pj = await cxJ.newPage();
    await abrirTrabalho(pj);
    const boardJ = pj.locator('section[aria-label="Vagas de emprego"]');
    const cardAtendente = boardJ.locator("li", { hasText: "Atendente" });
    await cardAtendente.getByRole("button", { name: "Candidatar Candidato UI B" }).click();
    await pj.waitForTimeout(1500);
    await cxJ.close();

    // gestor recusa com motivo
    const cxG = await ctx(j1.cookie);
    const pg = await cxG.newPage();
    await abrirTrabalho(pg);
    const gestaoG = await abrirGestao(pg);
    const cardVaga2 = gestaoG.locator("li", { hasText: "Atendente" });
    await cardVaga2.getByLabel(/Motivo da recusa/).fill("turno incompatível");
    await cardVaga2.getByRole("button", { name: "Recusar" }).click();
    await pg.waitForTimeout(1500);
    ok("M4. recusa aparece com status Recusada", await cardVaga2.getByText(/Recusada/).count() >= 1);
    ok("M4. motivo persistido na tela", await cardVaga2.getByText(/turno incompatível/).count() >= 1);
    // j2 vê recusada + motivo em Minhas candidaturas
    const cxJ2 = await ctx(j2.cookie);
    const pj2 = await cxJ2.newPage();
    await abrirTrabalho(pj2);
    const minhas = pj2.locator('section[aria-label="Minhas candidaturas"]');
    ok("M4. candidato vê Recusada + motivo", await minhas.getByText(/Recusada/).count() >= 1 && await minhas.getByText(/turno incompatível/).count() >= 1);
    await cxJ2.close();
    await cxG.close();

    // fecha a vaga Atendente → pendentes (se houver) encerradas; aqui já recusada
    const cxG2 = await ctx(j1.cookie);
    const pg2 = await cxG2.newPage();
    await abrirTrabalho(pg2);
    const gestaoG2 = await abrirGestao(pg2);
    const cardFechar = gestaoG2.locator("li", { hasText: "Atendente" });
    await cardFechar.getByRole("button", { name: "Fechar vaga" }).click();
    await pg2.waitForTimeout(1500);
    const cxJ3 = await ctx(j2.cookie);
    const pj3 = await cxJ3.newPage();
    await abrirTrabalho(pj3);
    const sumiu = await pj3.locator('section[aria-label="Vagas de emprego"]').getByText("Atendente").count();
    ok("M4. vaga fechada some do board do jogador", sumiu === 0, `n=${sumiu}`);
    await cxJ3.close();
    await cxG2.close();
  }

  // ---------- M5: paginação das vagas da empresa e retry após falha ----------
  {
    let vagasExtrasCriadas = 0;
    for (let i = 1; i <= 24; i++) {
      const criada = await R("POST", `/companies/${empA}/vagas`, {
        cookie: cookieMestre,
        body: { cargo: `Vaga paginação ${String(i).padStart(2, "0")}` },
      });
      if (criada.status === 201) vagasExtrasCriadas++;
    }
    ok("M5. cenário cria 24 vagas extras para exceder a página", vagasExtrasCriadas === 24, String(vagasExtrasCriadas));

    const cx = await ctx(j1.cookie);
    const p = await cx.newPage();
    await abrirTrabalho(p);
    const gestao = await abrirGestao(p);
    await gestao.getByText("26 vaga(s) · mostrando 25 nesta página").waitFor({ timeout: 15000 });

    const rotaVagas = `**/campaigns/${campId}/companies/${empA}/vagas**`;
    await p.route(rotaVagas, async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith(`/companies/${empA}/vagas`) && url.searchParams.get("offset") === "25") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ erro: "falha_simulada" }),
        });
        return;
      }
      await route.continue();
    });
    const respostaFalhaVagas = p.waitForResponse((resposta) => {
      const url = new URL(resposta.url());
      return url.pathname.endsWith(`/companies/${empA}/vagas`) && url.searchParams.get("offset") === "25";
    });
    await gestao.getByRole("button", { name: "Próximas vagas" }).click();
    await respostaFalhaVagas;
    await gestao.getByRole("alert").waitFor({ timeout: 15000 });
    ok("M5. falha ao paginar vagas oculta a página antiga e suas ações",
      await gestao.locator(".lista-vagas li").count() === 0
        && await gestao.getByRole("button", { name: "Nova vaga" }).count() === 0);
    await p.unroute(rotaVagas);
    await gestao.getByRole("button", { name: "Tentar novamente" }).click();
    await gestao.getByText("26 vaga(s) · mostrando 1 nesta página").waitFor({ timeout: 15000 });
    ok("M5. retry recupera a segunda página de vagas",
      await gestao.getByText("26 vaga(s) · mostrando 1 nesta página").count() === 1);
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
