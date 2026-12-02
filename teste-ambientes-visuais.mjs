// Testes do catálogo de fotografias e da associação visual de lugares.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  AMBIENTES_CAMPANHA,
  AMBIENTES_LUGARES,
  ambienteDeCampanha,
  ambienteParaLugar,
} from "./site/src/ambientes.ts";

const catalogo = [...AMBIENTES_CAMPANHA, ...AMBIENTES_LUGARES];
const ids = catalogo.map((ambiente) => ambiente.id);

assert.ok(catalogo.length >= 60, "catálogo deve manter pelo menos 60 ambientes");
assert.equal(new Set(ids).size, ids.length, "IDs dos ambientes devem ser únicos");
assert.ok(
  catalogo.every((ambiente) => ambiente.imagem.startsWith("/ambientes/")),
  "todos os ambientes devem usar assets locais em /ambientes/ (sem hotlink)",
);
assert.ok(
  catalogo.every((ambiente) => existsSync(new URL(`./site/public${ambiente.imagem}`, import.meta.url))),
  "todo ambiente precisa ter o arquivo de imagem correspondente em site/public",
);
assert.ok(
  catalogo.every((ambiente) => Array.isArray(ambiente.tiposLugar) && ambiente.tiposLugar.length > 0),
  "todo ambiente precisa declarar ao menos um tipo de lugar",
);

for (const campanhaId of ["campanha-a", "campanha-b", "278af043", "cidade-teste"]) {
  const primeira = ambienteDeCampanha(campanhaId);
  const segunda = ambienteDeCampanha(campanhaId);
  assert.equal(primeira.id, segunda.id, `capa de ${campanhaId} deve ser determinística`);
  assert.ok(ids.includes(primeira.id), "capa escolhida precisa existir no catálogo");
}

const casos = [
  ["casa", "casa-residencial-sao-paulo"],
  ["casa residencial", "casa-residencial-sao-paulo"],
  ["apartamento residencial", "apartamentos-rua-moderna"],
  ["posto de combustível", "posto-combustivel-noite"],
  ["oficina mecânica", "oficina-mecanica"],
  ["fazenda", "fazenda-trator-gado"],
  ["motel", "motel-neon"],
  ["cemitério", "cemiterio-arborizado"],
  ["concessionária", "concessionaria-showroom"],
  ["cinema", "cinema-letreiro"],
  ["rádio", "estudio-radio-tv"],
  ["apartamento interior", "apartamento-interior"],
  ["loja de informática", "loja-informatica"],
  ["telecom", "torre-telecomunicacoes"],
  ["internet", "torre-telecomunicacoes"],
];
for (const [tipo, esperado] of casos) {
  const ambiente = ambienteParaLugar([tipo], "teste-" + tipo);
  assert.equal(ambiente?.id, esperado, `tipo "${tipo}" deve apontar para ${esperado}`);
}

assert.equal(
  ambienteParaLugar(["tipo sem imagem cadastrada"], "desconhecido"),
  null,
  "tipo sem correspondência não deve receber imagem arbitrária",
);

// A vitrine real da Internet também precisa consumir o catálogo visual.
const internetUi = readFileSync(new URL("./site/src/paginas/Internet.tsx", import.meta.url), "utf8");
const estilosUi = readFileSync(new URL("./site/src/estilos.css", import.meta.url), "utf8");
assert.match(internetUi, /ambienteParaLugar\(\[l\.category \?\? "", l\.name\], l\.id\)/,
  "cartões de lojas devem resolver ambiente pela categoria/nome e ID estável");
assert.match(internetUi, /className="loja-miniatura"/,
  "cartões devem renderizar a miniatura do estabelecimento");
assert.match(internetUi, /loading="lazy"/,
  "miniaturas devem carregar sob demanda");
assert.match(internetUi, /onError=\{\(event\) => \{ event\.currentTarget\.style\.display = "none"; \}\}/,
  "falha de imagem remota deve esconder a miniatura sem quebrar o cartão");
assert.match(estilosUi, /\.loja-miniatura\s*\{[^}]*width:\s*104px/s,
  "miniatura precisa de dimensão desktop explícita");
assert.match(estilosUi, /@media \(max-width: 700px\)\s*\{\s*\.loja-cabecalho/s,
  "miniatura precisa de ajuste responsivo para celular");

console.log(`OK — ${catalogo.length} ambientes, ${new Set(catalogo.flatMap((x) => x.tiposLugar)).size} tipos associados, ${casos.length} casos de resolução e miniaturas reais na vitrine`);
