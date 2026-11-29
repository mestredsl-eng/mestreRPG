// TDD FILHO — ciclo de vida NPC (#411 decisão Dono `7249498255`).
// Regressão Playwright+API: mestre cria NPC incompleto → abre ficha em
// edição; salva parcial permanece rascunho/privado; revelar/listar p/
// jogador falha; aprovação incompleta falha; completa → aprova+sela;
// personagem comum inalterado.
// Baseline esperado na main atual: FALHAS (NPC nasce "aprovada" —
// Personagens.tsx:326 + personagens.ts:560).
import { chromium } from "playwright";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario,
  req, encerrarServidor,
} from "./teste-base.mjs";

const DIR = mkdtempSync(join(tmpdir(), "mrpg-npc-ciclo-"));
const BANCO = join(DIR, "mestre-rpg.db");
const SHOTS = join(process.cwd(), "_evidencias", "npc-ciclo");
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
  const c = await criarCenario(BASE, BANCO, { campanha: "Campanha NPC FILHO" });
  const CID = c.campId, M = c.cookieMestre, J1 = c.jogadores.jogador1.cookie;
  const NOME = "Campanha NPC FILHO";
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${CID}${p}`, o);

  // template com campo OBRIGATÓRIO p/ testar aprovação incompleta
  sec("Setup — modelo com campo obrigatório");
  const tpl = await R("POST", "/sheet-templates", { cookie: M, body: { name: "Ficha NPC FILHO" } });
  const tplId = tpl.json?.modelo?.id ?? tpl.json?.id;
  const verId = tpl.json?.modelo?.versionId ?? tpl.json?.versionId;
  const estrutura = { versao: 1, secoes: [{ id: "s1", titulo: "Atributos", ordem: 0, campos: [
    { id: "for", label: "FOR", tipo: "inteiro", semantico: "habilidade", minimo: 1, maximo: 30, obrigatorio: true },
    { id: "bio", label: "História", tipo: "texto", obrigatorio: false },
  ] }], pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} } };
  await R("PUT", `/sheet-templates/${tplId}/versions/${verId}`, { cookie: M, body: { estrutura } });
  await R("POST", `/sheet-templates/${tplId}/publish`, { cookie: M, body: { versionId: verId } });
  t("modelo publicado", !!(tplId && verId), `tpl=${tplId} ver=${verId}`);

  // ---------- fluxo UI real: mestre cria NPC "Criar e preencher" ----------
  sec("UI — criar NPC abre ficha em edição");
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: M.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e).slice(0, 100)));
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(800);
    await p.getByText(NOME, { exact: true }).first().click();
    await p.waitForTimeout(1300);
    await p.locator(".abas button", { hasText: "Personagens" }).first().click();
    await p.waitForTimeout(1200);
    await p.getByRole("button", { name: "Novo personagem" }).click();
    await p.getByLabel("Nome do personagem").fill("NPC Incompleto FILHO");
    await p.locator(".formulario select").first().selectOption({ label: "Ficha NPC FILHO" });
    await p.locator(".formulario input[type=checkbox]").check(); // NPC
    await p.getByRole("button", { name: "Criar e preencher" }).click();
    await p.waitForTimeout(2500);
    const erroForm = await p.locator(".formulario .erro, .formulario [class*=erro]").allInnerTexts().catch(() => []);
    if (erroForm.length) console.log("  [erro form]", erroForm.join(" | "));
    await p.screenshot({ path: join(SHOTS, "npc-01-apos-criar.png") });
    // ficha deve abrir em modo edição (campo FOR visível/editável)
    const editando = await p.locator("input[value], input[type=number], textarea").count();
    const tituloNpc = await p.getByText("NPC Incompleto FILHO").count();
    t("ficha do NPC abre após criar", tituloNpc > 0, `titulo=${tituloNpc} campos=${editando}`);
    const emEdicao = await p.getByRole("button", { name: /salvar|concluir/i }).count();
    t("modo edição visível", emEdicao > 0, `botoes=${emEdicao}`);
    // badge de status não deve dizer "aprovado"
    const badgeAprov = await p.getByText(/aprovad/i).count();
    t("NPC NÃO nasce aprovado (badge ausente)", badgeAprov === 0, `badge=${badgeAprov}`);
    t("zero pageerror criar", erros.length === 0, erros.join("|"));

    // salva parcial (só nome/bio, sem FOR obrigatório)
    const salvar = p.getByRole("button", { name: /salvar/i }).first();
    if (await salvar.count()) {
      await salvar.click();
      await p.waitForTimeout(1800);
      await p.screenshot({ path: join(SHOTS, "npc-02-salvo-parcial.png") });
    }
    await ctx.close();
  }

  // ---------- asserts de backend via API ----------
  sec("API — ciclo de vida do NPC");
  // localiza o NPC criado
  let npcId = null, npcStatus = null;
  {
    const lista = await R("GET", "/characters", { cookie: M });
    const arr = lista.json?.personagens ?? lista.json?.characters ?? [];
    const npc = arr.find((x) => x.name === "NPC Incompleto FILHO");
    npcId = npc?.id;
    npcStatus = npc?.status;
  }
  t("NPC existe na lista do mestre", !!npcId, `id=${npcId}`);
  t("NPC criado como RASCUNHO (não aprovada)", /rascunho/.test(String(npcStatus)), `status=${npcStatus}`);

  // jogador não vê NPC rascunho
  {
    const listaJ = await R("GET", "/characters", { cookie: J1 });
    const arrJ = listaJ.json?.personagens ?? listaJ.json?.characters ?? [];
    t("jogador NÃO lista NPC rascunho", !arrJ.some((x) => x.id === npcId), `n=${arrJ.length}`);
    const det = await R("GET", `/characters/${npcId}`, { cookie: J1 });
    t("jogador detalhe NPC rascunho → 403/404", [403, 404].includes(det.status), String(det.status));
  }

  // tentar revelar NPC rascunho — flag pode gravar, mas é INERTE:
  // jogador continua sem acesso enquanto status != aprovada/reaberta (gate TG P2)
  if (npcId) {
    await R("POST", `/characters/${npcId}/npc-visibilidade`, { cookie: M, body: { visivel: true } });
    const detJRev = await R("GET", `/characters/${npcId}`, { cookie: J1 });
    t("revelar NPC rascunho → jogador segue 403 (flag inerte)", [403, 404].includes(detJRev.status), `${detJRev.status}`);

    // aprovação incompleta → deve falhar com erro específico
    let r = await R("PATCH", `/characters/${npcId}`, { cookie: M, body: { status: "aprovada" } });
    t("aprovar NPC incompleto → 4xx", r.status >= 400, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    const aindaRascunho = await R("GET", `/characters/${npcId}`, { cookie: M });
    t("permanece rascunho após aprovação negada", /rascunho/.test(String(aindaRascunho.json?.personagem?.status ?? aindaRascunho.json?.status)), JSON.stringify(aindaRascunho.json).slice(0, 120));

    // completa o obrigatório e aprova (campo `data` no envelope da API)
    r = await R("PATCH", `/characters/${npcId}`, { cookie: M, body: { status: "aprovada", data: { for: 12, bio: "Guardiao do posto" } } });
    t("aprovar NPC completo → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
    const detM = await R("GET", `/characters/${npcId}`, { cookie: M });
    t("NPC agora aprovada", /aprovada/.test(String(detM.json?.personagem?.status ?? detM.json?.status)), JSON.stringify(detM.json).slice(0, 120));

    // flag __npcVisivel foi gravada no passo anterior e agora está ATIVA
    // (status=aprovada): jogador deve ler — mesmo gate do PAI.
    const detJ = await R("GET", `/characters/${npcId}`, { cookie: J1 });
    t("NPC aprovado + revelado → jogador lê", detJ.status === 200, String(detJ.status));
    // revoga a flag → jogador perde acesso de novo
    await R("POST", `/characters/${npcId}/npc-visibilidade`, { cookie: M, body: { visivel: false } });
    const detJ2 = await R("GET", `/characters/${npcId}`, { cookie: J1 });
    t("NPC aprovado + ocultado → jogador 403", [403, 404].includes(detJ2.status), String(detJ2.status));
  }

  // personagem comum mantém comportamento
  sec("Regressão — personagem comum inalterado");
  const comum = await R("POST", "/characters", { cookie: J1, body: { name: "Comum FILHO", templateVersionId: verId } });
  const comumId = comum.json?.personagem?.id;
  t("personagem comum criado", !!comumId, String(comum.status));
  const detComum = await R("GET", `/characters/${comumId}`, { cookie: J1 });
  t("comum nasce rascunho (dono vê)", detComum.status === 200, String(detComum.status));
} finally {
  await browser.close().catch(() => {});
  await encerrarServidor(proc).catch(() => {});
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
