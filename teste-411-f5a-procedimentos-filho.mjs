// TDD FILHO — F5a Motor de Procedimentos Públicos (#411, contrato TG
// `7245946549`, migration 0053). Suíte escrita contra o CONTRATO antes
// da implementação: baseline deve falhar (404) até o PAI entregar.
// Vetores FILHO: escopo por papel, sigilo de campos `restrito`,
// anti-duplicidade 409, ciclo protocolo→triagem→decisão, recurso
// ligado, cancelar/anular auditado, NPC designado em posto vago,
// cross-campaign e enumerstador.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, sessao, encerrarServidor, limparDir,
} from "./teste-base.mjs";
import { hashSenha } from "./servidor/dist/lib/password.js";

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
    t("j1 NÃO vê pedido do j2", !listaJ1.some((p) => p.id === pedido2), `ids=${listaJ1.map((p) => p.id).join(",")}`);

    r = await R("GET", "/pedidos", { cookie: j1.cookie }); // j1 é funcionário do órgão
    const listaFunc = r.json?.pedidos ?? r.json?.requests ?? [];
    t("funcionário vê pedidos do próprio órgão", listaFunc.length >= 2, `n=${listaFunc.length}`);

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

    // recurso pelo requerente j2 → sub-pedido ligado
    r = await R("POST", `/pedidos/${pedido2}/recurso`, { cookie: j2.cookie, body: { motivo: "documento estava legivel" } });
    t("requerente abre recurso → 2xx", r.status >= 200 && r.status < 300, String(r.status));
    const recurso = r.json?.pedido?.id ?? r.json?.request?.id ?? r.json?.id;
    t("recurso é sub-pedido ligado", !!recurso && recurso !== pedido2, `recurso=${recurso} pedido2=${pedido2}`);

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

    // trilha: errata TG `7251903244` (adjudicação Dono `7251895836` §2) —
    // atos de procedure_request vão para `civil_registry_events`
    // (trilha append-only existente), NÃO para colunas novas de audit_logs.
    { const db = abrirDb(BANCO);
      const cols = db.prepare("select name from pragma_table_info('civil_registry_events')").all().map((x) => x.name);
      const temEntidade = cols.some((c) => /entidade|entit/i.test(c));
      const temAtor = cols.some((c) => /ator|actor|user|personagem/i.test(c));
      db.close();
      t("civil_registry_events suporta entidade+ator", temEntidade && temAtor, cols.join(","));
    }
    { const db = abrirDb(BANCO);
      // atos do pedido1: abertura + decisão (tipos exatos conforme schema)
      const evs = db.prepare("select * from civil_registry_events where campaign_id=? order by created_at").all(campId)
        .filter((e) => JSON.stringify(e).includes(pedido1) || JSON.stringify(e).includes(procId));
      db.close();
      t("civil_registry_events registra atos do pedido", evs.length > 0, `n=${evs.length} ${JSON.stringify(evs.slice(0, 2)).slice(0, 300)}`);
      // origem do ator registrada (v1.1 decisão 5): membro|mestre|npc_designado
      const blobEvs = JSON.stringify(evs);
      t("trilha registra origem do ator", /membro|mestre|npc_designado/i.test(blobEvs), blobEvs.slice(0, 200));
      // append-only: update E delete direto devem falhar
      let appendOk = true, appendMsg = "";
      { const db2 = abrirDb(BANCO);
        try { db2.prepare("update civil_registry_events set depois='x' where campaign_id=?").run(campId); appendOk = false; appendMsg = "update aceito"; }
        catch (e) { appendMsg = "update: " + String(e).slice(0, 60); }
        try { db2.prepare("delete from civil_registry_events where campaign_id=?").run(campId); appendOk = false; appendMsg += " | delete aceito"; }
        catch (e) { appendMsg += " | delete: " + String(e).slice(0, 60); }
        db2.close(); }
      t("civil_registry_events append-only (update+delete rejeitados)", appendOk, appendMsg);
      // QG-1 Q3: cobertura de TODOS os atos — abertura, triagem, decisão,
      // recurso, cancelamento, anulação — nos eventos do escopo criado
      { const db2 = abrirDb(BANCO);
        const todos = db2.prepare("select acao, entidade, entidade_id, ator_id, character_id from civil_registry_events where campaign_id=?").all(campId);
        db2.close();
        // universo de pedidos criados nesta suíte (mestre vê todos)
        const uni = await R("GET", "/pedidos", { cookie: cookieMestre });
        const idsPedidos = new Set([pedido1, pedido2, aberto?.id, ...(uni.json?.pedidos ?? uni.json?.requests ?? []).map((p) => p.id)].filter(Boolean));
        const doEscopo = todos.filter((e) => idsPedidos.has(e.entidade_id) || idsPedidos.has(e.entidadeId) || JSON.stringify(e).includes(procId));
        const acoes = new Set(doEscopo.map((e) => String(e.acao)));
        const cobre = (re) => [...acoes].some((a) => re.test(a));
        t("trilha cobre abertura", cobre(/cria|abertura|abre|solicit/i), [...acoes].join("|"));
        t("trilha cobre triagem", cobre(/triag/i), [...acoes].join("|"));
        t("trilha cobre decisão", cobre(/decis|defer|INDEFER/i), [...acoes].join("|"));
        t("trilha cobre recurso", cobre(/recurso/i), [...acoes].join("|"));
        t("trilha cobre cancelamento", cobre(/cancel/i), [...acoes].join("|"));
        t("trilha cobre anulação", cobre(/anul/i), [...acoes].join("|"));
        // separação de ator: eventos do escopo têm ator_id ou character_id
        // preenchidos conforme o papel (jogador/mestre/NPC)
        const comAtor = doEscopo.filter((e) => e.ator_id || e.character_id);
        t("eventos distinguem ator (ator_id/character_id)", comAtor.length === doEscopo.length && doEscopo.length > 0, `comAtor=${comAtor.length}/${doEscopo.length}`);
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
      // civil_registry_events com origem npc_designado (ator/origem)
      {
        const db = abrirDb(BANCO);
        const evNpc = db.prepare("select * from civil_registry_events where campaign_id=? order by created_at").all(campId)
          .filter((e) => JSON.stringify(e).includes(pedidoVago));
        db.close();
        const blob = JSON.stringify(evNpc);
        t("trilha do pedido NPC registra origem npc_designado", /npc_designado|npc/i.test(blob), blob.slice(0, 200) || "sem eventos");
      }

      // v1.1 decisão 2: mestre pode abrir protocolo EM NOME de NPC (auditado)
      const procVago2 = procVago; // mesmo procedimento, NPC como requerente
      r = await R("POST", `/procedures/${procVago2}/pedidos`, { cookie: cookieMestre, body: { characterId: npc, dados: { nomeCivil: "NPC Atendente F5a" } } });
      t("mestre abre pedido em nome de NPC → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    } else t("procedimento do órgão vago criado", false, "procVago null");
  } else t("seeds órgão vago + NPC", false, `orgao=${orgaoVago} npc=${npc}`);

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
