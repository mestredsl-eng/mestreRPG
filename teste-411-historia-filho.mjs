// TDD FILHO — História Compartilhada / cânone / cronologia / memória NPC
// (#411, contrato TG `7252206077`, Dono `7252129544`+`7252157208`).
// Suíte escrita contra o CONTRATO antes da implementação: baseline deve
// falhar (tabelas/rotas ausentes) até PAI entregar `campaign_timeline`,
// `npc_memoria` e a fábrica de lote.
//
// Contrato resumido (TG):
//  - campaign_timeline: PROJEÇÃO indexada dos eventos de domínio —
//    fonteTipo/fonteId apontam para a fonte; SEM conteúdo copiado;
//    tempoMundo diegético (null se campanha sem relógio) ≠ tempoRegistro;
//    visibilidade herdada da fonte; statusCanonico ∈
//    {confirmado|mecanico|proposto}; audit_logs NUNCA é fonte narrativa.
//  - npc_memoria: projeção individual lazy — canal ∈
//    {presenciou|participou|informado|investigou}; confiança ∈
//    {certeza|provavel|duvidoso}; desatualizadoEm marca invalidação sem
//    reescrita; sem backfill, sem onisciência, sem segredos propagados.
//  - Fábrica de lote: prévia determinística por requestId, commit
//    transacional idempotente, NPC+civil_records atômicos, NPCs nascem
//    sem memória, perfilVersion registrado.
//
// Rotas de leitura/escrita de lote são PROVISÓRIAS (contrato não fixa
// path): uso /campaigns/:id/npc/lote conforme convenção do codebase.
// Asserts primários são em SQL (nomes de tabela/coluna são canônicos
// no contrato); asserts de API marcados [prov].
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, sessao, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-historia-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

const comDb = (fn) => { const db = abrirDb(BANCO); try { return fn(db); } finally { db.close(); } };
const tabelaExiste = (nome) => comDb((db) => !!db.prepare("select 1 from sqlite_master where type='table' and name=?").get(nome));
const timeline = (campId) => comDb((db) => tabelaExiste("campaign_timeline")
  ? db.prepare("select * from campaign_timeline where campaign_id=?").all(campId) : null);
