// Sonda FILHO #556 — poderes/defeitos por natureza (ficha-poder-natureza).
// Vetores adversariais na lógica pura: reclassificação MH→restrita,
// legado humano (reduzir ok / aumentar bloqueado), fail-closed sem
// vínculo de natureza, catálogo de defeitos por categoria, e bordas
// de comparação (checkbox 0/1, array vs escalar, campo reciclado).
import { poderesIncompativeisComNatureza, defeitosIncompativeisComNatureza }
  from "./servidor/dist/lib/ficha-poder-natureza.js";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const campo = (id, tipo, semantico, extra = {}) => ({
  id, label: id, tipo, semantico, obrigatorio: false, repetivel: false,
  visibilidade: "todos", editavelPor: "ambos", ...extra,
});
const estrutura = (extraCampos = []) => ({
  versao: 1,
  secoes: [{ id: "s1", titulo: "S", ordem: 0, campos: [
    campo("nat", "selecao_unica", "livre", { opcoes: ["Humano", "Meta-humano", "Vampiro", "Lobisomem"] }),
    campo("poder", "checkbox", "poder"),
    campo("defeito", "selecao_nivel", "defeito", { repetivel: true }),
    ...extraCampos,
  ] }],
  pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
});
const E = estrutura();
const config = {
  habilitado: true,
  campoNaturezaId: "nat",
  naturezas: {
    "Meta-humano": { metaHumodComPoder: undefined, metaHumanoComPoder: true, categoriaContador: "MH" },
    "Humano": { categoriaContador: "H" },
    "Vampiro": { categoriaContador: "V" },
    "Lobisomem": { categoriaContador: "L" },
  },
};
const cfgSemVinculo = { habilitado: true, naturezas: config.naturezas }; // sem campoNaturezaId
const cfgOff = { habilitado: false };

sec("A. poderes por natureza");
{
  const dMH = { nat: "Meta-humano", poder: true };
  t("MH com poder novo → permitido", poderesIncompativeisComNatureza(E, dMH, config).length === 0);
  for (const nat of ["Humano", "Vampiro", "Lobisomem"]) {
    const r = poderesIncompativeisComNatureza(E, { nat, poder: true }, config);
    t(`${nat} com poder novo → bloqueado`, r.length === 1 && r[0].id === "poder", JSON.stringify(r.map((c) => c.id)));
  }
  t("sem natureza → bloqueado (fail-closed)", poderesIncompativeisComNatureza(E, { poder: true }, config).length === 1);
  t("natureza desconhecida → bloqueado", poderesIncompativeisComNatureza(E, { nat: "Extraterrestre", poder: true }, config).length === 1);
  t("módulo desabilitado → sem gate", poderesIncompativeisComNatureza(E, { nat: "Humano", poder: true }, cfgOff).length === 0);
}

sec("B. reclassificação MH→restrita mantendo poder");
{
  const antes = { nat: "Meta-humano", poder: true };
  const depoisHumano = { nat: "Humano", poder: true };
  const r = poderesIncompativeisComNatureza(E, depoisHumano, config, antes);
  t("MH→Humano mantendo checkbox → bloqueado", r.length === 1, JSON.stringify(r.map((c) => c.id)));
  const depoisVampiro = { nat: "Vampiro", poder: true };
  t("MH→Vampiro mantendo poder → bloqueado", poderesIncompativeisComNatureza(E, depoisVampiro, config, antes).length === 1);
  const removeu = { nat: "Humano", poder: false };
  t("MH→Humano REMOVENDO poder → permitido", poderesIncompativeisComNatureza(E, removeu, config, antes).length === 0);
}

sec("C. legado humano — reduzir ok, aumentar bloqueado");
{
  // mesma estrutura anterior (identidade semântica igual)
  const antes = { nat: "Humano", poder: 0 };         // checkbox legado como 0
  const igual = { nat: "Humano", poder: false };      // normalizado — não é acréscimo
  t("legado 0→false → permitido", poderesIncompativeisComNatureza(E, igual, config, antes).length === 0);
  const liga = { nat: "Humano", poder: true };
  t("legado 0→true → bloqueado", poderesIncompativeisComNatureza(E, liga, config, antes).length === 1);
  const antesLigado = { nat: "Humano", poder: true };
  const mantem = { nat: "Humano", poder: true };
  t("legado ligado→ligado → permitido (preserva)", poderesIncompativeisComNatureza(E, mantem, config, antesLigado).length === 0);
  const desliga = { nat: "Humano", poder: false };
  t("legado ligado→desligado → permitido", poderesIncompativeisComNatureza(E, desliga, config, antesLigado).length === 0);
}

