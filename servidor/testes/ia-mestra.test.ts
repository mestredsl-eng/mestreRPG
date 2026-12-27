import test from "node:test";
import assert from "node:assert/strict";
import { entradaGeracaoSchema, saidaNarrativaSchema, validarSaidaNarrativa } from "../src/ia-mestra/contratos.js";
import { ErroProvedorIA, gerarComModelo, lerConfigProvedor } from "../src/ia-mestra/provedor.js";
import { lerItensSnapshotAcervo, recuperarConhecimentoAcervo } from "../src/ia-mestra/conhecimento.js";
import { mapearReferenciasAcervo, entradaTurnoMestreIASchema, saidaTurnoMestreIASchema, validarSaidaTurnoMestreIA, validarNaoDivulgacaoReservada, gerarDecisaoTurnoMestreIA } from "../src/ia-mestra/runtime.js";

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
      // Resposta completa sem finish_reason não prova que o modelo terminou.
      { choices: [{ message: { content: JSON.stringify(saida) } }] },
      { choices: [{ finish_reason: null, message: { content: JSON.stringify(saida) } }] },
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


const entradaTurnoTeste = {
  modoOperacional: "mestre_ia" as const,
  campanha: { id: "cmp-runtime", nome: "Noite Eterna", sistema: "Vampire: The Masquerade", universo: "vampire_the_masquerade" as const, edicao: "V20" as const, resumo: "Uma disputa entre clãs ameaça a cidade." },
  sessao: { id: "ses-runtime", numero: 1, nome: "A primeira noite", resumo: "Os personagens chegam à cidade." },
  mensagemJogador: {
    id: "msg-runtime", autorId: "usr-jogador", personagemId: "char-jogador",
    emissor: "Jogador", tipo: "acao" as const,
    conteudo: "Examino a carta e procuro sinais de falsificação.",
  },
  contextoPublico: {
    estadoNarrativo: "Os personagens estão em um arquivo antigo.",
    historico: [{ tipo: "sistema" as const, emissor: "Narrador", conteudo: "A chuva cai sobre a cidade." }],
    personagensJogadores: [{
      id: "char-jogador", nome: "Ariadne", jogador: "Jogador",
      capacidadesTestaveis: [{ campoId: "cap_1", nome: "Investigação" }],
    }],
    npcsDisponiveis: [{ id: "npc-arquivista", nome: "Helena", resumoPublico: "Arquivista que trabalha no prédio." }],
    referenciasRegras: [{
      livro: "Vampire V20", sistema: "Vampire: The Masquerade", edicao: "V20", edicaoFonte: "V20", universo: "vampire_the_masquerade" as const,
      versaoAplicada: 2, tipo: "habilidade", chave: "investigacao",
      nome: "Investigação", definicao: "Conhecimento aplicado à pesquisa de pistas.",
    }],
  },
};

const saidaTurnoTeste = {
  mensagensPublicas: [
    { tipo: "narracao" as const, npcId: null, conteudo: "O papel apresenta uma marca recente perto da assinatura." },
    { tipo: "dialogo_npc" as const, npcId: "npc-arquivista", conteudo: "Essa carta passou pelas minhas mãos ontem." },
  ],
  perguntaAosJogadores: "Você compara a marca com os registros do arquivo?",
  solicitacoesDeTeste: [{
    personagemId: "char-jogador",
    campoId: "cap_1",
    acao: "Identificar a origem da marca no papel.",
    motivo: "A origem não é evidente pela inspeção inicial.",
    periciaSugerida: "Investigação",
    visibilidade: "publica" as const,
  }],
  notaPrivadaMestre: "A marca foi feita após o registro original.",
  resumoContinuidade: "O grupo investiga uma carta com uma marca possivelmente recente.",
};

test("contrato do runtime separa modo operacional do tipo de geração narrativa", () => {
  assert.equal(entradaTurnoMestreIASchema.parse(entradaTurnoTeste).modoOperacional, "mestre_ia");
  assert.equal(entradaTurnoMestreIASchema.safeParse({
    ...entradaTurnoTeste, modoOperacional: "cena",
  }).success, false);
  assert.equal(saidaTurnoMestreIASchema.safeParse(saidaTurnoTeste).success, true);
});

