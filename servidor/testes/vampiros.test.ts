import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CHAVE_VAMPIRO,
  CHAVE_CAIXAO_VAMPIRICO,
  ehItemCaixaoPessoal,
  avaliarMorteComRegraDoCaixaoNaTx,
  colocarVampiroNoCaixao,
  retirarVampiroDoCaixao,
  contarNoitesCompletasDoTorpor,
  duracaoTorporNoites,
  podeSofrerDanoDuranteTorpor,
  idsDescendentesLinhagemVampirica,
  lerEstadoVampiro,
  lerMarcadorCaixaoVampirico,
  type EstadoVampiro,
} from "../src/lib/vampiros.js";

const raiz = (): EstadoVampiro => ({
  progenitorCharacterId: null,
  geracao: 1,
  caixaoInventoryEntryId: "caixao-raiz",
  caixaoDestruidoEm: null,
  caixaoDestruidoPor: null,
  torporIniciadoEm: null,
  torporDentroCaixao: false,
  torporInicioMundoMs: null,
});

const txComCaixaoIntegro = {
  select: () => ({
    from: () => ({
      where: () => ({
        limit: () => ({
          all: () => [{
            id: "caixao-raiz",
            characterId: "vampiro-1",
            data: {
              [CHAVE_CAIXAO_VAMPIRICO]: {
                ownerCharacterId: "vampiro-1",
                inventoryEntryId: "caixao-raiz",
              },
            },
          }],
        }),
      }),
    }),
  }),
} as never;

