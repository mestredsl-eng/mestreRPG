// Homologação E2E do Uber da campanha.
// Cria a plataforma pela UI do Mestre, solicita como passageiro,
// aceita como motorista-jogador, percorre os estados e verifica o ledger.
import { chromium } from "playwright";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, comDb, req, encerrarServidor, limparDir,
  selecionarAbaCampanha,
} from "./teste-base.mjs";

const DIR = dirTeste("corridas-ui");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const ARQ = join(DIR, "arquivos", "campanhas");
const BKS = join(DIR, "backups");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const CAMPANHA = "Campanha Uber UI";
let proc, browser, pass = 0, fail = 0;
const t = (nome, ok, detalhe = "") => {
  if (ok) { pass++; console.log("  ok", nome); }
  else { fail++; console.log("  FALHOU", nome, detalhe); }
};

async function login(page, username, password) {
  await page.goto(BASE);
  await page.getByLabel("Usuário").fill(username);
  await page.getByLabel("Senha").fill(password);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.getByText("Servidor online").waitFor({ timeout: 15000 });
}


async function selecionarOpcaoDisponivel(page, rotulo, valor, termoBusca) {
  const seletor = page.getByLabel(rotulo);
  await seletor.waitFor({ state: "visible", timeout: 15000 });
  if (termoBusca) {
    await page.getByLabel("Buscar local").fill(termoBusca);
    await page.getByRole("button", { name: "Buscar locais", exact: true }).click();
    await seletor.locator(`option[value="${valor}"]`).waitFor({ state: "attached", timeout: 15000 });
    await seletor.selectOption(valor);
    return;
  }
  const botaoMais = page.getByRole("button", { name: "Carregar mais personagens", exact: true });

  for (let pagina = 0; pagina < 200; pagina++) {
    const opcao = seletor.locator(`option[value="${valor}"]`);
    if (await opcao.count()) {
      await seletor.selectOption(valor);
      return;
    }
    await botaoMais.waitFor({ state: "visible", timeout: 20000 });
    const opcoesAntes = await seletor.locator("option").count();
    await botaoMais.click();
    await page.waitForFunction(({ rotulo, quantidadeAntes, valor }) => {
      const label = [...document.querySelectorAll("label")]
        .find((el) => el.textContent?.trim().startsWith(rotulo));
      const select = label?.querySelector("select");
      return !!select && (
        [...select.options].some((option) => option.value === valor)
        || select.options.length > quantidadeAntes
      );
    }, { rotulo, quantidadeAntes: opcoesAntes, valor }, { timeout: 20000 });
  }
  throw new Error(`Opção ${valor} não encontrada após paginar ${rotulo}.`);
}

