// 1.1.3 (#411) — lote de NPCs em blocos transacionais com checkpoint.
// Contrato TG 7252404297 + paths canônicos + Dono 7257232956 +
// prescrição TG 7257258093: ficha REAL validada+selada por item,
// __npc proveniência, catálogo versionado (8 chaves), escopo SÓ
// território (distribuição na prévia), CAS/concorrência, cancelamento
// por bloco, tetos server-side e pausa/retomada via limiteBlocos.
import crypto from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, comDb, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("npc-lotes");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const FLAG = join(DIR, "falha-flag.txt");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores } = c;
  const j1 = jogadores.jogador1;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  {
    const dbw = abrirDb(BANCO);
    try {
      const tpl = dbw.prepare("select current_version_id from sheet_templates where campaign_id=? and is_active=1 and is_default=1").get(campId);
      const ver = dbw.prepare("select structure from sheet_versions where id=?").get(tpl.current_version_id);
      const estrutura = JSON.parse(ver.structure);
      estrutura.secoes[0].campos.push({
        id: "conhecimento", label: "Conhecimentos", tipo: "selecao_nivel",
        semantico: "conhecimento", regraKind: "conhecimento",
      });
      dbw.prepare("update sheet_versions set structure=? where id=?").run(JSON.stringify(estrutura), tpl.current_version_id);
      const regras = dbw.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
      const agora = Date.now();
      dbw.prepare("insert into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
        .run(crypto.randomUUID(), regras.id, "conhecimento", "computador", "Computador", "Tecnologia e computação", null, JSON.stringify({ disponivel: true }), agora, agora);
    } finally { dbw.close(); }
  }
  const catalogo = JSON.parse(readFileSync(join(process.cwd(), "acervo", "pacote-completo-cacadores-cacados.v4.json"), "utf8"));
  const elementosAcervo = [];
  const coletarElementos = (valor) => {
    if (!valor || typeof valor !== "object") return;
    if (Array.isArray(valor)) {
      for (const item of valor) coletarElementos(item);
      return;
    }
    if ((valor.kind === "item" || valor.kind === "veiculo") && typeof valor.key === "string") {
      elementosAcervo.push(valor);
    }
    for (const filho of Object.values(valor)) coletarElementos(filho);
  };
  coletarElementos(catalogo);

  sec("Catálogo + Criação — validação, idempotência e prévia");
  // catálogo público v1 restrito aos perfis com gerador real (TG §3):
  // cidadao + profissional selecionáveis; demais chaves → 400
  for (const chave of ["cidadao", "profissional"]) {
    const rr = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 1, perfil: chave, requestId: `cat-${chave}` } });
    t(`perfil catálogo '${chave}' → 201`, rr.status === 201, `${chave}: ${rr.status} ${JSON.stringify(rr.json).slice(0,120)}`);
  }
  for (const chave of ["comerciante","funcionario_orgao","agente_seguranca","morador","antagonista","figura_publica"]) {
    const rr = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 1, perfil: chave, requestId: `cat-${chave}` } });
    t(`perfil planejado '${chave}' → 400 perfil_desconhecido`, rr.status === 400 && rr.json?.erro === "perfil_desconhecido", `${chave}: ${rr.status}`);
  }
  let r = await R("POST", "/npc/lotes", { cookie: j1.cookie, body: { quantidade: 2, perfil: "cidadao", requestId: "req-j1" } });
  t("jogador não cria lote → 403", r.status === 403, String(r.status));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 0, perfil: "cidadao", requestId: "r0" } });
  t("quantidade<1 → 400", r.status === 400, String(r.status));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 5001, perfil: "cidadao", requestId: "r-teto" } });
  t("quantidade acima do teto (5000) → 400", r.status === 400, String(r.status));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "cidadao", blocoTamanho: 1001, requestId: "r-bloco" } });
  t("blocoTamanho acima do teto (1000) → 400", r.status === 400, String(r.status));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "cidadao", blocoTamanho: 9, requestId: "r-bloco-min" } });
  t("blocoTamanho abaixo do mínimo (10) → 400", r.status === 400, String(r.status));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "nao-existe", requestId: "r-perfil" } });
  t("perfil fora do catálogo → 400 perfil_desconhecido", r.status === 400 && r.json?.erro === "perfil_desconhecido", JSON.stringify(r.json));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "cidadao", perfilVersion: 99, requestId: "r-pv" } });
  t("perfilVersion divergente do catálogo → 400", r.status === 400 && r.json?.erro === "perfil_version_incompativel", JSON.stringify(r.json));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "cidadao", requestId: "r-esc-org", escopo: { orgaos: [crypto.randomUUID()] } } });
  t("escopo de órgão → 400 escopo_nao_suportado", r.status === 400 && r.json?.erro === "escopo_nao_suportado", JSON.stringify(r.json));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "cidadao", requestId: "r-esc-terr", escopo: { territorios: [crypto.randomUUID()] } } });
  t("território inexistente → 400 territorio_invalido", r.status === 400 && r.json?.erro === "territorio_invalido", JSON.stringify(r.json));
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 2, perfil: "cidadao", requestId: "r3", campoExtra: 1 } });
  t("body com campo extra → 400 (strict)", r.status === 400, String(r.status));

  // territórios para o teste de escopo territorial
  const t1 = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Bairro Norte", slug: "bairro-norte", tipo: "bairro" } });
  const t2 = await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Bairro Sul", slug: "bairro-sul", tipo: "bairro" } });
  const terrN = t1.json?.territorio?.id;
  const terrS = t2.json?.territorio?.id;
  t("dois bairros criados", !!terrN && !!terrS, JSON.stringify([t1.json, t2.json]).slice(0, 200));

  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 5, perfil: "cidadao", blocoTamanho: 10, requestId: "lote-5", seed: "seed-fixa" } });
  t("mestre cria lote → 201", r.status === 201, JSON.stringify(r.json).slice(0, 200));
  const lote5 = r.json?.lote;
  const previa5 = r.json?.previa;
  t("status confirmado + total=5 + bloco=10 + perfilVersion=1", lote5?.status === "confirmado" && lote5?.totalPlanejado === 5 && lote5?.blocoTamanho === 10 && lote5?.perfilVersion === 1, JSON.stringify(lote5));
  t("prévia determinística: 3 nomes", Array.isArray(previa5?.amostra) && previa5.amostra.length === 3, JSON.stringify(previa5));
  {
    const cols = comDb(BANCO, (db) => db.prepare("select request_id,total_planejado,bloco_tamanho,perfil_version,seed,template_version_id from npc_lotes where id=?").get(lote5.id));
    t("colunas snake_case + template_version_id gravado", cols?.request_id === "lote-5" && cols?.total_planejado === 5 && cols?.bloco_tamanho === 10 && cols?.seed === "seed-fixa" && !!cols?.template_version_id, JSON.stringify(cols));
    const n = comDb(BANCO, (db) => db.prepare("select count(*) n from npc_lote_itens where lote_id=?").get(lote5.id).n);
    t("5 itens pendente gravados", n === 5, String(n));
  }
  const replay = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 5, perfil: "cidadao", blocoTamanho: 10, requestId: "lote-5", seed: "seed-fixa" } });
  t("replay requestId → 200 mesmo lote", replay.status === 200 && replay.json?.lote?.id === lote5.id && replay.json?.replay === true, JSON.stringify(replay.json).slice(0, 160));

  // lote com escopo territorial — distribuição na prévia + __npc.territorioId
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 4, perfil: "cidadao", blocoTamanho: 10, requestId: "lote-esc", escopo: { territorios: [terrN, terrS] } } });
  t("lote com escopo territorial → 201", r.status === 201, JSON.stringify(r.json).slice(0, 200));
  const loteEsc = r.json?.lote;
  const dist = r.json?.previa?.distribuicao;
  t("prévia.distribuicao: 2 por território", Array.isArray(dist) && dist.length === 2 && dist.every((d) => d.total === 2), JSON.stringify(dist));

  sec("Commit — ficha real + blocos transacionais");
  r = await R("GET", `/npc/lotes/${lote5.id}`, { cookie: cookieMestre });
  t("GET lote: estado + contadores", r.status === 200 && r.json?.lote?.status === "confirmado" && r.json?.itens?.some((i) => i.status === "pendente" && i.total === 5), JSON.stringify(r.json).slice(0, 200));
  r = await R("POST", `/npc/lotes/${lote5.id}/commit`, { cookie: cookieMestre });
  t("commit → concluido", r.status === 200 && r.json?.concluido === true && r.json?.lote?.status === "concluido", JSON.stringify(r.json).slice(0, 200));
  {
    const db = comDb(BANCO, (d) => ({
      chars: d.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n,
      civis: d.prepare("select count(*) n from civil_records where campaign_id=?").get(campId).n,
      eventos: d.prepare("select count(*) n from civil_registry_events where campaign_id=? and acao='civil.criar'").get(campId).n,
      mat: d.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.campaign_id=? and i.status_item='materializado' and i.character_id is not null and i.civil_record_id is not null").get(campId).n,
    }));
    // só o lote-5 commitou até aqui (5); lote-esc commita na sequência
    t("5 characters + 5 civis + 5 eventos + itens com FK", db.chars === 5 && db.civis === 5 && db.eventos === 5 && db.mat === 5, JSON.stringify(db));
    const ficha = comDb(BANCO, (d) => d.prepare("select id, template_version_id, data, status from characters where campaign_id=? and is_npc=1 and json_extract(data,'$.\"__npc\".loteId')=? limit 1").get(campId, lote5.id));
    t("ficha REAL: template_version_id da versão publicada", !!ficha?.template_version_id, String(ficha?.template_version_id));
    const dados = JSON.parse(ficha?.data ?? "{}");
    t("lote automático materializa tier comum", dados.__npcTier === "comum", String(dados.__npcTier));

    const tentativaJogadorTier = await R("PATCH", `/npc/${ficha.id}/tier`, {
      cookie: j1.cookie, body: { tier: "boss", motivo: "não autorizado" },
    });
    t("jogador não altera tier de NPC → 403", tentativaJogadorTier.status === 403, String(tentativaJogadorTier.status));

    r = await R("PATCH", `/npc/${ficha.id}/tier`, {
      cookie: cookieMestre, body: { tier: "boss", motivo: "Antagonista principal do arco" },
    });
    t("Mestre promove comum a Boss → 200", r.status === 200 && r.json?.tier === "boss"
      && r.json?.de === "comum" && r.json?.para === "boss", JSON.stringify(r.json).slice(0,180));

    r = await R("PATCH", `/npc/${ficha.id}/tier`, {
      cookie: cookieMestre, body: { tier: "mvp", motivo: "Progressão de ameaça aprovada" },
    });
    t("Mestre promove Boss a MVP → 200", r.status === 200 && r.json?.tier === "mvp"
      && r.json?.de === "boss", JSON.stringify(r.json).slice(0,180));

    r = await R("PATCH", `/npc/${ficha.id}/tier`, {
      cookie: cookieMestre, body: { tier: "deus", motivo: "Atribuição excepcional explícita do Mestre" },
    });
    t("DEUS só por ação explícita do Mestre, nunca por lote", r.status === 200 && r.json?.tier === "deus", JSON.stringify(r.json).slice(0,180));

    const dadosTierFinal = JSON.parse(comDb(BANCO, (d) => d.prepare("select data from characters where id=?").get(ficha.id)?.data ?? "{}"));
    const dadosAntesSemTier = { ...dados };
    const dadosDepoisSemTier = { ...dadosTierFinal };
    delete dadosAntesSemTier.__npcTier;
    delete dadosDepoisSemTier.__npcTier;
    t("tier não altera os demais dados da ficha", JSON.stringify(dadosAntesSemTier) === JSON.stringify(dadosDepoisSemTier),
      JSON.stringify({ antes: dadosAntesSemTier, depois: dadosDepoisSemTier }).slice(0,300));

    // Libera explicitamente a ficha/diretório apenas para provar as projeções:
    // a chave interna __npcTier nunca cruza a resposta pública.
    dadosTierFinal.__npcVisivel = { visivel: true, em: new Date().toISOString(), por: "teste", origem: "teste" };
    dadosTierFinal.__npcDiretorio = { visivel: true, em: new Date().toISOString(), por: "teste", origem: "teste" };
    {
      const dbw = abrirDb(BANCO);
      try {
        dbw.prepare("update characters set data=? where id=?").run(JSON.stringify(dadosTierFinal), ficha.id);
      } finally { dbw.close(); }
    }

    const detalhePublicoTier = await R("GET", `/npc/${ficha.id}`, { cookie: j1.cookie });
    t("ficha pública expõe tier no DTO, não a chave interna",
      detalhePublicoTier.status === 200 && detalhePublicoTier.json?.tier === "deus"
        && detalhePublicoTier.json?.data?.__npcTier === undefined,
      JSON.stringify(detalhePublicoTier.json).slice(0,240));

    const diretorioTier = await R("GET", "/diretorio", { cookie: j1.cookie });
    const entradaDiretorioTier = diretorioTier.json?.diretorio?.find((x) => x.characterId === ficha.id);
    t("diretório expõe tier só para NPC já elegível no diretório",
      entradaDiretorioTier?.tier === "deus" && !JSON.stringify(entradaDiretorioTier).includes("__npcTier"),
      JSON.stringify(entradaDiretorioTier));

    // A classificação não pode tornar um NPC oculto visível por tabela.
    dadosTierFinal.__npcVisivel = { visivel: false, em: new Date().toISOString(), por: "teste", origem: "teste" };
    dadosTierFinal.__npcDiretorio = { visivel: false, em: new Date().toISOString(), por: "teste", origem: "teste" };
    {
      const dbw = abrirDb(BANCO);
      try {
        dbw.prepare("update characters set data=? where id=?").run(JSON.stringify(dadosTierFinal), ficha.id);
      } finally { dbw.close(); }
    }
    const detalheOcultoTier = await R("GET", `/npc/${ficha.id}`, { cookie: j1.cookie });
    t("NPC oculto com tier DEUS não fica acessível por detalhe público",
      detalheOcultoTier.status === 404 && !JSON.stringify(detalheOcultoTier.json).includes("deus"),
      JSON.stringify(detalheOcultoTier.json));
    const diretorioOcultoTier = await R("GET", "/diretorio", { cookie: j1.cookie });
    const entradaOcultaTier = diretorioOcultoTier.json?.diretorio?.find((x) => x.characterId === ficha.id);
    t("NPC oculto com tier DEUS não aparece no diretório",
      !entradaOcultaTier && !JSON.stringify(diretorioOcultoTier.json).includes(ficha.id),
      JSON.stringify(entradaOcultaTier));

    const repeticaoTier = await R("PATCH", `/npc/${ficha.id}/tier`, {
      cookie: cookieMestre, body: { tier: "deus", motivo: "Repetição idempotente" },
    });
    t("repetir o mesmo tier é no-op idempotente", repeticaoTier.status === 200 && repeticaoTier.json?.inalterado === true, JSON.stringify(repeticaoTier.json).slice(0,160));
    const auditTier = comDb(BANCO, (d) => d.prepare(
      "select count(*) n from audit_logs where campaign_id=? and action='npc.tier' and json_extract(detail,'$.npcId')=?",
    ).get(campId, ficha.id).n);
    t("cada mudança efetiva tem auditoria; no-op não duplica", auditTier === 3, String(auditTier));
    t("ficha selada: __pontos.selo presente", !!dados.__pontos?.selo, JSON.stringify(dados.__pontos ?? null));
    t("__npc proveniência: origem/loteId/indice/perfil/perfilVersion", dados.__npc?.origem === "lote" && typeof dados.__npc?.loteId === "string" && typeof dados.__npc?.indice === "number" && dados.__npc?.perfil === "cidadao" && dados.__npc?.perfilVersion === 1, JSON.stringify(dados.__npc));
    const nomes = comDb(BANCO, (d) => d.prepare("select name from characters where campaign_id=? and is_npc=1 order by created_at limit 5").all(campId).map((x) => x.name));
    t("determinismo: 1º NPC = amostra[0]", nomes[0] === previa5?.amostra?.[0], `${nomes[0]} vs ${previa5?.amostra?.[0]}`);
  }
  // escopo territorial materializado
  r = await R("POST", `/npc/lotes/${loteEsc.id}/commit`, { cookie: cookieMestre });
  t("commit lote-esc → concluido", r.status === 200 && r.json?.concluido === true, JSON.stringify(r.json).slice(0, 160));
  {
    const totais = comDb(BANCO, (d) => ({
      chars: d.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n,
      terrs: d.prepare("select json_extract(data,'$.\"__npc\".territorioId') tid, count(*) n from characters where campaign_id=? and json_extract(data,'$.\"__npc\".loteId')=? group by tid order by tid").all(campId, loteEsc.id),
    }));
    t("9 characters após os dois lotes", totais.chars === 9, String(totais.chars));
    const ids = [terrN, terrS].sort();
    t("__npc.territorioId distribuído nos 2 bairros", totais.terrs.length === 2 && totais.terrs.every((x, i) => x.tid === ids[i] && x.n === 2), JSON.stringify(totais.terrs));
  }

  r = await R("POST", `/npc/lotes/${lote5.id}/commit`, { cookie: cookieMestre });
  t("commit em concluido → 409", r.status === 409, String(r.status));
  r = await R("POST", `/npc/lotes/${lote5.id}/cancelar`, { cookie: cookieMestre });
  t("cancelar concluido → 409", r.status === 409, String(r.status));

  sec("Retomada — falha injetada ENTRE blocos");
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 15, perfil: "cidadao", blocoTamanho: 10, requestId: "lote-15" } });
  const lote15 = r.json?.lote;
  writeFileSync(FLAG, "npc-lote-bloco");
  await encerrarServidor(proc); proc = null;
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks"), env: { MESTRE_FALHA_FLAG: FLAG } });
  await esperarSaudavel(BASE, proc);
  r = await R("POST", `/npc/lotes/${lote15.id}/commit`, { cookie: cookieMestre });
  t("commit com falha injetada → 500 falha_bloco", r.status === 500 && r.json?.erro === "falha_bloco", `status=${r.status} ${JSON.stringify(r.json)}`);
  {
    const st = comDb(BANCO, (db) => ({
      status: db.prepare("select status from npc_lotes where id=?").get(lote15.id).status,
      proc: db.prepare("select processados from npc_lotes where id=?").get(lote15.id).processados,
      mat: db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-15' and i.status_item='materializado'").get().n,
      pend: db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-15' and i.status_item='pendente'").get().n,
    }));
    t("bloco 1 íntegro (10), lote 'falhou'", st.status === "falhou" && st.proc === 10 && st.mat === 10 && st.pend === 5, JSON.stringify(st));
  }
  r = await R("POST", `/npc/lotes/${lote15.id}/commit`, { cookie: cookieMestre });
  t("retomada → concluido sem duplicatas", r.status === 200 && r.json?.concluido === true && r.json?.lote?.processados === 15, JSON.stringify(r.json?.lote));
  {
    const dup = comDb(BANCO, (db) => db.prepare("select count(*) n from (select character_id from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-15' and i.character_id is not null group by character_id having count(*)>1)").get().n);
    t("zero character_id duplicado", dup === 0, String(dup));
  }

  sec("Concorrência — dois commits simultâneos");
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 8, perfil: "cidadao", blocoTamanho: 10, requestId: "lote-8" } });
  const lote8 = r.json?.lote;
  const [cA, cB] = await Promise.all([
    R("POST", `/npc/lotes/${lote8.id}/commit`, { cookie: cookieMestre }),
    R("POST", `/npc/lotes/${lote8.id}/commit`, { cookie: cookieMestre }),
  ]);
  const codigos = [cA.status, cB.status].sort();
  t("exatamente um commit vence (200×409)", codigos[0] === 200 && codigos[1] === 409, JSON.stringify([cA.status, cB.status]));
  {
    const n = comDb(BANCO, (db) => db.prepare("select count(*) n from characters c join npc_lote_itens i on i.character_id=c.id join npc_lotes l on l.id=i.lote_id where l.request_id='lote-8'").get().n);
    t("exatamente 8 characters — sem duplicata de corrida", n === 8, String(n));
    const civ = comDb(BANCO, (db) => db.prepare("select count(*) n from civil_records cr join npc_lote_itens i on i.civil_record_id=cr.id join npc_lotes l on l.id=i.lote_id where l.request_id='lote-8'").get().n);
    t("exatamente 8 civil_records — sem órfão/duplicata", civ === 8, String(civ));
  }

  sec("Pausa/retomada — limiteBlocos por request");
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 25, perfil: "cidadao", blocoTamanho: 10, requestId: "lote-25" } });
  const lote25 = r.json?.lote;
  r = await R("POST", `/npc/lotes/${lote25.id}/commit`, { cookie: cookieMestre, body: { limiteBlocos: 1 } });
  t("commit limiteBlocos=1 → pausado com 10 processados", r.status === 200 && r.json?.pausado === true && r.json?.lote?.processados === 10, JSON.stringify(r.json?.lote));
  r = await R("POST", `/npc/lotes/${lote25.id}/commit`, { cookie: cookieMestre, body: { limiteBlocos: 2 } });
  t("2º commit retoma → concluido 25", r.status === 200 && r.json?.concluido === true && r.json?.lote?.processados === 25, JSON.stringify(r.json?.lote));
  r = await R("POST", `/npc/lotes/${lote25.id}/commit`, { cookie: cookieMestre, body: { limiteBlocos: 0 } });
  t("limiteBlocos fora da faixa → 400", r.status === 400, String(r.status));

  sec("Cancelamento — preserva materializados");
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 15, perfil: "cidadao", blocoTamanho: 10, requestId: "lote-4" } });
  const lote4 = r.json?.lote;
  writeFileSync(FLAG, "npc-lote-bloco");
  r = await R("POST", `/npc/lotes/${lote4.id}/commit`, { cookie: cookieMestre });
  t("commit lote-4 com falha → 500", r.status === 500, String(r.status));
  const antes = comDb(BANCO, (db) => db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-4' and i.status_item='materializado'").get().n);
  r = await R("POST", `/npc/lotes/${lote4.id}/cancelar`, { cookie: cookieMestre });
  t("cancelar lote falho → cancelado", r.status === 200 && r.json?.lote?.status === "cancelado", JSON.stringify(r.json?.lote));
  const depois = comDb(BANCO, (db) => ({
    mat: db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-4' and i.status_item='materializado'").get().n,
    pend: db.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-4' and i.status_item='pendente'").get().n,
    chars: db.prepare("select count(*) n from characters c join npc_lote_itens i on i.character_id=c.id join npc_lotes l on l.id=i.lote_id where l.request_id='lote-4'").get().n,
  }));
  t("materializados preservados, pendentes intactos, nada novo nasce", antes === 10 && depois.mat === 10 && depois.pend === 5 && depois.chars === 10, JSON.stringify({ antes, depois }));
  r = await R("POST", `/npc/lotes/${lote4.id}/commit`, { cookie: cookieMestre });
  t("commit em cancelado → 409", r.status === 409, String(r.status));

  sec("Preparação — crash entre fatias retomável por requestId");
  {
    // simula crash: lote 'preparando' com apenas 1 de 3 itens gravados
    const base = comDb(BANCO, (d) => d.prepare("select template_version_id, criado_por, regras_fingerprint from npc_lotes where request_id='lote-5'").get());
    const prepId = crypto.randomUUID();
    const dbw = abrirDb(BANCO);
    try {
      dbw.prepare(`insert into npc_lotes (id,campaign_id,request_id,status,perfil,perfil_version,template_version_id,regras_fingerprint,escopo_json,seed,total_planejado,bloco_tamanho,cursor_bloco,cursor_item,processados,falhas,criado_por,created_at,updated_at)
        values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        prepId, campId, "lote-prep", "preparando", "cidadao", 1, base.template_version_id, base.regras_fingerprint,
        "{}", "prep-seed", 3, 10, 0, 0, 0, 0, base.criado_por, Date.now(), Date.now());
      dbw.prepare(`insert into npc_lote_itens (id,lote_id,indice,chave_item,status_item,created_at) values (?,?,?,?,?,?)`)
        .run(crypto.randomUUID(), prepId, 0, "chave-prep-0", "pendente", Date.now());
    } finally { dbw.close(); }
    r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 3, perfil: "cidadao", requestId: "lote-prep" } });
    t("replay de 'preparando' → completa itens e confirma", r.status === 200 && r.json?.lote?.status === "confirmado" && r.json?.replay === true, JSON.stringify(r.json?.lote).slice(0, 160));
    const n = comDb(BANCO, (d) => d.prepare("select count(*) n from npc_lote_itens where lote_id=?").get(prepId).n);
    t("3 itens após retomada (sem duplicata por índice)", n === 3, String(n));
    r = await R("POST", `/npc/lotes/${prepId}/commit`, { cookie: cookieMestre });
    t("lote retomado comita normalmente", r.status === 200 && r.json?.concluido === true, String(r.status));
  }

  sec("Teto de população NPC — truncamento, 409 e retomada (TG 7271543397)");
  const popBase = comDb(BANCO, (d) => d.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n);
  const TETO = popBase + 12; // sobra exatamente 12 vagas para o lote-teto
  const definirTeto = (v) => {
    const dbw = abrirDb(BANCO);
    try {
      if (v == null) dbw.prepare("delete from server_settings where key='npc_populacao_teto'").run();
      else dbw.prepare("insert into server_settings(key,value,updated_at) values('npc_populacao_teto',?,?) on conflict(key) do update set value=excluded.value, updated_at=excluded.updated_at").run(String(v), Date.now());
    } finally { dbw.close(); }
  };
  definirTeto(TETO);
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 20, perfil: "cidadao", blocoTamanho: 10, requestId: "lote-teto" } });
  const loteTeto = r.json?.lote;
  t("lote-teto criado abaixo do teto", r.status === 201 && !!loteTeto?.id, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await R("POST", `/npc/lotes/${loteTeto.id}/commit`, { cookie: cookieMestre });
  t("commit que atinge o teto → 409 populacao_teto {teto,populacaoAtual}",
    r.status === 409 && r.json?.erro === "populacao_teto" && r.json?.teto === TETO && r.json?.populacaoAtual === TETO,
    `${r.status} ${JSON.stringify(r.json)}`);
  const popApos = comDb(BANCO, (d) => d.prepare("select count(*) n from characters where campaign_id=? and is_npc=1").get(campId).n);
  t("população para EXATAMENTE no teto (nunca ultrapassa)", popApos === TETO, `${popApos} vs ${TETO}`);
  {
    const st = comDb(BANCO, (d) => ({
      status: d.prepare("select status from npc_lotes where id=?").get(loteTeto.id).status,
      mat: d.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-teto' and i.status_item='materializado'").get().n,
      pend: d.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-teto' and i.status_item='pendente'").get().n,
      audit: d.prepare("select count(*) n from audit_logs where campaign_id=? and action='npc_lote.populacao_teto'").get(campId).n,
    }));
    t("lote 'pausado' + 12 materializados/8 pendentes + audit do motivo",
      st.status === "pausado" && st.mat === 12 && st.pend === 8 && st.audit >= 1, JSON.stringify(st));
  }
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 5, perfil: "cidadao", requestId: "lote-teto-2" } });
  t("criarLote com população no teto → 409 populacao_teto", r.status === 409 && r.json?.erro === "populacao_teto" && r.json?.populacaoAtual === TETO, `${r.status} ${JSON.stringify(r.json)}`);
  // teto sobe → retomada conclui o restante (config não retroage: quem
  // já nasceu fica; só novos commits respeitam o novo limite)
  definirTeto(TETO + 20);
  r = await R("POST", `/npc/lotes/${loteTeto.id}/commit`, { cookie: cookieMestre });
  t("retomada com teto maior → concluido", r.status === 200 && r.json?.concluido === true, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  definirTeto(null);

  sec("Ruleset congelado — fingerprint divergente aborta o lote");
  r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 10, perfil: "cidadao", blocoTamanho: 10, requestId: "lote-fp" } });
  const loteFp = r.json?.lote;
  t("lote-fp criado com fingerprint", !!loteFp?.regrasFingerprint, String(loteFp?.regrasFingerprint).slice(0, 40));
  {
    const dbw = abrirDb(BANCO);
    try {
      // fingerprint cobre ruleSetId+config+elementos — alterar o config
      // do ruleset ativo muda a impressão digital mesmo sem definitions
      dbw.prepare("update rule_sets set config = json_set(config, '$.pontosExtras', 1) where campaign_id=? and is_active=1").run(campId);
    } finally { dbw.close(); }
  }
  r = await R("POST", `/npc/lotes/${loteFp.id}/commit`, { cookie: cookieMestre });
  t("ruleset alterado → 409 regras_alteradas", r.status === 409 && r.json?.erro === "regras_alteradas", `${r.status} ${JSON.stringify(r.json)}`);
  {
    const st = comDb(BANCO, (d) => d.prepare("select status from npc_lotes where id=?").get(loteFp.id).status);
    const chars = comDb(BANCO, (d) => d.prepare("select count(*) n from npc_lote_itens i join npc_lotes l on l.id=i.lote_id where l.request_id='lote-fp' and i.status_item='materializado'").get().n);
    t("lote → 'falhou', zero NPCs nascidos após divergência", st === "falhou" && chars === 0, `${st}/${chars}`);
  }

  sec("Cross-campaign + listagem");
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Campanha B" } });
  const campB = camp2.json?.campanha?.id;
  r = await req(BASE, "GET", `/campaigns/${campB}/npc/lotes/${lote5.id}`, { cookie: cookieMestre });
  t("lote de outra campanha → 404", r.status === 404, String(r.status));
  r = await R("GET", "/npc/lotes", { cookie: cookieMestre });
  t("lista lotes da campanha", r.status === 200 && r.json?.lotes?.length === 11, JSON.stringify(r.json).slice(0, 160));
  r = await R("GET", "/npc/lotes", { cookie: j1.cookie });
  t("jogador não lista lotes → 403", r.status === 403, String(r.status));

  sec("Regressão da fábrica — natureza, Poder e patrimônio estruturado");
  // Usa o template isolado deste teste e a configuração canônica de natureza.
  // A natureza vem antes do Poder no algoritmo, mesmo se o campo Poder for
  // colocado antes dela na estrutura publicada.
  {
    const dbw = abrirDb(BANCO);
    try {
      const tpl = dbw.prepare("select current_version_id from sheet_templates where campaign_id=? and is_active=1 and is_default=1").get(campId);
      const ver = dbw.prepare("select structure from sheet_versions where id=?").get(tpl.current_version_id);
      const estrutura = JSON.parse(ver.structure);
      estrutura.secoes[0].campos.push(
        { id: "poderes", label: "Poderes", tipo: "selecao_multipla", semantico: "poder", regraKind: "poder" },
        { id: "natureza", label: "Natureza", tipo: "selecao_unica", opcoes: ["Humano", "Meta-humano", "Vampiro", "Lobisomem"] },
        { id: "inventario", label: "Inventário", tipo: "tabela", semantico: "item", colunas: [
          { key: "nome", label: "Item", tipo: "texto" },
          { key: "quantidade", label: "Quantidade", tipo: "inteiro" },
          { key: "peso", label: "Peso", tipo: "decimal" },
          { key: "valor", label: "Valor", tipo: "moeda" },
          { key: "descricao", label: "Descrição", tipo: "texto" },
        ] },
        { id: "veiculos", label: "Veículos", tipo: "tabela", regraKind: "veiculo", colunas: [
          { key: "marca", label: "Marca", tipo: "texto" },
          { key: "modelo", label: "Modelo", tipo: "texto" },
          { key: "ano", label: "Ano", tipo: "inteiro" },
          { key: "placa", label: "Placa", tipo: "texto" },
          { key: "cor", label: "Cor", tipo: "texto" },
          { key: "combustivel", label: "Combustível", tipo: "texto" },
          { key: "condicao", label: "Condição", tipo: "texto" },
          { key: "valor", label: "Valor", tipo: "moeda" },
        ] },
      );
      dbw.prepare("update sheet_versions set structure=? where id=?").run(JSON.stringify(estrutura), tpl.current_version_id);
      const rs = dbw.prepare("select id,config from rule_sets where campaign_id=? and is_active=1").get(campId);
      const cfg = JSON.parse(rs.config || "{}");
      cfg.sangue = {
        habilitado: true, campoNaturezaId: "natureza", naturezas: {
          "Humano": { categoriaContador: "H", recuperacao: "descansar" },
          "Meta-humano": { categoriaContador: "MH", metaHumanoComPoder: true, recuperacao: "descansar" },
          "Vampiro": { categoriaContador: "V", recuperacao: "alimentar" },
          "Lobisomem": { categoriaContador: "L", recuperacao: "descansar" },
        },
      };
      dbw.prepare("update rule_sets set config=? where id=?").run(JSON.stringify(cfg), rs.id);
    } finally { dbw.close(); }
  }
  const poderCriado = await R("POST", "/regras/elementos", { cookie: cookieMestre, body: {
    kind: "poder", key: "foco", name: "Foco mental", definition: { custoPontos: 0, disponivel: true },
  } });
  t("regra de Poder de teste criada", poderCriado.status === 201 || poderCriado.status === 200, `${poderCriado.status} ${JSON.stringify(poderCriado.json)}`);

  const loteRegressao = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: {
    quantidade: 40, perfil: "cidadao", blocoTamanho: 10, requestId: "factory-regression-40", seed: "factory-regression-40",
  } });
  const loteReg = loteRegressao.json?.lote;
  t("lote de regressão das 4 naturezas criado", loteRegressao.status === 201 && !!loteReg?.id, `${loteRegressao.status} ${JSON.stringify(loteRegressao.json).slice(0,180)}`);
  const commitReg = loteReg?.id ? await R("POST", `/npc/lotes/${loteReg.id}/commit`, { cookie: cookieMestre }) : { status: 0, json: null };
  t("lote de regressão materializado", commitReg.status === 200 && commitReg.json?.concluido === true, `${commitReg.status} ${JSON.stringify(commitReg.json).slice(0,180)}`);
  if (loteReg?.id && commitReg.status === 200) {
    const audit = comDb(BANCO, (d) => d.prepare("select c.data from characters c join npc_lote_itens i on i.character_id=c.id where i.lote_id=? and i.status_item='materializado' order by i.indice").all(loteReg.id).map((row) => JSON.parse(row.data)));
    const naturezas = new Set(audit.map((d) => d.natureza));
    const meta = audit.filter((d) => d.natureza === "Meta-humano");
    const comuns = audit.filter((d) => d.natureza !== "Meta-humano");
    const contamPoder = comuns.filter((d) => d.poderes !== undefined);
    const metaSemPoder = meta.filter((d) => !Array.isArray(d.poderes) || !d.poderes.includes("foco"));
    const tabelasInventadas = audit.filter((d) => d.inventario !== undefined || d.veiculos !== undefined);
    t("40 fichas auditadas", audit.length === 40, String(audit.length));
    t("as quatro naturezas aparecem na amostra", ["Humano", "Meta-humano", "Vampiro", "Lobisomem"].every((n) => naturezas.has(n)), JSON.stringify([...naturezas]));
    t("Meta-humanos explicitamente mapeados recebem Poder", meta.length > 0 && metaSemPoder.length === 0, `meta=${meta.length} semPoder=${metaSemPoder.length}`);
    t("Humanos, Vampiros e Lobisomens não recebem Poder genérico", comuns.length > 0 && contamPoder.length === 0, `comuns=${comuns.length} comPoder=${contamPoder.length}`);
    t("inventário e veículos permanecem ausentes sem dados de origem", tabelasInventadas.length === 0, String(tabelasInventadas.length));
  }

  sec("Profissão — patrimônio canônico no commit do lote");
  {
    const db = abrirDb(BANCO);
    try {
      const ruleSetId = db.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId)?.id;
      const tpl = db.prepare("select current_version_id from sheet_templates where campaign_id=? and is_active=1 and is_default=1").get(campId);
      const versao = db.prepare("select structure from sheet_versions where id=?").get(tpl.current_version_id);
      const estrutura = JSON.parse(versao.structure);
      estrutura.secoes[0].campos.push({
        id: "profissao-npc", label: "Profissão", tipo: "selecao_unica", semantico: "livre",
        obrigatorio: true, repetivel: false, visibilidade: "dono_mestre",
        editavelPor: "ambos", usadoEmTestes: false, regraKind: "profissao",
      });
      db.prepare("update sheet_versions set structure=? where id=?").run(JSON.stringify(estrutura), tpl.current_version_id);

      const agora = Date.now();
      db.prepare("delete from rule_definitions where rule_set_id=? and kind='profissao'").run(ruleSetId);
      db.prepare("insert into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
        .run(crypto.randomUUID(), ruleSetId, "profissao", "motorista", "Motorista", "Profissões", null, "{}", agora, agora);
      const chaves = [
        ["item", "smartphone_basico_de_uso_diario"], ["item", "carteira_nacional_habilitacao"],
        ["veiculo", "sedan"], ["veiculo", "hatch_comum"], ["veiculo", "picape"],
        ["veiculo", "moto_urbana"], ["veiculo", "van"],
      ];
      for (const [kind, key] of chaves) {
        const entrada = elementosAcervo.find((item) => item.kind === kind && item.key === key);
        if (!entrada) throw new Error(`Chave canônica ausente no Acervo v4: ${kind}:${key}`);
        db.prepare("insert or replace into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
          .run(crypto.randomUUID(), ruleSetId, entrada.kind, entrada.key, entrada.name, entrada.category, entrada.parentKey, JSON.stringify(entrada.definition), agora, agora);
      }
    } finally { db.close(); }
    r = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 1, perfil: "profissional", requestId: "lote-motorista-equipamentos", seed: "motorista-fixture" } });
    const loteMotorista = r.json?.lote;
    t("lote profissional com motorista → 201", r.status === 201 && !!loteMotorista?.id, JSON.stringify(r.json).slice(0, 180));
    r = await R("POST", `/npc/lotes/${loteMotorista?.id}/commit`, { cookie: cookieMestre });
    t("commit do profissional → concluído", r.status === 200 && r.json?.concluido === true, JSON.stringify(r.json).slice(0, 180));
    const patrimonio = comDb(BANCO, (d) => {
      const personagem = d.prepare("select c.id,c.data from characters c join npc_lote_itens i on i.character_id=c.id join npc_lotes l on l.id=i.lote_id where l.request_id='lote-motorista-equipamentos'").get();
      return {
        personagem,
        itens: personagem ? d.prepare("select name,data from inventory_entries where character_id=?").all(personagem.id) : [],
        veiculos: personagem ? d.prepare("select name,kind,owner_type,owner_id,data from vehicles where character_id=?").all(personagem.id) : [],
      };
    });
    const dados = JSON.parse(patrimonio.personagem?.data ?? "{}");
    const regrasItens = patrimonio.itens.map((item) => JSON.parse(item.data ?? "{}").regra);
    const smartphones = regrasItens.filter((regra) => regra?.kind === "item" && regra.key === "smartphone_basico_de_uso_diario");
    const regraVeiculo = JSON.parse(patrimonio.veiculos[0]?.data ?? "{}").regra;
    t("ficha mantém a profissão canônica motorista", dados["profissao-npc"] === "motorista", JSON.stringify(dados));
    t("motorista recebe CNH e um único smartphone canônicos no inventário", regrasItens.some((regra) => regra?.kind === "item" && regra.key === "carteira_nacional_habilitacao") && smartphones.length === 1, JSON.stringify(patrimonio.itens));
    t("motorista recebe veículo próprio canônico sem criar frota", patrimonio.veiculos.length === 1 && patrimonio.veiculos[0].owner_type === "personagem" && patrimonio.veiculos[0].owner_id === patrimonio.personagem?.id && patrimonio.veiculos[0].kind === (regraVeiculo?.key === "moto_urbana" ? "moto" : "carro") && regraVeiculo?.kind === "veiculo" && ["sedan", "hatch_comum", "picape", "moto_urbana"].includes(regraVeiculo.key), JSON.stringify(patrimonio.veiculos));

    const dbw = abrirDb(BANCO);
    try {
      dbw.prepare("delete from rule_definitions where rule_set_id=(select id from rule_sets where campaign_id=? and is_active=1) and kind='item' and key='carteira_nacional_habilitacao'").run(campId);
    } finally { dbw.close(); }
    const loteSemCatalogo = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 1, perfil: "profissional", requestId: "lote-motorista-sem-cnh", seed: "motorista-sem-cnh" } });
    const loteSemCnh = loteSemCatalogo.json?.lote;
    const commitSemCatalogo = loteSemCnh?.id
      ? await R("POST", `/npc/lotes/${loteSemCnh.id}/commit`, { cookie: cookieMestre })
      : { status: 0, json: null };
    const semCatalogo = comDb(BANCO, (d) => ({
      item: d.prepare("select status_item,erro,character_id from npc_lote_itens where lote_id=?").get(loteSemCnh?.id),
      personagens: d.prepare("select count(*) n from characters c join npc_lote_itens i on i.character_id=c.id where i.lote_id=?").get(loteSemCnh?.id).n,
      inventario: d.prepare("select count(*) n from inventory_entries ie join npc_lote_itens i on i.character_id=ie.character_id where i.lote_id=?").get(loteSemCnh?.id).n,
      veiculos: d.prepare("select count(*) n from vehicles v join npc_lote_itens i on i.character_id=v.character_id where i.lote_id=?").get(loteSemCnh?.id).n,
    }));
    t("lote sem item canônico falha fechado sem NPC ou patrimônio parcial", loteSemCatalogo.status === 201 && commitSemCatalogo.status === 200 && semCatalogo.item?.status_item === "erro" && semCatalogo.item?.character_id === null && semCatalogo.personagens === 0 && semCatalogo.inventario === 0 && semCatalogo.veiculos === 0, JSON.stringify({ semCatalogo, commit: commitSemCatalogo.json }));

    const dbw2 = abrirDb(BANCO);
    try {
      const ruleSetId = dbw2.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId)?.id;
      const agora = Date.now();
      dbw2.prepare("delete from rule_definitions where rule_set_id=? and kind='profissao'").run(ruleSetId);
      dbw2.prepare("insert into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
        .run(crypto.randomUUID(), ruleSetId, "profissao", "policial", "Policial", "Profissões", null, "{}", agora, agora);
      for (const key of ["pistola_servico", "municao_pistola", "colete_placas", "capacete_operacional", "luvas_operacionais", "radio_ht", "fone_comunicacao", "tonfa", "cassetete_profissional", "coldre_cintura"]) {
        const entrada = elementosAcervo.find((item) => item.kind === "item" && item.key === key);
        if (!entrada) throw new Error(`Chave canônica ausente no Acervo v4: item:${key}`);
        dbw2.prepare("insert or replace into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
          .run(crypto.randomUUID(), ruleSetId, entrada.kind, entrada.key, entrada.name, entrada.category, entrada.parentKey, JSON.stringify(entrada.definition), agora, agora);
      }
    } finally { dbw2.close(); }
    const lotePolicialResposta = await R("POST", "/npc/lotes", { cookie: cookieMestre, body: { quantidade: 1, perfil: "profissional", requestId: "lote-policial-equipamentos", seed: "policial-fixture" } });
    const lotePolicial = lotePolicialResposta.json?.lote;
    const commitPolicial = lotePolicial?.id
      ? await R("POST", `/npc/lotes/${lotePolicial.id}/commit`, { cookie: cookieMestre })
      : { status: 0, json: null };
    const patrimonioPolicial = comDb(BANCO, (d) => {
      const personagem = d.prepare("select c.id,c.data from characters c join npc_lote_itens i on i.character_id=c.id join npc_lotes l on l.id=i.lote_id where l.request_id='lote-policial-equipamentos'").get();
      return {
        personagem,
        equipamentos: personagem ? d.prepare("select name,kind,equipped,data from equipment_entries where character_id=?").all(personagem.id) : [],
        itens: personagem ? d.prepare("select name,data from inventory_entries where character_id=?").all(personagem.id) : [],
      };
    });
    const equipamentoPistola = patrimonioPolicial.equipamentos
      .find((equipamento) => JSON.parse(equipamento.data ?? "{}").regra?.key === "pistola_servico");
    const regraEquipamentoPolicial = JSON.parse(equipamentoPistola?.data ?? "{}").regra;
    const pistolaNoInventario = patrimonioPolicial.itens
      .map((item) => JSON.parse(item.data ?? "{}").regra)
      .some((regra) => regra?.key === "pistola_servico");
    t("policial recebe pistola canônica em equipamentos sem duplicar inventário", lotePolicialResposta.status === 201 && commitPolicial.status === 200 && equipamentoPistola?.kind === "arma" && equipamentoPistola.equipped === 0 && regraEquipamentoPolicial?.kind === "item" && regraEquipamentoPolicial.key === "pistola_servico" && !pistolaNoInventario, JSON.stringify(patrimonioPolicial));

    await encerrarServidor(proc); proc = null;
    proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
    await esperarSaudavel(BASE, proc);
    const retornoInventario = await req(BASE, "GET", `/characters/${patrimonio.personagem?.id}/inventario`, { cookie: cookieMestre });
    const retornoVeiculos = await req(BASE, "GET", `/characters/${patrimonio.personagem?.id}/veiculos`, { cookie: cookieMestre });
    const retornoEquipamentos = await req(BASE, "GET", `/characters/${patrimonioPolicial.personagem?.id}/equipamentos`, { cookie: cookieMestre });
    const regraCelularRetornada = retornoInventario.json?.itens?.some((item) => item.data?.regra?.key === "smartphone_basico_de_uso_diario");
    const regraVeiculoRetornada = retornoVeiculos.json?.veiculos?.some((veiculo) =>
      veiculo.ownerType === "personagem" && veiculo.ownerId === patrimonio.personagem?.id
      && veiculo.data?.regra?.kind === "veiculo");
    const regraArmaRetornada = retornoEquipamentos.json?.equipamentos?.some((equipamento) =>
      equipamento.data?.regra?.kind === "item" && equipamento.data.regra.key === "pistola_servico");
    t("após reiniciar, API faz round-trip do inventário profissional", retornoInventario.status === 200 && regraCelularRetornada, JSON.stringify(retornoInventario.json).slice(0, 180));
    t("após reiniciar, API preserva titularidade e referência do veículo", retornoVeiculos.status === 200 && regraVeiculoRetornada, JSON.stringify(retornoVeiculos.json).slice(0, 180));
    t("após reiniciar, API faz round-trip do equipamento profissional", retornoEquipamentos.status === 200 && regraArmaRetornada, JSON.stringify(retornoEquipamentos.json).slice(0, 180));
  }

  console.log(`\n=== ${pass} ok / ${fail} falhas ===`);
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
process.exit(fail ? 1 : 0);
