// Homologação E2E — Gestão Territorial F4 (#411). Servidor isolado +
// Playwright. Prova: árvore hierárquica real, CRUD só-mestre, confirmação
// de exclusão com impacto, zoneamento/urbanismo em data mesclada,
// leitor sem ações. Capturas 1366px e 390px.
import { chromium } from "playwright";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario, req, encerrarServidor, abrirDb, selecionarAbaCampanha } from "./teste-base.mjs";

const DIR = mkdtempSync(join(tmpdir(), "mrpg-hom-territorio-"));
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
  const c = await criarCenario(BASE, BANCO, { campanha: "Campanha Territorio E2E" });
  const CID = c.campId, M = c.cookieMestre;
  const J1 = c.jogadores.jogador1.cookie;
  const NOME = "Campanha Territorio E2E";

  // seed: pai→filho→neto + órgão na sede do pai (impacto de exclusão)
  const pais = (await req(BASE, "POST", `/campaigns/${CID}/territorios`, {
    cookie: M,
    body: {
      nome: "Reino E2E", slug: "reino-e2e", tipo: "pais",
      data: {
        notaLivre: "preservar",
        zoneamento: { zone_rules: [
          { tipo: "altura", valor: 12 },
          { tipo: "recuo", valor: 3 },
          { tipo: "max_lotes", valor: 10 },
        ] },
      },
    },
  })).json?.territorio?.id;
  const filho = (await req(BASE, "POST", `/campaigns/${CID}/territorios`, { cookie: M, body: { nome: "Duchy E2E", slug: "duchy-e2e", parentId: pais, tipo: "estado" } })).json?.territorio?.id;
  const neto = (await req(BASE, "POST", `/campaigns/${CID}/territorios`, { cookie: M, body: { nome: "Cidade E2E", slug: "cidade-e2e", parentId: filho } })).json?.territorio?.id;
  await req(BASE, "POST", `/campaigns/${CID}/orgaos`, { cookie: M, body: { nome: "Prefeitura E2E", tipo: "prefeitura", territoryId: pais } });
  const resumoArvore = await req(BASE, "GET", `/campaigns/${CID}/orgaos/resumo-territorios`, { cookie: M });
  t("agregação territorial informa um órgão na sede", resumoArvore.status === 200
    && resumoArvore.json?.contagens?.find((x) => x.territoryId === pais)?.total === 1,
    JSON.stringify(resumoArvore.json?.contagens));
  t("seeds territoriais", !!pais && !!filho && !!neto);

  const filhosDiretos = await req(BASE, "GET", `/campaigns/${CID}/territorios?parentId=${pais}`, { cookie: M });
  t("filtro parentId retorna só filhos diretos no servidor",
    filhosDiretos.status === 200 && filhosDiretos.json?.territorios?.length === 1
      && filhosDiretos.json.territorios[0].id === filho && filhosDiretos.json.territorios[0].parentId === pais,
    JSON.stringify(filhosDiretos.json?.territorios?.map((x) => ({ nome: x.nome, parentId: x.parentId }))));
  const netosDiretos = await req(BASE, "GET", `/campaigns/${CID}/territorios?parentId=${filho}`, { cookie: M });
  t("filtro parentId preserva o segundo nível da hierarquia",
    netosDiretos.status === 200 && netosDiretos.json?.territorios?.length === 1
      && netosDiretos.json.territorios[0].id === neto,
    JSON.stringify(netosDiretos.json?.territorios?.map((x) => x.nome)));
  const filhosPublicos = await req(BASE, "GET", `/campaigns/${CID}/territorios?parentId=${pais}`, { cookie: J1 });
  const filhoPublico = filhosPublicos.json?.territorios?.[0];
  t("leitura pública seleciona apenas campos de árvore permitidos",
    filhosPublicos.status === 200 && filhosPublicos.json?.territorios?.length === 1
      && filhoPublico?.id === filho
      && !("createdAt" in filhoPublico) && !("updatedAt" in filhoPublico)
      && !("data" in filhoPublico),
    JSON.stringify(filhoPublico && Object.keys(filhoPublico)));


  async function abrirAbaTerritorio(p) {
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(700);
    await p.locator(".cartao-campanha", { hasText: NOME }).first().click();
    await p.waitForTimeout(1000);
    await selecionarAbaCampanha(p, "Território");
    await p.waitForTimeout(900);
  }

  // ---------- DESKTOP 1366 — MESTRE ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: M.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));

    sec("Desktop 1366 — mestre, árvore + CRUD");
    await abrirAbaTerritorio(p);
    const cartao = p.locator("section.cartao", { has: p.locator("h2", { hasText: "Território" }) });
    t("aba Território monta", await cartao.count() === 1);
    // hierarquia: Reino raiz, Duchy filho, Cidade neto
    const reino = cartao.locator(".territorio-no", { hasText: "Reino E2E" });
    t("raiz visível", await reino.count() === 1);
    t("filho e neto renderizam", await cartao.getByText("Duchy E2E").count() >= 1 && await cartao.getByText("Cidade E2E").count() >= 1);
    // recolher/expandir
    await reino.getByRole("button", { name: /Recolher Reino E2E/ }).click();
    await p.waitForTimeout(400);
    t("recolher esconde descendentes", await cartao.getByText("Cidade E2E").count() === 0);
    await reino.getByRole("button", { name: /Expandir Reino E2E/ }).click();
    await p.waitForTimeout(400);
    t("expandir restaura descendentes", await cartao.getByText("Cidade E2E").count() >= 1);

    // criar filho via UI (botão + Filho no nó Duchy)
    const du = cartao.locator(".territorio-no", { hasText: "Duchy E2E" });
    await du.getByRole("button", { name: "+ Filho" }).click();
    await p.waitForTimeout(500);
    const modal = p.locator(".modal, [role='dialog']").last();
    await modal.locator("input").first().fill("Bairro Novo E2E");
    // slug auto-sugerido
    const slugInput = modal.locator("input").nth(1);
    t("slug auto-sugerido do nome", (await slugInput.inputValue()) === "bairro-novo-e2e", await slugInput.inputValue());
    await modal.locator("textarea").first().fill("Zona residencial densa");
    await p.getByRole("button", { name: "Criar", exact: true }).last().click();
    await p.waitForTimeout(900);
    t("filho criado via UI", await cartao.getByText("Bairro Novo E2E").count() >= 1);
    // verifica zoneamento persistido via API (data mesclada preserva notaLivre? — criação é nó novo)
    const todos = (await req(BASE, "GET", `/campaigns/${CID}/territorios`, { cookie: M })).json?.territorios ?? [];
    const bairro = todos.find((x) => x.nome === "Bairro Novo E2E");
    t("zoneamento salvo no contrato estruturado como regra de uso",
      bairro?.data?.zoneamento?.zone_rules?.some((regra) =>
        regra.tipo === "uso" && regra.valor === "Zona residencial densa") === true
        && bairro?.parentId === filho,
      JSON.stringify(bairro?.data));

    // editar Reino: adiciona urbanismo — data.notaLivre deve ser PRESERVADA (merge)
    await reino.getByRole("button", { name: "Editar" }).click();
    await p.waitForTimeout(500);
    const modalEd = p.locator(".modal, [role='dialog']").last();
    await modalEd.locator("textarea").nth(1).fill("Gabarito baixo; preservação de fachadas");
    await p.getByRole("button", { name: "Salvar", exact: true }).last().click();
    await p.waitForTimeout(900);
    const reinoDep = (await req(BASE, "GET", `/campaigns/${CID}/territorios`, { cookie: M })).json?.territorios?.find((x) => x.id === pais);
    t("urbanismo salvo", reinoDep?.data?.urbanismo === "Gabarito baixo; preservação de fachadas", JSON.stringify(reinoDep?.data));
    t("chave extra data.notaLivre preservada (merge)", reinoDep?.data?.notaLivre === "preservar", JSON.stringify(reinoDep?.data));
    const regrasPreservadas = reinoDep?.data?.zoneamento?.zone_rules ?? [];
    t("editar urbanismo preserva regras estruturadas de altura, recuo e lotes",
      regrasPreservadas.some((r) => r.tipo === "altura" && r.valor === 12)
        && regrasPreservadas.some((r) => r.tipo === "recuo" && r.valor === 3)
        && regrasPreservadas.some((r) => r.tipo === "max_lotes" && r.valor === 10),
      JSON.stringify(regrasPreservadas));

    // excluir Cidade E2E (folha) — confirmação lista impacto
    const cidadeNo = cartao.locator(".territorio-no", { hasText: "Cidade E2E" });
    await cidadeNo.getByRole("button", { name: "Excluir" }).click();
    await p.waitForTimeout(500);
    const conf = p.locator(".modal, [role='dialog']").last();
    t("confirmação mostra impacto", await conf.getByText(/será removido|ficarão sem pai|perderão a sede/i).count() >= 1, await conf.innerText().then((s) => s.slice(0, 200)));
    await conf.getByRole("button", { name: "Excluir" }).click();
    await p.waitForTimeout(900);
    t("Cidade E2E removida da árvore", await cartao.getByText("Cidade E2E").count() === 0);

    // excluir Reino (impacto: descendentes + órgão) — prova mensagem
    await reino.getByRole("button", { name: "Excluir" }).click();
    await p.waitForTimeout(500);
    const conf2 = p.locator(".modal, [role='dialog']").last();
    const txtConf = await conf2.innerText();
    // P3 (TG 7260852877): a confirmação conta FILHOS DIRETOS (só eles
    // viram raízes via SET NULL) — não todos os descendentes.
    t("impacto conta filhos diretos e órgão", /1 filho\(s\) direto\(s\) virarão raízes/.test(txtConf) && /órgão/.test(txtConf), txtConf.slice(0, 240));
    await conf2.getByRole("button", { name: "Cancelar" }).click();
    await p.waitForTimeout(400);
    t("cancelar mantém território", await cartao.getByText("Reino E2E").count() >= 1);

    await cartao.screenshot({ path: join(SHOTS, "territorio-mestre-1366.png"), fullPage: true });
    t("zero pageerror mestre", erros.length === 0, erros.join(" | "));
    await ctx.close();
  }

  // ---------- MOBILE 390 — JOGADOR somente leitura ----------
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.addCookies([{ name: "mestre_rpg_session", value: J1.split("=")[1], url: BASE }]);
    const p = await ctx.newPage();
    const erros = [];
    p.on("pageerror", (e) => erros.push(String(e)));

    sec("Mobile 390 — jogador read-only");
    await abrirAbaTerritorio(p);
    const cartao = p.locator("section.cartao", { has: p.locator("h2", { hasText: "Território" }) });
    t("jogador vê árvore", await cartao.getByText("Reino E2E").count() >= 1);
    t("SEM ações de escrita", await cartao.getByRole("button", { name: "+ Filho" }).count() === 0 && await cartao.getByRole("button", { name: "Editar" }).count() === 0 && await cartao.getByRole("button", { name: "Excluir" }).count() === 0);
    t("SEM botão raiz", await cartao.getByRole("button", { name: "+ Território raiz" }).count() === 0);
    await cartao.screenshot({ path: join(SHOTS, "territorio-jogador-390.png"), fullPage: true });
    t("zero pageerror j1", erros.length === 0, erros.join(" | "));
    await ctx.close();
  }

  // integridade: DELETE endpoint direto — cross-campaign 404
  {
    const camp2 = (await req(BASE, "POST", "/campaigns", { cookie: M, body: { name: "Outra T" } })).json?.campanha?.id;
    const r = await req(BASE, "DELETE", `/campaigns/${camp2}/territorios/${pais}`, { cookie: M });
    t("DELETE cross-campanha → 404", r.status === 404, String(r.status));
  }
} finally {
  await browser.close();
  await encerrarServidor(proc);
}
console.log(`\n${pass} ok, ${fail} falhas — shots em ${SHOTS}`);
process.exit(fail ? 1 : 0);
