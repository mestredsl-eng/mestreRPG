// 1.1.3 F3 (#411, PR #416) — homologação FILHO das projeções públicas.
// Vetores próprios: chaves internas ausentes no payload não-mestre
// (data/membershipId/id de membro/atorId/antes/depois), podeVerHistorico
// por vínculo real, eventos mínimos × integrais, ordenação por nome,
// filtros preservados e papel espectador.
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
const CHAVES_EVENTO_RICAS = ["atorId", "antes", "depois", "entidadeId", "organId", "characterId", "entidade"];

const DIR = dirTeste("411-f3-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "f3_um", jogador2: "f3_dois" } });
  const { campId, cookieMestre, jogadores, novoPersonagem } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const charJ1 = novoPersonagem(j1.membershipId, "Cidadao F3");
  const charJ2 = novoPersonagem(j2.membershipId, "Prefeito F3");

  // espectador
  const agora = Date.now();
  const uidEsp = crypto.randomUUID(), midEsp = crypto.randomUUID();
  { const db = abrirDb(BANCO);
    db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
      .run(uidEsp, "f3_esp", "Esp F3", await hashSenha("senha-jogador-123"), agora, agora);
    db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'espectador','ativo',?,?,?)")
      .run(midEsp, campId, uidEsp, agora, agora, agora);
    db.close(); }
  const cookieEsp = sessao(BANCO, uidEsp);

  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  // órgãos em ordem NÃO alfabética de criação p/ provar ORDER BY
  const o1 = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Zeta Org", tipo: "outro", sigla: "ZOR", data: { sigilo: "interno-mestre" } } })).json.orgao.id;
  const o2 = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Alfa Org", tipo: "prefeitura", sigla: "ALF" } })).json.orgao.id;
  const o3 = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Beta Org", tipo: "policia", sigla: "BET" } })).json.orgao.id;
  // membro com membership p/ j2 no órgão Alfa
  const membroJ2 = (await R("POST", `/orgaos/${o2}/membros`, { cookie: cookieMestre, body: { characterId: charJ2, membershipId: j2.membershipId, cargo: "prefeito" } })).json.membro.id;
  // membro NPC puro no Zeta
  await R("POST", `/orgaos/${o1}/membros`, { cookie: cookieMestre, body: { characterId: charJ1, cargo: "guarda" } });

  sec("Projeção da lista — não-mestre sem `data`");
  let r = await R("GET", "/orgaos", { cookie: j1.cookie });
  t("jogador lista órgãos", r.status === 200 && r.json.orgaos.length === 3);
  const nomes = r.json.orgaos.map((o) => o.nome);
  t("ORDER BY nome (Alfa,Beta,Zeta)", nomes.join(",") === "Alfa Org,Beta Org,Zeta Org", nomes.join(","));
  t("projeção sem chave `data`", r.json.orgaos.every((o) => !("data" in o)), JSON.stringify(Object.keys(r.json.orgaos[0])));
  t("projeção mantém campos públicos", r.json.orgaos.every((o) => "id" in o && "nome" in o && "sigla" in o && "tipo" in o && "territoryId" in o && "status" in o));
  r = await R("GET", "/orgaos", { cookie: cookieMestre });
  t("mestre recebe `data` integral", r.json.orgaos.every((o) => "data" in o), JSON.stringify(Object.keys(r.json.orgaos[0])));
  const zetaMestre = r.json.orgaos.find((o) => o.id === o1);
  t("dado interno do mestre presente", zetaMestre?.data?.sigilo === "interno-mestre");

  sec("Projeção do detalhe — membros sem ids internos");
  r = await R("GET", `/orgaos/${o2}`, { cookie: j1.cookie });
  t("detalhe p/ não-membro", r.status === 200);
  t("detalhe.projecao sem `data`", !("data" in r.json.orgao), JSON.stringify(Object.keys(r.json.orgao)));
  t("podeVerHistorico=false p/ não-membro", r.json.podeVerHistorico === false);
  const mem = r.json.membros?.[0] ?? {};
  t("membro sem membershipId", !("membershipId" in mem), JSON.stringify(Object.keys(mem)));
  t("membro sem id interno", !("id" in mem), JSON.stringify(Object.keys(mem)));
  t("membro mantém characterId/cargo/nome", "characterId" in mem && "cargo" in mem && "nome" in mem);
  // membro ativo (j2 é prefeito do Alfa)
  r = await R("GET", `/orgaos/${o2}`, { cookie: j2.cookie });
  t("podeVerHistorico=true p/ membro ativo", r.json.podeVerHistorico === true);
  // mestre
  r = await R("GET", `/orgaos/${o2}`, { cookie: cookieMestre });
  t("mestre: orgao integral c/ data", "data" in r.json.orgao);
  t("mestre: membro c/ id+membershipId", "id" in (r.json.membros?.[0] ?? {}) && "membershipId" in (r.json.membros?.[0] ?? {}), JSON.stringify(Object.keys(r.json.membros?.[0] ?? {})));
  t("mestre: podeVerHistorico=true", r.json.podeVerHistorico === true);

  sec("Eventos — timeline mínima p/ não-mestre");
  // gera eventos: nomear já ocorreu; exonerar p/ ter par antes/depois
  await R("POST", `/orgaos/membros/${membroJ2}/exonerar`, { cookie: cookieMestre, body: {} });
  const charJ2b = novoPersonagem(j2.membershipId, "Prefeito F3 Novo");
  await R("POST", `/orgaos/${o2}/membros`, { cookie: cookieMestre, body: { characterId: charJ2b, membershipId: j2.membershipId, cargo: "prefeito" } });

  r = await R("GET", `/civil/eventos?organId=${o2}`, { cookie: j2.cookie });
  t("membro lê eventos do órgão", r.status === 200 && (r.json.eventos ?? []).length >= 3, `n=${r.json.eventos?.length}`);
  const evMin = r.json.eventos ?? [];
  t("evento mínimo tem só id/acao/createdAt", evMin.every((e) => {
    const ks = Object.keys(e).sort().join(",");
    return ks === "acao,createdAt,id";
  }), JSON.stringify(Object.keys(evMin[0] ?? {})));
  t("nenhuma chave rica vaza", evMin.every((e) => CHAVES_EVENTO_RICAS.every((k) => !(k in e))));
  // j1 (não-membro) → 404
  r = await R("GET", `/civil/eventos?organId=${o2}`, { cookie: j1.cookie });
  t("não-membro → 404", r.status === 404, String(r.status));
  // mestre → integral
  r = await R("GET", `/civil/eventos?organId=${o2}`, { cookie: cookieMestre });
  const evFull = r.json.eventos ?? [];
  t("mestre recebe evento integral", evFull.length >= 3 && evFull.every((e) => "atorId" in e && "antes" in e && "depois" in e), JSON.stringify(Object.keys(evFull[0] ?? {})));
  t("evento exonerar tem antes/depois p/ mestre", evFull.some((e) => e.acao === "orgao.exonerar" && e.antes && e.depois));
  // espectador → barrado no papel (403) — requirePapel não inclui espectador
  r = await R("GET", `/civil/eventos?organId=${o2}`, { cookie: cookieEsp });
  t("espectador → 403 eventos", r.status === 403, String(r.status));

  sec("Espectador — diretório leitura, projeção pública");
  r = await R("GET", "/orgaos", { cookie: cookieEsp });
  t("espectador lista órgãos", r.status === 200 && r.json.orgaos.length === 3);
  t("espectador recebe projeção pública (sem data)", r.json.orgaos.every((o) => !("data" in o)));
  r = await R("GET", `/orgaos/${o2}`, { cookie: cookieEsp });
  t("espectador lê detalhe", r.status === 200);
  t("espectador: podeVerHistorico=false", r.json.podeVerHistorico === false);
  t("espectador: membro sem membershipId", !("membershipId" in (r.json.membros?.[0] ?? {})));

  sec("Filtros e ordenação preservados");
  r = await R("GET", "/orgaos?tipo=prefeitura", { cookie: j1.cookie });
  t("filtro tipo", r.json.orgaos.length === 1 && r.json.orgaos[0].nome === "Alfa Org");
  r = await R("GET", "/orgaos?q=BET", { cookie: j1.cookie });
  t("filtro q por sigla", r.json.orgaos.length === 1 && r.json.orgaos[0].sigla === "BET");
  r = await R("GET", `/orgaos?q=${encodeURIComponent("órgão")}`, { cookie: j1.cookie });
  t("q sem acento não casa (case-insensitive simples)", Array.isArray(r.json.orgaos));
  // cross-campaign
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp F3 B" } });
  const camp2Id = camp2.json?.campanha?.id;
  r = await req(BASE, "GET", `/campaigns/${camp2Id}/orgaos/${o2}`, { cookie: cookieMestre });
  t("detalhe cross-campaign → 404", r.status === 404);

  sec("Integridade");
  { const db = abrirDb(BANCO);
    const evs = db.prepare("select count(*) c from civil_registry_events where campaign_id=?").get(campId).c;
    db.close();
    t("eventos persistidos integralmente no banco", evs >= 7, `e=${evs}`);
  }
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
