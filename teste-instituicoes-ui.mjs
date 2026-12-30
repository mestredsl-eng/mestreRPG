#!/usr/bin/env node
// E2E Playwright da aba Instituições (COMUNIDADE-2 / v1.1.4).
// Exercita criação pela UI do Mestre, instalação vinculada e projeção pública
// para jogador, garantindo que notas internas e controles administrativos não vazem.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, encerrarServidor, limparDir,
} from "./teste-base.mjs";

const DIR = dirTeste("instituicoes-ui");
const BANCO = `${DIR}/mestre-rpg-teste.db`;
const CAMPANHA = "Campanha Instituições UI";
const BASE_PORT = await portaLivre();
const BASE = `http://127.0.0.1:${BASE_PORT}`;
let proc;
let browser;

async function abrirAbaInstituicoes(page) {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "Campanhas" }).first().click();
  await page.locator(".cartao-campanha", { hasText: CAMPANHA }).first().click();
  await page.locator(".abas").waitFor({ timeout: 15000 });
  await page.getByRole("tab", { name: "Instituições", exact: true }).click();
  await page.getByRole("heading", { name: "Instituições e instalações", exact: true }).waitFor();
}

try {
  await prepararBanco(BANCO);
  proc = subirServidor(BASE_PORT, {
    banco: BANCO,
    arquivos: `${DIR}/arq`,
    backups: `${DIR}/bks`,
  });
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, {
    campanha: CAMPANHA,
    jogadores: { j1: "instituicoes_ui_jogador" },
  });

  browser = await chromium.launch();
  const mestreCtx = await browser.newContext();
  await mestreCtx.addCookies([{
    name: "mestre_rpg_session",
    value: c.cookieMestre.split("=").slice(1).join("="),
    url: BASE,
  }]);
  const mestre = await mestreCtx.newPage();
  await abrirAbaInstituicoes(mestre);
  await mestre.getByText("Nenhuma instituição cadastrada ainda.", { exact: true }).waitFor();

  await mestre.getByRole("button", { name: "Nova instituição", exact: true }).click();
  // O locator usado em filter({ has }) deve ser relativo ao formulário;
  // reutilizar um locator ancorado na página inteira impede o match no Playwright.
  const formInstituicao = mestre.locator("form.formulario")
    .filter({ hasText: "Nova instituição" }).first();
  const tipoSelect = formInstituicao.getByLabel("Tipo", { exact: true });
  const tipoSelectId = await tipoSelect.getAttribute("id");
  assert.ok(tipoSelectId, "select Tipo deve ter id associado ao label");
  assert.equal(await mestre.locator(`[id="${tipoSelectId}"]`).count(), 1,
    "id do select Tipo deve ser único mesmo com formulários de criação/edição montados");
  await formInstituicao.getByLabel("Nome", { exact: true }).fill("Escola Horizonte");
  await tipoSelect.selectOption("escola");
  await formInstituicao.getByLabel("Estado operacional", { exact: true }).selectOption("ativa");
  await formInstituicao.getByLabel(/Notas do Mestre/).fill("Segredo do Mestre");
  await formInstituicao.getByRole("button", { name: "Criar instituição", exact: true }).click();

  const itemInstituicao = mestre.locator(".orgao-item", { hasText: "Escola Horizonte" }).first();
  await itemInstituicao.waitFor({ timeout: 15000 });
  // A criação já seleciona automaticamente o novo registro no componente;
  // clicar novamente alternaria a seleção para null e fecharia o detalhe.
  const detalheMestre = mestre.locator("section[aria-label='Detalhe da instituição']");
  await detalheMestre.getByRole("heading", { name: "Escola Horizonte", exact: true }).waitFor();
  await detalheMestre.getByText("Segredo do Mestre", { exact: true }).waitFor();

  // A tela permite manter o formulário de criação e o de edição abertos
  // simultaneamente. Os labels Tipo precisam apontar para IDs distintos.
  await mestre.getByRole("button", { name: "Nova instituição", exact: true }).click();
  await detalheMestre.getByRole("button", { name: "Editar instituição", exact: true }).click();
  const tiposAbertos = mestre.getByLabel("Tipo", { exact: true });
  assert.equal(await tiposAbertos.count(), 2, "criação e edição devem expor seus dois campos Tipo");
  const idsTipo = await tiposAbertos.evaluateAll((elementos) => elementos.map((elemento) => elemento.id));
  assert.ok(idsTipo.every(Boolean), "cada select Tipo deve ter id");
  assert.equal(new Set(idsTipo).size, 2, "cada formulário deve ter id único e associação label/select própria");
  await formInstituicao.getByRole("button", { name: "Cancelar", exact: true }).click();
  await detalheMestre.locator("form.formulario").getByRole("button", { name: "Cancelar", exact: true }).click();

  await detalheMestre.getByRole("button", { name: "Nova instalação", exact: true }).click();
  const formInstalacao = mestre.locator("form.formulario").filter({
    has: mestre.getByRole("heading", { name: "Nova instalação", exact: true }),
  });
  await formInstalacao.getByLabel("Nome", { exact: true }).fill("Laboratório de Ciências");
  await formInstalacao.getByLabel("Tipo", { exact: true }).fill("laboratório");
  await formInstalacao.getByRole("button", { name: "Criar instalação", exact: true }).click();
  await detalheMestre.getByText("Laboratório de Ciências", { exact: true }).waitFor();

  assert.ok(await detalheMestre.getByText("Não informado", { exact: true }).count() > 0,
    "campos desconhecidos devem permanecer explicitamente não informados");
  console.log("OK: Mestre criou instituição, vinculou instalação e manteve dados desconhecidos sem defaults inventados.");

  const jogadorCtx = await browser.newContext();
  await jogadorCtx.addCookies([{
    name: "mestre_rpg_session",
    value: c.jogadores.j1.cookie.split("=").slice(1).join("="),
    url: BASE,
  }]);
  const jogador = await jogadorCtx.newPage();
  await abrirAbaInstituicoes(jogador);
  await jogador.locator(".orgao-item", { hasText: "Escola Horizonte" }).first().click();
  const detalhePublico = jogador.locator("section[aria-label='Detalhe da instituição']");
  await detalhePublico.getByRole("heading", { name: "Escola Horizonte", exact: true }).waitFor();
  await detalhePublico.getByText("Laboratório de Ciências", { exact: true }).waitFor();

  assert.equal(await jogador.getByText("Segredo do Mestre", { exact: true }).count(), 0,
    "notas internas do Mestre não podem aparecer na projeção do jogador");
  assert.equal(await detalhePublico.getByText("Notas do Mestre", { exact: true }).count(), 0,
    "rótulo de notas internas deve ficar oculto para jogador");
  assert.equal(await jogador.getByRole("button", { name: "Nova instituição", exact: true }).count(), 0,
    "jogador não pode cadastrar instituições");
  assert.equal(await detalhePublico.getByRole("button", { name: "Nova instalação", exact: true }).count(), 0,
    "jogador não pode cadastrar instalações");
  console.log("OK: jogador vê instituição/instalação públicas, sem notas internas nem controles de Mestre.");

  await jogadorCtx.close();
  await mestreCtx.close();
  console.log("PASS: E2E Instituições — 2 papéis, criação, instalação e privacidade.");
} catch (error) {
  console.error("FAIL: E2E Instituições", error);
  process.exitCode = 1;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (proc) await encerrarServidor(proc).catch((e) => {
    console.error("Falha ao encerrar servidor de teste:", e);
    process.exitCode = 1;
  });
  limparDir(DIR);
}