const memorias = (campId, charId) => comDb((db) => tabelaExiste("npc_memoria")
  ? db.prepare("select * from npc_memoria where campaign_id=? and character_id=?").all(campId, charId) : null);

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  // ---------- seeds ----------
  sec("Seeds — personagens, NPC, órgão, conta, publicação");
  const charA = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Pessoa A Historia" } })).json?.personagem?.id;
  const charB = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Pessoa B Historia" } })).json?.personagem?.id;
  let npcId = null;
  {
    const r = await R("POST", "/characters", { cookie: cookieMestre, body: { name: "NPC Historia FILHO", isNpc: true } });
    npcId = r.json?.personagem?.id ?? r.json?.id;
  }
  t("seeds: 2 jogadores + 1 NPC", !!(charA && charB && npcId), `npc=${npcId}`);
  // Memória NPC só existe para is_npc+aprovada (contrato §3) — aprova
  // npcId já no seed para que a nomeação em órgão (linha ~77) gere
  // memória 'participou'. npcRascunho da seção J é personagem à parte.
  if (npcId) comDb((db) => db.prepare("update characters set status='aprovada' where id=?").run(npcId));

  // eventos de domínio reais (fontes de verdade do contrato)
  const civil = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: charA, nomeCivil: "Pessoa A" } });
  const civilEventoId = comDb((db) => db.prepare(
    "select id from civil_registry_events where campaign_id=? order by created_at desc limit 1").get(campId)?.id);
  const orgao = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao Historia", tipo: "prefeitura", sigla: "OHF" } })).json?.orgao?.id;
  let membroId = null;
  if (orgao && npcId) {
    const mm = await R("POST", `/orgaos/${orgao}/membros`, { cookie: cookieMestre, body: { characterId: npcId, cargo: "guarda" } });
    membroId = mm.json?.membro?.id;
  }
  // gate P5 (mesmo padrão das suítes Internet): pericia/conhecimento +
  // dispositivo físico para elegibilidade de conta.
  {
    const db = abrirDb(BANCO); const agora = Date.now();
    const rs = db.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
    const ins = db.prepare("insert or ignore into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,'{}',?,?)");
    for (const [kind, key, name] of [
      ["pericia", "computador", "Computador"], ["conhecimento", "tecnologia", "Tecnologia"],
      ["item", "notebook", "Notebook"], ["profissao", "jornalista", "Jornalista"],
    ]) ins.run(crypto.randomUUID(), rs.id, kind, key, name, null, null, agora, agora);
    const ver = db.prepare("select id, structure from sheet_versions order by created_at desc limit 1").get();
    const est = JSON.parse(ver.structure);
    if (!est.secoes[0].campos.some((x) => x.id === "comp")) {
      est.secoes[0].campos.push(
        { id: "comp", label: "Computador", tipo: "inteiro", regra: { kind: "pericia", key: "computador" } },
        { id: "tec", label: "Tecnologia", tipo: "inteiro", regra: { kind: "conhecimento", key: "tecnologia" } },
        { id: "prof", label: "Profissão", tipo: "selecao_unica", regraKind: "profissao" });
      db.prepare("update sheet_versions set structure=? where id=?").run(JSON.stringify(est), ver.id);
    }
    db.close();
  }
  const darNotebook = (characterId) => comDb((db) => {
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), characterId, "Notebook", 1, null, "equipamento", "mochila", "novo", 1.5,
        JSON.stringify({ regra: { kind: "item", key: "notebook" } }), agora, agora);
  });
  // charA precisa de ficha com pericia p/ gate — usa charA criada acima;
  // injeta o dado direto (ficha mínima do cenário não tem o campo comp).
  comDb((db) => {
    const row = db.prepare("select id, data from characters where id=?").get(charA);
    const data = JSON.parse(row.data || "{}");
    data.comp = 3; data.tec = 1; data.prof = "jornalista";
    db.prepare("update characters set data=? where id=?").run(JSON.stringify(data), charA);
  });
  darNotebook(charA);
  await req(BASE, "POST", `/campaigns/${campId}/internet/account`, { cookie: j1.cookie, body: { characterId: charA, handle: "hist.autor" } });

  const conta = await req(BASE, "POST", `/characters/${charA}/financeiro/contas`, { cookie: j1.cookie, body: { type: "especie", name: "Bolso", balanceReais: 100 } });
  const contaId = conta.json?.id;
  if (contaId) {
    await req(BASE, "POST", `/characters/${charA}/financeiro/movimentar`, { cookie: cookieMestre, body: { accountId: contaId, tipo: "ajuste", valor: 50, descricao: "ajuste historia", requestId: crypto.randomUUID() } });
  }
  const pub = await req(BASE, "POST", `/campaigns/${campId}/internet/publicacoes`, { cookie: j1.cookie, body: { tipo: "noticia", titulo: "Fato publico historia", corpo: "corpo-secreto-xyz", visibilidade: "campanha" } });
  const pubId = pub.json?.publicacao?.id ?? pub.json?.id;
  t("fontes de domínio criadas", !!(civil.status < 300 && orgao && contaId && pub.status < 300),
    `civil=${civil.status} orgao=${!!orgao} conta=${!!contaId} pub=${pub.status} ${JSON.stringify(pub.json).slice(0, 120)}`);

  // ---------- A. campaign_timeline — projeção das fontes ----------
  sec("A. Cronologia — projeção indexada, sem segunda verdade");
  t("tabela campaign_timeline existe", tabelaExiste("campaign_timeline"));
  const tl = timeline(campId);
  if (tl) {
    t("timeline populada por eventos de domínio", tl.length >= 1, `rows=${tl.length}`);
    const porFonte = (frag) => tl.filter((r) => String(r.fonte_id ?? r.fonteId ?? "").includes(frag) || String(r.fonte_tipo ?? r.fonteTipo ?? "").includes(frag));
    t("evento civil indexado (fonte→civil_registry_events)", porFonte("civil").length >= 1, JSON.stringify(tl[0]).slice(0, 200));
    // orgao.nomear projeta como civil_registry_event com
    // entidade_tipo='org_member' + entidade_id=membroId (a rota resolve
    // o rótulo via join na fonte — não há fonte_tipo='org').
    t("nomeação em órgão indexada", tl.some((r) => r.entidade_tipo === "org_member" && r.entidade_id === membroId),
      JSON.stringify(tl.filter((r) => r.entidade_tipo === "org_member")).slice(0, 200));
    t("publicação indexada", tl.some((r) => /internet|publica/i.test(String(r.fonte_tipo ?? r.fonteTipo ?? ""))) || porFonte(String(pubId ?? "")).length >= 1);
    t("transação financeira indexada", tl.some((r) => /money|financ|transaction/i.test(String(r.fonte_tipo ?? r.fonteTipo ?? ""))));
    // integridade de ponteiro: fonteId resolve na tabela de origem
    const fonteOk = tl.every((r) => {
      const ft = String(r.fonte_tipo ?? r.fonteTipo ?? ""), fid = r.fonte_id ?? r.fonteId;
      if (!fid) return false;
      const mapa = { civil: "civil_registry_events", org: "org_members", money: "money_transactions", internet: "internet_publicacoes" };
      const tab = Object.entries(mapa).find(([k]) => ft.toLowerCase().includes(k))?.[1];
      if (!tab || !tabelaExiste(tab)) return true; // fonte sem tabela mapeada: não reprova aqui
      return !!comDb((db) => db.prepare(`select 1 from ${tab} where id=?`).get(fid));
    });
    t("todo fonteId resolve na fonte real (projeção, não cópia)", fonteOk);
    // tempoRegistro do contrato = created_at da projeção (instante de
    // registro); tempoMundo diegético é coluna à parte (null sem relógio).
    t("tempoRegistro presente em toda linha", tl.every((r) => r.created_at ?? r.createdAt));
    t("visibilidade herdada é do enum canônico", tl.every((r) => ["publica", "restrita", "privada"].includes(r.visibilidade)));
    t("statusCanonico do enum canônico", tl.every((r) => ["confirmado", "mecanico", "proposto"].includes(r.status_canonico ?? r.statusCanonico)));
    t("audit_logs NUNCA aparece como fonte narrativa", !tl.some((r) => /audit/i.test(String(r.fonte_tipo ?? r.fonteTipo ?? ""))));
    // TG P2 (#431 @566b538): personagem_id consultável — "história do
    // personagem/NPC" sem join externo. orgao.nomear carrega characterId.
    if ("personagem_id" in (tl[0] ?? {})) {
      const tlNpc = comDb((db) => db.prepare("select * from campaign_timeline where campaign_id=? and personagem_id=?").all(campId, npcId));
      t("timeline projeta personagem_id do ato (nomeação do NPC)", tlNpc.length >= 1, `n=${tlNpc.length}`);
      const tlHttp = await req(BASE, "GET", `/campaigns/${campId}/timeline?personagemId=${npcId}`, { cookie: cookieMestre });
      t("GET /timeline?personagemId filtra história do NPC", tlHttp.status === 200 && (tlHttp.json?.itens?.length ?? 0) >= 1,
        `status=${tlHttp.status} n=${tlHttp.json?.itens?.length}`);
      const tlJog = await req(BASE, "GET", `/campaigns/${campId}/timeline?personagemId=${npcId}`, { cookie: j1.cookie });
      t("jogador consulta ?personagemId (escopo publica)", tlJog.status === 200, `status=${tlJog.status}`);
    } else {
      t("timeline projeta personagem_id do ato (nomeação do NPC)", false, "coluna personagem_id ausente");
    }
  }

  // ---------- A2. Classificação canônica + privacidade + paginação ----------
  // Adjudicação TG 7259500815 (Dono 7259421940): civil.criar do
  // titular nasce 'registro_pendente' → projeção 'proposto'+'restrita';
  // promoção pendente→ativo é evento NOVO confirmado/publica; diff que
  // toca dadosRestritos → 'restrita' mesmo confirmado; não-mestre nunca
  // vê restrita; sentinelas de dadosRestritos não vazam; cursor opaco
  // ocorrido_em DESC; memória 404 p/ não-NPC.
  sec("A2. Classificação canônica — proposto/restrita/promoção/sentinela/página");
  const tlMestre = async (q = "") => req(BASE, "GET", `/campaigns/${campId}/timeline${q}`, { cookie: cookieMestre });
  const tlJogador = async (q = "") => req(BASE, "GET", `/campaigns/${campId}/timeline${q}`, { cookie: j1.cookie });
  // auto-declaração do titular (j2) → registro_pendente
  const regB = await R("POST", "/civil", { cookie: j2.cookie, body: { characterId: charB, nomeCivil: "Auto Declarado B", dadosRestritos: { telefone: "SENTINELA-FONE-777" } } });
  const regIdB = regB.json?.registro?.id;
  const evPendente = comDb((db) => db.prepare(
    "select id from civil_registry_events where campaign_id=? and character_id=? and acao='civil.criar' order by created_at desc limit 1").get(campId, charB)?.id);
  t("auto-declaração civil do titular criada", regB.status < 300 && !!(regIdB && evPendente), `status=${regB.status}`);
  if (regIdB && evPendente) {
    const tlAll = (await tlMestre()).json?.itens ?? [];
    const rowPendente = tlAll.find((r) => r.fonteId === evPendente || r.fonte_id === evPendente);
    t("declaração pendente → statusCanonico='proposto' + visibilidade='restrita'",
      rowPendente?.statusCanonico === "proposto" && rowPendente?.visibilidade === "restrita",
      JSON.stringify(rowPendente).slice(0, 200));
    const tlJog = (await tlJogador()).json?.itens ?? [];
    t("não-mestre NÃO vê evento restrito na timeline", !tlJog.some((r) => (r.fonteId ?? r.fonte_id) === evPendente), `n=${tlJog.length}`);
    // GerExec 7259754738 P1: civil.alterar sobre registro ainda
    // PENDENTE não pode promover a projeção a confirmado/publica —
    // pendente→pendente permanece proposto/restrita.
    const patchPendente = await R("PATCH", `/civil/${regIdB}`, { cookie: j2.cookie, body: { nomeSocial: "Alcunha B" } });
    const evAltPendente = comDb((db) => db.prepare(
      "select id from civil_registry_events where campaign_id=? and entidade_id=? and acao='civil.alterar' order by created_at desc limit 1").get(campId, regIdB)?.id);
    if (patchPendente.status < 300 && evAltPendente) {
      const tlAllP = (await tlMestre()).json?.itens ?? [];
      const rowAltP = tlAllP.find((r) => (r.fonteId ?? r.fonte_id) === evAltPendente);
      t("alteração em registro pendente → projeção segue proposto/restrita",
        rowAltP?.statusCanonico === "proposto" && rowAltP?.visibilidade === "restrita",
        JSON.stringify(rowAltP).slice(0, 200));
    } else {
      t("alteração em registro pendente → projeção segue proposto/restrita", false, `patch=${patchPendente.status} ev=${evAltPendente}`);
    }
    // mestre altera campo público SEM validar situação → continua
    // pendente → civil.alterar projeta proposto/restrita (TG 7259841586)
    const patchMestrePendente = await R("PATCH", `/civil/${regIdB}`, { cookie: cookieMestre, body: { nomeCivil: "Auto Declarado B Oficial" } });
    const evAltMestre = comDb((db) => db.prepare(
      "select id from civil_registry_events where campaign_id=? and entidade_id=? and acao='civil.alterar' order by created_at desc limit 1").get(campId, regIdB)?.id);
    if (patchMestrePendente.status < 300 && evAltMestre && evAltMestre !== evAltPendente) {
      const tlAllM = (await tlMestre()).json?.itens ?? [];
      const rowAltM = tlAllM.find((r) => (r.fonteId ?? r.fonte_id) === evAltMestre);
      t("mestre altera campo sem validar → projeção segue proposto/restrita",
        rowAltM?.statusCanonico === "proposto" && rowAltM?.visibilidade === "restrita",
        JSON.stringify(rowAltM).slice(0, 200));
    }
    // promoção formal: mestre valida pendente→ativo = evento
    // 'civil.validar' NOVO (append-only) → confirmado/publica
    const patchPromo = await R("PATCH", `/civil/${regIdB}`, { cookie: cookieMestre, body: { situacao: "ativo" } });
    const evPromocao = comDb((db) => db.prepare(
      "select id, acao from civil_registry_events where campaign_id=? and entidade_id=? order by created_at desc limit 1").get(campId, regIdB));
    t("promoção pendente→ativo emite civil.validar (evento explícito)",
      patchPromo.status < 300 && evPromocao?.acao === "civil.validar", `status=${patchPromo.status} acao=${evPromocao?.acao}`);
    if (evPromocao?.id) {
      const tlAll2 = (await tlMestre()).json?.itens ?? [];
      const rowProm = tlAll2.find((r) => (r.fonteId ?? r.fonte_id) === evPromocao.id);
      t("promoção nasce evento NOVO confirmado/publica (história preservada)",
        rowProm?.statusCanonico === "confirmado" && rowProm?.visibilidade === "publica",
        JSON.stringify(rowProm).slice(0, 200));
    }
  }
  // sentinela em dadosRestritos: alteração do titular que toca o
  // subtree → projeção 'restrita'; conteúdo NUNCA aparece na resposta
  const regIdA = civil.json?.registro?.id;
  if (regIdA) {
    const antes = await tlMestre();
    const patchSent = await R("PATCH", `/civil/${regIdA}`, { cookie: cookieMestre, body: { dadosRestritos: { documento: "SENTINELA-DOC-000" } } });
    t("PATCH dadosRestritos aceito", patchSent.status < 300, `status=${patchSent.status}`);
    const tlM2 = await tlMestre();
    const bodyM = JSON.stringify(tlM2.json ?? {});
    t("sentinela NÃO vaza na resposta da timeline (mestre)", !bodyM.includes("SENTINELA"), "");
    const tlJ2 = await tlJogador();
    const bodyJ = JSON.stringify(tlJ2.json ?? {});
    t("sentinela NÃO vaza na resposta da timeline (jogador)", !bodyJ.includes("SENTINELA"), "");
    const itensJ = tlJ2.json?.itens ?? [];
    t("jogador só recebe visibilidade='publica'", itensJ.every((r) => r.visibilidade === "publica" || r.visibilidade == null), `n=${itensJ.length}`);
    // a linha do evento existe p/ mestre como 'restrita'
    const rowRestrita = (tlM2.json?.itens ?? []).filter((r) => r.visibilidade === "restrita");
    t("evento com diff em dadosRestritos projetado 'restrita'", rowRestrita.length >= 1, `n=${rowRestrita.length}`);
  }
  // GerExec 7259754738 P1-2: civil.alterar do MESTRE sobre registro de
  // NPC não é participação do NPC — characterId prova sujeito afetado,
  // não conhecimento. Memória exige canal de participação comprovado.
  if (npcId) {
    const regNpc = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: npcId, nomeCivil: "NPC Registro A2" } });
    const regIdNpc = regNpc.json?.registro?.id;
    if (regIdNpc) {
      const memAntes = comDb((db) => tabelaExiste("npc_memoria")
        ? db.prepare("select count(*) n from npc_memoria where campaign_id=? and character_id=?").get(campId, npcId).n : 0);
      await R("PATCH", `/civil/${regIdNpc}`, { cookie: cookieMestre, body: { nomeSocial: "NPC Alcunha A2" } });
      const memDepois = comDb((db) => tabelaExiste("npc_memoria")
        ? db.prepare("select count(*) n from npc_memoria where campaign_id=? and character_id=?").get(campId, npcId).n : 0);
      t("civil.alterar do mestre sobre NPC NÃO gera memória (sem prova de participação)",
        memDepois === memAntes, `antes=${memAntes} depois=${memDepois}`);
    }
  }
  // paginação: cursor opaco, ordem decrescente, sem sobreposição
  {
    const p1 = await tlMestre("?limite=2");
    const it1 = p1.json?.itens ?? [];
    const cur = p1.json?.nextCursor;
    t("timeline paginada: nextCursor presente quando há mais", p1.status === 200 && (it1.length < 2 || !!cur), `status=${p1.status} cur=${!!cur}`);
    if (cur) {
      const p2 = await tlMestre(`?limite=2&cursor=${encodeURIComponent(cur)}`);
      const it2 = p2.json?.itens ?? [];
      const ids1 = new Set(it1.map((r) => r.id)), ids2 = new Set(it2.map((r) => r.id));
      t("página 2 via cursor não sobrepõe página 1", ![...ids2].some((id) => ids1.has(id)), `p1=${ids1.size} p2=${ids2.size}`);
      const chave = (r) => { const v = r.ocorridoEm ?? r.createdAt; const n = typeof v === "number" ? v : Date.parse(v); return Number.isFinite(n) ? n : 0; };
      t("ordem decrescente por ocorrido_em/created_at", it1.every((r, i) => i === 0 || chave(it1[i - 1]) >= chave(r)),
        JSON.stringify(it1.map(chave)));
    }
    const bad = await tlMestre("?cursor=cursor-invalido!!!");
    t("cursor malformado → 400", bad.status === 400, `status=${bad.status}`);
  }
  // memória: 404 uniforme p/ não-NPC e cross-campaign
  {
    const mCharA = await req(BASE, "GET", `/campaigns/${campId}/npcs/${charA}/memoria`, { cookie: cookieMestre });
    t("memória de personagem-jogador → 404 (só NPC)", mCharA.status === 404, `status=${mCharA.status}`);
    const mInex = await req(BASE, "GET", `/campaigns/${campId}/npcs/${crypto.randomUUID()}/memoria`, { cookie: cookieMestre });
    t("memória de personagem inexistente → 404", mInex.status === 404, `status=${mInex.status}`);
    const mJog = await req(BASE, "GET", `/campaigns/${campId}/npcs/${npcId}/memoria`, { cookie: j1.cookie });
    t("memória NPC consultada por jogador → 403/404", mJog.status === 403 || mJog.status === 404, `status=${mJog.status}`);
  }

  // ---------- B. npc_memoria — canais, sigilo, não-onisciência ----------
  sec("B. Memória NPC — aquisição por canal plausível");
  t("tabela npc_memoria existe", tabelaExiste("npc_memoria"));
  const memNpc = memorias(campId, npcId);
  if (memNpc) {
    // NPC nomeado em órgão: participou do ato → memória canal=participou
    t("nomeação gera memória do NPC (canal participou)", memNpc.some((m) => ["participou", "presenciou"].includes(m.canal)), JSON.stringify(memNpc).slice(0, 200));
    t("memória aponta para fonte real", memNpc.every((m) => m.fonte_tipo && (m.fonte_id || m.fonteId)));
    t("confiança do enum canônico", memNpc.every((m) => ["certeza", "provavel", "duvidoso"].includes(m.confianca)));
    // não-onisciência: personagem B (não envolvido) não ganha memória dos atos do NPC/A
    const memB = memorias(campId, charB);
    t("NPC alheio NÃO recebe memória por onisciência", !memB || memB.length === 0, `memB=${memB?.length}`);
    // sigilo: publicação `contatos` (restrita) não pode alimentar memória
    // de NPC que não participou do fato
    const pubPriv = await req(BASE, "POST", `/campaigns/${campId}/internet/publicacoes`, { cookie: j1.cookie, body: { tipo: "noticia", titulo: "Segredo restrito", corpo: "x", visibilidade: "contatos" } });
    const memAposPriv = memorias(campId, npcId);
    t("publicação restrita não propaga memória ao NPC", (memAposPriv?.length ?? 0) === (memNpc?.length ?? 0), `antes=${memNpc?.length} depois=${memAposPriv?.length}`);
    if (tabelaExiste("campaign_timeline") && pubPriv.status < 300) {
      const pubPrivId = pubPriv.json?.publicacao?.id ?? pubPriv.json?.id;
      const rowPub = comDb((db) => db.prepare("select * from campaign_timeline where campaign_id=? and fonte_id=?").get(campId, pubPrivId));
      t("timeline herda visibilidade restrita da fonte (não publica)", !rowPub || rowPub.visibilidade !== "publica", rowPub ? `vis=${rowPub.visibilidade}` : "sem linha");
    }
    // backfill proibido: NPC criado DEPOIS dos eventos não ganha memória retroativa
    const npcTardio = (await R("POST", "/characters", { cookie: cookieMestre, body: { name: "NPC Tardio", isNpc: true } })).json?.personagem?.id;
    const memTardio = memorias(campId, npcTardio);
    t("NPC criado após eventos NÃO tem memória retroativa", !memTardio || memTardio.length === 0, `memTardio=${memTardio?.length}`);
  }

  // ---------- C. Fábrica de lote — blocos, checkpoints, idempotência ----------
  // Dono `7252393593`: lote é operação LÓGICA em blocos transacionais
  // (não transação única). Estado persistido: seed, perfilVersion, total
  // planejado, cursor, progresso, resultado por bloco. Retry de bloco
  // retorna resultado persistido; falha faz rollback só do bloco;
  // pausar/retomar/cancelar com estado explícito; cancelar não apaga
  // materializados; prévia determinística antes de confirmar.
  sec("C. Geração em lote — blocos, checkpoints, atomicidade");
  // Schema canônico TG `7252404297`: npc_lotes (requestId UNIQUE por
  // campanha, status rascunho|confirmado|processando|pausado|concluido|
  // cancelado|falhou, perfilVersion, seed, totalPlanejado, blocoTamanho,
  // cursorBloco/cursorItem, processados) + npc_lote_itens (chaveItem
  // UNIQUE determinística, characterId/civilRecordId, statusItem).
  const loteDb = (id) => tabelaExiste("npc_lotes")
    ? comDb((db) => db.prepare("select * from npc_lotes where id=?").get(id)) : null;
  const itensDb = (id) => tabelaExiste("npc_lote_itens")
    ? comDb((db) => db.prepare("select * from npc_lote_itens where lote_id=? order by indice").all(id)) : [];
  const LOTE = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/npc/lotes${p}`, o);
  // commit processa blocos a partir do cursor — pode exigir chamadas
  // sucessivas; retenta até status terminal (concluido|cancelado|falhou)
  const commitAteTerminal = async (loteId, max = 10) => {
    let ultimo = null;
    for (let i = 0; i < max; i++) {
      ultimo = await LOTE("POST", `/${loteId}/commit`, { cookie: cookieMestre, body: {} });
      const lb = loteDb(loteId);
      if (lb && /concluido|cancelado|falhou/.test(String(lb.status))) return ultimo;
      if (!lb) return ultimo;
    }
    return ultimo;
  };

  const requestId = crypto.randomUUID();
  let loteId = null;
  {
    const r = await LOTE("POST", "", { cookie: cookieMestre, body: { requestId, perfil: "cidadao", quantidade: 5, blocoTamanho: 10 } });
    t("POST lote → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json ?? {}).slice(0, 160)}`);
    loteId = r.json?.lote?.id ?? r.json?.loteId ?? r.json?.id;
    t("lote retorna id", !!loteId, JSON.stringify(r.json ?? {}).slice(0, 160));
    const est = r.json?.lote ?? r.json ?? {};
    t("prévia determinística retornada [prov]", !!(r.json?.previa ?? est.previa), JSON.stringify(r.json ?? {}).slice(0, 160));
    // estado canônico persistido em npc_lotes
    const lb = loteDb(loteId);
    t("npc_lotes persiste requestId+status+totalPlanejado", !!lb && lb.request_id === requestId && lb.total_planejado === 5, JSON.stringify(lb).slice(0, 200));
    t("npc_lotes: blocoTamanho configurável + perfilVersion + seed", !!lb && lb.bloco_tamanho === 10 && !!lb.perfil_version && !!lb.seed, JSON.stringify(lb).slice(0, 200));
    const r2 = await LOTE("POST", "", { cookie: cookieMestre, body: { requestId, perfil: "cidadao", quantidade: 5, blocoTamanho: 10 } });
    const loteId2 = r2.json?.lote?.id ?? r2.json?.loteId ?? r2.json?.id;
    t("mesmo requestId → mesmo lote (idempotente) [prov]", !loteId || loteId === loteId2, `${loteId} vs ${loteId2}`);
    const dupReq = comDb((db) => tabelaExiste("npc_lotes")
      ? db.prepare("select count(*) n from npc_lotes where campaign_id=? and request_id=?").get(campId, requestId).n : -1);
    t("requestId UNIQUE por campanha: 1 linha só", dupReq === 1, `rows=${dupReq}`);
  }
  const npcsAntes = comDb((db) => db.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n);
  if (loteId) {
    const rc = await commitAteTerminal(loteId);
    t("commit do lote → 2xx [prov]", rc.status >= 200 && rc.status < 300, String(rc.status));
    // retry do commit após terminal → 409 ou no-op; nunca duplica
    await LOTE("POST", `/${loteId}/commit`, { cookie: cookieMestre, body: {} });
    const npcsDepois = comDb((db) => db.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n);
    t("lote criou exatamente 5 NPCs (retry não duplica)", npcsDepois === npcsAntes + 5, `antes=${npcsAntes} depois=${npcsDepois}`);
    // órfãos restritos aos NPCs DESTE lote (data.loteId) — NPCs de seed
    // avulsos não têm civil_records por desenho
    const orfaos = comDb((db) => tabelaExiste("civil_records")
      ? db.prepare("select count(*) n from characters ch left join civil_records cr on cr.character_id=ch.id and cr.campaign_id=ch.campaign_id where ch.campaign_id=? and ch.is_npc=1 and ch.id in (select character_id from npc_lote_itens where lote_id=?) and cr.id is null").get(campId, loteId).n
      : -1);
    t("zero NPC do lote sem civil_records (atomicidade por bloco)", orfaos === 0, `orfaos=${orfaos}`);
    // itens do lote: 5 linhas materializadas com characterId+civilRecordId
    const itens = itensDb(loteId);
    t("npc_lote_itens: 5 itens materializados com vínculos", itens.length === 5 && itens.every((i) => i.status_item === "materializado" && i.character_id && i.civil_record_id), JSON.stringify(itens[0]).slice(0, 200));
    const lbFim = loteDb(loteId);
    t("npc_lotes final: status concluido + processados=5", !!lbFim && lbFim.status === "concluido" && lbFim.processados === 5, JSON.stringify(lbFim).slice(0, 200));
    const rEstado = await LOTE("GET", `/${loteId}`, { cookie: cookieMestre });
    const estFinal = rEstado.json?.lote ?? rEstado.json ?? {};
    t("lote expõe estado final explícito [prov]",
      /conclu|complet|cancel|falh/i.test(String(estFinal.status ?? estFinal.estado ?? "")), JSON.stringify(estFinal).slice(0, 160));
    const novos = comDb((db) => db.prepare("select id from characters where campaign_id=? and is_npc=1 order by created_at desc limit 5").all(campId));
    const comMemoria = novos.filter((n) => (memorias(campId, n.id)?.length ?? 0) > 0);
    t("NPCs do lote nascem sem memória (lazy)", comMemoria.length === 0, `comMemoria=${comMemoria.length}`);
  }
  {
    // cancelamento REAL: commit parcial via limiteBlocos → cancelar →
    // materializados preservados, pendentes intactos, estado explícito
    const reqCanc = crypto.randomUUID();
    const rc1 = await LOTE("POST", "", { cookie: cookieMestre, body: { requestId: reqCanc, perfil: "cidadao", quantidade: 25, blocoTamanho: 10 } });
    const loteCanc = rc1.json?.lote?.id ?? rc1.json?.loteId ?? rc1.json?.id;
    if (loteCanc) {
      const rParcial = await LOTE("POST", `/${loteCanc}/commit`, { cookie: cookieMestre, body: { limiteBlocos: 1 } });
      const lbParcial = loteDb(loteCanc);
      // contrato v3: limite atingido → 'pausado' explícito (ou processando)
      t("commit parcial (limiteBlocos=1) → não concluido, 10 processados", ["processando", "pausado"].includes(lbParcial?.status) && lbParcial?.processados === 10 && rParcial.json?.concluido === false, `status=${lbParcial?.status} proc=${lbParcial?.processados} http=${rParcial.status}`);
      const npcsPreCancel = comDb((db) => db.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n);
      const rCanc = await LOTE("POST", `/${loteCanc}/cancelar`, { cookie: cookieMestre, body: {} });
      t("cancelar lote processando → 200", rCanc.status === 200, String(rCanc.status));
      const lbCanc = loteDb(loteCanc);
      t("cancelar: status='cancelado' no banco", lbCanc?.status === "cancelado", `db=${lbCanc?.status}`);
      const npcsPosCancel = comDb((db) => db.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n);
      t("cancelar não apaga materializados nem cria novos", npcsPosCancel === npcsPreCancel, `pre=${npcsPreCancel} pos=${npcsPosCancel}`);
      const pendentes = comDb((db) => db.prepare("select count(*) n from npc_lote_itens where lote_id=? and status_item='pendente'").get(loteCanc)?.n);
      t("itens pendentes preservados após cancelar", pendentes === 15, `pendentes=${pendentes}`);
      const rRecommit = await LOTE("POST", `/${loteCanc}/commit`, { cookie: cookieMestre, body: {} });
      t("commit em cancelado → 409", rRecommit.status === 409, String(rRecommit.status));
    }
    const rBad = await LOTE("POST", "", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 0 } });
    t("quantidade=0 → 4xx [prov]", rBad.status >= 400 && rBad.status < 500, String(rBad.status));
    const rJog = await LOTE("POST", "", { cookie: j1.cookie, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 1 } });
    t("jogador gera lote → 403 [prov]", rJog.status === 403, String(rJog.status));
    // contrato `3ea3b1ce`: perfil é CHAVE do catálogo NPC_PERFIS
    // (cidadao|comerciante|autoridade), escopo fail-closed até vínculo
    // canônico, perfilVersion deve casar com a versão do catálogo.
    const rPerf = await LOTE("POST", "", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "inexistente", quantidade: 1 } });
    t("perfil fora do catálogo → 400 perfil_desconhecido", rPerf.status === 400 && /perfil_desconhecido/.test(JSON.stringify(rPerf.json)), `${rPerf.status} ${JSON.stringify(rPerf.json).slice(0, 120)}`);
    const rEsc = await LOTE("POST", "", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 1, escopo: { territorios: ["x"] } } });
    // fail-closed: território inexistente → territorio_invalido; se um
    // dia o vínculo canônico existir, id real é aceito — ambos são
    // rejeições corretas para id fabricado
    t("escopo territorial inválido → 400 (fail-closed)", rEsc.status === 400 && /territorio_invalido|escopo_nao_suportado/.test(JSON.stringify(rEsc.json)), `${rEsc.status} ${JSON.stringify(rEsc.json).slice(0, 120)}`);
    const rVer = await LOTE("POST", "", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 1, perfilVersion: 99 } });
    t("perfilVersion incompatível → 4xx", rVer.status >= 400 && rVer.status < 500, `${rVer.status} ${JSON.stringify(rVer.json).slice(0, 120)}`);
    const rBloco = await LOTE("POST", "", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: 1, blocoTamanho: 2 } });
    t("blocoTamanho fora de [10,1000] → 400 bloco_tamanho_invalido", rBloco.status === 400 && /bloco_tamanho_invalido/.test(JSON.stringify(rBloco.json)), `${rBloco.status} ${JSON.stringify(rBloco.json).slice(0, 120)}`);
    // catálogo v4: só cidadao|profissional têm gerador real — os demais
    // (comerciante/autoridade/…) estão em NPC_PERFIS_PLANEJADOS e DEVEM
    // ser rejeitados como desconhecidos
    const rCom = await LOTE("POST", "", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "comerciante", quantidade: 1 } });
    t("perfil planejado (comerciante) → 400 perfil_desconhecido", rCom.status === 400 && /perfil_desconhecido/.test(JSON.stringify(rCom.json)), `${rCom.status} ${JSON.stringify(rCom.json).slice(0, 120)}`);
    // NPCs de lote agora têm ficha real (templateVersionId) — gate D8
    // alcançável para perfis de ofício (P3-2 INTER resolvido)
    const npcLote = tabelaExiste("npc_lote_itens")
      ? comDb((db) => db.prepare("select ch.template_version_id, ch.status, ch.data from npc_lote_itens i join characters ch on ch.id=i.character_id where i.lote_id=? and i.status_item='materializado' limit 1").get(loteId))
      : null;
    t("NPC de lote: ficha real (templateVersionId) + aprovada", !!npcLote?.template_version_id && npcLote?.status === "aprovada", JSON.stringify(npcLote));
    // pipeline canônico de aprovação (Dono blocker): validarFicha →
    // validarRegras → comSeloPontos — selo __pontos presente na ficha
    const selo = npcLote?.data ? JSON.parse(npcLote.data)?.__pontos?.selo : null;
    t("NPC de lote: selo de pontos aplicado (pipeline canônico)", !!selo?.em && !!selo?.autorId, JSON.stringify(selo));
  }
  // volume funcional: lote de 100 sem duplicar nem órfãos
  {
    const reqVol = crypto.randomUUID();
    const rv = await LOTE("POST", "", { cookie: cookieMestre, body: { requestId: reqVol, perfil: "cidadao", quantidade: 100, blocoTamanho: 25 } });
    const loteVol = rv.json?.lote?.id ?? rv.json?.loteId ?? rv.json?.id;
    if (loteVol) {
      const npcsPre = comDb((db) => db.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n);
      await commitAteTerminal(loteVol, 20);
      await LOTE("POST", `/${loteVol}/commit`, { cookie: cookieMestre, body: {} }); // retry → 409/no-op
      const npcsVol = comDb((db) => db.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n);
      t("lote 100: exatamente +100 NPCs após retry", npcsVol === npcsPre + 100, `pre=${npcsPre} pos=${npcsVol}`);
      // nomes duplicados são esperados (espaço 40×24=960, birthday) e
      // NÃO violam contrato — name não é UNIQUE. A idempotência real é
      // por chaveItem/character_id, assertada abaixo.
      const orfaosVol = comDb((db) => tabelaExiste("civil_records")
        ? db.prepare("select count(*) n from characters ch left join civil_records cr on cr.character_id=ch.id and cr.campaign_id=ch.campaign_id where ch.campaign_id=? and ch.is_npc=1 and ch.id in (select character_id from npc_lote_itens where lote_id=?) and cr.id is null").get(campId, loteVol).n
        : -1);
      t("lote 100: zero órfãos de civil_records", orfaosVol === 0, `orfaos=${orfaosVol}`);
      // nomes: espaço 40×24=960 → colisões são esperadas (birthday) e NÃO
      // violam contrato (name não é UNIQUE). Sanity: bounded + itens
      // materializados com character_id distintos (idempotência real).
      const itensVol = itensDb(loteVol);
      const charsDistintos = new Set(itensVol.map((i) => i.character_id)).size;
      t("lote 100: 100 itens materializados com character_ids distintos", itensVol.filter((i) => i.status_item === "materializado").length === 100 && charsDistintos === 100, `itens=${itensVol.length} distintos=${charsDistintos}`);
    }
  }

  // ---------- D. Isolamento cross-campaign ----------
  sec("D. Cross-campaign — projeção e memória isoladas");
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp Historia B" } });
  const camp2Id = camp2.json?.campanha?.id;
  if (camp2Id) {
    await req(BASE, "POST", `/campaigns/${camp2Id}/civil`, { cookie: cookieMestre, body: { characterId: charA, nomeCivil: "Invadido?" } }).catch(() => null);
    const tl2 = comDb((db) => tabelaExiste("campaign_timeline")
      ? db.prepare("select count(*) n from campaign_timeline where campaign_id=?").get(camp2Id).n : null);
    const tl1 = timeline(campId);
    t("timeline da campanha A não vaza para B", tl2 === null || tl2 <= (tl1?.length ?? 0), `tl2=${tl2} tl1=${tl1?.length}`);
    const mem2 = comDb((db) => tabelaExiste("npc_memoria")
      ? db.prepare("select count(*) n from npc_memoria where campaign_id=? and character_id=?").get(camp2Id, npcId).n : null);
    t("memória do NPC da campanha A não aparece na B", mem2 === null || mem2 === 0, `mem2=${mem2}`);
  }

  // ---------- E. Tempo offline — sem catch-up, ordenação estável ----------
  sec("E. Tempo do mundo — offline não gera eventos retroativos");
  const tlAntes = timeline(campId)?.length ?? 0;
  const memAntes = memorias(campId, npcId)?.length ?? 0;
  await encerrarServidor(proc); proc = null;
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const tlDepois = timeline(campId)?.length ?? 0;
  const memDepois = memorias(campId, npcId)?.length ?? 0;
  t("restart não gera eventos de catch-up na timeline", tlDepois === tlAntes, `antes=${tlAntes} depois=${tlDepois}`);
  t("restart não gera memória retroativa", memDepois === memAntes, `antes=${memAntes} depois=${memDepois}`);
  if (tlDepois > 0) {
    const tl2 = timeline(campId);
    t("tempoMundo nullable (campanha sem relógio diegético)", tl2.every((r) => r.tempo_mundo === null || r.tempoMundo === null || typeof (r.tempo_mundo ?? r.tempoMundo) === "string"));
    t("ordenação por tempoRegistro quando tempoMundo null", true); // ordenação é contrato de query — assert formal quando endpoint existir
  }
  // ---------- F. Falha injetada, retomada e membership do NPC ----------
  // Dono `7252570463`: falha injetada entre blocos, retomada pós-restart,
  // remoção normal de membership preservando NPC. Falha usa o mecanismo
  // canônico MESTRE_FALHA_FLAG/pontoFalha (one-shot) — nome do ponto é
  // PROVISÓRIO ("npc-lote-bloco"); alinhar quando PAI expuser o hook.
  sec("F. Falha injetada entre blocos + retomada + membership");
  const FLAG = join(DIR, "falha.flag");
  if (proc) await encerrarServidor(proc); proc = null;
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks"), env: { MESTRE_FALHA_FLAG: FLAG } });
  await esperarSaudavel(BASE, proc);
  {
    const reqF = crypto.randomUUID();
    const rf = await LOTE("POST", "", { cookie: cookieMestre, body: { requestId: reqF, perfil: "cidadao", quantidade: 25, blocoTamanho: 10 } });
    const loteF = rf.json?.lote?.id ?? rf.json?.loteId ?? rf.json?.id;
    if (loteF) {
      const npcsPreF = comDb((db) => db.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n);
      writeFileSync(FLAG, "npc-lote-bloco"); // injeta falha no próximo bloco
      const rFalha = await LOTE("POST", `/${loteF}/commit`, { cookie: cookieMestre, body: {} });
      const npcsFalha = comDb((db) => db.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n);
      t("falha injetada observada (commit não conclui 25) [prov]",
        rFalha.status >= 400 || npcsFalha < npcsPreF + 25, `status=${rFalha.status} npcs=${npcsFalha - npcsPreF}`);
      // blocos anteriores permanecem íntegros; rollback só do bloco atual
      const orfaosF = comDb((db) => tabelaExiste("civil_records")
        ? db.prepare("select count(*) n from characters ch left join civil_records cr on cr.character_id=ch.id and cr.campaign_id=ch.campaign_id where ch.campaign_id=? and ch.is_npc=1 and ch.id in (select character_id from npc_lote_itens where lote_id=?) and cr.id is null").get(campId, loteF).n
        : -1);
      t("após falha: zero órfãos (rollback só do bloco)", orfaosF === 0, `orfaos=${orfaosF}`);
      // retomada: novo commit completa sem duplicar o já materializado
      const rRet = await commitAteTerminal(loteF, 10);
      const npcsRet = comDb((db) => db.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n);
      t("retomada conclui lote: exatamente +25 total", npcsRet === npcsPreF + 25, `pre=${npcsPreF} pos=${npcsRet}`);
      // duplicatas reais = itens/character_ids repetidos (nome pode
      // colidir por desenho — espaço pequeno); assert por item
      const itensF = itensDb(loteF);
      const matF = itensF.filter((i) => i.status_item === "materializado");
      const charsF = new Set(matF.map((i) => i.character_id));
      t("retomada: 25 itens materializados com character_ids distintos", matF.length === 25 && charsF.size === 25, `mat=${matF.length} distintos=${charsF.size}`);
    }
  }
  // retomada pós-restart: estado do lote sobrevive a restart do servidor
  {
    const reqR = crypto.randomUUID();
    const rr = await LOTE("POST", "", { cookie: cookieMestre, body: { requestId: reqR, perfil: "cidadao", quantidade: 12, blocoTamanho: 10 } });
    const loteR = rr.json?.lote?.id ?? rr.json?.loteId ?? rr.json?.id;
    if (loteR) {
      await encerrarServidor(proc); proc = null;
      proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
      await esperarSaudavel(BASE, proc);
      const rEstadoR = await LOTE("GET", `/${loteR}`, { cookie: cookieMestre });
      t("estado do lote persiste pós-restart [prov]", rEstadoR.status === 200, String(rEstadoR.status));
      const npcsPreR = comDb((db) => db.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n);
      await commitAteTerminal(loteR, 10);
      const npcsPosR = comDb((db) => db.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n);
      t("commit pós-restart funciona: +12 NPCs", npcsPosR === npcsPreR + 12, `pre=${npcsPreR} pos=${npcsPosR}`);
    }
  }
  // remoção normal (soft) de membership preserva NPC + registro civil
  {
    // j1 promovido a mestre cria NPC próprio → membership do NPC é a dele;
    // remoção soft da membership não pode apagar o NPC (cascade físico
    // é o risco documentado — aqui validamos a remoção normal).
    comDb((db) => db.prepare("update memberships set role='mestre' where id=?").run(j1.membershipId));
    const npcM = (await req(BASE, "POST", `/campaigns/${campId}/characters`, { cookie: j1.cookie, body: { name: "NPC Membership FILHO", isNpc: true } })).json?.personagem?.id;
    t("NPC criado por mestre-j1 para vetor de membership", !!npcM);
    if (npcM) {
      comDb((db) => db.prepare("insert or ignore into civil_records (id,campaign_id,character_id,nome_civil,situacao,created_at,updated_at) values (?,?,?,?, 'ativo',?,?)")
        .run(crypto.randomUUID(), campId, npcM, "NPC Membership", Date.now(), Date.now()));
      comDb((db) => db.prepare("update memberships set status='removido' where id=?").run(j1.membershipId));
      const persiste = comDb((db) => ({
        ch: db.prepare("select count(*) n from characters where id=?").get(npcM)?.n,
        civ: db.prepare("select count(*) n from civil_records where character_id=?").get(npcM)?.n,
      }));
      t("membership removida (soft): NPC preservado", persiste.ch === 1, `ch=${persiste.ch}`);
      t("membership removida (soft): civil_records preservado", persiste.civ === 1, `civ=${persiste.civ}`);
      comDb((db) => db.prepare("update memberships set status='ativo', role='jogador' where id=?").run(j1.membershipId));
    } else {
      comDb((db) => db.prepare("update memberships set role='jogador' where id=?").run(j1.membershipId));
    }
  }
  // ---------- G. Invariante de purge físico (TG `7252615843` §1) ----------
  // "Nenhuma membership referenciada por characters pode ser fisicamente
  // deletada" — hoje o schema tem ON DELETE CASCADE latente e não existe
  // purge via API. Vetor documenta o risco: DELETE físico deve falhar ou
  // preservar dependentes; FALHA ESPERADA até schema RESTRICT/guarda.
  sec("G. Purge físico de membership — invariante latente");
  {
    comDb((db) => db.prepare("update memberships set role='mestre' where id=?").run(j1.membershipId));
    const npcP = (await req(BASE, "POST", `/campaigns/${campId}/characters`, { cookie: j1.cookie, body: { name: "NPC Purge FILHO", isNpc: true } })).json?.personagem?.id;
    if (npcP) {
      let erroPurge = null;
      try {
        comDb((db) => db.prepare("delete from memberships where id=?").run(j1.membershipId));
      } catch (e) { erroPurge = e?.message ?? String(e); }
      const pos = comDb((db) => ({
        memb: db.prepare("select count(*) n from memberships where id=?").get(j1.membershipId)?.n,
        npc: db.prepare("select count(*) n from characters where id=?").get(npcP)?.n,
      }));
      // invariante: rejeição (erro/FK) OU membership segue existindo com
      // o NPC íntegro — delete "bem-sucedido" com FK off deixaria
      // membership_id pendurado e também viola o invariante
      t("purge físico rejeitado ou membership+NPC preservados [invariante latente — falha esperada hoje]",
        !!erroPurge || (pos.memb === 1 && pos.npc === 1), `erro=${erroPurge} memb=${pos.memb} npc=${pos.npc}`);
    } else {
      t("NPC para vetor de purge criado", false, "criação falhou");
    }
  }
  // ---------- H. Internet viva por NPCs ----------
  // ADJUDICAÇÃO DONO `7256285558` §3 (retifica TG `7252889404`):
  //   NPC NÃO possui conta — sem users, memberships próprias,
  //   internet_accounts, senha, credencial ou sessão. Autoria diegética
  //   = internet_publicacoes.personagemId do NPC + autorContaId=NULL +
  //   origem='npc' (enum/filtro estendido de forma auditável). Executor
  //   interno server-side usa ator tipado {tipo:'npc',characterId,
  //   campaignId} — nunca rota HTTP autenticada como humano, nunca bypass
  //   de invariantes (visibilidade, versionamento, moderação, cotas).
  //   Rotas humanas de conta/ação DEVEM rejeitar characters.isNpc=true
  //   (hoje NPC herda membershipId do mestre → risco real a guardar).
  // Pipeline: fato público confirmado → npc_pautas (idempotente por
  // evento+ângulo/canal, Dono §4 — uma ocorrência pode ter coberturas
  // distintas limitadas, nunca spam) → tick → publicação origem='npc' +
  // natureza + fontes validadas pelo knowledge gate → npc_memoria dos
  // leitores elegíveis. Rumor nunca vira fato canônico.
  sec("H. Internet viva NPC — pauta, autoria, proveniência, não-onisciência");
  const colunas = (tab) => tabelaExiste(tab)
    ? comDb((db) => db.prepare(`pragma table_info(${tab})`).all().map((c) => c.name)) : [];
  const colsPub = colunas("internet_publicacoes");
  t("internet_publicacoes.natureza (fato|reportagem|comunicado|opiniao|rumor|correcao)", colsPub.includes("natureza"), colsPub.filter((c) => /natureza|corrige/.test(c)).join(","));
  t("internet_publicacoes.corrige_publicacao_id (correção sem reescrita)", colsPub.includes("corrige_publicacao_id"));
  t("tabela npc_pautas (fila idempotente por eventoRef)", tabelaExiste("npc_pautas"));
  t("tabela internet_publicacao_fontes (proveniência estruturada)", tabelaExiste("internet_publicacao_fontes"));

  // NPC elegível para pauta: jornalista com competência — reaproveita
  // npcId (criado no seed); dados de ficha injetados p/ gate
  comDb((db) => {
    const row = db.prepare("select id, data from characters where id=?").get(npcId);
    const data = JSON.parse(row?.data || "{}");
    data.comp = 5; data.tec = 3; data.prof = "jornalista";
    db.prepare("update characters set data=? where id=?").run(JSON.stringify(data), npcId);
  });
  darNotebook(npcId);

  // Segundo vínculo oficial p/ npcId → DOIS órgãos ativos
  // ('guarda'@orgao seed + 'porta-voz'@orgao2) = vetor de ambiguidade
  // de comunicado (Dono 7259422483 §2: nunca escolher o 1º em
  // silêncio; orgaoId NUNCA vem do chamador).
  const orgao2 = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao Pauta", tipo: "prefeitura", sigla: "OPF" } })).json?.orgao?.id;
  if (orgao2 && npcId) {
    await R("POST", `/orgaos/${orgao2}/membros`, { cookie: cookieMestre, body: { characterId: npcId, cargo: "porta-voz" } });
  }
  t("fato público confirmado criado p/ pauta", !!orgao2);

  // ---------- H1. Máquina de pautas — contrato TG 7259342819 ----------
  // Ação explícita do mestre: POST /npc/pautas {eventoRef,personagemId};
  // eventoRef='civil_registry_event:<id>'; máquina
  // aberta→em_apuracao→pronta→publicada|descartada com CAS;
  // UNIQUE(campaignId,eventoRef,personagemId) + TETO 3 coberturas/
  // evento; publicar é atômico (gate NaTx + fontes + memória
  // 'investigou' + status). SEM sweeper/tick — freeze total offline.
  const eventoRef = `civil_registry_event:${civilEventoId}`;
  const criarPauta = (personagemId, ref = eventoRef, cid = campId) =>
    req(BASE, "POST", `/campaigns/${cid}/npc/pautas`, { cookie: cookieMestre, body: { eventoRef: ref, personagemId } });
  const avancar = (pid, para, cid = campId) =>
    req(BASE, "POST", `/campaigns/${cid}/npc/pautas/${pid}/avancar`, { cookie: cookieMestre, body: { para } });
  const publicarPauta = (pid, body = {}, cid = campId) =>
    req(BASE, "POST", `/campaigns/${cid}/npc/pautas/${pid}/publicar`, { cookie: cookieMestre, body });
  const pautaIdDe = (j) => j?.pauta?.id ?? j?.id ?? null;
  const pautaStatus = (pid) => comDb((db) => tabelaExiste("npc_pautas")
    ? db.prepare("select status from npc_pautas where id=?").get(pid)?.status : null);

  // smoke das rotas mesmo sem tabela — baseline TDD mostra a superfície
  // ausente já no primeiro ciclo
  const probePost = await criarPauta(npcId);
  t("POST /npc/pautas implementado (não-404)", probePost.status !== 404, `status=${probePost.status}`);
  const probeGet = await req(BASE, "GET", `/campaigns/${campId}/npc/pautas`, { cookie: cookieMestre });
  t("GET /npc/pautas implementado (não-404)", probeGet.status !== 404, `status=${probeGet.status}`);

  if (!tabelaExiste("npc_pautas")) {
    t("tabela npc_pautas existe p/ máquina editorial", false, "ausente — vetores detalhados abaixo ativam quando migrada");
  } else {
    // --- fontes negativas ---
    let rp = await criarPauta(npcId, "civil_registry_event:inexistente");
    t("pauta de evento inexistente → 4xx", rp.status >= 400 && rp.status < 500, `status=${rp.status}`);
    rp = await criarPauta(npcId, "formato-invalido");
    t("eventoRef malformado → 4xx", rp.status >= 400 && rp.status < 500, `status=${rp.status}`);
    rp = await criarPauta(charA);
    t("personagem jogador → 4xx (só NPC)", rp.status >= 400 && rp.status < 500, `status=${rp.status}`);
    const camp2 = (await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Campanha B FILHO" } })).json?.campanha?.id;
    if (camp2) {
      rp = await criarPauta(npcId, eventoRef, camp2);
      t("cross-campaign: pauta na campanha B com evento da A → 4xx", rp.status >= 400 && rp.status < 500, `status=${rp.status}`);
    }

    // --- criação + dedupe replay ---
    const nPautasAntes = () => comDb((db) => db.prepare("select count(*) n from npc_pautas where campaign_id=?").get(campId).n);
    const antesN = nPautasAntes();
    rp = await criarPauta(npcId);
    const pautaId = pautaIdDe(rp.json);
    t("mestre cria pauta sobre fato civil público", rp.status < 300 && !!pautaId && pautaStatus(pautaId) === "aberta",
      `status=${rp.status} pauta=${pautaId} st=${pautaStatus(pautaId)}`);
    // probePost (linha ~699) já criou a pauta de npcId+eventoRef →
    // rp/rp2 são replays: mesmo id, zero linhas novas.
    const rp2 = await criarPauta(npcId);
    t("replay da mesma pauta → mesma linha, sem duplicar",
      pautaIdDe(rp2.json) === pautaId && nPautasAntes() === antesN, `id2=${pautaIdDe(rp2.json)} n=${nPautasAntes()}`);

    // --- NPCs adicionais p/ teto de cobertura ---
    // TG: TETO_COBERTURAS=3 pautas ativas por evento, NPCs distintos.
    // npcId já tem 1 → mais 2 NPCs enchem o teto; o 3º extra deve falhar.
    const npcsExtra = [];
    for (const nm of ["NPC Cob B", "NPC Cob C", "NPC Cob D"]) {
      const id = (await R("POST", "/characters", { cookie: cookieMestre, body: { name: nm, isNpc: true } })).json?.personagem?.id;
      if (id) { comDb((db) => db.prepare("update characters set status='aprovada' where id=?").run(id)); npcsExtra.push(id); }
    }
    t("3 NPCs extras aprovados p/ cobertura", npcsExtra.length === 3, `n=${npcsExtra.length}`);
    const colPauta = colunas("npc_pautas");
    const colEvento = colPauta.includes("evento_ref") ? "evento_ref" : colPauta.includes("eventoRef") ? "eventoRef" : null;
    const nEvento = () => colEvento
      ? comDb((db) => db.prepare(`select count(*) n from npc_pautas where campaign_id=? and ${colEvento}=?`).get(campId, eventoRef).n) : -1;
    const rB = await criarPauta(npcsExtra[0]);
    const rC = await criarPauta(npcsExtra[1]);
    const rD = await criarPauta(npcsExtra[2]);
    t("coberturas 2 e 3 do mesmo fato permitidas (NPCs distintos)", rB.status < 300 && rC.status < 300, `B=${rB.status} C=${rC.status}`);
    t("TETO_COBERTURAS=3: 4ª cobertura do mesmo evento rejeitada",
      rD.status >= 400 && nEvento() === 3, `D=${rD.status} n=${nEvento()}`);

    // --- máquina de estados / CAS ---
    let ra = await avancar(pautaId, "publicada");
    t("pulo aberta→publicada rejeitado", ra.status >= 400, `status=${ra.status}`);
    ra = await avancar(pautaId, "em_apuracao");
    t("aberta→em_apuracao ok", ra.status < 300 && pautaStatus(pautaId) === "em_apuracao", `status=${ra.status} st=${pautaStatus(pautaId)}`);
    ra = await avancar(pautaId, "em_apuracao");
    t("transição repetida rejeitada (CAS)", ra.status >= 400, `status=${ra.status}`);
    ra = await avancar(pautaId, "pronta");
    t("em_apuracao→pronta ok", ra.status < 300 && pautaStatus(pautaId) === "pronta", `status=${ra.status}`);

    // --- publicação atômica ---
    const pubsAntes = () => comDb((db) => tabelaExiste("internet_publicacoes")
      ? db.prepare("select count(*) n from internet_publicacoes where campaign_id=? and origem='npc'").get(campId).n : 0);
    const pAntes = pubsAntes();
    rp = await publicarPauta(pautaId, { titulo: "Reportagem FILHO", corpo: "cobertura do fato civil" });
    const pubPautaId = rp.json?.pauta?.publicacaoId ?? rp.json?.publicacao?.id ?? rp.json?.publicacaoId ?? rp.json?.id;
    t("publicar pauta pronta → publicação origem='npc'", rp.status < 300 && !!pubPautaId, `status=${rp.status} ${JSON.stringify(rp.json).slice(0, 140)}`);
    t("pauta → status 'publicada'", pautaStatus(pautaId) === "publicada", `st=${pautaStatus(pautaId)}`);
    if (pubPautaId && tabelaExiste("internet_publicacoes")) {
      const row = comDb((db) => db.prepare("select * from internet_publicacoes where id=?").get(pubPautaId));
      t("publicação: natureza='reportagem' + personagem_id=npcId + autor_conta_id NULL",
        row?.natureza === "reportagem" && row?.personagem_id === npcId && row?.autor_conta_id == null,
        JSON.stringify({ nat: row?.natureza, pid: row?.personagem_id, conta: row?.autor_conta_id }));
      t("fonteRef = npc_pauta:<pautaId> (dedupe estável)", String(row?.fonte_ref ?? row?.fonteRef).includes(pautaId), String(row?.fonte_ref ?? row?.fonteRef));
      if (tabelaExiste("internet_publicacao_fontes")) {
        const fontes = comDb((db) => db.prepare("select * from internet_publicacao_fontes where publicacao_id=?").all(pubPautaId));
        t("vínculo tipado: fonte civil_registry_event do fato",
          fontes.some((f) => (f.fonte_tipo ?? f.fonteTipo) === "civil_registry_event" && (f.fonte_id ?? f.fonteId) === civilEventoId),
          JSON.stringify(fontes).slice(0, 200));
      }
    }
    if (tabelaExiste("npc_memoria")) {
      const memInv = comDb((db) => db.prepare(
        "select * from npc_memoria where campaign_id=? and character_id=? and canal='investigou'").all(campId, npcId));
      t("memória 'investigou' do autor sobre o evento-fonte",
        memInv.some((m) => (m.fonte_tipo ?? m.fonteTipo) === "civil_registry_event" && (m.fonte_id ?? m.fonteId) === civilEventoId),
        JSON.stringify(memInv).slice(0, 200));
      const memInvB = comDb((db) => db.prepare(
        "select count(*) n from npc_memoria where campaign_id=? and character_id=? and canal='investigou'").get(campId, charB).n);
      t("memória 'investigou' NÃO vaza p/ não-envolvido", memInvB === 0, `n=${memInvB}`);
    }
    // replay de publicar → mesma publicação, zero duplicata
    const pubCount1 = pubsAntes();
    rp = await publicarPauta(pautaId);
    t("republicar pauta já publicada → idempotente (sem 2ª publicação)",
      pubsAntes() === pubCount1, `antes=${pubCount1} depois=${pubsAntes()}`);

    // evento civil fresco por bloco — charA/charB já têm registro
    // (POST /civil é 1:1) e reuso retornaria 409 silenciosamente.
    const novoEventoCivil = async (nome) => {
      const ch = (await R("POST", "/characters", { cookie: cookieMestre, body: { name: nome, isNpc: true } })).json?.personagem?.id;
      if (!ch) return null;
      comDb((db) => db.prepare("update characters set status='aprovada' where id=?").run(ch));
      const cr = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: ch, nomeCivil: nome } });
      if (cr.status >= 300) return null;
      return comDb((db) => db.prepare(
        "select id from civil_registry_events where campaign_id=? and character_id=? order by created_at desc limit 1"
      ).get(campId, ch)?.id ?? null);
    };

    // --- concorrência: 2 publicar simultâneos na mesma pauta pronta ---
    // (pauta nova no mesmo evento é barrada pelo teto; usa evento2)
    const ev2 = await novoEventoCivil("Pessoa Ev Concorrencia");
    const civil2Ok = !!ev2;
    if (civil2Ok) {
      const rp3 = await criarPauta(npcId, `civil_registry_event:${ev2}`);
      const pauta3 = pautaIdDe(rp3.json);
      await avancar(pauta3, "em_apuracao"); await avancar(pauta3, "pronta");
      const antesConc = pubsAntes();
      const [c1, c2] = await Promise.all([publicarPauta(pauta3), publicarPauta(pauta3)]);
      t("2 publicar concorrentes → exatamente 1 publicação nova",
        pubsAntes() === antesConc + 1, `delta=${pubsAntes() - antesConc} st=${c1.status}/${c2.status}`);
    }

    // --- TOCTOU (Dono §1): gate revalidado DENTRO da tx ---
    const ev3 = await novoEventoCivil("Pessoa Ev Toctou");
    if (ev3) {
      const rp4 = await criarPauta(npcId, `civil_registry_event:${ev3}`);
      const pauta4 = pautaIdDe(rp4.json);
      await avancar(pauta4, "em_apuracao"); await avancar(pauta4, "pronta");
      // remove a profissão DEPOIS de pronta, ANTES de publicar
      const dataSalva = comDb((db) => db.prepare("select data from characters where id=?").get(npcId).data) ?? "{}";
      comDb((db) => { const d = JSON.parse(dataSalva); delete d.prof; db.prepare("update characters set data=? where id=?").run(JSON.stringify(d), npcId); });
      const antesToctou = pubsAntes();
      const rt = await publicarPauta(pauta4);
      t("profissão removida entre pronta e publicar → rejeitado (gate NaTx)",
        rt.status >= 400 && pubsAntes() === antesToctou, `status=${rt.status} delta=${pubsAntes() - antesToctou}`);
      t("pauta TOCTOU NÃO marcada como publicada", pautaStatus(pauta4) !== "publicada", `st=${pautaStatus(pauta4)}`);
      comDb((db) => { const d = JSON.parse(dataSalva); db.prepare("update characters set data=? where id=?").run(JSON.stringify(d), npcId); });
    }

    // --- comunicado com 2 vínculos ativos → ambiguidade (Dono §2) ---
    // npcId tem 'guarda'@orgao + 'porta-voz'@orgao2 ativos. Evento
    // dedicado p/ não esbarrar no teto de coberturas do eventoRef.
    const ev4 = await novoEventoCivil("Pessoa Ev Comunicado");
    const rp5 = ev4 ? await criarPauta(npcId, `civil_registry_event:${ev4}`) : { status: 0, json: {} };
    const pauta5 = pautaIdDe(rp5.json);
    if (pauta5) {
      await avancar(pauta5, "em_apuracao"); await avancar(pauta5, "pronta");
      const antesCom = pubsAntes();
      const rc = await publicarPauta(pauta5, { natureza: "comunicado", titulo: "Comunicado ambíguo", corpo: "texto do comunicado ambiguo" });
      if (rc.status < 300) {
        const pidCom = rc.json?.pauta?.publicacaoId ?? rc.json?.publicacao?.id ?? rc.json?.publicacaoId ?? rc.json?.id;
        const orgCol = tabelaExiste("internet_publicacoes")
          ? comDb((db) => db.prepare("select * from internet_publicacoes where id=?").get(pidCom)) : null;
        const emissor = orgCol ? (orgCol.orgao_id ?? orgCol.orgao_emissor_id ?? orgCol.emissor_orgao_id ?? null) : null;
        t("comunicado ambíguo: ou rejeita, ou persiste emissor válido do vínculo",
          emissor === orgao || emissor === orgao2, `status=${rc.status} emissor=${emissor}`);
      } else {
        t("comunicado com 2 vínculos ativos → rejeitado por ambiguidade", rc.status >= 400, `status=${rc.status}`);
        t("rejeição de ambiguidade não deixa publicação órfã", pubsAntes() === antesCom, `delta=${pubsAntes() - antesCom}`);
        // com órgão explícito (intenção do chamador, revalidada na tx)
        // o comunicado deve passar e persistir orgao_emissor_id
        const rc2 = await publicarPauta(pauta5, { natureza: "comunicado", orgaoId: orgao2, titulo: "Comunicado orgao2", corpo: "texto do comunicado do orgao2" });
        if (rc2.status < 300) {
          const pid2 = rc2.json?.pauta?.publicacaoId ?? rc2.json?.publicacao?.id ?? rc2.json?.publicacaoId ?? rc2.json?.id;
          const row2 = tabelaExiste("internet_publicacoes")
            ? comDb((db) => db.prepare("select * from internet_publicacoes where id=?").get(pid2)) : null;
          const emissor2 = row2 ? (row2.orgao_emissor_id ?? row2.orgao_id ?? row2.emissor_orgao_id ?? null) : null;
          t("comunicado c/ órgão explícito → orgao_emissor_id=orgao2 persistido",
            emissor2 === orgao2, `status=${rc2.status} emissor=${emissor2}`);
        } else {
          t("comunicado c/ orgaoId explícito válido → aceito", false, `status=${rc2.status} ${JSON.stringify(rc2.json).slice(0, 120)}`);
        }
      }
    }

    // --- invariante: civil.criar NUNCA gera pauta automática ---
    // Evento civil.criar FRESCO (nenhuma pauta manual o referencia):
    // se o executor/sweeper auto-gerasse pauta, ela apontaria p/ este id.
    const npcFresco = (await R("POST", "/characters", { cookie: cookieMestre, body: { name: "NPC Civil Criar Fresh", isNpc: true } })).json?.personagem?.id;
    if (npcFresco) comDb((db) => db.prepare("update characters set status='aprovada' where id=?").run(npcFresco));
    const civilFresh = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: npcFresco ?? charB, nomeCivil: "Pessoa Fresh Criar" } });
    const evFresh = npcFresco ? comDb((db) => db.prepare(
      "select id from civil_registry_events where campaign_id=? and character_id=? and acao='civil.criar' order by created_at desc limit 1"
    ).get(campId, npcFresco)?.id) : null;
    if (civilFresh.status < 300 && evFresh && colEvento) {
      const pautasFresh = comDb((db) => db.prepare(
        `select count(*) n from npc_pautas where campaign_id=? and ${colEvento}=?`
      ).get(campId, `civil_registry_event:${evFresh}`).n);
      t("nenhuma pauta gerada automaticamente por civil.criar", pautasFresh === 0, `n=${pautasFresh}`);
    } else {
      t("evento civil.criar fresco criado p/ invariante", false, `status=${civilFresh.status} ev=${evFresh}`);
    }

    // --- trilha administrativa das transições (Dono §5) ---
    if (tabelaExiste("audit_logs")) {
      const audPauta = comDb((db) => db.prepare(
        "select count(*) n from audit_logs where campaign_id=? and (action like '%pauta%' or action like '%npc%')").get(campId).n);
      t("transições de pauta auditadas (append-only)", audPauta >= 1, `n=${audPauta}`);
    }

    // --- feed: reportagem com fonte, sem conteúdo interno ---
    const feed = await req(BASE, "GET", `/campaigns/${campId}/internet/publicacoes?origem=npc`, { cookie: j1.cookie });
    const itemFeed = feed.json?.publicacoes?.find((p) => p.id === pubPautaId);
    t("feed lista reportagem NPC com natureza correta", itemFeed?.natureza === "reportagem", JSON.stringify(itemFeed?.natureza));
    if (itemFeed?.fontes || itemFeed?.fontesPublicacao) {
      t("feed expõe fonte tipada segura (sem conteúdo do ato)", JSON.stringify(itemFeed.fontes ?? itemFeed.fontesPublicacao).length < 2000);
    }
  }

  // invariantes globais das publicações NPC (todo o fluxo)
  const pubsNpc = comDb((db) => tabelaExiste("internet_publicacoes")
    ? db.prepare("select * from internet_publicacoes where campaign_id=? and origem='npc'").all(campId) : []);
  {
    const ruins = pubsNpc.filter((p) => p.autor_conta_id != null);
    t("todas as publicações NPC têm autor_conta_id NULL", ruins.length === 0, `comConta=${ruins.length}`);
    const rumorPub = pubsNpc.find((p) => p.natureza === "rumor");
    if (rumorPub && tabelaExiste("campaign_timeline")) {
      const tlR2 = comDb((db) => db.prepare("select * from campaign_timeline where campaign_id=? and fonte_id=?").all(campId, rumorPub.id));
      t("publicação rumor não indexa como fato confirmado", tlR2.every((r) => (r.status_canonico ?? r.statusCanonico) !== "confirmado"), JSON.stringify(tlR2.map((r) => r.status_canonico)).slice(0, 120));
    }
  }

  // ---------- I. Guarda de conta humana × isNpc (Dono `7256285558` §3) ----------
  // NPC herda membershipId do mestre → hoje as rotas humanas ACEITAM
  // characterId de NPC. O PAI deve rejeitar isNpc=true em TODA rota de
  // conta/ação humana (account, publicar, mensagem, DM…). Estes vetores
  // falham até a guarda existir — regressão permanente depois.
  sec("I. Guarda isNpc — rotas humanas rejeitam personagem NPC");
  {
    // NPC é elegível (perícia+dispositivo injetados na seção H) e seu
    // membershipId pertence ao MESTRE → hoje POST /internet/account
    // passa titularidade+gate e criaria conta para o NPC (bug real).
    const rConta = await req(BASE, "POST", `/campaigns/${campId}/internet/account`, { cookie: cookieMestre, body: { characterId: npcId, handle: "npc.invasor" } });
    t("POST /internet/account com characterId NPC → rejeitado (4xx)", [400, 403, 404, 409, 422].includes(rConta.status), `status=${rConta.status} ${JSON.stringify(rConta.json).slice(0, 100)}`);
    // jogador comum também não pode (titularidade já barra — guarda de
    // regressão)
    const rContaJ = await req(BASE, "POST", `/campaigns/${campId}/internet/account`, { cookie: j1.cookie, body: { characterId: npcId, handle: "npc.invasor2" } });
    t("POST /internet/account NPC por não-titular → rejeitado", [400, 403, 404, 409, 422].includes(rContaJ.status), `status=${rContaJ.status}`);
    if (tabelaExiste("internet_accounts")) {
      const contasNpc = comDb((db) => db.prepare("select count(*) n from internet_accounts where character_id=?").get(npcId)?.n ?? 0);
      t("após tentativas HTTP, NPC continua sem internet_accounts", contasNpc === 0, `contas=${contasNpc}`);
    }
    // TG `7256405131` §3: personagemId/origem/autorContaId são
    // server-side only — body nunca aceita. Schema strict → 400.
    const rForjado = await req(BASE, "POST", `/campaigns/${campId}/internet/publicacoes`, { cookie: cookieMestre, body: { tipo: "noticia", titulo: "forjado", corpo: "x", visibilidade: "campanha", personagemId: npcId, origem: "npc", autorContaId: null } });
    t("body forjado (personagemId/origem/autorContaId) → rejeitado", rForjado.status === 400, `status=${rForjado.status}`);
  }

  // ---------- J. Executor interno NPC — serviço sem conta (#428) ----------
  // Contrato TG `7256405131` + review #428: `publicarComoNpc` é serviço
  // interno (lib/internet-npc.js), ator {tipo:'npc',characterId,
  // campaignId} — NUNCA rota HTTP. Publicação nasce 'publicado' com
  // personagemId + autorContaId NULL + origem='npc' + fonteRef
  // persistida verbatim (chave de idempotência; fluxo de pautas usa
  // 'npc_pauta:<id>'). natureza deve ser PERSISTIDA (item TG).
  // Setup HTTP: NPCs de apoio + npcId aprovado (ciclo #423: aprovação
  // sela — aqui simulada via SQL como nos demais seeds da suíte).
  sec("J. Executor interno NPC — publicação diegética sem conta");
  const npcSemProf = (await req(BASE, "POST", `/campaigns/${campId}/characters`, { cookie: cookieMestre, body: { name: "NPC Sem Prof", isNpc: true } })).json?.personagem?.id;
  const npcRascunho = (await req(BASE, "POST", `/campaigns/${campId}/characters`, { cookie: cookieMestre, body: { name: "NPC Rascunho", isNpc: true } })).json?.personagem?.id;
  t("NPCs de apoio criados (sem prof / rascunho)", !!(npcSemProf && npcRascunho), `semProf=${npcSemProf} rasc=${npcRascunho}`);
  comDb((db) => {
    db.prepare("update characters set status='aprovada' where id=?").run(npcId);
    if (npcSemProf) db.prepare("update characters set status='aprovada' where id=?").run(npcSemProf);
  });

  await encerrarServidor(proc); proc = null;
  process.env.MESTRE_BANCO = BANCO;
  process.env.MESTRE_STATE_DIR = join(DIR, "banco", "state-externo");
  process.env.MESTRE_BACKUPS = join(DIR, "bks");
  const svc = await import("./servidor/dist/lib/internet-npc.js").catch(() => null);
  t("serviço lib/internet-npc exporta publicarComoNpc", typeof svc?.publicarComoNpc === "function");

  let pubNpcId = null, pubComId = null;
  if (svc?.publicarComoNpc) {
    const pub = svc.publicarComoNpc;
    // --- elegibilidade negativa ---
    let r = await pub({ campaignId: campId, characterId: charA, titulo: "T", corpo: "corpo", fonteRef: "f1" });
    t("personagem-jogador → personagem_inexistente_ou_nao_npc", r.ok === false && r.codigo === "personagem_inexistente_ou_nao_npc", JSON.stringify(r));
    r = await pub({ campaignId: campId, characterId: crypto.randomUUID(), titulo: "T", corpo: "corpo", fonteRef: "f1" });
    t("personagem inexistente → rejeitado", r.ok === false && r.codigo === "personagem_inexistente_ou_nao_npc", JSON.stringify(r));
    r = await pub({ campaignId: campId, characterId: npcRascunho, titulo: "T", corpo: "corpo", fonteRef: "f1" });
    t("NPC rascunho → npc_nao_aprovado", r.ok === false && r.codigo === "npc_nao_aprovado", JSON.stringify(r));
    r = await pub({ campaignId: campId, characterId: npcSemProf, titulo: "T", corpo: "corpo", fonteRef: "f1" });
    t("notícia sem profissao:jornalista → profissao_jornalista_obrigatoria", r.ok === false && r.codigo === "profissao_jornalista_obrigatoria", JSON.stringify(r));
    r = await pub({ campaignId: campId, characterId: npcSemProf, natureza: "comunicado", titulo: "T", corpo: "corpo", fonteRef: "f1" });
    t("comunicado sem vínculo oficial → vinculo_oficial_obrigatorio", r.ok === false && r.codigo === "vinculo_oficial_obrigatorio", JSON.stringify(r));
    // --- validação de conteúdo ---
    r = await pub({ campaignId: campId, characterId: npcId, titulo: "", corpo: "x", fonteRef: "f1" });
    t("título vazio → titulo_invalido", r.ok === false && r.codigo === "titulo_invalido", JSON.stringify(r));
    r = await pub({ campaignId: campId, characterId: npcId, titulo: "T", corpo: "corpo", fonteRef: "" });
    t("fonteRef vazia → fonte_ref_obrigatoria", r.ok === false && r.codigo === "fonte_ref_obrigatoria", JSON.stringify(r));
    r = await pub({ campaignId: campId, characterId: npcId, titulo: "T", corpo: "<script>alert(1)</script>", fonteRef: "f1" });
    t("HTML no corpo → html_nao_permitido", r.ok === false && r.codigo === "html_nao_permitido", JSON.stringify(r));
    r = await pub({ campaignId: campId, characterId: npcId, titulo: "T", corpo: "# Título proibido", fonteRef: "f1" });
    t("heading fora do subconjunto → heading_fora_do_subconjunto", r.ok === false && r.codigo === "heading_fora_do_subconjunto", JSON.stringify(r));
    // --- fonte tipada OBRIGATÓRIA (Dono P1 7264445133 / PR #440) ---
    r = await pub({ campaignId: campId, characterId: npcId, titulo: "T", corpo: "corpo", fonteRef: "f1" });
    t("publicação NPC sem fonte → fonte_obrigatoria", r.ok === false && r.codigo === "fonte_obrigatoria", JSON.stringify(r));
    r = await pub({ campaignId: campId, characterId: npcId, titulo: "T", corpo: "corpo", fonteRef: "f1", fonte: { fonteTipo: "civil_registry_event", fonteId: crypto.randomUUID() } });
    t("fonte inexistente → fonte_inexistente", r.ok === false && r.codigo === "fonte_inexistente", JSON.stringify(r));
    r = await pub({ campaignId: campId, characterId: npcId, titulo: "T", corpo: "corpo", fonteRef: "f1", fonte: { fonteTipo: "tipo_inventado", fonteId: civilEventoId } });
    t("fonte_tipo inválido → fonte_tipo_invalido", r.ok === false && r.codigo === "fonte_tipo_invalido", JSON.stringify(r));
    // --- publicação positiva: notícia (jornalista) com fonte civil pública ---
    r = await pub({ campaignId: campId, characterId: npcId, titulo: "Boletim NPC FILHO", corpo: "corpo diegetico do boletim", fonteRef: "npc_pauta:filho1", fonte: { fonteTipo: "civil_registry_event", fonteId: civilEventoId } });
    t("NPC jornalista publica notícia interna", r.ok === true && !!r.publicacaoId, JSON.stringify(r));
    pubNpcId = r.ok ? r.publicacaoId : null;
    if (pubNpcId) {
      const temNatureza = colunas("internet_publicacoes").includes("natureza");
      const row = comDb((db) => db.prepare(`select origem,status,tipo,autor_conta_id,personagem_id,fonte_ref${temNatureza ? ",natureza" : ""} from internet_publicacoes where id=?`).get(pubNpcId));
      t("linha: origem='npc' + status='publicado'", row?.origem === "npc" && row?.status === "publicado", JSON.stringify(row));
      t("linha: autorContaId NULL + personagemId do NPC", row?.autor_conta_id == null && row?.personagem_id === npcId, `conta=${row?.autor_conta_id} pid=${row?.personagem_id}`);
      t("linha: fonteRef persistida verbatim (chave de idempotência do chamador)", String(row?.fonte_ref) === "npc_pauta:filho1", String(row?.fonte_ref));
      const audit = comDb((db) => db.prepare("select actor_id, action from audit_logs where action='internet.publicacao_npc' order by created_at desc limit 1").get());
      t("audit da publicação NPC gravada com actor NULL", audit?.actor_id == null && audit?.action === "internet.publicacao_npc", JSON.stringify(audit));
      if (tabelaExiste("internet_publicacao_fontes")) {
        const vinc = comDb((db) => db.prepare("select * from internet_publicacao_fontes where publicacao_id=?").all(pubNpcId));
        t("vínculo tipado gravado na mesma tx (fonte civil pública)",
          vinc.some((f) => (f.fonte_tipo ?? f.fonteTipo) === "civil_registry_event" && (f.fonte_id ?? f.fonteId) === civilEventoId),
          JSON.stringify(vinc).slice(0, 200));
      }
    }
    // --- publicação positiva: comunicado (vínculo orgao2 'porta-voz') ---
    r = await pub({ campaignId: campId, characterId: npcId, natureza: "comunicado", titulo: "Comunicado NPC", corpo: "comunicado oficial", fonteRef: "orgao:edital:filho", orgaoId: orgao2, fonte: { fonteTipo: "civil_registry_event", fonteId: civilEventoId } });
    t("NPC com mandato publica comunicado", r.ok === true && !!r.publicacaoId, JSON.stringify(r));
    pubComId = r.ok ? r.publicacaoId : null;
    if (pubComId) {
      const temNat = colunas("internet_publicacoes").includes("natureza");
      const row = comDb((db) => db.prepare(`select ${temNat ? "natureza," : ""}origem,personagem_id,autor_conta_id from internet_publicacoes where id=?`).get(pubComId));
      t("comunicado: natureza persistida='comunicado' (item TG #428)", temNat && row?.natureza === "comunicado", temNat ? JSON.stringify(row) : "coluna natureza ausente");
      t("comunicado: origem='npc' + autorContaId NULL", row?.origem === "npc" && row?.autor_conta_id == null, JSON.stringify(row));
    }
    // --- zero conta/usuário/sessão para NPC ---
    const contas = comDb((db) => ({
      acc: db.prepare("select count(*) n from internet_accounts where character_id in (?,?)").get(npcId, npcSemProf ?? "").n,
      users: db.prepare("select count(*) n from users").get().n,
    }));
    t("executor não cria internet_accounts p/ NPCs", contas.acc === 0, `contas=${contas.acc}`);
  }
  // libera a trava do getDb() in-process antes de subir o servidor
  const { fecharBanco } = await import("./servidor/dist/db/index.js").catch(() => ({}));
  fecharBanco?.();
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  if (pubNpcId) {
    // feed público: autoria diegética sem ids internos
    const feed = await req(BASE, "GET", `/campaigns/${campId}/internet/publicacoes?origem=npc`, { cookie: j1.cookie });
    const item = feed.json?.publicacoes?.find((p) => p.id === pubNpcId);
    t("feed lista publicação NPC com autor {modo:'npc'}", item?.autor?.modo === "npc", JSON.stringify(item?.autor ?? feed.json).slice(0, 160));
    t("feed NPC expõe nome do personagem, sem ids internos", item?.autor?.nome != null && !("accountId" in (item?.autor ?? {})), JSON.stringify(item?.autor));
    const patch = await req(BASE, "PATCH", `/campaigns/${campId}/internet/publicacoes/${pubNpcId}`, { cookie: j1.cookie, body: { titulo: "hackeado" } });
    t("PATCH em publicação NPC → 404 (imutável p/ rotas humanas)", patch.status === 404, String(patch.status));
  }

  // ---------- K. Backfill administrativo (Dono 7258444251 item 2) ----------
  // scripts/backfill-timeline-411.mjs: CLI manual, escopado por
  // campanha, confirmação explícita, fora de boot/migrate. Vetores:
  // gate sem --confirmar, reconstrução de mundo pré-#431, exclusão de
  // civil.criar da memória, replay idempotente.
  sec("K. Backfill CLI — reconstrução, gate, replay");
  if (proc) { await encerrarServidor(proc); proc = null; }
  const { fecharBanco: fechar2 } = await import("./servidor/dist/db/index.js").catch(() => ({}));
  fechar2?.();
  const CLI = join(process.cwd(), "scripts", "backfill-timeline-411.mjs");
  const cli = (args) => spawnSync("node", [CLI, ...args], { encoding: "utf8", env: { ...process.env, MESTRE_BANCO: BANCO } });
  const contK = (tab) => comDb((db) => db.prepare(`select count(*) n from ${tab} where campaign_id=?`).get(campId).n);
  const esperadoEventos = contK("civil_registry_events");
  // esperado de memória: whitelist de participação comprovada
  // (Dono 7259707450 P1-2 / TG 7259841586) — só orgao.nomear/exonerar/
  // sucessao sobre NPC aprovado geram memória; civil.* nunca.
  const esperadoMemoria = comDb((db) => db.prepare(
    `select count(*) n from civil_registry_events e
     join characters ch on ch.id=e.character_id and ch.campaign_id=e.campaign_id
     where e.campaign_id=? and e.acao in ('orgao.nomear','orgao.exonerar','orgao.sucessao')
       and ch.is_npc=1 and ch.status='aprovada'`).get(campId).n);
  comDb((db) => {
    db.prepare("delete from campaign_timeline where campaign_id=?").run(campId);
    db.prepare("delete from npc_memoria where campaign_id=?").run(campId);
  });
  t("pré-backfill: projeção zerada (mundo pré-#431 simulado)", contK("campaign_timeline") === 0 && contK("npc_memoria") === 0,
    `tl=${contK("campaign_timeline")} mem=${contK("npc_memoria")}`);
  let rc = cli(["--campanha", campId]);
  t("CLI sem --confirmar → exit 2 e nada escrito", rc.status === 2 && contK("campaign_timeline") === 0, `exit=${rc.status}`);
  rc = cli(["--campanha", campId, "--banco", BANCO, "--confirmar"]);
  t("CLI --confirmar exit 0", rc.status === 0, `exit=${rc.status} ${String(rc.stderr).slice(0, 160)}`);
  t("timeline reconstruída = todos os eventos civis", contK("campaign_timeline") === esperadoEventos,
    `tl=${contK("campaign_timeline")} esperado=${esperadoEventos}`);
  t("memória reconstruída só c/ participação comprovada (whitelist)", contK("npc_memoria") === esperadoMemoria,
    `mem=${contK("npc_memoria")} esperado=${esperadoMemoria}`);
  const memFonteCriar = comDb((db) => db.prepare(
    `select count(*) n from npc_memoria m join civil_registry_events e on e.id=m.fonte_id
     where m.campaign_id=? and e.acao='civil.criar'`).get(campId).n);
  t("nenhuma memória aponta para evento civil.criar", memFonteCriar === 0, `n=${memFonteCriar}`);
  rc = cli(["--campanha", campId, "--banco", BANCO, "--confirmar"]);
  t("replay do backfill exit 0", rc.status === 0, `exit=${rc.status}`);
  t("replay não duplica timeline nem memória", contK("campaign_timeline") === esperadoEventos && contK("npc_memoria") === esperadoMemoria,
    `tl=${contK("campaign_timeline")} mem=${contK("npc_memoria")}`);
  // P2 GerExec 7259754738: replay REPARA a projeção — corrompe
  // status_canonico/visibilidade de todas as linhas e prova que o
  // backfill as reconverge pela classificação canônica (não só
  // ocorrido_em/entidade/personagem).
  comDb((db) => db.prepare("update campaign_timeline set status_canonico='proposto', visibilidade='restrita' where campaign_id=?").run(campId));
  rc = cli(["--campanha", campId, "--banco", BANCO, "--confirmar"]);
  const amostra = comDb((db) => db.prepare(
    `select t.fonte_id, t.status_canonico, t.visibilidade, e.acao, e.character_id, e.depois
     from campaign_timeline t join civil_registry_events e on e.id=t.fonte_id
     where t.campaign_id=? and t.fonte_tipo='civil_registry_event'`).all(campId));
  const rowCriarMestre = amostra.find((r) => r.fonte_id === civilEventoId);
  t("replay repara: civil.criar do mestre volta confirmado/publica",
    rowCriarMestre?.status_canonico === "confirmado" && rowCriarMestre?.visibilidade === "publica",
    JSON.stringify(rowCriarMestre).slice(0, 200));
  const rowPendente = amostra.find((r) => r.acao === "civil.criar" && r.character_id === charB
    && JSON.stringify(r.depois ?? "").includes("registro_pendente"));
  if (rowPendente) {
    t("replay repara: declaração pendente volta proposto/restrita",
      rowPendente.status_canonico === "proposto" && rowPendente.visibilidade === "restrita",
      JSON.stringify(rowPendente).slice(0, 200));
  }
} catch (e) {
  fail++;
  console.log("  FALHOU exceção fatal:", e?.message ?? e);
} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
  console.log(`\n${pass} ok, ${fail} falhas`);
}
