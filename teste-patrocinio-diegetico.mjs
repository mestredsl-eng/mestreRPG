import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const componente = readFileSync("site/src/PatrocinioDiegetico.tsx", "utf8");
const internet = readFileSync("site/src/paginas/Internet.tsx", "utf8");
const imagemReserva = "site/public/patrocinios/marlboro.svg";
const imagem = readFileSync(imagemReserva, "utf8");

assert.ok(existsSync(imagemReserva), "a arte reserva de Marlboro deve existir");
assert.match(imagem, /<svg[\s>]/, "a reserva deve ser um SVG válido");
assert.match(componente, /https:\/\/imgprd\.martinsatacado\.com\.br\/catalogoimg\/43100\/01_43100_01\.jpg/, "a imagem principal deve ser a embalagem brasileira fotografada");
assert.match(componente, /\/patrocinios\/marlboro\.svg/, "deve existir imagem local reserva, substituível manualmente");
assert.match(componente, /onError=/, "a falha da imagem remota deve ativar a reserva local");
assert.match(internet, /<PatrocinioDiegetico\s*\/?\s*>/, "a faixa deve aparecer na Internet do jogo");
assert.match(internet, /import PatrocinioDiegetico from "\.\.\/PatrocinioDiegetico"/, "a tela deve importar o componente");

console.log("OK — foto de embalagem Marlboro brasileira, fallback local e patrocínio diegético montado.");
