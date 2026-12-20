import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  armaComMaterialDaMunicao,
  armaDeCadastro,
  dadosProtecaoNaturalEspecie,
  resolverAtaque,
  tipoArmaDoCadastro,
  type FichaCombatente,
} from "../src/lib/combate-ataque.js";

const estruturaBase = {
  versao: 1 as const,
  secoes: [{
    id: "s1",
    titulo: "Combate",
    ordem: 0,
    campos: [
      { id: "for", label: "Força", tipo: "inteiro" as const, semantico: "livre" as const },
      { id: "des", label: "Destreza", tipo: "inteiro" as const, semantico: "livre" as const },
      { id: "af", label: "Armas de Fogo", tipo: "inteiro" as const, semantico: "livre" as const },
      { id: "ab", label: "Armas Brancas", tipo: "inteiro" as const, semantico: "livre" as const },
      { id: "luta", label: "Luta", tipo: "inteiro" as const, semantico: "livre" as const },
      { id: "esq", label: "Esquiva", tipo: "inteiro" as const, semantico: "livre" as const },
      { id: "hum", label: "Humanidade", tipo: "inteiro" as const, semantico: "livre" as const },
      { id: "cor", label: "Coragem", tipo: "inteiro" as const, semantico: "livre" as const },
      { id: "ac", label: "Auto Controlhe", tipo: "inteiro" as const, semantico: "livre" as const },
      { id: "nat", label: "Natureza", tipo: "selecao_unica" as const, semantico: "livre" as const, opcoes: ["Humano", "Lobisomem"] },
    ],
  }],
  pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
};

const regrasBase = {
  ruleSetId: "rs1",
  config: {
    dados: { d10SucessoMinimo: 6 },
    sangue: {
      habilitado: true,
      campoNaturezaId: "nat",
      naturezas: {
        Humano: { categoriaContador: "H" },
        Lobisomem: { categoriaContador: "L" },
      },
    },
  },
  elementos: new Map([
    ["item:pistola_servico", {
      id: "e1",
      ruleSetId: "rs1",
      kind: "item",
      key: "pistola_servico",
      name: "Pistola de serviço",
      category: "Itens",
      definition: { combate: { tipo: "arma_fogo", danoMaximo: 20, danoDado: 20 } },
    }],
    ["item:municao_prata", {
      id: "e2",
      ruleSetId: "rs1",
      kind: "item",
      key: "municao_prata",
      name: "Munição de prata",
      category: "Munição",
      definition: { subcategoria: "Munição" },
    }],
  ]),
  porKind: new Map(),
} as unknown as FichaCombatente["regras"];

const combatente = (dados: Record<string, unknown>): FichaCombatente => ({
  estrutura: estruturaBase,
  dados,
  regras: regrasBase,
});

describe("tipoArmaDoCadastro", () => {
  it("deriva de data.combate.tipo e rejeita valores desconhecidos", () => {
    assert.equal(tipoArmaDoCadastro({ combate: { tipo: "arma_fogo", danoMaximo: 20 } }), "arma_fogo");
    assert.equal(tipoArmaDoCadastro({ combate: { tipo: "arma_branca", danoMaximo: 20 } }), "arma_branca");
    assert.equal(tipoArmaDoCadastro({ combate: { tipo: "desarmado", danoMaximo: 20 } }), null);
    assert.equal(tipoArmaDoCadastro({ combate: { danoMaximo: 20 } }, "arma"), null);
  });

  it("deriva de data.regra (arma_branca/arma_fogo ou ruleset) e equipmentEntries.kind específico", () => {
    assert.equal(tipoArmaDoCadastro({ regra: { kind: "item", key: "arma_fogo" } }), "arma_fogo");
    assert.equal(tipoArmaDoCadastro({ regra: { kind: "item", key: "arma_branca" } }), "arma_branca");
    assert.equal(tipoArmaDoCadastro({ regra: { kind: "item", key: "pistola_servico" } }, "arma", regrasBase), "arma_fogo");
    assert.equal(tipoArmaDoCadastro({}, "arma_branca"), "arma_branca");
  });
});