async function abrirUber(page, nomePersonagem) {
  await page.getByRole("button", { name: "Campanhas" }).click();
  await page.getByText(CAMPANHA, { exact: true }).first().click();
  t("Uber não aparece no menu geral da campanha", await page.locator(".topo-nav-categorias button", { hasText: "Uber" }).count() === 0);
  await selecionarAbaCampanha(page, "Personagens");
  const linha = page.locator("tr.clicavel", { hasText: nomePersonagem }).first();
  await linha.waitFor({ timeout: 15000 });
  await linha.click();
  await page.getByRole("group", { name: "Módulos do personagem" })
    .getByRole("button", { name: "Internet", exact: true }).click();
  const internet = page.locator("section[aria-label='Internet']");
  await internet.getByRole("tab", { name: "Aplicativos", exact: true }).click();
  await page.getByRole("button", { name: "Abrir aplicativo Uber", exact: true }).click();
  await page.getByRole("heading", { name: "Uber da campanha", exact: true }).waitFor({ timeout: 15000 });
  t("Uber é aberto pelo celular do personagem", await page.getByRole("heading", { name: "Uber da campanha", exact: true }).isVisible());
}

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", () => {});
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, {
    campanha: CAMPANHA,
    jogadores: { passageiro: "passageiro_ui", motorista: "motorista_ui" },
  });
  const { campId, cookieMestre, jogadores } = c;
  await ativarMundoVivo(BASE, cookieMestre, campId);

  // Gate da Internet diegética: Computador + celular físico canônico.
  // O Uber só é alcançado pelo módulo de Internet/celular do personagem.
  {
    const db = abrirDb(BANCO);
    const rs = db.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
    const agora = Date.now();
    const ins = db.prepare("insert or ignore into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?, '{}',?,?)");
    ins.run(crypto.randomUUID(), rs.id, "pericia", "computador", "Computador", null, null, agora, agora);
    ins.run(crypto.randomUUID(), rs.id, "item", "celular_descartavel", "Celular descartável", null, null, agora, agora);
    const ver = db.prepare("select id, structure from sheet_versions order by created_at desc limit 1").get();
    const est = JSON.parse(ver.structure);
    est.secoes[0].campos.push({
      id: "comp", label: "Computador", tipo: "inteiro",
      regra: { kind: "pericia", key: "computador" },
    });
    db.prepare("update sheet_versions set structure=? where id=?").run(JSON.stringify(est), ver.id);
    db.close();
  }

  // Personagens e contas financeiras (dados do cenário descartável).
  const passageiro = c.novoPersonagem(jogadores.passageiro.membershipId, "Passageiro Uber UI", { comp: 1 });
  const motorista = c.novoPersonagem(jogadores.motorista.membershipId, "Motorista Uber UI", { comp: 1 });
  const personagemMestre = c.novoPersonagem(c.membMestre, "Mestre Uber UI", { comp: 1 });
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    const insItem = db.prepare("insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)");
    for (const characterId of [passageiro, motorista, personagemMestre]) {
      insItem.run(crypto.randomUUID(), characterId, "Celular", 1, null, "equipamento", "bolso", "novo", 0.2,
        JSON.stringify({ regra: { kind: "item", key: "celular_descartavel" } }), agora, agora);
    }
    db.close();
  }
  const contaP = await req(BASE, "POST", `/characters/${passageiro}/financeiro/contas`, {
    cookie: jogadores.passageiro.cookie,
    body: { type: "especie", name: "Carteira Passageiro", balanceReais: 500 },
  });
  const contaM = await req(BASE, "POST", `/characters/${motorista}/financeiro/contas`, {
    cookie: jogadores.motorista.cookie,
    body: { type: "especie", name: "Carteira Motorista", balanceReais: 0 },
  });
  t("contas de passageiro e motorista criadas", contaP.status === 201 && contaM.status === 201,
    `${contaP.status}/${contaM.status}`);

  // Dois lugares com coordenadas normalizadas — sem GPS ou geocodificação.
  const origem = await req(BASE, "POST", `/campaigns/${campId}/lugares`, {
    cookie: cookieMestre,
    body: { nome: "Origem Uber UI", tipo: "cidade", posX: 0.1, posY: 0.1 },
  });
  const destino = await req(BASE, "POST", `/campaigns/${campId}/lugares`, {
    cookie: cookieMestre,
    body: { nome: "Destino Uber UI", tipo: "terminal", posX: 0.9, posY: 0.9 },
  });
  const origemId = origem.json?.lugar?.id;
  const destinoId = destino.json?.lugar?.id;
  t("lugares de origem/destino com coordenadas criados", origem.status === 201 && destino.status === 201 && !!origemId && !!destinoId,
    JSON.stringify([origem.json, destino.json]).slice(0, 220));

  // A projeção pública só libera coordenadas relativas a um mapa que o
  // passageiro também pode abrir. O teste vincula os locais a um mapa público.
  {
    const db = abrirDb(BANCO);
    const mapaPublicoId = crypto.randomUUID();
    const agora = Date.now();
    try {
      db.prepare("insert into files (id,campaign_id,file_name,uploaded_by,status,visibility,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
        .run(mapaPublicoId, campId, "Mapa público de homologação.png", c.adminId, "aprovado", "publica", agora, agora);
      db.prepare("update world_places set mapa_file_id=? where campaign_id=? and id in (?,?)")
        .run(mapaPublicoId, campId, origemId, destinoId);
    } finally {
      db.close();
    }
  }

  // Veículo do motorista-jogador.
  const veiculo = await req(BASE, "POST", `/characters/${motorista}/veiculos`, {
    cookie: jogadores.motorista.cookie,
    body: { name: "Sedan do Motorista UI", kind: "carro", brand: "Toyota", model: "Corolla", ownership: "propriedade" },
  });
  t("motorista registra veículo próprio", veiculo.status === 201 && !!veiculo.json?.id, `${veiculo.status} ${JSON.stringify(veiculo.json)}`);

  browser = await chromium.launch();
  const erros = [];
  const vigiar = (page, tag) => {
    page.on("pageerror", (e) => erros.push(`${tag}: ${e.message}`));
  };

  // Mestre cria plataforma e uma conta operacional pela própria interface.
  const ctxM = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const pageM = await ctxM.newPage();
  vigiar(pageM, "mestre");
  await login(pageM, "mestre_teste", "senha-forte-123");
  await abrirUber(pageM, "Mestre Uber UI");
  await pageM.getByRole("heading", { name: "Configuração da plataforma", exact: true }).waitFor();
  await pageM.getByLabel("Nome da plataforma").fill("Uber de Homologação");
  await pageM.getByLabel("Nome da conta").fill("Operação Uber UI");
  await pageM.getByRole("button", { name: "Configurar aplicativo de transporte", exact: true }).click();
  await pageM.getByText(/Plataforma: Uber de Homologação/).waitFor({ timeout: 15000 });
  await pageM.getByText(/Contas cadastradas: 1/).waitFor({ timeout: 10000 });
  t("Mestre configura plataforma e conta pela UI", true);

  // Passageiro solicita.
  const ctxP = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const pageP = await ctxP.newPage();
  vigiar(pageP, "passageiro");
  await login(pageP, "passageiro_ui", "senha-jogador-123");
  await abrirUber(pageP, "Passageiro Uber UI");
  await selecionarOpcaoDisponivel(pageP, "Personagem passageiro", passageiro);
  await selecionarOpcaoDisponivel(pageP, "Local de partida", origemId, "Origem Uber UI");
  await selecionarOpcaoDisponivel(pageP, "Destino", destinoId, "Destino Uber UI");
  t("buscar destino preserva a partida já selecionada",
    await pageP.getByLabel("Local de partida").inputValue() === origemId);
  await pageP.getByRole("button", { name: "Solicitar Uber", exact: true }).click();
  const cardP = pageP.locator(".corrida-card").first();
  await cardP.getByText("Procurando motorista", { exact: true }).waitFor({ timeout: 15000 });
  t("passageiro solicita corrida pela UI e recebe tarifa/distância",
    await cardP.getByText(/km · R\$/).count() === 1);

  // Motorista fica online, recebe chamada e aceita com veículo próprio.
  const ctxD = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const pageD = await ctxD.newPage();
  vigiar(pageD, "motorista");
  await login(pageD, "motorista_ui", "senha-jogador-123");
  await abrirUber(pageD, "Motorista Uber UI");
  await pageD.getByRole("tab", { name: "Motorista", exact: true }).click();
  await selecionarOpcaoDisponivel(pageD, "Personagem motorista", motorista);
  await pageD.getByRole("button", { name: "Ficar online para corridas", exact: true }).click();
  await pageD.getByRole("button", { name: "Atualizar chamadas", exact: true }).click();
  const chamada = pageD.locator(".corrida-card").filter({ hasText: "Origem Uber UI" });
  await chamada.waitFor({ timeout: 15000 });
  t("motorista online vê a chamada aberta", await chamada.getByText("Destino Uber UI").isVisible());
  // Só há um veículo elegível; o servidor resolve a escolha sem veiculoId.
  await chamada.getByRole("button", { name: "Aceitar chamada", exact: true }).click();
  await pageD.getByRole("heading", { name: "Corrida em serviço", exact: true }).waitFor({ timeout: 15000 });
  await pageD.getByRole("button", { name: "Marcar que estou a caminho", exact: true }).click();
  await pageD.getByRole("button", { name: "Confirmar embarque e iniciar", exact: true }).waitFor({ timeout: 10000 });
  await pageD.getByRole("button", { name: "Confirmar embarque e iniciar", exact: true }).click();
  await pageD.getByRole("button", { name: "Concluir corrida e cobrar", exact: true }).waitFor({ timeout: 10000 });
  await pageD.getByRole("button", { name: "Concluir corrida e cobrar", exact: true }).click();

  // O status final aparece na lista do passageiro após atualização.
  await pageP.getByRole("button", { name: "Atualizar", exact: true }).click();
  await pageP.getByText("Concluída", { exact: true }).waitFor({ timeout: 15000 });
  t("corrida percorre aceite, embarque, início e conclusão", true);

  const saldos = comDb(BANCO, (db) => ({
    passageiro: db.prepare("select balance_cents from financial_accounts where character_id=? order by created_at limit 1").get(passageiro)?.balance_cents ?? null,
    motorista: db.prepare("select balance_cents from financial_accounts where character_id=? order by created_at limit 1").get(motorista)?.balance_cents ?? null,
    rides: db.prepare("select count(*) n from ride_requests where campaign_id=? and status='concluida'").get(campId)?.n ?? 0,
  }));
  t("cobrança e crédito efetivados no ledger", saldos.passageiro < 50000 && saldos.motorista > 0 && saldos.rides === 1, JSON.stringify(saldos));
  t("nenhum erro de página", erros.length === 0, erros.join(" | "));

  await ctxM.close(); await ctxP.close(); await ctxD.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
