// Smoke F9g-1 (#411, contrato TG 7357831709 + geral 7353982634):
// corridas por aplicativo — plataforma-empresa única, tarifa snapshot,
// motorista NPC determinístico, máquina de estados, cobrança atômica,
// hook do relógio (expirada/no_show), cancelamento c/ taxa, disputa→
// resolução, idempotência requestId, projeção sanitizada, restore.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";
import { readFileSync } from "node:fs";

const corridaUiSrc = readFileSync(new URL("./site/src/paginas/Corridas.tsx", import.meta.url), "utf8");

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const extrairBloco = (inicio, fim) => {
  const i = corridaUiSrc.indexOf(inicio);
  const j = i >= 0 ? corridaUiSrc.indexOf(fim, i) : -1;
  return i >= 0 && j > i ? corridaUiSrc.slice(i, j) : "";
};
const atualizarBody = extrairBloco("const atualizar = async () => {", "\n  };");
const executarBody = extrairBloco("const executar = async (acao: () => Promise<unknown>) => {", "\n  };");
const carregarBody = extrairBloco("const carregar = useCallback(async (): Promise<boolean | null> => {", "\n  }, [campaignId, souMestre, offsetCorridas]);");
const conta = (texto, trecho) => texto.split(trecho).length - 1;
const carregarPersonagensBody = extrairBloco("const carregarPersonagens = useCallback", "\n  }, [campaignId]);");
const carregarMaisPersonagensBody = extrairBloco("const carregarMaisPersonagens = async () => {", "\n  };");
t("Corridas não percorre todos os personagens ao abrir a tela", !corridaUiSrc.includes("listarTodosPersonagens"));
t("seletor do Uber consulta primeira página de 50 personagens", carregarPersonagensBody.includes("api.listarPersonagens(campaignId, false") && carregarPersonagensBody.includes("limite: 50"));
t("busca do seletor usa filtro SQL q e preserva cursor", carregarPersonagensBody.includes("...(busca ? { q: busca } : {})") && carregarMaisPersonagensBody.includes("cursor: cursorPersonagens") && carregarMaisPersonagensBody.includes("...(buscaAtivaPersonagens ? { q: buscaAtivaPersonagens } : {})"));
t("UI oferece busca e continuação de personagens sem bloquear a carga geral", corridaUiSrc.includes('id="corrida-busca-personagem"') && corridaUiSrc.includes("Carregar mais personagens") && !extrairBloco("const carregar = useCallback(async (): Promise<boolean | null> => {", "\n  }, [campaignId, souMestre, offsetCorridas]);").includes("listarPersonagens"));

t("busca mantém personagem escolhido entre filtros", carregarPersonagensBody.includes("personagensSelecionadosRef.current") && carregarPersonagensBody.includes("selecionados.has(p.id)"));
t("troca de campanha ou papel limpa seleção, busca e cursor", corridaUiSrc.includes('setPersonagemPassageiro("");') && corridaUiSrc.includes('setPersonagemMotorista("");') && corridaUiSrc.includes('setBuscaAtivaPersonagens("");') && corridaUiSrc.includes("setCursorPersonagens(null);"));

for (const [nome, corpo] of [["atualizar", atualizarBody], ["pós-ação", executarBody]]) {
  t(`fila aberta usa fallback sem GET duplicado no fluxo ${nome}`,
    corpo.includes("const filaAtualizada = await carregar();")
      && corpo.includes("if (filaAtualizada === false) await carregarOfertas();")
      && conta(corpo, "carregarOfertas()") === 1);
}
t("carga geral informa sucesso somente depois de preencher a fila do Mestre",
  carregarBody.includes("filaAtualizada = true;") && carregarBody.includes("return filaAtualizada;"));
t("falha da carga geral preserva fallback de atualização da fila",
  carregarBody.includes("return false;") && atualizarBody.includes("if (filaAtualizada === false) await carregarOfertas();"));
