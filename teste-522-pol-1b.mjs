// Homologação POL-1B — testemunho NPC → denúncia, com telefone real,
// percepção local, memória individual, anonimato e anti-flood.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

const DIR = dirTeste("522-pol-1b");
const BANCO = `${DIR}/banco`;
const ARQ = `${DIR}/arq`;
const BKS = `${DIR}/bks`;
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;
let pass = 0;
let fail = 0;
const t = (nome, ok, extra = "") => {
  if (ok) { pass++; console.log("  ok", nome); }
  else { fail++; console.log("  FALHOU", nome, extra); }
};

const exec = (sql, ...args) => {
  const db = abrirDb(BANCO);
  try { return db.prepare(sql).run(...args); } finally { db.close(); }
};
const q1 = (sql, ...args) => {
  const db = abrirDb(BANCO);
  try { return db.prepare(sql).get(...args); } finally { db.close(); }
};
const qa = (sql, ...args) => {
  const db = abrirDb(BANCO);
  try { return db.prepare(sql).all(...args); } finally { db.close(); }
};

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", () => {});
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, {
    ficha: false,
    jogadores: { reporter: "pol1b_reporter" },
  });
  const cid = c.campId;
  const M = c.cookieMestre;
  const J = c.jogadores.reporter;
  const R = (method, path, options = {}) => req(BASE, method, `/campaigns/${cid}${path}`, options);
  await ativarMundoVivo(BASE, M, cid);

  const agora = Date.now();
  const localCena = crypto.randomUUID();
  const localDistante = crypto.randomUUID();
  const localFila = crypto.randomUUID();
  for (const [id, nome] of [
    [localCena, "Cena POL-1B"],
    [localDistante, "Local distante POL-1B"],
    [localFila, "Fila POL-1B"],
  ]) {
    exec(
      `insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at)
       values (?,?,?,?,?,?,?,?,?)`,
      id, cid, nome, "estrada", "livre", JSON.stringify({}), 0, agora, agora,
    );
  }

  const reporterId = c.novoPersonagem(J.membershipId, "Reportador");
  exec("update characters set current_place_id=? where id=?", localCena, reporterId);

  function novoNpc(nome, placeId) {
    const id = crypto.randomUUID();
    exec(
      `insert into characters
       (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at)
       values (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, c.membMestre, null, nome, JSON.stringify({}), JSON.stringify({}),
      "aprovada", 1, placeId, agora, agora,
    );
    return id;
  }
  function darCelular(characterId) {
    exec(
      `insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at)
       values (?,?,?,?,?,?,?)`,
      crypto.randomUUID(), characterId, "Smartphone canônico", 1,
      JSON.stringify({ regra: { kind: "item", key: "smartphone_basico_de_uso_diario" } }),
      agora, agora,
    );
  }

  const npcComTelefone = novoNpc("Testemunha com telefone", localCena);
  const npcSemTelefone = novoNpc("Testemunha sem telefone", localCena);
  const npcDistante = novoNpc("NPC distante", localDistante);
  darCelular(npcComTelefone);
  darCelular(npcDistante);

  const incidente = await R("POST", "/seguranca", {
    cookie: J.cookie,
    body: {
      tipo: "assalto",
      character_id: reporterId,
      place_id: localCena,
      gravidade: "moderada",
      descricao: "Relato de teste — não deve ser copiado para a denúncia NPC",
      requestId: "pol1b-incidente-inicial",
    },
  });
  t("incidente de origem criado", [200, 201].includes(incidente.status), JSON.stringify(incidente.json));
  const incidenteId = incidente.json?.incidente?.id;
  assert.ok(incidenteId, "incidente inicial precisa ter id");

  const avanca = (requestId) => R("POST", "/relogio/avancar", {
    cookie: M,
    body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: requestId },
  });
  const primeiroTick = await avanca("pol1b-tick-1");
  t("primeiro tick executou simulação", primeiroTick.status === 200 && !!primeiroTick.json?.npcSim, JSON.stringify(primeiroTick.json).slice(0, 220));

  const denunciasIniciais = qa(
    "select id,character_id,origem_tipo,anonima,status,request_id,relato,dados from denuncias where campaign_id=? and origem_tipo='npc'",
    cid,
  );
  t("testemunha com celular criou uma denúncia", denunciasIniciais.length === 1, JSON.stringify(denunciasIniciais));
  t("identidade é preservada só no registro restrito",
    denunciasIniciais[0]?.character_id === npcComTelefone && denunciasIniciais[0]?.anonima === 1);
  t("status permanece recebida (não confirma crime)", denunciasIniciais[0]?.status === "recebida");
  t("relato não repete descrição nem identifica autor",
    typeof denunciasIniciais[0]?.relato === "string"
      && !denunciasIniciais[0].relato.includes("Relato de teste")
      && !denunciasIniciais[0].relato.includes(reporterId));
  const dadosDenuncia = JSON.parse(denunciasIniciais[0]?.dados ?? "{}");
  t("conhecimentos contém só tipo/local/gravidade observáveis",
    dadosDenuncia.conhecimentos?.tipo === "assalto"
      && dadosDenuncia.conhecimentos?.placeId === localCena
      && !Object.hasOwn(dadosDenuncia.conhecimentos ?? {}, "characterId")
      && !Object.hasOwn(dadosDenuncia.conhecimentos ?? {}, "suspeitoId"));
  t("ação do NPC testemunha fica auditável no estado simulado",
    q1("select json_extract(data,'$.__simulacao.acao') acao from characters where id=?", npcComTelefone)?.acao === "denunciar");

  const memorias1 = qa(
    "select character_id,fonte_tipo,fonte_id,canal from npc_memoria where campaign_id=? and fonte_tipo='security_incident' and fonte_id=?",
    cid, incidenteId,
  );
  t("ambas as testemunhas presentes adquirem memória", memorias1.length === 2, JSON.stringify(memorias1));
  t("NPC distante não recebe memória do incidente",
    !memorias1.some((m) => m.character_id === npcDistante)
      && q1("select count(*) n from npc_memoria where campaign_id=? and character_id=? and fonte_id=?", cid, npcDistante, incidenteId)?.n === 0);
  t("testemunha sem telefone não denuncia",
    !denunciasIniciais.some((d) => d.character_id === npcSemTelefone));

  // Memória adquirida sem telefone permanece individual; ao receber
  // aparelho, o NPC consegue relatar a ocorrência ainda ativa.
  darCelular(npcSemTelefone);
  const segundoTick = await avanca("pol1b-tick-2");
  t("segundo tick executou simulação", segundoTick.status === 200 && !!segundoTick.json?.npcSim, JSON.stringify(segundoTick.json).slice(0, 180));
  const denunciasDepois = qa(
    "select id,character_id,origem_tipo,anonima,status,request_id,relato from denuncias where campaign_id=? and origem_tipo='npc' order by created_at,id",
    cid,
  );
  t("NPC com telefone adquirido depois relata a memória vigente",
    denunciasDepois.length === 2 && denunciasDepois.some((d) => d.character_id === npcSemTelefone));
  t("a primeira denúncia não foi duplicada",
    denunciasDepois.filter((d) => d.character_id === npcComTelefone).length === 1);
  t("denúncias suplementares são anônimas e permanecem recebidas",
    denunciasDepois.every((d) => d.anonima === 1 && d.status === "recebida"));

  // Segundo incidente moderado dentro da janela de mundo: a memória é
  // adquirida, mas anti-flood bloqueia uma nova denúncia por personagem.
  const segundoIncidenteId = crypto.randomUUID();
  const mundoAtual = q1(
    "select acumulado_ms,segmento_inicio_ms,vivo from campaign_relogio_mundo where campaign_id=?",
    cid,
  );
  const mundoMs = (mundoAtual?.acumulado_ms ?? 0)
    + (mundoAtual?.vivo && mundoAtual?.segmento_inicio_ms != null
      ? Math.max(0, Date.now() - mundoAtual.segmento_inicio_ms) : 0);
  exec(
    `insert into incidents
     (id,campaign_id,place_id,character_id,tipo,status,gravidade,descricao,custos,aberto_mundo_ms,data,created_at,updated_at)
     values (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    segundoIncidenteId, cid, localCena, reporterId, "vandalismo", "reportado", "moderada",
    "descrição restrita do segundo incidente", JSON.stringify({}), mundoMs,
    JSON.stringify({}), agora, agora,
  );
  const terceiroTick = await avanca("pol1b-tick-3");
  t("terceiro tick executou simulação", terceiroTick.status === 200 && !!terceiroTick.json?.npcSim);
  const totalAposFlood = q1(
    "select count(*) n from denuncias where campaign_id=? and origem_tipo='npc'",
    cid,
  )?.n;
  t("anti-flood não cria denúncias repetidas na janela",
    totalAposFlood === 2, `total=${totalAposFlood}`);
  t("memória do segundo incidente permanece individual",
    q1("select count(*) n from npc_memoria where campaign_id=? and character_id=? and fonte_id=?",
      cid, npcComTelefone, segundoIncidenteId)?.n === 1);

  // Uma ocorrência que ficou pendente por anti-flood não pode sufocar
  // fatos mais novos. Durante a janela, o NPC memoriza o novo fato uma
  // vez e não insiste no envio bloqueado a cada tick.
  const terceiroIncidenteId = crypto.randomUUID();
  const mundoTerceiro = q1(
    "select acumulado_ms,segmento_inicio_ms,vivo from campaign_relogio_mundo where campaign_id=?",
    cid,
  );
  const mundoTerceiroMs = (mundoTerceiro?.acumulado_ms ?? 0)
    + (mundoTerceiro?.vivo && mundoTerceiro?.segmento_inicio_ms != null
      ? Math.max(0, Date.now() - mundoTerceiro.segmento_inicio_ms) : 0);
  exec(
    `insert into incidents
     (id,campaign_id,place_id,character_id,tipo,status,gravidade,descricao,custos,aberto_mundo_ms,data,created_at,updated_at)
     values (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    terceiroIncidenteId, cid, localCena, reporterId, "roubo", "reportado", "grave",
    "terceiro incidente durante anti-flood", JSON.stringify({}), mundoTerceiroMs,
    JSON.stringify({}), agora, agora,
  );
  const quartoTickFlood = await avanca("pol1b-tick-4-flood-progress");
  t("tick durante anti-flood continua processando NPCs", quartoTickFlood.status === 200 && !!quartoTickFlood.json?.npcSim);
  t("anti-flood não impede memória do incidente seguinte",
    q1("select count(*) n from npc_memoria where campaign_id=? and character_id=? and fonte_tipo='security_incident' and fonte_id=?",
      cid, npcComTelefone, terceiroIncidenteId)?.n === 1);
  t("incidente seguinte não gera denúncia duplicada durante a janela",
    q1("select count(*) n from denuncias where campaign_id=? and character_id=? and origem_tipo='npc'",
      cid, npcComTelefone)?.n === 1);

  // Mais de 20 incidentes antigos já conhecidos/denunciados não podem
  // ocupar permanentemente o LIMIT. O 21º, ainda não visto, precisa avançar.
  const npcFila = novoNpc("Testemunha backlog 21", localFila);
  darCelular(npcFila);
  const settingsRow = q1("select settings from campaigns where id=?", cid);
  const settingsAtual = typeof settingsRow?.settings === "string"
    ? JSON.parse(settingsRow.settings) : (settingsRow?.settings ?? {});
  const settingsTeste = {
    ...settingsAtual,
    denuncias: { ...(settingsAtual.denuncias ?? {}), intervaloHorasMundo: 0 },
    npcSimulacao: {
      ...(settingsAtual.npcSimulacao ?? {}),
      cursorCharacterId: null,
      processadosNoAvanco: 0,
      ultimoAvancoEm: null,
    },
  };
  exec("update campaigns set settings=?,updated_at=? where id=?",
    JSON.stringify(settingsTeste), Date.now(), cid);

  const mundoFilaAtual = q1(
    "select acumulado_ms,segmento_inicio_ms,vivo from campaign_relogio_mundo where campaign_id=?",
    cid,
  );
  const mundoFilaMs = (mundoFilaAtual?.acumulado_ms ?? 0)
    + (mundoFilaAtual?.vivo && mundoFilaAtual?.segmento_inicio_ms != null
      ? Math.max(0, Date.now() - mundoFilaAtual.segmento_inicio_ms) : 0);
  const antigos = [];
  for (let i = 0; i < 20; i += 1) {
    const id = crypto.randomUUID();
    antigos.push(id);
    const abertoMs = Math.max(0, mundoFilaMs - 60_000);
    exec(
      `insert into incidents
       (id,campaign_id,place_id,character_id,tipo,status,gravidade,descricao,custos,aberto_mundo_ms,data,created_at,updated_at)
       values (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, localFila, null, "assalto", "reportado", "moderada",
      "incidente antigo já conhecido", JSON.stringify({}), abertoMs,
      JSON.stringify({}), agora, agora,
    );
    exec(
      `insert into npc_memoria
       (id,campaign_id,character_id,fonte_tipo,fonte_id,canal,confianca,adquirido_em,desatualizado_em,created_at)
       values (?,?,?,?,?,?,?,?,?,?)`,
      crypto.randomUUID(), cid, npcFila, "security_incident", id,
      "presenciou", "certeza", agora, null, agora,
    );
    exec(
      `insert into denuncias
       (id,campaign_id,origem_tipo,character_id,relato,tipo_ocorrencia,local_place_id,
        ocorrido_em_mundo_ms,registrado_em_mundo_ms,anonima,status,request_id,payload_hash,
        dados,created_at,updated_at)
       values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      crypto.randomUUID(), cid, "npc", npcFila, "relato histórico", "assalto",
      localFila, abertoMs, 0, 1, "recebida", `npc-pol1b:${npcFila}:${id}`,
      "seed-pol1b", JSON.stringify({}), agora, agora,
    );
  }
  const incidente21 = crypto.randomUUID();
  exec(
    `insert into incidents
     (id,campaign_id,place_id,character_id,tipo,status,gravidade,descricao,custos,aberto_mundo_ms,data,created_at,updated_at)
     values (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    incidente21, cid, localFila, null, "vandalismo", "reportado", "grave",
    "incidente 21 ainda não observado", JSON.stringify({}), mundoFilaMs,
    JSON.stringify({}), agora, agora,
  );
  t("fixture contém 20 ocorrências anteriores já denunciadas",
    q1("select count(*) n from denuncias where campaign_id=? and character_id=? and request_id like ?",
      cid, npcFila, `npc-pol1b:${npcFila}:%`)?.n === 20);

  const quintoTick = await avanca("pol1b-tick-5");
  t("quinto tick executou simulação", quintoTick.status === 200 && !!quintoTick.json?.npcSim,
    JSON.stringify(quintoTick.json).slice(0,180));
  const denuncia21 = q1(
    "select id,request_id,anonima,status from denuncias where campaign_id=? and character_id=? and request_id=?",
    cid, npcFila, `npc-pol1b:${npcFila}:${incidente21}`,
  );
  t("fila avança ao 21º incidente após excluir os 20 já enviados",
    !!denuncia21 && denuncia21.anonima === 1 && denuncia21.status === "recebida",
    JSON.stringify(denuncia21));
  t("o 21º incidente recebe memória individual",
    q1("select count(*) n from npc_memoria where campaign_id=? and character_id=? and fonte_tipo='security_incident' and fonte_id=?",
      cid, npcFila, incidente21)?.n === 1);
  t("20 denúncias antigas não são duplicadas",
    q1("select count(*) n from denuncias where campaign_id=? and character_id=? and request_id like ?",
      cid, npcFila, `npc-pol1b:${npcFila}:%`)?.n === 21);

  // Evento público de denúncia não revela o NPC (anonima=true).
  const evento = q1(
    "select character_id,acao,entidade from civil_registry_events where campaign_id=? and entidade='denuncia' and acao='seguranca.denuncia' and entidade_id=?",
    cid, denunciasIniciais[0].id,
  );
  t("evento civil de denúncia não expõe identidade do NPC", !!evento && evento.character_id === null);

  console.log(`POL-1B: ${pass} aprovadas; ${fail} falhas.`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
if (fail) process.exitCode = 1;
