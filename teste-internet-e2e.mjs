// Internet + comércio 1.1.0 — E2E browser dedicado (gate de aceite #327).
// Três contextos Playwright reais sobre o stack completo (backend #328/#329
// + UI #327): prova as jornadas que a suíte API não cobre — entrada/gate,
// vitrine, gestão mestre/gestor, oferta inativa→ativação, compra LOJA-A,
// venda LOJA-B, recibos/histórico, módulo físico e navegação mobile.
// Requer o backend de comércio (rotas /comercio/*) — executar contra a
// stack integrada; em main sem o backend a suíte não se aplica.
import crypto from "node:crypto";
import { chromium } from "playwright";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, comDb, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("internet-e2e");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const ARQ = join(DIR, "arquivos", "campanhas");
const BKS = join(DIR, "backups");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;

let browser, proc;
const errosConsole = [];
function vigiar(page, tag) {
  page.on("pageerror", (e) => errosConsole.push(`${tag}:pageerror:${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const txt = m.text();
    if (/401|Failed to load resource/.test(txt)) return;
    errosConsole.push(`${tag}:console:${txt.slice(0, 160)}`);
  });
}
async function login(page, user, senha) {
  await page.goto(BASE);
  await page.getByLabel("Usuário").fill(user);
  await page.getByLabel("Senha").fill(senha);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.getByText("Servidor online").waitFor({ timeout: 15000 });
}
async function irPersonagens(page) {
  await page.getByRole("button", { name: "Campanhas" }).click();
  await page.getByText("Campanha Teste", { exact: true }).first().click();
  await page.locator(".abas button", { hasText: "Personagens" }).first().click();
}
async function abrirPersonagem(page, nome) {
  const linha = page.locator("tr.clicavel", { hasText: nome });
  await linha.first().waitFor({ timeout: 15000 });
  await linha.first().click();
  await page.getByRole("button", { name: "Voltar" }).first().waitFor({ timeout: 15000 });
}
async function abrirModulo(page, nome) {
  await page.getByRole("group", { name: "Módulos do personagem" })
    .getByRole("button", { name: nome, exact: true }).click();
}
async function abaInternet(page, nome) {
  await page.locator("section[aria-label='Internet'] .abas button", { hasText: nome }).click();
}

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", () => {});
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jogador_um", jogador2: "jogador_dois" } });
  const mestre = c.cookieMestre, campId = c.campId;
  const j1 = c.jogadores.jogador1, j2 = c.jogadores.jogador2;

  // ---- Fixture do gate (mesmo padrão de teste-comercio-lojas.mjs) ----
  {
    const db = abrirDb(BANCO);
    const rs = db.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
    // Simula uma campanha existente cuja lista ainda contém o default
    // histórico: a migração lógica em memória deve acrescentar os
    // smartphones do Acervo sem exigir alteração manual nem migration.
    const configRow = db.prepare("select config from rule_sets where id=?").get(rs.id);
    const configLegada = JSON.parse(configRow.config);
    configLegada.internet = {
      ...(configLegada.internet ?? {}),
      dispositivoChaves: [
        "notebook", "notebook_campo", "celular_descartavel", "celular_reforcado",
      ],
    };
    db.prepare("update rule_sets set config=? where id=?").run(JSON.stringify(configLegada), rs.id);
    const agora = Date.now();
    const ins = db.prepare("insert or ignore into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?, '{}',?,?)");
    for (const [kind, key, name] of [
      ["pericia", "computador", "Computador"],
      ["conhecimento", "tecnologia", "Tecnologia"],
      ["item", "notebook", "Notebook"],
      ["item", "celular_descartavel", "Celular descartável"],
      ["item", "telefone_rugged", "Celular reforçado"],
      ["item", "smartphone_basico_de_uso_diario", "Smartphone básico"],
    ]) ins.run(crypto.randomUUID(), rs.id, kind, key, name, null, null, agora, agora);
    const ver = db.prepare("select id, structure from sheet_versions order by created_at desc limit 1").get();
    const est = JSON.parse(ver.structure);
    est.secoes[0].campos.push(
      { id: "comp", label: "Computador", tipo: "inteiro", regra: { kind: "pericia", key: "computador" } },
      { id: "tec", label: "Tecnologia", tipo: "inteiro", regra: { kind: "conhecimento", key: "tecnologia" } },
    );
    db.prepare("update sheet_versions set structure=? where id=?").run(JSON.stringify(est), ver.id);
    db.close();
  }

  // Personagens: j1 elegível (perícia+smartphone canônico+item vendável);
  // mestre elegível para a gestão master; j2 com os motivos de negação
  // isolados para provar a mensagem da UI.
  const charOk = c.novoPersonagem(j1.membershipId, "Conectado E2E", { comp: 1 });
  const charMestre = c.novoPersonagem(c.membMestre, "Mestre Conectado", { comp: 1 });
  // Este personagem possui somente um celular: não pode acessar a Internet,
  // mas deve conseguir usar o serviço de emergência 911 por telefone.
  const charSemPericia = c.novoPersonagem(j2.membershipId, "Sem Pericia E2E", { for: 5 });
  const charSemDevice = c.novoPersonagem(j2.membershipId, "Sem Device E2E", { comp: 2 });
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    const insItem = db.prepare("insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)");
    insItem.run(crypto.randomUUID(), charMestre, "Notebook", 1, null, "equipamento", "mochila", "novo", 1.5,
      JSON.stringify({ regra: { kind: "item", key: "notebook" } }), agora, agora);
    // Celulares canônicos do Acervo atual. O smartphone básico deve
    // habilitar o gate de Internet; o celular rugged libera 911 mesmo
    // sem Computador/Tecnologia.
    insItem.run(crypto.randomUUID(), charOk, "Smartphone básico de uso diário", 1, null, "equipamento", "bolso", "novo", 0.2,
      JSON.stringify({ regra: { kind: "item", key: "smartphone_basico_de_uso_diario" } }), agora, agora);
    insItem.run(crypto.randomUUID(), charSemPericia, "Celular reforçado", 1, null, "equipamento", "bolso", "novo", 0.35,
      JSON.stringify({ regra: { kind: "item", key: "telefone_rugged" } }), agora, agora);
    // Item vendável LOJA-B: aquisicao.unitCents é o preço autoritativo.
    insItem.run(crypto.randomUUID(), charOk, "Espada de Treino", 2, null, "arma", "mochila", "usado", 1.2,
      JSON.stringify({ aquisicao: { unitCents: 800, qtdOriginal: 2, origem: "fixture" } }), agora, agora);
    db.close();
  }

  // ---- Fixtures da auditoria UI (gaps restantes) ----
  // Dispositivo FANTASMA: nome "Notebook" mas data sem regra/templateId
  // canônico do Acervo — não pode contar como posse (só nome/ID fantasma).
  const charFalsoDevice = c.novoPersonagem(j2.membershipId, "Device Falso E2E", { comp: 1 });
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), charFalsoDevice, "Notebook", 1, null, "equipamento", "mochila", "novo", 1.5,
        JSON.stringify({ aquisicao: { origem: "fixture" } }), agora, agora);
    // Usuário SEM membership na campanha — não pode alcançar vitrine/ações.
    const hash = db.prepare("select password_hash from users where username='jogador_um'").get().password_hash;
    db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
      .run(crypto.randomUUID(), "sem_campanha", "Sem Campanha", hash, agora, agora);
    db.close();
  }

  // ---- Fixture comercial via API (o que a UI não cria sozinha) ----
  const lojaApi = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "Loja E2E", category: "mercadoria", location: "Centro" },
  });
  const shopId = lojaApi.json?.id;
  t("loja fixture criada via API", lojaApi.status === 201 && !!shopId, JSON.stringify(lojaApi.json).slice(0, 200));

  const gestor = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/gestores`, {
    cookie: mestre, body: { membershipId: j1.membershipId, role: "gestor" },
  });
  t("j1 vinculado gestor via API", gestor.status === 201, String(gestor.status));

  const caixa = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/contas`, {
    cookie: j1.cookie, body: { type: "especie", name: "Caixa da Loja", balanceReais: 500, papel: "caixa" },
  });
  t("caixa da loja criado", caixa.status === 201 && !!caixa.json?.id, JSON.stringify(caixa.json).slice(0, 200));

  const ofertaAtiva = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
    cookie: j1.cookie, body: { name: "Poção de Cura", priceCents: 1500, stockQty: 5, description: "Cura 1d6" },
  });
  const offerAtivaId = ofertaAtiva.json?.id;
  t("oferta ativa criada", ofertaAtiva.status === 201 && !!offerAtivaId, JSON.stringify(ofertaAtiva.json).slice(0, 200));

  const ofertaInativa = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
    cookie: j1.cookie, body: { name: "Relíquia Antiga", priceCents: 900, stockQty: 1 },
  });
  const offerInativaId = ofertaInativa.json?.id;
  const desativar = await req(BASE, "PATCH", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas/${offerInativaId}`, {
    cookie: j1.cookie, body: { isActive: false },
  });
  t("oferta inativa fixture pronta", ofertaInativa.status === 201 && desativar.status === 200, JSON.stringify(desativar.json).slice(0, 160));

  const contaJ1 = await req(BASE, "POST", `/characters/${charOk}/financeiro/contas`, {
    cookie: j1.cookie, body: { type: "especie", name: "Bolso", balanceReais: 200 },
  });
  const contaJ1Id = contaJ1.json?.id;
  t("conta do comprador criada", !!contaJ1Id, JSON.stringify(contaJ1.json).slice(0, 160));

  // Fixture realista do subsistema C-V2 já integrado em #411:
  // lugar atual do personagem, operadora e NPC socorrista. O 911 consome
  // esse serviço; não existe fila paralela de emergência.
  const lugar911 = await req(BASE, "POST", `/campaigns/${campId}/lugares`, {
    cookie: mestre, body: { nome: "Pronto Atendimento E2E", tipo: "hospital", posX: 0.45, posY: 0.55 },
  });
  const lugar911Id = lugar911.json?.lugar?.id ?? lugar911.json?.id;
  {
    const db = abrirDb(BANCO);
    db.prepare("update characters set current_place_id=? where id in (?,?)")
      .run(lugar911Id, charOk, charSemPericia);
    db.close();
  }
  const operadora911 = await req(BASE, "POST", `/campaigns/${campId}/companies`, {
    cookie: mestre, body: { name: "Central 911 E2E", data: { app_emergencia: true } },
  });
  const operadora911Id = operadora911.json?.id;
  const contaOperadora911 = operadora911Id ? await req(BASE, "POST", `/campaigns/${campId}/companies/${operadora911Id}/contas`, {
    cookie: mestre, body: { type: "corrente", name: "Operação 911 E2E", balanceReais: 0 },
  }) : { status: 0 };
  const npc911Id = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(npc911Id, campId, c.membMestre, null, "Socorrista 911 E2E", "{}", "{}", "aprovada", 1, agora, agora);
    db.close();
  }
  const contratar911 = operadora911Id ? await req(BASE, "POST", `/campaigns/${campId}/companies/${operadora911Id}/employees`, {
    cookie: mestre, body: { characterId: npc911Id, cargo: "socorrista" },
  }) : { status: 0 };
  t("operadora e socorrista 911 configurados", !!lugar911Id && !!operadora911Id
    && contaOperadora911.status === 201 && contratar911.status === 201,
    `lugar=${lugar911.status} operadora=${operadora911.status} conta=${contaOperadora911.status} npc=${contratar911.status}`);

  // A elegibilidade telefônica é independente do gate da Internet.
  const telefoneSemPericia = await req(BASE, "GET", `/campaigns/${campId}/emergencias/telefone?characterId=${charSemPericia}`, { cookie: j2.cookie });
  const telefoneSemDevice = await req(BASE, "GET", `/campaigns/${campId}/emergencias/telefone?characterId=${charSemDevice}`, { cookie: j2.cookie });
  t("celular canônico libera 911 sem Computador/Tecnologia",
    telefoneSemPericia.status === 200 && telefoneSemPericia.json?.disponivel === true, JSON.stringify(telefoneSemPericia.json));
  t("personagem sem celular não recebe 911",
    telefoneSemDevice.status === 200 && telefoneSemDevice.json?.disponivel === false, JSON.stringify(telefoneSemDevice.json));
  const chamadaSemCelular = await req(BASE, "POST", `/campaigns/${campId}/emergencias`, {
    cookie: j2.cookie,
    body: { tipo: "medica", characterId: charSemDevice, origem: "telefone", requestId: "911-sem-celular-e2e" },
  });
  t("servidor recusa ligação telefônica sem celular", chamadaSemCelular.status === 403
    && chamadaSemCelular.json?.erro === "celular_ausente",
    `${chamadaSemCelular.status} ${JSON.stringify(chamadaSemCelular.json)}`);
  const chamadaSemOrigem = await req(BASE, "POST", `/campaigns/${campId}/emergencias`, {
    cookie: j2.cookie,
    body: { tipo: "medica", characterId: charSemDevice, requestId: "911-sem-origem-e-sem-celular-e2e" },
  });
  t("omitir origem não contorna exigência de celular",
    chamadaSemOrigem.status === 403 && chamadaSemOrigem.json?.erro === "celular_ausente",
    `${chamadaSemOrigem.status} ${JSON.stringify(chamadaSemOrigem.json)}`);

  browser = await chromium.launch();
  const ctxM = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const ctxJ1 = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const ctxJ2 = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const ctxMovel = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pgM = await ctxM.newPage(), pgJ1 = await ctxJ1.newPage(), pgJ2 = await ctxJ2.newPage(), pgMov = await ctxMovel.newPage();
  for (const [p, tag] of [[pgM, "mestre"], [pgJ1, "j1"], [pgJ2, "j2"], [pgMov, "movel"]]) vigiar(p, tag);

  sec("Gate de entrada — negação com motivo real");
  await login(pgJ2, "jogador_dois", "senha-jogador-123");
  await irPersonagens(pgJ2);
  await abrirPersonagem(pgJ2, "Sem Pericia E2E");
  await abrirModulo(pgJ2, "Internet");
  await page_await(pgJ2, "Acesso à Internet não liberado");
  t("gate negado visível (sem perícia)", await pgJ2.getByText("Conhecimento insuficiente").count() > 0);
  // Apesar de não possuir Computador/Tecnologia e não acessar a Internet,
  // o personagem tem celular físico e usa o app 911 da própria campanha.
  const btn911 = pgJ2.getByRole("button", { name: "Abrir aplicativo 911 Emergência", exact: true });
  await btn911.waitFor({ timeout: 10000 });
  t("911 disponível no telefone sem gate de Internet", await btn911.isVisible());
  await btn911.click();
  await pgJ2.getByRole("heading", { name: "911 — Emergência", exact: true }).waitFor({ timeout: 10000 });
  await pgJ2.getByLabel("Tipo de emergência").selectOption("medica");
  await pgJ2.getByLabel("O que aconteceu? (opcional)").fill("Teste de chamada via telefone sem Internet.");
  await pgJ2.getByRole("button", { name: "Chamar 911", exact: true }).click();
  await pgJ2.getByText("Equipe despachada", { exact: true }).waitFor({ timeout: 10000 });
  t("911 abre chamado e despacha pelo serviço C-V2", await pgJ2.getByText("Equipe despachada", { exact: true }).isVisible());
  await pgJ2.getByRole("button", { name: "Cancelar chamado", exact: true }).click();
  await pgJ2.getByRole("button", { name: "Confirmar cancelamento", exact: true }).click();
  await pgJ2.getByText("Chamado cancelado.", { exact: true }).waitFor({ timeout: 10000 });
  t("911 permite cancelar chamado do próprio personagem", await pgJ2.getByText("Chamado cancelado.", { exact: true }).isVisible());
  await pgJ2.getByRole("button", { name: "Voltar aos aplicativos", exact: true }).click();

  // Voltar ao listado: escopo na seção do detalhe (h2 do personagem) —
  // a página tem outros botões "Voltar" em módulos/checkout.
  await pgJ2.locator("section.cartao", { has: pgJ2.getByRole("heading", { name: "Sem Pericia E2E" }) })
    .getByRole("button", { name: "Voltar" }).click();
  await abrirPersonagem(pgJ2, "Sem Device E2E");
  await abrirModulo(pgJ2, "Internet");
  await page_await(pgJ2, "Acesso à Internet não liberado");
  t("gate negado visível (sem dispositivo)", await pgJ2.getByText("Nenhum dispositivo compatível").count() > 0);
  // Dispositivo fantasma: item chamado "Notebook" sem referência canônica
  // (regra/templateId do Acervo) NÃO pode contar como posse.
  await pgJ2.locator("section.cartao", { has: pgJ2.getByRole("heading", { name: "Sem Device E2E" }) })
    .getByRole("button", { name: "Voltar" }).click();
  await abrirPersonagem(pgJ2, "Device Falso E2E");
  await abrirModulo(pgJ2, "Internet");
  await page_await(pgJ2, "Acesso à Internet não liberado");
  t("dispositivo fantasma (só nome) não habilita gate",
    await pgJ2.getByText("Nenhum dispositivo compatível").count() > 0);
  t("sem celular não aparece o aplicativo 911",
    await pgJ2.getByRole("button", { name: "Abrir aplicativo 911 Emergência", exact: true }).count() === 0);

  sec("Gestão mestre — criação de loja pela UI");
  await login(pgM, "mestre_teste", "senha-forte-123");
  await irPersonagens(pgM);
  await abrirPersonagem(pgM, "Mestre Conectado");
  await abrirModulo(pgM, "Internet");
  await page_await(pgM, "Loja E2E");
  t("mestre elegível vê Administração do comércio", await pgM.getByText("Administração do comércio").count() > 0);
  t("mestre vê Gerenciar loja na loja existente", await pgM.getByRole("button", { name: "Gerenciar loja" }).count() > 0);
  // Cria uma segunda loja inteiramente pela UI (prova do formulário mestre).
  await pgM.getByRole("button", { name: "Criar loja" }).click();
  await pgM.getByLabel("Nome da loja").fill("Loja do Zé");
  await pgM.getByLabel("Localização").fill("Bairro Norte");
  await pgM.getByRole("button", { name: "Criar loja" }).last().click();
  await page_await(pgM, "Loja do Zé");
  t("loja criada pela UI aparece na lista", await pgM.getByText("Loja do Zé").count() > 0);

  sec("Gestor — vitrine sem oferta inativa + gestão com revenda pendente");
  await login(pgJ1, "jogador_um", "senha-jogador-123");
  await irPersonagens(pgJ1);
  await abrirPersonagem(pgJ1, "Conectado E2E");
  // Aguarda terminar o carregamento dos outros painéis da ficha antes de
  // medir somente as requisições disparadas pela abertura da Internet.
  await pgJ1.waitForLoadState("networkidle");
  const chamadasComercioInternet = [];
  pgJ1.on("request", (request) => {
    const url = request.url();
    if (url.includes(`/characters/${charOk}/comercio/`)
      || url.includes(`/characters/${charOk}/financeiro`)
      || url.includes(`/characters/${charOk}/inventario`)
      || url.includes(`/characters/${charOk}/equipamentos`)
      || url.includes(`/campaigns/${campId}/comercio/lojas`)) {
      chamadasComercioInternet.push(url);
    }
  });
  await abrirModulo(pgJ1, "Internet");
  await page_await(pgJ1, "Loja E2E");
  const chamadasNaEntrada = [...chamadasComercioInternet];
  chamadasComercioInternet.length = 0;
  await pgJ1.waitForTimeout(500);
  const chamadasAposEstabilizar = [...chamadasComercioInternet];
  t("aba inicial da Internet carrega lojas sem consultar pedidos/financeiro/inventário/equipamentos",
    chamadasNaEntrada.some((url) => url.includes("/comercio/lojas"))
      && !chamadasAposEstabilizar.some((url) => /comercio\/pedidos|financeiro|inventario|equipamentos/.test(url)),
    JSON.stringify({ chamadasNaEntrada, chamadasAposEstabilizar }));
  sec("Cadastro de conta e ativação de perfil público pela UI");
  // Conta/Explorar/Perfis/Lojas são sub-abas do painel "Rede" da
  // Internet do comércio — sem abrir "Rede" o tablist interno
  // (InternetDiegetica) não é renderizado (CI 144647440653).
  await abaInternet(pgJ1, "Rede");
  await pgJ1.getByRole("tab", { name: "Conta", exact: true }).waitFor({ timeout: 15000 });
  await pgJ1.getByRole("tab", { name: "Conta", exact: true }).click();
  await pgJ1.getByLabel("@Usuário do personagem").fill("conectado.e2e");
  await pgJ1.getByLabel("Nome exibido (opcional)").fill("Conectado E2E");
  await pgJ1.getByRole("button", { name: "Criar conta na Internet" }).click();
  await pgJ1.getByText("@conectado.e2e", { exact: true }).waitFor({ timeout: 10000 });
  t("personagem elegível cria conta pela UI", await pgJ1.getByText("@conectado.e2e", { exact: true }).isVisible());
  // Regressão #564: autoria NPC só é pública enquanto a exposição da ficha
  // estiver ativa. O Mestre também possui uma conta Internet válida aqui;
  // isso garante que a exceção derive do papel da campanha, não de viaMestre.
  const contaMestreInternet = await req(BASE, "POST", `/campaigns/${campId}/internet/account`, {
    cookie: mestre,
    body: { characterId: charMestre, handle: "mestre.conectado.e2e", displayName: "Mestre Conectado E2E" },
  });
  t("mestre cria conta Internet válida para testar leitura com conta e papel Mestre",
    contaMestreInternet.status === 201 && !!contaMestreInternet.json?.conta?.id,
    `${contaMestreInternet.status} ${JSON.stringify(contaMestreInternet.json)}`);

  const npcOcultoInternetId = crypto.randomUUID();
  const npcOcultoInternet2Id = crypto.randomUUID();
  const npcVisivelInternetId = crypto.randomUUID();
  const publicacaoOcultaNpcId = crypto.randomUUID();
  const publicacaoOcultaNpc2Id = crypto.randomUUID();
  const publicacaoVisivelNpcId = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    const inserirNpc = db.prepare(
      "insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)",
    );
    inserirNpc.run(npcOcultoInternetId, campId, c.membMestre, null, "NPC Oculto E2E",
      JSON.stringify({ __npcVisivel: { visivel: false } }), "{}", "aprovada", 1, agora, agora);
    inserirNpc.run(npcOcultoInternet2Id, campId, c.membMestre, null, "NPC Oculto 2 E2E",
      JSON.stringify({ __npcVisivel: { visivel: false } }), "{}", "aprovada", 1, agora, agora);
    inserirNpc.run(npcVisivelInternetId, campId, c.membMestre, null, "NPC Público E2E",
      JSON.stringify({ __npcVisivel: { visivel: true } }), "{}", "aprovada", 1, agora, agora);
    const inserirPublicacao = db.prepare(
      "insert into internet_publicacoes (id,campaign_id,tipo,titulo,corpo,formato,status,visibilidade,autor_modo,origem,natureza,personagem_id,publicado_em,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    );
    inserirPublicacao.run(publicacaoOcultaNpcId, campId, "post_perfil", "Post NPC Oculto", "Conteúdo privado de teste.",
      "markdown-subset", "publicado", "campanha", "identificado", "npc", "opiniao", npcOcultoInternetId, agora + 2, agora, agora);
    inserirPublicacao.run(publicacaoOcultaNpc2Id, campId, "post_perfil", "Post NPC Oculto 2", "Conteúdo privado de teste.",
      "markdown-subset", "publicado", "campanha", "identificado", "npc", "opiniao", npcOcultoInternet2Id, agora + 1, agora, agora);
    inserirPublicacao.run(publicacaoVisivelNpcId, campId, "post_perfil", "Post NPC Público", "Conteúdo público de teste.",
      "markdown-subset", "publicado", "campanha", "identificado", "npc", "opiniao", npcVisivelInternetId, agora, agora, agora);
    db.close();
  }
  const filtroNpc = "?tipo=post_perfil&origem=npc&limit=1";
  const filtroNpcMestre = "?tipo=post_perfil&origem=npc&limit=20";
  const feedJogadorNpc = await req(BASE, "GET", `/campaigns/${campId}/internet/publicacoes${filtroNpc}`, { cookie: j1.cookie });
  const postsJogadorNpc = feedJogadorNpc.json?.publicacoes ?? [];
  t("feed do jogador omite publicação de NPC oculto e mantém a pública",
    feedJogadorNpc.status === 200
      && postsJogadorNpc.some((p) => p.id === publicacaoVisivelNpcId)
      && !postsJogadorNpc.some((p) => p.id === publicacaoOcultaNpcId),
    JSON.stringify(postsJogadorNpc.map((p) => ({ id: p.id, autor: p.autor }))));
  const detalheOcultoJogador = await req(BASE, "GET",
    `/campaigns/${campId}/internet/publicacoes/${publicacaoOcultaNpcId}`, { cookie: j1.cookie });
  t("detalhe de publicação histórica de NPC oculto responde 404 ao jogador",
    detalheOcultoJogador.status === 404, `${detalheOcultoJogador.status} ${JSON.stringify(detalheOcultoJogador.json)}`);
  const detalheVisivelJogador = await req(BASE, "GET",
    `/campaigns/${campId}/internet/publicacoes/${publicacaoVisivelNpcId}`, { cookie: j1.cookie });
  t("detalhe público mostra apenas o nome diegético do NPC",
    detalheVisivelJogador.status === 200
      && detalheVisivelJogador.json?.publicacao?.autor?.modo === "npc"
      && detalheVisivelJogador.json?.publicacao?.autor?.nome === "NPC Público E2E"
      && !("personagemId" in (detalheVisivelJogador.json?.publicacao ?? {})),
    JSON.stringify(detalheVisivelJogador.json?.publicacao?.autor));

  // A conta do Mestre foi autorizada pelo mesmo gate cumulativo do jogador.
  // Mesmo assim, a leitura privilegiada da campanha preserva o post oculto.
  const feedMestreNpc = await req(BASE, "GET", `/campaigns/${campId}/internet/publicacoes${filtroNpcMestre}`, { cookie: mestre });
  const postsMestreNpc = feedMestreNpc.json?.publicacoes ?? [];
  t("Mestre com conta Internet válida continua vendo NPC oculto na leitura privilegiada",
    feedMestreNpc.status === 200
      && postsMestreNpc.some((p) => p.id === publicacaoOcultaNpcId)
      && postsMestreNpc.some((p) => p.id === publicacaoOcultaNpc2Id)
      && postsMestreNpc.some((p) => p.id === publicacaoVisivelNpcId),
    JSON.stringify(postsMestreNpc.map((p) => ({ id: p.id, autor: p.autor }))));
  const detalheOcultoMestre = await req(BASE, "GET",
    `/campaigns/${campId}/internet/publicacoes/${publicacaoOcultaNpcId}`, { cookie: mestre });
  t("Mestre mantém acesso ao detalhe da publicação de NPC oculto",
    detalheOcultoMestre.status === 200
      && detalheOcultoMestre.json?.publicacao?.autor?.nome === "NPC Oculto E2E",
    `${detalheOcultoMestre.status} ${JSON.stringify(detalheOcultoMestre.json?.publicacao?.autor)}`);

  await pgJ1.getByRole("button", { name: "Criar perfil público", exact: true }).click();
  await pgJ1.getByRole("tab", { name: "Perfis", exact: true }).waitFor({ timeout: 10000 });
  t("atalho da Conta abre diretamente a seção Perfis",
    await pgJ1.getByRole("tab", { name: "Perfis", exact: true }).getAttribute("aria-selected") === "true");
  await pgJ1.getByRole("button", { name: "Ativar perfil público", exact: true }).click();
  t("UI informa irreversibilidade antes de ativar perfil", await pgJ1.getByText(/permanentemente público/i).isVisible());
  await pgJ1.getByRole("button", { name: "Confirmar ativação irreversível", exact: true }).click();
  await pgJ1.getByRole("heading", { name: "Seu perfil público", exact: true }).waitFor({ timeout: 10000 });
  await pgJ1.getByLabel("Nome público").fill("Conectado E2E Público");
  await pgJ1.getByRole("button", { name: "Salvar", exact: true }).click();
  await pgJ1.getByText("Perfil atualizado.", { exact: true }).waitFor({ timeout: 10000 });
  t("perfil público ativado e editado pela UI", true);
  t("perfil ativado oferece visualização pública imediata",
    await pgJ1.getByRole("button", { name: "Ver perfil público", exact: true }).isVisible());
  await pgJ1.getByRole("tab", { name: "Lojas", exact: true }).click();
  // Fixture de isolamento: conta na "Loja do Zé" (criada pelo mestre,
  // j1 NÃO é gestor dela) — não pode vazar na gestão da Loja E2E.
  {
    const lojas = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=${charMestre}`, { cookie: mestre });
    const lista = lojas.json?.lojas ?? lojas.json ?? [];
    const ze = lista.find((l) => l.name === "Loja do Zé");
    if (ze?.id) {
      const contaZe = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${ze.id}/contas`, {
        cookie: mestre, body: { type: "especie", name: "Caixa Secreto Zé", balanceReais: 77, papel: "caixa" },
      });
      t("conta de outra loja criada via API", contaZe.status === 201, String(contaZe.status));
    } else {
      t("conta de outra loja criada via API", false, "Loja do Zé não encontrada na listagem");
    }
  }
  await page_await(pgJ1, "Loja E2E");
  t("j1 vê a loja na lista", await pgJ1.getByText("Loja E2E").count() > 0);
  // Não-gestor negado: j1 é gestor só da "Loja E2E". A "Loja do Zé"
  // (criada pelo mestre, sem gestor) não pode oferecer Gerenciar a j1.
  const cardLojaZe = pgJ1.locator(".cartao.cartao-campanha", { hasText: "Loja do Zé" });
  t("não-gestor não vê Gerenciar na loja alheia",
    await cardLojaZe.getByRole("button", { name: "Gerenciar loja" }).count() === 0);
  const cardLojaE2E = pgJ1.locator(".cartao.cartao-campanha", { hasText: "Loja E2E" });
  t("gestor autorizado vê Gerenciar só na própria loja",
    await cardLojaE2E.getByRole("button", { name: "Gerenciar loja" }).count() === 1
    && await pgJ1.getByRole("button", { name: "Gerenciar loja" }).count() === 1);

  // A loja recém-criada pelo mestre não tem nenhuma oferta: as categorias
  // precisam continuar visíveis e filtráveis mesmo assim.
  await cardLojaZe.getByRole("button", { name: "Ver vitrine" }).click();
  const filtroLojaVazia = pgJ1.getByRole("combobox", { name: "Filtrar produtos por categoria" });
  await filtroLojaVazia.waitFor({ timeout: 10000 });
  t("vitrine sem ofertas mantém filtro de categorias visível",
    await filtroLojaVazia.locator('option[value="Armas"]').count() === 1
    && await filtroLojaVazia.locator('option[value="Alimentos"]').count() === 1);
  await pgJ1.getByText("Nenhuma oferta ativa nesta loja.").waitFor({ timeout: 10000 });
  t("loja vazia informa que não há ofertas", await pgJ1.getByText("Nenhuma oferta ativa nesta loja.").count() === 1);
  await pgJ1.getByRole("button", { name: "Voltar às lojas" }).click();

  // vitrine do comprador: só oferta ativa (escopo no card "Loja E2E" —
  // o mestre criou "Loja do Zé" antes, logo há 2 "Ver vitrine").
  await cardLojaE2E.getByRole("button", { name: "Ver vitrine" }).click();
  await page_await(pgJ1, "Poção de Cura");
  t("vitrine mostra oferta ativa", await pgJ1.getByText("Poção de Cura").count() > 0);
  t("vitrine NÃO mostra oferta inativa", await pgJ1.getByText("Relíquia Antiga").count() === 0);

  // gestão: revenda pendente → preço + publicar.
  // O card da oferta inativa é identificado pelo selo "Revenda pendente
  // de revisão" (o nome fica em input value, não em texto visível).
  await pgJ1.getByRole("button", { name: "Voltar às lojas" }).click();
  await pgJ1.getByRole("button", { name: "Gerenciar loja" }).click();
  await page_await(pgJ1, "Gerenciar: Loja E2E");
  // Isolamento: a gestão da Loja E2E não pode exibir conta da Loja do Zé.
  t("gestão não vaza conta/caixa de outra loja",
    await pgJ1.getByText("Caixa Secreto Zé").count() === 0);
  const cartaoRevenda = pgJ1.locator(".cartao.cartao-campanha", { hasText: "Revenda pendente de revisão" }).last();
  await cartaoRevenda.waitFor({ timeout: 10000 });
  t("gestão mostra revenda pendente de revisão", true);
  await cartaoRevenda.getByLabel("Publicada").check();
  await cartaoRevenda.getByLabel(/Preço/).fill("12.50");
  await cartaoRevenda.getByRole("button", { name: "Salvar oferta" }).click();
  // Após salvar, a revenda vira "Oferta publicada" — Poção já era, então
  // o total de cards publicados passa de 1 para 2 (locator some do card
  // revenda quando o selo muda; conta absoluta é o sinal estável).
  await pgJ1.waitForFunction(
    () => [...document.querySelectorAll(".cartao.cartao-campanha")]
      .filter((el) => el.textContent?.includes("Oferta publicada")).length >= 2,
    null, { timeout: 15000 },
  );
  t("oferta ativada com novo preço na gestão", true);
  await pgJ1.getByRole("button", { name: "Voltar às lojas" }).click();

  sec("LOJA-A — compra pela UI");
  await cardLojaE2E.getByRole("button", { name: "Ver vitrine" }).click();
  await page_await(pgJ1, "Relíquia Antiga");
  t("oferta recém-ativada aparece na vitrine", await pgJ1.getByText("Relíquia Antiga").count() > 0);
  await pgJ1.locator(".cartao.cartao-campanha", { hasText: "Poção de Cura" }).getByRole("button", { name: "Comprar" }).click();
  await page_await(pgJ1, "Comprar: Poção de Cura");
  await pgJ1.getByLabel("Conta de pagamento").selectOption(contaJ1Id);
  await pgJ1.getByRole("button", { name: /Finalizar — R\$ 15,00/ }).click();
  await pgJ1.locator("[role='dialog'][aria-label='Recibo da operação']").waitFor({ timeout: 15000 });
  t("recibo de compra exibido", await pgJ1.getByText("Recibo — Compra").count() > 0);
  await pgJ1.getByRole("button", { name: "Fechar recibo" }).click();
  await abaInternet(pgJ1, "Histórico");
  const pedidoNoHistorico = pgJ1.locator("li.cartao-campanha", { hasText: "Compra" }).first();
  await pedidoNoHistorico.waitFor({ timeout: 15000 });
  t("histórico mostra o resumo da compra sem carregar seus itens antecipadamente",
    await pedidoNoHistorico.getByText("Compra", { exact: true }).count() > 0);
  t("pedidos são consultados ao abrir Histórico", chamadasComercioInternet.some((url) => url.includes("/comercio/pedidos")));
  // Os itens detalhados são buscados apenas quando o jogador abre o pedido.
  await pedidoNoHistorico.click();
  await page_await(pgJ1, "Poção de Cura");
  t("detalhe sob demanda mostra os itens do pedido", await pgJ1.getByText("Poção de Cura").count() > 0);

  sec("LOJA-B — venda pela UI (aba Vender)");
  await abaInternet(pgJ1, "Vender");
  await page_await(pgJ1, "Espada de Treino");
  t("inventário, equipamentos e financeiro só são consultados ao abrir Vender",
    chamadasComercioInternet.some((url) => url.includes("/inventario"))
      && chamadasComercioInternet.some((url) => url.includes("/equipamentos"))
      && chamadasComercioInternet.some((url) => url.includes("/financeiro")),
    JSON.stringify(chamadasComercioInternet));
  // Escopo na seção do módulo Internet (tem o tablist) — o personagem
  // renderiza outros módulos com linhas do mesmo item.
  const secaoInternet = pgJ1.locator("section.cartao", { has: pgJ1.getByRole("tab", { name: "Vender" }) });
  const linhaEspada = secaoInternet.locator("tr", { hasText: "Espada de Treino" });
  await linhaEspada.getByRole("button", { name: "Vender", exact: true }).click();
  await pgJ1.locator("section[aria-label='Venda para loja']").waitFor({ timeout: 10000 });
  t("confirmação LOJA-B com valor autoritativo", await pgJ1.getByText(/A loja oferece/).count() > 0);
  const respostaPostVenda = pgJ1.waitForResponse((resposta) => {
    const url = new URL(resposta.url());
    return resposta.request().method() === "POST"
      && url.pathname === `/api/characters/${charOk}/comercio/vender`;
  }, { timeout: 15000 });
  const respostaDetalheVenda = pgJ1.waitForResponse((resposta) => {
    const url = new URL(resposta.url());
    return resposta.request().method() === "GET"
      && url.pathname.startsWith(`/api/characters/${charOk}/comercio/pedidos/`)
      && !url.pathname.endsWith("/pedidos");
  }, { timeout: 15000 }).catch(() => null);
  await pgJ1.getByRole("button", { name: /Confirmar venda — R\$ 8,00/ }).click();
  const respostaPost = await respostaPostVenda;
  const corpoPost = await respostaPost.json().catch(() => ({}));
  t("POST LOJA-B conclui a venda e retorna o pedido",
    respostaPost.ok() && typeof corpoPost.id === "string" && corpoPost.id.length > 0,
    JSON.stringify({ status: respostaPost.status(), body: corpoPost }));
  if (!respostaPost.ok() || typeof corpoPost.id !== "string") {
    throw new Error("POST LOJA-B falhou: HTTP " + respostaPost.status() + " " + JSON.stringify(corpoPost));
  }
  const respostaVenda = await respostaDetalheVenda;
  if (!respostaVenda) {
    throw new Error("POST LOJA-B concluiu, mas a leitura pontual do recibo não foi observada.");
  }
  const corpoReciboVenda = await respostaVenda.json().catch(() => ({}));
  t("API do recibo preserva a direção de venda",
    respostaVenda.ok() && corpoReciboVenda.pedido?.direction === "venda_para_loja"
      && corpoReciboVenda.pedido?.direcao === "venda_para_loja",
    JSON.stringify({ status: respostaVenda.status(), direction: corpoReciboVenda.pedido?.direction, direcao: corpoReciboVenda.pedido?.direcao }));
  const dialogoReciboVenda = pgJ1.locator("[role='dialog'][aria-label='Recibo da operação']");
  await dialogoReciboVenda.waitFor({ timeout: 15000 });
  const tituloReciboVenda = await dialogoReciboVenda.locator("h4").first().textContent().catch(() => null);
  t("recibo de venda exibido", tituloReciboVenda?.trim() === "Recibo — Venda para loja",
    JSON.stringify({ titulo: tituloReciboVenda, dialogo: (await dialogoReciboVenda.textContent().catch(() => ""))?.slice(0, 500) }));
  await pgJ1.getByRole("button", { name: "Fechar recibo" }).click();
  await abaInternet(pgJ1, "Histórico");
  await page_await(pgJ1, "Venda p/ loja");
  t("histórico distingue venda de compra", await pgJ1.locator(".badge", { hasText: "Venda p/ loja" }).count() > 0);

  sec("Equipamento/Armazém — consulta física + atalho de venda");
  await abrirModulo(pgJ1, "Equipamento/Armazém");
  await pgJ1.locator("section[aria-label='Equipamento e Armazém'] table").waitFor({ timeout: 15000 });
  t("inventário lista smartphone básico", await pgJ1.locator("td", { hasText: "Smartphone básico de uso diário" }).count() > 0);
  const secaoArmazem = pgJ1.locator("section[aria-label='Equipamento e Armazém']");
  const linhaSmartphone = secaoArmazem.locator("tr", { hasText: "Smartphone básico de uso diário" });
  t("item sem valor tem Vender desabilitado", await linhaSmartphone.getByRole("button", { name: "Vender na Internet" }).isDisabled());
  const linhaEspadaArmazem = secaoArmazem.locator("tr", { hasText: "Espada de Treino" });
  t("item vendável tem atalho habilitado", await linhaEspadaArmazem.getByRole("button", { name: "Vender na Internet" }).isEnabled());
  await linhaEspadaArmazem.getByRole("button", { name: "Vender na Internet" }).click();
  await pgJ1.locator("section[aria-label='Venda para loja']").waitFor({ timeout: 10000 });
  t("atalho abre Internet aba Vender com item pré-selecionado",
    await pgJ1.locator("h4", { hasText: "Vender para loja: Espada de Treino" }).count() > 0);

  sec("Revogação ao vivo — UI não mantém estado elegível obsoleto");
  const ctxRev = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const pgRev = await ctxRev.newPage();
  vigiar(pgRev, "rev");
  await login(pgRev, "jogador_um", "senha-jogador-123");
  await irPersonagens(pgRev);
  await abrirPersonagem(pgRev, "Conectado E2E");
  await abrirModulo(pgRev, "Internet");
  await page_await(pgRev, "Loja E2E");
  t("vitrine visível antes da revogação",
    await pgRev.getByRole("button", { name: "Ver vitrine" }).count() > 0);
  // Remove o dispositivo canônico via API — o evento patrimonio:atualizado
  // (sala geral, emitido pelo próprio módulo Internet) deve derrubar o
  // gate AO VIVO, sem reload manual.
  const dispositivosCanonicos = comDb(BANCO, (db) =>
    db.prepare("select id, json_extract(data,'$.regra.key') as key from inventory_entries where character_id=? and json_extract(data,'$.regra.key') in ('notebook','smartphone_basico_de_uso_diario')")
      .all(charOk));
  const delDevices = [];
  for (const item of dispositivosCanonicos) {
    delDevices.push(await req(BASE, "DELETE", `/characters/${charOk}/inventario/${item.id}`, { cookie: mestre }));
  }
  t("smartphone canônico removido via API",
    dispositivosCanonicos.some((item) => item.key === "smartphone_basico_de_uso_diario")
      && delDevices.length === dispositivosCanonicos.length
      && delDevices.every((r) => r.status === 200),
    JSON.stringify(delDevices.map((r) => r.status)));
  await page_await(pgRev, "Nenhum dispositivo compatível", 25000);
  t("gate cai ao vivo após perda do dispositivo (sem reload)", true);
  // O cartão de negação não pode conter NENHUM botão de ação — a página
  // tem "Comprar…" do Acervo legado, então o escopo é o cartão negado.
  const cartaoNegado = pgRev.locator("section.cartao", { hasText: "Acesso à Internet não liberado" });
  t("nenhuma ação de compra permanece habilitada",
    await cartaoNegado.getByRole("button").count() === 0);
  // Realtime: nova oferta NÃO pode chegar à sala do personagem revogado —
  // o servidor revalida por entrega e expulsa o socket da sala Internet.
  const ofertaPos = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
    cookie: j1.cookie, body: { name: "Oferta Pos-Queda E2E", priceCents: 100, stockQty: 1 },
  });
  t("oferta pós-queda criada via API", ofertaPos.status === 201, String(ofertaPos.status));
  await pgRev.waitForTimeout(2500);
  t("UI revogada não recebe nem mostra atualização de comércio",
    await pgRev.getByText("Oferta Pos-Queda E2E").count() === 0
    && await pgRev.getByText("Nenhum dispositivo compatível").count() > 0);
  await ctxRev.close();
  // Restaura o smartphone canônico do charOk — a seção mobile espera UI elegível.
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), charOk, "Smartphone básico de uso diário", 1, null, "equipamento", "bolso", "novo", 0.2,
        JSON.stringify({ regra: { kind: "item", key: "smartphone_basico_de_uso_diario" } }), agora, agora);
    db.close();
  }

  sec("Sem membership — campanha inalcançável pela UI");
  const ctxSem = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const pgSem = await ctxSem.newPage();
  vigiar(pgSem, "sem");
  await login(pgSem, "sem_campanha", "senha-jogador-123");
  await pgSem.waitForTimeout(1500);
  t("campanha não listada para usuário sem membership",
    await pgSem.getByText("Campanha Teste", { exact: true }).count() === 0);
  await ctxSem.close();

  sec("Navegação mobile (390px)");
  await login(pgMov, "jogador_um", "senha-jogador-123");
  await irPersonagens(pgMov);
  await abrirPersonagem(pgMov, "Conectado E2E");
  const btnInternet = pgMov.getByRole("group", { name: "Módulos do personagem" }).getByRole("button", { name: "Internet", exact: true });
  await btnInternet.waitFor({ timeout: 10000 });
  t("botão Internet visível em viewport mobile", await btnInternet.isVisible());
  await btnInternet.click();
  await pgMov.locator("section[aria-label='Internet']").waitFor({ timeout: 10000 });
  t("módulo Internet renderiza em mobile", await pgMov.locator("section[aria-label='Internet']").count() > 0);
  await abaInternet(pgMov, "Aplicativos");
  await pgMov.getByRole("button", { name: "Abrir aplicativo 911 Emergência", exact: true }).waitFor({ timeout: 10000 });
  await pgMov.getByRole("button", { name: "Abrir aplicativo 911 Emergência", exact: true }).click();
  await pgMov.getByRole("heading", { name: "911 — Emergência", exact: true }).waitFor({ timeout: 10000 });
  t("app 911 utilizável em viewport mobile", await pgMov.getByRole("heading", { name: "911 — Emergência", exact: true }).isVisible());
  const semOverflowHorizontal = await pgMov.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  t("tela do 911 não cria rolagem horizontal em 390px", semOverflowHorizontal,
    `scroll=${await pgMov.evaluate(() => document.documentElement.scrollWidth)} viewport=390`);

  sec("Saúde do console");
  const errosReais = errosConsole.filter((e) => !/favicon|net::|WebSocket/.test(e));
  t("sem erros de página/console relevantes", errosReais.length === 0, errosReais.slice(0, 5).join(" | "));
} catch (e) {
  fail++;
  console.log("FALHOU exceção fatal:", e?.message ?? e);
} finally {
  console.log(`\n${pass} ok, ${fail} falhas`);
  if (browser) await browser.close().catch(() => {});
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);

// helper local para waitFor de texto (evita repetir locator)
async function page_await(page, texto, timeout = 15000) {
  await page.getByText(texto, { exact: false }).first().waitFor({ timeout });
}