describe("combate — origem de dano especial", () => {
  it("só aceita origem especial declarada na definição canônica do Acervo", () => {
    const regrasEspeciais = {
      ...regrasBase,
      elementos: new Map([
        ...regrasBase.elementos,
        ["item:tocha", {
          id: "e3", ruleSetId: "rs1", kind: "item", key: "tocha",
          name: "Tocha consagrada", category: "Armas",
          definition: {
            combate: {
              tipo: "arma_branca",
              danoMaximo: 12,
              danoDado: 6,
              naturezaDanoEspecial: "consagrado",
            },
          },
        }],
      ]),
    } as unknown as FichaCombatente["regras"];
    const confiavel = armaDeCadastro(
      { regra: { kind: "item", key: "tocha" }, combate: { tipo: "arma_branca", danoMaximo: 12 } },
      "arma_branca", "Tocha consagrada", regrasEspeciais,
    );
    assert.equal(confiavel.naturezaDanoEspecial, "consagrado");

    const metadadoLivre = armaDeCadastro({
      combate: { tipo: "arma_branca", danoMaximo: 12, naturezaDanoEspecial: "sobrenatural" },
    }, "arma_branca", "arma inventada", regrasEspeciais);
    assert.equal(metadadoLivre.naturezaDanoEspecial, null,
      "JSON livre no inventário não concede uma exceção ao torpor");
  });
});

describe("resolverAtaque — reação de defesa 1x por rodada", () => {
  it("rola Esquiva quando defesaPermitida está habilitada", () => {
    const r = resolverAtaque({
      atacante: combatente({ ab: 3, luta: 3 }),
      defensor: combatente({ esq: 2 }),
      especieAlvo: null,
      arma: { tipo: "arma_branca", lados: 20, danoMaximo: 20 },
      sortearPool: (n) => Array.from({ length: n }, () => 8),
      sortearDados: (_lados, q) => Array.from({ length: q }, () => 7),
      defesaPermitida: true,
    });
    assert.equal(r.defesa.esquivou, true);
    assert.equal(r.defesa.teste?.etapa, "defesa");
    assert.equal(r.dano, null);
  });

  it("pula teste de defesa com motivo reacao_ja_usada quando defesaPermitida=false", () => {
    const r = resolverAtaque({
      atacante: combatente({ ab: 3, luta: 3 }),
      defensor: combatente({ esq: 5 }),
      especieAlvo: null,
      arma: { tipo: "arma_branca", lados: 20, danoMaximo: 20 },
      sortearPool: (n) => Array.from({ length: n }, () => 9),
      sortearDados: (_lados, q) => Array.from({ length: q }, () => 12),
      defesaPermitida: false,
    });
    assert.equal(r.sucesso, true);
    assert.equal(r.defesa.teste, null);
    assert.equal(r.defesa.esquivou, false);
    assert.equal(r.defesa.motivo, "reacao_ja_usada");
    assert.equal(r.dano?.final, 12);
  });
});


describe("resolverAtaque — alvo Vampiro em torpor", () => {
  const estadoTorpor = {
    progenitorCharacterId: null,
    geracao: 1,
    caixaoInventoryEntryId: "caixao-cain-ou-vampiro",
    caixaoDestruidoEm: null,
    caixaoDestruidoPor: null,
    torporDentroCaixao: true,
    torporInicioMundoMs: 100,
  };

  const ataque = (naturezaDanoEspecial?: "fogo" | "luz_solar" | "consagrado" | "sobrenatural") =>
    resolverAtaque({
      atacante: combatente({ ab: 3, luta: 3, cor: 3 }),
      defensor: combatente({
        esq: 5,
        nat: "Vampiro",
        __vampiro: estadoTorpor,
      }),
      especieAlvo: "V",
      arma: {
        tipo: "arma_branca", lados: 20, danoMaximo: 20,
        naturezaDanoEspecial: naturezaDanoEspecial ?? null,
      },
      defesaPermitida: false,
      alvoEmTorpor: true,
      sortearPool: (n) => Array.from({ length: n }, () => 8),
      sortearDados: (_lados, quantidade) => Array.from({ length: quantidade }, () => 9),
    });

  it("dano comum continua bloqueado pela imunidade de espécie", () => {
    const r = ataque();
    assert.equal(r.imunidade, true);
    assert.equal(r.dano?.final, 0);
    assert.equal(r.defesa.teste, null);
  });

  it("as quatro fontes especiais atravessam a imunidade durante torpor", () => {
    for (const natureza of ["fogo", "luz_solar", "consagrado", "sobrenatural"] as const) {
      const r = ataque(natureza);
      assert.equal(r.imunidade, false, natureza);
      assert.equal(r.dano?.final, 9, natureza);
      assert.equal(r.defesa.teste, null, "alvo em torpor não esquiva");
      assert.equal(r.defesa.motivo, "alvo_em_torpor_imovel");
    }
  });

  it("não amplia a exceção especial para Vampiros fora do torpor", () => {
    const r = resolverAtaque({
      atacante: combatente({ ab: 3, luta: 3, cor: 3 }),
      defensor: combatente({ esq: 0 }),
      especieAlvo: "V",
      arma: {
        tipo: "arma_branca", lados: 20, danoMaximo: 20,
        naturezaDanoEspecial: "fogo",
      },
      defesaPermitida: false,
      alvoEmTorpor: false,
      sortearPool: (n) => Array.from({ length: n }, () => 8),
      sortearDados: (_lados, quantidade) => Array.from({ length: quantidade }, () => 9),
    });
    assert.equal(r.imunidade, true);
    assert.equal(r.dano?.final, 0);
  });
});

