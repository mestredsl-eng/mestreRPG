// Homologação HTTP da IA Mestra com SQLite temporário e provedor simulado.
// Nunca usa credenciais reais nem acessa banco de campanha de produção.
import assert from "node:assert/strict";
import { before, after, beforeEach, afterEach, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const TMP = mkdtempSync(join(tmpdir(), "ia-mestra-http-"));
const DB_FILE = join(TMP, "banco", "mestre-rpg.db");
process.env.MESTRE_BANCO = DB_FILE;
process.env.MESTRE_ARQUIVOS = join(TMP, "arquivos");
process.env.MESTRE_BACKUPS = join(TMP, "backups");
process.env.MESTRE_STATE_DIR = join(TMP, "state");
process.env.IA_MESTRA_HABILITADA = "true";
process.env.IA_MESTRA_PERMITIR_ENVIO_EXTERNO = "true";
process.env.IA_MESTRA_API_KEY = "somente-token-falso-de-teste";
process.env.IA_MESTRA_MODEL = "mock-narrative-model";
process.env.IA_MESTRA_LIMITE_HORA = "20";

const MASTER = "usr-ia-master";
const MASTER2 = "usr-ia-master-2";
const PLAYER = "usr-ia-player";
const CAMPAIGN = "cmp-ia-main";
const OTHER_CAMPAIGN = "cmp-ia-other";
const SESSION = "ses-ia-main";
const FOREIGN_SESSION = "ses-ia-other";
const NPC = "npc-ia-main";
const TOKEN_MASTER = "token-master-ia-test";
const TOKEN_MASTER2 = "token-master-ia-test-2";
const TOKEN_PLAYER = "token-player-ia-test";

let db: import("../src/db/index.js").Db;
let schema: typeof import("../src/db/schema.js");
let router: typeof import("../src/routes/ia-mestra.js").iaMestraRouter;
let hashToken: typeof import("../src/lib/password.js").hashToken;
let fecharBanco: typeof import("../src/db/index.js").fecharBanco;
let server: ReturnType<typeof createServer>;
let baseUrl = "";
const originalFetch = globalThis.fetch;
let registrarChat: typeof import("../src/sockets/mesa.js").registrarChat;
let filaTurnos: typeof import("../src/ia-mestra/fila-turnos.js");

const narrativeOutput = {
  title: "A noite das três chaves",
  summary: "Uma sequência de pistas aponta para um segredo esquecido.",
  narrative: "A chuva cobre as ruas enquanto uma testemunha procura o grupo.",
  sections: [{ heading: "Abertura", content: "A testemunha entrega uma fotografia." }],
  hooks: ["A fotografia mostra uma pessoa desaparecida."],
  npcProposals: [{
    name: "Helena", role: "Arquivista", motivation: "Proteger a irmã",
    secret: "Ocultou um documento", knowledgeLimits: ["Conhece apenas os documentos que consultou."],
  }],
  consequences: [{
    trigger: "O grupo entrega a fotografia", proposal: "Uma facção passa a observar o grupo.",
    requiresMasterApproval: true,
  }],
  possibleEndings: [{
    title: "O segredo revelado", condition: "O grupo encontra o arquivo",
    description: "A verdade é exposta, mas um aliado perde a confiança do grupo.",
  }],
  openQuestions: ["Quem retirou a terceira chave?"],
};

async function bootstrap() {
  const autorizacao = spawnSync("node", [join(ROOT, "scripts", "autorizar-bootstrap.mjs"), "--confirmar-provisionamento"], {
    env: { ...process.env }, encoding: "utf8",
  });
  if (autorizacao.status !== 0) {
    throw new Error("autorizar-bootstrap falhou: " + autorizacao.stdout + autorizacao.stderr);
  }
  const migracao = spawnSync("node", [join(ROOT, "servidor", "dist", "db", "migrate.js")], {
    env: { ...process.env }, encoding: "utf8",
  });
  if (migracao.status !== 0) {
    throw new Error("migration falhou: " + migracao.stdout + migracao.stderr);
  }

  const dbModule = await import("../src/db/index.js");
  db = dbModule.getDb();
  fecharBanco = dbModule.fecharBanco;
  schema = await import("../src/db/schema.js");
  router = (await import("../src/routes/ia-mestra.js")).iaMestraRouter;
  filaTurnos = await import("../src/ia-mestra/fila-turnos.js");
  registrarChat = (await import("../src/sockets/mesa.js")).registrarChat;
  hashToken = (await import("../src/lib/password.js")).hashToken;
}

function seed() {
  const now = new Date();
  db.insert(schema.users).values([
    { id: MASTER, username: "mestre-ia", passwordHash: "x", email: "master@example.invalid", createdAt: now, updatedAt: now },
    { id: MASTER2, username: "mestre-ia-2", passwordHash: "x", email: "master2@example.invalid", createdAt: now, updatedAt: now },
    { id: PLAYER, username: "jogador-ia", passwordHash: "x", email: "player@example.invalid", createdAt: now, updatedAt: now },
  ]).run();

  db.insert(schema.campaigns).values([
    { id: CAMPAIGN, name: "Campanha IA", ownerId: MASTER, system: "Criação original", description: "Cenário público de teste: São Paulo Capital, Brasil.", summary: "Uma cidade isolada e um segredo antigo.", settings: { geografia: { cidade: "São Paulo", estado: "São Paulo", pais: "Brasil", centro: { lat: -23.5505, lon: -46.6333 }, precisao: "centro_municipal_aproximado", fonte: "referencia_manual" } }, createdAt: now, updatedAt: now },
    { id: OTHER_CAMPAIGN, name: "Outra campanha", ownerId: MASTER2, system: "Criação original", createdAt: now, updatedAt: now },
  ]).run();

  db.insert(schema.memberships).values([
    { id: "mem-ia-master", campaignId: CAMPAIGN, userId: MASTER, role: "mestre", status: "ativo", permissions: {}, createdAt: now, updatedAt: now },
    { id: "mem-ia-master-2", campaignId: CAMPAIGN, userId: MASTER2, role: "mestre", status: "ativo", permissions: {}, createdAt: now, updatedAt: now },
    { id: "mem-ia-player", campaignId: CAMPAIGN, userId: PLAYER, role: "jogador", status: "ativo", permissions: {}, createdAt: now, updatedAt: now },
    { id: "mem-ia-other", campaignId: OTHER_CAMPAIGN, userId: MASTER2, role: "mestre", status: "ativo", permissions: {}, createdAt: now, updatedAt: now },
  ]).run();

  db.insert(schema.sessions).values([
    { id: SESSION, campaignId: CAMPAIGN, number: 1, name: "A primeira noite", summary: "O grupo chegou à cidade.", status: "ativa", createdAt: now, updatedAt: now },
    { id: FOREIGN_SESSION, campaignId: OTHER_CAMPAIGN, number: 1, name: "Sessão alheia", summary: "Não deve cruzar campanhas.", status: "ativa", createdAt: now, updatedAt: now },
  ]).run();
  db.insert(schema.ruleBooks).values([
    { id: "book-v20-ia", titulo: "Livro Básico V20", sistema: "Vampiro: A Máscara", edicao: "V20", createdAt: now, updatedAt: now },
    { id: "book-v5-ia", titulo: "Livro Básico V5", sistema: "Vampiro: A Máscara", edicao: "V5", createdAt: now, updatedAt: now },
    { id: "book-other-v20-ia", titulo: "Livro V20 de outra campanha", sistema: "Vampiro: A Máscara", edicao: "V20", createdAt: now, updatedAt: now },
  ]).run();
  db.insert(schema.campaignRuleBooks).values([
    { id: "link-v20-ia", campaignId: CAMPAIGN, bookId: "book-v20-ia", appliedVersion: 7, snapshot: [{ kind: "disciplina", key: "presenca", name: "Presença", category: "Disciplinas", definition: { regra: "CONTEUDO_V20_APLICADO" } }], appliedAt: now, createdAt: now, updatedAt: now },
    { id: "link-v5-ia", campaignId: CAMPAIGN, bookId: "book-v5-ia", appliedVersion: 2, snapshot: [{ kind: "regra", key: "fome", name: "Fome", definition: { regra: "CONTEUDO_V5_NAO_DEVE_ENTRAR" } }], appliedAt: now, createdAt: now, updatedAt: now },
    { id: "link-other-v20-ia", campaignId: OTHER_CAMPAIGN, bookId: "book-other-v20-ia", appliedVersion: 3, snapshot: [{ kind: "segredo", key: "outra_campanha", name: "Outro segredo", definition: { regra: "OUTRA_CAMPANHA_NAO_DEVE_ENTRAR" } }], appliedAt: now, createdAt: now, updatedAt: now },
  ]).run();

  db.insert(schema.sheetTemplates).values({
    id: "sheet-template-ia",
    campaignId: CAMPAIGN,
    name: "Ficha de homologação da IA",
    description: null,
    ownerId: MASTER,
    isActive: true,
    isDefault: false,
    currentVersionId: "sheet-version-ia",
    createdAt: now,
    updatedAt: now,
  }).run();
  db.insert(schema.sheetVersions).values({
    id: "sheet-version-ia",
    templateId: "sheet-template-ia",
    version: 1,
    structure: {
      versao: 1,
      secoes: [{
        id: "secao-investigacao",
        titulo: "Conhecimentos",
        campos: [{
          id: "campo-investigacao",
          label: "Investigação",
          tipo: "inteiro",
          semantico: "habilidade",
        }],
      }],
      pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
    },
    publishedAt: now,
    createdAt: now,
  }).run();

  db.insert(schema.characters).values({
    id: NPC, campaignId: CAMPAIGN, membershipId: "mem-ia-master", name: "Helena",
    data: {}, overrides: {}, status: "aprovada", isNpc: true, createdAt: now, updatedAt: now,
  }).run();

  db.insert(schema.characters).values([
    {
      id: "pc-ia-player", campaignId: CAMPAIGN, membershipId: "mem-ia-player",
      templateVersionId: "sheet-version-ia",
      name: "Ariadne", data: { "campo-investigacao": 3 }, overrides: {}, status: "aprovada", isNpc: false,
      createdAt: now, updatedAt: now,
    },
    {
      id: "npc-ia-public", campaignId: CAMPAIGN, membershipId: "mem-ia-master",
      name: "Helena Visível",
      data: { __npcVisivel: { visivel: true }, segredoDoNpc: "SEGREDO_DO_NPC_PUBLICO" },
      overrides: {}, status: "aprovada", isNpc: true,
      createdAt: now, updatedAt: now,
    },
  ]).run();

  db.insert(schema.npcMemoria).values({
    id: "npc-memory-ia", campaignId: CAMPAIGN, characterId: NPC,
    fonteTipo: "chat_message", fonteId: "source-123", canal: "presenciou",
    confianca: "certeza", adquiridoEm: now, desatualizadoEm: null, createdAt: now,
  }).run();

  db.insert(schema.notes).values([
    {
      id: "note-master-private-ia", campaignId: CAMPAIGN, ownerId: MASTER, characterId: null,
      kind: "mestre", category: "segredo", title: "A guardiã oculta",
      content: "SEGREDO_CAMPANHA_MESTRE: a guardiã protege a passagem sob o teatro antigo.",
      important: 1, visibility: "privada", recipients: null, status: "pendente",
      createdAt: now, updatedAt: now,
    },
    {
      id: "note-master-shared-ia", campaignId: CAMPAIGN, ownerId: MASTER, characterId: null,
      kind: "mestre", category: "plano", title: "O pacto esquecido",
      content: "SEGREDO_COMPARTILHADO_MESTRES: o pacto foi firmado na noite do eclipse.",
      important: 1, visibility: "mestre", recipients: null, status: "pendente",
      createdAt: now, updatedAt: now,
    },
    {
      id: "note-other-master-private-ia", campaignId: CAMPAIGN, ownerId: MASTER2, characterId: null,
      kind: "mestre", category: "privado", title: "Nota individual alheia",
      content: "SEGREDO_PRIVADO_OUTRO_MESTRE: esta anotação pertence somente ao segundo Mestre.",
      important: 1, visibility: "privada", recipients: null, status: "pendente",
      createdAt: now, updatedAt: now,
    },
    {
      id: "note-player-private-ia", campaignId: CAMPAIGN, ownerId: PLAYER, characterId: "pc-ia-player",
      kind: "diario", category: "diario", title: "Plano particular",
      content: "PLANO_PRIVADO_JOGADOR: não pode entrar no contexto do narrador.",
      important: 1, visibility: "privada", recipients: null, status: "pendente",
      createdAt: now, updatedAt: now,
    },
  ]).run();

  db.insert(schema.chatMessages).values([
    { id: "msg-ia-public", campaignId: CAMPAIGN, sessionId: SESSION, authorId: PLAYER, kind: "texto", content: "FATO PÚBLICO: a testemunha chegou.", visibility: "publica", createdAt: new Date(now.getTime() - 3000) },
    { id: "msg-ia-action", campaignId: CAMPAIGN, sessionId: SESSION, authorId: PLAYER, kind: "acao", content: "AÇÃO PÚBLICA: examino a carta sobre a mesa.", visibility: "publica", speakerCharacterId: "pc-ia-player", speakerName: "Ariadne", createdAt: new Date(now.getTime() - 500) },
    { id: "msg-ia-master", campaignId: CAMPAIGN, sessionId: SESSION, authorId: MASTER, kind: "texto", content: "SEGREDO DO MESTRE: o arquivo está sob a igreja.", visibility: "mestre", createdAt: new Date(now.getTime() - 2000) },
    { id: "msg-ia-private", campaignId: CAMPAIGN, sessionId: SESSION, authorId: PLAYER, kind: "texto", content: "CONVERSA PRIVADA: plano secreto do jogador.", visibility: "privada", recipients: [MASTER], createdAt: new Date(now.getTime() - 1000) },
  ]).run();

  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  db.insert(schema.authSessions).values([
    { id: "auth-master-ia", userId: MASTER, tokenHash: hashToken(TOKEN_MASTER), expiresAt, createdAt: now },
    { id: "auth-master2-ia", userId: MASTER2, tokenHash: hashToken(TOKEN_MASTER2), expiresAt, createdAt: now },
    { id: "auth-player-ia", userId: PLAYER, tokenHash: hashToken(TOKEN_PLAYER), expiresAt, createdAt: now },
  ]).run();
}

before(async () => {
  await bootstrap();
  seed();
});

beforeEach(async () => {
  const express = await import("express");
  const app = express.default();
  app.use(express.json({ limit: "2mb" }));
  app.use("/api/campaigns/:campaignId/ia-mestra", router);
  server = createServer(app);
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  baseUrl = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
});

afterEach(async () => {
  if (server?.listening) {
    await new Promise<void>((resolveClose, reject) => server.close((error) => error ? reject(error) : resolveClose()));
  }
  globalThis.fetch = originalFetch;
});

after(async () => {
  try { fecharBanco?.(); } finally { rmSync(TMP, { recursive: true, force: true }); }
});

async function request(
  method: string,
  path: string,
  body?: unknown,
  token: string | null = TOKEN_MASTER,
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (token) headers.authorization = "Bearer " + token;
  if (body !== undefined) headers["content-type"] = "application/json";
  return originalFetch(baseUrl + path, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

const base = "/api/campaigns/" + CAMPAIGN + "/ia-mestra";

test("ACL bloqueia anônimo e jogador; material de um Mestre não aparece para outro", async () => {
  const anonymous = await request("GET", base, undefined, null);
  assert.equal(anonymous.status, 401);

  const player = await request("GET", base, undefined, TOKEN_PLAYER);
  assert.equal(player.status, 403);

  const foreignCampaign = await request("GET", "/api/campaigns/" + OTHER_CAMPAIGN + "/ia-mestra", undefined, TOKEN_MASTER);
  assert.equal(foreignCampaign.status, 403);

  const otherMaster = await request("GET", base, undefined, TOKEN_MASTER2);
  assert.equal(otherMaster.status, 200);
  assert.deepEqual((await otherMaster.json() as { itens: unknown[] }).itens, []);
});

test("consentimento externo explícito e pertença da sessão são validados antes da chamada ao provedor", async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error("O provedor não deveria ser chamado neste teste.");
  }) as typeof fetch;

  const semConsentimento = await request("POST", base + "/gerar", {
    mode: "enredo", prompt: "Criar um enredo longo e coerente.", universe: "original", edition: "original",
  });
  assert.equal(semConsentimento.status, 400);

  const sessaoDeOutraCampanha = await request("POST", base + "/gerar", {
    mode: "enredo", prompt: "Criar um enredo longo e coerente.", universe: "original",
    edition: "original", sessionId: FOREIGN_SESSION, consent: true,
  });
  assert.equal(sessaoDeOutraCampanha.status, 404);
  assert.equal(calls, 0);
});

