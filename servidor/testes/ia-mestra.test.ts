import test from "node:test";
import assert from "node:assert/strict";
import { entradaGeracaoSchema, saidaNarrativaSchema, validarSaidaNarrativa } from "../src/ia-mestra/contratos.js";
import { lerConfigProvedor } from "../src/ia-mestra/provedor.js";

const pedido = {
  mode: "enredo",
  prompt: "Crie um arco de investigação com três revelações progressivas.",
  universe: "original",
  edition: "original",
  consent: true,
};
const saida = {
  title: "A cidade sob o véu",
  summary: "Uma série de desaparecimentos ameaça revelar um segredo antigo.",
  narrative: "A chuva transforma as ruas em espelhos escuros.",
  sections: [{ heading: "Abertura", content: "Uma testemunha procura o grupo." }],
  hooks: ["Uma fotografia contém alguém que deveria estar morto."],
  npcProposals: [{
    name: "Helena", role: "Arquivista", motivation: "Proteger a irmã",
    secret: "Ocultou um documento", knowledgeLimits: ["Conhece apenas os registros que consultou."],
  }],
  consequences: [{
    trigger: "Os personagens entregam o documento",
    proposal: "A facção aumenta sua vigilância", requiresMasterApproval: true,
  }],
  possibleEndings: [{
    title: "O pacto", condition: "O grupo negocia com a facção",
    description: "O segredo é preservado, mas uma dívida permanece.",
  }],
  openQuestions: ["Quem financiou a busca?"],
};

test("contrato aceita solicitação narrativa válida com consentimento", () => {
  assert.equal(entradaGeracaoSchema.parse(pedido).mode, "enredo");
});
test("consentimento explícito para envio externo é obrigatório", () => {
  const { consent: _consent, ...withoutConsent } = pedido;
  assert.equal(entradaGeracaoSchema.safeParse(withoutConsent).success, false);
});
test("contrato bloqueia mistura de universo e edição", () => {
  assert.equal(entradaGeracaoSchema.safeParse({
    ...pedido, universe: "werewolf_the_apocalypse", edition: "V20",
  }).success, false);
});
test("modo NPC exige personagem e aceita fatos de conhecimento declarados explicitamente", () => {
  const valid = entradaGeracaoSchema.safeParse({
    ...pedido,
    mode: "npc",
    characterId: "npc-campanha",
    npcKnowledgeFacts: ["A arquivista viu a testemunha entrar na taverna."],
  });
  assert.equal(valid.success, true);

  const invalid = entradaGeracaoSchema.safeParse({
    ...pedido,
    mode: "enredo",
    npcKnowledgeFacts: ["Fato que não pertence a uma requisição NPC."],
  });
  assert.equal(invalid.success, false);
});
test("saída estruturada válida é aceita", () => {
  assert.deepEqual(validarSaidaNarrativa(saida), saida);
});
test("consequência sem aprovação do Mestre é rejeitada", () => {
  const invalid = structuredClone(saida);
  invalid.consequences[0].requiresMasterApproval = false;
  assert.equal(saidaNarrativaSchema.safeParse(invalid).success, false);
});
test("provedor fica desligado sem os dois opt-ins de servidor", () => {
  assert.equal(lerConfigProvedor({
    IA_MESTRA_HABILITADA: "true",
    IA_MESTRA_PERMITIR_ENVIO_EXTERNO: "false",
    IA_MESTRA_API_KEY: "nao-usar",
    IA_MESTRA_MODEL: "modelo-teste",
  }), null);
});
test("provedor rejeita HTTP externo", () => {
  assert.throws(() => lerConfigProvedor({
    IA_MESTRA_HABILITADA: "true",
    IA_MESTRA_PERMITIR_ENVIO_EXTERNO: "true",
    IA_MESTRA_API_KEY: "teste",
    IA_MESTRA_MODEL: "modelo",
    IA_MESTRA_BASE_URL: "http://example.com/v1",
  }));
});
