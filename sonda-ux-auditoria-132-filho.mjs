// FILHO — sonda da auditoria transversal de UX (#132 ordem 7244726103).
// Percorre fluxos prioritários de Mestre / Jogador / Espectador nos 3
// viewports da ordem (1366×768, 768×1024, 390×844) e mede: cliques por
// tarefa, feedback de ação, estados vazio/loading/erro, densidade
// (rolagem), console errors. Capturas em _evidencias/ux-auditoria/.
// Read-only sobre o produto — não altera produção.
import { chromium } from "playwright";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import crypto from "node:crypto";
import {
  prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario,
  req, sessao, abrirDb, encerrarServidor,
} from "./teste-base.mjs";
import { hashSenha } from "./servidor/dist/lib/password.js";

const DIR = mkdtempSync(join(tmpdir(), "mrpg-ux-audit-filho-"));
const BANCO = join(DIR, "mestre-rpg.db");
const SHOTS = join(process.cwd(), "_evidencias", "ux-auditoria");
mkdirSync(SHOTS, { recursive: true });
await prepararBanco(BANCO);
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
await esperarSaudavel(BASE, proc);

const VIEWPORTS = [
  ["d1366", { width: 1366, height: 768 }],
  ["t768", { width: 768, height: 1024 }],
  ["m390", { width: 390, height: 844, isMobile: true, hasTouch: true }],
];
const achados = [];
const nota = (viewport, persona, fluxo, categoria, detalhe) => {
  achados.push({ viewport, persona, fluxo, categoria, detalhe });
  console.log(`  [achado] ${viewport}/${persona}/${fluxo}: ${categoria} — ${detalhe}`);
};

