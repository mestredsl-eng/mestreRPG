import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CHAVE_VAMPIRO,
  avaliarMorteComRegraDoCaixaoNaTx,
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
});

const txSemConsulta = {} as never;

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
      { ...raiz(), caixaoInventoryEntryId: "" },
      { ...raiz(), caixaoDestruidoEm: "ontem" },
      { ...raiz(), caixaoDestruidoPor: "" },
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

  it("HP zero com caixão intacto não cria epoch de morte", () => {
    const dados = { [CHAVE_VAMPIRO]: raiz() };
    const morte = avaliarMorteComRegraDoCaixaoNaTx(
      txSemConsulta,
      { campaignId: "campanha-1", templateVersionId: null },
      dados,
      { hpAtual: 0, em: "2026-12-14T12:00:00.000Z", causa: "Dano letal" },
    );
    assert.equal(morte.morteNova, null);
    assert.equal(morte.dados, dados);
  });

  it("HP zero após destruição explícita do caixão usa o avaliador canônico", () => {
    const destruido = {
      ...raiz(),
      caixaoDestruidoEm: "2026-12-14T12:01:00.000Z",
      caixaoDestruidoPor: "mestre-1",
    };
    const morte = avaliarMorteComRegraDoCaixaoNaTx(
      txSemConsulta,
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
      txSemConsulta,
      { campaignId: "campanha-1", templateVersionId: null },
      dados,
      { hpAtual: 0, em: "2026-12-14T12:03:00.000Z" },
    );
    assert.equal(morte.morteNova, null);
    assert.equal((morte.dados.__morte as unknown[]).length, 1);
  });
});
