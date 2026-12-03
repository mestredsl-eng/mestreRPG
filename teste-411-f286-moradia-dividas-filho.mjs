// Probe FILHO — PR #502 moradia+dívidas (regra Dono 7394306776)
// Vetores fora da suíte do PAI: create mestre-only, cross-campaign,
// personagem arquivado como morador, requestId cross-op divergente,
// re-morar idempotente, status após último morador sair, resumo mestre,
// dívida de personagem próprio por jogador (regressão C-B1), NPC morador
// por titular-jogador (observação de desenho).
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("filho-286-moradia");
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

  const c = await criarCenario(BASE, BANCO, { jogadores: { j1: "filho_dono", j2: "filho_outro" } });
  const mestre = c.cookieMestre, campId = c.campId;
  const j1 = c.jogadores.j1, j2 = c.jogadores.j2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);
  const q1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const agora = Date.now();

  const charA = c.novoPersonagem(j1.membershipId, "Morador FILHO A");
  const charB = c.novoPersonagem(j2.membershipId, "Estranho FILHO B");
  const charArq = c.novoPersonagem(j1.membershipId, "Arquivado FILHO");
  exec("update characters set status='arquivado' where id=?", charArq);
  const charNpc = crypto.randomUUID();
  exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)`,
    charNpc, campId, c.membMestre, null, "NPC FILHO", "{}", "{}", "aprovada", 1, agora, agora);

  // campanha B (mesmo mestre é dono) para vetor cross-campaign
  const campB = await req(BASE, "POST", "/campaigns", { cookie: mestre, body: { name: "Campanha B FILHO" } });
  const campIdB = campB.json?.campanha?.id;
  const charB2 = c.novoPersonagem(j1.membershipId, "Personagem Campanha A"); // fica em A

  sec("A — authz e escopo");
  let r = await R("POST", "/properties", { cookie: j1.cookie, body: { tipo: "casa", descricao: "Tentativa jogador" } });
  t("jogador cria imóvel → 403 (create mestre-only)", r.status === 403, `${r.status}`);

  r = await R("POST", "/properties", { cookie: mestre, body: { tipo: "casa", descricao: "Casa FILHO", characterId: charA, requestId: "f286-p1" } });
  const prop1 = r.json?.propriedade?.id;
  t("mestre cria imóvel → 201", r.status === 201 && !!prop1, `${r.status}`);

  // cross-campaign: characterId de A no corpo de morar em imóvel de B
  {
    const propB = await req(BASE, "POST", `/campaigns/${campIdB}/properties`, { cookie: mestre, body: { tipo: "casa", descricao: "Casa B", requestId: "f286-pb" } });
    const propBId = propB.json?.propriedade?.id;
    r = await req(BASE, "POST", `/campaigns/${campIdB}/properties/${propBId}/morar`, { cookie: mestre, body: { characterId: charB2, requestId: "f286-xcamp" } });
    t("morar c/ personagem de outra campanha → 404", r.status === 404, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  }

  sec("B — bordas de morador");
  r = await R("POST", `/properties/${prop1}/morar`, { cookie: mestre, body: { characterId: charArq, requestId: "f286-arq" } });
  t("personagem arquivado como morador → 422", r.status === 422, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);

  r = await R("POST", `/properties/${prop1}/morar`, { cookie: mestre, body: { characterId: charA, requestId: "f286-m1" } });
  t("morar charA → 200 ocupado", r.status === 200, `${r.status}`);

  // re-morar mesmo imóvel: replay idempotente sem novo evento
  const evAntes = q1("select count(*) n from civil_registry_events where acao='imovel.morar' and entidade_id=?", prop1)?.n;
  r = await R("POST", `/properties/${prop1}/morar`, { cookie: mestre, body: { characterId: charA } });
  const evDepois = q1("select count(*) n from civil_registry_events where acao='imovel.morar' and entidade_id=?", prop1)?.n;
  t("re-morar mesmo imóvel → replay sem novo evento", r.status === 200 && evDepois === evAntes, `${r.status} ev ${evAntes}->${evDepois}`);

  // requestId cross-op: mesmo requestId em morar e depois morador_sair → divergente
  r = await R("POST", `/properties/${prop1}/morar`, { cookie: mestre, body: { characterId: charB, requestId: "f286-cross" } });
  t("morar charB c/ requestId cross → 200", r.status === 200, `${r.status}`);
  r = await R("POST", `/properties/${prop1}/morador_sair`, { cookie: mestre, body: { characterId: charB, requestId: "f286-cross" } });
  t("mesmo requestId op divergente → 409", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // charB continua morador (sair foi rejeitado)
  t("charB segue morador após 409", q1("select residence_property_id rp from characters where id=?", charB)?.rp === prop1);

  sec("C — saída e status");
  r = await R("POST", `/properties/${prop1}/morador_sair`, { cookie: mestre, body: { characterId: charA, requestId: "f286-sai-a" } });
  t("charA sai → 200", r.status === 200, `${r.status}`);
  r = await R("POST", `/properties/${prop1}/morador_sair`, { cookie: mestre, body: { characterId: charB, requestId: "f286-sai-b" } });
  t("charB sai → 200", r.status === 200, `${r.status}`);
  t("imóvel sem moradores → disponivel", q1("select status from properties where id=?", prop1)?.status === "disponivel");

  sec("D — NPC morador por titular-jogador (observação de desenho)");
  // Imóvel do j1 (titular = charA? não — imóvel criado pelo mestre c/ characterId=charA → titular charA/j1)
  r = await R("POST", `/properties/${prop1}/morar`, { cookie: j1.cookie, body: { characterId: charNpc, requestId: "f286-npc-jogador" } });
  t("titular-jogador marca NPC como morador → 200 (desenho: dono do imóvel define moradores)", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);
  if (r.status === 200) {
    console.log("  OBS: jogador-titular pode definir morador NPC/alheio — verificar se regra Dono 7394306776 pretendia restrição");
  }

  sec("E — dívidas: regressão C-B1 + resumo");
  // banco financiador + conta do mutuário (type='banco' via SQL, padrão C-B1)
  const E = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}/companies${p}`, o);
  const empBanco = (await E("POST", "/", { cookie: mestre, body: { name: "Banco FILHO 286" } })).json?.id;
  {
    const db = abrirDb(BANCO);
    db.prepare("update companies set data=? where id=?").run(JSON.stringify({ app_banco: true }), empBanco);
    db.prepare("insert into company_managers (id,campaign_id,company_id,membership_id,role,created_at) values (?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, empBanco, j1.membershipId, "gestor", agora);
    db.close();
  }
  const contaBanco = (await E("POST", `/${empBanco}/contas`, { cookie: mestre, body: { type: "banco", name: "Reserva FILHO", balanceReais: 100000 } })).json?.id;
  const contaCharA = crypto.randomUUID();
  { const db = abrirDb(BANCO); db.prepare("insert into financial_accounts (id,campaign_id,type,name,balance_cents,character_id,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(contaCharA, campId, "banco", "Conta CharA", 0, charA, agora, agora); db.close(); }
  // NB: jogador-gestor não pode autoemprestar (self_emprestimo, fix TG P1) —
  // concessão feliz via mestre valida que o caminho C-B1 segue intacto.
  r = await R("POST", "/emprestimos", { cookie: mestre, body: {
    character_id: charA, conta_id: contaCharA, principal_cents: 10000, juros_bp_ao_periodo: 500, parcelas: 2,
    requestId: "f286-emp1" } });
  t("concessão C-B1 intacta → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);
  r = await R("GET", "/emprestimos/resumo", { cookie: j1.cookie });
  t("resumo como jogador → 403", r.status === 403, `${r.status}`);
  r = await R("GET", "/emprestimos/resumo", { cookie: mestre });
  const resumo = r.json?.resumo ?? r.json?.porMutuario ?? r.json;
  t("resumo mestre → 200 agregado", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
} finally {
  if (proc) proc.kill();
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
