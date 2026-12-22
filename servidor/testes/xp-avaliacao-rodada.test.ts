import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  acoesRodadaXpVazias,
  combinarAcoesXpNormalizadas,
  criarSnapshotAvaliacaoXpRodada,
  resumirAcoesPersonagemXp,
  validarSnapshotAvaliacaoXpRodada,
  type PerfilPersonagemXpRodada,
} from "../src/lib/xp-avaliacao-rodada.js";

function perfil(input: {
  atorId: string;
  characterId: string;
  tipo: "jogador" | "npc";
}): PerfilPersonagemXpRodada {
  return {
    ...input,
    nome: input.characterId,
    tier: input.tipo === "npc" ? "boss" : "comum",
    geracao: null,
    especie: "H",
    progressao: { estatisticas: [], geracao: null, tier: input.tipo === "npc" ? "boss" : "comum" },
    sobrevivencia: {
      hpMaximo: 100,
      hpAtual: 75,
      vitalidadeNivel: 1,
      vitalidadeNome: "Machucado",
      penalidadeVitalidade: 1,
      bloqueiaAcoes: false,
      poolEsquiva: 3,
      defesaGenerica: false,
      protecaoArmadura: [{ quantidade: 2, lados: 6 }],
      protecaoNatural: [],
    },
    ofensiva: {
      pools: { destreza: 3, armas_fogo: 2 },
      armas: [{
        id: "arma-1", nome: "Rifle cadastrado", origem: "equipamento",
        tipo: "arma_fogo", danoMaximo: 20, lados: 20, quantidade: 1, equipada: true,
      }],
      poderes: [],
    },
    recursos: {
      sangueSaldo: 4,
      sangueCapacidade: 8,
      sangueValido: true,
      municoes: [{ itemId: "mun-1", nome: "Munição", tipo: "calibre-teste", quantidade: 6 }],
      acoes: acoesRodadaXpVazias(),
    },
    capacidadesEspeciais: {
      imunidadesConhecidas: [],
      fraquezasConhecidas: [],
      naturezaOculta: null,
      emTorpor: false,
      caixaoDestruido: false,
      poderesAtivos: [],
      defeitos: [],
    },
  };
}

const participantes = [
  perfil({ atorId: "membership-1", characterId: "char-1", tipo: "jogador" }),
  perfil({ atorId: "npc:boss-1", characterId: "boss-1", tipo: "npc" }),
];

function snapshot() {
  return criarSnapshotAvaliacaoXpRodada({
    rodada: 1,
    capturadaEm: "2026-12-20T10:00:00.000Z",
    origem: "inicio_encontro",
    participantes,
  });
}

