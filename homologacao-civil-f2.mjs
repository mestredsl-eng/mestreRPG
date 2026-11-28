// Homologação E2E — Registro Civil F2 (#411). Servidor isolado +
// Playwright. Prova: módulo monta no detalhe do personagem, fluxo
// sem-registro→declaração pendente, dadosRestritos só p/ titular/Mestre,
// histórico lazy. Capturas 1366px e 390px.
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario, req, encerrarServidor } from "./teste-base.mjs";

const DIR = mkdtempSync(join(tmpdir(), "mrpg-hom-civil-"));
const BANCO = join(DIR, "mestre-rpg.db");
const SHOTS = join(DIR, "shots");
await prepararBanco(BANCO);
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
await esperarSaudavel(BASE, proc);

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");
const { mkdirSync } = await import("node:fs");
mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch();
try {
  const c = await criarCenario(BASE, BANCO, { campanha: "Campanha Civil E2E" });
  const CID = c.campId, M = c.cookieMestre;
  const J1 = c.jogadores.jogador1.cookie, J2 = c.jogadores.jogador2.cookie;
  const NOME = "Campanha Civil E2E";

  // personagem do J1 sem registro civil; do J2 com registro ativo
  const p1 = (await req(BASE, "POST", `/campaigns/${CID}/characters`, { cookie: J1, body: { name: "Sem Registro" } })).json?.personagem?.id;
  const p2 = (await req(BASE, "POST", `/campaigns/${CID}/characters`, { cookie: J2, body: { name: "Com Registro" } })).json?.personagem?.id;
  await req(BASE, "POST", `/campaigns/${CID}/civil`, { cookie: M, body: {
    characterId: p2, nomeCivil: "Cidadao Dois", nomeSocial: "D2",
    dataNascimento: "1990-01-01", estadoCivil: "casado", nacionalidade: "Valduvia",
    dadosRestritos: { endereco: "Rua Secreta, 42", documento: "RG-999" },
  }});
  t("seeds", !!p1 && !!p2);

  async function abrirPersonagem(p, cookie, nomeChar) {
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(700);
    await p.locator(".cartao-campanha", { hasText: NOME }).first().click();
    await p.waitForTimeout(1000);
    await p.getByRole("tab", { name: /Personagens/ }).click();
    await p.waitForTimeout(800);
    await p.getByText(nomeChar, { exact: false }).first().click();
    await p.waitForTimeout(1000);
  }

  // ---------- DESKTOP 1366 — mestre ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: M.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));

    sec("Desktop 1366 — mestre, personagem COM registro");
    await abrirPersonagem(p, M, "Com Registro");
    await p.getByRole("button", { name: "Registro Civil" }).click();
    await p.waitForTimeout(900);
    const cartao = p.locator("section.cartao", { has: p.locator("h3", { hasText: "Registro civil" }) });
    t("módulo Registro Civil monta", await cartao.count() === 1);
    t("nome civil visível", await cartao.getByText("Cidadao Dois").count() >= 1);
    t("dadosRestritos visíveis p/ mestre", await cartao.getByText("Rua Secreta, 42").count() >= 1);
    t("botão Editar presente (mestre)", await cartao.getByRole("button", { name: "Editar" }).count() === 1);
    await cartao.screenshot({ path: join(SHOTS, "civil-mestre-1366.png") });

    // histórico lazy
    await cartao.getByRole("button", { name: "Ver histórico" }).click();
    await p.waitForTimeout(800);
    t("histórico carrega eventos", await cartao.getByText("Registro criado").count() >= 1, await cartao.innerText().then((s) => s.slice(0, 200)));
    await cartao.screenshot({ path: join(SHOTS, "civil-mestre-hist-1366.png") });
    t("zero pageerror mestre", erros.length === 0, erros.join(" | "));
    await ctx.close();
  }

  // ---------- DESKTOP — jogador titular sem registro ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: J1.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));

    sec("Desktop — jogador titular, SEM registro");
    await abrirPersonagem(p, J1, "Sem Registro");
    await p.getByRole("button", { name: "Registro Civil" }).click();
    await p.waitForTimeout(900);
    const cartao = p.locator("section.cartao", { has: p.locator("h3", { hasText: "Registro civil" }) });
    t("estado sem-registro orienta auto-declaração", await cartao.getByText(/auto-declara/i).count() >= 1);
    // preenche e envia declaração
    await cartao.locator("input").first().fill("Declarado Um");
    await cartao.getByRole("button", { name: /Enviar declara/i }).click();
    await p.waitForTimeout(1200);
    t("declaração enviada → registro_pendente visível", await cartao.getByText(/pendente/i).count() >= 1, await cartao.innerText().then((s) => s.slice(0, 300)));
    t("zero pageerror j1", erros.length === 0, erros.join(" | "));
    await ctx.close();
  }

  // ---------- MOBILE 390 — jogador vendo registro de OUTRO ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: J2.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));

    sec("Mobile 390 — jogador vê PRÓPRIO registro (titular)");
    await abrirPersonagem(p, J2, "Com Registro");
    await p.getByRole("button", { name: "Registro Civil" }).click();
    await p.waitForTimeout(900);
    const cartao = p.locator("section.cartao", { has: p.locator("h3", { hasText: "Registro civil" }) });
    t("titular vê nome civil", await cartao.getByText("Cidadao Dois").count() >= 1);
    t("titular vê dadosRestritos próprios", await cartao.getByText("Rua Secreta, 42").count() >= 1);
    await cartao.screenshot({ path: join(SHOTS, "civil-titular-390.png"), fullPage: true });
    t("zero pageerror j2", erros.length === 0, erros.join(" | "));
    await ctx.close();
  }

  // ---------- P2 #414: preservação de chaves extras em dadosRestritos ----------
  sec("P2 — merge de dadosRestritos (chave extra preservada, limpeza intencional)");
  {
    // semeia chaves arbitrárias via PATCH do mestre (replace total)
    const reg = (await req(BASE, "GET", `/campaigns/${CID}/civil/personagens/${p2}`, { cookie: M })).json?.registro;
    const regId = reg?.id;
    t("registro do p2 obtido", !!regId);
    await req(BASE, "PATCH", `/campaigns/${CID}/civil/${regId}`, { cookie: M, body: {
      dadosRestritos: { endereco: "Rua Secreta, 42", documento: "RG-999", documentoSecundario: "CTPS-77", filiacao: "Pai e Mae" },
    }});
    // titular edita: muda nomeSocial, limpa "documento", mantém resto
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: J2.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    await abrirPersonagem(p, J2, "Com Registro");
    await p.getByRole("button", { name: "Registro Civil" }).click();
    await p.waitForTimeout(900);
    const cartao = p.locator("section.cartao", { has: p.locator("h3", { hasText: "Registro civil" }) });
    await cartao.getByRole("button", { name: "Editar" }).click();
    await p.waitForTimeout(400);
    // limpa o campo Documento (input dentro do fieldset Dados restritos)
    const fs = cartao.locator("fieldset", { hasText: "Dados restritos" });
    await fs.locator("input").nth(1).fill(""); // ordem: endereco, documento, filiacao, observacao
    await cartao.getByRole("button", { name: "Salvar alterações" }).click();
    await p.waitForTimeout(1200);
    // verifica via API como mestre
    const depois = (await req(BASE, "GET", `/campaigns/${CID}/civil/personagens/${p2}`, { cookie: M })).json?.registro?.dadosRestritos ?? {};
    t("chave extra documentoSecundario preservada", depois.documentoSecundario === "CTPS-77", JSON.stringify(depois));
    t("chave não-exposta filiacao preservada", depois.filiacao === "Pai e Mae");
    t("endereco preservado", depois.endereco === "Rua Secreta, 42");
    t("limpeza intencional removeu documento", !("documento" in depois), JSON.stringify(depois));
    t("zero pageerror edição", erros.length === 0, erros.join(" | "));
    await ctx.close();
  }

  // ---------- TERCEIRO não vê dadosRestritos ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: J1.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(700);
    await p.locator(".cartao-campanha", { hasText: NOME }).first().click();
    await p.waitForTimeout(1000);
    await p.getByRole("tab", { name: /Personagens/ }).click();
    await p.waitForTimeout(800);
    const cardAlheio = p.getByText("Com Registro", { exact: false });
    const visivel = await cardAlheio.count();
    if (visivel > 0) {
      // se a lista expõe o personagem alheio, o detalhe não pode montar
      // o módulo (gate ehEu||souMestre) nem vazar dadosRestritos
      await cardAlheio.first().click();
      await p.waitForTimeout(1000);
      t("detalhe alheio sem botão Registro Civil", await p.getByRole("button", { name: "Registro Civil" }).count() === 0);
      t("dadosRestritos alheios fora do DOM", await p.getByText("Rua Secreta, 42").count() === 0);
    } else {
      // lista já é restrita ao próprio elenco — caso ainda mais forte
      t("lista do jogador não expõe personagem alheio", true);
    }
    await ctx.close();
  }
} finally {
  await browser.close();
  await encerrarServidor(proc);
}
console.log(`\n${pass} ok, ${fail} falhas — shots em ${SHOTS}`);
process.exit(fail ? 1 : 0);
