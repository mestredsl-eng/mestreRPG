#!/usr/bin/env node
// Teste E2E da navegação categorizada da campanha.
// Cobre: preservação integral das seções por papel, grupos sem duplicidade,
// ícones/rótulos, seleção funcional, tabpanel ARIA, teclado e mobile 390px.
// Servidor + SQLite + site descartáveis.
import { chromium } from "playwright";
import Database from "better-sqlite3";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, encerrarServidor, limparDir,
} from "./teste-base.mjs";

const DIR = dirTeste("icones-abas-categorias");
const BANCO = `${DIR}/mestre-rpg-teste.db`;
await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://127.0.0.1:${porta}`;
const proc = subirServidor(porta, { banco: BANCO, arquivos: `${DIR}/arq`, backups: `${DIR}/bks` });

const resultados = [];
const ok = (nome, cond, extra = "") => {
  resultados.push({ nome, ok: !!cond });
  console.log(`${cond ? "ok" : "FALHOU"} ${nome}${extra ? " — " + extra : ""}`);
};

const CATEGORIAS = ["jogo", "campanha", "personagens", "mundo", "atividades", "gestao"];
const ABAS_MESTRE = [
  "Informações", "Mesa", "Personagens", "Diário", "Histórico", "Arquivos",
  "Órgãos", "Território", "Lugares", "Mapa", "Trabalho", "Fichas", "Regras",
  "Participantes", "Convites", "Instalações", "Recompensas XP",
];
const ABAS_JOGADOR = ABAS_MESTRE.filter((nome) =>
  !["Fichas", "Regras", "Participantes", "Convites", "Instalações", "Recompensas XP"].includes(nome));
const ABAS_ESPECTADOR = ABAS_JOGADOR.filter((nome) =>
  !["Personagens", "Mapa", "Trabalho"].includes(nome));

function obterCategoriaDoSubmenu(submenuId) {
  if (!submenuId) {
    throw new Error("Submenu sem identificador de categoria para restaurar o foco.");
  }

  const correspondencia = /^topo-nav-submenu-([a-z0-9-]+)$/.exec(submenuId);
  const categoriaId = correspondencia?.[1];
  if (!categoriaId || !CATEGORIAS.includes(categoriaId)) {
    throw new Error(`Identificador de submenu inválido para restaurar o foco: "${submenuId}".`);
  }

  return categoriaId;
}

async function abrirCampanha(page, cookie, nome = "Campanha Teste") {
  await page.context().addCookies([{ name: "mestre_rpg_session", value: cookie.split("=").pop(), url: BASE }]);
  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Campanhas" }).first().click();
  await page.locator(".cartao-campanha", { hasText: nome }).first().click();
  await page.getByRole("tablist", { name: "Seções da campanha" }).waitFor({ timeout: 15000 });
}

async function aguardarFocoGatilhoDaCategoria(page, categoriaId) {
  if (!categoriaId) throw new Error("Submenu sem identificador de categoria para restaurar o foco.");
  if (!CATEGORIAS.includes(categoriaId)) {
    throw new Error(`Categoria inválida para restaurar o foco: "${categoriaId}".`);
  }

  // O componente agenda a restauração do foco em requestAnimationFrame.
  // O gatilho pode já estar focado antes do Escape (foi ele que abriu o menu),
  // então a condição abaixo, sozinha, poderia passar antes do callback pendente.
  await page.evaluate(() => new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  }));
  await page.waitForFunction(
    (esperado) => document.activeElement?.id === `categoria-${esperado}`,
    categoriaId,
    { timeout: 5000 },
  );
}

async function focarCategoria(page, id) {
  await page.locator(`#${id}`).focus();
  await page.waitForFunction(
    (esperado) => document.activeElement?.id === esperado,
    id,
    { timeout: 5000 },
  );
}

async function pressionarTeclaCategoria(page, id, tecla, proximaId) {
  await focarCategoria(page, id);
  await page.keyboard.press(tecla);
  await page.waitForFunction(
    (esperado) => document.activeElement?.id === esperado,
    proximaId,
    { timeout: 5000 },
  );
}

