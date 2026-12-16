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
  ["Diário busca anexos aprovados somente ao abrir seletor", /if \(!anexando\)/.test(diario) && /status: "aprovado", limite: 50/.test(diario)],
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
  ["PIX limita a consulta aos 11 primeiros candidatos", /listarPersonagens\(campaignId, false, \{ limite: 11 \}\)/.test(patrimonio)],
];

let falhas = 0;
for (const [nome, ok] of checks) {
  if (ok) console.log("  ok", nome);
  else { console.log("  FALHOU", nome); falhas++; }
}
console.log(`Diário/Patrimônio: ${checks.length - falhas}/${checks.length} verificações.`);
if (falhas) process.exit(1);
