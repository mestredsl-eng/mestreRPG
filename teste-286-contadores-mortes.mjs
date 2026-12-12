// Smoke — contadores de mortes H/MH/V/L (v1.1.4, contrato
// docs/CONTRATO-CONTADORES-MORTES.md). Cobre: ocorrência canônica na
// mesma tx do epoch __morte, atribuição integral declarada pelo mestre,
// exclusão de auto-atribuição, jogador não atribui nem lista, correções
// (inocular/reativar/anular/espécie), contadores derivados na ficha,
// snapshot de espécie no momento da morte, proibição estrutural de
// edição manual e simetria NPC.
// Roda em banco NOVO isolado (prepararBanco — nunca o banco real).
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-contadores-mortes");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;
limparDir(DIR);
await prepararBanco(BANCO);

const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { ficha: false, jogadores: { j1: "jogador_mortes" } });
  const { cookieMestre: M, campId: cid, jogadores, membMestre } = cenario;
  const J = jogadores.j1.cookie;

  sec("Config: HP + natureza (sangue) com categoriaContador");
  {
    const r = await req(BASE, "PUT", `/campaigns/${cid}/regras/config`, {
      cookie: M,
      body: {
        hp: { habilitado: true, base: 100, porNivel: 0, edicaoPor: "ambos" },
        sangue: {
          habilitado: true,
          campoCapacidadeId: "for",
          campoNaturezaId: "nat",
          capacidade: { modo: "valor" },
          naturezas: {
            "Humano": {},
            "Vampiro": {},
            "Meta humano": {},
            "Lobisomem": {},
            "Criatura": { categoriaContador: "V" },
          },
        },
      },
    });
    t("PUT config hp+sangue -> 200", r.status === 200, JSON.stringify(r.json?.detalhes ?? r.json).slice(0, 300));
    const bad = await req(BASE, "PUT", `/campaigns/${cid}/regras/config`, {
      cookie: M,
      body: { sangue: { naturezas: { X: { categoriaContador: "Z" } } } },
    });
    t("categoriaContador inválido rejeitado", bad.status === 400, `status=${bad.status}`);
  }

  sec("Template: FOR + Natureza (selecao)");
  let verId;
  {
    const agora = Date.now();
    const db = abrirDb(BANCO);
    const tplId = crypto.randomUUID(); verId = crypto.randomUUID();
    const estrutura = {
      versao: 1,
      secoes: [{
        id: "s1", titulo: "Atributos", ordem: 0, campos: [
          { id: "for", label: "FOR", tipo: "inteiro", semantico: "atributo", minimo: 0, maximo: 10 },
          { id: "nat", label: "Natureza", tipo: "selecao_unica", opcoes: ["Humano", "Vampiro", "Meta humano", "Lobisomem", "Criatura", "Andróide"] },
        ],
      }],
      pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
    };
    db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
      .run(tplId, cid, "Ficha Mortes", null, cenario.adminId, agora, agora);
    db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
      .run(verId, tplId, JSON.stringify(estrutura), agora, agora);
    db.prepare("update sheet_templates set current_version_id=? where id=?").run(verId, tplId);
    db.close();
  }
  const novoChar = (nome, data, isNpc = 0, membershipId = membMestre) => {
    const id = crypto.randomUUID();
    const agora = Date.now();
    const db = abrirDb(BANCO);
    db.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, cid, membershipId, verId, nome, JSON.stringify({ for: 5, ...data }), "{}", "aprovada", isNpc, agora, agora);
    db.close();
    return id;
  };
  const vitV = novoChar("Vitima Vampira", { nat: "Vampiro" });
  const vitH = novoChar("Vitima Humana", { nat: "Humano" });
  const vitD = novoChar("Vitima Desconhecida", { nat: "Andróide" });
  const vitC = novoChar("Vitima Criatura", { nat: "Criatura" });
  const algoz = novoChar("Algoz", { nat: "Humano" });
  const suspeito = novoChar("Suspeito", { nat: "Meta humano" });
  const npc = novoChar("NPC Morto", { nat: "Lobisomem" }, 1);

  const ficha = async (id, cookie = M) =>
    (await req(BASE, "GET", `/characters/${id}`, { cookie })).json?.personagem;
  const matar = (id, extra = {}, cookie = M) =>
    req(BASE, "POST", `/characters/${id}/hp`, { cookie, body: { acao: "dano", quantidade: 999, motivo: "golpe fatal", ...extra } });
  const contadores = async (id) => (await ficha(id))?.contadoresMortes;

  async function prepararCaixao(id) {
    const itemId = crypto.randomUUID();
    const db = abrirDb(BANCO);
    db.prepare("INSERT INTO inventory_entries (id, character_id, name, quantity, data, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)")
      .run(itemId, id, "Caixão pessoal", JSON.stringify({ regra: { kind: "item", key: "caixao_pessoal" } }), Date.now(), Date.now());
    db.close();
    const acao = (acao) => req(BASE, "POST", `/characters/${id}/vampiro`, { cookie: M, body: { acao, itemId } });
    t("vínculo do caixão canônico", (await acao("vincular-caixao")).status === 200);
    return () => acao("destruir-caixao");
  }

  sec("Morte confirmada gera ocorrência + contadores derivados");
  {
    t("contador inicial zerado", JSON.stringify(await contadores(algoz)) === JSON.stringify({ H: 0, MH: 0, V: 0, L: 0 }), JSON.stringify(await contadores(algoz)));
    t("jogador não administra ciclo vampírico", (await req(BASE, "POST", `/characters/${vitV}/vampiro`, {
      cookie: J, body: { acao: "linhagem", progenitorId: null },
    })).status === 403);
    const destruir = await prepararCaixao(vitV);
    const r = await matar(vitV, { atribuicao: [{ characterId: algoz, papel: "responsavel" }, { characterId: suspeito }] });
    t("dano letal -> 200", r.status === 200, `status=${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
    t("HP zero com caixão intacto não gera ocorrência", (await req(BASE, "GET", `/campaigns/${cid}/mortes`, { cookie: M })).json.ocorrencias.length === 0);
    t("destruir caixão confirma morte", (await destruir()).status === 200);
    t("retry da destruição aceito", (await destruir()).status === 200);
    const recuperar = await req(BASE, "POST", `/characters/${vitV}/hp`, { cookie: M, body: { acao: "recuperar", quantidade: 5 } });
    t("HP comum não reverte morte definitiva", recuperar.status === 409);
    const ressuscitar = await req(BASE, "POST", `/characters/${vitV}/ressuscitar`, { cookie: M, body: {} });
    t("ressurreição comum não reverte morte definitiva", ressuscitar.status === 409);
    t("vitima não se atribui (contador próprio 0)", JSON.stringify(await contadores(vitV)) === JSON.stringify({ H: 0, MH: 0, V: 0, L: 0 }));
    t("algoz +1 Vampiro", (await contadores(algoz))?.V === 1, JSON.stringify(await contadores(algoz)));
    t("suspeito +1 Vampiro (crédito integral)", (await contadores(suspeito))?.V === 1, JSON.stringify(await contadores(suspeito)));
    const lista = await req(BASE, "GET", `/campaigns/${cid}/mortes`, { cookie: M });
    t("GET /mortes mestre -> lista", lista.status === 200 && lista.json.ocorrencias.length === 1, `status=${lista.status}`);
    const oc = lista.json.ocorrencias[0];
    t("ocorrência: categoria V + espécie Vampiro", oc.categoria === "V" && oc.especieRotulo === "Vampiro", JSON.stringify({ c: oc.categoria, e: oc.especieRotulo }));
    t("ocorrência: 2 atribuídos ativos", oc.atribuidos?.length === 2 && oc.atribuidos.every((a) => a.estado === "ativo"), JSON.stringify(oc.atribuidos));
    t("jogador GET /mortes -> 403", (await req(BASE, "GET", `/campaigns/${cid}/mortes`, { cookie: J })).status === 403);
    t("jogador POST hp c/ atribuicao -> 403", (await matar(vitH, { atribuicao: [{ characterId: algoz }] }, J)).status === 403);
  }

  sec("Morte sem natureza mapeada = desconhecida (não conta)");
  {
    await matar(vitD, { atribuicao: [{ characterId: algoz }] });
    t("algoz V continua 1 (desconhecida não conta)", (await contadores(algoz))?.V === 1, JSON.stringify(await contadores(algoz)));
    const lista = await req(BASE, "GET", `/campaigns/${cid}/mortes`, { cookie: M });
    const oc = lista.json.ocorrencias.find((o) => o.vitimaId === vitD);
    t("ocorrência desconhecida: categoria null", !!oc && oc.categoria === null, JSON.stringify(oc?.categoria));
    // confirma espécie -> passa a contar retroativamente
    const esp = await req(BASE, "POST", `/campaigns/${cid}/mortes/${oc.id}/especie`, { cookie: M, body: { categoria: "H", especieRotulo: "Andróide" } });
    t("POST especie -> 200", esp.status === 200, `status=${esp.status}`);
    t("algoz +1 Humano após confirmação", (await contadores(algoz))?.H === 1, JSON.stringify(await contadores(algoz)));
  }

  sec("Override categoriaContador + auto-atribuição + NPC");
  {
    const destruir = await prepararCaixao(vitC);
    t("caixão pode ser destruído antes do HP", (await destruir()).status === 200);
    await matar(vitC, { atribuicao: [{ characterId: vitC }, { characterId: algoz }] });
    t("criatura mapeada p/ V via categoriaContador", (await contadores(algoz))?.V === 2, JSON.stringify(await contadores(algoz)));
    const lista = await req(BASE, "GET", `/campaigns/${cid}/mortes`, { cookie: M });
    const oc = lista.json.ocorrencias.find((o) => o.vitimaId === vitC);
    console.log("  [dbg vitC]", JSON.stringify(oc?.atribuidos));
    t("auto-atribuição filtrada", oc?.atribuidos?.length === 1 && oc.atribuidos[0].characterId === algoz, JSON.stringify(oc?.atribuidos));
    await matar(npc, { atribuicao: [{ characterId: suspeito }] });
    t("NPC morto atribui igual", (await contadores(suspeito))?.L === 1, JSON.stringify(await contadores(suspeito)));
  }

  sec("Correções: inocentar / re-atribuir / anular");
  {
    const lista = await req(BASE, "GET", `/campaigns/${cid}/mortes`, { cookie: M });
    const ocV = lista.json.ocorrencias.find((o) => o.vitimaId === vitV);
    const r1 = await req(BASE, "POST", `/campaigns/${cid}/mortes/${ocV.id}/inocentar`, { cookie: M, body: { characterId: suspeito } });
    t("inocular -> 200", r1.status === 200, `status=${r1.status}`);
    t("suspeito perde V (1->0)", (await contadores(suspeito))?.V === 0, JSON.stringify(await contadores(suspeito)));
    t("algoz mantém V (inocentar é por personagem)", (await contadores(algoz))?.V === 2, JSON.stringify(await contadores(algoz)));
    const r2 = await req(BASE, "POST", `/campaigns/${cid}/mortes/${ocV.id}/atribuir`, { cookie: M, body: { characterId: suspeito, papel: "suspeito" } });
    t("re-atribuir inocentado -> 200", r2.status === 200, `status=${r2.status}`);
    t("suspeito recupera V", (await contadores(suspeito))?.V === 1, JSON.stringify(await contadores(suspeito)));
    const r3 = await req(BASE, "POST", `/campaigns/${cid}/mortes/${ocV.id}/anular`, { cookie: M, body: { motivo: "falsa morte" } });
    t("anular -> 200", r3.status === 200, `status=${r3.status}`);
    t("anulada zera V de ambos", (await contadores(algoz))?.V === 1 && (await contadores(suspeito))?.V === 0, `${JSON.stringify(await contadores(algoz))} ${JSON.stringify(await contadores(suspeito))}`);
    const r4 = await req(BASE, "POST", `/campaigns/${cid}/mortes/${ocV.id}/atribuir`, { cookie: M, body: { characterId: algoz } });
    t("atribuir em anulada -> 409", r4.status === 409, `status=${r4.status}`);
    t("jogador não corrige -> 403", (await req(BASE, "POST", `/campaigns/${cid}/mortes/${ocV.id}/anular`, { cookie: J, body: {} })).status === 403);
  }

  sec("Snapshot de espécie + proibição de edição manual + re-morte");
  {
    // muda a natureza DEPOIS da morte — categoria da ocorrência é snapshot
    const db = abrirDb(BANCO);
    db.prepare("update characters set data=? where id=?")
      .run(JSON.stringify({ for: 5, nat: "Humano" }), vitV);
    db.close();
    const lista = await req(BASE, "GET", `/campaigns/${cid}/mortes`, { cookie: M });
    const ocV = lista.json.ocorrencias.find((o) => o.vitimaId === vitV);
    t("categoria permanece V (snapshot)", ocV.categoria === "V", ocV.categoria);
    // tentativa de edição manual de contador via PATCH — stripped
    const patch = await req(BASE, "PATCH", `/characters/${algoz}`, { cookie: M, body: { data: { for: 5, nat: "Humano", __contadoresMortes: { H: 99, MH: 0, V: 0, L: 0 } } } });
    t("PATCH c/ contador forjado aceito mas inócuo", [200, 201].includes(patch.status), `status=${patch.status}`);
    t("contador real inalterado", (await contadores(algoz))?.V === 1 && (await contadores(algoz))?.H === 1, JSON.stringify(await contadores(algoz)));
    // re-morte: mato vitH (1ª), ressuscito e mato de novo -> 2ª ocorrência
    const m1 = await matar(vitH, { atribuicao: [{ characterId: algoz }] });
    t("1ª morte vitH -> 200", m1.status === 200, `status=${m1.status} ${JSON.stringify(m1.json).slice(0, 160)}`);
    const antes = (await req(BASE, "GET", `/campaigns/${cid}/mortes`, { cookie: M })).json.ocorrencias.length;
    const rs = await req(BASE, "POST", `/characters/${vitH}/ressuscitar`, { cookie: M, body: { motivo: "volta" } });
    t("ressuscitar vitH -> 200", rs.status === 200, `status=${rs.status} ${JSON.stringify(rs.json).slice(0, 160)}`);
    // HP permanece 0 após ressurreição (DP-8) — recupera antes do 2º dano
    // (aplicarHp rejeita dano em HP=0: "HP já está em zero").
    const rec = await req(BASE, "POST", `/characters/${vitH}/hp`, { cookie: M, body: { acao: "recuperar", quantidade: 100, motivo: "cura" } });
    t("recuperar vitH -> 200", rec.status === 200, `status=${rec.status} ${JSON.stringify(rec.json).slice(0, 160)}`);
    const m2 = await matar(vitH, { atribuicao: [{ characterId: algoz }] });
    t("2ª morte vitH -> 200", m2.status === 200, `status=${m2.status} ${JSON.stringify(m2.json).slice(0, 160)}`);
    const depois = (await req(BASE, "GET", `/campaigns/${cid}/mortes`, { cookie: M })).json.ocorrencias.length;
    t("segunda morte = segunda ocorrência", depois === antes + 1, `${antes} -> ${depois}`);
    t("algoz H=3 (vitD confirmada + 2x vitH)", (await contadores(algoz))?.H === 3, JSON.stringify(await contadores(algoz)));
    // dedup: HP já 0 — novo dano não cria epoch nem ocorrência
    const n0 = (await req(BASE, "GET", `/campaigns/${cid}/mortes`, { cookie: M })).json.ocorrencias.length;
    await matar(vitH);
    const n1 = (await req(BASE, "GET", `/campaigns/${cid}/mortes`, { cookie: M })).json.ocorrencias.length;
    t("dano em já-morto não duplica ocorrência", n1 === n0, `${n0} -> ${n1}`);
  }

  sec("Placar");
  console.log(`\n${pass} ok, ${fail} falhas`);
  if (fail) process.exitCode = 1;
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