test("contexto Mestre IA aceita geografia municipal e rejeita coordenadas inválidas", () => {
  const geografia = {
    cidade: "São Paulo",
    estado: "São Paulo",
    pais: "Brasil",
    centro: { lat: -23.5505, lon: -46.6333 },
    precisao: "centro_municipal_aproximado" as const,
    fonte: "referencia_manual" as const,
  };
  const entradaComCidade = entradaTurnoMestreIASchema.parse({
    ...entradaTurnoTeste,
    campanha: { ...entradaTurnoTeste.campanha, geografia },
  });
  assert.deepEqual(entradaComCidade.campanha.geografia, geografia);
  assert.equal(entradaTurnoMestreIASchema.parse(entradaTurnoTeste).campanha.geografia, null);
  assert.equal(entradaTurnoMestreIASchema.safeParse({
    ...entradaTurnoTeste,
    campanha: {
      ...entradaTurnoTeste.campanha,
      geografia: { ...geografia, centro: { lat: -23.5505, lon: 240 } },
    },
  }).success, false);
});

test("Mestre IA não pode solicitar testes privados sem fluxo de consentimento próprio", () => {
  const saidaPrivada = {
    ...saidaTurnoTeste,
    solicitacoesDeTeste: [{
      ...saidaTurnoTeste.solicitacoesDeTeste[0]!,
      visibilidade: "privada",
    }],
  };
  assert.equal(saidaTurnoMestreIASchema.safeParse(saidaPrivada).success, false);
});

test("entrada do runtime aceita resultado público de rolagem como evento da mesa", () => {
  const eventoJogador = entradaTurnoMestreIASchema.parse({
    ...entradaTurnoTeste,
    mensagemJogador: {
      id: "mensagem_atual",
      autorId: "jogador_1",
      personagemId: null,
      emissor: "Jogador 1",
      tipo: "rolagem",
      conteudo: "Ariadne rolou 3d10: 6, 8, 9 — 3 sucessos.",
    },
  });
  assert.equal(eventoJogador.mensagemJogador.tipo, "rolagem");

  const eventoMestre = entradaTurnoMestreIASchema.parse({
    ...entradaTurnoTeste,
    mensagemJogador: {
      id: "mensagem_atual",
      autorId: "mestre",
      personagemId: null,
      emissor: "Mestre",
      tipo: "rolagem",
      conteudo: "O Mestre rolou 3d10: 2, 4, 5 — nenhum sucesso.",
    },
  });
  assert.equal(eventoMestre.mensagemJogador.autorId, "mestre");
});

test("saída pública bloqueia reprodução literal de anotações reservadas", () => {
  const entradaComSegredo = entradaTurnoMestreIASchema.parse({
    ...entradaTurnoTeste,
    contextoReservado: {
      notasMestre: [{
        titulo: "A guardiã oculta",
        conteudo: "A guardiã protege a passagem sob o teatro antigo.",
        categoria: "segredo",
      }],
    },
  });
  const saidaSegura = saidaTurnoTeste;
  assert.doesNotThrow(() => validarNaoDivulgacaoReservada(saidaSegura, entradaComSegredo));

  const mensagemVazando = {
    ...saidaTurnoTeste,
    mensagensPublicas: [{
      tipo: "narracao" as const,
      npcId: null,
      conteudo: "A guardiã protege a passagem sob o teatro antigo.",
    }],
  };
  assert.throws(
    () => validarSaidaTurnoMestreIA(mensagemVazando, entradaComSegredo),
    /anotação reservada do Mestre/,
  );

  const resumoVazando = {
    ...saidaTurnoTeste,
    resumoContinuidade: "A guardiã protege a passagem sob o teatro antigo.",
  };
  assert.throws(
    () => validarSaidaTurnoMestreIA(resumoVazando, entradaComSegredo),
    /anotação reservada do Mestre/,
  );

  const testeVazando = {
    ...saidaTurnoTeste,
    solicitacoesDeTeste: [{
      ...saidaTurnoTeste.solicitacoesDeTeste[0]!,
      acao: "A guardiã protege a passagem sob o teatro antigo.",
    }],
  };
  assert.throws(
    () => validarSaidaTurnoMestreIA(testeVazando, entradaComSegredo),
    /anotação reservada do Mestre/,
    "a ação publicada no chat do teste também precisa passar pela guarda",
  );

  const motivoVazando = {
    ...saidaTurnoTeste,
    solicitacoesDeTeste: [{
      ...saidaTurnoTeste.solicitacoesDeTeste[0]!,
      motivo: "A guardiã protege a passagem sob o teatro antigo.",
      visibilidade: "publica" as const,
    }],
  };
  assert.throws(
    () => validarSaidaTurnoMestreIA(motivoVazando, entradaComSegredo),
    /anotação reservada do Mestre/,
    "a mesma proteção cobre solicitações privadas destinadas ao jogador",
  );
});

