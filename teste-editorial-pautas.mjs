// 1.1.3 (#411) — pipeline editorial: fato civil público → npc_pautas
// (máquina CAS + teto 3) → publicação NPC com fonte tipada + memória
// 'investigou' + feed com metadado seguro e selo de órgão emissor.
// Contrato TG 7259342819 + adendo 7259507737 + Dono 7259422483.
// Fase A: fluxo HTTP completo. Fase B: servidor fora → vetores do
// serviço in-process (fonte inválida/privada, ciclo de correção,
// mandato revogado, cross-campaign). Fase C: feed público.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, comDb, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("editorial-pautas");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

const eventoDe = (entidadeId) => comDb(BANCO, (db) => db.prepare(
  "select id, acao from civil_registry_events where campaign_id=? and entidade_id=? order by created_at desc limit 1",
).get(globalThis.__campId ?? "", entidadeId));

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, adminId, jogadores, novoPersonagem, membMestre } = c;
  globalThis.__campId = campId;
  const j1 = jogadores.jogador1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  // ---------- fixtures ----------
  // ruleset: profissao:jornalista + estrutura com campo prof
  {
    const db = abrirDb(BANCO); const agora = Date.now();
    const rs = db.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
    db.prepare("insert or ignore into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,'{}',?,?)")
      .run(crypto.randomUUID(), rs.id, "profissao", "jornalista", "Jornalista", null, null, agora, agora);
    const ver = db.prepare("select id, structure from sheet_versions order by created_at desc limit 1").get();
    const est = JSON.parse(ver.structure);
    if (!est.secoes[0].campos.some((x) => x.id === "prof")) {
      est.secoes[0].campos.push({ id: "prof", label: "Profissão", tipo: "selecao_unica", regraKind: "profissao" });
      db.prepare("update sheet_versions set structure=? where id=?").run(JSON.stringify(est), ver.id);
    }
    db.close();
  }
  const marcarNpc = (id, status = "aprovada") => {
    const db = abrirDb(BANCO);
    db.prepare("update characters set is_npc=1, status=? where id=?").run(status, id);
    db.close();
  };
  const npcJor = novoPersonagem(membMestre, "Repórter Um", { prof: "jornalista" }); marcarNpc(npcJor);
  const npcJor2 = novoPersonagem(membMestre, "Repórter Dois", { prof: "jornalista" }); marcarNpc(npcJor2);
  const npcJor3 = novoPersonagem(membMestre, "Repórter Três", { prof: "jornalista" }); marcarNpc(npcJor3);
  const npcJor4 = novoPersonagem(membMestre, "Repórter Quatro", { prof: "jornalista" }); marcarNpc(npcJor4);
  const npcSemProf = novoPersonagem(membMestre, "Sem Profissão", {}); marcarNpc(npcSemProf);
  const npcCom = novoPersonagem(membMestre, "Voz do Povo", {}); marcarNpc(npcCom);
  const npcAmb = novoPersonagem(membMestre, " porta-voz", {}); marcarNpc(npcAmb);
  const pjJor = novoPersonagem(jogadores.jogador1.membershipId, "Repórter PJ", { prof: "jornalista" });

  // órgãos: organA (npcCom prefeito), organB+organC (npcAmb → ambíguo)
  const organA = crypto.randomUUID(), organB = crypto.randomUUID(), organC = crypto.randomUUID();
  {
    const db = abrirDb(BANCO); const agora = Date.now();
    const insOrg = db.prepare("insert into public_organs (id,campaign_id,tipo,nome,sigla,data,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)");
    insOrg.run(organA, campId, "prefeitura", "Prefeitura Alfa", "PFA", "{}", "ativo", agora, agora);
    insOrg.run(organB, campId, "policia", "Polícia Beta", "PPB", "{}", "ativo", agora, agora);
    insOrg.run(organC, campId, "justica", "Justiça Gama", "JTG", "{}", "ativo", agora, agora);
    const insMem = db.prepare("insert into org_members (id,campaign_id,organ_id,character_id,membership_id,cargo,inicio,fim,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)");
    insMem.run(crypto.randomUUID(), campId, organA, npcCom, null, "prefeito", agora, null, "ativo", agora, agora);
    insMem.run(crypto.randomUUID(), campId, organB, npcAmb, null, "delegado", agora, null, "ativo", agora, agora);
    insMem.run(crypto.randomUUID(), campId, organC, npcAmb, null, "juiz", agora, null, "ativo", agora, agora);
    db.close();
  }

  // Fonte pública 1: civil 'ativo' criado pelo mestre → civil.criar confirmado/publica
  const pjAlvo = novoPersonagem(jogadores.jogador1.membershipId, "Pessoa Fato");
  let r = await R("POST", "/civil", {
    cookie: cookieMestre,
    body: { characterId: pjAlvo, nomeCivil: "Fato Público Um", situacao: "ativo" },
  });
  t("setup: mestre cria civil ativo → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const civilId = r.json?.registro?.id;
  const ev1 = eventoDe(civilId);
  t("setup: evento civil.criar existe", !!ev1, JSON.stringify(ev1));
  const eventoRef1 = `civil_registry_event:${ev1.id}`;

  // Fonte pública 2 (para teto isolado de outras pautas)
  const pjAlvo2 = novoPersonagem(jogadores.jogador1.membershipId, "Pessoa Fato Dois");
  r = await R("POST", "/civil", {
    cookie: cookieMestre,
    body: { characterId: pjAlvo2, nomeCivil: "Fato Público Dois", situacao: "ativo" },
  });
  const ev2 = eventoDe(r.json?.registro?.id);
  const eventoRef2 = `civil_registry_event:${ev2.id}`;

  // Fonte restrita: auto-declaração do jogador → registro_pendente → proposto/restrita
  const pjPendente = novoPersonagem(j1.membershipId, "Pessoa Pendente");
  r = await R("POST", "/civil", { cookie: j1.cookie, body: { characterId: pjPendente, nomeCivil: "Pendente X" } });
  t("setup: auto-declaração pendente → 201", r.status === 201, `${r.status}`);
  const evPend = eventoDe(r.json?.registro?.id);
  const eventoRefPend = `civil_registry_event:${evPend.id}`;

  // Fonte sintética p/ dados_insuficientes: evento+timeline confirmada
  // mas entidade desconhecida → composição não sustenta texto.
  const evSint = crypto.randomUUID();
  {
    const db = abrirDb(BANCO); const agora = Date.now();
    db.prepare("insert into civil_registry_events (id,campaign_id,acao,entidade,entidade_id,depois,created_at) values (?,?,?,?,?,?,?)")
      .run(evSint, campId, "civil.criar", "entidade_desconhecida", crypto.randomUUID(), "{}", agora);
    db.prepare("insert into campaign_timeline (id,campaign_id,fonte_tipo,fonte_id,status_canonico,visibilidade,created_at) values (?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, "civil_registry_event", evSint, "confirmado", "publica", agora);
    db.close();
  }
  const eventoRefSint = `civil_registry_event:${evSint}`;

  sec("Criação de pauta — gates de entrada");
  r = await R("POST", "/npc/pautas", { cookie: j1.cookie, body: { eventoRef: eventoRef1, personagemId: npcJor } });
  t("jogador não cria pauta → 403", r.status === 403, String(r.status));
  r = await R("POST", "/npc/pautas", { cookie: cookieMestre, body: { eventoRef: "lixo", personagemId: npcJor } });
  t("eventoRef malformado → 400", r.status === 400, `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("POST", "/npc/pautas", { cookie: cookieMestre, body: { eventoRef: eventoRef1, personagemId: pjJor } });
  t("personagem-jogador → 400 personagem_invalido", r.status === 400 && r.json?.erro === "personagem_invalido", `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("POST", "/npc/pautas", { cookie: cookieMestre, body: { eventoRef: eventoRefPend, personagemId: npcJor } });
  t("fonte restrita (proposto) → rejeitada", r.status === 409 && r.json?.erro === "fonte_nao_publica", `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("POST", "/npc/pautas", { cookie: cookieMestre, body: { eventoRef: "civil_registry_event:" + crypto.randomUUID(), personagemId: npcJor } });
  t("fonte inexistente → 404", r.status === 404 && r.json?.erro === "fonte_inexistente", `${r.status} ${JSON.stringify(r.json)}`);

  sec("Dedupe + teto de coberturas");
  r = await R("POST", "/npc/pautas", { cookie: cookieMestre, body: { eventoRef: eventoRef1, personagemId: npcJor } });
  t("pauta 1 criada → 201 aberta", r.status === 201 && r.json?.pauta?.status === "aberta", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const pauta1 = r.json?.pauta?.id;
  const replay = await R("POST", "/npc/pautas", { cookie: cookieMestre, body: { eventoRef: eventoRef1, personagemId: npcJor } });
  t("replay mesmo {eventoRef,personagemId} → 200 mesma pauta", replay.status === 200 && replay.json?.pauta?.id === pauta1 && replay.json?.replay === true, `${replay.status}`);
  const nPautas = () => comDb(BANCO, (db) => db.prepare("select count(*) n from npc_pautas where campaign_id=? and evento_ref=?").get(campId, eventoRef1).n);
  t("dedupe: exatamente 1 linha no banco", nPautas() === 1, String(nPautas()));

  r = await R("POST", "/npc/pautas", { cookie: cookieMestre, body: { eventoRef: eventoRef1, personagemId: npcJor2 } });
  t("pauta 2 (outro NPC) → 201", r.status === 201, `${r.status}`);
  r = await R("POST", "/npc/pautas", { cookie: cookieMestre, body: { eventoRef: eventoRef1, personagemId: npcJor3 } });
  t("pauta 3 → 201 (TETO=3 atingido)", r.status === 201, `${r.status}`);
  r = await R("POST", "/npc/pautas", { cookie: cookieMestre, body: { eventoRef: eventoRef1, personagemId: npcJor4 } });
  t("4ª cobertura no mesmo fato → 409 teto_coberturas", r.status === 409 && r.json?.erro === "teto_coberturas", `${r.status} ${JSON.stringify(r.json)}`);

  sec("Máquina de estados CAS");
  r = await R("GET", "/npc/pautas", { cookie: cookieMestre });
  t("GET lista pautas da campanha", r.status === 200 && r.json?.pautas?.length === 3, `${r.status} ${JSON.stringify(r.json?.pautas?.length)}`);
  r = await R("POST", `/npc/pautas/${pauta1}/avancar`, { cookie: cookieMestre, body: { para: "pronta" } });
  t("aberta→pronta direto → 409 transicao_invalida", r.status === 409 && r.json?.erro === "transicao_invalida", `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("POST", `/npc/pautas/${pauta1}/publicar`, { cookie: cookieMestre, body: {} });
  t("publicar pauta aberta → 409 estado_invalido", r.status === 409 && r.json?.erro === "estado_invalido", `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("POST", `/npc/pautas/${pauta1}/avancar`, { cookie: cookieMestre, body: { para: "em_apuracao" } });
  t("aberta→em_apuracao → 200", r.status === 200 && r.json?.pauta?.status === "em_apuracao", `${r.status}`);
  r = await R("POST", `/npc/pautas/${pauta1}/avancar`, { cookie: cookieMestre, body: { para: "em_apuracao" } });
  t("transição repetida → 409", r.status === 409, `${r.status}`);
  r = await R("POST", `/npc/pautas/${pauta1}/avancar`, { cookie: cookieMestre, body: { para: "pronta" } });
  t("em_apuracao→pronta → 200", r.status === 200 && r.json?.pauta?.status === "pronta", `${r.status}`);

  sec("Publicação atômica — reportagem com fonte tipada");
  r = await R("POST", `/npc/pautas/${pauta1}/publicar`, { cookie: cookieMestre, body: {} });
  t("publicar pauta pronta → 201", r.status === 201 && r.json?.pauta?.status === "publicada", `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const pubId = r.json?.pauta?.publicacaoId;
  t("pauta carrega publicacaoId", !!pubId, String(pubId));
  {
    const db = abrirDb(BANCO);
    const pub = db.prepare("select origem,status,natureza,autor_conta_id,personagem_id,fonte_ref,orgao_emissor_id,corrige_publicacao_id from internet_publicacoes where id=?").get(pubId);
    t("publicação: origem=npc, natureza=reportagem, autorContaId NULL", pub?.origem === "npc" && pub?.natureza === "reportagem" && pub?.autor_conta_id === null, JSON.stringify(pub));
    t("publicação: personagemId=autor NPC + fonteRef=npc_pauta:<id>", pub?.personagem_id === npcJor && pub?.fonte_ref === `npc_pauta:${pauta1}`, JSON.stringify(pub));
    t("reportagem SEM órgão emissor", pub?.orgao_emissor_id === null, String(pub?.orgao_emissor_id));
    const fonte = db.prepare("select fonte_tipo,fonte_id from internet_publicacao_fontes where publicacao_id=?").all(pubId);
    t("vínculo tipado civil_registry_event gravado", fonte.length === 1 && fonte[0].fonte_tipo === "civil_registry_event" && fonte[0].fonte_id === ev1.id, JSON.stringify(fonte));
    const mem = db.prepare("select canal,confianca,fonte_tipo,fonte_id,desatualizado_em from npc_memoria where campaign_id=? and character_id=?").all(campId, npcJor);
    t("memória 'investigou' só do autor, certeza, vigente", mem.length === 1 && mem[0].canal === "investigou" && mem[0].confianca === "certeza" && mem[0].fonte_id === ev1.id && mem[0].desatualizado_em === null, JSON.stringify(mem));
    const audit = db.prepare("select detail from audit_logs where action='npc_pauta.publicar'").get();
    const det = JSON.parse(audit?.detail ?? "{}");
    t("audit marca composição automática (sem edição do mestre)", det.edicaoEditorialMestre === false && det.publicacaoId === pubId, audit?.detail);
    const transicoes = db.prepare("select detail from audit_logs where action='npc_pauta.transicao' and json_extract(detail,'$.pautaId')=? order by created_at").all(pauta1);
    t("trilha append-only de transições (criar+avancar+publicar)", transicoes.length >= 3, String(transicoes.length));
    db.close();
  }
  const replayPub = await R("POST", `/npc/pautas/${pauta1}/publicar`, { cookie: cookieMestre, body: {} });
  t("replay publicar → 200 mesma publicação, sem duplicar",
    replayPub.status === 200 && replayPub.json?.pauta?.publicacaoId === pubId
      && replayPub.json?.replay === true
      && comDb(BANCO, (db) => db.prepare("select count(*) n from internet_publicacoes where campaign_id=? and fonte_ref=?").get(campId, `npc_pauta:${pauta1}`).n) === 1,
    `${replayPub.status} ${JSON.stringify(replayPub.json).slice(0, 160)}`);

  sec("Edição editorial do mestre + composição insuficiente");
  // pauta2 (npcJor2) avança e publica com texto do mestre
  const pauta2 = comDb(BANCO, (db) => db.prepare("select id from npc_pautas where campaign_id=? and evento_ref=? and personagem_id=?").get(campId, eventoRef1, npcJor2).id);
  await R("POST", `/npc/pautas/${pauta2}/avancar`, { cookie: cookieMestre, body: { para: "em_apuracao" } });
  await R("POST", `/npc/pautas/${pauta2}/avancar`, { cookie: cookieMestre, body: { para: "pronta" } });
  r = await R("POST", `/npc/pautas/${pauta2}/publicar`, { cookie: cookieMestre, body: { titulo: "Título do Mestre", corpo: "Texto editorial do mestre." } });
  t("publicar com texto do mestre → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  {
    const db = abrirDb(BANCO);
    const audit = db.prepare("select detail from audit_logs where action='npc_pauta.publicar' order by created_at desc limit 1").get();
    const det = JSON.parse(audit?.detail ?? "{}");
    t("audit marca edicaoEditorialMestre=true", det.edicaoEditorialMestre === true, audit?.detail);
    const pub = db.prepare("select titulo, corpo from internet_publicacoes where id=?").get(r.json?.pauta?.publicacaoId);
    t("texto do mestre persistido na publicação", pub?.titulo === "Título do Mestre" && pub?.corpo === "Texto editorial do mestre.", JSON.stringify(pub));
    db.close();
  }
  // dados_insuficientes: fonte sintética com entidade desconhecida
  r = await R("POST", "/npc/pautas", { cookie: cookieMestre, body: { eventoRef: eventoRefSint, personagemId: npcJor } });
  const pautaSint = r.json?.pauta?.id;
  t("pauta sobre fonte sintética criada", r.status === 201 && !!pautaSint, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  await R("POST", `/npc/pautas/${pautaSint}/avancar`, { cookie: cookieMestre, body: { para: "em_apuracao" } });
  await R("POST", `/npc/pautas/${pautaSint}/avancar`, { cookie: cookieMestre, body: { para: "pronta" } });
  r = await R("POST", `/npc/pautas/${pautaSint}/publicar`, { cookie: cookieMestre, body: {} });
  t("fonte sem campos públicos → 409 dados_insuficientes", r.status === 409 && r.json?.erro === "dados_insuficientes", `${r.status} ${JSON.stringify(r.json)}`);
  t("pauta insuficiente NÃO marcada publicada",
    comDb(BANCO, (db) => db.prepare("select status from npc_pautas where id=?").get(pautaSint).status) === "pronta");
  t("sem publicação parcial de dados_insuficientes",
    comDb(BANCO, (db) => db.prepare("select count(*) n from internet_publicacoes where campaign_id=? and fonte_ref=?").get(campId, `npc_pauta:${pautaSint}`).n) === 0);

  sec("Gate de ofício revalidado na tx (TOCTOU)");
  // npcSemProf: pauta criada (gate de criação não exige profissão),
  // avança até pronta, publicação deve falhar sem deixar nada.
  r = await R("POST", "/npc/pautas", { cookie: cookieMestre, body: { eventoRef: eventoRef2, personagemId: npcSemProf } });
  const pautaSemProf = r.json?.pauta?.id;
  t("pauta de NPC sem profissão criada (gate é da publicação)", r.status === 201 && !!pautaSemProf, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  await R("POST", `/npc/pautas/${pautaSemProf}/avancar`, { cookie: cookieMestre, body: { para: "em_apuracao" } });
  await R("POST", `/npc/pautas/${pautaSemProf}/avancar`, { cookie: cookieMestre, body: { para: "pronta" } });
  r = await R("POST", `/npc/pautas/${pautaSemProf}/publicar`, { cookie: cookieMestre, body: {} });
  t("publicar sem profissao:jornalista → 409 profissao_jornalista_obrigatoria", r.status === 409 && r.json?.erro === "profissao_jornalista_obrigatoria", `${r.status} ${JSON.stringify(r.json)}`);
  t("rollback total: pauta segue pronta, zero publicação/memória",
    comDb(BANCO, (db) => db.prepare("select status from npc_pautas where id=?").get(pautaSemProf).status) === "pronta"
      && comDb(BANCO, (db) => db.prepare("select count(*) n from internet_publicacoes where personagem_id=?").get(npcSemProf).n) === 0
      && comDb(BANCO, (db) => db.prepare("select count(*) n from npc_memoria where character_id=?").get(npcSemProf).n) === 0);

  sec("Comunicado — órgão emissor persistido + ambiguidade");
  r = await R("POST", "/npc/pautas", { cookie: cookieMestre, body: { eventoRef: eventoRef2, personagemId: npcCom } });
  const pautaCom = r.json?.pauta?.id;
  await R("POST", `/npc/pautas/${pautaCom}/avancar`, { cookie: cookieMestre, body: { para: "em_apuracao" } });
  await R("POST", `/npc/pautas/${pautaCom}/avancar`, { cookie: cookieMestre, body: { para: "pronta" } });
  r = await R("POST", `/npc/pautas/${pautaCom}/publicar`, { cookie: cookieMestre, body: { natureza: "comunicado" } });
  t("comunicado com vínculo único → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  {
    const db = abrirDb(BANCO);
    const pub = db.prepare("select natureza,orgao_emissor_id from internet_publicacoes where id=?").get(r.json?.pauta?.publicacaoId);
    t("orgao_emissor_id persistido = organA", pub?.natureza === "comunicado" && pub?.orgao_emissor_id === organA, JSON.stringify(pub));
    db.close();
  }
  // ambiguidade: npcAmb tem 2 vínculos ativos
  r = await R("POST", "/npc/pautas", { cookie: cookieMestre, body: { eventoRef: eventoRef2, personagemId: npcAmb } });
  const pautaAmb = r.json?.pauta?.id;
  await R("POST", `/npc/pautas/${pautaAmb}/avancar`, { cookie: cookieMestre, body: { para: "em_apuracao" } });
  await R("POST", `/npc/pautas/${pautaAmb}/avancar`, { cookie: cookieMestre, body: { para: "pronta" } });
  r = await R("POST", `/npc/pautas/${pautaAmb}/publicar`, { cookie: cookieMestre, body: { natureza: "comunicado" } });
  t("2 vínculos sem seleção → 409 orgao_ambiguo", r.status === 409 && r.json?.erro === "orgao_ambiguo", `${r.status} ${JSON.stringify(r.json)}`);
  t("ambiguidade não deixa publicação órfã",
    comDb(BANCO, (db) => db.prepare("select count(*) n from internet_publicacoes where personagem_id=?").get(npcAmb).n) === 0);
  r = await R("POST", `/npc/pautas/${pautaAmb}/publicar`, { cookie: cookieMestre, body: { natureza: "comunicado", orgaoId: organB } });
  t("com orgaoId explícito do vínculo → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  {
    const db = abrirDb(BANCO);
    const pub = db.prepare("select orgao_emissor_id from internet_publicacoes where id=?").get(r.json?.pauta?.publicacaoId);
    t("emissor persistido = organB (o escolhido, nunca o primeiro)", pub?.orgao_emissor_id === organB, String(pub?.orgao_emissor_id));
    db.close();
  }

  sec("Feed público — fonte segura + selo institucional");
  {
    const feed = await R("GET", "/internet/publicacoes?origem=npc", { cookie: cookieMestre });
    const item = feed.json?.publicacoes?.find((p) => p.id === pubId);
    t("feed lista reportagem NPC", !!item, JSON.stringify(feed.json).slice(0, 160));
    t("autor diegético npc", item?.autor?.modo === "npc" && item?.autor?.nome === "Repórter Um", JSON.stringify(item?.autor));
    t("feed expõe fonte segura (tipo+rótulo+data, sem conteúdo do ato)",
      Array.isArray(item?.fontes) && item.fontes.length === 1
        && item.fontes[0].fonteTipo === "civil_registry_event"
        && typeof item.fontes[0].rotulo === "string" && item.fontes[0].rotulo.length > 0
        && !!item.fontes[0].ocorridoEm
        && !("fonteId" in item.fontes[0]) && !("id" in item.fontes[0]),
      JSON.stringify(item?.fontes));
    const comPub = feed.json?.publicacoes?.find((p) => p.natureza === "comunicado" && p.autor?.nome === "Voz do Povo");
    t("comunicado exibe selo do órgão emissor", comPub?.orgaoEmissor?.nome === "Prefeitura Alfa", JSON.stringify(comPub?.orgaoEmissor));
    const det = await R("GET", `/internet/publicacoes/${pubId}`, { cookie: cookieMestre });
    const dp = det.json?.publicacao;
    t("detalhe expõe fontes seguras", Array.isArray(dp?.fontes) && dp.fontes[0]?.fonteTipo === "civil_registry_event", JSON.stringify(dp?.fontes));
  }

  // ================= FASE B — serviço in-process (servidor fora) =================
  await encerrarServidor(proc);
  proc = null;
  process.env.MESTRE_BANCO = BANCO;
  process.env.MESTRE_STATE_DIR = join(DIR, "state-externo");
  process.env.MESTRE_BACKUPS = join(DIR, "bks");
  const { publicarComoNpc } = await import("./servidor/dist/lib/internet-npc.js");

  sec("Serviço — fonte tipada e idempotência (defesa em profundidade)");
  let r2 = await publicarComoNpc({
    campaignId: campId, characterId: npcJor, titulo: "T", corpo: "corpo ok",
    fonteRef: "svc:sem-fonte",
  });
  t("sem fonte → rejeitado no núcleo (Dono 7264445133: fonte tipada obrigatória)", r2.ok === false && r2.codigo === "fonte_obrigatoria", JSON.stringify(r2));
  r2 = await publicarComoNpc({
    campaignId: campId, characterId: npcJor, titulo: "T", corpo: "corpo ok",
    fonteRef: "svc:fonte-invalida", fonte: { fonteTipo: "internet_publicacao", fonteId: pubId },
  });
  t("fonteTipo=publicação → fonte_tipo_invalido (publicação nunca é fonte)", r2.ok === false && r2.codigo === "fonte_tipo_invalido", JSON.stringify(r2));
  r2 = await publicarComoNpc({
    campaignId: campId, characterId: npcJor, titulo: "T", corpo: "corpo ok",
    fonteRef: "svc:fonte-404", fonte: { fonteTipo: "civil_registry_event", fonteId: crypto.randomUUID() },
  });
  t("fonte inexistente → fonte_inexistente", r2.ok === false && r2.codigo === "fonte_inexistente", JSON.stringify(r2));
  r2 = await publicarComoNpc({
    campaignId: campId, characterId: npcJor, titulo: "T", corpo: "corpo ok",
    fonteRef: "svc:fonte-restrita", fonte: { fonteTipo: "civil_registry_event", fonteId: evPend.id },
  });
  t("fonte restrita/pendente → fonte_nao_publica", r2.ok === false && r2.codigo === "fonte_nao_publica", JSON.stringify(r2));
  // cross-campaign: evento de OUTRA campanha não resolve (IDOR B2)
  {
    const db = abrirDb(BANCO); const agora = Date.now();
    const campB = crypto.randomUUID();
    db.prepare("insert into campaigns (id,name,owner_id,status,settings,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(campB, "Campanha B solta", adminId, "andamento", "{}", agora, agora);
    const evB = crypto.randomUUID();
    db.prepare("insert into civil_registry_events (id,campaign_id,acao,entidade,entidade_id,depois,created_at) values (?,?,?,?,?,?,?)")
      .run(evB, campB, "civil.criar", "civil_record", crypto.randomUUID(), "{}", agora);
    db.prepare("insert into campaign_timeline (id,campaign_id,fonte_tipo,fonte_id,status_canonico,visibilidade,created_at) values (?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campB, "civil_registry_event", evB, "confirmado", "publica", agora);
    db.close();
    r2 = await publicarComoNpc({
      campaignId: campId, characterId: npcJor, titulo: "T", corpo: "corpo ok",
      fonteRef: "svc:cross-camp", fonte: { fonteTipo: "civil_registry_event", fonteId: evB },
    });
    t("fonte de outra campanha → fonte_inexistente (IDOR)", r2.ok === false && r2.codigo === "fonte_inexistente", JSON.stringify(r2));
  }
  // idempotência do serviço: mesma fonteRef → replay
  r2 = await publicarComoNpc({
    campaignId: campId, characterId: npcJor, titulo: "T", corpo: "corpo ok",
    fonteRef: "svc:idem-1", fonte: { fonteTipo: "civil_registry_event", fonteId: ev1.id },
  });
  const pubIdem = r2.publicacaoId;
  r2 = await publicarComoNpc({
    campaignId: campId, characterId: npcJor, titulo: "T2", corpo: "corpo diferente",
    fonteRef: "svc:idem-1", fonte: { fonteTipo: "civil_registry_event", fonteId: ev1.id },
  });
  t("replay mesma fonteRef → mesma publicação (replay=true)", r2.ok === true && r2.publicacaoId === pubIdem && r2.replay === true, JSON.stringify(r2));
  t("replay não duplica linha",
    comDb(BANCO, (db) => db.prepare("select count(*) n from internet_publicacoes where campaign_id=? and fonte_ref='svc:idem-1'").get(campId).n) === 1);

  sec("Correção — aciclicidade por traversal completo");
  // cadeia legítima: pubA corrige pubB
  const pubA = crypto.randomUUID();
  {
    const db = abrirDb(BANCO); const agora = Date.now();
    const ins = db.prepare("insert into internet_publicacoes (id,campaign_id,tipo,titulo,corpo,formato,status,visibilidade,autor_modo,origem,natureza,fonte_ref,personagem_id,publicado_em,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
    ins.run(pubA, campId, "noticia", "Base", "corpo", "markdown-subset", "publicado", "campanha", "identificado", "npc", "reportagem", "svc:base", npcJor, agora, agora, agora);
    ins.run(crypto.randomUUID(), campId, "noticia", "C1", "corpo", "markdown-subset", "publicado", "campanha", "identificado", "npc", "correcao", "svc:c1", npcJor, agora, agora, agora);
    db.close();
  }
  r2 = await publicarComoNpc({
    campaignId: campId, characterId: npcJor, titulo: "Corrige", corpo: "texto corrigido",
    fonteRef: "svc:corrige-ok",
    corrigePublicacaoId: crypto.randomUUID(),
    fonte: { fonteTipo: "civil_registry_event", fonteId: ev1.id },
  });
  t("alvo de correção inexistente → correcao_alvo_inexistente", r2.ok === false && r2.codigo === "correcao_alvo_inexistente", JSON.stringify(r2));
  // ciclo plantado via SQL: X→Y→Z→X
  const cycX = crypto.randomUUID(), cycY = crypto.randomUUID(), cycZ = crypto.randomUUID();
  {
    const db = abrirDb(BANCO); const agora = Date.now();
    const ins = db.prepare("insert into internet_publicacoes (id,campaign_id,tipo,titulo,corpo,formato,status,visibilidade,autor_modo,origem,natureza,fonte_ref,personagem_id,corrige_publicacao_id,publicado_em,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
    ins.run(cycX, campId, "noticia", "X", "c", "markdown-subset", "publicado", "campanha", "identificado", "npc", "correcao", "svc:cx", npcJor, null, agora, agora, agora);
    ins.run(cycY, campId, "noticia", "Y", "c", "markdown-subset", "publicado", "campanha", "identificado", "npc", "correcao", "svc:cy", npcJor, null, agora, agora, agora);
    ins.run(cycZ, campId, "noticia", "Z", "c", "markdown-subset", "publicado", "campanha", "identificado", "npc", "correcao", "svc:cz", npcJor, null, agora, agora, agora);
    const upd = db.prepare("update internet_publicacoes set corrige_publicacao_id=? where id=?");
    upd.run(cycY, cycX); upd.run(cycZ, cycY); upd.run(cycX, cycZ);
    db.close();
  }
  r2 = await publicarComoNpc({
    campaignId: campId, characterId: npcJor, titulo: "Nova", corpo: "texto",
    fonteRef: "svc:corrige-ciclo", corrigePublicacaoId: cycX,
    fonte: { fonteTipo: "civil_registry_event", fonteId: ev1.id },
  });
  t("vínculo apontando p/ cadeia cíclica → correcao_ciclica (3+ nós)", r2.ok === false && r2.codigo === "correcao_ciclica", JSON.stringify(r2));
  // cadeia sadia: nova correção de pubA (que não tem corrige) → ok
  r2 = await publicarComoNpc({
    campaignId: campId, characterId: npcJor, titulo: "Corrige base", corpo: "texto corrigido",
    fonteRef: "svc:corrige-base", corrigePublicacaoId: pubA,
    fonte: { fonteTipo: "civil_registry_event", fonteId: ev1.id },
  });
  t("correção em cadeia sadia → publica com corrige_publicacao_id", r2.ok === true, JSON.stringify(r2));
  {
    const db = abrirDb(BANCO);
    const row = db.prepare("select corrige_publicacao_id from internet_publicacoes where id=?").get(r2.publicacaoId);
    t("corrige_publicacao_id persistido", row?.corrige_publicacao_id === pubA, JSON.stringify(row));
    db.close();
  }

  sec("TOCTOU — mandato revogado entre gate e escrita");
  // npcCom perde o vínculo oficial → comunicado deve falhar na tx
  {
    const db = abrirDb(BANCO); const agora = Date.now();
    db.prepare("update org_members set status='exonerado', fim=? where campaign_id=? and character_id=? and organ_id=?")
      .run(agora, campId, npcCom, organA);
    // evento civil da exoneração (manter trilha coerente)
    db.prepare("insert into civil_registry_events (id,campaign_id,organ_id,acao,entidade,entidade_id,antes,depois,created_at) values (?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, organA, "orgao.exonerar", "org_member", crypto.randomUUID(), "{}", "{}", agora);
    db.close();
  }
  r2 = await publicarComoNpc({
    campaignId: campId, characterId: npcCom, natureza: "comunicado",
    titulo: "Edital", corpo: "corpo", fonteRef: "svc:sem-mandato", orgaoId: organA,
  });
  t("mandato revogado → vinculo_oficial_obrigatorio", r2.ok === false && r2.codigo === "vinculo_oficial_obrigatorio", JSON.stringify(r2));

  const { fecharBanco } = await import("./servidor/dist/db/index.js");
  fecharBanco();

  // ================= FASE C — servidor de volta p/ checagem final =================
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  r = await R("GET", "/npc/pautas?status=publicada", { cookie: cookieMestre });
  t("pautas publicadas listadas", r.status === 200 && r.json?.pautas?.length === 4, `${r.status} ${JSON.stringify(r.json?.pautas?.map((p) => p.status))}`);
  r = await R("GET", `/npcs/${npcJor}/memoria`, { cookie: cookieMestre });
  const mems = r.json?.memoria ?? [];
  t("memória do autor: 1 investigou (fato) — publicações de serviço não memorizam",
    mems.filter((m) => m.canal === "investigou").length === 1, JSON.stringify(mems.map((m) => m.canal)));

  console.log(`\n=== ${pass} ok / ${fail} falhas ===`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
