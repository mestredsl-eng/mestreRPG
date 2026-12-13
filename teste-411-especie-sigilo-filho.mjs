// Sonda FILHO #558 — sigilo da natureza na ficha (personagens.ts) e na
// projeção de NPC (npc-lotes.ts): campo ligado por config.sangue.
// campoNaturezaId some para não-dono/não-mestre MESMO com
// visibilidade="todos"; dono e mestre continuam vendo.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-especie-sigilo-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO, { jogadores: { j1: "esp_j1", j2: "esp_j2" } });
  const { campId, cookieMestre } = c;
  const j1 = c.jogadores.j1, j2 = c.jogadores.j2;
  const p1 = c.novoPersonagem(j1.membershipId, "P1 Esp");
  const p2 = c.novoPersonagem(j2.membershipId, "P2 Esp");

  const db = abrirDb(BANCO);
  const agora = Date.now();
  // campo "nat" visibilidade=todos na estrutura do template default
  const tpl = db.prepare("select current_version_id from sheet_templates where campaign_id=? and is_active=1 and is_default=1").get(campId);
  const ver = db.prepare("select structure from sheet_versions where id=?").get(tpl.current_version_id);
  const estrutura = JSON.parse(ver.structure);
  estrutura.secoes[0].campos.push({
    id: "nat", label: "Natureza", tipo: "selecao_unica", semantico: "livre",
    regraKind: "natureza", visibilidade: "todos", opcoes: ["Humano", "Vampiro"],
  });
  db.prepare("update sheet_versions set structure=? where id=?").run(JSON.stringify(estrutura), tpl.current_version_id);
  // dados: p1 Vampiro, p2 Humano
  db.prepare("update characters set data=json_set(data,'$.nat','Vampiro') where id=?").run(p1);
  db.prepare("update characters set data=json_set(data,'$.nat','Humano') where id=?").run(p2);
  db.close();

  // liga o vínculo de natureza via config (mestre)
  const cfg = await req(BASE, "PUT", `/campaigns/${campId}/regras/config`, {
    cookie: cookieMestre,
    body: { sangue: { habilitado: false, campoNaturezaId: "nat" } },
  });
  t("config aceita campoNaturezaId selecionável", cfg.status === 200, `${cfg.status} ${JSON.stringify(cfg.json).slice(0, 200)}`);

  const GET = (cookie, pid) => req(BASE, "GET", `/characters/${pid}`, { cookie });
  const camposDe = (r) => Object.keys(r.json?.ficha?.campos ?? r.json?.campos ?? {});

  sec("A. ficha de jogador — leitura é só dono/mestre");
  {
    const r = await GET(j2.cookie, p1); // j2 olhando p1 (não-dono)
    t("não-dono → 403 (ficha de jogador não é pública)", r.status === 403, `${r.status}`);
    const r2 = await GET(j1.cookie, p1); // dono
    t("campo nat presente p/ dono", camposDe(r2).includes("nat"), JSON.stringify(camposDe(r2).slice(0, 20)));
    const r3 = await GET(cookieMestre, p1);
    t("campo nat presente p/ mestre", camposDe(r3).includes("nat"), "");
  }

  sec("B. NPC exposto — natureza some na projeção pública");
  {
    const dbw = abrirDb(BANCO);
    const tplId = dbw.prepare("select template_version_id from characters where id=?").get(p1).template_version_id;
    const npcId = crypto.randomUUID();
    dbw.prepare(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at)
      values (?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(npcId, campId, j1.membershipId, tplId, "NPC Vamp",
        JSON.stringify({ nat: "Vampiro", __npcVisivel: { visivel: true } }),
        "{}", "aprovada", 1, null, agora, agora);
    dbw.close();
    const r = await GET(j2.cookie, npcId); // leitura pública de NPC exposto
    t("200 leitura pública NPC", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 150)}`);
    const campos = camposDe(r);
    const dados = r.json?.ficha?.dados ?? r.json?.dados ?? {};
    t("nat ausente nos campos do NPC p/ jogador", !campos.includes("nat"), JSON.stringify(campos.slice(0, 20)));
    t("nat ausente nos dados projetados", !("nat" in dados), JSON.stringify(Object.keys(dados).slice(0, 15)));
    const rm = await GET(cookieMestre, npcId);
    t("mestre vê nat do NPC", camposDe(rm).includes("nat") || "nat" in (rm.json?.ficha?.dados ?? rm.json?.dados ?? {}), "");
  }

  sec("C. config — validação do vínculo");
  {
    // aponta para campo inexistente → deve rejeitar
    const r = await req(BASE, "PUT", `/campaigns/${campId}/regras/config`, {
      cookie: cookieMestre,
      body: { sangue: { campoNaturezaId: "campo_que_nao_existe" } },
    });
    t("campoNaturezaId inexistente → 400", r.status === 400, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
    // apontar para campo 'for' (inteiro, não selecionável) → rejeita
    const r2 = await req(BASE, "PUT", `/campaigns/${campId}/regras/config`, {
      cookie: cookieMestre,
      body: { sangue: { campoNaturezaId: "for" } },
    });
    t("campoNaturezaId não-selecionável → 400", r2.status === 400, `${r2.status} ${JSON.stringify(r2.json).slice(0, 160)}`);
    // jogador não pode alterar config
    const r3 = await req(BASE, "PUT", `/campaigns/${campId}/regras/config`, {
      cookie: j1.cookie,
      body: { sangue: { campoNaturezaId: "nat" } },
    });
    t("jogador PUT config → 403", r3.status === 403, `${r3.status}`);
  }
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
process.exit(fail ? 1 : 0);
