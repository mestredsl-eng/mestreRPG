import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  candidaturaNpcTerminal,
  destinoTrabalhoNpcElegivel,
  deveBuscarVagaNpc,
  lerEstadoBuscaVagaNpc,
  NPC_BUSCA_VAGA_INTERVALO_MUNDO_MS,
  NPC_BUSCA_VAGA_INTERVALO_PAGINA_MUNDO_MS,
  npcPodeCandidatar,
  podeBuscarVagaNpc,
  registrarBuscaVagaNpc,
} from "../src/lib/npc-candidatura.js";

describe("candidatura autônoma NPC — acesso presencial e remoto", () => {
  it("permite candidatura remota sem currentPlaceId quando o gate Internet passa", () => {
    assert.equal(npcPodeCandidatar({ presenteNoLocal: false, internetElegivel: true }), true);
  });

  it("permite candidatura presencial no local da empresa sem dispositivo", () => {
    assert.equal(npcPodeCandidatar({ presenteNoLocal: true, internetElegivel: false }), true);
  });

  it("bloqueia candidatura remota sem Internet elegível e sem presença no local", () => {
    assert.equal(npcPodeCandidatar({ presenteNoLocal: false, internetElegivel: false }), false);
  });

  it("não trata presença em outro local como candidatura presencial", () => {
    assert.equal(npcPodeCandidatar({ presenteNoLocal: false, internetElegivel: false }), false);
  });
});

describe("busca de vagas NPC — candidatura terminal", () => {
  it("bloqueia apenas a repetição na vaga com candidatura já terminal", () => {
    assert.equal(candidaturaNpcTerminal("recusada"), true);
    assert.equal(candidaturaNpcTerminal("desistida"), true);
    assert.equal(candidaturaNpcTerminal("encerrada"), true);
    assert.equal(candidaturaNpcTerminal("aceita"), true);
  });

  it("mantém candidatura pendente reavaliável e permite vaga sem histórico", () => {
    assert.equal(candidaturaNpcTerminal("pendente"), false);
    assert.equal(candidaturaNpcTerminal(null), false);
    assert.equal(candidaturaNpcTerminal(undefined), false);
  });
});

