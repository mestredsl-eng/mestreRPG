#!/usr/bin/env node
// Testes — Central de Novidades (Issue #42).
// Cobre: CRUD admin, publicar/despublicar/remover, autorização
// (admin vs usuário vs anônimo), rascunho invisível, ordenação,
// leitura individual isolada por usuário, idempotência, concorrência,
// integridade de FKs e migrations em banco limpo e existente.
// Roda 100% em banco temporário — nunca toca dados reais.
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, req, sessao, comDb, abrirDb, encerrarServidor, limparDir,
} from "./teste-base.mjs";

const RAIZ_REPO = dirname(fileURLToPath(import.meta.url));
const MIGRADOR = join(RAIZ_REPO, "servidor/dist/db/migrate.js");
const MIGRATIONS = join(RAIZ_REPO, "servidor/migrations");
const ULTIMA_MIGRACAO_ANTIGA = "0017"; // instalação anterior: schema até 0017
const ID_NOVIDADE_1005 = "00000000-0000-4000-8000-000000000105";
const ID_NOVIDADE_XP_1005 = "00000000-0000-4000-8000-000000000106";
const ID_NOVIDADE_DIARIO_1006 = "00000000-0000-4000-8000-000000000107"; // seed da v1.0.6 (Issue #171)
const ID_NOVIDADE_1007 = "00000000-0000-4000-8000-000000000108"; // seed da v1.0.7 (PRs #177/#178)
const ID_NOVIDADE_1008 = "00000000-0000-4000-8000-000000000109"; // seed da v1.0.8 (Pontos de Sangue + VTT)
const ID_NOVIDADE_AUTO_1006 = "00000000-0000-4000-8000-000000000110"; // seed auto-update (stack #189)
const ID_NOVIDADE_1009 = "00000000-0000-4000-8000-000000000111"; // seed da v1.0.9
const ID_NOVIDADE_1100 = "00000000-0000-4000-8000-000000000112"; // seed da v1.1.0
const ID_NOVIDADE_112 = "00000000-0000-4000-8000-000000000113"; // seed da v1.1.2 (migração 0050)
const ID_NOVIDADE_113 = "00000000-0000-4000-8000-000000000114"; // seed da v1.1.3 (migração 0074)

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

// As migrations 0028, 0029 e 0030 são somente de dados; ainda assim precisam manter a
// cadeia de snapshots do Drizzle completa para a próxima db:generate/up.
// Seus snapshots replicam o esquema 0027 e apontam prevId para o snapshot pai.
{
  const meta = join(MIGRATIONS, "meta");
  const anterior = JSON.parse(readFileSync(join(meta, "0027_snapshot.json"), "utf8"));
  const atual = JSON.parse(readFileSync(join(meta, "0028_snapshot.json"), "utf8"));
  const semIdentidade = ({ id, prevId, ...schema }) => schema;
  t("snapshot 0028 encadeia em 0027 com UUID próprio",
    atual.prevId === anterior.id && atual.id !== anterior.id && /^[0-9a-f-]{36}$/i.test(atual.id),
    `prevId=${atual.prevId} anterior=${anterior.id}`);
  t("snapshot 0028 preserva o mesmo esquema (migration só de dados)",
    JSON.stringify(semIdentidade(atual)) === JSON.stringify(semIdentidade(anterior)));
  const snapshotXp = JSON.parse(readFileSync(join(meta, "0029_snapshot.json"), "utf8"));
  t("snapshot 0029 encadeia em 0028 com UUID próprio",
    snapshotXp.prevId === atual.id && snapshotXp.id !== atual.id && /^[0-9a-f-]{36}$/i.test(snapshotXp.id),
    `prevId=${snapshotXp.prevId} anterior=${atual.id}`);
  t("snapshot 0029 preserva o mesmo esquema (migration só de dados)",
    JSON.stringify(semIdentidade(snapshotXp)) === JSON.stringify(semIdentidade(atual)));
  const snapshotNews = JSON.parse(readFileSync(join(meta, "0030_snapshot.json"), "utf8"));
  t("snapshot 0030 encadeia em 0029 com UUID próprio",
    snapshotNews.prevId === snapshotXp.id && snapshotNews.id !== snapshotXp.id && /^[0-9a-f-]{36}$/i.test(snapshotNews.id),
    `prevId=${snapshotNews.prevId} anterior=${snapshotXp.id}`);
  t("snapshot 0030 preserva o mesmo esquema (migration só de dados)",
    JSON.stringify(semIdentidade(snapshotNews)) === JSON.stringify(semIdentidade(snapshotXp)));
  const snapshot1007 = JSON.parse(readFileSync(join(meta, "0031_snapshot.json"), "utf8"));
  t("snapshot 0031 encadeia em 0030 com UUID próprio",
    snapshot1007.prevId === snapshotNews.id && snapshot1007.id !== snapshotNews.id && /^[0-9a-f-]{36}$/i.test(snapshot1007.id),
    `prevId=${snapshot1007.prevId} anterior=${snapshotNews.id}`);
  t("snapshot 0031 preserva o mesmo esquema (migration só de dados)",
    JSON.stringify(semIdentidade(snapshot1007)) === JSON.stringify(semIdentidade(snapshotNews)));
  const snapshotXpLote = JSON.parse(readFileSync(join(meta, "0032_snapshot.json"), "utf8"));
  t("snapshot 0032 encadeia em 0031 com UUID próprio",
    snapshotXpLote.prevId === snapshot1007.id && snapshotXpLote.id !== snapshot1007.id && /^[0-9a-f-]{36}$/i.test(snapshotXpLote.id),
    `prevId=${snapshotXpLote.prevId} anterior=${snapshot1007.id}`);
  t("snapshot 0032 registra a tabela xp_lotes da migration estrutural", !!snapshotXpLote.tables?.xp_lotes);
  const snapshot1008 = JSON.parse(readFileSync(join(meta, "0033_snapshot.json"), "utf8"));
  t("snapshot 0033 encadeia em 0032 com UUID próprio",
    snapshot1008.prevId === snapshotXpLote.id && snapshot1008.id !== snapshotXpLote.id && /^[0-9a-f-]{36}$/i.test(snapshot1008.id),
    `prevId=${snapshot1008.prevId} anterior=${snapshotXpLote.id}`);
  t("snapshot 0033 preserva o mesmo esquema (migration só de dados)",
    JSON.stringify(semIdentidade(snapshot1008)) === JSON.stringify(semIdentidade(snapshotXpLote)));
  const snapshotAuto = JSON.parse(readFileSync(join(meta, "0034_snapshot.json"), "utf8"));
  t("snapshot 0034 encadeia em 0033 com UUID próprio",
    snapshotAuto.prevId === snapshot1008.id && snapshotAuto.id !== snapshot1008.id && /^[0-9a-f-]{36}$/i.test(snapshotAuto.id),
    `prevId=${snapshotAuto.prevId} anterior=${snapshot1008.id}`);
  t("snapshot 0034 preserva o mesmo esquema (migration só de dados)",
    JSON.stringify(semIdentidade(snapshotAuto)) === JSON.stringify(semIdentidade(snapshot1008)));
  const snapshot1009 = JSON.parse(readFileSync(join(meta, "0035_snapshot.json"), "utf8"));
  t("snapshot 0035 encadeia em 0034 com UUID próprio",
    snapshot1009.prevId === snapshotAuto.id && snapshot1009.id !== snapshotAuto.id && /^[0-9a-f-]{36}$/i.test(snapshot1009.id),
    `prevId=${snapshot1009.prevId} anterior=${snapshotAuto.id}`);
  t("snapshot 0035 preserva o mesmo esquema (migration só de dados)",
    JSON.stringify(semIdentidade(snapshot1009)) === JSON.stringify(semIdentidade(snapshotAuto)));
  const snapshot37 = JSON.parse(readFileSync(join(meta, "0037_snapshot.json"), "utf8"));
  const snapshot1100 = JSON.parse(readFileSync(join(meta, "0038_snapshot.json"), "utf8"));
  t("snapshot 0038 encadeia em 0037 com UUID próprio",
    snapshot1100.prevId === snapshot37.id && snapshot1100.id !== snapshot37.id && /^[0-9a-f-]{36}$/i.test(snapshot1100.id),
    `prevId=${snapshot1100.prevId} anterior=${snapshot37.id}`);
  t("snapshot 0038 preserva o mesmo esquema (migration só de dados)",
    JSON.stringify(semIdentidade(snapshot1100)) === JSON.stringify(semIdentidade(snapshot37)));
}

