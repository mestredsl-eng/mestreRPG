// 1.1.3 F4 (#411, PR #418) — homologação FILHO do DELETE /territorios
// e do fix de double-encoding em civil_registry_events.
// Vetores próprios: filhos viram raízes, órgãos perdem sede, slug liberado,
// evento com `antes` estruturado (não string), permissões, cross-campaign,
// leitura pós-delete e encoding real no banco.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-f4-filho");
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
  const j1 = jogadores.jogador1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  // árvore: país → estado → cidade + órgão na cidade + órgão sem território
  const pais = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Pais F4", slug: "pais-f4", tipo: "pais" } })).json.territorio.id;
  const estado = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Estado F4", slug: "estado-f4", parentId: pais, tipo: "estado" } })).json.territorio.id;
  const cidade = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Cidade F4", slug: "cidade-f4", parentId: estado, tipo: "cidade" } })).json.territorio.id;
  const orgaoCid = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Pref F4", tipo: "prefeitura", territoryId: cidade } })).json.orgao.id;
  const orgaoSolto = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Solto F4", tipo: "outro" } })).json.orgao.id;

  sec("DELETE — permissões e 404 uniforme");
  let r = await R("DELETE", `/territorios/${cidade}`, { cookie: j1.cookie });
  t("jogador DELETE → 403", r.status === 403, String(r.status));
  r = await R("DELETE", "/territorios/terr-inexistente", { cookie: cookieMestre });
  t("inexistente → 404", r.status === 404, String(r.status));
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp F4 B" } });
  const camp2Id = camp2.json?.campanha?.id;
  r = await req(BASE, "DELETE", `/campaigns/${camp2Id}/territorios/${cidade}`, { cookie: cookieMestre });
  t("cross-campaign → 404", r.status === 404, String(r.status));
  r = await req(BASE, "DELETE", `/campaigns/${campId}/territorios/${cidade}`, {});
  t("sem sessão → 401", r.status === 401);

  sec("DELETE estado — cascata adjudicada");
  r = await R("DELETE", `/territorios/${estado}`, { cookie: cookieMestre });
  t("mestre DELETE estado → 200", r.status === 200, JSON.stringify(r.json));
  // cidade perde parentId (set null → vira raiz); órgão perde sede
  { const db = abrirDb(BANCO);
    const cid = db.prepare("select parent_id from territories where id=?").get(cidade);
    const org = db.prepare("select territory_id from public_organs where id=?").get(orgaoCid);
    const ev = db.prepare("select acao, antes from civil_registry_events where entidade_id=? and acao='territorio.excluir'").get(estado);
    db.close();
    t("filha cidade virou raiz (parent_id NULL)", cid.parent_id === null, JSON.stringify(cid));
    t("órgão MANTÉM sede na cidade (delete foi no estado, não na cidade)", org.territory_id === cidade, JSON.stringify(org));
    t("evento territorio.excluir gravado", !!ev, JSON.stringify(ev ?? {}));
    t("`antes` parseia como OBJETO (fix double-encoding)", ev && typeof JSON.parse(ev.antes) === "object" && JSON.parse(ev.antes)?.nome === "Estado F4", typeof ev?.antes);
  }
  // órgão solto intacto
  r = await R("GET", `/orgaos/${orgaoSolto}`, { cookie: j1.cookie });
  t("órgão sem território intacto", r.status === 200 && r.json.orgao.nome === "Solto F4");
  // slug liberado: recria 'estado-f4' → 201
  r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Estado Novo", slug: "estado-f4", tipo: "estado" } });
  t("slug liberado após delete → 201", r.status === 201, String(r.status));
  // território deletado não aparece mais
  r = await R("GET", "/territorios", { cookie: j1.cookie });
  t("estado deletado fora da lista", !r.json.territorios.some((x) => x.id === estado));
  t("cidade persiste como raiz", r.json.territorios.some((x) => x.id === cidade && x.parentId === null));
  // PATCH/GET detalhe do deletado → 404 (GET lista plana; PATCH direto)
  r = await R("PATCH", `/territorios/${estado}`, { cookie: cookieMestre, body: { nome: "Fantasma" } });
  t("PATCH em deletado → 404", r.status === 404, String(r.status));

  // DELETE do estado já órfou a cidade; estado-novo foi criado raiz.
  // Restam exatamente: cidade + estado-novo, ambos parent_id NULL.
  sec("DELETE raiz com filhos — todos viram raízes");
  r = await R("DELETE", `/territorios/${pais}`, { cookie: cookieMestre });
  t("DELETE raiz → 200", r.status === 200);
  { const db = abrirDb(BANCO);
    const todos = db.prepare("select id,parent_id from territories where campaign_id=?").all(campId);
    db.close();
    t("restam só cidade+estado-novo, ambos raízes", todos.length === 2 && todos.every((x) => x.parent_id === null), JSON.stringify(todos));
  }
  // DELETE da cidade agora: órgão perde sede de verdade (territory_id → NULL)
  r = await R("DELETE", `/territorios/${cidade}`, { cookie: cookieMestre });
  t("DELETE cidade → 200", r.status === 200);
  { const db = abrirDb(BANCO);
    const org = db.prepare("select territory_id from public_organs where id=?").get(orgaoCid);
    db.close();
    t("órgão perdeu sede quando a cidade foi deletada", org.territory_id === null, JSON.stringify(org));
  }

  sec("Encoding — eventos novos estruturados, serialização na API");
  // novo evento civil p/ verificar antes/depois via API
  const char = c.novoPersonagem(j1.membershipId, "Cidadao Enc");
  await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: char, nomeCivil: "Enc Um", nacionalidade: "X" } });
  const civilId = (await R("GET", `/civil/personagens/${char}`, { cookie: cookieMestre })).json.registro.id;
  await R("PATCH", `/civil/${civilId}`, { cookie: cookieMestre, body: { nacionalidade: "Y" } });
  const camp2b = await req(BASE, "GET", `/campaigns/${camp2Id}/civil/eventos`, { cookie: cookieMestre }).catch(() => null);
  r = await R("GET", "/civil/eventos", { cookie: cookieMestre });
  const evsCivil = (r.json.eventos ?? []).filter((e) => e.characterId === char);
  const evAlterar = evsCivil.find((e) => e.acao === "civil.alterar");
  t("civil.alterar retorna antes/depois como OBJETO", evAlterar && typeof evAlterar.antes === "object" && typeof evAlterar.depois === "object", JSON.stringify(evAlterar ?? {}).slice(0, 200));
  t("depois.nacionalidade === 'Y' estruturado", evAlterar?.depois?.nacionalidade === "Y", JSON.stringify(evAlterar?.depois));
  t("antes.nacionalidade === 'X' estruturado", evAlterar?.antes?.nacionalidade === "X", JSON.stringify(evAlterar?.antes));
  // banco cru: coluna guarda JSON válido (não string dupla)
  { const db = abrirDb(BANCO);
    const row = db.prepare("select antes, depois from civil_registry_events where acao='civil.alterar' and character_id=? order by created_at desc limit 1").get(char);
    db.close();
    t("banco: antes parseável como objeto", row && typeof JSON.parse(row.antes) === "object", typeof row?.antes);
  }
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
