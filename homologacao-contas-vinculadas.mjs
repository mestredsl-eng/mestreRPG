#!/usr/bin/env node
// Homologação E2E — vínculos consentidos entre contas para anti-farm de XP.
// Dois logins reais, Chromium, API/SQLite reais e banco descartável.
import { chromium } from "playwright";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (nome, ok, extra = "") => {
  if (ok) { pass++; console.log("  ok", nome); }
  else { fail++; console.log("  FALHOU", nome, extra); }
};
const sec = (nome) => console.log("\n== " + nome + " ==");
const DIR = dirTeste("contas-vinculadas-e2e");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const ARQ = join(DIR, "arquivos", "campanhas");
const BKS = join(DIR, "backups");
const SHOTS = join(process.cwd(), "_evidencias", "contas-vinculadas");
mkdirSync(SHOTS, { recursive: true });
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let browser, proc;
async function shot(page, nome) {
  try { await page.screenshot({ path: join(SHOTS, nome + ".png"), fullPage: true }); } catch {}
}
async function login(page, username) {
  await page.goto(BASE);
  await page.getByLabel("Usuário").fill(username);
  await page.getByLabel("Senha").fill("senha-jogador-123");
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await page.getByText("Servidor online").waitFor({ timeout: 15000 });
}
const navegarConta = async (page) => {
  await page.locator(".topo nav button", { hasText: "Conta" }).first().click();
  await page.getByRole("heading", { name: "Contas vinculadas — proteção anti-farm de XP" }).waitFor({ timeout: 10000 });
  return page.locator(".cartao", { hasText: "Contas vinculadas — proteção anti-farm de XP" });
};

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);
  const cenario = await criarCenario(BASE, BANCO, {
    campanha: "Campanha Vínculos Anti-farm",
    jogadores: { a: "jogador_link_a", b: "jogador_link_b" },
  });

  browser = await chromium.launch();
  const erros = [];
  const ctxA = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const pageA = await ctxA.newPage();
  pageA.on("pageerror", (e) => erros.push("A: " + String(e)));
  pageA.on("dialog", (d) => void d.accept());
  await login(pageA, cenario.jogadores.a.username);

  sec("Criar convite direcionado à outra conta");
  const boxA = await navegarConta(pageA);
  await boxA.getByLabel("Username da outra conta").fill(cenario.jogadores.b.username);
  await boxA.getByRole("button", { name: "Criar convite de vínculo" }).click();
  await boxA.getByText("Convite criado para " + cenario.jogadores.b.username).waitFor({ timeout: 10000 });
  const codigo = await boxA.locator("textarea[readonly]").inputValue();
  t("convite mostra código de uso único", codigo.length >= 32);
  t("convite identifica a conta destinatária", await boxA.getByText(cenario.jogadores.b.username).first().isVisible());
  await boxA.getByRole("button", { name: "Copiar código" }).click();
  const copiado = await pageA.evaluate(() => navigator.clipboard.readText());
  t("botão Copiar código grava o segredo na área de transferência", copiado === codigo);
  await shot(pageA, "convite-criado");

  sec("Aceite autenticado na conta destinatária");
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const pageB = await ctxB.newPage();
  pageB.on("pageerror", (e) => erros.push("B: " + String(e)));
  pageB.on("dialog", (d) => void d.accept());
  await login(pageB, cenario.jogadores.b.username);
  const boxB = await navegarConta(pageB);
  await boxB.getByLabel("Código recebido da outra conta").fill(codigo);
  await boxB.getByRole("button", { name: "Aceitar convite nesta conta" }).click();
  await pageB.getByText("Contas vinculadas. As propostas novas de XP aplicarão o limite compartilhado.").waitFor({ timeout: 10000 });
  const cardB = boxB.locator(".registro-cartao").filter({ hasText: "@jogador_link_a" }).first();
  await cardB.getByText("Ativo", { exact: true }).waitFor({ timeout: 10000 });
  t("destinatário consegue aceitar o convite", await cardB.isVisible());
  t("destinatário vê vínculo ativo e a conta de origem", await cardB.getByText("@jogador_link_a").isVisible());
  await shot(pageB, "vinculo-ativo-destinatario");

  sec("As duas contas veem o mesmo vínculo");
  await boxA.getByRole("button", { name: "Atualizar vínculos" }).click();
  const cardA = boxA.locator(".registro-cartao").filter({ hasText: "@jogador_link_b" }).first();
  await cardA.getByText("Ativo", { exact: true }).waitFor({ timeout: 10000 });
  t("conta de origem vê vínculo ativo após atualização", await cardA.isVisible());
  t("conta de origem vê somente o resumo da conta vinculada", await cardA.getByText("@jogador_link_b").isVisible());

  sec("Revogar vínculo por qualquer participante");
  await cardB.getByRole("button", { name: "Revogar vínculo" }).click();
  await cardB.getByText("Revogado", { exact: true }).waitFor({ timeout: 10000 });
  t("conta destinatária revoga o vínculo", await cardB.getByText("Revogado", { exact: true }).isVisible());
  await boxA.getByRole("button", { name: "Atualizar vínculos" }).click();
  await cardA.getByText("Revogado", { exact: true }).waitFor({ timeout: 10000 });
  t("revogação é refletida para a conta de origem", await cardA.getByText("Revogado", { exact: true }).isVisible());
  await shot(pageA, "vinculo-revogado");

  sec("A conta destinatária pode recusar um novo convite");
  await boxA.getByLabel("Username da outra conta").fill(cenario.jogadores.b.username);
  await boxA.getByRole("button", { name: "Criar convite de vínculo" }).click();
  await pageA.getByText("Convite de vínculo criado. Envie o código à outra conta para ela aceitar.").last().waitFor({ timeout: 10000 });
  await boxB.getByRole("button", { name: "Atualizar vínculos" }).click();
  const convitePendenteB = boxB.locator(".registro-cartao")
    .filter({ hasText: "Aguardando aceite" }).first();
  await convitePendenteB.getByRole("button", { name: "Recusar convite" }).waitFor({ timeout: 10000 });
  await convitePendenteB.getByRole("button", { name: "Recusar convite" }).click();
  await pageB.getByText("Convite recusado. As contas continuam separadas.").waitFor({ timeout: 10000 });
  const conviteRecusadoB = boxB.locator(".registro-cartao")
    .filter({ hasText: "@jogador_link_a" })
    .filter({ hasText: "Revogado" }).first();
  await conviteRecusadoB.waitFor({ state: "visible", timeout: 10000 });
  t("destinatário identifica e recusa convite pendente", await conviteRecusadoB.isVisible());
  await boxA.getByRole("button", { name: "Atualizar vínculos" }).click();
  const conviteRecusadoA = boxA.locator(".registro-cartao").filter({ hasText: "Revogado" }).first();
  t("a conta remetente recebe o estado revogado após a recusa", await conviteRecusadoA.isVisible());

  sec("Mobile — controles de vínculo acessíveis");
  const ctxM = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pageM = await ctxM.newPage();
  pageM.on("pageerror", (e) => erros.push("mobile: " + String(e)));
  await login(pageM, cenario.jogadores.a.username);
  const boxM = await navegarConta(pageM);
  t("campo de convite disponível em 390px", await boxM.getByLabel("Username da outra conta").isVisible());
  t("ação de atualizar vínculos disponível em 390px", await boxM.getByRole("button", { name: "Atualizar vínculos" }).isVisible());
  t("sem rolagem horizontal no mobile", await pageM.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await shot(pageM, "contas-vinculadas-mobile");

  sec("Sem erros de página");
  t("sem erros JavaScript no fluxo completo", erros.length === 0, erros.join(" | "));
  await ctxM.close();
  await ctxB.close();
  await ctxA.close();
} finally {
  await browser?.close();
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