describe("busca persistente de vagas NPC", () => {
  it("faz a primeira busca imediatamente e respeita o intervalo do relógio de mundo", () => {
    const inicial = {};
    assert.equal(deveBuscarVagaNpc(inicial, 10), true);
    const aposBusca = registrarBuscaVagaNpc(inicial, 10, "sem_vaga_compativel");
    assert.equal(deveBuscarVagaNpc(aposBusca, 10 + NPC_BUSCA_VAGA_INTERVALO_MUNDO_MS - 1), false);
    assert.equal(deveBuscarVagaNpc(aposBusca, 10 + NPC_BUSCA_VAGA_INTERVALO_MUNDO_MS), true);
  });

  it("não inicia outra busca quando o NPC já tem vínculo ativo, mesmo sem localização", () => {
    assert.equal(podeBuscarVagaNpc({
      possuiVinculoAtivo: true, data: {}, mundoMs: 10,
    }), false);
    assert.equal(podeBuscarVagaNpc({
      possuiVinculoAtivo: false, data: {}, mundoMs: 10,
    }), true);
  });

  it("persiste o resultado da última tentativa sem descartar outros dados da ficha", () => {
    const estado = registrarBuscaVagaNpc({ nome: "NPC", __outro: { preservado: true } }, 42, "sem_caixa");
    assert.deepEqual(estado.__outro, { preservado: true });
    assert.deepEqual(lerEstadoBuscaVagaNpc(estado), {
      ultimaBuscaMundoMs: 42,
      proximaBuscaMundoMs: 42 + NPC_BUSCA_VAGA_INTERVALO_MUNDO_MS,
      ultimoResultado: "sem_caixa",
      cursorVagaId: null,
    });
  });

  it("persiste cursor keyset e usa intervalo menor enquanto há próximas páginas", () => {
    const primeiraPagina = registrarBuscaVagaNpc(
      { nome: "NPC" }, 100, "sem_vaga_compativel",
      NPC_BUSCA_VAGA_INTERVALO_PAGINA_MUNDO_MS, "vaga-000256",
    );
    assert.deepEqual(lerEstadoBuscaVagaNpc(primeiraPagina), {
      ultimaBuscaMundoMs: 100,
      proximaBuscaMundoMs: 100 + NPC_BUSCA_VAGA_INTERVALO_PAGINA_MUNDO_MS,
      ultimoResultado: "sem_vaga_compativel",
      cursorVagaId: "vaga-000256",
    });
    assert.equal(deveBuscarVagaNpc(
      primeiraPagina, 100 + NPC_BUSCA_VAGA_INTERVALO_PAGINA_MUNDO_MS - 1,
    ), false);
    assert.equal(deveBuscarVagaNpc(
      primeiraPagina, 100 + NPC_BUSCA_VAGA_INTERVALO_PAGINA_MUNDO_MS,
    ), true);

    const cicloConcluido = registrarBuscaVagaNpc(
      primeiraPagina, 100 + NPC_BUSCA_VAGA_INTERVALO_PAGINA_MUNDO_MS,
      "sem_vaga_compativel", NPC_BUSCA_VAGA_INTERVALO_MUNDO_MS, null,
    );
    assert.equal(lerEstadoBuscaVagaNpc(cicloConcluido).cursorVagaId, null);
    assert.equal(deveBuscarVagaNpc(
      cicloConcluido, 100 + NPC_BUSCA_VAGA_INTERVALO_PAGINA_MUNDO_MS + NPC_BUSCA_VAGA_INTERVALO_MUNDO_MS - 1,
    ), false);
  });

  it("ignora vencimento persistido anterior à última busca", () => {
    const corrompido = {
      __trabalhoBusca: {
        ultimaBuscaMundoMs: 100,
        proximaBuscaMundoMs: 50,
        ultimoResultado: "sem_caixa",
      },
    };
    assert.equal(deveBuscarVagaNpc(corrompido, 100 + NPC_BUSCA_VAGA_INTERVALO_MUNDO_MS - 1), false);
    assert.equal(deveBuscarVagaNpc(corrompido, 100 + NPC_BUSCA_VAGA_INTERVALO_MUNDO_MS), true);
  });

  it("reabre a busca após regressão/restauração do relógio e falha fechado para tempo inválido", () => {
    const estado = registrarBuscaVagaNpc({}, 100, "sem_vaga_compativel");
    assert.equal(deveBuscarVagaNpc(estado, 50), true);
    assert.equal(deveBuscarVagaNpc(estado, Number.NaN), false);
    assert.equal(deveBuscarVagaNpc(estado, -1), false);
  });
});

describe("deslocamento de trabalho NPC — destino revalidado", () => {
  it("permite seguir apenas para loja ativa do empregador dentro do expediente", () => {
    assert.equal(destinoTrabalhoNpcElegivel({
      empresaVinculoId: "empresa-1",
      empresaLocalId: "empresa-1",
      lojaAberta: true,
      expedienteAberto: true,
    }), true);
  });

  it("cancela quando loja fechou, expediente encerrou ou local pertence a outra empresa", () => {
    const base = {
      empresaVinculoId: "empresa-1",
      empresaLocalId: "empresa-1",
      lojaAberta: true,
      expedienteAberto: true,
    };
    assert.equal(destinoTrabalhoNpcElegivel({ ...base, lojaAberta: false }), false);
    assert.equal(destinoTrabalhoNpcElegivel({ ...base, expedienteAberto: false }), false);
    assert.equal(destinoTrabalhoNpcElegivel({ ...base, empresaLocalId: "empresa-2" }), false);
    assert.equal(destinoTrabalhoNpcElegivel({ ...base, empresaLocalId: null }), false);
    assert.equal(destinoTrabalhoNpcElegivel({ ...base, empresaVinculoId: null }), false);
  });
});
