// Homologação E2E — gestão de órgãos pela interface (#411).
// Prova: Mestre cria/edita órgão, vincula sede territorial por caminho;
// não-Mestre mantém leitura, sem controles de escrita. Segurança cross-campaign
// continua sendo revalidada pelo servidor.
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario, req, abrirDb, encerrarServidor, selecionarAbaCampanha } from "./teste-base.mjs";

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


  async function abrirAbaOrgaos(p) {
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(700);
    await p.locator(".cartao-campanha", { hasText: NOME }).first().click();
    await p.waitForTimeout(900);
    await selecionarAbaCampanha(p, "Órgãos");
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

    // POL-2A — configuração policial real pela tela do órgão e ACL de Mestre.
    {
      const delegacia = await req(BASE, "POST", `/campaigns/${CID}/orgaos`, {
        cookie: M, body: { nome: "Delegacia E2E", tipo: "policia", territoryId: sede },
      });
      const organId = delegacia.json?.orgao?.id;
      const npcId = randomUUID();
      const vehicleId = randomUUID();
      const agora = Date.now();
      const banco = abrirDb(BANCO);
      try {
        banco.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
          .run(npcId, CID, c.membMestre, null, "Policial NPC E2E", "{}", "{}", "aprovada", 1, agora, agora);
        banco.prepare("insert into vehicles (id,character_id,owner_type,owner_id,campaign_id,name,kind,ownership,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
          .run(vehicleId, npcId, "personagem", npcId, CID, "Viatura E2E", "carro", "propriedade", "{}", agora, agora);
      } finally { banco.close(); }
      const nomeacao = await req(BASE, "POST", `/campaigns/${CID}/orgaos/${organId}/membros`, {
        cookie: M, body: { characterId: npcId, membershipId: null, cargo: "patrulheiro", inicio: agora },
      });
      const memberId = nomeacao.json?.membro?.id;
      t("POL-2A: órgão policial e agente NPC de teste criados",
        delegacia.status === 201 && !!organId && nomeacao.status === 201 && !!memberId,
        JSON.stringify({ delegacia: delegacia.status, nomeacao: nomeacao.status, body: nomeacao.json }));
  
      const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
      await ctx.addCookies([{ name: "mestre_rpg_session", value: M.split("=")[1], url: BASE }]);
      const p = await ctx.newPage();
      const erros = [];
      p.on("pageerror", (e) => erros.push(String(e)));
      let tentativasEscala = 0;
      let payloadEscalaInicial = null;
      let payloadEscalaConfirmada = null;
      await abrirAbaOrgaos(p);
      const item = p.locator(".orgao-item", { hasText: "Delegacia E2E" });
      await item.waitFor({ state: "visible", timeout: 5000 });
      await item.click();
      const detalhe = p.locator(".cartao-detalhe-orgao");
      const painel = detalhe.locator('section[aria-label="Configuração policial"]');
      await painel.getByRole("heading", { name: "Escalas, jurisdição e recursos policiais" }).waitFor({ timeout: 10000 });
      t("POL-2A: Mestre recebe a configuração policial no detalhe", await painel.count() === 1);
  
      const jurisdicaoForm = painel.locator("form.formulario").nth(0);
      await jurisdicaoForm.locator("select").selectOption(sede);
      await jurisdicaoForm.getByRole("button", { name: "Adicionar território" }).click();
      await painel.getByText("Centro Administrativo E2E · ativo").waitFor({ timeout: 5000 });
      t("POL-2A: Mestre cadastra jurisdição explícita", true);
      const jurisdicoesAntes = await req(BASE, "GET", `/campaigns/${CID}/orgaos/${organId}/policia`, { cookie: M });
      const jurisdicaoId = jurisdicoesAntes.json?.jurisdicoes?.find((j) => j.territoryId === sede)?.id;
      const reenvioJurisdicao = await req(BASE, "POST", `/campaigns/${CID}/orgaos/${organId}/policia/jurisdicoes`, {
        cookie: M, body: { territoryId: sede },
      });
      const jurisdicoesDepois = await req(BASE, "GET", `/campaigns/${CID}/orgaos/${organId}/policia`, { cookie: M });
      t("POL-2A: repetir jurisdição reutiliza o vínculo sem duplicar",
        reenvioJurisdicao.status === 201
          && reenvioJurisdicao.json?.id === jurisdicaoId
          && jurisdicoesDepois.json?.jurisdicoes?.filter((j) => j.territoryId === sede).length === 1);
  
      const escalaForm = painel.locator("form.formulario").nth(1);
      await escalaForm.locator("input").first().fill("Plantão E2E");
      await escalaForm.locator('select[multiple]').selectOption(memberId);
      await escalaForm.locator('label').filter({ hasText: "Início" }).locator("input").fill("22:00");
      await escalaForm.locator('label').filter({ hasText: "Fim" }).locator("input").fill("06:00");
      await p.route("**/policia/escalas", async (route) => {
        tentativasEscala += 1;
        const payload = route.request().postDataJSON();
        if (tentativasEscala === 1) {
          payloadEscalaInicial = payload;
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ erro: "falha_simulada_escala" }),
          });
          return;
        }
        payloadEscalaConfirmada = payload;
        await route.continue();
      });
      await escalaForm.getByRole("button", { name: "Criar plantão" }).click();
      await painel.getByRole("alert").filter({ hasText: "falha_simulada_escala" }).waitFor({ timeout: 5000 });
      t("POL-2A: primeira falha preserva a tentativa de escala", !!payloadEscalaInicial?.requestId);
      await escalaForm.getByRole("button", { name: "Criar plantão" }).click();
      await painel.getByText(/Plantão E2E.*Policial NPC E2E/).waitFor({ timeout: 5000 });
      await p.unroute("**/policia/escalas");
      t("POL-2A: retry da mesma escala reutiliza requestId",
        !!payloadEscalaConfirmada?.requestId && payloadEscalaConfirmada.requestId === payloadEscalaInicial?.requestId);
      t("POL-2A: Mestre cadastra plantão noturno e designa NPC", true);

      const configEscalaCriada = await req(BASE, "GET", `/campaigns/${CID}/orgaos/${organId}/policia`, { cookie: M });
      const escalaCriada = configEscalaCriada.json?.escalas?.find((x) => x.nome === "Plantão E2E");
      const endpointEscala = `/campaigns/${CID}/orgaos/${organId}/policia/escalas`;
      const repeticaoEscala = await req(BASE, "POST", endpointEscala, { cookie: M, body: payloadEscalaConfirmada });
      const payloadDivergente = { ...payloadEscalaConfirmada, nome: "Plantão E2E divergente" };
      const chaveReutilizada = await req(BASE, "POST", endpointEscala, { cookie: M, body: payloadDivergente });
      const configEscalaRepetida = await req(BASE, "GET", `/campaigns/${CID}/orgaos/${organId}/policia`, { cookie: M });
      const bancoEscala = abrirDb(BANCO);
      let escalasPersistidas = 0;
      let auditoriasEscala = 0;
      try {
        escalasPersistidas = bancoEscala.prepare(
          "select count(*) as total from public_organ_shifts where campaign_id = ? and organ_id = ? and request_id = ?",
        ).get(CID, organId, payloadEscalaConfirmada.requestId).total;
        auditoriasEscala = bancoEscala.prepare(
          "select count(*) as total from audit_logs where campaign_id = ? and action = ?",
        ).get(CID, "policia.escala_criar").total;
      } finally { bancoEscala.close(); }
      t("POL-2A: retry HTTP retorna a mesma escala sem nova auditoria",
        repeticaoEscala.status === 200 && repeticaoEscala.json?.id === escalaCriada?.id
          && configEscalaRepetida.json?.escalas?.filter((x) => x.nome === "Plantão E2E").length === 1
          && escalasPersistidas === 1 && auditoriasEscala === 1);
      t("POL-2A: chave igual com payload diferente é rejeitada",
        chaveReutilizada.status === 409 && configEscalaRepetida.json?.escalas?.length === configEscalaCriada.json?.escalas?.length);
      const listaPlantoes = painel.locator(".lista-eventos").filter({ hasText: "Plantões cadastrados" });
      await listaPlantoes.getByRole("button", { name: "Pausar" }).click();
      await listaPlantoes.getByText(/Plantão E2E.*pausado/).waitFor({ timeout: 5000 });
      t("POL-2A: Mestre pausa plantão sem apagar a escala", true);
      await listaPlantoes.getByRole("button", { name: "Ativar" }).click();
      await listaPlantoes.getByText(/Plantão E2E.*ativo/).waitFor({ timeout: 5000 });
      t("POL-2A: Mestre reativa plantão pausado", true);
  
      const regraForm = painel.locator("form.formulario").nth(2);
      await regraForm.locator('label').filter({ hasText: "Missão" }).locator("input").fill("patrulha_local");
      await regraForm.getByRole("button", { name: "Salvar regra" }).click();
      await painel.getByText(/assalto \/ patrulha_local/).waitFor({ timeout: 5000 });
      const regraConfig = await req(BASE, "GET", `/campaigns/${CID}/orgaos/${organId}/policia`, { cookie: M });
      const regraPolicialId = regraConfig.json?.regras?.find((r) =>
        r.occurrenceType === "assalto" && r.mission === "patrulha_local")?.id;
      t("POL-2A: regra operacional retorna identificador persistente", !!regraPolicialId);
      await painel.getByRole("button", { name: "Desativar regra" }).click();
      await painel.getByText(/assalto \/ patrulha_local.*· desativado$/).waitFor({ timeout: 5000 });
      t("POL-2A: Mestre desativa regra sem apagar histórico", true);
      await painel.getByRole("button", { name: "Reativar regra" }).click();
      await painel.getByText(/assalto \/ patrulha_local.*· ativo$/).waitFor({ timeout: 5000 });
      t("POL-2A: Mestre reativa regra desativada", true);
  
      const recursoForm = painel.locator("form.formulario").nth(3);
      const tipoRecursoSelect = recursoForm.locator("select").first();
      await tipoRecursoSelect.selectOption("equipamento");
      t("POL-2A: equipamento exige agente titular na UI",
        await recursoForm.locator("select").nth(1).getAttribute("required") !== null);
      await tipoRecursoSelect.selectOption("inventario");
      t("POL-2A: inventário exige agente titular na UI",
        await recursoForm.locator("select").nth(1).getAttribute("required") !== null);
      await tipoRecursoSelect.selectOption("veiculo");
      t("POL-2A: viatura pode ficar cadastrada sem agente designado",
        await recursoForm.locator("select").nth(1).getAttribute("required") === null);
      await recursoForm.locator('label').filter({ hasText: "ID do ativo" }).locator("input").fill(vehicleId);
      await recursoForm.locator("select").nth(1).selectOption(memberId);
      await recursoForm.getByRole("button", { name: "Associar recurso" }).click();
      await painel.getByText(new RegExp("veiculo · " + vehicleId)).waitFor({ timeout: 5000 });
      t("POL-2A: Mestre associa viatura existente e responsável real", true);
      const statusViatura = painel.getByLabel("Disponibilidade do recurso " + vehicleId);
      await statusViatura.selectOption("indisponivel");
      await painel.getByText(new RegExp("veiculo · " + vehicleId + " · indisponivel")).waitFor({ timeout: 5000 });
      const configViaturaIndisponivel = await req(BASE, "GET", `/campaigns/${CID}/orgaos/${organId}/policia`, { cookie: M });
      t("POL-2A: viatura indisponível permanece registrada com status persistido",
        configViaturaIndisponivel.json?.recursos?.find((r) => r.resourceId === vehicleId)?.status === "indisponivel");
      await statusViatura.selectOption("disponivel");
      await painel.getByText(new RegExp("veiculo · " + vehicleId + " · disponivel")).waitFor({ timeout: 5000 });
  
      const afastamentoForm = painel.locator("form.formulario").nth(4);
      await afastamentoForm.locator("select").first().selectOption(memberId);
      await afastamentoForm.locator('label').filter({ hasText: "Duração (horas do mundo)" }).locator("input").fill("8");
      const motivoInput = afastamentoForm.locator('label').filter({ hasText: "Motivo (opcional)" }).locator("input");
      await motivoInput.fill("Motivo deve sobreviver a uma falha de gravação");
      await p.route("**/policia/afastamentos", async (route) => {
        await route.fulfill({
          status: 422,
          contentType: "application/json",
          body: JSON.stringify({ erro: "falha_simulada_motivo" }),
        });
      });
      await afastamentoForm.getByRole("button", { name: "Registrar exceção" }).click();
      await painel.getByRole("alert").filter({ hasText: "falha_simulada_motivo" }).waitFor({ timeout: 5000 });
      t("POL-2A: formulário preserva o motivo quando a API falha",
        await motivoInput.inputValue() === "Motivo deve sobreviver a uma falha de gravação");
      await p.unroute("**/policia/afastamentos");
      await afastamentoForm.getByRole("button", { name: "Registrar exceção" }).click();
      await painel.getByText(/afastamento ·/).waitFor({ timeout: 5000 });
      t("POL-2A: Mestre agenda afastamento pelo relógio do mundo", true);
      t("POL-2A: motivo só é limpo após gravação confirmada", await motivoInput.inputValue() === "");
      await painel.getByRole("button", { name: "Cancelar", exact: true }).last().click();
      await painel.getByText("Nenhuma exceção ativa.").waitFor({ timeout: 5000 });
      t("POL-2A: Mestre cancela afastamento sem apagar histórico", true);
  
      t("POL-2A: sem erros de página na configuração policial", erros.length === 0, erros.join(" | "));
      await ctx.close();
  
      const leituraNegada = await req(BASE, "GET", `/campaigns/${CID}/orgaos/${organId}/policia`, { cookie: J1 });
      t("POL-2A: jogador não acessa configuração interna policial", leituraNegada.status === 403, String(leituraNegada.status));
      const regraNegada = await req(BASE, "PATCH",
        `/campaigns/${CID}/orgaos/${organId}/policia/regras/${regraPolicialId}`,
        { cookie: J1, body: { status: "desativado" } });
      t("POL-2A: jogador não altera status de regra policial", regraNegada.status === 403, String(regraNegada.status));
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