// ---------- banco limpo com todas as migrations (cenário principal) ----------
const DIR = dirTeste("novidades");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
mkdirSync(dirname(BANCO), { recursive: true });
await prepararBanco(BANCO);

// As migrations de release publicam registros fixos na Central. Os
// cenários CRUD abaixo precisam começar com a central vazia, pois testam
// apenas as publicações criadas nesta suíte. As migrations são testadas adiante
// em um banco legado separado, sem remover os registros de instalações reais.
{
  const db = abrirDb(BANCO);
  db.prepare("delete from novidades where id in (?,?,?,?,?,?,?,?,?,?)").run(ID_NOVIDADE_1005, ID_NOVIDADE_XP_1005, ID_NOVIDADE_DIARIO_1006, ID_NOVIDADE_1007, ID_NOVIDADE_1008, ID_NOVIDADE_AUTO_1006, ID_NOVIDADE_1009, ID_NOVIDADE_1100, ID_NOVIDADE_112, ID_NOVIDADE_113);
  db.close();
}

sec("Migration em banco limpo");
{
  const db = new Database(BANCO, { readonly: true });
  const ts = db.prepare("select name from sqlite_master where type='table'").all().map((r) => r.name);
  t("tabela novidades existe", ts.includes("novidades"));
  t("tabela novidade_leituras existe", ts.includes("novidade_leituras"));
  t("índice único de leitura existe", db.prepare("select name from sqlite_master where type='index' and name='novidade_leitura_unica_idx'").get() !== undefined);
  db.close();
}

const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
await esperarSaudavel(BASE, proc);
// Remove os seeds de release para que os contadores cubram apenas as
// publicações criadas nesta suíte. As migrations são testadas adiante em um
// banco legado separado, sem remover o registro de instalações reais.
{
  const db = abrirDb(BANCO);
  db.prepare("delete from novidades where id in (?,?,?,?,?,?,?,?,?,?)").run(ID_NOVIDADE_1005, ID_NOVIDADE_XP_1005, ID_NOVIDADE_DIARIO_1006, ID_NOVIDADE_1007, ID_NOVIDADE_1008, ID_NOVIDADE_AUTO_1006, ID_NOVIDADE_1009, ID_NOVIDADE_1100, ID_NOVIDADE_112, ID_NOVIDADE_113);
  db.close();
}

const cenario = await criarCenario(BASE, BANCO, { campanha: "Campanha Novidades", jogadores: { a: "usuario_a", b: "usuario_b" } });
const M = cenario.cookieMestre;
const A = cenario.jogadores.a.cookie;
const B = cenario.jogadores.b.cookie;
console.log(`servidor teste em ${BASE}`);

// Marca como lida usando a revisão da versão publicada atual
// (obrigatória desde a correção de leitura desatualizada).
async function marcarLida(id, cookie, revisao) {
  let rev = revisao;
  if (rev === undefined) {
    const det = await req(BASE, "GET", `/novidades/${id}`, { cookie });
    rev = det.json?.novidade?.revisao;
  }
  return req(BASE, "POST", `/novidades/${id}/lida`, { cookie, body: { revisao: rev } });
}

