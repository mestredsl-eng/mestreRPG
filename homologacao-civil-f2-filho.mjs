// Homologação FILHO E2E — Registro Civil F2 (#411, PR #414).
// Vetores de AUDIÊNCIA que a suíte do PAI não cobre: terceiro sem relação
// não vê o módulo; jogador não vê módulo em NPC alheio; arquivado e
// falecido são somente leitura; mestre mantém visão completa (controle).
// Playwright real, desktop 1366 + mobile 390, capturas em shots/.
import { chromium } from "playwright";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario, req, encerrarServidor } from "./teste-base.mjs";

const DIR = mkdtempSync(join(tmpdir(), "mrpg-hom-civil-filho-"));
const BANCO = join(DIR, "mestre-rpg.db");
const SHOTS = join(DIR, "shots");
mkdirSync(SHOTS, { recursive: true });
await prepararBanco(BANCO);
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
await esperarSaudavel(BASE, proc);

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const browser = await chromium.launch();
try {
  const c = await criarCenario(BASE, BANCO, {
    campanha: "Campanha Civil FILHO",
    jogadores: { jogador1: "jf_um", jogador2: "jf_dois", jogador3: "jf_tres" },
  });
  const CID = c.campId, M = c.cookieMestre;
  const J1 = c.jogadores.jogador1.cookie, J2 = c.jogadores.jogador2.cookie, J3 = c.jogadores.jogador3.cookie;
  const NOME = "Campanha Civil FILHO";

  // personagens via API real
  const novoChar = async (cookie, name, extra = {}) =>
    (await req(BASE, "POST", `/campaigns/${CID}/characters`, { cookie, body: { name, ...extra } })).json?.personagem?.id;
  const pAlvo = await novoChar(J1, "Alvo Civil FILHO");
  const pArq = await novoChar(J1, "Arquivado Civil FILHO");
  const pFal = await novoChar(J2, "Falecido Civil FILHO");
  const pNpc = await novoChar(M, "NPC Civico FILHO", { isNpc: true });
  t("seeds personagens", !!(pAlvo && pArq && pFal && pNpc), `${pAlvo} ${pArq} ${pFal} ${pNpc}`);

  // registros civis via API
  await req(BASE, "POST", `/campaigns/${CID}/civil`, { cookie: M, body: {
    characterId: pAlvo, nomeCivil: "Alvo Um", dadosRestritos: { endereco: "Rua FILHO-1", doc: "DOC-F1" },
  }});
  await req(BASE, "POST", `/campaigns/${CID}/civil`, { cookie: M, body: {
    characterId: pArq, nomeCivil: "Arquivado Um", dadosRestritos: { obs: "Ocupar" },
  }});
  await req(BASE, "POST", `/campaigns/${CID}/civil`, { cookie: M, body: {
    characterId: pFal, nomeCivil: "Falecido Um", situacao: "falecido", dadosRestritos: { nota: "in memoriam" },
  }});
  await req(BASE, "POST", `/campaigns/${CID}/civil`, { cookie: M, body: {
    characterId: pNpc, nomeCivil: "NPC Guarda", dadosRestritos: { posto: "vigia" },
  }});
  // arquiva pArq (mestre) e revela NPC p/ jogadores (mestre)
  const arq = await req(BASE, "POST", `/campaigns/${CID}/characters/${pArq}/arquivar`, { cookie: M, body: {} });
  t("personagem arquivado via API", arq.status === 200 || arq.status === 201, String(arq.status));
  const vis = await req(BASE, "POST", `/campaigns/${CID}/characters/${pNpc}/npc-visibilidade`, { cookie: M, body: { visivel: true } });
  t("NPC revelado via API", vis.status === 200, String(vis.status));

  async function abrirDetalhe(p, cookie, nomeChar, { arquivados = false } = {}) {
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(700);
    await p.locator(".cartao-campanha", { hasText: NOME }).first().click();
    await p.waitForTimeout(1000);
    await p.getByRole("tab", { name: /Personagens/ }).click();
    await p.waitForTimeout(800);
    if (arquivados) {
      await p.getByRole("button", { name: /Ver arquivados/ }).click();
      await p.waitForTimeout(700);
    }
    await p.getByText(nomeChar, { exact: false }).first().click();
    await p.waitForTimeout(1200);
  }
  const btnCivil = (p) => p.getByRole("button", { name: "Registro Civil" });
  const cartaoCivil = (p) => p.locator('section[aria-label="Registro civil"]');

  // ---------- J3 (terceiro sem relação): isolamento na lista ----------
  sec("Audiência — terceiro não acessa ficha alheia");
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: J3.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(700);
    await p.locator(".cartao-campanha", { hasText: NOME }).first().click();
    await p.waitForTimeout(1000);
    await p.getByRole("tab", { name: /Personagens/ }).click();
    await p.waitForTimeout(1000);
    t("j3 não lista ficha de j1", await p.getByText("Alvo Civil FILHO").count() === 0);
    t("j3 zero pageerror", erros.length === 0, erros.join("|"));
    await ctx.close();
  }

  // ---------- J1 abre NPC revelado ----------
  sec("Audiência — jogador vê NPC revelado mas sem módulo civil");
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: J1.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    await abrirDetalhe(p, J1, "NPC Civico FILHO");
    t("j1 abre ficha do NPC revelado", await p.getByText("NPC Civico FILHO").count() >= 1);
    t("j1 NÃO vê Registro Civil em NPC alheio", await btnCivil(p).count() === 0, `count=${await btnCivil(p).count()}`);
    t("j1 zero pageerror no NPC", erros.length === 0, erros.join("|"));
    await ctx.close();
  }

  // ---------- Mestre abre NPC: controle positivo ----------
  sec("Controle — mestre vê módulo em NPC");
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: M.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    await abrirDetalhe(p, M, "NPC Civico FILHO");
    t("mestre vê botão Registro Civil no NPC", await btnCivil(p).count() === 1);
    await btnCivil(p).click();
    await p.waitForTimeout(1200);
    const cartao = cartaoCivil(p);
    t("módulo civil monta p/ mestre", await cartao.count() === 1);
    t("nome civil do NPC visível", await cartao.getByText("NPC Guarda").count() >= 1);
    t("dadosRestritos visíveis p/ mestre (details)", await cartao.getByText("vigia").count() >= 1);
    t("Editar presente p/ mestre", await cartao.getByRole("button", { name: "Editar" }).count() === 1);
    await cartao.screenshot({ path: join(SHOTS, "civil-npc-mestre-1366.png") });
    await ctx.close();
  }

  // ---------- Arquivado: somente leitura ----------
  sec("Somente leitura — arquivado");
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: M.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    await abrirDetalhe(p, M, "Arquivado Civil FILHO", { arquivados: true });
    t("mestre abre ficha arquivada", await p.getByText("Arquivado Civil FILHO").count() >= 1);
    t("botão Registro Civil presente p/ mestre", await btnCivil(p).count() === 1);
    await btnCivil(p).click();
    await p.waitForTimeout(1200);
    const cartao = cartaoCivil(p);
    t("módulo civil monta no arquivado", await cartao.count() === 1);
    t("SEM botão Editar no arquivado", await cartao.getByRole("button", { name: "Editar" }).count() === 0);
    t("SEM formulário de declaração", await cartao.getByRole("button", { name: /Enviar declara|Salvar altera/ }).count() === 0);
    t("dados civis ainda legíveis", await cartao.getByText("Arquivado Um").count() >= 1);
    await cartao.screenshot({ path: join(SHOTS, "civil-arquivado-1366.png") });
    await ctx.close();
  }

  // ---------- Falecido: somente leitura p/ titular ----------
  sec("Somente leitura — falecido");
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: J2.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    await abrirDetalhe(p, J2, "Falecido Civil FILHO");
    t("j2 abre ficha do falecido", await p.getByText("Falecido Civil FILHO").count() >= 1);
    t("botão Registro Civil presente p/ titular", await btnCivil(p).count() === 1);
    await btnCivil(p).click();
    await p.waitForTimeout(1200);
    const cartao = cartaoCivil(p);
    t("módulo civil monta p/ titular", await cartao.count() === 1);
    t("situação falecido exibida", await cartao.getByText("falecido").count() >= 1);
    t("SEM Editar no falecido", await cartao.getByRole("button", { name: "Editar" }).count() === 0);
    t("SEM formulário no falecido", await cartao.getByRole("button", { name: /Enviar declara|Salvar altera/ }).count() === 0);
    t("restritos do próprio registro visíveis", await cartao.getByText("in memoriam").count() >= 1);
    await cartao.screenshot({ path: join(SHOTS, "civil-falecido-390-check.png") });
    await ctx.close();
  }

  // ---------- Mobile 390 — titular com registro ----------
  sec("Mobile 390 — titular");
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: J1.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    await abrirDetalhe(p, J1, "Alvo Civil FILHO");
    t("botão Registro Civil visível mobile", await btnCivil(p).count() === 1);
    await btnCivil(p).click();
    await p.waitForTimeout(1200);
    const cartao = cartaoCivil(p);
    t("módulo civil monta mobile", await cartao.count() === 1);
    t("nome civil visível mobile", await cartao.getByText("Alvo Um").count() >= 1);
    t("restritos próprios visíveis mobile", await cartao.getByText("Rua FILHO-1").count() >= 1);
    t("zero pageerror mobile", erros.length === 0, erros.join("|"));
    await cartao.screenshot({ path: join(SHOTS, "civil-titular-390.png"), fullPage: true });
    await ctx.close();
  }
} finally {
  await browser.close();
  await encerrarServidor(proc);
  console.log(`\nshots em ${SHOTS}`);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
