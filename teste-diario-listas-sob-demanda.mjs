#!/usr/bin/env node
// Regressão estática do Diário: a leitura de anotações não deve baixar
// personagens, participantes e arquivos da campanha até o fluxo que usa cada lista.
import { readFileSync } from "node:fs";

const src = readFileSync("site/src/paginas/Diario.tsx", "utf8");
const apiSrc = readFileSync("site/src/api.ts", "utf8");
const regrasSrc = readFileSync("servidor/src/routes/regras.ts", "utf8");
const notasRouteSrc = readFileSync("servidor/src/routes/anotacoes.ts", "utf8");
const arquivosRouteSrc = readFileSync("servidor/src/routes/arquivos.ts", "utf8");
const campanhasRouteSrc = readFileSync("servidor/src/routes/campanhas.ts", "utf8");
const arquivosUiSrc = readFileSync("site/src/paginas/Arquivos.tsx", "utf8");
const regrasLibSrc = readFileSync("servidor/src/lib/regras.ts", "utf8");
const patrimonioSrc = readFileSync("site/src/paginas/Patrimonio.tsx", "utf8");
const mesaSrc = readFileSync("site/src/paginas/Mesa.tsx", "utf8");
const ciSrc = readFileSync(".github/workflows/ci.yml", "utf8");
const marcadorEfeito = "// Dados auxiliares pertencem à campanha atual";
const posMarcador = src.indexOf(marcadorEfeito);
const inicio = posMarcador >= 0 ? src.lastIndexOf("  useEffect(() => {", posMarcador) : -1;
const fimMarcador = "  }, [campaignId, papel]);";
const fim = posMarcador >= 0 ? src.indexOf(fimMarcador, posMarcador) : -1;
if (inicio < 0 || fim < 0) {
  console.error("FALHOU: não foi possível localizar o efeito de inicialização do Diário");
  process.exit(1);
}
const efeitoInicial = src.slice(inicio, fim);

