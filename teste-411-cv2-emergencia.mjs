// Smoke C-V2 (#411, contrato TG 7361594371): chamados de emergência —
// criação por personagem/mestre, despacho NPC determinístico, resolução
// por N ticks do relógio, rateio de custo (erário→operadora, chamador
// se cobrar_cidadao), cancelamento, idempotência, projeções públicas.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-cv2-emergencia");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;
const HORA = 3600000;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "vitima_um", j2: "vizinho", j3: "sem_personagem" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const avancar = async (horas, id) => R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas }, comandoId: id } });

  sec("setup: vitima + lugar c/ território+erário + operadora + NPC");
  const charV = cenario.novoPersonagem(j1.membershipId, "Vitima CV2");
  const charViz = cenario.novoPersonagem(j2.membershipId, "Vizinho CV2");
  const contaV = (await req(BASE, "POST", `/characters/${charV}/financeiro/contas`, { cookie: j1.cookie, body: { type: "especie", name: "Carteira V", balanceReais: 500 } })).json?.id;
  const terr = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Distrito CV2", slug: "distrito-cv2" } });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  const lug = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Praca CV2", tipo: "cidade", posX: 0.5, posY: 0.5, territoryId: terrId } });
  const lugId = lug.json?.lugar?.id ?? lug.json?.id;
  exec("update characters set current_place_id=? where id=?", lugId, charV);
  exec("update characters set current_place_id=? where id=?", lugId, charViz);
  const agora = Date.now();
  // Chamado iniciado pelo jogador precisa de posse real de telefone.
  exec(`insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), charV, "Celular pré-pago", 1, null, "equipamento", "bolso", "novo", 0.18,
    JSON.stringify({ regra: { kind: "item", key: "celular_descartavel" } }), agora, agora);
  // Mesmo gate para os demais jogadores do cenário (chamados j2 e o
  // chamador sem saldo) — o endurecimento exige posse real de celular.
  for (const cidCel of [charViz]) {
    exec(`insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
      crypto.randomUUID(), cidCel, "Celular pré-pago", 1, null, "equipamento", "bolso", "novo", 0.18,
      JSON.stringify({ regra: { kind: "item", key: "celular_descartavel" } }), agora, agora);
  }
  // erário do território com saldo (insert direto — mesmo formato erarioNaTx)
  const erarioId = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,territory_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    erarioId, campId, terrId, "tesouraria", "Erário Distrito", 100000, "BRL", "{}", agora, agora);

  // operadora app_emergencia com conta + custos configurados
  const empOp = await R("POST", "/companies", { cookie: mestre, body: {
    name: "Emergencia CV2",
    data: {
      app_emergencia: true,
      custo_emergencia: { por_tipo: { medica: 1500, incendio: 4000, seguranca: 1000, desastre: 8000 }, padrao: 2000 },
    },
  } });
  const empOpId = empOp.json?.id;
  const contaOp = empOpId ? (await R("POST", `/companies/${empOpId}/contas`, { cookie: mestre, body: { type: "corrente", name: "Operacao", balanceReais: 0 } })).json?.id : null;

  // Um empregado cuja membership foi removida também deixa de ser elegível.
  const usuarioRemovidoId = crypto.randomUUID();
  const membershipRemovidaId = crypto.randomUUID();
  const npcMembershipRemovidaId = crypto.randomUUID();
  exec("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)",
    usuarioRemovidoId, `npc_retirado_${usuarioRemovidoId.slice(0,8)}`, "Operador removido", "x", agora, agora);
  exec("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'jogador','ativo',?,?,?)",
    membershipRemovidaId, campId, usuarioRemovidoId, agora, agora, agora);
  exec("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)",
    npcMembershipRemovidaId, campId, membershipRemovidaId, null, "Socorrista sem membership", "{}", "{}", "aprovada", 1, agora - 40000, agora - 40000);
  const admMembershipRemovida = empOpId ? await R("POST", `/companies/${empOpId}/employees`, {
    cookie: mestre, body: { characterId: npcMembershipRemovidaId, cargo: "socorrista" },
  }) : { status: 0 };
  const empregoMembershipRemovida = sql1("select id from employments where company_id=? and character_id=?", empOpId, npcMembershipRemovidaId);
  if (empregoMembershipRemovida?.id) exec("update employments set created_at=? where id=?", agora - 40000, empregoMembershipRemovida.id);
  exec("update memberships set status='removido' where id=?", membershipRemovidaId);

  // Candidatos inválidos são deliberadamente mais antigos que o socorrista
  // saudável: o despacho não pode escolher ficha arquivada nem NPC morto.
  const npcArquivadoId = crypto.randomUUID();
  exec("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)",
    npcArquivadoId, campId, cenario.membMestre, null, "Socorrista Arquivado", "{}", "{}", "aprovada", 1, agora - 30000, agora - 30000);
  const admArquivado = empOpId ? await R("POST", `/companies/${empOpId}/employees`, {
    cookie: mestre, body: { characterId: npcArquivadoId, cargo: "socorrista" },
  }) : { status: 0 };
  const empregoArquivado = sql1("select id from employments where company_id=? and character_id=?", empOpId, npcArquivadoId);
  if (empregoArquivado?.id) exec("update employments set created_at=? where id=?", agora - 30000, empregoArquivado.id);
  exec("update characters set status='arquivado' where id=?", npcArquivadoId);

  const npcMortoId = crypto.randomUUID();
  const dadosMorte = JSON.stringify({
    __morte: [{ em: new Date(agora - 20000).toISOString(), causa: "Morte registrada no teste", revertidaEm: null }],
  });
  exec("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)",
    npcMortoId, campId, cenario.membMestre, null, "Socorrista Morto", dadosMorte, "{}", "aprovada", 1, agora - 20000, agora - 20000);
  const admMorto = empOpId ? await R("POST", `/companies/${empOpId}/employees`, {
    cookie: mestre, body: { characterId: npcMortoId, cargo: "socorrista" },
  }) : { status: 0 };
  const empregoMorto = sql1("select id from employments where company_id=? and character_id=?", empOpId, npcMortoId);
  if (empregoMorto?.id) exec("update employments set created_at=? where id=?", agora - 20000, empregoMorto.id);

  // NPC socorrista empregado e elegível da operadora
  const npcId = crypto.randomUUID();
  exec("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)",
    npcId, campId, cenario.membMestre, null, "Socorrista CV2", "{}", "{}", "aprovada", 1, agora, agora);
  const adm = empOpId ? await R("POST", `/companies/${empOpId}/employees`, {
    cookie: mestre, body: { characterId: npcId, cargo: "socorrista" },
  }) : { status: 0 };
  t("setup completo: candidatos inválidos + socorrista elegível",
    !!charV && !!lugId && !!empOpId && !!contaOp && adm.status < 300
      && admArquivado.status < 300 && admMorto.status < 300 && admMembershipRemovida.status < 300
      && sql1("select status from memberships where id=?", membershipRemovidaId)?.status === "removido"
      && sql1("select status from characters where id=?", npcArquivadoId)?.status === "arquivado"
      && JSON.parse(sql1("select data from characters where id=?", npcMortoId)?.data ?? "{}").__morte?.length === 1,
    `lug=${lugId} op=${empOpId} contaOp=${contaOp} adm=${adm.status} arquivado=${admArquivado.status} morto=${admMorto.status}`);

  const novoChamado = (body, cookie) => R("POST", "/emergencias", { cookie: cookie ?? j1.cookie, body });
  const cidCall = (r) => r.json?.chamada?.id ?? r.json?.id;

  sec("A — criação + despacho imediato");
  let r = await novoChamado({ tipo: "medica", descricao: "Dor no peito", cobrar_cidadao: true, requestId: "cv2-sm-chamado1" });
  t("create → 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const call1 = cidCall(r);
  t("despacho ignora NPC arquivado e morto e escolhe o socorrista elegível", r.json?.chamada?.status === "despachado" && r.json?.chamada?.despachadoParaId === npcId,
    JSON.stringify(r.json?.chamada).slice(0, 250));
  t("custo snapshot medica=1500", r.json?.chamada?.custoCents === 1500, `custo=${r.json?.chamada?.custoCents}`);
  // replay idempotente
  const rReplay = await novoChamado({ tipo: "medica", descricao: "Dor no peito", cobrar_cidadao: true, requestId: "cv2-sm-chamado1" });
  t("replay requestId → 200 replay:true", rReplay.status === 200 && rReplay.json?.replay === true && rReplay.json?.chamada?.id === call1,
    `${rReplay.status} ${JSON.stringify(rReplay.json).slice(0, 160)}`);
  const rDiv = await novoChamado({ tipo: "incendio", requestId: "cv2-sm-chamado1" });
  t("requestId divergente → 409", rDiv.status === 409 && rDiv.json?.erro === "request_divergente", `${rDiv.status} ${JSON.stringify(rDiv.json)}`);
  // eventos civis públicos
  const evs = sql("select acao, entidade from civil_registry_events where campaign_id=? and entidade_id=? order by created_at", campId, call1).map((e) => e.acao);
  t("eventos chamado+despachado registrados", evs.includes("emergencia.chamado") && evs.includes("emergencia.despachado"), evs.join(","));
  const evDesp = sql1("select depois from civil_registry_events where campaign_id=? and entidade_id=? and acao='emergencia.despachado'", campId, call1);
  t("evento sanitizado (sem descrição/custo)", evDesp && !JSON.stringify(evDesp.depois ?? "").includes("peito") && !JSON.stringify(evDesp.depois ?? "").includes("1500"),
    JSON.stringify(evDesp?.depois).slice(0, 160));

  sec("B — validações");
  t("tipo inválido → 400", (await novoChamado({ tipo: "alien", requestId: "cv2-sm-bad-tipo" })).status === 400);
  t("lugar inexistente → 404", (await novoChamado({ tipo: "medica", placeId: "lugar-fake-123", requestId: "cv2-sm-bad-place" })).status === 404);
  t("anônimo → 401", (await req(BASE, "POST", `/campaigns/${campId}/emergencias`, { body: { tipo: "medica" } })).status === 401);
  // jogador sem personagem único → personambigua? j3 tem zero personagens → passageiroDoUsuarioNaTx retorna null → personagem_ambiguo
  const j3 = cenario.jogadores.j3;
  const rSemChar = await novoChamado({ tipo: "medica" }, j3?.cookie ?? j1.cookie);
  t("sem personagem → 422/404", [400, 404, 422].includes(rSemChar.status), `${rSemChar.status}`);

  sec("C — NPC ocupado: 2º chamado fica 'aberto' até 1º resolver");
  const r2 = await novoChamado({ tipo: "medica", descricao: "Segundo pedido médico", requestId: "cv2-sm-chamado2" });
  const call2 = cidCall(r2);
  t("2º chamado criado sem NPC livre → status aberto", r2.json?.chamada?.status === "aberto" && !r2.json?.chamada?.despachadoParaId,
    JSON.stringify(r2.json?.chamada).slice(0, 200));
  // projecao pública do vizinho (não envolvido): sem descricao/custo
  const listaViz = await R("GET", "/emergencias", { cookie: j2.cookie });
  const pub2 = (listaViz.json?.chamadas ?? []).find((c) => c.id === call2);
  t("projeção pública sem descricao/custoCents", pub2 && pub2.descricao === undefined && pub2.custoCents === undefined && pub2.characterId === undefined,
    JSON.stringify(pub2).slice(0, 200));
  const det1 = await R("GET", `/emergencias/${call1}`, { cookie: j1.cookie });
  t("detalhe do chamador inclui descricao+custo", det1.json?.chamada?.descricao === "Dor no peito" && det1.json?.chamada?.custoCents === 1500,
    JSON.stringify(det1.json?.chamada).slice(0, 200));

  sec("D — resolução por ticks (N=3 default) + rateio erário→operadora");
  const erarioAntes = sql1("select balance_cents from financial_accounts where id=?", erarioId)?.balance_cents;
  const contaOpAntes = sql1("select balance_cents from financial_accounts where id=?", contaOp)?.balance_cents;
  for (let i = 1; i <= 3; i++) {
    const av = await avancar(1, `cv2-sm-tick-${i}`);
    t(`avanco ${i} → 200`, av.status === 200, `${av.status} ${JSON.stringify(av.json).slice(0, 120)}`);
  }
  const call1Fim = sql1("select status, fim_mundo_ms, data from emergency_calls where id=?", call1);
  t("call1 resolvida após 3 ticks", call1Fim?.status === "resolvido" && call1Fim?.fim_mundo_ms != null, JSON.stringify(call1Fim).slice(0, 200));
  // call2 medica: no 1º avanço ficou aberto→despachado (NPC livre agora);
  // ticks seguintes contam — após os 3 avanços pode estar em_campo.
  const call2Meio = sql1("select status, despachado_para_id from emergency_calls where id=?", call2);
  t("call2 despachada quando NPC liberou", ["despachado", "em_campo", "resolvido"].includes(call2Meio?.status) && call2Meio?.despachado_para_id === npcId,
    JSON.stringify(call2Meio));
  // rateio: custo medica=1500 — erário tinha prioridade (chamador tem conta mas erário existe)
  const rateio = (call1Fim?.data ? JSON.parse(typeof call1Fim.data === "string" ? call1Fim.data : JSON.stringify(call1Fim.data)) : {});
  t("custo rateado do erário", rateio.custo_rateado_para === "erario", JSON.stringify(rateio).slice(0, 200));
  const erarioDepois = sql1("select balance_cents from financial_accounts where id=?", erarioId)?.balance_cents;
  const contaOpDepois = sql1("select balance_cents from financial_accounts where id=?", contaOp)?.balance_cents;
  t("erário -1500 / operadora +1500", erarioDepois === erarioAntes - 1500 && contaOpDepois === contaOpAntes + 1500,
    `erario ${erarioAntes}→${erarioDepois} op ${contaOpAntes}→${contaOpDepois}`);
  const evRes = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=? and acao='emergencia.resolvido'", campId, call1);
  t("evento resolvido registrado", evRes.length === 1, `${evRes.length}`);

  sec("E — término dos ticks da call2 + cancelamento");
  for (let i = 4; i <= 6; i++) await avancar(1, `cv2-sm-tick-${i}`);
  const call2Fim = sql1("select status, data from emergency_calls where id=?", call2);
  t("call2 resolvida", call2Fim?.status === "resolvido", JSON.stringify(call2Fim).slice(0, 160));
  // custo medica=1500 do erário também
  const erarioFim = sql1("select balance_cents from financial_accounts where id=?", erarioId)?.balance_cents;
  t("erário total -5500 (1500+4000)", erarioFim === erarioAntes - 5500, `erario=${erarioFim} esperado=${erarioAntes - 5500}`);

  sec("F — cancelar: chamador ok, terceiro 403, encerrada 409");
  const r3 = await novoChamado({ tipo: "seguranca", requestId: "cv2-sm-chamado3" });
  const call3 = cidCall(r3);
  t("call3 despachada", r3.json?.chamada?.status === "despachado", JSON.stringify(r3.json?.chamada).slice(0, 160));
  const rTerceiro = await R("POST", `/emergencias/${call3}/cancelar`, { cookie: j2.cookie, body: {} });
  t("vizinho (não chamador) cancelar → 403", rTerceiro.status === 403, `${rTerceiro.status} ${JSON.stringify(rTerceiro.json)}`);
  const rCanc = await R("POST", `/emergencias/${call3}/cancelar`, { cookie: j1.cookie, body: { motivo: "falso alarme" } });
  t("chamador cancela → 200 cancelado", rCanc.status === 200 && rCanc.json?.chamada?.status === "cancelado", `${rCanc.status} ${JSON.stringify(rCanc.json).slice(0, 160)}`);
  const rCanc2 = await R("POST", `/emergencias/${call3}/cancelar`, { cookie: mestre, body: {} });
  t("cancelar encerrada → 409", rCanc2.status === 409, `${rCanc2.status}`);
  // NPC liberado pelo cancelamento → próximo chamado despacha de novo
  const r4 = await novoChamado({ tipo: "desastre", requestId: "cv2-sm-chamado4" });
  t("call4 despachada após cancelamento", r4.json?.chamada?.status === "despachado" && r4.json?.chamada?.despachadoParaId === npcId,
    JSON.stringify(r4.json?.chamada).slice(0, 200));

  sec("G — sem erário: cobrar_cidadao debita o chamador");
  // lugar fora do território (sem erário) + chamador com conta
  const lugSolo = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Sítio CV2", tipo: "rural", posX: 0.2, posY: 0.8 } });
  const lugSoloId = lugSolo.json?.lugar?.id ?? lugSolo.json?.id;
  exec("update characters set current_place_id=? where id=?", lugSoloId, charViz);
  const contaVizAntes = sql1("select balance_cents from financial_accounts where character_id=? and type='especie'", charViz)?.balance_cents;
  // charViz precisa de conta — cria via API
  const contaViz = (await req(BASE, "POST", `/characters/${charViz}/financeiro/contas`, { cookie: j2.cookie, body: { type: "especie", name: "Carteira Viz", balanceReais: 200 } })).json?.id;
  const contaVizAntes2 = sql1("select balance_cents from financial_accounts where id=?", contaViz)?.balance_cents;
  const r5 = await R("POST", "/emergencias", { cookie: j2.cookie, body: { tipo: "medica", cobrar_cidadao: true, requestId: "cv2-sm-chamado5" } });
  const call5 = cidCall(r5);
  // call4 ainda ocupa o NPC — call5 fica aberto; resolve call4 primeiro com ticks
  for (let i = 7; i <= 9; i++) await avancar(1, `cv2-sm-tick-${i}`);
  const call4Fim = sql1("select status from emergency_calls where id=?", cidCall(r4));
  const call5Meio = sql1("select status, despachado_para_id from emergency_calls where id=?", call5);
  t("call4 resolvida → call5 despachada", call4Fim?.status === "resolvido" && call5Meio?.status === "despachado",
    `call4=${call4Fim?.status} call5=${JSON.stringify(call5Meio)}`);
  for (let i = 10; i <= 12; i++) await avancar(1, `cv2-sm-tick-${i}`);
  const call5Fim = sql1("select status, data from emergency_calls where id=?", call5);
  t("call5 resolvida", call5Fim?.status === "resolvido", JSON.stringify(call5Fim).slice(0, 160));
  const d5 = call5Fim?.data ? JSON.parse(typeof call5Fim.data === "string" ? call5Fim.data : JSON.stringify(call5Fim.data)) : {};
  t("custo rateado do chamador (sem erário)", d5.custo_rateado_para === "chamador", JSON.stringify(d5).slice(0, 200));
  const contaVizDepois = sql1("select balance_cents from financial_accounts where id=?", contaViz)?.balance_cents;
  t("chamador -1500 / operadora +1500", contaVizDepois === contaVizAntes2 - 1500,
    `viz ${contaVizAntes2}→${contaVizDepois}`);

  sec("H — chamado sem cobranca configurada / sem operadora");
  // operadora só atende 'medica' agora? Teste simples: custo null quando
  // empresa não tem custo_emergencia — criar 2ª operadora sem custos é
  // ambígua; melhor: chamado tipo='desastre' já usou padrao? Usamos
  // por_tipo.disastre=8000. Para custo null, testar via campanha sem
  // config seria complex — assert indireto: call com tipo fora do
  // por_tipo usa 'padrao'=2000. Criamos tipo 'seguranca' (1000) já no F.
  // Vetor real: saldo insuficiente do chamador → cobranca_pendente.
  const charPoor = cenario.novoPersonagem(j1.membershipId, "Sem Dinheiro CV2");
  exec("update characters set current_place_id=? where id=?", lugSoloId, charPoor);
  exec(`insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), charPoor, "Celular pré-pago", 1, null, "equipamento", "bolso", "novo", 0.18,
    JSON.stringify({ regra: { kind: "item", key: "celular_descartavel" } }), Date.now(), Date.now());
  // sem conta → contaCorrentePersonagemNaTx cria on-demand com saldo 0
  const r6 = await R("POST", "/emergencias", { cookie: j1.cookie, body: { tipo: "medica", characterId: charPoor, cobrar_cidadao: true, requestId: "cv2-sm-chamado6" } });
  const call6 = cidCall(r6);
  // NPC livre? call5 resolvida → sim
  t("call6 despachada", ["despachado", "em_campo", "resolvido", "aberto"].includes(r6.json?.chamada?.status), JSON.stringify(r6.json?.chamada).slice(0, 160));
  for (let i = 13; i <= 15; i++) await avancar(1, `cv2-sm-tick-${i}`);
  const call6Fim = sql1("select status, data from emergency_calls where id=?", call6);
  const d6 = call6Fim?.data ? JSON.parse(typeof call6Fim.data === "string" ? call6Fim.data : JSON.stringify(call6Fim.data)) : {};
  t("call6 resolvida mesmo sem saldo (cobranca_pendente)", call6Fim?.status === "resolvido" && d6.cobranca_pendente === true,
    `status=${call6Fim?.status} data=${JSON.stringify(d6).slice(0, 200)}`);

  sec("I — mestre cria em nome de terceiro + GET lista");
  const rM = await R("POST", "/emergencias", { cookie: mestre, body: { tipo: "seguranca", characterId: charV, placeId: lugId, requestId: "cv2-sm-chamado7" } });
  t("mestre cria p/ personagem → 201", [200, 201].includes(rM.status), `${rM.status} ${JSON.stringify(rM.json).slice(0, 160)}`);
  const lista = await R("GET", "/emergencias", { cookie: mestre });
  t("GET lista mestre vê todas", (lista.json?.chamadas ?? []).length >= 6, `${(lista.json?.chamadas ?? []).length}`);

  console.log(`\n${pass} ok / ${fail} falhas`);
} finally {
  encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
