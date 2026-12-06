// Sonda FILHO C3-armadura (#536): proteção natural 1D20 só para Lobisomem (categoria L).
// Vetor determinístico: ataque de prata que conecta (sem imunidade) em alvo L sem
// equipamento deve registrar dano.protecao >= 1 (o D20 natural); mesmo setup em alvo
// H deve registrar protecao === 0. Prova também que nenhum item/equipamento é criado.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, req, abrirDb, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-c3-armadura");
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

  const cenario = await criarCenario(BASE, BANCO, { ficha: false, jogadores: {} });
  const { cookieMestre: M, campId: cid, membMestre } = cenario;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const q1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const agora = Date.now();

  sec("Config + template de combate");
  {
    const r = await R("PUT", "/regras/config", {
      cookie: M,
      body: {
        hp: { habilitado: true, base: 100, porNivel: 0, edicaoPor: "ambos" },
        conversaoFerimento: { habilitada: false, limiares: [] },
        sangue: {
          habilitado: true, campoCapacidadeId: "for", campoNaturezaId: "nat",
          capacidade: { modo: "valor" },
          naturezas: { "Humano": {}, "Vampiro": {}, "Meta humano": {}, "Lobisomem": {} },
        },
      },
    });
    t("PUT config -> 200", r.status === 200, `${r.status}`);
  }
  let verId;
  {
    const db = abrirDb(BANCO);
    const tplId = crypto.randomUUID(); verId = crypto.randomUUID();
    const int = (id, label) => ({ id, label, tipo: "inteiro", semantico: "livre", minimo: 0, maximo: 30 });
    const estrutura = {
      versao: 1,
      secoes: [{
        id: "s1", titulo: "Combate", ordem: 0, campos: [
          int("for", "Força"), int("des", "Destreza"), int("af", "Armas de Fogo"),
          int("ab", "Armas Brancas"), int("luta", "Luta"), int("hum", "Humanidade"),
          int("cor", "Coragem"), int("ac", "Auto Controlhe"), int("esq", "Esquiva"),
          { id: "nat", label: "Natureza", tipo: "selecao_unica", opcoes: ["Humano", "Vampiro", "Meta humano", "Lobisomem"] },
        ],
      }],
      pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
    };
    db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
      .run(tplId, cid, "Ficha Combate", null, cenario.adminId, agora, agora);
    db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
      .run(verId, tplId, JSON.stringify(estrutura), agora, agora);
    db.prepare("update sheet_templates set current_version_id=? where id=?").run(verId, tplId);
    db.close();
  }
  const BASE_DADOS = { for: 5, des: 5, af: 5, ab: 5, luta: 5, hum: 5, cor: 5, ac: 5, esq: 0, nat: "Humano" };
  const novoChar = (nome, data) => {
    const id = crypto.randomUUID();
    exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, membMestre, verId, nome,
      JSON.stringify({ ...BASE_DADOS, ...data, __npcVisivel: { visivel: true } }), "{}", "aprovada", 1, agora, agora);
    return id;
  };
  const equipArma = (charId, nome, data) => {
    const id = crypto.randomUUID();
    exec(`insert into equipment_entries (id,character_id,name,kind,slot,equipped,description,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
      id, charId, nome, "arma", "maos", 1, null, JSON.stringify(data), agora, agora);
    return id;
  };
  const addMuni = (charId, tipo, qtd, regra = null) => {
    const id = crypto.randomUUID();
    exec(`insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, charId, `Munição ${tipo}`, qtd, null, "Suprimentos", null, null, null,
      JSON.stringify({ combate: { municaoTipo: tipo }, ...(regra ? { regra } : {}) }), agora, agora);
    return id;
  };

  sec("Setup: arma de prata + alvos L e H sem equipamento");
  const regraSet = q1("select id from rule_sets where campaign_id=? and is_active=1", cid);
  t("ruleset ativo", !!regraSet?.id);
  exec(`insert or ignore into rule_definitions
    (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), regraSet.id, "item", "municao_prata", "Munição de prata",
    "Munição", null, JSON.stringify({ descricao: "Munição de prata", subcategoria: "Munição", ordem: 12 }),
    agora, agora);

  const atirador = novoChar("Atirador Prata FILHO", { af: 5, des: 5 });
  const alvoL = novoChar("Alvo Lobisomem FILHO", { nat: "Lobisomem", esq: 0 });
  const alvoH = novoChar("Alvo Humano FILHO", { nat: "Humano", esq: 0 });
  const arma = equipArma(atirador, "Rifle prata", { combate: { tipo: "arma_fogo", danoMaximo: 20, danoDado: 20, municaoTipo: "9mm" } });
  const muniPrata = addMuni(atirador, "9mm", 500, { kind: "item", key: "municao_prata" });
  t("setup arma+prata", !!arma && !!muniPrata);
  t("alvos sem equipamento protetor",
    q1("select count(*) c from equipment_entries where character_id in (?,?) and equipped=1 and kind='protecao'", alvoL, alvoH).c === 0);

  const criaEncontro = async (alvoId, nome) => {
    const r = await R("POST", "/encontros", { cookie: M, body: {
      nome, participantes: [
        { tipo: "npc", characterId: atirador },
        { tipo: "npc", characterId: alvoId },
      ] } });
    return r.json?.encontro;
  };
  const proximaRodada = async (encId) => {
    for (let i = 0; i < 2; i++) await R("POST", `/encontros/${encId}/turno`, { cookie: M, body: { acao: "avancar" } });
  };
  const definirVez = async (encId) => {
    const enc = (await R("GET", `/encontros/${encId}`, { cookie: M })).json.encontro;
    return R("POST", `/encontros/${encId}/turno`, { cookie: M, body: { acao: "definir", indice: enc.ordem.indexOf(`npc:${atirador}`) } });
  };
  // coletor: ataca até N resoluções com dano efetivo (não-imunidade)
  const coletar = async (alvoId, rotulo, maxTent = 150) => {
    const enc = await criaEncontro(alvoId, `C3 armadura ${rotulo}`);
    const achados = [];
    for (let i = 0; i < maxTent && achados.length < 5; i++) {
      await proximaRodada(enc.id);
      await definirVez(enc.id);
      const r = await R("POST", `/encontros/${enc.id}/ataque`, { cookie: M, body: {
        alvoAtorId: `npc:${alvoId}`,
        arma: { tipo: "arma_fogo", equipmentId: arma, municaoInventarioId: muniPrata },
        requestId: `c3nat-${rotulo}-${i}-${crypto.randomUUID().slice(0, 8)}`,
      } });
      if (r.status !== 201) continue;
      const res = r.json?.resolucao?.resultado;
      if (res?.dano && res.imunidade === false) achados.push(res.dano);
    }
    return achados;
  };

  sec("L — Lobisomem recebe 1D20 natural (prata fere, proteção > 0)");
  const danosL = await coletar(alvoL, "L");
  t("L-1 ataques de prata conectaram", danosL.length >= 3, `n=${danosL.length}`);
  t("L-2 proteção natural rolada em todo acerto (>=1, <=20 — só 1 dado)",
    danosL.length > 0 && danosL.every((d) => d.protecao >= 1 && d.protecao <= 20),
    JSON.stringify(danosL.map((d) => d.protecao)));
  t("L-3 dano.final = bruto - proteção (coerente)",
    danosL.every((d) => d.final === Math.max(0, d.bruto - d.protecao)),
    JSON.stringify(danosL[0]));

  sec("H — Humano não recebe proteção natural");
  const danosH = await coletar(alvoH, "H");
  t("H-1 ataques de prata conectaram", danosH.length >= 3, `n=${danosH.length}`);
  t("H-2 proteção zero sem equipamento nem natureza L",
    danosH.length > 0 && danosH.every((d) => d.protecao === 0),
    JSON.stringify(danosH.map((d) => d.protecao)));

  sec("Integridade — armadura natural não cria itens");
  const eqL = q1("select count(*) c from equipment_entries where character_id=?", alvoL).c;
  const invArmadura = q1("select count(*) c from inventory_entries where character_id=? and name like '%armadura%'", alvoL).c;
  t("L-4 nenhum equipamento criado para o alvo", eqL === 0, `eq=${eqL}`);
  t("L-5 nenhum item de armadura no inventário", invArmadura === 0, `inv=${invArmadura}`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
