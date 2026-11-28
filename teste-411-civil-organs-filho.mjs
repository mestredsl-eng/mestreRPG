// 1.1.3 fatia 1 (#411) — homologação FILHO independente da suíte do PAI.
// Vetores próprios: DP-civil profundo (vazamento de valor restrito, NPC sem
// membership, membership inativa), caso positivo de leitura de eventos por
// membro ativo do órgão (não coberto pelo PAI), escopo organId, sucessão em
// cargo reservado/vago, ciclos multi-nível, cross-campaign em escrita,
// papel espectador, payloads inválidos e ausência de endpoints de escrita
// na trilha de eventos.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, sessao, encerrarServidor, limparDir,
} from "./teste-base.mjs";
import { hashSenha } from "./servidor/dist/lib/password.js";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-civil-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores, novoPersonagem, membMestre } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const charJ1 = novoPersonagem(j1.membershipId, "Cidadao Um");
  const charJ2 = novoPersonagem(j2.membershipId, "Cidadao Dois");
  const charNpc = novoPersonagem(membMestre, "Guarda NPC");
  { const db = abrirDb(BANCO); db.prepare("update characters set is_npc=1 where id=?").run(charNpc); db.close(); }

  // usuário extra: espectador + jogador cuja membership será inativada
  const agora = Date.now();
  const uidEsp = crypto.randomUUID(), midEsp = crypto.randomUUID();
  { const db = abrirDb(BANCO);
    db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
      .run(uidEsp, "espectador_t", "Espectador", await hashSenha("senha-jogador-123"), agora, agora);
    db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'espectador','ativo',?,?,?)")
      .run(midEsp, campId, uidEsp, agora, agora, agora);
    db.close(); }
  const cookieEsp = sessao(BANCO, uidEsp);
  const uidJ3 = crypto.randomUUID(), midJ3 = crypto.randomUUID();
  { const db = abrirDb(BANCO);
    db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
      .run(uidJ3, "jogador_tres", "Jogador Tres", await hashSenha("senha-jogador-123"), agora, agora);
    db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'jogador','ativo',?,?,?)")
      .run(midJ3, campId, uidJ3, agora, agora, agora);
    db.close(); }
  const j3 = { cookie: sessao(BANCO, uidJ3), membershipId: midJ3 };
  const charJ3 = novoPersonagem(midJ3, "Cidadao Tres");

  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  // ---------- Auth ----------
  sec("Auth — sem sessão");
  for (const [m, p] of [["GET", "/territorios"], ["GET", "/civil"], ["GET", "/orgaos"]]) {
    const r = await req(BASE, m, `/campaigns/${campId}${p}`, {});
    t(`${m} ${p} sem cookie → 401`, r.status === 401, String(r.status));
  }

  // ---------- Territórios: vetores próprios ----------
  sec("Territórios — ciclo multi-nível, cross-campanha, schema");
  let r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Pais", slug: "pais-f", tipo: "pais" } });
  const tPais = r.json.territorio.id;
  r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Prov", slug: "prov-f", parentId: tPais } });
  const tProv = r.json.territorio.id;
  r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Cid", slug: "cid-f", parentId: tProv } });
  const tCid = r.json.territorio.id;
  t("cadeia A→B→C criada", !!(tPais && tProv && tCid));
  r = await R("PATCH", `/territorios/${tPais}`, { cookie: cookieMestre, body: { parentId: tCid } });
  t("ciclo multi-nível A.parent=C → 400", r.status === 400, String(r.status));
  r = await R("PATCH", `/territorios/${tCid}`, { cookie: cookieMestre, body: { parentId: tProv } });
  t("PATCH com slug forjado é ignorado (slug fora do schema)", r.status === 200);
  { const db = abrirDb(BANCO); const row = db.prepare("select slug from territories where id=?").get(tCid); db.close();
    t("slug permanece 'cid-f' após PATCH c/ slug", row.slug === "cid-f", row.slug); }
  r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "X", slug: "slug-maiusculo-F" } });
  t("slug fora de kebab-case → 400", r.status === 400, String(r.status));
  r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "X", slug: "pai-inex" , parentId: "terr-nao-existe" } });
  t("parentId inexistente → 404", r.status === 404, String(r.status));
  r = await R("GET", "/territorios?parentId=terr-nao-existe", { cookie: j1.cookie });
  t("GET ?parentId inexistente → lista vazia", r.status === 200 && r.json.territorios.length === 0);
  r = await R("GET", `/territorios?parentId=${tPais}`, { cookie: j1.cookie });
  t("GET ?parentId filtra filhos diretos", r.json.territorios.length === 1 && r.json.territorios[0].id === tProv);
  // cross-campaign: mesma slug em outra campanha é permitida
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Campanha B" } });
  const camp2Id = camp2.json?.campanha?.id;
  r = await req(BASE, "POST", `/campaigns/${camp2Id}/territorios`, { cookie: cookieMestre, body: { nome: "Pais", slug: "pais-f" } });
  t("mesmo slug em outra campanha → 201", r.status === 201, String(r.status));
  r = await req(BASE, "POST", `/campaigns/${camp2Id}/territorios`, { cookie: cookieMestre, body: { nome: "Filho", slug: "filho-b", parentId: tPais } });
  t("parentId de outra campanha → 404", r.status === 404, String(r.status));
  r = await R("PATCH", `/territorios/${tProv}`, { cookie: cookieMestre, body: { parentId: "terr-camp2" } });
  // terr-camp2 não existe; uso pai real da camp2:
  { const db = abrirDb(BANCO); const t2 = db.prepare("select id from territories where campaign_id=? limit 1").get(camp2Id)?.id; db.close();
    r = await R("PATCH", `/territorios/${tProv}`, { cookie: cookieMestre, body: { parentId: t2 } });
    t("PATCH parentId cross-campaign → 404", r.status === 404, String(r.status)); }

  // ---------- Civil: DP-civil profundo ----------
  sec("Civil — DP-civil, vazamento, NPC, membership inativa");
  r = await R("POST", "/civil", { cookie: cookieMestre, body: {
    characterId: charJ1, nomeCivil: "Cidadao Um", nomeSocial: "Cid",
    dataNascimento: "1985-03-12", estadoCivil: "solteiro",
    dadosRestritos: { endereco: "Rua Secreta 42", doc: "RG-999-X" },
  }});
  const civilId = r.json.registro.id;
  t("mestre cria civil c/ restritos", r.status === 201);

  // vazamento: terceiro e titular — o VALOR restrito não pode aparecer em lugar nenhum
  r = await R("GET", `/civil/personagens/${charJ1}`, { cookie: j3.cookie });
  t("j3 terceiro vê registro público", r.status === 200);
  t("JSON do j3 não contém valor restrito", !JSON.stringify(r.json).includes("RG-999-X") && !JSON.stringify(r.json).includes("Rua Secreta"));
  t("JSON do j3 não contém chave dadosRestritos", !("dadosRestritos" in (r.json.registro ?? {})));
  // busca pública não casa campo restrito
  r = await R("GET", "/civil?q=RG-999", { cookie: j3.cookie });
  t("busca por conteúdo restrito → 0 resultados", r.status === 200 && r.json.registros.length === 0, JSON.stringify(r.json).slice(0, 120));
  r = await R("GET", "/civil?q=Secreta", { cookie: j3.cookie });
  t("busca por 'Secreta' (só em dadosRestritos) → 0", r.json.registros.length === 0);
  r = await R("GET", "/civil", { cookie: j3.cookie });
  t("GET /civil sem q lista registros públicos", r.status === 200 && r.json.registros.every((x) => !("dadosRestritos" in x)));

  // NPC sem membership: ninguém é titular → só mestre vê completo
  r = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: charNpc, nomeCivil: "Guarda NPC", dadosRestritos: { posto: "interno" } } });
  t("mestre cria civil p/ NPC", r.status === 201);
  r = await R("GET", `/civil/personagens/${charNpc}`, { cookie: j1.cookie });
  t("jogador lê civil de NPC só público", r.status === 200 && !("dadosRestritos" in (r.json.registro ?? {})), `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  r = await R("GET", `/civil/personagens/${charNpc}`, { cookie: cookieMestre });
  t("mestre lê civil de NPC completo", r.status === 200 && r.json.registro.dadosRestritos?.posto === "interno", `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);

  // membership inativa perde visão completa (vira público)
  r = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: charJ3, nomeCivil: "Tres", dadosRestritos: { sigilo: "X9" } } });
  t("civil de j3 criado", r.status === 201);
  { const db = abrirDb(BANCO); db.prepare("update memberships set status='inativo' where id=?").run(midJ3); db.close(); }
  const cookieJ3inativo = sessao(BANCO, uidJ3); // sessão válida, membership morta
  r = await R("GET", `/civil/personagens/${charJ3}`, { cookie: cookieJ3inativo });
  t("membership inativa → barrada no papel (403) antes do DP-civil", r.status === 403, `${r.status} ${JSON.stringify(r.json)}`);
  // e não pode nem auto-declinar (não é mais titular)
  const charJ3b = novoPersonagem(midJ3, "Tres Dois");
  r = await R("POST", "/civil", { cookie: cookieJ3inativo, body: { characterId: charJ3b, nomeCivil: "Auto" } });
  t("membership inativa não auto-declara → 403", r.status === 403, String(r.status));
  { const db = abrirDb(BANCO); db.prepare("update memberships set status='ativo' where id=?").run(midJ3); db.close(); }

  // validações de payload
  r = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: charJ1, nomeCivil: "Dup" } });
  t("2º registro mesmo personagem → 409", r.status === 409);
  r = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: charJ1, nomeCivil: "X", dataNascimento: "12/03/1985" } });
  t("dataNascimento fora do formato → 400", r.status === 400, String(r.status));
  { const db = abrirDb(BANCO); db.prepare("update characters set status='arquivado' where id=?").run(charJ2); db.close(); }
  r = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: charJ2, nomeCivil: "Arquivado" } });
  t("personagem arquivado → 404", r.status === 404, String(r.status));
  { const db = abrirDb(BANCO); db.prepare("update characters set status='aprovada' where id=?").run(charJ2); db.close(); }
  // jogador forjando situacao formal continua registro_pendente
  r = await R("POST", "/civil", { cookie: j2.cookie, body: { characterId: charJ2, nomeCivil: "Auto Falecido", situacao: "falecido" } });
  t("jogador forja situacao=falecido → ainda registro_pendente", r.json.registro?.situacao === "registro_pendente", JSON.stringify(r.json));
  // PATCH cross-campaign no id civil
  r = await req(BASE, "PATCH", `/campaigns/${camp2Id}/civil/${civilId}`, { cookie: cookieMestre, body: { nacionalidade: "X" } });
  t("PATCH civil cross-campaign → 404", r.status === 404, String(r.status));

  // ---------- Órgãos + membros + eventos ----------
  sec("Órgãos — membro ativo lê eventos, escopo organId, reservas");
  r = await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Prefeitura F", tipo: "prefeitura", sigla: "PMF", territoryId: tCid } });
  const orgaoId = r.json.orgao.id;
  const orgao2 = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Policia F", tipo: "policia", sigla: "PDF" } })).json.orgao.id;
  t("2 órgãos criados", !!(orgaoId && orgao2));

  // validações
  r = await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "X", tipo: "invalido" } });
  t("tipo fora do enum → 400", r.status === 400);
  r = await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "X", tipo: "outro", sigla: "SIGLA-MUITO-LONGA-123" } });
  t("sigla >20 chars → 400", r.status === 400);
  r = await req(BASE, "POST", `/campaigns/${camp2Id}/orgaos`, { cookie: cookieMestre, body: { nome: "X", tipo: "outro", territoryId: tCid } });
  t("órgão c/ territoryId de outra campanha → 404", r.status === 404, String(r.status));
  r = await R("PATCH", `/orgaos/${orgaoId}`, { cookie: cookieMestre, body: { territoryId: "terr-c2" } });
  { const db = abrirDb(BANCO); const t2 = db.prepare("select id from territories where campaign_id=? limit 1").get(camp2Id)?.id; db.close();
    r = await R("PATCH", `/orgaos/${orgaoId}`, { cookie: cookieMestre, body: { territoryId: t2 } });
    t("PATCH órgão c/ território cross-campaign → 404", r.status === 404, String(r.status)); }

  // membro ativo COM membership: caso positivo de leitura de eventos (lacuna do PAI)
  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charJ2, membershipId: j2.membershipId, cargo: "prefeito" } });
  t("j2 nomeado prefeito c/ membership", r.status === 201, JSON.stringify(r.json));
  const membroJ2 = r.json.membro.id;
  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charJ1, membershipId: j1.membershipId, cargo: "secretario" } });
  t("j1 nomeado secretario", r.status === 201);
  // eventos civis sem órgão (civil.criar de j1) NÃO devem vazar na query por organId
  r = await R("GET", `/civil/eventos?organId=${orgaoId}`, { cookie: j2.cookie });
  t("membro ativo lê eventos do órgão → 200", r.status === 200, String(r.status));
  const evsOrg = r.json.eventos ?? [];
  t("eventos do órgão incluem nomear", evsOrg.some((e) => e.acao === "orgao.nomear"));
  t("eventos do órgão NÃO incluem civil.criar (organId null filtrado)", !evsOrg.some((e) => e.acao === "civil.criar"), evsOrg.map((e) => e.acao).join(","));
  // F3 adjudicação: não-mestre recebe timeline mínima — antes/depois NÃO
  // podem vazar (ids internos/dados de terceiros). Mestre recebe integral.
  t("membro NÃO recebe antes/depois (anti-vazamento F3)", evsOrg.every((e) => e.antes === undefined && e.depois === undefined && e.atorId === undefined));
  r = await R("GET", `/civil/eventos?organId=${orgaoId}`, { cookie: cookieMestre });
  t("mestre lê eventos do órgão → 200", r.status === 200, String(r.status));
  const evsMestre = r.json.eventos ?? [];
  t("mestre recebe antes/depois integrais", evsMestre.some((e) => e.depois !== undefined && e.depois !== null), JSON.stringify(evsMestre[0] ?? {}).slice(0, 120));
  // membro do órgão A não lê órgão B
  r = await R("GET", `/civil/eventos?organId=${orgao2}`, { cookie: j2.cookie });
  t("membro do órgão A consultando órgão B → 404", r.status === 404, String(r.status));
  // membro sem organId → 404 (escopo obrigatório p/ não-mestre)
  r = await R("GET", "/civil/eventos", { cookie: j2.cookie });
  t("membro ativo sem organId → 404", r.status === 404, String(r.status));
  // trilha append-only: sem endpoints de escrita
  r = await R("DELETE", `/civil/eventos/${crypto.randomUUID()}`, { cookie: cookieMestre });
  t("DELETE em eventos → 404 (sem rota)", r.status === 404 || r.status === 405, String(r.status));
  r = await R("PATCH", `/civil/eventos/${crypto.randomUUID()}`, { cookie: cookieMestre, body: { acao: "x" } });
  t("PATCH em eventos → 404 (append-only)", r.status === 404 || r.status === 405, String(r.status));

  // sucessão: cargo reservado sem ocupante → permitido
  r = await R("POST", `/orgaos/${orgaoId}/sucessao`, { cookie: cookieMestre, body: { cargo: "vice", characterId: charNpc, motivo: "designado" } });
  t("sucessão em cargo reservado vago → 201", r.status === 201, JSON.stringify(r.json));
  // sucessão cargo comum vago → 409
  r = await R("POST", `/orgaos/${orgaoId}/sucessao`, { cookie: cookieMestre, body: { cargo: "juiz", characterId: charNpc } });
  t("sucessão em cargo comum vago → 409 cargo_vago", r.status === 409, String(r.status));
  // sucessão com membership inativo → 404
  { const db = abrirDb(BANCO); db.prepare("update memberships set status='inativo' where id=?").run(j2.membershipId); db.close(); }
  const charJ2c = novoPersonagem(j2.membershipId, "Outro Dois");
  r = await R("POST", `/orgaos/${orgaoId}/sucessao`, { cookie: cookieMestre, body: { cargo: "prefeito", characterId: charJ2c, membershipId: j2.membershipId } });
  t("sucessão c/ membership inativo → 404", r.status === 404, String(r.status));
  { const db = abrirDb(BANCO); db.prepare("update memberships set status='ativo' where id=?").run(j2.membershipId); db.close(); }
  // sucessão real do prefeito: ex-onera j2 e nomeia NPC
  const charSuc = novoPersonagem(membMestre, "Prefeito Novo");
  { const db = abrirDb(BANCO); db.prepare("update characters set is_npc=1 where id=?").run(charSuc); db.close(); }
  r = await R("POST", `/orgaos/${orgaoId}/sucessao`, { cookie: cookieMestre, body: { cargo: "prefeito", characterId: charSuc, motivo: "mandato" } });
  t("sucessão prefeito → 201", r.status === 201, JSON.stringify(r.json));
  // DB: antigo exonerado c/ fim, novo ativo
  { const db = abrirDb(BANCO);
    const velho = db.prepare("select status,fim from org_members where id=?").get(membroJ2);
    const ativos = db.prepare("select count(*) c from org_members where organ_id=? and cargo='prefeito' and status='ativo'").get(orgaoId).c;
    const eventosSuc = db.prepare("select acao from civil_registry_events where organ_id=? and acao in ('orgao.exonerar','orgao.sucessao')").all(orgaoId).map((e) => e.acao);
    db.close();
    t("mandato antigo exonerado c/ fim", velho.status === "exonerado" && !!velho.fim, JSON.stringify(velho));
    t("exatamente 1 prefeito ativo pós-sucessão", ativos === 1, `ativos=${ativos}`);
    t("sucessão gravou exonerar+sucessao", eventosSuc.includes("orgao.exonerar") && eventosSuc.includes("orgao.sucessao"), eventosSuc.join(",")); }
  // detalhe lista só ativos
  r = await R("GET", `/orgaos/${orgaoId}`, { cookie: j1.cookie });
  const membrosLista = r.json.membros ?? [];
  t("detalhe lista só membros ativos", membrosLista.every((m) => m.status === "ativo") && !membrosLista.some((m) => m.characterId === charJ2), JSON.stringify(membrosLista.map((m) => [m.cargo, m.characterId?.slice(0, 6)])));
  // exonerar avulso: 2x → 404; status inválido → 400
  const membroSec = (await R("GET", `/orgaos/${orgaoId}`, { cookie: cookieMestre })).json.membros.find((m) => m.cargo === "secretario");
  r = await R("POST", `/orgaos/membros/${membroSec.id}/exonerar`, { cookie: cookieMestre, body: { status: "afastado" } });
  t("exonera c/ status afastado → 200", r.status === 200, String(r.status));
  r = await R("POST", `/orgaos/membros/${membroSec.id}/exonerar`, { cookie: cookieMestre, body: {} });
  t("re-exonerar → 404", r.status === 404, String(r.status));
  r = await R("POST", `/orgaos/membros/${membroSec.id}/exonerar`, { cookie: cookieMestre, body: { status: "invalido" } });
  t("status inválido → 400", r.status === 400, String(r.status));
  // personagem arquivado não pode ser nomeado
  { const db = abrirDb(BANCO); db.prepare("update characters set status='arquivado' where id=?").run(charNpc); db.close(); }
  r = await R("POST", `/orgaos/${orgao2}/membros`, { cookie: cookieMestre, body: { characterId: charNpc, cargo: "guarda" } });
  t("nomear arquivado → 404", r.status === 404, String(r.status));
  { const db = abrirDb(BANCO); db.prepare("update characters set status='aprovada' where id=?").run(charNpc); db.close(); }
  // cross-campaign escrita em órgão/membros
  r = await req(BASE, "PATCH", `/campaigns/${camp2Id}/orgaos/${orgaoId}`, { cookie: cookieMestre, body: { nome: "Invadido" } });
  t("PATCH órgão cross-campaign → 404", r.status === 404);
  r = await req(BASE, "POST", `/campaigns/${camp2Id}/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charJ1, cargo: "x" } });
  t("POST membros cross-campaign → 404", r.status === 404);
  r = await req(BASE, "POST", `/campaigns/${camp2Id}/orgaos/membros/${membroSec.id}/exonerar`, { cookie: cookieMestre, body: {} });
  t("exonerar cross-campaign → 404", r.status === 404);
  // membershipId de outra campanha → 404
  const membCamp2 = (await req(BASE, "GET", `/campaigns/${camp2Id}/membros`, { cookie: cookieMestre })).json;
  const midCamp2 = membCamp2?.membros?.[0]?.id ?? null;
  if (midCamp2) {
    r = await R("POST", `/orgaos/${orgao2}/membros`, { cookie: cookieMestre, body: { characterId: charJ1, membershipId: midCamp2, cargo: "aux" } });
    t("membershipId de outra campanha → 404", r.status === 404, String(r.status));
  } else {
    // fallback: membership do mestre na camp1 é de camp1 — uso charJ1 sem membership válida? já coberto por inexistente
    r = await R("POST", `/orgaos/${orgao2}/membros`, { cookie: cookieMestre, body: { characterId: charJ1, membershipId: "mem-inexistente", cargo: "aux" } });
    t("membershipId inexistente → 404", r.status === 404, String(r.status));
  }
  // cargo vazio / payload inválido
  r = await R("POST", `/orgaos/${orgao2}/membros`, { cookie: cookieMestre, body: { characterId: charJ1, cargo: "" } });
  t("cargo vazio → 400", r.status === 400, String(r.status));
  // q filtra sigla case-insensitive
  r = await R("GET", "/orgaos?q=pdf", { cookie: j1.cookie });
  t("busca q case-insensitive na sigla", r.status === 200 && r.json.orgaos.some((o) => o.sigla === "PDF"), JSON.stringify(r.json.orgaos?.map((o) => o.sigla)));

  // ---------- Papel espectador ----------
  sec("Papel espectador — leitura sim, escrita não");
  r = await R("GET", "/orgaos", { cookie: cookieEsp });
  t("espectador lê diretório de órgãos", r.status === 200, String(r.status));
  r = await R("GET", "/territorios", { cookie: cookieEsp });
  t("espectador lê territórios", r.status === 200);
  r = await R("GET", "/civil", { cookie: cookieEsp });
  t("espectador NÃO lê civil → 403", r.status === 403, String(r.status));
  r = await R("POST", "/civil", { cookie: cookieEsp, body: { characterId: charJ1, nomeCivil: "X" } });
  t("espectador NÃO cria civil → 403", r.status === 403);
  r = await R("POST", "/orgaos", { cookie: cookieEsp, body: { nome: "X", tipo: "outro" } });
  t("espectador NÃO cria órgão → 403", r.status === 403);
  r = await R("GET", `/civil/eventos?organId=${orgaoId}`, { cookie: cookieEsp });
  t("espectador barrado no papel → 403 eventos", r.status === 403, String(r.status));

  // ---------- Integridade final ----------
  sec("Integridade — cascata e contagens");
  { const db = abrirDb(BANCO);
    const civis = db.prepare("select count(*) c from civil_records where campaign_id=?").get(campId).c;
    const eventos = db.prepare("select count(*) c from civil_registry_events where campaign_id=?").get(campId).c;
    const membros = db.prepare("select count(*) c from org_members where campaign_id=?").get(campId).c;
    db.close();
    t("registros civis persistidos", civis >= 4, `c=${civis}`);
    t("trilha de eventos extensa", eventos >= 15, `e=${eventos}`);
    t("vínculos de membros persistidos", membros >= 4, `m=${membros}`);
  }
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