describe("resolverAtaque — prata contra Vampiros e Lobisomens (C3)", () => {
  const ataque = (especieAlvo: "V" | "L", material: string | null) => resolverAtaque({
    atacante: combatente({ af: 3, des: 3, hum: 3, cor: 3, ac: 3 }),
    defensor: combatente({ esq: 0 }),
    especieAlvo,
    arma: { tipo: "arma_fogo", lados: 20, danoMaximo: 20, material },
    defesaPermitida: false,
    sortearPool: (n) => Array.from({ length: n }, () => 8),
    sortearDados: (_lados, quantidade) => Array.from({ length: quantidade }, () => 9),
  });

  it("mantém imunidade para munição comum contra V e L", () => {
    for (const especie of ["V", "L"] as const) {
      const resultado = ataque(especie, "aço");
      assert.equal(resultado.imunidade, true, especie);
      assert.equal(resultado.dano?.final, 0, especie);
      assert.equal(resultado.motivo, "imunidade_especie", especie);
    }
  });

  it("faz a munição de prata atravessar a imunidade de V e L", () => {
    for (const especie of ["V", "L"] as const) {
      const resultado = ataque(especie, "prata");
      assert.equal(resultado.imunidade, false, especie);
      assert.equal(resultado.dano?.final, 9, especie);
      assert.equal(resultado.motivo, null, especie);
    }
  });

  it("usa o material da munição selecionada, não o material do corpo da arma", () => {
    const arma = armaDeCadastro({
      combate: { tipo: "arma_fogo", danoMaximo: 20, danoDado: 20, material: "prata" },
    }, "arma_fogo");
    assert.equal(arma.material, null, "material livre no corpo da arma não é exceção nesta fatia");
    const disparoComum = armaComMaterialDaMunicao(arma, { combate: { municaoTipo: "9mm" } });
    const dadosMuniPrata = {
      regra: { kind: "item", key: "municao_prata" },
      combate: { municaoTipo: "9mm" },
    };
    const disparoPrata = armaComMaterialDaMunicao(arma, dadosMuniPrata, regrasBase);
    const chaveSemRuleset = armaComMaterialDaMunicao(arma, dadosMuniPrata, null);
    const metadadoLivre = armaComMaterialDaMunicao(arma, {
      combate: { municaoTipo: "9mm" },
      material: "prata",
    }, regrasBase);
    assert.equal(disparoComum.material, null);
    assert.equal(disparoPrata.material, "prata");
    assert.equal(chaveSemRuleset.material, null, "chave de catálogo sem vínculo ao ruleset não prova prata");
    assert.equal(metadadoLivre.material, null, "material livre não transforma munição comum em prata");
    assert.equal(ataque("V", disparoPrata.material).imunidade, false);
  });
});


