// Harness oficial de benchmark de escala NPC — #411 (contrato TG
// `7252615843` §3 + spot-checks `7253357946`/`7253466627`).
//
// Mede, por escala cumulativa (1k → 10k → 50k → 100k → 150k):
//   - geração: tempo/bloco de 500 transações, throughput NPCs/min;
//   - consultas reais: paginado, filtro status, civil join, count,
//     materialização integral — p50/p95 (30 amostras) + EXPLAIN;
//   - SQLite: WAL, tamanho do DB, RSS, lock wait;
//   - backup/restore (proxy VACUUM INTO + integrity_check);
//   - metadados: SHA, Node, SQLite, hardware, pragmas.
//
// Uso: node benchmark-npc-escala.mjs [--ate=150000] [--bloco=500]
// Saída: tabela no stdout + JSON bruto em <tmp>/benchmark-npc-<ts>.json
import { execSync } from "node:child_process";
import { writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario, abrirDb, encerrarServidor } from "./teste-base.mjs";

const arg = (k, d) => { const m = process.argv.find((a) => a.startsWith(`--${k}=`)); return m ? m.split("=")[1] : d; };
const ATE = Number(arg("ate", "1000"));
const BLOCO = Number(arg("bloco", "500"));
const CHECKPOINTS = [1000, 10000, 50000, 100000, 150000].filter((n) => n <= ATE);
if (!CHECKPOINTS.length) { console.error("--ate menor que 1000"); process.exit(2); }

const sha = (() => { try { return execSync("git rev-parse --short HEAD").toString().trim(); } catch { return "?"; } })();
const nodeV = process.version;
const cpus = (await import("node:os")).cpus();
const totalmemGB = ((await import("node:os")).totalmem() / 2 ** 30).toFixed(1);
const cpuModelo = cpus[0]?.model ?? "?";

const DIR = dirTeste("benchmark-npc");
const BANCO = join(DIR, "bench.db");
const ARQ = join(DIR, "arq"), BKS = join(DIR, "bks");

console.log(`== benchmark NPC — ate=${ATE} bloco=${BLOCO} sha=${sha} node=${nodeV} cpu=${cpuModelo} mem=${totalmemGB}GB ==`);
console.log(`diretório: ${DIR}`);

await prepararBanco(BANCO);
const porta = await portaLivre();
const proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
const base = `http://127.0.0.1:${porta}`;
await esperarSaudavel(base, proc);
const c = await criarCenario(base, BANCO, { campanha: "Benchmark NPC", ficha: true });

const db = abrirDb(BANCO);
const meta = {
  sha, node: nodeV, sqlite: db.prepare("select sqlite_version() v").get().v,
  cpu: cpuModelo, memGB: totalmemGB, cpus: cpus.length,
  pragmas: {
    journal_mode: db.pragma("journal_mode", { simple: true }),
    busy_timeout: db.pragma("busy_timeout", { simple: true }),
    page_size: db.pragma("page_size", { simple: true }),
    cache_size: db.pragma("cache_size", { simple: true }),
  },
};
const [tpl] = db.prepare("select id from sheet_versions limit 1").all();
const templateVersionId = tpl?.id ?? null;
const agora = Date.now();

