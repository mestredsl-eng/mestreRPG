// Smoke #286 (regra Dono 7394306776):
//  A) MORADIA — vínculo geral characters.residence_property_id,
//     independente de titularidade/locação; status 'ocupado' agora
//     alcançável; mudança de moradia desocupa o anterior; N moradores
//     por imóvel; coexistência com locação; NPC morador; idempotência;
//     eventos civis imovel.morar/imovel.morador_sair.
//  B) DÍVIDAS — filtros de consulta (character_id/company_id/status),
//     resumo por mutuário, patrimônio de NPC restrito ao Mestre.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-moradia-dividas");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "dono_a", j2: "vizinho", j3: "npc_mestre" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const q1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const agora = Date.now();

  const charA = cenario.novoPersonagem(j1.membershipId, "Morador A");
  const charB = cenario.novoPersonagem(j2.membershipId, "Morador B");
  const charC = cenario.novoPersonagem(j1.membershipId, "Morador C");
  // NPC controlado pelo mestre (membership do mestre, is_npc=1).
  const charNpc = crypto.randomUUID();
  exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)`,
    charNpc, campId, cenario.membMestre, null, "NPC Morador", "{}", "{}", "aprovada", 1, agora, agora);

  sec("A1 — moradia: vínculo, status ocupado, GET moradia");
  let r = await R("POST", "/properties", { cookie: mestre, body: {
    tipo: "casa", descricao: "Casa A", characterId: charA, requestId: "prop-m1" } });
  const prop1 = r.json?.propriedade?.id;
  t("A1-1 imóvel criado", r.status === 201 && !!prop1, `${r.status}`);
  r = await R("POST", `/properties/${prop1}/morar`, { cookie: mestre, body: { characterId: charA, requestId: "mor-1" } });
  t("A1-2 morar → 200 status ocupado", r.status === 200 && r.json?.propriedade?.status === "ocupado", `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  t("A1-3 coluna residence_property_id", q1("select residence_property_id rp from characters where id=?", charA)?.rp === prop1);
  t("A1-4 evento imovel.morar", !!q1("select id from civil_registry_events where acao='imovel.morar' and entidade_id=? and character_id=?", prop1, charA));
  r = await R("GET", `/properties/moradia/${charA}`, { cookie: j2.cookie });
  t("A1-5 GET moradia do charA por terceiro", r.status === 200 && r.json?.moradia?.id === prop1, `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  r = await R("GET", "/properties", { cookie: j2.cookie });
  const pubProp = r.json?.propriedades?.find((p) => p.id === prop1);
  t("A1-6 GET lista expõe moradores", Array.isArray(pubProp?.moradores) && pubProp.moradores.some((m) => m.id === charA && m.name === "Morador A"), JSON.stringify(pubProp?.moradores).slice(0,120));
  // replay idempotente
  const evsAntes = q1("select count(*) n from civil_registry_events where acao='imovel.morar' and entidade_id=?", prop1)?.n ?? 0;
  r = await R("POST", `/properties/${prop1}/morar`, { cookie: mestre, body: { characterId: charA, requestId: "mor-1" } });
  t("A1-7 replay requestId → sem novo evento", r.status === 200 && (q1("select count(*) n from civil_registry_events where acao='imovel.morar' and entidade_id=?", prop1)?.n ?? 0) === evsAntes, `${r.status}`);
  t("A1-8 requestId divergente → 409", (await R("POST", `/properties/${prop1}/morar`, { cookie: mestre, body: { characterId: charB, requestId: "mor-1" } })).status === 409);

  sec("A2 — authz e bordas");
  t("A2-1 não-titular não-mestre → 403", (await R("POST", `/properties/${prop1}/morar`, { cookie: j2.cookie, body: { characterId: charB } })).status === 403);
  r = await R("POST", "/properties", { cookie: mestre, body: { tipo: "casa", characterId: charC, requestId: "prop-m2" } });
  const prop2 = r.json?.propriedade?.id;
  // charA (de j1) não é titular de prop2 (titular charC também j1) — j1 É titular via charC? charC é de j1 → j1 pode morar charA? Não: acessoImovel checa TITULAR do imóvel, não o morador. j1 é dono de charC (titular) → acesso ok.
  r = await R("POST", `/properties/${prop2}/morar`, { cookie: j1.cookie, body: { characterId: charA } });
  t("A2-2 titular do imóvel muda morador de outro dono → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);
  t("A2-3 prop1 voltou a disponivel", q1("select status s from properties where id=?", prop1)?.s === "disponivel");
  t("A2-4 charA agora em prop2", q1("select residence_property_id rp from characters where id=?", charA)?.rp === prop2);
  t("A2-5 personagem inexistente → 404", (await R("POST", `/properties/${prop2}/morar`, { cookie: mestre, body: { characterId: "char-fake" } })).status === 404);
  exec(`update characters set status='arquivado' where id=?`, charC);
  t("A2-6 arquivado → 422", (await R("POST", `/properties/${prop2}/morar`, { cookie: mestre, body: { characterId: charC } })).status === 422);
  exec(`update characters set status='aprovada' where id=?`, charC);

  sec("A3 — N moradores + sair + locação");
  r = await R("POST", `/properties/${prop2}/morar`, { cookie: mestre, body: { characterId: charB } });
  t("A3-1 segundo morador → 200", r.status === 200, `${r.status}`);
  r = await R("POST", `/properties/${prop2}/morar`, { cookie: mestre, body: { characterId: charNpc } });
  t("A3-2 NPC morador (mestre) → 200", r.status === 200 && r.json?.propriedade?.status === "ocupado", `${r.status}`);
  t("A3-3 3 moradores listados", (await R("GET", "/properties", { cookie: mestre })).json?.propriedades?.find((p) => p.id === prop2)?.moradores?.length === 3);
  // morador_sair de quem não mora
  t("A3-4 sair de não-morador → 409", (await R("POST", `/properties/${prop1}/morador_sair`, { cookie: mestre, body: { characterId: charB } })).status === 409);
  r = await R("POST", `/properties/${prop2}/morador_sair`, { cookie: mestre, body: { characterId: charA, requestId: "sai-1" } });
  t("A3-5 morador sai → 200 status segue ocupado", r.status === 200 && r.json?.propriedade?.status === "ocupado", `${r.status} ${JSON.stringify(r.json).slice(0,120)}`);
  t("A3-6 evento imovel.morador_sair", !!q1("select id from civil_registry_events where acao='imovel.morador_sair' and entidade_id=? and character_id=?", prop2, charA));
  // locar prop2 (ocupado com moradores) → status alugado, moradores preservados
  r = await R("POST", `/properties/${prop2}/locar`, { cookie: mestre, body: {
    occupantCharacterId: charC, aluguelCents: 100000, aluguelPeriodicidade: "mensal", requestId: "loc-1" } });
  t("A3-7 locar imóvel ocupado → 200 status alugado", r.status === 200 && r.json?.propriedade?.status === "alugado", `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);
  t("A3-8 moradores preservados após locação", q1("select count(*) n from characters where residence_property_id=?", prop2)?.n === 2);
  // desocupar → volta a ocupado (moradores restantes)
  r = await R("POST", `/properties/${prop2}/desocupar`, { cookie: mestre, body: { requestId: "desoc-1" } });
  t("A3-9 desocupar com moradores → ocupado", r.status === 200 && r.json?.propriedade?.status === "ocupado", `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);
  // último morador sai → disponivel
  await R("POST", `/properties/${prop2}/morador_sair`, { cookie: mestre, body: { characterId: charB } });
  await R("POST", `/properties/${prop2}/morador_sair`, { cookie: mestre, body: { characterId: charNpc } });
  r = await R("GET", `/properties/moradia/${charA}`, { cookie: mestre });
  t("A3-10 charA sem moradia → null", r.status === 200 && r.json?.moradia === null, JSON.stringify(r.json).slice(0,120));
  t("A3-11 prop2 disponivel sem moradores", q1("select status s from properties where id=?", prop2)?.s === "disponivel");

  sec("B — dívidas: filtros, resumo, NPC só mestre");
  // banco app_banco + contas
  const bancoId = crypto.randomUUID();
  exec(`insert into companies (id,campaign_id,name,category,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    bancoId, campId, "Banco Moradia", "servicos", "ativo", JSON.stringify({ app_banco: true }), agora, agora);
  const contaBancoId = crypto.randomUUID(), contaAId = crypto.randomUUID(), contaNpcId = crypto.randomUUID();
  exec(`insert into financial_accounts (id,campaign_id,company_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaBancoId, campId, bancoId, "banco", "Banco", 1000000, "BRL", "{}", agora, agora);
  exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaAId, campId, charA, "banco", "Conta A", 0, "BRL", "{}", agora, agora);
  exec(`insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    contaNpcId, campId, charNpc, "banco", "Conta NPC", 0, "BRL", "{}", agora, agora);
  // gestor do banco = j2 (jogador)
  exec(`insert into company_managers (id,company_id,campaign_id,membership_id,role,created_at) values (?,?,?,?,?,?)`,
    crypto.randomUUID(), bancoId, campId, j2.membershipId, "gestor", agora);

  const conceder = (body, cookie) => R("POST", "/emprestimos", { cookie: cookie ?? mestre, body });
  r = await conceder({ character_id: charA, conta_id: contaAId, principal_cents: 50000, parcelas: 5, banco_company_id: bancoId, requestId: "emp-a-001" });
  t("B-1 mestre concede p/ charA → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);
  const empA = r.json?.emprestimo?.id;
  // jogador gestor concede p/ NPC → 403 patrimônio NPC
  t("B-2 gestor jogador → NPC → 403", (await conceder({ character_id: charNpc, conta_id: contaNpcId, principal_cents: 1000, parcelas: 2, banco_company_id: bancoId }, j2.cookie)).status === 403);
  // mestre concede p/ NPC → ok
  r = await conceder({ character_id: charNpc, conta_id: contaNpcId, principal_cents: 7000, parcelas: 3, banco_company_id: bancoId, requestId: "emp-npc-1" });
  t("B-3 mestre concede p/ NPC → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);

  sec("B2 — consulta de dívidas");
  r = await R("GET", `/emprestimos?character_id=${charA}`, { cookie: mestre });
  t("B2-1 filtro character_id", r.status === 200 && r.json?.emprestimos?.length === 1 && r.json.emprestimos[0].id === empA, `${r.status} ${JSON.stringify(r.json).slice(0,140)}`);
  r = await R("GET", `/emprestimos?character_id=${charNpc}`, { cookie: mestre });
  t("B2-2 filtro NPC", r.status === 200 && r.json?.emprestimos?.length === 1 && r.json.emprestimos[0].principalCents === 7000, JSON.stringify(r.json).slice(0,140));
  r = await R("GET", "/emprestimos?status=quitado", { cookie: mestre });
  t("B2-3 filtro status sem resultado", r.status === 200 && r.json?.emprestimos?.length === 0);
  r = await R("GET", "/emprestimos/resumo", { cookie: mestre });
  const resA = r.json?.resumo?.find((x) => x.mutuario === charA);
  const resNpc = r.json?.resumo?.find((x) => x.mutuario === charNpc);
  t("B2-4 resumo por mutuário", r.status === 200 && resA?.emprestimosAtivos === 1 && resA?.principalCents === 50000 && resNpc?.tipo === "personagem" && resNpc?.principalCents === 7000, JSON.stringify(r.json?.resumo).slice(0,200));
  t("B2-5 resumo jogador → 403", (await R("GET", "/emprestimos/resumo", { cookie: j1.cookie })).status === 403);
  t("B2-6 lista jogador → 403 (patrimônio mestre)", (await R("GET", "/emprestimos", { cookie: j1.cookie })).status === 403);

  console.log(`\n${pass} ok, ${fail} falhas`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