let pub1, pub2, pub3;
try {
  sec("1-4. CRUD administrativo");
  {
    const r = await req(BASE, "POST", "/admin/novidades", {
      cookie: M,
      body: { titulo: "Bem-vindos à central", resumo: "Primeira publicação", conteudo: "Conteúdo completo\nSegunda linha", versao: "1.0.0", categoria: "novidade", estado: "rascunho" },
    });
    t("admin cria publicação -> 201", r.status === 201, JSON.stringify(r.json).slice(0, 200));
    pub1 = r.json?.novidade;
    t("nasce como rascunho por padrão", pub1?.estado === "rascunho");

    const r2 = await req(BASE, "POST", "/admin/novidades", {
      cookie: M,
      body: { titulo: "Correção de dados", categoria: "correcao", estado: "publicada", conteudo: "Texto" },
    });
    pub2 = r2.json?.novidade;
    t("admin cria já publicada", r2.status === 201 && pub2?.estado === "publicada" && pub2?.publicadoEm != null);

    const r3 = await req(BASE, "POST", "/admin/novidades", {
      cookie: M,
      body: { titulo: "Melhoria na mesa", categoria: "melhoria", conteudo: "Texto", estado: "publicada" },
    });
    pub3 = r3.json?.novidade;

    const ed = await req(BASE, "PATCH", `/admin/novidades/${pub1.id}`, {
      cookie: M,
      body: { titulo: "Bem-vindos (editado)", resumo: "Resumo novo", categoria: "melhoria" },
    });
    t("admin edita publicação", ed.status === 200 && ed.json?.novidade?.titulo === "Bem-vindos (editado)" && ed.json?.novidade?.categoria === "melhoria");

    const pub = await req(BASE, "POST", `/admin/novidades/${pub1.id}/publicar`, { cookie: M });
    t("publicar rascunho -> 200 publicada", pub.status === 200 && pub.json?.novidade?.estado === "publicada" && pub.json?.novidade?.publicadoEm != null);

    const des = await req(BASE, "POST", `/admin/novidades/${pub1.id}/despublicar`, { cookie: M });
    t("despublicar -> rascunho", des.status === 200 && des.json?.novidade?.estado === "rascunho");

    const listaAdmin = await req(BASE, "GET", "/admin/novidades", { cookie: M });
    t("admin lista inclui rascunhos", listaAdmin.status === 200 && listaAdmin.json?.novidades?.length === 3);
  }

  sec("5-6. Autorização");
  {
    const ops = [
      ["POST", "/admin/novidades", { titulo: "x" }],
      ["PATCH", `/admin/novidades/${pub2.id}`, { titulo: "x" }],
      ["POST", `/admin/novidades/${pub2.id}/publicar`],
      ["POST", `/admin/novidades/${pub2.id}/despublicar`],
      ["DELETE", `/admin/novidades/${pub2.id}`],
    ];
    for (const [metodo, path, body] of ops) {
      const r = await req(BASE, metodo, path, { cookie: A, body });
      t(`usuário comum ${metodo} ${path.split("/").pop()} -> 403`, r.status === 403, `status=${r.status}`);
    }
    for (const [metodo, path] of [["GET", "/novidades"], ["GET", "/novidades/nao-lidas"], ["GET", `/novidades/${pub2.id}`], ["POST", `/novidades/${pub2.id}/lida`]]) {
      const r = await req(BASE, metodo, path);
      t(`anônimo ${metodo} ${path} -> 401`, r.status === 401, `status=${r.status}`);
    }
    const rAdmin = await req(BASE, "GET", "/admin/novidades");
    t("anônimo GET /admin/novidades -> 401", rAdmin.status === 401);
  }

  sec("7-8. Rascunho invisível + ordenação");
  {
    // pub1 está em rascunho (despublicada acima)
    const listaA = await req(BASE, "GET", "/novidades", { cookie: A });
    const ids = (listaA.json?.novidades ?? []).map((n) => n.id);
    t("rascunho não aparece para usuário", !ids.includes(pub1.id), ids.join(","));
    const det = await req(BASE, "GET", `/novidades/${pub1.id}`, { cookie: A });
    t("GET detalhe de rascunho -> 404", det.status === 404);
    const lidaRasc = await req(BASE, "POST", `/novidades/${pub1.id}/lida`, { cookie: A, body: { revisao: "x" } });
    t("marcar rascunho como lida -> 404", lidaRasc.status === 404);
    const inexistent = await req(BASE, "POST", "/novidades/id-inexistente/lida", { cookie: A, body: { revisao: "x" } });
    t("marcar publicação inexistente -> 404", inexistent.status === 404);
    const semRev = await req(BASE, "POST", `/novidades/${pub2.id}/lida`, { cookie: A });
    t("marcar sem revisão -> 400", semRev.status === 400);

    // Ordenação determinística: ajusta publicado_em direto no banco
    {
      const w = abrirDb(BANCO);
      w.prepare("update novidades set publicado_em=? where id=?").run(new Date("2026-01-01").getTime(), pub2.id);
      w.prepare("update novidades set publicado_em=? where id=?").run(new Date("2026-03-01").getTime(), pub3.id);
      w.prepare("update novidades set estado='publicada', publicado_em=? where id=?").run(new Date("2026-02-01").getTime(), pub1.id);
      w.close();
    }
    const ord = await req(BASE, "GET", "/novidades", { cookie: A });
    const ordem = (ord.json?.novidades ?? []).map((n) => n.id);
    t("ordena da mais recente para a mais antiga", ordem[0] === pub3.id && ordem[1] === pub1.id && ordem[2] === pub2.id, ordem.join(","));
    // devolve pub1 a rascunho para os próximos cenários
    await req(BASE, "POST", `/admin/novidades/${pub1.id}/despublicar`, { cookie: M });
    {
      const w = abrirDb(BANCO);
      w.prepare("update novidades set publicado_em=? where id=?").run(new Date("2026-01-15").getTime(), pub1.id);
      w.close();
    }
  }

  sec("9-12. Leitura individual e contadores");
  {
    // estado: pub2 e pub3 publicadas; pub1 rascunho
    const antes = await req(BASE, "GET", "/novidades/nao-lidas", { cookie: A });
    t("contador inicial = 2 publicadas", antes.json?.naoLidas === 2, JSON.stringify(antes.json));

    const listaA1 = await req(BASE, "GET", "/novidades", { cookie: A });
    t("listagem não marca como lida (A)", listaA1.json?.novidades?.every((n) => n.lida === false));
    const lidasAposLista = comDb(BANCO, (db) => db.prepare("select count(*) c from novidade_leituras where user_id=?").get(cenario.jogadores.a.id).c);
    t("zero registros de leitura após listagem", lidasAposLista === 0, String(lidasAposLista));

    const marcar = await marcarLida(pub2.id, A);
    t("A abre publicação -> marca lida", marcar.status === 200 && marcar.json?.ok === true);

    const depois = await req(BASE, "GET", "/novidades", { cookie: A });
    const lidaPub2 = depois.json?.novidades?.find((n) => n.id === pub2.id);
    t("publicação aparece como lida para A", lidaPub2?.lida === true);
    t("contador de A cai para 1", depois.json?.naoLidas === 1, String(depois.json?.naoLidas));

    // usuário B não é afetado
    const listaB = await req(BASE, "GET", "/novidades", { cookie: B });
    const lidaPub2B = listaB.json?.novidades?.find((n) => n.id === pub2.id);
    t("leitura de A não altera B", lidaPub2B?.lida === false);
    t("contador de B continua 2", listaB.json?.naoLidas === 2, String(listaB.json?.naoLidas));

    // reabrir não duplica
    await marcarLida(pub2.id, A);
    const duplicatas = comDb(BANCO, (db) => db.prepare("select count(*) c from novidade_leituras where novidade_id=? and user_id=?").get(pub2.id, cenario.jogadores.a.id).c);
    t("reabrir não duplica registro", duplicatas === 1, String(duplicatas));
  }

  sec("13. Persistência após refresh/novo login");
  {
    const cookieA2 = sessao(BANCO, cenario.jogadores.a.id); // "novo login" = nova sessão
    const r = await req(BASE, "GET", "/novidades", { cookie: cookieA2 });
    const lidaPub2 = r.json?.novidades?.find((n) => n.id === pub2.id);
    t("leitura persiste em nova sessão", lidaPub2?.lida === true);
    t("contador persiste", r.json?.naoLidas === 1);
  }

  sec("14-15. Remoção e concorrência");
  {
    // concorrência: 6 marcações simultâneas da pub3 por B (mesma revisão)
    const revPub3 = (await req(BASE, "GET", `/novidades/${pub3.id}`, { cookie: B })).json?.novidade?.revisao;
    await Promise.all(Array.from({ length: 6 }, () => req(BASE, "POST", `/novidades/${pub3.id}/lida`, { cookie: B, body: { revisao: revPub3 } })));
    const regsB = comDb(BANCO, (db) => db.prepare("select count(*) c from novidade_leituras where novidade_id=? and user_id=?").get(pub3.id, cenario.jogadores.b.id).c);
    t("marcações concorrentes não duplicam", regsB === 1, String(regsB));

    const antes = await req(BASE, "GET", "/admin/novidades", { cookie: M });
    const leiturasAntes = antes.json?.novidades?.find((n) => n.id === pub3.id)?.leituras;
    t("admin vê contagem de leituras", leiturasAntes === 1, String(leiturasAntes));

    const del = await req(BASE, "DELETE", `/admin/novidades/${pub3.id}`, { cookie: M });
    t("admin remove publicação", del.status === 200);
    const leiturasDepois = comDb(BANCO, (db) => db.prepare("select count(*) c from novidade_leituras where novidade_id=?").get(pub3.id).c);
    t("leituras removidas em cascata (sem órfãos)", leiturasDepois === 0, String(leiturasDepois));
    const detPub3 = await req(BASE, "GET", `/novidades/${pub3.id}`, { cookie: A });
    t("detalhe de removida -> 404", detPub3.status === 404);
    const listaApos = await req(BASE, "GET", "/novidades", { cookie: B });
    t("removida some da listagem", !(listaApos.json?.novidades ?? []).some((n) => n.id === pub3.id));
  }

  sec("16. Invalidação de leituras por alteração de conteúdo");
  {
    // pub dedicada: A e B leem, conteúdo muda -> ambas voltam a não lida
    const p4 = (await req(BASE, "POST", "/admin/novidades", {
      cookie: M, body: { titulo: "Patch notes v1", conteudo: "versão inicial", estado: "publicada" },
    })).json?.novidade;
    t("pub4 criada publicada", !!p4?.id);
    await marcarLida(p4.id, A);
    await marcarLida(p4.id, B);
    const lidasAntes = comDb(BANCO, (db) => db.prepare("select count(*) c from novidade_leituras where novidade_id=?").get(p4.id).c);
    t("A e B leram pub4", lidasAntes === 2, String(lidasAntes));

    // PATCH que altera título -> invalida
    const ed = await req(BASE, "PATCH", `/admin/novidades/${p4.id}`, { cookie: M, body: { titulo: "Patch notes v1.1" } });
    t("PATCH conteúdo -> leiturasInvalidas=true", ed.json?.leiturasInvalidas === true, JSON.stringify(ed.json).slice(0, 150));
    const lidasDepois = comDb(BANCO, (db) => db.prepare("select count(*) c from novidade_leituras where novidade_id=?").get(p4.id).c);
    t("leituras apagadas após mudança de conteúdo", lidasDepois === 0, String(lidasDepois));
    const listaA = await req(BASE, "GET", "/novidades", { cookie: A });
    t("A vê pub4 como não lida", listaA.json?.novidades?.find((n) => n.id === p4.id)?.lida === false);

    // releem; PATCH sem mudança efetiva -> preserva
    await marcarLida(p4.id, A);
    await marcarLida(p4.id, B);
    const edMesmo = await req(BASE, "PATCH", `/admin/novidades/${p4.id}`, { cookie: M, body: { titulo: "Patch notes v1.1", resumo: null } });
    t("PATCH sem mudança efetiva -> leiturasInvalidas=false", edMesmo.json?.leiturasInvalidas === false);
    const lidasPreservadas = comDb(BANCO, (db) => db.prepare("select count(*) c from novidade_leituras where novidade_id=?").get(p4.id).c);
    t("leituras preservadas sem mudança de conteúdo", lidasPreservadas === 2, String(lidasPreservadas));

    // despublicar + republicar SEM edição -> leituras preservadas
    await req(BASE, "POST", `/admin/novidades/${p4.id}/despublicar`, { cookie: M });
    await req(BASE, "POST", `/admin/novidades/${p4.id}/publicar`, { cookie: M });
    const lidasRep = comDb(BANCO, (db) => db.prepare("select count(*) c from novidade_leituras where novidade_id=?").get(p4.id).c);
    t("republicar sem edição preserva leituras", lidasRep === 2, String(lidasRep));

    // despublicar + EDITAR conteúdo + republicar -> invalida de novo
    await req(BASE, "POST", `/admin/novidades/${p4.id}/despublicar`, { cookie: M });
    const ed2 = await req(BASE, "PATCH", `/admin/novidades/${p4.id}`, { cookie: M, body: { conteudo: "conteúdo revisado" } });
    t("edição em rascunho também invalida", ed2.json?.leiturasInvalidas === true);
    await req(BASE, "POST", `/admin/novidades/${p4.id}/publicar`, { cookie: M });
    const lidasFim = comDb(BANCO, (db) => db.prepare("select count(*) c from novidade_leituras where novidade_id=?").get(p4.id).c);
    t("republicada editada volta a não lida", lidasFim === 0, String(lidasFim));
  }

  sec("17. Idempotência de publicação");
  {
    const p5 = (await req(BASE, "POST", "/admin/novidades", {
      cookie: M, body: { titulo: "Idempotente", estado: "rascunho" },
    })).json?.novidade;
    const pub1r = await req(BASE, "POST", `/admin/novidades/${p5.id}/publicar`, { cookie: M });
    const data1 = pub1r.json?.novidade?.publicadoEm;
    t("primeira publicação define data", !!data1);
    await new Promise((r) => setTimeout(r, 30));
    const pub2r = await req(BASE, "POST", `/admin/novidades/${p5.id}/publicar`, { cookie: M });
    t("segunda publicação mantém a mesma data", pub2r.json?.novidade?.publicadoEm === data1, `${pub2r.json?.novidade?.publicadoEm} vs ${data1}`);
    // ordem da listagem estável
    const ordAntes = (await req(BASE, "GET", "/novidades", { cookie: A })).json?.novidades?.map((n) => n.id);
    await req(BASE, "POST", `/admin/novidades/${p5.id}/publicar`, { cookie: M });
    const ordDepois = (await req(BASE, "GET", "/novidades", { cookie: A })).json?.novidades?.map((n) => n.id);
    t("ordenação inalterada após republicação", JSON.stringify(ordAntes) === JSON.stringify(ordDepois));
    // auditoria: apenas UMA transição fictícia não pode existir
    const audits = comDb(BANCO, (db) => db.prepare("select count(*) c from audit_logs where action='novidade.publicada' and json_extract(detail,'$.novidadeId')=?").get(p5.id).c);
    t("auditoria registra uma única publicação", audits === 1, String(audits));
    // PATCH repetindo estado publicada também não move a data
    const patchRep = await req(BASE, "PATCH", `/admin/novidades/${p5.id}`, { cookie: M, body: { estado: "publicada" } });
    t("PATCH estado=publicada repetido mantém data", patchRep.json?.novidade?.publicadoEm === data1);
    // despublicar duas vezes: segunda é no-op sem auditoria extra
    await req(BASE, "POST", `/admin/novidades/${p5.id}/despublicar`, { cookie: M });
    await req(BASE, "POST", `/admin/novidades/${p5.id}/despublicar`, { cookie: M });
    const auditsDes = comDb(BANCO, (db) => db.prepare("select count(*) c from audit_logs where action='novidade.despublicada' and json_extract(detail,'$.novidadeId')=?").get(p5.id).c);
    t("despublicar duplicado não duplica auditoria", auditsDes === 1, String(auditsDes));
  }

  sec("18. Leitura vinculada à revisão exibida");
  {
    const p6 = (await req(BASE, "POST", "/admin/novidades", {
      cookie: M, body: { titulo: "Com revisão", conteudo: "v1", estado: "publicada" },
    })).json?.novidade;
    // usuário obtém a listagem (revisão R1)
    const listaAntiga = (await req(BASE, "GET", "/novidades", { cookie: A })).json?.novidades?.find((n) => n.id === p6.id);
    const revAntiga = listaAntiga?.revisao;
    t("listagem expõe token de revisão", typeof revAntiga === "string" && revAntiga.length > 0, String(revAntiga));

    // admin altera o conteúdo -> leituras invalidadas e revisão muda
    await req(BASE, "PATCH", `/admin/novidades/${p6.id}`, { cookie: M, body: { conteudo: "v2 editado" } });
    const listaNova = (await req(BASE, "GET", "/novidades", { cookie: A })).json?.novidades?.find((n) => n.id === p6.id);
    t("revisão muda após edição de conteúdo", listaNova?.revisao !== revAntiga, `${revAntiga} -> ${listaNova?.revisao}`);

    // aba antiga tenta marcar com a revisão velha -> rejeitada
    const velha = await req(BASE, "POST", `/novidades/${p6.id}/lida`, { cookie: A, body: { revisao: revAntiga } });
    t("revisão desatualizada -> 409", velha.status === 409, `status=${velha.status}`);
    const regs = comDb(BANCO, (db) => db.prepare("select count(*) c from novidade_leituras where novidade_id=? and user_id=?").get(p6.id, cenario.jogadores.a.id).c);
    t("nenhuma leitura indevida registrada", regs === 0, String(regs));

    // revisão inventada também é rejeitada
    const fake = await req(BASE, "POST", `/novidades/${p6.id}/lida`, { cookie: A, body: { revisao: "deadbeefdeadbeef" } });
    t("revisão inexistente -> 409", fake.status === 409);

    // usuário atualiza (nova revisão) e marca a versão atual -> ok
    const atual = await marcarLida(p6.id, A);
    t("versão atual marca como lida", atual.status === 200 && atual.json?.ok === true);
    const listaFinal = (await req(BASE, "GET", "/novidades", { cookie: A })).json?.novidades?.find((n) => n.id === p6.id);
    t("publicação aparece lida após atualização", listaFinal?.lida === true);
  }

  sec("19. Normalização de resumo/versão persistida");
  {
    // campos null: espaços/não-preenchimento NÃO podem gerar "alteração"
    const p7 = (await req(BASE, "POST", "/admin/novidades", {
      cookie: M, body: { titulo: "Normalização", estado: "publicada" },
    })).json?.novidade;
    await marcarLida(p7.id, A);

    const edEspacoV = await req(BASE, "PATCH", `/admin/novidades/${p7.id}`, { cookie: M, body: { versao: "   " } });
    t("versao null->espaços: sem invalidação", edEspacoV.json?.leiturasInvalidas === false);
    t("versao espaços persistida como null", edEspacoV.json?.novidade?.versao === null, JSON.stringify(edEspacoV.json?.novidade?.versao));

    const edEspacoR = await req(BASE, "PATCH", `/admin/novidades/${p7.id}`, { cookie: M, body: { resumo: "   " } });
    t("resumo null->espaços: sem invalidação", edEspacoR.json?.leiturasInvalidas === false);
    t("resumo espaços persistido como null", edEspacoR.json?.novidade?.resumo === null);

    // preenchido -> vazio MUDA o exibido -> invalida
    await req(BASE, "PATCH", `/admin/novidades/${p7.id}`, { cookie: M, body: { versao: "1.0", resumo: "texto" } });
    await marcarLida(p7.id, A);
    const edEsvazia = await req(BASE, "PATCH", `/admin/novidades/${p7.id}`, { cookie: M, body: { resumo: null, versao: "" } });
    t("preenchido->vazio invalida leituras", edEsvazia.json?.leiturasInvalidas === true);
    t("valores esvaziados persistem null", edEsvazia.json?.novidade?.resumo === null && edEsvazia.json?.novidade?.versao === null);

    // PATCH repetido com os mesmos valores normalizados -> preserva
    await marcarLida(p7.id, A);
    const edRep1 = await req(BASE, "PATCH", `/admin/novidades/${p7.id}`, { cookie: M, body: { resumo: "  ", versao: " " } });
    const edRep2 = await req(BASE, "PATCH", `/admin/novidades/${p7.id}`, { cookie: M, body: { resumo: null, versao: null } });
    t("PATCH normalizado repetido não invalida", edRep1.json?.leiturasInvalidas === false && edRep2.json?.leiturasInvalidas === false);
    const leiturasFim = comDb(BANCO, (db) => db.prepare("select count(*) c from novidade_leituras where novidade_id=?").get(p7.id).c);
    t("leituras preservadas no ciclo idempotente", leiturasFim === 1, String(leiturasFim));

    // criação já normaliza: versao " " não vira selo "v "
    const p8 = (await req(BASE, "POST", "/admin/novidades", {
      cookie: M, body: { titulo: "Versão espaços", versao: "  ", resumo: "   ", estado: "publicada" },
    })).json?.novidade;
    t("criação normaliza versao/resumo vazios", p8?.versao === null && p8?.resumo === null, JSON.stringify({ v: p8?.versao, r: p8?.resumo }));
  }

  sec("20. Registros legados com espaços em resumo/versao");
  {
    // simula linha gravada antes da normalização: versao " 1.0 " com leitura
    const p9 = (await req(BASE, "POST", "/admin/novidades", {
      cookie: M, body: { titulo: "Legado espaços", versao: "1.0", resumo: "res", estado: "publicada" },
    })).json?.novidade;
    const wdb = abrirDb(BANCO);
    wdb.prepare(`update novidades set versao=' 1.0 ', resumo='  res  ' where id=?`).run(p9.id);
    wdb.close();
    const revAntes = (await req(BASE, "GET", `/novidades/${p9.id}`, { cookie: A })).json?.novidade?.revisao;
    await marcarLida(p9.id, A);
    t("leitura registrada sobre valor legado", comDb(BANCO, (db) => db.prepare("select count(*) c from novidade_leituras where novidade_id=?").get(p9.id).c) === 1);

    // PATCH com o MESMO texto com espaços: normaliza p/ "1.0" -> persistido muda -> invalida
    const edV = await req(BASE, "PATCH", `/admin/novidades/${p9.id}`, { cookie: M, body: { versao: " 1.0 " } });
    t("legado versao: leiturasInvalidas=true", edV.json?.leiturasInvalidas === true, JSON.stringify(edV.json).slice(0, 140));
    t("versao persistida normalizada", edV.json?.novidade?.versao === "1.0", JSON.stringify(edV.json?.novidade?.versao));
    t("leitura legada removida", comDb(BANCO, (db) => db.prepare("select count(*) c from novidade_leituras where novidade_id=?").get(p9.id).c) === 0);
    const revDepois = (await req(BASE, "GET", `/novidades/${p9.id}`, { cookie: A })).json?.novidade?.revisao;
    t("revisao mudou após normalização do legado", revDepois !== revAntes, `${revAntes} -> ${revDepois}`);

    // repete para resumo: volta a sujar no banco, lê, PATCH com espaços
    const wdb2 = abrirDb(BANCO);
    wdb2.prepare(`update novidades set resumo='  res  ' where id=?`).run(p9.id);
    wdb2.close();
    await marcarLida(p9.id, A);
    const edR = await req(BASE, "PATCH", `/admin/novidades/${p9.id}`, { cookie: M, body: { resumo: "  res  " } });
    t("legado resumo: leiturasInvalidas=true", edR.json?.leiturasInvalidas === true);
    t("resumo persistido normalizado", edR.json?.novidade?.resumo === "res", JSON.stringify(edR.json?.novidade?.resumo));
    t("leitura de resumo removida", comDb(BANCO, (db) => db.prepare("select count(*) c from novidade_leituras where novidade_id=?").get(p9.id).c) === 0);

    // banco já null + PATCH com espaços continua sem invalidar
    await marcarLida(p9.id, A);
    const edNull = await req(BASE, "PATCH", `/admin/novidades/${p9.id}`, { cookie: M, body: { resumo: "   " } });
    // resumo está "res" -> "   " esvazia = mudança real -> invalida; testar null->espaços:
    const p10 = (await req(BASE, "POST", "/admin/novidades", {
      cookie: M, body: { titulo: "Null estável", estado: "publicada" },
    })).json?.novidade;
    await marcarLida(p10.id, A);
    const edNull2 = await req(BASE, "PATCH", `/admin/novidades/${p10.id}`, { cookie: M, body: { resumo: "  ", versao: " " } });
    t("null->espaços segue sem invalidar", edNull2.json?.leiturasInvalidas === false);
    t("resumo 'res'->espaços invalida (mudança real)", edNull.json?.leiturasInvalidas === true);
  }

  sec("Validações e integridade extra");
  {
    const vazio = await req(BASE, "POST", "/admin/novidades", { cookie: M, body: { titulo: "" } });
    t("título vazio rejeitado", vazio.status === 400);
    const catRuim = await req(BASE, "POST", "/admin/novidades", { cookie: M, body: { titulo: "x", categoria: "invalida" } });
    t("categoria inválida rejeitada", catRuim.status === 400);
    const estRuim = await req(BASE, "POST", "/admin/novidades", { cookie: M, body: { titulo: "x", estado: "arquivada" } });
    t("estado inválido rejeitado", estRuim.status === 400);
    const naoExiste = await req(BASE, "PATCH", "/admin/novidades/id-falso", { cookie: M, body: { titulo: "x" } });
    t("PATCH inexistente -> 404", naoExiste.status === 404);
    const naoExiste2 = await req(BASE, "DELETE", "/admin/novidades/id-falso", { cookie: M });
    t("DELETE inexistente -> 404", naoExiste2.status === 404);
    // integridade referencial: leitura de usuário removido cai em cascata
    const uidTmp = crypto.randomUUID();
    {
      const w = abrirDb(BANCO);
      const agora = Date.now();
      w.prepare("insert into users (id,username,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,0,'ativo',?,?)")
        .run(uidTmp, "tmp_leitura", "x", agora, agora);
      w.prepare("insert into novidade_leituras (id,novidade_id,user_id,lida_em) values (?,?,?,?)")
        .run(crypto.randomUUID(), pub2.id, uidTmp, agora);
      w.close();
    }
    {
      const w = abrirDb(BANCO);
      w.prepare("delete from users where id=?").run(uidTmp);
      w.close();
    }
    const orfaos = comDb(BANCO, (db) => db.prepare("select count(*) c from novidade_leituras where user_id=?").get(uidTmp).c);
    t("leitura de usuário excluído cai em cascata", orfaos === 0, String(orfaos));
  }
} catch (e) {
  fail++;
  console.log("  FALHOU exceção:", String(e).slice(0, 600));
} finally {
  await encerrarServidor(proc);
}

