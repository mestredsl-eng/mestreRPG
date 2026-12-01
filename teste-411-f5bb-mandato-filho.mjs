// TDD FILHO — F5b-B mandato temporal no relógio de mundo (#411).
// Contrato: adendo TG δ1 `7299132230` + adendo relógio `7298478019`,
// ordem Dono `7299550448` Frente A. Vetores §6 obrigatórios:
//   1. mandato vencido → funcionário inelegível → fallback NPC / pedido não anda
//   2. mandato vencido → npcDesignadoNaTx null → sem auto-processamento
//   3. funcionárioDaProcedimentoNaTx nega triagem E decidir na tx
//      (vencimento entre pre-check e commit — relógio avança)
//   4. freeze: relógio parado → mandato não expira; avanço → expira após marco
//   5. campanha sem linha de relógio → mundo=0 → mandatos não expiram
//   6. demais pontos de poder (escopo civil/orgaos/procedimentos) negam
//   7. NULL/NULL → comportamento idêntico ao atual (não-regressão)
// Migration 0069 (colunas mandato_*_mundo_ms) ainda não existe → baseline falha.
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

const DIR = dirTeste("411-f5bb-mandato-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;

try {
  await prepararBanco(BANCO);
  const proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores, adminId } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  // relógio de mundo ativo
  await ativarMundoVivo(BASE, cookieMestre, campId);
  const mundoAgora = async () => (await R("GET", "/relogio", { cookie: cookieMestre })).json?.mundoAgora ?? 0;
  const avancar = async (dias) => R("POST", "/relogio/avancar", {
    cookie: cookieMestre, body: { tipo: "periodo", periodo: { dias }, comandoId: crypto.randomUUID() },
  });
  // colunas mandato (0069) — ausentes no baseline → helpers retornam false
  const temColMandato = (() => { try { const db = abrirDb(BANCO); const n = db.prepare("select count(*) n from pragma_table_info('org_members') where name='mandato_fim_mundo_ms'").get().n; db.close(); return n > 0; } catch { return false; } })();
  const definirMandato = (memberId, inicioMs, fimMs) => {
    try {
      const db = abrirDb(BANCO);
      db.prepare("update org_members set mandato_inicio_mundo_ms=?, mandato_fim_mundo_ms=? where id=?").run(inicioMs, fimMs, memberId);
      db.close(); return true;
    } catch { return false; }
  };
  const mandatoOk = (memberId, inicioMs, fimMs) => temColMandato && definirMandato(memberId, inicioMs, fimMs);

  let r;
  // ---------- seeds ----------
  const orgao = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Prefeitura F5bB", tipo: "prefeitura", sigla: "PFB" } })).json?.orgao?.id;
  const charFunc = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Func Mandato" } })).json?.personagem?.id;
  const charReq = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Requerente F5bB" } })).json?.personagem?.id;
  const charNpc = (await R("POST", "/characters", { cookie: cookieMestre, body: { name: "NPC Mandato", isNpc: true } })).json?.personagem?.id;
  const memFunc = (await R("POST", `/orgaos/${orgao}/membros`, { cookie: cookieMestre, body: { characterId: charFunc, membershipId: j1.membershipId, cargo: "atendente" } })).json?.membro?.id;
  t("seeds órgão+membro+requerente+NPC", !!(orgao && memFunc && charReq && charNpc), `org=${orgao} mem=${memFunc}`);

  const procId = (await R("POST", "/procedures", { cookie: cookieMestre, body: {
    organId: orgao, nome: "Proc Mandato F5bB", tipo: "certidao",
    requisitos: [{ campo: "nomeCivil", rotulo: "Nome" }], taxaCents: 0, prazoDias: 5, status: "ativo",
    data: { cargosAceitos: ["atendente", "chefe"] },
  } })).json?.procedimento?.id;
  const abrirPedido = async () => {
    r = await R("POST", `/procedures/${procId}/pedidos`, { cookie: j2.cookie, body: { characterId: charReq, dados: { nomeCivil: "Req F5bB" } } });
    return r.json?.pedido?.id ?? r.json?.request?.id ?? r.json?.id;
  };
  const triagem = (pid, cookie = j1.cookie) => R("POST", `/pedidos/${pid}/triagem`, { cookie, body: { acao: "aceitar" } });
  const statusPedido = async (pid) => { r = await R("GET", `/pedidos/${pid}`, { cookie: j2.cookie }); return r.json?.pedido?.status ?? r.json?.status; };
  const novaPessoa = async (nome, npc = false) => {
    const ch = (await R("POST", "/characters", { cookie: npc ? cookieMestre : j1.cookie, body: { name: nome, isNpc: npc } })).json?.personagem?.id;
    return ch;
  };

  sec("V7 (não-regressão) — membro sem mandato NULL comporta-se igual");
  {
    const p = await abrirPedido();
    r = await triagem(p);
    t("V7 NULL/NULL: funcionário sem mandato tria → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
    r = await R("POST", `/pedidos/${p}/decidir`, { cookie: j1.cookie, body: { decisao: "deferido", resultado: { ok: true } } });
    t("V7 NULL/NULL: decide → 2xx", r.status >= 200 && r.status < 300, String(r.status));
  }

  sec("V1 — mandato vencido: funcionário inelegível, fallback NPC processa");
  {
    // órgão com SÓ o funcionário de mandato vencido + NPC designado
    const orgaoFB = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao FB F5bB", tipo: "outro", sigla: "OFB" } })).json?.orgao?.id;
    const chF = await novaPessoa("Func Vencido F5bB");
    const memF = (await R("POST", `/orgaos/${orgaoFB}/membros`, { cookie: cookieMestre, body: { characterId: chF, membershipId: j1.membershipId, cargo: "atendente" } })).json?.membro?.id;
    const chN = await novaPessoa("NPC FB F5bB", true);
    // cargo distinto: índice parcial 1-ativo-por-cargo — "atendente" já
    // ocupado por memF; npcDesignadoNaTx não filtra por cargo (PAI #464)
    await R("POST", `/orgaos/${orgaoFB}/membros`, { cookie: cookieMestre, body: { characterId: chN, cargo: "npc" } });
    // procedimento nesse órgão
    const procFB = (await R("POST", "/procedures", { cookie: cookieMestre, body: {
      organId: orgaoFB, nome: "Proc FB F5bB", tipo: "certidao",
      requisitos: [{ campo: "nomeCivil", rotulo: "Nome" }], taxaCents: 0, prazoDias: 5, status: "ativo",
      data: { cargosAceitos: ["atendente"] },
    } })).json?.procedimento?.id;
    // mandato vencido: fim < mundoAgora
    const m0 = await mundoAgora();
    const vencido = mandatoOk(memF, 0, Math.max(1, m0 - 1));
    t("V1 setup: mandato vencido gravado (0069)", vencido || !temColMandato ? vencido : false, `col=${temColMandato}`);
    if (procFB) {
      r = await R("POST", `/procedures/${procFB}/pedidos`, { cookie: j2.cookie, body: { characterId: charReq, dados: { nomeCivil: "Req FB" } } });
      const pFB = r.json?.pedido?.id ?? r.json?.request?.id ?? r.json?.id;
      // funcionário vencido tenta triar → negado
      r = await triagem(pFB);
      t("V1 mandato vencido → triagem negada (403/404)", [403, 404].includes(r.status), String(r.status));
      // fallback NPC deve processar (status avança sem humano)
      await new Promise((s) => setTimeout(s, 600));
      const st = await statusPedido(pFB);
      t("V1 fallback NPC processa pedido sem elegível", /deferido|indeferido|analise|em_andamento/.test(String(st)) && !/recebido|protocolo/.test(String(st)), String(st));
    } else t("V1 procedimento FB criado", false, "procFB null");
  }

  sec("V2 — mandato vencido no NPC designado → pedido não anda");
  {
    const orgaoS = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao SóNPC F5bB", tipo: "outro", sigla: "OSN" } })).json?.orgao?.id;
    const chN2 = await novaPessoa("NPC Vencido F5bB", true);
    const memN2 = (await R("POST", `/orgaos/${orgaoS}/membros`, { cookie: cookieMestre, body: { characterId: chN2, cargo: "atendente" } })).json?.membro?.id;
    const procS = (await R("POST", "/procedures", { cookie: cookieMestre, body: {
      organId: orgaoS, nome: "Proc SN F5bB", tipo: "certidao",
      requisitos: [{ campo: "nomeCivil", rotulo: "Nome" }], taxaCents: 0, prazoDias: 5, status: "ativo",
      data: { cargosAceitos: ["atendente"] },
    } })).json?.procedimento?.id;
    const m0 = await mundoAgora();
    const okN2 = mandatoOk(memN2, 0, Math.max(1, m0 - 1));
    t("V2 setup: mandato do NPC vencido (0069)", okN2 || !temColMandato ? okN2 : false, `col=${temColMandato}`);
    if (procS) {
      r = await R("POST", `/procedures/${procS}/pedidos`, { cookie: j2.cookie, body: { characterId: charReq, dados: { nomeCivil: "Req SN" } } });
      const pS = r.json?.pedido?.id ?? r.json?.request?.id ?? r.json?.id;
      await new Promise((s) => setTimeout(s, 700));
      const st = await statusPedido(pS);
      // sem designado elegível → pedido NÃO avança sozinho
      t("V2 NPC vencido → pedido parado (fail-closed)", /recebido|protocolo|pendente/.test(String(st)), String(st));
    } else t("V2 procedimento SN criado", false, "procS null");
  }

  sec("V3 — vencimento entre pre-check e commit: triagem E decidir negados na tx");
  {
    // mandato vigente agora; avança relógio ALÉM do fim antes de agir
    const orgaoT = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao TOCTOU F5bB", tipo: "outro", sigla: "OTO" } })).json?.orgao?.id;
    const chT = await novaPessoa("Func TOCTOU F5bB");
    const memT = (await R("POST", `/orgaos/${orgaoT}/membros`, { cookie: cookieMestre, body: { characterId: chT, membershipId: j1.membershipId, cargo: "atendente" } })).json?.membro?.id;
    const procT = (await R("POST", "/procedures", { cookie: cookieMestre, body: {
      organId: orgaoT, nome: "Proc TOCTOU F5bB", tipo: "certidao",
      requisitos: [{ campo: "nomeCivil", rotulo: "Nome" }], taxaCents: 0, prazoDias: 5, status: "ativo",
      data: { cargosAceitos: ["atendente"] },
    } })).json?.procedimento?.id;
    const m0 = await mundoAgora();
    // mandato expira daqui a 1 dia de mundo; relógio avança 2 dias → vencido
    const okT = mandatoOk(memT, m0, m0 + DIA);
    t("V3 setup: mandato curto gravado (0069)", okT || !temColMandato ? okT : false, `col=${temColMandato}`);
    if (procT) {
      r = await R("POST", `/procedures/${procT}/pedidos`, { cookie: j2.cookie, body: { characterId: charReq, dados: { nomeCivil: "Req TOCTOU" } } });
      const pT = r.json?.pedido?.id ?? r.json?.request?.id ?? r.json?.id;
      await avancar(2); // mundo passa do mandato
      r = await triagem(pT);
      t("V3 triagem pós-vencimento → 403/404", [403, 404].includes(r.status), String(r.status));
      // novo pedido + triagem OK antes? funcionário já vencido — decidir tb nega
      r = await R("POST", `/pedidos/${pT}/decidir`, { cookie: j1.cookie, body: { decisao: "deferido" } });
      t("V3 decidir pós-vencimento → 403/404", [403, 404].includes(r.status), String(r.status));
    } else t("V3 procedimento TOCTOU criado", false, "procT null");
  }

  sec("V4 — freeze: relógio parado não expira mandato; retomada expira");
  {
    const orgaoF = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao Freeze F5bB", tipo: "outro", sigla: "OFR" } })).json?.orgao?.id;
    const chF2 = await novaPessoa("Func Freeze F5bB");
    const memF2 = (await R("POST", `/orgaos/${orgaoF}/membros`, { cookie: cookieMestre, body: { characterId: chF2, membershipId: j1.membershipId, cargo: "atendente" } })).json?.membro?.id;
    const procF = (await R("POST", "/procedures", { cookie: cookieMestre, body: {
      organId: orgaoF, nome: "Proc Freeze F5bB", tipo: "certidao",
      requisitos: [{ campo: "nomeCivil", rotulo: "Nome" }], taxaCents: 0, prazoDias: 5, status: "ativo",
      data: { cargosAceitos: ["atendente"] },
    } })).json?.procedimento?.id;
    const m0 = await mundoAgora();
    // mandato de 1 dia de mundo; congela → não expira mesmo com wall-clock
    const okF = mandatoOk(memF2, m0, m0 + DIA);
    t("V4 setup: mandato 1 dia gravado (0069)", okF || !temColMandato ? okF : false, `col=${temColMandato}`);
    if (procF) {
      // congela mundo: campanha pausada → relógio para
      const pPausa = await req(BASE, "PATCH", `/campaigns/${campId}`, { cookie: cookieMestre, body: { status: "pausada" } });
      t("V4 setup: pausa da campanha → 2xx", pPausa.status >= 200 && pPausa.status < 300, `${pPausa.status} ${JSON.stringify(pPausa.json).slice(0, 120)}`);
      const mCong = await mundoAgora();
      // avanço manual com mundo inativo → 409
      const advPausado = await avancar(2);
      const mDepois = await mundoAgora();
      t("V4 avanço com mundo pausado → 409", advPausado.status === 409, String(advPausado.status));
      t("V4 mundoAgora inalterado no freeze", mDepois === mCong, `${mCong}→${mDepois}`);
      // retoma e avança além do mandato
      const pRetoma = await req(BASE, "PATCH", `/campaigns/${campId}`, { cookie: cookieMestre, body: { status: "andamento" } });
      t("V4 setup: retomada da campanha → 2xx", pRetoma.status >= 200 && pRetoma.status < 300, `${pRetoma.status}`);
      await avancar(2);
      r = await R("POST", `/procedures/${procF}/pedidos`, { cookie: j2.cookie, body: { characterId: charReq, dados: { nomeCivil: "Req Freeze" } } });
      const pF = r.json?.pedido?.id ?? r.json?.request?.id ?? r.json?.id;
      r = await triagem(pF);
      t("V4 pós-retomada+avanço → mandato vencido nega triagem", [403, 404].includes(r.status), String(r.status));
    } else t("V4 procedimento Freeze criado", false, "procF null");
  }

  sec("V5 — campanha sem linha de relógio: mundo=0 → mandato não expira");
  {
    // campanha B fresca, SEM ativar mundo vivo / sem linha de relógio
    const campB = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp F5bB SemRelogio" } });
    const campBId = campB.json?.campanha?.id;
    if (campBId) {
      // memberships de j1/j2 na campanha B (criarCenario só seeda a A) —
      // sem isso requirePapel nega tudo e org_members aponta p/ membership
      // de outra campanha (PAI #464, padrão teste-base.mjs:235)
      const membB1 = crypto.randomUUID(), membB2 = crypto.randomUUID();
      { const db = abrirDb(BANCO); const ag = Date.now();
        for (const [mid, uid] of [[membB1, j1.id], [membB2, j2.id]]) {
          db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'jogador','ativo',?,?,?)")
            .run(mid, campBId, uid, ag, ag, ag);
        }
        db.close(); }
      // ficha publicada na campanha B — POST /characters exige template
      // (campB fresca não herda a da campanha A)
      const tplB = crypto.randomUUID(), verB = crypto.randomUUID();
      { const db = abrirDb(BANCO); const ag = Date.now();
        const estruturaB = JSON.stringify({ versao: 1, secoes: [{ id: "s1", titulo: "Atributos", ordem: 0, campos: [{ id: "for", label: "FOR", tipo: "inteiro", semantico: "atributo" }] }], pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} } });
        db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
          .run(tplB, campBId, "Ficha B", null, adminId ?? null, ag, ag);
        db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
          .run(verB, tplB, estruturaB, ag, ag);
        db.prepare("update sheet_templates set current_version_id=? where id=?").run(verB, tplB);
        db.close(); }
      const RB = (m, p, o = {}) => req(BASE, m, `/campaigns/${campBId}${p}`, o);
      const orgB = (await RB("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao SemRelogio", tipo: "outro", sigla: "OSR" } })).json?.orgao?.id;
      const chB = (await RB("POST", "/characters", { cookie: j1.cookie, body: { name: "Func SemRelogio" } })).json?.personagem?.id;
      const memB = (await RB("POST", `/orgaos/${orgB}/membros`, { cookie: cookieMestre, body: { characterId: chB, membershipId: membB1, cargo: "atendente" } })).json?.membro?.id;
      const procB = (await RB("POST", "/procedures", { cookie: cookieMestre, body: {
        organId: orgB, nome: "Proc SR F5bB", tipo: "certidao",
        requisitos: [{ campo: "nomeCivil", rotulo: "Nome" }], taxaCents: 0, prazoDias: 5, status: "ativo",
        data: { cargosAceitos: ["atendente"] },
      } })).json?.procedimento?.id;
      // sem relógio: até mandato com fim=1ms deve seguir vigente (mundo=0)
      let setou = false;
      try {
        const db = abrirDb(BANCO);
        db.prepare("update org_members set mandato_inicio_mundo_ms=0, mandato_fim_mundo_ms=1 where id=?").run(memB);
        db.close(); setou = temColMandato;
      } catch { setou = false; }
      t("V5 setup: mandato fim=1ms em campanha sem relógio (0069)", setou, `col=${temColMandato}`);
      if (procB && setou) {
        const rChB = await RB("POST", "/characters", { cookie: j2.cookie, body: { name: "Req SR" } });
        const chReqB = rChB.json?.personagem?.id;
        if (!chReqB) console.log("  [debug V5] char j2:", rChB.status, JSON.stringify(rChB.json).slice(0, 250));
        r = await RB("POST", `/procedures/${procB}/pedidos`, { cookie: j2.cookie, body: { characterId: chReqB, dados: { nomeCivil: "Req SR" } } });
        if (r.status >= 400) console.log("  [debug V5] pedido:", r.status, JSON.stringify(r.json).slice(0, 200), "chReqB=", chReqB);
        const pB = r.json?.pedido?.id ?? r.json?.request?.id ?? r.json?.id;
        r = await RB("POST", `/pedidos/${pB}/triagem`, { cookie: j1.cookie, body: { acao: "aceitar" } });
        t("V5 mundo=0 → mandato fim=1ms segue vigente (triagem 2xx)", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
      } else t("V5 procedure B criada", !!procB, `proc=${procB}`);
    } else t("V5 campanha B criada", false, "campBId null");
  }

  sec("V6 — demais pontos de poder negam mandato vencido");
  {
    // órgão com membro vencido: escopo=orgao de pedidos e escopo organId civil
    const orgaoP = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao Poder F5bB", tipo: "outro", sigla: "OPD" } })).json?.orgao?.id;
    const chP = await novaPessoa("Func Poder F5bB");
    const memP = (await R("POST", `/orgaos/${orgaoP}/membros`, { cookie: cookieMestre, body: { characterId: chP, membershipId: j1.membershipId, cargo: "atendente" } })).json?.membro?.id;
    const m0 = await mundoAgora();
    const okP = mandatoOk(memP, 0, Math.max(1, m0 - 1));
    t("V6 setup: mandato vencido (0069)", okP || !temColMandato ? okP : false, `col=${temColMandato}`);
    if (orgaoP && okP) {
      // escopo=orgao lista fila do órgão — vencido não deve ver
      r = await R("GET", `/pedidos?escopo=orgao&organId=${orgaoP}`, { cookie: j1.cookie });
      t("V6 escopo=orgao com mandato vencido → 403/404", [403, 404].includes(r.status), String(r.status));
      // escopo organId em /civil/eventos — vencido não deve ler
      r = await R("GET", `/civil/eventos?organId=${orgaoP}`, { cookie: j1.cookie });
      t("V6 civil/eventos organId com mandato vencido → 403/404", [403, 404].includes(r.status), String(r.status));
    }
  }

  await encerrarServidor(proc);
} finally {
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
