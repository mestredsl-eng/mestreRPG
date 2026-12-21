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
import { isDeepStrictEqual } from "node:util";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { faixaDeNecessidade, satisfazerNecessidadeNaTx } from "./servidor/dist/lib/necessidades.js";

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
  const sessaoId = await ativarMundoVivo(BASE, M, cid);

  let verId;
  {
    const db = abrirDb(BANCO);
    const tplId = crypto.randomUUID(); verId = crypto.randomUUID();
    const estrutura = {
      versao: 1,
      secoes: [{ id: "s1", titulo: "A", ordem: 0, campos: [
        { id: "for", label: "FOR", tipo: "inteiro", semantico: "livre", minimo: 0, maximo: 10 },
        { id: "nat", label: "Natureza", tipo: "selecao_unica", semantico: "livre", opcoes: ["Humano", "Meta-humano", "Vampiro", "Lobisomem"] },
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

  const novoChar = (nome, { id: idInformado, isNpc = 1, status = "aprovada", place = null, dataExtra = {}, membershipId = cenario.membMestre } = {}) => {
    const id = idInformado ?? crypto.randomUUID();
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
  // Posiciona o cursor imediatamente antes do NPC sob teste. A suíte cria
  // muitos personagens antes dos cenários de transporte; resetar o cursor
  // para null não isola o caso, pois a página keyset pode nunca alcançar o
  // UUID aleatório do passageiro nos poucos avanços do teste.
  const avancaFocandoNpc = async (cmd, characterId, horas = 1) => {
    const anterior = q1("select max(id) id from characters where campaign_id=? and is_npc=1 and id<?", cid, characterId)?.id ?? null;
    const atual = q1("select settings from campaigns where id=?", cid)?.settings;
    const settings = typeof atual === "string" ? JSON.parse(atual) : (atual ?? {});
    exec("update campaigns set settings=? where id=?", JSON.stringify({
      ...settings,
      npcSimulacao: { ...(settings.npcSimulacao ?? {}), cursorCharacterId: anterior },
    }), cid);
    return avanca(cmd, horas);
  };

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

  sec("J — NEC-F1: consumo autônomo, espécie e sono local");
  t("J-0 classificação canônica mantém 75 moderado e inclui 75.5/76 como críticos",
    faixaDeNecessidade(75) === "moderado"
      && faixaDeNecessidade(75.5) === "critico"
      && faixaDeNecessidade(76) === "critico");
  const regrasCarregadas = await R("GET", "/regras", { cookie: M });
  t("J-1 ruleset canônico disponível", regrasCarregadas.status === 200, `${regrasCarregadas.status}`);
  const ruleset = q1("select id, config from rule_sets where campaign_id=? and is_active=1", cid);
  const configRaw = ruleset?.config;
  const config = typeof configRaw === "string" ? JSON.parse(configRaw) : (configRaw ?? {});
  config.sangue = {
    habilitado: true, campoNaturezaId: "nat",
    naturezas: {
      Humano: { categoriaContador: "H" },
      "Meta-humano": { categoriaContador: "MH" },
      Vampiro: { categoriaContador: "V" },
      Lobisomem: { categoriaContador: "L" },
    },
  };
  config.necessidades = {
    habilitado: true,
    taxaPorHoraMundo: { fome: 0, hidratacao: 0, sanitario: 0 },
    pontosPorUnidade: { comer: 30, beber: 30 },
  };
  exec("update rule_sets set config=?,updated_at=? where id=?", JSON.stringify(config), agora, ruleset.id);

  const localCasaId = crypto.randomUUID(), propriedadeId = crypto.randomUUID();
  const localSanitarioId = crypto.randomUUID();
  exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
    localCasaId, cid, "Residência N-VIVO-2", "residencia", "livre", "{}", 0, agora, agora);
  exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
    localSanitarioId, cid, "Banheiro N-VIVO-2", "poi", "livre", JSON.stringify({ sanitario: true }), 0, agora, agora);
  const relogio = q1("select acumulado_ms,segmento_inicio_ms,vivo from campaign_relogio_mundo where campaign_id=?", cid);
  const mundoInicial = (relogio?.acumulado_ms ?? 0)
    + (relogio?.vivo && relogio?.segmento_inicio_ms != null ? Math.max(0, Date.now() - relogio.segmento_inicio_ms) : 0);
  const dadosHumano = (necessidades) => ({
    nat: "Humano",
    necessidades,
    necessidades_mundo_ultimo: mundoInicial,
  });
  const npcComer = novoChar("NPC Alimentação", { place: placeA, dataExtra: { ...dadosHumano({ fome: 95, hidratacao: 0, sanitario: 0 }), necessidades_colapso: true } });
  const npcBeber = novoChar("NPC Hidratação", { place: placeB, dataExtra: dadosHumano({ fome: 0, hidratacao: 75.5, sanitario: 0 }) });
  const npcSanitario = novoChar("NPC Sanitário", { place: localSanitarioId, dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 95 }) });
  const npcSanitarioFora = novoChar("NPC Sanitário Fora", { place: placeA, dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 95 }) });
  const npcSemRecurso = novoChar("NPC Sem Recurso", { place: placeA, dataExtra: dadosHumano({ fome: 88, hidratacao: 0, sanitario: 0 }) });
  const npcVampiro = novoChar("NPC Vampiro Sem Fome Fisiológica", { place: placeA, dataExtra: {
    nat: "Vampiro", necessidades: { fome: 95, hidratacao: 95, sanitario: 95 }, necessidades_mundo_ultimo: mundoInicial,
  } });
  const npcMorador = novoChar("NPC Morador N-VIVO-2", { place: localCasaId, dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 0 }) });
  const npcMoradorFora = novoChar("NPC Morador Fora N-VIVO-2", { place: placeA, dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 0 }) });
  const npcMoradorMortoEmViagem = novoChar("NPC Morador Morto em Viagem", { place: placeA, dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 0 }) });
  const npcMoradorArquivadoEmViagem = novoChar("NPC Morador Arquivado em Viagem", { place: placeA, dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 0 }) });
  exec(`insert into properties (id,campaign_id,world_place_id,tipo,character_id,status,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    propriedadeId, cid, localCasaId, "casa", npcMorador, "ocupado", agora, agora);
  const rotaCasa = crypto.randomUUID(), rotaSanitario = crypto.randomUUID();
  const insRotaNpc = (id, destino) => exec(
    `insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,0,?,?)`,
    id, cid, placeA, destino, "rua", "bidirecional", "livre", "publica", agora, agora);
  insRotaNpc(rotaCasa, localCasaId);
  insRotaNpc(rotaSanitario, localSanitarioId);
  exec("update characters set residence_property_id=? where id in (?,?,?,?)", propriedadeId, npcMorador, npcMoradorFora, npcMoradorMortoEmViagem, npcMoradorArquivadoEmViagem);

  const itemMistoBebidaId = "00000000-0000-4000-8000-000000000001";
  const itemComidaId = "00000000-0000-4000-8000-000000000004";
  const itemBebidaId = "00000000-0000-4000-8000-000000000002";
  const itemVampiroId = "00000000-0000-4000-8000-000000000003";
  const itemComida = (id, characterId, category, name) => exec(
    "insert into inventory_entries (id,character_id,name,quantity,category,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)",
    id, characterId, name, 1, category, "{}", agora, agora);
  itemComida(itemComidaId, npcComer, "comida", "Pão");
  itemComida(itemMistoBebidaId, npcBeber, "comida e bebida", "Refeição líquida");
  itemComida(itemBebidaId, npcBeber, "agua", "Água");
  itemComida(itemVampiroId, npcVampiro, "comida", "Carne para teste");
  const dinheiroAntes = q1("select count(*) n from money_transactions where character_id=?", npcComer)?.n ?? 0;

  // Estes fixtures serão usados nos testes de consumo/sono abaixo.
  // Suspenda-os só durante a prova do orçamento para que um avanço de 1h
  // nunca consuma seus itens antes dos testes J-3…J-7.
  const fixturesNecessidades = [
    npcComer, npcBeber, npcSanitario, npcSanitarioFora, npcSemRecurso, npcVampiro, npcMorador, npcMoradorFora, npcMoradorMortoEmViagem, npcMoradorArquivadoEmViagem,
  ];
  exec(`update characters set status='pendente' where id in (${fixturesNecessidades.map(() => "?").join(",")})`,
    ...fixturesNecessidades);

  const settingsAntesRotina = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsRotina = typeof settingsAntesRotina === "string" ? JSON.parse(settingsAntesRotina) : (settingsAntesRotina ?? {});

  // Prova do orçamento: os medidores de NPCs fora da fatia, mortos ou
  // inativos não podem ser materializados pelo hook global do relógio.
  const npcForaBudget = "ffffffff-ffff-4fff-8fff-fffffffffff0";
  const necessidadesBase = { fome: 70, hidratacao: 60, sanitario: 50 };
  const dadosComNecessidades = (extra = {}) => ({
    for: 5, nat: "Humano", ...extra, necessidades: necessidadesBase,
    necessidades_mundo_ultimo: mundoInicial,
  });
  exec("update characters set data=? where id=?", JSON.stringify(dadosComNecessidades(JSON.parse(q1("select data from characters where id=?", npcMorto)?.data ?? "{}"))), npcMorto);
  exec("update characters set data=? where id=?", JSON.stringify(dadosComNecessidades(JSON.parse(q1("select data from characters where id=?", npcBloqueado)?.data ?? "{}"))), npcBloqueado);
  exec(
    "insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)",
    npcForaBudget, cid, cenario.membMestre, verId, "NPC fora do orçamento",
    JSON.stringify(dadosComNecessidades()), "{}", "aprovada", 1, placeA, agora, agora,
  );
  const dadosMortosAntesBudget = JSON.parse(q1("select data from characters where id=?", npcMorto).data);
  const dadosInativosAntesBudget = JSON.parse(q1("select data from characters where id=?", npcBloqueado).data);
  const dadosForaAntesBudget = JSON.parse(q1("select data from characters where id=?", npcForaBudget).data);
  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsRotina, npcSimBudget: 3,
    npcSimulacao: { ...(settingsRotina.npcSimulacao ?? {}), cursorCharacterId: null },
  }), cid);
  r = await avanca("nv2-budget-necessidades", 1);
  const dadosMortosDepoisBudget = JSON.parse(q1("select data from characters where id=?", npcMorto).data);
  const dadosInativosDepoisBudget = JSON.parse(q1("select data from characters where id=?", npcBloqueado).data);
  const dadosForaDepoisBudget = JSON.parse(q1("select data from characters where id=?", npcForaBudget).data);
  t("J-budget-1 NPC fora da fatia mantém medidores e âncora intactos",
    r.status === 200 && (r.json?.npcSim?.processados ?? 99) <= 3
      && isDeepStrictEqual(dadosForaDepoisBudget, dadosForaAntesBudget),
    JSON.stringify({ npcSim: r.json?.npcSim, antes: dadosForaAntesBudget, depois: dadosForaDepoisBudget }));
  t("J-budget-2 NPC morto não recebe decaimento nem nova âncora",
    isDeepStrictEqual(dadosMortosDepoisBudget, dadosMortosAntesBudget),
    JSON.stringify({ antes: dadosMortosAntesBudget, depois: dadosMortosDepoisBudget }));
  t("J-budget-3 NPC inativo não recebe decaimento nem nova âncora",
    isDeepStrictEqual(dadosInativosDepoisBudget, dadosInativosAntesBudget),
    JSON.stringify({ antes: dadosInativosAntesBudget, depois: dadosInativosDepoisBudget }));

  // Reativa os fixtures agora que o orçamento foi medido; os itens e
  // medidores continuam intactos para os cenários de consumo seguintes.
  exec(`update characters set status='aprovada' where id in (${fixturesNecessidades.map(() => "?").join(",")})`,
    ...fixturesNecessidades);

  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsRotina, npcSimBudget: 256,
    npcSimulacao: { ...(settingsRotina.npcSimulacao ?? {}), cursorCharacterId: null },
  }), cid);

  const horaAtual = Math.floor((((mundoInicial % (24 * 60 * 60 * 1000)) + (24 * 60 * 60 * 1000)) % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
  const horasAteNoite = ((22 - horaAtual + 24) % 24) || 24;
  // Enche o FIFO manual antes do tick: a entrada autônoma não deve
  // expulsar a confirmação mais antiga, ainda dentro de sua janela.
  const itemManualRetencao = "ffffffff-ffff-4fff-8fff-fffffffffff1";
  itemComida(itemManualRetencao, npcComer, "comida", "Pão retry manual retido");
  const dadosAntesRetencao = JSON.parse(q1("select data from characters where id=?", npcComer)?.data ?? "{}");
  const pedidosManuaisRetencao = Object.fromEntries(Array.from({ length: 100 }, (_, indice) => {
    const requestId = `retencao-${String(indice).padStart(3, "0")}`;
    return [`manual:${requestId}`, {
      tipo: "comer", medidores: { ...(dadosAntesRetencao.necessidades ?? {}), fome: 20 },
      em: mundoInicial, requestId,
    }];
  }));
  exec("update characters set data=? where id=?",
    JSON.stringify({ ...dadosAntesRetencao, necessidades_requests: pedidosManuaisRetencao }), npcComer);
  r = await avanca("nv2-necessidades-noite", horasAteNoite);
  t("J-2 tick de necessidades e sono → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0,180)}`);
  const lerDados = (id) => JSON.parse(q1("select data from characters where id=?", id)?.data ?? "{}");
  const lerSimulacao = (id) => lerDados(id).__simulacao;
  const dadosComer = lerDados(npcComer), dadosBeber = lerDados(npcBeber);
  const dadosSanitario = lerDados(npcSanitario), dadosSemRecurso = lerDados(npcSemRecurso);
  const dadosVampiro = lerDados(npcVampiro);
  t("J-3 NPC humano consome uma unidade de comida e reduz fome por NEC-F1",
    dadosComer.__simulacao?.acao === "comer" && dadosComer.necessidades?.fome === 65
      && dadosComer.necessidades_colapso === false
      && !q1("select id from inventory_entries where id=?", itemComidaId),
    JSON.stringify({ sim: dadosComer.__simulacao, needs: dadosComer.necessidades }));
  const retryManualRetencao = await req(BASE, "POST", `/characters/${npcComer}/necessidades/satisfazer`, {
    cookie: M,
    body: { tipo: "comer", itemId: itemManualRetencao, requestId: "retencao-000" },
  });
  t("J-3aa rotina NPC não expulsa a confirmação manual mais antiga",
    retryManualRetencao.status === 200 && retryManualRetencao.json?.replay === true
      && !!q1("select id from inventory_entries where id=?", itemManualRetencao),
    JSON.stringify({ status: retryManualRetencao.status, replay: retryManualRetencao.json?.replay }));

  // O requestId interno do consumo autônomo não pode sequestrar uma
  // satisfação manual que use o mesmo texto de chave.
  const chaveAutonoma = Object.keys(lerDados(npcComer).necessidades_requests ?? {})
    .find((chave) => chave.startsWith(`npc:npc:${npcComer}:`) && chave.endsWith(":comer"));
  t("J-3a rotina NPC grava idempotência em namespace próprio", !!chaveAutonoma);
  if (chaveAutonoma) {
    const requestIdColidente = chaveAutonoma.slice("npc:".length);
    const itemManualColidente = crypto.randomUUID();
    itemComida(itemManualColidente, npcComer, "comida", "Pão manual");
    const satisfacaoManual = await req(BASE, "POST", `/characters/${npcComer}/necessidades/satisfazer`, {
      cookie: M,
      body: { tipo: "comer", itemId: itemManualColidente, requestId: requestIdColidente },
    });
    const dadosAposManual = lerDados(npcComer);
    t("J-3b requestId manual igual ao autônomo executa e consome item próprio",
      satisfacaoManual.status === 200
        && !q1("select id from inventory_entries where id=?", itemManualColidente)
        && dadosAposManual.necessidades?.fome === 35,
      JSON.stringify({ status: satisfacaoManual.status, necessidades: dadosAposManual.necessidades }));

    // Prefixos que o armazenamento adiciona não podem colidir com um
    // requestId manual literal. Ambos os pedidos precisam executar uma vez.
    const itemRequestCurto = crypto.randomUUID();
    const itemRequestPrefixado = crypto.randomUUID();
    itemComida(itemRequestCurto, npcComer, "comida", "Pão request x");
    itemComida(itemRequestPrefixado, npcComer, "comida", "Pão request manual:x");
    const pedidoCurto = await req(BASE, "POST", `/characters/${npcComer}/necessidades/satisfazer`, {
      cookie: M, body: { tipo: "comer", itemId: itemRequestCurto, requestId: "x" },
    });
    const pedidoPrefixado = await req(BASE, "POST", `/characters/${npcComer}/necessidades/satisfazer`, {
      cookie: M, body: { tipo: "comer", itemId: itemRequestPrefixado, requestId: "manual:x" },
    });
    t("J-3c requestIds x e manual:x não colidem entre si",
      pedidoCurto.status === 200 && pedidoCurto.json?.replay === false
        && pedidoPrefixado.status === 200 && pedidoPrefixado.json?.replay === false
        && !q1("select id from inventory_entries where id=?", itemRequestCurto)
        && !q1("select id from inventory_entries where id=?", itemRequestPrefixado),
      JSON.stringify({ curto: pedidoCurto.json, prefixado: pedidoPrefixado.json }));

    // Pedido antigo armazenava o requestId como chave crua, sem a
    // propriedade requestId no registro. Prefixos reservados continuam
    // precisando reconhecer o retry após atualizar a versão.
    const itemRequestLegado = crypto.randomUUID();
    itemComida(itemRequestLegado, npcComer, "comida", "Pão retry legado");
    const dadosAntesLegado = lerDados(npcComer);
    const reqsLegados = { ...(dadosAntesLegado.necessidades_requests ?? {}) };
    reqsLegados["manual:legado"] = {
      tipo: "comer",
      medidores: { ...(dadosAntesLegado.necessidades ?? {}), fome: 20 },
      em: mundoInicial,
    };
    exec("update characters set data=? where id=?",
      JSON.stringify({ ...dadosAntesLegado, necessidades_requests: reqsLegados }), npcComer);
    const retryLegado = await req(BASE, "POST", `/characters/${npcComer}/necessidades/satisfazer`, {
      cookie: M,
      body: { tipo: "comer", itemId: itemRequestLegado, requestId: "manual:legado" },
    });
    t("J-3d retry legado com prefixo reservado não consome outra unidade",
      retryLegado.status === 200 && retryLegado.json?.replay === true
        && !!q1("select id from inventory_entries where id=?", itemRequestLegado),
      JSON.stringify({ status: retryLegado.status, replay: retryLegado.json?.replay }));

    // Uma chave legada manual literal "manual:x" não pode sequestrar
    // o pedido novo "x", pois requestId não corresponde ao namespace.
    const itemColisaoLegada = crypto.randomUUID();
    itemComida(itemColisaoLegada, npcComer, "comida", "Pão colisão legado");
    const dadosAntesColisao = lerDados(npcComer);
    const reqsAntesColisao = { ...(dadosAntesColisao.necessidades_requests ?? {}) };
    reqsAntesColisao["manual:colisao"] = { tipo: "comer", medidores: dadosAntesColisao.necessidades, em: mundoInicial };
    exec("update characters set data=? where id=?",
      JSON.stringify({ ...dadosAntesColisao, necessidades_requests: reqsAntesColisao }), npcComer);
    const pedidoColisaoLegada = await req(BASE, "POST", `/characters/${npcComer}/necessidades/satisfazer`, {
      cookie: M, body: { tipo: "comer", itemId: itemColisaoLegada, requestId: "colisao" },
    });
    t("J-3e chave legada manual:x não sequestra novo requestId x",
      pedidoColisaoLegada.status === 200 && pedidoColisaoLegada.json?.replay === false
        && !q1("select id from inventory_entries where id=?", itemColisaoLegada),
      JSON.stringify({ status: pedidoColisaoLegada.status, replay: pedidoColisaoLegada.json?.replay }));

    const retryColisao = await req(BASE, "POST", `/characters/${npcComer}/necessidades/satisfazer`, {
      cookie: M, body: { tipo: "comer", itemId: itemColisaoLegada, requestId: "manual:colisao" },
    });
    t("J-3f pedido novo preserva o replay da chave crua anterior", retryColisao.json?.replay === true);

    const bancoPedidos = abrirDb(BANCO);
    try {
      const requestId = `npc:${npcComer}:${mundoInicial}:comer`;
      const legado = { tipo: "comer", medidores: dadosAntesColisao.necessidades, em: mundoInicial };
      const data = { ...dadosAntesColisao, necessidades_requests: { [requestId]: legado, [`npc:${requestId}`]: legado } };
      const resultado = drizzle(bancoPedidos).transaction((tx) => {
        const resposta = satisfazerNecessidadeNaTx(tx, cid, { id: npcComer, templateVersionId: verId, data, currentPlaceId: placeA },
          { tipo: "comer", itemId: itemRequestLegado, requestId, origemPrivadaNpc: true }, mundoInicial);
        const registros = JSON.parse(bancoPedidos.prepare("select data from characters where id=?").get(npcComer).data).necessidades_requests;
        return !resposta.replay && registros[`manual:${requestId}`] && registros[`manual:npc:${requestId}`] && registros[`npc:${requestId}`];
      });
      t("J-3g chaves cruas não bloqueiam o consumo autônomo nem perdem replay", !!resultado);
    } finally {
      bancoPedidos.close();
    }

  }
  t("J-4 NPC escolhe água após rejeitar categoria mista com prioridade de comida",
    dadosBeber.__simulacao?.acao === "beber" && dadosBeber.necessidades?.hidratacao === 45.5
      && !q1("select id from inventory_entries where id=?", itemBebidaId)
      && !!q1("select id from inventory_entries where id=?", itemMistoBebidaId),
    JSON.stringify({ sim: dadosBeber.__simulacao, needs: dadosBeber.necessidades }));
  t("J-5 sanitário respeita serviço elegível e zera o medidor",
    dadosSanitario.__simulacao?.acao === "sanitario" && dadosSanitario.necessidades?.sanitario === 0,
    JSON.stringify({ sim: dadosSanitario.__simulacao, needs: dadosSanitario.necessidades }));
  const dadosSanitarioFora = lerDados(npcSanitarioFora);
  t("J-5a fora do saneamento mantém viagem pendente sem ETA e não consome necessidade",
    dadosSanitarioFora.__viagem?.status === "pendente"
      && dadosSanitarioFora.__viagem?.finalidade === "sanitario"
      && dadosSanitarioFora.__simulacao?.motivo === "deslocamento_pendente_sem_eta_canonico"
      && q1("select current_place_id p from characters where id=?", npcSanitarioFora)?.p === placeA
      && dadosSanitarioFora.necessidades?.sanitario > 0,
    JSON.stringify({ viagem: dadosSanitarioFora.__viagem, sim: dadosSanitarioFora.__simulacao, necessidades: dadosSanitarioFora.necessidades }));
  t("J-6 sem item não inventa consumo nem saldo",
    dadosSemRecurso.__simulacao?.motivo === "necessidade_critica_sem_recurso" && dadosSemRecurso.necessidades?.fome === 88,
    JSON.stringify({ sim: dadosSemRecurso.__simulacao, needs: dadosSemRecurso.necessidades }));
  t("J-7 Vampiro permanece fora dos medidores fisiológicos e não consome comida",
    dadosVampiro.__simulacao?.acao === "ocioso" && dadosVampiro.necessidades?.fome === 95
      && !!q1("select id from inventory_entries where id=?", itemVampiroId),
    JSON.stringify({ sim: dadosVampiro.__simulacao, needs: dadosVampiro.necessidades }));
  const simCasaNoite = lerSimulacao(npcMorador);
  t("J-8 morador dorme apenas no lugar residencial canônico",
    simCasaNoite?.acao === "dormir" && simCasaNoite?.localId === localCasaId, JSON.stringify(simCasaNoite));
  const dadosMoradorFora = lerDados(npcMoradorFora);
  t("J-9 retorno residencial fica pendente sem ETA canônico e não teleporta",
    dadosMoradorFora.__viagem?.status === "pendente"
      && dadosMoradorFora.__viagem?.finalidade === "residencia"
      && dadosMoradorFora.__simulacao?.motivo === "deslocamento_pendente_sem_eta_canonico"
      && q1("select current_place_id p from characters where id=?", npcMoradorFora)?.p === placeA,
    JSON.stringify({ viagem: dadosMoradorFora.__viagem, sim: dadosMoradorFora.__simulacao }));

  // Viagens residenciais devem ser canceladas se NPC morrer ou for arquivado.
  exec("update characters set data=? where id=?", JSON.stringify({
    ...lerDados(npcMoradorMortoEmViagem),
    __morte: [{ em: new Date(agora).toISOString(), causa: "teste_morte_em_viagem" }],
  }), npcMoradorMortoEmViagem);
  exec("update characters set status='arquivado' where id=?", npcMoradorArquivadoEmViagem);
  t("J-9a morte/arquivamento aplicados durante viagem residencial pendente",
    lerDados(npcMoradorMortoEmViagem).__viagem?.status === "pendente"
      && lerDados(npcMoradorArquivadoEmViagem).__viagem?.status === "pendente"
      && q1("select status from characters where id=?", npcMoradorArquivadoEmViagem)?.status === "arquivado");

  r = await avanca("nv2-necessidades-dia", 8);
  t("J-10 avanço até 06:00 do mundo → 200", r.status === 200, `${r.status}`);
  const moradorForaChegou = lerDados(npcMoradorFora);
  t("J-10a avanço longo não conclui viagem residencial sem ETA nem teleporta",
    q1("select current_place_id p from characters where id=?", npcMoradorFora)?.p === placeA
      && moradorForaChegou.__viagem?.status === "pendente"
      && moradorForaChegou.__viagem?.finalidade === "residencia"
      && moradorForaChegou.__simulacao?.motivo === "deslocamento_pendente_sem_modalidade_disponivel",
    JSON.stringify({ viagem: moradorForaChegou.__viagem, sim: moradorForaChegou.__simulacao }));
  const dadosMortoEmViagem = lerDados(npcMoradorMortoEmViagem);
  t("J-10c NPC morto cancela viagem e não é teleportado",
    dadosMortoEmViagem.__viagem?.status === "cancelada"
      && dadosMortoEmViagem.__viagem?.motivo === "personagem_morto"
      && q1("select current_place_id p from characters where id=?", npcMoradorMortoEmViagem)?.p === placeA,
    JSON.stringify({ viagem: dadosMortoEmViagem.__viagem, local: q1("select current_place_id p from characters where id=?", npcMoradorMortoEmViagem)?.p }));
  const dadosArquivadoEmViagem = lerDados(npcMoradorArquivadoEmViagem);
  t("J-10d NPC arquivado cancela viagem sem reativação",
    dadosArquivadoEmViagem.__viagem?.status === "cancelada"
      && dadosArquivadoEmViagem.__viagem?.motivo === "personagem_inativo"
      && q1("select status from characters where id=?", npcMoradorArquivadoEmViagem)?.status === "arquivado"
      && q1("select current_place_id p from characters where id=?", npcMoradorArquivadoEmViagem)?.p === placeA,
    JSON.stringify({ viagem: dadosArquivadoEmViagem.__viagem, status: q1("select status from characters where id=?", npcMoradorArquivadoEmViagem)?.status }));
    const sanitarioChegou = lerDados(npcSanitarioFora);
  t("J-10b serviço sanitário não é consumido antes de ETA canônico e chegada validada",
    q1("select current_place_id p from characters where id=?", npcSanitarioFora)?.p === placeA
      && sanitarioChegou.__viagem?.status === "pendente"
      && sanitarioChegou.__viagem?.finalidade === "sanitario"
      && sanitarioChegou.necessidades?.sanitario > 0
      && sanitarioChegou.__simulacao?.motivo === "deslocamento_pendente_sem_modalidade_disponivel",
    JSON.stringify({ viagem: sanitarioChegou.__viagem, sim: sanitarioChegou.__simulacao, necessidades: sanitarioChegou.necessidades }));

  const simCasaDia = lerSimulacao(npcMorador);
  t("J-11 residente muda de dormir para em_casa ao amanhecer",
    simCasaDia?.acao === "em_casa" && simCasaDia?.desdeMundoMs === r.json?.mundoDepois, JSON.stringify(simCasaDia));
  const eventosMorador = qa("select detail from audit_logs where campaign_id=? and action=\u0027npc.atividade\u0027 and json_extract(detail,\u0027$.npcId\u0027)=? order by created_at", cid, npcMorador)
    .map((e) => typeof e.detail === "string" ? JSON.parse(e.detail) : e.detail);
  t("J-12 sono e amanhecer geram duas transições privadas, sem duplicar permanência",
    eventosMorador.length === 2 && eventosMorador[0]?.nova?.acao === "dormir"
      && eventosMorador[1]?.anterior?.acao === "dormir" && eventosMorador[1]?.nova?.acao === "em_casa",
    JSON.stringify(eventosMorador));
  const dinheiroDepois = q1("select count(*) n from money_transactions where character_id=?", npcComer)?.n ?? 0;
  t("J-13 consumo de necessidades não cria transação financeira", dinheiroDepois === dinheiroAntes, `${dinheiroAntes} → ${dinheiroDepois}`);

  // Regressão P2: o teto de 64 é contado por linhas de world_places lidas,
  // inclusive as que não são serviço sanitário, e o rowid persiste por NPC.
  const idsSemRotaSanitaria = Array.from({ length: 65 }, (_, i) =>
    `00000000-0000-4000-8000-${String(100 + i).padStart(12, "0")}`);
  const destinoSanitarioSegundoNpc = "00000000-0000-4000-8000-000000000050";
  const rotaSanitarioSegundoNpc = crypto.randomUUID();
  const destinoSanitarioAlemDaPagina = "00000000-0000-4000-8000-000000000200";
  const rotaSanitarioAlemDaPagina = crypto.randomUUID();
  exec("update world_places set arquivado=1 where id=?", localSanitarioId);
  exec("insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)",
    destinoSanitarioSegundoNpc, cid, "Sanitário alcançável só pelo segundo NPC", "poi", "livre", JSON.stringify({ sanitario: true }), 0, agora, agora);
  exec("insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,0,?,?)",
    rotaSanitarioSegundoNpc, cid, placeB, destinoSanitarioSegundoNpc, "rua", "bidirecional", "livre", "publica", agora, agora);
  for (let i = 0; i < idsSemRotaSanitaria.length; i++) {
    exec("insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)",
      idsSemRotaSanitaria[i], cid, `Sanitário sem rota ${i + 1}`, "poi", "livre", JSON.stringify({ sanitario: true }), 0, agora, agora);
  }
  exec("insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)",
    destinoSanitarioAlemDaPagina, cid, "Sanitário alcançável após o cursor", "poi", "livre", JSON.stringify({ sanitario: true }), 0, agora, agora);
  exec("insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,0,?,?)",
    rotaSanitarioAlemDaPagina, cid, placeA, destinoSanitarioAlemDaPagina, "rua", "bidirecional", "livre", "publica", agora, agora);
  // IDs ordenados garantem que o NPC A seja examinado primeiro e esgote o
  // teto; o NPC B tem um serviço alcançável antes dos 65 serviços de A.
  const npcSanitarioApos50 = novoChar("NPC sanitário além do orçamento", {
    id: "00000000-0000-4000-8000-000000000010",
    place: placeA,
    dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 95 }),
  });
  const npcSanitarioSegundo = novoChar("NPC sanitário que não pode sofrer starvation", {
    id: "00000000-0000-4000-8000-000000000020",
    place: placeB,
    dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 95 }),
  });
  const outrosNpcs = qa("select id from characters where campaign_id=? and is_npc=1 and id not in (?,?)",
    cid, npcSanitarioApos50, npcSanitarioSegundo).map((row) => row.id);
  for (const id of outrosNpcs) exec("update characters set is_npc=0 where id=?", id);
  const settingsBuscaRaw = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsBusca = typeof settingsBuscaRaw === "string" ? JSON.parse(settingsBuscaRaw) : (settingsBuscaRaw ?? {});
  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsBusca, npcSimBudget: 256,
    npcSimulacao: { ...(settingsBusca.npcSimulacao ?? {}), cursorCharacterId: null },
  }), cid);

  const cursorRowIdEsperado = q1(
    "select rowid as rowId from world_places where campaign_id=? order by rowid limit 1 offset 63", cid,
  )?.rowId;
  const planoBuscaSanitaria = qa(
    "EXPLAIN QUERY PLAN SELECT rowid,id,campaign_id,nome,tipo,place_type_id,acesso,arquivado,data FROM world_places WHERE campaign_id=? AND rowid>? ORDER BY rowid LIMIT ?",
    cid, 0, 64,
  ).map((x) => x.detail ?? "").join(" | ");
  t("J-10b0 keyset sanitário usa índice de campanha com range rowid e sem scan/sort",
    planoBuscaSanitaria.includes("world_places_campaign_idx")
      && /SEARCH world_places/i.test(planoBuscaSanitaria)
      && /rowid>\?/.test(planoBuscaSanitaria)
      && !/SCAN world_places|USE TEMP B-TREE/i.test(planoBuscaSanitaria),
    planoBuscaSanitaria);

  r = await avanca("nv5-sanitario-orcamento-parte-1", 1);
  const dadosBuscaParcial = lerDados(npcSanitarioApos50);
  t("J-10b1 busca sanitária examina no máximo 64 linhas e persiste o rowid exato",
    r.status === 200
      && dadosBuscaParcial.__viagem?.status !== "em_transito"
      && dadosBuscaParcial.__simulacao?.cursorBuscaSanitaria?.origemPlaceId === placeA
      && Number.isSafeInteger(dadosBuscaParcial.__simulacao?.cursorBuscaSanitaria?.ultimoRowId)
      && dadosBuscaParcial.__simulacao?.cursorBuscaSanitaria?.ultimoRowId === cursorRowIdEsperado,
    JSON.stringify({ status: r.status, viagem: dadosBuscaParcial.__viagem,
      cursor: dadosBuscaParcial.__simulacao?.cursorBuscaSanitaria,
      cursorRowIdEsperado, planoBuscaSanitaria }));

  r = await avanca("nv5-sanitario-orcamento-parte-2", 1);
  const dadosSanitarioApos50 = lerDados(npcSanitarioApos50);
  const dadosSanitarioSegundo = lerDados(npcSanitarioSegundo);
  t("J-10b2a próximo NPC recebe o orçamento e registra viagem pendente para o próprio serviço",
    r.status === 200
      && dadosSanitarioSegundo.__viagem?.status === "pendente"
      && dadosSanitarioSegundo.__viagem?.finalidade === "sanitario"
      && dadosSanitarioSegundo.__viagem?.destinoPlaceId === destinoSanitarioSegundoNpc,
    JSON.stringify({ status: r.status, viagemSegundo: dadosSanitarioSegundo.__viagem }));
  t("J-10b2b primeiro NPC retoma seu rowid e encontra serviço além da primeira página sem ETA",
    dadosSanitarioApos50.__viagem?.status === "pendente"
      && dadosSanitarioApos50.__viagem?.finalidade === "sanitario"
      && dadosSanitarioApos50.__viagem?.destinoPlaceId === destinoSanitarioAlemDaPagina
      && dadosSanitarioApos50.__simulacao?.cursorBuscaSanitaria == null,
    JSON.stringify({ viagem: dadosSanitarioApos50.__viagem,
      cursor: dadosSanitarioApos50.__simulacao?.cursorBuscaSanitaria }));
  for (const id of outrosNpcs) exec("update characters set is_npc=1 where id=?", id);
  // Os dois NPCs sintéticos concluíram a regressão. Não os deixe na fila
  // como viagens pendentes depois de remover os destinos/arestas da fixture.
  for (const id of [npcSanitarioApos50, npcSanitarioSegundo]) {
    const { __viagem: _viagemTeste, __simulacao: _simulacaoTeste, ...dadosLimpos } = lerDados(id);
    exec("update characters set is_npc=0,status='pendente',data=? where id=?",
      JSON.stringify(dadosLimpos), id);
  }
  exec("delete from world_routes where id in (?,?)", rotaSanitarioAlemDaPagina, rotaSanitarioSegundoNpc);
  exec(`delete from world_places where id in (${idsSemRotaSanitaria.map(() => "?").join(",")}, ?, ?)`,
    ...idsSemRotaSanitaria, destinoSanitarioAlemDaPagina, destinoSanitarioSegundoNpc);
  exec("update world_places set arquivado=0 where id=?", localSanitarioId);

  sec("J-10c — campanha sem serviço sanitário: budget continua contando leitura");
  const sanitariosAtivosAntes = qa(
    `select wp.id from world_places wp
     left join place_types pt on pt.id=wp.place_type_id
     where wp.campaign_id=? and wp.arquivado=0 and wp.acesso='livre'
       and (pt.categoria='saneamento' or pt.slug='esgoto'
         or json_extract(wp.data,'$.sanitario')=1)`,
    cid,
  ).map((x) => x.id);
  for (const id of sanitariosAtivosAntes) {
    exec("update world_places set arquivado=1 where id=?", id);
  }
  const lugaresSemServico = Array.from({ length: 130 }, (_, i) => crypto.randomUUID());
  for (let i = 0; i < lugaresSemServico.length; i++) {
    exec("insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)",
      lugaresSemServico[i], cid, `Lugar sem serviço sanitário ${i + 1}`, "poi", "livre", "{}", 0, agora, agora);
  }
  const semServicoCount = q1(
    `select count(*) n from world_places wp
     left join place_types pt on pt.id=wp.place_type_id
     where wp.campaign_id=? and wp.arquivado=0 and wp.acesso='livre'
       and (pt.categoria='saneamento' or pt.slug='esgoto'
         or json_extract(wp.data,'$.sanitario')=1)`,
    cid,
  )?.n ?? -1;
  const npcSemServicoA = novoChar("NPC sem serviço sanitário A", {
    id: "00000000-0000-4000-8000-000000000030",
    place: placeA,
    dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 95 }),
  });
  const npcSemServicoB = novoChar("NPC sem serviço sanitário B", {
    id: "00000000-0000-4000-8000-000000000040",
    place: placeB,
    dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 95 }),
  });
  const outrosNpcsSemServico = qa(
    "select id from characters where campaign_id=? and is_npc=1 and id not in (?,?)",
    cid, npcSemServicoA, npcSemServicoB,
  ).map((x) => x.id);
  for (const id of outrosNpcsSemServico) exec("update characters set is_npc=0 where id=?", id);
  const settingsSemServicoRaw = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsSemServico = typeof settingsSemServicoRaw === "string"
    ? JSON.parse(settingsSemServicoRaw) : (settingsSemServicoRaw ?? {});
  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsSemServico,
    npcSimBudget: 256,
    npcSimulacao: { ...(settingsSemServico.npcSimulacao ?? {}), cursorCharacterId: null },
  }), cid);

  const ultimoRowIdSemServicoEsperado = q1(
    "select rowid as rowId from world_places where campaign_id=? order by rowid limit 1 offset 63", cid,
  )?.rowId;
  const planoSemServico = qa(
    "EXPLAIN QUERY PLAN SELECT rowid,id,campaign_id,nome,tipo,place_type_id,acesso,arquivado,data FROM world_places WHERE campaign_id=? AND rowid>? ORDER BY rowid LIMIT ?",
    cid, 0, 64,
  ).map((x) => x.detail ?? "").join(" | ");

  r = await avanca("nv5-sem-servico-budget-1", 1);
  const semServicoADados = lerDados(npcSemServicoA);
  t("J-10c1 sem sanitários elegíveis: examina 64 linhas, avança cursor e não inventa destino",
    semServicoCount === 0
      && r.status === 200
      && semServicoADados.__viagem?.status !== "em_transito"
      && semServicoADados.__simulacao?.cursorBuscaSanitaria?.origemPlaceId === placeA
      && semServicoADados.__simulacao?.cursorBuscaSanitaria?.ultimoRowId === ultimoRowIdSemServicoEsperado,
    JSON.stringify({ status: r.status, semServicoCount,
      cursor: semServicoADados.__simulacao?.cursorBuscaSanitaria,
      ultimoRowIdSemServicoEsperado, viagem: semServicoADados.__viagem }));

  r = await avanca("nv5-sem-servico-budget-2", 1);
  const semServicoBDados = lerDados(npcSemServicoB);
  t("J-10c2 próximo NPC recebe seu budget mesmo sem nenhum serviço na campanha",
    r.status === 200
      && semServicoBDados.__viagem?.status !== "em_transito"
      && semServicoBDados.__simulacao?.cursorBuscaSanitaria?.origemPlaceId === placeB
      && semServicoBDados.__simulacao?.cursorBuscaSanitaria?.ultimoRowId === ultimoRowIdSemServicoEsperado,
    JSON.stringify({ status: r.status, cursor: semServicoBDados.__simulacao?.cursorBuscaSanitaria,
      ultimoRowIdSemServicoEsperado }));
  t("J-10c3 consulta sem serviço usa índice e não ordena a campanha inteira",
    planoSemServico.includes("world_places_campaign_idx")
      && !planoSemServico.includes("USE TEMP B-TREE"),
    planoSemServico);

  for (const id of outrosNpcsSemServico) exec("update characters set is_npc=1 where id=?", id);
  for (const id of [npcSemServicoA, npcSemServicoB]) {
    const { __simulacao: _sim, __viagem: _viagem, ...dadosLimpos } = lerDados(id);
    exec("update characters set is_npc=0,status='pendente',data=? where id=?",
      JSON.stringify(dadosLimpos), id);
  }
  for (const id of lugaresSemServico) exec("delete from world_places where id=?", id);
  for (const id of sanitariosAtivosAntes) exec("update world_places set arquivado=0 where id=?", id);

  // Falha no evento de atividade deve reverter a ação e o consumo do NPC.
  const npcFalhaAuditoria = novoChar("NPC Falha Auditoria N-VIVO-2", {
    place: placeA, dataExtra: dadosHumano({ fome: 85, hidratacao: 0, sanitario: 0 }),
  });
  const itemFalhaAuditoria = crypto.randomUUID();
  itemComida(itemFalhaAuditoria, npcFalhaAuditoria, "comida", "Pão");
  const { necessidades_mundo_ultimo: ancoraAntesFalha, ...dadosAntesFalha } = lerDados(npcFalhaAuditoria);
  const lerQtdItemFalha = () => q1("select quantity from inventory_entries where id=?", itemFalhaAuditoria)?.quantity ?? 0;
  exec(`CREATE TRIGGER falha_auditoria_npc_atividade
    BEFORE INSERT ON audit_logs
    WHEN NEW.action=\u0027npc.atividade\u0027
      AND json_extract(NEW.detail,\u0027$.npcId\u0027)=\u0027${npcFalhaAuditoria}\u0027
    BEGIN SELECT RAISE(ABORT, 'falha controlada da auditoria'); END`);
  r = await avanca("nv2-auditoria-falha", 1);
  // A materialização do NPC acontece dentro do SAVEPOINT individual.
  // Falha na auditoria deve restaurar também medidores e âncora.
  const { necessidades_mundo_ultimo: ancoraAposFalha, ...dadosFalha } = lerDados(npcFalhaAuditoria);
  const qtdAposFalha = lerQtdItemFalha();
  const eventosFalha = q1("select count(*) n from audit_logs where campaign_id=? and action=\u0027npc.atividade\u0027 and json_extract(detail,\u0027$.npcId\u0027)=?", cid, npcFalhaAuditoria)?.n ?? 0;
  t("J-14 falha de auditoria reverte atividade, consumo, medidores e âncora do NPC",
    r.status === 200 && r.json?.npcSim?.erros === 1
      && ancoraAposFalha === ancoraAntesFalha
      && isDeepStrictEqual(dadosFalha, dadosAntesFalha)
      && qtdAposFalha === 1 && eventosFalha === 0,
    JSON.stringify({ status: r.status, erros: r.json?.npcSim?.erros, ancoraAntesFalha, ancoraAposFalha, antes: dadosAntesFalha, depois: dadosFalha, qtdAposFalha, eventos: eventosFalha }));
  exec("DROP TRIGGER falha_auditoria_npc_atividade");
  const settingsRetryRaw = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsRetry = typeof settingsRetryRaw === "string" ? JSON.parse(settingsRetryRaw) : (settingsRetryRaw ?? {});
  settingsRetry.npcSimulacao = { ...(settingsRetry.npcSimulacao ?? {}), cursorCharacterId: null };
  exec("update campaigns set settings=? where id=?", JSON.stringify(settingsRetry), cid);
  r = await avanca("nv2-auditoria-retry", 1);
  const dadosRetry = lerDados(npcFalhaAuditoria);
  const eventosRetry = q1("select count(*) n from audit_logs where campaign_id=? and action=\u0027npc.atividade\u0027 and json_extract(detail,\u0027$.npcId\u0027)=?", cid, npcFalhaAuditoria)?.n ?? 0;
  t("J-15 após corrigir a auditoria o NPC é reprocessado atomicamente",
    r.status === 200 && dadosRetry.__simulacao?.acao === "comer" && eventosRetry === 1
      && dadosRetry.necessidades?.fome === 55 && lerQtdItemFalha() === 0,
    JSON.stringify({ status: r.status, sim: dadosRetry.__simulacao, needs: dadosRetry.necessidades, qtd: lerQtdItemFalha(), eventos: eventosRetry }));

  // Arquivar remove NPCs da fila N-VIVO. Antes da transição de status,
  // o endpoint precisa materializar o decaimento pendente em tempo de mundo.
  const mundoAntesArquivarRaw = q1(
    "select acumulado_ms,segmento_inicio_ms,vivo from campaign_relogio_mundo where campaign_id=?", cid,
  );
  const mundoAntesArquivar = (mundoAntesArquivarRaw?.acumulado_ms ?? 0)
    + (mundoAntesArquivarRaw?.vivo && mundoAntesArquivarRaw?.segmento_inicio_ms != null
      ? Math.max(0, Date.now() - mundoAntesArquivarRaw.segmento_inicio_ms) : 0);
  config.necessidades.taxaPorHoraMundo = { fome: 5, hidratacao: 0, sanitario: 0 };
  exec("update rule_sets set config=?,updated_at=? where id=?", JSON.stringify(config), Date.now(), ruleset.id);
  const settingsAntesArquivarRaw = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsAntesArquivar = typeof settingsAntesArquivarRaw === "string"
    ? JSON.parse(settingsAntesArquivarRaw) : (settingsAntesArquivarRaw ?? {});
  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsAntesArquivar,
    npcSimBudget: 1,
    npcSimulacao: { ...(settingsAntesArquivar.npcSimulacao ?? {}), cursorCharacterId: "00000000-0000-4000-8000-000000000001" },
  }), cid);
  const npcBloqueadorArquivo = novoChar("NPC bloqueador da fatia de arquivamento", {
    id: "00000000-0000-4000-8000-000000000002",
    place: placeA,
    dataExtra: { ...dadosHumano({ fome: 0, hidratacao: 0, sanitario: 0 }), necessidades_mundo_ultimo: mundoAntesArquivar },
  });
  const npcArquivarPendente = novoChar("NPC arquivado antes da próxima fatia", {
    id: "00000000-0000-4000-8000-000000000003",
    place: placeA,
    dataExtra: {
      ...dadosHumano({ fome: 90, hidratacao: 0, sanitario: 0 }),
      necessidades_mundo_ultimo: mundoAntesArquivar,
      necessidades_colapso: false,
    },
  });
  r = await avanca("nv2-arquivamento-pendente", 1);
  const dadosAntesArquivarNpc = lerDados(npcArquivarPendente);
  const simBloqueadorArquivo = lerSimulacao(npcBloqueadorArquivo);
  t("J-16 NPC pendente não recebe a fatia quando o budget 1 é gasto pelo anterior",
    r.status === 200 && (r.json?.npcSim?.processados ?? 0) === 1
      && simBloqueadorArquivo?.mundoMs === r.json?.mundoDepois
      && !dadosAntesArquivarNpc.__simulacao
      && dadosAntesArquivarNpc.necessidades?.fome === 90,
    JSON.stringify({ status: r.status, npcSim: r.json?.npcSim, blocker: simBloqueadorArquivo, target: dadosAntesArquivarNpc }));
  const arquivamentoNpcPendente = await req(BASE, "POST", `/characters/${npcArquivarPendente}/arquivar`, { cookie: M });
  const dadosDepoisArquivarNpc = lerDados(npcArquivarPendente);
  const eventosColapsoArquivar = q1(
    "select count(*) n from civil_registry_events where campaign_id=? and character_id=? and acao='personagem.colapso'",
    cid, npcArquivarPendente,
  )?.n ?? 0;
  t("J-17 arquivamento materializa o cruzamento de colapso antes de tirar NPC da fila",
    arquivamentoNpcPendente.status === 200
      && q1("select status from characters where id=?", npcArquivarPendente)?.status === "arquivado"
      && dadosDepoisArquivarNpc.necessidades?.fome === 95
      && dadosDepoisArquivarNpc.necessidades_colapso === true
      && eventosColapsoArquivar === 1,
    JSON.stringify({ status: arquivamentoNpcPendente.status, needs: dadosDepoisArquivarNpc.necessidades, colapso: dadosDepoisArquivarNpc.necessidades_colapso, eventosColapsoArquivar }));
  // Exclusão física também precisa fechar a janela de necessidades antes
  // de remover a âncora do NPC. O evento civil é histórico e sobrevive à ficha.
  const npcExcluirPendente = novoChar("NPC excluído antes da próxima fatia", {
    place: placeA,
    dataExtra: {
      ...dadosHumano({ fome: 90, hidratacao: 0, sanitario: 0 }),
      necessidades_mundo_ultimo: mundoAntesArquivar,
      necessidades_colapso: false,
    },
  });
  const exclusaoNpcPendente = await req(BASE, "DELETE", `/characters/${npcExcluirPendente}`, { cookie: M });
  const eventosColapsoExclusao = q1(
    "select count(*) n from civil_registry_events where campaign_id=? and character_id=? and acao='personagem.colapso'",
    cid, npcExcluirPendente,
  )?.n ?? 0;
  const fichaExcluida = q1("select id from characters where id=?", npcExcluirPendente);
  t("J-18 exclusão física materializa colapso e preserva evento civil",
    exclusaoNpcPendente.status === 200 && !fichaExcluida && eventosColapsoExclusao === 1,
    JSON.stringify({ status: exclusaoNpcPendente.status, fichaExcluida: !!fichaExcluida, eventosColapsoExclusao }));

  const npcHpInicial = novoChar("NPC HP legado", { place: placeA, dataExtra: {
    ...dadosHumano({ fome: 90, hidratacao: 0, sanitario: 0 }), necessidades_mundo_ultimo: mundoAntesArquivar,
  } });
  exec("update rule_sets set config=?,updated_at=? where id=?",
    JSON.stringify({ ...config, hp: { habilitado: true, base: 0, porNivel: 0 } }), Date.now(), ruleset.id);
  const inicializacao = await req(BASE, "PATCH", `/characters/${npcHpInicial}`, { cookie: M, body: { data: { for: 4 } } });
  const aposInit = lerDados(npcHpInicial);
  t("J-19 morte na inicialização do HP materializa o colapso pendente",
    inicializacao.status === 200 && aposInit.__morte?.length === 1 && aposInit.necessidades_colapso === true
      && q1("select count(*) n from civil_registry_events where character_id=? and acao='personagem.colapso'", npcHpInicial)?.n === 1,
    JSON.stringify({ status: inicializacao.status, erro: inicializacao.json?.erro, morte: aposInit.__morte, colapso: aposInit.necessidades_colapso }));
  config.necessidades.taxaPorHoraMundo = { fome: 0, hidratacao: 0, sanitario: 0 };
  exec("update rule_sets set config=?,updated_at=? where id=?", JSON.stringify(config), Date.now(), ruleset.id);
  exec("update campaigns set settings=? where id=?", JSON.stringify(settingsAntesArquivar), cid);
  sec("K — histórico da sessão preserva a privacidade da simulação");
  const itemJogador = crypto.randomUUID();
  exec("update characters set data=? where id=?", JSON.stringify(dadosHumano({ fome: 85, hidratacao: 0, sanitario: 0 })), jogador);
  itemComida(itemJogador, jogador, "comida", "Pão");
  const cookieJogador = cenario.jogadores.j1.cookie;
  const consumoJogador = await req(BASE, "POST", `/characters/${jogador}/necessidades/satisfazer`, {
    cookie: cookieJogador,
    body: { tipo: "comer", itemId: itemJogador, requestId: "nv2-consumo-jogador" },
  });
  const historicoMestre = await R("GET", `/sessoes/${sessaoId}/historico`, { cookie: M });
  const historicoJogador = await R("GET", `/sessoes/${sessaoId}/historico`, { cookie: cookieJogador });
  const consumos = (r) => r.json?.alteracoes?.filter((a) => a.action === "necessidade.satisfazer") ?? [];
  t("K-1 Mestre recebe a auditoria do consumo autônomo",
    historicoMestre.status === 200 && consumos(historicoMestre).some((a) => a.detalhe?.characterId === npcBeber));
  const consumosVisiveisJogador = consumos(historicoJogador);
  t("K-2 jogador recebe apenas os cinco consumos manuais, com autores corretos",
    consumoJogador.status === 200 && historicoJogador.status === 200
      && consumosVisiveisJogador.length === 5
      && consumosVisiveisJogador.some((a) => a.autor?.id === cenario.jogadores.j1.id)
      && consumosVisiveisJogador.some((a) => a.autor?.id === cenario.adminId)
      && consumosVisiveisJogador.every((a) => [cenario.jogadores.j1.id, cenario.adminId].includes(a.autor?.id))
      && !historicoJogador.json.alteracoes.some((a) => a.action === "npc.atividade"));
  // Simula o caso em que o NPC sai do roster ou é removido: a marca de
  // origem precisa manter o evento privado sem depender da tabela characters.
  exec("update characters set is_npc=0 where id=?", npcBeber);
  const historicoAposRemoverNpc = await R("GET", `/sessoes/${sessaoId}/historico`, { cookie: cookieJogador });
  const consumosAposRemoverNpc = consumos(historicoAposRemoverNpc);
  t("K-3 consumo autônomo continua oculto após NPC sair do roster",
    historicoAposRemoverNpc.status === 200
      && consumosAposRemoverNpc.length === 5
      && consumosAposRemoverNpc.some((a) => a.autor?.id === cenario.jogadores.j1.id)
      && consumosAposRemoverNpc.some((a) => a.autor?.id === cenario.adminId)
      && consumosAposRemoverNpc.every((a) => [cenario.jogadores.j1.id, cenario.adminId].includes(a.autor?.id)));

  // A ficha 'atuante' pública não inclui telemetria fisiológica/temporal
  // de NEC-F1; a visão administrativa do Mestre preserva todos os valores.
  const dadosNpcPublico = {
    ...lerDados(npcComer),
    nivel_detalhe: "atuante",
    __npcVisivel: { visivel: true },
    necessidades: { fome: 81.5, hidratacao: 76, sanitario: 12 },
    necessidades_colapso: true,
    necessidades_mundo_ultimo: 123456789,
    taxa_necessidades_lobisomem: 1.5,
  };
  exec("update characters set data=? where id=?", JSON.stringify(dadosNpcPublico), npcComer);
  const detalheNpcJogador = await R("GET", `/npc/${npcComer}`, { cookie: cookieJogador });
  const detalheNpcMestre = await R("GET", `/npc/${npcComer}`, { cookie: M });
  t("K-4 jogador não recebe medidores, âncora ou taxa NEC-F1 de NPC atuante",
    detalheNpcJogador.status === 200
      && !("necessidades" in (detalheNpcJogador.json?.data ?? {}))
      && !("necessidades_colapso" in (detalheNpcJogador.json?.data ?? {}))
      && !("necessidades_mundo_ultimo" in (detalheNpcJogador.json?.data ?? {}))
      && !("taxa_necessidades_lobisomem" in (detalheNpcJogador.json?.data ?? {})),
    JSON.stringify(detalheNpcJogador.json?.data));
  t("K-5 Mestre continua vendo telemetria NEC-F1 integral",
    detalheNpcMestre.status === 200
      && detalheNpcMestre.json?.data?.necessidades?.hidratacao === 76
      && detalheNpcMestre.json?.data?.necessidades_colapso === true
      && detalheNpcMestre.json?.data?.necessidades_mundo_ultimo === 123456789
      && detalheNpcMestre.json?.data?.taxa_necessidades_lobisomem === 1.5,
    JSON.stringify(detalheNpcMestre.json?.data));

  sec("L — revalidar bloqueio NAV antes de vencer a aresta");
  const destinoBloqueio = crypto.randomUUID();
  const rotaBloqueio = crypto.randomUUID();
  exec("insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)",
    destinoBloqueio, cid, "Sanitário da rota bloqueada", "poi", "livre", JSON.stringify({ sanitario: true }), 0, agora, agora);
  exec("insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,0,?,?)",
    rotaBloqueio, cid, placeA, destinoBloqueio, "rua", "bidirecional", "livre", "publica", agora, agora);
  // Elimina serviços alternativos deste cenário para a nova viagem ter
  // somente o snapshot acima como caminho elegível.
  exec("update world_places set arquivado=1 where id=?", localSanitarioId);
  exec("update world_routes set arquivado=1 where id=?", rotaSanitario);
  const npcRotaBloqueada = novoChar("NPC rota bloqueada antes do passo", {
    place: placeA,
    dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 95 }),
  });
  const settingsRotaRaw = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsRota = typeof settingsRotaRaw === "string" ? JSON.parse(settingsRotaRaw) : (settingsRotaRaw ?? {});
  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsRota, npcSimBudget: 256,
    npcSimulacao: { ...(settingsRota.npcSimulacao ?? {}), cursorCharacterId: null },
  }), cid);
  r = await avanca("nv5-rota-bloqueada-inicio");
  const viagemAntesBloqueio = lerDados(npcRotaBloqueada).__viagem;
  t("L-1 NPC mantém deslocamento NAV pendente sem ETA e sem teleporte",
    r.status === 200 && viagemAntesBloqueio?.status === "pendente"
      && viagemAntesBloqueio?.destinoPlaceId === destinoBloqueio
      && q1("select current_place_id p from characters where id=?", npcRotaBloqueada)?.p === placeA,
    JSON.stringify({ status: r.status, viagem: viagemAntesBloqueio }));
  const relogioBloqueio = q1("select acumulado_ms,segmento_inicio_ms,vivo from campaign_relogio_mundo where campaign_id=?", cid);
  const mundoBloqueio = (relogioBloqueio?.acumulado_ms ?? 0)
    + (relogioBloqueio?.vivo && relogioBloqueio?.segmento_inicio_ms != null
      ? Math.max(0, Date.now() - relogioBloqueio.segmento_inicio_ms) : 0);
  exec("update characters set data=? where id=?", JSON.stringify({
    ...lerDados(npcRotaBloqueada),
    __viagem: { ...viagemAntesBloqueio, inicioMundoMs: mundoBloqueio + 2 * 60 * 60 * 1000 },
  }), npcRotaBloqueada);
  exec("update world_routes set arquivado=1 where id=?", rotaBloqueio);
  r = await avanca("nv5-rota-bloqueada-sem-avanco");
  const viagemDepoisBloqueio = lerDados(npcRotaBloqueada).__viagem;
  t("L-2 bloqueio é cancelado no mesmo tick, antes de vencer a aresta",
    r.status === 200 && viagemDepoisBloqueio?.status === "cancelada"
      && viagemDepoisBloqueio?.motivo === "caminho_invalidado"
      && q1("select current_place_id p from characters where id=?", npcRotaBloqueada)?.p === placeA
      && lerDados(npcRotaBloqueada).necessidades?.sanitario > 0,
    JSON.stringify({ status: r.status, viagem: viagemDepoisBloqueio, local: q1("select current_place_id p from characters where id=?", npcRotaBloqueada)?.p, necessidades: lerDados(npcRotaBloqueada).necessidades }));

  sec("M — revalidar acesso ao serviço sanitário durante a viagem");
  const destinoAcessoRestrito = crypto.randomUUID();
  const rotaAcessoRestrito = crypto.randomUUID();
  exec("insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)",
    destinoAcessoRestrito, cid, "Sanitário que ficará restrito", "poi", "livre", JSON.stringify({ sanitario: true }), 0, agora, agora);
  exec("insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,0,?,?)",
    rotaAcessoRestrito, cid, placeA, destinoAcessoRestrito, "rua", "bidirecional", "livre", "publica", agora, agora);
  const npcServicoRestrito = novoChar("NPC serviço sanitário que ficou restrito", {
    place: placeA,
    dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 95 }),
  });
  const settingsAcessoRaw = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsAcesso = typeof settingsAcessoRaw === "string" ? JSON.parse(settingsAcessoRaw) : (settingsAcessoRaw ?? {});
  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsAcesso,
    npcSimBudget: 256,
    npcSimulacao: { ...(settingsAcesso.npcSimulacao ?? {}), cursorCharacterId: null },
  }), cid);

  r = await avanca("nv5-servico-acesso-inicio");
  const viagemAcessoInicial = lerDados(npcServicoRestrito).__viagem;
  t("M-1 NPC registra viagem pendente enquanto o serviço está livre",
    r.status === 200 && viagemAcessoInicial?.status === "pendente"
      && viagemAcessoInicial?.finalidade === "sanitario"
      && viagemAcessoInicial?.destinoPlaceId === destinoAcessoRestrito
      && q1("select current_place_id p from characters where id=?", npcServicoRestrito)?.p === placeA,
    JSON.stringify({ status: r.status, viagem: viagemAcessoInicial }));

  exec("update world_places set acesso='restrito' where id=?", destinoAcessoRestrito);
  r = await avanca("nv5-servico-acesso-restrito");
  const viagemAcessoFinal = lerDados(npcServicoRestrito).__viagem;
  t("M-2 acesso restrito cancela a viagem antes da chegada e sem satisfazer a necessidade",
    r.status === 200
      && viagemAcessoFinal?.status === "cancelada"
      && viagemAcessoFinal?.motivo === "servico_indisponivel"
      && q1("select current_place_id p from characters where id=?", npcServicoRestrito)?.p === placeA
      && lerDados(npcServicoRestrito).necessidades?.sanitario > 0,
    JSON.stringify({ status: r.status, viagem: viagemAcessoFinal,
      local: q1("select current_place_id p from characters where id=?", npcServicoRestrito)?.p,
      necessidades: lerDados(npcServicoRestrito).necessidades }));

  sec("N — impedir uso local de serviço sanitário com acesso restrito");
  const localSanitarioRestrito = crypto.randomUUID();
  exec("insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)",
    localSanitarioRestrito, cid, "Sanitário local restrito", "poi", "restrito", JSON.stringify({ sanitario: true }), 0, agora, agora);
  const npcDentroServicoRestrito = novoChar("NPC dentro de serviço que ficou restrito", {
    place: localSanitarioRestrito,
    dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 95 }),
  });
  const settingsLocalRaw = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsLocal = typeof settingsLocalRaw === "string" ? JSON.parse(settingsLocalRaw) : (settingsLocalRaw ?? {});
  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsLocal,
    npcSimBudget: 256,
    npcSimulacao: { ...(settingsLocal.npcSimulacao ?? {}), cursorCharacterId: null },
  }), cid);
  r = await avanca("nv5-servico-local-restrito");
  const estadoLocalRestrito = lerDados(npcDentroServicoRestrito);
  t("N-1 NPC no serviço restrito não satisfaz necessidade sanitária no local",
    r.status === 200
      && estadoLocalRestrito.__simulacao?.acao !== "sanitario"
      && estadoLocalRestrito.necessidades?.sanitario > 0
      && q1("select current_place_id p from characters where id=?", npcDentroServicoRestrito)?.p === localSanitarioRestrito,
    JSON.stringify({ status: r.status, sim: estadoLocalRestrito.__simulacao,
      viagem: estadoLocalRestrito.__viagem, necessidades: estadoLocalRestrito.necessidades }));

  sec("O — viagem sanitária congela com campanha pausada e retoma pelo relógio");
  const destinoViagemPausada = crypto.randomUUID();
  const rotaViagemPausada = crypto.randomUUID();
  exec("insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)",
    destinoViagemPausada, cid, "Sanitário para teste de pausa", "poi", "livre", JSON.stringify({ sanitario: true }), 0, agora, agora);
  exec("insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,0,?,?)",
    rotaViagemPausada, cid, placeA, destinoViagemPausada, "rua", "bidirecional", "livre", "publica", agora, agora);
  const npcViagemPausada = novoChar("NPC viagem pausada", {
    place: placeA,
    dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 95 }),
  });
  const settingsPausaRaw = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsPausa = typeof settingsPausaRaw === "string" ? JSON.parse(settingsPausaRaw) : (settingsPausaRaw ?? {});
  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsPausa,
    npcSimBudget: 256,
    npcSimulacao: { ...(settingsPausa.npcSimulacao ?? {}), cursorCharacterId: null },
  }), cid);

  r = await avanca("nv5-viagem-pausa-inicio");
  const viagemAntesPausa = lerDados(npcViagemPausada).__viagem;
  t("O-1 NPC mantém deslocamento sanitário pendente antes da pausa",
    r.status === 200
      && viagemAntesPausa?.status === "pendente"
      && viagemAntesPausa?.finalidade === "sanitario"
      && viagemAntesPausa?.destinoPlaceId === destinoViagemPausada
      && q1("select current_place_id p from characters where id=?", npcViagemPausada)?.p === placeA,
    JSON.stringify({ status: r.status, viagem: viagemAntesPausa }));

  const pausarCampanha = await R("PATCH", "", { cookie: M, body: { status: "pausada" } });
  const viagemAntesTickPausado = lerDados(npcViagemPausada).__viagem;
  const localAntesTickPausado = q1("select current_place_id p from characters where id=?", npcViagemPausada)?.p;
  const tickDurantePausa = await avanca("nv5-viagem-pausa-tick");
  const viagemDurantePausa = lerDados(npcViagemPausada).__viagem;
  const localDurantePausa = q1("select current_place_id p from characters where id=?", npcViagemPausada)?.p;
  t("O-2 avanço pausado retorna 409 e não altera viagem nem posição",
    pausarCampanha.status === 200
      && tickDurantePausa.status === 409
      && isDeepStrictEqual(viagemDurantePausa, viagemAntesTickPausado)
      && localDurantePausa === localAntesTickPausado,
    JSON.stringify({ pauseStatus: pausarCampanha.status, tickStatus: tickDurantePausa.status,
      antes: viagemAntesTickPausado, depois: viagemDurantePausa,
      localAntes: localAntesTickPausado, localDepois: localDurantePausa }));

  const retomarCampanha = await R("PATCH", "", { cookie: M, body: { status: "andamento" } });
  r = await avanca("nv5-viagem-retomada-uma-hora", 1);
  const viagemAposRetomada = lerDados(npcViagemPausada).__viagem;
  const localAposRetomada = q1("select current_place_id p from characters where id=?", npcViagemPausada)?.p;
  t("O-3 após retomar, viagem segue pendente sem ETA e sem avançar posição",
    retomarCampanha.status === 200
      && r.status === 200
      && viagemAposRetomada?.status === "pendente"
      && viagemAposRetomada?.finalidade === "sanitario"
      && localAposRetomada === placeA
      && lerDados(npcViagemPausada).necessidades?.sanitario > 0,
    JSON.stringify({ resumeStatus: retomarCampanha.status, tickStatus: r.status,
      viagem: viagemAposRetomada, local: localAposRetomada,
      necessidades: lerDados(npcViagemPausada).necessidades }));

  sec("P — caminhada usa distância física e avança pelo relógio do mundo");
  exec("update world_routes set distancia_metros=? where id=?", 1000, rotaViagemPausada);
  const settingsCaminhadaRaw = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsCaminhada = typeof settingsCaminhadaRaw === "string"
    ? JSON.parse(settingsCaminhadaRaw) : (settingsCaminhadaRaw ?? {});
  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsCaminhada,
    npcSimBudget: 256,
    transporte: {
      ...(settingsCaminhada.transporte ?? {}),
      velocidade_caminhada_kmh: 5,
    },
    npcSimulacao: { ...(settingsCaminhada.npcSimulacao ?? {}), cursorCharacterId: null },
  }), cid);

  r = await avanca("nv5-caminhada-inicio");
  const viagemCaminhadaInicio = lerDados(npcViagemPausada).__viagem;
  const localCaminhadaInicio = q1("select current_place_id p from characters where id=?", npcViagemPausada)?.p;
  t("P-1 caminhada inicia com modalidade real, ETA de 12 minutos e sem teleporte",
    r.status === 200
      && viagemCaminhadaInicio?.status === "em_transito"
      && viagemCaminhadaInicio?.modoTransporte === "caminhada"
      && viagemCaminhadaInicio?.destinoPlaceId === destinoViagemPausada
      && viagemCaminhadaInicio?.duracaoPorArestaMs?.length === 1
      && viagemCaminhadaInicio?.duracaoPorArestaMs?.[0] === 12 * 60 * 1000
      && localCaminhadaInicio === placeA,
    JSON.stringify({ status: r.status, viagem: viagemCaminhadaInicio, local: localCaminhadaInicio }));

  r = await avanca("nv5-caminhada-chegada", 1);
  const viagemCaminhadaFim = lerDados(npcViagemPausada).__viagem;
  const localCaminhadaFim = q1("select current_place_id p from characters where id=?", npcViagemPausada)?.p;
  t("P-2 caminhada conclui só após ETA e chega no serviço sanitário",
    r.status === 200
      && viagemCaminhadaFim?.status === "concluida"
      && viagemCaminhadaFim?.modoTransporte === "caminhada"
      && localCaminhadaFim === destinoViagemPausada,
    JSON.stringify({ status: r.status, viagem: viagemCaminhadaFim, local: localCaminhadaFim }));


  sec("Q — corrida por app: motorista acompanha o passageiro e fica fora da rotina");
  const appCompany = await R("POST", "/companies", { cookie: M, body: {
    name: "Plataforma N-VIVO-5",
    data: { app_transporte: true, tarifa_app: {
      base_cents: 500, por_km_cents: 150, por_min_cents: 30,
      comissao_bp: 2000, velocidade_media_kmh: 0.5,
    } },
  } });
  const appCompanyId = appCompany.json?.id;
  const appAccountId = appCompanyId
    ? (await R("POST", `/companies/${appCompanyId}/contas`, { cookie: M,
        body: { type: "corrente", name: "Conta plataforma N-VIVO-5", balanceReais: 0 } })).json?.id
    : null;
  // Isola o motorista do scheduler durante os ticks de preparação e de
  // validação. Sem isso, a ordenação keyset pode executar a rotina do
  // motorista antes do passageiro e criar uma viagem concorrente no próprio
  // teste, tornando a seleção do app dependente da ordem aleatória dos UUIDs.
  const avancaPreservandoMotorista = async (cmd, passageiroId, motoristaId) => {
    const mundoAtual = (await R("GET", "/relogio", { cookie: M })).json?.mundoAgora;
    if (!Number.isSafeInteger(mundoAtual)) throw new Error("relogio_sem_mundo_agora");
    const dadosRaw = q1("select data from characters where id=?", motoristaId)?.data;
    const dados = typeof dadosRaw === "string" ? JSON.parse(dadosRaw) : (dadosRaw ?? {});
    exec("update characters set data=? where id=?", JSON.stringify({
      ...dados,
      __simulacao: { ...(dados.__simulacao ?? {}), mundoMs: mundoAtual + 60 * 60 * 1000 },
    }), motoristaId);
    return avancaFocandoNpc(cmd, passageiroId);
  };
  const criarContaNpc = (characterId, nome, saldo = 100000) => {
    const id = crypto.randomUUID();
    exec("insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)",
      id, cid, characterId, "especie", nome, saldo, "BRL", "{}", Date.now(), Date.now());
    return id;
  };
  const criarVeiculoNpc = (characterId, nome, extra = {}) => {
    const id = crypto.randomUUID();
    const dados = {
      velocidade_media_kmh: 30, fuel_level: 20, fuel_tank_litros: 40,
      consumo_por_km: 0.1, custo_por_km_cents: 0, ...extra,
    };
    exec("insert into vehicles (id,character_id,owner_type,owner_id,campaign_id,name,kind,ownership,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)",
      id, characterId, "personagem", characterId, cid, nome, "carro", "propriedade",
      JSON.stringify(dados), Date.now(), Date.now());
    return id;
  };
  const driverApp = novoChar("Motorista NPC — viagem acoplada", { place: placeA });
  criarContaNpc(driverApp, "Conta motorista N-VIVO-5", 0);
  const driverVehicle = criarVeiculoNpc(driverApp, "Carro do motorista N-VIVO-5");
  const vinculoDriver = appCompanyId
    ? await R("POST", `/companies/${appCompanyId}/employees`, {
        cookie: M, body: { characterId: driverApp, cargo: "motorista" },
      })
    : { status: 0 };
  const passengerApp = novoChar("Passageiro NPC — app", {
    place: placeA, dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 95 }),
  });
  criarContaNpc(passengerApp, "Conta passageiro app", 100000);
  const settingsAppRaw = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsApp = typeof settingsAppRaw === "string" ? JSON.parse(settingsAppRaw) : (settingsAppRaw ?? {});
  exec("update world_routes set distancia_metros=? where id=?", 1000, rotaViagemPausada);
  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsApp, npcSimBudget: 256, transporte: { ...(settingsApp.transporte ?? {}), velocidade_caminhada_kmh: 0.1 },
    npcSimulacao: { ...(settingsApp.npcSimulacao ?? {}), cursorCharacterId: null },
  }), cid);
  r = await avanca("nv5-app-planejar");
  const viagemAppPendente = lerDados(passengerApp).__viagem;
  r = await avanca("nv5-app-inicio");
  const viagemAppInicio = lerDados(passengerApp).__viagem;
  const corridaAppId = q1("select id from ride_requests where campaign_id=? and passageiro_character_id=? order by created_at desc limit 1", cid, passengerApp)?.id;
  const corridaApp = corridaAppId ? q1("select status,motorista_character_id,data from ride_requests where id=?", corridaAppId) : null;
  t("Q-1 app inicia com motorista/veículo reais e IDs persistidos na viagem",
    appCompany.status < 300 && !!appAccountId && vinculoDriver.status < 300
      && r.status === 200 && viagemAppInicio?.modoTransporte === "app_transporte"
      && viagemAppInicio?.driverId === driverApp && viagemAppInicio?.vehicleId === driverVehicle
      && corridaApp?.status === "em_andamento"
      && corridaApp?.motorista_character_id === driverApp
      && JSON.parse(corridaApp.data)?.veiculo_id === driverVehicle,
    JSON.stringify({ status: r.status, company: appCompany.status, employment: vinculoDriver.status,
      viagem: viagemAppInicio, corrida: corridaApp }));
  const simDriverAntes = lerDados(driverApp).__simulacao?.mundoMs ?? null;
  r = await avanca("nv5-app-meio", 1);
  const localPassageiroMeio = q1("select current_place_id p from characters where id=?", passengerApp)?.p;
  const localMotoristaMeio = q1("select current_place_id p from characters where id=?", driverApp)?.p;
  const simDriverDepois = lerDados(driverApp).__simulacao?.mundoMs ?? null;
  t("Q-2 motorista não executa rotina paralela e permanece acoplado no trajeto",
    r.status === 200 && localPassageiroMeio === placeA && localMotoristaMeio === localPassageiroMeio
      && simDriverDepois === simDriverAntes,
    JSON.stringify({ status: r.status, passageiro: localPassageiroMeio,
      motorista: localMotoristaMeio, simAntes: simDriverAntes, simDepois: simDriverDepois }));
  const saldoPassageiroAntesConclusao = q1("select balance_cents b from financial_accounts where character_id=?", passengerApp)?.b;
  r = await avanca("nv5-app-chegada", 1);
  const viagemAppFim = lerDados(passengerApp).__viagem;
  const localPassageiroFim = q1("select current_place_id p from characters where id=?", passengerApp)?.p;
  const localMotoristaFim = q1("select current_place_id p from characters where id=?", driverApp)?.p;
  const saldoPassageiroFim = q1("select balance_cents b from financial_accounts where character_id=?", passengerApp)?.b;
  const corridaAppFim = q1("select status from ride_requests where id=?", corridaAppId)?.status;
  t("Q-3 chegada conclui corrida, move motorista junto e cobra apenas na chegada",
    r.status === 200 && viagemAppFim?.status === "concluida"
      && localPassageiroFim === destinoViagemPausada && localMotoristaFim === localPassageiroFim
      && corridaAppFim === "concluida" && saldoPassageiroFim < saldoPassageiroAntesConclusao,
    JSON.stringify({ status: r.status, viagem: viagemAppFim, passageiro: localPassageiroFim,
      motorista: localMotoristaFim, corrida: corridaAppFim,
      saldoAntes: saldoPassageiroAntesConclusao, saldoDepois: saldoPassageiroFim }));

  sec("R — app revalida emprego do motorista e cancela sem cobrar");
  // Isola a elegibilidade para garantir que o app selecione exatamente o motorista
  // cuja relação será revogada; motoristas antigos da própria suíte não podem
  // mascarar a regressão escolhendo outra pessoa. Caminhada fica desabilitada
  // para tornar o app a única modalidade possível neste bloco de regressão.
  const settingsAppRegressaoRaw = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsAppRegressao = typeof settingsAppRegressaoRaw === "string"
    ? JSON.parse(settingsAppRegressaoRaw) : (settingsAppRegressaoRaw ?? {});
  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsAppRegressao,
    npcSimBudget: 256,
    transporte: { ...(settingsAppRegressao.transporte ?? {}), velocidade_caminhada_kmh: null },
    npcSimulacao: { ...(settingsAppRegressao.npcSimulacao ?? {}), cursorCharacterId: null },
  }), cid);
  if (appCompanyId) exec("update employments set status='desligado' where campaign_id=? and company_id=? and status='ativo'",
    cid, appCompanyId);
  const driverRevogado = novoChar("Motorista NPC — vínculo revogado", { place: placeA });
  criarContaNpc(driverRevogado, "Conta motorista revogado", 0);
  const vehicleRevogado = criarVeiculoNpc(driverRevogado, "Carro motorista revogado");
  const vinculoRevogado = appCompanyId
    ? await R("POST", `/companies/${appCompanyId}/employees`, {
        cookie: M, body: { characterId: driverRevogado, cargo: "motorista" },
      })
    : { status: 0 };
  const passengerRevogado = novoChar("Passageiro NPC — motorista revogado", {
    place: placeA, dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 95 }),
  });
  criarContaNpc(passengerRevogado, "Conta passageiro revogado", 100000);
  await avancaPreservandoMotorista("nv5-app-revogacao-planejar", passengerRevogado, driverRevogado);
  r = await avancaPreservandoMotorista("nv5-app-revogacao-inicio", passengerRevogado, driverRevogado);
  const viagemRevogacaoInicio = lerDados(passengerRevogado).__viagem;
  const corridaRevogacao = q1("select id, motorista_character_id, status from ride_requests where campaign_id=? and passageiro_character_id=? order by created_at desc limit 1",
    cid, passengerRevogado) ?? null;
  const corridaRevogacaoId = corridaRevogacao?.id ?? null;
  const motoristaEfetivoRevogacao = corridaRevogacao?.motorista_character_id ?? null;
  const empregoRevogacao = q1("select id, status from employments where campaign_id=? and character_id=? and company_id=? order by created_at desc limit 1",
    cid, driverRevogado, appCompanyId) ?? null;
  const saldoRevogacaoAntes = q1("select balance_cents b from financial_accounts where character_id=?", passengerRevogado)?.b;
  if (corridaRevogacaoId && empregoRevogacao?.id) exec("update employments set status='desligado' where id=?",
    empregoRevogacao.id);
  r = await avancaPreservandoMotorista("nv5-app-revogacao-durante", passengerRevogado, driverRevogado);
  const viagemRevogacaoFim = lerDados(passengerRevogado).__viagem;
  const localRevogacaoPassageiro = q1("select current_place_id p from characters where id=?", passengerRevogado)?.p;
  const localRevogacaoMotorista = q1("select current_place_id p from characters where id=?", driverRevogado)?.p;
  const statusRevogacao = corridaRevogacaoId
    ? q1("select status from ride_requests where id=?", corridaRevogacaoId)?.status : null;
  const saldoRevogacaoDepois = q1("select balance_cents b from financial_accounts where character_id=?", passengerRevogado)?.b;
  const empregoRevogacaoDepois = empregoRevogacao?.id
    ? q1("select status from employments where id=?", empregoRevogacao.id)?.status ?? null : null;
  const simulacaoRevogacaoDepois = q1("select data from characters where id=?", passengerRevogado)?.data;
  const mundoSimulacaoRevogacaoDepois = (() => {
    try { return JSON.parse(simulacaoRevogacaoDepois ?? "{}").__simulacao?.mundoMs ?? null; } catch { return null; }
  })();
  const mundoRespostaRevogacao = r.json?.mundoDepois ?? null;
  const corridaRevogacaoPersistida = corridaRevogacaoId
    ? q1("select id, motorista_character_id, status from ride_requests where id=?", corridaRevogacaoId) ?? null : null;
  t("R-1 emprego revogado invalida viagem, cancela corrida e não cobra/teleporta",
    vinculoRevogado.status < 300 && viagemRevogacaoInicio?.modoTransporte === "app_transporte"
      && viagemRevogacaoInicio?.driverId === driverRevogado
      && viagemRevogacaoInicio?.rideId === corridaRevogacaoId
      && corridaRevogacao?.status === "em_andamento"
      && motoristaEfetivoRevogacao === driverRevogado
      && r.status === 200 && viagemRevogacaoFim?.status === "cancelada"
      && viagemRevogacaoFim?.motivo === "recurso_transporte_indisponivel"
      && !viagemRevogacaoFim?.rideId
      && localRevogacaoPassageiro === placeA && localRevogacaoMotorista === placeA
      && statusRevogacao === "cancelada_pelo_motorista"
      && saldoRevogacaoDepois === saldoRevogacaoAntes,
    JSON.stringify({ status: r.status, viagem: viagemRevogacaoFim, passageiro: localRevogacaoPassageiro,
      motorista: localRevogacaoMotorista, motoristaEsperado: driverRevogado,
      motoristaEfetivo: motoristaEfetivoRevogacao, corrida: statusRevogacao,
      saldoAntes: saldoRevogacaoAntes, saldoDepois: saldoRevogacaoDepois, vehicleRevogado,
      empregoDepois: empregoRevogacaoDepois, mundoSimulacao: mundoSimulacaoRevogacaoDepois,
      mundoResposta: mundoRespostaRevogacao, corridaPersistida: corridaRevogacaoPersistida }));


  // A invalidação encerra a viagem neste tick. Qualquer fallback só pode
  // ser planejado em um avanço posterior, sem mover o passageiro no cancelamento.
  const settingsFallbackRaw = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsFallback = typeof settingsFallbackRaw === "string" ? JSON.parse(settingsFallbackRaw) : (settingsFallbackRaw ?? {});
  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsFallback,
    transporte: { ...(settingsFallback.transporte ?? {}), velocidade_caminhada_kmh: 5 },
  }), cid);
  r = await avancaFocandoNpc("nv5-app-revogacao-caminhada", passengerRevogado);
  const viagemRevogacaoFallback = lerDados(passengerRevogado).__viagem;
  t("R-1b após cancelar app, próxima fatia inicia caminhada sem motorista nem cobrança",
    r.status === 200
      && ["pendente", "em_transito"].includes(viagemRevogacaoFallback?.status)
      && (viagemRevogacaoFallback?.status !== "em_transito" || viagemRevogacaoFallback?.modoTransporte === "caminhada")
      && !viagemRevogacaoFallback?.rideId
      && q1("select current_place_id p from characters where id=?", passengerRevogado)?.p === placeA
      && q1("select current_place_id p from characters where id=?", driverRevogado)?.p === placeA
      && q1("select status from ride_requests where id=?", corridaRevogacaoId)?.status === "cancelada_pelo_motorista"
      && q1("select balance_cents b from financial_accounts where character_id=?", passengerRevogado)?.b === saldoRevogacaoAntes);

  sec("R2 — app cancela quando motorista é arquivado ou morre durante a viagem");
  const prepararCorridaComMotorista = async (nome) => {
    // Cada caso começa com um único motorista elegível e sem caminhada concorrente.
    const settingsR2Raw = q1("select settings from campaigns where id=?", cid)?.settings;
    const settingsR2 = typeof settingsR2Raw === "string" ? JSON.parse(settingsR2Raw) : (settingsR2Raw ?? {});
    exec("update campaigns set settings=? where id=?", JSON.stringify({
      // O cenário R2 precisa ser determinístico: NPCs antigos com viagens
      // pendentes não podem capturar o motorista/veículo recém-criado no
      // mesmo tick. O cursor é focado no passageiro e budget=1 processa
      // somente ele; sem isso, a regressão testa concorrência acidental da
      // própria fixture em vez da revalidação do motorista designado.
      ...settingsR2, npcSimBudget: 1,
      transporte: { ...(settingsR2.transporte ?? {}), velocidade_caminhada_kmh: null },
      npcSimulacao: { ...(settingsR2.npcSimulacao ?? {}), cursorCharacterId: null },
    }), cid);
    if (appCompanyId) exec("update employments set status='desligado' where campaign_id=? and company_id=? and status='ativo'",
      cid, appCompanyId);
    const driver = novoChar(nome, { place: placeA });
    criarContaNpc(driver, "Conta " + nome, 0);
    const vehicleId = criarVeiculoNpc(driver, "Veículo " + nome);
    const emprego = await R("POST", `/companies/${appCompanyId}/employees`, {
      cookie: M, body: { characterId: driver, cargo: "motorista" },
    });
    const passenger = novoChar("Passageiro " + nome, {
      place: placeA, dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 95 }),
    });
    criarContaNpc(passenger, "Conta passageiro " + nome, 100000);
    const passoPlanejar = await avancaPreservandoMotorista(
      "nv5-" + nome.replace(/[^a-z0-9]/gi, "-") + "-planejar", passenger, driver,
    );
    const passoInicio = await avancaPreservandoMotorista(
      "nv5-" + nome.replace(/[^a-z0-9]/gi, "-") + "-inicio", passenger, driver,
    );
    const viagemInicio = lerDados(passenger).__viagem;
    const ride = q1("select id, motorista_character_id, status from ride_requests where campaign_id=? and passageiro_character_id=? order by created_at desc limit 1",
      cid, passenger) ?? null;
    const empregoPersistido = q1("select id, status from employments where campaign_id=? and character_id=? and company_id=? order by created_at desc limit 1",
      cid, driver, appCompanyId) ?? null;
    const motoristaEstado = q1("select id,status,is_npc,current_place_id,data from characters where id=?", driver) ?? null;
    const veiculoEstado = q1("select id,character_id,owner_type,owner_id,kind,ownership,data from vehicles where id=?", vehicleId) ?? null;
    const plataformaEstado = q1("select id,status,data from companies where id=?", appCompanyId) ?? null;
    const contaPassageiro = q1("select balance_cents from financial_accounts where character_id=?", passenger)?.balance_cents ?? null;
    const settingsTransporte = q1("select settings from campaigns where id=?", cid)?.settings;
    const configuracaoTransporte = typeof settingsTransporte === "string"
      ? JSON.parse(settingsTransporte).transporte ?? null : settingsTransporte?.transporte ?? null;
    return {
      driver, passenger, vehicleId, rideId: ride?.id ?? null, ride, viagemInicio, emprego, empregoPersistido,
      diagnostico: {
        passoPlanejar: { status: passoPlanejar.status, mundoDepois: passoPlanejar.json?.mundoDepois, npcSim: passoPlanejar.json?.npcSim },
        passoInicio: { status: passoInicio.status, mundoDepois: passoInicio.json?.mundoDepois, npcSim: passoInicio.json?.npcSim },
        motoristaEstado, veiculoEstado, plataformaEstado, contaPassageiro, configuracaoTransporte,
      },
    };
  };
  const corridaArquivamento = await prepararCorridaComMotorista("Motorista arquivado em trânsito");
  if (corridaArquivamento.rideId) exec("update characters set status='arquivado' where id=?", corridaArquivamento.driver);
  r = await avancaPreservandoMotorista("nv5-app-motorista-arquivado", corridaArquivamento.passenger, corridaArquivamento.driver);
  t("R2-1 motorista arquivado invalida app, cancela corrida e preserva origem do passageiro",
    corridaArquivamento.emprego.status < 300 && !!corridaArquivamento.rideId
      && corridaArquivamento.ride?.motorista_character_id === corridaArquivamento.driver
      && corridaArquivamento.ride?.status === "em_andamento"
      && corridaArquivamento.viagemInicio?.rideId === corridaArquivamento.rideId
      && lerDados(corridaArquivamento.passenger).__viagem?.status === "cancelada"
      && lerDados(corridaArquivamento.passenger).__viagem?.motivo === "recurso_transporte_indisponivel"
      && !lerDados(corridaArquivamento.passenger).__viagem?.rideId
      && q1("select status from ride_requests where id=?", corridaArquivamento.rideId)?.status === "cancelada_pelo_motorista"
      && q1("select current_place_id p from characters where id=?", corridaArquivamento.passenger)?.p === placeA,
    JSON.stringify({ preparacao: corridaArquivamento, viagem: lerDados(corridaArquivamento.passenger).__viagem,
      ride: corridaArquivamento.rideId && q1("select id,motorista_character_id,status from ride_requests where id=?", corridaArquivamento.rideId) }));
  const corridaMotoristaDeslocado = await prepararCorridaComMotorista("Motorista saiu da origem");
  if (corridaMotoristaDeslocado.rideId) exec("update characters set current_place_id=? where id=?",
    destinoViagemPausada, corridaMotoristaDeslocado.driver);
  r = await avancaPreservandoMotorista("nv5-app-motorista-saiu-da-origem", corridaMotoristaDeslocado.passenger, corridaMotoristaDeslocado.driver);
  t("R2-2 motorista que sai da origem invalida app sem mover passageiro",
    corridaMotoristaDeslocado.emprego.status < 300 && !!corridaMotoristaDeslocado.rideId
      && corridaMotoristaDeslocado.ride?.motorista_character_id === corridaMotoristaDeslocado.driver
      && corridaMotoristaDeslocado.ride?.status === "em_andamento"
      && corridaMotoristaDeslocado.viagemInicio?.rideId === corridaMotoristaDeslocado.rideId
      && lerDados(corridaMotoristaDeslocado.passenger).__viagem?.status === "cancelada"
      && lerDados(corridaMotoristaDeslocado.passenger).__viagem?.motivo === "recurso_transporte_indisponivel"
      && !lerDados(corridaMotoristaDeslocado.passenger).__viagem?.rideId
      && q1("select status from ride_requests where id=?", corridaMotoristaDeslocado.rideId)?.status === "cancelada_pelo_motorista"
      && q1("select current_place_id p from characters where id=?", corridaMotoristaDeslocado.passenger)?.p === placeA
      && q1("select current_place_id p from characters where id=?", corridaMotoristaDeslocado.driver)?.p === destinoViagemPausada,
    JSON.stringify({ preparacao: corridaMotoristaDeslocado, viagem: lerDados(corridaMotoristaDeslocado.passenger).__viagem,
      ride: corridaMotoristaDeslocado.rideId && q1("select id,motorista_character_id,status from ride_requests where id=?", corridaMotoristaDeslocado.rideId) }));
  const corridaMorte = await prepararCorridaComMotorista("Motorista morto em trânsito");
  if (corridaMorte.rideId) exec("update characters set data=? where id=?", JSON.stringify({
    __morte: [{ em: new Date().toISOString(), causa: "regressao N-VIVO-5", revertidaEm: null }],
  }), corridaMorte.driver);
  r = await avancaPreservandoMotorista("nv5-app-motorista-morto", corridaMorte.passenger, corridaMorte.driver);
  t("R2-3 motorista morto invalida app, cancela corrida e preserva origem do passageiro",
    corridaMorte.emprego.status < 300 && !!corridaMorte.rideId
      && corridaMorte.ride?.motorista_character_id === corridaMorte.driver
      && corridaMorte.ride?.status === "em_andamento"
      && corridaMorte.viagemInicio?.rideId === corridaMorte.rideId
      && lerDados(corridaMorte.passenger).__viagem?.status === "cancelada"
      && lerDados(corridaMorte.passenger).__viagem?.motivo === "recurso_transporte_indisponivel"
      && !lerDados(corridaMorte.passenger).__viagem?.rideId
      && q1("select status from ride_requests where id=?", corridaMorte.rideId)?.status === "cancelada_pelo_motorista"
      && q1("select current_place_id p from characters where id=?", corridaMorte.passenger)?.p === placeA,
    JSON.stringify({ preparacao: corridaMorte, viagem: lerDados(corridaMorte.passenger).__viagem,
      ride: corridaMorte.rideId && q1("select id,motorista_character_id,status from ride_requests where id=?", corridaMorte.rideId) }));


  sec("S — transporte público: reserva, lotação/duração e estorno no cancelamento");
  if (appCompanyId) await R("PATCH", `/companies/${appCompanyId}`, {
    cookie: M, body: { data: { app_transporte: false } },
  });
  const passengerPublico = novoChar("Passageiro NPC — transporte público", {
    place: placeA, dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 95 }),
  });
  const passengerPublico2 = novoChar("Passageiro NPC — transporte público 2", {
    place: placeA, dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 95 }),
  });
  const contaPublico = criarContaNpc(passengerPublico, "Conta passageiro público", 100000);
  const contaPublico2 = criarContaNpc(passengerPublico2, "Conta passageiro público 2", 100000);
  const mundoPublicoAntes = (await R("GET", "/relogio", { cookie: M })).json?.mundoAgora ?? 0;
  const partidaPublica = mundoPublicoAntes + 3 * 60 * 60 * 1000;
  const rotaPublicaId = crypto.randomUUID();
  exec("insert into transit_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,horarios_mundo_ms,tarifa_cents,capacidade,dados,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)",
    rotaPublicaId, cid, placeA, destinoViagemPausada, "onibus",
    JSON.stringify([partidaPublica]), 250, 1,
    JSON.stringify({ duracao_ms: 60 * 60 * 1000, conta_destino_id: appAccountId }),
    Date.now(), Date.now());
  const settingsPublicoRaw = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsPublico = typeof settingsPublicoRaw === "string" ? JSON.parse(settingsPublicoRaw) : (settingsPublicoRaw ?? {});
  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsPublico, npcSimBudget: 256,
    transporte: { ...(settingsPublico.transporte ?? {}), velocidade_caminhada_kmh: null },
    npcSimulacao: { ...(settingsPublico.npcSimulacao ?? {}), cursorCharacterId: null },
  }), cid);
  const saldoPublicoAntes = q1("select balance_cents b from financial_accounts where id=?", contaPublico)?.b;
  const saldoPublico2Antes = q1("select balance_cents b from financial_accounts where id=?", contaPublico2)?.b;
  r = await avanca("nv5-publico-planejar", 1);
  r = await avanca("nv5-publico-reserva", 1);
  const bookingPublico = q1("select id,customer_id,conta_pagadora_id from bookings where campaign_id=? and resource_id=? and status='confirmada' order by created_at desc limit 1",
    cid, rotaPublicaId);
  const bookingPublicoId = bookingPublico?.id;
  const passageiroComAssento = bookingPublico?.customer_id;
  const outroPassageiroPublico = passageiroComAssento === passengerPublico ? passengerPublico2 : passengerPublico;
  const viagemComAssento = lerDados(passageiroComAssento);
  const contaPagadoraReservaId = bookingPublico?.conta_pagadora_id ?? null;
  const requestDebitoReserva = viagemComAssento.__viagem?.tripId
    ? "npc-transit:" + passageiroComAssento + ":" + viagemComAssento.__viagem.tripId + ":out" : null;
  const debitoReserva = requestDebitoReserva
    ? q1("select account_id,amount_cents, balance_before_cents antes,balance_after_cents depois from money_transactions where request_id=?",
        requestDebitoReserva)
    : null;
  const contaPagadoraEfetiva = debitoReserva?.account_id ?? contaPagadoraReservaId;
  const saldoComAssentoAntes = debitoReserva?.antes ?? null;
  const saldoPublicoReservado = contaPagadoraEfetiva
    ? q1("select balance_cents b from financial_accounts where id=?", contaPagadoraEfetiva)?.b
    : null;
  t("S-1 capacidade 1 limita dois NPCs a uma reserva; assento debita tarifa canônica",
    r.status === 200 && !!bookingPublicoId && viagemComAssento.__viagem?.modoTransporte === "transporte_publico"
      && viagemComAssento.__viagem?.bookingId === bookingPublicoId
      && lerDados(outroPassageiroPublico).__viagem?.modoTransporte !== "transporte_publico"
      && !!debitoReserva && debitoReserva.amount_cents === -250
      && debitoReserva.depois === saldoComAssentoAntes - 250
      && bookingPublico?.conta_pagadora_id === debitoReserva.account_id
      && saldoPublicoReservado === debitoReserva.depois,
    JSON.stringify({ status: r.status, booking: bookingPublico,
      viagem: viagemComAssento.__viagem, outro: lerDados(outroPassageiroPublico).__viagem,
      requestId: requestDebitoReserva, transacao: debitoReserva,
      saldoAntes: saldoComAssentoAntes, saldoReservado: saldoPublicoReservado }));
  exec("update transit_routes set horarios_mundo_ms=? where id=?", JSON.stringify([]), rotaPublicaId);
  r = await avanca("nv5-publico-estorno", 1);
  const viagemPublicaCancelada = lerDados(passageiroComAssento).__viagem;
  const statusBookingPublico = q1("select status from bookings where id=?", bookingPublicoId)?.status;
  const saldoPublicoEstornado = contaPagadoraEfetiva
    ? q1("select balance_cents b from financial_accounts where id=?", contaPagadoraEfetiva)?.b
    : null;
  t("S-2 agenda removida cancela viagem e estorna reserva integralmente",
    r.status === 200 && viagemPublicaCancelada?.status === "cancelada"
      && viagemPublicaCancelada?.motivo === "recurso_transporte_indisponivel"
      && !viagemPublicaCancelada?.bookingId
      && statusBookingPublico === "cancelada" && saldoPublicoEstornado === saldoComAssentoAntes,
    JSON.stringify({ status: r.status, viagem: viagemPublicaCancelada,
      booking: statusBookingPublico, saldoAntes: saldoComAssentoAntes, saldoDepois: saldoPublicoEstornado }));

  sec("T — veículo próprio: custo pago/compartilhado fail-closed, combustível, reserva, cancelamento e retry");
  const passengerVeiculo = novoChar("NPC — veículo próprio", {
    place: placeA, dataExtra: dadosHumano({ fome: 0, hidratacao: 0, sanitario: 95 }),
  });
  const vehicleLivre = criarVeiculoNpc(passengerVeiculo, "Carro próprio sem tarifa", {
    velocidade_media_kmh: 0.5, fuel_level: 1, consumo_por_km: 0.1,
  });
  const vehiclePago = criarVeiculoNpc(passengerVeiculo, "Carro com custo por km", {
    velocidade_media_kmh: 100, fuel_level: 1, consumo_por_km: 0.1, custo_por_km_cents: 50,
  });
  const vehicleCompartilhado = crypto.randomUUID();
  exec("insert into vehicles (id,character_id,owner_type,owner_id,campaign_id,name,kind,ownership,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)",
    vehicleCompartilhado, passengerVeiculo, "personagem", passengerVeiculo, cid,
    "Carro compartilhado fora do aceite", "carro", "compartilhado",
    JSON.stringify({ velocidade_media_kmh: 100, fuel_level: 10, consumo_por_km: 0.1 }),
    Date.now(), Date.now());
  const settingsVeiculoRaw = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsVeiculo = typeof settingsVeiculoRaw === "string" ? JSON.parse(settingsVeiculoRaw) : (settingsVeiculoRaw ?? {});
  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsVeiculo, npcSimBudget: 256,
    transporte: { ...(settingsVeiculo.transporte ?? {}), velocidade_caminhada_kmh: null },
    npcSimulacao: { ...(settingsVeiculo.npcSimulacao ?? {}), cursorCharacterId: null },
  }), cid);
  r = await avanca("nv5-veiculo-planejar");
  const viagemVeiculoPendenteInicial = lerDados(passengerVeiculo).__viagem;
  r = await avanca("nv5-veiculo-inicio");
  const viagemVeiculoInicio = lerDados(passengerVeiculo).__viagem;
  const dadosVeiculoInicio = q1("select data from vehicles where id=?", vehicleLivre)?.data;
  const reservaVeiculo = JSON.parse(dadosVeiculoInicio ?? "{}").npc_viagem_ativa;
  t("T-1 seleciona só veículo próprio sem tarifa e cria reserva exclusiva",
    r.status === 200 && viagemVeiculoInicio?.modoTransporte === "veiculo_proprio"
      && viagemVeiculoInicio?.vehicleId === vehicleLivre
      && reservaVeiculo?.characterId === passengerVeiculo
      && !JSON.parse(q1("select data from vehicles where id=?", vehiclePago)?.data ?? "{}").npc_viagem_ativa
      && !JSON.parse(q1("select data from vehicles where id=?", vehicleCompartilhado)?.data ?? "{}").npc_viagem_ativa,
    JSON.stringify({ status: r.status, viagem: viagemVeiculoInicio, reserva: reservaVeiculo,
      paidVehicle: vehiclePago, sharedVehicle: vehicleCompartilhado }));
  r = await avanca("nv5-veiculo-meio", 1);
  t("T-2 veículo permanece reservado durante o trajeto sem consumir combustível antes da chegada",
    r.status === 200
      && lerDados(passengerVeiculo).__viagem?.status === "em_transito"
      && !!JSON.parse(q1("select data from vehicles where id=?", vehicleLivre)?.data ?? "{}").npc_viagem_ativa
      && JSON.parse(q1("select data from vehicles where id=?", vehicleLivre)?.data ?? "{}").fuel_level === 1,
    JSON.stringify({ viagem: lerDados(passengerVeiculo).__viagem,
      dataVeiculo: q1("select data from vehicles where id=?", vehicleLivre)?.data }));
  exec("update world_routes set arquivado=1 where id=?", rotaViagemPausada);
  r = await avanca("nv5-veiculo-cancelar", 1);
  const viagemVeiculoCancelada = lerDados(passengerVeiculo).__viagem;
  const reservaAposCancelamento = JSON.parse(q1("select data from vehicles where id=?", vehicleLivre)?.data ?? "{}").npc_viagem_ativa;
  t("T-3 rota arquivada cancela viagem, libera veículo e preserva combustível",
    r.status === 200 && viagemVeiculoCancelada?.status === "cancelada"
      && !reservaAposCancelamento
      && JSON.parse(q1("select data from vehicles where id=?", vehicleLivre)?.data ?? "{}").fuel_level === 1,
    JSON.stringify({ status: r.status, viagem: viagemVeiculoCancelada, reserva: reservaAposCancelamento }));
  exec("update world_routes set arquivado=0 where id=?", rotaViagemPausada);
  r = await avanca("nv5-veiculo-retry-planejar");
  const viagemVeiculoPendente = lerDados(passengerVeiculo).__viagem;
  r = await avanca("nv5-veiculo-retry-inicio");
  const viagemVeiculoRetry = lerDados(passengerVeiculo).__viagem;
  t("T-4 retry após liberação da rota e do veículo planeja e inicia nova viagem",
    r.status === 200 && viagemVeiculoPendente?.status === "pendente"
      && viagemVeiculoRetry?.status === "em_transito"
      && viagemVeiculoRetry?.modoTransporte === "veiculo_proprio"
      && viagemVeiculoRetry?.vehicleId === vehicleLivre
      && viagemVeiculoRetry?.tripId !== viagemVeiculoInicio?.tripId,
    JSON.stringify({ status: r.status, pendente: viagemVeiculoPendente,
      antes: viagemVeiculoInicio, depois: viagemVeiculoRetry }));
  r = await avanca("nv5-veiculo-chegada", 2);
  const dadosVeiculoFim = JSON.parse(q1("select data from vehicles where id=?", vehicleLivre)?.data ?? "{}");
  t("T-5 chegada consome combustível e libera reserva",
    r.status === 200 && lerDados(passengerVeiculo).__viagem?.status === "concluida"
      && dadosVeiculoFim.fuel_level < 1 && !dadosVeiculoFim.npc_viagem_ativa,
    JSON.stringify({ status: r.status, viagem: lerDados(passengerVeiculo).__viagem, veiculo: dadosVeiculoFim }));

  sec("T-6 — recurso do veículo próprio é revalidado durante o trajeto");
  const passengerSemCombustivel = novoChar("NPC — veículo perde combustível em trânsito", {
    place: placeA,
    dataExtra: {
      ...dadosHumano({ fome: 0, hidratacao: 0, sanitario: 0 }),
      __viagem: {
        status: "pendente", finalidade: "sanitario",
        destinoPlaceId: destinoViagemPausada,
        placeIds: [placeA, destinoViagemPausada],
        routeIds: [rotaViagemPausada], passo: 0,
      },
    },
  });
  const vehicleSemCombustivel = criarVeiculoNpc(
    passengerSemCombustivel, "Carro perde combustível durante a viagem",
    { velocidade_media_kmh: 0.5, fuel_level: 1, consumo_por_km: 0.1 },
  );
  const settingsCombustivelRaw = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsCombustivel = typeof settingsCombustivelRaw === "string"
    ? JSON.parse(settingsCombustivelRaw) : (settingsCombustivelRaw ?? {});
  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsCombustivel, npcSimBudget: 256,
    transporte: { ...(settingsCombustivel.transporte ?? {}), velocidade_caminhada_kmh: null },
    npcSimulacao: { ...(settingsCombustivel.npcSimulacao ?? {}), cursorCharacterId: null },
  }), cid);
  r = await avanca("nv5-veiculo-sem-combustivel-inicio");
  const viagemCombustivelInicio = lerDados(passengerSemCombustivel).__viagem;
  t("T-6a viagem própria inicia com reserva e combustível suficiente",
    r.status === 200 && viagemCombustivelInicio?.status === "em_transito"
      && viagemCombustivelInicio?.modoTransporte === "veiculo_proprio"
      && viagemCombustivelInicio?.vehicleId === vehicleSemCombustivel,
    JSON.stringify({ status: r.status, viagem: viagemCombustivelInicio }));
  const dadosVeiculoSemCombustivel = JSON.parse(
    q1("select data from vehicles where id=?", vehicleSemCombustivel)?.data ?? "{}",
  );
  exec("update vehicles set data=? where id=?", JSON.stringify({
    ...dadosVeiculoSemCombustivel, fuel_level: 0,
  }), vehicleSemCombustivel);
  r = await avanca("nv5-veiculo-sem-combustivel-cancelar");
  const viagemCombustivelFim = lerDados(passengerSemCombustivel).__viagem;
  const dadosVeiculoCombustivelFim = JSON.parse(
    q1("select data from vehicles where id=?", vehicleSemCombustivel)?.data ?? "{}",
  );
  t("T-6b perda de combustível cancela viagem, libera reserva e não move o NPC",
    r.status === 200
      && viagemCombustivelFim?.status === "cancelada"
      && viagemCombustivelFim?.motivo === "recurso_transporte_indisponivel"
      && q1("select current_place_id p from characters where id=?", passengerSemCombustivel)?.p === placeA
      && dadosVeiculoCombustivelFim.fuel_level === 0
      && !dadosVeiculoCombustivelFim.npc_viagem_ativa,
    JSON.stringify({ status: r.status, viagem: viagemCombustivelFim,
      veiculo: dadosVeiculoCombustivelFim }));

  console.log(`\n=== RESULTADO: ${pass} ok / ${fail} falhas ===`);
  if (fail > 0) process.exitCode = 1;
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