test("contexto carrega snapshot aplicado da campanha e exclui edição e campanha incompatíveis", async () => {
  let promptEnviado = "";
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body)) as { messages: { role: string; content: string }[] };
    promptEnviado = payload.messages.find((message) => message.role === "user")?.content ?? "";
    return new Response(JSON.stringify({
      model: "mock-narrative-model",
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify(narrativeOutput) } }],
      usage: { prompt_tokens: 80, completion_tokens: 120 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  const response = await request("POST", base + "/gerar", {
    mode: "enredo",
    prompt: "Crie uma cena sobre a Disciplina Presença e o clã Brujah.",
    universe: "vampire_the_masquerade",
    edition: "V20",
    consent: true,
  });
  assert.equal(response.status, 201);
  const body = await response.json() as { item: { id: string } };
  assert.ok(promptEnviado.includes("CONTEUDO_V20_APLICADO"));
  assert.equal(promptEnviado.includes("CONTEUDO_V5_NAO_DEVE_ENTRAR"), false);
  assert.equal(promptEnviado.includes("OUTRA_CAMPANHA_NAO_DEVE_ENTRAR"), false);
  assert.ok(promptEnviado.includes("Livro Básico V20"));
  assert.ok(promptEnviado.includes('"versaoAplicada":7'));
  await request("DELETE", base + "/" + body.item.id);
});

test("respostas inválidas do provedor retornam 502 e nunca viram rascunho", async () => {
  for (const modelContent of ["isto não é JSON", "{}"]) {
    globalThis.fetch = (async () => new Response(JSON.stringify({
      model: "mock-narrative-model",
      choices: [{ message: { content: modelContent } }],
      usage: { prompt_tokens: 30, completion_tokens: 10 },
    }), { status: 200, headers: { "Content-Type": "application/json" } })) as typeof fetch;

    const response = await request("POST", base + "/gerar", {
      mode: "enredo",
      prompt: "Crie um enredo com começo, desenvolvimento e três finais alternativos.",
      universe: "original",
      edition: "original",
      consent: true,
    });
    assert.equal(response.status, 502);
    const count = await db.select().from(schema.iaNarrativeItems).where(
      (await import("drizzle-orm")).eq(schema.iaNarrativeItems.campaignId, CAMPAIGN),
    );
    assert.equal(count.length, 0);
  }
});

