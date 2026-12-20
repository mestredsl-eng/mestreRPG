// Regressão P1 (INTER 7883062904): `permissoesNatureza` vazava a classe
// sigilosa {H,MH,V,L} para titular sem visão do campo de natureza.
//  A) 4 fichas (Humano/Meta/Vampiro/Lobisomem) com `nat` visibilidade
//     "mestre" — payload do DONO é indistinguível e neutro;
//  B) controle positivo: ficha com `nat` visível recebe gates reais
//     diferenciados; mestre sempre recebe gates reais;
//  C) terceiro não recebe o bloco (inalterado).
import crypto from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("p1-sigilo-permissoes");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, {
    ficha: false, jogadores: { j1: "dono_sigiloso", j2: "terceiro" },
  });
  const M = cenario.cookieMestre;
  const cid = cenario.campId;
  const J1 = cenario.jogadores.j1.cookie;
  const J2 = cenario.jogadores.j2.cookie;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);
  const GET = (cookie, id) => req(BASE, "GET", `/characters/${id}`, { cookie });
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const agora = Date.now();

  sec("Setup — config sangue + templates (nat oculto / nat visível)");
  let r = await R("PUT", "/regras/config", { cookie: M, body: {
    sangue: {
      habilitado: true, campoCapacidadeId: "for", campoNaturezaId: "nat",
      capacidade: { modo: "valor" },
      naturezas: {
        "Humano": { categoriaContador: "H" },
        "Meta humano": { categoriaContador: "MH", metaHumanoComPoder: true },
        "Vampiro": { categoriaContador: "V" },
        "Lobisomem": { categoriaContador: "L" },
      },
    },
  } });
  t("S-1 PUT config → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);

  const tplOculto = crypto.randomUUID(), verOculto = crypto.randomUUID();
  const tplAberto = crypto.randomUUID(), verAberto = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    const mk = (tpl, ver, visNat) => {
      const estrutura = {
        versao: 1,
        secoes: [{ id: "s1", titulo: "A", ordem: 0, campos: [
          { id: "for", label: "FOR", tipo: "inteiro", semantico: "atributo", minimo: 0, maximo: 10 },
          { id: "nat", label: "Natureza", tipo: "selecao_unica", opcoes: ["Humano", "Meta humano", "Vampiro", "Lobisomem"], visibilidade: visNat },
        ] }],
        pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
      };
      db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,0,?,?)")
        .run(tpl, cid, "Ficha " + visNat, null, cenario.adminId, agora, agora);
      db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
        .run(ver, tpl, JSON.stringify(estrutura), agora, agora);
      db.prepare("update sheet_templates set current_version_id=? where id=?").run(ver, tpl);
    };
    mk(tplOculto, verOculto, "mestre");
    mk(tplAberto, verAberto, "todos");
    db.close();
  }

  const novoChar = (nome, ver, nat, membershipId = cenario.jogadores.j1.membershipId) => {
    const id = crypto.randomUUID();
    exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,0,?,?)`,
      id, cid, membershipId, ver, nome, JSON.stringify({ for: 5, nat }), "{}", "aprovada", agora, agora);
    return id;
  };
  const natures = ["Humano", "Meta humano", "Vampiro", "Lobisomem"];
  const charsOcultos = natures.map((n, i) => novoChar(`Oculto ${n}`, verOculto, n));
  const charAberto = novoChar("Aberto Vampiro", verAberto, "Vampiro");
  const charAbertoMH = novoChar("Aberto MH", verAberto, "Meta humano");

  const permissoes = async (cookie, id) => {
    const resp = await GET(cookie, id);
    return { status: resp.status, p: resp.json?.ficha?.permissoesNatureza, json: resp.json };
  };

  sec("A — titular sem visão do campo: payload indistinguível");
  const gates = [];
  for (const id of charsOcultos) {
    const g = await permissoes(J1, id);
    t(`A-${charsOcultos.indexOf(id) + 1} GET 200`, g.status === 200, `${g.status}`);
    gates.push(g.p);
  }
  const neutro = { podeSelecionarPoder: true, podeSelecionarDefeito: true };
  t("A-5 todos os gates neutros {true,true}", gates.every((g) => isDeepStrictEqual(g, neutro)),
    JSON.stringify(gates));
  t("A-6 payload indistinguível entre as 4 naturezas",
    gates.every((g) => isDeepStrictEqual(g, gates[0])));
  // E o campo nat realmente não aparece na estrutura visível do dono.
  const ficha1 = (await GET(J1, charsOcultos[0])).json?.ficha;
  const idsCampos = ficha1?.estrutura?.secoes?.flatMap((s) => s.campos.map((c) => c.id)) ?? [];
  t("A-7 campo nat oculto na estrutura do dono", !idsCampos.includes("nat"), JSON.stringify(idsCampos));

  sec("B — controle positivo: visão ⇒ gates reais diferenciados");
  const gMestreV = await permissoes(M, charsOcultos[3]); // Vampiro oculto, visão mestre
  t("B-1 mestre/Vampiro → {false,false}", isDeepStrictEqual(gMestreV.p, { podeSelecionarPoder: false, podeSelecionarDefeito: false }),
    JSON.stringify(gMestreV.p));
  const gMestreH = await permissoes(M, charsOcultos[0]); // Humano
  t("B-2 mestre/Humano → {false,true}", isDeepStrictEqual(gMestreH.p, { podeSelecionarPoder: false, podeSelecionarDefeito: true }),
    JSON.stringify(gMestreH.p));
  const gAbertoV = await permissoes(J1, charAberto); // dono, nat visível, Vampiro
  t("B-3 dono com campo visível/Vampiro → gates reais {false,false}",
    isDeepStrictEqual(gAbertoV.p, { podeSelecionarPoder: false, podeSelecionarDefeito: false }),
    JSON.stringify(gAbertoV.p));
  const gAbertoMH = await permissoes(J1, charAbertoMH); // Meta humano com poder
  t("B-4 dono visível/MetaComPoder → {true,true}",
    isDeepStrictEqual(gAbertoMH.p, { podeSelecionarPoder: true, podeSelecionarDefeito: true }),
    JSON.stringify(gAbertoMH.p));

  sec("C — terceiro sem acesso");
  const gTerceiro = await permissoes(J2, charsOcultos[0]);
  t("C-1 terceiro → 403 (ficha não exposta; bloco jamais emitido)",
    gTerceiro.status === 403, `${gTerceiro.status}`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n=== RESULTADO: ${pass} ok / ${fail} falhas ===`);
process.exit(fail ? 1 : 0);
