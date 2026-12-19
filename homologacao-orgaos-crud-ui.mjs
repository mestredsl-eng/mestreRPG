// Homologação E2E — gestão de órgãos pela interface (#411).
// Prova: Mestre cria/edita órgão, vincula sede territorial por caminho;
// não-Mestre mantém leitura, sem controles de escrita. Segurança cross-campaign
// continua sendo revalidada pelo servidor.
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario, req, encerrarServidor } from "./teste-base.mjs";

const DIR = mkdtempSync(join(tmpdir(), "mrpg-hom-orgaos-crud-"));
const BANCO = join(DIR, "mestre-rpg.db");
await prepararBanco(BANCO);
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };

await esperarSaudavel(BASE, proc);
const browser = await chromium.launch();
try {
  const c = await criarCenario(BASE, BANCO, { campanha: "Campanha Orgaos CRUD E2E" });
  const CID = c.campId, M = c.cookieMestre;
  const J1 = c.jogadores.jogador1.cookie;
  const NOME = "Campanha Orgaos CRUD E2E";

  // Hierarquia com nomes não únicos em níveis distintos: seletor precisa
  // mostrar o caminho completo, não somente o nome terminal.
  const pais = (await req(BASE, "POST", `/campaigns/${CID}/territorios`, {
    cookie: M, body: { nome: "Brasil E2E", slug: "brasil-e2e", tipo: "pais" },
  })).json?.territorio?.id;
  const estado = (await req(BASE, "POST", `/campaigns/${CID}/territorios`, {
    cookie: M, body: { nome: "N.Y E2E", slug: "ny-e2e", tipo: "estado", parentId: pais },
  })).json?.territorio?.id;
  const cidade = (await req(BASE, "POST", `/campaigns/${CID}/territorios`, {
    cookie: M, body: { nome: "New York City E2E", slug: "nyc-e2e", tipo: "cidade", parentId: estado },
  })).json?.territorio?.id;
  const sede = (await req(BASE, "POST", `/campaigns/${CID}/territorios`, {
    cookie: M, body: { nome: "Centro Administrativo E2E", slug: "centro-adm-e2e", tipo: "bairro", parentId: cidade },
  })).json?.territorio?.id;
  t("seed territorial completo", !!pais && !!estado && !!cidade && !!sede);

  // Massa de campanha para provar que o diretório não trunca em 500 nem
  // exige transferir todos os registros na primeira abertura da tela.
  const idsOrgaosSeed = [];
  for (let i = 1; i <= 55; i++) {
    const criado = await req(BASE, "POST", `/campaigns/${CID}/orgaos`, {
      cookie: M,
      body: { nome: `ZZZ Órgão de Paginação ${String(i).padStart(3, "0")}`, tipo: "outro", territoryId: sede },
    });
    if (criado.status === 201 && criado.json?.orgao?.id) idsOrgaosSeed.push(criado.json.orgao.id);
  }
  t("seed de 55 órgãos criado", idsOrgaosSeed.length === 55, `criados=${idsOrgaosSeed.length}`);
  const resumoSede = await req(BASE, "GET", `/campaigns/${CID}/orgaos/resumo-territorios`, { cookie: M });
  const contagemSede = resumoSede.json?.contagens?.find((x) => x.territoryId === sede);
  t("resumo territorial agrega 55 órgãos sem transferir registros", resumoSede.status === 200
    && resumoSede.json?.contagens?.length === 1 && contagemSede?.total === 55,
    JSON.stringify(resumoSede.json?.contagens));


  const listagemLegada = await req(BASE, "GET", `/campaigns/${CID}/orgaos`, { cookie: M });
  t("GET legado de órgãos continua retornando os 55 registros sem cursor", listagemLegada.status === 200
    && listagemLegada.json?.orgaos?.length === 55 && !("nextCursor" in (listagemLegada.json ?? {})),
    `status=${listagemLegada.status} total=${listagemLegada.json?.orgaos?.length}`);

  const primeiraPagina = await req(BASE, "GET", `/campaigns/${CID}/orgaos?limite=50`, { cookie: M });
  const cursorOrgaos = primeiraPagina.json?.nextCursor;
  t("primeira página do diretório tem 50 e cursor", primeiraPagina.status === 200
    && primeiraPagina.json?.orgaos?.length === 50 && typeof cursorOrgaos === "string");
  const segundaPagina = await req(BASE, "GET",
    `/campaigns/${CID}/orgaos?limite=50&cursor=${encodeURIComponent(cursorOrgaos ?? "")}`, { cookie: M });
  const idsPaginados = [...(primeiraPagina.json?.orgaos ?? []), ...(segundaPagina.json?.orgaos ?? [])].map((o) => o.id);
  t("segunda página recupera os 5 restantes sem duplicar IDs", segundaPagina.status === 200
    && segundaPagina.json?.orgaos?.length === 5 && new Set(idsPaginados).size === 55
    && segundaPagina.json?.nextCursor === null,
    `página2=${segundaPagina.json?.orgaos?.length} idsÚnicos=${new Set(idsPaginados).size}`);
  const statusSemRegistros = await req(BASE, "GET", `/campaigns/${CID}/orgaos?status=extinto&limite=50`, { cookie: M });
  t("filtro de status é aplicado no servidor", statusSemRegistros.status === 200
    && statusSemRegistros.json?.orgaos?.length === 0 && statusSemRegistros.json?.nextCursor === null);
  const limiteInvalido = await req(BASE, "GET", `/campaigns/${CID}/orgaos?limite=101`, { cookie: M });
  t("diretório rejeita limite acima de 100", limiteInvalido.status === 400);

  const cursorInvalido = await req(BASE, "GET", `/campaigns/${CID}/orgaos?limite=50&cursor=%%%cursor`, { cookie: M });
  t("diretório rejeita cursor adulterado", cursorInvalido.status === 400);

  // GET de membros e detalhe do órgão compartilham o mesmo parser de
  // limite/cursor; entradas inválidas não podem virar página padrão.
  const membrosUrl = `/campaigns/${CID}/orgaos/${idsOrgaosSeed[0]}/membros`;
  for (const limite of ["abc", "0", "-1", "1.5", "501"]) {
    const resposta = await req(BASE, "GET", `${membrosUrl}?limite=${encodeURIComponent(limite)}`, { cookie: M });
    t(`membros rejeitam limite malformado (${limite})`, resposta.status === 400, String(resposta.status));
  }
  const cursorMembroInvalido = await req(BASE, "GET", `${membrosUrl}?cursor=%%%cursor`, { cookie: M });
  t("membros rejeitam cursor adulterado", cursorMembroInvalido.status === 400);
  const detalheLimiteInvalido = await req(BASE, "GET",
    `/campaigns/${CID}/orgaos/${idsOrgaosSeed[0]}?limite=abc`, { cookie: M });
  t("detalhe do órgão rejeita limite malformado no quadro de membros", detalheLimiteInvalido.status === 400);
  const detalheCursorInvalido = await req(BASE, "GET",
    `/campaigns/${CID}/orgaos/${idsOrgaosSeed[0]}?cursor=%%%cursor`, { cookie: M });
  t("detalhe do órgão rejeita cursor malformado no quadro de membros", detalheCursorInvalido.status === 400);


  async function abrirAbaOrgaos(p) {
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(700);
    await p.locator(".cartao-campanha", { hasText: NOME }).first().click();
    await p.waitForTimeout(900);
    await p.getByRole("tab", { name: "Órgãos" }).click();
    await p.waitForTimeout(700);
  }

  // MESTRE — cadastrar Prefeitura no Centro Administrativo.
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: M.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    await abrirAbaOrgaos(p);
    const cartao = p.locator("section.cartao", { has: p.locator("h2", { hasText: "Órgãos públicos" }) });

    t("Mestre vê ação Novo órgão público", await cartao.getByRole("button", { name: "Novo órgão público" }).count() === 1);
    await cartao.getByRole("button", { name: "Novo órgão público" }).click();
    const form = cartao.locator("form.formulario");
    t("formulário de cadastro abre", await form.count() === 1);
    await form.locator("label").filter({ hasText: "Nome" }).locator("input").fill("Prefeitura de New York City");
    await form.locator("label").filter({ hasText: "Tipo" }).locator("select").selectOption("prefeitura");
    await form.locator("label").filter({ hasText: "Sigla" }).locator("input").fill("PNYC");
    const sedeSelect = form.locator("label").filter({ hasText: "Sede territorial" }).locator("select");
    const optionText = await sedeSelect.locator(`option[value="${sede}"]`).innerText();
    t("seletor mostra caminho territorial completo",
      optionText === "Brasil E2E › N.Y E2E › New York City E2E › Centro Administrativo E2E",
      optionText);
    await sedeSelect.selectOption(sede);
    await form.getByRole("button", { name: "Criar órgão" }).click();
    await p.waitForTimeout(900);

    const item = cartao.locator(".orgao-item", { hasText: "Prefeitura de New York City" });
    t("Prefeitura criada e aparece no diretório", await item.count() === 1);
    t("diretório mostra tipo e sede", /Prefeitura/.test(await item.innerText()) && /Centro Administrativo E2E/.test(await item.innerText()),
      await item.innerText().catch(() => ""));
    t("detalhe do novo órgão abre após cadastro",
      await cartao.locator(".cartao-detalhe-orgao").getByText("PNYC").count() === 1);

    // Editar: alterar sigla e manter a sede.
    await item.locator("..").getByRole("button", { name: "Editar" }).click();
    const formEd = cartao.locator("form.formulario");
    t("Mestre consegue abrir edição", await formEd.count() === 1);
    await formEd.locator("label").filter({ hasText: "Sigla" }).locator("input").fill("NYC-PUB");
    await formEd.getByRole("button", { name: "Salvar alterações" }).click();
    await p.waitForTimeout(800);
    t("edição persistida no diretório", /NYC-PUB/.test(await item.innerText()), await item.innerText().catch(() => ""));
    const det = cartao.locator(".cartao-detalhe-orgao");
    t("sede mantida após edição", /Centro Administrativo E2E/.test(await det.innerText()), await det.innerText().catch(() => ""));
    t("primeira página do diretório mostra 50 órgãos", await cartao.locator(".lista-orgaos > li").count() === 50);
    await cartao.getByRole("button", { name: "Carregar mais órgãos" }).click();
    await cartao.locator(".lista-orgaos > li").nth(55).waitFor({ state: "visible", timeout: 5000 });
    const nomesExibidos = await cartao.locator(".orgao-item").allInnerTexts();
    t("UI anexa a página seguinte e exibe os 56 órgãos", nomesExibidos.length === 56);
    t("UI não duplica órgãos entre páginas", new Set(nomesExibidos).size === 56);
    t("botão de continuação some no fim do cursor", await cartao.getByRole("button", { name: "Carregar mais órgãos" }).count() === 0);
    t("zero pageerror Mestre", erros.length === 0, erros.join(" | "));
    await ctx.close();
  }

  // JOGADOR — leitura, sem affordances de escrita; backend também nega POST.
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: J1.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    await abrirAbaOrgaos(p);
    const cartao = p.locator("section.cartao", { has: p.locator("h2", { hasText: "Órgãos públicos" }) });
    t("jogador vê Prefeitura", await cartao.getByText("Prefeitura de New York City").count() >= 1);
    t("jogador não vê botão de criação", await cartao.getByRole("button", { name: "Novo órgão público" }).count() === 0);
    t("jogador não vê botão de edição", await cartao.getByRole("button", { name: "Editar" }).count() === 0);
    t("zero pageerror jogador", erros.length === 0, erros.join(" | "));
    const negado = await req(BASE, "POST", `/campaigns/${CID}/orgaos`, {
      cookie: J1, body: { nome: "Órgão indevido", tipo: "outro", territoryId: sede },
    });
    t("servidor continua negando escrita de jogador", negado.status === 403, String(negado.status));
    await ctx.close();
  }

  // Tentativa de usar sede de outra campanha: 404 uniforme.
  {
    const outra = (await req(BASE, "POST", "/campaigns", { cookie: M, body: { name: "Campanha Isolamento Orgaos" } })).json?.campanha?.id;
    const negado = await req(BASE, "POST", `/campaigns/${outra}/orgaos`, {
      cookie: M, body: { nome: "Prefeitura Cruzada", tipo: "prefeitura", territoryId: sede },
    });
    t("servidor rejeita territoryId de outra campanha", negado.status === 404, `${negado.status} ${JSON.stringify(negado.json)}`);
  }
} finally {
  await browser.close();
  await encerrarServidor(proc);
}
console.log(`\\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
