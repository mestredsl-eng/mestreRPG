#!/usr/bin/env node
// Regressão estática da Issue #165: a UI de Patrimônio deve usar as permissões
// granulares já carregadas de /regras, não uma configuração financeira parcial
// obtida de /financeiro. O enforcement real continua no backend; este teste
// evita que a UI volte a exibir ações sem a permissão correspondente ou volte
// ao estado fail-open durante o carregamento das regras.
import { readFileSync } from "node:fs";

const src = readFileSync("site/src/paginas/Patrimonio.tsx", "utf8");
const diario = readFileSync("site/src/paginas/Diario.tsx", "utf8");
const apiSrc = readFileSync("site/src/api.ts", "utf8");
const patrimonioRouteSrc = readFileSync("servidor/src/routes/patrimonio.ts", "utf8");
const checks = [
  ["permissoes inicia null (fail-closed no carregamento)", /useState<PermissoesPatrimonio \| null>\(null\)/],
  ["escuta regras:atualizadas", /socket\.on\("regras:atualizadas", aoRegras\)/],
  ["refetch de permissões via carregarPermissoes", /const aoRegras = \(\) => void carregarPermissoes\(\)/],
  ["remove listener regras:atualizadas no cleanup", /socket\.off\("regras:atualizadas", aoRegras\)/],
  ["fail-closed durante refetch (null antes do fetch)", /setPermissoes\(null\)/],
  ["compra/venda usa permissoes.compraVenda", /permissoes\?\.compraVenda === true/],
  ["estorno usa permissoes.compraVenda", /!somenteLeitura && \(souMestre \|\| permissoes\?\.compraVenda === true\) &&/],
  ["não usa fallback antigo de jogadorCompraVenda", !src.includes("fin?.config.jogadorCompraVenda") && !src.includes("cfg.jogadorCompraVenda")],
  ["adiciona itens gateado", /podeAdicionar = souMestre \|\| permissoes\?\.adicionaItens === true/],
  ["remove itens gateado", /podeRemover = souMestre \|\| permissoes\?\.removeItens === true/],
  ["equipamentos gateado", /permissoes\?\.editaEquipamentos === true/],
  ["veículos gateado", /permissoes\?\.editaVeiculos === true/],
  ["criar contas gateado", /permissoes\?\.criaContas === true/],
  ["pix gateado", /permissoes\?\.pix === true/],
  ["transferência item filtra destino por adicionaItens (ehEu)", /p\.id !== proprioId && \(podeReceberDeOutros \|\| p\.ehEu\)/],
  ["não carrega população completa ao abrir Inventário", !/api\.listarPersonagens\(campaignId\)\.catch/.test(src)],
  ["destinos de transferência são buscados por página limitada", /limite: 50/.test(src) && /cursorDestinos/.test(src)],
  ["destinos de transferência aceitam busca server-side", /q: buscaDestino\.trim\(\)/.test(src)],
  ["PIX não corta destinos após filtrar o personagem atual", !/pagina\.personagens\.filter\(\(p\) => p\.id !== characterId\)\.slice\(0, 10\)/.test(src)],
  ["PIX consulta todas as até 11 pessoas válidas da página antes de avançar o cursor", (() => { const i = src.indexOf("const buscarContasDaPagina"); const j = src.indexOf("\n  };", i); const bloco = i >= 0 && j > i ? src.slice(i, j) : ""; return /personagens\s*\.filter\(\(p\) => p\.id !== characterId\)\s*\.map\(async \(p\)/.test(bloco) && !/\.slice\(0,\s*10\)/.test(bloco); })()],
  ["consulta auxiliar de PIX usa páginas limitadas com cursor", /api\.listarPersonagens\(campaignId, false, \{ limite: 11 \}\)/.test(src) && /setCursorOutros\(pagina\.nextCursor\)/.test(src) && /const carregarMaisDestinos = async/.test(src) && /limite: 11, cursor/.test(src)],
  ["PIX oferece continuação de destinatários sem consulta global", /Carregar mais destinatários PIX/.test(src) && /cursorOutros/.test(src)],
  ["Diário consulta apenas personagens jogadores para não-Mestre", /tipo: "jogador"/.test(diario) && /limite: 100/.test(diario)],
  ["Diário oferece continuação paginada de personagens", /carregarMaisPersonagens/.test(diario) && /cursorPersonagens/.test(diario)],
  ["NovaConta esconde saldo/limite sem compraVenda", /podeDefinirValor && \(\s*<input placeholder="Saldo inicial"/],
  ["nenhum acesso direto a permissoes sem optional chaining", !/permissoes\.(adicionaItens|removeItens|editaEquipamentos|editaVeiculos|criaContas|compraVenda|pix)\b/.test(src)],
  ["inventário inicial limita a 50 itens", /listarInventarioPagina\(characterId, \{ limite: 50, offset: 0 \}\)/.test(src)],
  ["busca/paginação do Inventário não repete consultas ao Acervo, categorias ou requisitos", (() => { const i = src.indexOf("const carregar = useCallback", src.indexOf("function Inventario(")); const j = src.indexOf("const carregarMaisInventario", i); const bloco = i >= 0 && j > i ? src.slice(i, j) : ""; return bloco.includes("api.listarInventarioPagina") && !bloco.includes("api.listarAcervoItens") && !bloco.includes("api.listarCategoriasCatalogo") && !bloco.includes("api.listarRequisitosPatrimonio"); })()],
  ["Acervo e categorias carregam somente quando campanha muda", /const carregarAuxiliares = useCallback/.test(src) && /api\.listarAcervoItens\(campaignId\)/.test(src) && /api\.listarCategoriasCatalogo\(campaignId\)/.test(src) && /\[carregarAuxiliares, pausado\]/.test(src)],
  ["aquisição de item do Acervo falha fechada enquanto disponibilidade não foi carregada ou está negada", /novo\.regra && !dispDe\(novo\.regra\)\?\.ok/.test(src)],
  ["requisitos do personagem carregam separados da paginação do inventário", /const carregarRequisitos = useCallback/.test(src) && /api\.listarRequisitosPatrimonio\(characterId\)/.test(src) && /\[carregarRequisitos, pausado\]/.test(src)],
  ["filtro de busca e categoria é aplicado na consulta SQL antes da paginação", (() => { const i = patrimonioRouteSrc.indexOf('patrimonioRouter.get("/inventario"'); const j = patrimonioRouteSrc.indexOf('/** POST /api/characters/:id/inventario */', i); const bloco = i >= 0 && j > i ? patrimonioRouteSrc.slice(i, j) : ""; const q = bloco.indexOf("filtros.push(sql`"); const cat = bloco.indexOf("trim(coalesce("); const page = bloco.indexOf(".limit(limite + 1)"); return q >= 0 && cat > q && page > cat && bloco.includes("instr(lower(coalesce(${inventoryEntries.name}") && bloco.includes("inventoryEntries.description"); })()],
  ["filtro de categoria normaliza espaços com trim no SQL", patrimonioRouteSrc.includes("trim(coalesce(") && patrimonioRouteSrc.includes("= ${categoria}")],
  ["peso mostrado no Inventário continua sendo o peso total, mesmo com busca/categoria", (() => { const i = patrimonioRouteSrc.indexOf('patrimonioRouter.get("/inventario"'); const j = patrimonioRouteSrc.indexOf('/** POST /api/characters/:id/inventario */', i); const bloco = i >= 0 && j > i ? patrimonioRouteSrc.slice(i, j) : ""; const peso = bloco.slice(bloco.indexOf("const pesoTotal =", bloco.indexOf("const categorias =")), bloco.indexOf("const temMais =", bloco.indexOf("const categorias ="))); return bloco.includes("const filtroPersonagem = eq(inventoryEntries.characterId") && peso.includes(".where(filtroPersonagem)") && !peso.includes(".where(filtro)"); })()],
  ["categorias do inventário vêm do personagem inteiro, não apenas da página atual", (() => { const i = patrimonioRouteSrc.indexOf('patrimonioRouter.get("/inventario"'); const j = patrimonioRouteSrc.indexOf('/** POST /api/characters/:id/inventario */', i); const bloco = i >= 0 && j > i ? patrimonioRouteSrc.slice(i, j) : ""; return bloco.includes("selectDistinct({ categoria: inventoryEntries.category })") && bloco.includes(".where(eq(inventoryEntries.characterId, a.personagem.id))") && bloco.includes("categorias,"); })()],
  ["API envia q e categoria e declara categorias na resposta paginada", (() => { const i = apiSrc.indexOf("listarInventarioPagina:"); const j = apiSrc.indexOf("adicionarItem:", i); const bloco = i >= 0 && j > i ? apiSrc.slice(i, j) : ""; return bloco.includes("q?: string; categoria?: string") && bloco.includes('params.set("q", opcoes.q)') && bloco.includes('params.set("categoria", opcoes.categoria)') && bloco.includes("categorias: string[]"); })()],
  ["Inventário usa filtros server-side e não filtra somente os itens já carregados", (() => { const i = src.indexOf("function Inventario("); const j = src.indexOf("// ================= EQUIPAMENTOS =================", i); const bloco = i >= 0 && j > i ? src.slice(i, j) : ""; return bloco.includes("const visiveis = itens;") && /q: buscaAplicada \|\| undefined, categoria: filtroCat \|\| undefined/.test(bloco) && !/const visiveis = itens\.filter\(/.test(bloco); })()],
  ["busca do Inventário aplica debounce e invalida página anterior imediatamente", /setTimeout\(\(\) => setBuscaAplicada\(busca\.trim\(\)\), 250\)/.test(src) && /geracaoInventario\.current \+= 1; setItens\(\[\]\); setOffsetInventario\(0\)/.test(src)],
  ["páginas seguintes preservam os filtros server-side", (() => { const i = src.indexOf("const carregarMaisInventario = useCallback"); const j = src.indexOf("}, [characterId, offsetInventario", i); const bloco = i >= 0 && j > i ? src.slice(i, j) : ""; return bloco.includes("q: buscaAplicada || undefined") && bloco.includes("categoria: filtroCat || undefined"); })()],
  ["falha na primeira página do inventário não é mostrada como inventário vazio e oferece retry", /erroInventario && \([\s\S]*Tentar carregar inventário novamente[\s\S]*carregar\(\)/.test(src) && /setErroInventario\(e instanceof Error/.test(src)],
  ["inventário só mostra vazio após resposta bem-sucedida", /!carregandoInventario && !erroInventario && visiveis\.length === 0/.test(src)],
  ["inventário pausado não exibe spinner nem ação de retry", /!pausado && carregandoInventario && itens\.length === 0/.test(src) && /!pausado && erroInventario &&/.test(src)],
  ["inventário mantém continuação paginada", /Carregar mais 50 itens/.test(src) && /pagina\.paginacao\.temMais/.test(src)],
  ["recarga da primeira página incrementa a geração e invalida appends pendentes", (() => { const i = src.indexOf("const carregar = useCallback(async () => {", src.indexOf("function Inventario(")); const j = src.indexOf("const abrirCompra", i); const bloco = i >= 0 && j > i ? src.slice(i, j) : ""; return bloco.includes("const geracao = ++geracaoInventario.current") && bloco.includes("if (geracao !== geracaoInventario.current) return;") && bloco.includes("if (geracao === geracaoInventario.current) setCarregandoMaisInventario(false);"); })()],
  ["limpeza do Inventário invalida requisições pendentes", /geracaoInventario\.current \+= 1;[\s\S]{0,130}recarregarRef\.fn === carregar/.test(src)],
  ["inventário inicial consulta Acervo sem catálogo completo", /listarAcervoItens\(campaignId\)/.test(src) && /listarCategoriasCatalogo\(campaignId\)/.test(src)],
  ["Inventário busca somente configuração e contas, sem baixar o extrato financeiro", (() => { const i = src.indexOf("// ================= INVENTÁRIO ================="); const j = src.indexOf("// ================= DINHEIRO =================", i); const bloco = i >= 0 && j > i ? src.slice(i, j) : ""; return bloco.includes("api.obterContasFinanceiro(characterId)") && !bloco.includes("api.obterFinanceiro(characterId)"); })()],
  ["Inventário obtém slots sem baixar a lista completa de equipamentos", (() => { const i = src.indexOf("function Inventario("); const j = src.indexOf("// ================= EQUIPAMENTOS =================", i); const bloco = i >= 0 && j > i ? src.slice(i, j) : ""; return bloco.includes("api.listarSlotsEquipamento(characterId)") && !bloco.includes("api.listarEquipamentos(characterId)"); })()],
  ["endpoint de slots consulta apenas configuração, sem ler equipment_entries", (() => { const rota = readFileSync("servidor/src/routes/patrimonio.ts", "utf8"); const i = rota.indexOf('patrimonioRouter.get("/equipamentos/slots"'); const j = rota.indexOf('patrimonioRouter.get("/equipamentos"', i); const bloco = i >= 0 && j > i ? rota.slice(i, j) : ""; return bloco.includes("configPatrimonio(a.personagem.campaignId)") && bloco.includes("config.patrimonio.slotsEquipamento") && !bloco.includes("equipmentEntries"); })()],
  ["helper de configuração do Patrimônio não carrega catálogo de regras", (() => { const rota = readFileSync("servidor/src/routes/patrimonio.ts", "utf8"); const i = rota.indexOf("async function configPatrimonio("); const j = rota.indexOf("\n}", i); const bloco = i >= 0 && j > i ? rota.slice(i, j) : ""; const codigo = bloco.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ""); return codigo.includes("carregarConfigRegrasCompleta(campaignId)") && !codigo.includes("carregarRegras("); })()],
  ["leitura completa de config não cria ruleset nem consulta rule_definitions", (() => { const lib = readFileSync("servidor/src/lib/regras.ts", "utf8"); const i = lib.indexOf("export async function carregarConfigRegrasCompleta("); const j = lib.indexOf("\n}", i); const bloco = i >= 0 && j > i ? lib.slice(i, j) : ""; return bloco.includes("normalizarConfigRegras(rs?.config)") && bloco.includes("ruleSets.config") && !bloco.includes("ruleDefinitions") && !bloco.includes("insert("); })()],
  ["aba Dinheiro preserva consulta completa para exibir o histórico", (() => { const i = src.indexOf("// ================= DINHEIRO ================="); const bloco = i >= 0 ? src.slice(i) : ""; return bloco.includes("api.obterFinanceiro(characterId)") && bloco.includes("fin.historico.map"); })()],
  ["categorias do catálogo excluem templates inativos no SQL", (() => { const rota = readFileSync("servidor/src/routes/catalogo.ts", "utf8"); const i = rota.indexOf('catalogoRouter.get("/categorias"'); const bloco = i >= 0 ? rota.slice(i, i + 700) : ""; return bloco.includes("selectDistinct({ category: itemTemplates.category })") && bloco.includes("eq(itemTemplates.isActive, true)") && bloco.includes("eq(itemTemplates.campaignId, req.params.campaignId)") && !bloco.includes("new Set"); })()],
  ["catálogo completo só é carregado no fluxo de compra sob demanda", /const abrirCompra = useCallback\(async \(\) =>/.test(src) && /onClick=\{\(\) => void abrirCompra\(\)\}/.test(src)],
  ["transferência de item pesquisa personagens sob demanda em páginas de 50", /function TransferirButton\(\{ item, campaignId/.test(src) && /limite: 50/.test(src) && /Buscar personagem/.test(src)],
  ["PIX não busca personagens na carga inicial de Dinheiro", /const carregar = useCallback\(async \(\) => \{\s*try \{\s*setFin\(await api\.obterFinanceiro\(characterId\)\);/.test(src)],
  ["destinos PIX são carregados ao abrir e detalhes financeiros em paralelo", /api\.listarPersonagens\(campaignId, false, \{ limite: 11 \}\)/.test(src) && /buscarContasDaPagina\(pagina\.personagens, geracao\)/.test(src) && /Promise\.all\(personagens[\s\S]{0,100}map\(async \(p\)/.test(src) && /api\.obterContasFinanceiro/.test(src)],
  ["busca de destinatários invalida opções e cursor antigos", /setBuscaDestino\(e\.target\.value\);[\s\S]{0,120}setCursorDestinos\(null\)/],
  ["respostas antigas da busca de transferência não sobrescrevem consulta nova", /geracaoDestinos\.current \+= 1;[\s\S]{0,220}setCarregandoDestinos\(false\)/.test(src) && /if \(geracao !== geracaoDestinos\.current\) return;/.test(src) && /if \(geracao === geracaoDestinos\.current\) setCarregandoDestinos\(false\);/.test(src) && /invalidarBuscaDestinos/.test(src)],
];
let falhas = 0;
for (const [nome, ok] of checks) {
  if (ok instanceof RegExp ? ok.test(src) : ok) console.log("  ok", nome);
  else { console.log("  FALHOU", nome); falhas++; }
}
if (falhas) process.exit(1);
console.log(`${checks.length} verificações, 0 falhas`);
