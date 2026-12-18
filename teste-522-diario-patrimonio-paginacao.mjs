// Regressão estática de carga — Diário e Patrimônio não devem listar
// toda a população da campanha ao abrir. As listas grandes usam keyset,
// filtros de papel e busca sob demanda.
import { readFileSync } from "node:fs";

const diario = readFileSync("site/src/paginas/Diario.tsx", "utf8");
const patrimonio = readFileSync("site/src/paginas/Patrimonio.tsx", "utf8");

const checks = [
  ["Diário limita a primeira página de personagens a 100", /limite: 100/.test(diario)],
  ["Diário restringe jogador a personagens do tipo jogador", /tipo: "jogador"/.test(diario)],
  ["Diário oferece cursor e botão de continuação", /cursorPersonagens/.test(diario) && /carregarMaisPersonagens/.test(diario)],
  ["Diário não lista arquivos no carregamento inicial", !/api\.listarArquivos\(campaignId\)/.test(diario)],
  ["Diário busca anexos aprovados somente ao abrir seletor e só repete consulta quando forçada", /if \(proximo\) void carregarArquivos\(\)/.test(diario) && /if \(\(!forcar && arquivosCarregadosRef\.current\) \|\| arquivosCarregandoRef\.current\) return;/.test(diario) && /status: "aprovado", limite: 50/.test(diario)],
  ["Diário permite continuar a paginação de anexos", /carregarMaisArquivos/.test(diario) && /cursorArquivos/.test(diario)],
  ["Diário preserva anotação ligada a personagem fora da página atual", /Personagem vinculado \(fora das páginas carregadas\)/.test(diario)],
  ["Inventário não carrega personagens ao abrir a página", !/api\.listarPersonagens\(campaignId\)\.catch/.test(patrimonio)],
  ["Transferência consulta destinos somente sob demanda", /const buscarDestinos = useCallback/.test(patrimonio)],
  ["Transferência usa páginas de 50 personagens", /limite: 50/.test(patrimonio) && /cursorDestinos/.test(patrimonio)],
  ["Transferência pesquisa destinos no servidor", /q: buscaDestino\.trim\(\)/.test(patrimonio)],
  ["mudança de busca invalida respostas e seleção antigas imediatamente", /onChange=\{\(e\) => \{\s*invalidarBuscaDestinos\(\);\s*setBuscaDestino\(e\.target\.value\);/.test(patrimonio) && /const invalidarBuscaDestinos = \(\) => \{[\s\S]*?setDestino\(""\);/.test(patrimonio)],
  ["abrir ou fechar modal invalida resultados e cursor anteriores", /onClick=\{\(\) => \{\s*invalidarBuscaDestinos\(\);\s*setBuscaDestino\(""\);\s*setAberto\(true\);/.test(patrimonio) && /modal-fundo" onClick=\{\(\) => \{ invalidarBuscaDestinos\(\); setAberto\(false\); \}\}/.test(patrimonio)],
  ["confirmação de transferência não usa destino enquanto a busca carrega", /button disabled=\{!destino \|\| carregandoDestinos\}/.test(patrimonio)],
  ["Transferência mantém o gate ehEu/adicionaItens", /p\.id !== proprioId && \(podeReceberDeOutros \|\| p\.ehEu\)/.test(patrimonio)],
  ["PIX não descarta destinos quando o personagem atual não está nesta página", !/pagina\.personagens\.filter\(\(p\) => p\.id !== characterId\)\.slice\(0, 10\)/.test(patrimonio)],
  ["PIX consulta candidatos em páginas pequenas", /listarPersonagens\(campaignId, false, \{ limite: 11 \}\)/.test(patrimonio)],
  ["PIX preserva cursor da primeira página e busca lazy", /setCursorOutros\(pagina\.nextCursor\)/.test(patrimonio) && /if \(!podePix \|\| destinosCarregados/.test(patrimonio)],
  ["PIX carrega páginas seguintes sob demanda", /const carregarMaisDestinos = async/.test(patrimonio) && /listarPersonagens\(campaignId, false, \{ limite: 11, cursor \}\)/.test(patrimonio)],
  ["UI permite continuar a lista de destinatários PIX", /Carregar mais destinatários PIX/.test(patrimonio) && /cursorOutros/.test(patrimonio)],
  ["PIX descarta respostas antigas ao fechar modal", /geracaoDestinos\.current \+= 1/.test(patrimonio) && /if \(geracao !== geracaoDestinos\.current\) return;/.test(patrimonio)],
];

let falhas = 0;
for (const [nome, ok] of checks) {
  if (ok) console.log("  ok", nome);
  else { console.log("  FALHOU", nome); falhas++; }
}
console.log(`Diário/Patrimônio: ${checks.length - falhas}/${checks.length} verificações.`);
if (falhas) process.exit(1);
