#!/usr/bin/env node
// Regressao visual/funcional do shell #509.
// Banco, conta admin e campanha sao fixtures descartaveis; nunca usa dados reais.
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, encerrarServidor, limparDir,
} from "./teste-base.mjs";

const OUT = process.env.MESTRE_HEADER_EVIDENCE_DIR ?? join(tmpdir(), "mestre-shell-509-evidencias");
mkdirSync(OUT, { recursive: true });
const DIR = dirTeste("shell-509");
const BANCO = join(DIR, "mestre-rpg-teste.db");
const PORTA = await portaLivre();
const BASE = `http://127.0.0.1:${PORTA}`;
let servidor;
let browser;
let passed = 0;
let failed = 0;
const falhas = [];
const check = (nome, ok, detalhe = "") => {
  if (ok) {
    passed++;
    console.log("  ok", nome);
  } else {
    failed++;
    falhas.push(`${nome}${detalhe ? ` — ${detalhe}` : ""}`);
    console.log("  FALHOU", nome, detalhe);
  }
};

// 640px and 320px also represent 200% and 400% reflow from a 1280px CSS viewport.
const VIEWPORTS = process.env.MESTRE_HEADER_VIEWPORTS
  ? process.env.MESTRE_HEADER_VIEWPORTS.split(",").map(Number)
  : [1366, 1024, 900, 768, 640, 390, 320];

async function abrirEstado(page, estado) {
  await page.goto(BASE);
  await page.locator("header.topo").waitFor({ state: "visible", timeout: 15000 });
  if (estado === "campanha") {
    await page.getByRole("button", { name: "Campanhas" }).first().click();
    const cartao = page.locator(".cartao-campanha").first();
    await cartao.waitFor({ state: "visible", timeout: 15000 });
    await cartao.click();
    await page.getByRole("tablist", { name: "Seções da campanha" }).waitFor({ state: "visible", timeout: 15000 });
  }
}

async function medir(page, nome) {
  const m = await page.evaluate(() => {
    const retangulo = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, width: r.width, top: r.top, bottom: r.bottom };
    };
    const header = document.querySelector("header.topo");
    const nav = document.querySelector("nav.topo-nav");
    const shell = document.querySelector(".topo-nav-shell");
    const util = document.querySelector("nav.topo-nav-util");
    const grupos = [...(nav?.children ?? [])].filter((el) => !el.classList.contains("topo-nav-scroll-control"));
    const gap = nav ? Number.parseFloat(getComputedStyle(nav).columnGap) || 0 : 0;
    const larguraConteudo = grupos.reduce(
      (total, el) => total + Math.max(el.scrollWidth, el.getBoundingClientRect().width),
      0,
    ) + Math.max(0, grupos.length - 1) * gap;
    return {
      viewport: document.documentElement.clientWidth,
      documentWidth: document.scrollingElement?.scrollWidth ?? document.documentElement.scrollWidth,
      header: retangulo(header),
      marca: retangulo(header?.querySelector(".marca")),
      shell: retangulo(shell),
      nav: retangulo(nav),
      util: retangulo(util),
      utilButtons: [...(util?.querySelectorAll("button") ?? [])].map(retangulo),
      navScrollWidth: nav?.scrollWidth ?? 0,
      navClientWidth: nav?.clientWidth ?? 0,
      larguraConteudo,
      controls: [...(shell?.querySelectorAll("button.topo-nav-scroll-control") ?? [])].map((el) => ({
        name: el.getAttribute("aria-label"),
        target: el.getAttribute("aria-controls"),
        visible: getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0,
        disabled: el.disabled,
      })),
    };
  });
  check(`${nome}: documento sem overflow`, m.documentWidth <= m.viewport + 1, JSON.stringify(m));
  check(`${nome}: cabecalho dentro da viewport`,
    !!m.header && m.header.left >= -1 && m.header.right <= m.viewport + 1, JSON.stringify(m.header));
  check(`${nome}: marca, shell e nav dentro da viewport`,
    !!m.marca && !!m.shell && !!m.nav &&
      [m.marca, m.shell, m.nav].every((r) => r.left >= -1 && r.right <= m.viewport + 1),
    JSON.stringify({ marca: m.marca, shell: m.shell, nav: m.nav }));
  check(`${nome}: utilitarios e acoes dentro da viewport`,
    !!m.util && m.util.left >= -1 && m.util.right <= m.viewport + 1 &&
      m.utilButtons.every((r) => r.left >= -1 && r.right <= m.viewport + 1),
    JSON.stringify({ util: m.util, buttons: m.utilButtons }));

  const scrollaConteudo = m.larguraConteudo > m.navClientWidth + 1;
  if (scrollaConteudo) {
    check(`${nome}: rolagem da navegacao tem controles acessiveis visiveis`,
      m.controls.length === 2 &&
        m.controls.every((c) => c.visible && !!c.name && c.target === "topo-nav-conteudo"),
      JSON.stringify({ controls: m.controls, larguraConteudo: m.larguraConteudo, navClientWidth: m.navClientWidth }));
  }
  return m;
}

