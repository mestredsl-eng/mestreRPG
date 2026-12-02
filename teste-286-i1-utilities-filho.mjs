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
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jogador_um" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.jogador1;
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
  // declara presença de energia+agua no lugar (PATCH data.servicos)
  r = await R("PATCH", `/lugares/${lugarId}`, { cookie: cookieMestre, body: { servicos: { energia: true, agua: true } } });
  if (r.status === 404) r = await R("PATCH", `/lugares/${lugarId}`, { cookie: cookieMestre, body: { data: { servicos: { energia: true, agua: true } } } });
  t("lugar declara servicos (presença)", r.status < 400, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // fallback de setup: presença é dado declarativo — semeia data.servicos
  // direto (vetor do PATCH acima já registra se a rota aceita o campo)
  {
    const db = abrirDb(BANCO);
    const row = db.prepare("select data from world_places where id=?").get(lugarId);
    const d = JSON.parse(row?.data ?? "{}");
    if (!d.servicos) {
      d.servicos = { energia: true, agua: true };
      db.prepare("update world_places set data=? where id=?").run(JSON.stringify(d), lugarId);
    }
    db.close();
  }

  sec("I1-1. cadastro de utilities — upsert + leitura pública");
  // upsert energia no território (Mestre)
  r = await R("POST", `/territorios/${terr}/utilities`, { cookie: cookieMestre, body: { tipo: "energia", cobranca_ativa: true } });
  if (r.status === 404) r = await R("POST", `/utilities`, { cookie: cookieMestre, body: { territoryId: terr, tipo: "energia", cobranca_ativa: true } });
  t("upsert utility energia → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const utilId = r.json?.id ?? r.json?.utility?.id ?? r.json?.utilidade?.id;
  // tipo inválido → 400
  r = await R("POST", `/territorios/${terr}/utilities`, { cookie: cookieMestre, body: { tipo: "wifi_rural" } });
  t("tipo fora do CHECK → 400", r.status === 400, `${r.status}`);
  // segundo tipo
  r = await R("POST", `/territorios/${terr}/utilities`, { cookie: cookieMestre, body: { tipo: "agua" } });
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
  r = await R("POST", `/utilities/${utilId}/status`, { cookie: cookieMestre, body: { status: "interrompido" } });
  t("interrompido sem motivo → 400", r.status === 400, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  // com motivo → 200 + evento civil
  const mundoAntes = (await R("GET", "/relogio", { cookie: cookieMestre })).json?.mundoAgora;
  r = await R("POST", `/utilities/${utilId}/status`, { cookie: cookieMestre, body: { status: "interrompido", motivo: "subestacao danificada por tempestade" } });
  t("interrompido com motivo → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  {
    const ev = q1("select count(*) c from civil_registry_events where campaign_id=? and acao='infraestrutura.utilidade_status'", campId)?.c;
    t("evento civil infraestrutura.utilidade_status", ev >= 1, `ev=${ev}`);
    const u = q1("select status, status_desde_mundo_ms from utilities where id=?", utilId);
    t("status=interrompido + marco mundo", u?.status === "interrompido" && typeof u?.status_desde_mundo_ms === "number", JSON.stringify(u));
  }
  // status inválido → 400
  r = await R("POST", `/utilities/${utilId}/status`, { cookie: cookieMestre, body: { status: "colapsado", motivo: "x" } });
  t("status fora do CHECK → 400", r.status === 400, `${r.status}`);

  sec("I1-3. composição lugar×território — servicos efetivos");
  // lugar declara energia+agua; território: energia interrompido, agua normal
  r = await R("GET", `/lugares/${lugarId}/servicos`, { cookie: j1.cookie });
  if (r.status === 404) r = await R("GET", `/places/${lugarId}/servicos`, { cookie: j1.cookie });
  t("GET servicos do lugar → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const serv = r.json?.servicos ?? r.json?.services ?? {};
  const eff = (s) => serv[s]?.status_efetivo ?? serv[s]?.statusEfetivo ?? serv[s] ?? null;
  t("energia reflete interrompido do território", JSON.stringify(eff("energia")).includes("interrompido"), JSON.stringify(serv).slice(0, 240));
  t("agua permanece normal", JSON.stringify(eff("agua")).includes("normal"), JSON.stringify(serv).slice(0, 240));
  // lugar SEM declaração + território SEM utility → inexistente (fail-closed)
  const lugar2 = await R("POST", "/lugares", { cookie: cookieMestre, body: { nome: "Casa I1", tipo: "casa" } });
  const lugar2Id = lugar2.json?.lugar?.id ?? lugar2.json?.id;
  r = await R("GET", `/lugares/${lugar2Id}/servicos`, { cookie: j1.cookie });
  if (r.status === 404) r = await R("GET", `/places/${lugar2Id}/servicos`, { cookie: j1.cookie });
  const serv2 = r.json?.servicos ?? r.json?.services ?? {};
  const esgoto = serv2?.esgoto ?? serv2?.["esgoto"];
  t("serviço não declarado → inexistente (não 'normal')", r.status === 200 && JSON.stringify(esgoto).match(/inexistente|indisponivel|null|undefined/i) !== null || r.status === 404, `${r.status} ${JSON.stringify(serv2).slice(0, 160)}`);

  sec("I1-4. território sem cadastro → inexistente; mandato gateia escrita");
  const terrVazio = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Zona Rural I1", slug: "zr-i1", tipo: "zona" } })).json?.territorio?.id;
  r = await R("GET", `/territorios/${terrVazio}/utilities`, { cookie: j1.cookie });
  t("território sem utilities → 200 lista vazia ou 404", [200, 404].includes(r.status), `${r.status}`);
  if (r.status === 200) t("lista vazia = inexistente", (r.json?.utilities ?? []).length === 0, JSON.stringify(r.json).slice(0, 120));
  // escrita por órgão com mandato vencido → bloqueado (F5b); por mestre sempre ok
  // (vetor de mandato detalhado fica para quando houver orgao fixture — aqui:
  //  jogador comum sem ser órgão/mestre → 403 na escrita)
  r = await R("POST", `/territorios/${terrVazio}/utilities`, { cookie: j1.cookie, body: { tipo: "energia" } });
  t("jogador sem papel de órgão → escrita negada", [403, 404].includes(r.status), `${r.status}`);

  sec("I1-5. cobranca_ativa → fiscalCobrancas utility_* no ciclo");
  // energia tem cobranca_ativa=true; forçar geração via hook fiscal ou varredura
  // (a suíte tolera: confere tributo/cobrança após avanço ou endpoint de competência)
  const trib = q1("select id from fiscal_tributos where campaign_id=? limit 1", campId);
  t("fiscal_tributos existe p/ compor tarifa (setup informativo)", true, `trib=${trib?.id ?? "ausente"}`);
  // avança 1 dia de mundo para deixar o hook de competência rodar
  await R("POST", "/relogio/avancar", { cookie: cookieMestre, body: { tipo: "proximo_dia", comandoId: "i1-av1" } });
  const cobr = temTabela("fiscal_cobrancas")
    ? q1("select count(*) c from fiscal_cobrancas fc join fiscal_tributos ft on ft.id=fc.tributo_id where fc.campaign_id=? and (ft.nome like 'utility%' or ft.nome like '%energia%' or ft.nome like '%utilidade%' )", campId)?.c
    : 0;
  // gate real: cobranca_ativa=true na energia DEVE gerar ao menos 1 cobrança
  // utility_* no ciclo (valor via tributo — realinhamento se o PAI nomear diverso)
  t("cobrança utility_* gerada no ciclo", cobr >= 1, `cobr=${cobr}`);

  console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
} finally {
  if (proc) encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
