#!/usr/bin/env node
// Vetores do Mundo Vivo (Dono 7269631131, contrato TG 7269851733, #411):
// fonte única `mundoVivoAtivo` = campanha 'andamento' ∧ mesa 'ativa'.
// Cobre: matriz de congelamento no commit de lote NPC (gate de
// entrada + congelamento no meio do commit sem catch-up) e o sweep
// de patrocínios (mundo vivo liquida; mundo congelado não avança).
// Servidor+SQLite 100% descartáveis.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, encerrarServidor, limparDir, req,
} from "./teste-base.mjs";

const DIR = dirTeste("mundo-vivo");
const BANCO = join(DIR, "mestre-rpg.db");
const ARQ = join(DIR, "arquivos");
const BKS = join(DIR, "backups");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;
let pass = 0, fail = 0;
const t = (n, c, x = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, x); } };
const sec = (n) => console.log("\n== " + n + " ==");
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: ARQ, backups: BKS });
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, { jogadores: { j1: "mv_j1", j2: "mv_j2" } });
  const CID = c.campId, M = c.cookieMestre;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${CID}${p}`, o);
  const statusCamp = async (s) => (await req(BASE, "PATCH", `/campaigns/${CID}`, { cookie: M, body: { status: s } })).status;
  const criarLote = async (quantidade, requestId, extra = {}) =>
    (await R("POST", "/npc/lotes", { cookie: M, body: { quantidade, perfil: "cidadao", requestId, ...extra } }));
  const commit = (loteId, body = {}) => R("POST", `/npc/lotes/${loteId}/commit`, { cookie: M, body });

  // ================= A. Matriz campanha × mesa no commit de lote =================
  sec("A. lote NPC — matriz de congelamento");
  let lote1 = (await criarLote(10, "mv-l1", { blocoTamanho: 10 })).json?.lote?.id;
  t("fixture: lote criado em preparacao", !!lote1);

  let r = await commit(lote1);
  t("preparacao sem mesa → 409 mundo_inativo", r.status === 409 && r.json?.erro === "mundo_inativo", `${r.status} ${JSON.stringify(r.json)}`);

  await statusCamp("andamento");
  r = await commit(lote1);
  t("andamento SEM sessão de mesa → 409", r.status === 409 && r.json?.erro === "mundo_inativo", `${r.status} ${JSON.stringify(r.json)}`);

  const sess = (await R("POST", "/sessoes", { cookie: M, body: { nome: "Mesa MV" } })).json?.sessao;
  t("fixture: sessão de mesa ativa", !!sess?.id);
  r = await commit(lote1);
  t("andamento + mesa ativa → commit conclui", r.status === 200 && r.json?.concluido === true, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  // Congelamento NO MEIO do commit: lote de 20 em blocos de 10,
  // limiteBlocos=1 → 'pausado' com cursor; mundo congela; retoma
  // do cursor — sem refazer nem pular (sem catch-up).
  let lote2 = (await criarLote(20, "mv-l2", { blocoTamanho: 10, seed: "mv-seed" })).json?.lote?.id;
  r = await commit(lote2, { limiteBlocos: 1 });
  t("1º commit parcial → pausado, 10 processados", r.status === 200 && r.json?.pausado === true && r.json?.lote?.processados === 10, JSON.stringify(r.json).slice(0, 200));

  await statusCamp("pausada");
  r = await commit(lote2);
  t("campanha pausada no meio → 409, cursor preservado", r.status === 409 && r.json?.erro === "mundo_inativo", `${r.status}`);
  {
    const w = abrirDb(BANCO);
    const l = w.prepare("select status, processados, cursor_bloco from npc_lotes where id=?").get(lote2);
    w.close();
    t("lote segue 'pausado' com cursor intacto", l?.status === "pausado" && l?.processados === 10, JSON.stringify(l));
  }

  await statusCamp("andamento");
  r = await commit(lote2);
  t("retomada → conclui do cursor (20 total, sem catch-up)", r.status === 200 && r.json?.concluido === true && r.json?.lote?.processados === 20, JSON.stringify(r.json).slice(0, 200));
  {
    const w = abrirDb(BANCO);
    const chars = w.prepare("select count(*) n from characters where campaign_id=? and is_npc=1 and data like ?").get(CID, `%${lote2}%`);
    const itens = w.prepare("select status_item, count(*) n from npc_lote_itens where lote_id=? group by status_item").all(lote2);
    w.close();
    t("20 NPCs materializados, zero pendente/erro", chars?.n === 20 && itens.every((i) => i.status_item === "materializado"), JSON.stringify({ chars: chars?.n, itens }));
  }

  // Mesa pausada/encerrada também congela
  let lote3 = (await criarLote(10, "mv-l3", { blocoTamanho: 10 })).json?.lote?.id;
  await R("PATCH", `/sessoes/${sess.id}`, { cookie: M, body: { status: "pausada" } });
  r = await commit(lote3);
  t("mesa pausada → 409", r.status === 409 && r.json?.erro === "mundo_inativo", `${r.status}`);
  await R("PATCH", `/sessoes/${sess.id}`, { cookie: M, body: { status: "ativa" } });
  r = await commit(lote3);
  t("mesa retomada → commit ok", r.status === 200 && r.json?.concluido === true, `${r.status}`);

  let lote4 = (await criarLote(10, "mv-l4", { blocoTamanho: 10 })).json?.lote?.id;
  await R("PATCH", `/sessoes/${sess.id}`, { cookie: M, body: { status: "encerrada" } });
  r = await commit(lote4);
  t("mesa encerrada → 409", r.status === 409 && r.json?.erro === "mundo_inativo", `${r.status}`);

  // Estados terminais da campanha
  await statusCamp("concluida");
  r = await commit(lote4);
  t("campanha concluida → 409 (terminal)", r.status === 409, `${r.status}`);
  await statusCamp("arquivada");
  r = await commit(lote4);
  t("campanha arquivada → 409 (terminal)", r.status === 409, `${r.status}`);

  // ================= B. Sweep de patrocínios =================
  sec("B. patrocínio — sweep respeita mundo vivo");
  // Reativa mundo na campanha A (a sessão anterior foi encerrada na
  // matriz); campanha B fica congelada por não ter mesa ativa.
  await statusCamp("andamento");
  await R("POST", "/sessoes", { cookie: M, body: { nome: "Mesa MV 2" } });

  const semearAcordo = (campId, prefixo, condicao = { tipo: "imediato" }) => {
    const w = abrirDb(BANCO);
    try {
      const agora = Date.now();
      const id = crypto.randomUUID();
      // membership + 2 personagens + 2 contas financeiras
      // (reutiliza a membership existente do j1 quando houver)
      let mid = w.prepare("select id from memberships where campaign_id=? and user_id=?").get(campId, c.jogadores.j1.id)?.id;
      if (!mid) {
        mid = crypto.randomUUID();
        w.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'jogador','ativo',?,?,?)")
          .run(mid, campId, c.jogadores.j1.id, agora, agora, agora);
      }
      const chars = [];
      for (const nome of ["Pagador MV", "Benef MV"]) {
        const ch = crypto.randomUUID();
        w.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
          .run(ch, campId, mid, null, nome, "{}", "{}", "aprovada", 0, agora, agora);
        chars.push(ch);
      }
      const accs = chars.map((ch) => {
        const a = crypto.randomUUID();
        w.prepare(`insert into financial_accounts (id,character_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at)
          values (?,?,?,?,?,?,?,?,?,?)`)
          .run(a, ch, campId, "banco", `Conta ${prefixo}`, "BRL", ch === chars[0] ? 50000 : 0, "{}", agora, agora);
        return a;
      });
      const acordo = crypto.randomUUID();
      w.prepare(`insert into internet_patrocinios
        (id,campaign_id,proponente_character_id,pagador_character_id,beneficiario_character_id,
         pagador_account_id,beneficiario_account_id,amount_cents,currency,condicao_tipo,condicao_json,
         estado,proposto_em,aceito_em,liquidacao_request_id,created_at,updated_at)
        values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(acordo, campId, chars[0], chars[0], chars[1], accs[0], accs[1], 1000, "BRL",
          condicao.tipo, JSON.stringify(condicao), "aceito", agora, agora, `patrocinios:${acordo}`, agora, agora);
      return { acordo, pagadorAcc: accs[0], beneficiarioAcc: accs[1] };
    } finally { w.close(); }
  };

  // Campanha A: mundo vivo (andamento + sessão ativa) — um acordo
  // 'imediato' elegível + um 'data_alvo' JÁ VENCIDO que deve PERMANECER
  // suspenso (Dono 7270363828: sem relógio lógico, nada liquida data_alvo).
  const aA = semearAcordo(CID, "A");
  const aData = semearAcordo(CID, "DA", { tipo: "data_alvo", em: new Date(Date.now() - 60_000).toISOString() });
  // B precisa ser outra campanha para isolar o predicado — cria via API
  // (preparacao + sem sessão = mundo congelado)
  const campB = await req(BASE, "POST", "/campaigns", { cookie: M, body: { name: "Campanha MV Congelada" } });
  const CIDB = campB.json?.campanha?.id;
  const aB = CIDB ? semearAcordo(CIDB, "B") : null;

  t("fixture: acordos semeados (vivo × congelado)", !!(aA && aB));

  // O sweep roda a cada 60s no processo do servidor — poll até 100s.
  const estadoDe = (acordoId, cid) => {
    const w = abrirDb(BANCO);
    const r = w.prepare("select estado from internet_patrocinios where id=? and campaign_id=?").get(acordoId, cid);
    w.close();
    return r?.estado;
  };
  const saldoDe = (accId) => {
    const w = abrirDb(BANCO);
    const r = w.prepare("select balance_cents b from financial_accounts where id=?").get(accId);
    w.close();
    return r?.b;
  };

  let okA = false, okB = false;
  for (let i = 0; i < 22 && !(okA && okB); i++) {
    await dormir(5000);
    okA = estadoDe(aA.acordo, CID) === "liquidado";
    okB = estadoDe(aB.acordo, CIDB) === "liquidado";
    if (i % 4 === 3) console.log(`  …aguardando sweep (${(i + 1) * 5}s) A=${estadoDe(aA.acordo, CID)} B=${estadoDe(aB.acordo, CIDB)}`);
  }
  t("sweep liquida acordo em mundo VIVO", okA, `estado=${estadoDe(aA.acordo, CID)}`);
  t("sweep NÃO liquida acordo em mundo CONGELADO", !okB, `estado=${estadoDe(aB.acordo, CIDB)}`);
  t("congelado: saldo intacto (sem débito parcial)", saldoDe(aB.pagadorAcc) === 50000 && saldoDe(aB.beneficiarioAcc) === 0,
    JSON.stringify({ pag: saldoDe(aB.pagadorAcc), ben: saldoDe(aB.beneficiarioAcc) }));
  t("vivo: pernas liquidadas (50000→49000 / 0→1000)", saldoDe(aA.pagadorAcc) === 49000 && saldoDe(aA.beneficiarioAcc) === 1000,
    JSON.stringify({ pag: saldoDe(aA.pagadorAcc), ben: saldoDe(aA.beneficiarioAcc) }));
  t("data_alvo vencido em mundo VIVO segue 'aceito' (suspenso até relógio lógico)",
    estadoDe(aData.acordo, CID) === "aceito", `estado=${estadoDe(aData.acordo, CID)}`);
  t("data_alvo: saldo intacto", saldoDe(aData.pagadorAcc) === 50000 && saldoDe(aData.beneficiarioAcc) === 0);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
process.exit(fail ? 1 : 0);
