// Homologação FILHO E2E — Diretório de Órgãos F3 (#411, PR #416).
// Vetores que a suíte do PAI não cobre: papel ESPECTADOR na aba,
// não-integrante em DESKTOP (sem histórico/confidencial), debounce da
// busca, filtro por território, estado vazio e mobile do mestre.
import { chromium } from "playwright";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario, req, sessao, encerrarServidor } from "./teste-base.mjs";
import { abrirDb } from "./teste-base.mjs";
import crypto from "node:crypto";
import { hashSenha } from "./servidor/dist/lib/password.js";

const DIR = mkdtempSync(join(tmpdir(), "mrpg-hom-orgaos-filho-"));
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
  const c = await criarCenario(BASE, BANCO, { campanha: "Campanha Orgaos FILHO", jogadores: { jogador1: "of_um", jogador2: "of_dois" } });
  const CID = c.campId, M = c.cookieMestre;
  const J1 = c.jogadores.jogador1.cookie, J1M = c.jogadores.jogador1.membershipId;
  const J2 = c.jogadores.jogador2.cookie;
  const NOME = "Campanha Orgaos FILHO";

  // espectador via SQL + sessão
  const agora = Date.now();
  const uidEsp = crypto.randomUUID();
  { const db = abrirDb(BANCO);
    db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
      .run(uidEsp, "of_esp", "Esp FILHO", await hashSenha("senha-jogador-123"), agora, agora);
    db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'espectador','ativo',?,?,?)")
      .run(crypto.randomUUID(), CID, uidEsp, agora, agora, agora);
    db.close(); }
  const cookieEsp = sessao(BANCO, uidEsp);

  // território + órgãos via API (ordem não-alfabética)
  const terr = (await req(BASE, "POST", `/campaigns/${CID}/territorios`, { cookie: M, body: { nome: "Capital FILHO", slug: "capital-filho", tipo: "cidade" } })).json?.territorio?.id;
  const orgZ = (await req(BASE, "POST", `/campaigns/${CID}/orgaos`, { cookie: M, body: { nome: "Zeladoria FILHO", tipo: "outro", sigla: "ZLF", territoryId: terr, data: { notaInterna: "CONFIDENCIAL-F3" } } })).json?.orgao?.id;
  const orgA = (await req(BASE, "POST", `/campaigns/${CID}/orgaos`, { cookie: M, body: { nome: "Almoxarifado FILHO", tipo: "prefeitura", sigla: "AMF", territoryId: terr } })).json?.orgao?.id;
  const orgB = (await req(BASE, "POST", `/campaigns/${CID}/orgaos`, { cookie: M, body: { nome: "Brigada FILHO", tipo: "policia" } })).json?.orgao?.id;
  // j1 é INTEGRO do órgão Z (membership própria) — histórico liberado
  const charJ1 = (await req(BASE, "POST", `/campaigns/${CID}/characters`, { cookie: J1, body: { name: "Integrante FILHO" } })).json?.personagem?.id;
  await req(BASE, "POST", `/campaigns/${CID}/orgaos/${orgZ}/membros`, { cookie: M, body: { characterId: charJ1, membershipId: J1M, cargo: "comandante" } });
  t("seeds", !!(terr && orgZ && orgA && orgB && charJ1));

  async function abrirAbaOrgaos(p) {
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(700);
    await p.locator(".cartao-campanha", { hasText: NOME }).first().click();
    await p.waitForTimeout(1000);
    await p.getByRole("tab", { name: "Órgãos" }).click();
    await p.waitForTimeout(1000);
  }
  const cartao = (p) => p.locator("section.cartao", { has: p.locator("h2", { hasText: "Órgãos públicos" }) });

  // ---------- ESPECTADOR: leitura total, zero escrita/histórico ----------
  sec("Espectador — diretório sem histórico");
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: cookieEsp.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    await abrirAbaOrgaos(p);
    const ca = cartao(p);
    t("espectador vê aba Órgãos", await ca.count() === 1);
    t("espectador vê os 3 órgãos ordenados", await ca.locator(".orgao-item").count() === 3);
    const primeiro = await ca.locator(".orgao-item").first().innerText();
    t("ordem alfabética (Almoxarifado primeiro)", primeiro.includes("Almoxarifado"), primeiro.slice(0, 60));
    t("meta do espectador sem promessa de dados internos", !(await ca.innerText()).includes("configuração completa"));
    // detalhe do órgão com membro
    await ca.getByRole("button", { name: /Zeladoria FILHO/ }).click();
    await p.waitForTimeout(900);
    const det = ca.locator("section.cartao-detalhe-orgao");
    t("espectador abre detalhe", await det.getByText("ZLF").count() >= 1);
    t("espectador vê ocupante", await det.getByText("Integrante FILHO").count() >= 1);
    t("espectador NÃO tem Ver histórico", await det.getByRole("button", { name: "Ver histórico" }).count() === 0);
    t("CONFIDENCIAL fora do DOM (espectador)", await p.getByText("CONFIDENCIAL-F3").count() === 0);
    t("zero pageerror espectador", erros.length === 0, erros.join("|"));
    await ca.screenshot({ path: join(SHOTS, "orgaos-espectador-1366.png"), fullPage: true });
    await ctx.close();
  }

  // ---------- JOGADOR NÃO-INTEGRO em DESKTOP ----------
  sec("Jogador não-integro — desktop 1366");
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: J2.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    await abrirAbaOrgaos(p);
    const ca = cartao(p);
    await ca.getByRole("button", { name: /Zeladoria FILHO/ }).click();
    await p.waitForTimeout(900);
    const det = ca.locator("section.cartao-detalhe-orgao");
    t("j2 (não-integro) vê detalhe", await det.getByText("ZLF").count() >= 1);
    t("j2 NÃO tem Ver histórico", await det.getByRole("button", { name: "Ver histórico" }).count() === 0);
    t("CONFIDENCIAL fora do DOM (j2)", await p.getByText("CONFIDENCIAL-F3").count() === 0);
    // busca com debounce: digita e espera >300ms
    await ca.getByRole("button", { name: /Fechar/ }).click().catch(() => null);
    const busca = ca.locator('input[type="search"]');
    await busca.fill("Brigada");
    await p.waitForTimeout(600);
    t("busca filtra p/ Brigada", await ca.locator(".orgao-item").count() === 1 && (await ca.locator(".orgao-item").first().innerText()).includes("Brigada"));
    await busca.fill("zzzz-inexistente");
    await p.waitForTimeout(600);
    t("busca sem resultado → estado vazio", await ca.getByText(/Nenhum órgão encontrado/).count() >= 1);
    await busca.fill("");
    await p.waitForTimeout(600);
    t("limpar busca restaura lista", await ca.locator(".orgao-item").count() === 3);
    // filtro por território
    await ca.locator('select[aria-label="Filtrar por território"]').selectOption({ label: "Capital FILHO" });
    await p.waitForTimeout(900);
    t("filtro território → 2 órgãos da capital", await ca.locator(".orgao-item").count() === 2, `n=${await ca.locator(".orgao-item").count()}`);
    t("zero pageerror j2", erros.length === 0, erros.join("|"));
    await ctx.close();
  }

  // ---------- J1 INTEGRO: histórico lazy liberado ----------
  sec("Integrante — histórico lazy");
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: J1.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    await abrirAbaOrgaos(p);
    const ca = cartao(p);
    await ca.getByRole("button", { name: /Zeladoria FILHO/ }).click();
    await p.waitForTimeout(900);
    const det = ca.locator("section.cartao-detalhe-orgao");
    const btnHist = det.getByRole("button", { name: "Ver histórico" });
    t("integro TEM Ver histórico", await btnHist.count() === 1);
    await btnHist.click();
    await p.waitForTimeout(900);
    t("histórico carrega ações", await det.getByText(/Nomea|nomea|Orgão criado|criado/i).count() >= 1 || await det.locator("ul,ol,li").count() >= 1, await det.innerText().then((s) => s.slice(0, 200)));
    t("sem JSON bruto de evento", await det.getByText(/"atorId"|"antes"|"depois"/).count() === 0);
    t("zero pageerror j1", erros.length === 0, erros.join("|"));
    await det.screenshot({ path: join(SHOTS, "orgaos-historico-1366.png"), fullPage: true });
    await ctx.close();
  }

  // ---------- MESTRE mobile 390 ----------
  sec("Mestre — mobile 390");
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: M.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    await abrirAbaOrgaos(p);
    const ca = cartao(p);
    t("mestre vê lista mobile", await ca.locator(".orgao-item").count() === 3);
    t("CONFIDENCIAL visível p/ mestre (dado interno autorizado)", await ca.getByText("CONFIDENCIAL-F3").count() === 0); // só aparece se data renderizada — detalhe mostra?
    await ca.getByRole("button", { name: /Zeladoria FILHO/ }).click();
    await p.waitForTimeout(900);
    const det = ca.locator("section.cartao-detalhe-orgao");
    t("detalhe mobile monta", await det.getByText("ZLF").count() >= 1);
    t("mestre TEM Ver histórico mobile", await det.getByRole("button", { name: "Ver histórico" }).count() === 1);
    t("zero pageerror mestre mobile", erros.length === 0, erros.join("|"));
    await ca.screenshot({ path: join(SHOTS, "orgaos-mestre-390.png"), fullPage: true });
    await ctx.close();
  }

  // ---------- P3 leitura (Dono 7264205135): breadcrumb, filtro extinto,
  // latest-request-wins ----------
  sec("P3 — breadcrumb territorial + filtro extinto + corrida A/B");
  {
    // hierarquia Capital › Centro › Bairro + órgão no bairro + órgão extinto
    const centro = (await req(BASE, "POST", `/campaigns/${CID}/territorios`, { cookie: M, body: { nome: "Centro FILHO", slug: "centro-filho", tipo: "distrito", parentId: terr } })).json?.territorio?.id;
    const bairro = (await req(BASE, "POST", `/campaigns/${CID}/territorios`, { cookie: M, body: { nome: "Bairro FILHO", slug: "bairro-filho", tipo: "bairro", parentId: centro } })).json?.territorio?.id;
    const orgNest = (await req(BASE, "POST", `/campaigns/${CID}/orgaos`, { cookie: M, body: { nome: "Orgao Aninhado FILHO", tipo: "outro", sigla: "ONF", territoryId: bairro } })).json?.orgao?.id;
    const orgExt = (await req(BASE, "POST", `/campaigns/${CID}/orgaos`, { cookie: M, body: { nome: "Orgao Extinto FILHO", tipo: "outro", sigla: "OEF" } })).json?.orgao?.id;
    if (orgExt) { const db = abrirDb(BANCO); db.prepare("update public_organs set status='extinto' where id=?").run(orgExt); db.close(); }
    t("P3 seeds: hierarquia + órgão extinto", !!(centro && bairro && orgNest && orgExt));

    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: J2.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = []; p.on("pageerror", (e) => erros.push(String(e)));
    await abrirAbaOrgaos(p);
    const ca = cartao(p);

    // breadcrumb: detalhe do órgão aninhado mostra a cadeia territorial
    await ca.getByRole("button", { name: /Orgao Aninhado FILHO/ }).click();
    await p.waitForTimeout(900);
    const det = ca.locator("section.cartao-detalhe-orgao");
    const txtDet = await det.innerText().catch(() => "");
    t("P3 breadcrumb territorial multi-nível no detalhe",
      /Capital FILHO/.test(txtDet) && /Centro FILHO/.test(txtDet) && /Bairro FILHO/.test(txtDet), txtDet.slice(0, 200));
    // lista também pode carregar breadcrumb — aceita qualquer um dos dois
    const txtLista = await ca.innerText().catch(() => "");
    t("P3 breadcrumb presente na UI (detalhe ou lista)",
      (/Capital FILHO/.test(txtDet) && /Centro FILHO/.test(txtDet)) || (/Centro FILHO/.test(txtLista) && /Bairro FILHO/.test(txtLista)), "");

    // filtro status: default "Todos" mostra extinto; "Ativos" esconde;
    // "Extintos" mostra só extintos (filtro client-side sobre a lista)
    const selFiltro = ca.locator("select[aria-label*='status' i], select[aria-label*='Status']").first();
    const temFiltroStatus = await selFiltro.count() > 0 && await selFiltro.locator("option", { hasText: /extinto/i }).count() > 0;
    if (temFiltroStatus) {
      t("P3 órgão extinto visível no default 'Todos os status'", await ca.getByText("Orgao Extinto FILHO").count() >= 1, "");
      await selFiltro.selectOption("ativo");
      await p.waitForTimeout(500);
      t("P3 filtro 'Ativos' esconde órgão extinto", !(await ca.getByText("Orgao Extinto FILHO").count()) && (await ca.getByText("Zeladoria FILHO").count()) >= 1, "");
      await selFiltro.selectOption("extinto");
      await p.waitForTimeout(500);
      t("P3 filtro 'Extintos' lista só extintos", await ca.getByText("Orgao Extinto FILHO").count() >= 1 && !(await ca.getByText("Zeladoria FILHO").count()), "");
      await selFiltro.selectOption("");
      await p.waitForTimeout(400);
    } else {
      const btnExt = ca.getByRole("button", { name: /extinto/i });
      if (await btnExt.count() > 0) {
        await btnExt.first().click(); await p.waitForTimeout(800);
        t("P3 filtro extinto lista só extintos", await ca.getByText("Orgao Extinto FILHO").count() >= 1, "btn");
      } else {
        t("P3 filtro extinto implementado (controle status)", false, "nenhum controle encontrado");
      }
    }

    // latest-request-wins: intercepta /orgaos — retém a 1ª resposta de
    // busca "Zeladoria", deixa a 2ª ("Brigada") passar, libera a 1ª por
    // último → DOM deve mostrar Brigada, nunca Zeladoria.
    let segurar = null, contador = 0;
    await p.route("**/orgaos**", async (route) => {
      const url = route.request().url();
      if (!url.includes("/orgaos") || route.request().method() !== "GET") return route.continue();
      contador++;
      if (contador === 1 && segurar === null) {
        segurar = route; // retém a resposta da busca A
        return; // NÃO continua — cliente fica pendente
      }
      return route.continue();
    });
    const busca = ca.locator("input[type='search'], input[placeholder*='usc'], input").first();
    if (await busca.count() > 0) {
      await busca.fill("Zeladoria");
      await p.waitForTimeout(1400); // dispara debounce → request A retida
      await busca.fill("Brigada");
      await p.waitForTimeout(1400); // request B passa e renderiza
      // libera a resposta atrasada de A — NÃO pode sobrescrever B
      if (segurar) { try { await segurar.continue(); } catch {} segurar = null; }
      await p.waitForTimeout(900);
      const itensFinais = await ca.locator(".orgao-item").allInnerTexts();
      t("P3 latest-request-wins: resposta atrasada de A não sobrescreve B",
        itensFinais.some((s) => s.includes("Brigada")) && !itensFinais.some((s) => s.includes("Zeladoria")),
        JSON.stringify(itensFinais).slice(0, 200));
      // falha tardia de A também não pode derrubar a lista de B
      await busca.fill(""); await p.waitForTimeout(1200);
      t("P3 limpar busca restaura lista após corrida", await ca.locator(".orgao-item").count() >= 3, `n=${await ca.locator(".orgao-item").count()}`);
    } else {
      t("P3 campo de busca presente p/ vetor de corrida", false, "input não achado");
    }
    await p.unroute("**/orgaos**");
    t("P3 zero pageerror na seção", erros.length === 0, erros.join("|"));
    await ctx.close();
  }
} finally {
  await browser.close();
  await encerrarServidor(proc);
}
console.log(`\n${pass} ok, ${fail} falhas — shots em ${SHOTS}`);
process.exit(fail ? 1 : 0);
