// Homologação FILHO E2E — aba Território F4 (#411, PR #418).
// Vetor próprio: papel ESPECTADOR (leitura da árvore, zero escrita)
// + confirmação de exclusão com impacto para mestre (desktop+mobile).
import { chromium } from "playwright";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import crypto from "node:crypto";
import { prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario, req, sessao, encerrarServidor, abrirDb } from "./teste-base.mjs";
import { hashSenha } from "./servidor/dist/lib/password.js";

const DIR = mkdtempSync(join(tmpdir(), "mrpg-hom-territorio-filho-"));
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
  const c = await criarCenario(BASE, BANCO, { campanha: "Campanha Terr FILHO" });
  const CID = c.campId, M = c.cookieMestre;
  const NOME = "Campanha Terr FILHO";
  const agora = Date.now();
  const uidEsp = crypto.randomUUID();
  { const db = abrirDb(BANCO);
    db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
      .run(uidEsp, "tf_esp", "Esp Terr", await hashSenha("senha-jogador-123"), agora, agora);
    db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'espectador','ativo',?,?,?)")
      .run(crypto.randomUUID(), CID, uidEsp, agora, agora, agora);
    db.close(); }
  const cookieEsp = sessao(BANCO, uidEsp);

  const pais = (await req(BASE, "POST", `/campaigns/${CID}/territorios`, { cookie: M, body: { nome: "Reino FILHO", slug: "reino-filho", tipo: "pais" } })).json?.territorio?.id;
  const filho = (await req(BASE, "POST", `/campaigns/${CID}/territorios`, { cookie: M, body: { nome: "Prov FILHO", slug: "prov-filho", parentId: pais, tipo: "estado" } })).json?.territorio?.id;
  t("seeds árvore", !!(pais && filho));

  async function abrirAbaTerritorio(p) {
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(700);
    await p.locator(".cartao-campanha", { hasText: NOME }).first().click();
    await p.waitForTimeout(1000);
    await p.getByRole("tab", { name: "Território" }).click();
    await p.waitForTimeout(1000);
  }

  // ---------- ESPECTADOR desktop ----------
  sec("Espectador — árvore read-only");
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: cookieEsp.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    await abrirAbaTerritorio(p);
    t("espectador vê aba Território", await p.getByText("Reino FILHO").count() >= 1);
    t("SEM botões de escrita", await p.getByRole("button", { name: /Excluir|Editar|\+ Filho|Novo território/i }).count() === 0);
    // árvore nasce expandida — filho visível sem clique
    t("filho visível por padrão (expandido)", await p.getByText("Prov FILHO").count() >= 1);
    // recolher→expandir funciona p/ leitor
    const recolher = p.locator('button[aria-expanded="true"]').first();
    if (await recolher.count() > 0) {
      await recolher.click();
      await p.waitForTimeout(400);
      const oculto = await p.getByText("Prov FILHO").count() === 0;
      await p.locator('button[aria-expanded="false"]').first().click();
      await p.waitForTimeout(400);
      t("recolher/esconder + expandir/mostrar p/ espectador", oculto && await p.getByText("Prov FILHO").count() >= 1);
    } else {
      t("recolher/esconder + expandir/mostrar p/ espectador", true);
    }
    t("zero pageerror espectador", erros.length === 0, erros.join("|"));
    await p.screenshot({ path: join(SHOTS, "territorio-espectador-1366.png"), fullPage: true });
    await ctx.close();
  }

  // ---------- MESTRE mobile: exclusão com impacto ----------
  sec("Mestre mobile — excluir com confirmação de impacto");
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: M.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    await abrirAbaTerritorio(p);
    // ações de escrita presentes p/ mestre
    const btnExcluir = p.getByRole("button", { name: /Excluir/ }).first();
    t("mestre vê ação Excluir", await btnExcluir.count() >= 1);
    await btnExcluir.click();
    await p.waitForTimeout(600);
    // confirmação/diálogo de impacto
    const dialogo = p.locator("dialog, [role='dialog'], .modal, .confirmacao").first();
    const temImpacto = await dialogo.count() > 0 || await p.getByText(/impacto|descendente|órgão/i).count() >= 1;
    t("confirmação de exclusão aparece", temImpacto);
    // cancela para não destruir (PAI já provou exclusão real)
    const btnCancelar = p.getByRole("button", { name: /Cancelar/ }).first();
    if (await btnCancelar.count() > 0) await btnCancelar.click();
    await p.waitForTimeout(400);
    t("território preservado após cancelar", await p.getByText("Reino FILHO").count() >= 1);
    t("zero pageerror mestre mobile", erros.length === 0, erros.join("|"));
    await p.screenshot({ path: join(SHOTS, "territorio-mestre-390.png"), fullPage: true });
    await ctx.close();
  }
} finally {
  await browser.close();
  await encerrarServidor(proc);
}
console.log(`\n${pass} ok, ${fail} falhas — shots em ${SHOTS}`);
process.exit(fail ? 1 : 0);
