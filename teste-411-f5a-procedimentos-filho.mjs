// TDD FILHO — F5a Motor de Procedimentos Públicos (#411, contrato TG
// v1.2 canônico `7264334383` + adendo v1.2.1 `7272511934` —
// classificação fail-closed `restrita`, 7 verbos, entidade só
// `procedure_request`; errata `7272749848` realinhada). Migration:
// número livre no journal no merge (≥0063 hoje). Suíte escrita
// contra o CONTRATO antes da implementação: baseline deve falhar
// (404) até o PAI entregar.
// Vetores FILHO: escopo por papel, sigilo de campos `restrito`,
// anti-duplicidade 409, ciclo protocolo→triagem→decisão, recurso
// ligado, cancelar/anular auditado, NPC designado em posto vago,
// cross-campaign, enumerstador, trilha `procedimento.*` em
// civil_registry_events (append-only, snapshots sem dados do
// requerente), taxa pendente sem ledger, projeção timeline.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, sessao, encerrarServidor, limparDir,
} from "./teste-base.mjs";
import { hashSenha } from "./servidor/dist/lib/password.js";
import { classificarEventoCivil, MEMORIA_PARTICIPACAO_ACOES } from "./servidor/dist/lib/timeline.js";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-f5a-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  // ---------- seeds: órgão + funcionário + requerentes + NPC ----------
  sec("Seeds — órgão, cargos, personagens");
  const orgao = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Prefeitura F5a", tipo: "prefeitura", sigla: "PFF" } })).json?.orgao?.id;
  const charJ1 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Cidadao F5a" } })).json?.personagem?.id;
  const charJ2 = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Cidadao Dois F5a" } })).json?.personagem?.id;
  const charFunc = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Funcionario F5a" } })).json?.personagem?.id;
  // funcionário: j1 vinculado ao órgão com cargo aceito pelo procedimento
  await R("POST", `/orgaos/${orgao}/membros`, { cookie: cookieMestre, body: { characterId: charFunc, membershipId: j1.membershipId, cargo: "atendente" } });
  // j3: membro do órgão com cargo FORA de cargosAceitos (v1.1 decisão 1:
  // competência = org_members.cargo ∩ procedures.data.cargosAceitos)
  const uidJ3 = crypto.randomUUID();
  const agoraSeed = Date.now();
  { const db = abrirDb(BANCO);
    db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
      .run(uidJ3, "f5a_j3", "J3 F5a", await hashSenha("senha-jogador-123"), agoraSeed, agoraSeed);
    db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'jogador','ativo',?,?,?)")
      .run(crypto.randomUUID(), campId, uidJ3, agoraSeed, agoraSeed, agoraSeed);
    db.close(); }
  const j3 = { cookie: sessao(BANCO, uidJ3) };
  const charJ3 = (await R("POST", "/characters", { cookie: j3.cookie, body: { name: "J3 F5a" } })).json?.personagem?.id;
  // membershipId do j3: consulta direta (mesmo padrão do espectador)
  let membJ3Id = null;
  { const db = abrirDb(BANCO);
    membJ3Id = db.prepare("select id from memberships where campaign_id=? and user_id=?").get(campId, uidJ3)?.id;
    db.close(); }
  if (orgao && charJ3 && membJ3Id) {
    await R("POST", `/orgaos/${orgao}/membros`, { cookie: cookieMestre, body: { characterId: charJ3, membershipId: membJ3Id, cargo: "porteiro" } });
  }
  t("seeds base", !!(orgao && charJ1 && charJ2 && charFunc && charJ3 && membJ3Id));

  // procedimento com requisitos (campo restrito) + cargosAceitos
  const procBody = {
    organId: orgao,
    nome: "Certidao de Residencia F5a", tipo: "certidao",
    descricao: "Certidao basica", requisitos: [
      { campo: "nomeCivil", rotulo: "Nome civil" },
      { campo: "rendaDeclarada", rotulo: "Renda", restrito: true },
    ],
    taxaCents: 0, prazoDias: 5, status: "ativo",
    data: { cargosAceitos: ["atendente", "chefe"] },
  };
  let r = await R("POST", "/procedures", { cookie: cookieMestre, body: procBody });
  t("mestre cria procedimento → 2xx", r.status >= 200 && r.status < 300, String(r.status));
  const procId = r.json?.procedimento?.id ?? r.json?.procedure?.id ?? r.json?.id;
  t("procedimento retorna id", !!procId, JSON.stringify(r.json).slice(0, 120));
  sec("Criação — permissões e validação");
  r = await R("POST", "/procedures", { cookie: j1.cookie, body: procBody });
  t("jogador cria procedimento → 403", r.status === 403, String(r.status));
  r = await R("POST", "/procedures", { cookie: cookieMestre, body: { ...procBody, organId: "org-inexistente" } });
  t("órgão inexistente → 404/422", [404, 422].includes(r.status), String(r.status));
  r = await R("POST", "/procedures", {});
  t("sem sessão → 401", r.status === 401);
  // cross-campaign
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp F5a B" } });
  const camp2Id = camp2.json?.campanha?.id;
  if (camp2Id) {
    r = await req(BASE, "POST", `/campaigns/${camp2Id}/procedures`, { cookie: cookieMestre, body: procBody });
    t("cross-campaign cria procedimento → 404 (órgão de outra campanha)", [404].includes(r.status), String(r.status));
    r = await req(BASE, "GET", `/campaigns/${camp2Id}/procedures`, { cookie: cookieMestre });
    t("mestre lista procedimentos da campanha B → 200", r.status === 200, String(r.status));
  }

  sec("Pedidos — abertura e escopo");
  if (procId) {
    r = await R("POST", `/procedures/${procId}/pedidos`, { cookie: j1.cookie, body: { characterId: charJ1, dados: { nomeCivil: "Cidadao F5a", rendaDeclarada: 3200 } } });
    t("requerente abre pedido → 2xx", r.status >= 200 && r.status < 300, String(r.status));
    const pedido1 = r.json?.pedido?.id ?? r.json?.request?.id ?? r.json?.id;
    const protocolo = r.json?.pedido?.protocolo ?? r.json?.protocolo;
    t("pedido retorna id", !!pedido1, JSON.stringify(r.json).slice(0, 160));
    // v1.1 decisão 4: protocolo AAAA-NNNN, sequência por (campanha, órgão, ano)
    t("protocolo AAAA-NNNN", /^\d{4}-\d{4}$/.test(String(protocolo)), String(protocolo));

    // anti-duplicidade: mesmo personagem + procedimento em andamento → 409
    r = await R("POST", `/procedures/${procId}/pedidos`, { cookie: j1.cookie, body: { characterId: charJ1, dados: { nomeCivil: "Cidadao F5a" } } });
    t("pedido duplicado em andamento → 409", r.status === 409, String(r.status));

    // outro cidadão pode abrir o mesmo procedimento
    r = await R("POST", `/procedures/${procId}/pedidos`, { cookie: j2.cookie, body: { characterId: charJ2, dados: { nomeCivil: "Cidadao Dois" } } });
    t("outro requerente abre pedido → 2xx", r.status >= 200 && r.status < 300, String(r.status));
    const pedido2 = r.json?.pedido?.id ?? r.json?.request?.id ?? r.json?.id;
    const protocolo2 = r.json?.pedido?.protocolo ?? r.json?.protocolo;
    // sequência por (campanha, órgão, ano): mesmo órgão incrementa
    t("protocolo mesmo órgão incrementa", /^\d{4}-\d{4}$/.test(String(protocolo2)) && Number(String(protocolo2).split("-")[1]) === Number(String(protocolo).split("-")[1]) + 1, `${protocolo} → ${protocolo2}`);

    // personagem alheio: j1 tenta abrir pedido em nome de charJ2 → 403/404
    r = await R("POST", `/procedures/${procId}/pedidos`, { cookie: j1.cookie, body: { characterId: charJ2, dados: {} } });
    t("pedido em nome de personagem alheio → 403/404", [403, 404].includes(r.status), String(r.status));

    sec("Listagem — escopo por papel");
    r = await R("GET", "/procedures", { cookie: cookieMestre });
    t("mestre lista procedimentos → 200", r.status === 200, String(r.status));
    const listaMestre = r.json?.procedimentos ?? r.json?.procedures ?? [];
    t("lista do mestre contém o procedimento", listaMestre.some((p) => p.id === procId), `n=${listaMestre.length}`);

    r = await R("GET", "/pedidos", { cookie: j1.cookie });
    t("requerente lista pedidos → 200", r.status === 200, String(r.status));
    const listaJ1 = r.json?.pedidos ?? r.json?.requests ?? [];
    t("j1 vê o próprio pedido", listaJ1.some((p) => p.id === pedido1), `n=${listaJ1.length}`);
    // adjudicação Dono 7280426941: default 'meus' = só pedidos próprios,
    // MESMO para funcionário — união implícita proibida
    t("j1 default 'meus' NÃO vê pedido do j2", !listaJ1.some((p) => p.id === pedido2), `ids=${listaJ1.map((p) => p.id).join(",")}`);
    // requerente puro j2 NÃO vê pedido alheio do j1
    r = await R("GET", "/pedidos", { cookie: j2.cookie });
    const listaJ2 = r.json?.pedidos ?? r.json?.requests ?? [];
    t("requerente j2 NÃO vê pedido do j1", !listaJ2.some((p) => p.id === pedido1), `ids=${listaJ2.map((p) => p.id).join(",")}`);

    // funcionário j1 com escopo=orgao explícito vê a fila do órgão (ambos)
    r = await R("GET", `/pedidos?escopo=orgao&organId=${orgao}`, { cookie: j1.cookie });
    t("escopo=orgao funcionário → 200", r.status === 200, String(r.status));
    const listaFunc = r.json?.pedidos ?? r.json?.requests ?? [];
    t("funcionário vê pedidos do próprio órgão (escopo=orgao)", listaFunc.length >= 2 && listaFunc.some((p) => p.id === pedido2), `n=${listaFunc.length}`);
    // requerente puro j2 pedindo escopo=orgao → negado
    r = await R("GET", `/pedidos?escopo=orgao&organId=${orgao}`, { cookie: j2.cookie });
    t("escopo=orgao requerente sem cargo → 403/404", [403, 404].includes(r.status), String(r.status));
    // organId inexistente → 4xx
    r = await R("GET", "/pedidos?escopo=orgao&organId=org-inexistente", { cookie: j1.cookie });
    t("escopo=orgao organId inexistente → 4xx", r.status >= 400 && r.status < 500, String(r.status));

    // espectador: sem pedidos próprios nem órgão
    const agora = Date.now();
    const uidEsp = crypto.randomUUID();
    { const db = abrirDb(BANCO);
      db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
        .run(uidEsp, "f5a_esp", "Esp F5a", await hashSenha("senha-jogador-123"), agora, agora);
      db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'espectador','ativo',?,?,?)")
        .run(crypto.randomUUID(), campId, uidEsp, agora, agora, agora);
      db.close(); }
    const cookieEsp = sessao(BANCO, uidEsp);
    r = await R("GET", "/pedidos", { cookie: cookieEsp });
    t("espectador lista pedidos → 200 vazio ou 403", [200, 403].includes(r.status), String(r.status));
    if (r.status === 200) {
      const listaEsp = r.json?.pedidos ?? r.json?.requests ?? [];
      t("espectador vê ZERO pedidos", listaEsp.length === 0, `n=${listaEsp.length}`);
    }
    r = await R("GET", `/pedidos/${pedido1}`, { cookie: cookieEsp });
    t("espectador detalhe alheio → 403/404", [403, 404].includes(r.status), String(r.status));

    sec("Detalhe — sigilo de campos restritos");
    r = await R("GET", `/pedidos/${pedido1}`, { cookie: j1.cookie });
    t("requerente lê próprio pedido → 200", r.status === 200, String(r.status));
    const corpoJ1 = JSON.stringify(r.json);
    t("requerente vê campo restrito (rendaDeclarada)", corpoJ1.includes("3200") || corpoJ1.includes("rendaDeclarada"), corpoJ1.slice(0, 200));

    r = await R("GET", `/pedidos/${pedido1}`, { cookie: j2.cookie });
    t("outro cidadão detalhe alheio → 403/404", [403, 404].includes(r.status), String(r.status));

    // funcionário do órgão vê completo (tem cargo)
    r = await R("GET", `/pedidos/${pedido1}`, { cookie: j1.cookie });
    t("funcionário lê pedido do órgão → 200", r.status === 200, String(r.status));

    sec("Triagem e decisão — ciclo de vida");
    // membro do órgão SEM cargo aceito tenta triar → deve falhar
    r = await R("POST", `/pedidos/${pedido1}/triagem`, { cookie: j3.cookie, body: { acao: "aceitar" } });
    t("membro sem cargoAceito triagem → 403/404", [403, 404].includes(r.status), String(r.status));

    // funcionário triagem aceita → em_analise
    r = await R("POST", `/pedidos/${pedido1}/triagem`, { cookie: j1.cookie, body: { acao: "aceitar" } });
    t("funcionário triagem aceita → 2xx", r.status >= 200 && r.status < 300, String(r.status));
    const stAposTriagem = r.json?.pedido?.status ?? r.json?.status;
    t("status avança p/ análise", /analise|triagem/.test(String(stAposTriagem)), String(stAposTriagem));

    // decisão: deferido com resultado
    r = await R("POST", `/pedidos/${pedido1}/decidir`, { cookie: j1.cookie, body: { decisao: "deferido", resultado: { documento: "CERT-001", emitidoEm: "2026-11-29" } } });
    t("funcionário decide deferido → 2xx", r.status >= 200 && r.status < 300, String(r.status));
    const stFinal = r.json?.pedido?.status ?? r.json?.status;
    t("status final deferido", /deferido/.test(String(stFinal)), String(stFinal));

    // requerente vê resultado
    r = await R("GET", `/pedidos/${pedido1}`, { cookie: j1.cookie });
    const corpoPos = JSON.stringify(r.json);
    t("requerente vê resultado deferido", /CERT-001|deferido/.test(corpoPos), corpoPos.slice(0, 200));

    // duplicidade liberada após decisão? (pedido1 decidido — novo pedido mesmo char+proc pode abrir)
    r = await R("POST", `/procedures/${procId}/pedidos`, { cookie: j1.cookie, body: { characterId: charJ1, dados: { nomeCivil: "Cidadao F5a" } } });
    t("novo pedido pós-decisão → 2xx (anti-duplicata só em andamento)", r.status >= 200 && r.status < 300, String(r.status));

    sec("Indeferido → recurso → cancelar → anular");
    // pedido2 (j2) vai a indeferido pelo funcionário
    r = await R("POST", `/pedidos/${pedido2}/triagem`, { cookie: j1.cookie, body: { acao: "aceitar" } });
    r = await R("POST", `/pedidos/${pedido2}/decidir`, { cookie: j1.cookie, body: { decisao: "indeferido", motivo: "documento ilegivel" } });
    t("pedido2 indeferido", r.status >= 200 && r.status < 300, String(r.status));

    // recurso pelo requerente j2 → sub-pedido ligado (ato recorrer)
    r = await R("POST", `/pedidos/${pedido2}/recurso`, { cookie: j2.cookie, body: { motivo: "documento estava legivel" } });
    t("requerente abre recurso → 2xx", r.status >= 200 && r.status < 300, String(r.status));
    const recurso = r.json?.pedido?.id ?? r.json?.request?.id ?? r.json?.id;
    t("recurso é sub-pedido ligado", !!recurso && recurso !== pedido2, `recurso=${recurso} pedido2=${pedido2}`);
    // triar/devolver/decidir no sub-pedido de recurso p/ cobrir os
    // 7 verbos canônicos (devolver = devolução p/ complemento)
    if (recurso) {
      r = await R("POST", `/pedidos/${recurso}/triagem`, { cookie: j1.cookie, body: { acao: "devolver" } });
      t("triagem devolve recurso p/ complemento → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
      r = await R("POST", `/pedidos/${recurso}/decidir`, { cookie: j1.cookie, body: { decisao: "deferido", resultado: { documento: "CERT-REC-1" } } });
      t("recurso decidido deferido → 2xx", r.status >= 200 && r.status < 300, `${r.status}`);
    }

    // cancelar: pedido em andamento do j1 (o reaberto pós-decisão)
    // identificar o pedido mais recente de j1
    r = await R("GET", "/pedidos", { cookie: j1.cookie });
    const listaJ1b = r.json?.pedidos ?? r.json?.requests ?? [];
    const aberto = listaJ1b.find((p) => p.id !== pedido1 && /protocolo|triagem|analise|complemento|recurso/.test(String(p.status)));
    if (aberto) {
      r = await R("POST", `/pedidos/${aberto.id}/cancelar`, { cookie: j1.cookie, body: {} });
      t("requerente cancela pedido em andamento → 2xx", r.status >= 200 && r.status < 300, String(r.status));
      // cancelar de novo → erro
      r = await R("POST", `/pedidos/${aberto.id}/cancelar`, { cookie: j1.cookie, body: {} });
      t("cancelar pedido já cancelado → 4xx", r.status >= 400, String(r.status));
    } else t("pedido em andamento p/ cancelar encontrado", false, JSON.stringify(listaJ1b.map((p) => p.status)));

    // anular: mestre reverte decisão do pedido1 com motivo → auditado
    r = await R("POST", `/pedidos/${pedido1}/anular`, { cookie: cookieMestre, body: { motivo: "erro de digitacao no documento" } });
    t("mestre anula decisão → 2xx", r.status >= 200 && r.status < 300, String(r.status));
    // anulação sem motivo → 400/422
    r = await R("POST", `/pedidos/${pedido1}/anular`, { cookie: cookieMestre, body: {} });
    t("anular sem motivo → 400/422", [400, 422].includes(r.status), String(r.status));

    // Trilha v1.2 canônica (TG `7264334383`, adjudicação Dono
    // `7264200443` §3): trilha ÚNICA = civil_registry_events, acoes
    // sob namespace `procedimento.*`, entidade='procedure_request',
    // organId obrigatório, snapshots completos SEM dados do
    // requerente, atorId=userId (NPC designado: characterId + atorId
    // NULL), audit_logs SOMENTE segurança/infra, PROIBIDA tabela
    // procedure_events ou coluna paralela de histórico.
    { const db = abrirDb(BANCO);
      const cols = db.prepare("select name from pragma_table_info('civil_registry_events')").all().map((x) => x.name);
      db.close();
      t("civil_registry_events tem colunas do contrato (acao/entidade/entidade_id/organ_id/ator_id/character_id/antes/depois)",
        ["acao","entidade","entidade_id","organ_id","ator_id","character_id","antes","depois"].every((c) => cols.includes(c)), cols.join(","));
    }
    // PROIBIÇÃO v1.2: sem tabela procedure_events nem coluna paralela
    { const db = abrirDb(BANCO);
      const tabs = db.prepare("select name from sqlite_master where type='table'").all().map((x) => x.name);
      t("não existe tabela procedure_events (trilha paralela proibida)",
        !tabs.some((n) => /procedure_events|procedure_event/i.test(n)), tabs.filter((n) => /proc/i.test(n)).join(","));
      const colsPed = db.prepare("select name from pragma_table_info('procedure_requests')").all().map((x) => x.name);
      t("procedure_requests sem coluna paralela de trilha",
        !colsPed.some((n) => /historico|trilha|eventos|log/i.test(n)), colsPed.join(","));
      db.close();
    }
    { const db = abrirDb(BANCO);
      // escopo v1.2.1: SÓ entidade='procedure_request' — catálogo
      // `procedures` não emite civil_registry_events no MVP
      // (CRUD de catálogo = configuração do órgão).
      const idsEscopo = [procId, pedido1, pedido2, aberto?.id, recurso].filter(Boolean);
      const evs = db.prepare("select * from civil_registry_events where campaign_id=? order by created_at").all(campId)
        .filter((e) => idsEscopo.includes(e.entidade_id)
          || JSON.stringify(e).includes(pedido1) || JSON.stringify(e).includes(pedido2));
      db.close();
      t("civil_registry_events registra atos do ciclo", evs.length > 0, `n=${evs.length}`);
      // namespace canônico procedimento.* — 8 verbos exatos da spec
      const acoesPed = new Set(evs.map((e) => String(e.acao)));
      t("acoes sob namespace procedimento.*", [...acoesPed].every((a) => /^procedimento\./.test(a)) && acoesPed.size > 0, [...acoesPed].join("|"));
      t("entidade='procedure_request' em TODOS os atos do escopo",
        evs.every((e) => e.entidade === "procedure_request"), [...new Set(evs.map((e) => e.entidade))].join(","));
      t("zero eventos com entidade='procedure' (catálogo não emite trilha civil)",
        !evs.some((e) => e.entidade === "procedure"), [...new Set(evs.map((e) => e.entidade))].join(","));
      t("organ_id preenchido (órgão do procedimento obrigatório, nunca NULL)", evs.every((e) => e.organ_id === orgao || e.organ_id), `org=${orgao}`);
      // snapshots sanitizados v1.2 canônico: shape de domínio do
      // pedido {status,protocolo,procedureId,characterId,motivo?,
      // resultado?} — nunca `dados` do requerente
      const ALLOW_SNAP = new Set(["status", "protocolo", "procedureId", "characterId", "motivo", "resultado"]);
      let snapOk = true, snapMsg = "", chavesVistas = new Set();
      for (const e of evs) {
        for (const col of ["antes", "depois"]) {
          const v = e[col];
          if (v == null) continue;
          try {
            const o = typeof v === "string" ? JSON.parse(v) : v;
            if (o && typeof o === "object" && !Array.isArray(o)) {
              for (const k of Object.keys(o)) { chavesVistas.add(k); if (!ALLOW_SNAP.has(k)) { snapOk = false; snapMsg = `chave indevida '${k}' em ${e.acao}.${col}`; } }
            }
          } catch { /* não-JSON: formato scalar tolerado */ }
        }
      }
      t("snapshots sanitizados: shape canônico do pedido", snapOk, snapMsg || [...chavesVistas].join(","));
      const blobSnap = JSON.stringify(evs.map((e) => ({ a: e.antes, d: e.depois })));
      t("snapshots não vazam dados do requerente", !/rendaDeclarada|3200|1500|dados/.test(blobSnap), blobSnap.slice(0, 240));
      // ator: atos humanos têm ator_id (userId); nenhum evento com
      // character_id de NPC designado aqui (será checado na seção NPC)
      const comAtor = evs.filter((e) => e.ator_id || e.character_id);
      t("eventos distinguem ator (ator_id/character_id)", comAtor.length === evs.length && evs.length > 0, `comAtor=${comAtor.length}/${evs.length}`);
      // append-only real (#435): update E delete direto devem falhar
      let appendOk = true, appendMsg = "";
      { const db2 = abrirDb(BANCO);
        try { db2.prepare("update civil_registry_events set depois='x' where campaign_id=?").run(campId); appendOk = false; appendMsg = "update aceito"; }
        catch (e) { appendMsg = "update: " + String(e).slice(0, 60); }
        try { db2.prepare("delete from civil_registry_events where campaign_id=?").run(campId); appendOk = false; appendMsg += " | delete aceito"; }
        catch (e) { appendMsg += " | delete: " + String(e).slice(0, 60); }
        db2.close(); }
      t("civil_registry_events append-only (update+delete rejeitados)", appendOk, appendMsg);
      // cobertura de TODOS os atos do ciclo (v1.2 §8 aceite):
      // abrir, triagem, decidir, recorrer, cancelar, anular
      { const db2 = abrirDb(BANCO);
        const todos = db2.prepare("select acao, entidade_id from civil_registry_events where campaign_id=?").all(campId);
        db2.close();
        const uni = await R("GET", "/pedidos", { cookie: cookieMestre });
        const idsPedidos = new Set([pedido1, pedido2, aberto?.id, recurso, ...(uni.json?.pedidos ?? uni.json?.requests ?? []).map((p) => p.id)].filter(Boolean));
        const doEscopo = todos.filter((e) => idsPedidos.has(e.entidade_id) || e.entidade_id === procId);
        const acoes = new Set(doEscopo.map((e) => String(e.acao)));
        // 7 verbos canônicos EXATOS v1.2 (`7264334383`) — só atos de
        // pedido; catálogo procedures não emite evento civil
        const VERBOS = ["abrir", "triar", "devolver", "decidir", "recorrer", "cancelar", "anular"];
        for (const v of VERBOS) {
          t(`trilha cobre procedimento.${v}`, acoes.has(`procedimento.${v}`), [...acoes].join("|"));
        }
        // exatamente 1 evento por ato: nenhum par duplicado mesmo
        // (acao,entidade_id) com created_at idêntico — tolerante a
        // timestamps distintos; o contrato exige 1 evento por ato,
        // então pares (acao,id) repetidos só se justifica por atos
        // repetidos reais. Assert mínimo: sem duplicata exata.
        const chaves = doEscopo.map((e) => `${e.acao}|${e.entidade_id}`);
        const dups = chaves.filter((k, i) => chaves.indexOf(k) !== i);
        t("sem evento duplicado exato por (acao,pedido)", dups.length === 0, dups.slice(0, 3).join(","));
      }
      // projeção timeline: todo insert em civil_registry_events
      // projeta em campaign_timeline pelo hook existente (#431).
      // v1.2.1 `7272511934` §1: atos procedimento.* projetam como
      // 'restrita' SEMPRE em F5a (fail-closed branch antes do
      // default) — nunca 'publica'.
      { const db2 = abrirDb(BANCO);
        const colsT = db2.prepare("select name from pragma_table_info('campaign_timeline')").all().map((x) => x.name);
        if (colsT.includes("fonte_tipo") && colsT.includes("fonte_id")) {
          const fonteIds = new Set(evs.map((e) => e.id));
          const acaoPorFonte = new Map(evs.map((e) => [e.id, String(e.acao)]));
          const tl = db2.prepare("select * from campaign_timeline where campaign_id=?").all(campId)
            .filter((x) => fonteIds.has(x.fonte_id));
          db2.close();
          t("timeline projeta eventos procedimento.*", tl.length > 0, `n=${tl.length}`);
          const procTl = tl.filter((x) => String(acaoPorFonte.get(x.fonte_id) ?? "").startsWith("procedimento."));
          t("timeline: todo ato procedimento.* projeta 'restrita' (fail-closed F5a)",
            procTl.length > 0 && procTl.every((x) => x.visibilidade === "restrita"),
            procTl.map((x) => `${acaoPorFonte.get(x.fonte_id)}→${x.visibilidade}`).join("|"));
          t("timeline: statusCanonico 'confirmado' nos atos procedimento.*",
            procTl.every((x) => x.status_canonico === "confirmado" || x.statusCanonico === "confirmado"),
            procTl.map((x) => String(x.status_canonico ?? x.statusCanonico)).join("|"));
        } else { db2.close(); t("campaign_timeline existe p/ projeção", false, "schema ausente"); }
      }
      // audit_logs NÃO duplica atos de procedimento (sem entityType='procedure_request')
      let dup = 0;
      { const db2 = abrirDb(BANCO);
        const colsA = db2.prepare("select name from pragma_table_info('audit_logs')").all().map((x) => x.name);
        const cTipo = colsA.includes("entityType") ? "entityType" : colsA.includes("entity_type") ? "entity_type" : null;
        if (cTipo) dup = db2.prepare(`select count(*) n from audit_logs where campaign_id=? and "${cTipo}"='procedure_request'`).get(campId).n;
        db2.close(); }
      t("audit_logs não duplica atos de procedimento", dup === 0, `dup=${dup}`);
    }
  }

  sec("Classificador fail-closed — vetores unitários lib (v1.2 §3)");
  // TODO verbo procedimento.* → confirmado/restrita mesmo sem
  // situacaoRegistro/camposRestritos (default seria 'publica' — o
  // branch explícito é obrigatório). Roda mesmo com rotas 404.
  for (const v of ["abrir", "triar", "devolver", "decidir", "recorrer", "cancelar", "anular"]) {
    const cl = classificarEventoCivil({ acao: `procedimento.${v}` });
    t(`classificarEventoCivil procedimento.${v} → confirmado/restrita`,
      cl.statusCanonico === "confirmado" && cl.visibilidade === "restrita",
      JSON.stringify(cl));
  }
  t("MEMORIA_PARTICIPACAO_ACOES sem verbo procedimento.*",
    [...MEMORIA_PARTICIPACAO_ACOES].every((a) => !String(a).startsWith("procedimento.")),
    [...MEMORIA_PARTICIPACAO_ACOES].join(","));

  sec("NPC designado — posto vago processa");
  // órgão novo SEM membro humano → NPC (personagem isNpc vinculado) decide
  const orgaoVago = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Cartorio Vago F5a", tipo: "outro", sigla: "CVF" } })).json?.orgao?.id;
  const npc = (await R("POST", "/characters", { cookie: cookieMestre, body: { name: "NPC Atendente F5a", isNpc: true } })).json?.personagem?.id;
  if (orgaoVago && npc) {
    await R("POST", `/orgaos/${orgaoVago}/membros`, { cookie: cookieMestre, body: { characterId: npc, cargo: "atendente" } });
    const procVago = (await R("POST", "/procedures", { cookie: cookieMestre, body: { ...procBody, organId: orgaoVago, nome: "Proc Vago F5a" } })).json?.procedimento?.id ?? (await R("GET", "/procedures", { cookie: cookieMestre })).json?.procedimentos?.find((p) => p.nome === "Proc Vago F5a")?.id;
    if (procVago) {
      r = await R("POST", `/procedures/${procVago}/pedidos`, { cookie: j2.cookie, body: { characterId: charJ2, dados: { nomeCivil: "Cidadao Dois F5a", rendaDeclarada: 1500 } } });
      const pedidoVago = r.json?.pedido?.id ?? r.json?.request?.id ?? r.json?.id;
      const protocoloVago = r.json?.pedido?.protocolo ?? r.json?.protocolo;
      t("pedido em órgão de posto vago/NPC → 2xx", r.status >= 200 && r.status < 300, String(r.status));
      // sequência é por (campanha, órgão, ano): órgão novo recomeça em -0001
      t("protocolo novo órgão recomeça sequência", /^\d{4}-0001$/.test(String(protocoloVago)), String(protocoloVago));
      // NPC decide por regra (requisitos ok + sem taxa → deferido)
      await new Promise((s) => setTimeout(s, 300));
      r = await R("GET", `/pedidos/${pedidoVago}`, { cookie: cookieMestre });
      const stNpc = r.json?.pedido?.status ?? r.json?.status;
      t("NPC processa pedido (status avançou)", /deferido|indeferido|analise/.test(String(stNpc)), String(stNpc));

      // decisão do NPC é determinística e registrada em
      // civil_registry_events: character_id do NPC + ator_id NULL
      // (ato sem conta — precedente origem='npc' editorial, v1.2)
      {
        const db = abrirDb(BANCO);
        const evNpc = db.prepare("select * from civil_registry_events where campaign_id=? order by created_at").all(campId)
          .filter((e) => e.entidade_id === pedidoVago || JSON.stringify(e).includes(pedidoVago));
        db.close();
        const blob = JSON.stringify(evNpc);
        t("trilha do pedido NPC registra ato (procedimento.*)", evNpc.length > 0 && /procedimento\./.test(blob), blob.slice(0, 200) || "sem eventos");
        t("NPC designado: character_id=npc e ator_id NULL",
          evNpc.length > 0 && evNpc.some((e) => e.character_id === npc && !e.ator_id),
          evNpc.map((e) => `c=${e.character_id} a=${e.ator_id}`).join(" | ").slice(0, 200));
      }

      // v1.1 decisão 2: mestre pode abrir protocolo EM NOME de NPC (auditado)
      const procVago2 = procVago; // mesmo procedimento, NPC como requerente
      r = await R("POST", `/procedures/${procVago2}/pedidos`, { cookie: cookieMestre, body: { characterId: npc, dados: { nomeCivil: "NPC Atendente F5a" } } });
      t("mestre abre pedido em nome de NPC → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    } else t("procedimento do órgão vago criado", false, "procVago null");
  } else t("seeds órgão vago + NPC", false, `orgao=${orgaoVago} npc=${npc}`);

  sec("Taxa pendente — não movimenta ledger (v1.2 §4, gate FILHO)");
  // taxaCents registra como pending SEM mover money_transactions
  // (débito/crédito SUSPENSO até F6). Prova: contagem de
  // money_transactions idêntica antes/depois de abrir pedido com taxa.
  {
    const procTaxa = (await R("POST", "/procedures", { cookie: cookieMestre, body: { ...procBody, organId: orgao, nome: "Proc Taxa F5a", taxaCents: 500 } })).json?.procedimento?.id ?? (await R("GET", "/procedures", { cookie: cookieMestre })).json?.procedimentos?.find((p) => p.nome === "Proc Taxa F5a")?.id;
    t("procedimento com taxaCents criado", !!procTaxa);
    if (procTaxa) {
      const contaLedger = () => { const db = abrirDb(BANCO); const n = db.prepare("select count(*) n from money_transactions").get().n; db.close(); return n; };
      const antesLedger = contaLedger();
      r = await R("POST", `/procedures/${procTaxa}/pedidos`, { cookie: j2.cookie, body: { characterId: charJ2, dados: { nomeCivil: "Cidadao Dois F5a" } } });
      const pedidoTaxa = r.json?.pedido?.id ?? r.json?.request?.id ?? r.json?.id;
      t("pedido com taxa abre → 2xx", r.status >= 200 && r.status < 300, String(r.status));
      const depoisLedger = contaLedger();
      t("taxa pendente NÃO movimenta money_transactions", depoisLedger === antesLedger, `antes=${antesLedger} depois=${depoisLedger}`);
      // se o pedido expõe taxaStatus/taxa, deve indicar pendente (não pago)
      if (pedidoTaxa) {
        r = await R("GET", `/pedidos/${pedidoTaxa}`, { cookie: j2.cookie });
        const blobTaxa = JSON.stringify(r.json);
        t("taxa registrada como pendente (não paga)", /pendente|pending/i.test(blobTaxa) || !/pago|paid/i.test(blobTaxa), blobTaxa.slice(0, 160));
      }
    }
  }

  sec("Backup/restore — procedures + procedure_requests (gate Dono)");
  // Prova explícita: backup consistente (API SQLite backup) → restore
  // em arquivo novo → contagens, FKs e round-trip idênticos.
  {
    const { copyFileSync, mkdtempSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dest = join(mkdtempSync(join(tmpdir(), "f5a-bkp-")), "restore.db");
    const srcDb = abrirDb(BANCO);
    await srcDb.backup(dest);
    srcDb.close();
    const dst = abrirDb(dest);
    const nProcLive = (() => { const d = abrirDb(BANCO); const n = d.prepare("select count(*) n from procedures").get().n; d.close(); return n; })();
    const nPedLive = (() => { const d = abrirDb(BANCO); const n = d.prepare("select count(*) n from procedure_requests").get().n; d.close(); return n; })();
    const nProcDst = dst.prepare("select count(*) n from procedures").get().n;
    const nPedDst = dst.prepare("select count(*) n from procedure_requests").get().n;
    t("backup: procedures round-trip", nProcDst === nProcLive && nProcLive > 0, `live=${nProcLive} dst=${nProcDst}`);
    t("backup: procedure_requests round-trip", nPedDst === nPedLive && nPedLive > 0, `live=${nPedLive} dst=${nPedDst}`);
    const fkViol = dst.prepare("pragma foreign_key_check").all();
    t("backup: foreign_key_check limpo (FKs íntegras)", fkViol.length === 0, JSON.stringify(fkViol.slice(0, 3)));
    const orfaos = dst.prepare("select count(*) n from procedure_requests pr left join procedures p on p.id = pr.procedure_id where p.id is null").get().n;
    t("backup: zero procedure_requests órfãos de procedure", orfaos === 0, `n=${orfaos}`);
    dst.close();
  }

  sec("Cross-campaign e enumerstador");
  if (camp2Id && procId) {
    // pedido/procedimento de campId acessado via camp2Id → 404
    r = await req(BASE, "GET", `/campaigns/${camp2Id}/procedures/${procId}`, { cookie: cookieMestre });
    t("procedimento cross-campaign → 404", r.status === 404, String(r.status));
    r = await req(BASE, "GET", `/campaigns/${camp2Id}/pedidos`, { cookie: cookieMestre });
    const listaCamp2 = r.json?.pedidos ?? r.json?.requests ?? [];
    t("pedidos da campanha B não incluem pedidos da A", listaCamp2.every((p) => ![pedido1, pedido2].includes(p.id)), `n=${listaCamp2.length}`);
  }
} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