test("runtime bloqueia mistura de edições e mapeia o snapshot do Acervo para o contexto do turno", () => {
  const mixedEdition = {
    ...entradaTurnoTeste,
    contextoPublico: {
      ...entradaTurnoTeste.contextoPublico,
      referenciasRegras: [{
        ...entradaTurnoTeste.contextoPublico.referenciasRegras[0]!,
        edicao: "V5",
      }],
    },
  };
  assert.equal(entradaTurnoMestreIASchema.safeParse(mixedEdition).success, false);

  const mixedUniverse = {
    ...entradaTurnoTeste,
    contextoPublico: {
      ...entradaTurnoTeste.contextoPublico,
      referenciasRegras: [{
        ...entradaTurnoTeste.contextoPublico.referenciasRegras[0]!,
        universo: "werewolf_the_apocalypse",
      }],
    },
  };
  assert.equal(entradaTurnoMestreIASchema.safeParse(mixedUniverse).success, false);

  const knowledge = recuperarConhecimentoAcervo([
    {
      titulo: "Vampiro V20",
      sistema: "Vampiro: A Máscara",
      edicao: "V20 / 20th Anniversary",
      versaoAplicada: 9,
      snapshot: [{
        kind: "disciplina", key: "auspicios", name: "Auspícios",
        definition: { regra: "Regra do snapshot V20" },
      }],
    },
  ], "vampire_the_masquerade", "V20", "Auspícios");
  const mapped = mapearReferenciasAcervo(knowledge);
  assert.equal(mapped.length, 1);
  assert.equal(mapped[0]?.universo, "vampire_the_masquerade");
  assert.equal(mapped[0]?.edicao, "V20");
  assert.equal(mapped[0]?.edicaoFonte, "V20 / 20th Anniversary");
  assert.equal(mapped[0]?.versaoAplicada, 9);
});

test("runtime rejeita diálogos de NPCs fora da sessão e testes para PCs não participantes", () => {
  assert.throws(() => validarSaidaTurnoMestreIA({
    ...saidaTurnoTeste,
    mensagensPublicas: [{ tipo: "dialogo_npc", npcId: "npc-fora-da-campanha", conteudo: "Olá." }],
  }, entradaTurnoTeste), /NPC que não pertence/);

  assert.throws(() => validarSaidaTurnoMestreIA({
    ...saidaTurnoTeste,
    solicitacoesDeTeste: [{
      personagemId: "npc-arquivista", campoId: "cap_1", acao: "Atacar", motivo: "Combate",
      periciaSugerida: null, visibilidade: "publica",
    }],
  }, entradaTurnoTeste), /personagem que não pertence/);
});

test("entrada do runtime rejeita personagem de jogador estranho e IDs duplicados", () => {
  assert.equal(entradaTurnoMestreIASchema.safeParse({
    ...entradaTurnoTeste,
    mensagemJogador: { ...entradaTurnoTeste.mensagemJogador, personagemId: "char-fora" },
  }).success, false);
  assert.equal(entradaTurnoMestreIASchema.safeParse({
    ...entradaTurnoTeste,
    contextoPublico: {
      ...entradaTurnoTeste.contextoPublico,
      npcsDisponiveis: [
        ...entradaTurnoTeste.contextoPublico.npcsDisponiveis,
        ...entradaTurnoTeste.contextoPublico.npcsDisponiveis,
      ],
    },
  }).success, false);
});