const browser = await chromium.launch();
try {
  const c = await criarCenario(BASE, BANCO, { campanha: "Campanha UX Audit FILHO" });
  const CID = c.campId, M = c.cookieMestre;
  const J1 = c.jogadores.jogador1.cookie;
  const NOME = "Campanha UX Audit FILHO";

  // espectador via SQL + sessão (mesmo padrão da suíte F3)
  const agora = Date.now();
  const uidEsp = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
      .run(uidEsp, "ux_esp", "Esp UX", await hashSenha("senha-jogador-123"), agora, agora);
    db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'espectador','ativo',?,?,?)")
      .run(crypto.randomUUID(), CID, uidEsp, agora, agora, agora);
    db.close();
  }
  const cookieEsp = sessao(BANCO, uidEsp);

  // personagem do jogador + dados civis p/ fluxo
  const charJ1 = (await req(BASE, "POST", `/campaigns/${CID}/characters`, { cookie: J1, body: { name: "Audit PJ" } })).json?.personagem?.id;

  async function contexto(cookie, vp) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.isMobile, hasTouch: !!vp.hasTouch });
    const valor = cookie.split("=")[1];
    await ctx.addCookies([{ name: "mestre_rpg_session", value: valor, url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    const falhas = [];
    p.on("pageerror", (e) => erros.push("PE:" + String(e).slice(0, 100)));
    p.on("console", (m) => { if (m.type() === "error") erros.push("CE:" + m.text().slice(0, 100)); });
    p.on("response", (r) => { if (r.status() >= 400) falhas.push(`${r.status()} ${r.url().replace(BASE, "")}`); });
    return { ctx, p, erros, falhas };
  }
  const shot = (p, n) => p.screenshot({ path: join(SHOTS, `${n}.png`) }).catch(() => {});
  async function entrarCampanha(p, nome = NOME) {
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click().catch(() => {});
    await p.waitForTimeout(900);
    await p.getByText(nome, { exact: true }).first().click().catch(() => {});
    await p.waitForTimeout(1400);
  }
  async function metricas(p) {
    return p.evaluate(() => ({
      scrollH: document.documentElement.scrollHeight,
      clientH: document.documentElement.clientHeight,
      overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
      rolavel: document.documentElement.scrollHeight > document.documentElement.clientHeight + 40,
      botoes: [...document.querySelectorAll("button")].filter((b) => b.getBoundingClientRect().width > 0).length,
      textosAjuda: document.querySelectorAll("[class*=dica],[class*=ajuda],[class*=hint]").length,
    }));
  }

  // ============ MESTRE ============
  for (const [tag, vp] of VIEWPORTS) {
    const { ctx, p, erros, falhas } = await contexto(M, vp);
    // fluxo: painel → campanhas → campanha → abas mestre
    await p.goto(BASE, { waitUntil: "networkidle" });
    await shot(p, `${tag}-m-01-painel`);
    const mPainel = await metricas(p);
    if (mPainel.rolavel) nota(tag, "mestre", "painel", "densidade", `scrollH=${mPainel.scrollH} vs clientH=${mPainel.clientH}`);

    await entrarCampanha(p);
    await shot(p, `${tag}-m-02-campanha`);
    const mCamp = await metricas(p);
    if (mCamp.overflowX) nota(tag, "mestre", "campanha", "layout", `overflowX scrollW>clientW`);

    // varre abas visíveis do mestre
    const abas = await p.locator(".abas button, [role=tab]").allInnerTexts().catch(() => []);
    for (const aba of abas.slice(0, 10)) {
      const nome = aba.trim();
      if (!nome) continue;
      const btn = p.locator(".abas button", { hasText: nome }).first();
      if (!(await btn.count())) continue;
      await btn.click().catch(() => {});
      await p.waitForTimeout(1100);
      const slug = nome.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-");
      await shot(p, `${tag}-m-aba-${slug}`);
      const mm = await metricas(p);
      if (mm.overflowX) nota(tag, "mestre", `aba:${nome}`, "layout", "overflow horizontal");
      if (mm.rolavel && mm.scrollH > mm.clientH * 2.2) nota(tag, "mestre", `aba:${nome}`, "densidade", `scrollH=${mm.scrollH} (${(mm.scrollH / mm.clientH).toFixed(1)}x viewport)`);
      // estado vazio visível?
      const vazio = await p.locator("text=/nenhum|nenhuma|vazio|sem registros|nada por aqui/i").count().catch(() => 0);
      if (vazio) nota(tag, "mestre", `aba:${nome}`, "estado-vazio", `${vazio} ocorrência(s) de texto de vazio`);
    }
    if (erros.length) nota(tag, "mestre", "geral", "erro-console", erros.slice(0, 3).join(" | "));
    if (falhas.length) nota(tag, "mestre", "geral", "resposta-http", [...new Set(falhas)].slice(0, 4).join(" | "));
    await ctx.close();
  }

  // ============ JOGADOR ============
  for (const [tag, vp] of VIEWPORTS) {
    const { ctx, p, erros, falhas } = await contexto(J1, vp);
    await p.goto(BASE, { waitUntil: "networkidle" });
    await shot(p, `${tag}-j-01-painel`);
    await entrarCampanha(p);
    await shot(p, `${tag}-j-02-campanha`);

    // fichas do jogador → abre a ficha → abas internas
    const abas = await p.locator(".abas button, [role=tab]").allInnerTexts().catch(() => []);
    for (const aba of abas.slice(0, 10)) {
      const nome = aba.trim();
      if (!nome) continue;
      const btn = p.locator(".abas button", { hasText: nome }).first();
      if (!(await btn.count())) continue;
      await btn.click().catch(() => {});
      await p.waitForTimeout(1100);
      const slug = nome.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-");
      await shot(p, `${tag}-j-aba-${slug}`);
      const mm = await metricas(p);
      if (mm.overflowX) nota(tag, "jogador", `aba:${nome}`, "layout", "overflow horizontal");
      if (mm.rolavel && mm.scrollH > mm.clientH * 2.5) nota(tag, "jogador", `aba:${nome}`, "densidade", `scrollH=${mm.scrollH}`);
    }
    // abre ficha do personagem (garante aba Personagens ativa antes)
    const abaPers = p.locator(".abas button", { hasText: "Personagens" }).first();
    if (await abaPers.count()) { await abaPers.click().catch(() => {}); await p.waitForTimeout(1200); }
    const linha = p.locator("tr", { hasText: "Audit PJ" }).first();
    if (await linha.count()) {
      await linha.click().catch(() => {});
      await p.waitForTimeout(1400);
      await shot(p, `${tag}-j-03-ficha`);
      const mf = await metricas(p);
      if (mf.overflowX) nota(tag, "jogador", "ficha", "layout", "overflow horizontal");
      if (mf.rolavel && mf.scrollH > mf.clientH * 3) nota(tag, "jogador", "ficha", "densidade", `scrollH=${mf.scrollH} (${(mf.scrollH / mf.clientH).toFixed(1)}x)`);
      // sub-abas da ficha
      const subAbas = await p.locator("[role=tab], .abas button").allInnerTexts().catch(() => []);
      for (const sub of [...new Set(subAbas.map((s) => s.trim()).filter(Boolean))].slice(0, 8)) {
        const b2 = p.locator("[role=tab], .abas button", { hasText: sub }).first();
        if (!(await b2.count())) continue;
        await b2.click().catch(() => {});
        await p.waitForTimeout(1000);
        const slug = sub.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-");
        await shot(p, `${tag}-j-ficha-${slug}`);
      }
    } else {
      nota(tag, "jogador", "ficha", "fluxo", "linha do personagem 'Audit PJ' não encontrada na lista");
    }
    if (erros.length) nota(tag, "jogador", "geral", "erro-console", erros.slice(0, 3).join(" | "));
    if (falhas.length) nota(tag, "jogador", "geral", "resposta-http", [...new Set(falhas)].slice(0, 4).join(" | "));
    await ctx.close();
  }

  // ============ ESPECTADOR ============
  for (const [tag, vp] of VIEWPORTS) {
    const { ctx, p, erros, falhas } = await contexto(cookieEsp, vp);
    await p.goto(BASE, { waitUntil: "networkidle" });
    await shot(p, `${tag}-e-01-painel`);
    await entrarCampanha(p);
    await shot(p, `${tag}-e-02-campanha`);
    const abas = await p.locator(".abas button, [role=tab]").allInnerTexts().catch(() => []);
    nota(tag, "espectador", "abas", "info", `abas visíveis: ${abas.map((a) => a.trim()).filter(Boolean).join(", ") || "nenhuma"}`);
    for (const aba of abas.slice(0, 10)) {
      const nome = aba.trim();
      if (!nome) continue;
      const btn = p.locator(".abas button", { hasText: nome }).first();
      if (!(await btn.count())) continue;
      await btn.click().catch(() => {});
      await p.waitForTimeout(1000);
      const slug = nome.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-");
      await shot(p, `${tag}-e-aba-${slug}`);
      const mm = await metricas(p);
      if (mm.overflowX) nota(tag, "espectador", `aba:${nome}`, "layout", "overflow horizontal");
    }
    if (erros.length) nota(tag, "espectador", "geral", "erro-console", erros.slice(0, 3).join(" | "));
    if (falhas.length) nota(tag, "espectador", "geral", "resposta-http", [...new Set(falhas)].slice(0, 4).join(" | "));
    await ctx.close();
  }
} finally {
  await browser.close().catch(() => {});
  await encerrarServidor(proc).catch(() => {});
}
console.log("\n===== ACHADOS DA SONDA =====");
achados.forEach((a) => console.log(JSON.stringify(a)));
console.log("shots em", SHOTS);