// payload de ficha realista (~1–2 KB): atributos, perícias, profissões,
// poderes e defeitos variados — ordens de grandeza do `data` real.
const rnd = (() => { let s = 42; return () => (s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31; })();
const NOMES = ["Silva", "Souza", "Oliveira", "Santos", "Ferreira", "Pereira", "Costa", "Rodrigues", "Almeida", "Nascimento"];
const PROF = ["comerciante", "agricultor", "artesao", "medico", "policial", "professor", "jornalista", "advogado", "engenheiro", "estudante"];
const habIlhas = () => Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`hab_${i}`, Math.floor(rnd() * 10)]));
const fichaRealista = () => JSON.stringify({
  for: 3 + Math.floor(rnd() * 8), agi: 3 + Math.floor(rnd() * 8), per: 3 + Math.floor(rnd() * 8),
  int: 3 + Math.floor(rnd() * 8), vul: 3 + Math.floor(rnd() * 8),
  hab: habIlhas(),
  profissoes: [{ key: PROF[Math.floor(rnd() * PROF.length)], nivel: 1 + Math.floor(rnd() * 4) }],
  poderes: rnd() < 0.3 ? [{ key: "vitalidade", nivel: 1 }] : [],
  defeitos: rnd() < 0.4 ? [{ key: "obstinado" }] : [],
  equipamentos: rnd() < 0.5 ? ["celular", "ferramenta"] : [],
});
const civilRow = (charId, nome) => ({
  id: crypto.randomUUID(), campaignId: c.campId, characterId: charId,
  nomeCivil: `NPC ${nome}`, nomeSocial: null,
  dataNascimento: `${1950 + Math.floor(rnd() * 50)}-${String(1 + Math.floor(rnd() * 12)).padStart(2, "0")}`,
  sexo: rnd() < 0.5 ? "feminino" : "masculino", genero: null,
  estadoCivil: ["solteiro", "casado", "viuvo"][Math.floor(rnd() * 3)],
  nacionalidade: "brasileira", dadosRestritos: {},
  situacao: "ativo", createdAt: agora, updatedAt: agora,
});

const inserirBloco = db.transaction((ini, fim) => {
  const insC = db.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)");
  const insV = db.prepare("insert into civil_records (id,campaign_id,character_id,nome_civil,nome_social,data_nascimento,sexo,genero,estado_civil,nacionalidade,dados_restritos,situacao,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  for (let i = ini; i < fim; i++) {
    const id = crypto.randomUUID();
    const nome = `${NOMES[i % NOMES.length]} ${String(i).padStart(6, "0")}`;
    insC.run(id, c.campId, c.membMestre, templateVersionId, nome, fichaRealista(), "{}", "aprovada", 1, agora, agora);
    const v = civilRow(id, nome);
    insV.run(v.id, v.campaignId, v.characterId, v.nomeCivil, v.nomeSocial, v.dataNascimento, v.sexo, v.genero, v.estadoCivil, v.nacionalidade, JSON.stringify(v.dadosRestritos), v.situacao, v.createdAt, v.updatedAt);
  }
});

// ---------- bateria de consultas ----------
const amostras = (fn, n = 30) => {
  const ts = [];
  for (let i = 0; i < n; i++) { const t0 = performance.now(); fn(); ts.push(performance.now() - t0); }
  ts.sort((a, b) => a - b);
  return { p50: +ts[Math.floor(n * 0.5)].toFixed(2), p95: +ts[Math.floor(n * 0.95)].toFixed(2), max: +ts[n - 1].toFixed(2) };
};
const consultas = {
  paginado: () => db.prepare("select * from characters where campaign_id=? and is_npc=1 order by created_at desc limit 50").all(c.campId),
  filtroStatus: () => db.prepare("select * from characters where campaign_id=? and is_npc=1 and status='aprovada' order by created_at desc limit 50").all(c.campId),
  civilJoin: () => db.prepare(`select cr.nome_civil, cr.situacao from civil_records cr
    join characters ch on ch.id = cr.character_id
    where cr.campaign_id=? and ch.is_npc=1 order by cr.created_at desc limit 50`).all(c.campId),
  countNpcs: () => db.prepare("select count(*) c from characters where campaign_id=? and is_npc=1").get(c.campId),
  materializacao: () => db.prepare("select * from characters where campaign_id=? and is_npc=1").all(c.campId),
};
const planos = {};
for (const [nome, stmt] of Object.entries({
  paginado: "select * from characters where campaign_id=? and is_npc=1 order by created_at desc limit 50",
  filtroStatus: "select * from characters where campaign_id=? and is_npc=1 and status='aprovada' order by created_at desc limit 50",
  civilJoin: "select cr.nome_civil from civil_records cr join characters ch on ch.id=cr.character_id where cr.campaign_id=? and ch.is_npc=1 limit 50",
  countNpcs: "select count(*) from characters where campaign_id=? and is_npc=1",
})) planos[nome] = db.prepare(`explain query plan ${stmt}`).all(c.campId).map((r) => r.detail).join(" | ");

