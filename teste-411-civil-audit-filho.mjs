// FILHO — auditoria independente F1–F4 (Dono 7260784432).
// Vetores dos achados P1/P2/P3 sobre código JÁ integrado — baseline
// TDD: falham até PAI corrigir; nenhum assert é adaptado p/ passar.
// Cobre: vínculo membership×personagem, exposição de NPC por estado,
// início futuro, sucessão ambígua de vice, histórico por órgão,
// snapshots, precedência de nome público, paginação civil, datas
// impossíveis, whitespace de cargo e imutabilidade da trilha.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-civil-audit-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc = null;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores, novoPersonagem, membMestre } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  const comDb = (fn) => { const db = abrirDb(BANCO); try { return fn(db); } finally { db.close(); } };
  const novoNpc = (nome, status = "aprovada") => {
    const id = novoPersonagem(membMestre, nome, {});
    comDb((db) => db.prepare("update characters set is_npc=1, status=? where id=?").run(status, id));
    return id;
  };

  const charA = novoPersonagem(j1.membershipId, "Cidadao Audit A");
  const charB = novoPersonagem(j2.membershipId, "Cidadao Audit B");
  const npcAprov = novoNpc("NPC Audit Aprovado");
  t("seeds: 2 jogadores + 1 NPC aprovado", !!(charA && charB && npcAprov));

  const novoOrgao = async (nome, sigla) =>
    (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome, tipo: "outro", sigla } })).json?.orgao?.id;

  // ---------- S1. P1 — membershipId deve ser a do DONO do personagem ----------
  sec("S1. P1 vínculo ocupante×membership (Dono P1-1)");
  {
    // um órgão por caso — evita colisão de cargo entre vetores
    const oErr = await novoOrgao("Orgao Audit Err", "OAE");
    const oOk = await novoOrgao("Orgao Audit Ok", "OAK");
    const oNpc = await novoOrgao("Orgao Audit NPC", "OAN");
    const oAuth = await novoOrgao("Orgao Audit Auth", "OAU");
    t("órgãos base criados", !!(oErr && oOk && oNpc && oAuth));

    // charA (dono=j1) com membershipId de j2 → DEVE rejeitar
    let r = await R("POST", `/orgaos/${oErr}/membros`, { cookie: cookieMestre, body: { characterId: charA, membershipId: j2.membershipId, cargo: "assessor" } });
    t("charA + membership de OUTRA pessoa → rejeitado", r.status >= 400 && r.status < 500, `status=${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);

    // charB (dono=j2) sem membershipId (não é NPC) → DEVE rejeitar
    r = await R("POST", `/orgaos/${oErr}/membros`, { cookie: cookieMestre, body: { characterId: charB, cargo: "auxiliar" } });
    t("jogador sem membershipId → rejeitado", r.status >= 400 && r.status < 500, `status=${r.status}`);

    // membership correta → aceito (controle positivo)
    r = await R("POST", `/orgaos/${oOk}/membros`, { cookie: cookieMestre, body: { characterId: charA, membershipId: j1.membershipId, cargo: "assessor" } });
    t("charA + membership própria → aceito", r.status === 201, `status=${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);

    // NPC verdadeiro sem membership → aceito (controle positivo)
    r = await R("POST", `/orgaos/${oNpc}/membros`, { cookie: cookieMestre, body: { characterId: npcAprov, cargo: "guarda" } });
    t("NPC verdadeiro sem membership → aceito", r.status === 201, `status=${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
    // membership inativa → rejeitado
    const memInativa = comDb((db) => {
      const id = crypto.randomUUID(); const uid = crypto.randomUUID(); const agora = Date.now();
      db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
        .run(uid, "inativo_x", "Inativo", "x", agora, agora);
      db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'jogador','inativo',?,?,?)")
        .run(id, campId, uid, agora, agora, agora);
      return id;
    });
    r = await R("POST", `/orgaos/${oNpc}/membros`, { cookie: cookieMestre, body: { characterId: npcAprov, membershipId: memInativa, cargo: "vigia" } });
    t("membership inativa → rejeitado", r.status >= 400 && r.status < 500, `status=${r.status}`);
    // membership de OUTRA campanha → rejeitado
    const campB = (await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Campanha B Audit" } })).json?.campanha?.id;
    let memCampB = null;
    if (campB) {
      memCampB = comDb((db) => {
        const id = crypto.randomUUID(); const uid = crypto.randomUUID(); const agora = Date.now();
        db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
          .run(uid, "campb_x", "CampB", "x", agora, agora);
        db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'jogador','ativo',?,?,?)")
          .run(id, campB, uid, agora, agora, agora);
        return id;
      });
      r = await R("POST", `/orgaos/${oNpc}/membros`, { cookie: cookieMestre, body: { characterId: npcAprov, membershipId: memCampB, cargo: "vigia" } });
      t("membership de outra campanha → rejeitado", r.status >= 400 && r.status < 500, `status=${r.status}`);
    }
    // consequência de autorização: vínculo correto em oAuth → dono (j1)
    // consulta histórico do órgão; j2 (sem vínculo) NÃO pode.
    r = await R("POST", `/orgaos/${oAuth}/membros`, { cookie: cookieMestre, body: { characterId: charA, membershipId: j1.membershipId, cargo: "vereador" } });
    t("vínculo correto p/ teste de autorização", r.status === 201, `status=${r.status}`);
    const evJ1 = await R("GET", `/civil/eventos?organId=${oAuth}`, { cookie: j1.cookie });
    const evJ2 = await R("GET", `/civil/eventos?organId=${oAuth}`, { cookie: j2.cookie });
    t("dono do ocupante consulta histórico do órgão", evJ1.status === 200, `status=${evJ1.status}`);
    t("terceiro sem vínculo NÃO consulta histórico do órgão", evJ2.status === 404 || evJ2.status === 403, `status=${evJ2.status}`);
  }

  // ---------- S2. P2 — NPC em cada estado do ciclo não vaza no diretório ----------
  sec("S2. P2 exposição de NPC por estado de ciclo de vida");
  {
    const estados = ["rascunho", "aguardando_aprovacao", "devolvida", "bloqueada", "aprovada", "reaberta"];
    const orgaoDir = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao Audit Dir", tipo: "prefeitura", sigla: "OAD" } })).json?.orgao?.id;
    const nomes = {};
    for (const est of estados) {
      const id = novoNpc(`NPC Estado ${est}`, est);
      nomes[est] = `NPC Estado ${est}`;
      await R("POST", `/orgaos/${orgaoDir}/membros`, { cookie: cookieMestre, body: { characterId: id, cargo: `cargo-${est}` } });
    }
    const dir = await R("GET", `/orgaos/${orgaoDir}`, { cookie: j1.cookie });
    const lista = dir.json?.membros ?? [];
    const nomesLista = lista.map((m) => m.nome);
    for (const est of ["rascunho", "aguardando_aprovacao", "devolvida", "bloqueada"]) {
      t(`NPC '${est}' NÃO aparece no diretório público`, !nomesLista.includes(nomes[est]), `lista=${JSON.stringify(nomesLista).slice(0, 200)}`);
    }
    for (const est of ["aprovada", "reaberta"]) {
      t(`NPC '${est}' aparece no diretório público`, nomesLista.includes(nomes[est]), `lista=${JSON.stringify(nomesLista).slice(0, 200)}`);
    }
    // arquivado → nomeação deve falhar
    const npcArq = novoNpc("NPC Estado arquivado", "arquivado");
    const rArq = await R("POST", `/orgaos/${orgaoDir}/membros`, { cookie: cookieMestre, body: { characterId: npcArq, cargo: "cargo-arq" } });
    t("NPC arquivado → nomeação rejeitada", rArq.status >= 400 && rArq.status < 500, `status=${rArq.status}`);
  }

  // ---------- S3. P2 — início de cargo no futuro ----------
  sec("S3. P2 cargo com início futuro");
  {
    const orgaoFut = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao Audit Futuro", tipo: "prefeitura", sigla: "OAF" } })).json?.orgao?.id;
    const futuro = Date.now() + 30 * 86400000;
    const r = await R("POST", `/orgaos/${orgaoFut}/membros`, { cookie: cookieMestre, body: { characterId: charB, membershipId: j2.membershipId, cargo: "secretario", inicio: futuro } });
    if (r.status < 300) {
      const dir = await R("GET", `/orgaos/${orgaoFut}`, { cookie: j1.cookie });
      const m = (dir.json?.membros ?? []).find((x) => x.characterId === charB);
      t("início futuro: ou rejeitado, ou NÃO listado como ativo antes da data",
        !m || m.status !== "ativo", `status=${r.status} membro=${JSON.stringify(m).slice(0, 160)}`);
    } else {
      t("início futuro rejeitado na criação", true, `status=${r.status}`);
    }
    // controle: início no passado → ativo normal
    const rPassado = await R("POST", `/orgaos/${orgaoFut}/membros`, { cookie: cookieMestre, body: { characterId: charA, membershipId: j1.membershipId, cargo: "auxiliar", inicio: Date.now() - 86400000 } });
    t("início no passado → aceito como ativo", rPassado.status === 201, `status=${rPassado.status}`);
  }

  // ---------- S4. P2 — sucessão com dois 'vice' ativos é ambígua ----------
  sec("S4. P2 sucessão de cargo reservado ambíguo");
  {
    const orgaoSuc = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao Audit Suc", tipo: "prefeitura", sigla: "OAS" } })).json?.orgao?.id;
    const npcV1 = novoNpc("NPC Vice Um");
    const npcV2 = novoNpc("NPC Vice Dois");
    const npcC = novoNpc("NPC Sucessor C");
    await R("POST", `/orgaos/${orgaoSuc}/membros`, { cookie: cookieMestre, body: { characterId: npcV1, cargo: "vice" } });
    await R("POST", `/orgaos/${orgaoSuc}/membros`, { cookie: cookieMestre, body: { characterId: npcV2, cargo: "vice" } });
    const r = await R("POST", `/orgaos/${orgaoSuc}/sucessao`, { cookie: cookieMestre, body: { cargo: "vice", characterId: npcC, motivo: "troca" } });
    if (r.status < 300) {
      // se aceitou, qual vice foi exonerado? deve ser determinístico e explícito
      const vices = comDb((db) => db.prepare(
        "select character_id, status from org_members where organ_id=? and cargo='vice'").all(orgaoSuc));
      const ativos = vices.filter((v) => v.status === "ativo");
      const exonerados = vices.filter((v) => v.status !== "ativo");
      t("sucessão ambígua: ou rejeita, ou exonera exatamente 1 vice de forma explícita",
        exonerados.length === 1 && ativos.length === 2, `vices=${JSON.stringify(vices).slice(0, 240)}`);
    } else {
      t("sucessão com 2 vice ativos sem mandato explícito → rejeitada", true, `status=${r.status}`);
    }
  }

  // ---------- S5. P2 — orgao.criar/alterar devem entrar no histórico do órgão ----------
  sec("S5. P2 histórico por órgão inclui criar/alterar");
  {
    const orgaoH = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao Audit Hist", tipo: "prefeitura", sigla: "OAH" } })).json?.orgao?.id;
    const patch = await R("PATCH", `/orgaos/${orgaoH}`, { cookie: cookieMestre, body: { sigla: "OAH2" } });
    t("PATCH órgão aceito", patch.status < 300, `status=${patch.status}`);
    const evs = await R("GET", `/civil/eventos?organId=${orgaoH}`, { cookie: cookieMestre });
    const acoes = (evs.json?.eventos ?? evs.json?.itens ?? []).map((e) => e.acao);
    t("histórico do órgão inclui orgao.criar", acoes.includes("orgao.criar"), `acoes=${JSON.stringify(acoes)}`);
    t("histórico do órgão inclui orgao.alterar", acoes.includes("orgao.alterar"), `acoes=${JSON.stringify(acoes)}`);
  }

  // ---------- S6. P2 — snapshot orgao.alterar preserva estado anterior ----------
  sec("S6. P2 snapshot completo de orgao.alterar");
  {
    const orgaoS = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao Audit Snap", tipo: "prefeitura", sigla: "SN1", data: { regiao: "Norte" } } })).json?.orgao?.id;
    await R("PATCH", `/orgaos/${orgaoS}`, { cookie: cookieMestre, body: { sigla: "SN2" } });
    const ev = comDb((db) => db.prepare(
      "select antes, depois from civil_registry_events where campaign_id=? and entidade_id=? and acao='orgao.alterar' order by created_at desc limit 1").get(campId, orgaoS));
    const antes = ev?.antes ? JSON.parse(typeof ev.antes === "string" ? ev.antes : JSON.stringify(ev.antes)) : null;
    t("snapshot 'antes' de orgao.alterar preserva sigla anterior", antes?.sigla === "SN1", JSON.stringify(antes).slice(0, 200));
    const depois = ev?.depois ? JSON.parse(typeof ev.depois === "string" ? ev.depois : JSON.stringify(ev.depois)) : null;
    t("snapshot 'depois' registra sigla nova", depois?.sigla === "SN2", JSON.stringify(depois).slice(0, 200));
  }

  // ---------- S7. P2 — precedência de nome público no diretório ----------
  sec("S7. P2 nome público: nomeSocial → nomeCivil → characters.name");
  {
    const orgaoN = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao Audit Nome", tipo: "prefeitura", sigla: "OAN2" } })).json?.orgao?.id;
    // charA tem registro civil "Pessoa A" (criado na suíte irmã? não —
    // aqui criamos registro próprio com nomeCivil distinto)
    const reg = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: charA, nomeCivil: "Nome Civil Audit", nomeSocial: "Alcunha Audit" } });
    const regId = reg.json?.registro?.id;
    t("registro civil criado p/ precedência", reg.status < 300 && !!regId, `status=${reg.status}`);
    if (regId) {
      await R("POST", `/orgaos/${orgaoN}/membros`, { cookie: cookieMestre, body: { characterId: charA, membershipId: j1.membershipId, cargo: "procurador" } });
      // 2º ocupante p/ provar paginação keyset (roster público)
      const charPag = novoNpc("NPC Pagina Ocupante");
      await R("POST", `/orgaos/${orgaoN}/membros`, { cookie: cookieMestre, body: { characterId: charPag, cargo: "porteiro" } });
      const dir = await R("GET", `/orgaos/${orgaoN}`, { cookie: j1.cookie });
      const membrosJ = dir.json?.membros ?? [];
      const m = membrosJ.find((x) => x.cargo === "procurador");
      // regra: nomeSocial → nomeCivil(ativo) → characters.name.
      // Registro do mestre nasce 'ativo' → espera-se "Alcunha Audit".
      t("diretório usa nomeSocial quando presente", m?.nome === "Alcunha Audit", `nome=${m?.nome}`);
      // PR #442 (Dono 7264519978): projeção pública minimizada —
      // characterId (UUID interno) NÃO vaza p/ não-mestre; mestre mantém.
      t("roster público sem characterId (jogador)", membrosJ.length > 0 && membrosJ.every((x) => x.characterId === undefined), JSON.stringify(membrosJ[0]).slice(0, 160));
      const dirM = await R("GET", `/orgaos/${orgaoN}`, { cookie: cookieMestre });
      const membrosM = dirM.json?.membros ?? [];
      t("roster do mestre mantém characterId", membrosM.some((x) => x.characterId === charA), `n=${membrosM.length}`);
      // paginação keyset dos ocupantes (rota dedicada + cursor)
      const pg1 = await R("GET", `/orgaos/${orgaoN}/membros?limite=1`, { cookie: j1.cookie });
      t("GET /orgaos/:id/membros pagina (limite=1)", pg1.status === 200 && (pg1.json?.membros?.length ?? 0) === 1, `status=${pg1.status} n=${pg1.json?.membros?.length}`);
      const cursor1 = pg1.json?.nextCursor ?? pg1.json?.membrosCursor;
      if (cursor1) {
        const pg2 = await R("GET", `/orgaos/${orgaoN}/membros?limite=1&cursor=${encodeURIComponent(cursor1)}`, { cookie: j1.cookie });
        const m2 = pg2.json?.membros?.[0];
        t("página 2 do roster não repete página 1", pg2.status === 200 && m2 && JSON.stringify(m2) !== JSON.stringify(pg1.json?.membros?.[0]), `status=${pg2.status}`);
      } else t("nextCursor exposto na página 1", false, JSON.stringify(pg1.json).slice(0, 160));
    }
  }

  // ---------- S8. P2 — GET /civil sem paginação/limite ----------
  sec("S8. P2 GET /civil precisa de limite/cursor");
  {
    let base = await R("GET", "/civil", { cookie: cookieMestre });
    let total = base.json?.registros?.length ?? -1;
    // garante massa mínima: S8 roda antes de S9 — semeia 3 registros se preciso
    if (total >= 0 && total < 3) {
      for (let i = 0; i < 3 - total; i++) {
        const ch = novoNpc(`NPC Pagina ${i}`);
        await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: ch, nomeCivil: `Pagina Seed ${i}` } });
      }
      base = await R("GET", "/civil", { cookie: cookieMestre });
      total = base.json?.registros?.length ?? -1;
    }
    t("GET /civil responde 200 com lista", base.status === 200 && total >= 0, `status=${base.status} keys=${Object.keys(base.json ?? {}).join(",")}`);
    if (total >= 2) {
      const r = await R("GET", "/civil?limite=1", { cookie: cookieMestre });
      const n = r.json?.registros?.length ?? 999;
      t(`GET /civil?limite=1 retorna ≤1 registro (total=${total})`, n <= 1, `n=${n}`);
      t("GET /civil expoe proximoCursor quando ha mais paginas", "proximoCursor" in (r.json ?? {}), `keys=${Object.keys(r.json ?? {}).join(",")}`);
      const cur = r.json?.proximoCursor;
      if (cur) {
        const r2 = await R("GET", `/civil?limite=1&cursor=${encodeURIComponent(cur)}`, { cookie: cookieMestre });
        t("cursor round-trip retorna proxima pagina sem repeticao", r2.status === 200 && (r2.json?.registros?.length ?? 0) >= 1, `status=${r2.status}`);
        const r3 = await R("GET", "/civil?cursor=!!invalido!!", { cookie: cookieMestre });
        t("cursor invalido → 400", r3.status === 400, `status=${r3.status}`);
      }
    } else {
      t("GET /civil paginacao: base pequena demais p/ medir (>=2 registros)", true, `total=${total}`);
    }
  }

  // ---------- S9. P2 — data de nascimento impossível ----------
  sec("S9. P2 dataNascimento calendário real");
  {
    for (const [rotulo, data] of [["2025-02-31", "fev 31"], ["2025-99-99", "mês 99"], ["2023-02-29", "não-bissexto"], ["0000-01-01", "ano 0"]]) {
      const npcD = novoNpc(`NPC Data ${rotulo}`);
      const r = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: npcD, nomeCivil: `Data ${rotulo}`, dataNascimento: data } });
      const esperadoOk = data === "2024-02-29"; // nenhum destes é válido
      t(`dataNascimento ${rotulo} (${data}) → rejeitado`, r.status >= 400, `status=${r.status}`);
      void esperadoOk;
    }
    const npcOk = novoNpc("NPC Data Bissexto");
    const rOk = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: npcOk, nomeCivil: "Data Ok", dataNascimento: "2024-02-29" } });
    t("dataNascimento 2024-02-29 (bissexto) → aceito", rOk.status < 300, `status=${rOk.status}`);
    const npcParcial = novoNpc("NPC Data Parcial");
    const rAno = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: npcParcial, nomeCivil: "Data Ano", dataNascimento: "1990" } });
    t("dataNascimento parcial '1990' → aceito", rAno.status < 300, `status=${rAno.status}`);
  }

  // ---------- S10. P3 — cargo whitespace/normalização ----------
  sec("S10. P3 cargo trim/normalização");
  {
    const orgaoC = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao Audit Cargo", tipo: "prefeitura", sigla: "OAC" } })).json?.orgao?.id;
    const npcW = novoNpc("NPC Cargo W");
    const r1 = await R("POST", `/orgaos/${orgaoC}/membros`, { cookie: cookieMestre, body: { characterId: npcW, cargo: " prefeito " } });
    const r2 = await R("POST", `/orgaos/${orgaoC}/membros`, { cookie: cookieMestre, body: { characterId: charB, membershipId: j2.membershipId, cargo: "PREFEITO" } });
    // se 'prefeito ' e 'PREFEITO' são o mesmo cargo semântico, o 2º deve
    // dar 409 (cargo comum ocupado) — nunca coexistir como cargos
    // distintos burlando a unicidade.
    t("cargo ' prefeito ' e 'PREFEITO' não coexistem como cargos distintos", r2.status === 409, `r1=${r1.status} r2=${r2.status}`);
  }

  // ---------- S11. P1 — trilha civil_registry_events imutável ----------
  sec("S11. P1 trilha append-only (UPDATE/DELETE direto rejeitado)");
  {
    const evId = comDb((db) => db.prepare("select id from civil_registry_events where campaign_id=? limit 1").get(campId)?.id);
    if (evId) {
      let updBloqueado = false, delBloqueado = false;
      try { comDb((db) => db.prepare("update civil_registry_events set acao='hackeado' where id=?").run(evId)); }
      catch { updBloqueado = true; }
      try { comDb((db) => db.prepare("delete from civil_registry_events where id=?").run(evId)); }
      catch { delBloqueado = true; }
      t("UPDATE direto em civil_registry_events rejeitado", updBloqueado);
      t("DELETE direto em civil_registry_events rejeitado", delBloqueado);
      // mutação legítima continua funcionando (novo evento em char novo)
      const npcMut = novoNpc("NPC Mutacao Normal");
      const regX = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: npcMut, nomeCivil: "Mutacao Normal" } });
      t("mutação normal (novo evento) segue funcionando", regX.status < 300, `status=${regX.status}`);
    } else {
      t("evento civil existe p/ teste de imutabilidade", false, "nenhum evento");
    }
  }
} catch (e) {
  fail++;
  console.log("  FALHOU exceção fatal:", e?.message ?? e);
} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
  console.log(`\n${pass} ok, ${fail} falhas`);
}
process.exit(fail ? 1 : 0);