async function itemEnquadrado(page, item) {
  return page.evaluate((el) => {
    const nav = document.querySelector("nav.topo-nav");
    if (!nav || !el) return false;
    const navRect = nav.getBoundingClientRect();
    const texto = el.querySelector("span:not(.contador-nao-lidas)");
    const itemRect = (texto ?? el).getBoundingClientRect();
    return itemRect.left >= navRect.left - 1 &&
      itemRect.right <= navRect.right + 1;
  }, await item.elementHandle());
}

async function aguardarControleDireita(page) {
  // A medição da nav é publicada por ResizeObserver/React. Em breakpoints
  // estreitos, a primeira leitura pode manter disabled=true por um frame,
  // mesmo havendo espaço geométrico para rolar.
  await page.waitForFunction(() => {
    const nav = document.querySelector("nav.topo-nav");
    const direita = document.querySelector(".topo-nav-shell button[aria-label='Rolar navegação para a direita']");
    if (!nav || !(direita instanceof HTMLButtonElement)) return false;
    const maximo = nav.scrollWidth - nav.clientWidth;
    return nav.scrollLeft >= maximo - 1 || !direita.disabled;
  }, null, { timeout: 5000 });
}

async function rolarAteItem(page, item) {
  const seguir = page.getByRole("button", { name: "Rolar navegação para a direita" });
  for (let i = 0; i < 24 && !(await itemEnquadrado(page, item)); i++) {
    if (!(await seguir.isVisible().catch(() => false))) break;
    await aguardarControleDireita(page);
    if (await itemEnquadrado(page, item) || await seguir.isDisabled()) break;
    const anterior = await page.locator("nav.topo-nav").evaluate((nav) => nav.scrollLeft);
    await seguir.click();
    await page.waitForFunction((left) => {
      const nav = document.querySelector("nav.topo-nav");
      const next = document.querySelector(".topo-nav-shell button[aria-label='Rolar navegação para a direita']");
      return !!nav && (
        (nav.scrollLeft ?? 0) > left + 1 ||
        (next instanceof HTMLButtonElement && next.disabled)
      );
    }, anterior);
  }
}

async function rolarAteFim(page) {
  const seguir = page.getByRole("button", { name: "Rolar navegação para a direita" });
  const nav = page.locator("nav.topo-nav");
  for (let i = 0; i < 24 && await seguir.isVisible().catch(() => false); i++) {
    const chegouAoFim = await nav.evaluate((el) =>
      el.scrollLeft >= el.scrollWidth - el.clientWidth - 1,
    );
    // O scrollLeft muda antes de o React propagar disabled para a seta.
    // Consultar o limite geométrico evita tentar clicar nesse intervalo.
    if (chegouAoFim) break;
    await aguardarControleDireita(page);
    if (await nav.evaluate((el) => el.scrollLeft >= el.scrollWidth - el.clientWidth - 1)
      || await seguir.isDisabled()) break;
    const anterior = await nav.evaluate((el) => el.scrollLeft);
    await seguir.click();
    await page.waitForFunction((left) => {
      const elemento = document.querySelector("nav.topo-nav");
      const next = document.querySelector(".topo-nav-shell button[aria-label='Rolar navegação para a direita']");
      return !!elemento && (
        (elemento.scrollLeft ?? 0) > left + 1 ||
        (next instanceof HTMLButtonElement && next.disabled)
      );
    }, anterior);
  }
}

