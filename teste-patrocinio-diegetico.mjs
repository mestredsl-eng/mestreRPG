import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const componente = readFileSync("site/src/PatrocinioDiegetico.tsx", "utf8");
const internet = readFileSync("site/src/paginas/Internet.tsx", "utf8");
const imagemPath = "site/public/patrocinios/marlboro.svg";
const imagem = readFileSync(imagemPath, "utf8");

assert.ok(existsSync(imagemPath), "o ativo de Marlboro deve existir no diretório público");
assert.match(imagem, /<svg[\s>]/, "o ativo deve ser uma imagem SVG válida");
assert.match(imagem, /Marlboro/i, "o ativo deve identificar a marca");
assert.match(componente, /\/patrocinios\/marlboro\.svg/, "o componente deve apontar para o arquivo substituível");
assert.match(internet, /<PatrocinioDiegetico\s*\/?\s*>/, "a faixa deve estar montada na Internet do jogo");
assert.match(internet, /import PatrocinioDiegetico from "\.\.\/PatrocinioDiegetico"/, "a tela deve importar o componente");

console.log("OK — patrocínio Marlboro presente na Internet diegética e com imagem substituível.");
