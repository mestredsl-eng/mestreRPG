// 1.1.3 fatia 1 (#411) — cadastro civil + território + órgãos públicos.
// Prova via HTTP + banco descartável: CRUD, DP-civil (público × restrito),
// unicidade (slug/cargo/pessoa), sucessão atômica, eventos e 404 uniforme.
import crypto from "node:crypto";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("civil-organs");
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
  const charNpc = novoPersonagem(membMestre, "Guarda NPC", {});
  // marca NPC de verdade
  { const db = abrirDb(BANCO); db.prepare("update characters set is_npc=1 where id=?").run(charNpc); db.close(); }

  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);

  // ---------- Territórios ----------
  sec("Territórios — CRUD + unicidade + ciclo");
  let r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Valduvia", slug: "valduvia", tipo: "pais" } });
  t("mestre cria território raiz", r.status === 201, JSON.stringify(r.json));
  const terrRaiz = r.json.territorio.id;
  r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Capital", slug: "capital", parentId: terrRaiz, tipo: "cidade" } });
  t("cria filho", r.status === 201);
  const terrFilho = r.json.territorio.id;
  r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Dup", slug: "valduvia" } });
  t("slug duplicado na campanha → 409", r.status === 409, String(r.status));
  r = await R("POST", "/territorios", { cookie: j1.cookie, body: { nome: "X", slug: "x-j1" } });
  t("jogador não cria território → 403", r.status === 403, String(r.status));
  r = await R("PATCH", `/territorios/${terrRaiz}`, { cookie: cookieMestre, body: { parentId: terrFilho } });
  t("ciclo pai↔filho → 400", r.status === 400, String(r.status));
  r = await R("GET", "/territorios", { cookie: j1.cookie });
  t("jogador lista territórios", r.status === 200 && r.json.territorios.length === 2, JSON.stringify(r.json).slice(0, 120));

  // ---------- Cadastro civil ----------
  sec("Civil — criar/ler/DP-civil/permissões");
  r = await R("POST", "/civil", { cookie: cookieMestre, body: {
    characterId: charJ1, nomeCivil: "Cidadao Um", nomeSocial: "Cid",
    dataNascimento: "1985-03-12", estadoCivil: "solteiro",
    dadosRestritos: { endereco: "Rua A, 1", doc: "RG-123" },
  }});
  t("mestre cria registro civil", r.status === 201, JSON.stringify(r.json));
  const civilId = r.json.registro.id;
  r = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: charJ1, nomeCivil: "Dup" } });
  t("segundo registro mesmo personagem → 409", r.status === 409, String(r.status));

  // leitura: titular vê completo, outro jogador vê só público
  r = await R("GET", `/civil/personagens/${charJ1}`, { cookie: j1.cookie });
  t("titular lê registro completo c/ restritos", r.status === 200 && r.json.registro.dadosRestritos?.endereco === "Rua A, 1", JSON.stringify(r.json).slice(0, 160));
  r = await R("GET", `/civil/personagens/${charJ1}`, { cookie: j2.cookie });
  t("outro jogador vê só público (sem dadosRestritos)", r.status === 200 && !("dadosRestritos" in (r.json.registro ?? {})), JSON.stringify(r.json).slice(0, 160));
  t("público mantém campos civis", r.json.registro?.nomeCivil === "Cidadao Um" && r.json.registro?.estadoCivil === "solteiro");
  r = await R("GET", "/civil/personagens/char-inexistente", { cookie: j1.cookie });
  t("personagem inexistente → 404", r.status === 404);

  // auto-declaração do jogador: só próprio + nasce registro_pendente
  r = await R("POST", "/civil", { cookie: j2.cookie, body: { characterId: charJ2, nomeCivil: "Auto Declarado", situacao: "ativo", dadosRestritos: { obs: "auto" } } });
  t("jogador cria registro próprio", r.status === 201, JSON.stringify(r.json));
  t("auto-declaração nasce registro_pendente (situacao forjada ignorada)", r.json.registro.situacao === "registro_pendente", JSON.stringify(r.json));
  const civilJ2 = r.json.registro.id;
  r = await R("POST", "/civil", { cookie: j2.cookie, body: { characterId: charJ1, nomeCivil: "Sequestro" } });
  t("jogador não cria civil de outro → 404", r.status === 404, String(r.status));

  // PATCH titular: só dadosRestritos + nomeSocial
  r = await R("PATCH", `/civil/${civilJ2}`, { cookie: j2.cookie, body: { nomeSocial: "D2 Social", dadosRestritos: { a: 1 }, estadoCivil: "casado", nomeCivil: "Invadido" } });
  t("titular PATCH aceito", r.status === 200, JSON.stringify(r.json));
  r = await R("GET", `/civil/personagens/${charJ2}`, { cookie: cookieMestre });
  t("titular só alterou campos permitidos (nomeCivil intacto)", r.json.registro.nomeCivil === "Auto Declarado" && r.json.registro.nomeSocial === "D2 Social" && r.json.registro.estadoCivil === null, JSON.stringify(r.json.registro).slice(0, 200));
  r = await R("PATCH", `/civil/${civilId}`, { cookie: j2.cookie, body: { dadosRestritos: { hack: true } } });
  t("não-titular PATCH civil alheio → 404", r.status === 404, String(r.status));
  // P2 L2: diff em campo sensível exige lastro — forcarMestre+motivo.
  r = await R("PATCH", `/civil/${civilId}`, { cookie: cookieMestre, body: { estadoCivil: "casado", situacao: "ativo", forcarMestre: true, motivo: "retificacao de estado civil" } });
  t("mestre PATCH campos formais", r.status === 200, JSON.stringify(r.json));

  // busca pública não vaza dados restritos
  r = await R("GET", "/civil?q=Cidadao", { cookie: j2.cookie });
  t("busca retorna só campos públicos", r.status === 200 && r.json.registros.every((x) => !("dadosRestritos" in x)), JSON.stringify(r.json).slice(0, 160));

  // P2: dataNascimento = calendário real (leap completo: div4 exceto 100 salvo 400)
  const charData = novoPersonagem(j1.membershipId, "Teste Data Nasc");
  const charD1 = novoPersonagem(j1.membershipId, "Data Bissexta");
  const charD2 = novoPersonagem(j1.membershipId, "Data Seculo Biss");
  const charD3 = novoPersonagem(j1.membershipId, "Data Ano Parcial");
  for (const [rotulo, charId, data, esperado] of [
    ["dia inexistente 2025-02-31", charData, "2025-02-31", 400],
    ["mês inválido 2025-99-99", charData, "2025-99-99", 400],
    ["dia 0", charData, "2025-01-00", 400],
    ["31 em abril", charData, "2025-04-31", 400],
    ["bissexto real 2024-02-29", charD1, "2024-02-29", 201],
    ["século não-bissexto 1900-02-29", charData, "1900-02-29", 400],
    ["século bissexto 2000-02-29", charD2, "2000-02-29", 201],
    ["ano parcial YYYY", charD3, "1990", 201],
  ]) {
    r = await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: charId, nomeCivil: `Data ${rotulo}`, dataNascimento: data } });
    t(`dataNascimento ${rotulo} → ${esperado}`, r.status === esperado, `${r.status} ${JSON.stringify(r.json)}`);
  }
  // PATCH exercita o mesmo validador sem colidir na unicidade
  r = await R("PATCH", `/civil/${civilId}`, { cookie: cookieMestre, body: { dataNascimento: "2023-02-29" } });
  t("PATCH dataNascimento 2023-02-29 (não-bissexto) → 400", r.status === 400, `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("PATCH", `/civil/${civilId}`, { cookie: cookieMestre, body: { dataNascimento: "2024-02-29", forcarMestre: true, motivo: "correcao de registro" } });
  t("PATCH dataNascimento 2024-02-29 (bissexto) → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json)}`);

  // P2: paginação /civil — keyset id + limite + cursor inválido + LIKE escapado
  r = await R("GET", "/civil?limite=1", { cookie: j2.cookie });
  t("/civil limite=1 → 1 registro + proximoCursor", r.status === 200 && r.json.registros.length === 1 && typeof r.json.proximoCursor === "string", JSON.stringify(r.json).slice(0, 160));
  const idPag1 = r.json.registros[0]?.id;
  const cur1 = r.json.proximoCursor;
  r = await R("GET", `/civil?limite=1&cursor=${encodeURIComponent(cur1)}`, { cookie: j2.cookie });
  t("/civil página 2 via cursor → registro seguinte, sem overlap",
    r.status === 200 && r.json.registros.length === 1 && r.json.registros[0].id !== idPag1,
    JSON.stringify(r.json).slice(0, 160));
  r = await R("GET", "/civil?cursor=!!!invalido!!!", { cookie: j2.cookie });
  t("/civil cursor inválido → 400", r.status === 400 && r.json?.erro === "cursor_invalido", `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("GET", "/civil?q=%25", { cookie: j2.cookie }); // q="%" literal — curinga escapado não casa nada
  t("/civil q='%' escapado → 0 registros (não casa tudo)", r.status === 200 && r.json.registros.length === 0, JSON.stringify(r.json).slice(0, 160));

  // ---------- Órgãos ----------
  sec("Órgãos — CRUD + diretório + membros + sucessão");
  r = await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Prefeitura de Valduvia", tipo: "prefeitura", sigla: "PMV", territoryId: terrFilho } });
  t("mestre cria órgão", r.status === 201, JSON.stringify(r.json));
  const orgaoId = r.json.orgao.id;
  r = await R("POST", "/orgaos", { cookie: j1.cookie, body: { nome: "Falsa", tipo: "outro" } });
  t("jogador não cria órgão → 403", r.status === 403);
  r = await R("GET", `/orgaos?territoryId=${terrFilho}`, { cookie: j1.cookie });
  t("diretório filtra por território", r.status === 200 && r.json.orgaos.length === 1);
  r = await R("GET", "/orgaos?tipo=prefeitura", { cookie: j2.cookie });
  t("diretório filtra por tipo", r.status === 200 && r.json.orgaos[0]?.nome === "Prefeitura de Valduvia");
  r = await R("GET", `/orgaos/${orgaoId}`, { cookie: j1.cookie });
  t("detalhe do órgão", r.status === 200 && r.json.orgao.sigla === "PMV");
  r = await R("GET", "/orgaos/org-inexistente", { cookie: j1.cookie });
  t("órgão inexistente → 404", r.status === 404);

  // membros: NPC puro (membershipId null) + jogador
  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charNpc, cargo: "guarda" } });
  t("nomeia NPC puro (sem membership)", r.status === 201, JSON.stringify(r.json));
  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charJ1, membershipId: j1.membershipId, cargo: "prefeito" } });
  t("nomeia jogador cargo prefeito", r.status === 201, JSON.stringify(r.json));
  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charNpc, cargo: "guarda" } });
  t("mesmo personagem 2º cargo ativo → 409", r.status === 409, String(r.status));
  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charJ2, membershipId: j2.membershipId, cargo: "prefeito" } });
  t("cargo comum ocupado → 409", r.status === 409, String(r.status));
  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charJ2, membershipId: j2.membershipId, cargo: "vice" } });
  t("cargo reservado 'vice' pode coexistir", r.status === 201, JSON.stringify(r.json));
  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: "char-x", cargo: "x" } });
  t("personagem inexistente → 404", r.status === 404);

  // P2: sucessão exige substituiMembroId — pego o id do mandato ativo
  r = await R("GET", `/orgaos/${orgaoId}`, { cookie: cookieMestre });
  const mandatoPrefeito = (r.json.membros ?? []).find((m) => m.cargo === "prefeito" && m.status === "ativo");
  const mandatoVice = (r.json.membros ?? []).find((m) => m.cargo === "vice" && m.status === "ativo");
  t("mandatos ativos localizados p/ vetores de sucessão", !!mandatoPrefeito?.id && !!mandatoVice?.id, JSON.stringify(r.json.membros?.map((m) => [m.cargo, m.id])));
  r = await R("POST", `/orgaos/${orgaoId}/sucessao`, { cookie: cookieMestre, body: { cargo: "prefeito", characterId: charJ2, membershipId: j2.membershipId } });
  t("sucessão sem substituiMembroId → 400 substitui_obrigatorio", r.status === 400 && r.json?.erro === "substitui_obrigatorio", `${r.status} ${JSON.stringify(r.json)}`);

  // sucessão com charJ2: ele já é 'vice' ativo no órgão → unique
  // parcial org_member_pessoa_ativa_idx proíbe 2 cargos ativos → 409
  // (correto: a pessoa não acumula mandatos no mesmo órgão)
  r = await R("POST", `/orgaos/${orgaoId}/sucessao`, { cookie: cookieMestre, body: { cargo: "prefeito", characterId: charJ2, membershipId: j2.membershipId, motivo: "fim de mandato", substituiMembroId: mandatoPrefeito.id } });
  t("sucessão p/ quem já tem cargo ativo → 409", r.status === 409, JSON.stringify(r.json));
  // sucessão limpa com personagem novo — P1-1: jogador exige
  // membershipId = characters.membershipId (dono real da ficha)
  const charJ2b = novoPersonagem(j2.membershipId, "Sucessor Dois");
  r = await R("GET", `/orgaos/${orgaoId}`, { cookie: cookieMestre });
  const prefeitos = (r.json.membros ?? []).filter((m) => m.cargo === "prefeito");
  t("prefeito original ainda único ativo", prefeitos.length === 1 && prefeitos[0].characterId === charJ1, JSON.stringify(prefeitos));

  // sucessão limpa com personagem novo
  r = await R("POST", `/orgaos/${orgaoId}/sucessao`, { cookie: cookieMestre, body: { cargo: "prefeito", characterId: charJ2b, membershipId: j2.membershipId, motivo: "reeleito", substituiMembroId: mandatoPrefeito.id } });
  t("sucessão com personagem novo → 201", r.status === 201, JSON.stringify(r.json));
  r = await R("GET", `/orgaos/${orgaoId}`, { cookie: cookieMestre });
  const prefeitos2 = (r.json.membros ?? []).filter((m) => m.cargo === "prefeito");
  t("prefeito trocou para sucessor", prefeitos2.length === 1 && prefeitos2[0].characterId === charJ2b, JSON.stringify(prefeitos2));

  // P2: organId nos eventos do próprio órgão + snapshots completos
  {
    const dbP = abrirDb(BANCO);
    const evCriar = dbP.prepare("select organ_id, depois from civil_registry_events where campaign_id=? and acao='orgao.criar' and entidade_id=?").get(campId, orgaoId);
    let dCriar = typeof evCriar?.depois === "string" ? JSON.parse(evCriar.depois) : evCriar?.depois;
    if (typeof dCriar === "string") dCriar = JSON.parse(dCriar);
    t("orgao.criar: organId + snapshot completo (sigla/data/status)", evCriar?.organ_id === orgaoId && dCriar?.sigla === "PMV" && "data" in (dCriar ?? {}) && dCriar?.status === "ativo", JSON.stringify(evCriar).slice(0, 200));
    const evNomear = dbP.prepare("select depois from civil_registry_events where campaign_id=? and acao='orgao.nomear' and character_id=? order by created_at desc limit 1").get(campId, charNpc);
    let dNomear = typeof evNomear?.depois === "string" ? JSON.parse(evNomear.depois) : evNomear?.depois;
    if (typeof dNomear === "string") dNomear = JSON.parse(dNomear);
    t("orgao.nomear: depois = mandato completo (status/inicio/fim)", dNomear?.status === "ativo" && "inicio" in (dNomear ?? {}) && "fim" in (dNomear ?? {}) && dNomear?.cargo === "guarda", JSON.stringify(dNomear).slice(0, 200));
    const evSuc = dbP.prepare("select depois, antes from civil_registry_events where campaign_id=? and acao='orgao.sucessao' order by created_at desc limit 1").get(campId);
    let dSuc = typeof evSuc?.depois === "string" ? JSON.parse(evSuc.depois) : evSuc?.depois;
    let aSuc = typeof evSuc?.antes === "string" ? JSON.parse(evSuc.antes) : evSuc?.antes;
    if (typeof dSuc === "string") dSuc = JSON.parse(dSuc);
    if (typeof aSuc === "string") aSuc = JSON.parse(aSuc);
    t("orgao.sucessao: substituiMembroId explícito + snapshots de mandato", dSuc?.substituiMembroId === mandatoPrefeito.id && aSuc?.cargo === "prefeito" && "inicio" in (aSuc ?? {}), JSON.stringify(dSuc).slice(0, 200));
    dbP.close();
  }

  // eventos do órgão: após P1-1, j2 É membro real do órgão (vice
  // charJ2 + prefeito charJ2b com membershipId=j2.membershipId) —
  // histórico segue o vínculo validado, não o papel declarado.
  r = await R("GET", `/civil/eventos?organId=${orgaoId}`, { cookie: cookieMestre });
  t("mestre lista eventos do órgão", r.status === 200 && r.json.eventos.length >= 4, `eventos=${r.json.eventos?.length}`);
  const acoes = new Set((r.json.eventos ?? []).map((e) => e.acao));
  t("eventos registram nomear+exonerar+sucessao", acoes.has("orgao.nomear") && acoes.has("orgao.exonerar") && acoes.has("orgao.sucessao"), [...acoes].join(","));
  r = await R("GET", `/civil/eventos?organId=${orgaoId}`, { cookie: j1.cookie });
  t("não-membro do órgão → 404 em eventos", r.status === 404, String(r.status));

  // ---------- eventos?characterId (F2) ----------
  sec("Eventos por personagem — F2");
  // civil.alterar do charJ1 existe (mestre PATCH estadoCivil)
  r = await R("GET", `/civil/eventos?characterId=${charJ1}`, { cookie: cookieMestre });
  t("mestre lista eventos do personagem", r.status === 200 && r.json.eventos.length >= 1, JSON.stringify(r.json).slice(0, 120));
  const acoesChar = new Set((r.json.eventos ?? []).map((e) => e.acao));
  t("eventos do charJ1 misturam civil+órgão do próprio personagem", acoesChar.has("civil.alterar") && acoesChar.has("orgao.exonerar"), [...acoesChar].join(","));
  t("todo evento retornado tem characterId=charJ1", (r.json.eventos ?? []).every((e) => e.characterId === charJ1));
  r = await R("GET", `/civil/eventos?characterId=${charJ1}`, { cookie: j1.cookie });
  t("titular lista próprios eventos", r.status === 200 && r.json.eventos.length >= 1);
  r = await R("GET", `/civil/eventos?characterId=${charJ1}`, { cookie: j2.cookie });
  t("outro jogador → 404 escopo_invalido", r.status === 404, String(r.status));
  r = await R("GET", `/civil/eventos?characterId=char-inexistente`, { cookie: cookieMestre });
  t("personagem inexistente p/ mestre → 404", r.status === 404, String(r.status));
  r = await R("GET", `/civil/eventos?characterId=${charJ1}&organId=${orgaoId}`, { cookie: cookieMestre });
  // AND real: só eventos que têm OS DOIS campos (ex.: orgao.exonerar
  // do prefeito charJ1 dentro deste órgão)
  t("filtros combinados (AND) coerente", r.status === 200 && (r.json.eventos ?? []).every((e) => e.characterId === charJ1 && e.organId === orgaoId) && r.json.eventos.length >= 1, JSON.stringify(r.json.eventos?.map((e) => e.acao)));
  r = await R("GET", `/civil/eventos?characterId=${charJ1}&organId=org-x`, { cookie: j1.cookie });
  t("titular c/ organId que não é dele → 404", r.status === 404, String(r.status));
  r = await R("GET", "/civil/eventos", { cookie: j1.cookie });
  t("sem escopo → 404", r.status === 404, String(r.status));

  // P2: paginação /civil/eventos — keyset (createdAt,id) + limite
  r = await R("GET", `/civil/eventos?organId=${orgaoId}&limite=1`, { cookie: cookieMestre });
  t("/eventos limite=1 → 1 evento + proximoCursor", r.status === 200 && r.json.eventos.length === 1 && typeof r.json.proximoCursor === "string", JSON.stringify(r.json).slice(0, 160));
  const evPag1 = r.json.eventos[0]?.id;
  r = await R("GET", `/civil/eventos?organId=${orgaoId}&limite=1&cursor=${encodeURIComponent(r.json.proximoCursor)}`, { cookie: cookieMestre });
  t("/eventos página 2 via cursor → evento seguinte, sem overlap",
    r.status === 200 && r.json.eventos.length === 1 && r.json.eventos[0].id !== evPag1, JSON.stringify(r.json).slice(0, 160));
  r = await R("GET", `/civil/eventos?organId=${orgaoId}&cursor=@@@`, { cookie: cookieMestre });
  t("/eventos cursor inválido → 400", r.status === 400 && r.json?.erro === "cursor_invalido", `${r.status} ${JSON.stringify(r.json)}`);

  // exonerar avulso
  r = await R("GET", `/orgaos/${orgaoId}`, { cookie: cookieMestre });
  const guarda = (r.json.membros ?? []).find((m) => m.cargo === "guarda");
  const vice = (r.json.membros ?? []).find((m) => m.cargo === "vice");
  if (guarda) {
    // preciso do id do vínculo — membrosAtivos retorna id do org_members
    r = await R("POST", `/orgaos/membros/${guarda.id}/exonerar`, { cookie: cookieMestre, body: {} });
    t("exonera guarda", r.status === 200, JSON.stringify(r.json));
  }
  // após exonerar, mesmo personagem pode ser renomeado? status != ativo libera unique parcial
  if (guarda) {
    r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charNpc, cargo: "guarda" } });
    t("renomear após exoneração → 201", r.status === 201, JSON.stringify(r.json));
  }

  // isolamento cross-campanha: órgão de outra campanha → 404
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Outra" } });
  const camp2Id = camp2.json?.campanha?.id;
  r = await req(BASE, "GET", `/campaigns/${camp2Id}/orgaos/${orgaoId}`, { cookie: cookieMestre });
  t("órgão de outra campanha → 404", r.status === 404, String(r.status));
  r = await req(BASE, "GET", `/campaigns/${camp2Id}/civil/personagens/${charJ1}`, { cookie: cookieMestre });
  t("civil cross-campanha → 404", r.status === 404, String(r.status));

  // ---------- P1-1: titularidade do ocupante (TG 7260852877) ----------
  sec("P1-1 — membershipId × characters.isNpc (titularidade real)");
  const charJ3 = novoPersonagem(j1.membershipId, "Titular Três");
  const charJ4 = novoPersonagem(j1.membershipId, "Sucessor Três");
  const charEdge = novoPersonagem(j1.membershipId, "Edge Case");
  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charJ3, cargo: "zelador" } });
  t("jogador sem membershipId → 422 membership_incompativel", r.status === 422 && r.json?.erro === "membership_incompativel", `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charJ3, membershipId: j2.membershipId, cargo: "zelador" } });
  t("jogador c/ membership de OUTRO jogador → 422", r.status === 422 && r.json?.erro === "membership_incompativel", `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charNpc, membershipId: j1.membershipId, cargo: "motorista" } });
  t("NPC c/ membershipId → 422 (NPC não tem conta)", r.status === 422 && r.json?.erro === "membership_incompativel", `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charJ3, membershipId: j1.membershipId, cargo: "zelador" } });
  t("jogador c/ membershipId = dono da ficha → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json)}`);
  // mesma regra na sucessão — validada ANTES de fechar o mandato atual
  r = await R("GET", `/orgaos/${orgaoId}`, { cookie: cookieMestre });
  const mandatoPref2 = (r.json.membros ?? []).find((m) => m.cargo === "prefeito" && m.status === "ativo");
  const mandatoVice2 = (r.json.membros ?? []).find((m) => m.cargo === "vice" && m.status === "ativo");
  r = await R("POST", `/orgaos/${orgaoId}/sucessao`, { cookie: cookieMestre, body: { cargo: "prefeito", characterId: charJ4, substituiMembroId: mandatoPref2.id } });
  t("sucessão jogador sem membershipId → 422", r.status === 422 && r.json?.erro === "membership_incompativel", `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("POST", `/orgaos/${orgaoId}/sucessao`, { cookie: cookieMestre, body: { cargo: "prefeito", characterId: charJ4, membershipId: j2.membershipId, substituiMembroId: mandatoPref2.id } });
  t("sucessão membership divergente → 422", r.status === 422 && r.json?.erro === "membership_incompativel", `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("GET", `/orgaos/${orgaoId}`, { cookie: cookieMestre });
  const prefeitosApos422 = (r.json.membros ?? []).filter((m) => m.cargo === "prefeito" && m.status === "ativo");
  t("422s não fecharam mandato: prefeito segue charJ2b", prefeitosApos422.length === 1 && prefeitosApos422[0].characterId === charJ2b, JSON.stringify(prefeitosApos422));

  // P2: substituiMembroId — escopo e compatibilidade de cargo
  r = await R("POST", `/orgaos/${orgaoId}/sucessao`, { cookie: cookieMestre, body: { cargo: "prefeito", characterId: charJ4, membershipId: j1.membershipId, substituiMembroId: crypto.randomUUID() } });
  t("substituiMembroId inexistente → 404 vinculo_inexistente", r.status === 404 && r.json?.erro === "vinculo_inexistente", `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("POST", `/orgaos/${orgaoId}/sucessao`, { cookie: cookieMestre, body: { cargo: "guarda", characterId: charJ4, membershipId: j1.membershipId, substituiMembroId: mandatoPref2.id } });
  t("cargo incompatível (prefeito→guarda) → 409", r.status === 409 && r.json?.erro === "cargo_sucessao_incompativel", `${r.status} ${JSON.stringify(r.json)}`);
  // cadeia reserva→cargo: o 'vice' (charJ2) pode ser sucedido por
  // mandato de cargo comum — prova do elo vice→titular adjudicado
  const charJ5 = novoPersonagem(j1.membershipId, "Vice Assumiu");
  r = await R("POST", `/orgaos/${orgaoId}/sucessao`, { cookie: cookieMestre, body: { cargo: "motorista", characterId: charJ5, membershipId: j1.membershipId, substituiMembroId: mandatoVice2.id, motivo: "vice assume" } });
  t("cadeia reserva→cargo: vice sucedido por motorista → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json)}`);
  r = await R("GET", `/orgaos/${orgaoId}`, { cookie: cookieMestre });
  const aposCadeia = r.json.membros ?? [];
  t("vice fechado + motorista ativo; prefeito intacto",
    !aposCadeia.some((m) => m.cargo === "vice" && m.status === "ativo")
      && aposCadeia.some((m) => m.cargo === "motorista" && m.characterId === charJ5 && m.status === "ativo")
      && aposCadeia.some((m) => m.cargo === "prefeito" && m.characterId === charJ2b && m.status === "ativo"),
    JSON.stringify(aposCadeia.map((m) => [m.cargo, m.characterId, m.status])));
  // membership inexistente no escopo: cross-campaign e inativa → 404
  let memCamp2 = null, memInativo = null;
  {
    const dbP = abrirDb(BANCO); const agoraP = Date.now();
    memCamp2 = dbP.prepare("select id from memberships where campaign_id=? limit 1").get(camp2Id).id;
    dbP.prepare("update characters set membership_id=? where id=?").run(memCamp2, charEdge);
    dbP.close();
  }
  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charEdge, membershipId: memCamp2, cargo: "inspetor" } });
  t("membership de outra campanha → 404 membership_inexistente", r.status === 404 && r.json?.erro === "membership_inexistente", `${r.status} ${JSON.stringify(r.json)}`);
  {
    const dbP = abrirDb(BANCO); const agoraP = Date.now();
    const uidInativo = crypto.randomUUID();
    memInativo = crypto.randomUUID();
    dbP.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
      .run(uidInativo, "inativo_teste", "Inativo", "x", agoraP, agoraP);
    dbP.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'jogador','bloqueado',?,?,?)")
      .run(memInativo, campId, uidInativo, agoraP, agoraP, agoraP);
    dbP.prepare("update characters set membership_id=? where id=?").run(memInativo, charEdge);
    dbP.close();
  }
  r = await R("POST", `/orgaos/${orgaoId}/membros`, { cookie: cookieMestre, body: { characterId: charEdge, membershipId: memInativo, cargo: "inspetor" } });
  t("membership inativa/bloqueada → 404 membership_inexistente", r.status === 404 && r.json?.erro === "membership_inexistente", `${r.status} ${JSON.stringify(r.json)}`);
  // histórico do órgão segue o vínculo REAL: j2 é membro via 'vice' (charJ2)
  r = await R("GET", `/civil/eventos?organId=${orgaoId}`, { cookie: j2.cookie });
  t("membro real lê histórico do órgão → 200", r.status === 200 && r.json.eventos.length >= 1, `${r.status}`);

  // ---------- F3: projeções + ordenação + histórico por papel ----------
  sec("F3 — diretório: ORDER BY, projeção pública e eventos mínimos");
  // órgão extra onde j1 segue INTEGRANTE ativo (diferente do órgão 1,
  // onde foi exonerado na sucessão) — prova de podeVerHistorico=true.
  r = await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Zeladoria Central", tipo: "outro" } });
  const orgaoZ = r.json.orgao.id;
  r = await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Almoxarifado", tipo: "outro" } });
  const orgaoA = r.json.orgao.id;
  r = await R("POST", `/orgaos/${orgaoZ}/membros`, { cookie: cookieMestre, body: { characterId: charJ1, membershipId: j1.membershipId, cargo: "comandante" } });
  t("j1 nomeado integrante ativo do órgão Z", r.status === 201, JSON.stringify(r.json));

  // ORDER BY server-side por nome (não por ordem de criação)
  r = await R("GET", "/orgaos", { cookie: j2.cookie });
  const nomes = (r.json.orgaos ?? []).map((o) => o.nome);
  const ordenado = [...nomes].sort((a, b) => a.localeCompare(b, "pt-BR"));
  t("lista ordenada por nome no servidor", JSON.stringify(nomes) === JSON.stringify(ordenado), nomes.join(" | "));

  // projeção pública: sem data/campaignId/createdAt; mestre recebe integral
  r = await R("GET", "/orgaos", { cookie: j2.cookie });
  const pub = r.json.orgaos?.[0] ?? {};
  t("não-mestre: órgão sem 'data' nem ids internos de campanha", !("data" in pub) && !("campaignId" in pub) && !("createdAt" in pub), JSON.stringify(Object.keys(pub)));
  r = await R("GET", "/orgaos", { cookie: cookieMestre });
  const mest = r.json.orgaos?.[0] ?? {};
  t("mestre recebe row integral (data presente)", "data" in mest && "campaignId" in mest, JSON.stringify(Object.keys(mest)));

  // detalhe: membros sem membershipId/id p/ não-mestre; podeVerHistorico por vínculo
  r = await R("GET", `/orgaos/${orgaoZ}`, { cookie: j2.cookie });
  t("detalhe não-membro: podeVerHistorico=false", r.json.podeVerHistorico === false, JSON.stringify(r.json).slice(0, 160));
  const memPub = (r.json.membros ?? [])[0] ?? {};
  // minimização (Dono 7264519978): characterId também fora da projeção pública
  t("membro público sem membershipId/id/characterId",
    !("membershipId" in memPub) && !("id" in memPub) && !("characterId" in memPub) && !!memPub.nome,
    JSON.stringify(Object.keys(memPub)));
  // P2: nome público canônico — charJ1 tem civil ativo c/ nomeSocial "Cid"
  t("membro público usa nome canônico (nomeSocial civil)", memPub.nome === "Cid", `nome=${memPub.nome}`);
  t("órgão público sem 'data' no detalhe", !("data" in (r.json.orgao ?? {})), JSON.stringify(Object.keys(r.json.orgao ?? {})));
  r = await R("GET", `/orgaos/${orgaoZ}`, { cookie: j1.cookie });
  t("integrante ativo: podeVerHistorico=true", r.json.podeVerHistorico === true);
  r = await R("GET", `/orgaos/${orgaoZ}`, { cookie: cookieMestre });
  const memMest = (r.json.membros ?? [])[0] ?? {};
  t("mestre: podeVerHistorico=true + membro integral c/ membershipId", r.json.podeVerHistorico === true && "membershipId" in memMest, JSON.stringify(Object.keys(memMest)));
  t("mestre vê nome da ficha + nomePublico canônico (alerta de divergência)", memMest.nome === "Cidadao Um" && memMest.nomePublico === "Cid", JSON.stringify({ nome: memMest.nome, nomePublico: memMest.nomePublico }));

  // eventos: não-mestre recebe SÓ {id, acao, createdAt}; mestre integral
  r = await R("GET", `/civil/eventos?organId=${orgaoZ}`, { cookie: j1.cookie });
  t("integrante lista eventos do órgão", r.status === 200 && r.json.eventos.length >= 1, JSON.stringify(r.json).slice(0, 160));
  const evMin = r.json.eventos?.[0] ?? {};
  t("evento não-mestre: só id/acao/createdAt", Object.keys(evMin).sort().join(",") === "acao,createdAt,id", Object.keys(evMin).join(","));
  r = await R("GET", `/civil/eventos?organId=${orgaoZ}`, { cookie: cookieMestre });
  const evFull = r.json.eventos?.[0] ?? {};
  t("evento mestre: payload integral (atorId/antes/depois)", "atorId" in evFull || "depois" in evFull, Object.keys(evFull).join(","));
  // não-integrante segue 404 (audience rule inalterada)
  r = await R("GET", `/civil/eventos?organId=${orgaoZ}`, { cookie: j2.cookie });
  t("não-integrante → 404 escopo_invalido", r.status === 404, String(r.status));
  // órgão A (Almoxarifado) sem membros: ninguém além do mestre vê histórico
  r = await R("GET", `/orgaos/${orgaoA}`, { cookie: j1.cookie });
  t("órgão sem ocupantes: detalhe ok, histórico negado", r.status === 200 && r.json.membros.length === 0 && r.json.podeVerHistorico === false, JSON.stringify(r.json).slice(0, 160));

  // ---------- F4: DELETE território + impacto FK + evento ----------
  sec("F4 — exclusão territorial auditada");
  r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Tmp Pai", slug: "tmp-pai", tipo: "regiao" } });
  const tmpPai = r.json.territorio.id;
  r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Tmp Filho", slug: "tmp-filho", parentId: tmpPai } });
  const tmpFilho = r.json.territorio.id;
  r = await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Órgão Tmp", tipo: "outro", territoryId: tmpPai } });
  const orgaoTmp = r.json.orgao.id;
  // NPC de lote com origem territorial — __npc.territorioId é fato
  // histórico (TG 7269128655): a exclusão NÃO o muta, só audita.
  const charNpcTerr = novoPersonagem(membMestre, "NPC Origem Tmp", { __npc: { origem: "lote", territorioId: tmpPai } });
  { const db = abrirDb(BANCO); db.prepare("update characters set is_npc=1 where id=?").run(charNpcTerr); db.close(); }
  r = await R("DELETE", `/territorios/${tmpPai}`, { cookie: j1.cookie });
  t("jogador não exclui território → 403", r.status === 403, String(r.status));
  r = await R("DELETE", `/territorios/${tmpPai}`, { cookie: cookieMestre });
  t("mestre exclui território → 200", r.status === 200, JSON.stringify(r.json));
  r = await R("GET", "/territorios", { cookie: cookieMestre });
  const tmpFilhoAgora = (r.json.territorios ?? []).find((x) => x.id === tmpFilho);
  t("filho vira raiz (parentId null via FK set null)", !!tmpFilhoAgora && tmpFilhoAgora.parentId === null, JSON.stringify(tmpFilhoAgora));
  r = await R("GET", `/orgaos/${orgaoTmp}`, { cookie: cookieMestre });
  t("órgão perde sede (territoryId null)", r.status === 200 && r.json.orgao.territoryId === null, JSON.stringify(r.json.orgao).slice(0, 120));
  r = await R("GET", `/civil/eventos?characterId=${charJ1}`, { cookie: cookieMestre });
  // evento territorio.excluir tem characterId NULL — busco via banco abaixo
  const dbF4 = abrirDb(BANCO);
  const parseJsonDuplo = (v) => { let x = typeof v === "string" ? JSON.parse(v) : v; if (typeof x === "string") x = JSON.parse(x); return x; };
  const evDel = dbF4.prepare("select acao, antes, depois from civil_registry_events where campaign_id=? and entidade_id=? and acao='territorio.excluir'").get(campId, tmpPai);
  const antesDel = parseJsonDuplo(evDel?.antes);
  const depDel = parseJsonDuplo(evDel?.depois);
  t("evento territorio.excluir persistido com antes", !!evDel && antesDel?.nome === "Tmp Pai", JSON.stringify(evDel));
  t("territorio.excluir: antes = snapshot completo c/ data (P2)", "data" in (antesDel ?? {}) && "slug" in (antesDel ?? {}), JSON.stringify(antesDel).slice(0, 160));
  // TG 7269128655 — trilha explícita por efeito colateral na mesma tx
  t("excluir.depois: contadores filhos/órgãos + npcsOrigem", depDel?.filhosRebaixados === 1 && depDel?.orgaosSemSede === 1
    && depDel?.npcsOrigem?.count === 1 && depDel?.npcsOrigem?.ids?.includes(charNpcTerr) && depDel?.npcsOrigem?.truncado === false,
    JSON.stringify(depDel).slice(0, 200));
  const evReb = dbF4.prepare("select acao, entidade, entidade_id, antes, depois from civil_registry_events where campaign_id=? and acao='territorio.rebaixar' and entidade_id=?").get(campId, tmpFilho);
  const depReb = parseJsonDuplo(evReb?.depois);
  const antReb = parseJsonDuplo(evReb?.antes);
  t("territorio.rebaixar por filho direto (parentId→null, motivo, paiExcluidoId)",
    evReb?.entidade === "territory" && depReb?.parentId === null && depReb?.motivo === "territorio_pai_excluido" && depReb?.paiExcluidoId === tmpPai && antReb?.parentId === tmpPai,
    JSON.stringify({ dep: depReb, ant: antReb }).slice(0, 240));
  const evSede = dbF4.prepare("select acao, entidade, entidade_id, organ_id, antes, depois from civil_registry_events where campaign_id=? and acao='orgao.perder_sede' and entidade_id=?").get(campId, orgaoTmp);
  const depSede = parseJsonDuplo(evSede?.depois);
  const antSede = parseJsonDuplo(evSede?.antes);
  t("orgao.perder_sede por órgão (territoryId→null, organId preenchido)",
    evSede?.entidade === "public_organ" && evSede?.organ_id === orgaoTmp && depSede?.territoryId === null && depSede?.motivo === "territorio_sede_excluido" && antSede?.territoryId === tmpPai,
    JSON.stringify({ dep: depSede, ant: antSede }).slice(0, 240));
  const npcTerrRow = dbF4.prepare("select data from characters where id=?").get(charNpcTerr);
  const npcTerrData = parseJsonDuplo(npcTerrRow?.data);
  t("__npc.territorioId preservado — referência histórica não mutada", npcTerrData?.__npc?.territorioId === tmpPai, JSON.stringify(npcTerrData?.__npc));
  dbF4.close();
  r = await R("DELETE", `/territorios/${tmpPai}`, { cookie: cookieMestre });
  t("excluir de novo → 404", r.status === 404, String(r.status));
  r = await req(BASE, "DELETE", `/campaigns/${camp2Id}/territorios/${tmpFilho}`, { cookie: cookieMestre });
  t("excluir território de outra campanha → 404", r.status === 404, String(r.status));
  // limpeza: remove o filho tmp, o órgão tmp e o NPC fixture
  await R("DELETE", `/territorios/${tmpFilho}`, { cookie: cookieMestre });
  { const db = abrirDb(BANCO); db.prepare("delete from public_organs where id=?").run(orgaoTmp); db.prepare("delete from characters where id=?").run(charNpcTerr); db.close(); }

  // ---------- P2b — backfill cargo legado + S2/S3 (Dono 7261497112) ----------
  sec("P2b — migration 0059 cargo canônico (scratch) + S2 NPC não aprovado + S3 início futuro");

  // (a) A migration é testada em SQLite descartável com esquema mínimo —
  // o banco do servidor já migrado não permite re-exercitar o backfill.
  const MIG_SQL = readFileSync(join(process.cwd(), "servidor/migrations/0060_411_cargo_legado_backfill.sql"), "utf8");
  const MIG_STMTS = MIG_SQL.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);
  const mkCargoDb = () => {
    const d = new Database(":memory:");
    d.exec("CREATE TABLE org_members(id TEXT PRIMARY KEY, campaign_id TEXT, organ_id TEXT, character_id TEXT, membership_id TEXT, cargo TEXT NOT NULL, inicio INTEGER NOT NULL, fim INTEGER, status TEXT NOT NULL DEFAULT 'ativo', created_at INTEGER, updated_at INTEGER)");
    d.exec("CREATE TABLE audit_logs(id TEXT PRIMARY KEY, actor_id TEXT, campaign_id TEXT, guild_id TEXT, action TEXT, detail TEXT, created_at INTEGER)");
    return d;
  };
  const seedCargo = (d, linhas) => {
    const ins = d.prepare("INSERT INTO org_members(id,campaign_id,organ_id,character_id,cargo,inicio,status) VALUES(?,?,?,?,?,?,?)");
    for (const l of linhas) ins.run(l.id, "c", l.organ, "ch" + l.id, l.cargo, 1, l.status ?? "ativo");
  };
  const runMig = (d) => { for (const s of MIG_STMTS) d.exec(s); };

  { // sem colisão → normaliza tudo + auditoria antes→depois
    const d = mkCargoDb();
    seedCargo(d, [
      { id: "a1", organ: "o1", cargo: "Prefeito" },
      { id: "a2", organ: "o1", cargo: " Vice " },
      { id: "a3", organ: "o2", cargo: "PREFEITO ", status: "exonerado" },
      { id: "a4", organ: "o2", cargo: "substituto ", status: "ativo" },
    ]);
    runMig(d);
    const cargos = d.prepare("SELECT id,cargo FROM org_members ORDER BY id").all();
    t("backfill sem colisão: cargo canônico em todos os status", cargos.every((x, i) => x.cargo === ["prefeito", "vice", "prefeito", "substituto"][i]), JSON.stringify(cargos));
    const audits = d.prepare("SELECT detail FROM audit_logs WHERE action='org_members.backfill_cargo_canonico'").all();
    t("backfill auditável: 1 linha por correção com antes→depois", audits.length === 4
      && audits.some((a) => a.detail.includes('"antes":"Prefeito"') && a.detail.includes('"depois":"prefeito"')), `audits=${audits.length}`);
    d.close();
  }
  { // colisão legada → aborta fail-closed, ZERO mutação
    const d = mkCargoDb();
    seedCargo(d, [
      { id: "b1", organ: "o1", cargo: "Prefeito" },
      { id: "b2", organ: "o1", cargo: "prefeito" },
      { id: "b3", organ: "o1", cargo: "PREFEITO ", status: "exonerado" },
    ]);
    let msg = "";
    try { runMig(d); } catch (e) { msg = String(e.message); }
    t("colisão legada → migration aborta com diagnóstico", /org_members_cargo_colisao_legado/.test(msg) && msg.includes("o1=prefeito"), msg);
    const cargos = d.prepare("SELECT cargo FROM org_members ORDER BY id").all().map((x) => x.cargo);
    t("colisão: nenhuma linha mutada (sem exoneração/mescla silenciosa)", cargos.join("|") === "Prefeito|prefeito|PREFEITO ", JSON.stringify(cargos));
    t("colisão: zero auditoria gravada", d.prepare("SELECT count(*) n FROM audit_logs").get().n === 0);
    d.close();
  }
  { // reservados ('vice'/'substituto') podem repetir canônico — sem colisão
    const d = mkCargoDb();
    seedCargo(d, [
      { id: "c1", organ: "o1", cargo: "Vice" },
      { id: "c2", organ: "o1", cargo: "vice " },
      { id: "c3", organ: "o1", cargo: "SUBSTITUTO", status: "ativo" },
    ]);
    runMig(d);
    const cargos = d.prepare("SELECT cargo FROM org_members ORDER BY id").all().map((x) => x.cargo);
    t("cargos reservados duplicados canônicos NÃO colidem", cargos.join("|") === "vice|vice|substituto", JSON.stringify(cargos));
    d.close();
  }

  // (b) S3 — início futuro rejeitado fail-closed na nomeação
  {
    const orgaoS3 = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao S3", tipo: "outro" } })).json.orgao.id;
    const futuro = Date.now() + 86400000;
    const evAntes = (() => { const d = abrirDb(BANCO); const n = d.prepare("select count(*) c from civil_registry_events where campaign_id=?").get(campId).c; d.close(); return n; })();
    r = await R("POST", `/orgaos/${orgaoS3}/membros`, { cookie: cookieMestre, body: { characterId: charJ1, membershipId: j1.membershipId, cargo: "ze", inicio: futuro } });
    t("S3: inicio futuro → 422 inicio_futuro", r.status === 422 && r.json?.erro === "inicio_futuro", `${r.status} ${JSON.stringify(r.json)}`);
    const evDepois = (() => { const d = abrirDb(BANCO); const n = d.prepare("select count(*) c from civil_registry_events where campaign_id=?").get(campId).c; d.close(); return n; })();
    t("S3: rejeição não grava evento civil", evDepois === evAntes, `${evAntes}→${evDepois}`);
    r = await R("POST", `/orgaos/${orgaoS3}/membros`, { cookie: cookieMestre, body: { characterId: charJ1, membershipId: j1.membershipId, cargo: "ze", inicio: Date.now() - 1000 } });
    t("S3: inicio passado → 201", r.status === 201, `${r.status} ${JSON.stringify(r.json)}`);
    const agoraBorda = Date.now();
    r = await R("POST", `/orgaos/${orgaoS3}/membros`, { cookie: cookieMestre, body: { characterId: charJ2, membershipId: j2.membershipId, cargo: "substituto", inicio: agoraBorda } });
    t("S3: fronteira inicio≈agora → 201 (cargo reservado)", r.status === 201, `${r.status} ${JSON.stringify(r.json)}`);
  }

  // (c) S2 — NPC não aprovado invisível na projeção pública do diretório
  {
    const orgaoS2 = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Orgao S2", tipo: "outro" } })).json.orgao.id;
    const statusNpc = ["rascunho", "aguardando_aprovacao", "devolvida", "bloqueada", "arquivado", "aprovada", "reaberta"];
    const ids = {};
    const agoraI = Date.now();
    const dbS2 = abrirDb(BANCO);
    for (const st of statusNpc) {
      const cid2 = novoPersonagem(membMestre, `Npc ${st}`);
      ids[st] = cid2;
      dbS2.prepare("update characters set is_npc=1, status=? where id=?").run(st, cid2);
      dbS2.prepare("insert into org_members (id,campaign_id,organ_id,character_id,membership_id,cargo,inicio,fim,status,created_at,updated_at) values (?,?,?,?,NULL,'vice',?,NULL,'ativo',?,?)")
        .run(crypto.randomUUID(), campId, orgaoS2, cid2, agoraI, agoraI, agoraI);
    }
    // mandato com início futuro (legado/import) — não é ocupação vigente
    const charFut = novoPersonagem(membMestre, "Npc Futuro");
    dbS2.prepare("update characters set is_npc=1, status='aprovada' where id=?").run(charFut);
    dbS2.prepare("insert into org_members (id,campaign_id,organ_id,character_id,membership_id,cargo,inicio,fim,status,created_at,updated_at) values (?,?,?,?,NULL,'substituto',?,NULL,'ativo',?,?)")
      .run(crypto.randomUUID(), campId, orgaoS2, charFut, agoraI + 86400000, agoraI, agoraI);
    dbS2.close();

    r = await R("GET", `/orgaos/${orgaoS2}`, { cookie: j1.cookie });
    t("S2: jogador lê diretório do órgão", r.status === 200, String(r.status));
    const nomesPub = new Set((r.json.membros ?? []).map((m) => m.nome));
    for (const st of ["rascunho", "aguardando_aprovacao", "devolvida", "bloqueada", "arquivado"]) {
      t(`S2: NPC '${st}' oculto do não-mestre`, !nomesPub.has(`Npc ${st}`), `status=${st}`);
    }
    t("S2: NPC 'aprovada' visível ao não-mestre", nomesPub.has("Npc aprovada"));
    t("S2: NPC 'reaberta' visível ao não-mestre", nomesPub.has("Npc reaberta"));
    t("S2/S3: mandato inicio futuro oculto da projeção pública", !nomesPub.has("Npc Futuro"));
    // Dono 7264519978: projeção pública sem characterId e sem as linhas
    // corrompidas — exatamente os 2 ocupantes legítimos visíveis.
    t("projeção pública: nenhum membro expõe characterId",
      (r.json.membros ?? []).every((m) => !("characterId" in m)),
      JSON.stringify((r.json.membros ?? [])[0]).slice(0, 160));
    t("isolamento+S2: projeção pública = só os 2 ocupantes legítimos",
      (r.json.membros ?? []).length === 2, JSON.stringify([...nomesPub]));
    r = await R("GET", `/orgaos/${orgaoS2}`, { cookie: cookieMestre });
    const visiveisMestre = new Set((r.json.membros ?? []).map((m) => m.characterId));
    t("S2: mestre vê TODOS os status (administração)", statusNpc.every((st) => visiveisMestre.has(ids[st])) && visiveisMestre.has(charFut),
      JSON.stringify([...visiveisMestre].length));

    // Dono 7261716699 — isolamento defensivo: linhas org_members
    // corrompidas/cruzadas (legado/import) NÃO podem vazar personagem
    // de outra campanha na projeção, nem para o mestre.
    const charCamp2 = crypto.randomUUID();
    const dbIso = abrirDb(BANCO);
    dbIso.prepare("insert into characters (id,campaign_id,membership_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
      .run(charCamp2, camp2Id, memCamp2, "Char Campanha Dois", "{}", "{}", "aprovada", 0, agoraI, agoraI);
    // (a) membership do órgão aponta campanha errada
    dbIso.prepare("insert into org_members (id,campaign_id,organ_id,character_id,membership_id,cargo,inicio,fim,status,created_at,updated_at) values (?,?,?,?,NULL,'vice',?,NULL,'ativo',?,?)")
      .run(crypto.randomUUID(), camp2Id, orgaoS2, charJ1, agoraI, agoraI, agoraI);
    // (b) personagem de OUTRA campanha pendurado no órgão desta
    dbIso.prepare("insert into org_members (id,campaign_id,organ_id,character_id,membership_id,cargo,inicio,fim,status,created_at,updated_at) values (?,?,?,?,NULL,'substituto',?,NULL,'ativo',?,?)")
      .run(crypto.randomUUID(), campId, orgaoS2, charCamp2, agoraI, agoraI, agoraI);
    dbIso.close();
    // Mestre: characterId segue íntegro (auditoria/administração).
    r = await R("GET", `/orgaos/${orgaoS2}`, { cookie: cookieMestre });
    const charsMest = new Set((r.json.membros ?? []).map((m) => m.characterId));
    t("isolamento: org_members.campaignId divergente oculto (mestre)", !charsMest.has(charJ1), `n=${charsMest.size}`);
    t("isolamento: characterId de outra campanha oculto (mestre)", !charsMest.has(charCamp2), `n=${charsMest.size}`);
    // Jogador: sem characterId — as mesmas linhas corrompidas não podem
    // aparecer; a prova de contagem acima (exatamente 2) já as cobre.
    r = await R("GET", `/orgaos/${orgaoS2}`, { cookie: j1.cookie });
    t("isolamento: projeção pública segue com 2 ocupantes após linhas corrompidas",
      (r.json.membros ?? []).length === 2, JSON.stringify((r.json.membros ?? []).map((m) => m.nome)));
    // limpeza do fixture corrompido — o validador de restore (corretamente)
    // rejeita domínio civil inconsistente; as linhas já provaram o vetor.
    const dbIsoClean = abrirDb(BANCO);
    dbIsoClean.prepare("delete from org_members where organ_id=? and character_id in (?,?)").run(orgaoS2, charJ1, charCamp2);
    dbIsoClean.prepare("delete from characters where id=?").run(charCamp2);
    dbIsoClean.close();
  }

  // (c2) Dono 7264519978 — ocupantes paginados por keyset: limite
  // reduzido + cursor cobrem todos sem duplicata/lacuna; a rota
  // /membros devolve as páginas seguintes com a mesma projeção.
  {
    r = await R("GET", `/orgaos/${orgaoId}?limite=1`, { cookie: cookieMestre });
    t("paginação: limite=1 devolve 1 membro + cursor", r.status === 200 && (r.json.membros ?? []).length === 1 && typeof r.json.membrosCursor === "string", JSON.stringify(r.json).slice(0, 160));
    const todos = [...(r.json.membros ?? [])];
    let cur = r.json.membrosCursor, paginas = 1, guardaLoop = 0;
    while (cur && guardaLoop++ < 50) {
      r = await R("GET", `/orgaos/${orgaoId}/membros?cursor=${encodeURIComponent(cur)}&limite=1`, { cookie: cookieMestre });
      t(`paginação: página ${paginas + 1} ok`, r.status === 200 && Array.isArray(r.json.membros), `${r.status}`);
      todos.push(...(r.json.membros ?? []));
      cur = r.json.nextCursor;
      paginas++;
    }
    const idsVistos = new Set(todos.map((m) => m.id));
    t("paginação: todas as páginas sem duplicata (id único)", idsVistos.size === todos.length, `n=${todos.length}`);
    r = await R("GET", `/orgaos/${orgaoId}?limite=500`, { cookie: cookieMestre });
    const idsFull = new Set((r.json.membros ?? []).map((m) => m.id));
    t("paginação: união das páginas = conjunto completo sem perda",
      idsVistos.size === idsFull.size && [...idsVistos].every((id) => idsFull.has(id)),
      `paginas=${idsVistos.size} full=${idsFull.size}`);
    // não-mestre também pagina, sem characterId em nenhuma página
    r = await R("GET", `/orgaos/${orgaoId}?limite=1`, { cookie: j1.cookie });
    const pub1 = r.json.membros ?? [];
    t("paginação pública: sem characterId", pub1.every((m) => !("characterId" in m)));
    r = await R("GET", `/orgaos/${orgaoId}/membros?cursor=${encodeURIComponent(r.json.membrosCursor ?? "")}&limite=1`, { cookie: j1.cookie });
    t("paginação pública: rota /membros responde", r.status === 200 && Array.isArray(r.json.membros), `${r.status}`);
    t("cursor inválido → 400", (await R("GET", `/orgaos/${orgaoId}/membros?cursor=!!!`, { cookie: j1.cookie })).status === 400);
  }

  // (d) Dono 7261812009 — schema estrito da sucessão: campo desconhecido
  // → 400 dados_invalidos, nada gravado (nunca strip silencioso).
  {
    r = await R("GET", `/orgaos/${orgaoId}`, { cookie: cookieMestre });
    const mandPref = (r.json.membros ?? []).find((m) => m.cargo === "prefeito" && m.status === "ativo");
    const evAntesSuc = (() => { const d = abrirDb(BANCO); const n = d.prepare("select count(*) c from civil_registry_events where campaign_id=?").get(campId).c; d.close(); return n; })();
    const charNovo = novoPersonagem(j1.membershipId, "Campo Extra");
    r = await R("POST", `/orgaos/${orgaoId}/sucessao`, { cookie: cookieMestre, body: { cargo: "prefeito", characterId: charNovo, membershipId: j1.membershipId, substituiMembroId: mandPref.id, campoFuturo: "x" } });
    t("sucessao campo desconhecido → 400 dados_invalidos", r.status === 400 && r.json?.erro === "dados_invalidos", `${r.status} ${JSON.stringify(r.json)}`);
    const evDepoisSuc = (() => { const d = abrirDb(BANCO); const n = d.prepare("select count(*) c from civil_registry_events where campaign_id=?").get(campId).c; d.close(); return n; })();
    t("sucessao rejeitada: zero eventos gravados", evDepoisSuc === evAntesSuc, `${evAntesSuc}→${evDepoisSuc}`);
    r = await R("GET", `/orgaos/${orgaoId}`, { cookie: cookieMestre });
    t("sucessao rejeitada: mandato atual intacto", (r.json.membros ?? []).some((m) => m.cargo === "prefeito" && m.status === "ativo" && m.characterId !== charNovo));
  }

  // (e) TG 7261846555/7261846779 — allowlist territorial deny-by-default:
  // data NUNCA sai para não-mestre; mestre recebe linha integral.
  {
    // C-Z1 (#411): zoneamento virou chave estruturada validada — a
    // fixture usa o shape novo; deny-by-default segue provado por
    // notaSecreta (e zoneamento também não sai: allowlist vazia).
    r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Terra Secreta", slug: "terra-secreta", data: { zoneamento: { zone_rules: [{ tipo: "uso", valor: "comercial" }] }, notaSecreta: "bastidor" } } });
    t("território com data sensível criado", r.status === 201, JSON.stringify(r.json));
    const terrSecreta = r.json.territorio.id;
    r = await R("GET", "/territorios", { cookie: j1.cookie });
    const pubTerr = (r.json.territorios ?? []).find((x) => x.id === terrSecreta);
    t("não-mestre: território sem chave 'data' (deny-by-default)", !!pubTerr && !("data" in pubTerr), JSON.stringify(pubTerr));
    t("não-mestre: campos públicos intactos (id/parentId/nome/slug/tipo)", !!pubTerr && pubTerr.nome === "Terra Secreta" && pubTerr.slug === "terra-secreta" && pubTerr.parentId === null, JSON.stringify(pubTerr));
    r = await R("GET", "/territorios", { cookie: cookieMestre });
    const mestTerr = (r.json.territorios ?? []).find((x) => x.id === terrSecreta);
    t("mestre: data integral preservada", !!mestTerr && mestTerr.data?.notaSecreta === "bastidor", JSON.stringify(mestTerr?.data));
    // hierarquia: filho do território secreto também projeta sem data
    r = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Bairro Secreto", slug: "bairro-secreto", parentId: terrSecreta } });
    const terrFilhoSec = r.json.territorio.id;
    r = await R("GET", `/territorios?parentId=${terrSecreta}`, { cookie: j2.cookie });
    const filhoPub = (r.json.territorios ?? [])[0];
    t("hierarquia intacta na projeção (parentId filtra + sem data)", !!filhoPub && filhoPub.id === terrFilhoSec && !("data" in filhoPub), JSON.stringify(r.json).slice(0, 200));
  }

  // ---------- Restore (domínio preservado, padrão internet) ----------
  sec("Restore — domínio civil sobrevive ao ciclo snapshot");
  // snapshot do estado atual; domínio civil NÃO entra no pacote
  // EstadoCampanha — restaurarEstado preserva via captura própria.
  let snap = await R("POST", "/snapshots", { cookie: cookieMestre, body: { description: "civil-pre-restore" } });
  t("snapshot criado", snap.status === 201 && !!snap.json?.id, JSON.stringify(snap.json).slice(0, 120));
  // mutação civil pós-snapshot: se o domínio fosse parte do pacote,
  // o restore reverteria; preservado ⇒ valor mutado permanece.
  await R("PATCH", `/civil/${civilId}`, { cookie: cookieMestre, body: { nacionalidade: "Valduvia", forcarMestre: true, motivo: "retificacao" } });
  let rest = await R("POST", `/snapshots/${snap.json.id}/restaurar`, { cookie: cookieMestre, body: { confirmacao: "RESTAURAR" } });
  t("restore executado", rest.status === 200, JSON.stringify(rest.json).slice(0, 160));
  r = await R("GET", `/civil/personagens/${charJ1}`, { cookie: cookieMestre });
  t("civil preservado pós-restore (nacionalidade mutada mantida)", r.status === 200 && r.json.registro.nacionalidade === "Valduvia", JSON.stringify(r.json).slice(0, 160));
  r = await R("GET", `/orgaos/${orgaoId}`, { cookie: cookieMestre });
  t("órgão + membros preservados", r.status === 200 && (r.json.membros ?? []).length >= 2, JSON.stringify(r.json.membros?.map((m) => m.cargo)));
  r = await R("GET", "/territorios", { cookie: j1.cookie });
  t("territórios preservados", r.status === 200 && r.json.territorios.length >= 2, `n=${r.json.territorios?.length}`);
  r = await R("GET", `/civil/eventos?organId=${orgaoId}`, { cookie: cookieMestre });
  t("trilha de eventos preservada", r.status === 200 && r.json.eventos.length >= 5, `eventos=${r.json.eventos?.length}`);

  // integridade: tabelas existem e FKs cascade
  const db = abrirDb(BANCO);
  const tabs = db.prepare("select name from sqlite_master where type='table' and name in ('territories','civil_records','public_organs','org_members','civil_registry_events')").all().map((x) => x.name);
  t("5 tabelas da fatia existem", tabs.length === 5, tabs.join(","));
  const evCount = db.prepare("select count(*) c from civil_registry_events where campaign_id=?").get(campId).c;
  t("eventos civis persistidos", evCount >= 6, `count=${evCount}`);
  db.close();
} finally {
  await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas`);
process.exit(fail ? 1 : 0);