describe("N-VAMP — estado canônico de linhagem e caixão", () => {
  it("aceita raiz de primeira geração e descendente acima do progenitor", () => {
    assert.deepEqual(lerEstadoVampiro({ [CHAVE_VAMPIRO]: raiz() }), raiz());
    const filho: EstadoVampiro = {
      ...raiz(),
      progenitorCharacterId: "vampiro-raiz",
      geracao: 2,
      caixaoInventoryEntryId: "caixao-filho",
    };
    assert.deepEqual(lerEstadoVampiro({ [CHAVE_VAMPIRO]: filho }), filho);
  });

  it("rejeita geração, progenitor, id de caixão ou instante de destruição inválidos", () => {
    const invalido = [
      { ...raiz(), geracao: 0 },
      { ...raiz(), geracao: 2 },
      { ...raiz(), progenitorCharacterId: "pai", geracao: 1 },
      { ...raiz(), progenitorCharacterId: "" },
      { ...raiz(), caixaoInventoryEntryId: "" },
      { ...raiz(), caixaoDestruidoEm: "ontem" },
      { ...raiz(), caixaoDestruidoPor: "" },
      { ...raiz(), torporIniciadoEm: "ontem" },
      { ...raiz(), torporDentroCaixao: true, torporInicioMundoMs: null },
      { ...raiz(), torporDentroCaixao: false, torporInicioMundoMs: 100 },
      { ...raiz(), torporInicioMundoMs: -1 },
      { ...raiz(), torporInicioMundoMs: 1.5 },
    ];
    for (const estado of invalido) {
      assert.equal(lerEstadoVampiro({ [CHAVE_VAMPIRO]: estado }), null);
    }
    assert.equal(lerEstadoVampiro({ [CHAVE_VAMPIRO]: null }), null);
    assert.equal(lerEstadoVampiro({ [CHAVE_VAMPIRO]: "raiz" }), null);
  });

  it("lê somente marcador de caixão com proprietário e item definidos", () => {
    assert.deepEqual(
      lerMarcadorCaixaoVampirico({
        __caixaoVampirico: { ownerCharacterId: "vampiro-1", inventoryEntryId: "item-1" },
      }),
      { ownerCharacterId: "vampiro-1", inventoryEntryId: "item-1" },
    );
    assert.equal(lerMarcadorCaixaoVampirico({ __caixaoVampirico: { ownerCharacterId: "vampiro-1" } }), null);
    assert.equal(lerMarcadorCaixaoVampirico({}), null);
  });


  it("mantém o item-caixão protegido mesmo com marcador parcial ou metadata de inventário consumível", () => {
    const itemComMarker = {
      id: "caixao-1",
      data: {
        __caixaoVampirico: { ownerCharacterId: "vampiro-1", inventoryEntryId: "caixao-1" },
        combate: { municaoTipo: "9mm" },
      },
    };
    assert.equal(ehItemCaixaoPessoal({}, itemComMarker), true,
      "o marcador reservado basta para bloquear consumo, mesmo se o payload estiver incompleto");
    assert.equal(ehItemCaixaoPessoal({}, {
      id: "caixao-null",
      data: { __caixaoVampirico: null },
    }), true, "a mera presença da chave reservada protege o item, inclusive com JSON null");

    const itemComVinculoNaFicha = {
      id: "caixao-2",
      data: { combate: { municaoTipo: "9mm" } },
    };
    assert.equal(ehItemCaixaoPessoal({
      [CHAVE_VAMPIRO]: { ...raiz(), caixaoInventoryEntryId: "caixao-2" },
    }, itemComVinculoNaFicha), true,
    "o vínculo canônico da ficha protege o caixão mesmo sem marcador no item");

    assert.equal(ehItemCaixaoPessoal({}, {
      id: "municao-1",
      data: { combate: { municaoTipo: "9mm" } },
    }), false, "munição comum permanece elegível para consumo");
  });

  it("cascata percorre somente descendentes persistidos e em ordem estável", () => {
    const estado = (progenitorCharacterId: string | null, geracao: number, caixaoInventoryEntryId: string) => ({
      progenitorCharacterId, geracao, caixaoInventoryEntryId,
      caixaoDestruidoEm: null, caixaoDestruidoPor: null,
    });
    const personagens = [
      { id: "raiz", data: { [CHAVE_VAMPIRO]: raiz() } },
      { id: "filho-b", data: { [CHAVE_VAMPIRO]: estado("raiz", 2, "caixao-b") } },
      { id: "neto-a", data: { [CHAVE_VAMPIRO]: estado("filho-a", 3, "caixao-neto") } },
      { id: "filho-a", data: { [CHAVE_VAMPIRO]: estado("raiz", 2, "caixao-a") } },
      { id: "irmao", data: { [CHAVE_VAMPIRO]: estado("outro-progenitor", 2, "caixao-irmao") } },
      { id: "orfao", data: { [CHAVE_VAMPIRO]: estado("progenitor-ausente", 2, "caixao-orfao") } },
      { id: "metadata-invalida", data: { [CHAVE_VAMPIRO]: { ...raiz(), geracao: 8 } } },
    ];
    assert.deepEqual(
      idsDescendentesLinhagemVampirica("raiz", personagens),
      ["filho-a", "filho-b", "neto-a"],
    );
  });

  it("HP zero com caixão intacto não cria morte nem inicia o relógio do torpor", () => {
    const dados = { [CHAVE_VAMPIRO]: raiz() };
    const morte = avaliarMorteComRegraDoCaixaoNaTx(
      txComCaixaoIntegro,
      { id: "vampiro-1", campaignId: "campanha-1", templateVersionId: null },
      dados,
      { hpAtual: 0, em: "2026-12-14T12:00:00.000Z", causa: "Dano letal" },
    );
    assert.equal(morte.morteNova, null);
    assert.equal((morte.dados[CHAVE_VAMPIRO] as EstadoVampiro).torporDentroCaixao, false);
    assert.equal((morte.dados[CHAVE_VAMPIRO] as EstadoVampiro).torporInicioMundoMs, null);
    assert.equal((morte.dados[CHAVE_VAMPIRO] as EstadoVampiro).torporIniciadoEm, null);
    const retry = avaliarMorteComRegraDoCaixaoNaTx(
      txComCaixaoIntegro,
      { campaignId: "campanha-1", templateVersionId: null },
      morte.dados,
      { hpAtual: 0, em: "2026-12-14T12:05:00.000Z", causa: "Dano repetido" },
    );
    assert.equal(retry.morteNova, null);
    assert.equal((retry.dados[CHAVE_VAMPIRO] as EstadoVampiro).torporInicioMundoMs, null,
      "retry de HP zero não pode iniciar o prazo sem entrada física no caixão");
  });

  it("metadata vampírica reservada corrompida não cai na regra genérica de morte", () => {
    const txSemInconsistenciaExistente = {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: () => ({ all: () => [] }),
          }),
        }),
      }),
      insert: () => ({
        values: () => ({ run: () => undefined }),
      }),
    } as never;
    for (const metadata of [null, "corrompida", 1, [], true]) {
      const resultado = avaliarMorteComRegraDoCaixaoNaTx(
        txSemInconsistenciaExistente,
        { id: "vampiro-corrompido", campaignId: "campanha-1", templateVersionId: null },
        { [CHAVE_VAMPIRO]: metadata },
        { hpAtual: 0, em: "2026-12-14T12:00:00.000Z", causa: "Dano letal" },
      );
      assert.equal(resultado.morteNova, null,
        "metadata reservada presente, mas inválida, não confirma morte definitiva");
      assert.equal((resultado.dados as Record<string, unknown>)[CHAVE_VAMPIRO], metadata);
    }
  });

  it("não interpreta timestamp legado de HP zero como prova de entrada no caixão", () => {
    const legado = {
      ...raiz(),
      torporIniciadoEm: "2026-12-14T12:00:00.000Z",
    };
    const estado = lerEstadoVampiro({ [CHAVE_VAMPIRO]: legado });
    assert.ok(estado);
    assert.equal(estado.torporDentroCaixao, false);
    assert.equal(estado.torporInicioMundoMs, null);
  });

  it("inicia o torpor somente na colocação física dentro do próprio caixão", () => {
    const colocado = colocarVampiroNoCaixao(raiz(), 15 * 60 * 1000);
    assert.ok(colocado);
    assert.equal(colocado.torporDentroCaixao, true);
    assert.equal(colocado.torporInicioMundoMs, 15 * 60 * 1000);
    assert.equal(colocado.torporIniciadoEm, null);
    assert.equal(colocarVampiroNoCaixao(colocado, 20 * 60 * 1000)?.torporInicioMundoMs, 15 * 60 * 1000,
      "repetir a ação não reinicia nem estende o prazo");
  });

  it("retirar do caixão apaga todo o progresso e a reentrada começa do zero", () => {
    const colocado = colocarVampiroNoCaixao(raiz(), 15 * 60 * 1000);
    assert.ok(colocado);
    const retirado = retirarVampiroDoCaixao(colocado);
    assert.equal(retirado.torporDentroCaixao, false);
    assert.equal(retirado.torporInicioMundoMs, null);
    const recolocado = colocarVampiroNoCaixao(retirado, 90 * 60 * 1000);
    assert.ok(recolocado);
    assert.equal(recolocado.torporInicioMundoMs, 90 * 60 * 1000);
  });

  it("conta apenas noites completas posteriores à entrada no caixão", () => {
    const hora = 60 * 60 * 1000;
    const dia = 24 * hora;
    const noite = 20 * hora;

    // Entrada às 22h: não conta a noite que já começou às 20h.
    assert.equal(contarNoitesCompletasDoTorpor(noite + 2 * hora, noite + 10 * hora), 0);
    assert.equal(contarNoitesCompletasDoTorpor(noite + 2 * hora, noite + dia + 6 * hora), 0);
    assert.equal(contarNoitesCompletasDoTorpor(noite + 2 * hora, noite + dia + 10 * hora), 1);
    // Depois de mais uma noite inteira, o contador chega a duas.
    assert.equal(contarNoitesCompletasDoTorpor(noite + 2 * hora, noite + 2 * dia + 10 * hora), 2);

    // Entrada às 20h exatas conta essa noite quando chega às 6h.
    assert.equal(contarNoitesCompletasDoTorpor(noite, noite + 10 * hora), 1);
    // Entrada às 5h exige a próxima noite inteira, não os 60 minutos restantes.
    assert.equal(contarNoitesCompletasDoTorpor(5 * hora, 6 * hora), 0);
    assert.equal(contarNoitesCompletasDoTorpor(5 * hora, dia + 6 * hora), 1);
  });

  it("aplica a duração de torpor aprovada por geração", () => {
    assert.deepEqual(
      Array.from({ length: 13 }, (_, i) => duracaoTorporNoites(i + 1)),
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14, 15],
    );
    assert.equal(duracaoTorporNoites(0), null);
    assert.equal(duracaoTorporNoites(1.5), null);
    assert.equal(duracaoTorporNoites(Number.MAX_SAFE_INTEGER), null,
      "geração que faria overflow ao somar +2 não possui duração segura");
  });

  it("durante torpor aceita só dano especial e bloqueia metadata incoerente", () => {
    const dentro = { [CHAVE_VAMPIRO]: {
      ...raiz(), torporDentroCaixao: true, torporInicioMundoMs: 100,
    } };
    assert.equal(podeSofrerDanoDuranteTorpor(dentro, null), false);
    assert.equal(podeSofrerDanoDuranteTorpor(dentro, "fogo"), true);
    assert.equal(podeSofrerDanoDuranteTorpor(dentro, "luz_solar"), true);
    assert.equal(podeSofrerDanoDuranteTorpor(dentro, "consagrado"), true);
    assert.equal(podeSofrerDanoDuranteTorpor(dentro, "sobrenatural"), true);
    assert.equal(podeSofrerDanoDuranteTorpor({
      [CHAVE_VAMPIRO]: { ...raiz(), torporDentroCaixao: true, torporInicioMundoMs: null },
    }, "fogo"), false);
    assert.equal(podeSofrerDanoDuranteTorpor({
      [CHAVE_VAMPIRO]: { ...raiz(), torporDentroCaixao: false, torporInicioMundoMs: 100 },
    }, "fogo"), false);
    for (const invalido of [null, "vampiro", 1, [], true]) {
      assert.equal(podeSofrerDanoDuranteTorpor({ [CHAVE_VAMPIRO]: invalido }, "fogo"), false,
        "metadata reservada não-objeto falha fechado");
    }
  });

  it("não inicia torpor se o caixão já foi destruído ou o relógio é inválido", () => {
    assert.equal(colocarVampiroNoCaixao({
      ...raiz(), caixaoDestruidoEm: "2026-12-14T12:00:00.000Z",
      caixaoDestruidoPor: "mestre-1",
    }, 100), null);
    assert.equal(colocarVampiroNoCaixao(raiz(), -1), null);
    assert.equal(colocarVampiroNoCaixao(raiz(), 1.5), null);
  });

  it("HP zero após destruição explícita do caixão usa o avaliador canônico", () => {
    const destruido = {
      ...raiz(),
      caixaoDestruidoEm: "2026-12-14T12:01:00.000Z",
      caixaoDestruidoPor: "mestre-1",
    };
    const morte = avaliarMorteComRegraDoCaixaoNaTx(
      txComCaixaoIntegro,
      { campaignId: "campanha-1", templateVersionId: null },
      { [CHAVE_VAMPIRO]: destruido },
      { hpAtual: 0, em: "2026-12-14T12:02:00.000Z", causa: "Destruição do caixão pessoal" },
    );
    assert.equal(morte.morteNova?.em, "2026-12-14T12:02:00.000Z");
    assert.equal(morte.morteNova?.causa, "Destruição do caixão pessoal");
  });

  it("retry de morte vigente não cria uma segunda epoch", () => {
    const dados = {
      [CHAVE_VAMPIRO]: {
        ...raiz(),
        caixaoDestruidoEm: "2026-12-14T12:01:00.000Z",
        caixaoDestruidoPor: "mestre-1",
      },
      __morte: [{ em: "2026-12-14T12:02:00.000Z", causa: "Destruição do caixão pessoal", revertidaEm: null }],
    };
    const morte = avaliarMorteComRegraDoCaixaoNaTx(
      txComCaixaoIntegro,
      { campaignId: "campanha-1", templateVersionId: null },
      dados,
      { hpAtual: 0, em: "2026-12-14T12:03:00.000Z" },
    );
    assert.equal(morte.morteNova, null);
    assert.equal((morte.dados.__morte as unknown[]).length, 1);
  });
});