// ---------- migration em banco existente (schema até 0017 + dados) ----------
sec("Migration em banco existente preserva dados");
{
  const RAIZ2 = dirTeste("novidades-upgrade");
  try {
    const ANTIGAS = join(RAIZ2, "migrations-0017");
    mkdirSync(join(ANTIGAS, "meta"), { recursive: true });
    const journal = JSON.parse(readFileSync(join(MIGRATIONS, "meta/_journal.json"), "utf8"));
    const antigas = journal.entries.filter((e) => parseInt(e.tag.slice(0, 4), 10) <= parseInt(ULTIMA_MIGRACAO_ANTIGA, 10));
    for (const e of antigas) cpSync(join(MIGRATIONS, `${e.tag}.sql`), join(ANTIGAS, `${e.tag}.sql`));
    writeFileSync(join(ANTIGAS, "meta/_journal.json"), JSON.stringify({ ...journal, entries: antigas }));

    const BANCO_VELHO = join(RAIZ2, "banco", "mestre-rpg.db");
    mkdirSync(dirname(BANCO_VELHO), { recursive: true });
    {
      const sqlite = new Database(BANCO_VELHO);
      sqlite.pragma("journal_mode = WAL");
      const db = drizzle(sqlite);
      await migrate(db, { migrationsFolder: ANTIGAS });
      sqlite.close();
    }
    const uid = crypto.randomUUID();
    {
      const db = new Database(BANCO_VELHO);
      const agora = Date.now();
      db.prepare("insert into users (id,username,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,1,'ativo',?,?)")
        .run(uid, "admin_legado", "x", agora, agora);
      db.prepare("insert into campaigns (id,name,status,owner_id,settings,created_at,updated_at) values (?,?,?,?,?,?,?)")
        .run(crypto.randomUUID(), "Campanha Legada", "andamento", uid, "{}", agora, agora);
      db.close();
    }
    const antes = comDb(BANCO_VELHO, (db) => ({
      users: db.prepare("select count(*) c from users").get().c,
      campaigns: db.prepare("select count(*) c from campaigns").get().c,
    }));

    const mig = spawnSync("node", [MIGRADOR], { env: { ...process.env, MESTRE_BANCO: BANCO_VELHO }, encoding: "utf8" });
    t("migrate em banco existente -> exit 0", mig.status === 0, (mig.stderr ?? "").slice(-300));

    const db2 = new Database(BANCO_VELHO);
    const ts = db2.prepare("select name from sqlite_master where type='table'").all().map((r) => r.name);
    t("novidades criadas no upgrade", ts.includes("novidades") && ts.includes("novidade_leituras"));
    t("dados preservados", db2.prepare("select count(*) c from users").get().c === antes.users && db2.prepare("select count(*) c from campaigns").get().c === antes.campaigns);

    const anuncio = db2.prepare("select titulo, versao, categoria, estado, publicado_em from novidades where id=?").get(ID_NOVIDADE_1005);
    t("migration 0028 publica a correção v1.0.5 na Central de Novidades",
      anuncio?.versao === "1.0.5" && anuncio?.categoria === "correcao" && anuncio?.estado === "publicada" && !!anuncio?.publicado_em,
      JSON.stringify(anuncio));

    // A instrução de seed também é segura em reexecução: o ID estável e
    // INSERT OR IGNORE impedem uma segunda publicação duplicada.
    const anuncioXp = db2.prepare("select titulo, versao, categoria, estado, publicado_em from novidades where id=?").get(ID_NOVIDADE_XP_1005);
    t("migration 0029 publica integridade XP v1.0.5 na Central",
      anuncioXp?.versao === "1.0.5" && anuncioXp?.categoria === "correcao" && anuncioXp?.estado === "publicada" && !!anuncioXp?.publicado_em,
      JSON.stringify(anuncioXp));

    const anuncioDiario = db2.prepare("select titulo, versao, categoria, estado, publicado_em from novidades where id=?").get(ID_NOVIDADE_DIARIO_1006);
    t("migration 0030 publica a correção do Diário v1.0.6 na Central",
      anuncioDiario?.versao === "1.0.6" && anuncioDiario?.categoria === "correcao" && anuncioDiario?.estado === "publicada" && !!anuncioDiario?.publicado_em,
      JSON.stringify(anuncioDiario));

    const anuncio1007 = db2.prepare("select titulo, versao, categoria, estado, publicado_em from novidades where id=?").get(ID_NOVIDADE_1007);
    t("migration 0031 publica Patrimônio+Régua v1.0.7 na Central",
      anuncio1007?.versao === "1.0.7" && anuncio1007?.categoria === "novidade" && anuncio1007?.estado === "publicada" && !!anuncio1007?.publicado_em,
      JSON.stringify(anuncio1007));

    const anuncio1008 = db2.prepare("select titulo, versao, categoria, estado, publicado_em from novidades where id=?").get(ID_NOVIDADE_1008);
    t("migration 0033 publica Pontos de Sangue + VTT v1.0.8 na Central",
      anuncio1008?.versao === "1.0.8" && anuncio1008?.categoria === "novidade" && anuncio1008?.estado === "publicada" && !!anuncio1008?.publicado_em,
      JSON.stringify(anuncio1008));

    const anuncioAuto = db2.prepare("select titulo, versao, categoria, estado, publicado_em from novidades where id=?").get(ID_NOVIDADE_AUTO_1006);
    t("migration 0034 publica Atualização automática v1.0.6 na Central",
      anuncioAuto?.versao === "1.0.6" && anuncioAuto?.categoria === "novidade" && anuncioAuto?.estado === "publicada" && !!anuncioAuto?.publicado_em,
      JSON.stringify(anuncioAuto));

    const anuncio1009 = db2.prepare("select titulo, versao, categoria, estado, publicado_em from novidades where id=?").get(ID_NOVIDADE_1009);
    t("migration 0035 publica a consolidação v1.0.9 na Central",
      anuncio1009?.versao === "1.0.9" && anuncio1009?.categoria === "novidade" && anuncio1009?.estado === "publicada" && !!anuncio1009?.publicado_em,
      JSON.stringify(anuncio1009));

    const anuncio1100 = db2.prepare("select titulo, versao, categoria, estado, publicado_em from novidades where id=?").get(ID_NOVIDADE_1100);
    t("migration 0038 publica Internet e comércio v1.1.0 na Central",
      anuncio1100?.versao === "1.1.0" && anuncio1100?.categoria === "novidade" && anuncio1100?.estado === "publicada" && !!anuncio1100?.publicado_em,
      JSON.stringify(anuncio1100));

    const anuncio112 = db2.prepare("select titulo, versao, categoria, estado, publicado_em from novidades where id=?").get(ID_NOVIDADE_112);
    t("migration 0050 publica Internet pública v1.1.2 na Central",
      anuncio112?.versao === "1.1.2" && anuncio112?.categoria === "novidade" && anuncio112?.estado === "publicada" && !!anuncio112?.publicado_em,
      JSON.stringify(anuncio112));

    const anuncio113 = db2.prepare("select titulo, versao, categoria, estado, publicado_em from novidades where id=?").get(ID_NOVIDADE_113);
    t("migration 0074 publica território/fiscal/folha/imóveis v1.1.3 na Central",
      anuncio113?.versao === "1.1.3" && anuncio113?.categoria === "novidade" && anuncio113?.estado === "publicada" && !!anuncio113?.publicado_em,
      JSON.stringify(anuncio113));

    db2.exec(readFileSync(join(MIGRATIONS, "0028_release_1005_campaign_substitution_news.sql"), "utf8"));
    db2.exec(readFileSync(join(MIGRATIONS, "0029_release_1005_xp_import_integrity_news.sql"), "utf8"));
    db2.exec(readFileSync(join(MIGRATIONS, "0030_release_1006_diario_permissoes_news.sql"), "utf8"));
    db2.exec(readFileSync(join(MIGRATIONS, "0031_release_1007_patrimonio_regua_news.sql"), "utf8"));
    db2.exec(readFileSync(join(MIGRATIONS, "0033_release_1008_pontos_sangue_vtt_news.sql"), "utf8"));
    db2.exec(readFileSync(join(MIGRATIONS, "0034_release_1006_auto_update_news.sql"), "utf8"));
    db2.exec(readFileSync(join(MIGRATIONS, "0035_release_1009_stabilizacao_news.sql"), "utf8"));
    db2.exec(readFileSync(join(MIGRATIONS, "0038_release_110_internet_comercio_news.sql"), "utf8"));
    db2.exec(readFileSync(join(MIGRATIONS, "0050_release_112_publica_news.sql"), "utf8"));
    db2.exec(readFileSync(join(MIGRATIONS, "0093_release_113_publica_news.sql"), "utf8"));
    db2.exec(readFileSync(join(MIGRATIONS, "0093_release_113_publica_news.sql"), "utf8"));
    const quantidadeAnuncios = db2.prepare("select count(*) c from novidades where id=?").get(ID_NOVIDADE_1005).c;
    const quantidadeXp = db2.prepare("select count(*) c from novidades where id=?").get(ID_NOVIDADE_XP_1005).c;
    const quantidadeDiario = db2.prepare("select count(*) c from novidades where id=?").get(ID_NOVIDADE_DIARIO_1006).c;
    const quantidade1007 = db2.prepare("select count(*) c from novidades where id=?").get(ID_NOVIDADE_1007).c;
    const quantidade1008 = db2.prepare("select count(*) c from novidades where id=?").get(ID_NOVIDADE_1008).c;
    const quantidadeAuto = db2.prepare("select count(*) c from novidades where id=?").get(ID_NOVIDADE_AUTO_1006).c;
    const quantidade1009 = db2.prepare("select count(*) c from novidades where id=?").get(ID_NOVIDADE_1009).c;
    const quantidade1100 = db2.prepare("select count(*) c from novidades where id=?").get(ID_NOVIDADE_1100).c;
    const quantidade112 = db2.prepare("select count(*) c from novidades where id=?").get(ID_NOVIDADE_112).c;
    const quantidade113 = db2.prepare("select count(*) c from novidades where id=?").get(ID_NOVIDADE_113).c;
    t("seeds da Central de Novidades são idempotentes", quantidadeAnuncios === 1 && quantidadeXp === 1 && quantidadeDiario === 1 && quantidade1007 === 1 && quantidade1008 === 1 && quantidadeAuto === 1 && quantidade1009 === 1 && quantidade1100 === 1 && quantidade112 === 1 && quantidade113 === 1,
      `campanha=${quantidadeAnuncios} xp=${quantidadeXp} diario=${quantidadeDiario} v1007=${quantidade1007} v1008=${quantidade1008} auto=${quantidadeAuto} v1009=${quantidade1009} v1100=${quantidade1100} v112=${quantidade112} v113=${quantidade113}`);
    db2.close();
  } finally {
    limparDir(RAIZ2);
  }
}

limparDir(DIR);
console.log(`\n==== novidades: ${pass} ok, ${fail} falhas ====`);
process.exit(fail ? 1 : 0);

