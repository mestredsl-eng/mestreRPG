// Probe FILHO — GET /campaigns/:id/corridas/presenca?character_id= (PR #501)
// Vetores: titular 200, não-titular 403, mestre 200, NPC 404, cross-campaign 404,
// validação 400 (sem param / param extra / strict), flag reflete POST.
import { dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario, req, comDb, abrirDb, sessao } from "./teste-base.mjs";
import assert from "node:assert/strict";

const DIR = dirTeste("probe-presenca-get");
const BANCO = `${DIR}/banco/mestre-rpg.db`;
const ARQ = `${DIR}/arquivos`;
const BKS = `${DIR}/backups`;
const PORTA = await portaLivre();
const BASE = `http://127.0.0.1:${PORTA}`;
let ok = 0, falhas = 0;
const t = (nome, cond, extra = "") => { if (cond) { ok++; console.log(`  ok ${nome}`); } else { falhas++; console.log(`  FALHOU ${nome} ${extra}`); } };

await prepararBanco(BANCO);
const proc = subirServidor(PORTA, { banco: BANCO, arquivos: ARQ, backups: BKS });
proc.stderr.on("data", () => {});
await esperarSaudavel(BASE, proc);

const c = await criarCenario(BASE, BANCO, { jogadores: { j1: "j1_presenca", j2: "j2_presenca" } });
const { campId } = c;
const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

// Personagem do j1 + NPC + personagem do j2
const charJ1 = c.novoPersonagem(c.jogadores.j1.membershipId, "Piloto J1");
const charJ2 = c.novoPersonagem(c.jogadores.j2.membershipId, "Passageiro J2");
const npcId = c.novoPersonagem(c.jogadores.j2.membershipId, "NPC Presenca", { modo_motorista: true });
{ const db = abrirDb(BANCO); db.prepare("update characters set is_npc=1 where id=?").run(npcId); db.close(); }

// campanha B para cross-campaign
const campB = await req(BASE, "POST", "/campaigns", { cookie: c.cookieMestre, body: { name: "Campanha B Presenca" } });
const campIdB = campB.json?.campanha?.id;

// 1. titular lê o próprio personagem → 200, modo_motorista=false
let r = await R("GET", `/corridas/presenca?character_id=${charJ1}`, { cookie: c.jogadores.j1.cookie });
t("titular GET própria presença → 200", r.status === 200, JSON.stringify(r.json));
t("resposta mínima {characterId, modo_motorista}", r.json?.characterId === charJ1 && r.json?.modo_motorista === false, JSON.stringify(r.json));
t("não vaza data da ficha", !("data" in (r.json ?? {})) && !("nome" in (r.json ?? {})), JSON.stringify(r.json));

// 2. não-titular → 403
r = await R("GET", `/corridas/presenca?character_id=${charJ1}`, { cookie: c.jogadores.j2.cookie });
t("não-titular GET → 403 sem_titularidade", r.status === 403 && r.json?.erro === "sem_titularidade", `${r.status} ${JSON.stringify(r.json)}`);

// 3. mestre lê qualquer um → 200
r = await R("GET", `/corridas/presenca?character_id=${charJ1}`, { cookie: c.cookieMestre });
t("mestre GET presença de jogador → 200", r.status === 200 && r.json?.modo_motorista === false, `${r.status} ${JSON.stringify(r.json)}`);

// 4. POST liga a flag → GET reflete
r = await R("POST", "/corridas/presenca", { cookie: c.jogadores.j1.cookie, body: { character_id: charJ1, modo_motorista: true } });
t("POST presenca=true → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json)}`);
r = await R("GET", `/corridas/presenca?character_id=${charJ1}`, { cookie: c.jogadores.j1.cookie });
t("GET reflete modo_motorista=true", r.status === 200 && r.json?.modo_motorista === true, JSON.stringify(r.json));

// 5. NPC → 404 (is_npc=1 filtrado)
r = await R("GET", `/corridas/presenca?character_id=${npcId}`, { cookie: c.cookieMestre });
t("NPC → 404 personagem_inexistente", r.status === 404, `${r.status} ${JSON.stringify(r.json)}`);

// 6. personagem de OUTRA campanha → 404 (mesmo mestre)
r = await req(BASE, "GET", `/campaigns/${campIdB}/corridas/presenca?character_id=${charJ1}`, { cookie: c.cookieMestre });
t("cross-campaign → 404", r.status === 404, `${r.status} ${JSON.stringify(r.json)}`);

// 7. validação
r = await R("GET", "/corridas/presenca", { cookie: c.jogadores.j1.cookie });
t("sem character_id → 400", r.status === 400, `${r.status}`);
r = await R("GET", `/corridas/presenca?character_id=${charJ1}&extra=1`, { cookie: c.jogadores.j1.cookie });
t("param extra (strict) → 400", r.status === 400, `${r.status}`);
r = await R("GET", `/corridas/presenca?character_id=`, { cookie: c.jogadores.j1.cookie });
t("character_id vazio → 400", r.status === 400, `${r.status}`);

// 8. anônimo → 401/403
r = await R("GET", `/corridas/presenca?character_id=${charJ1}`);
t("sem cookie → negado", r.status === 401 || r.status === 403, `${r.status}`);

proc.kill();
console.log(`\n${ok} ok, ${falhas} falhas`);
process.exit(falhas ? 1 : 0);
