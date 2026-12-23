import test from "node:test";
import assert from "node:assert/strict";
import { entradaGeracaoSchema, saidaNarrativaSchema, validarSaidaNarrativa } from "../src/ia-mestra/contratos.js";
import { ErroProvedorIA, gerarComModelo, lerConfigProvedor } from "../src/ia-mestra/provedor.js";
import { lerItensSnapshotAcervo, recuperarConhecimentoAcervo } from "../src/ia-mestra/conhecimento.js";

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
test("provedor usa max_completion_tokens e não fixa temperature", async () => {
  const nomes = [
    "IA_MESTRA_HABILITADA",
    "IA_MESTRA_PERMITIR_ENVIO_EXTERNO",
    "IA_MESTRA_API_KEY",
    "IA_MESTRA_BASE_URL",
    "IA_MESTRA_MODEL",
    "IA_MESTRA_MAX_TOKENS",
  ] as const;
  const anteriores = new Map(nomes.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  for (const [name, value] of Object.entries({
    IA_MESTRA_HABILITADA: "true",
    IA_MESTRA_PERMITIR_ENVIO_EXTERNO: "true",
    IA_MESTRA_API_KEY: "token-falso-de-teste",
    IA_MESTRA_BASE_URL: "https://api.openai.com/v1",
    IA_MESTRA_MODEL: "gpt-6.3-astra",
    IA_MESTRA_MAX_TOKENS: "900",
  })) process.env[name] = value;

  let requestUrl = "";
  let requestBody: Record<string, unknown> | null = null;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requestUrl = String(input);
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({
      model: "gpt-6.3-astra",
      choices: [{ message: { content: JSON.stringify(saida) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 40, completion_tokens: 90 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  try {
    const result = await gerarComModelo([
      { role: "developer", content: "Retorne somente JSON." },
      { role: "user", content: "Crie uma cena curta." },
    ]);
    assert.equal(result.model, "gpt-6.3-astra");
    assert.equal(requestUrl, "https://api.openai.com/v1/chat/completions");
    assert.equal(requestBody?.max_completion_tokens, 900);
    assert.equal("max_tokens" in (requestBody ?? {}), false);
    assert.equal("temperature" in (requestBody ?? {}), false);
    const format = requestBody?.response_format as {
      type: string;
      json_schema: { name: string; strict: boolean; schema: { required: string[]; additionalProperties: boolean } };
    };
    assert.equal(format.type, "json_schema");
    assert.equal(format.json_schema.name, "ia_mestra_narrativa");
    assert.equal(format.json_schema.strict, true);
    assert.equal(format.json_schema.schema.additionalProperties, false);
    assert.deepEqual(format.json_schema.schema.required, [
      "title", "summary", "narrative", "sections", "hooks",
      "npcProposals", "consequences", "possibleEndings", "openQuestions",
    ]);
    const messages = requestBody?.messages as { role: string }[];
    assert.equal(messages[0]?.role, "developer");
  } finally {
    globalThis.fetch = originalFetch;
    for (const name of nomes) {
      const value = anteriores.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("provedor rejeita truncamento, filtro de conteúdo e recusa explícita", async () => {
  const nomes = ["IA_MESTRA_HABILITADA", "IA_MESTRA_PERMITIR_ENVIO_EXTERNO", "IA_MESTRA_API_KEY", "IA_MESTRA_MODEL"] as const;
  const anteriores = new Map(nomes.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  process.env.IA_MESTRA_HABILITADA = "true";
  process.env.IA_MESTRA_PERMITIR_ENVIO_EXTERNO = "true";
  process.env.IA_MESTRA_API_KEY = "token-falso-de-teste";
  process.env.IA_MESTRA_MODEL = "modelo-teste";
  try {
    const respostas = [
      { choices: [{ finish_reason: "length", message: { content: JSON.stringify(saida) } }] },
      { choices: [{ finish_reason: "content_filter", message: { content: null } }] },
      { choices: [{ finish_reason: "stop", message: { content: null, refusal: "Não posso atender." } }] },
    ];
    for (const payload of respostas) {
      globalThis.fetch = (async () => new Response(JSON.stringify(payload), {
        status: 200, headers: { "Content-Type": "application/json" },
      })) as typeof fetch;
      await assert.rejects(
        () => gerarComModelo([{ role: "user", content: "Crie uma proposta narrativa." }]),
        (error: unknown) => error instanceof ErroProvedorIA && error.codigo === "resposta_invalida",
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
    for (const name of nomes) {
      const value = anteriores.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("provedor limita o tamanho do corpo recebido e não segue redirects", async () => {
  const nomes = [
    "IA_MESTRA_HABILITADA",
    "IA_MESTRA_PERMITIR_ENVIO_EXTERNO",
    "IA_MESTRA_API_KEY",
    "IA_MESTRA_MODEL",
  ] as const;
  const anteriores = new Map(nomes.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  process.env.IA_MESTRA_HABILITADA = "true";
  process.env.IA_MESTRA_PERMITIR_ENVIO_EXTERNO = "true";
  process.env.IA_MESTRA_API_KEY = "token-falso-de-teste";
  process.env.IA_MESTRA_MODEL = "modelo-teste";

  let redirectMode: RequestRedirect | undefined;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    redirectMode = init?.redirect;
    const oversized = " ".repeat(128 * 1024 + 1);
    return new Response(oversized, {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  try {
    await assert.rejects(
      () => gerarComModelo([{ role: "user", content: "Crie uma cena narrativa." }]),
      (error: unknown) => error instanceof ErroProvedorIA && error.codigo === "resposta_invalida",
    );
    assert.equal(redirectMode, "error");
  } finally {
    globalThis.fetch = originalFetch;
    for (const name of nomes) {
      const value = anteriores.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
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


test("recuperação do Acervo usa apenas livros aplicados da mesma edição e prioriza itens relevantes", () => {
  const resultado = recuperarConhecimentoAcervo([
    {
      titulo: "Vampiro V20 - Livro Básico",
      sistema: "Vampiro: A Máscara",
      edicao: "V20",
      versaoAplicada: 4,
      snapshot: [
        { kind: "disciplina", key: "auspicios", name: "Auspícios", category: "Disciplinas", definition: { niveis: ["Sentidos Aguçados", "Percepção da Aura"] }, ordem: 2 },
        { kind: "cla", key: "brujah", name: "Brujah", category: "Clãs", definition: { disciplinas: ["Potência", "Rapidez", "Presença"] }, ordem: 1 },
      ],
    },
    {
      titulo: "Vampiro V5 - Livro Básico",
      sistema: "Vampiro: A Máscara",
      edicao: "V5",
      versaoAplicada: 2,
      snapshot: [{ kind: "disciplina", key: "fome", name: "Fome", definition: { regra: "V5" } }],
    },
    {
      titulo: "Lobisomem W20",
      sistema: "Werewolf: The Apocalypse",
      edicao: "W20",
      versaoAplicada: 1,
      snapshot: [{ kind: "renome", key: "gloria", name: "Glória", definition: {} }],
    },
  ], "vampire_the_masquerade", "V20", "Quero uma cena envolvendo Brujah e suas disciplinas.");

  assert.equal(resultado.livrosCompativeis.length, 1);
  assert.equal(resultado.livrosCompativeis[0]?.versaoAplicada, 4);
  assert.equal(resultado.totalItensDisponiveis, 2);
  assert.equal(resultado.itens[0]?.chave, "brujah");
  assert.equal(resultado.itens.every((item) => item.edicao === "V20"), true);
});

test("recuperação lê snapshots legados e formato 2 sem misturar edições", () => {
  const legacy = lerItensSnapshotAcervo([
    { kind: "disciplina", key: "dominate", name: "Dominação", definition: { exemplo: "V20" } },
  ]);
  const v2 = lerItensSnapshotAcervo({
    formato: 2,
    itens: [{ kind: "regra_combate", key: "iniciativa", name: "Iniciativa", definition: { ordem: "destreza" } }],
    decisoes: {},
  });

  assert.equal(legacy.length, 1);
  assert.equal(v2.length, 1);
  assert.equal(v2[0]?.kind, "regra_combate");

  const resultado = recuperarConhecimentoAcervo([
    {
      titulo: "Vampire V20",
      sistema: "Vampire: The Masquerade",
      edicao: "V20 / 20th Anniversary",
      versaoAplicada: 1,
      snapshot: legacy,
    },
  ], "vampire_the_masquerade", "V5", "Dominação");
  assert.equal(resultado.livrosCompativeis.length, 0);
  assert.equal(resultado.itens.length, 0);
});


test("metadados incompletos usam título para identificar universo e edição sem adivinhar livro genérico", () => {
  const resultado = recuperarConhecimentoAcervo([
    {
      titulo: "Vampiro: A Máscara — V20 Livro Básico",
      sistema: "Mundo das Trevas",
      edicao: null,
      versaoAplicada: 3,
      snapshot: [{ kind: "disciplina", key: "presenca", name: "Presença", definition: {} }],
    },
    {
      titulo: "Livro Básico",
      sistema: "Mundo das Trevas",
      edicao: null,
      versaoAplicada: 1,
      snapshot: [{ kind: "regra", key: "generica", name: "Regra genérica", definition: {} }],
    },
  ], "vampire_the_masquerade", "V20", "Presença");

  assert.equal(resultado.livrosCompativeis.length, 1);
  assert.equal(resultado.livrosCompativeis[0]?.titulo, "Vampiro: A Máscara — V20 Livro Básico");
});
