import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const componente = readFileSync("site/src/PatrocinioDiegetico.tsx", "utf8");
const internet = readFileSync("site/src/paginas/Internet.tsx", "utf8");

for (const [marca, reserva, dominio] of [
  ["Coca-Cola", "site/public/patrocinios/coca-cola.svg", "www.coca-cola.com"],
  ["Red Bull", "site/public/patrocinios/red-bull.svg", "www.redbull.com"],
]) {
  assert.ok(existsSync(reserva), `fallback de ${marca} deve existir`);
  assert.match(readFileSync(reserva, "utf8"), /<svg[\s>]/, `fallback de ${marca} deve ser SVG`);
  assert.ok(componente.includes(marca), `${marca} deve aparecer entre os patrocinadores`);
  assert.ok(componente.includes(dominio), `imagem principal de ${marca} deve vir do domínio oficial`);
}
assert.match(componente, /onError=/, "falha da imagem remota deve ativar o fallback local");
assert.doesNotMatch(componente, /Marlboro|marlboro/i, "tabaco não pode ser apresentado como anúncio digital");
assert.match(internet, /<PatrocinioDiegetico\s*\/?\s*>/, "as marcas devem aparecer na Internet do jogo");
assert.match(internet, /import PatrocinioDiegetico from "\.\.\/PatrocinioDiegetico"/, "a tela deve importar o componente");

const itemTabaco = "site/public/itens/embalagem-marlboro.svg";
assert.ok(existsSync(itemTabaco), "Marlboro permanece como ativo separado para representação neutra no cenário");

console.log("OK — Coca-Cola e Red Bull como patrocínios diegéticos; Marlboro separado como objeto neutro.");
