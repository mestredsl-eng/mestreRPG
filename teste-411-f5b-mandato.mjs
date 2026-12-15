// PAI — F5b-B mandato temporal no relógio de mundo (#411).
// Contrato: adendo TG relógio `7298478019` + δ1 `7299132230` + matriz
// FILHO §6 `teste-411-f5bb-mandato-filho.mjs`. Esta suíte cobre o lado
// da ESCRITA (§5) e as projeções derivadas que a matriz FILHO não
// exercita: mandatoDias em nomear/sucessão, rota mandato-prorrogar,
// flag mandatoVencido na listagem e evento orgao.mandato_prorrogar.
// A negação de poder (triagem/decidir/escopo/NPC) é coberta pela
// matriz FILHO — aqui só spot-check de integração.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");
const DIA = 86400000;

const DIR = dirTeste("411-f5b-mandato-pai");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;

try {
  await prepararBanco(BANCO);
  const proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { config: { personagens: { limiteAtivosPorConta: null } } });
  const { campId, cookieMestre, jogadores } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);
  const mundoAgora = async () => (await R("GET", "/relogio", { cookie: cookieMestre })).json?.mundoAgora ?? 0;
  const avancar = async (dias) => R("POST", "/relogio/avancar", {
    cookie: cookieMestre, body: { tipo: "periodo", periodo: { dias }, comandoId: crypto.randomUUID() },
  });
  const colunasMandato = (memberId) => {
    const db = abrirDb(BANCO);
    const row = db.prepare("select mandato_inicio_mundo_ms i, mandato_fim_mundo_ms f from org_members where id=?").get(memberId);
    db.close();
    return row;
  };

  let r;
  const orgao = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Prefeitura Mandato", tipo: "prefeitura", sigla: "PMD" } })).json?.orgao?.id;
  const charFunc = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Func Mandato Pai" } })).json?.personagem?.id;
  const charReq = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Req Mandato Pai" } })).json?.personagem?.id;

  sec("E1 — nomear com mandatoDias grava par de mundo na tx");
  {
    const m0 = await mundoAgora();
    r = await R("POST", `/orgaos/${orgao}/membros`, { cookie: cookieMestre, body: { characterId: charFunc, membershipId: j1.membershipId, cargo: "atendente", mandatoDias: 10 } });
    const memId = r.json?.membro?.id;
    t("E1 nomear mandatoDias=10 → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    const cols = memId ? colunasMandato(memId) : null;
    const fimEsperado = m0 + 10 * DIA;
    t("E1 colunas = (mundo, mundo+10d) na tx", !!cols && cols.i != null && Math.abs(cols.f - fimEsperado) < 5000, JSON.stringify(cols));
  }

  sec("E2 — nomear sem mandatoDias → NULL/NULL (não-regressão)");
  {
    const charF2 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Func SemMandato" } })).json?.personagem?.id;
    r = await R("POST", `/orgaos/${orgao}/membros`, { cookie: cookieMestre, body: { characterId: charF2, membershipId: j1.membershipId, cargo: "substituto" } });
    const memId = r.json?.membro?.id;
    const cols = memId ? colunasMandato(memId) : null;
    t("E2 sem mandatoDias → NULL/NULL", !!cols && cols.i == null && cols.f == null, JSON.stringify(cols));
  }

  sec("E3 — validação mandatoDias: 0 e negativo → 400");
  {
    const charV = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Func Valida" } })).json?.personagem?.id;
    r = await R("POST", `/orgaos/${orgao}/membros`, { cookie: cookieMestre, body: { characterId: charV, membershipId: j1.membershipId, cargo: "vice", mandatoDias: 0 } });
    t("E3 mandatoDias=0 → 400", r.status === 400, String(r.status));
    r = await R("POST", `/orgaos/${orgao}/membros`, { cookie: cookieMestre, body: { characterId: charV, membershipId: j1.membershipId, cargo: "vice", mandatoDias: -5 } });
    t("E3 mandatoDias=-5 → 400", r.status === 400, String(r.status));
  }

  sec("E4 — listagem expõe flag mandatoVencido derivada");
  {
    // membro E1 tem mandato de 10 dias; avança 11 → vencido
    await avancar(11);
    r = await R("GET", `/orgaos/${orgao}`, { cookie: cookieMestre });
    const membros = r.json?.membros ?? [];
    const atendente = membros.find((m) => m.cargo === "atendente");
    t("E4 atendente vencido → mandatoVencido=true", atendente?.mandatoVencido === true, JSON.stringify(atendente).slice(0, 200));
    const substituto = membros.find((m) => m.cargo === "substituto");
    t("E4 sem mandato → mandatoVencido=false", substituto?.mandatoVencido === false, JSON.stringify(substituto).slice(0, 200));
    // projeção pública também carrega a flag
    r = await R("GET", `/orgaos/${orgao}`, { cookie: j2.cookie });
    const pubAtendente = (r.json?.membros ?? []).find((m) => m.cargo === "atendente");
    t("E4 projeção pública expõe flag", pubAtendente?.mandatoVencido === true, JSON.stringify(pubAtendente).slice(0, 200));
  }

  sec("E5 — mandato-prorrogar: novo par de mundo + evento civil");
  {
    // recupera o membro atendente (vencido) pelo banco
    const db = abrirDb(BANCO);
    const mem = db.prepare("select id from org_members where organ_id=? and cargo='atendente' and status='ativo'").get(orgao);
    db.close();
    const memId = mem?.id;
    const mAntes = await mundoAgora();
    r = await R("POST", `/orgaos/${orgao}/mandato-prorrogar`, { cookie: cookieMestre, body: { membroId: memId, mandatoDias: 30 } });
    t("E5 prorrogar → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    const cols = memId ? colunasMandato(memId) : null;
    t("E5 novo par = (mundo, mundo+30d)", !!cols && Math.abs(cols.i - mAntes) < 5000 && Math.abs(cols.f - (mAntes + 30 * DIA)) < 5000, JSON.stringify(cols));
    // membro volta a ter poder: triagem funciona de novo
    const procId = (await R("POST", "/procedures", { cookie: cookieMestre, body: {
      organId: orgao, nome: "Proc PosProrrogacao", tipo: "certidao",
      requisitos: [{ campo: "nomeCivil", rotulo: "Nome" }], taxaCents: 0, prazoDias: 5, status: "ativo",
      data: { cargosAceitos: ["atendente"] },
    } })).json?.procedimento?.id;
    r = await R("POST", `/procedures/${procId}/pedidos`, { cookie: j2.cookie, body: { characterId: charReq, dados: { nomeCivil: "Req PosProrrog" } } });
    const pId = r.json?.pedido?.id;
    r = await R("POST", `/pedidos/${pId}/triagem`, { cookie: j1.cookie, body: { acao: "aceitar" } });
    t("E5 pós-prorrogação funcionário recupera poder (triagem 2xx)", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
    // evento civil orgao.mandato_prorrogar com chaves do contrato
    r = await R("GET", `/civil/eventos?organId=${orgao}`, { cookie: cookieMestre });
    const eventos = r.json?.eventos ?? [];
    const ev = eventos.find((e) => e.acao === "orgao.mandato_prorrogar");
    t("E5 evento orgao.mandato_prorrogar gravado", !!ev, `total=${eventos.length}`);
    const depois = typeof ev?.depois === "string" ? JSON.parse(ev.depois) : (ev?.depois ?? {});
    t("E5 depois carrega mandatoInicioMs/FimMs (ms de mundo)", typeof depois.mandatoInicioMs === "number" && typeof depois.mandatoFimMs === "number", JSON.stringify(depois).slice(0, 200));
  }

  sec("E6 — prorrogar: validações (membro inexistente/outro órgão → 404)");
  {
    r = await R("POST", `/orgaos/${orgao}/mandato-prorrogar`, { cookie: cookieMestre, body: { membroId: "inexistente", mandatoDias: 5 } });
    t("E6 membro inexistente → 404", r.status === 404, String(r.status));
    // órgão inexistente
    r = await R("POST", `/orgaos/org-inexistente/mandato-prorrogar`, { cookie: cookieMestre, body: { membroId: "x", mandatoDias: 5 } });
    t("E6 órgão inexistente → 404", r.status === 404, String(r.status));
    // não-mestre → 403
    r = await R("POST", `/orgaos/${orgao}/mandato-prorrogar`, { cookie: j1.cookie, body: { membroId: "x", mandatoDias: 5 } });
    t("E6 jogador → 403", r.status === 403, String(r.status));
  }

  sec("E7 — sucessão com mandatoDias: par novo, sem herdar o antigo");
  {
    // novo funcionário com mandato próprio; sucede o atendente atual
    const charSuc = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Func Sucessor" } })).json?.personagem?.id;
    const db = abrirDb(BANCO);
    const memAtual = db.prepare("select id, mandato_inicio_mundo_ms i, mandato_fim_mundo_ms f from org_members where organ_id=? and cargo='atendente' and status='ativo'").get(orgao);
    db.close();
    r = await R("POST", `/orgaos/${orgao}/sucessao`, { cookie: cookieMestre, body: {
      cargo: "atendente", characterId: charSuc, membershipId: j1.membershipId,
      substituiMembroId: memAtual.id, mandatoDias: 7, motivo: "fim de contrato",
    } });
    t("E7 sucessão mandatoDias=7 → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    const novoId = r.json?.membro?.id;
    const cols = novoId ? colunasMandato(novoId) : null;
    const mAgora = await mundoAgora();
    t("E7 sucessor tem par próprio (não herda)", !!cols && cols.i != null && cols.f != null && Math.abs(cols.f - cols.i - 7 * DIA) < 1000, JSON.stringify(cols));
    t("E7 par novo ≠ par do extinto", !!cols && !!memAtual && cols.i !== memAtual.i, `novo=${JSON.stringify(cols)} velho=${JSON.stringify(memAtual)}`);
  }

  sec("E8 — freeze de mundo não move mandato (congelado = vigente)");
  {
    // membro substituto não tem mandato → cria um com fim curto e congela
    const charFr = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Func Freeze" } })).json?.personagem?.id;
    const m0 = await mundoAgora();
    r = await R("POST", `/orgaos/${orgao}/membros`, { cookie: cookieMestre, body: { characterId: charFr, membershipId: j1.membershipId, cargo: "vice", mandatoDias: 2 } });
    t("E8 vice mandatoDias=2 → 201", r.status === 201, `${r.status}`);
    // pausa → mundo para; wall-clock passa mas mandato não vence
    await req(BASE, "PATCH", `/campaigns/${campId}`, { cookie: cookieMestre, body: { status: "pausada" } });
    await new Promise((s) => setTimeout(s, 300));
    const cols = colunasMandato(r.json?.membro?.id);
    t("E8 colunas gravadas", !!cols && cols.f != null, JSON.stringify(cols));
    // retomada sem avanço → ainda vigente (mundo não andou)
    await req(BASE, "PATCH", `/campaigns/${campId}`, { cookie: cookieMestre, body: { status: "andamento" } });
    await avancar(1); // +1 dia — mandato de 2d segue vigente
    r = await R("GET", `/orgaos/${orgao}`, { cookie: cookieMestre });
    const vice = (r.json?.membros ?? []).find((m) => m.cargo === "vice");
    t("E8 +1d de 2d → ainda vigente", vice?.mandatoVencido === false, JSON.stringify(vice).slice(0, 160));
    await avancar(2); // total +3d → vencido
    r = await R("GET", `/orgaos/${orgao}`, { cookie: cookieMestre });
    const vice2 = (r.json?.membros ?? []).find((m) => m.cargo === "vice");
    t("E8 +3d de 2d → vencido", vice2?.mandatoVencido === true, JSON.stringify(vice2).slice(0, 160));
  }

  await encerrarServidor(proc);
} finally {
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
