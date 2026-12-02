// TDD FILHO — I1 serviços essenciais por território (#286, contrato TG
// /tmp/contrato-I1.md): utilities (energia/agua/esgoto/residuos/telecom/
// iluminacao) com status normal|manutencao|interrompido em ms de mundo,
// presença declarativa worldPlaces.data.servicos, composição
// GET lugares/:id/servicos, cobrança utility_* no ciclo fiscal 0071,
// mandato F5b gateando escrita, evento civil infraestrutura.utilidade_status.
// Presença × simulação: SEM topologia/capacidade. Baseline TDD.
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-i1-utilities-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;

let proc;
try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jogador_um", jogador2: "jogador_dois" } });
  const { campId, cookieMestre, novoPersonagem } = c;
  const j1 = c.jogadores.jogador1;
  const j2 = c.jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  const temTabela = (tb) => { const db = abrirDb(BANCO); const r = db.prepare("select count(*) c from sqlite_master where type='table' and name=?").get(tb)?.c; db.close(); return !!r; };
  const q1 = (sql, ...a) => { if (!temTabela(sql.match(/from (\w+)/)?.[1] ?? "")) return undefined; const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  let r;

  sec("setup: território + lugar com servicos declarados");
  const terr = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Cidade I1", slug: "cid-i1", tipo: "cidade" } })).json?.territorio?.id;
  t("território criado", !!terr, `terr=${terr}`);
  const lugar = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome: "Praca I1", tipo: "praca" } });
  const lugarId = lugar.json?.lugar?.id ?? lugar.json?.place?.id ?? lugar.json?.id;
  t("lugar criado", !!lugarId, `${lugar.status} ${JSON.stringify(lugar.json).slice(0, 140)}`);
  // declara presença de energia+agua no lugar — data.servicos é ARRAY de tipos
  r = await R("PATCH", `/lugares/${lugarId}`, { cookie: cookieMestre, body: { territoryId: terr, data: { servicos: ["energia", "agua"] } } });
  t("lugar declara servicos (presença)", r.status < 400, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // fallback de setup: presença é dado declarativo — semeia data.servicos
  // (formato canônico: ARRAY de tipos) + territoryId p/ composição
  {
    const db = abrirDb(BANCO);
    const row = db.prepare("select data, territory_id from world_places where id=?").get(lugarId);
    const d = JSON.parse(row?.data ?? "{}");
    d.servicos = ["energia", "agua"];
    db.prepare("update world_places set data=?, territory_id=coalesce(territory_id,?) where id=?")
      .run(JSON.stringify(d), terr, lugarId);
    db.close();
  }

  sec("I1-1. cadastro de utilities — upsert + leitura pública");
  // órgão público gestor (XOR: gerenciadoPor=publico exige orgaoId)
  const orgao = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Prefeitura I1", tipo: "prefeitura", sigla: "PMI1", territoryId: terr } })).json?.orgao?.id;
  t("órgão público criado p/ utilities", !!orgao, `orgao=${orgao}`);
  // upsert energia no território (Mestre)
  r = await R("POST", `/territorios/${terr}/utilities`, { cookie: cookieMestre, body: { tipo: "energia", gerenciadoPor: "publico", orgaoId: orgao, cobrancaAtiva: true, valorCobrancaCents: 5000 } });
  if (r.status === 404) r = await R("POST", `/utilities`, { cookie: cookieMestre, body: { territoryId: terr, tipo: "energia", gerenciadoPor: "publico", cobrancaAtiva: true, valorCobrancaCents: 5000 } });
  t("upsert utility energia → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const utilId = r.json?.id ?? r.json?.utility?.id ?? r.json?.utilidade?.id;
  // tipo inválido → 400
  r = await R("POST", `/territorios/${terr}/utilities`, { cookie: cookieMestre, body: { tipo: "wifi_rural", gerenciadoPor: "publico" } });
  t("tipo fora do CHECK → 400", r.status === 400, `${r.status}`);
  // segundo tipo
  r = await R("POST", `/territorios/${terr}/utilities`, { cookie: cookieMestre, body: { tipo: "agua", gerenciadoPor: "publico", orgaoId: orgao } });
  t("upsert agua → 2xx", [200, 201].includes(r.status), `${r.status}`);
  // leitura: qualquer membro lê status (transparência)
  r = await R("GET", `/territorios/${terr}/utilities`, { cookie: j1.cookie });
  t("membro lê utilities do território → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const lista = r.json?.utilities ?? r.json?.servicos ?? [];
  t("lista contém energia+agua", lista.length >= 2, `n=${lista.length}`);
  // anônimo → 401/403
  r = await req(BASE, "GET", `/campaigns/${campId}/territorios/${terr}/utilities`, {});
  t("anônimo → 401/403", [401, 403].includes(r.status), `${r.status}`);

  sec("I1-2. status — motivo obrigatório + evento civil + derivação");
  // transição sem motivo → 400
  r = await R("POST", `/territorios/${terr}/utilities/${utilId}/status`, { cookie: cookieMestre, body: { status: "interrompido" } });
  t("interrompido sem motivo → 400", r.status === 400, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // com motivo → 200 + evento civil
  const mundoAntes = (await R("GET", "/relogio", { cookie: cookieMestre })).json?.mundoAgora;
  r = await R("POST", `/territorios/${terr}/utilities/${utilId}/status`, { cookie: cookieMestre, body: { status: "interrompido", motivo: "subestacao danificada por tempestade" } });
  t("interrompido com motivo → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  {
    const ev = q1("select count(*) c from civil_registry_events where campaign_id=? and acao='infraestrutura.utilidade_status'", campId)?.c;
    t("evento civil infraestrutura.utilidade_status", ev >= 1, `ev=${ev}`);
    const u = q1("select status, status_desde_mundo_ms from territory_utilities where id=?", utilId);
    t("status=interrompido + marco mundo", u?.status === "interrompido" && typeof u?.status_desde_mundo_ms === "number", JSON.stringify(u));
  }
  // status inválido → 400
  r = await R("POST", `/territorios/${terr}/utilities/${utilId}/status`, { cookie: cookieMestre, body: { status: "colapsado", motivo: "x" } });
  t("status fora do CHECK → 400", r.status === 400, `${r.status}`);

  sec("I1-3. composição lugar×território — servicos efetivos");
  // lugar declara energia+agua; território: energia interrompido, agua normal
  r = await R("GET", `/lugares/${lugarId}/servicos`, { cookie: j1.cookie });
  if (r.status === 404) r = await R("GET", `/places/${lugarId}/servicos`, { cookie: j1.cookie });
  t("GET servicos do lugar → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  // shape canônico (contrato×suíte fb00ab7f): objeto por tipo
  // {ofertado, status_efetivo, origem, territoryId, ...} — tolera array legado
  const serv = r.json?.servicos ?? r.json?.services ?? {};
  const eff = (tipo) => {
    if (Array.isArray(serv)) return serv.find((x) => x?.tipo === tipo)?.status_efetivo ?? serv.find((x) => x?.tipo === tipo)?.status ?? null;
    return serv[tipo]?.status_efetivo ?? serv[tipo]?.status ?? null;
  };
  t("energia reflete interrompido do território", eff("energia") === "interrompido", JSON.stringify(serv).slice(0, 240));
  t("agua permanece operante", eff("agua") === "operante", JSON.stringify(serv).slice(0, 240));
  // lugar SEM declaração + território SEM utility → inexistente (fail-closed)
  const lugar2 = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome: "Casa I1", tipo: "casa" } });
  const lugar2Id = lugar2.json?.lugar?.id ?? lugar2.json?.id;
  r = await R("GET", `/lugares/${lugar2Id}/servicos`, { cookie: j1.cookie });
  if (r.status === 404) r = await R("GET", `/places/${lugar2Id}/servicos`, { cookie: j1.cookie });
  const serv2 = r.json?.servicos ?? r.json?.services ?? [];
  const arr2 = Array.isArray(serv2) ? serv2 : Object.values(serv2);
  // não declarado: ou ausente da lista ou status 'inexistente'
  const esgoto = Array.isArray(serv2) ? serv2.find((x) => x?.tipo === "esgoto") : serv2?.esgoto;
  t("serviço não declarado → inexistente (não 'operante')", r.status === 200 && (esgoto == null || esgoto.status === "inexistente" || esgoto.status_efetivo === "inexistente" || esgoto.ofertado === false), `${r.status} ${JSON.stringify(serv2).slice(0, 160)}`);

  sec("I1-4. território sem cadastro → inexistente; mandato gateia escrita");
  const terrVazio = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Zona Rural I1", slug: "zr-i1", tipo: "zona" } })).json?.territorio?.id;
  r = await R("GET", `/territorios/${terrVazio}/utilities`, { cookie: j1.cookie });
  t("território sem utilities → 200 lista vazia ou 404", [200, 404].includes(r.status), `${r.status}`);
  if (r.status === 200) t("lista vazia = inexistente", (r.json?.utilities ?? []).length === 0, JSON.stringify(r.json).slice(0, 120));
  // escrita por órgão com mandato vencido → bloqueado (F5b); por mestre sempre ok
  // (vetor de mandato detalhado fica para quando houver orgao fixture — aqui:
  //  jogador comum sem ser órgão/mestre → 403 na escrita)
  r = await R("POST", `/territorios/${terrVazio}/utilities`, { cookie: j1.cookie, body: { tipo: "energia", gerenciadoPor: "publico", orgaoId: orgao } });
  t("jogador sem vínculo de órgão → escrita negada", [403, 404].includes(r.status), `${r.status}`);

  sec("I1-5. cobranca_ativa → fiscalCobrancas utility_* no ciclo");
  // energia tem cobranca_ativa=true; forçar geração via hook fiscal ou varredura
  // (a suíte tolera: confere tributo/cobrança após avanço ou endpoint de competência)
  // contrato: upsert com cobranca_ativa garante tributo utility_<tipo> no
  // território com valor de fiscal_tributos (nunca hardcoded); a geração de
  // fiscal_cobrancas segue o fluxo fiscal existente (POST /cobrancas).
  const trib = q1("select id, nome, valor_cents, data from fiscal_tributos where campaign_id=? and territory_id=? and nome='utility_energia'", campId, terr);
  t("tributo utility_energia criado p/ cobrança", !!trib, `trib=${trib?.id ?? "ausente"}`);
  t("valor do tributo = valorCobrancaCents do upsert", trib?.valor_cents === 5000, `valor_cents=${trib?.valor_cents}`);
  t("data.utilityTipo = energia", (() => { try { return JSON.parse(trib?.data ?? "{}").utilityTipo === "energia"; } catch { return false; } })(), `data=${trib?.data}`);

  sec("I1-6. cobrança utility_* — relógio gera fiscal_cobrancas idempotente");
  // consumidor real: personagem j1 com imóvel no território + conta financeira
  const charMorador = novoPersonagem(j1.membershipId, "Morador I1");
  {
    const db = abrirDb(BANCO); const agora = new Date().toISOString();
    db.prepare("insert into properties (id,campaign_id,territory_id,tipo,character_id,status,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, terr, "casa", charMorador, "disponivel", agora, agora);
    db.prepare("insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, charMorador, "especie", "Dinheiro I1", 100000, agora, agora);
    db.close();
  }
  await R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "proximo_dia", comandoId: "i1-cob1" } });
  const cob = q1("select id, valor_cents, status, request_id from fiscal_cobrancas where campaign_id=? and territory_id=? and request_id like 'util:%'", campId, terr);
  t("cobrança utility_* gerada no avanço do relógio", !!cob, `cob=${cob?.id ?? "ausente"}`);
  t("valor da cobrança = valorCobrancaCents do tributo", cob?.valor_cents === 5000, `valor_cents=${cob?.valor_cents}`);
  t("requestId determinístico util:*", typeof cob?.request_id === "string" && cob.request_id.startsWith("util:"), `request_id=${cob?.request_id}`);
  // idempotência: 2º avanço não duplica (requestId único por utility×consumidor×período)
  await R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "proximo_dia", comandoId: "i1-cob2" } });
  const nCob = q1("select count(*) c from fiscal_cobrancas where campaign_id=? and territory_id=? and request_id like 'util:%'", campId, terr)?.c;
  t("replay do relógio não duplica cobrança", nCob === 1, `n=${nCob}`);

  sec("I1-7. periodoAno — ruling TG: anual ⇒ anoMundo corrente (nunca trib.periodoAno)");
  // adjudicação 7340546884+: utility tributo é 'anual' → periodo_ano da
  // cobrança = 1 + floor(mundoAgora / 365d) derivado NaTx do relógio.
  // trib.periodoAno é metadado de declaração (NULL aqui) — copiá-lo
  // geraria periodo_ano NULL, violando o domain unique por ano.
  const mundoDepois = (await R("GET", "/relogio", { cookie: cookieMestre })).json?.mundoAgora ?? 0;
  const anoMundoEsp = 1 + Math.floor(mundoDepois / (365 * 24 * 60 * 60 * 1000));
  const cobAno = q1("select periodo_ano from fiscal_cobrancas where campaign_id=? and territory_id=? and request_id like 'util:%'", campId, terr);
  t("cobrança anual carrega periodo_ano = anoMundo corrente", cobAno?.periodo_ano === anoMundoEsp, `periodo_ano=${cobAno?.periodo_ano} esperado=${anoMundoEsp} mundo=${mundoDepois}`);
  t("periodo_ano não é NULL (domain unique por ano)", typeof cobAno?.periodo_ano === "number", `periodo_ano=${cobAno?.periodo_ano}`);

  sec("I1-8. ordem Dono — gestor/cobrança só mestre, status replay/no-op, marco interrupção, conta ambígua");
  // Gate das 5 correções PAI pendentes no head — falhas esperadas até o fix.
  const mundoAgora = async () => (await R("GET", "/relogio", { cookie: cookieMestre })).json?.mundoAgora ?? 0;
  // fixtures: 2º órgão + j2 gestor com mandato vigente em AMBOS
  const orgao2 = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Camara I1", tipo: "outro", sigla: "CMI1", territoryId: terr } })).json?.orgao?.id;
  const charGestor = novoPersonagem(j2.membershipId, "Gestor I1");
  const memIds = [];
  for (const og of [orgao, orgao2]) {
    const mem = (await R("POST", `/orgaos/${og}/membros`, { cookie: cookieMestre, body: { characterId: charGestor, membershipId: j2.membershipId, cargo: "gestor" } })).json?.membro?.id;
    if (mem) memIds.push(mem);
  }
  t("j2 gestor nos 2 órgãos c/ mandato vigente", memIds.length === 2, `mems=${memIds.length}`);
  if (memIds.length === 2) {
    const mw = await mundoAgora();
    const dbM = abrirDb(BANCO);
    for (const m of memIds) dbM.prepare("update org_members set mandato_inicio_mundo_ms=0, mandato_fim_mundo_ms=? where id=?").run(mw + 100000, m);
    dbM.close();
  }
  const uAgua = q1("select id from territory_utilities where campaign_id=? and territory_id=? and tipo='agua'", campId, terr)?.id;

  // achado 1: mudança de gestor só com Mestre — j2 (gestor vigente) troca orgaoId
  r = await R("POST", `/territorios/${terr}/utilities`, { cookie: j2.cookie, body: { tipo: "energia", gerenciadoPor: "publico", orgaoId: orgao2 } });
  t("gestor troca orgaoId da utility → 403 (só mestre)", r.status === 403, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const gestorApos = q1("select orgao_id from territory_utilities where id=?", utilId)?.orgao_id;
  t("orgaoId permanece o original após tentativa", gestorApos === orgao, `orgao_id=${gestorApos}`);

  // achado 2: cobrancaAtiva/valorCobrancaCents só com competência do Mestre
  r = await R("POST", `/territorios/${terr}/utilities`, { cookie: j2.cookie, body: { tipo: "energia", gerenciadoPor: "publico", orgaoId: orgao, cobrancaAtiva: true, valorCobrancaCents: 7000 } });
  t("gestor altera cobranca/valor → 403 (só mestre)", r.status === 403, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  const tribApos = q1("select valor_cents from fiscal_tributos where campaign_id=? and territory_id=? and nome='utility_energia'", campId, terr)?.valor_cents;
  t("valor do tributo intacto após tentativa", tribApos === 5000, `valor_cents=${tribApos}`);

  // achado 3: /status — replay requestId+payloadHash, no-op sem mudança, divergente 409
  const nEv0 = q1("select count(*) c from civil_registry_events where campaign_id=? and acao='infraestrutura.utilidade_status' and entidade_id=?", campId, uAgua)?.c ?? 0;
  r = await R("POST", `/territorios/${terr}/utilities/${uAgua}/status`, { cookie: cookieMestre, body: { status: "manutencao", motivo: "vazamento na rede", requestId: "i1-st-001" } });
  t("status manutencao → 2xx", [200, 201].includes(r.status), `${r.status}`);
  const nEv1 = q1("select count(*) c from civil_registry_events where campaign_id=? and acao='infraestrutura.utilidade_status' and entidade_id=?", campId, uAgua)?.c ?? 0;
  t("1 evento civil na transição", nEv1 === nEv0 + 1, `${nEv0}→${nEv1}`);
  r = await R("POST", `/territorios/${terr}/utilities/${uAgua}/status`, { cookie: cookieMestre, body: { status: "manutencao", motivo: "vazamento na rede", requestId: "i1-st-001" } });
  t("replay mesmo requestId+payload → 2xx", [200, 201].includes(r.status), `${r.status}`);
  const nEv2 = q1("select count(*) c from civil_registry_events where campaign_id=? and acao='infraestrutura.utilidade_status' and entidade_id=?", campId, uAgua)?.c ?? 0;
  t("replay não gera evento civil duplicado", nEv2 === nEv1, `${nEv1}→${nEv2}`);
  r = await R("POST", `/territorios/${terr}/utilities/${uAgua}/status`, { cookie: cookieMestre, body: { status: "manutencao", motivo: "vazamento na rede" } });
  t("mesmo status sem mudança → 2xx", [200, 201].includes(r.status), `${r.status}`);
  const nEv3 = q1("select count(*) c from civil_registry_events where campaign_id=? and acao='infraestrutura.utilidade_status' and entidade_id=?", campId, uAgua)?.c ?? 0;
  t("no-op de status não gera evento civil", nEv3 === nEv1, `${nEv1}→${nEv3}`);
  r = await R("POST", `/territorios/${terr}/utilities/${uAgua}/status`, { cookie: cookieMestre, body: { status: "interrompido", motivo: "payload divergente", requestId: "i1-st-001" } });
  t("requestId divergente → 409", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);

  // achado 4: inicioInterrupcaoMundoMs — preserva na interrupção contínua, limpa ao sair
  const uE = () => q1("select status, inicio_interrupcao_mundo_ms from territory_utilities where id=?", utilId);
  const marco0 = uE()?.inicio_interrupcao_mundo_ms;
  t("energia tem marco de interrupção", typeof marco0 === "number", `marco=${marco0}`);
  await R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "proximo_dia", comandoId: "i1-marco-1" } });
  r = await R("POST", `/territorios/${terr}/utilities/${utilId}/status`, { cookie: cookieMestre, body: { status: "interrompido", motivo: "reavaliação de campo" } });
  t("re-interrupção → 2xx", [200, 201].includes(r.status), `${r.status}`);
  t("marco preservado na interrupção contínua", uE()?.inicio_interrupcao_mundo_ms === marco0, `antes=${marco0} depois=${uE()?.inicio_interrupcao_mundo_ms}`);
  r = await R("POST", `/territorios/${terr}/utilities/${utilId}/status`, { cookie: cookieMestre, body: { status: "operante", motivo: "subestação restabelecida" } });
  t("volta a operante → 2xx", [200, 201].includes(r.status), `${r.status}`);
  t("marco limpo ao sair de interrompido", uE()?.inicio_interrupcao_mundo_ms == null, `marco=${uE()?.inicio_interrupcao_mundo_ms}`);

  // achado 5: conta pagadora ambígua — 2 contas 'especie' → nunca escolhe contas[0]
  const charAmb = novoPersonagem(j1.membershipId, "Ambíguo I1");
  {
    const db = abrirDb(BANCO); const agora = new Date().toISOString();
    db.prepare("insert into properties (id,campaign_id,territory_id,tipo,character_id,status,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, terr, "casa", charAmb, "disponivel", agora, agora);
    for (const nome of ["Dinheiro A", "Dinheiro B"]) {
      db.prepare("insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
        .run(crypto.randomUUID(), campId, charAmb, "especie", nome, 50000, agora, agora);
    }
    db.close();
  }
  await R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "proximo_dia", comandoId: "i1-amb-1" } });
  const nAmb = q1("select count(*) c from fiscal_cobrancas where campaign_id=? and contribuinte_id=?", campId, charAmb)?.c ?? 0;
  t("consumidor com contas ambíguas → zero cobrança silenciosa", nAmb === 0, `cobranças=${nAmb}`);

  console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
