// Smoke #522 — POL-1 denúncia → registro (contrato TG 7678118205):
//  A) jogador registra em nome do próprio personagem → 201 + status
//     'recebida' + evento civil seguranca.denuncia sanitizado;
//  B) idempotência: mesmo requestId → replay; payload divergente → 409;
//  C) autorização: sem personagem → 403; personagem de outro → 403;
//     NPC → 403; arquivado → 403;
//  D) anti-flood: 2ª denúncia na janela de mundo → 429; fora da janela
//     (avanço > intervalo) → aceita; settings custom respeitado;
//  E) anonimato: anonima omite characterId do evento civil; não-anônima
//     mantém; relato NUNCA aparece no evento civil;
//  F) validações: local inexistente/arquivado → 422; relato >2000 → 400.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("522-pol-1");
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

  const cenario = await criarCenario(BASE, BANCO, {
    jogadores: { j1: "denunciante", j2: "vitima" },
  });
  const M = cenario.cookieMestre;
  const cid = cenario.campId;
  const J1 = cenario.jogadores.j1.cookie;
  const J2 = cenario.jogadores.j2.cookie;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${cid}${p}`, o);
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const q1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const qa = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const agora = Date.now();

  sec("Setup — mundo ativo, lugares, personagens");
  await ativarMundoVivo(BASE, M, cid);
  const placeOk = crypto.randomUUID(), placeArq = crypto.randomUUID();
  exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
    placeOk, cid, "Praca", "poi", "livre", "{}", 0, agora, agora);
  exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
    placeArq, cid, "Galpao", "poi", "livre", "{}", 1, agora, agora);

  const heroi = cenario.novoPersonagem(cenario.jogadores.j1.membershipId, "Denunciante");
  const heroiB = cenario.novoPersonagem(cenario.jogadores.j1.membershipId, "Idempotente");
  const outro = cenario.novoPersonagem(cenario.jogadores.j2.membershipId, "Vitima");
  // Personagem arquivado do j1.
  const arquivado = cenario.novoPersonagem(cenario.jogadores.j1.membershipId, "Arquivado");
  exec(`update characters set status='arquivado' where id=?`, arquivado);
  // NPC (is_npc=1) do mestre.
  const npcId = crypto.randomUUID();
  exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at)
       select ?,campaign_id,membership_id,template_version_id,'NPC X','{}','{}','aprovada',1,current_place_id,?,? from characters where id=?`,
    npcId, agora, agora, heroi);

  const denuncia = (cookie, body) => R("POST", "/denuncias", { cookie, body });
  const base = { personagemId: heroi, relato: "Vi um vampiro na praca", tipoOcorrencia: "agressao", requestId: crypto.randomUUID() };

  sec("A — registro feliz + evento civil sanitizado");
  let r = await denuncia(J1, { ...base, localPlaceId: placeOk, conhecimentos: { envolvidos: [outro] } });
  t("A-1 → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  t("A-2 status recebida + replay false", r.json?.denuncia?.status === "recebida" && r.json?.replay === false);
  const denId = r.json?.denuncia?.id;
  const row = q1(`select * from denuncias where id=?`, denId);
  t("A-3 linha persistida (relato, tipo, local, mundoMs)",
    !!row && row.relato.includes("vampiro") && row.tipo_ocorrencia === "agressao"
    && row.local_place_id === placeOk && typeof row.registrado_em_mundo_ms === "number"
    && row.status === "recebida" && row.origem_tipo === "jogador", JSON.stringify(row).slice(0, 200));
  const ev = q1(`select * from civil_registry_events where campaign_id=? and acao='seguranca.denuncia'`, cid);
  t("A-4 evento civil seguranca.denuncia criado", !!ev, `n=${qa(`select count(*) n from civil_registry_events where campaign_id=? and acao='seguranca.denuncia'`, cid)[0]?.n}`);
  const depois = ev ? JSON.parse(ev.depois) : {};
  t("A-5 depois sanitizado: tipo+local+origem, SEM relato",
    depois.tipoOcorrencia === "agressao" && !JSON.stringify(depois).includes("vampiro"), JSON.stringify(depois));
  t("A-6 não-anônima ⇒ characterId no evento", ev?.character_id === heroi, `char=${ev?.character_id}`);

  sec("B — idempotência por requestId");
  const reqId = crypto.randomUUID();
  const corpoB = { ...base, personagemId: heroiB };
  r = await denuncia(J1, { ...corpoB, requestId: reqId });
  t("B-1 1ª → 201", r.status === 201, `${r.status}`);
  const id1 = r.json?.denuncia?.id;
  r = await denuncia(J1, { ...corpoB, requestId: reqId });
  t("B-2 replay → 200 + mesmo id", r.status === 200 && r.json?.replay === true && r.json?.denuncia?.id === id1,
    `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  t("B-3 nenhuma linha extra", q1(`select count(*) n from denuncias where request_id=?`, reqId).n === 1);
  r = await denuncia(J1, { ...corpoB, requestId: reqId, relato: "relato diferente" });
  t("B-4 mesmo requestId payload divergente → 409", r.status === 409, `${r.status}`);
  // Replay dentro da janela de flood continua devolvendo o registro.
  r = await denuncia(J1, { ...corpoB, requestId: reqId });
  t("B-5 replay sob flood → 200 (requestId consultado antes do anti-flood)",
    r.status === 200 && r.json?.replay === true, `${r.status}`);
  const personagemConhecimento = cenario.novoPersonagem(cenario.jogadores.j1.membershipId, "Conhecimento");
  const requestConhecimento = crypto.randomUUID();
  const conhecimentoA = { envolvidos: [outro], relatoVisual: "vi na praça", detalhe: { x: 1, y: 2 } };
  r = await denuncia(J1, { ...base, personagemId: personagemConhecimento, requestId: requestConhecimento, conhecimentos: conhecimentoA });
  t("B-6 conhecimento declarado → 201", r.status === 201, String(r.status));
  r = await denuncia(J1, { ...base, personagemId: personagemConhecimento, requestId: requestConhecimento,
    conhecimentos: { detalhe: { y: 2, x: 1 }, relatoVisual: "vi na praça", envolvidos: [outro] } });
  t("B-7 replay aceita reordenação de chaves JSON", r.status === 200 && r.json?.replay === true, String(r.status));
  r = await denuncia(J1, { ...base, personagemId: personagemConhecimento, requestId: requestConhecimento,
    conhecimentos: { ...conhecimentoA, relatoVisual: "outra observação" } });
  t("B-8 mesmo requestId com conhecimentos divergentes → 409", r.status === 409, String(r.status));

  sec("C — autorização");
  r = await denuncia(J1, { ...base, personagemId: crypto.randomUUID() });
  t("C-1 personagem inexistente → 403", r.status === 403, `${r.status}`);
  r = await denuncia(J1, { ...base, personagemId: outro });
  t("C-2 personagem de outro jogador → 403", r.status === 403, `${r.status}`);
  r = await denuncia(J1, { ...base, personagemId: npcId });
  t("C-3 NPC → 403", r.status === 403, `${r.status}`);
  r = await denuncia(J1, { ...base, personagemId: arquivado });
  t("C-4 arquivado → 403", r.status === 403, `${r.status}`);
  r = await denuncia(J2, { ...base }); // j2 tenta com personagemId do j1
  t("C-5 j2 com personagem alheio → 403", r.status === 403, `${r.status}`);
  exec("update memberships set role='espectador' where id=?", cenario.jogadores.j1.membershipId);
  r = await denuncia(J1, { ...base, requestId: crypto.randomUUID() });
  t("C-6 espectador não pode registrar denúncia → 403", r.status === 403, String(r.status));
  exec("update memberships set role='jogador' where id=?", cenario.jogadores.j1.membershipId);

  sec("D — anti-flood por janela de mundo");
  // heroi já tem 1 denúncia 'recebida' dentro da janela (4h default).
  r = await denuncia(J1, { ...base, requestId: crypto.randomUUID() });
  t("D-1 2ª denúncia na janela → 429", r.status === 429 && r.json?.erro === "denuncia_flood",
    `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // Avança 5h de mundo ⇒ janela expira.
  const av = await R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas: 5 }, comandoId: "pol1-av1" } });
  t("D-2 avanço 5h → 200", av.status === 200, `${av.status}`);
  r = await denuncia(J1, { ...base, requestId: crypto.randomUUID() });
  t("D-3 fora da janela → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  // Personagem diferente não é afetado pelo flood do heroi.
  const heroi2 = cenario.novoPersonagem(cenario.jogadores.j1.membershipId, "Segundo");
  r = await denuncia(J1, { ...base, personagemId: heroi2, requestId: crypto.randomUUID() });
  t("D-4 outro personagem do mesmo jogador → 201", r.status === 201, `${r.status}`);

  sec("E — anonimato");
  const anonReq = crypto.randomUUID();
  r = await denuncia(J1, { ...base, personagemId: heroi2, requestId: anonReq, anonima: true });
  // heroi2 acabou de denunciar (D-4) ⇒ flood; uso outro personagem j2? j2 é 'outro'.
  // Crio personagem novo do j1 para isolar.
  if (r.status === 429) {
    const heroi3 = cenario.novoPersonagem(cenario.jogadores.j1.membershipId, "Terceiro");
    r = await denuncia(J1, { ...base, personagemId: heroi3, requestId: anonReq, anonima: true });
  }
  t("E-1 denúncia anônima → 201", r.status === 201, `${r.status}`);
  const evAnon = q1(`select * from civil_registry_events where campaign_id=? and acao='seguranca.denuncia' and json_extract(depois,'$.anonima')=1`, cid);
  t("E-2 evento anônimo sem characterId", !!evAnon && evAnon.character_id === null, `char=${evAnon?.character_id}`);
  const rowAnon = q1(`select * from denuncias where request_id=?`, anonReq);
  t("E-3 tabela preserva characterId p/ Mestre + flag anonima",
    !!rowAnon && rowAnon.character_id !== null && rowAnon.anonima === 1, JSON.stringify(rowAnon).slice(0, 160));

  sec("F — validações");
  const heroiF = cenario.novoPersonagem(cenario.jogadores.j1.membershipId, "Validador");
  const corpoF = { ...base, personagemId: heroiF };
  r = await denuncia(J1, { ...corpoF, requestId: crypto.randomUUID(), localPlaceId: crypto.randomUUID() });
  t("F-1 local inexistente → 422", r.status === 422, `${r.status}`);
  r = await denuncia(J1, { ...corpoF, requestId: crypto.randomUUID(), localPlaceId: placeArq });
  t("F-2 local arquivado → 422", r.status === 422, `${r.status}`);
  r = await denuncia(J1, { ...corpoF, requestId: crypto.randomUUID(), relato: "x".repeat(2001) });
  t("F-3 relato >2000 → 400", r.status === 400, `${r.status}`);
  r = await denuncia(J1, { ...corpoF, requestId: crypto.randomUUID(), tipoOcorrencia: "" });
  t("F-4 tipo vazio → 400", r.status === 400, `${r.status}`);
  r = await denuncia(J1, { ...corpoF, requestId: crypto.randomUUID(), conhecimentos: { detalhe: "x".repeat(17000) } });
  t("F-5 conhecimentos acima de 16 KiB → 400", r.status === 400, String(r.status));
  let conhecimentoProfundo = { ok: true };
  for (let i = 0; i < 10; i++) conhecimentoProfundo = { proximo: conhecimentoProfundo };
  r = await denuncia(J1, { ...corpoF, requestId: crypto.randomUUID(), conhecimentos: conhecimentoProfundo });
  t("F-6 conhecimentos acima da profundidade permitida → 400", r.status === 400, String(r.status));
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n=== RESULTADO: ${pass} ok / ${fail} falhas ===`);
process.exit(fail ? 1 : 0);
