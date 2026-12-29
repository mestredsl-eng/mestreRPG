// Homologação UI — Biblioteca de Arquivos carrega 50 itens por página
// e oferece continuação explícita em vez de aguardar todos os registros.
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, encerrarServidor, limparDir,
  selecionarAbaCampanha,
} from "./teste-base.mjs";

const DIR = dirTeste("522-arquivos-paginacao-ui");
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

const lugaresSrc = readFileSync(new URL("./site/src/paginas/Lugares.tsx", import.meta.url), "utf8");
t("Editor cartográfico busca somente a primeira página de imagens ao abrir",
  lugaresSrc.includes("api.listarImagensMapa(campaignId, {")
    && lugaresSrc.includes("limite: 50")
    && !lugaresSrc.includes("do {")
    && !lugaresSrc.includes("while (cursor)"));
t("Editor cartográfico guarda o cursor da próxima página de imagens",
  lugaresSrc.includes("setCursorImagensMapa(nextCursor)"));
t("páginas adicionais de imagens são buscadas por callback separado",
  lugaresSrc.includes("const carregarMaisImagensMapa = useCallback")
    && lugaresSrc.includes("cursor: cursorImagensMapa"));
t("Editor cartográfico mostra botão explícito para carregar mais imagens",
  lugaresSrc.includes("Carregar mais imagens de mapa")
    && lugaresSrc.includes("onClick={() => void carregarMaisImagensMapa()}"));
t("respostas de imagens atrasadas são invalidadas ao fechar o editor ou mudar busca",
  lugaresSrc.includes("geracaoImagensMapa.current")
    && lugaresSrc.includes("if (geracao !== geracaoImagensMapa.current) return;"));
t("pistas resolvem lugar associado fora das páginas mesmo sem conexões carregadas",
  lugaresSrc.includes("if (caminhos.length === 0 && marcadoresNarrativos.length === 0) return;")
    && lugaresSrc.includes("...marcadoresNarrativos.map((marcador) => marcador.placeId)")
    && !lugaresSrc.includes("!souMestre || caminhos.length === 0) return;"));


try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: `${DIR}/arquivos`, backups: `${DIR}/backups` });
  proc.stderr.on("data", () => {});
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, {
    campanha: "Campanha Arquivos Paginação UI",
    ficha: false,
    personagemMestre: false,
  });
  const db = abrirDb(BANCO);
  try {
    const agora = Date.now();
    const insert = db.prepare(`insert into files
      (id,campaign_id,folder_path,folder_id,display_name,description,category,status,
       storage_name,file_name,mime_type,size_bytes,uploaded_by,visibility,recipients,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const seed = db.transaction(() => {
      for (let i = 1; i <= 105; i += 1) {
        const id = crypto.randomUUID();
        insert.run(
          id, c.campId, "/", null,
          `Arquivo da UI ${String(i).padStart(3, "0")}`, null, "documentos",
          "aprovado", null, `arquivo-${i}.txt`, "text/plain", 1,
          c.adminId, "publica", null, agora + i, agora + i,
        );
      }
    });
    seed();
  } finally {
    db.close();
  }

  browser = await chromium.launch();
  const cx = await browser.newContext();
  const token = decodeURIComponent(c.cookieMestre.split("=").slice(1).join("="));
  await cx.addCookies([{ name: "mestre_rpg_session", value: token, url: BASE }]);
  const page = await cx.newPage({ viewport: { width: 1366, height: 900 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto(BASE, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Campanhas" }).first().click();
  await page.locator(".cartao-campanha", { hasText: "Campanha Arquivos Paginação UI" }).first().click();
  await page.locator(".abas").waitFor({ timeout: 15000 });
  await page.getByRole("tab", { name: "Arquivos" }).click();

  const itens = page.locator(".biblioteca-lista > ul.lista-anotacoes > li");
  // A lista é DESC por createdAt/id: o registro 105 abre a primeira página,
  // enquanto o 001 fica para a terceira página (não é item perdido).
  await page.getByText("Arquivo da UI 105", { exact: true }).waitFor({ timeout: 15000 });
  t("primeira carga renderiza só 50 arquivos", await itens.count() === 50, `itens=${await itens.count()}`);
  t("ordenação DESC começa pelo registro mais recente",
    await page.getByText("Arquivo da UI 105", { exact: true }).count() === 1
      && await page.getByText("Arquivo da UI 001", { exact: true }).count() === 0);
  const mais = page.getByRole("button", { name: "Carregar mais arquivos" });
  t("botão de continuar aparece quando há cursor", await mais.count() === 1);

  await mais.click();
  await page.waitForFunction(() => document.querySelectorAll(".biblioteca-lista > ul.lista-anotacoes > li").length === 100, null, { timeout: 10000 });
  t("segunda página anexa 50 arquivos sem duplicar", await itens.count() === 100);
  t("registro 001 permanece fora das duas primeiras páginas",
    await page.getByText("Arquivo da UI 001", { exact: true }).count() === 0);

  await page.getByRole("button", { name: "Carregar mais arquivos" }).click();
  await page.waitForFunction(() => document.querySelectorAll(".biblioteca-lista > ul.lista-anotacoes > li").length === 105, null, { timeout: 10000 });
  t("última página conclui em 105 itens e remove o botão",
    await itens.count() === 105 && await page.getByRole("button", { name: "Carregar mais arquivos" }).count() === 0);
  t("registro 001 aparece ao concluir a paginação",
    await page.getByText("Arquivo da UI 001", { exact: true }).count() === 1);
  t("nenhum erro de renderização", errors.length === 0, errors.join(" | "));
  await cx.close();
} finally {
  if (browser) await browser.close().catch(() => {});
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`Arquivos UI: ${pass} aprovadas; ${fail} falhas.`);
if (fail) process.exitCode = 1;
