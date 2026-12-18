#!/usr/bin/env node
// Regressões de concorrência das listas paginadas da Internet.
// Uma atualização em tempo real ou após checkout deve invalidar páginas
// pendentes de uma fotografia anterior, sem sobrescrever o cursor atual.
import { readFileSync } from "node:fs";

const src = readFileSync("site/src/paginas/Internet.tsx", "utf8");
const internetUiSrc = src;
const inicioLojas = src.indexOf("const carregarLojas = useCallback(async");
const fimLojas = src.indexOf("\n  }, [campaignId, characterId, tratarErroLeitura]);", inicioLojas);
const lojas = inicioLojas >= 0 && fimLojas > inicioLojas
  ? src.slice(inicioLojas, fimLojas)
  : "";
const inicioGestao = src.indexOf("function GestaoLoja(");
const inicioOfertas = src.indexOf("const carregarOfertas = async", inicioGestao);
const fimOfertas = src.indexOf("\n  const carregarCatalogo", inicioOfertas);
const ofertas = inicioOfertas >= 0 && fimOfertas > inicioOfertas
  ? src.slice(inicioOfertas, fimOfertas)
  : "";
const efeitoGestao = src.slice(inicioGestao);
const inicioVenda = src.indexOf("const carregarVenda = useCallback(async");
const fimVenda = src.indexOf("\n  }, [characterId, tratarErroLeitura]);", inicioVenda);
const carregarVenda = inicioVenda >= 0 && fimVenda > inicioVenda
  ? src.slice(inicioVenda, fimVenda)
  : "";