sec("D. sem vínculo de natureza — fail-closed com legado");
{
  const antes = { poder: false };
  t("sem vínculo + poder novo → bloqueado", poderesIncompativeisComNatureza(E, { poder: true }, cfgSemVinculo, antes).length === 1);
  t("sem vínculo + legado mantido → permitido", poderesIncompativeisComNatureza(E, { poder: true }, cfgSemVinculo, { poder: true }).length === 0);
  // campo "poder" reciclado: id mesmo, mas semantico diferente na versão anterior
  const E2 = estrutura([campo("nat2", "selecao_unica", "livre")]);
  const antesReciclado = { poder: 5 }; // antes era inteiro qualquer
  const Erec = estrutura();
  Erec.secoes[0].campos[1] = campo("poder", "checkbox", "poder"); // id reutilizado p/ semantica nova? não — mesmo semantico
  // identidade diferente: antes o campo 'poder' era semantico 'livre'
  const Eant = estrutura();
  Eant.secoes[0].campos[1] = campo("poder", "inteiro", "livre");
  const r = poderesIncompativeisComNatureza(E, { nat: "Humano", poder: true }, config, { nat: "Humano", poder: 5 }, { estrutura: Eant, config });
  t("campo reciclado (id mesmo, semântica mudou) → tratado como novo → bloqueado", r.length === 1, JSON.stringify(r.map((c) => c.id)));
}

sec("E. defeitos por categoria");
{
  const defeito = [{ key: "covardia", nivel: 2 }];
  t("MH com defeito novo → permitido", defeitosIncompativeisComNatureza(E, { nat: "Meta-humano", defeito }, config).length === 0);
  t("Humano com defeito novo → permitido", defeitosIncompativeisComNatureza(E, { nat: "Humano", defeito }, config).length === 0);
  t("Vampiro com defeito novo → bloqueado", defeitosIncompativeisComNatureza(E, { nat: "Vampiro", defeito }, config).length === 1);
  t("Lobisomem com defeito novo → bloqueado", defeitosIncompativeisComNatureza(E, { nat: "Lobisomem", defeito }, config).length === 1);
  // reclassificação MH→Vampiro mantendo defeito → bloqueado
  const antes = { nat: "Meta-humano", defeito };
  const depois = { nat: "Vampiro", defeito };
  t("MH→Vampiro mantendo defeito → bloqueado", defeitosIncompativeisComNatureza(E, depois, config, antes).length === 1);
  const removeu = { nat: "Vampiro", defeito: [] };
  t("Vampiro removendo defeito → permitido", defeitosIncompativeisComNatureza(E, removeu, config, antes).length === 0);
  t("sem natureza → defeito bloqueado? (categoria undefined → restrito)", defeitosIncompativeisComNatureza(E, { defeito }, config).length === 1);
}

sec("F. arestas de comparação");
{
  // selecao_multipla legada gravada como escalar vs array normalizado
  const E2 = estrutura();
  E2.secoes[0].campos[2] = campo("defeito", "selecao_multipla", "defeito", { opcoes: ["a", "b"] });
  const antes = { nat: "Vampiro", defeito: ["a"] };
  const igualArray = { nat: "Vampiro", defeito: ["a"] };
  const escalar = { nat: "Vampiro", defeito: "a" };
  const novo = { nat: "Vampiro", defeito: ["a", "b"] };
  t("Vampiro defeito igual → permitido", defeitosIncompativeisComNatureza(E2, igualArray, config, antes).length === 0);
  t("Vampiro defeito escalar 'a' vs array ['a'] → não é acréscimo", defeitosIncompativeisComNatureza(E2, escalar, config, antes).length === 0);
  t("Vampiro defeito ['a','b'] → acréscimo bloqueado", defeitosIncompativeisComNatureza(E2, novo, config, antes).length === 1);
}

console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
process.exit(fail ? 1 : 0);
