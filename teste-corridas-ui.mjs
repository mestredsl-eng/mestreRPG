// Homologação E2E do Uber da campanha.
// Cria a plataforma pela UI do Mestre, solicita como passageiro,
// aceita como motorista-jogador, percorre os estados e verifica o ledger.
import { chromium } from "playwright";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, comDb, req, encerrarServidor, limparDir,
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

async function abrirUber(page) {
  await page.getByRole("button", { name: "Campanhas" }).click();
  await page.getByText(CAMPANHA, { exact: true }).first().click();
  await page.getByRole("tab", { name: "Uber", exact: true }).click();
  await page.getByRole("heading", { name: "Uber da campanha", exact: true }).waitFor({ timeout: 15000 });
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

  // Personagens e contas financeiras (dados do cenário descartável).
  const passageiro = c.novoPersonagem(jogadores.passageiro.membershipId, "Passageiro Uber UI");
  const motorista = c.novoPersonagem(jogadores.motorista.membershipId, "Motorista Uber UI");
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
  await abrirUber(pageM);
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
  await abrirUber(pageP);
  await pageP.getByLabel("Personagem passageiro").selectOption(passageiro);
  await pageP.getByLabel("Local de partida").selectOption(origemId);
  await pageP.getByLabel("Destino").selectOption(destinoId);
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
  await abrirUber(pageD);
  await pageD.getByRole("tab", { name: "Motorista", exact: true }).click();
  await pageD.getByLabel("Personagem motorista").selectOption(motorista);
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
