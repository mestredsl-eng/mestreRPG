#!/usr/bin/env node
// Probe FILHO — reproduz a janela de corrida do "UI. painel atualiza
// saldo em tempo real" (saldoTela=null db=4). Determinístico: atrasa
// o GET /api/characters/:id/sangue APÓS o reload do painel iniciar,
// alargando a janela em que PainelSangue exibe "Carregando…" (o bloco
// de saldo só renderiza com !carregando). Amostra innerText a 10ms.
import crypto from "node:crypto";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, encerrarServidor, limparDir, req, sessao,
} from "./teste-base.mjs";

const DIR = dirTeste("sangue-flake-probe");
const BANCO = join(DIR, "mestre-rpg.db");
const ARQ = join(DIR, "arquivos");
const BKS = join(DIR, "backups");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

function db() { return abrirDb(BANCO); }
function setSangue(charId, sangue) {
  const w = db();
  try {
    const row = w.prepare("select data from characters where id=?").get(charId);
    const data = JSON.parse(row.data || "{}");
    data.__sangue = sangue;
    w.prepare("update characters set data=? where id=?").run(JSON.stringify(data), charId);
  } finally { w.close(); }
}
function setSangueConfig(campId, sangue) {
  const w = db();
  try {
    const rs = w.prepare("select id, config from rule_sets where campaign_id=? and is_active=1").get(campId);
    const cfg = JSON.parse(rs.config || "{}");
    cfg.sangue = sangue;
    w.prepare("update rule_sets set config=? where id=?").run(JSON.stringify(cfg), rs.id);
  } finally { w.close(); }
}
function saldoDe(charId) {
  const w = db();
  try {
    const row = w.prepare("select data from characters where id=?").get(charId);
    return JSON.parse(row.data || "{}").__sangue?.saldo ?? null;
  } finally { w.close(); }
}

const CFG = {
  habilitado: true, campoCapacidadeId: "cap", campoNaturezaId: "nat",
  capacidade: { modo: "valor" },
  naturezas: { Humano: { recuperacao: "descansar" }, Vampiro: { recuperacao: "alimentar" } },
  recuperacaoSangue: { habilitado: true, acoes: { descansar: { habilitada: true, quantidade: 2 }, alimentar: { habilitada: true, quantidade: 3 } } },
  poderes: { poder_fogo: { custo: 1 } },
};