try {
  await prepararBanco(BANCO);
  servidor = subirServidor(PORTA, {
    banco: BANCO,
    arquivos: join(DIR, "arquivos"),
    backups: join(DIR, "backups"),
    env: { MESTRE_STATE_DIR: join(DIR, "state-externo") },
  });
  await esperarSaudavel(BASE, servidor);
  const cenario = await criarCenario(BASE, BANCO, { campanha: "Shell Overflow 509" });
  browser = await chromium.launch();

  for (const width of VIEWPORTS) {
    for (const estado of ["global", "campanha"]) {
      const ctx = await browser.newContext({ viewport: { width, height: 900 } });
      await ctx.addCookies([{
        name: "mestre_rpg_session",
        value: cenario.cookieMestre.split("=").slice(1).join("="),
        url: BASE,
      }]);
      const page = await ctx.newPage();
      await abrirEstado(page, estado);
      const prefixo = `${estado}-${width}`;
      await page.screenshot({ path: join(OUT, `${prefixo}-inicio.png`), fullPage: false });
      const medicao = await medir(page, prefixo);

      if (estado === "global") {
        check(`${prefixo}: ação Administração presente para admin`,
          await page.getByRole("button", { name: "Administração" }).count() === 1);
        const ultimo = page.locator("nav.topo-nav .topo-nav-primaria button").last();
        await rolarAteItem(page, ultimo);
        if (medicao.larguraConteudo > medicao.navClientWidth + 1) {
          await rolarAteFim(page);
          // A posição geométrica muda no clique; o estado disabled das setas
          // é reconciliado pelo listener scroll/React no ciclo seguinte.
          await page.waitForFunction(() => {
            const nav = document.querySelector("nav.topo-nav");
            const esquerda = document.querySelector(".topo-nav-shell button[aria-label='Rolar navegação para a esquerda']");
            const direita = document.querySelector(".topo-nav-shell button[aria-label='Rolar navegação para a direita']");
            if (!nav || !(esquerda instanceof HTMLButtonElement) || !(direita instanceof HTMLButtonElement)) return false;
            const maximo = nav.scrollWidth - nav.clientWidth;
            return nav.scrollLeft >= maximo - 1 && !esquerda.disabled && direita.disabled;
          }, null, { timeout: 5000 });
          const diagnostico = await page.evaluate((el) => {
            const nav = document.querySelector("nav.topo-nav");
            const nr = nav?.getBoundingClientRect();
            const ir = el?.getBoundingClientRect();
            return {
              scrollLeft: nav?.scrollLeft,
              scrollWidth: nav?.scrollWidth,
              clientWidth: nav?.clientWidth,
              nav: nr && { left: nr.left, right: nr.right },
              item: ir && { left: ir.left, right: ir.right },
            };
          }, await ultimo.elementHandle());
          check(`${prefixo}: ultimo item global alcancavel por controle`,
            await itemEnquadrado(page, ultimo), JSON.stringify(diagnostico));
          check(`${prefixo}: controle de navegacao retorna no limite`,
            await page.getByRole("button", { name: "Rolar navegação para a esquerda" }).isEnabled() &&
              await page.getByRole("button", { name: "Rolar navegação para a direita" }).isDisabled());
        }
        await page.screenshot({ path: join(OUT, `${prefixo}-fim-navegacao.png`), fullPage: false });
      } else {
        const ultimaCategoria = page.locator("#categoria-gestao");
        if (medicao.larguraConteudo > medicao.navClientWidth + 1) {
          const nav = page.locator("nav.topo-nav");
          const seguir = page.getByRole("button", { name: "Rolar navegação para a direita" });
          const voltar = page.getByRole("button", { name: "Rolar navegação para a esquerda" });
          const inicio = await nav.evaluate((el) => el.scrollLeft);
          await seguir.focus();
          await seguir.press("Enter");
          await page.waitForFunction((left) =>
            (document.querySelector("nav.topo-nav")?.scrollLeft ?? 0) > left, inicio);
          check(`${prefixo}: teclado avança categorias`, true);

          const direita = await nav.evaluate((el) => el.scrollLeft);
          await page.waitForFunction(() => {
            const voltar = document.querySelector(".topo-nav-shell button[aria-label='Rolar navegação para a esquerda']");
            return voltar instanceof HTMLButtonElement && !voltar.disabled;
          });
          await voltar.focus();
          await voltar.press("Space");
          await page.waitForFunction((left) =>
            (document.querySelector("nav.topo-nav")?.scrollLeft ?? 0) < left, direita);
          check(`${prefixo}: teclado retorna categorias`, true);

          await rolarAteItem(page, ultimaCategoria);
          check(`${prefixo}: última categoria Gestão alcançável e enquadrada`,
            await itemEnquadrado(page, ultimaCategoria));
          await rolarAteFim(page);
          await page.waitForFunction(() => {
            const nav = document.querySelector("nav.topo-nav");
            const esquerda = document.querySelector(".topo-nav-shell button[aria-label='Rolar navegação para a esquerda']");
            const direita = document.querySelector(".topo-nav-shell button[aria-label='Rolar navegação para a direita']");
            if (!nav || !(esquerda instanceof HTMLButtonElement) || !(direita instanceof HTMLButtonElement)) return false;
            const maximo = nav.scrollWidth - nav.clientWidth;
            return nav.scrollLeft >= maximo - 1 && !esquerda.disabled && direita.disabled;
          }, null, { timeout: 5000 });
          check(`${prefixo}: controles refletem o limite final das categorias`,
            await page.getByRole("button", { name: "Rolar navegação para a esquerda" }).isEnabled() &&
              await page.getByRole("button", { name: "Rolar navegação para a direita" }).isDisabled());
        } else {
          check(`${prefixo}: categorias cabem sem controles de rolagem`, true);
        }

        // A seleção segue navegável no teclado por toda a lista autorizada,
        // apesar de as opções agora estarem agrupadas em submenus.
        const abaAtual = page.getByRole("tab");
        await abaAtual.focus();
        await abaAtual.press("End");
        await page.waitForSelector("#aba-xp[aria-selected='true']", { timeout: 5000 });
        // A verificação é imediata: rolar manualmente com as setas entre
        // selecionar a seção e medir o foco esconderia uma regressão.
        check(`${prefixo}: End devolve o foco à última seção autorizada (XP)`,
          await page.evaluate(() => document.activeElement?.id === "aba-xp"));
        check(`${prefixo}: End mantém a última seção autorizada (XP) enquadrada sem rolagem manual`,
          await itemEnquadrado(page, page.locator("#aba-xp")));

        await page.locator("#categoria-jogo").click();
        await page.locator("#topo-nav-submenu-jogo")
          .getByRole("button", { name: "Mesa", exact: true }).click();
        await page.waitForSelector("#aba-mesa[aria-selected='true']");
        check(`${prefixo}: categoria Jogo permite selecionar Mesa`,
          await page.getByRole("tab").getAttribute("id") === "aba-mesa");

        // Cobre os contratos próprios do novo menu categorizado sem repetir
        // o mesmo fluxo em todos os breakpoints: ordem, teclado, fechamento e foco.
        if (width === VIEWPORTS[0]) {
          const rotulosCategorias = await page.locator(".topo-nav-categorias button").evaluateAll((botoes) =>
            botoes.map((botao) => botao.textContent.replace(/[▾▴]/g, "").trim()),
          );
          check(`${prefixo}: categorias completas e na ordem definida`,
            JSON.stringify(rotulosCategorias) === JSON.stringify([
              "Jogo", "Campanha", "Personagens", "Mundo", "Atividades", "Gestão",
            ]),
            JSON.stringify(rotulosCategorias));

          await page.locator("#categoria-jogo").focus();
          await page.keyboard.press("ArrowRight");
          await page.waitForFunction(() => document.activeElement?.id === "categoria-campanha");
          await page.keyboard.press("End");
          await page.waitForFunction(() => document.activeElement?.id === "categoria-gestao");
          await page.keyboard.press("Home");
          await page.waitForFunction(() => document.activeElement?.id === "categoria-jogo");
          check(`${prefixo}: setas, Home e End percorrem categorias sem abrir submenu`,
            await page.locator(".topo-nav-submenu").count() === 0);

          await page.locator("#categoria-jogo").click();
          await page.locator("#topo-nav-submenu-jogo").waitFor({ state: "visible" });
          await page.waitForTimeout(50);
          await page.keyboard.press("Escape");
          await page.waitForFunction(() =>
            !document.querySelector("#topo-nav-submenu-jogo") &&
            document.activeElement?.id === "categoria-jogo",
          );
          check(`${prefixo}: Escape fecha submenu e devolve foco ao gatilho`,
            await page.locator("#categoria-jogo").getAttribute("aria-expanded") === "false");

          await page.locator("#categoria-jogo").click();
          await page.locator("#topo-nav-submenu-jogo").waitFor({ state: "visible" });
          await page.waitForTimeout(50);
          await page.locator(".marca").click();
          await page.waitForFunction(() => !document.querySelector("#topo-nav-submenu-jogo"));
          check(`${prefixo}: clique externo fecha submenu`,
            await page.locator("#categoria-jogo").getAttribute("aria-expanded") === "false");

          await page.locator("#categoria-jogo").click();
          const submenuJogo = page.locator("#topo-nav-submenu-jogo");
          await submenuJogo.waitFor({ state: "visible" });
          await submenuJogo.getByRole("button", { name: "Diário", exact: true }).click();
          await page.waitForSelector("#aba-diario[aria-selected='true']");
          await page.waitForFunction(() =>
            !document.querySelector("#topo-nav-submenu-jogo") &&
            document.activeElement?.id === "aba-diario",
          );
          check(`${prefixo}: selecionar seção fecha submenu e foca a seção ativa`,
            await page.getByRole("tab").getAttribute("id") === "aba-diario");
        }
        await page.screenshot({ path: join(OUT, `${prefixo}-fim-navegacao.png`), fullPage: false });
      }
      await ctx.close();
    }
  }

  console.log(`\nCapturas: ${OUT}`);
} finally {
  if (browser) await browser.close();
  await encerrarServidor(servidor);
  limparDir(DIR);
}

console.log(`\n==== shell overflow #509: ${passed} ok, ${failed} falhas ====`);
if (failed) {
  console.error(falhas.join("\n"));
  process.exitCode = 1;
}