t("carga geral do Mestre busca primeira página da fila aberta",
  carregarBody.includes("if (souMestre) {") && carregarBody.includes("api.corridasAbertas(campaignId, { limite: 50, offset: 0 })"));


const DIR = dirTeste("411-f9g-corridas");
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

  sec("setup: chars + contas + lugares + plataforma + NPC");
  const charP = cenario.novoPersonagem(j1.membershipId, "Passageiro F9g");
  const charQ = cenario.novoPersonagem(j2.membershipId, "Passageiro Dois");
  const contaP = await req(BASE, "POST", `/characters/${charP}/financeiro/contas`, { cookie: j1.cookie, body: { type: "especie", name: "Carteira P", balanceReais: 1000 } });
  const contaPId = contaP.json?.id;
  const contaQ = await req(BASE, "POST", `/characters/${charQ}/financeiro/contas`, { cookie: j2.cookie, body: { type: "especie", name: "Carteira Q", balanceReais: 0 } });
  const contaQId = contaQ.json?.id;
  const lugA = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Centro F9g", tipo: "cidade", posX: 0.1, posY: 0.1 } });
  const lugB = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Terminal F9g", tipo: "transporte", posX: 0.9, posY: 0.9 } });
  const lugAId = lugA.json?.lugar?.id ?? lugA.json?.id;
  const lugBId = lugB.json?.lugar?.id ?? lugB.json?.id;
  exec("update characters set current_place_id=? where id=?", lugAId, charP);
  exec("update characters set current_place_id=? where id=?", lugAId, charQ);

  // empresa SEM flag primeiro → plataforma_ausente
  const empSem = await R("POST", "/companies", { cookie: mestre, body: { name: "Transportes Comuns" } });
  const empSemId = empSem.json?.id;
  // plataforma real (flag app_transporte + conta + tarifa_app)
  const empPlat = await R("POST", "/companies", { cookie: mestre, body: {
    name: "App Corridas F9g",
    data: { app_transporte: true, tarifa_app: { base_cents: 500, por_km_cents: 150, por_min_cents: 30, comissao_bp: 2000, velocidade_media_kmh: 30, janela_aceite_mundo_ms: 900000, janela_embarque_mundo_ms: 1800000 } },
  } });
  const empPlatId = empPlat.json?.id;
  const contaPlat = empPlatId ? (await R("POST", `/companies/${empPlatId}/contas`, { cookie: mestre, body: { type: "corrente", name: "Comissao App", balanceReais: 0 } })).json?.id : null;

  // NPC motorista: insert direto is_npc=1 + vínculo via API mestre
  const npcId = crypto.randomUUID();
  const agora = Date.now();
  {
    const db = abrirDb(BANCO);
    db.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(npcId, campId, cenario.membMestre, null, "Motorista NPC F9g", "{}", "{}", "aprovada", 1, agora, agora);
    db.close();
  }
  const adm = empPlatId ? await R("POST", `/companies/${empPlatId}/employees`, { cookie: mestre, body: { characterId: npcId, cargo: "motorista" } }) : { status: 0 };
  // NPC SEM vínculo empregatício na plataforma (ferreiro/guarda) —
  // vetor P2 TG: aceitar c/ motoristaCharacterId explícito deve
  // exigir employment ativo na plataforma → 422 motorista_fora_da_frota
  const npcForaId = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    db.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(npcForaId, campId, cenario.membMestre, null, "NPC Sem Vínculo F9g", "{}", "{}", "aprovada", 1, agora, agora);
    db.close();
  }
  // conta do NPC p/ receber crédito
  exec("insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)",
    crypto.randomUUID(), campId, npcId, "especie", "Carteira NPC", 0, "BRL", "{}", agora, agora);

  t("setup completo", !!charP && !!charQ && !!contaPId && !!contaQId && !!lugAId && !!lugBId && !!empPlatId && !!contaPlat && adm.status < 300,
    `lugA=${lugAId} lugB=${lugBId} plat=${empPlatId} contaPlat=${contaPlat} adm=${adm.status} ${JSON.stringify(adm.json).slice(0, 120)}`);

  const novaCorrida = (body, cookie) => R("POST", "/corridas", { cookie: cookie ?? j1.cookie, body });
  const cid2 = (r) => r.json?.corrida?.id ?? r.json?.id;

  sec("A — plataforma obrigatória e única");
  let r = await novaCorrida({ destinoPlaceId: lugBId, requestId: "f9g-sm-sem-plat" });
  // empresa 'Transportes Comuns' não tem flag; 'App Corridas' TEM → cria ok.
  // Para testar ausente, preciso de campanha sem nenhuma plataforma —
  // aqui já existe uma. Testamos ambiguidade com segunda plataforma.
  t("create ok c/ plataforma única → 201", [200, 201].includes(r.status) && !!cid2(r), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const rideOk = cid2(r);
  t("solicitada + motorista NPC designado", r.json?.corrida?.status === "solicitada" && r.json?.corrida?.motoristaCharacterId === npcId,
    JSON.stringify(r.json?.corrida).slice(0, 200));
  // libera o NPC — rideOk cumpriu seu papel (asserts de plataforma)
  await R("POST", `/corridas/${rideOk}/cancelar`, { cookie: j1.cookie, body: {} });

  // F9g/N-VIVO: motorista NPC morto ou arquivado não pode ser
  // selecionado automaticamente, mesmo com vínculo ativo na plataforma.
  exec("update characters set status='arquivado' where id=?", npcId);
  r = await novaCorrida({ destinoPlaceId: lugBId, requestId: "f9g-sm-motorista-arquivado" });
  const rideMotoristaArquivado = cid2(r);
  t("NPC motorista arquivado não entra na frota automática",
    [200, 201].includes(r.status) && !!rideMotoristaArquivado
      && r.json?.corrida?.motoristaCharacterId == null,
    `${r.status} ${JSON.stringify(r.json?.corrida).slice(0, 180)}`);
  if (rideMotoristaArquivado) await R("POST", `/corridas/${rideMotoristaArquivado}/cancelar`, { cookie: j1.cookie, body: {} });

  exec("update characters set status='aprovada' where id=?", npcId);
  exec("update characters set data=? where id=?", JSON.stringify({
    __morte: [{ em: "2026-12-19T12:00:00.000Z", causa: "regressao", revertidaEm: null }],
  }), npcId);
  r = await novaCorrida({ destinoPlaceId: lugBId, requestId: "f9g-sm-motorista-morto" });
  const rideMotoristaMorto = cid2(r);
  t("NPC motorista morto não entra na frota automática",
    [200, 201].includes(r.status) && !!rideMotoristaMorto
      && r.json?.corrida?.motoristaCharacterId == null,
    `${r.status} ${JSON.stringify(r.json?.corrida).slice(0, 180)}`);
  if (rideMotoristaMorto) await R("POST", `/corridas/${rideMotoristaMorto}/cancelar`, { cookie: j1.cookie, body: {} });
  exec("update characters set data='{}' where id=?", npcId);

  const empPlat2 = await R("POST", "/companies", { cookie: mestre, body: { name: "App Dois", data: { app_transporte: true } } });
  await R("POST", `/companies/${empPlat2.json?.id}/contas`, { cookie: mestre, body: { type: "corrente", name: "C2", balanceReais: 0 } });
  r = await novaCorrida({ destinoPlaceId: lugBId, requestId: "f9g-sm-ambigua" });
  t("2 plataformas → 409 plataforma_ambigua", r.status === 409 && JSON.stringify(r.json).includes("plataforma_ambigua"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // volta flag da segunda
  await R("PATCH", `/companies/${empPlat2.json?.id}`, { cookie: mestre, body: { data: { app_transporte: false } } });
  // plataforma sem conta → 422 (remove a conta da primeira? cria cenário: patch data da primeira p/ sem conta é difícil; testa com empresa flag sem conta)
  const empPlat3 = await R("POST", "/companies", { cookie: mestre, body: { name: "App Sem Conta", data: { app_transporte: true } } });
  await R("PATCH", `/companies/${empPlatId}`, { cookie: mestre, body: { data: { app_transporte: false } } });
  r = await novaCorrida({ destinoPlaceId: lugBId, requestId: "f9g-sm-sem-conta" });
  t("plataforma sem conta → 422 plataforma_sem_conta", r.status === 422 && JSON.stringify(r.json).includes("plataforma_sem_conta"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  await R("PATCH", `/companies/${empPlatId}`, { cookie: mestre, body: { data: { app_transporte: true, tarifa_app: { base_cents: 500, por_km_cents: 150, por_min_cents: 30, comissao_bp: 2000, velocidade_media_kmh: 30, janela_aceite_mundo_ms: 900000, janela_embarque_mundo_ms: 1800000 } } } });
  await R("PATCH", `/companies/${empPlat3.json?.id}`, { cookie: mestre, body: { data: { app_transporte: false } } });

  sec("B — create: tarifa snapshot + idempotência");
  r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f9g-sm-r1" });
  t("create 201", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const ride1 = cid2(r);
  const tarifa1 = r.json?.corrida?.tarifaCents;
  t("tarifa snapshot > 0 + km > 0", typeof tarifa1 === "number" && tarifa1 > 0 && r.json?.corrida?.distanciaKm > 0,
    `tarifa=${tarifa1} km=${r.json?.corrida?.distanciaKm}`);
  // replay idêntico
  r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f9g-sm-r1" });
  t("replay requestId → 200 replay mesmo id", r.status === 200 && r.json?.replay === true && cid2(r) === ride1, `${r.status}`);
  r = await novaCorrida({ destinoPlaceId: lugAId, origemPlaceId: lugBId, requestId: "f9g-sm-r1" });
  t("requestId divergente → 409", r.status === 409, `${r.status}`);
  // coordenada avulsa / origem=destino
  r = await novaCorrida({ destinoPlaceId: lugAId, requestId: "f9g-sm-mesmo" });
  t("origem==destino → 422", r.status === 422, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);

  sec("C — máquina de estados + aceite (mestre/NPC)");
  // F9g-2: jogador PODE aceitar da fila aberta, mas corrida com
  // motorista já designado (NPC) → 409 corrida_designada
  r = await R("POST", `/corridas/${ride1}/aceitar`, { cookie: j1.cookie, body: {} });
  t("jogador aceitar designada → 409 corrida_designada", r.status === 409 && JSON.stringify(r.json).includes("corrida_designada"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // P2 TG: motorista explícito fora da frota (NPC sem employment na
  // plataforma) → 422 motorista_fora_da_frota; corrida permanece solicitada
  r = await R("POST", `/corridas/${ride1}/aceitar`, { cookie: mestre, body: { motoristaCharacterId: npcForaId } });
  t("aceitar c/ NPC fora da frota → 422", r.status === 422 && JSON.stringify(r.json).includes("motorista_fora_da_frota"), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await R("GET", `/corridas/${ride1}`, { cookie: mestre });
  t("corrida segue solicitada após rejeição", r.json?.corrida?.status === "solicitada" || r.json?.status === "solicitada", `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // mestre aceita
  r = await R("POST", `/corridas/${ride1}/aceitar`, { cookie: mestre, body: {} });
  t("mestre aceitar → aceita", r.status === 200 && r.json?.corrida?.status === "aceita", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // transição inválida: aceitar de novo
  r = await R("POST", `/corridas/${ride1}/aceitar`, { cookie: mestre, body: {} });
  t("re-aceitar → 409 transicao_invalida", r.status === 409, `${r.status}`);
  r = await R("POST", `/corridas/${ride1}/a-caminho`, { cookie: mestre, body: {} });
  t("a-caminho → 200", r.status === 200 && r.json?.corrida?.status === "a_caminho", `${r.status}`);
  r = await R("POST", `/corridas/${ride1}/iniciar`, { cookie: mestre, body: {} });
  t("iniciar → em_andamento", r.status === 200 && r.json?.corrida?.status === "em_andamento", `${r.status}`);
  // passageiro NÃO conclui (só motorista/mestre)
  r = await R("POST", `/corridas/${ride1}/concluir`, { cookie: j1.cookie, body: {} });
  t("passageiro concluir → 403", r.status === 403, `${r.status}`);

  sec("D — concluir: 3 pernas + saldo");
  const saldoAntes = sql1("select balance_cents b from financial_accounts where character_id=?", charP).b;
  const motAntes = sql1("select balance_cents b from financial_accounts where character_id=?", npcId).b;
  const platAntes = sql1("select balance_cents b from financial_accounts where company_id=?", empPlatId).b;
  r = await R("POST", `/corridas/${ride1}/concluir`, { cookie: mestre, body: {} });
  t("concluir → concluida", r.status === 200 && r.json?.corrida?.status === "concluida", `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const tarifa = tarifa1;
  const comissao = Math.round(tarifa * 2000 / 10000);
  const saldoDepois = sql1("select balance_cents b from financial_accounts where character_id=?", charP).b;
  const motDepois = sql1("select balance_cents b from financial_accounts where character_id=?", npcId).b;
  const platDepois = sql1("select balance_cents b from financial_accounts where company_id=?", empPlatId).b;
  t("débito passageiro = tarifa", saldoDepois === saldoAntes - tarifa, `${saldoAntes}→${saldoDepois} tarifa=${tarifa}`);
  t("crédito motorista = tarifa−comissão", motDepois === motAntes + (tarifa - comissao), `${motAntes}→${motDepois} liq=${tarifa - comissao}`);
  t("crédito plataforma = comissão", platDepois === platAntes + comissao, `${platAntes}→${platDepois} com=${comissao}`);
  const pernas = sql("select kind, amount_cents from money_transactions where campaign_id=? and kind='corrida'", campId);
  t("3 pernas corrida no ledger", pernas.length >= 3, JSON.stringify(pernas));

  sec("E — saldo insuficiente no concluir → 422 sem pernas");
  // ride2 para charQ (saldo 0) — aceite falha antes; para testar
  // concluir falho, cria para charP, aceita, zera saldo via SQL.
  r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, passageiroCharacterId: charP, requestId: "f9g-sm-r2" }, mestre);
  // mestre pode designar passageiro — mas passageiroDoUsuarioNaTx p/ mestre
  // resolve o PRÓPRIO char se não passar id; com id explícito valida.
  const ride2 = cid2(r);
  t("create ride2 (mestre designa passageiro)", [200, 201].includes(r.status) && !!ride2, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  await R("POST", `/corridas/${ride2}/aceitar`, { cookie: mestre, body: {} });
  await R("POST", `/corridas/${ride2}/a-caminho`, { cookie: mestre, body: {} });
  await R("POST", `/corridas/${ride2}/iniciar`, { cookie: mestre, body: {} });
  exec("update financial_accounts set balance_cents=0 where character_id=?", charP);
  const pernasAntes = sql("select count(*) c from money_transactions where campaign_id=?", campId)[0].c;
  r = await R("POST", `/corridas/${ride2}/concluir`, { cookie: mestre, body: {} });
  t("concluir s/ saldo → 422 saldo_insuficiente", r.status === 422 && JSON.stringify(r.json).includes("saldo_insuficiente"), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const st = sql1("select status from ride_requests where id=?", ride2)?.status;
  t("corrida permanece em_andamento", st === "em_andamento", String(st));
  const pernasDepois = sql("select count(*) c from money_transactions where campaign_id=?", campId)[0].c;
  t("zero pernas novas (tudo-ou-nada)", pernasDepois === pernasAntes, `${pernasAntes}→${pernasDepois}`);
  // restaura saldo p/ próximos vetores
  exec("update financial_accounts set balance_cents=? where character_id=?", 100000, charP);
  // resolve ride2 (em_andamento c/ motorista ocupado) → libera o NPC
  await R("POST", `/corridas/${ride2}/disputar`, { cookie: mestre, body: { motivo: "teste" } });
  await R("POST", `/corridas/${ride2}/resolver`, { cookie: mestre, body: { destino: "cancelada", motivo: "encerrado" } });

  sec("F — cancelar: grátis antes de aceita, taxa após");
  r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f9g-sm-c1" });
  const rideC1 = cid2(r);
  r = await R("POST", `/corridas/${rideC1}/cancelar`, { cookie: j1.cookie, body: { motivo: "desisti" } });
  t("cancelar solicitada → cancelada_pelo_passageiro grátis", r.status === 200 && r.json?.corrida?.status === "cancelada_pelo_passageiro" && r.json?.corrida?.cancelamentoCents === 0,
    `${r.status} ${JSON.stringify(r.json?.corrida?.status)}`);
  // corrida aceita → taxa
  r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f9g-sm-c2" });
  const rideC2 = cid2(r);
  await R("POST", `/corridas/${rideC2}/aceitar`, { cookie: mestre, body: {} });
  const motB = sql1("select balance_cents b from financial_accounts where character_id=?", npcId).b;
  r = await R("POST", `/corridas/${rideC2}/cancelar`, { cookie: j1.cookie, body: {} });
  t("cancelar aceita → taxa cancelamento_cents>0", r.status === 200 && r.json?.corrida?.status === "cancelada_pelo_passageiro" && r.json?.corrida?.cancelamentoCents > 0,
    `${r.status} taxa=${r.json?.corrida?.cancelamentoCents}`);
  const motA = sql1("select balance_cents b from financial_accounts where character_id=?", npcId).b;
  t("taxa creditada ao motorista", motA === motB + r.json?.corrida?.cancelamentoCents, `${motB}→${motA}`);
  // passageiro em_andamento não cancela
  r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f9g-sm-c3" });
  const rideC3 = cid2(r);
  await R("POST", `/corridas/${rideC3}/aceitar`, { cookie: mestre, body: {} });
  await R("POST", `/corridas/${rideC3}/a-caminho`, { cookie: mestre, body: {} });
  await R("POST", `/corridas/${rideC3}/iniciar`, { cookie: mestre, body: {} });
  r = await R("POST", `/corridas/${rideC3}/cancelar`, { cookie: j1.cookie, body: {} });
  t("passageiro cancelar em_andamento → 403", r.status === 403, `${r.status}`);

  sec("G — disputa → resolução do mestre");
  r = await R("POST", `/corridas/${rideC3}/disputar`, { cookie: j1.cookie, body: { motivo: "cobrou a mais" } });
  t("disputar → disputada", r.status === 200 && r.json?.corrida?.status === "disputada", `${r.status}`);
  r = await R("POST", `/corridas/${rideC3}/concluir`, { cookie: mestre, body: {} });
  t("concluir em disputada → 409", r.status === 409, `${r.status}`);
  r = await R("POST", `/corridas/${rideC3}/resolver`, { cookie: mestre, body: { destino: "concluida", motivo: "corrida ocorreu" } });
  t("resolver concluida → resolvida_pelo_mestre", r.status === 200 && r.json?.corrida?.status === "resolvida_pelo_mestre", `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  const saldoP3 = sql1("select balance_cents b from financial_accounts where character_id=?", charP).b;
  t("resolução concluida cobrou tarifa", saldoP3 < 100000, `saldo=${saldoP3}`);

  sec("H — hook do relógio: expirada + no_show");
  // expirada: janela_aceite = 15min mundo (900000ms); cria e avança 1h
  r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f9g-sm-exp" });
  const rideExp = cid2(r);
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "f9g-sm-av1" } });
  {
    const st = sql1("select status from ride_requests where id=?", rideExp)?.status;
    t("solicitada vencida → expirada no hook", st === "expirada", String(st));
  }
  // no_show passageiro: aceita→a-caminho→avança além da janela embarque (30min)
  r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f9g-sm-ns1" });
  const rideNs = cid2(r);
  await R("POST", `/corridas/${rideNs}/aceitar`, { cookie: mestre, body: {} });
  await R("POST", `/corridas/${rideNs}/a-caminho`, { cookie: mestre, body: {} });
  const motAntes2 = sql1("select balance_cents b from financial_accounts where character_id=?", npcId).b;
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "f9g-sm-av2" } });
  {
    const row = sql1("select status, data from ride_requests where id=?", rideNs);
    const dd = JSON.parse(row?.data ?? "{}");
    t("janela embarque vencida → no_show", row?.status === "no_show", String(row?.status));
    t("no_show lado default passageiro", dd.no_show_lado === "passageiro", JSON.stringify(dd).slice(0, 120));
  }
  // no_show passageiro cobrou tarifa integral (saldo era 100000−gastos)
  const pernasNs = sql("select count(*) c from money_transactions where campaign_id=? and request_id like ?", campId, `noshow-hook:${rideNs}%`);
  t("no_show_passageiro → pernas tarifa integral", pernasNs[0].c >= 3, JSON.stringify(pernasNs));
  // no_show motorista: marca lado e avança — F9g-3b: taxa é do
  // MOTORISTA ao passageiro (best-effort); NPC sem saldo → sem
  // pernas, passageiro nunca é cobrado.
  r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f9g-sm-ns2" });
  const rideNs2 = cid2(r);
  await R("POST", `/corridas/${rideNs2}/aceitar`, { cookie: mestre, body: {} });
  await R("POST", `/corridas/${rideNs2}/a-caminho`, { cookie: mestre, body: {} });
  exec(`update ride_requests set data=json_set(data,'$.no_show_lado','motorista') where id=?`, rideNs2);
  const saldoPAntes = sql1("select balance_cents b from financial_accounts where character_id=?", charP).b;
  await R("POST", "/relogio/avancar", { cookie: mestre, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "f9g-sm-av3" } });
  {
    const row = sql1("select status from ride_requests where id=?", rideNs2);
    const saldoPDepois = sql1("select balance_cents b from financial_accounts where character_id=?", charP).b;
    t("no_show_motorista → passageiro não cobrado (taxa é do motorista, NPC sem saldo → skip)", row?.status === "no_show" && saldoPDepois >= saldoPAntes, `${row?.status} ${saldoPAntes}→${saldoPDepois}`);
  }

  sec("I — GET envolvimento + projeção sanitizada");
  r = await novaCorrida({ destinoPlaceId: lugBId, origemPlaceId: lugAId, requestId: "f9g-sm-get" });
  const rideGet = cid2(r);
  const paginaJ1a = await R("GET", "/corridas?limite=1&offset=0", { cookie: j1.cookie });
  const paginaJ1b = await R("GET", "/corridas?limite=1&offset=1", { cookie: j1.cookie });
  t("corridas do jogador respeitam limite e informam total",
    paginaJ1a.status === 200 && paginaJ1a.json?.corridas?.length === 1
      && paginaJ1a.json?.paginacao?.limite === 1
      && paginaJ1a.json?.paginacao?.total >= 2
      && paginaJ1a.json?.paginacao?.temMais === true,
    JSON.stringify(paginaJ1a.json?.paginacao));
  t("segunda página do jogador não repete corrida da primeira",
    paginaJ1b.status === 200 && paginaJ1b.json?.corridas?.length === 1
      && paginaJ1b.json?.corridas?.[0]?.id !== paginaJ1a.json?.corridas?.[0]?.id,
    JSON.stringify(paginaJ1b.json?.corridas?.map((x) => x.id)));
  const limiteCorridas = await R("GET", "/corridas?limite=101", { cookie: j1.cookie });
  t("corridas rejeitam limite acima de 100", limiteCorridas.status === 400);
  const listaJ1 = await R("GET", "/corridas", { cookie: j1.cookie });
  t("GET legado de corridas preserva coleção completa sem metadados", listaJ1.status === 200
    && Array.isArray(listaJ1.json?.corridas) && listaJ1.json?.paginacao === undefined
    && listaJ1.json.corridas.some((c) => c.id === rideGet));
  const filaLegada = await R("GET", "/corridas?fila=abertas", { cookie: mestre });
  t("GET legado da fila aberta preserva resposta sem paginação", filaLegada.status === 200
    && Array.isArray(filaLegada.json?.corridas) && filaLegada.json?.paginacao === undefined);
  const idsJ1 = (listaJ1.json?.corridas ?? []).map((c) => c.id);
  t("j1 vê a própria corrida na lista", idsJ1.includes(rideGet), JSON.stringify(idsJ1).slice(0, 200));
  const listaJ2 = await R("GET", "/corridas", { cookie: j2.cookie });
  const idsJ2 = (listaJ2.json?.corridas ?? []).map((c) => c.id);
  t("j2 NÃO vê corrida alheia", !idsJ2.includes(rideGet), JSON.stringify(idsJ2).slice(0, 200));
  const detJ2 = await R("GET", `/corridas/${rideGet}`, { cookie: j2.cookie });
  t("j2 detalhe sanitizado (sem tarifaCents)", detJ2.status === 200 && detJ2.json?.corrida?.tarifaCents === undefined && detJ2.json?.corrida?.status === "solicitada",
    `${detJ2.status} ${JSON.stringify(detJ2.json?.corrida).slice(0, 200)}`);
  const detJ1 = await R("GET", `/corridas/${rideGet}`, { cookie: j1.cookie });
  t("j1 detalhe com valores (envolvido)", detJ1.json?.corrida?.tarifaCents > 0, JSON.stringify(detJ1.json?.corrida).slice(0, 160));
  // evento civil público sanitizado
  const evs = sql("select acao, depois from civil_registry_events where campaign_id=? and acao like 'corrida.%' order by created_at", campId);
  t("eventos civis corrida.* emitidos", evs.length >= 5, `${evs.length}`);
  const temValor = evs.some((e) => { const d = e.depois ?? ""; return /tarifa|comiss|cents|conta/i.test(d); });
  t("depois sanitizado (sem valores)", !temValor, evs.map((e) => e.depois).join("|").slice(0, 300));

  sec("J — habilitacao_conducao (mestre only)");
  r = await req(BASE, "PATCH", `/campaigns/${campId}/characters/${charP}/habilitacao-conducao`, { cookie: mestre, body: { habilitado: true, motivo: "cnh" } });
  t("mestre marca habilitação → 200", r.status === 200 && r.json?.personagem?.habilitacao_conducao?.habilitado === true, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await req(BASE, "PATCH", `/campaigns/${campId}/characters/${charP}/habilitacao-conducao`, { cookie: j1.cookie, body: { habilitado: false } });
  t("jogador → 403", r.status === 403, `${r.status}`);

  sec("K — restore: ride_requests no domínio civil");
  // smoke de integridade: linhas presentes e refs preservadas
  const rides = sql("select count(*) c from ride_requests where campaign_id=?", campId);
  t("ride_requests persistidas", rides[0].c >= 8, String(rides[0].c));
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
