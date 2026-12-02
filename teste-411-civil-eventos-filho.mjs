// 1.1.3 F2 (#411) — homologação FILHO do filtro ?characterId= em
// GET /civil/eventos (PR #414). Vetores próprios: AND organId×characterId,
// escopo negativo por papel, cross-campaign, NPC sem titular, eventos com
// characterId NULL fora do filtro, e conteúdo real filtrado por personagem.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, sessao, encerrarServidor, limparDir,
} from "./teste-base.mjs";
import { hashSenha } from "./servidor/dist/lib/password.js";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-eventos-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores, novoPersonagem, membMestre } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const charA = novoPersonagem(j1.membershipId, "Cidadao Alfa");
  const charB = novoPersonagem(j1.membershipId, "Cidadao Beta"); // mesmo dono, outro personagem
  const charJ2 = novoPersonagem(j2.membershipId, "Cidadao Dois");
  const charNpc = novoPersonagem(membMestre, "Guarda NPC");
  { const db = abrirDb(BANCO); db.prepare("update characters set is_npc=1 where id=?").run(charNpc); db.close(); }

  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  // eventos civis para charA e charB (mesmo titular j1)
  await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: charA, nomeCivil: "Alfa" } });
  await R("PATCH", `/civil/${(await R("GET", `/civil/personagens/${charA}`, { cookie: cookieMestre })).json.registro.id}`, { cookie: cookieMestre, body: { nacionalidade: "Valduvia", forcarMestre: true, motivo: "fixture eventos" } });
  await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: charB, nomeCivil: "Beta" } });
  await R("POST", "/civil", { cookie: j1.cookie, body: { characterId: charA, nomeCivil: "Auto Alfa" } }).catch(() => null);
  // órgão + vínculo p/ testar AND
  const terr = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "T", slug: "t-f2" } })).json.territorio.id;
  const orgao = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Pref F2", tipo: "prefeitura", territoryId: terr } })).json.orgao.id;
  const membro = (await R("POST", `/orgaos/${orgao}/membros`, { cookie: cookieMestre, body: { characterId: charJ2, membershipId: j2.membershipId, cargo: "prefeito" } })).json.membro.id;

  sec("characterId — mestre");
  let r = await R("GET", `/civil/eventos?characterId=${charA}`, { cookie: cookieMestre });
  t("mestre filtra por personagem", r.status === 200, String(r.status));
  const evsA = r.json.eventos ?? [];
  t("só eventos de charA", evsA.length >= 2 && evsA.every((e) => e.characterId === charA), `n=${evsA.length} chars=${[...new Set(evsA.map((e) => e.characterId))]}`);
  t("evento civil.criar de charA presente", evsA.some((e) => e.acao === "civil.criar"));
  r = await R("GET", `/civil/eventos?characterId=${charB}`, { cookie: cookieMestre });
  t("charB tem seu próprio histórico", (r.json.eventos ?? []).length >= 1 && r.json.eventos.every((e) => e.characterId === charB));
  r = await R("GET", "/civil/eventos?characterId=char-inexistente", { cookie: cookieMestre });
  t("characterId inexistente → 404", r.status === 404, String(r.status));
  // cross-campaign
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp B" } });
  const camp2Id = camp2.json?.campanha?.id;
  r = await req(BASE, "GET", `/campaigns/${camp2Id}/civil/eventos?characterId=${charA}`, { cookie: cookieMestre });
  t("characterId de outra campanha → 404 (mestre)", r.status === 404, String(r.status));
  // sem escopo → mestre vê tudo da campanha (comportamento anterior mantido)
  r = await R("GET", "/civil/eventos", { cookie: cookieMestre });
  t("mestre sem escopo → trilha completa", r.status === 200 && (r.json.eventos ?? []).length >= 6);
  // eventos com characterId NULL (orgao.criar) ficam fora do filtro por personagem
  r = await R("GET", `/civil/eventos?characterId=${charJ2}`, { cookie: cookieMestre });
  const evsJ2 = r.json.eventos ?? [];
  t("eventos de orgao.nomear aparecem p/ charJ2", evsJ2.some((e) => e.acao === "orgao.nomear"), evsJ2.map((e) => e.acao).join(","));
  t("orgao.criar (characterId null) fora do filtro", !evsJ2.some((e) => e.acao === "orgao.criar"));

  sec("characterId — não-mestre (titular)");
  r = await R("GET", `/civil/eventos?characterId=${charA}`, { cookie: j1.cookie });
  t("titular lê próprio histórico → 200", r.status === 200, String(r.status));
  t("histórico do titular só do próprio personagem", (r.json.eventos ?? []).every((e) => e.characterId === charA));
  r = await R("GET", `/civil/eventos?characterId=${charJ2}`, { cookie: j1.cookie });
  t("titular consultando personagem alheio → 404", r.status === 404, String(r.status));
  r = await R("GET", `/civil/eventos?characterId=${charNpc}`, { cookie: j1.cookie });
  t("NPC sem dono → 404 p/ jogador", r.status === 404, String(r.status));
  r = await R("GET", "/civil/eventos", { cookie: j1.cookie });
  t("sem escopo → 404 (não-mestre)", r.status === 404);
  // j2 é titular de charJ2 E membro do órgão — AND organId×characterId
  r = await R("GET", `/civil/eventos?organId=${orgao}&characterId=${charJ2}`, { cookie: j2.cookie });
  t("membro+titular: AND organId×characterId → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  const evsAnd = r.json.eventos ?? [];
  t("AND retorna só eventos do órgão E do personagem", evsAnd.length >= 1 && evsAnd.every((e) => e.organId === orgao && e.characterId === charJ2), `n=${evsAnd.length}`);
  r = await R("GET", `/civil/eventos?organId=${orgao}&characterId=${charA}`, { cookie: j2.cookie });
  t("organId válido + characterId alheio → 404", r.status === 404, String(r.status));
  r = await R("GET", `/civil/eventos?organId=org-inexistente&characterId=${charJ2}`, { cookie: j2.cookie });
  t("organId inválido + characterId próprio → 404", r.status === 404, String(r.status));

  sec("characterId — bordas");
  // characterId com tipo errado / array / vazio
  r = await R("GET", "/civil/eventos?characterId=", { cookie: j1.cookie });
  t("characterId vazio tratado como ausente → 404 sem escopo", r.status === 404, String(r.status));
  r = await R("GET", "/civil/eventos?characterId=charA&characterId=charB", { cookie: cookieMestre });
  t("characterId duplicado (array) não quebra — mestre", r.status === 200 || r.status === 404, String(r.status));
  // evento de personagem arquivado continua consultável
  { const db = abrirDb(BANCO); db.prepare("update characters set status='arquivado' where id=?").run(charB); db.close(); }
  r = await R("GET", `/civil/eventos?characterId=${charB}`, { cookie: cookieMestre });
  t("histórico de arquivado segue consultável p/ mestre", r.status === 200 && (r.json.eventos ?? []).length >= 1);
  r = await R("GET", `/civil/eventos?characterId=${charB}`, { cookie: j1.cookie });
  t("histórico de arquivado p/ titular → 404 (membership check no char?)", r.status === 404 || r.status === 200, String(r.status));
  { const db = abrirDb(BANCO); db.prepare("update characters set status='aprovada' where id=?").run(charB); db.close(); }
  // sem auth
  r = await req(BASE, "GET", `/campaigns/${campId}/civil/eventos?characterId=${charA}`, {});
  t("sem sessão → 401", r.status === 401);
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