test("gera rascunho privado, isola contexto, permite editar/aprovar e salva memória sem alterar o mundo", async () => {
  let promptEnviado = "";
  let providerCalledAt = "";
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    providerCalledAt = new Date().toISOString();
    const payload = JSON.parse(String(init?.body)) as { messages: { role: string; content: string }[] };
    promptEnviado = payload.messages.find((message) => message.role === "user")?.content ?? "";
    return new Response(JSON.stringify({
      model: "mock-narrative-model",
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify(narrativeOutput) } }],
      usage: { prompt_tokens: 123, completion_tokens: 456 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  const response = await request("POST", base + "/gerar", {
    mode: "npc",
    prompt: "Crie uma proposta de diálogo coerente com o conhecimento limitado da arquivista.",
    universe: "original",
    edition: "original",
    sessionId: SESSION,
    characterId: NPC,
    npcKnowledgeFacts: ["A arquivista viu a testemunha entrar na taverna."],
    consent: true,
  });
  assert.equal(response.status, 201, "a geração deve responder 201");
  const payload = await response.json() as { item: { id: string; kind: string; status: string; content: string; metadata: Record<string, unknown> } };
  assert.equal(payload.item.kind, "rascunho");
  assert.equal(payload.item.status, "pendente");
  assert.equal(payload.item.metadata.model, "mock-narrative-model");
  assert.equal(payload.item.metadata.promptTokens, 123);
  assert.equal(payload.item.metadata.completionTokens, 456);
  assert.equal(typeof payload.item.metadata.externalDataConsentAt, "string");
  assert.ok(Date.parse(String(payload.item.metadata.externalDataConsentAt)) <= Date.parse(providerCalledAt), "o consentimento deve ser registrado antes do envio ao provedor");

  assert.equal(promptEnviado.includes("FATO PÚBLICO: a testemunha chegou."), false);
  assert.equal(promptEnviado.includes("SEGREDO DO MESTRE: o arquivo está sob a igreja."), false);
  assert.equal(promptEnviado.includes("CONVERSA PRIVADA: plano secreto do jogador."), false);
  assert.equal(promptEnviado.includes("Campanha IA"), false);
  assert.equal(promptEnviado.includes("Uma cidade isolada e um segredo antigo."), false);
  assert.equal(promptEnviado.includes("A primeira noite"), false);
  assert.equal(promptEnviado.includes("npc-ia-main"), false);
  assert.equal(promptEnviado.includes("source-123"), false);
  assert.ok(promptEnviado.includes("presenciou"));
  assert.ok(promptEnviado.includes("A arquivista viu a testemunha entrar na taverna."));
  assert.ok(promptEnviado.includes("contextoReservadoDoMestreExcluidoNoModoNpc"));

  const playerList = await request("GET", base, undefined, TOKEN_PLAYER);
  assert.equal(playerList.status, 403);
  const otherMasterList = await request("GET", base, undefined, TOKEN_MASTER2);
  assert.equal((await otherMasterList.json() as { itens: unknown[] }).itens.length, 0);

  const itemPath = base + "/" + payload.item.id;
  const edit = await request("PATCH", itemPath, {
    title: narrativeOutput.title,
    content: JSON.stringify(narrativeOutput),
  });
  assert.equal(edit.status, 200, await edit.text());

  const approve = await request("POST", itemPath + "/aprovar", {});
  assert.equal(approve.status, 200);
  const saveMemory = await request("POST", itemPath + "/memoria", {});
  assert.equal(saveMemory.status, 201, "a primeira gravação de memória deve responder 201");
  const savedMemory = await saveMemory.json() as { item: { id: string } };

  const saveMemoryAgain = await request("POST", itemPath + "/memoria", {});
  assert.equal(saveMemoryAgain.status, 200, "repetir a operação deve ser idempotente");
  const repeatedMemory = await saveMemoryAgain.json() as { item: { id: string } };
  assert.equal(repeatedMemory.item.id, savedMemory.item.id);

  const deleteMemory = await request("DELETE", base + "/" + savedMemory.item.id);
  assert.equal(deleteMemory.status, 200);
  const recreateMemory = await request("POST", itemPath + "/memoria", {});
  assert.equal(recreateMemory.status, 201, "após exclusão, a memória deve poder ser criada novamente");
  const recreated = await recreateMemory.json() as { item: { id: string } };
  assert.notEqual(recreated.item.id, savedMemory.item.id);

  const all = await db.select().from(schema.iaNarrativeItems).where(
    (await import("drizzle-orm")).eq(schema.iaNarrativeItems.campaignId, CAMPAIGN),
  );
  assert.equal(all.length, 2);
  assert.equal(all.find((item) => item.kind === "rascunho")?.status, "aprovado");
  assert.equal(all.find((item) => item.kind === "memoria")?.status, "aprovado");

  const character = await db.select().from(schema.characters).where(
    (await import("drizzle-orm")).eq(schema.characters.id, NPC),
  ).get();
  assert.deepEqual(character?.data, {});
  assert.deepEqual(character?.overrides, {});
});


test("autonomia enfileira chat público uma vez e recupera lease sem regenerar saída", async () => {
  const activated = await request("POST", base + "/autonomia/" + SESSION, {
    acao: "ativar",
    universo: "vampire_the_masquerade",
    edicao: "V20",
    consentimentoEnvioExterno: true,
  });
  assert.equal(activated.status, 200, await activated.text());

  const eventosEmitidos: unknown[] = [];
  const io = {
    to: (_sala: string) => ({
      emit: (_evento: string, payload: unknown) => { eventosEmitidos.push(payload); },
    }),
  } as unknown as import("socket.io").Server;
  const sourceMessageId = "00000000-0000-4000-8000-000000000091";
  const chat = {
    campaignId: CAMPAIGN,
    sessionId: SESSION,
    authorId: PLAYER,
    kind: "texto",
    content: "Ação pública que deve gerar um único turno.",
    visibility: "publica",
    clientId: sourceMessageId,
  };
  try {
    const created = await registrarChat(io, chat);
    assert.equal(created?.id, sourceMessageId);

    const duplicateDelivery = await registrarChat(io, chat);
    assert.equal(duplicateDelivery?.id, sourceMessageId);

    await registrarChat(io, {
      ...chat,
      clientId: "00000000-0000-4000-8000-000000000092",
      visibility: "privada",
      content: "Mensagem privada não aciona o narrador.",
    });
    await registrarChat(io, {
      ...chat,
      clientId: "00000000-0000-4000-8000-000000000093",
      authorId: MASTER,
      content: "Mensagem do Mestre não aciona o narrador.",
    });

    const { eq } = await import("drizzle-orm");
    const [job] = await db.select().from(schema.iaMestreTurnJobs).where(
      eq(schema.iaMestreTurnJobs.sourceMessageId, sourceMessageId),
    ).limit(1);
    assert.ok(job);
    assert.equal(job.sessionId, SESSION);
    assert.equal(job.status, "pendente");

    const paused = await request("POST", base + "/autonomia/" + SESSION, { acao: "pausar" });
    assert.equal(paused.status, 200);
    const pausedClaim = filaTurnos.reivindicarProximoTurnoMestreIA({
      workerId: "worker-paused",
      agora: new Date(),
      leaseMs: 15_000,
    });
    assert.equal(pausedClaim, null, "pausar bloqueia novos claims sem apagar o evento pendente");
    const [stillPending] = await db.select().from(schema.iaMestreTurnJobs).where(
      eq(schema.iaMestreTurnJobs.id, job.id),
    ).limit(1);
    assert.equal(stillPending.status, "pendente");

    const resumed = await request("POST", base + "/autonomia/" + SESSION, { acao: "retomar" });
    assert.equal(resumed.status, 200);

    db.update(schema.sessions).set({ status: "pausada" })
      .where(eq(schema.sessions.id, SESSION)).run();
    const pausedSessionClaim = filaTurnos.reivindicarProximoTurnoMestreIA({
      workerId: "worker-session-paused",
      agora: new Date(),
      leaseMs: 15_000,
    });
    assert.equal(pausedSessionClaim, null, "sessão pausada retém o job sem consumi-lo");
    const [pendingAfterSessionPause] = await db.select().from(schema.iaMestreTurnJobs).where(
      eq(schema.iaMestreTurnJobs.id, job.id),
    ).limit(1);
    assert.equal(pendingAfterSessionPause.status, "pendente");
    db.update(schema.sessions).set({ status: "ativa" })
      .where(eq(schema.sessions.id, SESSION)).run();

    const agora = new Date();
    const primeiroLease = filaTurnos.reivindicarProximoTurnoMestreIA({
      workerId: "worker-a",
      agora,
      leaseMs: 15_000,
    });
    assert.equal(primeiroLease?.id, job.id);
    assert.equal(primeiroLease?.attemptCount, 1);

    const segundoWorker = filaTurnos.reivindicarProximoTurnoMestreIA({
      workerId: "worker-b",
      agora: new Date(agora.getTime() + 100),
      leaseMs: 15_000,
    });
    assert.equal(segundoWorker, null, "a mesma sessão não pode ter dois leases ativos");
    assert.equal(filaTurnos.concluirTurnoMestreIA({
      jobId: job.id,
      workerId: "worker-a",
      agora: new Date(agora.getTime() + 150),
    }), false, "um turno sem resultado persistido não pode ser concluído");

    await assert.rejects(
      () => registrarChat(io, {
        campaignId: CAMPAIGN,
        sessionId: SESSION,
        authorId: null,
        kind: "texto",
        content: "Esta publicação não pertence ao worker que detém o lease.",
        visibility: "publica",
        clientId: "00000000-0000-4000-8000-000000000094",
        autonomiaTurno: { jobId: job.id, workerId: "worker-estranho" },
      }),
      /lease_obsoleto/,
    );
    const [bloqueada] = await db.select().from(schema.chatMessages).where(
      eq(schema.chatMessages.id, "00000000-0000-4000-8000-000000000094"),
    ).limit(1);
    assert.equal(bloqueada, undefined);

    const resultadoPersistido = {
      contextFingerprint: "a".repeat(64),
      output: { mensagensPublicas: [{ tipo: "narracao", npcId: null, conteudo: "A resposta estável." }] },
      npcIdPorAlias: {},
    };
    assert.equal(filaTurnos.persistirSaidaTurnoMestreIA({
      jobId: job.id,
      workerId: "worker-a",
      resultado: resultadoPersistido,
      agora: new Date(agora.getTime() + 200),
    }), true);

    const retomada = filaTurnos.reivindicarProximoTurnoMestreIA({
      workerId: "worker-b",
      agora: new Date(agora.getTime() + 15_001),
      leaseMs: 15_000,
    });
    assert.equal(retomada?.id, job.id);
    assert.equal(retomada?.attemptCount, 2);
    assert.deepEqual(retomada?.resultJson, resultadoPersistido,
      "a recuperação deve reutilizar a decisão já persistida, sem chamar o modelo novamente");

    const idMensagemIA = "00000000-0000-4000-8000-000000000095";
    const publicacao = {
      campaignId: CAMPAIGN,
      sessionId: SESSION,
      authorId: null,
      kind: "texto",
      content: "A resposta pública persistida.",
      visibility: "publica",
      clientId: idMensagemIA,
      autonomiaTurno: { jobId: job.id, workerId: "worker-b" },
    };
    const mensagemPublicada = await registrarChat(io, publicacao);
    assert.equal(mensagemPublicada?.id, idMensagemIA);
    const reentrega = await registrarChat(io, publicacao);
    assert.equal(reentrega?.id, idMensagemIA);
    const mensagensPersistidas = await db.select().from(schema.chatMessages).where(
      eq(schema.chatMessages.id, idMensagemIA),
    );
    assert.equal(mensagensPersistidas.length, 1, "reentrega não cria uma segunda linha no chat");

    assert.equal(filaTurnos.concluirTurnoMestreIA({
      jobId: job.id,
      workerId: "worker-b",
      agora: new Date(agora.getTime() + 15_050),
    }), true);
    assert.equal(filaTurnos.concluirTurnoMestreIA({
      jobId: job.id,
      workerId: "worker-b",
      agora: new Date(agora.getTime() + 15_060),
    }), false, "finalização repetida deve ser idempotente");

    const [final] = await db.select().from(schema.iaMestreTurnJobs).where(
      eq(schema.iaMestreTurnJobs.id, job.id),
    ).limit(1);
    assert.equal(final.status, "concluido");

    const segundaOrigemId = "00000000-0000-4000-8000-000000000096";
    await registrarChat(io, { ...chat, clientId: segundaOrigemId, content: "A última mensagem antes do encerramento." });
    const [jobPendente] = await db.select().from(schema.iaMestreTurnJobs).where(
      eq(schema.iaMestreTurnJobs.sourceMessageId, segundaOrigemId),
    ).limit(1);
    assert.ok(jobPendente);
    assert.equal(jobPendente.status, "pendente");

    const encerrada = await request("POST", base + "/autonomia/" + SESSION, { acao: "encerrar" });
    assert.equal(encerrada.status, 200);
    const [jobCancelado] = await db.select().from(schema.iaMestreTurnJobs).where(
      eq(schema.iaMestreTurnJobs.id, jobPendente.id),
    ).limit(1);
    assert.equal(jobCancelado.status, "cancelado");

    const reativacao = await request("POST", base + "/autonomia/" + SESSION, {
      acao: "ativar",
      universo: "vampire_the_masquerade",
      edicao: "V20",
      consentimentoEnvioExterno: true,
    });
    assert.equal(reativacao.status, 409, "autonomia encerrada não pode ser reativada na mesma sessão");
  } finally {
    assert.ok(eventosEmitidos.length > 0, "o transporte falso deve observar a emissão pública de chat");
  }
});

test("resultados D10 públicos de jogadores e Mestres retornam à IA; rolagens privadas não entram na fila", async () => {
  const { montarContextoPublicoTurnoMestreIA } = await import("../src/ia-mestra/contexto-publico.js");
  const { iniciarConsumidorTurnosMestreIA } = await import("../src/ia-mestra/consumidor-turnos.js");
  const { eq } = await import("drizzle-orm");
  const sessionId = "ses-ia-roll-followup";
  const rollPlayerId = "00000000-0000-4000-8000-000000000110";
  const rollMasterId = "00000000-0000-4000-8000-000000000111";
  const rollPrivateId = "00000000-0000-4000-8000-000000000112";
  const now = new Date();

  db.insert(schema.sessions).values({
    id: sessionId, campaignId: CAMPAIGN, number: 3, name: "Retorno dos resultados",
    summary: null, status: "ativa", createdAt: now, updatedAt: now,
  }).run();

  const activated = await request("POST", base + "/autonomia/" + sessionId, {
    acao: "ativar",
    universo: "vampire_the_masquerade",
    edicao: "V20",
    consentimentoEnvioExterno: true,
  });
  assert.equal(activated.status, 200, await activated.text());

  const eventos: { evento: string; payload: unknown }[] = [];
  const io = {
    to: (_room: string) => ({
      emit: (evento: string, payload: unknown) => eventos.push({ evento, payload }),
    }),
  } as unknown as import("socket.io").Server;

  const playerRollText = "RESULTADO_PUBLICO_JOGADOR: Ariadne obteve três sucessos na investigação.";
  const masterRollText = "RESULTADO_PUBLICO_MESTRE: o teste confirmou que a fechadura estava adulterada.";
  const privateRollText = "RESULTADO_PRIVADO_ROLAGEM: o personagem falhou em um teste secreto.";
  await registrarChat(io, {
    campaignId: CAMPAIGN, sessionId, authorId: PLAYER, kind: "rolagem",
    content: playerRollText, visibility: "publica", clientId: rollPlayerId,
  });
  await registrarChat(io, {
    campaignId: CAMPAIGN, sessionId, authorId: MASTER, kind: "rolagem",
    content: masterRollText, visibility: "publica", clientId: rollMasterId,
  });
  await registrarChat(io, {
    campaignId: CAMPAIGN, sessionId, authorId: PLAYER, kind: "rolagem",
    content: privateRollText, visibility: "privada", recipients: [MASTER],
    clientId: rollPrivateId,
  });

  const jobs = await db.select().from(schema.iaMestreTurnJobs)
    .where(eq(schema.iaMestreTurnJobs.sessionId, sessionId));
  assert.equal(jobs.length, 2, "somente rolagens públicas devem gerar jobs");
  assert.ok(jobs.some((job) => job.sourceMessageId === rollPlayerId));
  assert.ok(jobs.some((job) => job.sourceMessageId === rollMasterId));
  assert.equal(jobs.some((job) => job.sourceMessageId === rollPrivateId), false);

  const contextoMestre = await montarContextoPublicoTurnoMestreIA(
    CAMPAIGN, sessionId, rollMasterId,
    { universo: "vampire_the_masquerade", edicao: "V20" },
  );
  assert.equal(contextoMestre.entrada.mensagemJogador.tipo, "rolagem");
  assert.equal(contextoMestre.entrada.mensagemJogador.autorId, "mestre");
  assert.equal(contextoMestre.entrada.mensagemJogador.emissor, "Mestre");
  assert.ok(contextoMestre.entrada.mensagemJogador.conteudo.includes("RESULTADO_PUBLICO_MESTRE"));

  const resposta = {
    mensagensPublicas: [{
      tipo: "narracao",
      npcId: null,
      conteudo: "A fechadura adulterada revela uma passagem recém-utilizada.",
    }],
    perguntaAosJogadores: null,
    solicitacoesDeTeste: [],
    notaPrivadaMestre: null,
    resumoContinuidade: "A investigação confirmou a adulteração da fechadura.",
  };
  const fetchOriginal = globalThis.fetch;
  let chamadasModelo = 0;
  const corpos: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    chamadasModelo += 1;
    corpos.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(JSON.stringify({
      model: "mock-roll-followup-model",
      choices: [{ message: { content: JSON.stringify(resposta) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 51, completion_tokens: 39 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  let parar: (() => Promise<void>) | null = null;
  try {
    parar = iniciarConsumidorTurnosMestreIA(io, { intervaloMs: 250 });
    const prazo = Date.now() + 15_000;
    let concluidos = 0;
    while (Date.now() < prazo) {
      const atuais = await db.select().from(schema.iaMestreTurnJobs)
        .where(eq(schema.iaMestreTurnJobs.sessionId, sessionId));
      concluidos = atuais.filter((job) => job.status === "concluido").length;
      if (concluidos === 2 || atuais.some((job) => job.status === "falhou" || job.status === "cancelado")) break;
      await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    }
    assert.equal(concluidos, 2, "os dois eventos de resultado devem ser processados em ordem");
    assert.equal(chamadasModelo, 2);
    const primeiraEntrada = JSON.stringify(corpos[0]);
    const segundaEntrada = JSON.stringify(corpos[1]);
    assert.ok(primeiraEntrada.includes(playerRollText) || segundaEntrada.includes(playerRollText));
    assert.ok(primeiraEntrada.includes(masterRollText) || segundaEntrada.includes(masterRollText));
    assert.equal(primeiraEntrada.includes(privateRollText), false);
    assert.equal(segundaEntrada.includes(privateRollText), false);
    assert.ok(eventos.some((item) => item.evento === "mesa:mensagem" &&
      JSON.stringify(item.payload).includes("A fechadura adulterada revela uma passagem recém-utilizada.")));
  } finally {
    if (parar) await parar();
    globalThis.fetch = fetchOriginal;
  }
});

test("limite horário da autonomia bloqueia nova chamada externa sem bloquear retry de publicação", async () => {
  const { iniciarConsumidorTurnosMestreIA } = await import("../src/ia-mestra/consumidor-turnos.js");
  const { eq } = await import("drizzle-orm");
  const campaignId = "cmp-ia-hourly-cap";
  const sessionId = "ses-ia-hourly-cap";
  const sourceOne = "00000000-0000-4000-8000-000000000121";
  const sourceTwo = "00000000-0000-4000-8000-000000000122";
  const now = new Date();
  const previousLimit = process.env.IA_MESTRA_AUTONOMIA_LIMITE_TURNOS_HORA;
  process.env.IA_MESTRA_AUTONOMIA_LIMITE_TURNOS_HORA = "1";

  db.insert(schema.campaigns).values({
    id: campaignId, name: "Campanha com cota limitada", ownerId: MASTER,
    system: "Criação original", summary: null, createdAt: now, updatedAt: now,
  }).run();
  db.insert(schema.memberships).values([
    { id: "mem-ia-cap-master", campaignId, userId: MASTER, role: "mestre", status: "ativo", permissions: {}, createdAt: now, updatedAt: now },
    { id: "mem-ia-cap-player", campaignId, userId: PLAYER, role: "jogador", status: "ativo", permissions: {}, createdAt: now, updatedAt: now },
  ]).run();
  db.insert(schema.sessions).values({
    id: sessionId, campaignId, number: 1, name: "Cota horária",
    summary: null, status: "ativa", createdAt: now, updatedAt: now,
  }).run();

  const capBase = "/api/campaigns/" + campaignId + "/ia-mestra";
  const activated = await request("POST", capBase + "/autonomia/" + sessionId, {
    acao: "ativar",
    universo: "vampire_the_masquerade",
    edicao: "V20",
    consentimentoEnvioExterno: true,
  });
  assert.equal(activated.status, 200, await activated.text());

  const eventos: { sala: string; evento: string; payload: unknown }[] = [];
  const io = {
    to: (sala: string) => ({
      emit: (evento: string, payload: unknown) => eventos.push({ sala, evento, payload }),
    }),
  } as unknown as import("socket.io").Server;

  const resposta = {
    mensagensPublicas: [{ tipo: "narracao", npcId: null, conteudo: "A chuva cobre a praça vazia." }],
    perguntaAosJogadores: null,
    solicitacoesDeTeste: [],
    notaPrivadaMestre: null,
    resumoContinuidade: "A praça está vazia sob a chuva.",
  };
  const fetchOriginal = globalThis.fetch;
  let chamadasModelo = 0;
  globalThis.fetch = (async () => {
    chamadasModelo += 1;
    return new Response(JSON.stringify({
      model: "mock-hourly-cap-model",
      choices: [{ message: { content: JSON.stringify(resposta) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 25, completion_tokens: 30 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  let parar: (() => Promise<void>) | null = null;
  try {
    await registrarChat(io, {
      campaignId, sessionId, authorId: PLAYER, kind: "texto",
      content: "Entro na praça procurando abrigo.", visibility: "publica", clientId: sourceOne,
    });
    await registrarChat(io, {
      campaignId, sessionId, authorId: PLAYER, kind: "texto",
      content: "Olho para as janelas iluminadas.", visibility: "publica", clientId: sourceTwo,
    });

    parar = iniciarConsumidorTurnosMestreIA(io, { intervaloMs: 250 });
    const deadline = Date.now() + 15_000;
    let primeira: typeof schema.iaMestreTurnJobs.$inferSelect | undefined;
    let segunda: typeof schema.iaMestreTurnJobs.$inferSelect | undefined;
    while (Date.now() < deadline) {
      primeira = await db.select().from(schema.iaMestreTurnJobs)
        .where(eq(schema.iaMestreTurnJobs.sourceMessageId, sourceOne)).get();
      segunda = await db.select().from(schema.iaMestreTurnJobs)
        .where(eq(schema.iaMestreTurnJobs.sourceMessageId, sourceTwo)).get();
      if (primeira?.status === "concluido" &&
          (segunda?.status === "concluido" ||
            (segunda?.status === "pendente" && segunda.errorCode === "limite_turnos_hora"))) break;
      await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    }

    assert.equal(primeira?.status, "concluido");
    assert.equal(segunda?.status, "pendente",
      "a cota cheia deve adiar o job, não descartá-lo");
    assert.equal(segunda?.errorCode, "limite_turnos_hora");
    assert.ok(segunda?.availableAt && segunda.availableAt.getTime() > Date.now(),
      "o job deve aguardar a liberação da janela móvel");
    assert.equal(primeira?.providerCallCount, 1);
    assert.equal(segunda?.providerCallCount, 0, "o job bloqueado não reserva uma chamada externa");
    assert.equal(chamadasModelo, 1, "o segundo job não deve chamar o provedor depois de atingir a cota");
    assert.ok(eventos.some((item) =>
      item.sala === "usuario:" + MASTER &&
      item.evento === "ia-mestra:limite",
    ), "o Mestre deve receber aviso privado da cota atingida");

    const uso = await request("GET", capBase + "/autonomia/" + sessionId);
    assert.equal(uso.status, 200);
    const payloadUso = await uso.json() as {
      uso: { turnosConsumidosUltimaHora: number; jobsPendentes: number; limiteTurnosHora: number };
    };
    assert.equal(payloadUso.uso.turnosConsumidosUltimaHora, 1);
    assert.equal(payloadUso.uso.jobsPendentes, 1);
    assert.equal(payloadUso.uso.limiteTurnosHora, 1);
  } finally {
    if (parar) await parar();
    globalThis.fetch = fetchOriginal;
    if (previousLimit === undefined) delete process.env.IA_MESTRA_AUTONOMIA_LIMITE_TURNOS_HORA;
    else process.env.IA_MESTRA_AUTONOMIA_LIMITE_TURNOS_HORA = previousLimit;
  }
});

test("encontro vinculado envia código público do ataque sem identidade ou detalhe tático à IA", async () => {
  const { enfileirarResultadoCombateParaMestreIATx } = await import("../src/routes/combate.js");
  const { eq } = await import("drizzle-orm");
  const sessionId = "ses-ia-combat-bridge";
  const semAutonomiaSessionId = "ses-ia-combat-no-autonomy";
  const now = new Date();
  db.insert(schema.sessions).values([
    { id: sessionId, campaignId: CAMPAIGN, number: 4, name: "Combate vinculado", summary: null, status: "ativa", createdAt: now, updatedAt: now },
    { id: semAutonomiaSessionId, campaignId: CAMPAIGN, number: 5, name: "Sem autonomia", summary: null, status: "ativa", createdAt: now, updatedAt: now },
  ]).run();

  const activated = await request("POST", base + "/autonomia/" + sessionId, {
    acao: "ativar",
    universo: "vampire_the_masquerade",
    edicao: "V20",
    consentimentoEnvioExterno: true,
  });
  assert.equal(activated.status, 200, await activated.text());

  const resolucao = {
    em: now.toISOString(),
    rodada: 1,
    atacante: { atorId: "player:mem-ia-player", nome: "Ariadne", characterId: "pc-ia-player" },
    alvo: { atorId: "npc:npc-ia-public", nome: "Caçador", characterId: "npc-ia-public" },
    arma: { tipo: "arma_branca", rotulo: "Faca de caça", entryId: null },
    resultado: {
      sucesso: true,
      dano: { final: 2 },
      testes: [{ nome: "Teste interno", pool: 4, sucesso: true }],
      motivo: "resultado_mecanico_autoritativo",
    },
    cena: {
      linhaDeVisao: false,
      cobertura: "total",
      ajusteDados: -4,
      motivo: "SEGREDO_DA_CENA_NAO_DEVE_IR_AO_PROVEDOR",
      atorId: MASTER,
      origem: "mestre",
      atacanteAtorId: "player:mem-ia-player",
      alvoAtorId: "npc:npc-ia-public",
    },
    danoHp: { antes: 6, depois: 4, morte: false },
  };

  const messageId = db.transaction((tx) => enfileirarResultadoCombateParaMestreIATx(tx, {
    campaignId: CAMPAIGN,
    sessionId,
    authorId: MASTER,
    resolucao,
  }));
  assert.ok(messageId);
  const [message] = await db.select().from(schema.chatMessages)
    .where(eq(schema.chatMessages.id, messageId!)).limit(1);
  assert.equal(message?.kind, "rolagem");
  assert.equal(message?.visibility, "publica");
  assert.equal(message?.sessionId, sessionId);
  assert.equal(message?.content, "EVENTO_PUBLICO_COMBATE: ataque bem-sucedido.");
  for (const dadoNaoPermitido of [
    "Ariadne", "Caçador", "Faca de caça", "player:mem-ia-player",
    "npc:npc-ia-public", "Dano final", "SEGREDO_DA_CENA",
    "Teste interno", "pool", "ajusteDados",
  ]) {
    assert.equal(message?.content.includes(dadoNaoPermitido), false, dadoNaoPermitido);
  }

  const [job] = await db.select().from(schema.iaMestreTurnJobs).where(
    eq(schema.iaMestreTurnJobs.sourceMessageId, messageId!),
  ).limit(1);
  assert.equal(job?.status, "pendente");
  assert.equal(job?.sessionId, sessionId);
  db.delete(schema.iaMestreTurnJobs).where(eq(schema.iaMestreTurnJobs.id, job!.id)).run();
  db.delete(schema.chatMessages).where(eq(schema.chatMessages.id, messageId!)).run();

  const falhaSemDano = db.transaction((tx) => enfileirarResultadoCombateParaMestreIATx(tx, {
    campaignId: CAMPAIGN,
    sessionId,
    authorId: MASTER,
    resolucao: {
      ...resolucao,
      resultado: {
        ...resolucao.resultado,
        sucesso: false,
        dano: { final: 0 },
      },
    },
  }));
  assert.ok(falhaSemDano);
  const [mensagemFalha] = await db.select().from(schema.chatMessages)
    .where(eq(schema.chatMessages.id, falhaSemDano!)).limit(1);
  assert.equal(mensagemFalha?.content, "EVENTO_PUBLICO_COMBATE: ataque sem sucesso.");
  const [jobFalha] = await db.select().from(schema.iaMestreTurnJobs).where(
    eq(schema.iaMestreTurnJobs.sourceMessageId, falhaSemDano!),
  ).limit(1);
  assert.ok(jobFalha);
  db.delete(schema.iaMestreTurnJobs).where(eq(schema.iaMestreTurnJobs.id, jobFalha.id)).run();
  db.delete(schema.chatMessages).where(eq(schema.chatMessages.id, falhaSemDano!)).run();

  const semAutonomia = db.transaction((tx) => enfileirarResultadoCombateParaMestreIATx(tx, {
    campaignId: CAMPAIGN,
    sessionId: semAutonomiaSessionId,
    authorId: MASTER,
    resolucao,
  }));
  assert.equal(semAutonomia, null,
    "encontros sem autonomia ativa não devem criar mensagem ou job narrativo");
});

test("contexto público do Mestre IA usa apenas mensagens públicas, aliases e histórico até a origem", async () => {
  const { montarContextoPublicoTurnoMestreIA } = await import("../src/ia-mestra/contexto-publico.js");
  const futura = "MENSAGEM_POSTERIOR_A_ORIGEM_NAO_PODE_ENTRAR";
  db.insert(schema.chatMessages).values({
    id: "msg-ia-after-origin",
    campaignId: CAMPAIGN,
    sessionId: SESSION,
    authorId: PLAYER,
    kind: "texto",
    content: futura,
    visibility: "publica",
    createdAt: new Date(Date.now() + 60_000),
  }).run();
  const contexto = await montarContextoPublicoTurnoMestreIA(
    CAMPAIGN, SESSION, "msg-ia-action",
    { universo: "vampire_the_masquerade", edicao: "V20" },
  );
  const entrada = contexto.entrada;
  const serializado = JSON.stringify(entrada);

  assert.equal(entrada.modoOperacional, "mestre_ia");
  assert.equal(entrada.campanha.resumo, "Cenário público de teste: São Paulo Capital, Brasil.");
  assert.deepEqual(entrada.campanha.geografia, {
    cidade: "São Paulo",
    estado: "São Paulo",
    pais: "Brasil",
    centro: { lat: -23.5505, lon: -46.6333 },
    precisao: "centro_municipal_aproximado",
    fonte: "referencia_manual",
  });
  assert.equal(entrada.sessao.resumo, "");
  assert.equal(entrada.sessao.nome, null);
  assert.equal(entrada.mensagemJogador.id, "mensagem_atual");
  assert.equal(entrada.mensagemJogador.autorId, "jogador_1");
  assert.equal(entrada.mensagemJogador.personagemId, "pc_1");
  assert.equal(entrada.mensagemJogador.conteudo, "AÇÃO PÚBLICA: examino a carta sobre a mesa.");

  assert.equal(entrada.contextoPublico.personagensJogadores.length, 1);
  assert.equal(entrada.contextoPublico.personagensJogadores[0]?.id, "pc_1");
  assert.equal(entrada.contextoPublico.personagensJogadores[0]?.jogador, "Jogador 1");
  assert.equal(entrada.contextoPublico.npcsDisponiveis.length, 1);
  assert.equal(entrada.contextoPublico.npcsDisponiveis[0]?.id, "npc_1");
  assert.equal(entrada.contextoPublico.npcsDisponiveis[0]?.nome, "Helena Visível");
  assert.equal(entrada.contextoPublico.npcsDisponiveis[0]?.resumoPublico, "");
  assert.ok(entrada.contextoPublico.historico.some((item) => item.conteudo.includes("FATO PÚBLICO")));
  assert.equal(entrada.contextoPublico.historico.some((item) => item.conteudo.includes("AÇÃO PÚBLICA")), false);
  assert.equal(serializado.includes(futura), false, "mensagens posteriores não podem alterar o contexto de um turno anterior");
  assert.ok(serializado.includes("São Paulo Capital"));
  assert.ok(serializado.includes("-23.5505"));
  assert.ok(serializado.includes("-46.6333"));
  db.delete(schema.chatMessages).where((await import("drizzle-orm")).eq(schema.chatMessages.id, "msg-ia-after-origin")).run();

  assert.ok(entrada.contextoPublico.referenciasRegras.some((item) => item.edicao === "V20"));
  assert.equal(entrada.contextoPublico.referenciasRegras.some((item) => item.edicao === "V5"), false);
  assert.equal(contexto.coberturaConhecimento.livrosCompativeis, 1);
  assert.equal(contexto.identificadores.personagemIdPorAlias.pc_1, "pc-ia-player");
  assert.equal(contexto.identificadores.npcIdPorAlias.npc_1, "npc-ia-public");

  for (const segredo of [
    "SEGREDO DO MESTRE", "CONVERSA PRIVADA",
    "Uma cidade isolada e um segredo antigo.", "O grupo chegou à cidade.",
    "SEGREDO_DO_NPC_PUBLICO", "SEGREDO_CAMPANHA_MESTRE", "SEGREDO_COMPARTILHADO_MESTRES",
    "SEGREDO_PRIVADO_OUTRO_MESTRE", "PLANO_PRIVADO_JOGADOR",
    "npc-ia-main", "npc-ia-public", "pc-ia-player", "usr-ia-player", "cmp-ia-main", "ses-ia-main",
  ]) {
    assert.equal(serializado.includes(segredo), false, "o contexto público não pode conter: " + segredo);
  }

  db.update(schema.characters).set({
    overrides: { "campo-investigacao": { visibilidade: "mestre" } },
  }).where((await import("drizzle-orm")).eq(schema.characters.id, "pc-ia-player")).run();
  const contextoComCampoOculto = await montarContextoPublicoTurnoMestreIA(
    CAMPAIGN, SESSION, "msg-ia-action",
    { universo: "vampire_the_masquerade", edicao: "V20" },
  );
  assert.equal(
    contextoComCampoOculto.entrada.contextoPublico.personagensJogadores[0]?.capacidadesTestaveis.length,
    0,
    "campos visíveis apenas ao Mestre não podem virar capacidades públicas para a IA",
  );
  db.update(schema.characters).set({ overrides: {} })
    .where((await import("drizzle-orm")).eq(schema.characters.id, "pc-ia-player")).run();

  const contextoComOptIn = await montarContextoPublicoTurnoMestreIA(
    CAMPAIGN, SESSION, "msg-ia-action",
    {
      universo: "vampire_the_masquerade",
      edicao: "V20",
      incluirContextoReservado: true,
      usuarioConsentiuId: MASTER,
    },
  );
  const notasReservadas = contextoComOptIn.entrada.contextoReservado.notasMestre;
  assert.equal(notasReservadas.length, 2, "deve incluir a nota privada do Mestre que consentiu e notas compartilhadas com Mestres");
  const reservadoSerializado = JSON.stringify(notasReservadas);
  assert.ok(reservadoSerializado.includes("SEGREDO_CAMPANHA_MESTRE"));
  assert.ok(reservadoSerializado.includes("SEGREDO_COMPARTILHADO_MESTRES"));
  assert.equal(reservadoSerializado.includes("SEGREDO_PRIVADO_OUTRO_MESTRE"), false);
  assert.equal(reservadoSerializado.includes("PLANO_PRIVADO_JOGADOR"), false);
  assert.equal(reservadoSerializado.includes(MASTER), false, "identidades internas não podem ser enviadas ao provedor");
});

test("contexto público recusa mensagem privada, mensagem do Mestre e sessão de outra campanha", async () => {
  const { montarContextoPublicoTurnoMestreIA, ErroContextoPublicoMestreIA } =
    await import("../src/ia-mestra/contexto-publico.js");
  const config = { universo: "vampire_the_masquerade" as const, edicao: "V20" as const };

  await assert.rejects(
    () => montarContextoPublicoTurnoMestreIA(CAMPAIGN, SESSION, "msg-ia-private", config),
    (error: unknown) => error instanceof ErroContextoPublicoMestreIA && error.status === 404,
  );
  await assert.rejects(
    () => montarContextoPublicoTurnoMestreIA(CAMPAIGN, SESSION, "msg-ia-master", config),
    (error: unknown) => error instanceof ErroContextoPublicoMestreIA && error.status === 404,
  );
  await assert.rejects(
    () => montarContextoPublicoTurnoMestreIA(CAMPAIGN, FOREIGN_SESSION, "msg-ia-action", config),
    (error: unknown) => error instanceof ErroContextoPublicoMestreIA && error.status === 404,
  );
});


test("contexto autônomo falha de forma segura com geografia municipal inválida", async () => {
  const { montarContextoPublicoTurnoMestreIA, ErroContextoPublicoMestreIA } =
    await import("../src/ia-mestra/contexto-publico.js");
  const { eq } = await import("drizzle-orm");
  const [campanhaAntes] = await db.select({ settings: schema.campaigns.settings })
    .from(schema.campaigns).where(eq(schema.campaigns.id, CAMPAIGN)).limit(1);
  assert.ok(campanhaAntes);

  db.update(schema.campaigns).set({
    settings: { geografia: {
      cidade: "São Paulo", estado: "São Paulo", pais: "Brasil",
      centro: { lat: -23.5505, lon: 240 },
      precisao: "centro_municipal_aproximado", fonte: "referencia_manual",
    } },
  }).where(eq(schema.campaigns.id, CAMPAIGN)).run();

  try {
    await assert.rejects(
      () => montarContextoPublicoTurnoMestreIA(
        CAMPAIGN, SESSION, "msg-ia-action",
        { universo: "vampire_the_masquerade", edicao: "V20" },
      ),
      (error: unknown) => error instanceof ErroContextoPublicoMestreIA
        && error.status === 409 && error.codigo === "geografia_campanha_invalida",
    );
  } finally {
    db.update(schema.campaigns).set({ settings: campanhaAntes.settings })
      .where(eq(schema.campaigns.id, CAMPAIGN)).run();
  }
});

test("consumidor real executa geração, persiste a decisão e publica somente a projeção pública", async () => {
  const { iniciarConsumidorTurnosMestreIA } = await import("../src/ia-mestra/consumidor-turnos.js");
  const { eq } = await import("drizzle-orm");
  const sessionId = "ses-ia-e2e-consumer";
  const sourceMessageId = "00000000-0000-4000-8000-000000000097";
  const agora = new Date();

  db.insert(schema.sessions).values({
    id: sessionId, campaignId: CAMPAIGN, number: 2, name: "Homologação autônoma",
    summary: "Não deve ser usada como fonte reservada.", status: "ativa",
    createdAt: agora, updatedAt: agora,
  }).run();

  const activated = await request("POST", base + "/autonomia/" + sessionId, {
    acao: "ativar",
    universo: "vampire_the_masquerade",
    edicao: "V20",
    consentimentoEnvioExterno: true,
    consentimentoContextoReservado: true,
  });
  assert.equal(activated.status, 200, await activated.text());
  const autonomiaPersistida = await request("GET", base + "/autonomia/" + sessionId);
  const autonomiaJson = await autonomiaPersistida.json() as { configuracao: { reservedContextEnabled: boolean; reservedContextConsentBy: string | null } };
  assert.equal(autonomiaJson.configuracao.reservedContextEnabled, true);
  assert.equal(autonomiaJson.configuracao.reservedContextConsentBy, MASTER);

  const eventos: { evento: string; payload: unknown }[] = [];
  const io = {
    to: (_room: string) => ({
      emit: (evento: string, payload: unknown) => eventos.push({ evento, payload }),
    }),
  } as unknown as import("socket.io").Server;

  const respostaModelo = {
    mensagensPublicas: [{
      tipo: "narracao",
      npcId: null,
      conteudo: "A testemunha aponta para a fotografia recém-encontrada.",
    }],
    perguntaAosJogadores: "Quem deseja examinar a fotografia?",
    solicitacoesDeTeste: [{
      personagemId: "pc_1",
      campoId: "cap_1",
      acao: "Examinar a fotografia em busca de sinais de falsificação.",
      motivo: "A análise exige uma verificação técnica.",
      periciaSugerida: "Investigação",
      visibilidade: "publica",
    }],
    notaPrivadaMestre: "SEGREDO_INTERNO_MESTRE_NAO_PUBLICAR",
    resumoContinuidade: "A testemunha entregou uma fotografia; o grupo ainda precisa examiná-la.",
  };
  const fetchOriginal = globalThis.fetch;
  let chamadasModelo = 0;
  const corposModelo: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    chamadasModelo += 1;
    corposModelo.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return new Response(JSON.stringify({
      model: "mock-e2e-narrative-model",
      choices: [{
        message: { content: JSON.stringify(respostaModelo) },
        finish_reason: "stop",
      }],
      usage: { prompt_tokens: 101, completion_tokens: 88 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;

  let parar: (() => Promise<void>) | null = null;
  try {
    // Isola o consumidor deste cenário de jobs pendentes criados por testes anteriores.
    db.update(schema.iaMestreTurnJobs).set({
      status: "cancelado",
      leaseOwner: null,
      leaseExpiresAt: null,
      errorCode: "isolamento_de_teste",
      updatedAt: new Date(),
    }).where(eq(schema.iaMestreTurnJobs.status, "pendente")).run();

    const origem = await registrarChat(io, {
      campaignId: CAMPAIGN,
      sessionId,
      authorId: PLAYER,
      kind: "texto",
      content: "Examino a fotografia e procuro reconhecer o local.",
      visibility: "publica",
      clientId: sourceMessageId,
    });
    assert.equal(origem?.id, sourceMessageId);

    parar = iniciarConsumidorTurnosMestreIA(io, { intervaloMs: 250 });
    const deadline = Date.now() + 15_000;
    let job: typeof schema.iaMestreTurnJobs.$inferSelect | undefined;
    while (Date.now() < deadline) {
      job = await db.select().from(schema.iaMestreTurnJobs)
        .where(eq(schema.iaMestreTurnJobs.sourceMessageId, sourceMessageId)).get();
      if (job?.status === "concluido" || job?.status === "falhou" || job?.status === "cancelado") break;
      await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    }

    assert.ok(job, "o evento público deve criar um job durável");
    assert.equal(job.status, "concluido", "o consumidor deve concluir o turno sem intervenção manual");
    assert.equal(chamadasModelo, 1, "o consumidor deve gerar uma única decisão");
    assert.equal(job.attemptCount, 1);
    assert.ok(job.resultJson);
    assert.equal((job.resultJson as { model?: string }).model, "mock-e2e-narrative-model");
    const resultadoDuravel = job.resultJson as {
      identificadores?: { campoIdPorAlias?: Record<string, Record<string, string>> };
    };
    assert.equal(resultadoDuravel.identificadores?.campoIdPorAlias?.pc_1?.cap_1, "campo-investigacao");
    const primeiraRequisicao = JSON.stringify(corposModelo[0]);
    assert.ok(primeiraRequisicao.includes("Investigação"));
    assert.ok(primeiraRequisicao.includes("cap_1"));
    assert.ok(primeiraRequisicao.includes("SEGREDO_CAMPANHA_MESTRE"),
      "as notas reservadas autorizadas devem integrar o contexto do modelo");
    assert.ok(primeiraRequisicao.includes("SEGREDO_COMPARTILHADO_MESTRES"));
    assert.equal(primeiraRequisicao.includes("SEGREDO_PRIVADO_OUTRO_MESTRE"), false,
      "não incluir notas privadas de outro Mestre");
    assert.equal(primeiraRequisicao.includes("PLANO_PRIVADO_JOGADOR"), false,
      "nunca incluir notas privadas de jogadores");

    const mensagensPublicadas = eventos.filter((item) => item.evento === "mesa:mensagem");
    const conteudos = mensagensPublicadas.map((item) => JSON.stringify(item.payload)).join("\n");
    assert.ok(conteudos.includes("A testemunha aponta para a fotografia recém-encontrada."));
    assert.ok(conteudos.includes("Quem deseja examinar a fotografia?"));
    assert.equal(conteudos.includes("SEGREDO_INTERNO_MESTRE_NAO_PUBLICAR"), false,
      "a nota privada persistida nunca pode aparecer nos eventos públicos");

    const eventosDeTeste = eventos.filter((item) => item.evento === "mesa:teste");
    assert.equal(eventosDeTeste.length, 2,
      "o teste pendente deve ser comunicado à sala e ao dono pela emissão padrão da Mesa");
    const payloadTeste = eventosDeTeste[0]?.payload as {
      characterId: string; dados: { lados: number; count: number }; status: string; alvo?: unknown;
    };
    assert.equal(payloadTeste.characterId, "pc-ia-player");
    assert.equal(payloadTeste.dados.lados, 10);
    assert.equal(payloadTeste.dados.count, 3, "o pool deve vir do valor atual da ficha, não da resposta da IA");
    assert.equal(payloadTeste.status, "pendente");
    assert.equal("alvo" in payloadTeste, false, "dificuldade nunca pode ser escolhida pela IA");

    const testesPendentes = await db.select().from(schema.tests)
      .where(eq(schema.tests.sessionId, sessionId));
    assert.equal(testesPendentes.length, 1);
    assert.equal(testesPendentes[0]?.characterId, "pc-ia-player");
    assert.equal(testesPendentes[0]?.diceCount, 3);
    assert.equal(testesPendentes[0]?.diceSides, 10);
    assert.equal(testesPendentes[0]?.target, null);
    assert.equal(testesPendentes[0]?.status, "pendente",
      "a IA cria o desafio pendente, mas não rola os dados nem decide o resultado");

    const mensagensDb = await db.select().from(schema.chatMessages)
      .where(eq(schema.chatMessages.sessionId, sessionId));
    assert.equal(mensagensDb.filter((item) => item.authorId === null).length, 2,
      "narração e pergunta devem ser persistidas no chat existente");
    assert.ok(mensagensDb.some((item) => item.kind === "teste" && item.content.includes("Mestre IA solicitou teste")),
      "a solicitação mecânica também deve usar o histórico de chat existente");
    assert.equal(mensagensDb.some((item) => item.content.includes("SEGREDO_INTERNO_MESTRE_NAO_PUBLICAR")), false);

    // O turno seguinte deve receber apenas o resumo público já persistido.
    const segundaOrigemId = "00000000-0000-4000-8000-000000000098";
    const segundaOrigem = await registrarChat(io, {
      campaignId: CAMPAIGN,
      sessionId,
      authorId: PLAYER,
      kind: "texto",
      content: "Pergunto à testemunha de onde veio a fotografia.",
      visibility: "publica",
      clientId: segundaOrigemId,
    });
    assert.equal(segundaOrigem?.id, segundaOrigemId);

    const segundoPrazo = Date.now() + 15_000;
    let segundoJob: typeof schema.iaMestreTurnJobs.$inferSelect | undefined;
    while (Date.now() < segundoPrazo) {
      segundoJob = await db.select().from(schema.iaMestreTurnJobs)
        .where(eq(schema.iaMestreTurnJobs.sourceMessageId, segundaOrigemId)).get();
      if (segundoJob?.status === "concluido" || segundoJob?.status === "falhou" || segundoJob?.status === "cancelado") break;
      await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    }
    assert.equal(segundoJob?.status, "concluido", "o segundo turno deve ser processado após o primeiro");
    assert.equal(chamadasModelo, 2, "cada mensagem pública elegível gera um turno");
    const segundaRequisicao = JSON.stringify(corposModelo[1]);
    assert.ok(segundaRequisicao.includes(respostaModelo.resumoContinuidade),
      "o contexto do segundo turno deve carregar o resumo público do primeiro");
    assert.equal(segundaRequisicao.includes("SEGREDO_INTERNO_MESTRE_NAO_PUBLICAR"), false,
      "a continuidade não pode transportar a nota privada da IA");
    assert.ok(segundaRequisicao.includes("SEGREDO_CAMPANHA_MESTRE"),
      "o contexto reservado autorizado deve continuar disponível no segundo turno");
    assert.equal(segundaRequisicao.includes("SEGREDO_PRIVADO_OUTRO_MESTRE"), false);

    // Uma rolagem pública ou resumo de combate também pode gerar uma nova
    // solicitação D10; a origem rolagem precisa continuar elegível na
    // revalidação transacional do desafio, sem abrir resultados privados.
    const idEventoRolagem = "00000000-0000-4000-8000-000000000100";
    await registrarChat(io, {
      campaignId: CAMPAIGN,
      sessionId,
      authorId: MASTER,
      kind: "rolagem",
      content: "RESULTADO_PUBLICO_COMBATE: o motor confirmou um sucesso.",
      visibility: "publica",
      clientId: idEventoRolagem,
    });
    const prazoEventoRolagem = Date.now() + 15_000;
    let jobEventoRolagem: typeof schema.iaMestreTurnJobs.$inferSelect | undefined;
    while (Date.now() < prazoEventoRolagem) {
      jobEventoRolagem = await db.select().from(schema.iaMestreTurnJobs)
        .where(eq(schema.iaMestreTurnJobs.sourceMessageId, idEventoRolagem)).get();
      if (jobEventoRolagem?.status === "concluido" || jobEventoRolagem?.status === "falhou" || jobEventoRolagem?.status === "cancelado") break;
      await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    }
    assert.equal(jobEventoRolagem?.status, "concluido",
      "uma rolagem pública do Mestre deve poder gerar narração e novo desafio D10");
    assert.equal(chamadasModelo, 3);
    const testesAposRolagem = await db.select().from(schema.tests)
      .where(eq(schema.tests.sessionId, sessionId));
    assert.equal(testesAposRolagem.length, 3,
      "a solicitação D10 derivada de rolagem pública deve passar pela validação oficial");
    const terceiraMensagemModelo = JSON.stringify(corposModelo[2]);
    assert.ok(terceiraMensagemModelo.includes("RESULTADO_PUBLICO_COMBATE"));
    assert.equal(terceiraMensagemModelo.includes("SEGREDO_INTERNO_MESTRE_NAO_PUBLICAR"), false);

    // A membership do autor também é revalidada dentro da transação que cria
    // o D10: revogar o jogador depois da geração bloqueia o desafio.
    const origemRevogadaId = "00000000-0000-4000-8000-000000000102";
    const jobRevogadoId = "00000000-0000-4000-8000-000000000103";
    const workerRevogado = "worker-origem-revogada";
    const agoraRevogacao = new Date();
    db.transaction((tx) => {
      tx.insert(schema.chatMessages).values({
        id: origemRevogadaId, campaignId: CAMPAIGN, sessionId,
        authorId: PLAYER, kind: "rolagem",
        content: "RESULTADO_PUBLICO_COMBATE: origem cujo autor será revogado.",
        visibility: "publica", createdAt: agoraRevogacao,
      }).run();
      tx.insert(schema.iaMestreTurnJobs).values({
        id: jobRevogadoId, campaignId: CAMPAIGN, sessionId,
        sourceMessageId: origemRevogadaId, status: "processando",
        attemptCount: 1, providerCallCount: 0, lastProviderCallAt: null,
        availableAt: agoraRevogacao, leaseOwner: workerRevogado,
        leaseExpiresAt: new Date(agoraRevogacao.getTime() + 60_000),
        resultJson: null, errorCode: null, createdAt: agoraRevogacao,
        updatedAt: agoraRevogacao, completedAt: null,
      }).run();
    });
    await db.update(schema.memberships).set({ status: "inativo" })
      .where(eq(schema.memberships.id, "mem-ia-player")).run();
    const { solicitarTesteMestreIA } = await import("../src/sockets/mesa.js");
    await assert.rejects(() => solicitarTesteMestreIA(io, {
      campaignId: CAMPAIGN, sessionId, jobId: jobRevogadoId,
      workerId: workerRevogado, sourceMessageId: origemRevogadaId,
      masterUserId: MASTER, characterId: "pc-ia-player",
      fieldId: "campo-investigacao",
      acao: "Examinar a pista após a revogação do autor.",
      motivo: "A membership da origem foi revogada.",
      visibilidade: "publica", indice: 0,
    }), /origem_revogada/);
    await db.update(schema.memberships).set({ status: "ativo" })
      .where(eq(schema.memberships.id, "mem-ia-player")).run();
    await db.update(schema.iaMestreTurnJobs).set({
      status: "cancelado", leaseOwner: null, leaseExpiresAt: null,
      errorCode: "teste_origem_revogada", updatedAt: new Date(),
    }).where(eq(schema.iaMestreTurnJobs.id, jobRevogadoId)).run();

    const notasResponse = await request("GET", base + "/autonomia/" + sessionId + "/notas");
    assert.equal(notasResponse.status, 200);
    const notasResponseJson = await notasResponse.json() as { notasPrivadas: { nota: string }[] };
    assert.equal(notasResponseJson.notasPrivadas.length, 3);
    assert.ok(notasResponseJson.notasPrivadas.every((item) => item.nota === respostaModelo.notaPrivadaMestre));
    const notasDoJogador = await request("GET", base + "/autonomia/" + sessionId + "/notas", undefined, TOKEN_PLAYER);
    assert.equal(notasDoJogador.status, 403, "jogadores não podem consultar notas privadas do Mestre IA");

    const revogacao = await request("POST", base + "/autonomia/" + sessionId, {
      acao: "revogar_contexto_reservado",
    });
    assert.equal(revogacao.status, 200, await revogacao.text());
    const autonomiaAposRevogacao = await request("GET", base + "/autonomia/" + sessionId);
    const configAposRevogacao = await autonomiaAposRevogacao.json() as {
      configuracao: { reservedContextEnabled: boolean; reservedContextConsentAt: string | null; reservedContextConsentBy: string | null };
    };
    assert.equal(configAposRevogacao.configuracao.reservedContextEnabled, false);
    assert.equal(configAposRevogacao.configuracao.reservedContextConsentAt, null);
    assert.equal(configAposRevogacao.configuracao.reservedContextConsentBy, null);

    const terceiraOrigemId = "00000000-0000-4000-8000-000000000099";
    await registrarChat(io, {
      campaignId: CAMPAIGN,
      sessionId,
      authorId: PLAYER,
      kind: "texto",
      content: "Depois da revogação, pergunto novamente sobre a fotografia.",
      visibility: "publica",
      clientId: terceiraOrigemId,
    });
    const terceiroPrazo = Date.now() + 15_000;
    let terceiroJob: typeof schema.iaMestreTurnJobs.$inferSelect | undefined;
    while (Date.now() < terceiroPrazo) {
      terceiroJob = await db.select().from(schema.iaMestreTurnJobs)
        .where(eq(schema.iaMestreTurnJobs.sourceMessageId, terceiraOrigemId)).get();
      if (terceiroJob?.status === "concluido" || terceiroJob?.status === "falhou" || terceiroJob?.status === "cancelado") break;
      await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    }
    assert.equal(terceiroJob?.status, "concluido");
    assert.equal(chamadasModelo, 4);
    const terceiraRequisicao = JSON.stringify(corposModelo[3]);
    assert.equal(terceiraRequisicao.includes("SEGREDO_CAMPANHA_MESTRE"), false,
      "a revogação deve retirar as anotações reservadas dos próximos turnos");
    assert.equal(terceiraRequisicao.includes("SEGREDO_COMPARTILHADO_MESTRES"), false);

    // Eventos de iniciativa/turno são persistidos como entradas públicas
    // mínimas na mesma transação e podem ser consumidos sem dados táticos.
    await parar?.();
    parar = null;
    const { enfileirarEventoCombatePublicoParaMestreIATx } = await import("../src/lib/ia-mestra-eventos.js");
    const eventoIniciativaId = db.transaction((tx) =>
      enfileirarEventoCombatePublicoParaMestreIATx(tx, {
        campaignId: CAMPAIGN, sessionId, authorId: MASTER,
        evento: "iniciativa_definida",
      }),
    );
    const eventoTurnoId = db.transaction((tx) =>
      enfileirarEventoCombatePublicoParaMestreIATx(tx, {
        campaignId: CAMPAIGN, sessionId, authorId: MASTER,
        evento: "turno_atualizado",
      }),
    );
    assert.ok(eventoIniciativaId);
    assert.ok(eventoTurnoId);
    const eventosCombate = await db.select().from(schema.chatMessages)
      .where(eq(schema.chatMessages.id, eventoIniciativaId!));
    assert.equal(eventosCombate.length, 1);
    assert.equal(eventosCombate[0]?.kind, "rolagem");
    assert.equal(eventosCombate[0]?.visibility, "publica");
    assert.equal(eventosCombate[0]?.content, "EVENTO_PUBLICO_COMBATE: iniciativa definida.");
    for (const dadoPrivado of ["Ariadne", "Helena", "ordem", "player:", "npc:", "pool"]) {
      assert.equal(eventosCombate[0]?.content.includes(dadoPrivado), false);
    }
    const mensagensTurno = await db.select().from(schema.chatMessages)
      .where(eq(schema.chatMessages.id, eventoTurnoId!));
    assert.equal(mensagensTurno.length, 1);
    assert.equal(mensagensTurno[0]?.content, "EVENTO_PUBLICO_COMBATE: turno atualizado.");
    const jobsCombate = await db.select().from(schema.iaMestreTurnJobs)
      .where(eq(schema.iaMestreTurnJobs.sourceMessageId, eventoTurnoId!));
    assert.equal(jobsCombate.length, 1);
    assert.equal(jobsCombate[0]?.status, "pendente");
  } finally {
    if (parar) await parar();
    globalThis.fetch = fetchOriginal;
  }
});