const tam = (f) => { try { return +(statSync(f).size / 1024 / 1024).toFixed(1); } catch { return 0; } };
const walTam = () => tam(BANCO + "-wal");
const dbTam = () => tam(BANCO);

const resultados = { meta, checkpoints: [] };
let total = 0;

for (const alvo of CHECKPOINTS) {
  // geração até o checkpoint em blocos de BLOCO (cada bloco = 1 tx)
  const blocos = [];
  const tGeracao = performance.now();
  while (total < alvo) {
    const ini = total, fim = Math.min(total + BLOCO, alvo);
    const t0 = performance.now();
    inserirBloco(ini, fim);
    blocos.push(+(performance.now() - t0).toFixed(1));
    total = fim;
  }
  const geracaoMs = +(performance.now() - tGeracao).toFixed(0);
  // lock wait: leitura de pragma + tempo de uma tx trivial
  const tLock = performance.now();
  db.transaction(() => { db.prepare("select 1").get(); })();
  const lockWaitMs = +(performance.now() - tLock).toFixed(2);

  const q = {};
  for (const [nome, fn] of Object.entries(consultas)) q[nome] = amostras(fn);

  // backup proxy: VACUUM INTO mede custo de materialização consistente
  const bk = join(DIR, `bench-${total}.db`);
  const tBk = performance.now();
  db.prepare("vacuum into ?").run(bk);
  const backupMs = +(performance.now() - tBk).toFixed(0);
  const tRi = performance.now();
  const chk = abrirDb(bk);
  chk.pragma("integrity_check");
  chk.close();
  const restoreProxyMs = +(performance.now() - tRi).toFixed(0);

  resultados.checkpoints.push({
    n: total, geracaoMsTotal: geracaoMs,
    throughputNpcsMin: +(total / (geracaoMs / 60000)).toFixed(0),
    blocoMs: { p50: blocos.sort((a, b) => a - b)[Math.floor(blocos.length / 2)], max: Math.max(...blocos) },
    lockWaitMs, walMB: walTam(), dbMB: dbTam(), backupMB: tam(bk),
    backupMs, restoreProxyMs, rssMB: +(process.memoryUsage().rss / 2 ** 20).toFixed(0),
    consultas: q, planos,
  });
  console.log(`\n== ${total} NPCs ==`);
  console.log(`  geração total ${geracaoMs}ms · ~${resultados.checkpoints.at(-1).throughputNpcsMin} NPCs/min · pior bloco ${Math.max(...blocos)}ms`);
  for (const [n, v] of Object.entries(q)) console.log(`  ${n}: p50=${v.p50}ms p95=${v.p95}ms`);
  console.log(`  WAL ${walTam()}MB · DB ${dbTam()}MB · backup ${backupMs}ms (${tam(bk)}MB) · RSS ${resultados.checkpoints.at(-1).rssMB}MB`);
}

// território/cronologia: sem vínculo characters→territory e sem massa de
// timeline por NPC — marcados pendentes de schema NAV/fábrica (honesto).
resultados.pendentes = ["filtro por território (characters não tem territoryId — aguarda NAV)", "cronologia/história por NPC (massa de campaign_timeline ainda não existe — aguarda fábrica)", "retomada/cancelamento de lote (tabelas npc_lotes ainda não implementadas — contrato 7252404297)"];

const out = join(DIR, `benchmark-npc-${Date.now()}.json`);
writeFileSync(out, JSON.stringify(resultados, null, 2));
console.log(`\nJSON bruto: ${out}`);

await encerrarServidor(proc);
db.close();
