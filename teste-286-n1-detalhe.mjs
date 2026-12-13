// Smoke #286 — N1 níveis de detalhe do habitante NPC
// (contrato TG 7390226907):
//  A) NPC criado via POST /personagens isNpc nasce nivel_detalhe='comum';
//  B) GET /npc/:id — mestre vê ficha integral; jogador só vê se
//     npcExpostoPublicamente, com data PROJETADA pelo nível
//     (fail-closed: campos de ficha e chaves de nível relevante ocultos);
//  C) POST /npc/:id/detalhe — transições auditadas: comum→relevante→
//     atuante; 'atuante' exige templateVersionId resolvível + ficha
//     completa (mesmos gates de aprovação); rebaixamento exige motivo;
//     mesmo nível = no-op idempotente; jogador → 403; não-NPC → 404.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-n1-detalhe");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "dono_a", j2: "vizinho" }, config: { personagens: { limiteAtivosPorConta: null } } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const q1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const agora = Date.now();
  const tplVer = q1("select id from sheet_versions limit 1")?.id;
  t("setup templateVersionId", !!tplVer);

  const inserirNpc = (nome, data, status = "aprovada", tpl = tplVer) => {
    const id = crypto.randomUUID();
    exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)`,
      id, campId, cenario.membMestre, tpl, nome,
      JSON.stringify(data), "{}", status, 1, agora, agora);
    return id;
  };
  const FICHA_DADOS = {
    for: 5,                       // campo da estrutura (ficha Caçadores)
    personalidade: "desconfiado", // chave de nível 'relevante'
    rotina: "mestre de obras",    // chave livre (essencial — fica)
    __npcVisivel: { visivel: true },
    __simulacao: { acao: "dormir", localId: "local-interno", desdeMundoMs: 123 },
    necessidades_requests: {
      "npc:teste-atividade-123:comer": {
        tipo: "comer", em: 123, medidores: { fome: 55, hidratacao: 0, sanitario: 0 },
      },
    },
    nivel_detalhe: "comum",
  };

  sec("A — criação via POST /personagens isNpc nasce 'comum'");
  let r = await R("POST", "/characters", { cookie: mestre, body: {
    name: "Npc Via Api", isNpc: true, data: { for: 5 },
  } });
  t("A-1 POST characters isNpc → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const npcApiId = r.json?.id ?? r.json?.personagem?.id;
  const dataApi = q1("select data from characters where id=?", npcApiId)?.data;
  t("A-2 data.nivel_detalhe === 'comum'", JSON.parse(dataApi ?? "{}").nivel_detalhe === "comum", dataApi);
  // jogador nunca recebe o campo: forjar via data não injeta
  r = await R("POST", "/characters", { cookie: mestre, body: {
    name: "Jogador Com Injecao", data: { for: 5, nivel_detalhe: "atuante" },
  } });
  const pjId = r.json?.id ?? r.json?.personagem?.id;
  const pjData = JSON.parse(q1("select data from characters where id=?", pjId)?.data ?? "{}");
  t("A-3 personagem de jogador NÃO tem nivel_detalhe", !("nivel_detalhe" in pjData), JSON.stringify(pjData).slice(0, 160));

  sec("B — GET /npc/:id projeção por nível");
  const npcVis = inserirNpc("Habitante Visivel", { ...FICHA_DADOS });
  const npcOculto = inserirNpc("Habitante Oculto", { ...FICHA_DADOS, __npcVisivel: { visivel: false } });
  const npcRascunho = inserirNpc("Habitante Rascunho", { ...FICHA_DADOS }, "rascunho");
  const npcSemTpl = inserirNpc("Habitante Sem Modelo", { ...FICHA_DADOS }, "aprovada", null);
  // Evento interno: o endpoint administrativo deve apresentá-lo ao Mestre,
  // mas nunca incluí-lo na projeção individual do jogador.
  const eventoAtividade = {
    npcId: npcVis, mundoMs: 123, sequencia: "teste-atividade-123",
    anterior: null,
    nova: { acao: "dormir", motivo: "residencia_no_periodo_noturno", localId: "local-interno", empregoId: null },
    desdeMundoMs: 123,
  };
  exec("insert into audit_logs (id,actor_id,campaign_id,guild_id,action,detail,created_at) values (?,?,?,?,?,?,?)",
    crypto.randomUUID(), null, campId, null, "npc.atividade", JSON.stringify(eventoAtividade), agora);

  r = await R("GET", `/npc/${npcVis}`, { cookie: mestre });
  t("B-1 mestre vê ficha integral, atividade atual e histórico", r.status === 200
    && r.json?.nivelDetalhe === "comum"
    && r.json?.data?.for === 5 && r.json?.data?.personalidade === "desconfiado"
    && r.json?.data?.__simulacao?.acao === "dormir"
    && r.json?.data?.necessidades_requests?.["npc:teste-atividade-123:comer"]?.tipo === "comer"
    && r.json?.atividadeAtual?.acao === "dormir"
    && r.json?.historicoAtividades?.length === 1
    && r.json?.historicoAtividades?.[0]?.detail?.nova?.acao === "dormir",
    JSON.stringify(r.json).slice(0, 400));

  r = await R("GET", `/npc/${npcVis}`, { cookie: j1.cookie });
  t("B-2 jogador vê projeção 'comum' (sem ficha, sem relevante)", r.status === 200
    && r.json?.nivelDetalhe === "comum"
    && !("for" in (r.json?.data ?? {}))
    && !("personalidade" in (r.json?.data ?? {}))
    && r.json?.data?.rotina === "mestre de obras"
    && !("__simulacao" in (r.json?.data ?? {}))
    && !("necessidades_requests" in (r.json?.data ?? {}))
    && !("atividadeAtual" in (r.json ?? {}))
    && !("historicoAtividades" in (r.json ?? {})), JSON.stringify(r.json).slice(0, 200));

  r = await R("GET", `/npc/${npcOculto}`, { cookie: j1.cookie });
  t("B-3 NPC não exposto → 404 p/ jogador", r.status === 404, `${r.status}`);
  r = await R("GET", `/npc/${npcOculto}`, { cookie: mestre });
  t("B-4 mesmo NPC → 200 p/ mestre", r.status === 200);
  r = await R("GET", `/npc/${npcRascunho}`, { cookie: j1.cookie });
  t("B-5 NPC rascunho → 404 p/ jogador", r.status === 404, `${r.status}`);
  r = await R("GET", `/npc/${npcVis}`, { cookie: j2.cookie });
  t("B-6 outro jogador também vê projeção sem estado interno nem histórico", r.status === 200
    && !("for" in (r.json?.data ?? {}))
    && !("__simulacao" in (r.json?.data ?? {}))
    && !("necessidades_requests" in (r.json?.data ?? {}))
    && !("atividadeAtual" in (r.json ?? {}))
    && !("historicoAtividades" in (r.json ?? {})));
  r = await R("GET", `/npc/${crypto.randomUUID()}`, { cookie: mestre });
  t("B-7 id inexistente → 404", r.status === 404);

  sec("C — transições de nível auditadas");
  r = await R("POST", `/npc/${npcVis}/detalhe`, { cookie: j1.cookie, body: { nivel: "relevante" } });
  t("C-1 jogador não transiciona → 403", r.status === 403, `${r.status}`);

  r = await R("POST", `/npc/${npcVis}/detalhe`, { cookie: mestre, body: { nivel: "relevante" } });
  t("C-2 comum→relevante → 200", r.status === 200 && r.json?.de === "comum" && r.json?.para === "relevante", JSON.stringify(r.json).slice(0, 200));
  t("C-3 audit npc.detalhe gravado", !!q1("select id from audit_logs where action='npc.detalhe' and campaign_id=?", campId));
  t("C-4 evento civil npc.detalhe restrito", !!q1("select id from civil_registry_events where acao='npc.detalhe' and entidade_id=?", npcVis));

  r = await R("GET", `/npc/${npcVis}`, { cookie: j1.cookie });
  t("C-5 projeção 'relevante' mostra personalidade, esconde ficha e estado interno", r.status === 200
    && r.json?.data?.personalidade === "desconfiado"
    && !("for" in (r.json?.data ?? {}))
    && !("__simulacao" in (r.json?.data ?? {}))
    && !("necessidades_requests" in (r.json?.data ?? {})), JSON.stringify(r.json?.data).slice(0, 200));

  // rebaixamento sem motivo → 422
  r = await R("POST", `/npc/${npcVis}/detalhe`, { cookie: mestre, body: { nivel: "comum" } });
  t("C-6 rebaixar sem motivo → 422", r.status === 422, `${r.status} ${JSON.stringify(r.json)}`);
  // com motivo → ok
  r = await R("POST", `/npc/${npcVis}/detalhe`, { cookie: mestre, body: { nivel: "comum", motivo: "figurante de fundo" } });
  t("C-7 rebaixar com motivo → 200", r.status === 200 && r.json?.para === "comum", JSON.stringify(r.json).slice(0, 160));
  const detAudit = q1("select detail from audit_logs where action='npc.detalhe' and campaign_id=? order by created_at desc limit 1", campId);
  t("C-8 motivo persistido no audit", JSON.parse(detAudit?.detail ?? "{}").motivo === "figurante de fundo", detAudit?.detail);

  // mesmo nível = no-op
  r = await R("POST", `/npc/${npcVis}/detalhe`, { cookie: mestre, body: { nivel: "comum" } });
  t("C-9 mesmo nível → inalterado", r.status === 200 && r.json?.inalterado === true, JSON.stringify(r.json).slice(0, 160));

  sec("D — gate 'atuante' (ficha completa)");
  r = await R("POST", `/npc/${npcSemTpl}/detalhe`, { cookie: mestre, body: { nivel: "atuante" } });
  t("D-1 sem templateVersionId → 422 atuante_exige_template_resolvivel", r.status === 422
    && r.json?.erro === "atuante_exige_template_resolvivel", `${r.status} ${JSON.stringify(r.json)}`);

  r = await R("POST", `/npc/${npcVis}/detalhe`, { cookie: mestre, body: { nivel: "atuante" } });
  t("D-2 comum→atuante (ficha válida) → 200", r.status === 200 && r.json?.para === "atuante", `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);

  r = await R("GET", `/npc/${npcVis}`, { cookie: j1.cookie });
  t("D-3 projeção 'atuante' = ficha integral p/ jogador", r.status === 200
    && r.json?.data?.for === 5 && r.json?.data?.personalidade === "desconfiado"
    && !("__simulacao" in (r.json?.data ?? {}))
    && !("necessidades_requests" in (r.json?.data ?? {})), JSON.stringify(r.json?.data).slice(0, 200));

  sec("Configuração — vínculo de natureza também precisa servir aos NPCs");
  // Isole a validação de NPC: uma ficha de jogador com o mesmo template não
  // pode reprovar a configuração antes de errosVinculoNaturezaNpcCampanha.
  exec("update characters set status='arquivado' where campaign_id=? and is_npc=0", campId);
  // Mesmo com Sangue desligado, campoNaturezaId ainda controla a projeção e
  // não pode apontar para um atributo civil (inteiro) da ficha dos NPCs.
  const configNaturezaCivil = await R("PUT", "/regras/config", {
    cookie: mestre,
    body: { sangue: { habilitado: false, campoNaturezaId: "for" } },
  });
  t("configuração rejeita campo civil de NPC como campoNaturezaId",
    configNaturezaCivil.status === 400
      && /campoNaturezaId/.test(JSON.stringify(configNaturezaCivil.json)),
    JSON.stringify(configNaturezaCivil.json).slice(0, 260));

  sec("Sigilo — a exposição da ficha não revela a natureza");
  const campoNatureza = "classificacao";
  const versao = JSON.parse(q1("select structure from sheet_versions where id=?", tplVer).structure);
  versao.secoes[0].campos.push({
    id: campoNatureza, label: "Natureza", tipo: "selecao_unica", semantico: "livre",
    regraKind: "natureza",
    visibilidade: "todos", opcoes: ["Humano", "Vampiro"],
  });
  versao.secoes[0].campos.push({
    id: "naturezaOculta", label: "Natureza interna", tipo: "selecao_unica", semantico: "livre",
    regraKind: "natureza",
    visibilidade: "mestre", opcoes: ["Lobisomem"],
  });
  for (const id of ["Civil", "Visitante"]) {
    versao.secoes[0].campos.push({
      id, label: id, tipo: "selecao_unica", semantico: "livre",
      regraKind: "natureza", visibilidade: "todos", opcoes: [id],
    });
  }
  exec("update sheet_versions set structure=? where id=?", JSON.stringify(versao), tplVer);
  const ruleSet = q1("select id, config from rule_sets where campaign_id=? and is_active=1", campId);
  const config = JSON.parse(ruleSet.config);
  config.sangue = { habilitado: true, campoNaturezaId: campoNatureza };
  exec("update rule_sets set config=? where id=?", JSON.stringify(config), ruleSet.id);
  // O elemento Vampiro exige um defeito ausente. O campo de origem é privado,
  // então esse diagnóstico deve aparecer para o Mestre, nunca para outro membro.
  exec(
    "insert into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)",
    crypto.randomUUID(), ruleSet.id, "natureza", "Vampiro", "Vampiro",
    null, null, JSON.stringify({ obrigatorios: ["defeito:sede"], gruposExclusividade: ["naturezas-secretas"] }), agora, agora,
  );
  exec(
    "insert into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)",
    crypto.randomUUID(), ruleSet.id, "natureza", "Lobisomem", "Lobisomem",
    null, null, JSON.stringify({ gruposExclusividade: ["naturezas-secretas"] }), agora, agora,
  );
  for (const nome of ["Civil", "Visitante"]) {
    exec(
      "insert into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)",
      crypto.randomUUID(), ruleSet.id, "natureza", nome, nome, null, null,
      JSON.stringify(nome === "Civil" ? { exclusivos: ["natureza:Vampiro", "Visitante"] } : {}), agora, agora,
    );
  }
  for (const natureza of ["Humano", "Vampiro"]) {
    const id = inserirNpc("NPC Sigilo " + natureza, {
      ...FICHA_DADOS, nivel_detalhe: "atuante",
      [campoNatureza]: natureza,
      naturezaOculta: "Lobisomem",
      Civil: "Civil", Visitante: "Visitante",
    });
    const detalhe = await R("GET", `/npc/${id}`, { cookie: j1.cookie });
    const ficha = await req(BASE, "GET", `/characters/${id}`, { cookie: j2.cookie });
    const mestreDetalhe = await R("GET", `/npc/${id}`, { cookie: mestre });
    const mestreFicha = await req(BASE, "GET", `/characters/${id}`, { cookie: mestre });
    t(`jogadores não veem a natureza de ${natureza} nos dois caminhos`,
      detalhe.status === 200 && detalhe.json?.data?.for === 5 && !(campoNatureza in detalhe.json.data)
        && ficha.status === 200 && ficha.json?.ficha?.campos?.for === 5
        && !(campoNatureza in ficha.json.ficha.campos)
        && !ficha.json.ficha.estrutura.secoes.some((secao) => secao.campos.some((campo) => campo.id === campoNatureza)));
    t(`Mestre vê a natureza de ${natureza} nos dois caminhos`,
      mestreDetalhe.status === 200 && mestreDetalhe.json?.data?.[campoNatureza] === natureza
        && mestreFicha.status === 200 && mestreFicha.json?.ficha?.campos?.[campoNatureza] === natureza);
    if (natureza === "Vampiro") {
      const errosJogador = ficha.json?.ficha?.validacao?.erros ?? [];
      const errosMestre = mestreFicha.json?.ficha?.validacao?.erros ?? [];
      t("diagnóstico agregado de naturezas ocultas não vaza para jogador",
        !errosJogador.some((e) => e.codigo === "exclusividade" && e.mensagem.includes("naturezas-secretas")));
      t("Mestre conserva diagnóstico agregado das naturezas",
        errosMestre.some((e) => e.codigo === "exclusividade" && e.mensagem.includes("naturezas-secretas")));
      const conflito = (alvo) => (erro) => erro.codigo === "exclusividade"
        && erro.mensagem.includes("Civil") && erro.mensagem.includes(alvo);
      t("jogador conserva conflito público, mas não o conflito com a natureza",
        errosJogador.some(conflito("Visitante")) && !errosJogador.some(conflito("Vampiro")));
      t("Mestre conserva ambos os conflitos diretos",
        errosMestre.some(conflito("Visitante")) && errosMestre.some(conflito("Vampiro")));
      t("jogador não recebe obrigação derivada da natureza privada",
        !errosJogador.some((e) => e.codigo === "obrigatorio_pendente"
          || /Vampiro|defeito:sede/.test(e.mensagem ?? "")), JSON.stringify(errosJogador));
      t("Mestre recebe a validação integral da obrigação de Vampiro",
        errosMestre.some((e) => e.codigo === "obrigatorio_pendente"
          && /Vampiro/.test(e.mensagem ?? "")), JSON.stringify(errosMestre));
    }
  }

  // NPC de lote-style com ficha incompleta: forçar campo obrigatório
  // criando template com campo obrigatório via estrutura extra? — o
  // template padrão tem 'for' opcional; validamos o gate negativo via
  // NPC sem modelo (D-1) e via dados que violam tipo:
  const npcInvalido = inserirNpc("Habitante Ficha Ruim", { for: "abc", __npcVisivel: { visivel: true }, nivel_detalhe: "relevante" });
  r = await R("POST", `/npc/${npcInvalido}/detalhe`, { cookie: mestre, body: { nivel: "atuante" } });
  t("D-4 ficha inválida p/ atuante → 422", r.status === 422, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);

  sec("E — não-NPC e payload inválido");
  const pj = cenario.personagemMestre ?? cenario.novoPersonagem(cenario.membMestre, "Herói", {});
  r = await R("POST", `/npc/${pj}/detalhe`, { cookie: mestre, body: { nivel: "atuante" } });
  t("E-1 personagem de jogador → 404", r.status === 404, `${r.status}`);
  r = await R("GET", `/npc/${pj}`, { cookie: mestre });
  t("E-2 GET de não-NPC → 404", r.status === 404, `${r.status}`);
  r = await R("POST", `/npc/${npcVis}/detalhe`, { cookie: mestre, body: { nivel: "deus" } });
  t("E-3 nível inválido → 400", r.status === 400, `${r.status}`);
  r = await R("POST", `/npc/${npcVis}/detalhe`, { cookie: mestre, body: { nivel: "comum", extra: 1 } });
  t("E-4 payload com chave extra → 400 (strict)", r.status === 400, `${r.status}`);

  // trilha: comum→relevante (C-2), relevante→comum (C-7),
  // comum→atuante (D-2) = 3 eventos; C-9 no-op não grava.
  const nEventos = q1("select count(*) n from audit_logs where action='npc.detalhe' and campaign_id=?", campId)?.n;
  t("E-5 audit registra só transições reais (3)", Number(nEventos) === 3, `n=${nEventos}`);

  console.log(`\n${pass} passaram, ${fail} falharam`);
  process.exitCode = fail ? 1 : 0;
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