try {
  await prepararBanco(BANCO);
  mkdirSync(ARQ, { recursive: true });
  mkdirSync(BKS, { recursive: true });
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: ARQ, backups: BKS });
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, {
    campanha: "Campanha Sangue Probe", jogadores: { j1: "jog_probe1" },
  });
  const CID = c.campId, M = c.cookieMestre, J1 = c.jogadores.j1.cookie;

  await req(BASE, "POST", `/campaigns/${CID}/regras/elementos`, {
    cookie: M, body: { kind: "poder", key: "poder_fogo", name: "Poder de Fogo", definition: { disponivel: true } },
  });
  const mod = await req(BASE, "POST", `/campaigns/${CID}/sheet-templates`, { cookie: M, body: { name: "Ficha Probe" } });
  const tid = mod.json.modelo.id, vid = mod.json.modelo.versionId;
  await req(BASE, "PUT", `/campaigns/${CID}/sheet-templates/${tid}/versions/${vid}`, {
    cookie: M, body: { estrutura: {
      versao: 1,
      secoes: [{ id: "s1", titulo: "Sangue", ordem: 0, campos: [
        { id: "cap", label: "Capacidade", tipo: "inteiro", semantico: "atributo", minimo: 1, maximo: 30 },
        { id: "nat", label: "Natureza", tipo: "selecao_unica", semantico: "livre", opcoes: ["Humano", "Vampiro"] },
        { id: "poderes", label: "Poderes", tipo: "selecao_nivel", semantico: "poder", regraKind: "poder", usadoEmTestes: true },
      ] }],
      pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
    } },
  });
  await req(BASE, "POST", `/campaigns/${CID}/sheet-templates/${tid}/publish`, { cookie: M, body: { versionId: vid } });
  setSangueConfig(CID, CFG);

  const pj = await req(BASE, "POST", `/campaigns/${CID}/characters`, {
    cookie: J1, body: { name: "Herói Probe", templateVersionId: vid, data: { cap: 10, nat: "Humano", poderes: [{ key: "poder_fogo", nivel: 2 }] } },
  });
  const CHAR = pj.json?.personagem?.id ?? pj.json?.id;
  setSangue(CHAR, { saldo: 5, capacidade: 10, usos: {}, historico: [] });

  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  await ctx.addCookies([{ name: "mestre_rpg_session", value: J1.split("=").pop(), url: BASE }]);
  const page = await ctx.newPage();

  const abrirFicha = async () => {
    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Campanhas" }).first().click();
    await page.locator(".cartao-campanha", { hasText: "Campanha Sangue Probe" }).click();
    await page.getByRole("tab", { name: "Personagens", exact: true }).click();
    await page.locator("tr.clicavel", { hasText: "Herói Probe" }).first().click();
    await page.waitForSelector(".painel-sangue-leitura", { timeout: 15000 });
    await page.waitForFunction(() => {
      const p = document.querySelector(".painel-sangue-leitura");
      return p && !p.innerText.includes("Carregando");
    }, { timeout: 15000 });
  };
  await abrirFicha();

  // 1ª ativação com ACK engolido (commit sem resposta) — igual à suíte.
  await page.evaluate(() => {
    const s = window.__mesaSocket;
    const original = s.emit.bind(s);
    s.__drop = 1;
    s.emit = (ev, payload, cb) => {
      if (ev === "sangue:ativar" && payload && typeof payload === "object" && s.__drop > 0) {
        s.__drop--;
        return original(ev, payload, () => undefined);
      }
      return original(ev, payload, cb);
    };
  });
  await page.getByRole("button", { name: "Usar Poder de Fogo sem rolagem" }).click();
  for (let i = 0; i < 80 && saldoDe(CHAR) !== 4; i++) await new Promise((r) => setTimeout(r, 100));
  console.log("probe: 1ª ativação commitada, db saldo =", saldoDe(CHAR));

  await page.goto("about:blank");
  await abrirFicha();

  // Atraso dirigido: todo GET /characters/*/sangue a partir de agora
  // leva 1500ms — alarga a janela "Carregando…" do painel.
  await page.route("**/api/characters/*/sangue", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });

  // Amostragem de alta frequência do painel a partir do clique.
  await page.evaluate(() => {
    window.__amostras = [];
    window.__amostrando = true;
    const iv = setInterval(() => {
      if (!window.__amostrando) { clearInterval(iv); return; }
      const p = document.querySelector(".painel-sangue-leitura");
      window.__amostras.push({
        t: Date.now(),
        existe: !!p,
        texto: p ? p.innerText.replace(/\s+/g, " ").slice(0, 160) : null,
      });
    }, 10);
  });

  await page.getByRole("button", { name: "Usar Poder de Fogo sem rolagem" }).click();
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll(".ficha-poder-acao"))
      .some((el) => /Poder de Fogo ativado/.test(el.textContent || "")),
  { timeout: 15000 });
  console.log("probe: confirmação 'Poder de Fogo ativado' renderizada");

  // Reproduz o assert da suíte NO MESMO instante (sem espera extra).
  const txtImediato = await page.locator(".painel-sangue-leitura").innerText();
  const m = txtImediato.match(/Saldo de Sangue\s*\n?\s*(\d+)/);
  console.log("probe: saldoNaTela imediato =", m ? Number(m[1]) : null,
    "| db =", saldoDe(CHAR));
  console.log("probe: innerText imediato =", JSON.stringify(txtImediato.replace(/\s+/g, " ").slice(0, 200)));

  await page.waitForTimeout(2500); // deixa o GET atrasado resolver
  await page.evaluate(() => { window.__amostrando = false; });
  const amostras = await page.evaluate(() => window.__amostras);
  const janelas = amostras.filter((a) => a.texto && !/Saldo de Sangue/.test(a.texto));
  console.log("probe: amostras sem 'Saldo de Sangue':", janelas.length, "de", amostras.length);
  for (const a of janelas.slice(0, 8)) console.log("   t+", a.t - amostras[0].t, "ms:", JSON.stringify(a.texto));
  const fim = amostras[amostras.length - 1];
  console.log("probe: última amostra:", JSON.stringify((fim?.texto ?? "").slice(0, 160)));

  await browser.close();
} finally {
  encerrarServidor(proc);
  limparDir(DIR);
}
