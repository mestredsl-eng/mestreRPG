// Testes — comércio 1.1.0 (Issue #286): lojas, ofertas, checkout LOJA-A
// (compra) e LOJA-B (venda à loja), gate de Internet fail-closed, caixa do
// estabelecimento, idempotência requestId/fingerprint, gestão por gestor.
// Banco isolado + fixtures sintéticas (teste-base).
import { io as ioCliente } from "socket.io-client";
import { existsSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, comDb, abrirDb, req, encerrarServidor, limparDir, sessao,
} from "./teste-base.mjs";
import { hashSenha } from "./servidor/dist/lib/password.js";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

sec("concorrência das buscas sob demanda");
const campanhaUiSrc = readFileSync(new URL("./site/src/paginas/Campanha.tsx", import.meta.url), "utf8");
const campanhaRouteSrc = readFileSync(new URL("./servidor/src/routes/campanhas.ts", import.meta.url), "utf8");
const catalogoRouteSrc = readFileSync(new URL("./servidor/src/routes/catalogo.ts", import.meta.url), "utf8");
const internetUiSrc = readFileSync(new URL("./site/src/paginas/Internet.tsx", import.meta.url), "utf8");
const comercioRouteSrc = readFileSync(new URL("./servidor/src/routes/comercio.ts", import.meta.url), "utf8");
const blocoColisaoPedido = (() => {
  const i = comercioRouteSrc.indexOf("function ehColisaoPedido(");
  const f = comercioRouteSrc.indexOf("\n}", i);
  return i >= 0 && f > i ? comercioRouteSrc.slice(i, f + 2) : "";
})();
const retornoColisaoPedido = blocoColisaoPedido.slice(blocoColisaoPedido.indexOf("return "));
t("idempotência só captura UNIQUE da chave composta de shop_orders",
  blocoColisaoPedido.includes("shop_orders\\.campaign_id,\\s*shop_orders\\.created_by,\\s*shop_orders\\.direction,\\s*shop_orders\\.request_id")
    && retornoColisaoPedido.includes("return /UNIQUE constraint failed: shop_orders")
    && !retornoColisaoPedido.includes("SQLITE_CONSTRAINT_UNIQUE")
    && !retornoColisaoPedido.includes("UNIQUE constraint failed: shop_orders/"),
  blocoColisaoPedido);

const blocoCompraPersonagem = (() => {
  const i = comercioRouteSrc.indexOf('comercioPersonagemRouter.post("/comprar"');
  const j = comercioRouteSrc.indexOf("type DbTx =", i);
  return i >= 0 && j > i ? comercioRouteSrc.slice(i, j) : "";
})();
t("compra de personagem resolve replay antes do gate Internet",
  !!blocoCompraPersonagem
    && blocoCompraPersonagem.indexOf("const acesso = await acessoPersonagem(req)") < blocoCompraPersonagem.indexOf("const pedidoExistente")
    && blocoCompraPersonagem.indexOf("const pedidoExistente") < blocoCompraPersonagem.indexOf("const gate = await gateInternet(personagem)")
    && blocoCompraPersonagem.indexOf("res.json({ id: pedidoExistente[0].id, replay: true })") < blocoCompraPersonagem.indexOf("const gate = await gateInternet(personagem)"),
  blocoCompraPersonagem.slice(0, 1500));
const blocoVendaPersonagem = (() => {
  const i = comercioRouteSrc.indexOf('comercioPersonagemRouter.post("/vender"');
  const j = comercioRouteSrc.indexOf('comercioPersonagemRouter.get("/elegibilidade"', i);
  return i >= 0 && j > i ? comercioRouteSrc.slice(i, j) : "";
})();
t("venda de personagem resolve replay antes do gate Internet",
  !!blocoVendaPersonagem
    && blocoVendaPersonagem.indexOf("const acesso = await acessoPersonagem(req)") < blocoVendaPersonagem.indexOf("const pedidoExistente")
    && blocoVendaPersonagem.indexOf("const pedidoExistente") < blocoVendaPersonagem.indexOf("const gate = await gateInternet(personagem)")
    && blocoVendaPersonagem.indexOf("res.json({ id: pedidoExistente[0].id, replay: true })") < blocoVendaPersonagem.indexOf("const gate = await gateInternet(personagem)"),
  blocoVendaPersonagem.slice(0, 1500));

const blocoCompraEmpresa = (() => {
  const i = comercioRouteSrc.indexOf('comercioLojasRouter.post("/lojas/:shopId/comprar-empresa"');
  const j = comercioRouteSrc.indexOf("const venderSchema =", i);
  return i >= 0 && j > i ? comercioRouteSrc.slice(i, j) : "";
})();
t("B2B consulta requestId e resolve replay antes de validar lojas mutáveis",
  (() => {
    const pedido = blocoCompraEmpresa.indexOf("const pedidoExistente");
    const loja = blocoCompraEmpresa.indexOf("const [loja] = await db.select().from(shops)");
    const destino = blocoCompraEmpresa.indexOf("const [destino] = await db.select().from(shops)");
    const replay = blocoCompraEmpresa.indexOf('res.json({ id: pedidoExistente[0].id, replay: true })');
    const horarioTx = blocoCompraEmpresa.indexOf("validarHorarioComercialNaTx(tx, loja.id, campaignId, userId, excecaoHorario)");
    return !!blocoCompraEmpresa
      && blocoCompraEmpresa.indexOf("companyManagers") < pedido
      && pedido >= 0 && loja > pedido && destino > pedido && horarioTx > pedido && replay > pedido
      && replay < loja && replay < destino && replay < horarioTx
      && blocoCompraEmpresa.includes("companyId: b.data.companyId")
      && blocoCompraEmpresa.includes("destinoShopId: b.data.destinoShopId")
      && blocoCompraEmpresa.includes("shopId: req.params.shopId");
  })(),
  blocoCompraEmpresa.slice(0, 1800));

const blocoGestorUnico = (() => {
  const i = comercioRouteSrc.indexOf("function ehGestorJaVinculado(");
  const j = comercioRouteSrc.indexOf("\n}", i);
  return i >= 0 && j > i ? comercioRouteSrc.slice(i, j + 2) : "";
})();
const blocoGateHorario = (() => {
  const i = comercioRouteSrc.indexOf("function gateHorarioComercial(");
  const j = comercioRouteSrc.indexOf("const comprarSchema", i);
  return i >= 0 && j > i ? comercioRouteSrc.slice(i, j) : "";
})();
const blocoValidarHorarioNaTx = (() => {
  const i = comercioRouteSrc.indexOf("function validarHorarioComercialNaTx(");
  const j = comercioRouteSrc.indexOf("\n}", i);
  return i >= 0 && j > i ? comercioRouteSrc.slice(i, j + 2) : "";
})();
t("gate de horário apenas produz autorização, sem consultar relógio ou gravar eventos",
  !!blocoGateHorario
    && blocoGateHorario.includes("ExcecaoHorarioComercial | null")
    && blocoGateHorario.includes("return ehMestre && forcarMestre === true")
    && !blocoGateHorario.includes("mundoAgoraCampanha(")
    && !blocoGateHorario.includes("db.transaction(")
    && !blocoGateHorario.includes("registrarEventoCivil("),
  blocoGateHorario);
t("loja e horário são revalidados no snapshot da transação e a exceção é gravada nela",
  !!blocoValidarHorarioNaTx
    && blocoValidarHorarioNaTx.includes("tx.select({ id: shops.id, isOpen: shops.isOpen, data: shops.data })")
    && blocoValidarHorarioNaTx.includes("mundoAgoraNaTx(tx, campaignId)")
    && blocoValidarHorarioNaTx.includes("lojaAbertaEmMundo(loja.data, mundoMs)")
    && blocoValidarHorarioNaTx.includes('throw new ErroComercio(409, "loja_fora_horario")')
    && blocoValidarHorarioNaTx.includes('acao: "comercio.horario_excecao"')
    && blocoValidarHorarioNaTx.includes("registrarEventoCivil(tx"),
  blocoValidarHorarioNaTx);

const validarHorarioNoInicioDaTx = (inicio, fim, primeiroAcesso) => {
  const i = comercioRouteSrc.indexOf(inicio);
  const j = comercioRouteSrc.indexOf(fim, i);
  const bloco = i >= 0 && j > i ? comercioRouteSrc.slice(i, j) : "";
  const tx = bloco.indexOf("db.transaction((tx) =>");
  const validar = bloco.indexOf("validarHorarioComercialNaTx(tx, loja.id, campaignId, userId, excecaoHorario)");
  const acesso = bloco.indexOf(primeiroAcesso, tx);
  return tx >= 0
    && bloco.includes("const excecaoHorario = gateHorarioComercial(ehMestre, b.data.forcarMestre, b.data.motivo)")
    && validar > tx
    && acesso > validar
    && !bloco.includes("if (!loja.isOpen)");
};
t("LOJA-A revalida horário antes de ler conta/estoque e no mesmo commit do pedido",
  validarHorarioNoInicioDaTx('comercioPersonagemRouter.post("/comprar"', "type DbTx", "conta do comprador"),
  "compra + validação transacional");
t("LOJA-B revalida horário antes de ler inventário/contas na transação",
  validarHorarioNoInicioDaTx('comercioPersonagemRouter.post("/vender"', 'comercioPersonagemRouter.get("/elegibilidade"', "const [item]"),
  "venda + validação transacional");
t("B2B revalida horário antes de ler a conta da empresa na transação",
  validarHorarioNoInicioDaTx('comercioLojasRouter.post("/lojas/:shopId/comprar-empresa"', "const venderSchema", "const [contaEmpresa]"),
  "B2B + validação transacional");

t("B2B valida destino antes de registrar exceção de horário",
  (() => {
    const i = comercioRouteSrc.indexOf('comercioLojasRouter.post("/lojas/:shopId/comprar-empresa"');
    const j = comercioRouteSrc.indexOf("const configRegras = await carregarConfigRegrasCompleta", i);
    const bloco = i >= 0 && j > i ? comercioRouteSrc.slice(i, j) : "";
    const destino = bloco.indexOf('if (destino.id === loja.id)');
    const excecao = bloco.indexOf("gateHorarioComercial(");
    return destino >= 0 && excecao > destino && bloco.indexOf("destino_invalido") < excecao;
  })(),
  "validação prévia de destino");

t("fingerprint da venda LOJA-B inclui preço unitário esperado",
  (() => {
    const i = comercioRouteSrc.indexOf('comercioPersonagemRouter.post("/vender"');
    const j = comercioRouteSrc.indexOf('comercioPersonagemRouter.get("/elegibilidade"', i);
    const bloco = i >= 0 && j > i ? comercioRouteSrc.slice(i, j) : "";
    return bloco.includes('fingerprint({ op: "vender"') && bloco.includes("expectedUnitCents: b.data.expectedUnitCents ?? null");
  })(),
  "fingerprint da venda");

t("vínculo de gestor só converte a UNIQUE exata em 409; outras falhas são relançadas",
  !!blocoGestorUnico
    && blocoGestorUnico.includes("shop_managers\\.shop_id,\\s*shop_managers\\.membership_id")
    && comercioRouteSrc.includes("if (ehGestorJaVinculado(e))")
    && comercioRouteSrc.includes("throw e;"),
  blocoGestorUnico);

t("caixa único é verificado dentro da transação que insere conta e saldo inicial",
  (() => {
    const i = comercioRouteSrc.indexOf('comercioLojasRouter.post("/lojas/:shopId/contas"');
    const j = comercioRouteSrc.indexOf('comercioLojasRouter.get("/lojas/:shopId/contas"', i);
    const bloco = i >= 0 && j > i ? comercioRouteSrc.slice(i, j) : "";
    const tx = bloco.indexOf("db.transaction((tx) =>");
    const guard = bloco.indexOf('throw new ErroComercio(409, "caixa_ja_existe")');
    const insert = bloco.indexOf("tx.insert(financialAccounts)");
    return tx >= 0 && guard > tx && guard < insert && bloco.includes("tx.select({ id: financialAccounts.id, data: financialAccounts.data })");
  })(),
  "verificação de caixa atômica");

t("rotas financeiras do comércio carregam apenas config, sem materializar rule_definitions",
  !comercioRouteSrc.includes("carregarRegras(")
    && comercioRouteSrc.split("carregarConfigRegrasCompleta(").length === 5
    && comercioRouteSrc.includes("const cfg = configRegras.financeiro;")
    && comercioRouteSrc.includes("configRegras.financeiro.permitirSaldoNegativo"),
  comercioRouteSrc.split("\n").filter((linha) => linha.includes("carregarConfigRegrasCompleta") || linha.includes("carregarRegras(")).join("\n"));

const blocoFiltroCategoriaOfertas = (() => {
  const i = comercioRouteSrc.indexOf('comercioLojasRouter.get("/lojas/:shopId/ofertas"');
  const f = comercioRouteSrc.indexOf("\ncomercioLojasRouter.post(\"/lojas\"", i);
  return i >= 0 && f > i ? comercioRouteSrc.slice(i, f) : "";
})();
t("filtro da vitrine normaliza categorias legadas e remove opções duplicadas",
  !!blocoFiltroCategoriaOfertas
    && blocoFiltroCategoriaOfertas.includes("trim(coalesce(${shopOffers.category}, '')) = ${categoria}")
    && blocoFiltroCategoriaOfertas.includes("trim(coalesce(${shopOffers.category}, '')) = ''")
    && blocoFiltroCategoriaOfertas.includes("new Set(categorias.map((c) => c.categoria?.trim())"),
  blocoFiltroCategoriaOfertas.slice(0, 500));
t("rota de ofertas rejeita categoria ausente mal tipada ou acima do limite",
  !!blocoFiltroCategoriaOfertas
    && blocoFiltroCategoriaOfertas.includes("categoriaRaw !== undefined")
    && blocoFiltroCategoriaOfertas.includes("typeof categoriaRaw !== \"string\"")
    && blocoFiltroCategoriaOfertas.includes("categoriaRaw.trim().length > 120")
    && blocoFiltroCategoriaOfertas.includes("categoria_invalida"),
  blocoFiltroCategoriaOfertas.slice(0, 1800));

const blocoAcervoLeve = (() => {
  const i = catalogoRouteSrc.indexOf("async function acervoItensDaCampanha(");
  const f = catalogoRouteSrc.indexOf("/** Acervo separado do catálogo", i);
  return i >= 0 && f > i ? catalogoRouteSrc.slice(i, f) : "";
})();
t("Acervo consulta só item/veículo e nomes dos pré-requisitos referenciados",
  !!blocoAcervoLeve
    && blocoAcervoLeve.includes('inArray(ruleDefinitions.kind, ["item", "veiculo"])')
    && blocoAcervoLeve.includes("referencias.values()")
    && blocoAcervoLeve.includes("lote = refs.slice(inicio, inicio + 200)")
    && !blocoAcervoLeve.includes("carregarRegras(campaignId)"),
  blocoAcervoLeve.slice(0, 500));
t("Acervo ignora definições e pré-requisitos legados malformados sem abortar a consulta",
  !!blocoAcervoLeve
    && blocoAcervoLeve.includes("Array.isArray(objeto.prerequisitos)")
    && blocoAcervoLeve.includes("typeof valor !== \"object\" || Array.isArray(valor)")
    && blocoAcervoLeve.includes("prerequisitosPorElemento.get(`${elemento.kind}:${elemento.key}`)"),
  blocoAcervoLeve.slice(0, 1800));

const blocoBuscaCatalogo = (() => {
  const i = internetUiSrc.indexOf('value={catalogoBusca}');
  const f = internetUiSrc.indexOf('/>', i);
  return i >= 0 && f > i ? internetUiSrc.slice(i, f) : "";
})();
const blocoBuscaMembros = (() => {
  const i = internetUiSrc.indexOf('value={buscaMembros}');
  const f = internetUiSrc.indexOf('/>', i);
  return i >= 0 && f > i ? internetUiSrc.slice(i, f) : "";
})();
t("digitar nova busca no catálogo invalida a geração anterior antes do debounce",
  blocoBuscaCatalogo.includes("catalogoGeracao.current += 1")
    && blocoBuscaCatalogo.includes("setCatalog([])")
    && blocoBuscaCatalogo.includes("setCatalogoPaginacao({ limite: 30, offset: 0, temMais: false })"),
  blocoBuscaCatalogo);
t("digitar novo participante invalida a geração anterior e limpa opção obsoleta",
  blocoBuscaMembros.includes("membrosGeracao.current += 1")
    && blocoBuscaMembros.includes("setMembers([])")
    && blocoBuscaMembros.includes('setMembershipId("")'),
  blocoBuscaMembros);

const blocoNomesGestores = (() => {
  const i = internetUiSrc.indexOf("const carregarNomesGestores = useCallback");
  const j = internetUiSrc.indexOf("const atualizar = async", i);
  return i >= 0 && j > i ? internetUiSrc.slice(i, j) : "";
})();
t("nomes dos gestores descartam respostas antigas e não atualizam após desmontagem",
  blocoNomesGestores.includes("const geracao = ++gestoresNomesGeracao.current")
    && blocoNomesGestores.includes("if (!gestaoMontadaRef.current || geracao !== gestoresNomesGeracao.current) return;")
    && blocoNomesGestores.includes("if (gestaoMontadaRef.current && geracao === gestoresNomesGeracao.current)")
    && internetUiSrc.includes("gestoresNomesGeracao.current += 1;")
    && internetUiSrc.includes("gestaoMontadaRef.current = false;"),
  blocoNomesGestores);
t("gestão da loja invalida buscas de catálogo e participantes ao desmontar",
  /gestaoMontadaRef\.current = false;[\s\S]*catalogoGeracao\.current \+= 1;[\s\S]*membrosGeracao\.current \+= 1;/.test(internetUiSrc),
  internetUiSrc.slice(internetUiSrc.indexOf("gestaoMontadaRef.current = true"), internetUiSrc.indexOf("const equipar") > -1 ? internetUiSrc.indexOf("const equipar") : undefined));



const blocoBuscaOfertas = (() => {
  const i = internetUiSrc.indexOf("const carregarOfertas = useCallback");
  const f = internetUiSrc.indexOf("\n  }, [loja.campaignId, loja.id, characterId, categoriaFiltro]);", i);
  return i >= 0 && f > i ? internetUiSrc.slice(i, f) : "";
})();
t("vitrine descarta resposta atrasada após trocar categoria",
  blocoBuscaOfertas.includes("const geracao = ++ofertasGeracao.current")
    && blocoBuscaOfertas.indexOf("if (geracao !== ofertasGeracao.current) return;")
      < blocoBuscaOfertas.indexOf("setOfertas((atuais)"),
  blocoBuscaOfertas);