describe("N-XP-1 — snapshots factuais e históricos por rodada", () => {
  it("gera snapshot completo, ordenado e com hash determinístico", () => {
    const primeiro = snapshot();
    const segundo = snapshot();
    assert.equal(primeiro.completa, true);
    assert.equal(primeiro.quantidadeJogadores, 1);
    assert.equal(primeiro.quantidadeNpcs, 1);
    assert.equal(primeiro.hash, segundo.hash);
    assert.deepEqual(primeiro.participantes.map((p) => p.characterId), ["char-1", "boss-1"].sort((a, b) => {
      const pa = participantes.find((p) => p.characterId === a)!;
      const pb = participantes.find((p) => p.characterId === b)!;
      return pa.tipo.localeCompare(pb.tipo) || pa.nome.localeCompare(pb.nome) || pa.characterId.localeCompare(pb.characterId);
    }));
    assert.equal(validarSnapshotAvaliacaoXpRodada(primeiro), true);
  });

  it("falha fechada se qualquer estado de ficha do snapshot for adulterado", () => {
    const original = snapshot();
    const adulterado = structuredClone(original);
    adulterado.participantes[0].sobrevivencia.hpAtual = 1;
    assert.equal(validarSnapshotAvaliacaoXpRodada(adulterado), false);
    const hashAdulterado = { ...original, hash: "0".repeat(64) };
    assert.equal(validarSnapshotAvaliacaoXpRodada(hashAdulterado), false);
  });

  it("marca captura incompleta sem identidade histórica e bloqueia seu uso", () => {
    const incompleto = criarSnapshotAvaliacaoXpRodada({
      rodada: 2,
      capturadaEm: "2026-12-20T10:10:00.000Z",
      origem: "inicio_rodada",
      participantes: participantes.slice(0, 1),
      motivosIncompletude: ["ficha_historica_indisponivel:npc:boss-1"],
    });
    assert.equal(incompleto.completa, false);
    assert.deepEqual(incompleto.motivosIncompletude, ["ficha_historica_indisponivel:npc:boss-1"]);
    assert.equal(validarSnapshotAvaliacaoXpRodada(incompleto), true);
  });

  it("rejeita ator/ficha duplicados e snapshots com data não canônica", () => {
    assert.throws(() => criarSnapshotAvaliacaoXpRodada({
      rodada: 1,
      capturadaEm: "2026-12-20T10:00:00.000Z",
      origem: "inicio_encontro",
      participantes: [participantes[0], { ...participantes[0], characterId: "char-outro" }],
    }), /snapshot_xp_identidade_duplicada_ou_ausente/);
    assert.throws(() => criarSnapshotAvaliacaoXpRodada({
      rodada: 1,
      capturadaEm: "20/12/2026",
      origem: "inicio_encontro",
      participantes,
    }), /snapshot_xp_cabecalho_invalido/);
  });

  it("inclui decisões append-only no snapshot da rodada e bloqueia hash adulterado", () => {
    const { createHash } = require("node:crypto") as typeof import("node:crypto");
    const acao = {
      requestId: "teste-xp-append-only-0001",
      hash: "hash-do-vinculo-original",
      tipo: "teste",
      estado: "decidida",
      testId: "teste-d10-append-only",
      categoria: "controle",
      atorId: "membership-1",
      characterId: "char-1",
      rodada: 1,
      em: "2026-12-20T10:05:00.000Z",
      outcomeMestre: "erro",
      sangueGasto: 1,
    };
    const payloadHash = createHash("sha256").update(JSON.stringify(acao)).digest("hex");
    const combinado = combinarAcoesXpNormalizadas([], [{
      requestId: acao.requestId,
      payloadHash,
      payload: acao,
    }]);
    assert.equal(combinado.invalidas, false);
    const resumo = resumirAcoesPersonagemXp({
      characterId: "char-1",
      atorId: "membership-1",
      rodada: 1,
      resolucoes: [],
      acoes: combinado.acoes,
    });
    assert.equal(resumo.testesD10, 1);
    assert.equal(resumo.testesD10Sucesso, 0);
    assert.equal(resumo.acoesPorCategoria.controle, 1);
    assert.equal(resumo.sangueGasto, 1);

    const adulterado = combinarAcoesXpNormalizadas([], [{
      requestId: acao.requestId,
      payloadHash: "0".repeat(64),
      payload: acao,
    }]);
    assert.equal(adulterado.invalidas, true);
    assert.deepEqual(adulterado.acoes, [null]);

    const legadoCorrompido = combinarAcoesXpNormalizadas({ acao: "inválida" }, []);
    assert.equal(legadoCorrompido.invalidas, true);
  });

  it("registra tentativas D10 legítimas sem efeito, categoria, gasto e oportunidade da rodada", () => {
    const resumo = resumirAcoesPersonagemXp({
      characterId: "char-1",
      atorId: "membership-1",
      rodada: 1,
      resolucoes: [{
        rodada: 1,
        atacante: { atorId: "membership-1", characterId: "char-1" },
        alvo: { atorId: "npc:boss-1", characterId: "boss-1" },
        resultado: { defesa: { teste: { passou: false } } },
      }],
      acoes: [
        {
          tipo: "movimento", rodada: 1, atorId: "membership-1",
          characterId: "char-1", requestId: "movimento:1",
        },
        {
          tipo: "teste", estado: "decidida", rodada: 1,
          atorId: "membership-1", characterId: "char-1",
          requestId: "teste:controle:1", testId: "test-1",
          categoria: "controle", outcomeMestre: "erro",
          poderKey: "celeridade",
          sangueGasto: 1,
        },
        {
          tipo: "teste", estado: "decidida", rodada: 1,
          atorId: "membership-1", characterId: "char-1",
          requestId: "teste:objetivo:1", testId: "test-2",
          categoria: "objetivo", outcomeMestre: "acerto",
          poderKey: "auspex",
          sangueGasto: 0,
        },
      ],
    });
    assert.deepEqual(resumo, {
      ataques: 1,
      defesas: 0,
      movimentos: 1,
      testesD10: 2,
      testesD10Sucesso: 1,
      poderesUsados: 2,
      sangueGasto: 1,
      curaAplicada: 0,
      acoesPorCategoria: { controle: 1, objetivo: 1 },
      sucessosPorCategoria: { objetivo: 1 },
    });
  });
});
