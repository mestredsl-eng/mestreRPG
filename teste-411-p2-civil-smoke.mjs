// Smoke PAI — contrato P2 0073 (TG 7333843506, GO Dono 7333984114):
//  properties CRUD/transfer CAS/locar/desocupar + projeção restrita;
//  L2 gate civil (lastro_obrigatorio / procedureRequestId / forcarMestre);
//  L3 indeferir sem motivo → 400; L4 dadosRestritos classificado;
//  L5 possivelDuplicata.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };

const DIR = dirTeste("411-p2-civil");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores, novoPersonagem } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const q1 = (sql, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; };
  const ag = Date.now();

  const charA = novoPersonagem(j1.membershipId, "Dono A");
  const charB = novoPersonagem(j2.membershipId, "Dono B");
  const charC = novoPersonagem(j1.membershipId, "Terceiro C");
  const emp = (await R("POST", "/companies", { cookie: cookieMestre, body: { name: "Imob Co" } })).json?.id;

  // ---------- properties: criação + evento + idempotência ----------
  let r = await R("POST", "/properties", { cookie: cookieMestre, body: {
    tipo: "casa", descricao: "Sobrado centro", valorCents: 50000000,
    enderecoLivre: "Rua A, 10", characterId: charA, requestId: "prop-1" } });
  t("P2-1 POST /properties cria → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);
  const propId = r.json?.propriedade?.id;
  t("P2-2 evento imovel.registrar público", !!q1("select id from civil_registry_events where campaign_id=? and acao='imovel.registrar' and entidade_id=?", campId, propId));
  t("P2-3 replay requestId → mesmo id", (await R("POST", "/properties", { cookie: cookieMestre, body: {
    tipo: "casa", descricao: "Sobrado centro", valorCents: 50000000,
    enderecoLivre: "Rua A, 10", characterId: charA, requestId: "prop-1" } })).json?.propriedade?.id === propId);
  t("P2-4 requestId divergente → 409", (await R("POST", "/properties", { cookie: cookieMestre, body: {
    tipo: "terreno", characterId: charA, requestId: "prop-1" } })).status === 409);
  t("P2-5 sem titular → 400", (await R("POST", "/properties", { cookie: cookieMestre, body: { tipo: "casa" } })).status === 400);

  // ---------- GET: projeção restrita ----------
  r = await R("GET", "/properties", { cookie: j2.cookie });
  const pub = r.json?.propriedades?.find((p) => p.id === propId);
  // TG P3-1: titular é registro público; SÓ valor/endereço restritos.
  t("P2-6 não-titular vê titular mas valor/endereco NULL", pub && pub.valorCents === null && pub.enderecoLivre === null && pub.characterId === charA, JSON.stringify(pub).slice(0,140));
  r = await R("GET", "/properties", { cookie: j1.cookie });
  const priv = r.json?.propriedades?.find((p) => p.id === propId);
  t("P2-7 titular vê valor/endereco", priv && priv.valorCents === 50000000 && priv.enderecoLivre === "Rua A, 10");
  r = await R("GET", "/properties", { cookie: cookieMestre });
  t("P2-8 mestre vê valor", r.json?.propriedades?.find((p) => p.id === propId)?.valorCents === 50000000);

  // ---------- transferir: gate + CAS ----------
  t("P2-9 terceiro não-titular → 403", (await R("POST", `/properties/${propId}/transferir`, { cookie: j2.cookie, body: { characterId: charB } })).status === 403);
  r = await R("POST", `/properties/${propId}/transferir`, { cookie: j1.cookie, body: { characterId: charB, requestId: "tr-1" } });
  t("P2-10 titular transfere → 200", r.status === 200 && r.json?.propriedade?.characterId === charB, `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);
  t("P2-11 evento imovel.transferir", !!q1("select id from civil_registry_events where acao='imovel.transferir' and entidade_id=?", propId));
  // novo titular j2 pode; antigo j1 não
  t("P2-12 ex-titular → 403", (await R("POST", `/properties/${propId}/transferir`, { cookie: j1.cookie, body: { characterId: charA } })).status === 403);
  t("P2-13 novo titular transfere p/ empresa", (await R("POST", `/properties/${propId}/transferir`, { cookie: j2.cookie, body: { companyId: emp } })).status === 200);

  // ---------- idempotência por operação (property_requests, TG 7335234514)
  // transferir reqId=T1 → replay T1 devolve mesmo resultado SEM novo evento;
  // requestId divergente → 409; requestId de OUTRA op com mesmo payload → 409.
  r = await R("POST", `/properties/${propId}/transferir`, { cookie: cookieMestre, body: { characterId: charA, requestId: "tr-idem-1" } });
  t("P2-13b transferir reqId=T1 → 200", r.status === 200, `${r.status}`);
  const evsAntes = q1("select count(*) n from civil_registry_events where acao='imovel.transferir' and entidade_id=?", propId)?.n ?? 0;
  r = await R("POST", `/properties/${propId}/transferir`, { cookie: cookieMestre, body: { characterId: charA, requestId: "tr-idem-1" } });
  t("P2-13c replay T1 → 200 sem novo evento", r.status === 200 && (q1("select count(*) n from civil_registry_events where acao='imovel.transferir' and entidade_id=?", propId)?.n ?? 0) === evsAntes, `${r.status}`);
  t("P2-13d requestId divergente → 409", (await R("POST", `/properties/${propId}/transferir`, { cookie: cookieMestre, body: { characterId: charB, requestId: "tr-idem-1" } })).status === 409);
  // locar com requestId, desocupar sem, retry do locar → replay (não re-aluga)
  r = await R("POST", `/properties/${propId}/locar`, { cookie: cookieMestre, body: { occupantCharacterId: charC, aluguelCents: 90000, aluguelPeriodicidade: "mensal", requestId: "loc-idem-1" } });
  t("P2-13e locar reqId=L1 → 200", r.status === 200, `${r.status}`);
  await R("POST", `/properties/${propId}/desocupar`, { cookie: cookieMestre, body: {} });
  r = await R("POST", `/properties/${propId}/locar`, { cookie: cookieMestre, body: { occupantCharacterId: charC, aluguelCents: 90000, aluguelPeriodicidade: "mensal", requestId: "loc-idem-1" } });
  const propApos = q1("select status from properties where id=?", propId);
  t("P2-13f retry locar L1 → replay (status segue disponivel)", r.status === 200 && propApos?.status === "disponivel", `${r.status} status=${propApos?.status}`);

  // ---------- locar/desocupar ----------
  t("P2-14 locatario não-aprovado → 400", (await R("POST", `/properties/${propId}/locar`, { cookie: cookieMestre, body: {
    occupantCharacterId: crypto.randomUUID(), aluguelCents: 100000, aluguelPeriodicidade: "mensal" } })).status === 400);
  r = await R("POST", `/properties/${propId}/locar`, { cookie: cookieMestre, body: {
    occupantCharacterId: charC, aluguelCents: 150000, aluguelPeriodicidade: "mensal", requestId: "loc-1" } });
  t("P2-15 locar → status alugado", r.status === 200 && r.json?.propriedade?.status === "alugado" && r.json?.propriedade?.occupantCharacterId === charC);
  t("P2-16 locar já alugado → 409", (await R("POST", `/properties/${propId}/locar`, { cookie: cookieMestre, body: {
    occupantCharacterId: charA, aluguelCents: 1, aluguelPeriodicidade: "unico" } })).status === 409);
  t("P2-17 desocupar → disponivel", (await R("POST", `/properties/${propId}/desocupar`, { cookie: cookieMestre, body: {} })).status === 200
    && q1("select status, occupant_character_id, aluguel_cents from properties where id=?", propId)?.status === "disponivel");
  t("P2-18 desocupar não-alugado → 409", (await R("POST", `/properties/${propId}/desocupar`, { cookie: cookieMestre, body: {} })).status === 409);

  // ---------- L2: gate civil ----------
  // registro civil do charC (titular j1)
  r = await R("POST", "/civil", { cookie: j1.cookie, body: {
    characterId: charC, nomeCivil: "Civil C", situacao: "ativo" } });
  t("P2-19 cria registro civil", r.status === 201 || r.status === 200, `${r.status}`);
  const civId = q1("select id from civil_records where character_id=?", charC)?.id;
  t("P2-20 PATCH situacao→ativo (mesmo valor) sem diff → 200", (await R("PATCH", `/civil/${civId}`, { cookie: cookieMestre, body: { nomeSocial: "C Social" } })).status === 200);
  // diff sensível sem lastro → 409 lastro_obrigatorio
  r = await R("PATCH", `/civil/${civId}`, { cookie: cookieMestre, body: { situacao: "falecido" } });
  t("P2-21 situacao→falecido sem lastro → 409", r.status === 409 && JSON.stringify(r.json).includes("lastro"), `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  // forcarMestre sem motivo → 400
  r = await R("PATCH", `/civil/${civId}`, { cookie: cookieMestre, body: { situacao: "falecido", forcarMestre: true } });
  t("P2-22 forcarMestre sem motivo → 400", r.status === 400, `${r.status}`);
  // forcarMestre + motivo → 200 + motivo na trilha
  r = await R("PATCH", `/civil/${civId}`, { cookie: cookieMestre, body: { situacao: "falecido", forcarMestre: true, motivo: "atestado obito em cartorio" } });
  t("P2-23 forcarMestre+motivo → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  const evs = q1("select depois from civil_registry_events where entidade_id=? and depois like '%atestado%'", civId);
  t("P2-24 motivo gravado em depois.lastroOverride", !!evs, JSON.stringify(q1("select count(*) n from civil_registry_events where entidade_id=?", civId)));
  // procedureRequestId: seed órgão+procedimento+pedido deferido tipo 'certidao_obito'
  const db = abrirDb(BANCO);
  const organId = crypto.randomUUID(), procId = crypto.randomUUID(), prId = crypto.randomUUID();
  db.prepare("insert into public_organs (id,campaign_id,nome,tipo,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
    .run(organId, campId, "Cartorio", "cartorio", "ativo", "{}", ag, ag);
  db.prepare("insert into procedures (id,campaign_id,organ_id,tipo,nome,requisitos,taxa_cents,prazo_dias,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(procId, campId, organId, "certidao_obito", "Certidao de obito", "[]", 0, null, "ativo", "{}", ag, ag);
  db.prepare("insert into procedure_requests (id,campaign_id,procedure_id,organ_id,character_id,protocolo,status,taxa_cents,taxa_status,dados,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(prId, campId, procId, organId, charA, "2025-0001", "deferido", 0, "isenta", "{}", ag, ag);
  db.close();
  // charA precisa de registro civil próprio para testar lastro
  await R("POST", "/civil", { cookie: j1.cookie, body: { characterId: charA, nomeCivil: "Civil A", situacao: "ativo" } });
  const civA = q1("select id, situacao from civil_records where character_id=?", charA)?.id;
  r = await R("PATCH", `/civil/${civA}`, { cookie: cookieMestre, body: { situacao: "falecido", procedureRequestId: prId } });
  t("P2-25 lastro deferido tipo obito → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);
  // pedido de tipo incompatível → 409 lastro_invalido (cria registro p/ charB)
  await R("POST", "/civil", { cookie: j2.cookie, body: { characterId: charB, nomeCivil: "Civil B", situacao: "ativo" } });
  const civB = q1("select id from civil_records where character_id=?", charB)?.id;
  const db2 = abrirDb(BANCO); const proc2 = crypto.randomUUID();
  db2.prepare("insert into procedures (id,campaign_id,organ_id,tipo,nome,requisitos,taxa_cents,prazo_dias,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(proc2, campId, organId, "certidao_nascimento", "Certidao nascimento", "[]", 0, null, "ativo", "{}", ag, ag);
  const pr2 = crypto.randomUUID();
  db2.prepare("insert into procedure_requests (id,campaign_id,procedure_id,organ_id,character_id,protocolo,status,taxa_cents,taxa_status,dados,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(pr2, campId, proc2, organId, charB, "2025-0002", "deferido", 0, "isenta", "{}", ag, ag);
  db2.close();
  r = await R("PATCH", `/civil/${civB}`, { cookie: cookieMestre, body: { situacao: "falecido", procedureRequestId: pr2 } });
  t("P2-26 tipo incompatível → 409 lastro_invalido", r.status === 409 && JSON.stringify(r.json).includes("lastro_invalido"), `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);

  // ---------- L3: indeferir sem motivo → 400 ----------
  // pedido em andamento para charC via API? usa o pedido deferido não — precisa um 'em_analise'. Seed rápido:
  const db3 = abrirDb(BANCO);
  const proc3 = crypto.randomUUID();
  db3.prepare("insert into procedures (id,campaign_id,organ_id,tipo,nome,requisitos,taxa_cents,prazo_dias,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(proc3, campId, organId, "atendimento", "Atendimento", "[]", 0, null, "ativo", "{}", ag, ag);
  const pr3 = crypto.randomUUID();
  db3.prepare("insert into procedure_requests (id,campaign_id,procedure_id,organ_id,character_id,protocolo,status,taxa_cents,taxa_status,dados,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(pr3, campId, proc3, organId, charC, "2025-0003", "em_analise", 0, "isenta", "{}", ag, ag);
  db3.close();
  r = await R("POST", `/pedidos/${pr3}/decidir`, { cookie: cookieMestre, body: { decisao: "indeferido" } });
  t("P2-27 indeferir sem motivo → 400", r.status === 400, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  r = await R("POST", `/pedidos/${pr3}/decidir`, { cookie: cookieMestre, body: { decisao: "indeferido", motivo: "docs incompletos" } });
  t("P2-28 indeferir com motivo → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);

  // ---------- L4: dadosRestritos classificado ----------
  // registro do charC já existe (j1 titular). PATCH titular com dadosRestritos
  r = await R("PATCH", `/civil/${civId}`, { cookie: j1.cookie, body: { dadosRestritos: {
    endereco: { logradouro: "Rua X", cidade: "SP" }, observacoesMestre: "sigiloso", outroCampo: "mestre-only" } } });
  t("P2-29 titular grava dadosRestritos tipado", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);
  r = await R("GET", `/civil/personagens/${charC}`, { cookie: j1.cookie });
  const drT = r.json?.registro?.dadosRestritos;
  t("P2-30 titular vê endereco, NÃO observacoesMestre/outro", drT && drT.endereco?.logradouro === "Rua X" && drT.observacoesMestre === undefined && drT.outroCampo === undefined, JSON.stringify(drT).slice(0,200));
  r = await R("GET", `/civil/personagens/${charC}`, { cookie: cookieMestre });
  const drM = r.json?.registro?.dadosRestritos;
  t("P2-31 mestre vê tudo", drM && drM.observacoesMestre === "sigiloso" && drM.outroCampo === "mestre-only");
  r = await R("GET", `/civil/personagens/${charC}`, { cookie: j2.cookie });
  const drO = r.json?.registro?.dadosRestritos;
  t("P2-32 terceiro vê dadosRestritos vazio/ausente", !drO || Object.keys(drO).length === 0, JSON.stringify(drO));

  // ---------- L5: possivelDuplicata ----------
  // charB já tem registro — ajusta nascimento via SQL (fixture) e cria par
  // com nome normalizado diferente (acento/case/espaço).
  const civBRow = q1("select id from civil_records where character_id=?", charB);
  const dbL5 = abrirDb(BANCO);
  dbL5.prepare("update civil_records set data_nascimento=? where id=?").run("1990-05-10", civBRow.id);
  dbL5.close();
  const charD = novoPersonagem(j2.membershipId, "Dono D");
  await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: charD, nomeCivil: "CIVIL   B", dataNascimento: "1990-05-10" } });
  r = await R("GET", `/civil/personagens/${charB}`, { cookie: cookieMestre });
  t("P2-33 possivelDuplicata=true em par normalizado", r.json?.registro?.possivelDuplicata === true, JSON.stringify(r.json?.registro).slice(0,160));
  r = await R("GET", "/civil", { cookie: cookieMestre });
  const listaDups = (r.json?.registros ?? []).filter((x) => x.possivelDuplicata === true).length;
  t("P2-34 lista marca duplicatas", listaDups >= 2, `dups=${listaDups}`);

  console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