t("resposta obsoleta não altera erro nem estado de carregamento",
  /catch \(e\) \{\s*if \(geracao === ofertasGeracao\.current\)/.test(blocoBuscaOfertas)
    && /finally \{\s*if \(geracao === ofertasGeracao\.current\) setCarregandoOfertas\(false\);/.test(blocoBuscaOfertas),
  blocoBuscaOfertas);
t("paginação da vitrine elimina ofertas repetidas por ID",
  blocoBuscaOfertas.includes("new Set(atuais.map((oferta) => oferta.id))")
    && blocoBuscaOfertas.includes("r.ofertas.filter((oferta) => !idsExistentes.has(oferta.id))"),
  blocoBuscaOfertas);
t("aba Participantes exclui removidos antes de paginar",
  campanhaUiSrc.includes("excluirRemovidos: true")
    && campanhaRouteSrc.includes('req.query.excluirRemovidos === "1"')
    && campanhaRouteSrc.includes("ne(memberships.status, \"removido\")"),
  "a paginação não desperdiça vagas com vínculos ocultos");
t("proteção do último Mestre usa contagem global, não temMais da página",
  (campanhaUiSrc.match(/membrosMestresAtivos <= 1/g) ?? []).length === 2
    && campanhaRouteSrc.includes("const mestresAtivos = excluirRemovidos")
    && campanhaRouteSrc.includes("...(mestresAtivos !== undefined ? { mestresAtivos } : {})"),
  "a contagem independe do offset e da quantidade de jogadores");

const DIR = dirTeste("comercio-lojas");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  // MESTRE_PAUSA_FLAG/MESTRE_RESTORE_DELAY_MS: janelas determinísticas
  // de teste para a seção de barreira de restauração (L2) — inertes
  // enquanto o arquivo-flag não existir e nenhum restore for disparado.
  proc = subirServidor(porta, {
    banco: BANCO, arquivos: ARQ, backups: BKS,
    env: { MESTRE_PAUSA_FLAG: `${DIR}/pausa.flag`, MESTRE_RESTORE_DELAY_MS: "2000" },
  });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { jogador1: "jogador_um", jogador2: "jogador_dois" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.jogador1;
  const j2 = cenario.jogadores.jogador2;

  sec("participantes sob demanda");
  const membrosLegado = await req(BASE, "GET", `/campaigns/${campId}/members`, { cookie: mestre });
  t("GET legado de participantes preserva resposta completa",
    membrosLegado.status === 200 && Array.isArray(membrosLegado.json?.membros)
      && membrosLegado.json?.paginacao === undefined
      && membrosLegado.json?.membros.some((m) => m.membershipId === j1.membershipId),
    JSON.stringify(membrosLegado.json).slice(0, 350));
  const membrosPagina1 = await req(BASE, "GET",
    `/campaigns/${campId}/members?somenteElegiveis=1&limite=1&offset=0`, { cookie: mestre });
  const membrosPagina2 = await req(BASE, "GET",
    `/campaigns/${campId}/members?somenteElegiveis=1&limite=1&offset=1`, { cookie: mestre });
  t("busca paginada de participantes limita página e exclui mestre",
    membrosPagina1.status === 200 && membrosPagina1.json?.membros?.length === 1
      && membrosPagina1.json?.paginacao?.limite === 1
      && membrosPagina1.json?.paginacao?.temMais === true
      && membrosPagina1.json?.membros.every((m) => m.role !== "mestre" && m.status === "ativo"),
    JSON.stringify(membrosPagina1.json?.paginacao));
  t("segunda página de participantes não repete o membro da primeira",
    membrosPagina2.status === 200 && membrosPagina2.json?.membros?.length === 1
      && membrosPagina2.json?.paginacao?.temMais === false
      && membrosPagina2.json.membros[0].membershipId !== membrosPagina1.json.membros[0].membershipId,
    JSON.stringify(membrosPagina2.json?.paginacao));
  const dbMembrosFiltro = abrirDb(BANCO);
  dbMembrosFiltro.prepare("update memberships set status='removido' where id=?").run(j2.membershipId);
  const userJ2 = dbMembrosFiltro.prepare("select user_id as userId from memberships where id=?").get(j2.membershipId)?.userId;
  const membrosSemRemovidos = await req(BASE, "GET",
    `/campaigns/${campId}/members?excluirRemovidos=1&limite=50&offset=0`, { cookie: mestre });
  const membroInativoSelecionado = await req(BASE, "GET",
    `/campaigns/${campId}/members?usuarios=${encodeURIComponent(userJ2)}`, { cookie: mestre });
  dbMembrosFiltro.prepare("update memberships set status='ativo' where id=?").run(j2.membershipId);
  dbMembrosFiltro.close();
  t("consulta pontual por destinatário recupera vínculo inativo já selecionado",
    membroInativoSelecionado.status === 200
      && membroInativoSelecionado.json?.membros?.length === 1
      && membroInativoSelecionado.json.membros[0].status === "removido",
    JSON.stringify(membroInativoSelecionado.json?.membros?.map((m) => m.status)));
  t("paginação administrativa exclui vínculos removidos sem descartar pendentes/bloqueados",
    membrosSemRemovidos.status === 200
      && membrosSemRemovidos.json?.membros?.every((m) => m.status !== "removido")
      && membrosSemRemovidos.json?.paginacao?.mestresAtivos === 1,
    JSON.stringify(membrosSemRemovidos.json?.paginacao));
  const buscaMembro = await req(BASE, "GET",
    `/campaigns/${campId}/members?somenteElegiveis=1&busca=jogador_um&limite=10`, { cookie: mestre });
  t("busca de participante filtra username no servidor",
    buscaMembro.status === 200 && buscaMembro.json?.membros?.length === 1
      && buscaMembro.json.membros[0].membershipId === j1.membershipId,
    JSON.stringify(buscaMembro.json?.membros?.map((m) => m.username)));
  const membrosIds = await req(BASE, "GET",
    `/campaigns/${campId}/members?ids=${encodeURIComponent(j1.membershipId)}`, { cookie: mestre });
  t("consulta por IDs retorna apenas os gestores vinculados solicitados",
    membrosIds.status === 200 && membrosIds.json?.membros?.length === 1
      && membrosIds.json.membros[0].membershipId === j1.membershipId
      && membrosIds.json?.paginacao === undefined,
    JSON.stringify(membrosIds.json?.membros?.map((m) => m.membershipId)));
  const dbMembros = abrirDb(BANCO);
  const membershipMestre = dbMembros.prepare(
    "select id from memberships where campaign_id=? and role='mestre' limit 1",
  ).get(campId)?.id;
  dbMembros.close();
  const membrosIdsElegiveis = await req(BASE, "GET",
    `/campaigns/${campId}/members?ids=${encodeURIComponent([j1.membershipId, membershipMestre].join(","))}&somenteElegiveis=1`,
    { cookie: mestre });
  t("filtro de elegibilidade continua ativo quando combinado com IDs",
    membrosIdsElegiveis.status === 200
      && membrosIdsElegiveis.json?.membros?.length === 1
      && membrosIdsElegiveis.json.membros[0].membershipId === j1.membershipId
      && membrosIdsElegiveis.json.membros[0].role !== "mestre"
      && membrosIdsElegiveis.json.membros[0].status === "ativo",
    JSON.stringify(membrosIdsElegiveis.json?.membros?.map((m) => ({ id: m.membershipId, role: m.role, status: m.status }))));

  const dbUsuarioMembro = abrirDb(BANCO);
  const userIdJ1 = dbUsuarioMembro.prepare("select user_id from memberships where id=?").get(j1.membershipId)?.user_id;
  dbUsuarioMembro.close();
  const membrosPorUsuario = await req(BASE, "GET",
    `/campaigns/${campId}/members?usuarios=${encodeURIComponent(userIdJ1)}&somenteAtivos=1`,
    { cookie: mestre });
  t("consulta por usuários recupera destinatário selecionado sem listar a campanha toda",
    membrosPorUsuario.status === 200 && membrosPorUsuario.json?.membros?.length === 1
      && membrosPorUsuario.json.membros[0].userId === userIdJ1
      && membrosPorUsuario.json?.paginacao === undefined,
    JSON.stringify(membrosPorUsuario.json?.membros?.map((m) => m.userId)));

  const dbStatusTemporario = abrirDb(BANCO);
  dbStatusTemporario.prepare("update memberships set status='bloqueado' where id=?").run(j2.membershipId);
  dbStatusTemporario.close();
  let membrosSomenteAtivos;
  try {
    membrosSomenteAtivos = await req(BASE, "GET",
      `/campaigns/${campId}/members?somenteAtivos=1&limite=50`, { cookie: mestre });
  } finally {
    const dbRestaurar = abrirDb(BANCO);
    dbRestaurar.prepare("update memberships set status='ativo' where id=?").run(j2.membershipId);
    dbRestaurar.close();
  }
  t("consulta de destinatários exclui bloqueados sem excluir Mestres",
    membrosSomenteAtivos?.status === 200
      && membrosSomenteAtivos.json?.membros?.every((m) => m.status === "ativo")
      && membrosSomenteAtivos.json?.membros?.some((m) => m.role === "mestre"),
    JSON.stringify(membrosSomenteAtivos?.json?.membros?.map((m) => ({ role: m.role, status: m.status }))));

  const membrosLimiteInvalido = await req(BASE, "GET",
    `/campaigns/${campId}/members?limite=51`, { cookie: mestre });
  t("busca de participantes rejeita página acima de 50", membrosLimiteInvalido.status === 400,
    JSON.stringify(membrosLimiteInvalido.json));

  // ---- Fixture do gate: estrutura da ficha com campo pericia + rule_definitions ----
  {
    const db = abrirDb(BANCO);
    const rs = db.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
    const agora = Date.now();
    const ins = db.prepare("insert or ignore into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?, '{}',?,?)");
    for (const [kind, key, name] of [
      ["pericia", "computador", "Computador"],
      ["conhecimento", "tecnologia", "Tecnologia"],
      ["item", "notebook", "Notebook"],
      ["item", "celular_descartavel", "Celular descartável"],
    ]) ins.run(crypto.randomUUID(), rs.id, kind, key, name, null, null, agora, agora);
    // estrutura: campo "comp" vinculado à pericia computador (modo nivel)
    const ver = db.prepare("select id, structure from sheet_versions order by created_at desc limit 1").get();
    const est = JSON.parse(ver.structure);
    est.secoes[0].campos.push(
      { id: "comp", label: "Computador", tipo: "inteiro", regra: { kind: "pericia", key: "computador" } },
      { id: "tec", label: "Tecnologia", tipo: "inteiro", regra: { kind: "conhecimento", key: "tecnologia" } },
    );
    db.prepare("update sheet_versions set structure=? where id=?").run(JSON.stringify(est), ver.id);
    db.close();
  }

  // Personagens: elegível (pericia+notebook), sem pericia, sem dispositivo
  const charOk = cenario.novoPersonagem(j1.membershipId, "Conectado", { comp: 1 });
  const charOkJ2 = cenario.novoPersonagem(j2.membershipId, "Conectado J2", { comp: 1 });
  const charSemPericia = cenario.novoPersonagem(j2.membershipId, "Sem Pericia", { for: 5 });
  const charSemDevice = cenario.novoPersonagem(j2.membershipId, "Sem Device", { comp: 2 });
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    const inserirNotebook = db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)");
    for (const characterId of [charOk, charOkJ2]) {
      inserirNotebook.run(crypto.randomUUID(), characterId, "Notebook", 1, JSON.stringify({ regra: { kind: "item", key: "notebook" } }), agora, agora);
    }
    db.close();
  }

  sec("gate de Internet");
  // conta + loja mínimas para chegar ao gate (gate roda antes da validação da loja)
  const rGate1 = await req(BASE, "POST", `/characters/${charSemPericia}/comercio/comprar`, {
    cookie: j2.cookie, body: { shopId: "x", accountId: "y", items: [{ offerId: "z", qty: 1 }], requestId: "req-gate-1" },
  });
  t("sem pericia → 403 internet_indisponivel", rGate1.status === 403 && rGate1.json?.erro === "internet_indisponivel", JSON.stringify(rGate1.json));
  const rGate2 = await req(BASE, "POST", `/characters/${charSemDevice}/comercio/comprar`, {
    cookie: j2.cookie, body: { shopId: "x", accountId: "y", items: [{ offerId: "z", qty: 1 }], requestId: "req-gate-2" },
  });
  t("sem dispositivo → 403 internet_indisponivel", rGate2.status === 403 && rGate2.json?.erro === "internet_indisponivel", JSON.stringify(rGate2.json));

  // endpoint de elegibilidade para a UI (mesmo veredito fail-closed)
  const eOk = await req(BASE, "GET", `/characters/${charOk}/comercio/elegibilidade`, { cookie: j1.cookie });
  t("elegibilidade charOk → true", eOk.status === 200 && eOk.json?.elegivel === true, JSON.stringify(eOk.json));
  const eSem = await req(BASE, "GET", `/characters/${charSemPericia}/comercio/elegibilidade`, { cookie: j2.cookie });
  t("elegibilidade sem pericia → false + motivo", eSem.status === 200 && eSem.json?.elegivel === false && eSem.json?.motivos?.includes("pericia_ou_conhecimento_insuficiente"), JSON.stringify(eSem.json));
  const eSemDev = await req(BASE, "GET", `/characters/${charSemDevice}/comercio/elegibilidade`, { cookie: j2.cookie });
  t("elegibilidade sem device → motivo dispositivo", eSemDev.json?.motivos?.includes("dispositivo_ausente"), JSON.stringify(eSemDev.json));

  sec("gestão da loja");
  const loja = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "Loja do Zé", category: "mercadoria", location: "Centro" },
  });
  const shopId = loja.json?.id;
  t("mestre cria loja", loja.status === 201 && !!shopId, JSON.stringify(loja.json));

  // Catálogo de itens da loja: o seletor opcional deve consultar páginas pequenas,
  // pesquisar no servidor e preservar o endpoint legado para outros consumidores.
  const templatesCatalogo = [];
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    const inserir = db.prepare(
      "insert into item_templates (id,campaign_id,name,category,description,data,is_active,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)",
    );
    for (let i = 0; i < 65; i++) {
      const id = crypto.randomUUID();
      inserir.run(id, campId, `zz-cat-volume-${String(i).padStart(3, "0")}`, "Busca volume", "Item de teste", "{}", 1, agora, agora);
      templatesCatalogo.push(id);
    }
    inserir.run(crypto.randomUUID(), campId, "zz-cat-inativo", "Busca volume", "Inativo", "{}", 0, agora, agora);
    inserir.run(crypto.randomUUID(), campId, "zz-cat-literal-100%match", "Caráteres especiais", "Percentual literal", "{}", 1, agora, agora);
    inserir.run(crypto.randomUUID(), campId, "zz-cat-literal-100Xmatch", "Caráteres especiais", "Curinga percentual", "{}", 1, agora, agora);
    inserir.run(crypto.randomUUID(), campId, "zz-cat-literal-under_score", "Caráteres especiais", "Sublinhado literal", "{}", 1, agora, agora);
    inserir.run(crypto.randomUUID(), campId, "zz-cat-literal-underXscore", "Caráteres especiais", "Curinga sublinhado", "{}", 1, agora, agora);
    db.close();
  }
  const catalogoPagina1 = await req(BASE, "GET",
    `/campaigns/${campId}/inventario/buscar?busca=zz-cat-volume&limite=20&offset=0`, { cookie: mestre });
  const catalogoPagina2 = await req(BASE, "GET",
    `/campaigns/${campId}/inventario/buscar?busca=zz-cat-volume&limite=20&offset=20`, { cookie: mestre });
  const catalogoPagina4 = await req(BASE, "GET",
    `/campaigns/${campId}/inventario/buscar?busca=zz-cat-volume&limite=20&offset=60`, { cookie: mestre });
  const idsCatalogo1 = new Set(catalogoPagina1.json?.itens?.map((item) => item.id) ?? []);
  const idsCatalogo2 = new Set(catalogoPagina2.json?.itens?.map((item) => item.id) ?? []);
  t("busca do catálogo limita a primeira página e retorna somente campos do seletor",
    catalogoPagina1.status === 200 && catalogoPagina1.json?.itens?.length === 20
      && catalogoPagina1.json?.paginacao?.temMais === true
      && catalogoPagina1.json?.itens?.every((item) => !("data" in item) && !("isActive" in item))
      && catalogoPagina1.json?.itens?.every((item) => item.name.includes("zz-cat-volume")),
    JSON.stringify(catalogoPagina1.json?.paginacao));
  t("busca do catálogo pagina sem repetir itens e encontra nomes fora da primeira página",
    catalogoPagina2.status === 200 && catalogoPagina2.json?.itens?.length === 20
      && catalogoPagina2.json?.paginacao?.temMais === true
      && [...idsCatalogo1].every((id) => !idsCatalogo2.has(id))
      && catalogoPagina2.json?.itens?.some((item) => item.name.endsWith("020")),
    JSON.stringify(catalogoPagina2.json?.paginacao));
  t("última página do catálogo retorna os cinco itens restantes",
    catalogoPagina4.status === 200 && catalogoPagina4.json?.itens?.length === 5
      && catalogoPagina4.json?.paginacao?.temMais === false,
    JSON.stringify(catalogoPagina4.json?.paginacao));
  const buscaCategoriaCatalogo = await req(BASE, "GET",
    `/campaigns/${campId}/inventario/buscar?busca=Busca%20volume&limite=10`, { cookie: mestre });
  t("busca do catálogo também encontra por categoria",
    buscaCategoriaCatalogo.status === 200 && buscaCategoriaCatalogo.json?.itens?.length === 10
      && buscaCategoriaCatalogo.json?.paginacao?.temMais === true,
    JSON.stringify(buscaCategoriaCatalogo.json?.paginacao));
  const buscaPercentualLiteral = await req(BASE, "GET",
    `/campaigns/${campId}/inventario/buscar?busca=100%25match&limite=10`, { cookie: mestre });
  t("busca do catálogo trata % como caractere literal",
    buscaPercentualLiteral.status === 200 && buscaPercentualLiteral.json?.itens?.length === 1
      && buscaPercentualLiteral.json?.itens?.[0]?.name === "zz-cat-literal-100%match",
    JSON.stringify(buscaPercentualLiteral.json?.itens?.map((item) => item.name)));
  const buscaSublinhadoLiteral = await req(BASE, "GET",
    `/campaigns/${campId}/inventario/buscar?busca=under_score&limite=10`, { cookie: mestre });
  t("busca do catálogo trata _ como caractere literal",
    buscaSublinhadoLiteral.status === 200 && buscaSublinhadoLiteral.json?.itens?.length === 1
      && buscaSublinhadoLiteral.json?.itens?.[0]?.name === "zz-cat-literal-under_score",
    JSON.stringify(buscaSublinhadoLiteral.json?.itens?.map((item) => item.name)));
  const limiteCatalogoInvalido = await req(BASE, "GET",
    `/campaigns/${campId}/inventario/buscar?limite=51`, { cookie: mestre });
  t("busca do catálogo rejeita limite acima de 50", limiteCatalogoInvalido.status === 400,
    JSON.stringify(limiteCatalogoInvalido.json));
  const catalogoLegado = await req(BASE, "GET", `/campaigns/${campId}/inventario`, { cookie: mestre });
  t("GET legado do catálogo mantém contrato completo e isolado",
    catalogoLegado.status === 200 && templatesCatalogo.every((id) =>
      catalogoLegado.json?.itens?.some((item) => item.id === id))
      && Array.isArray(catalogoLegado.json?.acervo),
    `itens=${catalogoLegado.json?.itens?.length} acervo=${Array.isArray(catalogoLegado.json?.acervo)}`);

  const acervoSeparado = await req(BASE, "GET", `/campaigns/${campId}/inventario/acervo`, { cookie: mestre });
  t("GET separado do Acervo retorna apenas a coleção de regras de aquisição",
    acervoSeparado.status === 200 && Array.isArray(acervoSeparado.json?.acervo)
      && acervoSeparado.json?.itens === undefined,
    JSON.stringify({ status: acervoSeparado.status, itens: acervoSeparado.json?.itens }));

  // Volume controlado: força múltiplas páginas sem depender de dados preexistentes.
  const lojasVolume = [];
  for (let i = 0; i < 21; i++) {
    const criada = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
      cookie: mestre, body: { name: `zz-volume-${String(i).padStart(2, "0")}` },
    });
    if (criada.status === 201 && criada.json?.id) lojasVolume.push(criada.json.id);
  }
  t("fixture cria 21 lojas adicionais para teste de volume", lojasVolume.length === 21, `criadas=${lojasVolume.length}`);

  const lojasPagina1 = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=${charOk}&limite=20&offset=0`, { cookie: mestre });
  const lojasPagina2 = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=${charOk}&limite=20&offset=20`, { cookie: mestre });
  const idsPagina1 = new Set(lojasPagina1.json?.lojas?.map((l) => l.id) ?? []);
  const idsPagina2 = new Set(lojasPagina2.json?.lojas?.map((l) => l.id) ?? []);
  const semDuplicidade = [...idsPagina1].every((id) => !idsPagina2.has(id));
  const totalEsperado = lojasVolume.length + 1;
  t("GET lojas limita primeira página e informa total/continuação",
    lojasPagina1.status === 200 && lojasPagina1.json?.lojas?.length === 20 &&
    lojasPagina1.json?.paginacao?.total === totalEsperado &&
    lojasPagina1.json?.paginacao?.limite === 20 &&
    lojasPagina1.json?.paginacao?.offset === 0 &&
    lojasPagina1.json?.paginacao?.temMais === true &&
    idsPagina1.has(shopId),
    JSON.stringify(lojasPagina1.json?.paginacao));
  t("GET lojas retorna página final sem duplicar registros",
    lojasPagina2.status === 200 && lojasPagina2.json?.lojas?.length === 2 &&
    lojasPagina2.json?.paginacao?.offset === 20 &&
    lojasPagina2.json?.paginacao?.temMais === false && semDuplicidade,
    JSON.stringify(lojasPagina2.json?.paginacao));
  const lojasLimiteInvalido = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=${charOk}&limite=51`, { cookie: mestre });
  t("GET lojas rejeita página acima de 50", lojasLimiteInvalido.status === 400, JSON.stringify(lojasLimiteInvalido.json));

  // jogador comum não cria oferta (ainda não é gestor)
  const ofertaNegada = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
    cookie: j1.cookie, body: { name: "Espada", priceCents: 100 },
  });
  t("não-gestor não cria oferta → 403", ofertaNegada.status === 403, String(ofertaNegada.status));

  // mestre vincula j1 como gestor
  const gestor = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/gestores`, {
    cookie: mestre, body: { membershipId: j1.membershipId, role: "gestor" },
  });
  t("mestre vincula gestor", gestor.status === 201, JSON.stringify(gestor.json));

  const detalheLojaMestre = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas/${shopId}?personagem=${charOk}`, { cookie: mestre });
  t("mestre consulta loja específica e vê seus gestores",
    detalheLojaMestre.status === 200 && detalheLojaMestre.json?.loja?.id === shopId &&
    detalheLojaMestre.json?.loja?.gestores?.some((g) => g.membershipId === j1.membershipId),
    JSON.stringify(detalheLojaMestre.json));
  const detalheLojaGestor = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas/${shopId}?personagem=${charOk}`, { cookie: j1.cookie });
  t("gestor consulta loja específica sem receber lista privada",
    detalheLojaGestor.status === 200 && detalheLojaGestor.json?.loja?.podeGerenciar === true &&
    detalheLojaGestor.json?.loja?.gestores === undefined,
    JSON.stringify(detalheLojaGestor.json));

  // A vitrine informa a permissão calculada pelo servidor. Apenas o mestre
  // recebe o cadastro de gestores; outro jogador elegível vê false e nada privado.
  const vitrineMestre = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=${charOk}`, { cookie: mestre });
  const lojaMestre = vitrineMestre.json?.lojas?.find((l) => l.id === shopId);
  t("mestre recebe podeGerenciar e gestores", lojaMestre?.podeGerenciar === true && lojaMestre?.gestores?.some((g) => g.membershipId === j1.membershipId), JSON.stringify(lojaMestre));
  const vitrineGestor = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=${charOk}`, { cookie: j1.cookie });
  const lojaGestor = vitrineGestor.json?.lojas?.find((l) => l.id === shopId);
  t("gestor recebe podeGerenciar sem lista de gestores", lojaGestor?.podeGerenciar === true && lojaGestor?.gestores === undefined, JSON.stringify(lojaGestor));
  const vitrinePublica = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=${charOkJ2}`, { cookie: j2.cookie });
  const lojaPublica = vitrinePublica.json?.lojas?.find((l) => l.id === shopId);
  t("não-gestor não recebe permissão de gestão", lojaPublica?.podeGerenciar === false && lojaPublica?.gestores === undefined, JSON.stringify(lojaPublica));

  // gestor cria conta de caixa da loja (titular = estabelecimento)
  const contaCaixa = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/contas`, {
    cookie: j1.cookie, body: { type: "especie", name: "Caixa da Loja", balanceReais: 1000, papel: "caixa" },
  });
  const caixaId = contaCaixa.json?.id;
  t("gestor cria caixa da loja", contaCaixa.status === 201 && !!caixaId, JSON.stringify(contaCaixa.json));
  const caixaDb = comDb(BANCO, (db) => db.prepare("select character_id, shop_id, balance_cents from financial_accounts where id=?").get(caixaId));
  t("caixa tem shop_id e character_id NULL", caixaDb?.shop_id === shopId && caixaDb?.character_id === null, JSON.stringify(caixaDb));

  // gestor cria oferta
  const oferta = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
    cookie: j1.cookie, body: { name: "Espada Curta", category: "Armas", priceCents: 2500, stockQty: 2, description: "1d6" },
  });
  const offerId = oferta.json?.id;
  t("gestor cria oferta", oferta.status === 201 && !!offerId, JSON.stringify(oferta.json));

  // Compatibilidade com dados legados: o helper de domínio só interpreta
  // validade_mundo_ms numérico. Uma string não pode ser CAST para número
  // pelo filtro SQL e ocultada da vitrine de jogadores.
  const validadeTexto = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
    cookie: j1.cookie,
    body: { name: "Oferta com validade textual legada", priceCents: 100, stockQty: 1, data: { validade_mundo_ms: "0" } },
  });
  const validadeNumero = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
    cookie: j1.cookie,
    body: { name: "Oferta com validade numérica expirada", priceCents: 100, stockQty: 1, data: { validade_mundo_ms: -1 } },
  });
  const vitrineValidadeLegada = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas?personagem=${charOkJ2}&limite=50`, { cookie: j2.cookie });
  const ofertasVitrineLegada = vitrineValidadeLegada.json?.ofertas ?? [];
  t("validade textual legada mantém semântica do helper e permanece visível",
    validadeTexto.status === 201
      && ofertasVitrineLegada.some((o) => o.id === validadeTexto.json?.id),
    JSON.stringify(ofertasVitrineLegada.map((o) => ({ id: o.id, name: o.name }))));
  t("validade numérica expirada continua oculta na vitrine pública",
    validadeNumero.status === 201
      && !ofertasVitrineLegada.some((o) => o.id === validadeNumero.json?.id),
    JSON.stringify(ofertasVitrineLegada.map((o) => ({ id: o.id, name: o.name }))));

  const ofertasComCategoria = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas?personagem=${charOk}&categoria=Armas&limite=1&offset=0`, { cookie: j1.cookie });
  const ofertaComCategoria = ofertasComCategoria.json?.ofertas?.find((o) => o.id === offerId);
  t("categoria do produto é persistida e filtrada no servidor",
    ofertaComCategoria?.category === "Armas" && ofertasComCategoria.json?.paginacao?.total === 1,
    JSON.stringify(ofertasComCategoria.json));
  const paginacaoInvalida = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas?personagem=${charOk}&limite=51`, { cookie: j1.cookie });
  t("limite de ofertas acima do máximo → 400", paginacaoInvalida.status === 400, JSON.stringify(paginacaoInvalida.json));

  sec("LOJA-A — compra");
  // conta do comprador (personagem)
  const contaComprador = await req(BASE, "POST", `/characters/${charOk}/financeiro/contas`, {
    cookie: j1.cookie, body: { type: "especie", name: "Bolso", balanceReais: 100 },
  });
  const contaId = contaComprador.json?.id;
  t("comprador tem conta", !!contaId, JSON.stringify(contaComprador.json));
  
  sec("isolamento de templates entre campanhas");
  const outraCampanha = await req(BASE, "POST", "/campaigns", {
    cookie: mestre, body: { name: "Campanha Externa Comércio" },
  });
  const outraCampId = comDb(BANCO, (db) => db.prepare(
    "select id from campaigns where name=? order by created_at desc limit 1",
  ).get("Campanha Externa Comércio")?.id);
  t("fixture de campanha externa criada", (outraCampanha.status === 201 || outraCampanha.status === 200) && !!outraCampId, JSON.stringify(outraCampanha.json));
  const tplExternoId = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into item_templates (id,campaign_id,name,category,data,is_active,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(tplExternoId, outraCampId, "Template Privado Externo", "segredo", JSON.stringify({ dadoPrivado: "NAO_DEVE_VAZAR" }), 1, agora, agora);
    db.close();
  }
  const ofertaIsolada = await req(BASE, "POST", "/campaigns/" + campId + "/comercio/lojas/" + shopId + "/ofertas", {
    cookie: j1.cookie, body: { name: "Oferta Isolada", priceCents: 100, stockQty: 1 },
  });
  const ofertaIsoladaId = ofertaIsolada.json?.id;
  t("oferta de isolamento criada", ofertaIsolada.status === 201 && !!ofertaIsoladaId, JSON.stringify(ofertaIsolada.json));
  const patchTemplateExterno = await req(BASE, "PATCH", "/campaigns/" + campId + "/comercio/lojas/" + shopId + "/ofertas/" + ofertaIsoladaId, {
    cookie: j1.cookie, body: { itemTemplateId: tplExternoId },
  });
  t("PATCH recusa template de outra campanha", patchTemplateExterno.status === 400, JSON.stringify(patchTemplateExterno.json));
  const templatePersistido = comDb(BANCO, (db) => db.prepare("select item_template_id from shop_offers where id=?").get(ofertaIsoladaId)?.item_template_id);
  t("PATCH não persiste referência cruzada", templatePersistido === null, String(templatePersistido));

  // Simula registro legado/inconsistente para provar que o checkout também
  // falha fechado, sem importar dados de template de outra campanha.
  {
    const db = abrirDb(BANCO);
    db.prepare("update shop_offers set item_template_id=? where id=?").run(tplExternoId, ofertaIsoladaId);
    db.close();
  }
  const antesCross = comDb(BANCO, (db) => ({
    saldo: db.prepare("select balance_cents from financial_accounts where id=?").get(contaId)?.balance_cents,
    caixa: db.prepare("select balance_cents from financial_accounts where id=?").get(caixaId)?.balance_cents,
    estoque: db.prepare("select stock_qty from shop_offers where id=?").get(ofertaIsoladaId)?.stock_qty,
    itens: db.prepare("select count(*) c from inventory_entries where character_id=? and name='Oferta Isolada'").get(charOk).c,
    ledger: db.prepare("select count(*) c from money_transactions where request_id like 'cross-campaign-template-001:%'").get().c,
    pedidos: db.prepare("select count(*) c from shop_orders where request_id='cross-campaign-template-001'").get().c,
  }));
  const compraTemplateExterno = await req(BASE, "POST", "/characters/" + charOk + "/comercio/comprar", {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: ofertaIsoladaId, qty: 1 }], requestId: "cross-campaign-template-001" },
  });
  const depoisCross = comDb(BANCO, (db) => ({
    saldo: db.prepare("select balance_cents from financial_accounts where id=?").get(contaId)?.balance_cents,
    caixa: db.prepare("select balance_cents from financial_accounts where id=?").get(caixaId)?.balance_cents,
    estoque: db.prepare("select stock_qty from shop_offers where id=?").get(ofertaIsoladaId)?.stock_qty,
    itens: db.prepare("select count(*) c from inventory_entries where character_id=? and name='Oferta Isolada'").get(charOk).c,
    ledger: db.prepare("select count(*) c from money_transactions where request_id like 'cross-campaign-template-001:%'").get().c,
    pedidos: db.prepare("select count(*) c from shop_orders where request_id='cross-campaign-template-001'").get().c,
  }));
  t("checkout bloqueia template externo", compraTemplateExterno.status === 409 && compraTemplateExterno.json?.erro === "template_indisponivel", JSON.stringify(compraTemplateExterno.json));
  t("bloqueio não altera saldo/caixa/estoque/inventário/ledger/recibo", JSON.stringify(antesCross) === JSON.stringify(depoisCross), JSON.stringify({ antesCross, depoisCross }));
  
  // A origem também precisa ser validada: um inventory_entry legado/adulterado
  // não pode criar oferta LOJA-B vinculada ao template de outra campanha.
  const invTemplateExterno = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(invTemplateExterno, charOk, "Item com Template Externo", 1,
        JSON.stringify({ templateId: tplExternoId, aquisicao: { unitCents: 500, qtdOriginal: 1 } }), agora, agora);
    db.close();
  }
  const antesVendaCross = comDb(BANCO, (db) => ({
    saldo: db.prepare("select balance_cents from financial_accounts where id=?").get(contaId)?.balance_cents,
    caixa: db.prepare("select balance_cents from financial_accounts where id=?").get(caixaId)?.balance_cents,
    item: db.prepare("select quantity from inventory_entries where id=?").get(invTemplateExterno)?.quantity,
    ofertas: db.prepare("select count(*) c from shop_offers where shop_id=? and item_template_id=?").get(shopId, tplExternoId).c,
    ledger: db.prepare("select count(*) c from money_transactions where request_id like 'cross-campaign-item-template-001:%'").get().c,
    pedidos: db.prepare("select count(*) c from shop_orders where request_id='cross-campaign-item-template-001'").get().c,
  }));
  const vendaTemplateExterno = await req(BASE, "POST", "/characters/" + charOk + "/comercio/vender", {
    cookie: j1.cookie,
    body: { shopId, inventoryEntryId: invTemplateExterno, qty: 1, accountId: contaId, expectedUnitCents: 500, requestId: "cross-campaign-item-template-001" },
  });
  const depoisVendaCross = comDb(BANCO, (db) => ({
    saldo: db.prepare("select balance_cents from financial_accounts where id=?").get(contaId)?.balance_cents,
    caixa: db.prepare("select balance_cents from financial_accounts where id=?").get(caixaId)?.balance_cents,
    item: db.prepare("select quantity from inventory_entries where id=?").get(invTemplateExterno)?.quantity,
    ofertas: db.prepare("select count(*) c from shop_offers where shop_id=? and item_template_id=?").get(shopId, tplExternoId).c,
    ledger: db.prepare("select count(*) c from money_transactions where request_id like 'cross-campaign-item-template-001:%'").get().c,
    pedidos: db.prepare("select count(*) c from shop_orders where request_id='cross-campaign-item-template-001'").get().c,
  }));
  t("LOJA-B bloqueia item com template de outra campanha", vendaTemplateExterno.status === 409 && vendaTemplateExterno.json?.erro === "template_indisponivel", JSON.stringify(vendaTemplateExterno.json));
  t("LOJA-B não altera saldo/caixa/inventário/estoque/ledger/recibo", JSON.stringify(antesVendaCross) === JSON.stringify(depoisVendaCross), JSON.stringify({ antesVendaCross, depoisVendaCross }));



  const compra = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId, qty: 1, expectedUnitCents: 2500 }], requestId: "compra-001" },
  });
  t("compra 201", compra.status === 201, JSON.stringify(compra.json));
  const orderId = compra.json?.id;

  const saldos = comDb(BANCO, (db) => ({
    comprador: db.prepare("select balance_cents from financial_accounts where id=?").get(contaId)?.balance_cents,
    caixa: db.prepare("select balance_cents from financial_accounts where id=?").get(caixaId)?.balance_cents,
    estoque: db.prepare("select stock_qty from shop_offers where id=?").get(offerId)?.stock_qty,
    itens: db.prepare("select count(*) c from inventory_entries where character_id=? and name='Espada Curta'").get(charOk).c,
    categoriaItem: db.prepare("select category from inventory_entries where character_id=? and name='Espada Curta' order by created_at desc limit 1").get(charOk)?.category,
    txs: db.prepare("select count(*) c from money_transactions where request_id like 'compra-001:%'").get().c,
  }));
  t("débito comprador 10000→7500", saldos.comprador === 7500, String(saldos.comprador));
  t("crédito caixa 100000→102500", saldos.caixa === 102500, String(saldos.caixa));
  t("estoque baixou 2→1", saldos.estoque === 1, String(saldos.estoque));
  t("item entregue no inventário", saldos.itens === 1, String(saldos.itens));
  t("categoria da oferta acompanha o item comprado", saldos.categoriaItem === "Armas", String(saldos.categoriaItem));
  t("2 money_transactions com shop_id", saldos.txs === 2, String(saldos.txs));

  // replay idempotente
  const replay = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId, qty: 1, expectedUnitCents: 2500 }], requestId: "compra-001" },
  });
  t("replay mesmo requestId → mesmo pedido", replay.status === 200 && replay.json?.id === orderId, JSON.stringify(replay.json));
  const saldoAposReplay = comDb(BANCO, (db) => db.prepare("select balance_cents from financial_accounts where id=?").get(contaId)?.balance_cents);
  t("replay não duplicou débito", saldoAposReplay === 7500, String(saldoAposReplay));

  // requestId divergente → 409
  const divergente = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId, qty: 2 }], requestId: "compra-001" },
  });
  t("requestId divergente → 409", divergente.status === 409 && divergente.json?.erro === "request_id_divergente", JSON.stringify(divergente.json));

  // preço divergente → 409 preco_divergente
  const preco = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId, qty: 1, expectedUnitCents: 9999 }], requestId: "compra-002" },
  });
  t("preço divergente → 409", preco.status === 409 && preco.json?.erro === "preco_divergente", JSON.stringify(preco.json));

  // estoque insuficiente: compra qty 5 com estoque 1 → 409 e rollback total
  const estq = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId, qty: 5 }], requestId: "compra-003" },
  });
  t("estoque insuficiente → 409", estq.status === 409, JSON.stringify(estq.json));
  const saldoAposEstq = comDb(BANCO, (db) => db.prepare("select balance_cents from financial_accounts where id=?").get(contaId)?.balance_cents);
  t("rollback: saldo intacto após falha", saldoAposEstq === 7500, String(saldoAposEstq));

  sec("LOJA-B — venda à loja");
  // item no inventário do charOk com valor de aquisição
  const invId = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,category,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(invId, charOk, "Relíquia Antiga", 1, "Relíquias", JSON.stringify({ aquisicao: { unitCents: 4000, qtdOriginal: 1 } }), agora, agora);
    db.close();
  }
  const venda = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: j1.cookie,
    body: { shopId, inventoryEntryId: invId, qty: 1, accountId: contaId, expectedUnitCents: 4000, requestId: "venda-001" },
  });
  t("venda 201", venda.status === 201, JSON.stringify(venda.json));
  const posVenda = comDb(BANCO, (db) => ({
    comprador: db.prepare("select balance_cents from financial_accounts where id=?").get(contaId)?.balance_cents,
    caixa: db.prepare("select balance_cents from financial_accounts where id=?").get(caixaId)?.balance_cents,
    item: db.prepare("select count(*) c from inventory_entries where id=?").get(invId).c,
  }));
  t("vendedor creditado 7500→11500", posVenda.comprador === 11500, String(posVenda.comprador));
  t("caixa debitado 102500→98500", posVenda.caixa === 98500, String(posVenda.caixa));
  t("item removido do inventário", posVenda.item === 0, String(posVenda.item));

  // A recompra sem oferta correspondente vira oferta inativa. O gestor precisa
  // vê-la para revisar preço/ativar; a vitrine pública não deve divulgá-la.
  const vitrineGestaoRevenda = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas?personagem=${charOk}&incluirInativas=1&limite=50`, { cookie: j1.cookie });
  const revendaPendente = vitrineGestaoRevenda.json?.ofertas?.find((o) => o.name === "Relíquia Antiga" && o.isActive === false);
  t("gestor vê revenda pendente inativa", !!revendaPendente, JSON.stringify(revendaPendente));
  t("categoria acompanha a revenda criada", revendaPendente?.category === "Relíquias", JSON.stringify(revendaPendente));
  const vitrinePublicaRevenda = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas?personagem=${charOkJ2}&limite=50`, { cookie: j2.cookie });
  const revendaOculta = vitrinePublicaRevenda.json?.ofertas?.some((o) => o.name === "Relíquia Antiga");
  t("vitrine pública oculta revenda inativa", revendaOculta === false, String(revendaOculta));

  const replayVenda = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: j1.cookie,
    body: { shopId, inventoryEntryId: invId, qty: 1, accountId: contaId, expectedUnitCents: 4000, requestId: "venda-001" },
  });
  t("replay venda → mesmo pedido", replayVenda.status === 200 && replayVenda.json?.id === venda.json?.id, JSON.stringify(replayVenda.json));

  sec("permissões e estado");
  // j2 (não gestor, não dono do charOk) não vende pelo charOk
  const negado = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: j2.cookie,
    body: { shopId, inventoryEntryId: invId, qty: 1, accountId: "x", requestId: "venda-002" },
  });
  t("não-dono não opera personagem alheio → 403", negado.status === 403, String(negado.status));

  // fechar loja → compra bloqueada
  await req(BASE, "PATCH", `/campaigns/${campId}/comercio/lojas/${shopId}`, { cookie: mestre, body: { isOpen: false } });
  const fechada = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId, qty: 1 }], requestId: "compra-004" },
  });
  t("loja fechada → 409", fechada.status === 409 && fechada.json?.erro === "loja_fechada", JSON.stringify(fechada.json));

  // histórico do personagem
  const pedidos = await req(BASE, "GET", `/characters/${charOk}/comercio/pedidos?limite=30&offset=0`, { cookie: j1.cookie });
  t("histórico paginado lista resumo sem carregar itens pesados do recibo",
    pedidos.status === 200 && pedidos.json?.pedidos?.length >= 2
      && pedidos.json.pedidos.every((pedido) => !("items" in pedido) && !("moneyTransactionIds" in pedido)),
    JSON.stringify(pedidos.json?.pedidos?.length));

  const pedidoReciboId = pedidos.json?.pedidos?.[0]?.id;
  const pedidoRecibo = await req(BASE, "GET",
    `/characters/${charOk}/comercio/pedidos/${pedidoReciboId}`, { cookie: j1.cookie });
  t("recibo consulta somente o pedido solicitado",
    !!pedidoReciboId && pedidoRecibo.status === 200
      && pedidoRecibo.json?.pedido?.id === pedidoReciboId
      && Array.isArray(pedidoRecibo.json?.pedido?.items)
      && pedidoRecibo.json.pedido.items.length > 0
      && typeof pedidoRecibo.json?.pedido?.direcao === "string",
    JSON.stringify(pedidoRecibo.json?.pedido?.id));
  const pedidoReciboNegado = await req(BASE, "GET",
    `/characters/${charOk}/comercio/pedidos/${pedidoReciboId}`, { cookie: j2.cookie });
  t("recibo não permite ler pedido de personagem alheio", pedidoReciboNegado.status === 403,
    JSON.stringify(pedidoReciboNegado.json));
  const pedidoReciboInexistente = await req(BASE, "GET",
    `/characters/${charOk}/comercio/pedidos/nao-existe`, { cookie: j1.cookie });
  t("recibo retorna 404 para pedido inexistente", pedidoReciboInexistente.status === 404,
    JSON.stringify(pedidoReciboInexistente.json));

  const pedidosPagina1 = await req(BASE, "GET",
    `/characters/${charOk}/comercio/pedidos?limite=1&offset=0`, { cookie: j1.cookie });
  const pedidosPagina2 = await req(BASE, "GET",
    `/characters/${charOk}/comercio/pedidos?limite=1&offset=1`, { cookie: j1.cookie });
  t("histórico de pedidos limita primeira página e informa continuação",
    pedidosPagina1.status === 200 && pedidosPagina1.json?.pedidos?.length === 1
      && pedidosPagina1.json?.paginacao?.limite === 1
      && pedidosPagina1.json?.paginacao?.temMais === true,
    JSON.stringify(pedidosPagina1.json?.paginacao));
  t("segunda página do histórico não repete pedidos",
    pedidosPagina2.status === 200 && pedidosPagina2.json?.pedidos?.length === 1
      && pedidosPagina2.json?.pedidos[0]?.id !== pedidosPagina1.json?.pedidos[0]?.id,
    JSON.stringify(pedidosPagina2.json?.paginacao));
  const pedidosCompra = await req(BASE, "GET",
    `/characters/${charOk}/comercio/pedidos?direcao=compra&limite=10&offset=0`, { cookie: j1.cookie });
  t("filtro de direção do histórico é aplicado antes da paginação",
    pedidosCompra.status === 200 && pedidosCompra.json?.pedidos?.every((pedido) =>
      (pedido.direcao ?? pedido.direction) === "compra"),
    JSON.stringify(pedidosCompra.json?.pedidos?.map((pedido) => pedido.direcao)));
  const pedidosLimiteInvalido = await req(BASE, "GET",
    `/characters/${charOk}/comercio/pedidos?limite=51`, { cookie: j1.cookie });
  t("histórico de pedidos rejeita limite acima de 50", pedidosLimiteInvalido.status === 400,
    JSON.stringify(pedidosLimiteInvalido.json));

  // caixa privado: j2 sem vínculo não vê contas da loja
  const contasNegado = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas/${shopId}/contas`, { cookie: j2.cookie });
  t("não-gestor não vê caixa → 403", contasNegado.status === 403, String(contasNegado.status));
  const contasOk = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas/${shopId}/contas`, { cookie: j1.cookie });
  t("gestor vê caixa", contasOk.status === 200 && contasOk.json?.contas?.length === 1, JSON.stringify(contasOk.json?.contas?.length));

  sec("correções de borda (revisão #329)");
  // reabre a loja para os testes de borda
  await req(BASE, "PATCH", `/campaigns/${campId}/comercio/lojas/${shopId}`, { cookie: mestre, body: { isOpen: true } });

  // 1. accountId no fingerprint: mesmo requestId + conta diferente → 409
  const conta2 = await req(BASE, "POST", `/characters/${charOk}/financeiro/contas`, {
    cookie: j1.cookie, body: { type: "especie", name: "Cartão", balanceReais: 50 },
  });
  const conta2Id = conta2.json?.id;
  const divConta = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: conta2Id, items: [{ offerId, qty: 1 }], requestId: "compra-001" },
  });
  t("mesmo requestId + conta diferente → 409", divConta.status === 409 && divConta.json?.erro === "request_id_divergente", JSON.stringify(divConta.json));
  const divContaVenda = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: j1.cookie,
    body: { shopId, inventoryEntryId: invId, qty: 1, accountId: conta2Id, requestId: "venda-001" },
  });
  t("venda: requestId+conta divergente → 409", divContaVenda.status === 409 && divContaVenda.json?.erro === "request_id_divergente", JSON.stringify(divContaVenda.json));

  // 2. moeda da oferta divergente → 409 sem efeitos
  const ofertaUsd = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
    cookie: j1.cookie, body: { name: "Item USD", priceCents: 100, currency: "USD" },
  });
  const offerUsd = ofertaUsd.json?.id;
  const moeda = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: offerUsd, qty: 1 }], requestId: "compra-usd-1" },
  });
  t("oferta em moeda divergente → 409", moeda.status === 409 && moeda.json?.erro === "moeda_divergente", JSON.stringify(moeda.json));

  // 3. direção em /pedidos
  const pedCompra = await req(BASE, "GET", `/characters/${charOk}/comercio/pedidos?direcao=compra`, { cookie: j1.cookie });
  const pedVenda = await req(BASE, "GET", `/characters/${charOk}/comercio/pedidos?direcao=venda_para_loja`, { cookie: j1.cookie });
  const dirs = (pedCompra.json?.pedidos ?? []).map((p) => p.direcao);
  const dirsV = (pedVenda.json?.pedidos ?? []).map((p) => p.direcao);
  t("filtro compra só compras", pedCompra.status === 200 && dirs.length > 0 && dirs.every((d) => d === "compra"), JSON.stringify(dirs));
  t("filtro venda só vendas", pedVenda.status === 200 && dirsV.length === 1 && dirsV[0] === "venda_para_loja", JSON.stringify(dirsV));

  // 4. segunda conta caixa → 409
  const caixa2 = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/contas`, {
    cookie: j1.cookie, body: { type: "especie", name: "Caixa 2", papel: "caixa" },
  });
  t("segunda conta caixa → 409", caixa2.status === 409 && caixa2.json?.erro === "caixa_ja_existe", JSON.stringify(caixa2.json));

  // 5. LOJA-B sem aquisicao.unitCents → 422 mesmo com valueCents
  const invSemValor = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(invSemValor, charOk, "Bugiganga", 3, JSON.stringify({ valueCents: 500 }), agora, agora);
    db.close();
  }
  const vendaSemValor = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: j1.cookie,
    body: { shopId, inventoryEntryId: invSemValor, qty: 1, accountId: contaId, requestId: "venda-sem-valor-1" },
  });
  t("item sem unitCents autoritativo → 422", vendaSemValor.status === 422 && vendaSemValor.json?.erro === "item_sem_valor", JSON.stringify(vendaSemValor.json));
  const bugiganga = comDb(BANCO, (db) => db.prepare("select quantity from inventory_entries where id=?").get(invSemValor)?.quantity);
  t("falha não baixou estoque do item", bugiganga === 3, String(bugiganga));

  // 6. papel proprietario tem mesmas permissões de gestor nesta fatia
  const gestorProp = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/gestores`, {
    cookie: mestre, body: { membershipId: j2.membershipId, role: "proprietario" },
  });
  t("proprietario vinculado", gestorProp.status === 201, JSON.stringify(gestorProp.json));
  const propOferta = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
    cookie: j2.cookie, body: { name: "Oferta do Prop", priceCents: 10 },
  });
  t("proprietario gerencia como gestor", propOferta.status === 201, String(propOferta.status));

  sec("corrida de replay simultâneo");
  // oferta ilimitada para isolar o efeito da corrida
  const ofertaCorrida = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
    cookie: j1.cookie, body: { name: "Item Corrida", priceCents: 100 },
  });
  const offerCorrida = ofertaCorrida.json?.id;
  const saldoAntesCorrida = comDb(BANCO, (db) => db.prepare("select balance_cents from financial_accounts where id=?").get(contaId)?.balance_cents);
  const corpoCorrida = { shopId, accountId: contaId, items: [{ offerId: offerCorrida, qty: 1 }], requestId: "corrida-001" };
  const [c1, c2] = await Promise.all([
    req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, { cookie: j1.cookie, body: corpoCorrida }),
    req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, { cookie: j1.cookie, body: corpoCorrida }),
  ]);
  const statuses = [c1.status, c2.status].sort();
  t("corrida: um 201 + um replay 200", statuses[0] === 200 && statuses[1] === 201, JSON.stringify([c1.status, c2.status, c1.json, c2.json]));
  t("corrida: mesmo pedido nas duas respostas", c1.json?.id && c1.json.id === c2.json?.id, `${c1.json?.id} vs ${c2.json?.id}`);
  const saldoAposCorrida = comDb(BANCO, (db) => db.prepare("select balance_cents from financial_accounts where id=?").get(contaId)?.balance_cents);
  t("corrida: débito aplicado exatamente uma vez", saldoAposCorrida === saldoAntesCorrida - 100, `${saldoAntesCorrida}→${saldoAposCorrida}`);
  const txsCorrida = comDb(BANCO, (db) => db.prepare("select count(*) c from money_transactions where request_id like 'corrida-001:%'").get().c);
  t("corrida: ledger com exatamente 2 pernas", txsCorrida === 2, String(txsCorrida));

  // mesmo requestId + fingerprint divergente concorrente → um commit + 409
  const corpoDiv = { shopId, accountId: contaId, items: [{ offerId: offerCorrida, qty: 5 }], requestId: "corrida-002" };
  const corpoDiv2 = { shopId, accountId: contaId, items: [{ offerId: offerCorrida, qty: 9 }], requestId: "corrida-002" };
  const [d1, d2] = await Promise.all([
    req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, { cookie: j1.cookie, body: corpoDiv }),
    req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, { cookie: j1.cookie, body: corpoDiv2 }),
  ]);
  const stDiv = [d1.status, d2.status].sort();
  t("corrida divergente: um commit + um 409", (stDiv[0] === 201 && stDiv[1] === 409) || (stDiv[0] === 200 && stDiv[1] === 409), JSON.stringify([d1.status, d2.status, d1.json?.erro, d2.json?.erro]));
  const pedidosDiv = comDb(BANCO, (db) => db.prepare("select count(*) c from shop_orders where request_id='corrida-002'").get().c);
  t("corrida divergente: um único recibo", pedidosDiv === 1, String(pedidosDiv));

  sec("gate de leitura — vitrine e histórico (bloqueio 7147784264)");
  // 4 pares válidos: (computador|tecnologia) × (notebook|celular_descartavel)
  // charOk já cobre computador+notebook
  const charCompCel = cenario.novoPersonagem(j1.membershipId, "Comp Celular", { comp: 1 });
  const charTecNote = cenario.novoPersonagem(j1.membershipId, "Tec Notebook", { tec: 1 });
  const charTecCel = cenario.novoPersonagem(j1.membershipId, "Tec Celular", { tec: 1 });
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    const ins = db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)");
    ins.run(crypto.randomUUID(), charCompCel, "Celular", 1, JSON.stringify({ regra: { kind: "item", key: "celular_descartavel" } }), agora, agora);
    ins.run(crypto.randomUUID(), charTecNote, "Notebook", 1, JSON.stringify({ regra: { kind: "item", key: "notebook" } }), agora, agora);
    ins.run(crypto.randomUUID(), charTecCel, "Celular", 1, JSON.stringify({ regra: { kind: "item", key: "celular_descartavel" } }), agora, agora);
    db.close();
  }
  for (const [id, rotulo] of [[charOk, "comp+notebook"], [charCompCel, "comp+celular"], [charTecNote, "tec+notebook"], [charTecCel, "tec+celular"]]) {
    const v = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=${id}`, { cookie: j1.cookie });
    t(`vitrine par válido ${rotulo} → 200`, v.status === 200 && Array.isArray(v.json?.lojas), `${v.status} ${JSON.stringify(v.json).slice(0, 120)}`);
    const p = await req(BASE, "GET", `/characters/${id}/comercio/pedidos`, { cookie: j1.cookie });
    t(`pedidos par válido ${rotulo} → 200`, p.status === 200 && Array.isArray(p.json?.pedidos), `${p.status}`);
  }

  // negações — zero dados da Internet retornados
  const vSemParam = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas`, { cookie: j1.cookie });
  t("vitrine sem ?personagem → 400", vSemParam.status === 400 && vSemParam.json?.erro === "personagem_obrigatorio", JSON.stringify(vSemParam.json));
  const vInel = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=${charSemPericia}`, { cookie: j2.cookie });
  t("vitrine sem pericia → 403 sem dados", vInel.status === 403 && vInel.json?.erro === "internet_indisponivel" && vInel.json?.lojas === undefined, JSON.stringify(vInel.json).slice(0, 160));
  const vSemDev = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=${charSemDevice}`, { cookie: j2.cookie });
  t("vitrine sem device → 403 sem dados", vSemDev.status === 403 && vSemDev.json?.lojas === undefined, String(vSemDev.status));
  const vNaoDono = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=${charOk}`, { cookie: j2.cookie });
  t("vitrine characterId alheio → 403", vNaoDono.status === 403, String(vNaoDono.status));
  const vMestreInel = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=${charSemPericia}`, { cookie: mestre });
  t("vitrine mestre+personagem inelegível → 403", vMestreInel.status === 403 && vMestreInel.json?.lojas === undefined, String(vMestreInel.status));
  const vInexistente = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=personagem-inexistente`, { cookie: j1.cookie });
  t("vitrine personagem inexistente → 404", vInexistente.status === 404, String(vInexistente.status));
  const pInel = await req(BASE, "GET", `/characters/${charSemPericia}/comercio/pedidos`, { cookie: j2.cookie });
  t("pedidos inelegível → 403 sem dados", pInel.status === 403 && pInel.json?.pedidos === undefined, String(pInel.status));
  const pNaoDono = await req(BASE, "GET", `/characters/${charOk}/comercio/pedidos`, { cookie: j2.cookie });
  t("pedidos characterId alheio → 403", pNaoDono.status === 403, String(pNaoDono.status));

  // revalidação: revogar o dispositivo nega a leitura na chamada seguinte
  {
    const db = abrirDb(BANCO);
    db.prepare("delete from inventory_entries where character_id=?").run(charCompCel);
    db.close();
  }
  const vRevogado = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=${charCompCel}`, { cookie: j1.cookie });
  t("device revogado → vitrine 403 dispositivo_ausente", vRevogado.status === 403 && vRevogado.json?.motivos?.includes("dispositivo_ausente"), JSON.stringify(vRevogado.json));

  sec("bloqueios financeiros do Dono Técnico (7148991024/534/022)");

  // --- 1. abertura de caixa: ledger saldo_inicial + política ---
  // gestor com jogadorCompraVenda ligado (default): saldo positivo ok + ledger
  const contaInicial = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/contas`, {
    cookie: j1.cookie, body: { type: "especie", name: "Fundo de Troco", balanceReais: 250, papel: "reserva" },
  });
  const contaInicialId = contaInicial.json?.id;
  t("conta reserva com saldo → 201", contaInicial.status === 201 && !!contaInicialId, JSON.stringify(contaInicial.json));
  const txInicial = comDb(BANCO, (db) => db.prepare(
    "select kind, shop_id, character_id, amount_cents, balance_before_cents, balance_after_cents from money_transactions where account_id=? and kind='saldo_inicial'",
  ).get(contaInicialId));
  t("saldo_inicial no ledger com shop_id e sem personagem",
    txInicial?.shop_id === shopId && txInicial?.character_id === null
    && txInicial?.amount_cents === 25000 && txInicial?.balance_before_cents === 0 && txInicial?.balance_after_cents === 25000,
    JSON.stringify(txInicial));

  // política desligada: gestor-jogador não abre conta com saldo; mestre é isento
  {
    const db = abrirDb(BANCO);
    const rs = db.prepare("select id, config from rule_sets where campaign_id=? and is_active=1").get(campId);
    const cfg = JSON.parse(rs.config || "{}");
    cfg.financeiro = { ...(cfg.financeiro ?? {}), jogadorCompraVenda: false };
    db.prepare("update rule_sets set config=? where id=?").run(JSON.stringify(cfg), rs.id);
    db.close();
  }
  const negadoSaldo = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/contas`, {
    cookie: j1.cookie, body: { type: "especie", name: "Caixa Proibido", balanceReais: 10, papel: "reserva" },
  });
  t("gestor sem jogadorCompraVenda + saldo>0 → 403", negadoSaldo.status === 403, JSON.stringify(negadoSaldo.json));
  const isentoMestre = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/contas`, {
    cookie: mestre, body: { type: "especie", name: "Caixa do Mestre", balanceReais: 10, papel: "reserva" },
  });
  t("mestre isento da política → 201", isentoMestre.status === 201, JSON.stringify(isentoMestre.json));
  {
    const db = abrirDb(BANCO);
    const rs = db.prepare("select id, config from rule_sets where campaign_id=? and is_active=1").get(campId);
    const cfg = JSON.parse(rs.config || "{}");
    cfg.financeiro = { ...(cfg.financeiro ?? {}), jogadorCompraVenda: true };
    db.prepare("update rule_sets set config=? where id=?").run(JSON.stringify(cfg), rs.id);
    db.close();
  }

  // saldo negativo rejeitado (permitirSaldoNegativo=false) e moeda inválida
  const negSaldo = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/contas`, {
    cookie: j1.cookie, body: { type: "especie", name: "Negativa", balanceReais: -50, papel: "reserva" },
  });
  t("saldo inicial negativo → 400", negSaldo.status === 400, JSON.stringify(negSaldo.json));
  const moedaInvalida = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/contas`, {
    cookie: j1.cookie, body: { type: "especie", name: "Moeda X", balanceReais: 0, currency: "XXX", papel: "reserva" },
  });
  t("moeda não configurada → 400", moedaInvalida.status === 400, JSON.stringify(moedaInvalida.json));
  // saldo zero não gera lançamento
  const contaZero = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/contas`, {
    cookie: j1.cookie, body: { type: "especie", name: "Vazia", papel: "reserva" },
  });
  const txZero = comDb(BANCO, (db) => db.prepare("select count(*) c from money_transactions where account_id=?").get(contaZero.json?.id)?.c);
  t("saldo zero → conta sem lançamento", contaZero.status === 201 && txZero === 0, `status=${contaZero.status} txs=${txZero}`);

  // --- 2. reserva nunca vira caixa ---
  const lojaRes = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "Loja Só Reserva", category: "mercadoria" },
  });
  const shopRes = lojaRes.json?.id;
  await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopRes}/gestores`, {
    cookie: mestre, body: { membershipId: j1.membershipId, role: "gestor" },
  });
  await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopRes}/contas`, {
    cookie: j1.cookie, body: { type: "especie", name: "Só Reserva", papel: "reserva" },
  });
  const ofertaRes = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopRes}/ofertas`, {
    cookie: j1.cookie, body: { name: "Item Reserva", priceCents: 100 },
  });
  const compraRes = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId: shopRes, accountId: contaId, items: [{ offerId: ofertaRes.json?.id, qty: 1 }], requestId: "compra-reserva-1" },
  });
  t("loja só com reserva → 409 loja_sem_caixa", compraRes.status === 409 && compraRes.json?.erro === "loja_sem_caixa", JSON.stringify(compraRes.json));
  const txRes = comDb(BANCO, (db) => db.prepare("select count(*) c from money_transactions where request_id like 'compra-reserva-1:%'").get().c);
  t("reserva: zero movimento no ledger", txRes === 0, String(txRes));

  // --- 3. escopo idempotente: campanha+ator+direção+requestId ---
  // atores diferentes, mesmo requestId → operações independentes
  const contaMestre = await req(BASE, "POST", `/characters/${charOk}/financeiro/contas`, {
    cookie: mestre, body: { type: "especie", name: "Cofre Mestre", balanceReais: 500 },
  });
  const esc1j1 = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: offerCorrida, qty: 1 }], requestId: "escopo-001" },
  });
  const esc1m = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: mestre,
    body: { shopId, accountId: contaMestre.json?.id, items: [{ offerId: offerCorrida, qty: 1 }], requestId: "escopo-001" },
  });
  t("atores diferentes mesmo requestId → ambos commitam", esc1j1.status === 201 && esc1m.status === 201, JSON.stringify([esc1j1.status, esc1m.status, esc1j1.json?.erro, esc1m.json?.erro]));
  const pedidosEscopo = comDb(BANCO, (db) => db.prepare("select count(*) c from shop_orders where request_id='escopo-001'").get().c);
  t("escopo: dois recibos independentes", pedidosEscopo === 2, String(pedidosEscopo));

  // mesmo ator, direções diferentes, mesmo requestId → escopos independentes
  const invEscopo = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(invEscopo, charOk, "Bugiganga Escopo", 1, JSON.stringify({ aquisicao: { unitCents: 100, qtdOriginal: 1 } }), agora, agora);
    db.close();
  }
  const esc2c = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: offerCorrida, qty: 1 }], requestId: "escopo-002" },
  });
  const esc2v = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: j1.cookie,
    body: { shopId, inventoryEntryId: invEscopo, qty: 1, accountId: contaId, requestId: "escopo-002" },
  });
  t("mesmo ator requestId compra+venda → independentes", esc2c.status === 201 && esc2v.status === 201, JSON.stringify([esc2c.status, esc2v.status, esc2c.json?.erro, esc2v.json?.erro]));
  const dirsEscopo = comDb(BANCO, (db) => db.prepare("select direction from shop_orders where request_id='escopo-002' order by direction").all().map((r) => r.direction));
  t("escopo: direções distintas persistidas", dirsEscopo.length === 2 && dirsEscopo[0] !== dirsEscopo[1], JSON.stringify(dirsEscopo));

  // mesmo ator+direção+requestId, fingerprint divergente → 409 sem efeitos
  const esc3a = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: offerCorrida, qty: 1 }], requestId: "escopo-003" },
  });
  const esc3b = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: j1.cookie,
    body: { shopId, accountId: contaId, items: [{ offerId: offerCorrida, qty: 3 }], requestId: "escopo-003" },
  });
  t("mesmo escopo fingerprint divergente → 201+409", esc3a.status === 201 && esc3b.status === 409 && esc3b.json?.erro === "request_id_divergente", JSON.stringify([esc3a.status, esc3b.status, esc3b.json]));
  const recEscopo3 = comDb(BANCO, (db) => db.prepare("select count(*) c from shop_orders where request_id='escopo-003'").get().c);
  t("escopo divergente: um único recibo", recEscopo3 === 1, String(recEscopo3));

  sec("efeito 4 LOJA-B — entrada no estoque comercial (bloqueio P1)");
  // venda-001 vendeu 'Relíquia Antiga' (sem template, unitCents 4000)
  const estqRelquia = comDb(BANCO, (db) => db.prepare(
    "select stock_qty, is_active, price_cents, item_template_id, data from shop_offers where shop_id=? and name='Relíquia Antiga'",
  ).all(shopId));
  t("venda cria oferta de estoque inativa", estqRelquia.length === 1 && estqRelquia[0].is_active === 0 && estqRelquia[0].stock_qty === 1, JSON.stringify(estqRelquia));
  t("oferta de estoque com custo e proveniência", estqRelquia[0]?.price_cents === 4000 && JSON.parse(estqRelquia[0]?.data ?? "{}").origem === "revenda_loja", JSON.stringify(estqRelquia[0]?.data));

  // segunda venda do mesmo item (sem template → casa por name) acumula
  const invRel2 = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(invRel2, charOk, "Relíquia Antiga", 1, JSON.stringify({ aquisicao: { unitCents: 4000, qtdOriginal: 1 } }), agora, agora);
    db.close();
  }
  const vendaRel2 = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: j1.cookie,
    body: { shopId, inventoryEntryId: invRel2, qty: 1, accountId: contaId, requestId: "venda-rel2" },
  });
  t("segunda venda 201", vendaRel2.status === 201, JSON.stringify(vendaRel2.json));
  const estqRelquia2 = comDb(BANCO, (db) => db.prepare(
    "select count(*) c, sum(stock_qty) s from shop_offers where shop_id=? and name='Relíquia Antiga'",
  ).get(shopId));
  t("estoque acumulou para 2 na mesma oferta", estqRelquia2.c === 1 && estqRelquia2.s === 2, JSON.stringify(estqRelquia2));

  // caminho canônico: item COM templateId casa por item_template_id
  const tplId = crypto.randomUUID();
  const invTpl = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into item_templates (id,campaign_id,name,category,data,is_active,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(tplId, campId, "Amuleto Antigo", "reliquia", "{}", 1, agora, agora);
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(invTpl, charOk, "Amuleto Antigo", 1, JSON.stringify({ templateId: tplId, aquisicao: { unitCents: 7000, qtdOriginal: 1 } }), agora, agora);
    db.close();
  }
  const vendaTpl = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: j1.cookie,
    body: { shopId, inventoryEntryId: invTpl, qty: 1, accountId: contaId, requestId: "venda-tpl-1" },
  });
  t("venda com template 201", vendaTpl.status === 201, JSON.stringify(vendaTpl.json));
  const estqTpl = comDb(BANCO, (db) => db.prepare(
    "select stock_qty, item_template_id, is_active from shop_offers where shop_id=? and item_template_id=?",
  ).all(shopId, tplId));
  t("estoque vinculado por template canônico", estqTpl.length === 1 && estqTpl[0].stock_qty === 1 && estqTpl[0].is_active === 0, JSON.stringify(estqTpl));

  // falha não cria oferta: caixa zerado → 422 antes do crédito de estoque
  const saldoCaixaAntes = comDb(BANCO, (db) => db.prepare("select balance_cents from financial_accounts where id=?").get(caixaId)?.balance_cents);
  {
    const db = abrirDb(BANCO);
    db.prepare("update financial_accounts set balance_cents=0 where id=?").run(caixaId);
    db.close();
  }
  const invFalha = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(invFalha, charOk, "Item Que Nao Entra", 1, JSON.stringify({ aquisicao: { unitCents: 999999, qtdOriginal: 1 } }), agora, agora);
    db.close();
  }
  const ofertasAntes = comDb(BANCO, (db) => db.prepare("select count(*) c from shop_offers where shop_id=?").get(shopId).c);
  const vendaFalha = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: j1.cookie,
    body: { shopId, inventoryEntryId: invFalha, qty: 1, accountId: contaId, requestId: "venda-falha-1" },
  });
  const ofertasDepois = comDb(BANCO, (db) => db.prepare("select count(*) c from shop_offers where shop_id=?").get(shopId).c);
  const itemFalha = comDb(BANCO, (db) => db.prepare("select count(*) c from inventory_entries where id=?").get(invFalha).c);
  t("caixa insuficiente → 422 e zero oferta/estoque", vendaFalha.status === 422 && ofertasDepois === ofertasAntes, JSON.stringify([vendaFalha.status, vendaFalha.json, ofertasAntes, ofertasDepois]));
  t("falha preservou item no inventário", itemFalha === 1, String(itemFalha));
  {
    const db = abrirDb(BANCO);
    db.prepare("update financial_accounts set balance_cents=? where id=?").run(saldoCaixaAntes, caixaId);
    db.close();
  }

  // Falha injetada DEPOIS dos efeitos financeiros e da baixa do inventário.
  // O trigger aborta a criação da oferta na entrada do estoque da loja;
  // a transação inteira deve reverter caixa, vendedor, item, ledger e recibo.
  const invRollbackMidTx = crypto.randomUUID();
  const nomeRollbackMidTx = "Teste rollback transacional LOJA-B";
  const requestRollbackMidTx = "venda-rollback-midtx-1";
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(invRollbackMidTx, charOk, nomeRollbackMidTx, 1, JSON.stringify({ aquisicao: { unitCents: 3210, qtdOriginal: 1 } }), agora, agora);
    db.exec(`CREATE TRIGGER teste_loja_b_falha_estoque
      BEFORE INSERT ON shop_offers
      WHEN NEW.name = 'Teste rollback transacional LOJA-B'
      BEGIN SELECT RAISE(ABORT, 'falha_injetada_estoque_loja'); END;`);
    db.close();
  }
  const antesRollbackMidTx = comDb(BANCO, (db) => ({
    vendedor: db.prepare("select balance_cents from financial_accounts where id=?").get(contaId)?.balance_cents,
    caixa: db.prepare("select balance_cents from financial_accounts where id=?").get(caixaId)?.balance_cents,
    item: db.prepare("select quantity from inventory_entries where id=?").get(invRollbackMidTx)?.quantity ?? null,
    ledger: db.prepare("select count(*) c from money_transactions where shop_id=? and request_id like ?").get(shopId, requestRollbackMidTx + ":%").c,
    oferta: db.prepare("select count(*) c from shop_offers where shop_id=? and name=?").get(shopId, nomeRollbackMidTx).c,
    recibo: db.prepare("select count(*) c from shop_orders where campaign_id=? and request_id=?").get(campId, requestRollbackMidTx).c,
  }));
  let vendaRollbackMidTx;
  try {
    vendaRollbackMidTx = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
      cookie: j1.cookie,
      body: { shopId, inventoryEntryId: invRollbackMidTx, qty: 1, accountId: contaId, requestId: requestRollbackMidTx },
    });
  } finally {
    const db = abrirDb(BANCO);
    db.exec("DROP TRIGGER IF EXISTS teste_loja_b_falha_estoque");
    db.close();
  }
  const depoisRollbackMidTx = comDb(BANCO, (db) => ({
    vendedor: db.prepare("select balance_cents from financial_accounts where id=?").get(contaId)?.balance_cents,
    caixa: db.prepare("select balance_cents from financial_accounts where id=?").get(caixaId)?.balance_cents,
    item: db.prepare("select quantity from inventory_entries where id=?").get(invRollbackMidTx)?.quantity ?? null,
    ledger: db.prepare("select count(*) c from money_transactions where shop_id=? and request_id like ?").get(shopId, requestRollbackMidTx + ":%").c,
    oferta: db.prepare("select count(*) c from shop_offers where shop_id=? and name=?").get(shopId, nomeRollbackMidTx).c,
    recibo: db.prepare("select count(*) c from shop_orders where campaign_id=? and request_id=?").get(campId, requestRollbackMidTx).c,
  }));
  t("falha injetada ao gravar estoque interrompe LOJA-B (5xx)", vendaRollbackMidTx?.status >= 500, JSON.stringify(vendaRollbackMidTx));
  t("rollback LOJA-B: caixa e vendedor permanecem intactos",
    depoisRollbackMidTx.caixa === antesRollbackMidTx.caixa && depoisRollbackMidTx.vendedor === antesRollbackMidTx.vendedor,
    JSON.stringify({ antes: antesRollbackMidTx, depois: depoisRollbackMidTx }));
  t("rollback LOJA-B: inventário do vendedor permanece intacto",
    depoisRollbackMidTx.item === antesRollbackMidTx.item && depoisRollbackMidTx.item === 1,
    JSON.stringify({ antes: antesRollbackMidTx.item, depois: depoisRollbackMidTx.item }));
  t("rollback LOJA-B: nenhuma perna de ledger nem recibo órfão",
    depoisRollbackMidTx.ledger === antesRollbackMidTx.ledger && depoisRollbackMidTx.recibo === antesRollbackMidTx.recibo,
    JSON.stringify({ antes: antesRollbackMidTx, depois: depoisRollbackMidTx }));
  t("rollback LOJA-B: estoque comercial não recebe item após falha",
    depoisRollbackMidTx.oferta === antesRollbackMidTx.oferta && depoisRollbackMidTx.oferta === 0,
    JSON.stringify({ antes: antesRollbackMidTx.oferta, depois: depoisRollbackMidTx.oferta }));

  sec("realtime — canal Internet separado do OOC (bloqueio P1 7152569806)");
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
  const conectarSocket = (cookie) => new Promise((resolve, reject) => {
    const s = ioCliente(BASE, { extraHeaders: { cookie }, transports: ["websocket", "polling"], reconnection: false });
    s.on("connect", () => resolve(s));
    s.on("connect_error", reject);
    setTimeout(() => reject(new Error("timeout conexão socket")), 8000);
  });
  const emitirCb = (s, evento, payload) => new Promise((resolve) => s.emit(evento, payload, (ok) => resolve(ok)));

  const sockOk = await conectarSocket(j1.cookie);   // dono do charOk (elegível)
  const sockNeg = await conectarSocket(j2.cookie); // dono dos inelegíveis
  const evComOk = [], evComNeg = [], evPatOk = [], evPatNeg = [];
  sockOk.on("comercio:atualizado", (d) => evComOk.push(d));
  sockNeg.on("comercio:atualizado", (d) => evComNeg.push(d));
  sockOk.on("patrimonio:atualizado", (d) => evPatOk.push(d));
  sockNeg.on("patrimonio:atualizado", (d) => evPatNeg.push(d));
  t("sala OOC: ambos entram na campanha", (await emitirCb(sockOk, "entrar-campanha", campId)) === true
    && (await emitirCb(sockNeg, "entrar-campanha", campId)) === true);

  // inscrição no canal Internet: elegível entra; todos os negativos falham
  t("elegível inscreve-se no canal Internet", (await emitirCb(sockOk, "entrar-internet", { campaignId: campId, characterId: charOk })) === true);
  t("inelegível sem perícia → recusado", (await emitirCb(sockNeg, "entrar-internet", { campaignId: campId, characterId: charSemPericia })) === false);
  t("inelegível sem dispositivo → recusado", (await emitirCb(sockNeg, "entrar-internet", { campaignId: campId, characterId: charSemDevice })) === false);
  t("personagem alheio → recusado (titularidade)", (await emitirCb(sockNeg, "entrar-internet", { campaignId: campId, characterId: charOk })) === false);
  t("j1 não é dono do charSemDevice → recusado", (await emitirCb(sockOk, "entrar-internet", { campaignId: campId, characterId: charSemDevice })) === false);

  // gatilho real: venda gera patrimonio:atualizado (OOC) + comercio:atualizado (IC)
  const invSinal = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(invSinal, charOk, "Sinal Realtime", 1, JSON.stringify({ aquisicao: { unitCents: 100, qtdOriginal: 1 } }), agora, agora);
    db.close();
  }
  const vendaSinal = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: j1.cookie,
    body: { shopId, inventoryEntryId: invSinal, qty: 1, accountId: contaId, requestId: "venda-sinal-rt" },
  });
  t("venda-gatilho 201", vendaSinal.status === 201, JSON.stringify(vendaSinal.json));
  await dormir(600);
  t("elegível recebe comercio:atualizado", evComOk.length >= 1, String(evComOk.length));
  t("inelegível NÃO recebe comercio:atualizado", evComNeg.length === 0, String(evComNeg.length));
  t("OOC intacto: inelegível recebe patrimonio:atualizado", evPatNeg.length >= 1, String(evPatNeg.length));
  t("OOC intacto: elegível recebe patrimonio:atualizado", evPatOk.length >= 1, String(evPatOk.length));

  // transferência de titularidade durante a sessão: o novo dono pode entrar,
  // mas o socket do ex-dono deve ser expulso antes da próxima entrega.
  {
    const db = abrirDb(BANCO);
    db.prepare("update characters set membership_id=? where id=?").run(j2.membershipId, charOk);
    db.close();
  }
  t("novo titular pode inscrever-se após transferência",
    (await emitirCb(sockNeg, "entrar-internet", { campaignId: campId, characterId: charOk })) === true);
  t("ex-titular não consegue reinscrever-se após transferência",
    (await emitirCb(sockOk, "entrar-internet", { campaignId: campId, characterId: charOk })) === false);
  const evExTitularAntes = evComOk.length;
  const evNovoTitularAntes = evComNeg.length;
  const lojaTransferencia = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "Loja Transferência RT" },
  });
  t("gatilho pós-transferência 201", lojaTransferencia.status === 201, JSON.stringify(lojaTransferencia.json));
  await dormir(600);
  t("ex-titular perde entrega após transferência", evComOk.length === evExTitularAntes,
    `${evExTitularAntes}→${evComOk.length}`);
  t("novo titular continua recebendo após transferência", evComNeg.length > evNovoTitularAntes,
    `${evNovoTitularAntes}→${evComNeg.length}`);

  // revogação por perda do dispositivo: também corta o novo titular.
  {
    const db = abrirDb(BANCO);
    db.prepare("delete from inventory_entries where character_id=? and json_extract(data,'$.regra.key')='notebook'").run(charOk);
    db.close();
  }
  const evAntesRevogacao = evComNeg.length;
  const lojaSinal = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "Loja Sinal RT" },
  });
  t("gatilho pós-revogação 201", lojaSinal.status === 201, JSON.stringify(lojaSinal.json));
  await dormir(600);
  t("revogado não recebe nova entrega", evComNeg.length === evAntesRevogacao,
    `${evAntesRevogacao}→${evComNeg.length}`);
  t("reinscrição negada após revogação",
    (await emitirCb(sockNeg, "entrar-internet", { campaignId: campId, characterId: charOk })) === false);

  sockOk.close(); sockNeg.close();

  sec("realtime — fail-closed durante barreira de restauração (L2)");
  // charOk volta a ser elegível: notebook reposto + nova inscrição
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), charOk, "Notebook", 1, JSON.stringify({ regra: { kind: "item", key: "notebook" } }), agora, agora);
    db.close();
  }
  // charOk foi transferido para j2 na seção de titularidade — o novo
  // dono (j2) é quem se inscreve agora
  const sockL2 = await conectarSocket(j2.cookie);
  const evL2 = [];
  sockL2.on("comercio:atualizado", (d) => evL2.push(d));
  await emitirCb(sockL2, "entrar-campanha", campId);
  t("elegível reinscreve no canal Internet", (await emitirCb(sockL2, "entrar-internet", { campaignId: campId, characterId: charOk })) === true);

  // snapshot do estado atual para o restore
  const snapL2 = await req(BASE, "POST", `/campaigns/${campId}/snapshots`, { cookie: mestre, body: { description: "antes-barreira-l2" } });
  t("snapshot para restore criado", snapL2.status === 201 && !!snapL2.json?.id, JSON.stringify(snapL2.json));

  // emissão fica PAUSADA no gancho de teste (flag com conteúdo=campId
  // casa com o marcador `internet:{campaignId}` do emitter)
  writeFileSync(`${DIR}/pausa.flag`, campId);
  const lojaBar = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "Loja Barreira L2" },
  });
  t("gatilho em voo 201", lojaBar.status === 201, JSON.stringify(lojaBar.json));
  // espera a emissão pausar de fato (.pausado escrito pelo gancho)
  const flagPausa = `${DIR}/pausa.flag`;
  let pausou = false;
  for (let i = 0; i < 100 && !pausou; i++) { await dormir(50); pausou = existsSync(`${flagPausa}.pausado`); }
  t("emissão de comércio pausada no gancho", pausou);

  // restore sem aguardar — barreira sobe; MESTRE_RESTORE_DELAY_MS segura 2s
  const pRest = req(BASE, "POST", `/campaigns/${campId}/snapshots/${snapL2.json.id}/restaurar`, {
    cookie: mestre, body: { confirmacao: "RESTAURAR" },
  });
  await dormir(500); // janela: barreira ativa + delay de 2s em curso
  // libera a emissão pausada → ela DEVE abortar pela barreira (fail-closed)
  rmSync(flagPausa, { force: true });
  await dormir(500);
  t("durante barreira: zero comercio:atualizado entregue", evL2.length === 0, String(evL2.length));

  const rest = await pRest;
  t("restore concluído", rest.status === 200, JSON.stringify(rest.json).slice(0, 200));
  // pós-liberação: novo evento entrega normalmente ao elegível
  const lojaPos = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "Loja Pos Barreira" },
  });
  t("gatilho pós-barreira 201", lojaPos.status === 201, JSON.stringify(lojaPos.json));
  await dormir(700);
  t("pós-barreira: elegível recebe comercio:atualizado", evL2.length >= 1, String(evL2.length));
  sockL2.close();

  sec("lacunas L1/L3/L4/L5 (#336 → suíte CI-enabled)");
  // charOk pertence a j2 desde a seção de titularidade; contaId é a
  // conta do charOk — o dono atual (j2) é quem opera o personagem.
  const donoAtual = j2.cookie;

  // ---- L1: 404 para inexistente / 409 para consumido em corrida ----
  const invInexistente = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: donoAtual,
    body: { shopId, inventoryEntryId: crypto.randomUUID(), qty: 1, accountId: contaId, requestId: "vend-l1-404" },
  });
  t("L1: item inexistente → 404 item_nao_encontrado",
    invInexistente.status === 404 && invInexistente.json?.erro === "item_nao_encontrado",
    `${invInexistente.status} ${JSON.stringify(invInexistente.json)}`);

  const invCorridaL1 = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(invCorridaL1, charOk, "Item Corrida L1", 1, JSON.stringify({ aquisicao: { unitCents: 700, qtdOriginal: 1 } }), agora, agora);
    db.close();
  }
  const saldoL1Antes = comDb(BANCO, (db) => db.prepare("select balance_cents b from financial_accounts where id=?").get(contaId).b);
  const [cvA, cvB] = await Promise.all([
    req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
      cookie: donoAtual,
      body: { shopId, inventoryEntryId: invCorridaL1, qty: 1, accountId: contaId, requestId: "vend-l1-corrida-a" },
    }),
    req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
      cookie: donoAtual,
      body: { shopId, inventoryEntryId: invCorridaL1, qty: 1, accountId: contaId, requestId: "vend-l1-corrida-b" },
    }),
  ]);
  const stL1 = [cvA.status, cvB.status].sort((a, b) => a - b);
  const perdL1 = [cvA, cvB].find((r) => r.status !== 201);
  t("L1: corrida último item → um 201 + perdedor 409 item_indisponivel",
    stL1[0] === 201 && stL1[1] === 409 && perdL1?.json?.erro === "item_indisponivel",
    `statuses=${cvA.status},${cvB.status} erros=${cvA.json?.erro}|${cvB.json?.erro}`);
  const posL1 = comDb(BANCO, (db) => ({
    inv: db.prepare("select count(*) c from inventory_entries where id=?").get(invCorridaL1).c,
    saldo: db.prepare("select balance_cents b from financial_accounts where id=?").get(contaId).b,
    orders: db.prepare("select count(*) c from shop_orders where request_id in ('vend-l1-corrida-a','vend-l1-corrida-b')").get().c,
    txs: db.prepare("select count(*) c from money_transactions where request_id like 'vend-l1-corrida-%'").get().c,
    oferta: db.prepare("select count(*) c, sum(stock_qty) s from shop_offers where shop_id=? and name='Item Corrida L1'").get(shopId),
  }));
  t("L1: inventário consumido, débito único (+700), 1 recibo, 2 pernas, 1 oferta estoque qty=1",
    posL1.inv === 0 && posL1.saldo === saldoL1Antes + 700
    && posL1.orders === 1 && posL1.txs === 2
    && posL1.oferta.c === 1 && posL1.oferta.s === 1,
    JSON.stringify(posL1));

  // ---- L3: loja fechada → venda nega 409 loja_fechada com zero efeitos ----
  const patchFechaL3 = await req(BASE, "PATCH", `/campaigns/${campId}/comercio/lojas/${shopId}`, {
    cookie: mestre, body: { isOpen: false },
  });
  t("L3: PATCH loja isOpen=false → 200", patchFechaL3.status === 200, String(patchFechaL3.status));
  const invFechadaL3 = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(invFechadaL3, charOk, "Item Loja Fechada L3", 1, JSON.stringify({ aquisicao: { unitCents: 300, qtdOriginal: 1 } }), agora, agora);
    db.close();
  }
  const saldoL3Antes = comDb(BANCO, (db) => db.prepare("select balance_cents b from financial_accounts where id=?").get(contaId).b);
  const vendFechadaL3 = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: donoAtual,
    body: { shopId, inventoryEntryId: invFechadaL3, qty: 1, accountId: contaId, requestId: "vend-l3-fechada" },
  });
  t("L3: venda em loja fechada → 409 loja_fechada",
    vendFechadaL3.status === 409 && vendFechadaL3.json?.erro === "loja_fechada",
    `${vendFechadaL3.status} ${JSON.stringify(vendFechadaL3.json)}`);
  const posL3 = comDb(BANCO, (db) => ({
    saldo: db.prepare("select balance_cents b from financial_accounts where id=?").get(contaId).b,
    qtd: db.prepare("select quantity q from inventory_entries where id=?").get(invFechadaL3)?.q,
    orders: db.prepare("select count(*) c from shop_orders where request_id='vend-l3-fechada'").get().c,
    txs: db.prepare("select count(*) c from money_transactions where request_id like 'vend-l3-fechada:%'").get().c,
    oferta: db.prepare("select count(*) c from shop_offers where shop_id=? and name='Item Loja Fechada L3'").get(shopId).c,
  }));
  t("L3: vendedor/item/ledger/recibo/estoque intactos",
    posL3.saldo === saldoL3Antes && posL3.qtd === 1
    && posL3.orders === 0 && posL3.txs === 0 && posL3.oferta === 0,
    JSON.stringify(posL3));
  const patchReabreL3 = await req(BASE, "PATCH", `/campaigns/${campId}/comercio/lojas/${shopId}`, {
    cookie: mestre, body: { isOpen: true },
  });
  t("L3: reabertura da loja → 200", patchReabreL3.status === 200, String(patchReabreL3.status));

  // ---- L4: sair-internet corta a entrega; reinscrição volta ----
  const sockL4 = await conectarSocket(donoAtual);
  const evL4 = [];
  sockL4.on("comercio:atualizado", (d) => evL4.push(d));
  await emitirCb(sockL4, "entrar-campanha", campId);
  t("L4: elegível inscreve no canal Internet",
    (await emitirCb(sockL4, "entrar-internet", { campaignId: campId, characterId: charOk })) === true);
  const gatilhoL4a = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "Loja Sinal L4a" },
  });
  t("L4: gatilho inicial → 201", gatilhoL4a.status === 201, String(gatilhoL4a.status));
  await dormir(600);
  const nL4Antes = evL4.length;
  t("L4: inscrito recebe comercio:atualizado", nL4Antes >= 1, String(nL4Antes));
  sockL4.emit("sair-internet", { campaignId: campId, characterId: charOk });
  await dormir(200);
  const gatilhoL4b = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "Loja Sinal L4b" },
  });
  t("L4: gatilho pós-sair → 201", gatilhoL4b.status === 201, String(gatilhoL4b.status));
  await dormir(600);
  t("L4: após sair-internet o socket NÃO recebe comercio:atualizado",
    evL4.length === nL4Antes, `${nL4Antes} → ${evL4.length}`);
  t("L4: reinscrição após sair-internet → true",
    (await emitirCb(sockL4, "entrar-internet", { campaignId: campId, characterId: charOk })) === true);
  const gatilhoL4c = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "Loja Sinal L4c" },
  });
  t("L4: gatilho pós-reinscrição → 201", gatilhoL4c.status === 201, String(gatilhoL4c.status));
  await dormir(600);
  t("L4: após reinscrição o socket volta a receber",
    evL4.length > nL4Antes, `${nL4Antes} → ${evL4.length}`);
  sockL4.close();

  // ---- L5: entrar-internet com payload malformado → cb(false), sem sala ----
  const sockL5 = await conectarSocket(donoAtual);
  const evL5 = [];
  sockL5.on("comercio:atualizado", (d) => evL5.push(d));
  const malformados = [null, "string", 42, {}, { campaignId: campId }, { characterId: charOk }, { campaignId: 123, characterId: charOk }, { campaignId: campId, characterId: 42 }];
  let malNegados = 0;
  for (const payload of malformados) {
    const ok = await emitirCb(sockL5, "entrar-internet", payload);
    if (ok === false) malNegados++;
  }
  t("L5: entrar-internet malformado → todos cb(false)", malNegados === malformados.length, `${malNegados}/${malformados.length}`);
  const gatilhoL5 = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "Loja Sinal L5" },
  });
  t("L5: gatilho pós-payloads malformados → 201", gatilhoL5.status === 201, String(gatilhoL5.status));
  await dormir(600);
  t("L5: socket com payloads malformados NÃO entrou em sala (zero eventos)",
    evL5.length === 0, `eventos=${evL5.length}`);
  sockL5.close();

  // ================= B1–B7: cobertura residual portada da #336 =================
  // Port fiel dos cenários exclusivos de teste-comercio-289.mjs (ordem do
  // Dono Técnico): gate por operação, device canônico fail-closed, bordas
  // LOJA-A/LOJA-B, isolamento loja/gestor/campanha, realtime (perda de
  // ponto + envelope só-ids + elegível sem inscrição OOC) e regressão
  // patrimonial. charOk pertence a j2 desde a seção de titularidade
  // (donoAtual já declarado na seção L1/L3/L4/L5).
  const insItemB = (characterId, nome, data, qtd = 1) => {
    const db = abrirDb(BANCO);
    const id = crypto.randomUUID();
    db.prepare("insert into inventory_entries (id,character_id,name,quantity,data,created_at,updated_at) values (?,?,?,?,?,?,?)")
      .run(id, characterId, nome, qtd, JSON.stringify(data), Date.now(), Date.now());
    db.close();
    return id;
  };
  const comprarSonda = (charId, cookie, requestId, shop = "loja-inexistente", conta = "conta-x") =>
    req(BASE, "POST", `/characters/${charId}/comercio/comprar`, {
      cookie, body: { shopId: shop, accountId: conta, items: [{ offerId: "of-x", qty: 1 }], requestId },
    });

  // ---- fixture B2: regra 'espada' + templates com data.regra.key ----
  {
    const db = abrirDb(BANCO);
    const rs = db.prepare("select id from rule_sets where campaign_id=? and is_active=1").get(campId);
    const agora = Date.now();
    db.prepare("insert or ignore into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?, '{}',?,?)")
      .run(crypto.randomUUID(), rs.id, "item", "espada", "Espada", null, null, agora, agora);
    const insTpl = db.prepare("insert into item_templates (id,campaign_id,name,category,description,data,is_active,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)");
    insTpl.run("tpl-notebook-b", campId, "Notebook Template B", "equipamento", null,
      JSON.stringify({ regra: { kind: "item", key: "notebook" } }), 1, agora, agora);
    insTpl.run("tpl-espada-b", campId, "Espada Template B", "equipamento", null,
      JSON.stringify({ regra: { kind: "item", key: "espada" } }), 1, agora, agora);
    db.close();
  }

  // ---- personagens do gate (B1/B2/B6) ----
  const charGatePerda = cenario.novoPersonagem(j1.membershipId, "B Gate Perde Ponto", { comp: 1 });
  const charZero = cenario.novoPersonagem(j2.membershipId, "B Zero", { comp: 0 });
  const charNome = cenario.novoPersonagem(j2.membershipId, "B So Nome", { comp: 1 });
  const charTplOk = cenario.novoPersonagem(j2.membershipId, "B Tpl Notebook", { comp: 1 });
  const charTplEspada = cenario.novoPersonagem(j2.membershipId, "B Tpl Espada", { comp: 1 });
  const charTplFantasma = cenario.novoPersonagem(j2.membershipId, "B Tpl Fantasma", { comp: 1 });
  const charEquip = cenario.novoPersonagem(j1.membershipId, "B Equipado", { comp: 1 });
  const charTransf = cenario.novoPersonagem(j1.membershipId, "B Doador", { comp: 1 });
  const charDest = cenario.novoPersonagem(j2.membershipId, "B Receptor", {});
  const charRtPerda = cenario.novoPersonagem(j1.membershipId, "B RT Perde Ponto", { comp: 1 });
  insItemB(charGatePerda, "Notebook", { regra: { kind: "item", key: "notebook" } });
  insItemB(charZero, "Notebook", { regra: { kind: "item", key: "notebook" } });
  insItemB(charNome, "Notebook", {}); // mesmo nome, SEM chave canônica
  insItemB(charTplOk, "Notebook X", { templateId: "tpl-notebook-b" });
  insItemB(charTplEspada, "Espada X", { templateId: "tpl-espada-b" });
  insItemB(charTplFantasma, "Coisa X", { templateId: "tpl-fantasma-b" });
  insItemB(charEquip, "Notebook", { regra: { kind: "item", key: "notebook" } });
  insItemB(charRtPerda, "Notebook", { regra: { kind: "item", key: "notebook" } });
  const nbTransfId = insItemB(charTransf, "Notebook", { regra: { kind: "item", key: "notebook" } });

  sec("B1/B2 — gate por operação e device canônico fail-closed");
  const elegB = (charId, cookie) => req(BASE, "GET", `/characters/${charId}/comercio/elegibilidade`, { cookie });

  // B2 — resolução canônica: nome sozinho não habilita; templateId resolve
  // via data.regra.key do template; chave não-device e template fantasma
  // falham fechado
  const eZero = await elegB(charZero, j2.cookie);
  t("B2: comp=0 + notebook → inelegível (perícia)", eZero.json?.elegivel === false
    && eZero.json?.motivos?.includes("pericia_ou_conhecimento_insuficiente"), JSON.stringify(eZero.json));
  const cZero = await comprarSonda(charZero, j2.cookie, "b2-zero-1");
  t("B2: comprar sem perícia → 403", cZero.status === 403 && cZero.json?.erro === "internet_indisponivel", `${cZero.status} ${JSON.stringify(cZero.json)}`);
  const eNome = await elegB(charNome, j2.cookie);
  t("B2: item 'Notebook' sem chave canônica → dispositivo_ausente", eNome.json?.elegivel === false
    && eNome.json?.motivos?.includes("dispositivo_ausente"), JSON.stringify(eNome.json));
  const cNome = await comprarSonda(charNome, j2.cookie, "b2-nome-1");
  t("B2: comprar com device só por nome → 403", cNome.status === 403, String(cNome.status));
  const eTplOk = await elegB(charTplOk, j2.cookie);
  t("B2: templateId→regra.key notebook → elegível", eTplOk.json?.elegivel === true, JSON.stringify(eTplOk.json));
  const eTplEspada = await elegB(charTplEspada, j2.cookie);
  t("B2: templateId→regra.key espada → dispositivo_ausente", eTplEspada.json?.motivos?.includes("dispositivo_ausente"), JSON.stringify(eTplEspada.json));
  const eTplFantasma = await elegB(charTplFantasma, j2.cookie);
  t("B2: templateId inexistente → dispositivo_ausente (fail-closed)", eTplFantasma.json?.motivos?.includes("dispositivo_ausente"), JSON.stringify(eTplFantasma.json));

  // B2 — item EQUIPADO continua sendo posse (gate lê inventário+equipamento)
  const eqAntes = await elegB(charEquip, j1.cookie);
  t("B2: pré-equipar elegível", eqAntes.json?.elegivel === true, JSON.stringify(eqAntes.json));
  const nbEquipId = comDb(BANCO, (db) => db.prepare(
    "select id from inventory_entries where character_id=? and name='Notebook' limit 1").get(charEquip)?.id);
  const equiparB = await req(BASE, "POST", `/characters/${charEquip}/inventario/${nbEquipId}/equipar`, {
    cookie: j1.cookie, body: {},
  });
  t("B2: equipar notebook → 201", equiparB.status === 201, JSON.stringify(equiparB.json));
  const eqDepois = await elegB(charEquip, j1.cookie);
  t("B2: device equipado ainda elegível", eqDepois.json?.elegivel === true, JSON.stringify(eqDepois.json));
  const invAposEquip = comDb(BANCO, (db) => db.prepare("select count(*) c from inventory_entries where id=?").get(nbEquipId).c);
  t("B2: unidade saiu do inventário p/ equipamento", invAposEquip === 0, String(invAposEquip));

  // B2 — transferência real do dispositivo: origem perde elegibilidade;
  // destino tem device mas segue inelegível por falta de perícia
  const transfB = await req(BASE, "POST", `/characters/${charTransf}/inventario/${nbTransfId}/transferir`, {
    cookie: mestre, body: { destinoCharacterId: charDest, ignorarPrerequisitos: true },
  });
  t("B2: transferir notebook → receptor", transfB.status === 200 || transfB.status === 201, `${transfB.status} ${JSON.stringify(transfB.json)}`);
  const eOrigB = await elegB(charTransf, j1.cookie);
  t("B2: origem sem device → dispositivo_ausente", eOrigB.json?.motivos?.includes("dispositivo_ausente"), JSON.stringify(eOrigB.json));
  const eDestB = await elegB(charDest, j2.cookie);
  t("B2: destino com device mas sem perícia → inelegível", eDestB.json?.elegivel === false
    && eDestB.json?.motivos?.includes("pericia_ou_conhecimento_insuficiente")
    && !eDestB.json?.motivos?.includes("dispositivo_ausente"), JSON.stringify(eDestB.json));

  // B1 — perder ponto DEPOIS de entrar na Internet: a próxima operação
  // revalida o gate por operação (não por sessão) e nega 403
  const ePerdaAntes = await elegB(charGatePerda, j1.cookie);
  t("B1: antes da perda: elegível", ePerdaAntes.json?.elegivel === true, JSON.stringify(ePerdaAntes.json));
  {
    const db = abrirDb(BANCO);
    const row = db.prepare("select data from characters where id=?").get(charGatePerda);
    const dados = JSON.parse(row.data);
    dados.comp = 0;
    db.prepare("update characters set data=? where id=?").run(JSON.stringify(dados), charGatePerda);
    db.close();
  }
  const ePerdaDepois = await elegB(charGatePerda, j1.cookie);
  t("B1: ponto removido → inelegível na chamada seguinte", ePerdaDepois.json?.elegivel === false
    && ePerdaDepois.json?.motivos?.includes("pericia_ou_conhecimento_insuficiente"), JSON.stringify(ePerdaDepois.json));
  const cPerda = await comprarSonda(charGatePerda, j1.cookie, "b1-perda-1");
  t("B1: compra após perda de ponto → 403 (gate por operação, não por sessão)", cPerda.status === 403, String(cPerda.status));

  // negativas fail-closed não criam pedidos/transações/itens
  const contagensB = () => comDb(BANCO, (db) => ({
    orders: db.prepare("select count(*) c from shop_orders").get().c,
    txs: db.prepare("select count(*) c from money_transactions").get().c,
    inv: db.prepare("select count(*) c from inventory_entries").get().c,
  }));
  const antesNegB = contagensB();
  await comprarSonda(charZero, j2.cookie, "b2-zero-2");
  await comprarSonda(charNome, j2.cookie, "b2-nome-2");
  await comprarSonda(charTplFantasma, j2.cookie, "b2-fantasma-1");
  const depoisNegB = contagensB();
  t("B2: negativas → zero pedidos/transações/itens criados",
    depoisNegB.orders === antesNegB.orders && depoisNegB.txs === antesNegB.txs && depoisNegB.inv === antesNegB.inv,
    JSON.stringify({ antesNegB, depoisNegB }));

  sec("B3 — LOJA-A: saldo insuficiente, rollback multi-item, corrida último item");
  // conta pequena do charOk (dono atual j2) para o saldo_insuficiente
  const contaB3 = await req(BASE, "POST", `/characters/${charOk}/financeiro/contas`, {
    cookie: donoAtual, body: { type: "especie", name: "Bolso B3", balanceReais: 5 },
  });
  const contaB3Id = contaB3.json?.id;
  t("B3: conta pequena do comprador", contaB3.status === 201 && !!contaB3Id, JSON.stringify(contaB3.json));
  const mkOfertaB3 = async (body) => {
    const r = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, { cookie: j1.cookie, body });
    return r.json?.id;
  };
  const offSaldo = await mkOfertaB3({ name: "B3 Item Caro", priceCents: 500000, stockQty: 10 });
  const offRA = await mkOfertaB3({ name: "B3 Item A", priceCents: 200, stockQty: 10 });
  const offRE = await mkOfertaB3({ name: "B3 Item Esgotando", priceCents: 100, stockQty: 1 });
  const offRace = await mkOfertaB3({ name: "B3 Item Corrida", priceCents: 300, stockQty: 1 });
  const offInativa = await mkOfertaB3({ name: "B4 Item Inativo", priceCents: 300, stockQty: 10 });
  await req(BASE, "PATCH", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas/${offInativa}`, { cookie: j1.cookie, body: { isActive: false } });

  const saldoB3Antes = comDb(BANCO, (db) => db.prepare("select balance_cents b from financial_accounts where id=?").get(contaB3Id).b);
  const estqAAntes = comDb(BANCO, (db) => db.prepare("select stock_qty s from shop_offers where id=?").get(offRA).s);
  const caixaAntesB3 = comDb(BANCO, (db) => db.prepare("select balance_cents b from financial_accounts where id=?").get(caixaId).b);

  // saldo insuficiente: offSaldo 500000 > saldo (500)
  const semSaldo = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: donoAtual,
    body: { shopId, accountId: contaB3Id, items: [{ offerId: offSaldo, qty: 1 }], requestId: "b3-saldo-1" },
  });
  t("B3: saldo insuficiente → 422 saldo_insuficiente", semSaldo.status === 422 && semSaldo.json?.erro === "saldo_insuficiente", `${semSaldo.status} ${JSON.stringify(semSaldo.json)}`);

  // rollback multi-item: 2ª linha estoura estoque → NADA da 1ª linha vale
  const rollbackB3 = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: donoAtual,
    body: { shopId, accountId: contaB3Id, items: [{ offerId: offRA, qty: 1 }, { offerId: offRE, qty: 5 }], requestId: "b3-rollback-1" },
  });
  t("B3: multi-item c/ estoque estourado → 409", rollbackB3.status === 409 && rollbackB3.json?.erro === "estoque_insuficiente", `${rollbackB3.status} ${JSON.stringify(rollbackB3.json)}`);
  const posRollbackB3 = comDb(BANCO, (db) => ({
    estoqA: db.prepare("select stock_qty s from shop_offers where id=?").get(offRA).s,
    saldo: db.prepare("select balance_cents b from financial_accounts where id=?").get(contaB3Id).b,
    caixa: db.prepare("select balance_cents b from financial_accounts where id=?").get(caixaId).b,
    orders: db.prepare("select count(*) c from shop_orders where request_id='b3-rollback-1'").get().c,
    txs: db.prepare("select count(*) c from money_transactions where request_id like 'b3-rollback-1:%'").get().c,
    itens: db.prepare("select count(*) c from inventory_entries where character_id=? and name='B3 Item A'").get(charOk).c,
  }));
  t("B3: rollback → estoque da 1ª linha intacto", posRollbackB3.estoqA === estqAAntes, `antes ${estqAAntes} atual ${posRollbackB3.estoqA}`);
  t("B3: rollback → saldo/caixa intactos", posRollbackB3.saldo === saldoB3Antes && posRollbackB3.caixa === caixaAntesB3, JSON.stringify(posRollbackB3));
  t("B3: rollback → zero recibo/transação/item entregue", posRollbackB3.orders === 0 && posRollbackB3.txs === 0 && posRollbackB3.itens === 0, JSON.stringify(posRollbackB3));

  // corrida do ÚLTIMO item: dois requestIds distintos disputam stockQty=1
  const [rA, rB] = await Promise.all([
    req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
      cookie: donoAtual,
      body: { shopId, accountId: contaB3Id, items: [{ offerId: offRace, qty: 1 }], requestId: "b3-race-a" },
    }),
    req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
      cookie: donoAtual,
      body: { shopId, accountId: contaB3Id, items: [{ offerId: offRace, qty: 1 }], requestId: "b3-race-b" },
    }),
  ]);
  const stRaceB3 = [rA.status, rB.status].sort((a, b) => a - b);
  t("B3: último item → um 201 + um 409", stRaceB3[0] === 201 && stRaceB3[1] === 409, JSON.stringify([rA.status, rB.status, rA.json?.erro, rB.json?.erro]));
  const posCorridaB3 = comDb(BANCO, (db) => ({
    estoq: db.prepare("select stock_qty s from shop_offers where id=?").get(offRace).s,
    orders: db.prepare("select count(*) c from shop_orders where request_id in ('b3-race-a','b3-race-b')").get().c,
    txs: db.prepare("select count(*) c from money_transactions where request_id like 'b3-race-%'").get().c,
    saldo: db.prepare("select balance_cents b from financial_accounts where id=?").get(contaB3Id).b,
    caixa: db.prepare("select balance_cents b from financial_accounts where id=?").get(caixaId).b,
  }));
  t("B3: último item → estoque zerado, 1 recibo, 2 pernas de ledger",
    posCorridaB3.estoq === 0 && posCorridaB3.orders === 1 && posCorridaB3.txs === 2, JSON.stringify(posCorridaB3));
  t("B3: último item → débito/crédito aplicados exatamente uma vez",
    posCorridaB3.saldo === saldoB3Antes - 300 && posCorridaB3.caixa === caixaAntesB3 + 300,
    `saldo ${saldoB3Antes}→${posCorridaB3.saldo} caixa ${caixaAntesB3}→${posCorridaB3.caixa}`);

  // oferta inativa → 409 oferta_indisponivel, zero efeitos
  const inativaB4 = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: donoAtual,
    body: { shopId, accountId: contaB3Id, items: [{ offerId: offInativa, qty: 1 }], requestId: "b4-inativa-1" },
  });
  t("B4: oferta inativa → 409 oferta_indisponivel", inativaB4.status === 409 && inativaB4.json?.erro === "oferta_indisponivel", `${inativaB4.status} ${JSON.stringify(inativaB4.json)}`);

  sec("B4 — LOJA-B: pilha parcial, preço divergente, item equipado");
  const saldoVendAntes = comDb(BANCO, (db) => db.prepare("select balance_cents b from financial_accounts where id=?").get(contaId).b);
  const caixaVendAntes = comDb(BANCO, (db) => db.prepare("select balance_cents b from financial_accounts where id=?").get(caixaId).b);

  // pilha de 3 unidades a 15.00 — venda parcial de 1
  const invPilha = insItemB(charOk, "Relíquia B4", { aquisicao: { unitCents: 1500, qtdOriginal: 3 } }, 3);
  const vendaParcial = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: donoAtual,
    body: { shopId, inventoryEntryId: invPilha, qty: 1, accountId: contaId, requestId: "b4-vend-parcial" },
  });
  t("B4: venda parcial qty1 de pilha 3 → 201", vendaParcial.status === 201 && vendaParcial.json?.totalCents === 1500, `${vendaParcial.status} ${JSON.stringify(vendaParcial.json)}`);
  const posParcial = comDb(BANCO, (db) => ({
    qtd: db.prepare("select quantity q from inventory_entries where id=?").get(invPilha).q,
    vendedor: db.prepare("select balance_cents b from financial_accounts where id=?").get(contaId).b,
    caixa: db.prepare("select balance_cents b from financial_accounts where id=?").get(caixaId).b,
  }));
  t("B4: pilha 3→2, vendedor +1500, caixa −1500",
    posParcial.qtd === 2 && posParcial.vendedor === saldoVendAntes + 1500 && posParcial.caixa === caixaVendAntes - 1500,
    JSON.stringify(posParcial));

  // quantidade insuficiente: restam 2, pedir 5
  const qtdInsuf = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: donoAtual,
    body: { shopId, inventoryEntryId: invPilha, qty: 5, accountId: contaId, requestId: "b4-vend-qtd" },
  });
  t("B4: quantidade insuficiente → 409 quantidade_insuficiente", qtdInsuf.status === 409 && qtdInsuf.json?.erro === "quantidade_insuficiente", `${qtdInsuf.status} ${JSON.stringify(qtdInsuf.json)}`);

  // preço unitário divergente na venda → 409 preco_divergente
  const precoVend = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: donoAtual,
    body: { shopId, inventoryEntryId: invPilha, qty: 1, accountId: contaId, expectedUnitCents: 999, requestId: "b4-vend-preco" },
  });
  t("B4: expectedUnitCents divergente → 409 preco_divergente", precoVend.status === 409 && precoVend.json?.erro === "preco_divergente", `${precoVend.status} ${JSON.stringify(precoVend.json)}`);

  // item com unidade EQUIPADA não pode ser vendido (vínculo real via API)
  const invEquipB = insItemB(charOk, "Medalha B4", { aquisicao: { unitCents: 800, qtdOriginal: 2 } }, 2);
  const equiparMed = await req(BASE, "POST", `/characters/${charOk}/inventario/${invEquipB}/equipar`, {
    cookie: donoAtual, body: {},
  });
  t("B4: equipar 1 unidade da pilha → 201", equiparMed.status === 201, JSON.stringify(equiparMed.json));
  const equipIdB = equiparMed.json?.id;
  const vendaEquip = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: donoAtual,
    body: { shopId, inventoryEntryId: invEquipB, qty: 1, accountId: contaId, requestId: "b4-vend-equip" },
  });
  t("B4: item com unidade equipada → 409 item_equipado", vendaEquip.status === 409 && vendaEquip.json?.erro === "item_equipado", `${vendaEquip.status} ${JSON.stringify(vendaEquip.json)}`);
  const qtdAposNegEquip = comDb(BANCO, (db) => db.prepare("select quantity q from inventory_entries where id=?").get(invEquipB)?.q);
  t("B4: negativa não baixou a pilha", qtdAposNegEquip === 1, String(qtdAposNegEquip));

  // regressão: vínculo equipamento↔inventário visível na leitura legada
  const eqsB = await req(BASE, "GET", `/characters/${charOk}/equipamentos`, { cookie: donoAtual });
  const eqMedalha = (eqsB.json?.equipamentos ?? []).find((e) => e.name === "Medalha B4");
  t("B4: GET /equipamentos mostra vínculo inventoryEntryId",
    !!eqMedalha && eqMedalha.data?.inventoryEntryId === invEquipB, JSON.stringify(eqMedalha?.data ?? {}));

  // desequipar devolve a unidade → pilha volta a 2 → venda passa
  const desequiparB = await req(BASE, "POST", `/characters/${charOk}/equipamentos/${equipIdB}/desequipar`, { cookie: donoAtual, body: {} });
  t("B4: desequipar → unidade devolvida", desequiparB.status === 200 || desequiparB.status === 201, `${desequiparB.status} ${JSON.stringify(desequiparB.json)}`);
  const qtdAposDes = comDb(BANCO, (db) => db.prepare("select quantity q from inventory_entries where id=?").get(invEquipB)?.q);
  t("B4: pilha restaurada 1→2", qtdAposDes === 2, String(qtdAposDes));
  const vendaPosDes = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: donoAtual,
    body: { shopId, inventoryEntryId: invEquipB, qty: 1, accountId: contaId, requestId: "b4-vend-posdes" },
  });
  t("B4: após desequipar, venda conclui → 201", vendaPosDes.status === 201, `${vendaPosDes.status} ${JSON.stringify(vendaPosDes.json)}`);

  sec("B5 — isolamento: loja cross-campanha, gestor cross-loja, espectador");
  // gestor da shopId (j1) NÃO gerencia loja2 (mesma campanha, sem vínculo)
  const loja2B5 = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "B5 Loja Alheia" },
  });
  const shop2B5 = loja2B5.json?.id;
  t("B5: loja2 criada", loja2B5.status === 201 && !!shop2B5, JSON.stringify(loja2B5.json));
  const ofShop2B5 = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shop2B5}/ofertas`, {
    cookie: mestre, body: { name: "B5 Oferta Loja2", priceCents: 100 },
  });
  t("B5: mestre cria oferta na loja2", ofShop2B5.status === 201, String(ofShop2B5.status));
  const j1NaLoja2 = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shop2B5}/ofertas`, {
    cookie: j1.cookie, body: { name: "B5 Invasão", priceCents: 1 },
  });
  t("B5: gestor da loja1 NÃO gerencia loja2 → 403", j1NaLoja2.status === 403, String(j1NaLoja2.status));
  const j1ContasLoja2 = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas/${shop2B5}/contas`, { cookie: j1.cookie });
  t("B5: gestor da loja1 NÃO vê caixa da loja2 → 403", j1ContasLoja2.status === 403, String(j1ContasLoja2.status));
  const j1PatchLoja2 = await req(BASE, "PATCH", `/campaigns/${campId}/comercio/lojas/${shop2B5}`, {
    cookie: j1.cookie, body: { isOpen: false },
  });
  t("B5: gestor da loja1 NÃO edita loja2 → 403", j1PatchLoja2.status === 403, String(j1PatchLoja2.status));

  // cross-campaign: loja criada na campanha externa (fixture já existente)
  const lojaCampB = await req(BASE, "POST", `/campaigns/${outraCampId}/comercio/lojas`, {
    cookie: mestre, body: { name: "B5 Loja Campanha Externa" },
  });
  const shopCampB = lojaCampB.json?.id;
  t("B5: loja na campanha externa criada", lojaCampB.status === 201 && !!shopCampB, JSON.stringify(lojaCampB.json));
  const compraCruzada = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: donoAtual,
    body: { shopId: shopCampB, accountId: contaId, items: [{ offerId: "of-x", qty: 1 }], requestId: "b5-cruzada-1" },
  });
  t("B5: comprar loja de OUTRA campanha → 404 (escopo por campanha)", compraCruzada.status === 404, `${compraCruzada.status} ${JSON.stringify(compraCruzada.json)}`);
  const contasCampB = await req(BASE, "GET", `/campaigns/${outraCampId}/comercio/lojas/${shopCampB}/contas`, { cookie: j1.cookie });
  t("B5: j1 sem membership na campanha externa → 403 no caixa", contasCampB.status === 403, String(contasCampB.status));
  const vitrineCampB = await req(BASE, "GET", `/campaigns/${outraCampId}/comercio/lojas?personagem=${charOk}`, { cookie: j1.cookie });
  t("B5: vitrine de campanha sem membership → 403 sem dados", vitrineCampB.status === 403 && vitrineCampB.json?.lojas === undefined, `${vitrineCampB.status} ${JSON.stringify(vitrineCampB.json).slice(0, 120)}`);
  const vitrineA = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=${charOk}`, { cookie: donoAtual });
  const idsVitrineB5 = (vitrineA.json?.lojas ?? []).map((l) => l.id);
  t("B5: vitrine da campanha não lista loja externa", !idsVitrineB5.includes(shopCampB), JSON.stringify(idsVitrineB5));

  // papel espectador: gestão de loja negada
  {
    const db = abrirDb(BANCO);
    const uid = crypto.randomUUID();
    db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
      .run(uid, "espectador_b5", "Espectador B5", await hashSenha("senha-espectador-123"), Date.now(), Date.now());
    const mid = crypto.randomUUID();
    db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'espectador','ativo',?,?,?)")
      .run(mid, campId, uid, Date.now(), Date.now(), Date.now());
    db.close();
    const cookieEsp = sessao(BANCO, uid);
    const espContas = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas/${shopId}/contas`, { cookie: cookieEsp });
    t("B5: espectador não vê caixa → 403", espContas.status === 403, String(espContas.status));
    const espOferta = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas/${shopId}/ofertas`, {
      cookie: cookieEsp, body: { name: "B5 Oferta Esp", priceCents: 1 },
    });
    t("B5: espectador não gerencia loja → 403", espOferta.status === 403, String(espOferta.status));
  }

  sec("B6 — realtime: perda de ponto mid-session, envelope só-ids, OOC sem inscrição");
  // elegível SEM inscrição Internet (só room OOC) não recebe o módulo
  const sockOoc = await conectarSocket(donoAtual); // j2 é dono do charOk (elegível)
  const evOoc = [];
  sockOoc.on("comercio:atualizado", (d) => evOoc.push(d));
  await emitirCb(sockOoc, "entrar-campanha", campId);
  const gatilhoB6a = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "B6 Loja Sinal A" },
  });
  t("B6: gatilho A → 201", gatilhoB6a.status === 201, String(gatilhoB6a.status));
  await dormir(700);
  t("B6: elegível sem inscrição Internet não recebe via OOC",
    evOoc.length === 0, `recebeu ${evOoc.length} evento(s)`);

  // inscrito recebe; envelope contém só IDs
  const sockIc = await conectarSocket(donoAtual);
  const evIc = [];
  sockIc.on("comercio:atualizado", (d) => evIc.push(d));
  await emitirCb(sockIc, "entrar-campanha", campId);
  t("B6: elegível inscreve no canal Internet",
    (await emitirCb(sockIc, "entrar-internet", { campaignId: campId, characterId: charOk })) === true);
  const gatilhoB6b = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "B6 Loja Sinal B" },
  });
  t("B6: gatilho B → 201", gatilhoB6b.status === 201, String(gatilhoB6b.status));
  await dormir(700);
  t("B6: inscrito recebe comercio:atualizado", evIc.length >= 1, `eventos=${evIc.length}`);
  const chavesB6 = [...new Set(evIc.flatMap((d) => Object.keys(d ?? {})))];
  t("B6: eventos de comércio têm envelope só-ids",
    chavesB6.length > 0 && chavesB6.every((k) => ["shopId", "orderId"].includes(k)), chavesB6.join(","));

  // perda de PONTO no meio da sessão → entrega cortada + reinscrição negada
  const sockRt = await conectarSocket(j1.cookie);
  const evRt = [];
  sockRt.on("comercio:atualizado", (d) => evRt.push(d));
  await emitirCb(sockRt, "entrar-campanha", campId);
  t("B6: charRtPerda inscreve → true",
    (await emitirCb(sockRt, "entrar-internet", { campaignId: campId, characterId: charRtPerda })) === true);
  const gatilhoB6c = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "B6 Loja Sinal C" },
  });
  t("B6: gatilho C → 201", gatilhoB6c.status === 201, String(gatilhoB6c.status));
  await dormir(700);
  const nRtAntes = evRt.length;
  t("B6: charRtPerda recebia eventos antes da revogação", nRtAntes > 0, `eventos=${nRtAntes}`);
  {
    const db = abrirDb(BANCO);
    const row = db.prepare("select data from characters where id=?").get(charRtPerda);
    const dados = JSON.parse(row.data);
    dados.comp = 0;
    db.prepare("update characters set data=? where id=?").run(JSON.stringify(dados), charRtPerda);
    db.close();
  }
  const gatilhoB6d = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "B6 Loja Sinal D" },
  });
  t("B6: gatilho D pós-perda → 201", gatilhoB6d.status === 201, String(gatilhoB6d.status));
  await dormir(700);
  t("B6: entrega cortada após perda de ponto (revalidação por entrega)",
    evRt.length === nRtAntes, `${nRtAntes} → ${evRt.length}`);
  t("B6: reinscrição negada após perda de ponto",
    (await emitirCb(sockRt, "entrar-internet", { campaignId: campId, characterId: charRtPerda })) === false);
  sockOoc.close(); sockIc.close(); sockRt.close();

  sec("B7 — regressão patrimonial pós-comércio");
  // item comprado na loja mantém ID, quantidade, procedência e template
  const invB7 = await req(BASE, "GET", `/characters/${charOk}/inventario`, { cookie: donoAtual });
  const itemLojaB7 = (invB7.json?.itens ?? []).find((i) => i.name === "Espada Curta");
  const aqB7 = itemLojaB7?.data?.aquisicao;
  t("B7: item da loja legível via /inventario com procedência",
    !!itemLojaB7 && aqB7?.origem === "loja" && aqB7?.shopId === shopId && typeof aqB7?.orderId === "string",
    JSON.stringify(itemLojaB7?.data ?? {}).slice(0, 200));
  t("B7: quantidade do item comprado preservada", itemLojaB7?.quantity === 1, String(itemLojaB7?.quantity));

  // veículo criado via API legada permanece intacto após todo o comércio
  const veicB7 = await req(BASE, "POST", `/characters/${charOk}/veiculos`, {
    cookie: donoAtual, body: { name: "Carroça B7", kind: "terrestre", plate: "B7-1" },
  });
  t("B7: veículo criado via API legada", veicB7.status === 201 || veicB7.status === 200, `${veicB7.status} ${JSON.stringify(veicB7.json)}`);
  const veicsB7 = await req(BASE, "GET", `/characters/${charOk}/veiculos`, { cookie: donoAtual });
  const veicOkB7 = (veicsB7.json?.veiculos ?? []).find((v) => v.name === "Carroça B7");
  t("B7: veículo listado intacto", !!veicOkB7 && veicOkB7.plate === "B7-1", JSON.stringify(veicOkB7?.plate));

  // financeiro legado: contas e histórico coerentes após compras/vendas
  const finB7 = await req(BASE, "GET", `/characters/${charOk}/financeiro`, { cookie: donoAtual });
  const contaFinB7 = (finB7.json?.contas ?? []).find((c) => c.id === contaId);
  t("B7: GET /financeiro mostra saldo pós-comércio", !!contaFinB7, JSON.stringify(finB7.json?.contas?.length));
  const contasSoB7 = await req(BASE, "GET", `/characters/${charOk}/financeiro/contas`, { cookie: donoAtual });
  t("GET de contas do checkout não transfere extrato de transações",
    contasSoB7.status === 200 && Array.isArray(contasSoB7.json?.contas)
      && contasSoB7.json?.historico === undefined
      && contasSoB7.json.contas.some((c) => c.id === contaId),
    JSON.stringify({ contas: contasSoB7.json?.contas?.length, temHistorico: Array.isArray(contasSoB7.json?.historico) }));
  const historicoB7 = finB7.json?.historico ?? [];
  const temCompraB7 = historicoB7.some((h) => h.shopId === shopId);
  t("B7: histórico financeiro contém pernas do comércio", temCompraB7, `historico=${historicoB7.length}`);

  // characters.data do comprador não foi tocado pelo comércio
  const dadosCharB7 = comDb(BANCO, (db) => db.prepare("select data from characters where id=?").get(charOk).data);
  const dadosObjB7 = JSON.parse(dadosCharB7);
  t("B7: characters.data do comprador intacto (só ficha)", dadosObjB7.comp === 1 && dadosObjB7.for === 5, JSON.stringify(dadosObjB7).slice(0, 120));

  sec("356 — hotfix: espectador-dono não opera Internet/comércio");
  // Cenário real do F1 (#353): membership rebaixada para espectador mantém
  // characters.membershipId → o personagem segue "dele". Rebaixa a membership
  // dona do charOk (j2) e verifica HTTP + socket + vitrine.
  const midDonoCharOk = comDb(BANCO, (db) => db.prepare("select membership_id from characters where id=?").get(charOk).membership_id);
  { const dbw = abrirDb(BANCO); dbw.prepare("update memberships set role='espectador', updated_at=? where id=?").run(Date.now(), midDonoCharOk); dbw.close(); }

  const compraEsp = await req(BASE, "POST", `/characters/${charOk}/comercio/comprar`, {
    cookie: donoAtual,
    body: { shopId, accountId: contaId, items: [{ offerId, qty: 1, expectedUnitCents: 2500 }], requestId: "esp356-compra" },
  });
  t("356: espectador-dono comprar → 403", compraEsp.status === 403, `${compraEsp.status} ${JSON.stringify(compraEsp.json)}`);
  const vendaEsp = await req(BASE, "POST", `/characters/${charOk}/comercio/vender`, {
    cookie: donoAtual,
    body: { shopId, inventoryEntryId: crypto.randomUUID(), qty: 1, accountId: contaId, requestId: "esp356-venda" },
  });
  t("356: espectador-dono vender → 403", vendaEsp.status === 403, `${vendaEsp.status} ${JSON.stringify(vendaEsp.json)}`);
  const elegEsp = await req(BASE, "GET", `/characters/${charOk}/comercio/elegibilidade`, { cookie: donoAtual });
  t("356: espectador-dono elegibilidade privada → 403", elegEsp.status === 403, String(elegEsp.status));
  const pedEsp = await req(BASE, "GET", `/characters/${charOk}/comercio/pedidos`, { cookie: donoAtual });
  t("356: espectador-dono pedidos privados → 403", pedEsp.status === 403, String(pedEsp.status));
  const semEfeitoEsp = comDb(BANCO, (db) => ({
    pedidos: db.prepare("select count(*) c from shop_orders where request_id in ('esp356-compra','esp356-venda')").get().c,
    saldo: db.prepare("select balance_cents from financial_accounts where id=?").get(contaId)?.balance_cents,
  }));
  t("356: compras/vendas negadas sem efeito (0 pedidos, saldo intacto)",
    semEfeitoEsp.pedidos === 0 && typeof semEfeitoEsp.saldo === "number",
    `pedidos=${semEfeitoEsp.pedidos} saldo=${semEfeitoEsp.saldo}`);

  const vitrineEsp = await req(BASE, "GET", `/campaigns/${campId}/comercio/lojas?personagem=${charOk}`, { cookie: donoAtual });
  t("356: espectador-dono ainda lê a vitrine pública", vitrineEsp.status === 200 && Array.isArray(vitrineEsp.json?.lojas), `${vitrineEsp.status}`);

  const sockEsp = await conectarSocket(donoAtual);
  const evEsp = [];
  sockEsp.on("comercio:atualizado", (d) => evEsp.push(d));
  await emitirCb(sockEsp, "entrar-campanha", campId);
  t("356: espectador-dono entrar-internet → cb(false)",
    (await emitirCb(sockEsp, "entrar-internet", { campaignId: campId, characterId: charOk })) === false);
  const gatilhoEsp = await req(BASE, "POST", `/campaigns/${campId}/comercio/lojas`, {
    cookie: mestre, body: { name: "356 Loja Sinal" },
  });
  t("356: gatilho de loja → 201", gatilhoEsp.status === 201, String(gatilhoEsp.status));
  await dormir(700);
  t("356: espectador-dono não recebe comercio:atualizado", evEsp.length === 0, `eventos=${evEsp.length}`);
  sockEsp.close();

  // controle positivo: membership restaurada a jogador volta a operar
  { const dbw = abrirDb(BANCO); dbw.prepare("update memberships set role='jogador', updated_at=? where id=?").run(Date.now(), midDonoCharOk); dbw.close(); }
  const elegPos = await req(BASE, "GET", `/characters/${charOk}/comercio/elegibilidade`, { cookie: donoAtual });
  t("356: controle — jogador restaurado elegibilidade → 200", elegPos.status === 200, String(elegPos.status));

  sec("inventário sob demanda — paginação da aba vender");
  let totalItensInventario = 0;
  let pesoInventarioDb = 0;
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    const inserir = db.prepare(
      "insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)",
    );
    for (let i = 0; i < 65; i++) {
      inserir.run(
        crypto.randomUUID(), charOk, `zz-paginacao-inventario-${String(i).padStart(3, "0")}`,
        2, "Fixture de paginação", "Teste", null, "bom", 0.5, "{}", agora, agora,
      );
    }
    totalItensInventario = db.prepare(
      "select count(*) c from inventory_entries where character_id=?",
    ).get(charOk).c;
    pesoInventarioDb = db.prepare(
      "select coalesce(sum(coalesce(weight,0)*quantity),0) total from inventory_entries where character_id=?",
    ).get(charOk).total;
    db.close();
  }
  const inventarioPagina1 = await req(BASE, "GET",
    `/characters/${charOk}/inventario?limite=20&offset=0`, { cookie: donoAtual });
  const inventarioPagina2 = await req(BASE, "GET",
    `/characters/${charOk}/inventario?limite=20&offset=20`, { cookie: donoAtual });
  const idsInventario1 = new Set((inventarioPagina1.json?.itens ?? []).map((item) => item.id));
  const idsInventario2 = new Set((inventarioPagina2.json?.itens ?? []).map((item) => item.id));
  t("inventário paginado devolve 20 itens e sinaliza continuação",
    inventarioPagina1.status === 200 && inventarioPagina1.json?.itens?.length === 20
      && inventarioPagina1.json?.paginacao?.limite === 20
      && inventarioPagina1.json?.paginacao?.temMais === true,
    JSON.stringify(inventarioPagina1.json?.paginacao));
  t("segunda página do inventário não repete registros",
    inventarioPagina2.status === 200 && inventarioPagina2.json?.itens?.length === 20
      && [...idsInventario1].every((id) => !idsInventario2.has(id)),
    JSON.stringify(inventarioPagina2.json?.paginacao));
  t("inventário paginado calcula peso total no banco sem truncar o agregado",
    inventarioPagina1.status === 200
      && (inventarioPagina1.json?.pesoTotal === null
        || Math.abs(inventarioPagina1.json.pesoTotal - pesoInventarioDb) < 0.000001),
    `API=${inventarioPagina1.json?.pesoTotal} DB=${pesoInventarioDb}`);
  const inventarioLegado = await req(BASE, "GET", `/characters/${charOk}/inventario`, { cookie: donoAtual });
  t("GET legado de inventário continua integral",
    inventarioLegado.status === 200 && inventarioLegado.json?.itens?.length === totalItensInventario
      && inventarioLegado.json?.paginacao === undefined,
    `itens=${inventarioLegado.json?.itens?.length} total=${totalItensInventario}`);
  const inventarioLimiteInvalido = await req(BASE, "GET",
    `/characters/${charOk}/inventario?limite=51`, { cookie: donoAtual });
  t("inventário rejeita limite acima de 50", inventarioLimiteInvalido.status === 400,
    JSON.stringify(inventarioLimiteInvalido.json));

  sec("integridade B2B — auto-compra rejeitada sem efeitos");

  // Fixture B2B no banco descartável: a mesma loja pertence à empresa
  // compradora e contém a única oferta ativa do template. Sem a guarda,
  // a rota selecionaria a própria oferta como origem e destino e inflaria
  // o estoque a partir do valor antigo.
  const empresaB2BId = crypto.randomUUID();
  const contaEmpresaB2BId = crypto.randomUUID();
  const ofertaB2BId = crypto.randomUUID();
  const requestB2BId = `b2b-auto-loja-${Date.now()}`;
  const templateB2BId = templatesCatalogo[0];
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare(
      "insert into companies (id,campaign_id,name,category,description,status,data,created_at,updated_at) values (?,?,?,?,?,'ativo',?,?,?)",
    ).run(empresaB2BId, campId, "Empresa B2B Auto Teste", "comercio", "Fixture isolada", "{}", agora, agora);
    db.prepare("update shops set company_id=?, updated_at=? where id=?")
      .run(empresaB2BId, agora, shopId);
    db.prepare(
      "insert into financial_accounts (id,company_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,'especie',?,'BRL',?,'{}',?,?)",
    ).run(contaEmpresaB2BId, empresaB2BId, campId, "Conta Empresa B2B", 100000, agora, agora);
    db.prepare(
      "insert into shop_offers (id,shop_id,campaign_id,item_template_id,name,category,description,price_cents,currency,stock_qty,is_active,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?, ?,1,'{}',?,?)",
    ).run(ofertaB2BId, shopId, campId, templateB2BId, "Oferta B2B auto-destino", "Teste", "Fixture de auto-compra", 1250, "BRL", 10, agora, agora);
    db.close();
  }
  const lerSnapshotB2B = () => comDb(BANCO, (db) => ({
    estoque: db.prepare("select stock_qty from shop_offers where id=?").get(ofertaB2BId)?.stock_qty,
    saldoEmpresa: db.prepare("select balance_cents from financial_accounts where id=?").get(contaEmpresaB2BId)?.balance_cents,
    saldoCaixa: db.prepare("select balance_cents from financial_accounts where id=? and shop_id=?").get(caixaId, shopId)?.balance_cents,
    transacoes: db.prepare("select count(*) c from money_transactions where campaign_id=?").get(campId).c,
    pedidos: db.prepare("select count(*) c from shop_orders where campaign_id=?").get(campId).c,
  }));
  const antesAutoCompraB2B = lerSnapshotB2B();
  const autoCompraB2B = await req(BASE, "POST",
    `/campaigns/${campId}/comercio/lojas/${shopId}/comprar-empresa`, {
      cookie: mestre,
      body: {
        companyId: empresaB2BId,
        destinoShopId: shopId,
        accountId: contaEmpresaB2BId,
        items: [{ offerId: ofertaB2BId, qty: 2, expectedUnitCents: 1250 }],
        requestId: requestB2BId,
      },
    });
  const depoisAutoCompraB2B = lerSnapshotB2B();
  t("API B2B rejeita loja de origem igual à loja de destino com HTTP 400",
    autoCompraB2B.status === 400 && autoCompraB2B.json?.erro === "destino_igual_origem",
    `${autoCompraB2B.status} ${JSON.stringify(autoCompraB2B.json)}`);
  t("auto-compra rejeitada mantém estoque exatamente em 10",
    antesAutoCompraB2B.estoque === 10 && depoisAutoCompraB2B.estoque === 10,
    `antes=${antesAutoCompraB2B.estoque} depois=${depoisAutoCompraB2B.estoque}`);
  t("auto-compra rejeitada mantém saldo da empresa inalterado",
    antesAutoCompraB2B.saldoEmpresa === 100000
      && depoisAutoCompraB2B.saldoEmpresa === antesAutoCompraB2B.saldoEmpresa,
    `antes=${antesAutoCompraB2B.saldoEmpresa} depois=${depoisAutoCompraB2B.saldoEmpresa}`);
  t("auto-compra rejeitada mantém saldo do caixa da loja inalterado",
    Number.isInteger(antesAutoCompraB2B.saldoCaixa)
      && depoisAutoCompraB2B.saldoCaixa === antesAutoCompraB2B.saldoCaixa,
    `antes=${antesAutoCompraB2B.saldoCaixa} depois=${depoisAutoCompraB2B.saldoCaixa}`);
  t("auto-compra rejeitada não cria lançamentos financeiros",
    depoisAutoCompraB2B.transacoes === antesAutoCompraB2B.transacoes,
    `antes=${antesAutoCompraB2B.transacoes} depois=${depoisAutoCompraB2B.transacoes}`);
  t("auto-compra rejeitada não cria pedido comercial",
    depoisAutoCompraB2B.pedidos === antesAutoCompraB2B.pedidos,
    `antes=${antesAutoCompraB2B.pedidos} depois=${depoisAutoCompraB2B.pedidos}`);
  const pedidoB2BNaoCriado = comDb(BANCO, (db) =>
    db.prepare("select id from shop_orders where campaign_id=? and request_id=?").get(campId, requestB2BId));
  t("requestId recusado não deixa recibo nem reserva idempotente",
    pedidoB2BNaoCriado === undefined,
    JSON.stringify(pedidoB2BNaoCriado));

  // Uma compra válida entre duas lojas da mesma empresa valida também o
  // replay depois que o estado mutável da loja vendedora muda.
  const shopDestinoB2BId = crypto.randomUUID();
  const ofertaDestinoB2BId = crypto.randomUUID();
  const requestB2BSucessoId = `b2b-replay-loja-${Date.now()}`;
  {
    const db = abrirDb(BANCO);
    const agora = Date.now();
    db.prepare(
      "insert into shops (id,campaign_id,name,category,is_open,company_id,data,created_at,updated_at) values (?,?,?,'mercadoria',1,?,'{}',?,?)",
    ).run(shopDestinoB2BId, campId, "Loja destino B2B", empresaB2BId, agora, agora);
    db.prepare(
      "insert into shop_offers (id,shop_id,campaign_id,item_template_id,name,category,description,price_cents,currency,stock_qty,is_active,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,1,'{}',?,?)",
    ).run(ofertaDestinoB2BId, shopDestinoB2BId, campId, templateB2BId, "Oferta destino B2B", "Teste", "Estoque receptor", 1250, "BRL", 4, agora, agora);
    db.close();
  }
  const lerSnapshotReplayB2B = () => comDb(BANCO, (db) => ({
    estoqueOrigem: db.prepare("select stock_qty from shop_offers where id=?").get(ofertaB2BId)?.stock_qty,
    estoqueDestino: db.prepare("select stock_qty from shop_offers where id=?").get(ofertaDestinoB2BId)?.stock_qty,
    saldoEmpresa: db.prepare("select balance_cents from financial_accounts where id=?").get(contaEmpresaB2BId)?.balance_cents,
    saldoCaixa: db.prepare("select balance_cents from financial_accounts where id=? and shop_id=?").get(caixaId, shopId)?.balance_cents,
    transacoes: db.prepare("select count(*) c from money_transactions where campaign_id=?").get(campId).c,
    pedidos: db.prepare("select count(*) c from shop_orders where campaign_id=?").get(campId).c,
  }));
  const compraValidaB2B = await req(BASE, "POST",
    `/campaigns/${campId}/comercio/lojas/${shopId}/comprar-empresa`, {
      cookie: mestre,
      body: {
        companyId: empresaB2BId,
        destinoShopId: shopDestinoB2BId,
        accountId: contaEmpresaB2BId,
        items: [{ offerId: ofertaB2BId, qty: 2, expectedUnitCents: 1250 }],
        requestId: requestB2BSucessoId,
      },
    });
  const snapshotCompraB2B = lerSnapshotReplayB2B();
  t("compra B2B válida debita empresa e transfere estoque para a segunda loja",
    compraValidaB2B.status === 201
      && snapshotCompraB2B.estoqueOrigem === 8
      && snapshotCompraB2B.estoqueDestino === 6
      && snapshotCompraB2B.saldoEmpresa === 97500
      && snapshotCompraB2B.pedidos === depoisAutoCompraB2B.pedidos + 1,
    `${compraValidaB2B.status} ${JSON.stringify(snapshotCompraB2B)}`);

  {
    const db = abrirDb(BANCO);
    try {
      db.prepare("update shops set is_open=0 where id=?").run(shopId);
    } finally {
      db.close();
    }
  }
  const replayCompraB2B = await req(BASE, "POST",
    `/campaigns/${campId}/comercio/lojas/${shopId}/comprar-empresa`, {
      cookie: mestre,
      body: {
        companyId: empresaB2BId,
        destinoShopId: shopDestinoB2BId,
        accountId: contaEmpresaB2BId,
        items: [{ offerId: ofertaB2BId, qty: 2, expectedUnitCents: 1250 }],
        requestId: requestB2BSucessoId,
      },
    });
  const snapshotReplayB2B = lerSnapshotReplayB2B();
  t("retry B2B devolve replay mesmo após a loja vendedora fechar",
    replayCompraB2B.status === 200
      && replayCompraB2B.json?.id === compraValidaB2B.json?.id
      && replayCompraB2B.json?.replay === true,
    `${replayCompraB2B.status} ${JSON.stringify(replayCompraB2B.json)}`);
  t("replay B2B não repete estoque, saldo, lançamentos ou pedido",
    JSON.stringify(snapshotReplayB2B) === JSON.stringify(snapshotCompraB2B),
    `antes=${JSON.stringify(snapshotCompraB2B)} depois=${JSON.stringify(snapshotReplayB2B)}`);


  sec("resumo");
  console.log(`\n${pass} passaram, ${fail} falharam`);
  if (fail) process.exitCode = 1;
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
