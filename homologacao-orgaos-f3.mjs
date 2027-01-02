// Homologação E2E — Diretório de Órgãos F3 (#411). Servidor isolado +
// Playwright. Prova: aba Órgãos monta, filtros, detalhe com ocupantes,
// histórico lazy só p/ mestre/integro; projeção sem dados internos.
// Capturas 1366px e 390px.
import { chromium } from "playwright";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario, req, encerrarServidor, selecionarAbaCampanha } from "./teste-base.mjs";

const DIR = mkdtempSync(join(tmpdir(), "mrpg-hom-orgaos-"));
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
  const c = await criarCenario(BASE, BANCO, { campanha: "Campanha Orgaos E2E" });
  const CID = c.campId, M = c.cookieMestre;
  const J1 = c.jogadores.jogador1.cookie, J2 = c.jogadores.jogador2.cookie;
  const J1M = c.jogadores.jogador1.membershipId;
  const NOME = "Campanha Orgaos E2E";

  // seeds: território + 2 órgãos; j1 é INTEGRANTE ativo do órgão A
  const terr = (await req(BASE, "POST", `/campaigns/${CID}/territorios`, { cookie: M, body: { nome: "Capital E2E", slug: "capital-e2e", tipo: "cidade" } })).json?.territorio?.id;
  const orgA = (await req(BASE, "POST", `/campaigns/${CID}/orgaos`, { cookie: M, body: { nome: "Zeladoria E2E", tipo: "outro", sigla: "ZEL", territoryId: terr, data: { notaInterna: "CONFIDENCIAL" } } })).json?.orgao?.id;
  await req(BASE, "POST", `/campaigns/${CID}/orgaos`, { cookie: M, body: { nome: "Almoxarifado E2E", tipo: "outro" } });
  const charJ1 = (await req(BASE, "POST", `/campaigns/${CID}/characters`, { cookie: J1, body: { name: "Integrante Um" } })).json?.personagem?.id;
  const nom = await req(BASE, "POST", `/campaigns/${CID}/orgaos/${orgA}/membros`, { cookie: M, body: { characterId: charJ1, membershipId: J1M, cargo: "comandante" } });
  t("seeds (território+órgãos+membro)", !!terr && !!orgA && nom.status === 201, JSON.stringify(nom.json));

  // helper por página (p varia por contexto)
  async function abrirAbaOrgaos(p) {
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(700);
    await p.locator(".cartao-campanha", { hasText: NOME }).first().click();
    await p.waitForTimeout(1000);
    await selecionarAbaCampanha(p, "Órgãos");
    await p.waitForTimeout(900);
  }

  // ---------- DESKTOP 1366 — MESTRE ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: M.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));

    sec("Desktop 1366 — mestre, diretório");
    await abrirAbaOrgaos(p);
    const cartao = p.locator("section.cartao", { has: p.locator("h2", { hasText: "Órgãos públicos" }) });
    t("aba Órgãos monta", await cartao.count() === 1);
    t("órgãos listados (ordem alfabética: Almoxarifado antes de Zeladoria)", await cartao.getByText("Almoxarifado E2E").count() >= 1 && await cartao.getByText("Zeladoria E2E").count() >= 1);
    const primeiro = await cartao.locator(".orgao-item").first().innerText();
    t("ORDER BY nome: primeiro item é Almoxarifado", /Almoxarifado/.test(primeiro), primeiro);
    // filtro por tipo
    await cartao.locator('select[aria-label="Filtrar por tipo de órgão"]').selectOption("outro");
    await p.waitForTimeout(700);
    t("filtro tipo mantém resultados", await cartao.locator(".orgao-item").count() === 2);
    await cartao.screenshot({ path: join(SHOTS, "orgaos-mestre-1366.png"), fullPage: true });

    // detalhe + histórico (mestre sempre pode)
    await cartao.getByRole("button", { name: /Zeladoria E2E/ }).click();
    await p.waitForTimeout(900);
    const det = cartao.locator("section.cartao-detalhe-orgao");
    t("detalhe monta com sigla/território", await det.getByText("ZEL").count() >= 1 && await det.getByText("Capital E2E").count() >= 1, await det.innerText().then((s) => s.slice(0, 200)));
    t("ocupante listada (Integrante Um)", await det.getByText("Integrante Um").count() >= 1);
    await det.getByRole("button", { name: "Ver histórico" }).click();
    await p.waitForTimeout(800);
    t("histórico mestre carrega eventos", await det.getByText("Nomeação").count() >= 1, await det.innerText().then((s) => s.slice(0, 300)));
    await det.screenshot({ path: join(SHOTS, "orgaos-mestre-detalhe-1366.png"), fullPage: true });
    t("zero pageerror mestre", erros.length === 0, erros.join(" | "));
    await ctx.close();
  }

  // ---------- DESKTOP — J1 INTEGRANTE (histórico liberado, sem dados internos) ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: J1.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));

    sec("Desktop — jogador INTEGRANTE do órgão");
    await abrirAbaOrgaos(p);
    const cartao = p.locator("section.cartao", { has: p.locator("h2", { hasText: "Órgãos públicos" }) });
    await cartao.getByRole("button", { name: /Zeladoria E2E/ }).click();
    await p.waitForTimeout(900);
    const det = cartao.locator("section.cartao-detalhe-orgao");
    t("integrante vê detalhe", await det.getByText("ZEL").count() >= 1);
    t("'notaInterna' confidencial FORA do DOM", await p.getByText("CONFIDENCIAL").count() === 0);
    const btnHist = det.getByRole("button", { name: "Ver histórico" });
    t("integrante tem botão de histórico", await btnHist.count() === 1);
    await btnHist.click();
    await p.waitForTimeout(800);
    t("histórico do integrante carrega (só ações)", await det.getByText("Nomeação").count() >= 1);
    t("sem JSON bruto de evento no DOM", await det.getByText(/"atorId"|"membershipId"/).count() === 0);
    t("zero pageerror j1", erros.length === 0, erros.join(" | "));
    await ctx.close();
  }

  // ---------- MOBILE 390 — J2 NÃO-INTEGRANTE (sem histórico) ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: J2.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));

    sec("Mobile 390 — jogador NÃO-integro");
    await abrirAbaOrgaos(p);
    const cartao = p.locator("section.cartao", { has: p.locator("h2", { hasText: "Órgãos públicos" }) });
    await cartao.getByRole("button", { name: /Zeladoria E2E/ }).click();
    await p.waitForTimeout(900);
    const det = cartao.locator("section.cartao-detalhe-orgao");
    t("não-integro vê detalhe", await det.getByText("ZEL").count() >= 1);
    t("não-integro NÃO tem botão de histórico", await det.getByRole("button", { name: "Ver histórico" }).count() === 0);
    t("nota interna fora do DOM (mobile)", await p.getByText("CONFIDENCIAL").count() === 0);
    await cartao.screenshot({ path: join(SHOTS, "orgaos-naointegro-390.png"), fullPage: true });
    t("zero pageerror j2", erros.length === 0, erros.join(" | "));
    await ctx.close();
  }
} finally {
  await browser.close();
  await encerrarServidor(proc);
}
console.log(`\n${pass} ok, ${fail} falhas — shots em ${SHOTS}`);
process.exit(fail ? 1 : 0);
