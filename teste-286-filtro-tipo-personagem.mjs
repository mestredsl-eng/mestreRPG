import { selecionarAbaCampanha } from "./teste-base.mjs";
// Smoke — decisão do Dono (v1.1.4): filtro de tipo de personagem na página
// Personagem, visão do Mestre (Todos / Jogadores / NPCs). Somente frontend:
// a classificação usa `isNpc` da relação real já autorizada — sem consulta
// extra, sem campo paralelo. Servidor isolado + Playwright.
import { chromium } from "playwright";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario, req, comDb, encerrarServidor, limparDir } from "./teste-base.mjs";

const DIR = mkdtempSync(join(tmpdir(), "mrpg-filtro-tipo-"));
const BANCO = join(DIR, "mestre-rpg.db");
await prepararBanco(BANCO);
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
proc.stderr.on("data", (d) => process.stderr.write(d));
await esperarSaudavel(BASE, proc);

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const browser = await chromium.launch();
try {
  const c = await criarCenario(BASE, BANCO, {
    campanha: "Campanha Filtro Tipo",
    jogadores: { jogador1: "filtro_j1" },
  });
  const CID = c.campId, M = c.cookieMestre, J1 = c.jogadores.jogador1.cookie;

  // ---- seeds via API (fluxo real) ----
  const alfa = await req(BASE, "POST", `/campaigns/${CID}/characters`, { cookie: J1, body: { name: "Filtro Alfa" } });
  const beta = await req(BASE, "POST", `/campaigns/${CID}/characters`, { cookie: J1, body: { name: "Filtro Beta" } });
  const verId = comDb(BANCO, (db) => db.prepare("select id from sheet_versions limit 1").get()?.id);
  const npc = await req(BASE, "POST", `/campaigns/${CID}/characters`, {
    cookie: M, body: { name: "Filtro Nzinga", templateVersionId: verId, isNpc: true },
  });
  t("seeds: 2 PCs + 1 NPC", alfa.status === 201 && beta.status === 201 && npc.status === 201 && npc.json?.personagem?.isNpc === true,
    `${alfa.status}/${beta.status}/${npc.status}`);

  async function abrirPersonagens(cookie) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: cookie.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(700);
    await p.locator(".cartao-campanha", { hasText: "Campanha Filtro Tipo" }).first().click();
    await p.waitForTimeout(1000);
    await p.getByRole("tab", { name: /Personagens/ }).click();
    await p.waitForTimeout(1000);
    return { ctx, p, erros };
  }
  const linhas = (p) => p.locator("tbody tr");
  const temLinha = (p, nome) => p.locator("tr", { hasText: nome }).count();

  // ---------- DESKTOP — mestre ----------
  {
    const { ctx, p, erros } = await abrirPersonagens(M);
    sec("Mestre — filtro de tipo");
    const sel = p.getByLabel("Filtrar por tipo");
    t("filtro de tipo presente para o mestre", await sel.count() === 1);
    const opcoes = await sel.locator("option").allInnerTexts();
    t("opções Todos/Jogadores/NPCs", JSON.stringify(opcoes.map((o) => o.trim())) === JSON.stringify(["Todos", "Jogadores", "NPCs"]), JSON.stringify(opcoes));

    // padrão "Todos": PC do mestre + PCs do J1 + NPC
    t("Todos mostra PCs e NPC", (await temLinha(p, "Filtro Alfa")) === 1 && (await temLinha(p, "Filtro Beta")) === 1
      && (await temLinha(p, "Filtro Nzinga")) === 1 && (await temLinha(p, "Mestre Herói")) === 1);

    await sel.selectOption("jogador");
    await p.waitForTimeout(300);
    t("Jogadores oculta NPC", (await temLinha(p, "Filtro Nzinga")) === 0
      && (await temLinha(p, "Filtro Alfa")) === 1 && (await temLinha(p, "Filtro Beta")) === 1
      && (await temLinha(p, "Mestre Herói")) === 1);
    t("Jogadores não exibe badge NPC", (await p.locator("tbody .badge-npc").count()) === 0);

    await sel.selectOption("npc");
    await p.waitForTimeout(300);
    t("NPCs mostra somente NPC", (await temLinha(p, "Filtro Nzinga")) === 1
      && (await temLinha(p, "Filtro Alfa")) === 0 && (await temLinha(p, "Mestre Herói")) === 0);
    t("NPCs exibe badge NPC", (await p.locator("tbody .badge-npc").count()) === 1);

    // combinação com busca por nome
    const busca = p.getByLabel("Buscar personagem");
    await busca.fill("Alfa");
    await p.waitForTimeout(300);
    t("NPCs + busca 'Alfa' zera", (await linhas(p).count()) === 0
      && (await p.getByText("Nenhum personagem corresponde à busca.").count()) > 0);
    await sel.selectOption("jogador");
    await p.waitForTimeout(300);
    t("Jogadores + busca 'Alfa' acha o PC", (await linhas(p).count()) === 1 && (await temLinha(p, "Filtro Alfa")) === 1);
    await busca.fill("Nzinga");
    await p.waitForTimeout(300);
    t("Jogadores + busca 'Nzinga' zera", (await linhas(p).count()) === 0);
    await busca.fill("");
    await sel.selectOption("");
    await p.waitForTimeout(300);
    t("voltar a Todos restaura a lista", (await temLinha(p, "Filtro Nzinga")) === 1 && (await temLinha(p, "Filtro Alfa")) === 1);

    t("sem pageerror no mestre", erros.length === 0, erros.join(" | ").slice(0, 200));
    await ctx.close();
  }

  // ---------- DESKTOP — jogador (sem filtro) ----------
  {
    const { ctx, p, erros } = await abrirPersonagens(J1);
    sec("Jogador — filtro ausente");
    t("jogador não vê filtro de tipo", await p.getByLabel("Filtrar por tipo").count() === 0);
    // jogador vê os próprios PCs; NPC oculto (rascunho) não aparece
    t("jogador vê somente seus PCs", (await temLinha(p, "Filtro Alfa")) === 1 && (await temLinha(p, "Filtro Beta")) === 1
      && (await temLinha(p, "Filtro Nzinga")) === 0 && (await temLinha(p, "Mestre Herói")) === 0);
    t("sem pageerror no jogador", erros.length === 0, erros.join(" | ").slice(0, 200));
    await ctx.close();
  }
} finally {
  await browser.close();
  await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} passou, ${fail} falhou`);
process.exit(fail ? 1 : 0);
