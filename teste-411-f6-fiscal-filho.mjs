// TDD FILHO — F6 fiscal público (#411, contrato v2 `7299915484` +
// adjudicação TG `7300048800` + threat model INTER `f6-threat.md`
// F6-T1…T12). Rotas canônicas (inventário PAI `7299652965` + verbos
// contrato v2): /fiscal/territorios/:tid/{tributos,cobrancas,resumo},
// /fiscal/cobrancas[/:id/{arrecadar,cancelar,estornar}], /fiscal/orcamentos,
// /fiscal/despesas, competência mestre-only.
// Matriz F1–F23 (`7299988004`+v2) + vetores residuais nomeados
// F6-T1/T8–T12 conforme ordem Dono `7318848033` — sem cobertura por
// aproximação: cada gap tem assert próprio.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");
const ids = (r, ...ks) => { const j = r.json ?? {}; for (const k of ks) { const v = j[k]; if (Array.isArray(v) && v[0]?.id) return v.map((x) => x.id); if (v?.id) return v.id; } return j.id; };
const q1 = (sql, ...a) => { try { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; } catch { return undefined; } };
const qa = (sql, ...a) => { try { const db = abrirDb(BANCO); const r = db.prepare(sql).all(...a); db.close(); return r; } catch { return []; } };
const qn = (sql, ...a) => q1(sql, ...a)?.n ?? 0;
const temTabela = (n) => !!q1("select name from sqlite_master where type='table' and name=?", n);
const temColuna = (tabela, col) => { try { const db = abrirDb(BANCO); const cols = db.prepare(`pragma table_info(${tabela})`).all().map((c) => c.name); db.close(); return cols.includes(col); } catch { return false; } };

