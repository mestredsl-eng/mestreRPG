// FILHO — reprodução do P2 cursor acentuado (Dono 7277802619) na PR #452.
// Pagina o diretório com limite pequeno sobre nomes pt-BR e verifica
// que TODOS os habitantes aparecem exatamente uma vez (sem pulo/dup).
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };

const DIR = dirTeste("411-diretorio-cursor-acento");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;
const comDb = (fn) => { const db = abrirDb(BANCO); try { return fn(db); } finally { db.close(); } };

const NOMES = [
  "Ana Clara", "Bruno", "Érica Silva", "Fernanda", "Índio Tupã",
  "João", "Ótimo Lance", "Paulo", "Úrsula", "Zuleica", "Érica Souza",
];

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre } = c;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  // Lote de NPCs + força nomes acentuados controlados via SQL
  const rl = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { requestId: crypto.randomUUID(), perfil: "cidadao", quantidade: NOMES.length, blocoTamanho: 50 } });
  const lid = rl.json?.lote?.id ?? rl.json?.loteId ?? rl.json?.id;
  await R("POST", `/npc/lotes/${lid}/commit`, { cookie: cookieMestre, body: {} });
  const itens = comDb((db) => db.prepare(
    "select character_id id, civil_record_id civil from npc_lote_itens where lote_id=? and character_id is not null order by rowid",
  ).all(lid));
  const ids = itens.map((x) => x.id);
  t("NPCs materializados", ids.length === NOMES.length, `${ids.length}`);

  // Garante flag de diretório visível + nomes controlados (sem civil ativo → characters.name vale)
  const upd = abrirDb(BANCO);
  const stmtC = upd.prepare("update characters set name=?, data=json_set(coalesce(data,'{}'),'$.\"__npcDiretorio\".visivel', json('true')) where id=?");
  const stmtV = upd.prepare("update civil_records set nome_civil=? where id=?");
  itens.forEach((it, i) => { stmtC.run(NOMES[i], it.id); if (it.civil) stmtV.run(NOMES[i], it.civil); });
  upd.close();

  // Pagina limite=2 até esgotar cursor
  const vistos = new Map();
  let cursor = null, paginas = 0;
  for (let i = 0; i < 20; i++) {
    const q = `/diretorio?limite=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const r = await R("GET", q, { cookie: cookieMestre });
    if (r.status !== 200) { t(`página ${i} → 200`, false, `${r.status}`); break; }
    paginas++;
    for (const it of r.json?.diretorio ?? []) {
      vistos.set(it.characterId, (vistos.get(it.characterId) ?? 0) + 1);
    }
    cursor = r.json?.nextCursor ?? null;
    if (!cursor) break;
  }
  t("paginação terminou", paginas >= 5, `paginas=${paginas}`);
  const duplicados = [...vistos.entries()].filter(([, n]) => n > 1);
  const faltantes = ids.filter((id) => !vistos.has(id));
  t("nenhum habitante pulado", faltantes.length === 0, `faltantes=${faltantes.length} ${JSON.stringify(faltantes)}`);
  t("nenhum habitante duplicado", duplicados.length === 0, `dup=${JSON.stringify(duplicados)}`);
  t("total visto = total esperado", vistos.size === ids.length, `vistos=${vistos.size} esperados=${ids.length}`);
  if (faltantes.length || duplicados.length) {
    console.log("  nomes:", NOMES.join(" | "));
    console.log("  ordem vista:", [...vistos.keys()].map((id) => NOMES[ids.indexOf(id)]).join(" | "));
  }
} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
