// P1-2 (#411) — trilha civil imutável (desenho corrigido TG+GerExec
// 7260932015): triggers persistentes + trilha_controle no schema main.
// Prova: UPDATE/DELETE direto abortam; INSERT segue; bypass só dentro
// de UMA tx autorizada; UPDATE jamais tem bypass; delete de personagem
// preserva a trilha (referência suave — FK SET NULL removida); bypass
// residual no boot aborta o servidor.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("trilha-imutavel");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

const abortaTrilha = (fn) => {
  try { fn(); return null; } catch (e) { return String(e?.message ?? e); }
};

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores, novoPersonagem, membMestre } = c;
  const j1 = jogadores.jogador1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  // ---------- Semeadura: eventos reais via API ----------
  sec("Semeadura — eventos civis via API");
  const charJ1 = novoPersonagem(j1.membershipId, "Titular Trilha");
  let r = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: charJ1, nomeCivil: "Titular Trilha", nomeSocial: "TT" } });
  t("civil.criar via API → 201", r.status === 201, JSON.stringify(r.json));
  const charDel = novoPersonagem(j1.membershipId, "Personagem Excluído");
  r = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: charDel, nomeCivil: "Vai Sumir" } });
  t("segundo civil.criar → 201", r.status === 201);
  r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Terra Trilha", slug: "terra-trilha" } });
  t("territorio.criar → 201", r.status === 201);

  const db = abrirDb(BANCO);
  const eventos = () => db.prepare("SELECT id, acao, character_id FROM civil_registry_events WHERE campaign_id = ?").all(campId);
  t("trilha tem eventos semeados", eventos().length >= 3, `n=${eventos().length}`);
  const bypassAtual = () => db.prepare("SELECT bypass FROM trilha_controle WHERE id = 1").get()?.bypass;
  t("trilha_controle existe com bypass=0", bypassAtual() === 0, `bypass=${bypassAtual()}`);

  // ---------- Imutabilidade direta ----------
  sec("Triggers — UPDATE/DELETE direto abortam");
  const evId = eventos()[0].id;
  let msg = abortaTrilha(() => db.prepare("UPDATE civil_registry_events SET acao='hack' WHERE id=?").run(evId));
  t("UPDATE direto → trilha_imutavel", /trilha_imutavel/.test(msg ?? ""), msg);
  msg = abortaTrilha(() => db.prepare("DELETE FROM civil_registry_events WHERE id=?").run(evId));
  t("DELETE direto → trilha_imutavel", /trilha_imutavel/.test(msg ?? ""), msg);
  msg = abortaTrilha(() => db.prepare("DELETE FROM civil_registry_events WHERE campaign_id=?").run(campId));
  t("DELETE em massa direto → trilha_imutavel", /trilha_imutavel/.test(msg ?? ""), msg);
  // INSERT segue livre (append-only ≠ imutável à inserção)
  db.prepare("INSERT INTO civil_registry_events (id, campaign_id, acao, entidade, entidade_id, created_at) VALUES (?, ?, 'teste.insert', 'civil_record', 'x', ?)")
    .run(crypto.randomUUID(), campId, Date.now());
  t("INSERT normal → ok", eventos().some((e) => e.acao === "teste.insert"));
  // evento semeado intacto após tentativas
  t("evento original preservado (acao/character_id)", eventos().some((e) => e.id === evId), "");

  // ---------- Endurecimento P2 (TG 7261441300 / Dono 7261496678) ----------
  sec("trilha_controle — a própria linha de controle é intocável");
  msg = abortaTrilha(() => db.prepare("DELETE FROM trilha_controle WHERE id=1").run());
  t("DELETE da linha de controle → trilha_controle_imutavel", /trilha_controle_imutavel/.test(msg ?? ""), msg);
  msg = abortaTrilha(() => db.prepare("UPDATE trilha_controle SET bypass=5 WHERE id=1").run());
  t("bypass fora de {0,1} → CHECK rejeita (flag anômala impossível)", msg !== null, msg ?? "passou");
  msg = abortaTrilha(() => db.prepare("INSERT INTO trilha_controle (id,bypass) VALUES (2,0)").run());
  t("segunda linha de controle → CHECK id=1 rejeita", msg !== null, msg ?? "passou");
  t("linha de controle intacta", bypassAtual() === 0, `bypass=${bypassAtual()}`);

  // ---------- Bypass: só dentro de UMA tx ----------
  sec("Bypass — escopo de tx única");
  // UPDATE NUNCA tem bypass — mesmo com bypass=1 na tx, aborta
  msg = abortaTrilha(() => db.transaction(() => {
    db.prepare("UPDATE trilha_controle SET bypass=1 WHERE id=1").run();
    db.prepare("UPDATE civil_registry_events SET acao='hack2' WHERE id=?").run(evId);
  })());
  t("UPDATE com bypass=1 na tx → ainda aborta (append-only total)", /trilha_imutavel/.test(msg ?? ""), msg);
  t("bypass voltou a 0 após rollback da tx", bypassAtual() === 0, `bypass=${bypassAtual()}`);
  // DELETE com bypass em tx única funciona e bypass não vaza
  const totalAntes = eventos().length;
  db.transaction(() => {
    db.prepare("UPDATE trilha_controle SET bypass=1 WHERE id=1").run();
    db.prepare("DELETE FROM civil_registry_events WHERE campaign_id=? AND acao='teste.insert'").run(campId);
    db.prepare("UPDATE trilha_controle SET bypass=0 WHERE id=1").run();
  })();
  t("DELETE autorizado em tx única → ok", eventos().length === totalAntes - 1, `n=${eventos().length}`);
  t("bypass=0 após commit do bypass", bypassAtual() === 0);
  // conexão "externa" (outra instância do arquivo) segue bloqueada —
  // bypass uncommitted nunca existiu para ela; aqui simulamos com nova
  // conexão após commit: bypass=0 commitado ⇒ bloqueado.
  const db2 = abrirDb(BANCO);
  msg = abortaTrilha(() => db2.prepare("DELETE FROM civil_registry_events WHERE id=?").run(evId));
  db2.close();
  t("DELETE em 2ª conexão após bypass commitado → segue bloqueado", /trilha_imutavel/.test(msg ?? ""), msg);

  // ---------- Referência suave: delete de entidade preserva a trilha ----------
  sec("FK soft-ref — exclusão de personagem não reescreve a trilha");
  const evCharDel = db.prepare("SELECT id, character_id FROM civil_registry_events WHERE campaign_id=? AND character_id=? AND acao='civil.criar'").get(campId, charDel);
  t("evento do personagem-a-excluir existe", !!evCharDel);
  // exclusão física via API (mestre) — antes do P1-2, ON DELETE SET NULL
  // dispararia UPDATE na trilha e o trigger abortaria a operação.
  r = await req(BASE, "DELETE", `/characters/${charDel}`, { cookie: cookieMestre });
  t("DELETE /characters do titular de evento civil → sucesso", r.status === 200, `${r.status} ${JSON.stringify(r.json)}`);
  const evApos = db.prepare("SELECT character_id FROM civil_registry_events WHERE id=?").get(evCharDel.id);
  t("trilha preserva character_id histórico (sem SET NULL)", evApos?.character_id === charDel, JSON.stringify(evApos));

  // ---------- Boot assert: bypass residual aborta ----------
  sec("Boot assert — bypass residual é estado corrompido");
  await encerrarServidor(proc);
  db.prepare("UPDATE trilha_controle SET bypass=1 WHERE id=1").run();
  const PORTA2 = await portaLivre();
  const proc2 = subirServidor(PORTA2, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  const saida = await new Promise((res) => {
    const timer = setTimeout(() => res({ timeout: true }), 20000);
    proc2.on("exit", (code) => { clearTimeout(timer); res({ code, err: proc2.mestreSaida?.err ?? "" }); });
  });
  t("servidor aborta o boot com bypass=1", saida.code !== 0 && saida.code !== null && /trilha|bypass/i.test(saida.err ?? ""), JSON.stringify(saida).slice(0, 300));
  if (proc2.exitCode === null) { try { proc2.kill("SIGKILL"); } catch { } }
  db.prepare("UPDATE trilha_controle SET bypass=0 WHERE id=1").run();

  // P2: linha de controle AUSENTE também é estado corrompido — o trigger
  // impede o delete legítimo; para simular o estado (restore antigo,
  // intervenção manual) é preciso removê-lo primeiro.
  db.prepare("DROP TRIGGER trilha_controle_no_delete").run();
  db.prepare("DELETE FROM trilha_controle WHERE id=1").run();
  const PORTA3 = await portaLivre();
  const proc3 = subirServidor(PORTA3, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  const saida3 = await new Promise((res) => {
    const timer = setTimeout(() => res({ timeout: true }), 20000);
    proc3.on("exit", (code) => { clearTimeout(timer); res({ code, err: proc3.mestreSaida?.err ?? "" }); });
  });
  t("servidor aborta o boot sem a linha singleton", saida3.code !== 0 && saida3.code !== null && /trilha/i.test(saida3.err ?? ""), JSON.stringify(saida3).slice(0, 300));
  if (proc3.exitCode === null) { try { proc3.kill("SIGKILL"); } catch { } }
  // repõe o estado são para não contaminar o finally
  db.prepare("INSERT INTO trilha_controle (id,bypass) VALUES (1,0)").run();
  db.prepare("CREATE TRIGGER trilha_controle_no_delete BEFORE DELETE ON trilha_controle BEGIN SELECT RAISE(ABORT, 'trilha_controle_imutavel'); END").run();

  // Re-revisão TG: tabela trilha_controle INTEIRAMENTE ausente também é
  // fail-closed — sem ela os triggers da trilha ficam sem a flag de
  // bypass e o assert não pode assumir "pré-migration" num servidor já
  // migrado. DROP TABLE remove junto o trigger trilha_controle_no_delete.
  db.prepare("DROP TABLE trilha_controle").run();
  const PORTA4 = await portaLivre();
  const proc4 = subirServidor(PORTA4, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  const saida4 = await new Promise((res) => {
    const timer = setTimeout(() => res({ timeout: true }), 20000);
    proc4.on("exit", (code) => { clearTimeout(timer); res({ code, err: proc4.mestreSaida?.err ?? "" }); });
  });
  t("servidor aborta o boot sem a tabela trilha_controle", saida4.code !== 0 && saida4.code !== null && /trilha_controle/.test(saida4.err ?? ""), JSON.stringify(saida4).slice(0, 300));
  if (proc4.exitCode === null) { try { proc4.kill("SIGKILL"); } catch { } }
  // repõe para higiene do banco do teste (civil_events_no_delete
  // referencia trilha_controle no WHEN — recriar antes de qualquer uso)
  db.prepare("CREATE TABLE trilha_controle (id integer PRIMARY KEY NOT NULL CHECK (id = 1), bypass integer DEFAULT false NOT NULL CHECK (bypass IN (0, 1)))").run();
  db.prepare("INSERT INTO trilha_controle (id,bypass) VALUES (1,0)").run();
  db.prepare("CREATE TRIGGER trilha_controle_no_delete BEFORE DELETE ON trilha_controle BEGIN SELECT RAISE(ABORT, 'trilha_controle_imutavel'); END").run();
  db.close();

} finally {
  try { await encerrarServidor(proc); } catch { }
  limparDir(DIR);
}

console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
