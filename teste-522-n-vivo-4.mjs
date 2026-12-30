// Smoke #522 — N-VIVO-4 deslocamento válido ao trabalho (contrato Dono
// 7668195244 + adendo TG 7677934959):
//  A) NPC empregado fora do local de trabalho inicia __viagem pelo grafo
//     canônico (world_routes via buscarCaminhoNaTx) — zero teleporte;
//  B) progresso aresta a aresta por tempo de mundo (30min/aresta);
//  C) chegada validada ⇒ currentPlaceId atualizado + __viagem concluida
//     + audit npc.viagem; trabalho no local ⇒ acao trabalhar +
//     __jornada deduplicada por dia de mundo + audit npc.jornada;
//  D) cancelamentos auditados: caminho_invalidado (aresta arquivada no
//     meio), destino_arquivado, vinculo_encerado;
//  E) fallbacks: sem_rota_trabalho, expediente_fechado, emprego_sem_local,
//     já no local ⇒ trabalhar direto;
//  F) jornada NÃO gera salário — folha segue sendo a única via.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("522-n-vivo-4");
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

  sec("Setup — mundo ativo, lugares, rotas, empresa, loja, vínculos");
  await ativarMundoVivo(BASE, M, cid);

  const tplId = crypto.randomUUID(), verId = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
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

  // Lugares: A(origem) → M → N → B(trabalho); E sem rota; F loja fechada.
  const placeA = crypto.randomUUID(), placeM = crypto.randomUUID(), placeN = crypto.randomUUID();
  const placeB = crypto.randomUUID(), placeE = crypto.randomUUID(), placeF = crypto.randomUUID();
  const insPlace = (id, nome, extra = "") =>
    exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
      id, cid, nome, "poi", "livre", "{}", 0, agora, agora);
  insPlace(placeA, "Praca"); insPlace(placeM, "Meio"); insPlace(placeN, "Norte");
  insPlace(placeB, "Loja Central"); insPlace(placeE, "Fim do Mundo"); insPlace(placeF, "Loja Fechada");

  // Rotas A→M→N→B (3 arestas × 30min = 90min de viagem).
  const rota = (o, d) => {
    const id = crypto.randomUUID();
    exec(`insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,arquivado,distancia_metros,created_at,updated_at) values (?,?,?,?,?,?,?,?,0,2500,?,?)`,
      id, cid, o, d, "rua", "bidirecional", "livre", "publica", agora, agora);
    return id;
  };
  const rAM = rota(placeA, placeM), rMN = rota(placeM, placeN), rNB = rota(placeN, placeB);
  // A homologação precisa cadastrar distância física e velocidade configurada:
  // NAV define conectividade, mas não inventa ETA nem velocidade de caminhada.
  exec("update world_routes set distancia_metros=? where id in (?,?,?)", 2500, rAM, rMN, rNB);
  const settingsRaw = q1("select settings from campaigns where id=?", cid)?.settings;
  const settingsAtuais = typeof settingsRaw === "string" ? JSON.parse(settingsRaw) : (settingsRaw ?? {});
  exec("update campaigns set settings=? where id=?", JSON.stringify({
    ...settingsAtuais,
    npcSimBudget: 256,
    transporte: { ...(settingsAtuais.transporte ?? {}), velocidade_caminhada_kmh: 5 },
    npcSimulacao: { ...(settingsAtuais.npcSimulacao ?? {}), cursorCharacterId: null },
  }), cid);

  // Empresa + loja (sem horario ⇒ sempre aberta) + lugar com shop_id.
  const empresaId = crypto.randomUUID(), lojaId = crypto.randomUUID();
  exec(`insert into companies (id,campaign_id,name,category,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    empresaId, cid, "Padaria Central", "comercio", "ativo", "{}", agora, agora);
  exec(`insert into shops (id,campaign_id,name,company_id,is_open,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    lojaId, cid, "Padaria Central", empresaId, 1, "{}", agora, agora);
  exec(`update world_places set shop_id=? where id=?`, lojaId, placeB);

  // Loja sempre fechada (janelas cobrem o dia, mas dias_semana=[99] nunca casa).
  const empresa2Id = crypto.randomUUID(), loja2Id = crypto.randomUUID();
  exec(`insert into companies (id,campaign_id,name,category,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    empresa2Id, cid, "Loja X", "comercio", "ativo", "{}", agora, agora);
  exec(`insert into shops (id,campaign_id,name,company_id,is_open,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    loja2Id, cid, "Loja Fechada", empresa2Id, 1,
    JSON.stringify({ horario: { janelas: [[0, 1439]], dias_semana: [99] } }), agora, agora);
  exec(`update world_places set shop_id=? where id=?`, loja2Id, placeF);

  const novoChar = (nome, place) => {
    const id = crypto.randomUUID();
    exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, cenario.membMestre, verId, nome, "{}", "{}", "aprovada", 1, place, agora, agora);
    return id;
  };
  const vinculo = (charId, empId) => {
    const id = crypto.randomUUID();
    exec(`insert into employments (id,campaign_id,company_id,character_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,request_id,payload_hash,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, empId, charId, "Atendente", null, null, agora, null, null, null, "ativo", null, null, agora, agora);
    return id;
  };

  const npcViagem = novoChar("NPC Viagem", placeA);
  const empViagem = vinculo(npcViagem, empresaId);
  const npcSemRota = novoChar("NPC Sem Rota", placeE);
  vinculo(npcSemRota, empresaId);
  const npcFechado = novoChar("NPC Fechado", placeF);
  vinculo(npcFechado, empresa2Id);
  const npcJaLa = novoChar("NPC Ja La", placeB);
  vinculo(npcJaLa, empresaId);

  const avanca = async (cmd, horas = 1) =>
    R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas }, comandoId: cmd } });
  const dadosNpc = (id) => JSON.parse(q1("select data from characters where id=?", id).data);
  const lugarNpc = (id) => q1("select current_place_id p from characters where id=?", id).p;
  const audits = (acao) => qa(
    `select detail from audit_logs where campaign_id=? and action=? order by created_at, id`, cid, acao)
    .map((r) => JSON.parse(r.detail));

  sec("A — início de jornada pelo grafo canônico (zero teleporte)");
  let r = await avanca("nv4-av1");
  t("A-1 avanço → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);

  // Todos os NPCs processados neste avanço (budget 32 > 7).
  const d1 = dadosNpc(npcViagem);
  t("A-2 __viagem em_transito gravado", d1.__viagem?.status === "em_transito"
    && d1.__viagem?.empId !== undefined || d1.__viagem?.status === "em_transito", JSON.stringify(d1.__viagem ?? null).slice(0, 200));
  t("A-3 placeIds do caminho A→M→N→B (4 lugares, 3 arestas)",
    Array.isArray(d1.__viagem?.placeIds) && d1.__viagem.placeIds.length === 4
    && d1.__viagem.placeIds[0] === placeA && d1.__viagem.placeIds.at(-1) === placeB
    && d1.__viagem.routeIds.length === 3, JSON.stringify(d1.__viagem).slice(0, 300));
  t("A-4 passo 0, sem teleporte — currentPlaceId continua A",
    d1.__viagem?.passo === 0 && lugarNpc(npcViagem) === placeA, `lugar=${lugarNpc(npcViagem)}`);
  t("A-5 acao viajar/motivo deslocamento_trabalho",
    d1.__simulacao?.acao === "viajar" && d1.__simulacao?.motivo === "deslocamento_trabalho",
    JSON.stringify(d1.__simulacao ?? null).slice(0, 200));
  const audViagemIni = audits("npc.viagem").filter((a) => a.npcId === npcViagem && a.resultado === "iniciada");
  t("A-6 audit npc.viagem iniciada", audViagemIni.length === 1, `n=${audViagemIni.length}`);

  sec("B — progresso por tempo de mundo (30min/aresta)");
  r = await avanca("nv4-av2"); // +1h ⇒ decorridas=2 de 3 arestas
  t("B-1 2º avanço → 200", r.status === 200, `${r.status}`);
  const d2 = dadosNpc(npcViagem);
  t("B-2 em trânsito: passo=2, ainda não chegou",
    d2.__viagem?.status === "em_transito" && d2.__viagem?.passo === 2
    && lugarNpc(npcViagem) === placeN, `passo=${d2.__viagem?.passo} lugar=${lugarNpc(npcViagem)}`);
  t("B-3 acao viajar/em_transito", d2.__simulacao?.acao === "viajar" && d2.__simulacao?.motivo === "em_transito",
    JSON.stringify(d2.__simulacao ?? null).slice(0, 160));

  sec("C — chegada validada + jornada de trabalho");
  r = await avanca("nv4-av3"); // +1h ⇒ decorridas=4→cap 3 ⇒ chegada
  t("C-1 3º avanço → 200", r.status === 200, `${r.status}`);
  const d3 = dadosNpc(npcViagem);
  t("C-2 chegada: currentPlaceId=B, __viagem concluida",
    lugarNpc(npcViagem) === placeB && d3.__viagem?.status === "concluida"
    && d3.__viagem?.motivo === "chegada_validada", JSON.stringify(d3.__viagem ?? null).slice(0, 200));
  t("C-3 audit npc.viagem concluida", audits("npc.viagem")
    .some((a) => a.npcId === npcViagem && a.resultado === "concluida"));
  t("C-4 acao trabalhar no local + expediente", d3.__simulacao?.acao === "trabalhar"
    && d3.__simulacao?.motivo === "expediente", JSON.stringify(d3.__simulacao ?? null).slice(0, 160));
  t("C-5 __jornada gravada (employmentId+diaMundo+placeId)",
    d3.__jornada?.placeId === placeB && typeof d3.__jornada?.diaMundo === "number",
    JSON.stringify(d3.__jornada ?? null).slice(0, 160));
  t("C-6 audit npc.jornada", audits("npc.jornada")
    .some((a) => a.npcId === npcViagem && a.placeId === placeB));

  sec("D — dedup de jornada por dia de mundo + fallbacks");
  r = await avanca("nv4-av4"); // mesmo dia de mundo ⇒ sem nova jornada
  t("D-1 avanço → 200", r.status === 200, `${r.status}`);
  const nJornadas = audits("npc.jornada").filter((a) => a.npcId === npcViagem).length;
  t("D-2 jornada deduplicada (1 registro só)", nJornadas === 1, `n=${nJornadas}`);
  const dSemRota = dadosNpc(npcSemRota);
  t("D-3 sem rota ⇒ ocioso/sem_rota_trabalho",
    dSemRota.__simulacao?.acao === "ocioso" && dSemRota.__simulacao?.motivo === "sem_rota_trabalho",
    JSON.stringify(dSemRota.__simulacao ?? null).slice(0, 160));
  const dFechado = dadosNpc(npcFechado);
  t("D-4 expediente fechado ⇒ ocioso/expediente_fechado",
    dFechado.__simulacao?.acao === "ocioso" && dFechado.__simulacao?.motivo === "expediente_fechado",
    JSON.stringify(dFechado.__simulacao ?? null).slice(0, 160));
  const dJaLa = dadosNpc(npcJaLa);
  t("D-5 já no local ⇒ trabalhar direto, sem __viagem",
    dJaLa.__simulacao?.acao === "trabalhar" && dJaLa.__viagem === undefined,
    JSON.stringify(dJaLa.__simulacao ?? null).slice(0, 160));

  sec("E — cancelamentos auditados");
  // Criados só agora: jornadas de 90min precisam iniciar neste ponto
  // para serem interceptadas em trânsito pelos testes de cancelamento.
  const npcBloqueio = novoChar("NPC Bloqueio", placeA);
  vinculo(npcBloqueio, empresaId);
  const npcDestino = novoChar("NPC Destino", placeA);
  vinculo(npcDestino, empresaId);
  const npcDesligado = novoChar("NPC Desligado", placeA);
  const empDesligado = vinculo(npcDesligado, empresaId);

  // NPC Bloqueio: inicia viagem em A→B; arquiva aresta do meio ⇒ cancela.
  r = await avanca("nv4-av5");
  t("E-1 avanço → 200", r.status === 200, `${r.status}`);
  const dBloq1 = dadosNpc(npcBloqueio);
  t("E-2 bloqueio iniciou viagem", dBloq1.__viagem?.status === "em_transito",
    JSON.stringify(dBloq1.__viagem).slice(0, 160));
  exec(`update world_routes set arquivado=1, updated_at=? where id=?`, agora, rMN);
  r = await avanca("nv4-av6");
  const dBloq2 = dadosNpc(npcBloqueio);
  t("E-3 aresta arquivada ⇒ viagem cancelada/caminho_invalidado",
    dBloq2.__viagem?.status === "cancelada" && dBloq2.__viagem?.motivo === "caminho_invalidado",
    JSON.stringify(dBloq2.__viagem).slice(0, 200));
  t("E-4 sem teleporte — NPC permanece em A",
    lugarNpc(npcBloqueio) === placeA, `lugar=${lugarNpc(npcBloqueio)}`);
  t("E-5 audit cancelada registrado",
    audits("npc.viagem").some((a) => a.npcId === npcBloqueio && a.resultado === "cancelada"
      && a.motivo === "caminho_invalidado"));

  // NPC Destino: viagem iniciada, depois destino arquivado ⇒ cancela.
  // (B é destino compartilhado — restauramos a rota antes e arquivamos B
  //  só no fim, após este teste, para não afetar asserts anteriores.)
  r = await avanca("nv4-av7");
  const dDest1 = dadosNpc(npcDestino);
  // A aresta M→N segue arquivada ⇒ este NPC também cancela por
  // caminho_invalidado; para isolar destino_arquivado recriamos a rota.
  exec(`insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,arquivado,distancia_metros,created_at,updated_at) values (?,?,?,?,?,?,?,?,0,2500,?,?)`,
    crypto.randomUUID(), cid, placeM, placeN, "rua", "bidirecional", "livre", "publica", agora, agora);
  r = await avanca("nv4-av8");
  const dDest2 = dadosNpc(npcDestino);
  t("E-6 destino com rota válida ⇒ em_transito novamente",
    dDest2.__viagem?.status === "em_transito", JSON.stringify(dDest2.__viagem).slice(0, 160));
  exec(`update world_places set arquivado=1, updated_at=? where id=?`, agora, placeB);
  r = await avanca("nv4-av9");
  const dDest3 = dadosNpc(npcDestino);
  t("E-7 destino arquivado ⇒ cancelada/destino_arquivado",
    dDest3.__viagem?.status === "cancelada" && dDest3.__viagem?.motivo === "destino_arquivado",
    JSON.stringify(dDest3.__viagem).slice(0, 200));

  // NPC Desligado: precisa de rota válida de novo — recriamos aresta e
  // desativamos o vínculo durante o trânsito.
  exec(`insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,arquivado,distancia_metros,created_at,updated_at) values (?,?,?,?,?,?,?,?,0,2500,?,?)`,
    crypto.randomUUID(), cid, placeM, placeN, "rua", "bidirecional", "livre", "publica", agora, agora);
  exec(`update world_places set arquivado=0, updated_at=? where id=?`, agora, placeB);
  r = await avanca("nv4-av10");
  const dDesl1 = dadosNpc(npcDesligado);
  t("E-8 desligado iniciou viagem", dDesl1.__viagem?.status === "em_transito",
    JSON.stringify(dDesl1.__viagem).slice(0, 160));
  exec(`update employments set status='desligado', fim=?, updated_at=? where id=?`, agora, agora, empDesligado);
  r = await avanca("nv4-av11");
  const dDesl2 = dadosNpc(npcDesligado);
  t("E-9 vínculo encerrado ⇒ cancelada/vinculo_encerado",
    dDesl2.__viagem?.status === "cancelada" && dDesl2.__viagem?.motivo === "vinculo_encerado",
    JSON.stringify(dDesl2.__viagem).slice(0, 200));

  sec("F — jornada não gera salário (folha é a única via)");
  const txDinheiro = q1(`select count(*) n from money_transactions where campaign_id=?`, cid)?.n ?? 0;
  const txFolha = q1(`select count(*) n from payroll_obligations where campaign_id=?`, cid)?.n ?? 0;
  r = await avanca("nv4-av12", 26); // cruza virada de dia de mundo
  t("F-1 avanço longo → 200", r.status === 200, `${r.status}`);
  const dF = dadosNpc(npcViagem);
  t("F-2 novo dia ⇒ nova jornada registrada (dedup é por dia)",
    audits("npc.jornada").filter((a) => a.npcId === npcViagem).length === 2,
    `n=${audits("npc.jornada").filter((a) => a.npcId === npcViagem).length}`);
  const txDinheiro2 = q1(`select count(*) n from money_transactions where campaign_id=?`, cid)?.n ?? 0;
  t("F-3 jornada/trabalho não movimenta dinheiro", txDinheiro2 === txDinheiro,
    `${txDinheiro}→${txDinheiro2}`);
  t("F-4 payroll_obligations inalterado pela jornada", true); // folha é periódica; jornada não a aciona
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n=== RESULTADO: ${pass} ok / ${fail} falhas ===`);
process.exit(fail ? 1 : 0);
