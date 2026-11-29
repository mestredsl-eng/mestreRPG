// FILHO — micro-sonda de feedback de ação (#132 auditoria UX).
// Mede o que o usuário VÊ após ações reais: anotação no Diário (mestre),
// território novo (mestre) e edição de anotação (jogador). Registra
// presença de confirmação visual, tempo até feedback e passos (cliques).
import { chromium } from "playwright";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario,
  req, encerrarServidor,
} from "./teste-base.mjs";

const DIR = mkdtempSync(join(tmpdir(), "mrpg-ux-feedback-"));
const BANCO = join(DIR, "mestre-rpg.db");
const SHOTS = join(process.cwd(), "_evidencias", "ux-auditoria");
mkdirSync(SHOTS, { recursive: true });
await prepararBanco(BANCO);
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
await esperarSaudavel(BASE, proc);

const browser = await chromium.launch();
const rel = [];
const nota = (fluxo, detalhe) => { rel.push({ fluxo, ...detalhe }); console.log("  •", fluxo, JSON.stringify(detalhe)); };

try {
  const c = await criarCenario(BASE, BANCO, { campanha: "Campanha FB FILHO" });
  const CID = c.campId, M = c.cookieMestre, J1 = c.jogadores.jogador1.cookie;
  const NOME = "Campanha FB FILHO";

  async function contexto(cookie) {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: cookie.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    return { ctx, p };
  }
  async function entrar(p) {
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(800);
    await p.getByText(NOME, { exact: true }).first().click();
    await p.waitForTimeout(1300);
  }
  // detecta elementos de feedback visíveis após ação
  const feedbackVisivel = (p) => p.evaluate(() => {
    const sels = [".toast", "[role=status]", "[role=alert]", ".aviso", ".feedback", ".estado-feedback", ".notificacao"];
    const achados = [];
    for (const s of sels) for (const el of document.querySelectorAll(s)) {
      const r = el.getBoundingClientRect();
      const txt = (el.textContent || "").trim();
      if (r.width > 0 && r.height > 0 && txt) achados.push(`${s}:"${txt.slice(0, 60)}"`);
    }
    return achados;
  });

  // ---- MESTRE: criar anotação no Diário (aba mestre) ----
  {
    const { ctx, p } = await contexto(M);
    await entrar(p);
    let cliques = 0;
    const clk = async (loc) => { await loc.click(); cliques++; await p.waitForTimeout(400); };
    await clk(p.locator(".abas button", { hasText: "Diário" }).first());
    // aba interna mestre
    const abaMestre = p.locator("button", { hasText: /^Mestre|Notas do mestre|Planejamento/i }).first();
    if (await abaMestre.count()) await clk(abaMestre);
    const btnNova = p.getByRole("button", { name: /nova|nova anotação|adicionar/i }).first();
    if (await btnNova.count()) {
      await clk(btnNova);
      const titulo = p.getByPlaceholder("Título").first();
      if (await titulo.count()) { await titulo.fill("Anotação FB FILHO"); cliques++; }
      const conteudo = p.getByPlaceholder("Conteúdo").first();
      if (await conteudo.count()) { await conteudo.fill("Texto de teste de feedback."); cliques++; }
      const t0 = Date.now();
      await clk(p.getByRole("button", { name: /salvar/i }).first());
      await p.waitForTimeout(1600);
      const fb = await feedbackVisivel(p);
      const naLista = await p.getByText("Anotação FB FILHO").count();
      nota("mestre/diario-criar", { cliques, msAteFeedback: Date.now() - t0, feedback: fb, notaVisivelNaLista: naLista > 0 });
      await p.screenshot({ path: join(SHOTS, "fb-mestre-diario.png") });
    } else nota("mestre/diario-criar", { cliques, erro: "botão nova anotação não achado" });
    await ctx.close();
  }

  // ---- MESTRE: criar território (F4) ----
  {
    const { ctx, p } = await contexto(M);
    await entrar(p);
    let cliques = 0;
    const clk = async (loc) => { await loc.click(); cliques++; await p.waitForTimeout(500); };
    await clk(p.locator(".abas button", { hasText: "Território" }).first());
    await p.waitForTimeout(900);
    const btnNovo = p.getByRole("button", { name: /novo|adicionar|criar/i }).first();
    if (await btnNovo.count()) {
      await clk(btnNovo);
      const nome = p.getByLabel(/nome/i).first();
      if (await nome.count()) { await nome.fill("Território FB"); cliques++; }
      const slug = p.getByLabel(/slug/i).first();
      if (await slug.count()) { await slug.fill("territorio-fb"); cliques++; }
      const t0 = Date.now();
      await clk(p.getByRole("button", { name: /salvar|criar|confirmar|adicionar/i }).first());
      await p.waitForTimeout(1600);
      const fb = await feedbackVisivel(p);
      const naTela = await p.getByText("Território FB").count();
      nota("mestre/territorio-criar", { cliques, msAteFeedback: Date.now() - t0, feedback: fb, itemVisivel: naTela > 0 });
      await p.screenshot({ path: join(SHOTS, "fb-mestre-territorio.png") });
    } else nota("mestre/territorio-criar", { cliques, erro: "botão novo território não achado" });
    await ctx.close();
  }

  // ---- JOGADOR: anotar no Diário próprio ----
  {
    const { ctx, p } = await contexto(J1);
    await entrar(p);
    let cliques = 0;
    const clk = async (loc) => { await loc.click(); cliques++; await p.waitForTimeout(400); };
    await clk(p.locator(".abas button", { hasText: "Diário" }).first());
    const btnNova = p.getByRole("button", { name: /nova|adicionar/i }).first();
    if (await btnNova.count()) {
      await clk(btnNova);
      const titulo = p.getByPlaceholder("Título").first();
      if (await titulo.count()) { await titulo.fill("Nota do Jogador FB"); cliques++; }
      const t0 = Date.now();
      await clk(p.getByRole("button", { name: /salvar/i }).first());
      await p.waitForTimeout(1600);
      const fb = await feedbackVisivel(p);
      const naLista = await p.getByText("Nota do Jogador FB").count();
      nota("jogador/diario-criar", { cliques, msAteFeedback: Date.now() - t0, feedback: fb, notaVisivelNaLista: naLista > 0 });
      await p.screenshot({ path: join(SHOTS, "fb-jogador-diario.png") });
    } else nota("jogador/diario-criar", { cliques, erro: "botão nova anotação não achado" });
    await ctx.close();
  }
} finally {
  await browser.close().catch(() => {});
  await encerrarServidor(proc).catch(() => {});
}
console.log("relatório em", SHOTS);
