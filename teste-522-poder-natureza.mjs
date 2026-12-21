import assert from "node:assert/strict";
import { join } from "node:path";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import {
  abrirDb, criarCenario, dirTeste, encerrarServidor, esperarSaudavel, limparDir,
  portaLivre, prepararBanco, req, subirServidor,
} from "./teste-base.mjs";

const dir = dirTeste("poder-natureza");
const banco = join(dir, "mestre-rpg.db");
const porta = await portaLivre();
const base = `http://localhost:${porta}`;
const pausaRestoreFlag = join(dir, "pausa-importacao-natureza");
const pausaRestoreMarker = `${pausaRestoreFlag}.pausado`;
const falhaRestoreFlag = join(dir, "falha-liberacao-restore");
let servidor;

try {
  await prepararBanco(banco);
  servidor = subirServidor(porta, {
    banco, arquivos: join(dir, "arquivos"), backups: join(dir, "backups"),
    env: {
      MESTRE_PAUSA_FLAG: pausaRestoreFlag,
      MESTRE_PAUSA_MATCH: "importar:pre-barreira",
      MESTRE_FALHA_FLAG: falhaRestoreFlag,
    },
  });
  await esperarSaudavel(base, servidor);
  const { campId, cookieMestre, jogadores } = await criarCenario(base, banco, {
    // O teste cria seu próprio template completo (nat/cap/Poder/Defeito).
    // Não incluir a ficha mínima automática do helper na validação de Sangue.
    ficha: false,
    jogadores: { jogador: "poder_teste", terceiro: "terceiro_teste" },
    config: {
      personagens: { limiteAtivosPorConta: null },
      sangue: {
        habilitado: true, campoCapacidadeId: "cap", campoNaturezaId: "nat",
        naturezas: {
          Humano: { categoriaContador: "H" },
          "Meta humano": { categoriaContador: "MH", metaHumanoComPoder: true },
          // Mesmo flag contraditório não transforma espécie sobrenatural em Meta humano.
          Vampiro: { categoriaContador: "V", metaHumanoComPoder: true },
          Lobisomem: { categoriaContador: "L", metaHumanoComPoder: true },
        },
      },
    },
  });
  const cookie = jogadores.jogador.cookie;
  const rota = `/campaigns/${campId}`;
  const dbRead = (sql, ...params) => {
    const db = abrirDb(banco);
    try { return db.prepare(sql).get(...params); } finally { db.close(); }
  };
  const dbRun = (sql, ...params) => {
    const db = abrirDb(banco);
    try { return db.prepare(sql).run(...params); } finally { db.close(); }
  };
  const mod = await req(base, "POST", `${rota}/sheet-templates`, { cookie: cookieMestre, body: { name: "Ficha de teste" } });
  assert.equal(mod.status, 201, JSON.stringify(mod.json));
  const { id: tid, versionId } = mod.json.modelo;
  const estrutura = {
    versao: 1,
    secoes: [{
      id: "ficha", titulo: "Ficha", campos: [
        { id: "nat", label: "Natureza", tipo: "selecao_unica", opcoes: ["Humano", "Meta humano", "Vampiro", "Lobisomem"] },
        { id: "cap", label: "Capacidade", tipo: "inteiro" },
        { id: "poder", label: "Poder", tipo: "selecao_nivel", regraKind: "poder" },
        { id: "poderTexto", label: "Poder curto", tipo: "texto", regraKind: "poder" },
        { id: "poderTextoLongo", label: "Poder longo", tipo: "texto_longo", regraKind: "poder" },
        { id: "poderEscalar", label: "Poder Escalar", tipo: "inteiro", maximo: 5, regra: { kind: "poder", key: "escala" } },
        { id: "poderSemanticoAtributo", label: "Poder legado numérico", tipo: "inteiro", semantico: "poder", regra: { kind: "atributo", key: "forca" } },
        { id: "poderCheckbox", label: "Poder Checkbox", tipo: "checkbox", semantico: "poder" },
        { id: "defeito", label: "Defeito", tipo: "selecao_nivel", regraKind: "defeito" },
      ],
    }],
  };
  const versao = await req(base, "PUT", `${rota}/sheet-templates/${tid}/versions/${versionId}`, { cookie: cookieMestre, body: { estrutura } });
  assert.equal(versao.status, 200, JSON.stringify(versao.json));
  const publicada = await req(base, "POST", `${rota}/sheet-templates/${tid}/publish`, { cookie: cookieMestre, body: { versionId } });
  assert.equal(publicada.status, 200, JSON.stringify(publicada.json));
  for (const key of ["teste", "escala"]) {
    const elemento = await req(base, "POST", `${rota}/regras/elementos`, {
      cookie: cookieMestre, body: { kind: "poder", key, name: key, definition: { disponivel: true, custoPontos: 1 } },
    });
    assert.equal(elemento.status, 201, JSON.stringify(elemento.json));
  }
  const atributoPoder = await req(base, "POST", `${rota}/regras/elementos`, {
    cookie: cookieMestre, body: { kind: "atributo", key: "forca", name: "Força", definition: { disponivel: true, custoPontos: 1 } },
  });
  assert.equal(atributoPoder.status, 201, JSON.stringify(atributoPoder.json));
  const defeitoBase = await req(base, "POST", `${rota}/regras/elementos`, {
    cookie: cookieMestre, body: { kind: "defeito", key: "sede", name: "Sede", definition: { disponivel: true, custoPontos: 1 } },
  });
  assert.equal(defeitoBase.status, 201, JSON.stringify(defeitoBase.json));

  function criar(name, data, auth = cookie, isNpc = false) {
    return req(base, "POST", `${rota}/characters`, { cookie: auth, body: { name, templateVersionId: versionId, data, isNpc } });
  }
  function editar(id, data, auth = cookie, ignorarPontos = false) {
    return req(base, "PATCH", `/characters/${id}`, { cookie: auth, body: { data, ignorarPontos } });
  }
  function verificarBloqueio(resposta, campoId) {
    assert.equal(resposta.status, 400, JSON.stringify(resposta.json));
    assert.ok(resposta.json?.detalhes?.erros.some((erro) =>
      erro.codigo === "poder_natureza_incompativel" && erro.campoId === campoId), JSON.stringify(resposta.json));
  }
  function verificarTransformacaoLobisomem(resposta) {
    assert.equal(resposta.status, 400, JSON.stringify(resposta.json));
    assert.ok(resposta.json?.detalhes?.erros?.some((erro) =>
      erro.codigo === "transformacao_lobisomem_proibida" && erro.campoId === "nat"), JSON.stringify(resposta.json));
  }
  const poder = [{ key: "teste", nivel: 1 }];
  verificarBloqueio(await criar("Humano com poder", { nat: "Humano", poder }), "poder");
  const poderesTexto = ["poderTexto", "poderTextoLongo"];
  for (const campo of poderesTexto) {
    verificarBloqueio(await criar(`Humano com ${campo}`, { nat: "Humano", [campo]: "teste" }), campo);
  }
  verificarBloqueio(await criar("Sem natureza", { poder }), "poder");
  verificarBloqueio(await criar("NPC humano", { nat: "Humano", poder }, cookieMestre, true), "poder");
  const humano = await criar("Humano", { nat: "Humano", poder: [] });
  assert.equal(humano.status, 201, JSON.stringify(humano.json));
  const id = humano.json.personagem.id;
  verificarBloqueio(await editar(id, { poderEscalar: 2 }, cookieMestre, true), "poderEscalar");
  verificarBloqueio(await editar(id, { nat: "", poder }), "poder");
  const meta = await criar("Meta", { nat: "Meta humano", poder, poderCheckbox: true });
  assert.equal(meta.status, 201, JSON.stringify(meta.json));

  // Lobisomem é uma natureza de nascimento, não destino de transformação.
  // O mesmo gate vale para fichas de jogadores, Vampiros, Meta-humanos e NPCs.
  verificarTransformacaoLobisomem(await editar(id, { nat: "Lobisomem" }));
  verificarTransformacaoLobisomem(await editar(meta.json.personagem.id, { nat: "Lobisomem" }));
  const vampiroParaTransformar = await criar("Vampiro para teste de transformação", {
    nat: "Vampiro", poder: [], defeito: [],
  });
  assert.equal(vampiroParaTransformar.status, 201, JSON.stringify(vampiroParaTransformar.json));
  verificarTransformacaoLobisomem(await editar(vampiroParaTransformar.json.personagem.id, { nat: "Lobisomem" }));
  const npcHumano = await criar("NPC humano para teste de transformação", {
    nat: "Humano", poder: [], defeito: [],
  }, cookieMestre, true);
  assert.equal(npcHumano.status, 201, JSON.stringify(npcHumano.json));
  verificarTransformacaoLobisomem(await editar(npcHumano.json.personagem.id, { nat: "Lobisomem" }, cookieMestre, true));
  const lobisomemNascido = await criar("Lobisomem nascido", {
    nat: "Lobisomem", poder: [], defeito: [],
  });
  assert.equal(lobisomemNascido.status, 201, "criação já como Lobisomem continua permitida");
  const lobisomemExistenteEditavel = await editar(lobisomemNascido.json.personagem.id, { nat: "Lobisomem" });
  assert.equal(lobisomemExistenteEditavel.status, 200, "Lobisomem existente pode continuar editando sua ficha");

  // O campo de natureza pode ser privado ao Mestre; o dono não recebe seu
  // valor nem gates que particionem a classe (P1 INTER 7883062904): com o
  // campo oculto o servidor emite gates neutros, indistinguíveis entre
  // Humano/Meta-humano/Vampiro/Lobisomem.
  const estruturaNaturezaOculta = structuredClone(estrutura);
  estruturaNaturezaOculta.secoes[0].campos.find((campo) => campo.id === "nat").visibilidade = "mestre";
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estruturaNaturezaOculta), versionId);
  const detalheMetaNaturezaOculta = await req(base, "GET", `/characters/${meta.json.personagem.id}`, { cookie });
  assert.equal(detalheMetaNaturezaOculta.status, 200, JSON.stringify(detalheMetaNaturezaOculta.json));
  assert.equal(Object.hasOwn(detalheMetaNaturezaOculta.json.ficha.campos, "nat"), false,
    "o valor privado da natureza não pode ser projetado ao dono");
  assert.equal(detalheMetaNaturezaOculta.json.ficha.permissoesNatureza?.podeSelecionarPoder, true,
    "Meta-humano com natureza privada mantém o catálogo de Poder");
  assert.equal(detalheMetaNaturezaOculta.json.ficha.permissoesNatureza?.podeSelecionarDefeito, true,
    "Meta-humano com natureza privada mantém o catálogo de Defeitos");
  const detalheHumanoNaturezaOculta = await req(base, "GET", `/characters/${id}`, { cookie });
  assert.equal(detalheHumanoNaturezaOculta.status, 200, JSON.stringify(detalheHumanoNaturezaOculta.json));
  assert.equal(Object.hasOwn(detalheHumanoNaturezaOculta.json.ficha.campos, "nat"), false);
  assert.deepEqual(detalheHumanoNaturezaOculta.json.ficha.permissoesNatureza,
    detalheMetaNaturezaOculta.json.ficha.permissoesNatureza,
    "P1: gates neutros tornam o payload indistinguível entre Humano e Meta-humano com natureza privada");
  assert.equal(detalheHumanoNaturezaOculta.json.ficha.permissoesNatureza?.podeSelecionarPoder, true,
    "gate neutro não pode revelar que a natureza oculta é Humano");
  assert.equal(detalheHumanoNaturezaOculta.json.ficha.permissoesNatureza?.podeSelecionarDefeito, true);
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estrutura), versionId);

  // Padrões de Natureza/Poder/Defeito só valem para campos omitidos.
  // null e string vazia enviados explicitamente continuam sendo ausência.
  const estruturaComPadroesExplicitos = structuredClone(estrutura);
  const camposComPadroes = estruturaComPadroesExplicitos.secoes[0].campos;
  camposComPadroes.find((campo) => campo.id === "nat").padrao = "Meta humano";
  camposComPadroes.find((campo) => campo.id === "poder").padrao = poder;
  camposComPadroes.find((campo) => campo.id === "defeito").padrao = [{ key: "sede", nivel: 1 }];
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estruturaComPadroesExplicitos), versionId);
  const fichaComAusenciasExplicitas = await criar("Vampiro com valores vazios explícitos", {
    nat: "Vampiro", poder: null, defeito: "",
  });
  assert.equal(fichaComAusenciasExplicitas.status, 201, JSON.stringify(fichaComAusenciasExplicitas.json));
  const dadosAusenciasExplicitas = JSON.parse(dbRead(
    "select data from characters where id=?", fichaComAusenciasExplicitas.json.personagem.id,
  ).data);
  assert.equal(dadosAusenciasExplicitas.nat, "Vampiro");
  assert.equal(dadosAusenciasExplicitas.poder, null, "Poder null não pode receber o padrão do template");
  assert.equal(dadosAusenciasExplicitas.defeito, "", "Defeito vazio não pode receber o padrão do template");
  verificarBloqueio(await criar("Natureza null não autoriza Poder pelo padrão", {
    nat: null, poder,
  }), "poder");
  const fichaNaturezaNula = await criar("Natureza null sem Poder", {
    nat: null, poder: null, defeito: "",
  });
  assert.equal(fichaNaturezaNula.status, 201, JSON.stringify(fichaNaturezaNula.json));
  const dadosNaturezaNulaCriacao = JSON.parse(dbRead(
    "select data from characters where id=?", fichaNaturezaNula.json.personagem.id,
  ).data);
  assert.equal(dadosNaturezaNulaCriacao.nat, null, "natureza null não pode ser substituída por Meta humano padrão");
  assert.equal(dadosNaturezaNulaCriacao.poder, null);
  verificarTransformacaoLobisomem(await editar(fichaNaturezaNula.json.personagem.id, { nat: "Lobisomem" }));

  // Ficha legada sem o campo persistido, mas com padrão oficial Lobisomem
  // no template: editar outro campo preserva a espécie efetiva anterior.
  const estruturaPadraoLobisomem = structuredClone(estrutura);
  estruturaPadraoLobisomem.secoes[0].campos.find((campo) => campo.id === "nat").padrao = "Lobisomem";
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estruturaPadraoLobisomem), versionId);
  const lobisomemLegado = await criar("Lobisomem legado com natureza padrão", {
    nat: "Lobisomem", poder: [], defeito: [],
  });
  assert.equal(lobisomemLegado.status, 201, JSON.stringify(lobisomemLegado.json));
  const lobisomemLegadoId = lobisomemLegado.json.personagem.id;
  const dadosLobisomemLegado = JSON.parse(dbRead("select data from characters where id=?", lobisomemLegadoId).data);
  delete dadosLobisomemLegado.nat;
  dbRun("update characters set data=? where id=?", JSON.stringify(dadosLobisomemLegado), lobisomemLegadoId);
  const edicaoLegadaWolf = await editar(lobisomemLegadoId, { cap: 1 });
  assert.equal(edicaoLegadaWolf.status, 200, "padrão Lobisomem legítimo de ficha legada não deve ser tratado como transformação");

  // Restaura o template sem padrões para os cenários subsequentes.
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estrutura), versionId);

  verificarBloqueio(await criar("Vampiro sem catálogo oficial", { nat: "Vampiro", poder }), "poder");
  verificarBloqueio(await criar("Lobisomem sem catálogo oficial", { nat: "Lobisomem", poder }), "poder");
  const defeitoCompartilhado = [{ key: "sede", nivel: 1 }];
  const vampiroDefeito = await criar("Vampiro com defeito compartilhado", { nat: "Vampiro", defeito: defeitoCompartilhado });
  assert.equal(vampiroDefeito.status, 400, JSON.stringify(vampiroDefeito.json));
  assert.ok(vampiroDefeito.json?.detalhes?.erros?.some((e) => e.codigo === "defeito_natureza_catalogo_pendente"));
  const lobisomemDefeito = await criar("Lobisomem com defeito compartilhado", { nat: "Lobisomem", defeito: defeitoCompartilhado });
  assert.equal(lobisomemDefeito.status, 400, JSON.stringify(lobisomemDefeito.json));
  assert.ok(lobisomemDefeito.json?.detalhes?.erros?.some((e) => e.codigo === "defeito_natureza_catalogo_pendente"));
  const humanoDefeito = await criar("Humano com defeito geral", { nat: "Humano", defeito: defeitoCompartilhado });
  assert.equal(humanoDefeito.status, 201, JSON.stringify(humanoDefeito.json));

  // Sem vínculo explícito do campo de natureza, campos de Poder existentes
  // ficam bloqueados em vez de serem aceitos como Meta humano por omissão.
  const cfgRaw = dbRead("select id, config from rule_sets where campaign_id=? and is_active=1", campId);
  const cfgId = cfgRaw.id;
  const cfgOriginal = JSON.parse(cfgRaw.config);
  const cfgSemVinculo = { ...cfgOriginal, sangue: { ...cfgOriginal.sangue, campoNaturezaId: undefined } };
  dbRun("update rule_sets set config=? where id=?", JSON.stringify(cfgSemVinculo), cfgId);
  verificarBloqueio(await criar("Sem vínculo de natureza", { nat: "Meta humano", poder }), "poder");
  const legadoSemVinculo = await editar(meta.json.personagem.id, { nat: "Meta humano" }, cookieMestre, true);
  assert.equal(legadoSemVinculo.status, 200, "Poder legado sem aumento deve ser preservado");
  dbRun("update rule_sets set config=? where id=?", JSON.stringify(cfgOriginal), cfgId);

  // Campanhas que não ativam o módulo de natureza mantêm o catálogo genérico;
  // sem regra de espécie configurada, o backend não infere natureza pelo texto.
  const cfgSemSangue = { ...cfgOriginal, sangue: undefined };
  dbRun("update rule_sets set config=? where id=?", JSON.stringify(cfgSemSangue), cfgId);
  const semModulo = await criar("Sem módulo de Sangue", { nat: "Meta humano", poder });
  assert.equal(semModulo.status, 201, JSON.stringify(semModulo.json));
  dbRun("update rule_sets set config=? where id=?", JSON.stringify(cfgOriginal), cfgId);
  verificarBloqueio(await editar(meta.json.personagem.id, { nat: "Humano" }), "poder");

  // Simula uma ficha persistida antes da regra: editar outros campos e
  // remover escolhas continua possível, mas aumentar o nível é rejeitado.
  const db = abrirDb(banco);
  try {
    const row = db.prepare("select data from characters where id = ?").get(id);
    const dados = { ...JSON.parse(row.data), poder };
    db.prepare("update characters set data = ? where id = ?").run(JSON.stringify(dados), id);
  } finally {
    db.close();
  }
  const neutro = await editar(id, { cap: 1 });
  assert.equal(neutro.status, 200, JSON.stringify(neutro.json));
  assert.deepEqual(neutro.json.ficha.campos.poder, poder);
  verificarBloqueio(await editar(id, { poder: [{ key: "teste", nivel: 2 }] }), "poder");
  const removido = await editar(id, { poder: [] });
  assert.equal(removido.status, 200, JSON.stringify(removido.json));
  assert.deepEqual(removido.json.ficha.campos.poder, []);
  const aprovado = await req(base, "PATCH", `/characters/${id}`, { cookie: cookieMestre, body: { status: "aprovada" } });
  assert.equal(aprovado.status, 200, JSON.stringify(aprovado.json));
  // Checkbox legado armazenado como 0/1 precisa ser comparado como boolean:
  // reenviar 1 após o parser converter para true não é nova concessão.
  const dbCheckbox = abrirDb(banco);
  try {
    const row = dbCheckbox.prepare("select data from characters where id = ?").get(id);
    const dados = { ...JSON.parse(row.data), poderCheckbox: 1 };
    dbCheckbox.prepare("update characters set data = ? where id = ?").run(JSON.stringify(dados), id);
  } finally { dbCheckbox.close(); }
  const reenvioCheckbox = await editar(id, { poderCheckbox: 1 }, cookieMestre, true);
  assert.equal(reenvioCheckbox.status, 200, JSON.stringify(reenvioCheckbox.json));

  const xp = await req(base, "POST", `/characters/${id}/xp`, {
    cookie: cookieMestre, body: { acao: "conceder", quantidade: 10, motivo: "Validação do bloqueio" },
  });
  assert.equal(xp.status, 200, JSON.stringify(xp.json));
  const compra = await req(base, "POST", `/characters/${id}/comprar-ponto`, {
    cookie, body: { kind: "poder", key: "teste", nivelAlvo: 1 },
  });
  assert.equal(compra.status, 400, JSON.stringify(compra.json));
  assert.equal(compra.json.erro, "Poder incompatível com a natureza da ficha");
  // Um campo semantico="poder" permanece sob o gate mesmo quando o kind
  // econômico vinculado é atributo. O POST já barrava a compra; o resumo
  // precisa refletir a mesma indisponibilidade.
  const dadosComPoderSemantico = JSON.parse(dbRead("select data from characters where id=?", id).data);
  dadosComPoderSemantico.poderSemanticoAtributo = 1;
  dbRun("update characters set data=? where id=?", JSON.stringify(dadosComPoderSemantico), id);
  const progressao = await req(base, "GET", `/characters/${id}/progressao`, { cookie });
  assert.equal(progressao.json.xp.saldo, 10);
  const forcaNoResumo = progressao.json.disponiveis.find((item) => item.kind === "atributo" && item.key === "forca");
  assert.ok(forcaNoResumo, "campo semântico de Poder deve aparecer no resumo de evolução");
  assert.equal(forcaNoResumo.compravel, false, "o resumo não pode oferecer atributo vinculado a campo semântico de Poder para Humano");
  assert.equal(forcaNoResumo.motivo, "Poder incompatível com a natureza da ficha");
  const compraForcaSemantica = await req(base, "POST", `/characters/${id}/comprar-ponto`, {
    cookie, body: { kind: "atributo", key: "forca", nivelAlvo: 2 },
  });
  assert.equal(compraForcaSemantica.status, 400, JSON.stringify(compraForcaSemantica.json));
  assert.equal(compraForcaSemantica.json.erro, "Poder incompatível com a natureza da ficha");

  // Compras por XP usam os mesmos gates de espécie da criação/edição:
  // sem catálogos oficiais, Vampiros e Lobisomens não compram Poder nem
  // aumentam um Defeito legado do catálogo compartilhado.
  for (const natureza of ["Vampiro", "Lobisomem"]) {
    const fichaSobrenatural = await criar(`${natureza} sem catálogo por XP`, {
      nat: natureza, poder: [], defeito: [],
    });
    assert.equal(fichaSobrenatural.status, 201, JSON.stringify(fichaSobrenatural.json));
    const idSobrenatural = fichaSobrenatural.json.personagem.id;
    // A aprovação sela os pontos; reabrir mantém o selo e libera o jogador para comprar.
    for (const status of ["aprovada", "reaberta"]) {
      const transicao = await req(base, "PATCH", `/characters/${idSobrenatural}`, {
        cookie: cookieMestre, body: { status },
      });
      assert.equal(transicao.status, 200, JSON.stringify(transicao.json));
    }
    const xpSobrenatural = await req(base, "POST", `/characters/${idSobrenatural}/xp`, {
      cookie: cookieMestre,
      body: { acao: "conceder", quantidade: 10, motivo: "Teste de gate sobrenatural" },
    });
    assert.equal(xpSobrenatural.status, 200, JSON.stringify(xpSobrenatural.json));
    const compraPoderSobrenatural = await req(base, "POST", `/characters/${idSobrenatural}/comprar-ponto`, {
      cookie, body: { kind: "poder", key: "teste", nivelAlvo: 1 },
    });
    assert.equal(compraPoderSobrenatural.status, 400, JSON.stringify(compraPoderSobrenatural.json));
    assert.equal(compraPoderSobrenatural.json.erro, "Poder incompatível com a natureza da ficha");
    // Defeitos só evoluem por XP a partir de um nível existente.
    const { data } = dbRead("select data from characters where id=?", idSobrenatural);
    dbRun("update characters set data=? where id=?",
      JSON.stringify({ ...JSON.parse(data), defeito: defeitoCompartilhado }), idSobrenatural);
    const compraDefeitoSobrenatural = await req(base, "POST", `/characters/${idSobrenatural}/comprar-ponto`, {
      cookie, body: { kind: "defeito", key: "sede", nivelAlvo: 2 },
    });
    assert.equal(compraDefeitoSobrenatural.status, 400, JSON.stringify(compraDefeitoSobrenatural.json));
    assert.equal(compraDefeitoSobrenatural.json.erro, "Defeito incompatível com a natureza da ficha");
    const saldoSobrenatural = await req(base, "GET", `/characters/${idSobrenatural}/progressao`, { cookie });
    assert.equal(saldoSobrenatural.json.xp.saldo, 10, "compras bloqueadas não debitam XP");
    const defeitoSedeResumo = saldoSobrenatural.json.disponiveis.find((e) => e.kind === "defeito" && e.key === "sede");
    assert.ok(defeitoSedeResumo, "Defeito Sede deve continuar listado para explicar o bloqueio");
    assert.equal(defeitoSedeResumo.compravel, false, "resumo não pode oferecer evolução de Defeito incompatível");
    assert.equal(defeitoSedeResumo.motivo, "Defeito incompatível com a natureza da ficha");
    const poderTesteResumo = saldoSobrenatural.json.disponiveis.find((e) => e.kind === "poder" && e.key === "teste");
    assert.ok(poderTesteResumo, "Poder deve continuar listado para explicar o bloqueio");
    assert.equal(poderTesteResumo.compravel, false, "resumo não pode oferecer Poder incompatível");
    assert.equal(poderTesteResumo.motivo, "Poder incompatível com a natureza da ficha");
  }

  // Simula uma ficha legada: Poder compartilhado já persistido em Vampiro.
  // Importar a campanha sem alterar esse personagem deve preservar a escolha.
  const vampiroLegadoId = humano.json.personagem.id;
  const dbLegado = abrirDb(banco);
  try {
    const row = dbLegado.prepare("select data from characters where id=?").get(vampiroLegadoId);
    const dadosLegados = JSON.parse(row.data);
    dadosLegados.nat = "Vampiro";
    dadosLegados.poder = [{ key: "teste", nivel: 1 }];
    dbLegado.prepare("update characters set data=? where id=?").run(JSON.stringify(dadosLegados), vampiroLegadoId);
  } finally { dbLegado.close(); }

  let pacoteExportado = await req(base, "GET", `${rota}/exportar`, { cookie: cookieMestre });
  assert.equal(pacoteExportado.status, 200, JSON.stringify(pacoteExportado.json).slice(0, 500));

  // Uma ficha não pode usar templateVersionId que exista apenas no banco
  // local, fora do pacote importado. O restore não pode contornar o gate
  // semântico por omitir a coleção de versões.
  const pacoteSemVersaoReferenciada = structuredClone(pacoteExportado.json);
  pacoteSemVersaoReferenciada.estado.sheetVersions = [];
  const importacaoSemVersao = await req(base, "POST", "/campaigns/importar", {
    cookie: cookieMestre,
    body: { pacote: pacoteSemVersaoReferenciada, modo: "substituir", campaignId: campId, confirmacao: "SUBSTITUIR" },
  });
  assert.equal(importacaoSemVersao.status, 422, JSON.stringify(importacaoSemVersao.json));
  assert.equal(importacaoSemVersao.json.codigo, "template_versao_invalida");
  assert.ok(importacaoSemVersao.json.personagens.some((p) =>
    p.personagemId === vampiroLegadoId && p.campos.includes("templateVersionId")),
    "pacote sem a versão referenciada deve identificar o personagem sem restaurar");
  const vampiroAposPacoteSemVersao = JSON.parse(dbRead("select data from characters where id=?", vampiroLegadoId).data);
  assert.equal(vampiroAposPacoteSemVersao.nat, "Vampiro", "pacote inválido não pode alterar a ficha atual");

  const restoreSemMudanca = await req(base, "POST", "/campaigns/importar", {
    cookie: cookieMestre,
    body: { pacote: pacoteExportado.json, modo: "substituir", campaignId: campId, confirmacao: "SUBSTITUIR" },
  });
  assert.equal(restoreSemMudanca.status, 200, JSON.stringify(restoreSemMudanca.json).slice(0, 500));

  // Corrida de restore: o primeiro gate observa o Poder legado do Vampiro;
  // um PATCH remove a escolha antes da barreira. A revalidação pós-drenagem
  // precisa rejeitar o pacote obsoleto em vez de restaurar a escolha removida.
  writeFileSync(pausaRestoreFlag, "importar:pre-barreira");
  const restoreConcorrentePendente = req(base, "POST", "/campaigns/importar", {
    cookie: cookieMestre,
    body: { pacote: pacoteExportado.json, modo: "substituir", campaignId: campId, confirmacao: "SUBSTITUIR" },
  });
  let alcancouPreBarreira = false;
  let remocaoDuranteRestore;
  try {
    const limitePausa = Date.now() + 8000;
    while (!existsSync(pausaRestoreMarker) && Date.now() < limitePausa) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    alcancouPreBarreira = existsSync(pausaRestoreMarker);
    if (alcancouPreBarreira) {
      remocaoDuranteRestore = await editar(vampiroLegadoId, { poder: [] }, cookieMestre, true);
      // A primeira recomposição falha uma única vez; a repetição do mesmo
      // pacote deve recuperar a barreira antes de rejeitar novamente o pacote.
      writeFileSync(falhaRestoreFlag, "rejoins-members");
    }
  } finally {
    if (existsSync(pausaRestoreFlag)) unlinkSync(pausaRestoreFlag);
  }
  const restoreConcorrente = await restoreConcorrentePendente;
  if (existsSync(pausaRestoreMarker)) unlinkSync(pausaRestoreMarker);
  assert.ok(alcancouPreBarreira, "importação deve alcançar a janela pré-barreira controlada");
  assert.equal(remocaoDuranteRestore?.status, 200, JSON.stringify(remocaoDuranteRestore?.json));
  assert.equal(restoreConcorrente.status, 503, JSON.stringify(restoreConcorrente.json));
  assert.equal(restoreConcorrente.json.codigo, "restauracao_recuperacao_pendente");
  const vampiroDepoisDaCorrida = dbRead("select data from characters where id=?", vampiroLegadoId);
  const vampiroDepoisDaCorridaData = typeof vampiroDepoisDaCorrida.data === "string"
    ? JSON.parse(vampiroDepoisDaCorrida.data) : vampiroDepoisDaCorrida.data;
  assert.deepEqual(vampiroDepoisDaCorridaData.poder, [],
    "restore não pode reintroduzir Poder removido durante a validação inicial");
  const retryRecuperacao = await req(base, "POST", "/campaigns/importar", {
    cookie: cookieMestre,
    body: { pacote: pacoteExportado.json, modo: "substituir", campaignId: campId, confirmacao: "SUBSTITUIR" },
  });
  assert.equal(retryRecuperacao.status, 422, JSON.stringify(retryRecuperacao.json));
  assert.equal(retryRecuperacao.json.codigo, "poder_natureza_incompativel");
  assert.ok(retryRecuperacao.json.personagens.some((p) =>
    p.personagemId === vampiroLegadoId && p.campos.includes("poder")),
    "repetição deve recuperar primeiro e depois rejeitar o Poder obsoleto");
  const operacaoAposRecuperacao = await editar(vampiroLegadoId, { cap: 1 }, cookieMestre, true);
  assert.equal(operacaoAposRecuperacao.status, 200,
    "a campanha deve voltar a aceitar operações após recuperar a barreira");
  pacoteExportado = await req(base, "GET", `${rota}/exportar`, { cookie: cookieMestre });
  assert.equal(pacoteExportado.status, 200, JSON.stringify(pacoteExportado.json).slice(0, 500));
  const pacoteAdulterado = structuredClone(pacoteExportado.json);
  const metaNoPacote = pacoteAdulterado.estado.characters.find((p) => p.id === meta.json.personagem.id);
  assert.ok(metaNoPacote, "personagem Meta humano deve estar no pacote exportado");
  const dataMeta = typeof metaNoPacote.data === "string" ? JSON.parse(metaNoPacote.data) : { ...metaNoPacote.data };
  dataMeta.nat = "Humano";
  metaNoPacote.data = dataMeta;
  const importacaoAdulterada = await req(base, "POST", "/campaigns/importar", {
    cookie: cookieMestre,
    body: { pacote: pacoteAdulterado, modo: "substituir", campaignId: campId, confirmacao: "SUBSTITUIR" },
  });
  assert.equal(importacaoAdulterada.status, 422, JSON.stringify(importacaoAdulterada.json));
  assert.equal(importacaoAdulterada.json.codigo, "poder_natureza_incompativel");
  assert.ok(importacaoAdulterada.json.personagens.some((p) =>
    p.personagemId === meta.json.personagem.id && p.campos.includes("poder")),
    "reclassificação deve apontar a ficha Meta e o campo Poder");
  const metaPersistido = dbRead("select data from characters where id=?", meta.json.personagem.id);
  const metaPersistidoData = typeof metaPersistido.data === "string" ? JSON.parse(metaPersistido.data) : metaPersistido.data;
  assert.equal(metaPersistidoData.nat, "Meta humano", "pacote rejeitado não pode alterar a ficha persistida");

  // Natureza explicitamente null também é ausência: não herde o padrão
  // "Meta humano" para autorizar Poder que será persistido junto com null.
  const pacoteNaturezaNula = structuredClone(pacoteExportado.json);
  const baseNaturezaNula = pacoteNaturezaNula.estado.characters.find((p) => p.id === meta.json.personagem.id);
  assert.ok(baseNaturezaNula, "personagem Meta deve estar no pacote");
  const personagemNaturezaNula = structuredClone(baseNaturezaNula);
  personagemNaturezaNula.id = "88888888-8888-4888-8888-888888888888";
  personagemNaturezaNula.name = "Concessão com natureza explicitamente null";
  const dadosNaturezaNula = typeof personagemNaturezaNula.data === "string"
    ? JSON.parse(personagemNaturezaNula.data) : { ...personagemNaturezaNula.data };
  dadosNaturezaNula.nat = null;
  personagemNaturezaNula.data = dadosNaturezaNula;
  pacoteNaturezaNula.estado.characters.push(personagemNaturezaNula);
  const importacaoNaturezaNula = await req(base, "POST", "/campaigns/importar", {
    cookie: cookieMestre,
    body: { pacote: pacoteNaturezaNula, modo: "substituir", campaignId: campId, confirmacao: "SUBSTITUIR" },
  });
  assert.equal(importacaoNaturezaNula.status, 422, JSON.stringify(importacaoNaturezaNula.json));
  assert.equal(importacaoNaturezaNula.json.codigo, "poder_natureza_incompativel");
  assert.ok(importacaoNaturezaNula.json.personagens.some((p) =>
    p.personagemId === personagemNaturezaNula.id && p.campos.includes("poder")),
    "natureza nula deve apontar o personagem injetado e seu campo Poder");
  assert.equal(dbRead("select id from characters where id=?", personagemNaturezaNula.id), undefined,
    "personagem com natureza null e Poder não pode ser inserido");

  // A mesma ficha legada com nat=null e Poder já existente deve sobreviver
  // à substituição sem alterações. O contexto anterior precisa preservar null
  // também, ou o gate confundirá a normalização do template com reclassificação.
  const linhaMetaNula = dbRead("select data from characters where id=?", meta.json.personagem.id);
  const dadosMetaNula = typeof linhaMetaNula.data === "string" ? JSON.parse(linhaMetaNula.data) : { ...linhaMetaNula.data };
  dadosMetaNula.nat = null;
  dbRun("update characters set data=? where id=?", JSON.stringify(dadosMetaNula), meta.json.personagem.id);
  const pacoteLegadoNulo = await req(base, "GET", `${rota}/exportar`, { cookie: cookieMestre });
  assert.equal(pacoteLegadoNulo.status, 200, JSON.stringify(pacoteLegadoNulo.json).slice(0, 500));
  const restoreLegadoNulo = await req(base, "POST", "/campaigns/importar", {
    cookie: cookieMestre,
    body: { pacote: pacoteLegadoNulo.json, modo: "substituir", campaignId: campId, confirmacao: "SUBSTITUIR" },
  });
  assert.equal(restoreLegadoNulo.status, 200, JSON.stringify(restoreLegadoNulo.json).slice(0, 500));
  const metaNulaPersistida = dbRead("select data from characters where id=?", meta.json.personagem.id);
  const metaNulaPersistidaData = typeof metaNulaPersistida.data === "string"
    ? JSON.parse(metaNulaPersistida.data) : metaNulaPersistida.data;
  assert.equal(metaNulaPersistidaData.nat, null, "reimportação deve preservar null explícito");

  // Um valor inválido no campo de Poder é removido da cópia de validarFicha.
  // A importação não pode ignorar esse erro e persistir o valor bruto (6).
  const pacotePoderInvalido = structuredClone(pacoteExportado.json);
  const metaComPoderInvalido = pacotePoderInvalido.estado.characters.find((p) => p.id === meta.json.personagem.id);
  assert.ok(metaComPoderInvalido, "personagem Meta humano deve estar no pacote exportado");
  const dataPoderInvalido = typeof metaComPoderInvalido.data === "string"
    ? JSON.parse(metaComPoderInvalido.data) : { ...metaComPoderInvalido.data };
  dataPoderInvalido.poderEscalar = 6;
  metaComPoderInvalido.data = dataPoderInvalido;
  const importacaoPoderInvalido = await req(base, "POST", "/campaigns/importar", {
    cookie: cookieMestre,
    body: { pacote: pacotePoderInvalido, modo: "substituir", campaignId: campId, confirmacao: "SUBSTITUIR" },
  });
  assert.equal(importacaoPoderInvalido.status, 422, JSON.stringify(importacaoPoderInvalido.json));
  assert.equal(importacaoPoderInvalido.json.codigo, "poder_natureza_incompativel");
  assert.ok(importacaoPoderInvalido.json.personagens.some((p) => p.personagemId === meta.json.personagem.id
    && p.campos.includes("poderEscalar")));
  const metaAposPoderInvalido = dbRead("select data from characters where id=?", meta.json.personagem.id);
  const metaAposPoderInvalidoData = typeof metaAposPoderInvalido.data === "string"
    ? JSON.parse(metaAposPoderInvalido.data) : metaAposPoderInvalido.data;
  assert.notEqual(metaAposPoderInvalidoData.poderEscalar, 6, "pacote inválido não pode gravar Poder fora do limite");

  // Importação não pode autorizar Poder pelo padrão quando o pacote
  // persiste explicitamente a natureza vazia (estado diferente do normalizado).
  const pacoteNaturezaVazia = structuredClone(pacoteExportado.json);
  const versaoNaturezaVazia = pacoteNaturezaVazia.estado.sheetVersions.find((v) => v.id === versionId);
  assert.ok(versaoNaturezaVazia, "versão da ficha deve estar no pacote");
  const estruturaNaturezaVazia = typeof versaoNaturezaVazia.structure === "string"
    ? JSON.parse(versaoNaturezaVazia.structure) : structuredClone(versaoNaturezaVazia.structure);
  const campoNaturezaVazia = estruturaNaturezaVazia.secoes.flatMap((s) => s.campos).find((c) => c.id === "nat");
  assert.ok(campoNaturezaVazia, "campo de natureza deve estar na versão exportada");
  campoNaturezaVazia.padrao = "Meta humano";
  versaoNaturezaVazia.structure = estruturaNaturezaVazia;
  const baseNaturezaVazia = pacoteNaturezaVazia.estado.characters.find((p) => p.id === meta.json.personagem.id);
  assert.ok(baseNaturezaVazia, "personagem Meta deve estar no pacote");
  const personagemNaturezaVazia = structuredClone(baseNaturezaVazia);
  personagemNaturezaVazia.id = "77777777-7777-4777-8777-777777777777";
  personagemNaturezaVazia.name = "Concessão com natureza explicitamente vazia";
  const dadosNaturezaVazia = typeof personagemNaturezaVazia.data === "string"
    ? JSON.parse(personagemNaturezaVazia.data) : { ...personagemNaturezaVazia.data };
  dadosNaturezaVazia.nat = "";
  personagemNaturezaVazia.data = dadosNaturezaVazia;
  pacoteNaturezaVazia.estado.characters.push(personagemNaturezaVazia);
  const importacaoNaturezaVazia = await req(base, "POST", "/campaigns/importar", {
    cookie: cookieMestre,
    body: { pacote: pacoteNaturezaVazia, modo: "substituir", campaignId: campId, confirmacao: "SUBSTITUIR" },
  });
  assert.equal(importacaoNaturezaVazia.status, 422, JSON.stringify(importacaoNaturezaVazia.json));
  assert.equal(importacaoNaturezaVazia.json.codigo, "poder_natureza_incompativel");
  assert.ok(importacaoNaturezaVazia.json.personagens.some((p) =>
    p.personagemId === personagemNaturezaVazia.id && p.campos.includes("poder")),
    "natureza vazia deve apontar o personagem injetado e seu campo Poder");
  assert.equal(dbRead("select id from characters where id=?", personagemNaturezaVazia.id), undefined,
    "personagem com concessão incompatível não pode ser inserido");

  // Um template novo não pode herdar a exceção de legado apenas porque
  // reutilizou o ID de um campo comum da ficha anterior.
  const { poderesIncompativeisComNatureza, defeitosIncompativeisComNatureza } =
    await import("./servidor/dist/lib/ficha-poder-natureza.js");
  const estruturaAnteriorComIdComum = {
    versao: 1,
    secoes: [{ id: "ficha", titulo: "Ficha", campos: [
      { id: "nat", label: "Natureza", tipo: "selecao_unica", opcoes: ["Humano", "Meta humano", "Vampiro", "Lobisomem"] },
      { id: "cap", label: "Capacidade", tipo: "inteiro" },
      { id: "poder", label: "Anotações", tipo: "texto", semantico: "livre" },
      { id: "defeito", label: "Observação", tipo: "texto", semantico: "livre" },
    ] }],
  };
  const dadosAntesPoderReciclado = { nat: "Humano", poder: "texto antigo", defeito: "texto antigo" };
  const dadosNovosPoderReciclado = { nat: "Humano", poder, defeito: defeitoCompartilhado };
  const dadosAntesDefeitoReciclado = { nat: "Vampiro", poder: "texto antigo", defeito: "texto antigo" };
  const dadosNovosDefeitoReciclado = { nat: "Vampiro", poder, defeito: defeitoCompartilhado };
  const configNatureza = {
    habilitado: true, campoCapacidadeId: "cap", campoNaturezaId: "nat",
    naturezas: {
      Humano: { categoriaContador: "H" },
      "Meta humano": { categoriaContador: "MH", metaHumanoComPoder: true },
      Vampiro: { categoriaContador: "V" },
      Lobisomem: { categoriaContador: "L" },
    },
  };
  const poderesReciclados = poderesIncompativeisComNatureza(
    estrutura, dadosNovosPoderReciclado, configNatureza, dadosAntesPoderReciclado,
    { estrutura: estruturaAnteriorComIdComum, config: configNatureza },
  );
  const defeitosReciclados = defeitosIncompativeisComNatureza(
    estrutura, dadosNovosDefeitoReciclado, configNatureza, dadosAntesDefeitoReciclado,
    { estrutura: estruturaAnteriorComIdComum, config: configNatureza },
  );
  assert.ok(poderesReciclados.some((campo) => campo.id === "poder"));
  assert.ok(defeitosReciclados.some((campo) => campo.id === "defeito"));

  // PATCH legado: o banco pode guardar checkbox como 1, enquanto
  // validarFicha normaliza o mesmo valor para true. Isso não é novo Poder.
  const estruturaCheckboxLegado = {
    versao: 1,
    secoes: [{ id: "ficha", titulo: "Ficha", campos: [
      { id: "nat", label: "Natureza", tipo: "selecao_unica", opcoes: ["Humano", "Meta humano", "Vampiro", "Lobisomem"] },
      { id: "poderCheckbox", label: "Poder", tipo: "checkbox", semantico: "poder" },
    ] }],
  };
  const checkboxSemNovoPoder = poderesIncompativeisComNatureza(
    estruturaCheckboxLegado,
    { nat: "Humano", poderCheckbox: true },
    configNatureza,
    { nat: "Humano", poderCheckbox: 1 },
  );
  assert.equal(checkboxSemNovoPoder.length, 0,
    "valor legado 1 normalizado para true não pode ser bloqueado como concessão nova");
  const checkboxNovoPoder = poderesIncompativeisComNatureza(
    estruturaCheckboxLegado,
    { nat: "Humano", poderCheckbox: true },
    configNatureza,
    { nat: "Humano", poderCheckbox: 0 },
  );
  assert.ok(checkboxNovoPoder.some((campo) => campo.id === "poderCheckbox"),
    "marcar o checkbox agora deve continuar bloqueado para Humano");

  // Seleção múltipla escalar/array representa a mesma escolha persistida.
  const estruturaSelecaoMultipla = {
    versao: 1,
    secoes: [{ id: "ficha", titulo: "Ficha", campos: [
      { id: "nat", label: "Natureza", tipo: "selecao_unica", opcoes: ["Humano", "Meta humano", "Vampiro", "Lobisomem"] },
      { id: "poderMulti", label: "Poder múltiplo", tipo: "selecao_multipla", semantico: "poder", opcoes: ["a", "b"] },
    ] }],
  };
  const mesmaSelecaoLegada = poderesIncompativeisComNatureza(
    estruturaSelecaoMultipla, { nat: "Humano", poderMulti: ["a"] }, configNatureza,
    { nat: "Humano", poderMulti: "a" },
  );
  assert.equal(mesmaSelecaoLegada.length, 0,
    "escalar legado e array atual com a mesma seleção não criam novo Poder");
  const selecaoComAcrescimo = poderesIncompativeisComNatureza(
    estruturaSelecaoMultipla, { nat: "Humano", poderMulti: ["a", "b"] }, configNatureza,
    { nat: "Humano", poderMulti: "a" },
  );
  assert.ok(selecaoComAcrescimo.some((campo) => campo.id === "poderMulti"),
    "uma nova opção na seleção múltipla continua bloqueada para Humano");

  // Campos inteiros repetíveis representam vários níveis. Reduzir 3 para 2
  // é permitido; elevar 3 para 4 ou acrescentar outra ocorrência é bloqueado.
  const estruturaInteiroRepetivel = {
    versao: 1,
    secoes: [{ id: "ficha", titulo: "Ficha", campos: [
      { id: "nat", label: "Natureza", tipo: "selecao_unica", opcoes: ["Humano", "Meta humano", "Vampiro", "Lobisomem"] },
      { id: "poderesNumericos", label: "Poderes numéricos", tipo: "inteiro", semantico: "poder", repetivel: true },
    ] }],
  };
  const reducaoNumerica = poderesIncompativeisComNatureza(
    estruturaInteiroRepetivel, { nat: "Humano", poderesNumericos: [2] }, configNatureza,
    { nat: "Humano", poderesNumericos: [3] },
  );
  assert.equal(reducaoNumerica.length, 0, "reduzir um nível numérico repetível não é concessão");
  const aumentoNumerico = poderesIncompativeisComNatureza(
    estruturaInteiroRepetivel, { nat: "Humano", poderesNumericos: [4] }, configNatureza,
    { nat: "Humano", poderesNumericos: [3] },
  );
  assert.ok(aumentoNumerico.some((campo) => campo.id === "poderesNumericos"),
    "aumentar um nível numérico repetível continua bloqueado");
  const ocorrenciaNumericaNova = poderesIncompativeisComNatureza(
    estruturaInteiroRepetivel, { nat: "Humano", poderesNumericos: [3, 1] }, configNatureza,
    { nat: "Humano", poderesNumericos: [3] },
  );
  assert.ok(ocorrenciaNumericaNova.some((campo) => campo.id === "poderesNumericos"),
    "adicionar outra ocorrência numérica continua bloqueado");

  // Tabela legada sem carteira: validarFicha converte escalar em [{valor}].
  // A conversão de representação não pode ser confundida com Poder novo.
  const estruturaTabelaLegada = {
    versao: 1,
    secoes: [{ id: "ficha", titulo: "Ficha", campos: [
      { id: "nat", label: "Natureza", tipo: "selecao_unica", opcoes: ["Humano", "Meta humano", "Vampiro", "Lobisomem"] },
      { id: "poderTabela", label: "Poder em tabela", tipo: "tabela", semantico: "poder", colunas: [{ key: "valor", label: "Valor", tipo: "inteiro" }] },
    ] }],
  };
  const mesmaTabelaLegada = poderesIncompativeisComNatureza(
    estruturaTabelaLegada, { nat: "Humano", poderTabela: [{ valor: 1 }] }, configNatureza,
    { nat: "Humano", poderTabela: 1 },
  );
  assert.equal(mesmaTabelaLegada.length, 0,
    "tabela escalar legada e array normalizado não são concessão nova");
  const tabelaComPoderNovo = poderesIncompativeisComNatureza(
    estruturaTabelaLegada, { nat: "Humano", poderTabela: [{ valor: 2 }] }, configNatureza,
    { nat: "Humano", poderTabela: 1 },
  );
  assert.ok(tabelaComPoderNovo.some((campo) => campo.id === "poderTabela"),
    "valor alterado na tabela continua bloqueado como nova concessão");

  // Sem campoNaturezaId, o mesmo número em um campo reciclado de outra
  // semântica não pode ser tratado como Poder legado.
  const estruturaAtualSemVinculo = {
    versao: 1,
    secoes: [{ id: "ficha", titulo: "Ficha", campos: [
      { id: "x", label: "Poder", tipo: "inteiro", semantico: "poder" },
    ] }],
  };
  const estruturaAnteriorSemVinculo = {
    versao: 1,
    secoes: [{ id: "ficha", titulo: "Ficha", campos: [
      { id: "x", label: "Capacidade", tipo: "inteiro", semantico: "livre" },
    ] }],
  };
  const semVinculo = { habilitado: true };
  const poderReutilizadoSemVinculo = poderesIncompativeisComNatureza(
    estruturaAtualSemVinculo, { x: 1 }, semVinculo, { x: 1 },
    { estrutura: estruturaAnteriorSemVinculo, config: semVinculo },
  );
  assert.ok(poderReutilizadoSemVinculo.some((campo) => campo.id === "x"));

  // Vazio explícito em Poder não é substituído pelo padrão ao importar
  // sem alterações; uma alteração real para o valor padrão continua vedada.
  const metaComPoderVazioAntes = JSON.parse(dbRead(
    "select data from characters where id=?", meta.json.personagem.id,
  ).data);
  metaComPoderVazioAntes.poderEscalar = "";
  dbRun("update characters set data=? where id=?", JSON.stringify(metaComPoderVazioAntes), meta.json.personagem.id);
  const estruturaComPadraoEscala = structuredClone(estrutura);
  const campoEscalaComPadrao = estruturaComPadraoEscala.secoes.flatMap((s) => s.campos).find((c) => c.id === "poderEscalar");
  assert.ok(campoEscalaComPadrao, "campo Poder Escalar precisa existir");
  campoEscalaComPadrao.padrao = 1;
  // O padrão pertence à versão compartilhada. Neutralize apenas as chaves
  // ausentes dos demais fixtures para que este cenário teste exclusivamente
  // a preservação do vazio explícito no Meta humano alvo.
  dbRun(`update characters
    set data=json_set(coalesce(data,'{}'), '$.poderEscalar', '')
    where campaign_id=? and id<>? and json_type(coalesce(data,'{}'), '$.poderEscalar') is null`,
    campId, meta.json.personagem.id);
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estruturaComPadraoEscala), versionId);
  const pacoteEscalaVazia = await req(base, "GET", `${rota}/exportar`, { cookie: cookieMestre });
  assert.equal(pacoteEscalaVazia.status, 200, JSON.stringify(pacoteEscalaVazia.json).slice(0, 500));
  const restoreEscalaVazia = await req(base, "POST", "/campaigns/importar", {
    cookie: cookieMestre,
    body: { pacote: pacoteEscalaVazia.json, modo: "substituir", campaignId: campId, confirmacao: "SUBSTITUIR" },
  });
  assert.equal(restoreEscalaVazia.status, 200, JSON.stringify(restoreEscalaVazia.json).slice(0, 500));
  const metaEscalaDepoisRestore = JSON.parse(dbRead(
    "select data from characters where id=?", meta.json.personagem.id,
  ).data);
  assert.equal(metaEscalaDepoisRestore.poderEscalar, "",
    "restore sem alterações deve preservar o vazio explícito em Poder");
  const pacoteEscalaConcedida = structuredClone(pacoteEscalaVazia.json);
  const metaEscalaNoPacote = pacoteEscalaConcedida.estado.characters.find((p) => p.id === meta.json.personagem.id);
  assert.ok(metaEscalaNoPacote, "Meta humano precisa constar no pacote");
  const dadosMetaEscala = typeof metaEscalaNoPacote.data === "string"
    ? JSON.parse(metaEscalaNoPacote.data) : { ...metaEscalaNoPacote.data };
  dadosMetaEscala.poderEscalar = 1;
  metaEscalaNoPacote.data = dadosMetaEscala;
  const importacaoEscalaConcedida = await req(base, "POST", "/campaigns/importar", {
    cookie: cookieMestre,
    body: { pacote: pacoteEscalaConcedida, modo: "substituir", campaignId: campId, confirmacao: "SUBSTITUIR" },
  });
  assert.equal(importacaoEscalaConcedida.status, 422, JSON.stringify(importacaoEscalaConcedida.json));
  assert.equal(importacaoEscalaConcedida.json.codigo, "poder_natureza_incompativel");
  assert.ok(importacaoEscalaConcedida.json.personagens.some((p) =>
    p.personagemId === meta.json.personagem.id && p.campos.includes("poderEscalar")),
    "concessão real do valor padrão deve continuar bloqueada");
  // Restaura a estrutura sem padrão antes de criar o próximo Vampiro; ele
  // precisa começar sem a chave para que o cenário seguinte prove a injeção.
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estrutura), versionId);

  // Um padrão de Poder do template não é uma escolha legada persistida.
  // Se o banco não contém a chave, um pacote que a envia explicitamente
  // deve ser rejeitado para Vampiro, mesmo quando o valor coincide com o padrão.
  const vampiroSemPoderPersistido = await criar("Vampiro sem Poder persistido", {
    nat: "Vampiro", poder: [],
  });
  assert.equal(vampiroSemPoderPersistido.status, 201, JSON.stringify(vampiroSemPoderPersistido.json));
  const vampiroPadraoId = vampiroSemPoderPersistido.json.personagem.id;
  const dadosVampiroPadrao = { ...JSON.parse(dbRead("select data from characters where id=?", vampiroPadraoId).data) };
  delete dadosVampiroPadrao.poder;
  dbRun("update characters set data=? where id=?", JSON.stringify(dadosVampiroPadrao), vampiroPadraoId);
  const estruturaComPadraoPoder = structuredClone(estrutura);
  const campoPoderComPadrao = estruturaComPadraoPoder.secoes.flatMap((s) => s.campos).find((c) => c.id === "poder");
  assert.ok(campoPoderComPadrao, "campo Poder precisa existir no template");
  campoPoderComPadrao.padrao = poder;
  // O pacote contém toda a campanha: marque como vazio explícito nos outros
  // fixtures apenas as escolhas ausentes, isolando a injeção que está sendo
  // testada no Vampiro sem escolha persistida.
  dbRun(`update characters
    set data=json_set(coalesce(data,'{}'), '$.poder', json('[]'))
    where campaign_id=? and id<>? and json_type(coalesce(data,'{}'), '$.poder') is null`,
    campId, vampiroPadraoId);
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estruturaComPadraoPoder), versionId);
  const pacoteComPadraoPoder = await req(base, "GET", `${rota}/exportar`, { cookie: cookieMestre });
  assert.equal(pacoteComPadraoPoder.status, 200, JSON.stringify(pacoteComPadraoPoder.json).slice(0, 500));
  const personagemComPoderInjetado = pacoteComPadraoPoder.json.estado.characters.find((p) => p.id === vampiroPadraoId);
  assert.ok(personagemComPoderInjetado, "Vampiro deve estar no pacote exportado");
  const dadosPacoteVampiro = typeof personagemComPoderInjetado.data === "string"
    ? JSON.parse(personagemComPoderInjetado.data) : { ...personagemComPoderInjetado.data };
  dadosPacoteVampiro.poder = poder;
  personagemComPoderInjetado.data = dadosPacoteVampiro;
  const importacaoPoderDoPadrao = await req(base, "POST", "/campaigns/importar", {
    cookie: cookieMestre,
    body: { pacote: pacoteComPadraoPoder.json, modo: "substituir", campaignId: campId, confirmacao: "SUBSTITUIR" },
  });
  assert.equal(importacaoPoderDoPadrao.status, 422, JSON.stringify(importacaoPoderDoPadrao.json));
  assert.equal(importacaoPoderDoPadrao.json.codigo, "poder_natureza_incompativel");
  assert.ok(importacaoPoderDoPadrao.json.personagens.some((p) =>
    p.personagemId === vampiroPadraoId && p.campos.includes("poder")));
  const vampiroPadraoAposImportacao = JSON.parse(dbRead("select data from characters where id=?", vampiroPadraoId).data);
  assert.equal(Object.prototype.hasOwnProperty.call(vampiroPadraoAposImportacao, "poder"), false,
    "a importação rejeitada não pode materializar o Poder padrão no banco");

  // Um campo de natureza omitido usa o padrão do template. Esse valor precisa
  // ser persistido no pacote importado, pois a progressão consome data bruto.
  const estruturaComNaturezaPadrao = structuredClone(estrutura);
  const campoNaturezaComPadrao = estruturaComNaturezaPadrao.secoes.flatMap((s) => s.campos).find((c) => c.id === "nat");
  assert.ok(campoNaturezaComPadrao, "campo Natureza precisa existir no template");
  campoNaturezaComPadrao.padrao = "Meta humano";
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estruturaComNaturezaPadrao), versionId);
  const pacoteNaturezaPadrao = await req(base, "GET", `${rota}/exportar`, { cookie: cookieMestre });
  assert.equal(pacoteNaturezaPadrao.status, 200, JSON.stringify(pacoteNaturezaPadrao.json).slice(0, 500));
  const metaNoPacoteNatureza = pacoteNaturezaPadrao.json.estado.characters.find((p) => p.id === meta.json.personagem.id);
  assert.ok(metaNoPacoteNatureza, "Meta precisa constar no pacote");
  const dadosMetaPacoteNatureza = typeof metaNoPacoteNatureza.data === "string"
    ? JSON.parse(metaNoPacoteNatureza.data) : { ...metaNoPacoteNatureza.data };
  delete dadosMetaPacoteNatureza.nat;
  metaNoPacoteNatureza.data = dadosMetaPacoteNatureza;
  const importacaoNaturezaPadrao = await req(base, "POST", "/campaigns/importar", {
    cookie: cookieMestre,
    body: { pacote: pacoteNaturezaPadrao.json, modo: "substituir", campaignId: campId, confirmacao: "SUBSTITUIR" },
  });
  assert.equal(importacaoNaturezaPadrao.status, 200, JSON.stringify(importacaoNaturezaPadrao.json).slice(0, 500));
  const metaDepoisNaturezaPadrao = JSON.parse(dbRead(
    "select data from characters where id=?", meta.json.personagem.id,
  ).data);
  assert.equal(metaDepoisNaturezaPadrao.nat, "Meta humano",
    "importação precisa materializar no banco a natureza padrão usada pela validação e pela progressão");

  // null é ausência explícita: não pode reaparecer como padrão no GET da
  // ficha nem no valor entregue ao formulário.
  const estruturaComPadroesParaProjecao = structuredClone(estrutura);
  const campoPoderComPadraoNulo = estruturaComPadroesParaProjecao.secoes.flatMap((s) => s.campos).find((c) => c.id === "poder");
  const campoDefeitoComPadraoNulo = estruturaComPadroesParaProjecao.secoes.flatMap((s) => s.campos).find((c) => c.id === "defeito");
  assert.ok(campoPoderComPadraoNulo && campoDefeitoComPadraoNulo);
  campoPoderComPadraoNulo.padrao = poder;
  campoDefeitoComPadraoNulo.padrao = defeitoCompartilhado;
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estruturaComPadroesParaProjecao), versionId);
  const metaComNullExplicito = {
    ...JSON.parse(dbRead("select data from characters where id=?", meta.json.personagem.id).data),
    poder: null,
    defeito: null,
  };
  dbRun("update characters set data=? where id=?", JSON.stringify(metaComNullExplicito), meta.json.personagem.id);
  const fichaComNullExplicito = await req(base, "GET", `/characters/${meta.json.personagem.id}`, { cookie: cookieMestre });
  assert.equal(fichaComNullExplicito.status, 200, JSON.stringify(fichaComNullExplicito.json));
  assert.equal(fichaComNullExplicito.json.ficha.campos.poder, null,
    "GET da ficha não deve substituir Poder null pelo padrão");
  assert.equal(fichaComNullExplicito.json.ficha.campos.defeito, null,
    "GET da ficha não deve substituir Defeito null pelo padrão");

  // A fábrica de NPC precisa resolver a natureza antes de gerar Defeitos.
  // Com um template Vampiro e catálogo compartilhado ainda não autorizado,
  // o lote deve materializar ficha válida sem escolher o Defeito comum.
  // criarCenario já tem um modelo padrão; a API substitui o padrão anterior.
  const modeloNpcPadrao = await req(base, "PATCH", `${rota}/sheet-templates/${tid}`, {
    cookie: cookieMestre,
    body: { isActive: true, isDefault: true },
  });
  assert.equal(modeloNpcPadrao.status, 200, JSON.stringify(modeloNpcPadrao.json));
  async function gerarNpc(natureza, requestId) {
    const modelo = structuredClone(estrutura);
    modelo.secoes[0].campos.find((campo) => campo.id === "nat").padrao = natureza;
    dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(modelo), versionId);
    const lote = await req(base, "POST", `${rota}/npc/lotes`, {
      cookie: cookieMestre, body: { quantidade: 1, perfil: "cidadao", requestId, seed: requestId },
    });
    assert.equal(lote.status, 201, JSON.stringify(lote.json));
    const loteId = lote.json.lote.id;
    const commit = await req(base, "POST", `${rota}/npc/lotes/${loteId}/commit`, {
      cookie: cookieMestre, body: { limiteBlocos: 1 },
    });
    assert.equal(commit.status, 200, JSON.stringify(commit.json));
    const item = dbRead("select character_id,status_item from npc_lote_itens where lote_id=? and indice=0", loteId);
    assert.equal(item?.status_item, "materializado", JSON.stringify(item));
    const ficha = dbRead("select data,template_version_id from characters where id=?", item.character_id);
    assert.equal(ficha.template_version_id, versionId);
    const dados = JSON.parse(ficha.data);
    assert.equal(dados.nat, natureza);
    return { id: item.character_id, dados };
  }
  const { dados: dadosNpcVampiro } = await gerarNpc("Vampiro", "teste-npc-vampiro-sem-catalogo-defeito");
  assert.equal(Object.hasOwn(dadosNpcVampiro, "poder"), false,
    "Vampiro não pode receber Poder do catálogo Meta-humano mesmo com metaHumanoComPoder ativo");
  assert.equal(Object.prototype.hasOwnProperty.call(dadosNpcVampiro, "defeito"), false,
    "Vampiro não pode receber Defeito do catálogo compartilhado sem catálogo oficial da espécie");

  const npc = await gerarNpc("Humano", "teste-npc-humano-poder-texto");
  for (const campo of poderesTexto) {
    assert.equal(Object.hasOwn(npc.dados, campo), false, `NPC Humano não deve receber ${campo}`);
  }
  const exportacaoNpc = await req(base, "GET", `${rota}/exportar`, { cookie: cookieMestre });
  assert.equal(exportacaoNpc.status, 200);
  const pacoteNpc = exportacaoNpc.json;
  const personagemNpc = pacoteNpc.estado.characters.find((personagem) => personagem.id === npc.id);
  const importarNpc = () => req(base, "POST", "/campaigns/importar", {
    cookie: cookieMestre, body: { pacote: pacoteNpc, modo: "substituir", campaignId: campId, confirmacao: "SUBSTITUIR" },
  });
  personagemNpc.data = { ...npc.dados, poderTexto: "teste", poderTextoLongo: "teste" };
  const bloqueioTexto = await importarNpc();
  assert.equal(bloqueioTexto.status, 422, JSON.stringify(bloqueioTexto.json));
  assert.equal(bloqueioTexto.json.codigo, "poder_natureza_incompativel");
  const erroNpc = bloqueioTexto.json.personagens.find((personagem) => personagem.personagemId === npc.id);
  assert.deepEqual(erroNpc?.campos, poderesTexto);
  const modeloLegado = structuredClone(estrutura);
  modeloLegado.secoes[0].campos.push(estruturaInteiroRepetivel.secoes[0].campos[1]);
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(modeloLegado), versionId);
  dbRun("update characters set data=? where id=?", JSON.stringify({ ...npc.dados, poderesNumericos: [5, 2] }), npc.id);
  pacoteNpc.estado.sheetVersions.find((versao) => versao.id === versionId).structure = modeloLegado;
  personagemNpc.data = { ...npc.dados, poderesNumericos: [2, 4] };
  const reducao = await importarNpc();
  assert.equal(reducao.status, 200, JSON.stringify(reducao.json));
  assert.deepEqual(JSON.parse(dbRead("select data from characters where id=?", npc.id).data).poderesNumericos, [2, 4]);

  // --- Teste de autorização de diagnósticos GET por perfil (Mestre, Titular, Terceiro) ---
  const cookieTerceiro = jogadores.terceiro.cookie;

  // Monta uma ficha persistida com escolhas legadas incompatíveis diretamente no banco:
  // Natureza Humana (sem poder e com defeito pendente), mas com Poder e Defeito cadastrados.
  // Poder e Defeito têm visibilidade "todos", enquanto Natureza tem visibilidade "mestre".
  const estruturaDiagnosticos = structuredClone(estrutura);
  // O orçamento público é insuficiente para Poder + Defeito visíveis.
  // A escolha extra em campo mestre não pode apagar esse diagnóstico no recorte.
  estruturaDiagnosticos.pontos = { habilitado: true, pontosIniciais: 1, pools: [], custos: {} };
  estruturaDiagnosticos.secoes[0].campos.find((c) => c.id === "nat").visibilidade = "mestre";
  estruturaDiagnosticos.secoes[0].campos.find((c) => c.id === "poder").visibilidade = "todos";
  estruturaDiagnosticos.secoes[0].campos.find((c) => c.id === "defeito").visibilidade = "todos";
  estruturaDiagnosticos.secoes[0].campos.push({
    ...structuredClone(estruturaDiagnosticos.secoes[0].campos.find((c) => c.id === "poder")),
    id: "poderSecreto",
    label: "Poder reservado",
    visibilidade: "mestre",
    editavelPor: "mestre",
  });
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estruturaDiagnosticos), versionId);

  // Cria uma exclusividade cruzada entre um Poder público e outro oculto.
  // O endpoint alternativo de validação deve suprimir a mensagem agregada
  // para o titular, pois ela revela a seleção no campo reservado.
  const definicaoTeste = JSON.parse(dbRead(
    "select definition from rule_definitions where rule_set_id=? and kind='poder' and key='teste'",
    cfgId,
  ).definition);
  definicaoTeste.exclusivos = ["escala"];
  definicaoTeste.custoPontos = 2;
  dbRun(
    "update rule_definitions set definition=? where rule_set_id=? and kind='poder' and key='teste'",
    JSON.stringify(definicaoTeste),
    cfgId,
  );
  const definicaoEscala = JSON.parse(dbRead(
    "select definition from rule_definitions where rule_set_id=? and kind='poder' and key='escala'",
    cfgId,
  ).definition);
  definicaoEscala.custoPontos = 0;
  dbRun(
    "update rule_definitions set definition=? where rule_set_id=? and kind='poder' and key='escala'",
    JSON.stringify(definicaoEscala),
    cfgId,
  );

  // Ficha pertencente ao titular (jogador) com dados legados incompatíveis:
  const charIncompativel = await criar("Legado Incompativel", { nat: "Humano" });
  assert.equal(charIncompativel.status, 201, JSON.stringify(charIncompativel.json));
  const idIncompativel = charIncompativel.json.personagem.id;

  // Injeta diretamente dados incompatíveis no banco (bypassing POST/PUT validation):
  // Vampiro + Poder "teste" (incompatível) + Defeito "sede" (sem catálogo oficial para Vampiro)
  // Define também is_npc = 1, status = "aprovada" e __npcVisivel = true para permitir acesso de leitura do terceiro.
  dbRun("update characters set is_npc=1, status='aprovada', data=? where id=?", JSON.stringify({
    nat: "Vampiro",
    poder: [{ key: "teste", nivel: 1 }],
    poderSecreto: [{ key: "escala", nivel: 1 }],
    defeito: [{ key: "sede", nivel: 1 }],
    __npcVisivel: { visivel: true },
  }), idIncompativel);

  // A rota /regras/validacao/:id é outro caminho de leitura. Ela também
  // precisa filtrar erros que misturam campos públicos e ocultos.
  const validacaoMestre = await req(base, "GET", `${rota}/regras/validacao/${idIncompativel}`, { cookie: cookieMestre });
  const validacaoTitular = await req(base, "GET", `${rota}/regras/validacao/${idIncompativel}`, { cookie });
  assert.equal(validacaoMestre.status, 200, JSON.stringify(validacaoMestre.json));
  assert.equal(validacaoTitular.status, 200, JSON.stringify(validacaoTitular.json));
  const conflitosValidacaoMestre = validacaoMestre.json.erros ?? [];
  const conflitosValidacaoTitular = validacaoTitular.json.erros ?? [];
  assert.ok(conflitosValidacaoMestre.some((e) => e.codigo === "exclusividade" && e.mensagem.includes("escala")),
    "Mestre deve receber a exclusividade agregada que envolve Poder reservado");
  assert.equal(conflitosValidacaoTitular.some((e) => e.codigo === "exclusividade" && e.mensagem.includes("escala")), false,
    "Titular não deve receber mensagem agregada que revela Poder reservado");
  assert.equal(validacaoTitular.json.ok, conflitosValidacaoTitular.length === 0,
    "validacao.ok do titular precisa refletir somente os erros que ele pode ver");
  assert.equal(validacaoTitular.json.totalErros, conflitosValidacaoTitular.length,
    "totalErros deve refletir o mesmo recorte de privacidade da rota");
  assert.ok(conflitosValidacaoMestre.some((e) => e.codigo === "pontos"),
    "Mestre deve receber o déficit agregado de pontos");
  const erroPontosTitular = conflitosValidacaoTitular.find((e) => e.codigo === "pontos");
  assert.ok(erroPontosTitular,
    "Titular deve continuar vendo o déficit causado pelos campos públicos");
  assert.equal(erroPontosTitular.campoIds?.includes("poderSecreto"), false,
    "diagnóstico recalculado não pode carregar o ID do campo privado");
  assert.equal(conflitosValidacaoMestre.some((e) => e.codigo === "poder_natureza_incompativel"), false,
    "GET de validação não deve transformar Poder legado em nova concessão");
  assert.equal(conflitosValidacaoMestre.some((e) => e.codigo === "defeito_natureza_catalogo_pendente"), false,
    "GET de validação não deve transformar Defeito legado em pendência de alteração");
  assert.equal(conflitosValidacaoTitular.some((e) => e.codigo === "poder_natureza_incompativel"
    || e.codigo === "defeito_natureza_catalogo_pendente"), false,
    "Titular sem acesso ao campo de natureza não recebe diagnósticos sobrenaturais");

  // Cenário 1: Natureza com visibilidade "mestre" (Oculta do Titular e de Terceiro)
  // 1. Perfil Mestre (cookieMestre)
  const getMestre = await req(base, "GET", `/characters/${idIncompativel}`, { cookie: cookieMestre });
  assert.equal(getMestre.status, 200, JSON.stringify(getMestre.json));
  assert.equal(getMestre.json.ficha.campos.nat, "Vampiro", "Mestre deve receber o valor da natureza");
  assert.equal(getMestre.json.ficha.validacao?.ok, false, "Mestre continua vendo os demais conflitos de regra da ficha");
  const errosMestre = getMestre.json.ficha.validacao?.erros ?? [];
  assert.equal(errosMestre.some((e) => e.codigo === "poder_natureza_incompativel"), false,
    "Mestre não deve receber diagnóstico de nova concessão durante GET");
  assert.equal(errosMestre.some((e) => e.codigo === "defeito_natureza_catalogo_pendente"), false,
    "Mestre não deve receber pendência de catálogo durante GET");

  // 2. Perfil Titular (cookie do dono) com visibilidade "mestre" na natureza
  const getTitularOculto = await req(base, "GET", `/characters/${idIncompativel}`, { cookie });
  assert.equal(getTitularOculto.status, 200, JSON.stringify(getTitularOculto.json));
  assert.equal(Object.hasOwn(getTitularOculto.json.ficha.campos, "nat"), false, "Titular não deve receber o valor da natureza com visibilidade mestre");
  assert.equal(getTitularOculto.json.ficha.validacao?.ok, false, "Titular continua vendo o déficit de pontos dos campos públicos");
  const errosTitularOculto = getTitularOculto.json.ficha.validacao?.erros ?? [];
  assert.equal(errosTitularOculto.some((e) => e.codigo === "poder_natureza_incompativel"), false, "Titular com natureza oculta NÃO deve receber poder_natureza_incompativel");
  assert.equal(errosTitularOculto.some((e) => e.codigo === "defeito_natureza_catalogo_pendente"), false, "Titular com natureza oculta NÃO deve receber defeito_natureza_catalogo_pendente");

  // 3. Perfil Terceiro (cookieTerceiro)
  const getTerceiro = await req(base, "GET", `/characters/${idIncompativel}`, { cookie: cookieTerceiro });
  assert.equal(getTerceiro.status, 200, JSON.stringify(getTerceiro.json));
  assert.equal(Object.hasOwn(getTerceiro.json.ficha.campos, "nat"), false, "Terceiro não deve receber o valor da natureza");
  assert.ok(Object.hasOwn(getTerceiro.json.ficha.campos, "poder"), "Terceiro deve ver o campo Poder (visibilidade todos)");
  assert.ok(Object.hasOwn(getTerceiro.json.ficha.campos, "defeito"), "Terceiro deve ver o campo Defeito (visibilidade todos)");
  assert.equal(getTerceiro.json.ficha.validacao?.ok, false, "Terceiro continua vendo o déficit de pontos dos campos públicos");
  const errosTerceiro = getTerceiro.json.ficha.validacao?.erros ?? [];
  assert.equal(errosTerceiro.some((e) => e.codigo === "poder_natureza_incompativel"), false, "Terceiro NÃO pode receber poder_natureza_incompativel");
  assert.equal(errosTerceiro.some((e) => e.codigo === "defeito_natureza_catalogo_pendente"), false, "Terceiro NÃO pode receber defeito_natureza_catalogo_pendente");

  // Cenário 2: Natureza com visibilidade "dono_mestre" (Visível para Titular, Oculta para Terceiro)
  estruturaDiagnosticos.secoes[0].campos.find((c) => c.id === "nat").visibilidade = "dono_mestre";
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estruturaDiagnosticos), versionId);

  const getTitularVisivel = await req(base, "GET", `/characters/${idIncompativel}`, { cookie });
  assert.equal(getTitularVisivel.status, 200, JSON.stringify(getTitularVisivel.json));
  assert.equal(getTitularVisivel.json.ficha.campos.nat, "Vampiro", "Titular deve receber a natureza quando a visibilidade for 'dono_mestre'");
  assert.equal(getTitularVisivel.json.ficha.validacao?.ok, false, "Titular continua vendo os demais conflitos de regra da ficha");
  const errosTitularVisivel = getTitularVisivel.json.ficha.validacao?.erros ?? [];
  assert.equal(errosTitularVisivel.some((e) => e.codigo === "poder_natureza_incompativel"), false,
    "Titular não deve receber diagnóstico de nova concessão em GET");
  assert.equal(errosTitularVisivel.some((e) => e.codigo === "defeito_natureza_catalogo_pendente"), false,
    "Titular não deve receber pendência de catálogo de Defeitos em GET");
  const validacaoTitularVisivel = await req(base, "GET", `${rota}/regras/validacao/${idIncompativel}`, { cookie });
  assert.equal(validacaoTitularVisivel.status, 200, JSON.stringify(validacaoTitularVisivel.json));
  assert.equal(validacaoTitularVisivel.json.erros.some((e) => e.codigo === "poder_natureza_incompativel"), false,
    "Rota alternativa GET não deve classificar Poder persistido como nova concessão");
  assert.equal(validacaoTitularVisivel.json.erros.some((e) => e.codigo === "defeito_natureza_catalogo_pendente"), false,
    "Rota alternativa GET não deve classificar Defeito persistido como pendência de alteração");

  // Mestre com visibilidade "dono_mestre": recebe o valor e os demais conflitos de regra
  const getMestreVisivel = await req(base, "GET", `/characters/${idIncompativel}`, { cookie: cookieMestre });
  assert.equal(getMestreVisivel.status, 200, JSON.stringify(getMestreVisivel.json));
  assert.equal(getMestreVisivel.json.ficha.campos.nat, "Vampiro", "Mestre deve receber a natureza com visibilidade dono_mestre");
  assert.equal(getMestreVisivel.json.ficha.validacao?.ok, false, "Mestre deve ter validacao.ok=false com natureza visível");
  const errosMestreVisivel = getMestreVisivel.json.ficha.validacao?.erros ?? [];
  assert.equal(errosMestreVisivel.some((e) => e.codigo === "poder_natureza_incompativel"), false,
    "Mestre não deve receber diagnóstico de Poder apenas por consultar ficha legada");

  // Terceiro com visibilidade "dono_mestre": não recebe valor nem diagnóstico de natureza,
  // mas vê Poder e Defeito (visibilidade todos) e tem validacao.ok=true.
  const getTerceiroVisivel = await req(base, "GET", `/characters/${idIncompativel}`, { cookie: cookieTerceiro });
  assert.equal(getTerceiroVisivel.status, 200, JSON.stringify(getTerceiroVisivel.json));
  assert.equal(Object.hasOwn(getTerceiroVisivel.json.ficha.campos, "nat"), false, "Terceiro não deve receber o valor da natureza com visibilidade dono_mestre");
  assert.ok(Object.hasOwn(getTerceiroVisivel.json.ficha.campos, "poder"), "Terceiro deve ver o campo Poder (visibilidade todos)");
  assert.ok(Object.hasOwn(getTerceiroVisivel.json.ficha.campos, "defeito"), "Terceiro deve ver o campo Defeito (visibilidade todos)");
  assert.equal(getTerceiroVisivel.json.ficha.validacao?.ok, false, "Terceiro continua vendo o déficit público sem receber diagnósticos de natureza");
  const errosTerceiroVisivel = getTerceiroVisivel.json.ficha.validacao?.erros ?? [];
  assert.equal(errosTerceiroVisivel.some((e) => e.codigo === "poder_natureza_incompativel"), false, "Terceiro NÃO pode receber poder_natureza_incompativel");
  assert.equal(errosTerceiroVisivel.some((e) => e.codigo === "defeito_natureza_catalogo_pendente"), false, "Terceiro NÃO pode receber defeito_natureza_catalogo_pendente");

  // Trocar o campo configurado não pode revelar valores antigos ainda
  // persistidos na chave anterior, mesmo que a nova chave seja válida.
  const estruturaComNaturezaAlternativa = structuredClone(estruturaDiagnosticos);
  const campoNaturezaAntiga = estruturaComNaturezaAlternativa.secoes[0].campos.find((campo) => campo.id === "nat");
  assert.ok(campoNaturezaAntiga);
  campoNaturezaAntiga.visibilidade = "todos";
  campoNaturezaAntiga.padrao = "Vampiro";
  const campoNaturezaNova = { ...campoNaturezaAntiga, id: "natNova", label: "Natureza alternativa", visibilidade: "todos" };
  delete campoNaturezaNova.padrao;
  estruturaComNaturezaAlternativa.secoes[0].campos.push(campoNaturezaNova);
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estruturaComNaturezaAlternativa), versionId);
  const trocaCampoNatureza = await req(base, "PUT", `${rota}/regras/config`, {
    cookie: cookieMestre,
    body: { sangue: { campoNaturezaId: "natNova" } },
  });
  assert.equal(trocaCampoNatureza.status, 409, JSON.stringify(trocaCampoNatureza.json));
  assert.equal(trocaCampoNatureza.json.codigo, "campo_natureza_anterior_em_uso");
  const configDepoisTroca = JSON.parse(dbRead(
    "select config from rule_sets where id=?", cfgId,
  ).config);
  assert.equal(configDepoisTroca.sangue.campoNaturezaId, "nat",
    "a configuração antiga deve permanecer ativa enquanto houver valores no campo anterior");
  const terceiroAposTentativaTroca = await req(base, "GET", `/characters/${idIncompativel}`, { cookie: cookieTerceiro });
  assert.equal(terceiroAposTentativaTroca.status, 200, JSON.stringify(terceiroAposTentativaTroca.json));
  assert.equal(Object.hasOwn(terceiroAposTentativaTroca.json.ficha.campos, "nat"), false,
    "a tentativa rejeitada não pode reexpor a natureza histórica a terceiros");
  assert.equal(Object.hasOwn(terceiroAposTentativaTroca.json.ficha.campos, "natNova"), true,
    "a chave alternativa é um campo independente e continua respeitando sua visibilidade própria");

  // Limpar os valores gravados não basta quando a ficha ainda fornece
  // a natureza antiga por padrão: a troca segue bloqueada.
  dbRun("update characters set data=json_remove(coalesce(data,'{}'), '$.nat') where campaign_id=?", campId);
  const trocaComPadraoAntigo = await req(base, "PUT", `${rota}/regras/config`, {
    cookie: cookieMestre,
    body: { sangue: { campoNaturezaId: "natNova" } },
  });
  assert.equal(trocaComPadraoAntigo.status, 409, JSON.stringify(trocaComPadraoAntigo.json));
  assert.equal(trocaComPadraoAntigo.json.codigo, "campo_natureza_anterior_em_uso");
  assert.equal(JSON.parse(dbRead("select config from rule_sets where id=?", cfgId).config).sangue.campoNaturezaId, "nat");

  // Só depois de apagar o valor antigo E o padrão da estrutura a troca passa.
  const estruturaSemPadraoAntigo = structuredClone(estruturaComNaturezaAlternativa);
  delete estruturaSemPadraoAntigo.secoes[0].campos.find((campo) => campo.id === "nat").padrao;
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estruturaSemPadraoAntigo), versionId);
  const trocaCampoSemLegado = await req(base, "PUT", `${rota}/regras/config`, {
    cookie: cookieMestre,
    body: { sangue: { campoNaturezaId: "natNova" } },
  });
  assert.equal(trocaCampoSemLegado.status, 200, JSON.stringify(trocaCampoSemLegado.json));
  const configAposTrocaSegura = JSON.parse(dbRead(
    "select config from rule_sets where id=?", cfgId,
  ).config);
  assert.equal(configAposTrocaSegura.sangue.campoNaturezaId, "natNova");
  const terceiroAposTrocaSegura = await req(base, "GET", `/characters/${idIncompativel}`, { cookie: cookieTerceiro });
  assert.equal(terceiroAposTrocaSegura.status, 200, JSON.stringify(terceiroAposTrocaSegura.json));
  assert.equal(Object.hasOwn(terceiroAposTrocaSegura.json.ficha.campos, "natNova"), false,
    "a nova chave configurada deve ficar oculta para terceiros");
  assert.equal(terceiroAposTrocaSegura.json.ficha.campos.nat, null,
    "a chave antiga pode voltar a ser projetada somente depois que valores e padrão sensíveis foram removidos");

  // Restaura estrutura e configuração originais do cenário isolado.
  dbRun("update sheet_versions set structure=? where id=?", JSON.stringify(estrutura), versionId);
  dbRun("update rule_sets set config=? where id=?", JSON.stringify(cfgOriginal), cfgId);

  console.log("Poder por natureza: criação, edição, compra XP, importação, concorrência, padrões e geração de NPC verificados.");
} finally {
  if (servidor) await encerrarServidor(servidor);
  limparDir(dir);
}
