// Smoke #286 — Combate C2 (contrato TG 7403336502 + adendos
// 7403496842/7403657718/7404048653):
//  A) cadeia à distância — Armas de Fogo→Destreza→espécie→dano,
//     munição debitada atomicamente, falha de etapa aborta;
//  B) sem munição compatível → 422 sem consumir ação;
//  C) corpo a corpo — Armas Brancas+Luta / desarmado Força, matriz
//     espécie→campo e imunidade V/L a armas comuns; C3 prata só via
//     item canônico municao_prata no ruleset ativo, com seleção da pilha;
//  D) economia — 1 ação + 1 movimento por rodada, replay requestId,
//     permissões de jogador (só na própria vez);
//  E) dano via caminho canônico — HP reduz, HP0→morte só via
//     avaliarMorte + ocorrência + notícia.
// O D10 é probabilístico. A fixture usa dificuldade reduzida e os
// cenários de cadeia completa renovam a rodada entre tentativas.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-combate-c2");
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

  const cenario = await criarCenario(BASE, BANCO, { ficha: false, jogadores: { j1: "j1_c2", j2: "j2_c2" } });
  const { cookieMestre: M, campId: cid, jogadores, membMestre } = cenario;
  const J1 = jogadores.j1.cookie;

  sec("Config: HP + natureza (espécies do combate)");
  {
    const r = await req(BASE, "PUT", `/campaigns/${cid}/regras/config`, {
      cookie: M,
      body: {
        dados: { d10SucessoMinimo: 2 },
        hp: { habilitado: true, base: 100, porNivel: 0, edicaoPor: "ambos" },
        conversaoFerimento: { habilitada: false, limiares: [] },
        sangue: {
          habilitado: true, campoCapacidadeId: "for", campoNaturezaId: "nat",
          capacidade: { modo: "valor" },
          naturezas: { "Humano": {}, "Vampiro": {}, "Meta humano": {}, "Lobisomem": {} },
        },
      },
    });
    t("PUT config -> 200 com mínimo D10 da fixture", r.status === 200 && r.json?.config?.dados?.d10SucessoMinimo === 2,
      JSON.stringify(r.json?.detalhes ?? r.json).slice(0, 300));
  }

  sec("Template: campos de combate por rótulo");
  let verId;
  {
    const agora = Date.now();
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
  const novoChar = (nome, data, isNpc = 1, membershipId = membMestre) => {
    const id = crypto.randomUUID();
    const agora = Date.now();
    const db = abrirDb(BANCO);
    db.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, cid, membershipId, verId, nome, JSON.stringify({ ...BASE_DADOS, ...data, ...(isNpc ? { __npcVisivel: { visivel: true } } : {}) }), "{}", "aprovada", isNpc, agora, agora);
    db.close();
    return id;
  };
  // Pools altos estabilizam a cadeia; o atirador ruim ainda testa pool zero.
  const atirador = novoChar("Atirador", { af: 30, des: 30, hum: 30 });
  const atiradorRuim = novoChar("Atirador Ruim", { af: 0, ab: 0, luta: 0, for: 0, des: 0, hum: 0 });
  const melee = novoChar("Lutador", { af: 0 });
  const alvoHum = novoChar("Alvo Humano", { esq: 0 });
  const alvoVam = novoChar("Alvo Vampiro", { nat: "Vampiro", esq: 0 });
  const alvoLob = novoChar("Alvo Lobisomem", { nat: "Lobisomem", esq: 0 });
  const alvoMorto = novoChar("Alvo Fatal", { esq: 0 });
  novoChar("PJ Um", {}, 0, jogadores.j1.membershipId);

  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const q1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const agora = Date.now();
  const equipArma = (charId, nome, data, kind = "arma") => {
    const id = crypto.randomUUID();
    exec(`insert into equipment_entries (id,character_id,name,kind,slot,equipped,description,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
      id, charId, nome, kind, "maos", 1, null, JSON.stringify(data), agora, agora);
    return id;
  };
  const addArmaInv = (charId, nome, data) => {
    const id = crypto.randomUUID();
    exec(`insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, charId, nome, 1, null, "Armas", null, null, null, JSON.stringify(data), agora, agora);
    return id;
  };
  const addMuni = (charId, tipo, qtd, regra = null) => {
    const id = crypto.randomUUID();
    exec(`insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, charId, `Munição ${tipo}`, qtd, null, "Suprimentos", null, null, null,
      JSON.stringify({ combate: { municaoTipo: tipo }, ...(regra ? { regra } : {}) }), agora, agora);
    return id;
  };
  const hpDe = (charId) => {
    const r = q1("select data from characters where id=?", charId);
    return JSON.parse(r.data)?.__hp?.atual ?? null;
  };
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);
  // Estes cenários validam material/munição, não a reação defensiva.
  // A reação em si continua homologada nos casos H-5/H-6/H-7.
  const marcarReacaoUsada = async (encId, atorId) => {
    const encontro = (await R("GET", `/encontros/${encId}`, { cookie: M })).json.encontro;
    const data = encontro.data && typeof encontro.data === "object" ? { ...encontro.data } : {};
    const economiaAtual = data.economia && typeof data.economia === "object" ? data.economia : {};
    const economia = economiaAtual.rodada === encontro.rodada
      ? economiaAtual
      : { rodada: encontro.rodada, porAtor: {} };
    const porAtor = { ...(economia.porAtor ?? {}) };
    porAtor[atorId] = { ...(porAtor[atorId] ?? {}), reacao: true };
    data.economia = { rodada: encontro.rodada, porAtor };
    exec("update combat_encounters set data=? where id=?", JSON.stringify(data), encId);
  };

  const criaEncontro = async (participantes, nome = "Teste C2") => {
    const r = await R("POST", "/encontros", { cookie: M, body: { nome, participantes } });
    return r.json?.encontro;
  };
  const ordemLen = async (encId) =>
    (await R("GET", `/encontros/${encId}`, { cookie: M })).json.encontro.ordem.length;
  const definirVez = async (encId, atorId) => {
    const enc = (await R("GET", `/encontros/${encId}`, { cookie: M })).json.encontro;
    const idx = enc.ordem.indexOf(atorId);
    return R("POST", `/encontros/${encId}/turno`, { cookie: M, body: { acao: "definir", indice: idx } });
  };
  const proximaRodada = async (encId, n) => {
    for (let i = 0; i < n; i++) await R("POST", `/encontros/${encId}/turno`, { cookie: M, body: { acao: "avancar" } });
  };
  /** Loop de ataques entre rodadas até `okCond(resultado)` — o motor
   *  D10 é probabilístico; cada tentativa consome a ação da rodada. */
  const atacarLoop = async (encId, nParticipantes, alvoAtorId, armaBody, okCond, { cookie = M, maxTent = 40, pularDefesa = false } = {}) => {
    let ultimo = null;
    for (let i = 0; i < maxTent; i++) {
      // nova rodada a cada tentativa — a ação da rodada corrente pode
      // já ter sido consumida por ataque anterior
      await proximaRodada(encId, nParticipantes);
      await definirVez(encId, armaBody.__ator ?? null);
      if (pularDefesa) await marcarReacaoUsada(encId, alvoAtorId);
      const body = { alvoAtorId, arma: armaBody.arma, requestId: `loop-${encId}-${i}-${crypto.randomUUID().slice(0, 8)}` };
      const r = await R("POST", `/encontros/${encId}/ataque`, { cookie, body });
      ultimo = r;
      if (r.status !== 201) return { r, res: null, tentativas: i + 1 };
      const res = r.json?.resolucao?.resultado ?? null;
      if (res && okCond(res)) return { r, res, tentativas: i + 1 };
    }
    return { r: ultimo, res: null, tentativas: maxTent };
  };

  sec("A — ataque à distância + munição");
  const alvoTiro = novoChar("Alvo de Tiro", { esq: 0 });
  const encA = await criaEncontro([
    { tipo: "npc", characterId: atirador },
    { tipo: "npc", characterId: alvoTiro },
  ], "Tiro à distância");
  t("A-0 encontro criado", !!encA?.id);
  const armaFogo = equipArma(atirador, "Pistola 9mm", { combate: { tipo: "arma_fogo", danoMaximo: 20, danoDado: 20, municaoTipo: "9mm" } });
  const muniId = addMuni(atirador, "9mm", 60);
  t("A-1 setup arma+60 munições", !!armaFogo && !!muniId);

  await definirVez(encA.id, `npc:${atirador}`);
  let r = await R("POST", `/encontros/${encA.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoTiro}`, arma: { tipo: "arma_fogo", equipmentId: armaFogo }, requestId: "atk-fogo-1",
  } });
  t("A-2 ataque fogo -> 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 250)}`);
  const resolucaoNormalizada = q1(
    "select sequence, request_id, payload_hash, payload from combat_encounter_resolutions where encounter_id=? and request_id=?",
    encA.id, "atk-fogo-1",
  );
  const payloadNormalizado = resolucaoNormalizada?.payload
    ? JSON.parse(resolucaoNormalizada.payload) : null;
  t("A-2a resolução append-only protege payload completo e separa hash do request", !!resolucaoNormalizada
    && resolucaoNormalizada.sequence === 0
    && resolucaoNormalizada.request_id === "atk-fogo-1"
    && payloadNormalizado?.requestId === "atk-fogo-1"
    && /^[a-f0-9]{64}$/.test(payloadNormalizado?.hash ?? "")
    && resolucaoNormalizada.payload_hash === crypto.createHash("sha256")
      .update(JSON.stringify(payloadNormalizado)).digest("hex")
    && resolucaoNormalizada.payload_hash !== payloadNormalizado?.hash,
  JSON.stringify(resolucaoNormalizada));
  const dadosEncontroA = JSON.parse(q1("select data from combat_encounters where id=?", encA.id)?.data ?? "{}");
  t("A-2b ataque novo não regrava array crescente no JSON legado",
    !Array.isArray(dadosEncontroA.resolucoes) || dadosEncontroA.resolucoes.length === 0);
  const listaEncontrosA = await R("GET", "/encontros", { cookie: M });
  const encontroListadoA = listaEncontrosA.json?.encontros?.find((item) => item.id === encA.id);
  const historicoListadoA = encontroListadoA?.data?.resolucoes;
  t("A-2c listagem do Mestre hidrata resoluções normalizadas",
    listaEncontrosA.status === 200
    && Array.isArray(historicoListadoA)
    && historicoListadoA.some((item) => item.requestId === "atk-fogo-1"),
    JSON.stringify(historicoListadoA?.map((item) => item.requestId)));
  t("A-6 ação consumida -> 2º ataque 409", (await R("POST", `/encontros/${encA.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoTiro}`, arma: { tipo: "arma_fogo", equipmentId: armaFogo } } })).status === 409);
  t("A-7 requestId replay -> 200 replay", (await R("POST", `/encontros/${encA.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoTiro}`, arma: { tipo: "arma_fogo", equipmentId: armaFogo }, requestId: "atk-fogo-1" } })).json?.replay === true);
  const quantidadeReplay = q1(
    "select count(*) as total from combat_encounter_resolutions where encounter_id=? and request_id=?",
    encA.id, "atk-fogo-1",
  )?.total;
  t("A-7a replay não duplica a linha de resolução", quantidadeReplay === 1, `linhas=${quantidadeReplay}`);
  t("A-8 requestId divergente -> 409", (await R("POST", `/encontros/${encA.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoTiro}`, arma: { tipo: "desarmado" }, requestId: "atk-fogo-1" } })).status === 409);

  // Loop até uma cadeia completa (3 etapas + defesa + dano).
  const loopA = await atacarLoop(encA.id, 2, `npc:${alvoTiro}`,
    { __ator: `npc:${atirador}`, arma: { tipo: "arma_fogo", equipmentId: armaFogo } },
    (res) => res.sucesso === true && res.testes.length === 3 && !!res.defesa?.teste);
  const resA = loopA.res;
  t("A-3 cadeia completa AF→Destreza→Humanidade", (resA?.testes ?? []).map((x) => x.chave).join(",") === "armas_de_fogo,destreza,humanidade",
    JSON.stringify((resA?.testes ?? []).map((x) => x.chave)) + ` (${loopA.tentativas} tent.)`);
  t("A-4 defesa Esquiva registrada", !!resA?.defesa?.teste);
  t("A-5 munição debitada", q1("select quantity from inventory_entries where id=?", muniId)?.quantity < 60,
    `qtd=${q1("select quantity from inventory_entries where id=?", muniId)?.quantity}`);

  // Falha na 1ª etapa (af=0): aborta sem dano e SEM disparo → sem débito.
  const encB = await criaEncontro([
    { tipo: "npc", characterId: atiradorRuim },
    { tipo: "npc", characterId: alvoHum },
  ], "Falha de cadeia");
  const armaRuim = equipArma(atiradorRuim, "Pistola ruim", { combate: { tipo: "arma_fogo", danoMaximo: 20, danoDado: 20, municaoTipo: "9mm" } });
  const muniRuim = addMuni(atiradorRuim, "9mm", 1);
  await definirVez(encB.id, `npc:${atiradorRuim}`);
  r = await R("POST", `/encontros/${encB.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoHum}`, arma: { tipo: "arma_fogo", equipmentId: armaRuim } } });
  t("A-9 af=0 -> aborta em armas_de_fogo", r.status === 201 && r.json?.resolucao?.resultado?.abortouEm === "armas_de_fogo"
    && r.json?.resolucao?.resultado?.sucesso === false, JSON.stringify(r.json?.resolucao?.resultado?.abortouEm));
  t("A-10 sem disparo -> munição intacta", q1("select quantity from inventory_entries where id=?", muniRuim)?.quantity === 1);

  sec("B — sem munição compatível -> ação falha (422, ação não consumida)");
  const encC = await criaEncontro([
    { tipo: "npc", characterId: atirador },
    { tipo: "npc", characterId: alvoHum },
  ], "Sem munição");
  const armaCalibreOutro = equipArma(atirador, "Pistola .45", { combate: { tipo: "arma_fogo", danoMaximo: 20, danoDado: 20, municaoTipo: ".45" } });
  await definirVez(encC.id, `npc:${atirador}`);
  r = await R("POST", `/encontros/${encC.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoHum}`, arma: { tipo: "arma_fogo", equipmentId: armaCalibreOutro } } });
  t("B-1 sem .45 -> 422 sem_municao", r.status === 422 && JSON.stringify(r.json).includes("municao"), `${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);
  t("B-2 ação NÃO consumida (retry permitido)", (await R("GET", `/encontros/${encC.id}`, { cookie: M })).json.encontro.data?.economia?.porAtor?.[`npc:${atirador}`]?.acao !== true);

  sec("C — corpo a corpo + imunidade V/L");
  const dadosMelee = q1("select data from characters where id=?", melee);
  exec("update characters set data=? where id=?", JSON.stringify({
    ...JSON.parse(dadosMelee?.data ?? "{}"),
    ab: 30, luta: 30, hum: 30, cor: 30, for: 30,
  }), melee);
  const encD = await criaEncontro([
    { tipo: "npc", characterId: melee },
    { tipo: "npc", characterId: alvoHum },
    { tipo: "npc", characterId: alvoVam },
    { tipo: "npc", characterId: alvoLob },
  ], "Melee");
  const espada = equipArma(melee, "Espada", { combate: { tipo: "arma_branca", danoMaximo: 30, danoDado: 20, material: "aco" } });
  const armaMelee = { tipo: "arma_branca", equipmentId: espada };

  // O mínimo D10=2 faz a esquiva genérica de um dado passar em 90% dos casos.
  // Suprima a reação neste cenário para testar imunidade/dano zero sem flakiness de defesa.
  const loopC1 = await atacarLoop(encD.id, 4, `npc:${alvoVam}`,
    { __ator: `npc:${melee}`, arma: armaMelee },
    (res) => res.imunidade === true && res.dano?.final === 0, { pularDefesa: true });
  t("C-1 vs Vampiro -> imunidade, dano 0", !!loopC1.res, JSON.stringify(loopC1.res?.imunidade));
  t("C-2 HP do vampiro intacto", hpDe(alvoVam) === null || hpDe(alvoVam) === 100, `hp=${hpDe(alvoVam)}`);

  const loopC3 = await atacarLoop(encD.id, 4, `npc:${alvoLob}`,
    { __ator: `npc:${melee}`, arma: armaMelee },
    (res) => res.imunidade === true && res.dano?.final === 0, { pularDefesa: true });
  t("C-3 vs Lobisomem -> imunidade", !!loopC3.res);

  const loopC4 = await atacarLoop(encD.id, 4, `npc:${alvoHum}`,
    { __ator: `npc:${melee}`, arma: armaMelee },
    (res) => res.sucesso === true && res.testes.length === 3);
  const resM = loopC4.res;
  t("C-4 vs Humano -> cadeia AB+Luta+Humanidade", (resM?.testes ?? []).map((x) => x.chave).join(",") === "armas_brancas,luta,humanidade",
    JSON.stringify((resM?.testes ?? []).map((x) => x.chave)) + ` (${loopC4.tentativas} tent.)`);
  t("C-5 dano >0 OU esquiva total (ambos válidos)", resM?.sucesso === true
    && (resM?.defesa?.esquivou === true || (resM?.dano?.final ?? 0) > 0), JSON.stringify({ d: resM?.defesa, dano: resM?.dano }));

  sec("D — desarmado + economia de movimento");
  const loopD = await atacarLoop(encD.id, 4, `npc:${alvoHum}`,
    { __ator: `npc:${melee}`, arma: { tipo: "desarmado" } },
    (res) => res.sucesso === true && res.testes.map((x) => x.chave).join(",") === "forca,humanidade");
  t("D-3 desarmado -> cadeia Força+espécie", !!loopD.res, JSON.stringify(loopD.res?.testes?.map((x) => x.chave)));

  // Rejeição em encontro isolado e com economia limpa: não reutilizar
  // o ator que acabou de consumir ações no loop de combate acima.
  const meleeInv = novoChar("Melee seleção inválida", { for: 5 });
  const encInv = await criaEncontro([
    { tipo: "npc", characterId: meleeInv },
    { tipo: "npc", characterId: alvoHum },
  ], "Munição inválida em ataque desarmado");
  await definirVez(encInv.id, `npc:${meleeInv}`);
  r = await R("POST", `/encontros/${encInv.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoHum}`,
    arma: { tipo: "desarmado", municaoInventarioId: "nao-aplicavel" },
    requestId: "municao-nao-aplicavel",
  } });
  t("D-0 seleção de munição em ataque desarmado -> 422", r.status === 422 && r.json?.erro === "municao_so_para_arma_fogo", `${r.status} ${JSON.stringify(r.json)}`);
  const economiaInv = (await R("GET", `/encontros/${encInv.id}`, { cookie: M })).json.encontro.data?.economia?.porAtor?.[`npc:${meleeInv}`];
  t("D-0b rejeição não consome ação em ator sem ação anterior", economiaInv?.acao !== true, JSON.stringify(economiaInv));

  // movimento usa a vez corrente do melee do encontro original.
  await proximaRodada(encD.id, 4);
  await definirVez(encD.id, `npc:${melee}`);
  r = await R("POST", `/encontros/${encD.id}/movimento`, { cookie: M, body: {} });
  t("D-1 movimento -> 200", r.status === 200, `${r.status}`);
  t("D-2 2º movimento -> 409", (await R("POST", `/encontros/${encD.id}/movimento`, { cookie: M, body: {} })).status === 409);
  // ação ainda disponível na mesma rodada (movimento não consome ação)
  r = await R("POST", `/encontros/${encD.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoHum}`, arma: { tipo: "desarmado" } } });
  t("D-4 movimento não bloqueia ação", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);

  sec("E — permissões de jogador");
  const encE = await criaEncontro([
    { tipo: "jogador", membershipId: jogadores.j1.membershipId },
    { tipo: "npc", characterId: alvoHum },
  ], "Turno jogador");
  const encEData = (await R("GET", `/encontros/${encE.id}`, { cookie: M })).json.encontro;
  const idxJ1 = encEData.ordem.indexOf(jogadores.j1.membershipId);
  const idxNpcE = encEData.ordem.indexOf(`npc:${alvoHum}`);
  await R("POST", `/encontros/${encE.id}/turno`, { cookie: M, body: { acao: "definir", indice: idxNpcE } });
  r = await R("POST", `/encontros/${encE.id}/ataque`, { cookie: J1, body: {
    alvoAtorId: `npc:${alvoHum}`, arma: { tipo: "desarmado" } } });
  t("E-1 jogador fora da vez -> 403", r.status === 403, `${r.status}`);
  await R("POST", `/encontros/${encE.id}/turno`, { cookie: M, body: { acao: "definir", indice: idxJ1 } });
  const estadoE2 = await R("GET", `/encontros/${encE.id}`, { cookie: M });
  const rodadaE2 = estadoE2.json?.encontro?.rodada;
  // Simula avanço concorrente do turno entre a inspeção da cena e sua gravação.
  exec("update combat_encounters set rodada=rodada+1 where id=?", encE.id);
  const cenaE2Obsoleta = await R("POST", `/encontros/${encE.id}/cena`, { cookie: M, body: {
    atacanteAtorId: jogadores.j1.membershipId, alvoAtorId: `npc:${alvoHum}`,
    rodadaEsperada: rodadaE2,
    cicloIniciativaId: estadoE2.json.encontro.data.cicloIniciativaId,
    cena: { linhaDeVisao: true, cobertura: "nenhuma", motivo: "Cena obsoleta" },
    requestId: "scene-e2-stale",
  } });
  t("E-2a turno avançado invalida declaração preparada na rodada anterior", cenaE2Obsoleta.status === 409
    && cenaE2Obsoleta.json?.erro === "rodada_alterada");
  const estadoE2Atualizado = await R("GET", `/encontros/${encE.id}`, { cookie: M });
  const rodadaE2Atual = estadoE2Atualizado.json?.encontro?.rodada;
  const cenaE2 = await R("POST", `/encontros/${encE.id}/cena`, { cookie: M, body: {
    atacanteAtorId: jogadores.j1.membershipId, alvoAtorId: `npc:${alvoHum}`,
    rodadaEsperada: rodadaE2Atual,
    cicloIniciativaId: estadoE2Atualizado.json.encontro.data.cicloIniciativaId,
    cena: { linhaDeVisao: true, cobertura: "nenhuma", motivo: "Cena livre declarada pelo Mestre" },
    requestId: "scene-e2-1",
  } });
  t("E-2a Mestre declara cena para o atacante jogador", cenaE2.status === 201, JSON.stringify(cenaE2.json).slice(0, 180));
  r = await R("POST", `/encontros/${encE.id}/ataque`, { cookie: J1, body: {
    alvoAtorId: `npc:${alvoHum}`, arma: { tipo: "desarmado" }, requestId: "atk-j1-1" } });
  t("E-2 jogador na própria vez -> 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);

  sec("C4 — declaração de cena do Mestre e replay");
  const alvoHumC4 = novoChar("Alvo C4", { for: 5 });
  const encC4 = await criaEncontro([
    { tipo: "jogador", membershipId: jogadores.j1.membershipId },
    { tipo: "npc", characterId: atirador },
    { tipo: "npc", characterId: alvoHumC4 },
  ], "Cobertura declarada");
  const rotaC4 = `/encontros/${encC4.id}/ataque`;
  await definirVez(encC4.id, jogadores.j1.membershipId);
  const declaracao = { linhaDeVisao: false, cobertura: "total", motivo: "Motivo privado da cena" };
  r = await R("POST", rotaC4, { cookie: J1, body: {
    alvoAtorId: `npc:${alvoHumC4}`, arma: { tipo: "desarmado" }, cena: declaracao,
  } });
  t("C4-1 jogador não declara a cena", r.status === 403 && r.json?.erro === "cena_exclusiva_do_mestre");

  await definirVez(encC4.id, `npc:${atirador}`);
  const ataqueBloqueado = {
    alvoAtorId: `npc:${alvoHumC4}`, arma: { tipo: "arma_fogo", equipmentId: armaFogo },
    cena: declaracao, requestId: "c4-declaracao-cena-1",
  };
  const lerMunicaoC4 = () => q1("select sum(quantity) as total from inventory_entries where character_id=? and json_extract(data, '$.combate.municaoTipo')='9mm'", atirador)?.total;
  const muniAntesC4 = lerMunicaoC4();
  const hpAntesC4 = hpDe(alvoHumC4);
  r = await R("POST", rotaC4, { cookie: M, body: ataqueBloqueado });
  t("C4-2 sem linha de visão: nenhum teste, dano ou disparo",
    r.status === 201 && r.json?.resolucao?.resultado?.motivo === "sem_linha_de_visao"
      && r.json?.resolucao?.resultado?.testes?.length === 0
      && hpDe(alvoHumC4) === hpAntesC4 && lerMunicaoC4() === muniAntesC4);
  const auditC4 = JSON.parse(q1(
    "select detail from audit_logs where action='combate.ataque' and json_extract(detail, '$.requestId')=?",
    ataqueBloqueado.requestId)?.detail ?? "{}");
  t("C4-3 motivo e Mestre persistidos no encontro e na auditoria",
    r.json?.resolucao?.cena?.atorId === cenario.adminId && auditC4.cena?.motivo === declaracao.motivo);
  const revisaoC4 = await R("POST", rotaC4, { cookie: M, body: ataqueBloqueado });
  t("C4-4 replay devolve a declaração já gravada",
    revisaoC4.status === 200 && revisaoC4.json?.replay === true
      && revisaoC4.json.resolucao?.cena?.motivo === declaracao.motivo);
  const leituraC4 = await R("GET", `/encontros/${encC4.id}`, { cookie: J1 });
  await definirVez(encC4.id, jogadores.j1.membershipId);
  const estadoCenaJogadorC4 = await R("GET", `/encontros/${encC4.id}`, { cookie: M });
  const rodadaCenaJogadorC4 = estadoCenaJogadorC4.json?.encontro?.rodada;
  const dadosLegadosForjados = JSON.parse(q1(
    "select data from combat_encounters where id=?", encC4.id)?.data ?? "{}");
  dadosLegadosForjados.cenasC4 = [{
    ...declaracao, atacanteAtorId: jogadores.j1.membershipId,
    alvoAtorId: `npc:${alvoHumC4}`, rodada: rodadaCenaJogadorC4,
    atorId: cenario.adminId, origem: "mestre",
  }];
  exec("update combat_encounters set data=? where id=?", JSON.stringify(dadosLegadosForjados), encC4.id);
  const ataqueComCenaForjada = await R("POST", rotaC4, { cookie: J1, body: {
    alvoAtorId: `npc:${alvoHumC4}`, arma: { tipo: "desarmado" }, requestId: "c4-forged-legacy-scene",
  } });
  t("C4-5a JSON legado forjado não autoriza ataque sem auditoria do Mestre",
    ataqueComCenaForjada.status === 409 && ataqueComCenaForjada.json?.erro === "cena_nao_declarada");
  const cicloAnterior = estadoCenaJogadorC4.json.encontro.data.cicloIniciativaId;
  const declararCenaJogadorC4 = (alteracoes = {}) => R("POST", `/encontros/${encC4.id}/cena`, { cookie: M, body: {
    atacanteAtorId: jogadores.j1.membershipId,
    alvoAtorId: `npc:${alvoHumC4}`,
    rodadaEsperada: rodadaCenaJogadorC4,
    cicloIniciativaId: cicloAnterior,
    cena: declaracao,
    requestId: "c4-cena-jogador-1",
    ...alteracoes,
  } });
  const semCiclo = await declararCenaJogadorC4({ cicloIniciativaId: undefined });
  t("C4-5 declaração exige o ciclo observado pelo Mestre", semCiclo.status === 400);
  const respostasCena = await Promise.all([declararCenaJogadorC4(), declararCenaJogadorC4()]);
  t("C4-5b declarações concorrentes geram uma decisão e um replay",
    respostasCena.some((resposta) => resposta.status === 201 && resposta.json?.replay === false)
      && respostasCena.some((resposta) => resposta.status === 200 && resposta.json?.replay === true));
  const ataqueJogadorC4 = await R("POST", rotaC4, { cookie: J1, body: {
    alvoAtorId: `npc:${alvoHumC4}`, arma: { tipo: "desarmado" }, requestId: "c4-jogador-proprio",
  } });
  const movimentoJogadorC4 = await R("POST", `/encontros/${encC4.id}/movimento`, { cookie: J1, body: {} });
  t("C4-5 jogador não recebe declaração nem motivo privado na leitura ou nas ações",
    leituraC4.status === 200 && !("data" in leituraC4.json.encontro)
      && ataqueJogadorC4.status === 201 && !("data" in ataqueJogadorC4.json.encontro)
      && !("cena" in (ataqueJogadorC4.json?.resolucao ?? {}))
      && !JSON.stringify(ataqueJogadorC4.json?.resolucao).includes("Motivo privado da cena")
      && ataqueJogadorC4.json?.resolucao?.resultado?.motivo === "ataque_bloqueado"
      && movimentoJogadorC4.status === 200 && !("data" in movimentoJogadorC4.json.encontro));

  const pedidoAtrasado = { requestId: "c4-cena-atrasada", cicloIniciativaId: cicloAnterior };
  const rerolarC4 = () => R("POST", `/encontros/${encC4.id}/iniciativa`, {
    cookie: M, body: { requestId: "c4-rerolar-1" },
  });
  const rerolagemC4 = await rerolarC4();
  const cicloNovo = rerolagemC4.json.encontro.data.cicloIniciativaId;
  const replayIniciativa = await rerolarC4();
  t("C4-5c iniciativa renova o ciclo uma única vez",
    cicloAnterior === encC4.data.cicloIniciativaId && cicloNovo !== cicloAnterior
      && replayIniciativa.json?.replay === true && replayIniciativa.json.encontro.data.cicloIniciativaId === cicloNovo);
  await definirVez(encC4.id, jogadores.j1.membershipId);
  const replayAposRerolagem = await declararCenaJogadorC4();
  const atrasada = await declararCenaJogadorC4(pedidoAtrasado);
  t("C4-5d requestId inédito do ciclo anterior é rejeitado na mesma rodada 1",
    rodadaCenaJogadorC4 === 1 && rerolagemC4.json.encontro.rodada === 1
      && atrasada.status === 409 && atrasada.json?.erro === "ciclo_iniciativa_alterado");
  const ataqueAposRerolagem = await R("POST", rotaC4, { cookie: J1, body: {
    alvoAtorId: `npc:${alvoHumC4}`, arma: { tipo: "desarmado" }, requestId: "c4-apos-rerolagem",
  } });
  t("C4-5e replay e pedido atrasado não reativam a cena após rerolagem",
    rerolagemC4.status === 200 && rerolagemC4.json?.encontro?.rodada === rodadaCenaJogadorC4
      && replayAposRerolagem.status === 200 && replayAposRerolagem.json?.replay === true
      && ataqueAposRerolagem.status === 409 && ataqueAposRerolagem.json?.erro === "cena_nao_declarada");
  const atualizada = await declararCenaJogadorC4({ ...pedidoAtrasado, cicloIniciativaId: cicloNovo });
  t("C4-5f pedido rejeitado não reserva requestId e aceita o ciclo atual",
    atualizada.status === 201 && atualizada.json?.replay === false);

  const atacanteC4 = novoChar("Atacante C4", { for: 5 });
  const encC4Cobertura = await criaEncontro([
    { tipo: "npc", characterId: atacanteC4 },
    { tipo: "npc", characterId: alvoHumC4 },
  ], "Cobertura parcial");
  await definirVez(encC4Cobertura.id, `npc:${atacanteC4}`);
  r = await R("POST", `/encontros/${encC4Cobertura.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoHumC4}`, arma: { tipo: "desarmado" },
    cena: { linhaDeVisao: true, cobertura: "parcial", ajusteDados: -5, motivo: "Cobertura parcial declarada" },
  } });
  t("C4-6 ajuste do Mestre reduz o pool existente",
    r.status === 201 && r.json?.resolucao?.resultado?.testes?.[0]?.pool === 0
      && r.json?.resolucao?.resultado?.abortouEm === "forca");

  sec("C4-7 — restauração recupera a decisão ativa exata");
  const atacanteSnapshot = novoChar("Atacante Snapshot", { for: 5 });
  const alvoSnapshot = novoChar("Alvo Snapshot", { for: 5 });
  const encSnapshot = await criaEncontro([
    { tipo: "npc", characterId: atacanteSnapshot },
    { tipo: "npc", characterId: alvoSnapshot },
  ], "Restauração da cena");
  await definirVez(encSnapshot.id, `npc:${atacanteSnapshot}`);
  const estadoSnapshot = await R("GET", `/encontros/${encSnapshot.id}`, { cookie: M });
  const rodadaSnapshot = estadoSnapshot.json?.encontro?.rodada;
  const cenaBloqueadaSnapshot = {
    linhaDeVisao: false, cobertura: "total", motivo: "Bloqueio restaurado",
  };
  const declaracaoBloqueadaSnapshot = await R("POST", `/encontros/${encSnapshot.id}/cena`, { cookie: M, body: {
    atacanteAtorId: `npc:${atacanteSnapshot}`,
    alvoAtorId: `npc:${alvoSnapshot}`,
    rodadaEsperada: rodadaSnapshot,
    cicloIniciativaId: estadoSnapshot.json.encontro.data.cicloIniciativaId,
    cena: cenaBloqueadaSnapshot,
    requestId: "c4-snapshot-bloqueada",
  } });
  const dadosSnapshotBloqueado = JSON.parse(q1(
    "select data from combat_encounters where id=?", encSnapshot.id)?.data ?? "{}");
  const declaracaoLivrePosterior = await R("POST", `/encontros/${encSnapshot.id}/cena`, { cookie: M, body: {
    atacanteAtorId: `npc:${atacanteSnapshot}`,
    alvoAtorId: `npc:${alvoSnapshot}`,
    rodadaEsperada: rodadaSnapshot,
    cicloIniciativaId: estadoSnapshot.json.encontro.data.cicloIniciativaId,
    cena: { linhaDeVisao: true, cobertura: "nenhuma", motivo: "Alteração posterior" },
    requestId: "c4-snapshot-livre-posterior",
  } });
  t("C4-7a duas decisões do Mestre foram gravadas", declaracaoBloqueadaSnapshot.status === 201
    && declaracaoLivrePosterior.status === 201);
  exec("update combat_encounters set data=? where id=?",
    JSON.stringify(dadosSnapshotBloqueado), encSnapshot.id);
  const ataqueAposRestore = await R("POST", `/encontros/${encSnapshot.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoSnapshot}`,
    arma: { tipo: "desarmado" },
    requestId: "c4-snapshot-ataque",
  } });
  t("C4-7b Mestre sem override respeita a decisão bloqueada do snapshot",
    ataqueAposRestore.status === 201
      && ataqueAposRestore.json?.resolucao?.resultado?.motivo === "sem_linha_de_visao"
      && ataqueAposRestore.json?.resolucao?.resultado?.testes?.length === 0,
    JSON.stringify(ataqueAposRestore.json?.resolucao?.resultado).slice(0, 240));

  // Simula a mesma campanha importada em uma instalação sem a chave
  // nem a trilha de auditoria de origem. O ponteiro é transportável, mas
  // não pode autorizar o Mestre sem prova verificável.
  {
    const chaveOrigem = q1(
      "select value from server_settings where key=?",
      "exportacao.chave.xp",
    )?.value;
    const registrosAntes = q1(
      "select count(*) total from audit_logs where campaign_id=? and action=? and detail like ?",
      cid, "combate.cena_declarada", `%${encSnapshot.id}%`,
    )?.total ?? 0;
    const chaveDestino = Buffer.alloc(32, 0x72).toString("hex");
    let ataqueSemProva;
    try {
      exec("delete from audit_logs where campaign_id=? and action=? and detail like ?",
        cid, "combate.cena_declarada", `%${encSnapshot.id}%`);
      exec("update server_settings set value=? where key=?",
        chaveDestino, "exportacao.chave.xp");
      ataqueSemProva = await R("POST", `/encontros/${encSnapshot.id}/ataque`, {
        cookie: M, body: {
          alvoAtorId: `npc:${alvoSnapshot}`, arma: { tipo: "desarmado" },
          requestId: "c4-cena-chave-destino-diferente",
        },
      });
    } finally {
      if (typeof chaveOrigem === "string") {
        exec("update server_settings set value=? where key=?",
          chaveOrigem, "exportacao.chave.xp");
      }
    }
    t("C4-7c pacote sem chave/auditoria de origem não autoriza ataque do Mestre",
      registrosAntes > 0 && ataqueSemProva?.status === 409
        && ataqueSemProva.json?.erro === "cena_declaracao_nao_confiavel",
      JSON.stringify(ataqueSemProva?.json).slice(0, 240));
  }

  await proximaRodada(encC4Cobertura.id, 2);
  await definirVez(encC4Cobertura.id, `npc:${atacanteC4}`);
  r = await R("POST", `/encontros/${encC4Cobertura.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoHumC4}`, arma: { tipo: "desarmado" },
    cena: { linhaDeVisao: true, cobertura: "total", motivo: "Cobertura total declarada" },
  } });
  t("C4-7 cobertura total bloqueia mesmo com linha de visão",
    r.status === 201 && r.json?.resolucao?.resultado?.motivo === "cobertura_total"
      && r.json?.resolucao?.resultado?.testes?.length === 0);

  sec("F — dano letal via caminho canônico (avaliarMorte)");
  exec(`update characters set data=? where id=?`,
    JSON.stringify({ ...BASE_DADOS, esq: 0, __npcVisivel: { visivel: true }, __hp: { atual: 3, historico: [] } }), alvoMorto);
  const encF = await criaEncontro([
    { tipo: "npc", characterId: melee },
    { tipo: "npc", characterId: alvoMorto },
  ], "Luta fatal");
  const armaPesada = equipArma(melee, "Maça pesada", { combate: { tipo: "arma_branca", danoMaximo: 100, danoDado: 20 } });
  let morreu = false, tentativas = 0;
  for (let i = 0; i < 80 && !morreu; i++) {
    await definirVez(encF.id, `npc:${melee}`);
    r = await R("POST", `/encontros/${encF.id}/ataque`, { cookie: M, body: {
      alvoAtorId: `npc:${alvoMorto}`, arma: { tipo: "arma_branca", equipmentId: armaPesada }, requestId: `atk-fatal-${i}` } });
    if (r.status !== 201) { console.log("    atk status", r.status, JSON.stringify(r.json).slice(0, 120)); break; }
    const res = r.json?.resolucao;
    if (res?.danoHp?.morte) morreu = true;
    if (!res?.resultado?.defesa?.esquivou && (res?.resultado?.dano?.final ?? 0) > 0) tentativas++;
    if (!morreu) await proximaRodada(encF.id, 2);
  }
  t("F-1 alvo morreu em <=80 rodadas", morreu, `tentativas de dano=${tentativas}`);
  const dadosMorto = q1("select data from characters where id=?", alvoMorto);
  const hpMorto = JSON.parse(dadosMorto.data)?.__hp?.atual;
  t("F-2 HP final = 0", hpMorto === 0, `hp=${hpMorto}`);
  const mortes = JSON.parse(dadosMorto.data)?.__morte ?? [];
  t("F-3 epoch __morte registrada (avaliarMorte)", mortes.length >= 1, JSON.stringify(mortes).slice(0, 150));
  t("F-4 ocorrência death_occurrences", !!q1("select id from death_occurrences where victim_character_id=?", alvoMorto));
  t("F-5 notícia de sistema publicada", !!q1("select id from internet_publicacoes where personagem_id=? and origem='sistema' and fonte_ref=?", alvoMorto, `morte:${alvoMorto}`));
  t("F-6 evento civil combate.ataque", !!q1("select id from civil_registry_events where acao='combate.ataque'"));

  sec("G — encontro encerrado bloqueia ataque");
  await R("POST", `/encontros/${encF.id}/encerrar`, { cookie: M, body: {} });
  r = await R("POST", `/encontros/${encF.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoHum}`, arma: { tipo: "desarmado" } } });
  t("G-1 encerrado -> 409", r.status === 409, `${r.status}`);

  sec("H — P1 tipo canônico do item + P2 reação de defesa 1×/rodada");
  const atiradorCerteiro = novoChar("Atirador Certeiro", { af: 5, des: 5, hum: 5 });
  const alvoReacao = novoChar("Alvo Reação", { esq: 1, nat: "Outro" });
  const pistolaInvSemMun = addArmaInv(atiradorCerteiro, "Pistola .380", { combate: { tipo: "arma_fogo", danoMaximo: 20, danoDado: 20, municaoTipo: ".380" } });
  const armaSemTipo = equipArma(atiradorCerteiro, "Objeto sem tipo", { combate: { danoMaximo: 20, danoDado: 20 } });
  const pistolaViaRegra = equipArma(atiradorCerteiro, "Pistola via regra", { regra: { kind: "item", key: "arma_fogo" }, combate: { danoMaximo: 20, danoDado: 20, municaoTipo: "9mm" } });
  addMuni(atiradorCerteiro, "9mm", 10);
  const atacantesH = Array.from({ length: 16 }, (_, idx) => novoChar(`Atacante H${idx}`, { for: 5 }));

  const encH = await criaEncontro([
    { tipo: "npc", characterId: atiradorCerteiro },
    { tipo: "npc", characterId: atiradorRuim },
    { tipo: "npc", characterId: alvoReacao },
    ...atacantesH.map((id) => ({ tipo: "npc", characterId: id })),
  ], "P1 e P2");
  const nH = 3 + atacantesH.length;

  // P1: item sem tipo -> 422 sem consumir ação
  await definirVez(encH.id, `npc:${atiradorCerteiro}`);
  r = await R("POST", `/encontros/${encH.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoReacao}`, arma: { tipo: "arma_branca", equipmentId: armaSemTipo } } });
  t("H-1 item sem tipo -> 422 arma_sem_tipo_cadastrado", r.status === 422 && r.json?.erro === "arma_sem_tipo_cadastrado", `${r.status} ${JSON.stringify(r.json)}`);

  // P1: pistola no inventário declarada como arma_branca -> 422 sem bypass de munição e sem consumir ação
  r = await R("POST", `/encontros/${encH.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoReacao}`, arma: { tipo: "arma_branca", inventarioId: pistolaInvSemMun } } });
  t("H-2 pistola declarada como arma_branca (inventarioId) -> 422 arma_tipo_divergente", r.status === 422 && r.json?.erro === "arma_tipo_divergente", `${r.status} ${JSON.stringify(r.json)}`);

  // P1: item com regra.key='arma_fogo' rejeita arma_branca e aceita arma_fogo (ação não foi consumida nos 422s)
  r = await R("POST", `/encontros/${encH.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoReacao}`, arma: { tipo: "arma_branca", equipmentId: pistolaViaRegra } } });
  t("H-3 regra=arma_fogo com body=arma_branca -> 422", r.status === 422 && r.json?.erro === "arma_tipo_divergente");
  r = await R("POST", `/encontros/${encH.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoReacao}`, arma: { tipo: "arma_fogo", equipmentId: pistolaViaRegra } } });
  t("H-3b regra=arma_fogo com body=arma_fogo -> 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);

  // P2: ataque falho antes da defesa NÃO consome reação do alvo
  await proximaRodada(encH.id, nH);
  await definirVez(encH.id, `npc:${atiradorRuim}`);
  const armaRuimH = equipArma(atiradorRuim, "Faca ruim", { combate: { tipo: "arma_branca", danoMaximo: 20, danoDado: 20 } });
  r = await R("POST", `/encontros/${encH.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoReacao}`, arma: { tipo: "arma_branca", equipmentId: armaRuimH } } });
  t("H-4 ataque abortado antes da defesa não marca reação", r.status === 201 && r.json?.encontro?.data?.economia?.porAtor?.[`npc:${alvoReacao}`]?.reacao !== true);

  // P2: 1º ataque efetivo na rodada rola Esquiva e marca reacao=true
  let resH5 = null;
  for (let i = 0; i < 20; i++) {
    await proximaRodada(encH.id, nH);
    await definirVez(encH.id, `npc:${atacantesH[0]}`);
    const atk = await R("POST", `/encontros/${encH.id}/ataque`, { cookie: M, body: {
      alvoAtorId: `npc:${alvoReacao}`, arma: { tipo: "desarmado" }, requestId: `h5-${i}-${crypto.randomUUID().slice(0, 8)}` } });
    if (atk.status === 201 && atk.json?.resolucao?.resultado?.defesa?.teste) {
      resH5 = atk;
      break;
    }
  }
  t("H-5 1º ataque efetivo na rodada rola defesa e marca reacao=true",
    !!resH5
    && resH5.json?.encontro?.data?.economia?.porAtor?.[`npc:${alvoReacao}`]?.reacao === true,
    JSON.stringify(resH5?.json?.resolucao?.resultado?.defesa ?? null));

  // P2: 2º ataque efetivo contra o mesmo alvo na MESMA rodada pula Esquiva com reacao_ja_usada
  let resH6 = null;
  for (let i = 1; i < atacantesH.length; i++) {
    await definirVez(encH.id, `npc:${atacantesH[i]}`);
    const atk = await R("POST", `/encontros/${encH.id}/ataque`, { cookie: M, body: {
      alvoAtorId: `npc:${alvoReacao}`, arma: { tipo: "desarmado" }, requestId: `h6-${i}-${crypto.randomUUID().slice(0, 8)}` } });
    if (atk.status === 201 && atk.json?.resolucao?.resultado?.sucesso === true) {
      resH6 = atk;
      break;
    }
  }
  t("H-6 2º ataque na mesma rodada pula defesa (reacao_ja_usada)",
    !!resH6
    && resH6.json?.resolucao?.resultado?.defesa?.teste === null
    && resH6.json?.resolucao?.resultado?.defesa?.esquivou === false
    && resH6.json?.resolucao?.resultado?.defesa?.motivo === "reacao_ja_usada",
    JSON.stringify(resH6?.json?.resolucao?.resultado?.defesa ?? null));

  // P2: na rodada seguinte, a reação renova e o alvo volta a defender
  let resH7 = null;
  for (let i = 0; i < 20; i++) {
    await proximaRodada(encH.id, nH);
    await definirVez(encH.id, `npc:${atacantesH[0]}`);
    const atk = await R("POST", `/encontros/${encH.id}/ataque`, { cookie: M, body: {
      alvoAtorId: `npc:${alvoReacao}`, arma: { tipo: "desarmado" }, requestId: `h7-${i}-${crypto.randomUUID().slice(0, 8)}` } });
    if (atk.status === 201 && atk.json?.resolucao?.resultado?.defesa?.teste) {
      resH7 = atk;
      break;
    }
  }
  t("H-7 nova rodada renova reação de defesa",
    !!resH7 && !!resH7.json?.resolucao?.resultado?.defesa?.teste,
    JSON.stringify(resH7?.json?.resolucao?.resultado?.defesa ?? null));

  sec("I — munição explicitamente escolhida + prata canônica C3");
  const regraSet = q1("select id from rule_sets where campaign_id=? and is_active=1", cid);
  t("I-0 ruleset ativo disponível", !!regraSet?.id);
  if (regraSet?.id) {
    exec(`insert or ignore into rule_definitions
      (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?)`,
      crypto.randomUUID(), regraSet.id, "item", "municao_prata", "Munição de prata",
      "Munição", null, JSON.stringify({ descricao: "Munição especial de prata", subcategoria: "Munição", ordem: 12 }),
      Date.now(), Date.now());
  }
  // Contra Vampiro, a terceira etapa usa Coragem. Pools altos com o
  // mínimo D10 da seção C favorecem chegar à etapa de dano.
  const atiradorPrata = novoChar("Atirador Prata", { af: 30, des: 30, cor: 30 });
  const alvoPrata = novoChar("Alvo vampiro prata", { nat: "Vampiro", esq: 0 });
  const armaAtiradorPrata = equipArma(atiradorPrata, "Pistola 9mm", {
    combate: { tipo: "arma_fogo", danoMaximo: 20, danoDado: 20, municaoTipo: "9mm" },
  });
  const muniComum = addMuni(atiradorPrata, "9mm", 40);
  const muniPrata = addMuni(atiradorPrata, "9mm", 40, { kind: "item", key: "municao_prata" });
  const encPrata = await criaEncontro([
    { tipo: "npc", characterId: atiradorPrata },
    { tipo: "npc", characterId: alvoPrata },
  ], "Munição prata C3");
  const armaComEscolha = (municaoInventarioId) => ({
    tipo: "arma_fogo",
    equipmentId: armaAtiradorPrata,
    municaoInventarioId,
  });
  await definirVez(encPrata.id, `npc:${atiradorPrata}`);
  r = await R("POST", `/encontros/${encPrata.id}/ataque`, { cookie: M, body: {
    alvoAtorId: `npc:${alvoPrata}`,
    arma: armaComEscolha("id-que-nao-pertence-ao-inventario"),
    requestId: "c3-municao-invalida",
  } });
  t("I-1 pilha inexistente -> 422 sem_municao_compativel", r.status === 422 && r.json?.erro === "sem_municao_compativel", `${r.status} ${JSON.stringify(r.json)}`);
  t("I-2 falha de seleção não consome ação", (await R("GET", `/encontros/${encPrata.id}`, { cookie: M })).json.encontro.data?.economia?.porAtor?.[`npc:${atiradorPrata}`]?.acao !== true);

  // Munição comum e prata enfrentam o mesmo alvo sem uma nova reação.
  // O bloco H cobre a rolagem e a renovação da Esquiva.
  // Esquiva zero ainda rola um dado genérico. A reação já usada deixa
  // este cenário medir a munição; H-5/H-6/H-7 cobrem a defesa.
  const chegouAoDano = (res) => res.sucesso === true && res.testes.length === 3 && res.defesa?.esquivou !== true;
  const loopComum = await atacarLoop(encPrata.id, 2, `npc:${alvoPrata}`,
    { __ator: `npc:${atiradorPrata}`, arma: armaComEscolha(muniComum) },
    chegouAoDano, { pularDefesa: true });
  t("I-3 escolher munição comum mantém imunidade V/L", !!loopComum.res
    && loopComum.res.imunidade === true && loopComum.res.dano?.final === 0, JSON.stringify(loopComum.r?.json));
  const qtdComumAposComum = q1("select quantity from inventory_entries where id=?", muniComum)?.quantity;
  t("I-4 só a pilha comum foi debitada", qtdComumAposComum < 40
    && q1("select quantity from inventory_entries where id=?", muniPrata)?.quantity === 40);

  const hpVampAntesPrata = hpDe(alvoPrata) ?? 100;
  const loopPrata = await atacarLoop(encPrata.id, 2, `npc:${alvoPrata}`,
    { __ator: `npc:${atiradorPrata}`, arma: armaComEscolha(muniPrata) },
    chegouAoDano, { pularDefesa: true });
  t("I-5 escolher municao_prata fere Vampiro", !!loopPrata.res
    && loopPrata.res.imunidade === false && (loopPrata.res.dano?.final ?? 0) > 0,
    `${loopPrata.tentativas} tent., HTTP ${loopPrata.r?.status}: ${JSON.stringify(loopPrata.r?.json?.resolucao?.resultado ?? loopPrata.r?.json)}`);
  t("I-6 só a pilha prata foi debitada", q1("select quantity from inventory_entries where id=?", muniPrata)?.quantity < 40
    && q1("select quantity from inventory_entries where id=?", muniComum)?.quantity === qtdComumAposComum);
  const hpVampDepoisPrata = hpDe(alvoPrata);
  t("I-7 HP do Vampiro caiu após prata", hpVampDepoisPrata !== null && hpVampDepoisPrata < hpVampAntesPrata,
    `antes=${hpVampAntesPrata} depois=${hpVampDepoisPrata}`);
} finally {
  encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
