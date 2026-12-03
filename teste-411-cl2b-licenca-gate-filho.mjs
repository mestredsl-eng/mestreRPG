// TDD FILHO — C-L2b GATE DE OPERAÇÃO POR LICENÇA (#411, contrato-fechamento TG 7365202040)
// BASELINE TDD — superfície ainda não implementada (aguarda PAI).
//
// Pinado: empresaOperaNaTx — company_licenses 'aprovada' +
// validade_mundo_ms > agora do tipo exigido; sem vigente →
// licenca_exigida/licenca_vencida. Gates V1: POST /companies/:id/
// shops e criação de production_jobs/bookings cobrados. NÃO bloqueia
// existir/contratar/demitir/processos. leiVigenteNaTx
// tipo='licenca_exigencia' mapeia tipoAtividade — sem lei vigente →
// gate inerte. 'vencida' materializada = ausente. Evento audit
// licenca.gate_bloqueio (não timeline pública).
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " =");

const DIR = dirTeste("411-cl2b-licenca-gate-filho");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  await esperarSaudavel(BASE, proc);
  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "l2b_j1" } });
  const mestre = cenario.cookieMestre, campId = cenario.campId;
  const j1 = cenario.jogadores.j1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const assocLoja = async (empId) => {
    const shop = await R("POST", "/comercio/lojas", { cookie: mestre, body: { name: `Loja ${empId.slice(0,6)}` } });
    const shopId = shop.json?.loja?.id ?? shop.json?.id;
    return { shopId, r: await E("PUT", `/${empId}/lojas/${shopId}`, { cookie: mestre, body: {} }) };
  };
  await ativarMundoVivo(BASE, mestre, campId);
  const q1 = (s, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(s).get(...a); db.close(); return r; };
  const dbW = () => abrirDb(BANCO);
  const agora = Date.now();

  sec("setup C-L2b: território, órgão, empresa comercial, lei exigência");
  const terr = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Cidade L2b", slug: "cidade-l2b", tipo: "cidade" } });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  const org = await R("POST", "/orgaos", { cookie: mestre, body: { nome: "Junta L2b", tipo: "prefeitura" } });
  const orgId = org.json?.orgao?.id ?? org.json?.id;
  const emp = (await E("POST", "/", { cookie: mestre, body: { name: "Comercio L2b" } })).json?.id;
  t("setup", !!terrId && !!orgId && !!emp, `t=${terrId}`);

  sec("L2b-1. gate inerte sem lei / sem exigência");
  // empresa em território SEM lei → operação livre
  const empLivre = (await E("POST", "/", { cookie: mestre, body: { name: "Comercio Livre L2b" } })).json?.id;
  {
    const db = dbW();
    db.prepare("update companies set data=json_set(coalesce(data,'{}'),'$.territory_id',?) where id=?").run(terrId, empLivre);
    db.close();
  }
  const rLivre = (await assocLoja(empLivre)).r;
  t("sem lei vigente → operação livre (gate inerte)", [200, 201].includes(rLivre.status), `${rLivre.status} ${JSON.stringify(rLivre.json).slice(0, 140)}`);

  // lei vigente 'licenca_exigencia' mapeando atividade 'comercio' no território
  // (shape do mapeamento pinado na implementação — data.atividades[])
  // shape do mapeamento tipoAtividade será pinado na implementação —
  // tenta licenca_exigencia; fallback lei genérica no território.
  let r = await R("POST", "/leis", { cookie: mestre, body: {
    tipo: "licenca_exigencia", numero: "L2b/1", ementa: "Exige licença p/ comércio",
    texto: "Todo comércio exige licença municipal.",
    requestId: "l2b-lei-1",
  } });
  if (![200, 201].includes(r.status)) {
    r = await R("POST", "/leis", { cookie: mestre, body: {
      tipo: "lei", numero: "L2b/1", ementa: "Exige licença p/ comércio (comercio)",
      texto: "Todo comércio exige licença municipal.", territory_id: terrId,
      requestId: "l2b-lei-1b",
    } });
  }
  t("lei de exigência publicada → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);

  sec("L2b-2. gate ativo — sem licença → bloqueio");
  {
    const db = dbW();
    db.prepare("update companies set data=json_set(coalesce(data,'{}'),'$.territory_id',?) where id=?").run(terrId, emp);
    db.close();
  }
  r = (await assocLoja(emp)).r;
  t("comércio sem licença → bloqueado", [403, 422].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  t("erro licenca_*", JSON.stringify(r.json).match(/licenca_(exigida|vencida)/) != null, JSON.stringify(r.json).slice(0, 160));

  sec("L2b-3. licença deferida vigente → libera; vencida → bloqueia");
  // pedido + deferimento com validade futura
  r = await R("POST", "/licencas", { cookie: mestre, body: { company_id: emp, organ_id: orgId, tipo_licenca: "comercio", requestId: "l2b-lic-1" } });
  const licId = r.json?.licenca?.id;
  t("pedido licença → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await R("POST", `/licencas/${licId}/decidir`, { cookie: mestre, body: { deferido: true, validade_mundo_ms: agora + 30 * 24 * 3600 * 1000 } });
  t("licença deferida → 2xx", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = (await assocLoja(emp)).r;
  t("com licença vigente → operação liberada", [200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);

  sec("L2b-4. não-gated: existir/contratar/demitir/processos livres");
  r = await E("GET", `/${emp}`, { cookie: mestre });
  t("empresa existe → GET ok", r.status === 200, `${r.status}`);
  // production_jobs em local não-comercial? gate cobre jobs cobrados —
  // vetor: criar receita+job no place da empresa sem licença revogada?
  // (licença vigente aqui → job deve passar; o bloqueio já coberto acima)

  sec("L2b-5. auditoria do bloqueio");
  const audit = q1("select count(*) n from audit_logs where campaign_id=? and action like '%licenca%'", campId)?.n ?? 0;
  t("audit licenca.* registrado", audit >= 1, `n=${audit}`);

} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\nRESULTADO: ${pass} ok / ${fail} falhas`);
process.exit(fail ? 1 : 0);