test("geração de turno usa Structured Outputs específico sem alterar o contrato legado", async () => {
  const names = [
    "IA_MESTRA_HABILITADA", "IA_MESTRA_PERMITIR_ENVIO_EXTERNO",
    "IA_MESTRA_API_KEY", "IA_MESTRA_MODEL", "IA_MESTRA_BASE_URL",
    "IA_MESTRA_MAX_TOKENS",
  ] as const;
  const previous = new Map(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  process.env.IA_MESTRA_HABILITADA = "true";
  process.env.IA_MESTRA_PERMITIR_ENVIO_EXTERNO = "true";
  process.env.IA_MESTRA_API_KEY = "fake-runtime-key";
  process.env.IA_MESTRA_BASE_URL = "https://api.openai.com/v1";
  process.env.IA_MESTRA_MODEL = "mock-turn-model";
  process.env.IA_MESTRA_MAX_TOKENS = "1800";

  let requestBody: Record<string, unknown> | null = null;
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return new Response(JSON.stringify({
      model: "mock-turn-model",
      choices: [{ message: { content: JSON.stringify(saidaTurnoTeste) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 77, completion_tokens: 123 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  try {
    const result = await gerarDecisaoTurnoMestreIA(entradaTurnoTeste);
    assert.equal(result.model, "mock-turn-model");
    assert.equal(result.output.mensagensPublicas.length, 2);
    const format = requestBody?.response_format as { json_schema?: { name?: string; strict?: boolean } };
    assert.equal(format.json_schema?.name, "ia_mestra_turno");
    assert.equal(format.json_schema?.strict, true);
  } finally {
    globalThis.fetch = originalFetch;
    for (const name of names) {
      const value = previous.get(name);
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("todos os eventos de combate usam resumos fixos sem nomes, IDs ou dados táticos", async () => {
  const {
    resumirEventoTurnoMesaMestreIA,
    tipoEventoTurnoMesaMestreIA,
    resumirEventoPublicoMestreIA,
  } = await import("../src/lib/ia-mestra-eventos.js");
  const casos = [
    ["iniciativa", "iniciativa_definida", "EVENTO_PUBLICO_COMBATE: iniciativa definida."],
    ["iniciar", "turnos_iniciados", "EVENTO_PUBLICO_COMBATE: sequência de turnos iniciada."],
    ["avancar", "turno_avancado", "EVENTO_PUBLICO_COMBATE: turno avançado."],
    ["voltar", "turno_anterior_restaurado", "EVENTO_PUBLICO_COMBATE: turno anterior restaurado."],
    ["pular", "turno_pulado", "EVENTO_PUBLICO_COMBATE: turno pulado."],
    ["definirOrdem", "ordem_turnos_atualizada", "EVENTO_PUBLICO_COMBATE: ordem de turnos atualizada."],
    ["encerrar", "turnos_encerrados", "EVENTO_PUBLICO_COMBATE: sequência de turnos encerrada."],
  ] as const;
  for (const [acao, evento, esperado] of casos) {
    assert.equal(tipoEventoTurnoMesaMestreIA(acao), evento);
    const resumo = resumirEventoTurnoMesaMestreIA(acao);
    assert.equal(resumo, esperado);
  }

  const eventosCombate = [
    "encontro_iniciado", "iniciativa_redefinida", "turno_atualizado",
    "encontro_encerrado", "turnos_encerrados", "ataque_sucesso", "ataque_sem_sucesso",
  ] as const;
  assert.throws(
    () => resumirEventoPublicoMestreIA("texto_livre" as never),
    /Evento público da IA Mestra inválido/,
  );
  for (const evento of eventosCombate) {
    const resumo = resumirEventoPublicoMestreIA(evento);
    for (const dadoPrivado of [
      "Ariadne", "Helena", "Caçador", "Faca de caça",
      "player:", "npc:", "pool", "dado", "posição", "dano final",
    ]) {
      assert.equal(resumo.toLowerCase().includes(dadoPrivado.toLowerCase()), false);
    }
  }
});
