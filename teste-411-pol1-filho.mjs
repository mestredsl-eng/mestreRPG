// Sonda FILHO — POL-1 denúncia → registro (#562), vetores fora da
// suíte do PAI (teste-522-pol-1):
//  A) local de OUTRA campanha → 422 (place existe mas escopo errado);
//  B) schema estrito: campo extra → 400; requestId ausente → 400;
//     ocorridoEmMundoMs negativo → 400; futuro distante aceito
//     (conhecimento declarado, não validado como verdade);
//  C) settings.denuncias.intervaloHorasMundo: custom 1h respeitado
//     (avança 30min → 429; avança +1h → 201); 0 desliga o flood;
//     negativo também desliga (Math.max(0,·)) — observação;
//  D) flood conta só status aberta: 'arquivada' libera o slot,
//     'classificada' continua bloqueando;
//  E) projeção campaign_timeline: seguranca.denuncia é 'restrita'
//     (não vaza para feed público); não-mestre sem escopo → 404;
//  F) conhecimentos persistidos verbatim em dados (json);
//  G) não existe rota de leitura — denúncia é privada do Mestre.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-pol1-filho");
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
    jogadores: { j1: "denunciante", j2: "vizinho" },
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

  sec("Setup — mundo, lugares (próprio + outra campanha), personagens");
  await ativarMundoVivo(BASE, M, cid);
  const placeOk = crypto.randomUUID();
  exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
    placeOk, cid, "Praca", "poi", "livre", "{}", 0, agora, agora);

  // Campanha B (mesmo admin) com place próprio — placeId dela NÃO
  // pode ser usado na campanha A.
  const campB = await req(BASE, "POST", "/campaigns", { cookie: M, body: { name: "Campanha B" } });
  const cidB = campB.json?.campanha?.id;
  const placeB = crypto.randomUUID();
  exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
    placeB, cidB, "Lugar B", "poi", "livre", "{}", 0, agora, agora);

  const pA = cenario.novoPersonagem(cenario.jogadores.j1.membershipId, "P-A");
  const pB = cenario.novoPersonagem(cenario.jogadores.j1.membershipId, "P-B");
  const pC = cenario.novoPersonagem(cenario.jogadores.j1.membershipId, "P-C");
  const pD = cenario.novoPersonagem(cenario.jogadores.j1.membershipId, "P-D");
  const pE = cenario.novoPersonagem(cenario.jogadores.j1.membershipId, "P-E");
  const pF = cenario.novoPersonagem(cenario.jogadores.j1.membershipId, "P-F");
  const den = (cookie, body) => R("POST", "/denuncias", { cookie, body });
  const corpo = (personagemId, extra = {}) => ({
    personagemId, relato: "relato sonda filho", tipoOcorrencia: "furto",
    requestId: crypto.randomUUID(), ...extra,
  });

  sec("A — local de outra campanha → 422");
  let r = await den(J1, corpo(pA, { localPlaceId: placeB }));
  t("A-1 place de outra campanha → 422 local_invalido", r.status === 422 && r.json?.erro === "local_invalido",
    `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await den(J1, corpo(pA, { localPlaceId: placeOk }));
  t("A-2 place próprio → 201", r.status === 201, `${r.status}`);

  sec("B — schema estrito + ocorridoEmMundoMs");
  r = await den(J1, corpo(pB, { campoExtra: "x" }));
  t("B-1 campo extra → 400 (strict)", r.status === 400, `${r.status}`);
  const semReq = corpo(pB); delete semReq.requestId;
  r = await den(J1, semReq);
  t("B-2 requestId ausente → 400", r.status === 400, `${r.status}`);
  r = await den(J1, corpo(pB, { ocorridoEmMundoMs: -1 }));
  t("B-3 ocorridoEmMundoMs negativo → 400", r.status === 400, `${r.status}`);
  // Futuro distante: declarado, não validado — aceito e persistido.
  const futuro = agora + 365 * 24 * 3600 * 1000;
  r = await den(J1, corpo(pB, { ocorridoEmMundoMs: futuro }));
  t("B-4 ocorridoEmMundoMs futuro distante → 201 (declarado)", r.status === 201, `${r.status}`);
  const rowB = r.status === 201 ? q1(`select ocorrido_em_mundo_ms m from denuncias where id=?`, r.json.denuncia.id) : null;
  t("B-5 futuro persistido verbatim", rowB?.m === futuro, `m=${rowB?.m}`);

  sec("C — settings.denuncias.intervaloHorasMundo");
  // Janela custom 2h (API só avança horas inteiras): denuncia em T0,
  // +1h → ainda dentro (T0 > T0+1h-2h) → 429; +2h → borda expira
  // (estrito >) → 201.
  exec(`update campaigns set settings=json_set(coalesce(settings,'{}'),'$.denuncias.intervaloHorasMundo',2) where id=?`, cid);
  r = await den(J1, corpo(pC));
  t("C-1 1ª → 201", r.status === 201, `${r.status}`);
  r = await den(J1, corpo(pC));
  t("C-2 mesma janela → 429", r.status === 429, `${r.status}`);
  const av1 = await R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "filho-pol1-av1h" } });
  t("C-3 avanço 1h ok", av1.status === 200, `${av1.status}`);
  r = await den(J1, corpo(pC));
  t("C-4 +1h ainda na janela de 2h → 429", r.status === 429, `${r.status}`);
  const av2 = await R("POST", "/relogio/avancar", { cookie: M, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "filho-pol1-av2h" } });
  t("C-5 +1h adicional ok", av2.status === 200, `${av2.status}`);
  r = await den(J1, corpo(pC));
  t("C-6 na borda exata (2h) → janela expira → 201", r.status === 201, `${r.status}`);
  // intervaloHorasMundo=0 desliga o flood.
  exec(`update campaigns set settings=json_set(settings,'$.denuncias.intervaloHorasMundo',0) where id=?`, cid);
  r = await den(J1, corpo(pC));
  t("C-7 intervalo=0 → flood desligado → 201", r.status === 201, `${r.status}`);
  // Negativo também desliga (Math.max(0,·)) — documentado como config mestre.
  exec(`update campaigns set settings=json_set(settings,'$.denuncias.intervaloHorasMundo',-5) where id=?`, cid);
  r = await den(J1, corpo(pC));
  t("C-8 intervalo=-5 → Math.max(0) → flood desligado → 201", r.status === 201, `${r.status}`);
  // Restaura default removendo a chave.
  exec(`update campaigns set settings=json_remove(settings,'$.denuncias') where id=?`, cid);

  sec("D — flood só conta status aberta");
  // pC tem várias denúncias 'recebida' recentes (C-1/C-6/C-7/C-8).
  // Arquiva TODAS → flood deve liberar.
  exec(`update denuncias set status='arquivada' where campaign_id=? and character_id=?`, cid, pC);
  r = await den(J1, corpo(pC));
  t("D-1 todas arquivadas → slot livre → 201", r.status === 201, `${r.status}`);
  // 'classificada' continua contando como aberta.
  const idC2 = q1(`select id from denuncias where campaign_id=? and character_id=? and status='recebida' order by created_at desc limit 1`, cid, pC).id;
  exec(`update denuncias set status='classificada' where id=?`, idC2);
  r = await den(J1, corpo(pC));
  t("D-2 classificada ainda bloqueia → 429", r.status === 429, `${r.status}`);
  // Reseta pC para cenário limpo.
  exec(`update denuncias set status='arquivada' where campaign_id=? and character_id=?`, cid, pC);

  sec("E — projeção timeline restrita + escopo não-mestre");
  r = await den(J1, corpo(pD, { anonima: true }));
  t("E-1 denúncia anônima → 201", r.status === 201, `${r.status}`);
  const tl = q1(`select * from campaign_timeline where campaign_id=? and fonte_tipo='civil_registry_event' and fonte_id in (select id from civil_registry_events where campaign_id=? and acao='seguranca.denuncia') order by created_at desc limit 1`, cid, cid);
  t("E-2 projeção existe e visibilidade='restrita' (não vaza p/ público)",
    !!tl && tl.visibilidade === "restrita", `vis=${tl?.visibilidade}`);
  // Não-mestre sem organId/characterId → 404 (não lista eventos).
  const evJ2 = await req(BASE, "GET", `/campaigns/${cid}/civil/eventos`, { cookie: J2 });
  t("E-3 não-mestre sem escopo → 404", evJ2.status === 404, `${evJ2.status}`);
  // Não-mestre com characterId alheio → 404.
  const evJ2b = await req(BASE, "GET", `/campaigns/${cid}/civil/eventos?characterId=${pD}`, { cookie: J2 });
  t("E-4 não-mestre characterId alheio → 404", evJ2b.status === 404, `${evJ2b.status}`);
  // Mestre vê o evento completo; depois NÃO contém relato.
  const evM = await req(BASE, "GET", `/campaigns/${cid}/civil/eventos`, { cookie: M });
  const denEv = (evM.json?.eventos ?? []).find((e) => e.acao === "seguranca.denuncia");
  t("E-5 mestre vê seguranca.denuncia sem relato no depois",
    !!denEv && !JSON.stringify(denEv.depois ?? {}).includes("relato sonda filho"),
    JSON.stringify(denEv?.depois).slice(0, 160));
  t("E-6 evento anônimo → characterId null p/ mestre também",
    !!denEv && denEv.characterId === null, `char=${denEv?.characterId}`);

  sec("F — conhecimentos persistidos verbatim");
  const conhec = { vi: ["suspeito_1", "objeto_x"], certeza: "parcial", aninhado: { a: [1, 2, 3] } };
  r = await den(J1, corpo(pE, { conhecimentos: conhec }));
  t("F-1 → 201", r.status === 201, `${r.status}`);
  const rowF = q1(`select dados from denuncias where id=?`, r.json?.denuncia?.id);
  const dadosF = rowF ? JSON.parse(rowF.dados) : null;
  const sortKeys = (v) => Array.isArray(v) ? v.map(sortKeys)
    : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v;
  t("F-2 conhecimentos gravados verbatim", JSON.stringify(sortKeys(dadosF?.conhecimentos)) === JSON.stringify(sortKeys(conhec)),
    JSON.stringify(dadosF).slice(0, 160));

  sec("G — sem rota de leitura de denúncias");
  for (const [nome, cookie] of [["mestre", M], ["jogador", J1]]) {
    const g = await req(BASE, "GET", `/campaigns/${cid}/denuncias`, { cookie });
    t(`G-1 GET /denuncias (${nome}) → 404 (tabela é privada)`, g.status === 404, `${g.status}`);
  }
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n=== RESULTADO: ${pass} ok / ${fail} falhas ===`);
process.exit(fail ? 1 : 0);
