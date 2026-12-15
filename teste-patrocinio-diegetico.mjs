import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const componente = readFileSync("site/src/PatrocinioDiegetico.tsx", "utf8");
const internet = readFileSync("site/src/paginas/Internet.tsx", "utf8");

for (const [marca, asset] of [
  ["Coca-Cola", "site/public/patrocinios/coca-cola.svg"],
  ["Red Bull", "site/public/patrocinios/red-bull.svg"],
]) {
  assert.ok(existsSync(asset), `asset local de ${marca} deve existir`);
  assert.match(readFileSync(asset, "utf8"), /<svg[\s>]/, `asset de ${marca} deve ser SVG`);
  assert.ok(componente.includes(marca), `${marca} deve aparecer entre os patrocinadores`);
  assert.ok(componente.includes(`/patrocinios/${marca === "Coca-Cola" ? "coca-cola" : "red-bull"}.svg`),
    `imagem principal de ${marca} deve ser asset local (zero hotlink)`);
}
assert.doesNotMatch(componente, /https?:\/\//, "nenhuma URL externa no componente (zero hotlink)");
assert.match(componente, /onError=/, "falha do asset local deve manter o fallback");
assert.doesNotMatch(componente, /Marlboro|marlboro/i, "tabaco não pode ser apresentado como anúncio digital");
assert.match(internet, /<PatrocinioDiegetico\s*\/?\s*>/, "as marcas devem aparecer na Internet do jogo");
assert.match(internet, /import PatrocinioDiegetico from "\.\.\/PatrocinioDiegetico"/, "a tela deve importar o componente");

const itemTabaco = "site/public/itens/embalagem-marlboro.svg";
assert.ok(existsSync(itemTabaco), "Marlboro permanece como ativo separado para representação neutra no cenário");

console.log("OK — Coca-Cola e Red Bull como patrocínios diegéticos; Marlboro separado como objeto neutro.");