const checks = [
  ["abertura do Diário não busca personagens", !efeitoInicial.includes("listarPersonagens")],
  ["abertura do Diário não busca participantes", !efeitoInicial.includes("listarMembros")],
  ["abertura do Diário não busca arquivos", !efeitoInicial.includes("listarArquivos")],
  ["personagens só são carregados ao abrir o editor do Diário", /if \(aba === "diario"\) void carregarPersonagens\(\)/.test(src)],
  ["participantes são carregados ao abrir anotação com destinatários selecionados", /if \(visibilidade === "selecionada"\) void carregarMembros\(false, n\?\.recipients \?\? \[\]\)/.test(src)],
  ["selecionar visibilidade individual busca participantes sob demanda", /if \(visibility === "selecionada"\) void carregarMembros\(false, form\.recipients\)/.test(src)],
  ["seletor do Diário não usa mais GET legado de todos os participantes", !src.includes("api.listarMembros(campaignId)") && src.includes("api.buscarMembros(campaignId")],
  ["seletor consulta somente membros ativos em páginas de 50", /limite: 50, offset, somenteAtivos: true/.test(src)],
  ["cada abertura do seletor atualiza a primeira página de membros ativos", (() => { const i = src.indexOf("const carregarMembros = useCallback"); const j = src.indexOf("const carregarArquivos = useCallback", i); const bloco = i >= 0 && j > i ? src.slice(i, j) : ""; return bloco.includes("api.buscarMembros(campaignId, { limite: 50, offset, somenteAtivos: true })") && bloco.includes("const base = anexar ? atuais.filter") && !bloco.includes("membrosCarregadosRef"); })()],
  ["IDs de destinatários previamente escolhidos são reconsultados por usuário sem exigir vínculo ativo", /api\.buscarMembros\(campaignId, \{ usuarios: usuariosParaResolver \}\)/.test(src)],
  ["reconsulta de destinatários substitui status antigo e remove registros não encontrados", /const selecionadosIds = new Set\(usuariosParaResolver\)/.test(src) && /atuais\.filter\(\(m\) => !selecionadosIds\.has\(m\.userId\)\)/.test(src) && /porUsuario\.set\(membro\.userId, membro\)/.test(src)],
  ["falha de consulta antiga de destinatários não sobrescreve estado da consulta nova", /catch \(e\) \{\s*if \(g === recursosGeracaoRef\.current && consulta === membrosConsultaGeracaoRef\.current\)/.test(src)],
  ["consulta de destinatários mais recente invalida respostas antigas", /const consulta = \+\+membrosConsultaGeracaoRef\.current/.test(src) && /consulta !== membrosConsultaGeracaoRef\.current/.test(src)], 
  ["destinatários inativos já selecionados continuam visíveis e podem ser removidos", /membros\s*\.filter\(\(m\) => m\.status === "ativo" \|\| form\.recipients\.includes\(m\.userId\)\)/.test(src) && /inativo — desmarque para remover/.test(src)],
  ["resultados combinados de página e IDs são deduplicados por userId", /const porUsuario = new Map(?:<string,\s*Membro>)?\(base\.map\(\(m\)(?:\s*:\s*\[string,\s*Membro\])?\s*=>\s*\[m\.userId,\s*m\]\)\)/.test(src) && /for \(const membro of recebidos\) porUsuario\.set\(membro\.userId, membro\)/.test(src)],
  ["seletor oferece carregar destinatários seguintes", /membrosTemMais &&[\s\S]*Carregar mais destinatários/.test(src)],
  ["regra de compartilhamento do jogador é consultada só ao abrir formulário", /if \(papel === "jogador"\) await carregarRegrasNotas\(\)/.test(src)],
  ["Diário usa a projeção de configuração em vez do catálogo completo", src.includes("api.obterConfigRegras(campaignId)") && !src.includes("api.obterRegras(campaignId)")],
  ["client consulta GET /regras/config com a configuração tipada", apiSrc.includes("obterConfigRegras: (cid: string) =>") && apiSrc.includes("ConfigRegrasLeitura") && apiSrc.includes("/campaigns/${cid}/regras/config")],
  ["GET /regras/config usa a leitura SQL leve do ruleset ativo", (() => { const i = regrasSrc.indexOf('regrasRouter.get("/config"'); const j = regrasSrc.indexOf('regrasRouter.put("/config"', i); const bloco = i >= 0 && j > i ? regrasSrc.slice(i, j) : ""; const h = regrasLibSrc.indexOf("export async function carregarConfigRegras("); const f = regrasLibSrc.indexOf("\n}", h); const helper = h >= 0 && f > h ? regrasLibSrc.slice(h, f) : ""; return bloco.includes("carregarConfigRegras(req.params.campaignId)") && bloco.includes("res.json({ config });") && helper.includes(".select({ config: ruleSets.config })") && helper.includes("eq(ruleSets.isActive, true)"); })()],
  ["GET /regras/config não carrega rule_definitions nem cria ruleset", (() => { const h = regrasLibSrc.indexOf("export async function carregarConfigRegras("); const f = regrasLibSrc.indexOf("\n}", h); const helper = h >= 0 && f > h ? regrasLibSrc.slice(h, f) : ""; return !!helper && !helper.includes("ruleDefinitions") && !helper.includes("insert(") && helper.includes("projetarConfigRegrasLeitura(rs?.config)"); })()],
  ["carregador completo e projeção leve compartilham a mesma normalização", regrasLibSrc.includes("export function normalizarConfigRegras(") && regrasLibSrc.includes("return projetarConfigRegrasLeitura(rs?.config);") && regrasLibSrc.includes("const config = normalizarConfigRegras(rs.config);")],
  ["projeção HTTP retorna só os grupos consumidos pelas três telas", (() => { const i = regrasLibSrc.indexOf("export function projetarConfigRegrasLeitura("); const j = regrasLibSrc.indexOf("\nexport async function carregarConfigRegrasCompleta(", i); const bloco = i >= 0 && j > i ? regrasLibSrc.slice(i, j) : ""; return !!bloco && bloco.includes("return {") && ["notas:", "dados:", "patrimonio:", "financeiro:", "arquivos:"].every((grupo) => bloco.includes(grupo)) && !["pontos:", "internet:"].some((grupo) => bloco.includes(grupo)); })()],
  ["rotas do Diário não carregam catálogo completo para regras de compartilhamento", notasRouteSrc.includes("carregarConfigRegras(cid)") && !notasRouteSrc.includes("carregarRegras(")],
  ["as três rotas de Arquivos usam configuração leve e não carregam catálogo completo", arquivosRouteSrc.split("carregarConfigRegras(cid)").length === 4 && !arquivosRouteSrc.includes("carregarRegras(")],
  ["falha nas pastas ou moderação não apaga arquivos válidos da Biblioteca", /Promise\.allSettled\(\[[\s\S]*resultadoArquivos\.status === "rejected"[\s\S]*setArquivos\(a\.arquivos\)[\s\S]*resultadoPastas\.status === "fulfilled"[\s\S]*resultadoPendentes\.status === "fulfilled"/.test(arquivosUiSrc)],
  ["Biblioteca mantém erros auxiliares visíveis sem descartar a lista principal", /falhasAuxiliares\.push\("Não foi possível carregar as pastas\."\)/.test(arquivosUiSrc) && /falhasAuxiliares\.push\("Não foi possível carregar a fila de moderação\."\)/.test(arquivosUiSrc) && /setErro\(falhasAuxiliares\.length \? falhasAuxiliares\.join\(" "\) : null\)/.test(arquivosUiSrc)],
  ["upload da Biblioteca não informa sucesso quando todos os arquivos falham", (() => { const i = arquivosUiSrc.indexOf("const enviar = async"); const j = arquivosUiSrc.indexOf("const salvarPasta", i); const bloco = i >= 0 && j > i ? arquivosUiSrc.slice(i, j) : ""; const inicioFalhas = bloco.indexOf("if (falhas.length)"); const fimFalhas = bloco.indexOf("} else {", inicioFalhas); const ramoFalhas = inicioFalhas >= 0 && fimFalhas > inicioFalhas ? bloco.slice(inicioFalhas, fimFalhas) : ""; return bloco.includes("const falhas: string[] = []") && inicioFalhas >= 0 && ramoFalhas.includes("setErro((atual) => atual ?") && ramoFalhas.includes("if (enviados > 0) setMsg") && !ramoFalhas.includes('setMsg("Envio concluído.")'); })()],
  ["upload parcial da Biblioteca informa quantidade enviada e falhas", /falhas\.slice\(0, 5\)/.test(arquivosUiSrc) && /falhas\.length > 5/.test(arquivosUiSrc) && /\$\{falhas\.length\} falharam/.test(arquivosUiSrc)],
  ["Biblioteca só mostra sucesso completo quando nenhum upload falhou", (() => { const i = arquivosUiSrc.indexOf("const enviar = async"); const j = arquivosUiSrc.indexOf("const salvarPasta", i); const bloco = i >= 0 && j > i ? arquivosUiSrc.slice(i, j) : ""; return /if \(falhas\.length\)[\s\S]*if \(enviados > 0\) setMsg[\s\S]*else \{\s*setMsg\("Envio concluído\."\)/.test(bloco); })()],
  ["upload parcial preserva erro da recarga e informa falhas por arquivo", (() => { const i = arquivosUiSrc.indexOf("const enviar = async"); const j = arquivosUiSrc.indexOf("const salvarPasta", i); const bloco = i >= 0 && j > i ? arquivosUiSrc.slice(i, j) : ""; return bloco.includes("setErro((atual) => atual ? `${atual} ${erroUpload}` : erroUpload)") && bloco.includes("const erroUpload =") && bloco.includes("falhas.slice(0, 5)") && !/await carregar\(\);[\s\S]*setErro\(null\)/.test(bloco); })()],
  ["upload totalmente falho não anuncia mensagem de sucesso", (() => { const i = arquivosUiSrc.indexOf("const enviar = async"); const j = arquivosUiSrc.indexOf("const salvarPasta", i); const bloco = i >= 0 && j > i ? arquivosUiSrc.slice(i, j) : ""; return /if \(falhas\.length\)[\s\S]*if \(enviados > 0\) setMsg/.test(bloco) && /else \{\s*setMsg\("Envio concluído\."\)/.test(bloco); })()],
  ["Biblioteca só anuncia estado vazio após carga bem-sucedida", /!carregando && !erro && !filtrados\.length/.test(arquivosUiSrc)],
  ["catálogo de mapas usa busca Unicode sem distinção de maiúsculas acentuadas", (() => { const i = arquivosRouteSrc.indexOf('arquivosRouter.get("/mapas"'); const j = arquivosRouteSrc.indexOf('arquivosRouter.get("/:fileId"', i); const bloco = i >= 0 && j > i ? arquivosRouteSrc.slice(i, j) : ""; return bloco.includes("busca.toLowerCase()") && bloco.includes("textoArquivoParaBuscaSql(files.displayName)") && bloco.includes("textoArquivoParaBuscaSql(files.fileName)") && !bloco.includes("sql`${files.displayName} LIKE"); })()],
  ["busca paginada de membros faz case-folding Unicode e escapa curingas SQL", (() => { const i = campanhasRouteSrc.indexOf('campanhasRouter.get("/:campaignId/members"'); const j = campanhasRouteSrc.indexOf("const rows = await db.select", i); const bloco = i >= 0 && j > i ? campanhasRouteSrc.slice(i, j) : ""; return bloco.includes("textoUsuarioParaBuscaSql(users.displayName)") && bloco.includes("textoUsuarioParaBuscaSql(users.username)") && bloco.includes("busca.toLowerCase().replace(/[\\\\%_]/g") && bloco.includes("ESCAPE") && !bloco.includes("like(users.displayName"); })()],
  ["Biblioteca normaliza espaços herdados em categoria antes de filtrar", arquivosRouteSrc.includes("trim(coalesce(${files.category}, '')) = ${categoria}") && !arquivosRouteSrc.includes("eq(files.category, categoria)")],
  ["Biblioteca confia nos filtros aplicados antes do cursor no servidor", /const filtrados = arquivos;/.test(arquivosUiSrc) && !/const filtrados = useMemo\(\(\) => arquivos\.filter/.test(arquivosUiSrc)],
  ["Biblioteca limpa a página antiga e carrega com spinner ao mudar filtros/cursor", /setArquivos\(\[\]\);\s*setCursorArquivos\(null\);\s*setCarregando\(true\);\s*setErro\(null\);/.test(arquivosUiSrc) && /\[campaignId, pastaAtual, buscaAplicada, filtroCat\]/.test(arquivosUiSrc)],
  ["Dinheiro remonta ao trocar campanha/personagem e descarta caches financeiros e destinos PIX antigos", patrimonioSrc.includes('<Dinheiro key={`${campaignId}:${characterId}`} ')],
  ["Patrimônio usa config SQL leve para permissões", patrimonioSrc.includes("api.obterConfigRegras(campaignId)") && !patrimonioSrc.includes("api.obterRegras(campaignId)")],
  ["Mesa usa config SQL leve para o mínimo D10", mesaSrc.includes("api.obterConfigRegras(campaignId)") && !mesaSrc.includes("api.obterRegras(campaignId)")],
  ["restauração bloqueia a visão antiga e deixa a carga autoritativa para o ACK", (() => { const i = mesaSrc.indexOf("// Restauração da campanha invalida a visão anterior"); const j = mesaSrc.indexOf("// papel devolvido pela sincronização", i); const bloco = i >= 0 && j > i ? mesaSrc.slice(i, j) : ""; return bloco.includes("setEntradaFalhou(true)") && bloco.includes("setVisaoBloqueada(true)") && bloco.includes("setMensagens([])") && bloco.includes("setMembros([])") && bloco.includes("setPersonagens([])") && bloco.includes("personagensRef.current = [];") && bloco.includes("setSessaoAtual((atual) => ({ ...atual, vttState: null }))") && !bloco.includes("recarregarCompleta()") && /\}, \[restKey\]\);/.test(bloco); })()],
  ["recarregarCompleta depende do loader paginado de membros ativos", (() => { const i = mesaSrc.indexOf("const recarregarCompleta = useCallback"); const j = mesaSrc.indexOf("// Troca de sessão", i); const bloco = i >= 0 && j > i ? mesaSrc.slice(i, j) : ""; return /\}, \[campaignId, sessao\.id, reportarErro, carregarMembrosAtivos\]\);/.test(bloco); })()],
  ["Mesa consulta todos os membros ativos em páginas limitadas e sem GET legado", (() => { const i = mesaSrc.indexOf("const carregarMembrosAtivos = useCallback"); const j = mesaSrc.indexOf("// carga completa", i); const bloco = i >= 0 && j > i ? mesaSrc.slice(i, j) : ""; const carga = mesaSrc.slice(mesaSrc.indexOf("const recarregarCompleta = useCallback"), mesaSrc.indexOf("// Troca de sessão", mesaSrc.indexOf("const recarregarCompleta = useCallback"))); return bloco.includes("api.buscarMembros(campaignId") && bloco.includes("limite: 50, offset, somenteAtivos: true") && bloco.includes("offset += pagina.membros.length") && !carga.includes("api.listarMembros(campaignId)") && carga.includes("setMembros(mem);"); })()],
  ["campanha:restaurada invalida a MesaView sincronicamente antes da consulta de sessões", (() => { const i = mesaSrc.indexOf("const aoRestaurada ="); const j = mesaSrc.indexOf('socket.on("campanha:restaurada"', i); const bloco = i >= 0 && j > i ? mesaSrc.slice(i, j) : ""; const invalida = bloco.indexOf("flushSync(() => setRestKey((k) => k + 1));"); const consulta = bloco.indexOf("void carregar()"); return invalida >= 0 && consulta > invalida && !/if \(lista\)[\s\S]*setRestKey/.test(bloco); })()],
  ["a primeira renderização após restKey já bloqueia a MesaView antes dos efeitos", mesaSrc.includes("const restKeyAplicadoRef = useRef(restKey);") && /sessaoEstadoRef\.current !== sessao\.id \|\| entradaFalhou \|\| restKey > restKeyAplicadoRef\.current/.test(mesaSrc) && /restKeyAplicadoRef\.current = restKey;\s*setEntradaFalhou\(false\);/.test(mesaSrc)],
  ["aviso da restauração prevalece sobre erro anterior até o ACK", /restKey > restKeyAplicadoRef\.current\s*\?\s*<p className="erro">Campanha restaurada — validando novamente o acesso à mesa…<\/p>\s*:\s*erro\s*\?/.test(mesaSrc)],
  ["somente ACK bem-sucedido de mesa:entrar libera a visão pós-restore", (() => { const i = mesaSrc.indexOf("if (r?.ok) {"); const j = mesaSrc.indexOf("} else {", i); const bloco = i >= 0 && j > i ? mesaSrc.slice(i, j) : ""; return bloco.includes("restKeyAplicadoRef.current = restKey;") && bloco.includes("setEntradaFalhou(false);") && bloco.includes("setVisaoBloqueada(false);") && bloco.includes("setErro(null);") && bloco.includes("recarregarCompleta();"); })()],
  ["Mesa não duplica carga antes e depois do ACK mesa:entrar", !mesaSrc.includes("useEffect(() => { recarregarCompleta(); }, [recarregarCompleta]);") && /if \(r\?\.ok\) \{[\s\S]*recarregarCompleta\(\);/.test(mesaSrc)],
  ["Mesa não consulta lista de personagens quando o papel confirmado é espectador", /papelRef\.current === "espectador"\s*\?\s*Promise\.resolve\(\{ personagens: \[\] as PersonagemResumo\[\] \}\)\s*:\s*api\.listarPersonagens\(campaignId\)/.test(mesaSrc)],
  ["suite unitária testa defaults, flags explícitas e compatibilidade dos dispositivos", readFileSync("servidor/testes/regras-config.test.ts", "utf8").includes("normalizarConfigRegras") && readFileSync("servidor/testes/regras-config.test.ts", "utf8").includes("telefone_rugged")],
  ["CI executa a suite unitária de normalização de regras", ciSrc.includes("npx tsx --test servidor/testes/regras-config.test.ts")],
  ["formulário usa o valor recém-buscado da regra, sem depender de render intermediário", /jogadorCompartilhaRef\.current = permitido/.test(src) && /papel === "jogador" && !jogadorCompartilhaRef\.current/.test(src)],
  ["resposta de regras de campanha anterior é descartada", /if \(g !== recursosGeracaoRef\.current\) return;/.test(src)],
  ["abertura de formulário antigo é descartada após troca de campanha", /const g = recursosGeracaoRef\.current;[\s\S]*if \(g !== recursosGeracaoRef\.current\) return;/.test(src) && /preparandoFormularioRef\.current = false;\s*setPreparandoFormulario\(false\);/.test(src)],
  ["falha ao ler configuração não bloqueia abrir o formulário", /catch \{\s*\/\/ Mantém o comportamento anterior:[\s\S]*jogadorCompartilhaRef\.current = true;/.test(src)],
  ["Diário mantém anexos lazy e só ativa a sincronização após cache/carga", /if \(!arquivosCarregadosRef\.current && !arquivosCarregandoRef\.current\) return;/.test(src) && /useSincronizacaoCampanha\(\["arquivos:atualizados"\]/.test(src)],
  ["evento de arquivo durante carga pendente provoca uma segunda consulta após a resposta antiga", /arquivosRecarregarPendenteRef\.current = true;[\s\S]*const recarregar = arquivosRecarregarPendenteRef\.current;[\s\S]*if \(recarregar\)[\s\S]*void carregarArquivos\(true\)/.test(src)],
  ["evento de arquivo atualiza cache já carregado sem esperar abrir outro seletor", /arquivosCarregadosRef\.current = false;\s*void carregarArquivos\(true\);/.test(src)],
  ["paginação anexada do Diário também processa evento de invalidação pendente", /const carregarMaisArquivos = useCallback[\s\S]*const recarregar = arquivosRecarregarPendenteRef\.current;[\s\S]*if \(recarregar\)[\s\S]*void carregarArquivos\(true\);/.test(src)],
  ["arquivos só são carregados ao acionar Anexar", /if \(proximo\) void carregarArquivos\(\)/.test(src)],
  ["seletor de anexo fica bloqueado durante o carregamento", /<select autoFocus value="" disabled=\{carregandoArquivos\}/.test(src)],
  ["carregamentos auxiliares são protegidos contra chamadas concorrentes", /personagensCarregandoRef\.current/.test(src) && /membrosCarregandoRef\.current/.test(src) && /arquivosCarregandoRef\.current/.test(src)],
];

let falhas = 0;
for (const [nome, ok] of checks) {
  if (ok) console.log("  ok", nome);
  else { console.log("  FALHOU", nome); falhas++; }
}
console.log(`Diário sob demanda: ${checks.length - falhas} aprovadas; ${falhas} falhas.`);
if (falhas) process.exitCode = 1;