async function coletarAbasPorCategoria(page) {
  const itens = [];
  const categorias = [];
  for (const id of CATEGORIAS) {
    const gatilho = page.locator(`#categoria-${id}`);
    if (!(await gatilho.count())) continue;
    categorias.push(id);
    const submenu = page.locator(`#topo-nav-submenu-${id}`);
    // Fecha qualquer submenu residual antes de abrir o próximo, para não
    // ler itens de uma categoria aberta anteriormente (race condition no CI).
    const aberto = page.locator(".topo-nav-submenu");
    if (await aberto.count()) {
      // Escape remove o submenu do DOM; capturamos sua categoria antes de fechá-lo.
      const submenuId = await aberto.first().getAttribute("id");
      const categoriaAbertaId = obterCategoriaDoSubmenu(submenuId);
      await page.keyboard.press("Escape");
      await aberto.waitFor({ state: "hidden", timeout: 5000 });
      await aguardarFocoGatilhoDaCategoria(page, categoriaAbertaId);
    }
    if (!(await submenu.isVisible())) await gatilho.click();
    await submenu.waitFor({ state: "visible", timeout: 5000 });
    const botoes = submenu.locator(".topo-nav-submenu-itens > button");
    const quantidade = await botoes.count();
    const itensCategoria = [];
    for (let i = 0; i < quantidade; i++) {
      const botao = botoes.nth(i);
      const rotulo = (await botao.innerText()).replace(/\s+/g, " ").replace(/Atual$/i, "").trim();
      const icone = await botao.locator("svg.icone-interface").count();
      itensCategoria.push(rotulo);
      itens.push({ rotulo, icone, categoria: id });
    }
  }

  // Cada execução começa e termina sem submenu aberto; evita que o próximo
  // bloco confunda o estado residual da coleta com uma falha de teclado.
  const submenuAberto = page.locator(".topo-nav-submenu");
  if (await submenuAberto.count()) {
    // Capture o id enquanto o elemento ainda está conectado ao documento.
    const submenuId = await submenuAberto.first().getAttribute("id");
    const categoriaAbertaId = obterCategoriaDoSubmenu(submenuId);
    await page.keyboard.press("Escape");
    await submenuAberto.waitFor({ state: "hidden", timeout: 5000 });
    await aguardarFocoGatilhoDaCategoria(page, categoriaAbertaId);
  }

  return { itens, categorias };
}

const CATEGORIA_ESPERADA_POR_SECAO = Object.freeze({
  "Informações": "campanha", "Arquivos": "campanha",
  "Mesa": "jogo", "Diário": "jogo", "Histórico": "jogo",
  "Personagens": "personagens", "Fichas": "personagens", "Recompensas XP": "personagens",
  "Órgãos": "mundo", "Território": "mundo", "Lugares": "mundo", "Mapa": "mundo",
  "Trabalho": "atividades",
  "Regras": "gestao", "Participantes": "gestao", "Convites": "gestao", "Instalações": "gestao",
});

async function checarAbas(page, esperadas, papel) {
  const { itens, categorias } = await coletarAbasPorCategoria(page);
  const nomes = itens.map((item) => item.rotulo);
  const semDuplicidade = new Set(nomes).size === nomes.length;
  ok(`${papel}. total de seções visíveis preservado`, nomes.length === esperadas.length, `esperadas=${esperadas.length} visíveis=${nomes.length}`);
  ok(`${papel}. todas as seções esperadas aparecem uma única vez`,
    esperadas.every((nome) => nomes.filter((atual) => atual === nome).length === 1) && semDuplicidade,
    nomes.join(" | "));
  ok(`${papel}. cada seção pertence à categoria especificada`,
    itens.every((item) => CATEGORIA_ESPERADA_POR_SECAO[item.rotulo] === item.categoria)
      && itens.length === esperadas.length,
    itens.filter((item) => CATEGORIA_ESPERADA_POR_SECAO[item.rotulo] !== item.categoria)
      .map((item) => `${item.rotulo}: esperado ${CATEGORIA_ESPERADA_POR_SECAO[item.rotulo] ?? "sem grupo"}, recebido ${item.categoria}`).join(" | "));
  ok(`${papel}. cada seção possui ícone SVG`, itens.every((item) => item.icone === 1),
    itens.filter((item) => item.icone !== 1).map((item) => item.rotulo).join(", "));
  const gruposComItens = categorias.map((id) =>
    itens.some((item) => item.categoria === id));
  ok(`${papel}. categorias só aparecem quando têm itens autorizados`,
    categorias.length > 0 && gruposComItens.every(Boolean));
  return { nomes, categorias };
}