describe("C3 — armadura natural de Lobisomem", () => {
  it("concede exatamente 1D20 somente à categoria L", () => {
    assert.deepEqual(dadosProtecaoNaturalEspecie("L"), [{ quantidade: 1, lados: 20 }]);
    for (const especie of ["H", "MH", "V", null] as const) {
      assert.deepEqual(dadosProtecaoNaturalEspecie(especie), []);
    }
  });

  it("subtrai o D20 natural do dano de prata sem criar equipamento", () => {
    let chamada = 0;
    const protecao = dadosProtecaoNaturalEspecie("L");
    const resultado = resolverAtaque({
      atacante: combatente({ ab: 3, luta: 3, ac: 3 }),
      defensor: combatente({ esq: 0 }),
      especieAlvo: "L",
      arma: { tipo: "arma_branca", lados: 20, danoMaximo: 20, material: "prata" },
      protecaoAlvo: protecao,
      defesaPermitida: false,
      sortearPool: (n) => Array.from({ length: n }, () => 8),
      sortearDados: (_lados, quantidade) => {
        chamada++;
        return Array.from({ length: quantidade }, () => chamada === 1 ? 10 : 6);
      },
    });
    assert.equal(resultado.imunidade, false);
    assert.equal(resultado.dano?.bruto, 10);
    assert.equal(resultado.dano?.protecao, 6);
    assert.equal(resultado.dano?.final, 4);
  });
});


describe("N-WOLF-1 — bônus de +1 em todos os testes D10", () => {
  it("Lobisomem atacante recebe +1 em cada etapa; dano continua independente", () => {
    const pools: number[] = [];
    let dadosDano = 0;
    const resultado = resolverAtaque({
      atacante: combatente({ af: 2, des: 2, nat: "Lobisomem" }),
      defensor: combatente({ esq: 1, nat: "Humano" }),
      especieAlvo: null,
      arma: { tipo: "arma_fogo", lados: 20, danoMaximo: 20, material: null },
      defesaPermitida: false,
      sortearPool: (n) => { pools.push(n); return Array.from({ length: n }, () => 8); },
      sortearDados: (_lados, quantidade) => {
        dadosDano += quantidade;
        return Array.from({ length: quantidade }, () => 7);
      },
    });
    assert.deepEqual(pools, [3, 3], "Armas de Fogo e Destreza recebem +1 cada");
    assert.equal(resultado.sucesso, true);
    assert.equal(dadosDano, 1, "bônus de teste não altera quantidade de dados de dano");
    assert.equal(resultado.dano?.quantidade, 1);
  });

  it("Humano não recebe bônus; defensor Lobisomem recebe +1 só na Esquiva", () => {
    const pools: number[] = [];
    const resultado = resolverAtaque({
      atacante: combatente({ af: 2, des: 2, nat: "Humano" }),
      defensor: combatente({ esq: 2, nat: "Lobisomem" }),
      especieAlvo: null,
      arma: { tipo: "arma_fogo", lados: 20, danoMaximo: 20, material: null },
      defesaPermitida: true,
      sortearPool: (n) => { pools.push(n); return Array.from({ length: n }, () => 8); },
      sortearDados: (_lados, quantidade) => Array.from({ length: quantidade }, () => 7),
    });
    assert.deepEqual(pools, [2, 2, 3], "ataque humano sem bônus; Esquiva do Lobisomem +1");
    assert.equal(resultado.defesa.esquivou, true);
    assert.equal(resultado.dano, null);
  });

  it("natureza sem configuração oficial ativa falha fechado sem bônus", () => {
    const pools: number[] = [];
    const lobisomemSemGate = combatente({ af: 2, des: 2, nat: "Lobisomem" });
    lobisomemSemGate.regras = {
      ...regrasBase,
      config: {
        dados: { d10SucessoMinimo: 6 },
        sangue: { habilitado: false, campoNaturezaId: "nat" },
      },
    } as FichaCombatente["regras"];
    resolverAtaque({
      atacante: lobisomemSemGate,
      defensor: combatente({ esq: 0 }),
      especieAlvo: null,
      arma: { tipo: "arma_fogo", lados: 20, danoMaximo: 20, material: null },
      defesaPermitida: false,
      sortearPool: (n) => { pools.push(n); return Array.from({ length: n }, () => 8); },
      sortearDados: (_lados, quantidade) => Array.from({ length: quantidade }, () => 7),
    });
    assert.deepEqual(pools, [2, 2]);
  });
});
