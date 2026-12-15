// Smoke F9g-2 (#411, contrato TG 7360322246): motorista-jogador —
// fila aberta, veículo próprio/locado/terceiro negado, habilitação,
// concorrência, idempotência, ciclo completo com 3 pernas ledger.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-f9g2-motorista");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "jogador_um", j2: "jogador_dois" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const mundo = async () => (await R("GET", "/relogio", { cookie: mestre })).json?.mundoAgora ?? 0;

  sec("setup: passageiro j1 + motorista j2 + veículos + plataforma (sem NPC)");
  const charP = cenario.novoPersonagem(j1.membershipId, "Passageiro F9g2");
  const charM = cenario.novoPersonagem(j2.membershipId, "Motorista F9g2");
  // saldo do passageiro p/ tarifa
  await req(BASE, "POST", `/characters/${charP}/financeiro/contas`, { cookie: j1.cookie, body: { type: "especie", name: "Carteira P", balanceReais: 1000 } });
  const lugA = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Centro F9g2", tipo: "cidade", posX: 0.1, posY: 0.1 } });
  const lugB = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Terminal F9g2", tipo: "transporte", posX: 0.9, posY: 0.9 } });
  const lugAId = lugA.json?.lugar?.id ?? lugA.json?.id;
  const lugBId = lugB.json?.lugar?.id ?? lugB.json?.id;
  exec("update characters set current_place_id=? where id=?", lugAId, charP);
  exec("update characters set current_place_id=? where id=?", lugAId, charM);

  // plataforma SEM NPC empregado → corridas nascem 'solicitada' sem
  // motorista (fila aberta para jogadores)
  const empPlat = await R("POST", "/companies", { cookie: mestre, body: {
    name: "App Corridas F9g2",
    data: { app_transporte: true, tarifa_app: { base_cents: 500, por_km_cents: 150, por_min_cents: 30, comissao_bp: 2000, velocidade_media_kmh: 30, janela_aceite_mundo_ms: 900000, janela_embarque_mundo_ms: 1800000 } },
  } });
  const empPlatId = empPlat.json?.id;
  await R("POST", `/companies/${empPlatId}/contas`, { cookie: mestre, body: { type: "corrente", name: "Comissao App", balanceReais: 0 } });
  // empresa locadora p/ veículo locado do motorista
  const empLoc = await R("POST", "/companies", { cookie: mestre, body: { name: "Locadora F9g2" } });
  const empLocId = empLoc.json?.id;

  const insVeiculo = (ownerType, ownerId, characterId, nome) => {
    const id = crypto.randomUUID();
    const agora = Date.now();
    exec(`insert into vehicles (id,character_id,owner_type,owner_id,campaign_id,name,kind,ownership,data,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?)`,
      id, characterId, ownerType, ownerId, campId, nome, "carro", "propriedade", "{}", agora, agora);
    return id;
  };
  const vProprio = insVeiculo("personagem", charM, charM, "CarroProprio");
  const vSegundo = insVeiculo("personagem", charM, charM, "CarroSegundo");
  const vTerceiro = insVeiculo("personagem", charP, charP, "CarroTerceiro");
  const vFrota = insVeiculo("empresa", empLocId, null, "FrotaLoc");
  // locação vigente do motorista (fim_mundo_ms > agora)
  const m0 = await mundo();
  exec(`insert into vehicle_rentals (id,campaign_id,vehicle_id,locadora_company_id,locatario_character_id,inicio_mundo_ms,fim_mundo_ms,diaria_cents,caucao_cents,status,created_at,updated_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), campId, vFrota, empLocId, charM, m0, m0 + 7 * 24 * HORA, 1000, 0, "ativa", Date.now(), Date.now());

  const novaCorrida = (body, cookie) => R("POST", "/corridas", { cookie: cookie ?? j1.cookie, body });
  const aceita = (rideId, body, cookie) => R("POST", `/corridas/${rideId}/aceitar`, { cookie: cookie ?? j2.cookie, body: body ?? {} });
  t("setup completo", !!charP && !!charM && !!empPlatId && !!vProprio, `plat=${empPlatId}`);
  // F9g-3c: motorista-jogador exige modo_motorista (default OFF) —
  // liga a presença do charM para os aceites/fila desta suíte.
  {
    const pr = await R("POST", "/corridas/presenca", { cookie: j2.cookie, body: { character_id: charM, modo_motorista: true } });
    if (pr.status !== 200) { t("presenca modo_motorista", false, `${pr.status} ${JSON.stringify(pr.json).slice(0,120)}`); }
  }

  sec("A — fila aberta (despacho)");
  // cria corrida SEM motorista designado: pool NPC vazio → fica aberta
  let r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f9g2-r-open1" });
  const rideOpen = r.json?.corrida?.id;
  t("create ok → solicitada sem motorista", [200, 201].includes(r.status) && r.json?.corrida?.status === "solicitada" && r.json?.corrida?.motoristaCharacterId == null,
    `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // fila=abertas: jogador j2 vê a corrida de j1 (não envolvido)
  r = await R("GET", "/corridas?status=solicitada&fila=abertas", { cookie: j2.cookie });
  const fila = r.json?.corridas ?? [];
  t("fila aberta lista corrida alheia", fila.some((c) => c.id === rideOpen), `${r.status} n=${fila.length}`);
  const oferta = fila.find((c) => c.id === rideOpen);
  t("oferta tem tarifa + nomes", oferta && typeof oferta.tarifaCents === "number" && oferta.tarifaCents > 0
    && oferta.origemNome === "Centro F9g2" && oferta.destinoNome === "Terminal F9g2",
    JSON.stringify(oferta).slice(0, 200));
  // corrida COM motorista designado não aparece na fila — mestre
  // aceita via pool? pool vazio → cria NPC+emprego p/ designar.
  const npcId = crypto.randomUUID();
  const agora = Date.now();
  {
    const db = abrirDb(BANCO);
    db.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(npcId, campId, cenario.membMestre, null, "Motorista NPC F9g2", "{}", "{}", "aprovada", 1, agora, agora);
    db.close();
  }
  await R("POST", `/companies/${empPlatId}/employees`, { cookie: mestre, body: { characterId: npcId, cargo: "motorista" } });
  r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f9g2-r-designada" });
  const rideDesignada = r.json?.corrida?.id;
  t("create c/ pool NPC → motorista designado", r.json?.corrida?.motoristaCharacterId === npcId, JSON.stringify(r.json?.corrida?.motoristaCharacterId));
  r = await R("GET", "/corridas?status=solicitada&fila=abertas", { cookie: j2.cookie });
  t("designada fora da fila", !(r.json?.corridas ?? []).some((c) => c.id === rideDesignada), `${r.status}`);

  sec("B — aceite jogador: elegibilidade E1–E4");
  // E3 veículo de terceiro → 422 veiculo_nao_autorizado
  r = await aceita(rideOpen, { veiculoId: vTerceiro });
  t("veículo terceiro → 422 veiculo_nao_autorizado", r.status === 422 && JSON.stringify(r.json).includes("veiculo_nao_autorizado"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // múltiplos elegíveis (próprio+segundo+locado=3) sem veiculoId → 422 veiculo_ambiguo
  r = await aceita(rideOpen, {});
  t("3 elegíveis sem veiculoId → 422 veiculo_ambiguo", r.status === 422 && JSON.stringify(r.json).includes("veiculo_ambiguo"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // E1 self_corrida: passageiro j1 tenta aceitar a própria corrida
  r = await aceita(rideOpen, { veiculoId: vProprio }, j1.cookie);
  t("self_corrida → 409", r.status === 409 && JSON.stringify(r.json).includes("self_corrida"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // jogador NÃO pode designate-override de NPC (titularidade)
  r = await aceita(rideOpen, { motoristaCharacterId: npcId, veiculoId: vProprio });
  t("jogador c/ NPC explícito → 422 motorista_invalido", r.status === 422 && JSON.stringify(r.json).includes("motorista_invalido"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // corrida designada: jogador não aceita
  r = await aceita(rideDesignada, { veiculoId: vProprio });
  t("corrida designada → 409 corrida_designada", r.status === 409 && JSON.stringify(r.json).includes("corrida_designada"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // E4 habilitação: liga flag → charM sem CNH → 409
  const setFlag = (v) => {
    const db = abrirDb(BANCO);
    const c = db.prepare("select settings from campaigns where id=?").get(campId);
    const s = JSON.parse(c.settings || "{}");
    s.regras = { ...(s.regras ?? {}), conducao_exigida: v };
    db.prepare("update campaigns set settings=? where id=?").run(JSON.stringify(s), campId);
    db.close();
  };
  setFlag(true);
  r = await aceita(rideOpen, { veiculoId: vProprio });
  t("CNH exigida sem habilitação → 409 habilitacao_exigida", r.status === 409 && JSON.stringify(r.json).includes("habilitacao_exigida"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // mestre isenta marcando habilitado
  const hab = await R("PATCH", `/characters/${charM}/habilitacao-conducao`, { cookie: mestre, body: { habilitado: true, motivo: "exame pratico" } });
  t("mestre marca CNH → 200", hab.status === 200, `${hab.status} ${JSON.stringify(hab.json).slice(0, 120)}`);
  // idempotência: aceitar c/ requestId → replay; divergente → 409
  r = await aceita(rideOpen, { veiculoId: vProprio, requestId: "f9g2-aceite-01" });
  t("aceite ok → aceita c/ motorista jogador", r.status === 200 && r.json?.corrida?.status === "aceita"
    && r.json?.corrida?.motoristaCharacterId === charM, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const rideOpenId = rideOpen;
  r = await aceita(rideOpenId, { veiculoId: vProprio, requestId: "f9g2-aceite-01" });
  t("replay requestId → 200 replay", r.status === 200 && r.json?.replay === true && r.json?.corrida?.id === rideOpenId, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await aceita(rideOpenId, { veiculoId: vSegundo, requestId: "f9g2-aceite-01" });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);
  // data.motorista_tipo + veiculo_id gravados
  const rideRow = sql1("select data from ride_requests where id=?", rideOpenId);
  const rd = JSON.parse(rideRow.data || "{}");
  t("data.motorista_tipo=jogador + veiculo_id", rd.motorista_tipo === "jogador" && rd.veiculo_id === vProprio, JSON.stringify(rd).slice(0, 200));

  sec("C — concorrência E2");
  r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f9g2-r-open2" });
  const rideOpen2 = r.json?.corrida?.id;
  r = await aceita(rideOpen2, { veiculoId: vSegundo });
  t("motorista com corrida ativa → 409 motorista_ocupado", r.status === 409 && JSON.stringify(r.json).includes("motorista_ocupado"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // passageiro da rideOpen2 é j1 também — saldo ok

  sec("D — ciclo completo do motorista-jogador + ledger 3 pernas");
  const tarifa = sql1("select tarifa_cents t, comissao_cents c from ride_requests where id=?", rideOpenId);
  const contaPId = sql1("select id from financial_accounts where character_id=? order by created_at limit 1", charP)?.id;
  const contaPlatId = sql1("select id from financial_accounts where company_id=? limit 1", empPlatId)?.id;
  const bal = (accId) => accId ? (sql1("select balance_cents b from financial_accounts where id=?", accId)?.b ?? 0) : 0;
  const pAntes = bal(contaPId), platAntes = bal(contaPlatId);
  // conta do motorista pode não existir ainda (criada on-demand no
  // concluir — C1); saldo anterior efetivo = 0.
  const mAntes = bal(sql1("select id from financial_accounts where character_id=? order by created_at limit 1", charM)?.id);
  // j2 (motorista) dirige o ciclo: a-caminho → iniciar → concluir
  r = await R("POST", `/corridas/${rideOpenId}/a-caminho`, { cookie: j2.cookie, body: {} });
  t("motorista a-caminho → 200", r.status === 200 && r.json?.corrida?.status === "a_caminho", `${r.status}`);
  r = await R("POST", `/corridas/${rideOpenId}/iniciar`, { cookie: j2.cookie, body: {} });
  t("motorista iniciar → em_andamento", r.status === 200 && r.json?.corrida?.status === "em_andamento", `${r.status}`);
  r = await R("POST", `/corridas/${rideOpenId}/concluir`, { cookie: j2.cookie, body: {} });
  t("motorista concluir → concluida", r.status === 200 && r.json?.corrida?.status === "concluida", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const pDepois = bal(contaPId), platDepois = bal(contaPlatId);
  const contaMId = sql1("select id from financial_accounts where character_id=? order by created_at limit 1", charM)?.id;
  const mDepois = bal(contaMId);
  t("débito passageiro = tarifa cheia", pDepois - pAntes === -tarifa.t, `${pAntes}→${pDepois} esp=${-tarifa.t}`);
  t("crédito motorista = tarifa−comissão", mDepois - mAntes === tarifa.t - tarifa.c, `${mAntes}→${mDepois} esp=${tarifa.t - tarifa.c}`);
  t("crédito plataforma = comissão", platDepois - platAntes === tarifa.c, `${platAntes}→${platDepois} esp=${tarifa.c}`);
  // conta do motorista foi criada on-demand (C1 — nunca skip p/ jogador)
  t("conta motorista existe (on-demand)", !!contaMId, `contaM=${contaMId}`);

  sec("E — regressão NPC path (#478 intacto)");
  // NPC fora da frota → 422 motorista_fora_da_frota (vetor P2 TG)
  const npcFora = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    db.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(npcFora, campId, cenario.membMestre, null, "NPC Sem Vinculo", "{}", "{}", "aprovada", 1, agora, agora);
    db.close();
  }
  r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f9g2-r-open3" });
  const rideOpen3 = r.json?.corrida?.id;
  r = await aceita(rideOpen3, { motoristaCharacterId: npcFora }, mestre);
  t("NPC fora da frota → 422 motorista_fora_da_frota", r.status === 422 && JSON.stringify(r.json).includes("motorista_fora_da_frota"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // libera o NPC (rideDesignada ainda 'solicitada' o ocupa) → cancela
  // como passageiro e recria rideOpen3 já com designação do pool
  await R("POST", `/corridas/${rideDesignada}/cancelar`, { cookie: j1.cookie, body: { motivo: "libera pool" } });
  exec("update ride_requests set status='cancelada_pelo_passageiro' where id=? and status='solicitada'", rideOpen3);
  r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f9g2-r-open3b" });
  const rideOpen3b = r.json?.corrida?.id;
  t("pool NPC → novo create designa NPC", r.json?.corrida?.motoristaCharacterId === npcId, JSON.stringify(r.json?.corrida?.motoristaCharacterId));
  r = await aceita(rideOpen3b, {}, mestre);
  t("mestre aceita c/ designado → aceita", r.status === 200 && r.json?.corrida?.status === "aceita" && r.json?.corrida?.motoristaCharacterId === npcId, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // limpa flag CNH p/ não afetar outras corridas
  setFlag(false);

  sec("F — cancelamento pelo motorista-jogador");
  // pool NPC desligado → nova corrida fica aberta p/ jogador
  exec("update employments set status='desligado' where character_id=?", npcId);
  r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f9g2-r-open5" });
  const rideOpen5 = r.json?.corrida?.id;
  r = await aceita(rideOpen5, { veiculoId: vSegundo }, j2.cookie);
  t("jogador aceita rideOpen5 → aceita", r.status === 200 && r.json?.corrida?.status === "aceita", `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const taxaEsp = sql1("select cancelamento_cents c from ride_requests where id=?", rideOpen5).c;
  const saldoP5Antes = sql1("select coalesce(sum(amount_cents),0) s from money_transactions where account_id=?", contaPId).s;
  const saldoM5Antes = sql1("select coalesce(sum(amount_cents),0) s from money_transactions where account_id=?", contaMId).s;
  r = await R("POST", `/corridas/${rideOpen5}/cancelar`, { cookie: j2.cookie, body: { motivo: "imprevisto" } });
  t("motorista cancela → cancelada_pelo_motorista", r.status === 200 && r.json?.corrida?.status === "cancelada_pelo_motorista", `${r.status}`);
  const saldoP5Depois = sql1("select coalesce(sum(amount_cents),0) s from money_transactions where account_id=?", contaPId).s;
  const saldoM5Depois = sql1("select coalesce(sum(amount_cents),0) s from money_transactions where account_id=?", contaMId).s;
  t("taxa cancelamento: passageiro +taxa / motorista −taxa", taxaEsp > 0
    && saldoP5Depois - saldoP5Antes === taxaEsp && saldoM5Depois - saldoM5Antes === -taxaEsp,
    `taxa=${taxaEsp} p=${saldoP5Antes}→${saldoP5Depois} m=${saldoM5Antes}→${saldoM5Depois}`);

  sec("G — projeções e eventos");
  // terceiro (j1 passageiro de outra corrida) vê rideOpenId concluída sanitizada
  r = await R("GET", `/corridas/${rideOpenId}`, { cookie: j1.cookie });
  // j1 É passageiro → detalhe; usa charQ? criar passageiro j2? j2 é motorista envolvido.
  // Terceiro real: novo personagem j1? j1 já tem charP. Usar o próprio detalhe:
  t("envolvido recebe detalhe c/ valores", r.json?.corrida?.tarifaCents != null, `${r.status}`);
  // evento público sanitizado: corrida.* na timeline sem valores
  const evs = sql("select acao, depois from civil_registry_events where entidade_id=? order by created_at", rideOpenId);
  const evAceita = evs.find((e) => e.acao === "corrida.aceita");
  t("evento corrida.aceita sanitizado (sem tarifa)", !!evAceita && !JSON.stringify(evAceita.depois ?? {}).includes("tarifaCents"), JSON.stringify(evAceita?.depois).slice(0, 160));

  console.log(`\n==== ${pass} ok, ${fail} falhas ====`);
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