let browser;

try {
  // A validação de IDs inválidos deve falhar imediatamente, sem chegar ao timeout de foco.
  const idsSubmenuValidos = CATEGORIAS.every((categoriaId) =>
    obterCategoriaDoSubmenu(`topo-nav-submenu-${categoriaId}`) === categoriaId);
  ok("submenu. todos os identificadores de categoria permitidos são reconhecidos", idsSubmenuValidos);

  for (const [descricao, submenuId, mensagemEsperada] of [
    ["ausente", null, "Submenu sem identificador de categoria para restaurar o foco."],
    ["malformado", "submenu-jogo", 'Identificador de submenu inválido para restaurar o foco: "submenu-jogo".'],
    ["categoria desconhecida", "topo-nav-submenu-inexistente", 'Identificador de submenu inválido para restaurar o foco: "topo-nav-submenu-inexistente".'],
  ]) {
    let mensagemRecebida;
    try {
      obterCategoriaDoSubmenu(submenuId);
    } catch (erro) {
      mensagemRecebida = erro instanceof Error ? erro.message : String(erro);
    }
    ok(`submenu. identificador ${descricao} gera diagnóstico imediato`, mensagemRecebida === mensagemEsperada,
      mensagemRecebida ?? "nenhum erro lançado");
  }

  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { campanha: "Campanha Teste" });

  // Converte jogador2 em espectador apenas no banco temporário da suíte.
  const db = new Database(BANCO);
  db.prepare("update memberships set role='espectador' where user_id=?").run(c.jogadores.jogador2.id);
  db.close();

  browser = await chromium.launch();

  // ---------- 1. MESTRE: todas as 17 seções continuam acessíveis ----------
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await abrirCampanha(page, c.cookieMestre);
    const { nomes, categorias } = await checarAbas(page, ABAS_MESTRE, "mestre");
    ok("mestre. todos os seis grupos aparecem", CATEGORIAS.every((id) => categorias.includes(id)));
    ok("mestre. Administração global continua fora do contexto da campanha",
      await page.getByRole("button", { name: "Administração" }).count() === 0);
    ok("mestre. Conta e Sair permanecem disponíveis",
      await page.getByRole("button", { name: "Conta" }).count() === 1
      && await page.getByRole("button", { name: "Sair" }).count() === 1);

    // Os gatilhos das categorias formam um grupo navegável por teclado.
    // Enviar as teclas pelo teclado da página (após focar o gatilho) replica o
    // fluxo real e evita o refocus implícito de locator.press entre eventos.
    await pressionarTeclaCategoria(page, "categoria-jogo", "ArrowRight", "categoria-campanha");
    ok("mestre. ArrowRight avança entre categorias",
      await page.evaluate(() => document.activeElement?.id) === "categoria-campanha");

    await pressionarTeclaCategoria(page, "categoria-campanha", "ArrowRight", "categoria-personagens");
    ok("mestre. setas percorrem as categorias sem abrir submenus",
      await page.evaluate(() => document.activeElement?.id) === "categoria-personagens"
      && await page.locator(".topo-nav-submenu").count() === 0);

    await pressionarTeclaCategoria(page, "categoria-personagens", "End", "categoria-gestao");
    ok("mestre. End foca a última categoria",
      await page.evaluate(() => document.activeElement?.id) === "categoria-gestao");

    await pressionarTeclaCategoria(page, "categoria-gestao", "Home", "categoria-jogo");
    ok("mestre. Home retorna à primeira categoria",
      await page.evaluate(() => document.activeElement?.id) === "categoria-jogo");

    await pressionarTeclaCategoria(page, "categoria-jogo", "ArrowLeft", "categoria-gestao");
    ok("mestre. ArrowLeft percorre o grupo no sentido inverso",
      await page.evaluate(() => document.activeElement?.id) === "categoria-gestao");

    await pressionarTeclaCategoria(page, "categoria-gestao", "ArrowRight", "categoria-jogo");

    // As setas verticais abrem a categoria e colocam o foco no primeiro/último item.
    await focarCategoria(page, "categoria-jogo");
    await page.keyboard.press("ArrowDown");
    await page.waitForFunction(() => {
      const primeiro = document.querySelector("#topo-nav-submenu-jogo .topo-nav-submenu-itens > button");
      return !!primeiro && document.activeElement === primeiro;
    }, null, { timeout: 5000 });
    ok("mestre. ArrowDown abre categoria e foca o primeiro item",
      await page.evaluate(() => document.activeElement?.textContent?.includes("Mesa") ?? false));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.id === "categoria-jogo", null, { timeout: 5000 });

    await focarCategoria(page, "categoria-jogo");
    await page.keyboard.press("ArrowUp");
    await page.waitForFunction(() => {
      const itens = document.querySelectorAll("#topo-nav-submenu-jogo .topo-nav-submenu-itens > button");
      return itens.length > 0 && document.activeElement === itens.item(itens.length - 1);
    }, null, { timeout: 5000 });
    ok("mestre. ArrowUp abre categoria e foca o último item",
      await page.evaluate(() => document.activeElement?.textContent?.includes("Histórico") ?? false));
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.id === "categoria-jogo", null, { timeout: 5000 });

    // A aba atual permanece semanticamente ligada ao painel de conteúdo.
    const sem = await page.evaluate(() => {
      const lista = document.querySelector('[role="tablist"][aria-label="Seções da campanha"]');
      const abas = [...(lista?.querySelectorAll('[role="tab"]') ?? [])];
      const ativa = abas.find((tab) => tab.getAttribute("aria-selected") === "true");
      const painel = document.querySelector('[role="tabpanel"]');
      return {
        umaAbaAtual: abas.length === 1 && !!ativa,
        tabAtualLigada: !!(ativa && painel
          && ativa.id === painel.getAttribute("aria-labelledby")
          && ativa.getAttribute("aria-controls") === painel.id),
        inicio: ativa?.id === "aba-info",
      };
    });
    ok("mestre. uma aba atual acessível, com aria-controls e aria-labelledby", sem.umaAbaAtual && sem.tabAtualLigada && sem.inicio, JSON.stringify(sem));

    // Fluxo completo só com teclado: abrir categoria, escolher item e receber foco.
    await focarCategoria(page, "categoria-jogo");
    await page.keyboard.press("ArrowDown");
    await page.waitForFunction(() => {
      const primeiro = document.querySelector("#topo-nav-submenu-jogo .topo-nav-submenu-itens > button");
      return !!primeiro && document.activeElement === primeiro;
    });
    await page.keyboard.press("Enter");
    await page.waitForSelector("#aba-mesa[aria-selected='true']");
    await page.waitForFunction(() =>
      !document.querySelector("#topo-nav-submenu-jogo") &&
      document.activeElement?.id === "aba-mesa",
    );
    ok("mestre. Enter seleciona a seção focada, fecha submenu e mantém foco",
      await page.locator("#aba-mesa").getAttribute("aria-selected") === "true");

    // Seleção por grupo preserva a página e deixa o item atual identificado.
    await page.locator("#categoria-jogo").click();
    await page.locator("#topo-nav-submenu-jogo .topo-nav-submenu-itens")
      .getByRole("button", { name: "Diário", exact: true }).click();
    await page.waitForSelector("#aba-diario[aria-selected='true']");
    await page.waitForSelector("#painel-diario[role='tabpanel'][aria-labelledby='aba-diario']");
    await page.waitForFunction(() => document.activeElement?.id === "aba-diario", null, { timeout: 5000 });
    const diarioAtual = await page.locator("#aba-diario").innerText();
    ok("mestre. selecionar Diário fecha o submenu, troca o painel e devolve foco",
      diarioAtual.includes("Diário")
      && await page.locator("#topo-nav-submenu-jogo").count() === 0
      && await page.evaluate(() => document.activeElement?.id === "aba-diario"));

    // Foco visível, fechamento por Esc e retorno ao gatilho.
    await page.locator("#categoria-jogo").click();
    await page.locator("#topo-nav-submenu-jogo .topo-nav-submenu-itens button").first().focus();
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.id === "categoria-jogo");
    ok("mestre. Escape fecha a categoria e restaura foco ao gatilho",
      await page.locator("#topo-nav-submenu-jogo").count() === 0
      && await page.evaluate(() => document.activeElement?.id) === "categoria-jogo");

    // Tablist continua oferecendo navegação global por setas, Home e End.
    await page.locator("#aba-diario").focus();
    await page.locator("#aba-diario").press("ArrowRight");
    await page.waitForSelector("#aba-historico[aria-selected='true']");
    ok("mestre. ArrowRight avança na sequência completa de seções",
      await page.evaluate(() => document.activeElement?.id) === "aba-historico");
    await page.locator("#aba-historico").press("End");
    await page.waitForSelector("#aba-xp[aria-selected='true']");
    ok("mestre. End alcança a última seção permitida (XP)",
      await page.evaluate(() => document.activeElement?.id) === "aba-xp");
    await page.locator("#aba-xp").press("Home");
    await page.waitForSelector("#aba-info[aria-selected='true']");
    ok("mestre. Home retorna à primeira seção (Informações)",
      await page.evaluate(() => document.activeElement?.id) === "aba-info");

    // Menu fecha também ao interagir fora da área da navegação.
    await page.locator("#categoria-mundo").click();
    await page.locator(".marca").click();
    ok("mestre. clique fora fecha o submenu",
      await page.locator("#topo-nav-submenu-mundo").count() === 0);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok("mestre. mobile 390px sem overflow horizontal", overflow <= 1, `overflow=${overflow}px`);
    await ctx.close();
  }

  // ---------- 2. JOGADOR: sem gestão, mantém suas 11 seções ----------
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await abrirCampanha(page, c.jogadores.jogador1.cookie);
    const { nomes, categorias } = await checarAbas(page, ABAS_JOGADOR, "jogador");
    ok("jogador. grupo Gestão não é publicado", !categorias.includes("gestao"));
    ok("jogador. grupo Personagens é publicado", categorias.includes("personagens"));
    ok("jogador. Fichas/Regras/Participantes/Convites/Instalações/XP não são expostos",
      !["Fichas", "Regras", "Participantes", "Convites", "Instalações", "Recompensas XP"].some((nome) => nomes.includes(nome)));
    await ctx.close();
  }

  // ---------- 3. ESPECTADOR: somente suas 8 seções ----------
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await abrirCampanha(page, c.jogadores.jogador2.cookie);
    const { categorias } = await checarAbas(page, ABAS_ESPECTADOR, "espectador");
    ok("espectador. categorias Personagens, Atividades e Gestão ausentes",
      !categorias.includes("personagens") && !categorias.includes("atividades") && !categorias.includes("gestao"));
    const gatilhoMundo = page.locator("#categoria-mundo");
    const submenuMundo = page.locator("#topo-nav-submenu-mundo");
    if (!(await submenuMundo.isVisible())) await gatilhoMundo.click();
    ok("espectador. Mapa não é incluído no grupo Mundo",
      await submenuMundo.getByRole("button", { name: "Mapa", exact: true }).count() === 0);
    await ctx.close();
  }

} finally {
  if (browser) await browser.close().catch(() => {});
  await encerrarServidor(proc);
  limparDir(DIR);
}

const falhas = resultados.filter((resultado) => !resultado.ok);
console.log(`\n${resultados.length - falhas.length}/${resultados.length} verificações OK`);
if (falhas.length) {
  console.log("FALHAS:", falhas.map((falha) => falha.nome).join(" | "));
  process.exit(1);
}