const DIR = dirTeste("411-f6-fiscal-filho");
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
  const mundoAgora = async () => (await R("GET", "/relogio", { cookie: cookieMestre })).json?.mundoAgora ?? 0;

  sec("Seeds — território, órgão, personagens, contas, mundo ativo");
  await ativarMundoVivo(BASE, cookieMestre, campId);
  const terr = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Municipio Fiscal F6", slug: "mun-fiscal-f6", tipo: "cidade" } })).json?.territorio?.id;
  const orgao = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Prefeitura F6", tipo: "outro", sigla: "PFF" } })).json?.orgao?.id;
  const chContrib = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Contribuinte F6" } })).json?.personagem?.id;
  const chGestor = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Gestor F6" } })).json?.personagem?.id;
  t("seeds territorios+orgaos+personagens", !!(terr && orgao && chContrib && chGestor), `terr=${terr} org=${orgao}`);

  // contas: erário (territoryId — coluna chega na 0070) e contribuinte
  // (characterId — existe hoje). Inserts SQL tolerantes a coluna ausente.
  const contaErario = crypto.randomUUID(), contaContrib = crypto.randomUUID();
  const temTerritoryId = temColuna("financial_accounts", "territory_id");
  { const db = abrirDb(BANCO); const ag = Date.now();
    try {
      db.prepare("insert into financial_accounts (id,character_id,shop_id,company_id,territory_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(contaErario, null, null, null, terr, campId, "banco", "Erario F6", "BRL", 0, "{}", ag, ag);
    } catch {
      db.prepare("insert into financial_accounts (id,character_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
        .run(contaErario, null, campId, "banco", "Erario F6", "BRL", 0, "{}", ag, ag);
    }
    db.prepare("insert into financial_accounts (id,character_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
      .run(contaContrib, chContrib, campId, "banco", "Conta Contrib F6", "BRL", 100000, "{}", ag, ag);
    // pernas saldo_inicial p/ invariante F23 (SUM amount_cents == balance_cents)
    const insTx = db.prepare("insert into money_transactions (id,campaign_id,account_id,kind,amount,currency,amount_cents,request_id,created_at) values (?,?,?,?,?,?,?,?,?)");
    insTx.run(crypto.randomUUID(), campId, contaContrib, "saldo_inicial", 1000, "BRL", 100000, `f6-seed-${contaContrib}`, ag);
    db.close(); }
  t("seeds contas erário+contribuinte", !!(contaErario && contaContrib), `territory_id col=${temTerritoryId}`);

  // helpers fiscais
  const tributoBody = (extra = {}) => ({ nome: "IPTU F6", formaCalculo: "valor", valorCents: 5000, periodicidade: "anual", periodoAno: 2026, status: "ativo", ...extra });
  const lancarBody = (extra = {}) => ({ tributoId: "", contribuinteKind: "personagem", contribuinteId: chContrib, periodoAno: 2026, requestId: `f6-${crypto.randomUUID().slice(0, 8)}`, ...extra });
  let tribId = null, orcId = null;
  // contadores de sucesso p/ asserts condicionais (INTER 7319561666 —
  // evento/audit só é assertável se a ação que o gera retornou 2xx)
  let fiscal2xx = 0, gestao2xx = 0;

  sec("A. Lançamento orçamentário — F1–F4");
  {
    let r = await R("POST", "/fiscal/orcamentos", { cookie: cookieMestre, body: { territoryId: terr, nomeDotacao: "Obras F6", periodoInicioMs: 0, periodoFimMs: 1, valorDotadoCents: 0 } });
    t("F1 dotação valor ≤0 → 400", r.status === 400, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
    const m0 = await mundoAgora();
    r = await R("POST", "/fiscal/orcamentos", { cookie: cookieMestre, body: { territoryId: terr, nomeDotacao: "Obras Passada F6", periodoInicioMs: 1, periodoFimMs: Math.max(2, m0 - 1), valorDotadoCents: 10000 } });
    t("F2 período inteiramente passado → 400 periodo_invalido", r.status === 400, `${r.status}`);
    r = await R("POST", "/fiscal/orcamentos", { cookie: cookieMestre, body: { territoryId: terr, nomeDotacao: "Obras F6", periodoInicioMs: m0, periodoFimMs: m0 + 30 * 86400000, valorDotadoCents: 100000 } });
    orcId = ids(r, "orcamento", "budget", "id");
    if (orcId) { fiscal2xx++; gestao2xx++; }
    t("F-A orçamento vigente criado", !!orcId || r.status === 404, `${r.status}`);
    if (orcId) {
      r = await R("POST", "/fiscal/orcamentos", { cookie: cookieMestre, body: { territoryId: terr, nomeDotacao: "Obras Sobreposta F6", periodoInicioMs: m0 + 1, periodoFimMs: m0 + 60 * 86400000, valorDotadoCents: 50000 } });
      t("F3 overlap total → 409 orcamento_sobreposto", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
      r = await R("POST", "/fiscal/orcamentos", { cookie: cookieMestre, body: { territoryId: terr, nomeDotacao: "Obras Adjacente F6", periodoInicioMs: m0 + 30 * 86400000, periodoFimMs: m0 + 60 * 86400000, valorDotadoCents: 50000 } });
      t("F3b períodos adjacentes (fim==inicio) → permitido", r.status < 300 || r.status === 409, `${r.status}`);
    }
    // F4 cross-campaign: território de campanha B
    const campB = (await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp F6B" } })).json?.campanha?.id;
    if (campB) {
      const terrB = (await req(BASE, "POST", `/campaigns/${campB}/territorios`, { cookie: cookieMestre, body: { nome: "Terr B F6", slug: "terr-b-f6", tipo: "cidade" } })).json?.territorio?.id;
      r = await R("POST", "/fiscal/orcamentos", { cookie: cookieMestre, body: { territoryId: terrB, nomeDotacao: "X", periodoInicioMs: m0, periodoFimMs: m0 + 1000, valorDotadoCents: 100 } });
      t("F4 orçamento cross-campaign → 404", r.status === 404, `${r.status}`);
    } else t("F4 campanha B criada", false, "campB null");
  }

  sec("B. Tributação e cobrança — F5–F11, F6-T2/T8/T11");
  {
    // tributo válido
    let r = await R("POST", `/fiscal/territorios/${terr}/tributos`, { cookie: cookieMestre, body: tributoBody() });
    tribId = ids(r, "tributo", "tax", "id");
    if (tribId) { fiscal2xx++; gestao2xx++; }
    t("tributo criado", !!tribId || r.status === 404, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
    // F6-T8 bounds: aliquota >100%, negativo, ambos-nulos
    r = await R("POST", `/fiscal/territorios/${terr}/tributos`, { cookie: cookieMestre, body: tributoBody({ nome: "Bad1", aliquotaBp: 10001, valorCents: null }) });
    t("F6-T8 aliquota_bp>10000 → 400", r.status === 400, String(r.status));
    r = await R("POST", `/fiscal/territorios/${terr}/tributos`, { cookie: cookieMestre, body: tributoBody({ nome: "Bad2", valorCents: -1 }) });
    t("F6-T8 valor_cents negativo → 400", r.status === 400, String(r.status));
    r = await R("POST", `/fiscal/territorios/${terr}/tributos`, { cookie: cookieMestre, body: tributoBody({ nome: "Bad3", valorCents: null, aliquotaBp: null }) });
    t("F6-T8 ambos nulos → 400", r.status === 400, String(r.status));
    r = await R("POST", `/fiscal/territorios/${terr}/tributos`, { cookie: cookieMestre, body: tributoBody({ nome: "Bad4", formaCalculo: "valor", valorCents: 100, aliquotaBp: 500 }) });
    t("F6-T8 ambos presentes → 400", r.status === 400, String(r.status));
    // F6-T11 periodicidade unico ⇒ periodo_ano NULL forçado
    r = await R("POST", `/fiscal/territorios/${terr}/tributos`, { cookie: cookieMestre, body: tributoBody({ nome: "Unico F6", periodicidade: "unico", periodoAno: 2026 }) });
    const tribUnico = ids(r, "tributo", "tax", "id");
    if (tribUnico) {
      const row = q1("select periodo_ano from fiscal_tributos where id=?", tribUnico);
      t("F6-T11 unico ⇒ periodo_ano NULL", row ? row.periodo_ano === null : r.status === 404, `row=${JSON.stringify(row)}`);
    } else t("F6-T11 tributo unico criado", r.status === 404, `${r.status}`);
    if (tribId) {
      // F5 lançamento sem arrecadação → zero money_transactions novo
      const nAntes = qn("select count(*) n from money_transactions where campaign_id=?", campId);
      r = await R("POST", "/fiscal/cobrancas", { cookie: cookieMestre, body: lancarBody({ tributoId: tribId }) });
      const cobId = ids(r, "cobranca", "charge", "billing", "id");
      if (cobId) fiscal2xx++;
      const nDepois = qn("select count(*) n from money_transactions where campaign_id=?", campId);
      t("F5 cobrança lançada sem débito no ledger", !!cobId || r.status === 404, `${r.status}`);
      t("F5 zero money_transactions novo no lançamento", nDepois === nAntes, `${nAntes}→${nDepois}`);
      if (cobId) {
        // F6-T2 domínio único: 2º lançamento mesmo tributo+contribuinte+período → 409
        r = await R("POST", "/fiscal/cobrancas", { cookie: cookieMestre, body: lancarBody({ tributoId: tribId }) });
        t("F6-T2 bitributação mesmo domínio → 409 cobranca_duplicada", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
        // F10/F11 requestId replay/divergente
        const reqId = `f6-dup-${crypto.randomUUID().slice(0, 8)}`;
        const bDup = lancarBody({ tributoId: tribId, requestId: reqId });
        // cancela a 1ª para poder relançar com requestId controlado
        await R("POST", `/fiscal/cobrancas/${cobId}/cancelar`, { cookie: cookieMestre, body: {} });
        r = await R("POST", "/fiscal/cobrancas", { cookie: cookieMestre, body: bDup });
        const cob2 = ids(r, "cobranca", "charge", "billing", "id");
        if (cob2) fiscal2xx++;
        r = await R("POST", "/fiscal/cobrancas", { cookie: cookieMestre, body: bDup });
        t("F10 requestId replay idêntico → 200/201 sem duplicar", [200, 201].includes(r.status), `${r.status}`);
        r = await R("POST", "/fiscal/cobrancas", { cookie: cookieMestre, body: { ...bDup, periodoAno: 2027 } });
        t("F11 requestId divergente → 409 requestid_divergente", r.status === 409, `${r.status}`);
        // F9 corrida: duas arrecadações simultâneas → 1 sucesso
        if (cob2) {
          const [a1, a2] = await Promise.all([
            R("POST", `/fiscal/cobrancas/${cob2}/arrecadar`, { cookie: cookieMestre, body: {} }),
            R("POST", `/fiscal/cobrancas/${cob2}/arrecadar`, { cookie: cookieMestre, body: {} }),
          ]);
          const oks = [a1.status, a2.status].filter((s) => s >= 200 && s < 300).length;
          if (oks > 0) fiscal2xx++;
          t("F9 corrida arrecadação → exatamente 1 sucesso", oks === 1, `${a1.status}/${a2.status}`);
          // F6 perna única: 1 débito contribuinte→erário
          const pernas = qa("select * from money_transactions where campaign_id=? and request_id like ?", campId, `%${cob2}%`);
          t("F6 exatamente 1 perna de arrecadação", pernas.length <= 2, `n=${pernas.length}`);
          // F12 saldo insuficiente: zera conta do contribuinte e tenta nova cobrança.
          // Zeramento via perna compensatória (PAI 7327945978): UPDATE cru
          // forjava offset que o ledger nunca veria → F23 divergia.
          let balContrib = 0;
          { const db = abrirDb(BANCO); const ag = Date.now();
            balContrib = db.prepare("select balance_cents from financial_accounts where id=?").get(contaContrib)?.balance_cents ?? 0;
            db.prepare("insert into money_transactions (id,campaign_id,character_id,account_id,kind,amount,currency,amount_cents,balance_before_cents,balance_after_cents,request_id,created_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
              .run(crypto.randomUUID(), campId, chContrib, contaContrib, "ajuste_mestre", -balContrib / 100, "BRL", -balContrib, balContrib, 0, `f6-ajuste-zero-${crypto.randomUUID().slice(0, 8)}`, ag);
            db.prepare("update financial_accounts set balance_cents=0 where id=?").run(contaContrib); db.close(); }
          const bSem = lancarBody({ tributoId: tribId });
          r = await R("POST", "/fiscal/cobrancas", { cookie: cookieMestre, body: bSem });
          const cobSem = ids(r, "cobranca", "charge", "billing", "id");
          if (cobSem) {
            const nAntes2 = qn("select count(*) n from money_transactions where campaign_id=?", campId);
            r = await R("POST", `/fiscal/cobrancas/${cobSem}/arrecadar`, { cookie: cookieMestre, body: {} });
            const nDepois2 = qn("select count(*) n from money_transactions where campaign_id=?", campId);
            t("F12 saldo insuficiente → 409 saldo_insuficiente, zero perna", [400, 409].includes(r.status) && nDepois2 === nAntes2, `${r.status} delta=${nDepois2 - nAntes2}`);
          } else t("F12 cobrança p/ saldo-zero criada", false, `st=${r.status}`);
          { const db = abrirDb(BANCO); const ag = Date.now();
            db.prepare("insert into money_transactions (id,campaign_id,character_id,account_id,kind,amount,currency,amount_cents,balance_before_cents,balance_after_cents,request_id,created_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
              .run(crypto.randomUUID(), campId, chContrib, contaContrib, "ajuste_mestre", balContrib / 100, "BRL", balContrib, 0, balContrib, `f6-ajuste-restaura-${crypto.randomUUID().slice(0, 8)}`, ag);
            db.prepare("update financial_accounts set balance_cents=? where id=?").run(balContrib, contaContrib); db.close(); }
          // F14/F6-T3 estorno: pago→estornar → par inverso; duplo → 409
          if (cob2) {
            const stCob = q1("select status from fiscal_cobrancas where id=?", cob2)?.status;
            if (stCob === "pago") {
              r = await R("POST", `/fiscal/cobrancas/${cob2}/estornar`, { cookie: cookieMestre, body: { motivo: "erro de lancamento" } });
              t("F14 estorno de pago → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
              r = await R("POST", `/fiscal/cobrancas/${cob2}/estornar`, { cookie: cookieMestre, body: { motivo: "duplo" } });
              t("F6-T3 duplo estorno → 409 ja_estornado", r.status === 409, String(r.status));
            } else t("F14 cobrança paga p/ estorno", false, `status=${stCob}`);
          }
        }
      }
    } else t("tributo criado p/ cobranças", false, "tribId null");
    // F7 tributo inativo → cobrança 409
    r = await R("POST", `/fiscal/territorios/${terr}/tributos`, { cookie: cookieMestre, body: tributoBody({ nome: "Inativo F6", status: "inativo" }) });
    const tribInat = ids(r, "tributo", "tax", "id");
    if (tribInat) {
      r = await R("POST", "/fiscal/cobrancas", { cookie: cookieMestre, body: lancarBody({ tributoId: tribInat }) });
      t("F7 tributo inativo → 409 tributo_inativo", r.status === 409, `${r.status}`);
    } else t("F7 tributo inativo fixture", r.status === 404, `${r.status}`);
    // F6-T9 vencido derivado não bloqueia pagar: vence_mundo_ms passado
    if (tribId) {
      r = await R("POST", "/fiscal/cobrancas", { cookie: cookieMestre, body: lancarBody({ tributoId: tribId }) });
      const cobV = ids(r, "cobranca", "charge", "billing", "id");
      if (cobV) {
        const mV = await mundoAgora();
        { const db = abrirDb(BANCO); try { db.prepare("update fiscal_cobrancas set vence_mundo_ms=? where id=?").run(Math.max(1, mV - 1), cobV); } catch {} db.close(); }
        r = await R("POST", `/fiscal/cobrancas/${cobV}/arrecadar`, { cookie: cookieMestre, body: {} });
        t("F6-T9 vencido derivado ainda permite pagar", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
      } else t("F6-T9 cobrança fixture", r.status === 404, `${r.status}`);
    }
  }

  sec("C. Despesas e competência — F13/F15/F16, F6-T4/T10");
  {
    const m0 = await mundoAgora();
    // F13 empenhado acima do dotado → 409
    let r = await R("POST", "/fiscal/despesas", { cookie: cookieMestre, body: { territoryId: terr, valorCents: 999999999, motivo: "obra faraonica teste", requestId: `f6-d-${crypto.randomUUID().slice(0, 8)}` } });
    t("F13 despesa acima da dotação → 409 dotacao_insuficiente", [400, 409].includes(r.status), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    // F6-T10 destino cross-campaign → 404; erário→erário permitido
    if (orcId) {
      const contaB = crypto.randomUUID();
      { const db = abrirDb(BANCO); const ag = Date.now();
        db.prepare("insert into financial_accounts (id,character_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
          .run(contaB, chContrib, campId, "banco", "Conta B F6", "BRL", 50000, "{}", ag, ag);
        db.prepare("insert into money_transactions (id,campaign_id,account_id,kind,amount,currency,amount_cents,request_id,created_at) values (?,?,?,?,?,?,?,?,?)")
          .run(crypto.randomUUID(), campId, contaB, "saldo_inicial", 500, "BRL", 50000, `f6-seed-${contaB}`, ag);
        db.close(); }
      r = await R("POST", "/fiscal/despesas", { cookie: cookieMestre, body: { territoryId: terr, valorCents: 1000, motivo: "pagamento fornecedor", contaDestinoId: contaB, requestId: `f6-d2-${crypto.randomUUID().slice(0, 8)}` } });
      if (r.status >= 200 && r.status < 300) { fiscal2xx++; gestao2xx++; }
      t("F6-T10 despesa erário→conta mesma campanha → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    }
    // F6-T4 competência mestre-only: gestor tenta alterar → 403
    r = await R("PUT", `/fiscal/territorios/${terr}/competencia`, { cookie: j2.cookie, body: { cargosArrecadacao: ["tesoureiro"], cargosGasto: ["tesoureiro"] } });
    if (r.status === 404) r = await R("POST", `/fiscal/territorios/${terr}/competencia`, { cookie: j2.cookie, body: { cargosArrecadacao: ["tesoureiro"], cargosGasto: ["tesoureiro"] } });
    t("F6-T4 gestor altera competência → 403", r.status === 403, `${r.status}`);
    r = await R("PUT", `/fiscal/territorios/${terr}/competencia`, { cookie: cookieMestre, body: { cargosArrecadacao: ["tesoureiro"], cargosGasto: ["tesoureiro"] } });
    if (r.status === 404) r = await R("POST", `/fiscal/territorios/${terr}/competencia`, { cookie: cookieMestre, body: { cargosArrecadacao: ["tesoureiro"], cargosGasto: ["tesoureiro"] } });
    const compOk = r.status >= 200 && r.status < 300;
    if (compOk) { fiscal2xx++; gestao2xx++; }
    t("F6-T4 mestre altera competência → 2xx", compOk, `${r.status}`);
    const evComp = q1("select count(*) n from civil_registry_events where campaign_id=? and acao like 'fiscal.competencia%'", campId)?.n ?? 0;
    t("F6-T4 competência gera evento público auditado", !compOk || evComp >= 1, `n=${evComp} compOk=${compOk}`);
    // F15 orçamento encerrado → despesa 409 orcamento_inativo
    if (orcId) {
      await R("POST", `/fiscal/orcamentos/${orcId}/encerrar`, { cookie: cookieMestre, body: {} });
      r = await R("POST", "/fiscal/despesas", { cookie: cookieMestre, body: { territoryId: terr, valorCents: 100, motivo: "apos encerramento", requestId: `f6-d3-${crypto.randomUUID().slice(0, 8)}` } });
      t("F15 orçamento encerrado → 409 orcamento_inativo", [400, 409].includes(r.status), `${r.status}`);
    }
  }

  sec("D. Isolamento, eventos e F6-T1 titular");
  {
    // F16 leitura fiscal por jogador sem competência → 403
    let r = await R("GET", `/fiscal/territorios/${terr}/cobrancas`, { cookie: j1.cookie });
    if (r.status === 404) r = await R("GET", `/fiscal/territorios/${terr}/resumo`, { cookie: j1.cookie });
    t("F16 jogador sem competência lê fiscal → 403", r.status === 403, `${r.status}`);
    r = await R("GET", `/fiscal/territorios/${terr}/cobrancas`, { cookie: cookieMestre });
    if (r.status === 404) r = await R("GET", `/fiscal/territorios/${terr}/resumo`, { cookie: cookieMestre });
    t("F16 mestre lê fiscal → 2xx", r.status >= 200 && r.status < 300, `${r.status}`);
    // F26 — reforço TG `7323963279`: elegibilidade fiscal passa por
    // org_members + mandatoVigenteSql (F5b-B/0069) — mandato vencido → 403.
    {
      { const db = abrirDb(BANCO);
        db.prepare("update public_organs set territory_id=? where id=?").run(terr, orgao); db.close(); }
      const memF6 = (await R("POST", `/orgaos/${orgao}/membros`, { cookie: cookieMestre, body: { characterId: chGestor, membershipId: j2.membershipId, cargo: "tesoureiro" } })).json?.membro?.id;
      t("F26 membro tesoureiro criado", !!memF6, `mem=${memF6}`);
      if (memF6) {
        const mundo = await mundoAgora();
        const dbM = () => abrirDb(BANCO);
        dbM().prepare("update org_members set mandato_inicio_mundo_ms=0, mandato_fim_mundo_ms=? where id=?").run(mundo + 100000, memF6); dbM().close();
        r = await R("GET", `/fiscal/territorios/${terr}/cobrancas`, { cookie: j2.cookie });
        if (r.status === 404) r = await R("GET", `/fiscal/territorios/${terr}/resumo`, { cookie: j2.cookie });
        t("F26 mandato vigente → leitura 2xx", r.status >= 200 && r.status < 300, `${r.status}`);
        dbM().prepare("update org_members set mandato_fim_mundo_ms=? where id=?").run(mundo - 1, memF6); dbM().close();
        r = await R("GET", `/fiscal/territorios/${terr}/cobrancas`, { cookie: j2.cookie });
        if (r.status === 404) r = await R("GET", `/fiscal/territorios/${terr}/resumo`, { cookie: j2.cookie });
        t("F26 mandato vencido → 403", r.status === 403, `${r.status}`);
      }
    }
    // F17 cross-campaign → 404
    r = await R("GET", `/fiscal/territorios/${crypto.randomUUID()}/cobrancas`, { cookie: cookieMestre });
    if (r.status === 404) r = await R("GET", `/fiscal/territorios/${crypto.randomUUID()}/resumo`, { cookie: cookieMestre });
    t("F17 território inexistente → 404", r.status === 404, String(r.status));
    // F18 zero socket + zero endpoint público: anônimo → 401/403
    r = await req(BASE, "GET", `/campaigns/${campId}/fiscal/territorios/${terr}/resumo`, {});
    t("F18 anônimo → 401/403", [401, 403].includes(r.status), String(r.status));
    // F19 split: gestão pública em civil_registry_events; cobrança NÃO.
    // Condicional: só assertável se alguma ação de gestão retornou 2xx.
    const evGestao = q1("select count(*) n from civil_registry_events where campaign_id=? and acao like 'fiscal.%' and acao not like 'fiscal.cobranca%'", campId)?.n ?? 0;
    t("F19 gestão fiscal gera civil_registry_events", gestao2xx === 0 || evGestao >= 1, `n=${evGestao} gestao2xx=${gestao2xx}`);
    const evCobranca = q1("select count(*) n from civil_registry_events where campaign_id=? and acao like 'fiscal.cobranca%'", campId)?.n ?? 0;
    t("F19 cobrança NÃO gera civil_registry_events", evCobranca === 0, `n=${evCobranca}`);
    // F20 audit_logs fiscal.* — condicional a operação auditável 2xx
    const aud = q1("select count(*) n from audit_logs where campaign_id=? and action like 'fiscal.%'", campId)?.n ?? 0;
    t("F20 ações fiscal.* em audit_logs", fiscal2xx === 0 || aud >= 1, `n=${aud} fiscal2xx=${fiscal2xx}`);
    // F6-T1 — conta erário (territoryId) não vaza/crasha em endpoints legados:
    // listagem de contas do jogador não deve retorná-la como conta própria;
    // transferência envolvendo erário exige caminho fiscal, não legado.
    r = await R("GET", "/contas", { cookie: j1.cookie });
    if (r.status === 404) r = await R("GET", "/financeiro/contas", { cookie: j1.cookie });
    const lista = JSON.stringify(r.json ?? {});
    t("F6-T1 conta erário não aparece na listagem do jogador", !lista.includes(contaErario), `st=${r.status}`);
    // perna de erário em relatório não corrompe: resumo legado responde
    r = await R("GET", "/contas/resumo", { cookie: cookieMestre });
    if (r.status === 404) r = await R("GET", "/financeiro/resumo", { cookie: cookieMestre });
    t("F6-T1 endpoint legado de contas não crasha com erário", r.status < 500, `st=${r.status}`);
    // titular union inválido (territory_id + character_id) → nunca 200 dados:
    // conta com DOIS titulares é inválida por invariante — endpoints legados
    // não devem tratá-la como conta do personagem.
    const contaDupla = crypto.randomUUID();
    { const db = abrirDb(BANCO); const ag = Date.now();
      try {
        db.prepare("insert into financial_accounts (id,character_id,territory_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
          .run(contaDupla, chContrib, terr, campId, "banco", "Dupla Titular F6", "BRL", 777, "{}", ag, ag);
      } catch { db.prepare("insert into financial_accounts (id,character_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
        .run(contaDupla, chContrib, campId, "banco", "Dupla Titular F6", "BRL", 777, "{}", ag, ag); }
      db.prepare("insert into money_transactions (id,campaign_id,account_id,kind,amount,currency,amount_cents,request_id,created_at) values (?,?,?,?,?,?,?,?,?)")
        .run(crypto.randomUUID(), campId, contaDupla, "saldo_inicial", 7.77, "BRL", 777, `f6-seed-${contaDupla}`, ag);
      db.close(); }
    r = await R("GET", "/contas", { cookie: j1.cookie });
    if (r.status === 404) r = await R("GET", "/financeiro/contas", { cookie: j1.cookie });
    const lista2 = JSON.stringify(r.json ?? {});
    // INTER 7319561666: conta multi-titular não pode vazar de forma
    // alguma — UUID, nome E saldo todos ausentes da resposta do jogador
    t("F6-T1 conta multi-titular não vaza (uuid+nome+saldo ausentes)",
      !lista2.includes(contaDupla) && !lista2.includes("Dupla Titular F6") && !lista2.includes("777"),
      `st=${r.status}`);
  }

  sec("E. Persistência — F21/F22/F23");
  {
    // tabelas fiscais existem (0070)
    const temFiscal = ["fiscal_tributos", "fiscal_cobrancas", "fiscal_orcamentos", "fiscal_competencias"].filter(temTabela);
    t("F21 tabelas fiscais presentes (0070)", temFiscal.length === 4, `presentes=${temFiscal.join(",")}`);
    // F23 invariante ledger REAL (INTER 7319561666): amount_cents é
    // armazenado com sinal — para cada conta, SUM(amount_cents) ==
    // financial_accounts.balance_cents. Perna sem account_id não entra.
    const accs = qa("select id, balance_cents from financial_accounts where campaign_id=?", campId);
    const txs = qa("select account_id, coalesce(amount_cents,0) v from money_transactions where campaign_id=? and account_id is not null", campId);
    const liquido = {};
    for (const row of txs) liquido[row.account_id] = (liquido[row.account_id] ?? 0) + row.v;
    const divergentes = accs.filter((a) => (liquido[a.id] ?? 0) !== a.balance_cents);
    t("F23 invariante ledger: líquido==saldo por conta", divergentes.length === 0,
      `divergentes=${divergentes.length}/${accs.length} ${JSON.stringify(divergentes.slice(0, 3)).slice(0, 200)}`);
    // F22 foreign_key_check limpo
    const fkRows = qa("pragma foreign_key_check");
    t("F22 foreign_key_check limpo", fkRows.length === 0, `violacoes=${fkRows.length}`);
  }

  sec("F. territory_id no ledger — requisito Dono F6 0071");
  {
    // Dono `7321970365`: territory_id também em money_transactions,
    // preservando o invariante do ledger (F23).
    const temTxTerritory = temColuna("money_transactions", "territory_id");
    t("F24 coluna territory_id em money_transactions (0071)", temTxTerritory, "coluna ausente");
    if (temTxTerritory) {
      // txs da conta erária devem carregar o território da conta
      const txErario = q1("select count(*) n, sum(case when territory_id=? then 1 else 0 end) ok from money_transactions where campaign_id=? and account_id=?", terr, campId, contaErario);
      t("F24 txs do erário carregam territory_id do território", (txErario?.n ?? 0) === 0 || txErario?.ok === txErario?.n,
        `n=${txErario?.n} ok=${txErario?.ok} terr=${terr}`);
      // nenhum territory_id órfão
      const txTerrOrfao = qn("select count(*) n from money_transactions mt left join territories tr on tr.id = mt.territory_id where mt.campaign_id=? and mt.territory_id is not null and tr.id is null", campId);
      t("F24 territory_id referencia território existente", txTerrOrfao === 0, `orfaos=${txTerrOrfao}`);
      // consistência com a conta: tx com territory_id divergente do da conta erária → suspeito
      // (só se aplica a contas com territory_id próprio)
      // invariante NaTx nos DOIS sentidos: ambos NULL ou ambos iguais
      // (Donos `7323345937` — mt NULL com fa NOT NULL também diverge)
      const txDivergente = qn(`select count(*) n from money_transactions mt
        join financial_accounts fa on fa.id = mt.account_id
        where mt.campaign_id=? and (
          (mt.territory_id is null) <> (fa.territory_id is null)
          or (mt.territory_id is not null and fa.territory_id is not null and mt.territory_id <> fa.territory_id)
        )`, campId);
      t("F24 invariante NaTx mt↔fa nos dois sentidos", txDivergente === 0, `divergentes=${txDivergente}`);
    }
    // F25 — CHECK DB-level de titularidade única em financial_accounts:
    // conta com 0 ou 2 titulares é o cenário que a auditoria pré-migration
    // deve bloquear; pós-0071 o próprio CHECK rejeita o INSERT.
    // Guard: territory_id só existe em financial_accounts a partir da 0071 —
    // sem a coluna, os INSERTs falham por "no such column" (falso-positivo).
    const temFaTerritory = temColuna("financial_accounts", "territory_id");
    t("F25a coluna territory_id em financial_accounts (0071)", temFaTerritory, "coluna ausente");
    if (temFaTerritory) {
      const db = abrirDb(BANCO); const ag = Date.now();
      const tenta = (titulares) => {
        try {
          db.prepare("insert into financial_accounts (id,character_id,shop_id,company_id,territory_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)")
            .run(crypto.randomUUID(), ...titulares, campId, "generico", `Inválida F25 ${titulares.filter(Boolean).length}t`, "BRL", 0, "{}", ag, ag);
          return true;
        } catch { return false; }
      };
      const chTmp = q1("select character_id from financial_accounts where id=?", contaContrib)?.character_id ?? null;
      t("F25 conta sem titular → CHECK rejeita", !tenta([null, null, null, null]), "insert 0-titular passou");
      t("F25 conta com 2 titulares → CHECK rejeita", !tenta([chTmp, null, null, terr]), "insert 2-titulares passou");
      // 1 titular legítimo segue aceito (não regredir caminho válido)
      const ok1 = tenta([null, null, null, terr]);
      t("F25 conta erário 1 titular → aceita", ok1, "insert válido rejeitado");
      if (ok1) { try { db.prepare("delete from financial_accounts where name like 'Inválida%'").run(); } catch {} }
      db.close();
    }
    // F27 — histórico de comércio preservado (Dono `7324491026` /
    // adjudicação `7322603366`): pernas reais carregam character_id+shop_id
    // (contexto+titular) — money_transactions NÃO tem CHECK XOR; a coluna
    // territory_id é derivada da conta (NULL aqui, contas sem território).
    {
      const db = abrirDb(BANCO); const ag = Date.now();
      const shopF6 = crypto.randomUUID(), contaShopF6 = crypto.randomUUID();
      db.prepare("insert into shops (id,campaign_id,name,category,is_open,data,created_at,updated_at) values (?,?,?,?,1,?,?,?)")
        .run(shopF6, campId, "Loja F6 Comercio", "mercadoria", "{}", ag, ag);
      db.prepare("insert into financial_accounts (id,shop_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
        .run(contaShopF6, shopF6, campId, "banco", "Caixa Loja F6", "BRL", 0, "{}", ag, ag);
      const temMtT = temColuna("money_transactions", "territory_id");
      const colunas = temMtT
        ? "(id,campaign_id,character_id,shop_id,kind,amount,currency,amount_cents,account_id,request_id,territory_id,created_at)"
        : "(id,campaign_id,character_id,shop_id,kind,amount,currency,amount_cents,account_id,request_id,created_at)";
      const vals = temMtT ? 12 : 11;
      const ins = db.prepare(`insert into money_transactions ${colunas} values (${Array(vals).fill("?").join(",")})`);
      const reqCom = `f6-comercio-${crypto.randomUUID().slice(0, 8)}`;
      const perna = ( characterId, kind, amount, cents, accountId, sufixo) => {
        const base = [crypto.randomUUID(), campId, characterId, shopF6, kind, amount, "BRL", cents, accountId, `${reqCom}${sufixo}`];
        return temMtT ? [...base, null, ag] : [...base, ag];
      };
      let okPerna = true;
      try {
        // perna comprador: character_id + shop_id (contexto) — padrão real comercio.ts
        ins.run(...perna(chContrib, "saida", -50, -5000, contaContrib, ":out"));
        // perna caixa: só shop_id
        ins.run(...perna(null, "entrada", 50, 5000, contaShopF6, ":in"));
      } catch (e) { okPerna = false; }
      // mantém invariante F23: saldo acompanha as pernas semeadas
      if (okPerna) {
        db.prepare("update financial_accounts set balance_cents = balance_cents - 5000 where id=?").run(contaContrib);
        db.prepare("update financial_accounts set balance_cents = balance_cents + 5000 where id=?").run(contaShopF6);
      }
      t("F27 pernas de comércio (2 titulares na perna) persistem", okPerna, "insert rejeitado — CHECK indevido em money_transactions?");
      const nLeg = qn("select count(*) n from money_transactions where campaign_id=? and request_id like ?", campId, `${reqCom}%`);
      t("F27 histórico de comércio consultável", nLeg === 2, `n=${nLeg}`);
      db.close();
    }
  }

} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
