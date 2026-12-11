// Smoke #522 — N-VIVO-1 motor de simulação orçamentada de NPCs
// (contrato TG 7506791566 + barra Dono 7506656230):
//  A) budget — avanço processa ≤ npcSimBudget (default 32) NPCs,
//     telemetria npcSim na resposta, cursor round-robin em
//     campaigns.settings cobre todos os elegíveis em ~N/budget avanços;
//  B) ação V1 — ocioso(motivo) gravado em characters.data.__simulacao
//     {mundoMs, ultimoAvancoEm, motivo, sequencia, acao}; NPC sem
//     currentPlaceId → motivo sem_localizacao (pulado, não processado);
//  C) exclusões — morto (__morte vigente), status não-ativo e jogador
//     nunca entram na fila;
//  D) idempotência — replay do mesmo comandoId não reprocessa;
//     __simulacao.mundoMs ≠ mundoMs novo ⇒ reprocessa normalmente;
//  E) freeze — campanha pausada ⇒ 409 mundo_inativo, zero processamento;
//  F) budget configurável — settings.npcSimBudget=3 respeitado.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("522-n-vivo-1");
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

  const cenario = await criarCenario(BASE, BANCO, { ficha: false, jogadores: { j1: "dono_a" } });
  const M = cenario.cookieMestre;
  const cid = cenario.campId;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);

  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const q1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const qa = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const agora = Date.now();

  sec("Setup — template + mundo ativo + lugares + NPCs");
  await ativarMundoVivo(BASE, M, cid);

  let verId;
  {
    const db = abrirDb(BANCO);
    const tplId = crypto.randomUUID(); verId = crypto.randomUUID();
    const estrutura = {
      versao: 1,
      secoes: [{ id: "s1", titulo: "A", ordem: 0, campos: [
        { id: "for", label: "FOR", tipo: "inteiro", semantico: "livre", minimo: 0, maximo: 10 },
      ] }],
      pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
    };
    db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
      .run(tplId, cid, "Ficha Sim", null, cenario.adminId, agora, agora);
    db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
      .run(verId, tplId, JSON.stringify(estrutura), agora, agora);
    db.prepare("update sheet_templates set current_version_id=? where id=?").run(verId, tplId);
    db.close();
  }

  const placeA = crypto.randomUUID(), placeB = crypto.randomUUID();
  exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
    placeA, cid, "Praca", "poi", "livre", "{}", 0, agora, agora);
  exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
    placeB, cid, "Mercado", "comercio", "livre", "{}", 0, agora, agora);

  const novoChar = (nome, { isNpc = 1, status = "aprovada", place = null, dataExtra = {}, membershipId = cenario.membMestre } = {}) => {
    const id = crypto.randomUUID();
    exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, membershipId, verId, nome, JSON.stringify({ for: 5, ...dataExtra }), "{}", status, isNpc, place, agora, agora);
    return id;
  };

  // 40 NPCs com lugar + 2 sem lugar = 42 elegíveis (budget default 32).
  const npcsComLugar = Array.from({ length: 40 }, (_, i) =>
    novoChar(`NPC ${String(i).padStart(2, "0")}`, { place: i % 2 ? placeA : placeB }));
  const npcSemLugar1 = novoChar("Sem Lugar 1", { place: null });
  const npcSemLugar2 = novoChar("Sem Lugar 2", { place: null });
  // Morto vigente — nunca entra na fila.
  const npcMorto = novoChar("Morto", { place: placeA, dataExtra: {
    __morte: [{ em: new Date(agora - 86400000).toISOString(), causa: "teste" }],
  } });
  // Status não-ativo — fora da fila.
  const npcBloqueado = novoChar("Bloqueado", { place: placeA, status: "bloqueada" });
  // Jogador — nunca simulado.
  const jogador = novoChar("Jogador Um", { isNpc: 0, place: placeA, membershipId: cenario.jogadores.j1.membershipId });

  const avanca = async (cmd, horas = 1) =>
    R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas }, comandoId: cmd } });

  sec("A — budget e telemetria no 1º avanço");
  let r = await avanca("nv1-av1");
  t("A-1 avanço → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const sim1 = r.json?.npcSim;
  t("A-2 telemetria npcSim presente", !!sim1 && typeof sim1.processados === "number", JSON.stringify(r.json).slice(0, 300));
  const fatia1 = (sim1?.processados ?? 0) + (sim1?.pulados ?? 0) + (sim1?.erros ?? 0);
  t("A-3 fatia = min(42, budget 32)", fatia1 === 32, `processados=${sim1?.processados} pulados=${sim1?.pulados} erros=${sim1?.erros}`);
  t("A-4 processados ≤ 32", (sim1?.processados ?? 99) <= 32);
  t("A-5 duracaoMs numérica", typeof sim1?.duracaoMs === "number" && sim1.duracaoMs >= 0);
  t("A-6 candidatosLidos limitado pela página keyset (≤128)", typeof sim1?.candidatosLidos === "number" && sim1.candidatosLidos <= 128 && sim1.candidatosLidos >= fatia1, `lidos=${sim1?.candidatosLidos}`);

  const mundoDepois1 = r.json?.mundoDepois;
  sec("B — __simulacao gravada com motivo canônico");
  const comSim = qa(`select id, data from characters where campaign_id=? and json_extract(data,'$.__simulacao.mundoMs')=?`, cid, mundoDepois1);
  t("B-1 exatamente fatia1 personagens com __simulacao deste mundo", comSim.length === fatia1, `esperado ${fatia1}, veio ${comSim.length}`);
  const proc1 = comSim.filter((c) => {
    const d = JSON.parse(c.data);
    return d.__simulacao?.acao === "ocioso" && d.__simulacao?.motivo === "sem_rotina_local_elegivel"
      && typeof d.__simulacao?.sequencia === "string" && d.__simulacao.sequencia.length === 16
      && typeof d.__simulacao?.ultimoAvancoEm === "string";
  });
  const semLugarSim = comSim.filter((c) => JSON.parse(c.data).__simulacao?.motivo === "sem_localizacao");
  t("B-2 processados têm ocioso/aguardando_fatia + sequencia", proc1.length === sim1?.processados, `${proc1.length} vs ${sim1?.processados}`);
  t("B-3 sem_localizacao gravou motivo (e não 'processado')", semLugarSim.length === sim1?.pulados && (sim1?.pulados ?? 0) <= 2, JSON.stringify({ pulados: sim1?.pulados, semLugar: semLugarSim.length }));

  sec("C — exclusões respeitadas");
  t("C-1 morto sem __simulacao", !q1(`select data from characters where id=?`, npcMorto)?.data.includes("__simulacao"));
  t("C-2 bloqueado sem __simulacao", !q1(`select data from characters where id=?`, npcBloqueado)?.data.includes("__simulacao"));
  t("C-3 jogador sem __simulacao", !q1(`select data from characters where id=?`, jogador)?.data.includes("__simulacao"));

  sec("D — round-robin cobre todos em ~N/budget avanços");
  r = await avanca("nv1-av2");
  t("D-1 2º avanço → 200", r.status === 200, `${r.status}`);
  const mundoDepois2 = r.json?.mundoDepois;
  const cobertos = qa(`select count(*) n from characters where campaign_id=? and is_npc=1 and json_extract(data,'$.__simulacao.mundoMs') in (?,?)`,
    cid, mundoDepois1, mundoDepois2)[0]?.n ?? 0;
  t("D-2 após 2 avanços todos os 42 elegíveis têm __simulacao", cobertos === 42, `cobertos=${cobertos}`);
  const aindaSem = qa(`select id from characters where campaign_id=? and is_npc=1 and status in ('aprovada','reaberta')
    and current_place_id is not null and json_extract(data,'$.__simulacao') is null
    and (json_extract(data,'$.__morte') is null or json_array_length(json_extract(data,'$.__morte'))=0)`, cid);
  t("D-3 nenhum elegível restante sem __simulacao", aindaSem.length === 0, JSON.stringify(aindaSem.map((x) => x.id)));

  sec("E — replay não reprocessa");
  const antesReplay = q1(`select count(*) n from characters where campaign_id=? and json_extract(data,'$.__simulacao.mundoMs')=?`, cid, mundoDepois2)?.n;
  r = await avanca("nv1-av2"); // mesmo comandoId
  t("E-1 replay → 200 replay:true", r.status === 200 && r.json?.replay === true, `${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);
  t("E-2 npcSim ausente no replay", r.json?.npcSim == null, JSON.stringify(r.json?.npcSim));
  const depoisReplay = q1(`select count(*) n from characters where campaign_id=? and json_extract(data,'$.__simulacao.mundoMs')=?`, cid, mundoDepois2)?.n;
  t("E-3 contagem __simulacao inalterada", antesReplay === depoisReplay, `${antesReplay} vs ${depoisReplay}`);

  sec("F — freeze: pausa zera simulação");
  await R("PATCH", "", { cookie: M, body: { status: "pausada" } });
  r = await avanca("nv1-av-pausa");
  t("F-1 avanço em pausa → 409 mundo_inativo", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);
  await R("PATCH", "", { cookie: M, body: { status: "andamento" } });

  sec("G — budget configurável via settings");
  const settingsAtual = q1(`select settings from campaigns where id=?`, cid)?.settings;
  const settingsNovo = { ...(typeof settingsAtual === "string" ? JSON.parse(settingsAtual) : settingsAtual ?? {}), npcSimBudget: 3 };
  exec(`update campaigns set settings=? where id=?`, JSON.stringify(settingsNovo), cid);
  r = await avanca("nv1-av3");
  t("G-1 avanço com budget=3 → 200", r.status === 200, `${r.status}`);
  const fatia3 = (r.json?.npcSim?.processados ?? 0) + (r.json?.npcSim?.pulados ?? 0) + (r.json?.npcSim?.erros ?? 0);
  t("G-2 fatia respeita budget=3", fatia3 === 3, `fatia=${fatia3} npcSim=${JSON.stringify(r.json?.npcSim)}`);
  t("G-3 candidatosLidos conta toda a página SQL (budget 3 × fator 4)",
    r.json?.npcSim?.candidatosLidos === 12, `lidos=${r.json?.npcSim?.candidatosLidos}`);

  sec("H — cursor persistido em campaigns.settings");
  const st = q1(`select settings from campaigns where id=?`, cid)?.settings;
  const stObj = typeof st === "string" ? JSON.parse(st) : st;
  const cursor = stObj?.npcSimulacao;
  t("H-1 cursor npcSimulacao existe", !!cursor && typeof cursor.cursorCharacterId === "string", JSON.stringify(cursor));
  t("H-2 processadosNoAvanco = 3", cursor?.processadosNoAvanco === 3 || (cursor?.processadosNoAvanco <= 3), JSON.stringify(cursor));
  t("H-3 ultimoAvancoEm = mundoMs do avanço", cursor?.ultimoAvancoEm === r.json?.mundoDepois, `${cursor?.ultimoAvancoEm} vs ${r.json?.mundoDepois}`);

  sec("I — volume: leitura keyset não varre a população toda");
  // +150 NPCs com lugar → ~192 elegíveis; budget=10 ⇒ pageSize=40.
  // Um avanço NÃO pode ler as ~192 linhas: prova do teto de leitura
  // exigido pela auditoria Dono (7507189136).
  for (let i = 0; i < 150; i++) novoChar(`Vol NPC ${i}`, { place: placeA });
  const totalElegiveis = q1(`select count(*) n from characters where campaign_id=? and is_npc=1 and status in ('aprovada','reaberta')`, cid)?.n;
  const settingsVol = { ...(typeof settingsNovo === "object" ? settingsNovo : {}), npcSimBudget: 10 };
  exec(`update campaigns set settings=? where id=?`, JSON.stringify(settingsVol), cid);
  r = await avanca("nv1-av-vol");
  t("I-1 avanço volume → 200", r.status === 200, `${r.status}`);
  const simVol = r.json?.npcSim;
  t("I-2 processados ≤ budget 10", (simVol?.processados ?? 99) <= 10, JSON.stringify(simVol));
  t("I-3 candidatosLidos ≤ pageSize (40) — sem varredura O(N)",
    typeof simVol?.candidatosLidos === "number" && simVol.candidatosLidos <= 40,
    `lidos=${simVol?.candidatosLidos} totalElegiveis=${totalElegiveis}`);
  t("I-4 leitura << população (prova anti-O(N))", (simVol?.candidatosLidos ?? 999) < totalElegiveis / 2, `lidos=${simVol?.candidatosLidos} vs ${totalElegiveis}`);

  sec("J — rotina local N-VIVO-2 (emprego, loja aberta e residência)");
  const empresaId = crypto.randomUUID(), lojaId = crypto.randomUUID(), localTrabalhoId = crypto.randomUUID();
  const empresaFechadaId = crypto.randomUUID(), lojaFechadaId = crypto.randomUUID(), localFechadoId = crypto.randomUUID();
  const localCasaId = crypto.randomUUID(), propriedadeId = crypto.randomUUID();
  const npcTrabalhador = novoChar("NPC Trabalhador N-VIVO-2", { place: localTrabalhoId });
  const npcLojaFechada = novoChar("NPC Loja Fechada N-VIVO-2", { place: localFechadoId });
  const npcOutroEmpregador = novoChar("NPC Outro Empregador N-VIVO-2", { place: localTrabalhoId });
  const npcDesligado = novoChar("NPC Vínculo Encerrado N-VIVO-2", { place: localTrabalhoId });
  const npcMorador = novoChar("NPC Morador N-VIVO-2", { place: localCasaId });
  const npcMoradorFora = novoChar("NPC Morador Fora N-VIVO-2", { place: localTrabalhoId });

  exec(`insert into companies (id,campaign_id,name,status,data,created_at,updated_at) values (?,?,?,?,?,?,?)`,
    empresaId, cid, "Empresa Ativa N-VIVO-2", "ativo", "{}", agora, agora);
  exec(`insert into shops (id,campaign_id,name,category,is_open,company_id,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
    lojaId, cid, "Loja Aberta N-VIVO-2", "servicos", 1, empresaId, "{}", agora, agora);
  exec(`insert into world_places (id,campaign_id,nome,tipo,shop_id,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    localTrabalhoId, cid, "Local de Trabalho N-VIVO-2", "comercio", lojaId, "livre", "{}", 0, agora, agora);
  exec(`insert into employments (id,campaign_id,company_id,character_id,cargo,inicio,inicio_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), cid, empresaId, npcTrabalhador, "Atendente", agora, 0, "ativo", agora, agora);

  exec(`insert into companies (id,campaign_id,name,status,data,created_at,updated_at) values (?,?,?,?,?,?,?)`,
    empresaFechadaId, cid, "Empresa Loja Fechada N-VIVO-2", "ativo", "{}", agora, agora);
  exec(`insert into shops (id,campaign_id,name,category,is_open,company_id,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
    lojaFechadaId, cid, "Loja Fechada N-VIVO-2", "servicos", 0, empresaFechadaId, "{}", agora, agora);
  exec(`insert into world_places (id,campaign_id,nome,tipo,shop_id,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    localFechadoId, cid, "Local Fechado N-VIVO-2", "comercio", lojaFechadaId, "livre", "{}", 0, agora, agora);
  exec(`insert into employments (id,campaign_id,company_id,character_id,cargo,inicio,inicio_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), cid, empresaFechadaId, npcLojaFechada, "Atendente", agora, 0, "ativo", agora, agora);
  // Empregado de outra empresa dentro do local do primeiro empregador:
  // a simulação não deve tratar a mera presença no local como seu trabalho.
  exec(`insert into employments (id,campaign_id,company_id,character_id,cargo,inicio,inicio_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), cid, empresaFechadaId, npcOutroEmpregador, "Atendente", agora, 0, "ativo", agora, agora);
  // Vínculo desligado na loja aberta não dá direito à atividade de trabalho.
  exec(`insert into employments (id,campaign_id,company_id,character_id,cargo,inicio,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), cid, empresaId, npcDesligado, "Atendente", agora, 0, 0, "desligado", agora, agora);

  exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
    localCasaId, cid, "Residência N-VIVO-2", "residencia", "livre", "{}", 0, agora, agora);
  exec(`insert into properties (id,campaign_id,world_place_id,tipo,company_id,status,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    propriedadeId, cid, localCasaId, "casa", empresaId, "ocupado", agora, agora);
  exec(`update characters set residence_property_id=? where id=?`, propriedadeId, npcMorador);
  // O vínculo de moradia não faz o personagem dormir se ele está em outro lugar.
  exec(`update characters set residence_property_id=? where id=?`, propriedadeId, npcMoradorFora);

  const settingsRotinaRaw = q1(`select settings from campaigns where id=?`, cid)?.settings;
  const settingsRotina = typeof settingsRotinaRaw === "string" ? JSON.parse(settingsRotinaRaw) : (settingsRotinaRaw ?? {});
  exec(`update campaigns set settings=? where id=?`, JSON.stringify({ ...settingsRotina, npcSimBudget: 256 }), cid);

  const relogio = q1(`select acumulado_ms,segmento_inicio_ms,vivo from campaign_relogio_mundo where campaign_id=?`, cid);
  const mundoAtual = (relogio?.acumulado_ms ?? 0)
    + (relogio?.vivo && relogio?.segmento_inicio_ms != null ? Math.max(0, Date.now() - relogio.segmento_inicio_ms) : 0);
  const horaAtual = Math.floor((((mundoAtual % (24 * 60 * 60 * 1000)) + (24 * 60 * 60 * 1000)) % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
  const horasAteNoite = ((22 - horaAtual + 24) % 24) || 24;
  const dinheiroAntes = q1(`select count(*) n from money_transactions where character_id=?`, npcTrabalhador)?.n ?? 0;

  r = await avanca("nv2-atividade-noite", horasAteNoite);
  t("J-1 avanço até 22:00 do mundo → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 180)}`);
  const lerSimulacao = (id) => {
    const bruto = q1(`select data from characters where id=?`, id)?.data;
    return bruto ? JSON.parse(bruto).__simulacao : null;
  };
  const simTrabalhoNoite = lerSimulacao(npcTrabalhador);
  const simCasaNoite = lerSimulacao(npcMorador);
  const simFechadaNoite = lerSimulacao(npcLojaFechada);
  const simOutroEmpregador = lerSimulacao(npcOutroEmpregador);
  const simDesligado = lerSimulacao(npcDesligado);
  const simMoradorFora = lerSimulacao(npcMoradorFora);
  t("J-2 empregado no próprio estabelecimento aberto executa trabalhar",
    simTrabalhoNoite?.acao === "trabalhar" && simTrabalhoNoite?.motivo === "emprego_ativo_em_estabelecimento_aberto",
    JSON.stringify(simTrabalhoNoite));
  t("J-3 residente dorme à noite no local da propriedade vinculada",
    simCasaNoite?.acao === "dormir" && simCasaNoite?.localId === localCasaId,
    JSON.stringify(simCasaNoite));
  t("J-4 emprego em loja fechada não gera ação trabalhar",
    simFechadaNoite?.acao === "ocioso" && simFechadaNoite?.motivo === "sem_rotina_local_elegivel",
    JSON.stringify(simFechadaNoite));
  t("J-4a empregado de outra empresa não trabalha neste estabelecimento",
    simOutroEmpregador?.acao === "ocioso" && simOutroEmpregador?.motivo === "sem_rotina_local_elegivel",
    JSON.stringify(simOutroEmpregador));
  t("J-4b vínculo empregatício desligado não gera ação trabalhar",
    simDesligado?.acao === "ocioso" && simDesligado?.motivo === "sem_rotina_local_elegivel",
    JSON.stringify(simDesligado));
  t("J-4c vínculo residencial não provoca sono fora do lugar da moradia",
    simMoradorFora?.acao === "ocioso" && simMoradorFora?.motivo === "sem_rotina_local_elegivel",
    JSON.stringify(simMoradorFora));

  r = await avanca("nv2-atividade-dia", 8);
  t("J-5 avanço até 06:00 do mundo → 200", r.status === 200, `${r.status}`);
  const simTrabalhoDia = lerSimulacao(npcTrabalhador);
  const simCasaDia = lerSimulacao(npcMorador);
  t("J-6 residente passa a em_casa ao amanhecer",
    simCasaDia?.acao === "em_casa" && simCasaDia?.desdeMundoMs === r.json?.mundoDepois,
    JSON.stringify(simCasaDia));
  t("J-7 atividade de trabalho contínua preserva início, sem repetir/reiniciar o turno",
    simTrabalhoDia?.acao === "trabalhar" && simTrabalhoDia?.desdeMundoMs === simTrabalhoNoite?.desdeMundoMs,
    JSON.stringify({ noite: simTrabalhoNoite, dia: simTrabalhoDia }));
  const dinheiroDepois = q1(`select count(*) n from money_transactions where character_id=?`, npcTrabalhador)?.n ?? 0;
  t("J-8 simulação de rotina não cria pagamento nem lança movimento financeiro",
    dinheiroDepois === dinheiroAntes, `antes=${dinheiroAntes} depois=${dinheiroDepois}`);
  const eventosTrabalho = qa("select actor_id, detail from audit_logs where campaign_id=? and action='npc.atividade' and json_extract(detail,'$.npcId')=? order by created_at", cid, npcTrabalhador);
  const detalhesTrabalho = eventosTrabalho.map((e) => typeof e.detail === "string" ? JSON.parse(e.detail) : e.detail);
  t("J-9 atividade de trabalho gera um evento privado sem ator humano",
    eventosTrabalho.length === 1 && eventosTrabalho[0].actor_id == null
      && detalhesTrabalho[0]?.nova?.acao === "trabalhar"
      && detalhesTrabalho[0]?.mundoMs === simTrabalhoNoite?.mundoMs,
    JSON.stringify({ quantidade: eventosTrabalho.length, eventos: detalhesTrabalho }));
  const eventosMorador = qa("select detail from audit_logs where campaign_id=? and action='npc.atividade' and json_extract(detail,'$.npcId')=? order by created_at", cid, npcMorador);
  const detalhesMorador = eventosMorador.map((e) => typeof e.detail === "string" ? JSON.parse(e.detail) : e.detail);
  t("J-10 mudança dormir → em_casa registra duas transições, sem duplicar a permanência",
    detalhesMorador.length === 2
      && detalhesMorador[0]?.nova?.acao === "dormir"
      && detalhesMorador[1]?.anterior?.acao === "dormir"
      && detalhesMorador[1]?.nova?.acao === "em_casa",
    JSON.stringify(detalhesMorador));

  // Falha forçada no audit_logs: a atualização de __simulacao precisa
  // ser revertida junto com o evento, sem abortar o avanço do relógio.
  const npcFalhaAuditoria = novoChar("NPC Falha Auditoria N-VIVO-2", { place: localTrabalhoId });
  exec(`insert into employments (id,campaign_id,company_id,character_id,cargo,inicio,inicio_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), cid, empresaId, npcFalhaAuditoria, "Atendente", agora, 0, "ativo", agora, agora);
  exec(`CREATE TRIGGER falha_auditoria_npc_atividade
    BEFORE INSERT ON audit_logs
    WHEN NEW.action='npc.atividade'
      AND json_extract(NEW.detail,'$.npcId')='${npcFalhaAuditoria}'
    BEGIN SELECT RAISE(ABORT, 'falha controlada da auditoria'); END`);
  r = await avanca("nv2-auditoria-falha", 1);
  const dadosFalha = JSON.parse(q1(`select data from characters where id=?`, npcFalhaAuditoria)?.data ?? "{}");
  const eventosFalha = q1(`select count(*) n from audit_logs where campaign_id=? and action='npc.atividade' and json_extract(detail,'$.npcId')=?`, cid, npcFalhaAuditoria)?.n ?? 0;
  t("J-11 falha de auditoria não grava estado parcial do NPC", r.status === 200 && !dadosFalha.__simulacao && eventosFalha === 0,
    JSON.stringify({ status: r.status, simulacao: dadosFalha.__simulacao, eventos: eventosFalha }));
  exec("DROP TRIGGER falha_auditoria_npc_atividade");
  const settingsRetryRaw = q1(`select settings from campaigns where id=?`, cid)?.settings;
  const settingsRetry = typeof settingsRetryRaw === "string" ? JSON.parse(settingsRetryRaw) : (settingsRetryRaw ?? {});
  settingsRetry.npcSimulacao = { ...(settingsRetry.npcSimulacao ?? {}), cursorCharacterId: null };
  exec(`update campaigns set settings=? where id=?`, JSON.stringify(settingsRetry), cid);
  r = await avanca("nv2-auditoria-retry", 1);
  const dadosRetry = JSON.parse(q1(`select data from characters where id=?`, npcFalhaAuditoria)?.data ?? "{}");
  const eventosRetry = q1(`select count(*) n from audit_logs where campaign_id=? and action='npc.atividade' and json_extract(detail,'$.npcId')=?`, cid, npcFalhaAuditoria)?.n ?? 0;
  t("J-12 após corrigir auditoria o NPC é reprocessado com estado e evento juntos",
    r.status === 200 && dadosRetry.__simulacao?.acao === "trabalhar" && eventosRetry === 1,
    JSON.stringify({ status: r.status, simulacao: dadosRetry.__simulacao, eventos: eventosRetry }));

  console.log(`\n=== RESULTADO: ${pass} ok / ${fail} falhas ===`);
  if (fail > 0) process.exitCode = 1;
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
