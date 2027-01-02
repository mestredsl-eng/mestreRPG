// Homologação UI — diretório de Personagens usa cursor keyset e carrega
// somente 100 registros por chamada; "Carregar mais" anexa a página seguinte.
import crypto from "node:crypto";
import { chromium } from "playwright";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, encerrarServidor, limparDir,
  selecionarAbaCampanha,
} from "./teste-base.mjs";

const DIR = dirTeste("522-personagens-paginacao-ui");
const BANCO = `${DIR}/mestre-rpg.db`;
const PORTA = await portaLivre();
const BASE = `http://127.0.0.1:${PORTA}`;
let proc;
let browser;
let pass = 0;
let fail = 0;
const t = (nome, ok, detalhe = "") => {
  if (ok) { pass++; console.log("  ok", nome); }
  else { fail++; console.log("  FALHOU", nome, detalhe); }
};

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: `${DIR}/arquivos`, backups: `${DIR}/backups` });
  proc.stderr.on("data", () => {});
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, {
    campanha: "Campanha Personagens Paginação",
    ficha: false,
    personagemMestre: false,
  });
  const db = abrirDb(BANCO);
  try {
    const agora = Date.now();
    const inserir = db.prepare(`insert into characters
      (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?)`);
    const transacao = db.transaction(() => {
      for (let i = 1; i <= 105; i += 1) {
        inserir.run(
          crypto.randomUUID(), c.campId, c.membMestre, null,
          `Habitante de teste ${String(i).padStart(3, "0")}`,
          JSON.stringify({}), JSON.stringify({}), "aprovada", 1, agora + i, agora + i,
        );
      }
    });
    transacao();
  } finally {
    db.close();
  }

  browser = await chromium.launch();
  const cx = await browser.newContext();
  const token = decodeURIComponent(c.cookieMestre.split("=").slice(1).join("="));
  await cx.addCookies([{ name: "mestre_rpg_session", value: token, url: BASE }]);
  const page = await cx.newPage({ viewport: { width: 1366, height: 900 } });
  const errosPagina = [];
  page.on("pageerror", (e) => errosPagina.push(e.message));

  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Campanhas" }).first().click();
  await page.locator(".cartao-campanha", { hasText: "Campanha Personagens Paginação" }).first().click();
  await page.locator(".abas").waitFor({ timeout: 15000 });
  await selecionarAbaCampanha(page, "Personagens");

  const linhas = page.locator("table.tabela tbody tr");
  await linhas.first().waitFor({ timeout: 15000 });
  t("primeira carga limita a tabela a 100 personagens", await linhas.count() === 100, `linhas=${await linhas.count()}`);
  const botaoMais = page.getByRole("button", { name: "Carregar mais personagens" });
  t("há ação explícita para carregar a próxima página", await botaoMais.count() === 1);

  // XP em lote precisa buscar todas as páginas independentemente da página
  // visível do diretório; filtros sem resultados não podem esconder a ação.
  const busca = page.getByRole("searchbox", { name: "Buscar personagem" });
  await busca.fill("nenhum personagem com este nome");
  await page.waitForFunction(() =>
    document.body.innerText.includes("Nenhum personagem corresponde à busca.")
      && document.querySelectorAll("table.tabela tbody tr").length === 0,
  null, { timeout: 15000 });

  const botaoXp = page.getByRole("button", { name: "XP em lote" });
  t("ação XP em lote continua disponível com busca sem resultados", await botaoXp.count() === 1);
  await botaoXp.click();
  const modalXp = page.getByRole("dialog", { name: "Conceder XP em lote" });
  await modalXp.waitFor({ timeout: 15000 });
  const itensXp = page.locator(".xp-lote-item");
  await page.waitForFunction(() => document.querySelectorAll(".xp-lote-item").length === 105, null, { timeout: 15000 });
  t("XP em lote inclui personagens além da primeira página", await itensXp.count() === 105,
    `itens=${await itensXp.count()}`);
  const textoXp = await itensXp.allTextContents();
  t("XP em lote inclui o primeiro e o último registro da população", 
    textoXp.some((x) => x.includes("Habitante de teste 001"))
      && textoXp.some((x) => x.includes("Habitante de teste 105")));
  await page.keyboard.press("Escape");
  await modalXp.waitFor({ state: "detached", timeout: 5000 });
  t("foco retorna ao botão que abriu XP em lote", await botaoXp.evaluate((el) => el === document.activeElement));

  await busca.fill("");
  await page.waitForFunction(() => document.querySelectorAll("table.tabela tbody tr").length === 100, null, { timeout: 15000 });
  await botaoMais.click();
  await page.waitForFunction(() => document.querySelectorAll("table.tabela tbody tr").length === 105, null, { timeout: 15000 });
  t("segunda página é anexada sem repetir os 100 primeiros", await linhas.count() === 105);
  t("botão desaparece quando não há mais páginas", await page.getByRole("button", { name: "Carregar mais personagens" }).count() === 0);
  t("nenhum erro de renderização", errosPagina.length === 0, errosPagina.join(" | "));
  await cx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`Personagens UI: ${pass} aprovadas; ${fail} falhas.`);
if (fail) process.exitCode = 1;
