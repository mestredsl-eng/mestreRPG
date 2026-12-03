// Smoke C-J1 (#411, contrato TG 7361594371): processos judiciais —
// abertura mestre-only, audiência via booking em place judicial,
// sentença com multa ledger + pena_privativa, cumprimento, arquivamento,
// idempotência, eventos civis sanitizados, projeções por envolvimento.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-cj1-justica");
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

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "autor_um", j2: "reu_dois", j3: "terceiro" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2, j3 = cenario.jogadores.j3;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, mestre, campId);

  const sql = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const sql1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };

  sec("setup: partes + tribunal + território/erário + contas");
  const charA = cenario.novoPersonagem(j1.membershipId, "Autor CJ1");
  const charB = cenario.novoPersonagem(j2.membershipId, "Reu CJ1");
  const charC = cenario.novoPersonagem(j3.membershipId, "Terceiro CJ1");
  const contaA = (await req(BASE, "POST", `/characters/${charA}/financeiro/contas`, { cookie: j1.cookie, body: { type: "especie", name: "Carteira A", balanceReais: 100 } })).json?.id;
  const contaB = (await req(BASE, "POST", `/characters/${charB}/financeiro/contas`, { cookie: j2.cookie, body: { type: "especie", name: "Carteira B", balanceReais: 500 } })).json?.id;
  const terr = await R("POST", "/territorios", { cookie: mestre, body: { nome: "Comarca CJ1", slug: "comarca-cj1" } });
  const terrId = terr.json?.territorio?.id ?? terr.json?.id;
  const erarioId = crypto.randomUUID();
  const agora = Date.now();
  exec(`insert into financial_accounts (id,campaign_id,territory_id,type,name,balance_cents,currency,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)`,
    erarioId, campId, terrId, "tesouraria", "Erário Comarca", 0, "BRL", "{}", agora, agora);
  const trib = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Tribunal CJ1", tipo: "tribunal", posX: 0.5, posY: 0.5, territoryId: terrId } });
  const tribId = trib.json?.lugar?.id ?? trib.json?.id;
  const praca = await R("POST", "/lugares", { cookie: mestre, body: { nome: "Praca CJ1", tipo: "cidade", posX: 0.1, posY: 0.1 } });
  const pracaId = praca.json?.lugar?.id ?? praca.json?.id;
  // NPC juiz empregado (personagem NPC na membership do mestre)
  const juizId = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    db.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
      .run(juizId, campId, cenario.membMestre, null, "Juiz NPC CJ1", "{}", "{}", "aprovada", 1, agora, agora);
    db.close();
  }
  t("setup completo", !!charA && !!charB && !!tribId && !!contaB, `trib=${tribId} contaB=${contaB}`);

  const novoCaso = (body, cookie) => R("POST", "/processos", { cookie: cookie ?? mestre, body });
  const cidCaso = (r) => r.json?.processo?.id ?? r.json?.id;

  sec("A — abertura: só mestre, validações, idempotência");
  let r = await novoCaso({ tipo: "civel", titulo: "Invasão de propriedade", descricao: "Réu ocupa terreno do autor", autorCharacterId: charA, reuCharacterId: charB, territoryId: terrId, requestId: "cj1-sm-caso1" });
  t("mestre cria → 201 aberto", [200, 201].includes(r.status) && r.json?.processo?.status === "aberto", `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  const caso1 = cidCaso(r);
  t("jogador não abre processo → 403", (await novoCaso({ tipo: "civel", titulo: "X", autorCharacterId: charA }, j1.cookie)).status === 403);
  t("sem partes → 422", (await novoCaso({ tipo: "civel", titulo: "X" })).status === 422);
  t("tipo inválido → 400", (await novoCaso({ tipo: "internacional", titulo: "X", autorCharacterId: charA })).status === 400);
  t("autor inválido → 422", (await novoCaso({ tipo: "civel", titulo: "X", autorCharacterId: "char-fake" })).status === 422);
  const rRep = await novoCaso({ tipo: "civel", titulo: "Invasão de propriedade", descricao: "Réu ocupa terreno do autor", autorCharacterId: charA, reuCharacterId: charB, territoryId: terrId, requestId: "cj1-sm-caso1" });
  t("replay requestId → replay:true", rRep.status === 200 && rRep.json?.replay === true && rRep.json?.processo?.id === caso1);
  t("requestId divergente → 409", (await novoCaso({ tipo: "criminal", titulo: "Outro", autorCharacterId: charA, requestId: "cj1-sm-caso1" })).status === 409);
  const evs1 = sql("select acao from civil_registry_events where campaign_id=? and entidade_id=?", campId, caso1).map((e) => e.acao);
  t("evento justica.acao_aberta", evs1.includes("justica.acao_aberta"), evs1.join(","));

  sec("B — audiência: place judicial obrigatório + booking F1");
  t("sentença antes de audiência → 409", (await R("POST", `/processos/${caso1}/sentenca`, { cookie: mestre, body: { decisao: "Procedente" } })).status === 409);
  t("lugar não judicial → 422", (await R("POST", `/processos/${caso1}/audiencia`, { cookie: mestre, body: { placeId: pracaId } })).status === 422);
  t("lugar inexistente → 404", (await R("POST", `/processos/${caso1}/audiencia`, { cookie: mestre, body: { placeId: "lugar-fake" } })).status === 404);
  const rAud = await R("POST", `/processos/${caso1}/audiencia`, { cookie: mestre, body: { placeId: tribId, audienciaEmMundoMs: 5000000, duracaoMinutos: 90, juizCharacterId: juizId, requestId: "cj1-sm-aud1" } });
  t("audiência agendada → em_audiencia", rAud.status === 200 && rAud.json?.processo?.status === "em_audiencia", `${rAud.status} ${JSON.stringify(rAud.json).slice(0, 200)}`);
  const bookingAud = sql1("select id, resource_type, resource_id, status, start_mundo_ms, end_mundo_ms from bookings where campaign_id=? and resource_id=?", campId, tribId);
  t("booking F1 criado no tribunal (confirmada, 90min)", bookingAud && bookingAud.resource_type === "world_place" && bookingAud.status === "confirmada" && bookingAud.end_mundo_ms - bookingAud.start_mundo_ms === 90 * 60000,
    JSON.stringify(bookingAud));
  t("evento justica.audiencia", sql("select acao from civil_registry_events where campaign_id=? and entidade_id=? and acao='justica.audiencia'", campId, caso1).length === 1);
  // replay da audiência
  const rAudRep = await R("POST", `/processos/${caso1}/audiencia`, { cookie: mestre, body: { placeId: tribId, audienciaEmMundoMs: 5000000, duracaoMinutos: 90, juizCharacterId: juizId, requestId: "cj1-sm-aud1" } });
  t("replay audiência → replay:true", rAudRep.json?.replay === true, `${rAudRep.status}`);
  // segunda audiência no mesmo caso → 409 (já em_audiencia)
  t("2ª audiência → 409", (await R("POST", `/processos/${caso1}/audiencia`, { cookie: mestre, body: { placeId: tribId } })).status === 409);

  sec("C — sentença: multa ledger + pena_privativa + sanitização");
  const saldoBBefore = sql1("select balance_cents from financial_accounts where id=?", contaB)?.balance_cents;
  const erarioBefore = sql1("select balance_cents from financial_accounts where id=?", erarioId)?.balance_cents;
  const rSent = await R("POST", `/processos/${caso1}/sentenca`, { cookie: mestre, body: {
    decisao: "Réu deve devolver o terreno e pagar multa de R$50.",
    multa_cents: 5000, pena_mundo_horas: 48, juiz_character_id: juizId, requestId: "cj1-sm-sent1",
  } });
  t("sentença → sentenciado", rSent.status === 200 && rSent.json?.processo?.status === "sentenciado", `${rSent.status} ${JSON.stringify(rSent.json).slice(0, 200)}`);
  const saldoBAfter = sql1("select balance_cents from financial_accounts where id=?", contaB)?.balance_cents;
  const erarioAfter = sql1("select balance_cents from financial_accounts where id=?", erarioId)?.balance_cents;
  t("multa: réu -5000 / erário +5000", saldoBAfter === saldoBBefore - 5000 && erarioAfter === erarioBefore + 5000,
    `B ${saldoBBefore}→${saldoBAfter} erario ${erarioBefore}→${erarioAfter}`);
  const pena = sql1("select data from characters where id=?", charB)?.data;
  const penaObj = pena ? JSON.parse(typeof pena === "string" ? pena : JSON.stringify(pena)) : {};
  t("pena_privativa flag no réu (48h)", penaObj.pena_privativa?.legal_case_id === caso1 && typeof penaObj.pena_privativa?.ate_mundo_ms === "number",
    JSON.stringify(penaObj.pena_privativa).slice(0, 160));
  t("evento justica.sentenca sanitizado", !JSON.stringify(sql1("select depois from civil_registry_events where campaign_id=? and entidade_id=? and acao='justica.sentenca'", campId, caso1)?.depois ?? "").includes("terreno"));
  // replay sentença
  const rSentRep = await R("POST", `/processos/${caso1}/sentenca`, { cookie: mestre, body: { decisao: "Réu deve devolver o terreno e pagar multa de R$50.", multa_cents: 5000, pena_mundo_horas: 48, juiz_character_id: juizId, requestId: "cj1-sm-sent1" } });
  t("replay sentença → replay:true (sem dupla multa)", rSentRep.json?.replay === true && sql1("select balance_cents from financial_accounts where id=?", contaB)?.balance_cents === saldoBAfter);

  sec("D — cumprimento: limpa pena_privativa");
  t("cumprir → cumprido", (await R("POST", `/processos/${caso1}/cumprir`, { cookie: mestre, body: {} })).status === 200);
  const penaDepois = sql1("select data from characters where id=?", charB)?.data;
  const penaObj2 = penaDepois ? JSON.parse(typeof penaDepois === "string" ? penaDepois : JSON.stringify(penaDepois)) : {};
  t("pena_privativa removida no cumprimento", penaObj2.pena_privativa === undefined, JSON.stringify(penaObj2).slice(0, 120));
  t("cumprir de novo → 409", (await R("POST", `/processos/${caso1}/cumprir`, { cookie: mestre, body: {} })).status === 409);
  t("evento justica.cumprida", sql("select acao from civil_registry_events where campaign_id=? and entidade_id=? and acao='justica.cumprida'", campId, caso1).length === 1);

  sec("E — multa pendente (réu sem saldo) + arquivamento");
  // réu-personagem SEM conta → contaCorrentePersonagemNaTx cria saldo 0 → multa_pendente
  const charPoor = cenario.novoPersonagem(j2.membershipId, "Reu Pobre CJ1");
  const caso2 = cidCaso(await novoCaso({ tipo: "criminal", titulo: "Apropriação", autorCharacterId: charA, reuCharacterId: charPoor, territoryId: terrId }));
  await R("POST", `/processos/${caso2}/audiencia`, { cookie: mestre, body: { placeId: tribId } });
  const rSent2 = await R("POST", `/processos/${caso2}/sentenca`, { cookie: mestre, body: { decisao: "Condenado", multa_cents: 9000 } });
  const det2 = sql1("select data from legal_cases where id=?", caso2)?.data;
  const d2 = det2 ? JSON.parse(typeof det2 === "string" ? det2 : JSON.stringify(det2)) : {};
  t("multa sem saldo → multa_pendente (resolve mesmo assim)", rSent2.json?.processo?.status === "sentenciado" && d2.multa_pendente === true,
    JSON.stringify(rSent2.json?.processo).slice(0, 200));
  // arquivar de sentenciado é permitido
  t("arquivar sentenciado → arquivado", (await R("POST", `/processos/${caso2}/arquivar`, { cookie: mestre, body: { motivo: "prescrição" } })).status === 200);
  t("evento justica.arquivada", sql("select acao from civil_registry_events where campaign_id=? and entidade_id=? and acao='justica.arquivada'", campId, caso2).length === 1);
  // arquivar de aberto
  const caso3 = cidCaso(await novoCaso({ tipo: "civel", titulo: "Dívida", autorCharacterId: charA, reuCharacterId: charC }));
  t("caso3 aberto", !!caso3);
  t("arquivar aberto → arquivado", (await R("POST", `/processos/${caso3}/arquivar`, { cookie: mestre, body: {} })).status === 200);
  t("arquivar arquivado → 409", (await R("POST", `/processos/${caso3}/arquivar`, { cookie: mestre, body: {} })).status === 409);

  sec("F — projeções: envolvido vê detalhe, terceiro vê pública");
  const detAutor = await R("GET", `/processos/${caso1}`, { cookie: j1.cookie });
  t("autor vê detalhe (titulo+decisao)", detAutor.json?.processo?.titulo === "Invasão de propriedade" && typeof detAutor.json?.processo?.decisao === "string",
    JSON.stringify(detAutor.json?.processo).slice(0, 160));
  const detTerceiro = await R("GET", `/processos/${caso1}`, { cookie: j3.cookie });
  const pub = detTerceiro.json?.processo ?? {};
  t("terceiro vê projeção pública sem partes/decisão", pub.titulo === undefined && pub.decisao === undefined && pub.autorCharacterId === undefined && pub.status === "cumprido",
    JSON.stringify(pub).slice(0, 200));
  const detMestre = await R("GET", `/processos/${caso1}`, { cookie: mestre });
  t("mestre vê detalhe completo", detMestre.json?.processo?.multaCents === 5000 && detMestre.json?.processo?.penaMundoHoras === 48);
  const listaTerceiro = await R("GET", "/processos", { cookie: j3.cookie });
  const pubNaLista = (listaTerceiro.json?.processos ?? []).find((c) => c.id === caso1);
  t("lista do terceiro: caso1 pública", pubNaLista && pubNaLista.titulo === undefined, JSON.stringify(pubNaLista).slice(0, 160));

  sec("G — réu empresa + sem partes aproveitáveis");
  const empRéu = await R("POST", "/companies", { cookie: mestre, body: { name: "Empresa Réu CJ1" } });
  const empRéuId = empRéu.json?.id;
  const caso4 = cidCaso(await novoCaso({ tipo: "civel", titulo: "Descumprimento", autorCharacterId: charA, reuCompanyId: empRéuId }));
  t("réu empresa aceito", !!caso4);
  await R("POST", `/processos/${caso4}/audiencia`, { cookie: mestre, body: { placeId: tribId } });
  const rSent4 = await R("POST", `/processos/${caso4}/sentenca`, { cookie: mestre, body: { decisao: "Procedente", multa_cents: 3000 } });
  const d4 = sql1("select data from legal_cases where id=?", caso4)?.data;
  const dd4 = d4 ? JSON.parse(typeof d4 === "string" ? d4 : JSON.stringify(d4)) : {};
  t("réu empresa sem conta → multa_pendente (sem crash)", rSent4.json?.processo?.status === "sentenciado" && dd4.multa_pendente === true,
    JSON.stringify(rSent4.json).slice(0, 200));

  console.log(`\n${pass} ok / ${fail} falhas`);
} finally {
  encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
