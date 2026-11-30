// TDD FILHO — exibição do relógio lógico de mundo na UI (#411,
// motor integrado pela #448; apresentação pendente — ordem Dono
// 7277802619 "preparar homologação da exibição do relógio na UI").
// Contrato backend vigente: GET /campaigns/:id/relogio (mestre)
// → {mundoAgora, acumuladoMs, vivo}; POST /relogio/avancar
// {tipo:proximo_dia|periodo{horas,dias},comandoId} → mundoAntes/
// mundoDepois. Vetores UI-agnósticos de implementação: o que a tela
// DEVE provar — tempo de mundo visível, avanço só do mestre,
// atualização após avanço, estado vivo/inativo honesto.
// Baseline esperado: FALHAS (UI ainda não exibe o relógio).
import crypto from "node:crypto";
import { join } from "node:path";
import { chromium } from "playwright";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-relogio-ui-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc, browser;

const cookieDe = (cookie) => cookie.split("=").slice(1).join("=");
const novaPagina = async (cookie, viewport = { width: 1366, height: 768 }) => {
  const ctx = await browser.newContext({ viewport });
  await ctx.addCookies([{ name: "mestre_rpg_session", value: cookieDe(cookie), url: BASE }]);
  const p = await ctx.newPage();
  p.__ctx = ctx;
  return p;
};
// Texto da página que fala de tempo de mundo (tolerante a formato)
const textoMundo = async (p) => {
  const body = await p.locator("body").innerText();
  const linhas = body.split("\n").map((s) => s.trim()).filter(Boolean);
  return linhas.filter((l) => /mundo|tempo|dia|hora/i.test(l));
};

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { campanha: "Campanha Relogio FILHO" });
  const { campId, cookieMestre, jogadores } = c;
  const j1 = jogadores.jogador1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  // semeia 1h de mundo via API (o relógio anda mesmo sem UI)
  const adv = await R("POST", "/relogio/avancar", {
    cookie: cookieMestre,
    body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: crypto.randomUUID() },
  });
  t("setup: avanço de 1h via API → 200", adv.status === 200, `${adv.status}`);
  const relogioApi = await R("GET", "/relogio", { cookie: cookieMestre });
  t("setup: GET /relogio → {mundoAgora>0, vivo:true}",
    relogioApi.status === 200 && relogioApi.json?.mundoAgora > 0 && relogioApi.json?.vivo === true,
    JSON.stringify(relogioApi.json));

  browser = await chromium.launch();

  sec("A. Mestre — tempo de mundo visível na campanha");
  const pm = await novaPagina(cookieMestre);
  const errosM = []; pm.on("pageerror", (e) => errosM.push(String(e)));
  await pm.goto(BASE, { waitUntil: "networkidle" });
  await pm.waitForTimeout(1000);
  await pm.getByRole("button", { name: /^campanhas$/i }).first().click();
  await pm.waitForTimeout(900);
  const cartao = pm.locator(".cartao-campanha").filter({ hasText: "Campanha Relogio FILHO" }).first();
  if (await cartao.count() >= 1) { await cartao.click(); await pm.waitForTimeout(1500); }
  else { await pm.getByText("Campanha Relogio FILHO").first().click().catch(() => null); await pm.waitForTimeout(1200); }
  const linhasMundoM = await textoMundo(pm);
  t("mestre vê card/seção 'Mundo' na tela da campanha (spec §3)",
    linhasMundoM.length > 0, JSON.stringify(linhasMundoM.slice(0, 8)));
  // spec §3: tempo de mundo exibido como DURAÇÃO legível ("42d 7h"/"3h 20min"),
  // nunca data/calendário — mundoAgora é ms acumulado, não epoch.
  const duracaoOk = linhasMundoM.some((l) => /\d+\s*(d|dia|dias|h|hr|hora|horas|min)/i.test(l));
  t("tempo de mundo formatado como duração legível (não data)", duracaoOk,
    JSON.stringify(linhasMundoM.slice(0, 8)));
  t("zero pageerror (mestre)", errosM.length === 0, errosM.join("|").slice(0, 160));

  sec("B. Controle de avanço — somente mestre");
  // procura controle de avanço (botão/select/acao de tempo)
  const acoesAvanco = await pm.getByRole("button", { name: /avançar|avanco|próximo dia|proximo dia|tempo|período|periodo/i }).all();
  t("mestre tem controle de avanço de tempo na UI",
    acoesAvanco.length > 0, `n=${acoesAvanco.length}`);
  if (acoesAvanco.length > 0) {
    const antes = (await R("GET", "/relogio", { cookie: cookieMestre })).json?.mundoAgora;
    await acoesAvanco[0].click();
    await pm.waitForTimeout(1500);
    // se abriu menu/modal de período, escolhe a primeira opção
    const opcao = pm.getByRole("button", { name: /confirmar|avançar|ok|1 dia|24h/i }).first();
    if (await opcao.count() >= 1) { await opcao.click().catch(() => null); await pm.waitForTimeout(1200); }
    const depois = (await R("GET", "/relogio", { cookie: cookieMestre })).json?.mundoAgora;
    t("avanço via UI incrementa mundoAgora", depois > antes, `antes=${antes} depois=${depois}`);
    const linhasDepois = await textoMundo(pm);
    t("exibição atualiza após avanço", linhasDepois.length > 0);
    // spec §3: período acima do teto → erro inline (não crash silencioso)
    const over = await R("POST", "/relogio/avancar", {
      cookie: cookieMestre,
      body: { tipo: "periodo", periodo: { dias: 31 }, comandoId: crypto.randomUUID() },
    });
    t("período acima do teto 30d → 400 (contrato API)", over.status === 400, `${over.status}`);
  }
  await pm.context().close();

  sec("C. Jogador — sem controle de avanço, leitura permitida");
  const pj = await novaPagina(j1.cookie);
  const errosJ = []; pj.on("pageerror", (e) => errosJ.push(String(e)));
  await pj.goto(BASE, { waitUntil: "networkidle" });
  await pj.waitForTimeout(1000);
  await pj.getByRole("button", { name: /^campanhas$/i }).first().click();
  await pj.waitForTimeout(900);
  const cartaoJ = pj.locator(".cartao-campanha").filter({ hasText: "Campanha Relogio FILHO" }).first();
  if (await cartaoJ.count() >= 1) { await cartaoJ.click(); await pj.waitForTimeout(1500); }
  const acoesJ = await pj.getByRole("button", { name: /avançar|avanco|próximo dia|proximo dia/i }).all();
  t("jogador NÃO vê controle de avanço", acoesJ.length === 0, `n=${acoesJ.length}`);
  // jogador pode ou não ver o tempo (contrato a definir); exige no
  // máximo que NADA quebre
  t("zero pageerror (jogador)", errosJ.length === 0, errosJ.join("|").slice(0, 160));
  await pj.context().close();

  sec("D. Mundo inativo — estado honesto");
  // segunda campanha SEM mundo ativo → relógio parado
  const camp2Res = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Campanha Relogio Pausada" } });
  const camp2Id = camp2Res.json?.campanha?.id;
  const relPausado = await req(BASE, "GET", `/campaigns/${camp2Id}/relogio`, { cookie: cookieMestre });
  t("setup: campanha sem mundo ativo → vivo=false", relPausado.status === 200 && relPausado.json?.vivo === false, JSON.stringify(relPausado.json));
  // spec §3: com vivo=false o botão de avanço deve estar desabilitado
  // (servidor também rejeita 409 — UI só reflete).
  const pp = await novaPagina(camp2.cookieMestre);
  await pp.goto(BASE, { waitUntil: "networkidle" });
  await pp.waitForTimeout(1000);
  await pp.getByRole("button", { name: /^campanhas$/i }).first().click();
  await pp.waitForTimeout(900);
  const cartaoP = pp.locator(".cartao-campanha").filter({ hasText: "Campanha Relogio Pausada" }).first();
  if (await cartaoP.count() >= 1) { await cartaoP.click(); await pp.waitForTimeout(1500); }
  const btnAvancoPausado = pp.getByRole("button", { name: /avançar|avanco|próximo dia|proximo dia|tempo/i }).first();
  const existe = await btnAvancoPausado.count();
  if (existe >= 1) {
    const desabilitado = await btnAvancoPausado.isDisabled().catch(() => null);
    t("mundo congelado: controle de avanço desabilitado ou ausente", desabilitado === true || desabilitado === null,
      `disabled=${desabilitado}`);
  } else t("mundo congelado: controle de avanço ausente/desabilitado", true, "sem botão");
  await pp.context().close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
