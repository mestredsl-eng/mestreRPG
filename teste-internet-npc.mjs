// 1.1.3 (#411) — executor interno de publicação Internet por NPC.
// Contrato Dono 13:51: ator tipado {tipo:'npc'} SEM conta/usuário/sessão;
// publicação server-side com personagemId + autorContaId NULL +
// origem='npc' + fonteRef obrigatória; gate de ofício diegético
// (ehJornalistaD8 p/ notícia, org_members ativo p/ comunicado).
// Fase A: fixtures via HTTP+banco. Fase B: servidor fora do ar (libera
// a trava de instância) → importar dist/lib/internet-npc.js com
// MESTRE_BANCO → exercitar o serviço in-process. Fase C: servidor de
// volta → prova do feed público e das guardas de escrita.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, comDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("internet-npc");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;
let svc; // módulo internet-npc importado na fase B

try {
  // ================= FASE A — fixtures =================
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores, novoPersonagem, membMestre } = c;
  const j1 = jogadores.jogador1;

  // ruleset: profissao:jornalista + gate de conta (perícia/comp/tec/item)
  // + campos na estrutura — mesmo padrão das suítes FILHO.
  {
    const db = abrirDb(BANCO); const agora = Date.now();
    const rs = db.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
    const ins = db.prepare("insert or ignore into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,'{}',?,?)");
    for (const [kind, key, name] of [
      ["profissao", "jornalista", "Jornalista"], ["profissao", "medico", "Médico"],
      ["pericia", "computador", "Computador"], ["conhecimento", "tecnologia", "Tecnologia"],
      ["item", "notebook", "Notebook"],
    ]) ins.run(crypto.randomUUID(), rs.id, kind, key, name, null, null, agora, agora);
    const ver = db.prepare("select id, structure from sheet_versions order by created_at desc limit 1").get();
    const est = JSON.parse(ver.structure);
    if (!est.secoes[0].campos.some((x) => x.id === "prof")) {
      est.secoes[0].campos.push(
        { id: "comp", label: "Computador", tipo: "inteiro", regra: { kind: "pericia", key: "computador" } },
        { id: "tec", label: "Tecnologia", tipo: "inteiro", regra: { kind: "conhecimento", key: "tecnologia" } },
        { id: "prof", label: "Profissão", tipo: "selecao_unica", regraKind: "profissao" });
      db.prepare("update sheet_versions set structure=? where id=?").run(JSON.stringify(est), ver.id);
    }
    db.close();
  }

  const marcarNpc = (id, status = "aprovada") => {
    const db = abrirDb(BANCO);
    db.prepare("update characters set is_npc=1, status=? where id=?").run(status, id);
    db.close();
  };

  const npcJor = novoPersonagem(membMestre, "Repórter NPC", { prof: "jornalista" }); marcarNpc(npcJor);
  const npcCom = novoPersonagem(membMestre, "Voz do Povo", {}); marcarNpc(npcCom);
  const npcRasc = novoPersonagem(membMestre, "NPC Rascunho", { prof: "jornalista" }); marcarNpc(npcRasc, "rascunho");
  const npcSemProf = novoPersonagem(membMestre, "NPC Sem Prof", {}); marcarNpc(npcSemProf);
  const pjJor = novoPersonagem(jogadores.jogador1.membershipId, "Repórter PJ", { prof: "jornalista" }); // is_npc=0
  const pjChar = novoPersonagem(jogadores.jogador1.membershipId, "Denunciante", { comp: 3, tec: 3 });
  { // elegibilidade de conta: perícia computação + conhecimento tecnologia + item notebook
    const db = abrirDb(BANCO); const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), pjChar, "Notebook", 1, null, "equipamento", "mochila", "novo", 1.5,
        JSON.stringify({ regra: { kind: "item", key: "notebook" } }), agora, agora);
    db.close();
  }
  const contasAntes = comDb(BANCO, (db) => db.prepare("select count(*) n from internet_accounts").get().n);
  const usuariosAntes = comDb(BANCO, (db) => db.prepare("select count(*) n from users").get().n);

  // órgão + vínculo oficial ativo do npcCom (titular); npcSemProf ganha
  // só 'vice' num segundo órgão (cargo reservado — não porta-voz).
  const organId = crypto.randomUUID(), organVice = crypto.randomUUID();
  {
    const db = abrirDb(BANCO); const agora = Date.now();
    const insOrg = db.prepare("insert into public_organs (id,campaign_id,tipo,nome,sigla,data,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)");
    insOrg.run(organId, campId, "prefeitura", "Prefeitura de Teste", "PMT", "{}", "ativo", agora, agora);
    insOrg.run(organVice, campId, "policia", "Polícia de Teste", "PCT", "{}", "ativo", agora, agora);
    const insMem = db.prepare("insert into org_members (id,campaign_id,organ_id,character_id,membership_id,cargo,inicio,fim,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)");
    insMem.run(crypto.randomUUID(), campId, organId, npcCom, null, "prefeito", agora, null, "ativo", agora, agora);
    insMem.run(crypto.randomUUID(), campId, organVice, npcSemProf, null, "vice", agora, null, "ativo", agora, agora);
    db.close();
  }

  // Fonte tipada válida exigida pelo serviço (Dono 7264445133): evento
  // civil confirmado+público na timeline — publicação NPC sem fonte
  // tipada é rejeitada no núcleo.
  const evOkFonte = crypto.randomUUID();
  {
    const db = abrirDb(BANCO); const agora = Date.now();
    db.prepare("insert into civil_registry_events (id,campaign_id,acao,entidade,entidade_id,depois,created_at) values (?,?,?,?,?,?,?)")
      .run(evOkFonte, campId, "civil.criar", "civil_record", crypto.randomUUID(), "{}", agora);
    db.prepare("insert into campaign_timeline (id,campaign_id,fonte_tipo,fonte_id,status_canonico,visibilidade,created_at) values (?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, "civil_registry_event", evOkFonte, "confirmado", "publica", agora);
    db.close();
  }
  const FONTE_OK = { fonteTipo: "civil_registry_event", fonteId: evOkFonte };

  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  // ================= FASE B — serviço in-process =================
  await encerrarServidor(proc);
  proc = null;
  process.env.MESTRE_BANCO = BANCO;
  process.env.MESTRE_STATE_DIR = join(DIR, "state-externo");
  process.env.MESTRE_BACKUPS = join(DIR, "bks");
  svc = await import("./servidor/dist/lib/internet-npc.js");
  const pub = svc.publicarComoNpc;

  sec("Validações de entrada");
  let r = await pub({ campaignId: campId, characterId: npcJor, titulo: "", corpo: "x", fonteRef: "f1" });
  t("título vazio → titulo_invalido", r.ok === false && r.codigo === "titulo_invalido", JSON.stringify(r));
  r = await pub({ campaignId: campId, characterId: npcJor, titulo: "T", corpo: "x", fonteRef: "" });
  t("fonteRef vazia → fonte_ref_obrigatoria", r.ok === false && r.codigo === "fonte_ref_obrigatoria", JSON.stringify(r));
  r = await pub({ campaignId: campId, characterId: npcJor, titulo: "T", corpo: "<script>alert(1)</script>", fonteRef: "f1" });
  t("HTML no corpo → html_nao_permitido", r.ok === false && r.codigo === "html_nao_permitido", JSON.stringify(r));
  r = await pub({ campaignId: campId, characterId: npcJor, titulo: "T", corpo: "javascript:alert(1)", fonteRef: "f1" });
  t("esquema proibido → esquema_nao_permitido", r.ok === false && r.codigo === "esquema_nao_permitido", JSON.stringify(r));
  r = await pub({ campaignId: campId, characterId: npcJor, titulo: "T", corpo: "# Título proibido", fonteRef: "f1" });
  t("heading fora do subconjunto → heading_fora_do_subconjunto", r.ok === false && r.codigo === "heading_fora_do_subconjunto", JSON.stringify(r));
  r = await pub({ campaignId: campId, characterId: npcJor, natureza: "fato", titulo: "T", corpo: "x", fonteRef: "f1" });
  t("natureza fora do MVP (fato) → natureza_invalida", r.ok === false && r.codigo === "natureza_invalida", JSON.stringify(r));

  sec("Elegibilidade do ator NPC");
  r = await pub({ campaignId: campId, characterId: pjJor, titulo: "T", corpo: "corpo", fonteRef: "f1" });
  t("personagem-jogador (is_npc=0) → rejeitado", r.ok === false && r.codigo === "personagem_inexistente_ou_nao_npc", JSON.stringify(r));
  r = await pub({ campaignId: campId, characterId: crypto.randomUUID(), titulo: "T", corpo: "corpo", fonteRef: "f1" });
  t("personagem inexistente → rejeitado", r.ok === false && r.codigo === "personagem_inexistente_ou_nao_npc", JSON.stringify(r));
  r = await pub({ campaignId: campId, characterId: npcRasc, titulo: "T", corpo: "corpo", fonteRef: "f1" });
  t("NPC rascunho → npc_nao_aprovado", r.ok === false && r.codigo === "npc_nao_aprovado", JSON.stringify(r));
  r = await pub({ campaignId: campId, characterId: npcSemProf, titulo: "T", corpo: "corpo", fonteRef: "f1" });
  t("notícia sem profissao:jornalista → profissao_jornalista_obrigatoria", r.ok === false && r.codigo === "profissao_jornalista_obrigatoria", JSON.stringify(r));

  sec("Publicação notícia (jornalista)");
  r = await pub({ campaignId: campId, characterId: npcJor, titulo: "Câmara aprova verba", corpo: "A Câmara aprovou...", fonteRef: "npc_pauta:001", fonte: FONTE_OK });
  t("NPC jornalista publica notícia", r.ok === true && !!r.publicacaoId, JSON.stringify(r));
  const pubNoticia = r.publicacaoId;
  {
    const db = abrirDb(BANCO);
    const row = db.prepare("select origem,status,tipo,natureza,autor_conta_id,personagem_id,fonte_ref,publicado_em from internet_publicacoes where id=?").get(pubNoticia);
    t("linha: origem='npc', status='publicado'", row?.origem === "npc" && row?.status === "publicado", JSON.stringify(row));
    t("linha: natureza='reportagem' persistida (não só audit)", row?.natureza === "reportagem", String(row?.natureza));
    t("linha: autorContaId NULL + personagemId do NPC", row?.autor_conta_id === null && row?.personagem_id === npcJor, JSON.stringify(row));
    // #411 editorial: fonteRef é a chave estável crua do caller
    // (idempotência UNIQUE parcial) — sem prefixo derivado.
    t("linha: fonteRef persistida crua (chave de idempotência)", row?.fonte_ref === "npc_pauta:001", String(row?.fonte_ref));
    const audit = db.prepare("select action, actor_id, detail from audit_logs where action='internet.publicacao_npc'").get();
    t("audit_logs registra publicação NPC (actor NULL)", !!audit && audit.actor_id === null, JSON.stringify(audit));
    const det = JSON.parse(audit?.detail ?? "{}");
    t("audit detail carrega publicacaoId+characterId", det.publicacaoId === pubNoticia && det.characterId === npcJor, audit?.detail);
    db.close();
  }
  {
    const db = abrirDb(BANCO);
    const nContas = db.prepare("select count(*) n from internet_accounts").get().n;
    const nUsers = db.prepare("select count(*) n from users").get().n;
    const nSess = db.prepare("select count(*) n from auth_sessions").get().n;
    t("NPC NÃO ganhou conta/usuário/sessão", nContas === contasAntes && nUsers === usuariosAntes, `contas ${nContas}vs${contasAntes} users ${nUsers}vs${usuariosAntes}`);
    db.close();
  }

  sec("Publicação comunicado (órgão)");
  r = await pub({ campaignId: campId, characterId: npcCom, natureza: "comunicado", titulo: "Edital 01", corpo: "Fica o órgão notificado...", fonteRef: "orgao:edital:01", orgaoId: organId, fonte: FONTE_OK });
  t("NPC com mandato publica comunicado", r.ok === true && !!r.publicacaoId, JSON.stringify(r));
  const pubComunicado = r.publicacaoId;
  r = await pub({ campaignId: campId, characterId: npcJor, natureza: "comunicado", titulo: "X", corpo: "y", fonteRef: "f", orgaoId: organId });
  t("comunicado sem vínculo oficial → vinculo_oficial_obrigatorio", r.ok === false && r.codigo === "vinculo_oficial_obrigatorio", JSON.stringify(r));
  r = await pub({ campaignId: campId, characterId: npcCom, natureza: "comunicado", titulo: "X", corpo: "y", fonteRef: "f", orgaoId: organVice });
  t("orgaoId divergente do mandato → vinculo_oficial_obrigatorio", r.ok === false && r.codigo === "vinculo_oficial_obrigatorio", JSON.stringify(r));
  r = await pub({ campaignId: campId, characterId: npcSemProf, natureza: "comunicado", titulo: "X", corpo: "y", fonteRef: "f", orgaoId: organVice });
  t("cargo 'vice' (reservado) NÃO autoriza porta-voz", r.ok === false && r.codigo === "vinculo_oficial_obrigatorio", JSON.stringify(r));
  {
    const db = abrirDb(BANCO);
    const row = db.prepare("select origem,natureza,personagem_id from internet_publicacoes where id=?").get(pubComunicado);
    t("comunicado gravado como origem='npc' + natureza='comunicado'", row?.origem === "npc" && row?.natureza === "comunicado" && row?.personagem_id === npcCom, JSON.stringify(row));
    db.close();
  }

  // ================= FASE C — feed público + guardas HTTP =================
  // libera a trava de instância do getDb() in-process antes de subir o servidor
  const { fecharBanco } = await import("./servidor/dist/db/index.js");
  fecharBanco();
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);

  // leitor precisa de conta Internet autorizada (ou ser mestre) — cria
  // a conta do denunciante ANTES das leituras do feed público.
  const acc = await R("POST", "/internet/account", { cookie: j1.cookie, body: { characterId: pjChar, handle: "denuncia.npc" } });
  t("jogador cria conta p/ leitura+denúncia (setup)", acc.status === 201 || acc.status === 200, `status=${acc.status} ${JSON.stringify(acc.json).slice(0, 160)}`);

  sec("Feed público — autoria diegética NPC");
  let feed = await R("GET", "/internet/publicacoes?tipo=noticia", { cookie: j1.cookie });
  const itemN = feed.json?.publicacoes?.find((p) => p.id === pubNoticia);
  t("feed lista publicação NPC", !!itemN, JSON.stringify(feed.json).slice(0, 200));
  t("autor expõe {modo:'npc', nome do personagem}", itemN?.autor?.modo === "npc" && itemN?.autor?.nome === "Repórter NPC", JSON.stringify(itemN?.autor));
  t("feed NÃO vaza ids internos do autor", itemN && !("autorContaId" in itemN) && !("accountId" in (itemN.autor ?? {})), JSON.stringify(itemN?.autor));
  const itemC = feed.json?.publicacoes?.find((p) => p.id === pubComunicado);
  t("comunicado NPC também no feed com autoria npc", itemC?.autor?.modo === "npc" && itemC?.autor?.nome === "Voz do Povo", JSON.stringify(itemC?.autor));
  t("feed expõe natureza (reportagem×comunicado distinguíveis)", itemN?.natureza === "reportagem" && itemC?.natureza === "comunicado", `${itemN?.natureza}/${itemC?.natureza}`);
  const feedCom = await R("GET", "/internet/publicacoes?tipo=noticia&natureza=comunicado", { cookie: j1.cookie });
  t("filtro ?natureza=comunicado isola comunicados", feedCom.json?.publicacoes?.length === 1 && feedCom.json.publicacoes[0].id === pubComunicado, JSON.stringify(feedCom.json).slice(0, 160));

  const det = await R("GET", `/internet/publicacoes/${pubNoticia}`, { cookie: j1.cookie });
  const detPub = det.json?.publicacao ?? det.json;
  t("detalhe: autoria npc pública sem personagemId p/ leitor comum (Dono 7264512987)",
    det.status === 200 && detPub?.autor?.modo === "npc" && detPub?.autor?.nome === "Repórter NPC" && detPub?.personagemId === undefined,
    JSON.stringify(det.json).slice(0, 200));
  const detMestre = await R("GET", `/internet/publicacoes/${pubNoticia}`, { cookie: cookieMestre });
  t("detalhe p/ mestre mantém personagemId (auditoria)",
    detMestre.status === 200 && detMestre.json?.publicacao?.personagemId === npcJor,
    JSON.stringify(detMestre.json?.publicacao).slice(0, 200));
  t("detalhe expõe natureza='reportagem'", detPub?.natureza === "reportagem", String(detPub?.natureza));

  sec("Guardas de escrita — NPC imutável por rotas humanas");
  const patch = await R("PATCH", `/internet/publicacoes/${pubNoticia}`, { cookie: j1.cookie, body: { titulo: "hackeado" } });
  t("PATCH em publicação NPC → 404", patch.status === 404, String(patch.status));
  const den = await R("POST", `/internet/publicacoes/${pubNoticia}/denunciar`, { cookie: j1.cookie, body: { motivo: "spam" } });
  t("denúncia em publicação NPC é ACEITA (moderação)", den.status === 201 || den.status === 200, `status=${den.status} ${JSON.stringify(den.json).slice(0, 120)}`);
  const cont = await R("POST", `/internet/publicacoes/${pubNoticia}/contestar`, { cookie: j1.cookie, body: {} });
  t("contestar publicação NPC → 404 (sem conta autora)", cont.status === 404, String(cont.status));
  // NPC não pode criar conta diegética (guarda #427 — aqui provamos
  // também que nenhuma linha internet_accounts nasce para o personagem)
  const accNpc = await R("POST", "/internet/account", { cookie: cookieMestre, body: { characterId: npcJor, handle: "npc.fake" } });
  t("NPC não cria internet_account → 403", accNpc.status === 403, String(accNpc.status));
  const temContaNpc = comDb(BANCO, (db) => !!db.prepare("select 1 from internet_accounts where character_id=?").get(npcJor));
  t("nenhuma internet_accounts para o NPC", !temContaNpc);

  console.log(`\n=== ${pass} ok / ${fail} falhas ===`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