const checks = [
  ["lista principal de lojas usa geração própria", src.includes("const lojasGeracao = useRef(0)")],
  ["recarga da primeira página invalida páginas antigas de lojas", /const geracao = anexar \? lojasGeracao\.current : \+\+lojasGeracao\.current/.test(lojas)],
  ["resposta antiga de lojas é descartada antes de alterar estado", /if \(geracao !== lojasGeracao\.current\) return;[\s\S]*setLojas\(/.test(lojas)],
  ["falha e spinner de lojas respeitam somente a geração vigente", /if \(geracao === lojasGeracao\.current\) \{\s*setErroLojas\(e instanceof Error[\s\S]*setErroLojasAnexar\(anexar\);\s*tratarErroLeitura\(e, "Erro ao carregar lojas"\);\s*\}/.test(lojas) && /if \(geracao === lojasGeracao\.current && anexar\) setCarregandoMaisLojas\(false\)/.test(lojas)],
  ["páginas de lojas anexadas eliminam IDs já recebidos", /const existentes = new Set\(\(atuais \?\? \[\]\)\.map\(\(loja\) => loja\.id\)\)/.test(lojas)],
  ["gestão da loja usa geração própria para as ofertas", /const ofertasGestaoGeracao = useRef\(0\)/.test(efeitoGestao)],
  ["recarga de ofertas invalida respostas de páginas anteriores", /const geracao = anexar \? ofertasGestaoGeracao\.current : \+\+ofertasGestaoGeracao\.current/.test(ofertas) && /if \(geracao !== ofertasGestaoGeracao\.current\) return;/.test(ofertas)],
  ["páginas de ofertas anexadas eliminam IDs duplicados", /const ids = new Set\(atuais\.map\(\(oferta\) => oferta\.id\)\)/.test(ofertas)],
  ["seletor de venda recebe estado de paginação das lojas", /temMaisLojas=\{paginacaoLojas\.temMais\}/.test(src) && /carregandoMaisLojas=\{carregandoMaisLojas\}/.test(src)],
  ["seletor de venda permite carregar lojas posteriores", /temMaisLojas && \([\s\S]*onClick=\{aoCarregarMaisLojas\}[\s\S]*Carregar mais lojas/.test(src)],
  ["seletor de venda continua no cursor da próxima página", /aoCarregarMaisLojas=\{\(\) => void carregarLojas\(paginacaoLojas\.offset \+ paginacaoLojas\.limite, true\)\}/.test(src)],
  ["carga inicial da gestão invalida a geração anterior", /const geracao = \+\+ofertasGestaoGeracao\.current/.test(efeitoGestao) && /geracao === ofertasGestaoGeracao\.current/.test(efeitoGestao)],
  ["inventário e equipamentos de venda são tratados como dependências obrigatórias", /Promise\.allSettled\(\[[\s\S]*api\.listarInventarioPagina\(characterId, \{ limite: 50, offset: 0 \}\),[\s\S]*api\.listarEquipamentos\(characterId\)/.test(carregarVenda) && /invResult\.status === "rejected"/.test(carregarVenda) && /eqResult\.status === "rejected"/.test(carregarVenda) && /setErroVenda\(mensagem\)/.test(carregarVenda)],
  ["falha de contas não esconde inventário íntegro nem habilita checkout sem conta", /setVendaCarregada\(true\);[\s\S]*if \(finResult\.status === "fulfilled"\)/.test(carregarVenda) && /setContas\(\[\]\);[\s\S]*setErroContasVenda\(mensagem\)/.test(carregarVenda) && /disabled=\{enviando \|\| !shopIdEfetivo \|\| !accountIdEfetivo \|\| lojasAbertas\.length === 0\}/.test(src)],
  ["erro de contas no fluxo de venda tem recuperação sem recarregar inventário", /erroContas=\{erroContasVenda\}/.test(src) && /aoRecarregarContas=\{\(\) => void recarregarContasVenda\(\)\}/.test(src) && /Tentar carregar contas novamente/.test(src) && /const recarregarContasVenda = useCallback/.test(src)],
  ["conta selecionada é revalidada contra a lista atual após recarga", /const accountIdEfetivo = contas\.find\(\(conta\) => conta\.id === accountId\)\?\.id \?\? contas\[0\]\?\.id \?\? ""/.test(src)],
  ["loja selecionada precisa continuar aberta na lista atual", /const shopIdEfetivo = lojasAbertas\.find\(\(loja\) => loja\.id === shopId\)\?\.id \?\? lojasAbertas\[0\]\?\.id \?\? ""/.test(src)],
  ["checkout consulta os saldos atuais a cada abertura, sem cache compartilhado", /const carregarContasCheckout = useCallback\(async \(\) => \{[\s\S]*api\.obterContasFinanceiro\(characterId\)[\s\S]*return fin\.contas;[\s\S]*\}, \[characterId\]\)/.test(src) && !src.includes("if (contasCarregadas) return contas")],
  ["falha inicial da aba Vender mostra erro e permite tentar novamente", (() => { const i = src.indexOf('{aba === "vender" && ('); const j = src.indexOf('{aba === "pedidos" && (', i); const bloco = i >= 0 && j > i ? src.slice(i, j) : ""; return bloco.includes('itens === null ? (erroVenda ? (') && bloco.includes("Tentar carregar novamente") && bloco.includes("void carregarVenda()"); })()],
  ["Vitrine invalida checkout e refresh da loja ao desmontar", /vitrineMontadaRef\.current = false;[\s\S]*checkoutGeracao\.current \+= 1;[\s\S]*lojaGeracao\.current \+= 1;/.test(internetUiSrc)],
  ["checkout da Vitrine descarta resposta de conta antiga ou após voltar", /const geracao = \+\+checkoutGeracao\.current;[\s\S]*if \(!vitrineMontadaRef\.current \|\| geracao !== checkoutGeracao\.current\) return;[\s\S]*if \(vitrineMontadaRef\.current && geracao === checkoutGeracao\.current\) \{\s*setCarregandoContas\(false\)/.test(internetUiSrc)],
  ["botão voltar do checkout invalida a busca de contas em voo", /aoVoltar=\{\(\) => \{ checkoutGeracao\.current \+= 1; setOfertaSel\(null\); \}\}/.test(internetUiSrc)],
  ["atualização dos dados da loja descarta resposta após desmontagem ou refresh posterior", /const geracao = \+\+lojaGeracao\.current;[\s\S]*if \(!vitrineMontadaRef\.current \|\| geracao !== lojaGeracao\.current\) return;[\s\S]*if \(vitrineMontadaRef\.current && geracao === lojaGeracao\.current\)\s*\{\s*await carregarOfertas/.test(internetUiSrc)],
  ["vitrine invalida consultas de ofertas ao desmontar ou trocar categoria/loja", (() => { const i = src.indexOf("const carregarOfertas = useCallback(async"); const j = src.indexOf("const abrirCheckout =", i); const ofertas = i >= 0 && j > i ? src.slice(i, j) : ""; const e = src.indexOf("useEffect(() => {\n    vitrineMontadaRef.current = true;", i); const f = src.indexOf("const abrirCheckout =", e); const efeito = e >= 0 && f > e ? src.slice(e, f) : ""; return /\}, \[loja\.campaignId, loja\.id, characterId, categoriaFiltro\]\)/.test(ofertas) && efeito.includes("vitrineMontadaRef.current = false") && efeito.includes("ofertasGeracao.current += 1") && efeito.includes("}, [carregarOfertas]);"); })()],
  ["recibo preserva o nome da loja mesmo fora da primeira página da vitrine", /nomeLoja=\{pedidos\?\.find\(\(p\) => p\.id === recibo\.id\)\?\.shopName \?\? lojas\?\.find/.test(src)],
  ["somente o 403 internet_indisponivel aciona o gate; outras proibições aparecem como erro", /e instanceof ApiError && e\.status === 403 && e\.message === "internet_indisponivel"/.test(internetUiSrc) && /setErro\(e instanceof Error \? e\.message : fallback\)/.test(internetUiSrc)],
  ["Internet invalida todos os loaders ao desmontar", /gateGeracao\.current \+= 1;[\s\S]*contasCheckoutGeracao\.current \+= 1;[\s\S]*lojasGeracao\.current \+= 1;[\s\S]*pedidosGeracao\.current \+= 1;[\s\S]*inventarioGeracao\.current \+= 1;[\s\S]*reciboGeracao\.current \+= 1;/.test(internetUiSrc)],
  ["gate de elegibilidade descarta resposta de outro personagem ou página desmontada", /const geracao = \+\+gateGeracao\.current;[\s\S]*if \(geracao !== gateGeracao\.current\) return;[\s\S]*if \(geracao === gateGeracao\.current\) setGate\(\{ fase: "indisponivel"/.test(internetUiSrc)],
  ["checkout não sobrescreve contas após mudança de geração", /const geracao = \+\+contasCheckoutGeracao\.current;[\s\S]*if \(geracao !== contasCheckoutGeracao\.current\) return \[\];[\s\S]*setContas\(fin\.contas\)/.test(internetUiSrc)],
  ["falha ao carregar ofertas apresenta ação explícita de nova tentativa", /erroOfertas && \([\s\S]*Tentar carregar ofertas novamente[\s\S]*carregarOfertas\(0, false\)/.test(src)],
  ["erro de vitrine não é apresentado como lista vazia", /\) : erroOfertas \? null : ofertas\.length === 0 \?/.test(src)],
  ["falha inicial de lojas sai do carregamento e oferece nova tentativa", (() => { const i = src.indexOf("{erroLojas && ("); const j = src.indexOf("{lojas === null", i); const bloco = i >= 0 && j > i ? src.slice(i, j) : ""; return bloco.includes("Tentar carregar lojas novamente") && bloco.includes("erroLojasAnexar ? carregarLojas(") && /setErroLojas\(e instanceof Error/.test(lojas) && /setErroLojasAnexar\(anexar\)/.test(lojas); })()],
  ["retry de lojas repete a primeira página ou o append correto, sem saltar página", /setErroLojasAnexar\(anexar\)/.test(src) && /erroLojasAnexar \? carregarLojas\(paginacaoLojas\.offset \+ paginacaoLojas\.limite, true\) : carregarLojas\(0, false\)/.test(src)],
  ["falha inicial do histórico sai do carregamento e oferece nova tentativa", (() => { const i = src.indexOf("{erroPedidos && ("); const j = src.indexOf("{pedidos === null", i); const bloco = i >= 0 && j > i ? src.slice(i, j) : ""; return bloco.includes("Tentar carregar histórico novamente") && bloco.includes("erroPedidosAnexar ? carregarPedidos(") && /setErroPedidos\(e instanceof Error/.test(src) && /setErroPedidosAnexar\(anexar\)/.test(src); })()],
  ["retry do histórico repete a primeira página ou o append correto, sem saltar página", /setErroPedidosAnexar\(anexar\)/.test(src) && /erroPedidosAnexar \? carregarPedidos\(paginacaoPedidos\.offset \+ paginacaoPedidos\.limite, true\) : carregarPedidos\(0, false\)/.test(src)],
];

let falhas = 0;
for (const [nome, ok] of checks) {
  if (ok) console.log("  ok", nome);
  else { console.log("  FALHOU", nome); falhas++; }
}
console.log(`Paginação concorrente da Internet: ${checks.length - falhas} aprovadas; ${falhas} falhas.`);
if (falhas) process.exitCode = 1;
