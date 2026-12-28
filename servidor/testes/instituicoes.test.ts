// Testes unitários, HTTP e de restauração — COMUNIDADE-2 (v1.1.4,
// contrato-mãe COMUNIDADE-1 #623): instituições e instalações.
// Banco temporário exclusivo com migrações oficiais. Nunca toca no banco
// real da campanha.
// Executar: npm run build -w servidor && npx tsx --test servidor/testes/instituicoes.test.ts
import assert from "node:assert/strict";
import { describe, it, before, beforeEach, afterEach, after } from "node:test";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { AddressInfo } from "node:net";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ_REPO = resolve(__dirname, "..", "..");

const TMP = mkdtempSync(join(tmpdir(), "comunidade-2-instituicoes-"));
const BANCO = join(TMP, "banco", "mestre-rpg.db");
const ARQUIVOS = join(TMP, "arquivos", "campanhas");
const BACKUPS = join(TMP, "backups");
const STATE = join(TMP, "state");

process.env.MESTRE_BANCO = BANCO;
process.env.MESTRE_ARQUIVOS = ARQUIVOS;
process.env.MESTRE_BACKUPS = BACKUPS;
process.env.MESTRE_STATE_DIR = STATE;
process.env.MESTRE_AUTOSAVE_DEBOUNCE_MS = "20";

const IDS = {
  userMestreA: "usr-com2-mestre-a",
  userJogadorA: "usr-com2-jogador-a",
  userEspectadorA: "usr-com2-espectador-a",
  userMestreB: "usr-com2-mestre-b",
  userFora: "usr-com2-fora",
  campaignA: "cmp-com2-a",
  campaignB: "cmp-com2-b",
  memMestreA: "mem-com2-mestre-a",
  memJogadorA: "mem-com2-jogador-a",
  memEspectadorA: "mem-com2-espectador-a",
  memMestreB: "mem-com2-mestre-b",
  territoryA: "terr-com2-a",
  territoryB: "terr-com2-b",
  placeA: "place-com2-a",
  placeArquivadoA: "place-com2-arquivado-a",
  placeB: "place-com2-b",
  companyA: "comp-com2-a",
  companyB: "comp-com2-b",
  organA: "org-com2-a",
  organB: "org-com2-b",
  charA: "chr-com2-a",
  charArquivadoA: "chr-com2-arquivado-a",
  charB: "chr-com2-b",
} as const;

const TOKEN = {
  mestreA: "tok-com2-mestre-a",
  jogadorA: "tok-com2-jogador-a",
  espectadorA: "tok-com2-espectador-a",
  mestreB: "tok-com2-mestre-b",
  fora: "tok-com2-fora",
} as const;

let db: import("../src/db/index.js").Db;
let schema: typeof import("../src/db/schema.js");
let estado: typeof import("../src/lib/estado.js");
let restaurar: typeof import("../src/lib/restaurar.js");
let modInst: typeof import("../src/lib/instituicoes.js");

async function bootstrap() {
  if (db) return;
  mkdirSync(BACKUPS, { recursive: true });
  const auth = spawnSync("node", [join(RAIZ_REPO, "scripts", "autorizar-bootstrap.mjs"), "--confirmar-provisionamento"], {
    env: { ...process.env }, encoding: "utf8",
  });
  if (auth.status !== 0) throw new Error(`autorizar-bootstrap falhou: status=${auth.status}\nstdout=${auth.stdout}\nstderr=${auth.stderr}`);
  const mig = spawnSync("node", [join(RAIZ_REPO, "servidor", "dist", "db", "migrate.js")], {
    env: { ...process.env }, encoding: "utf8",
  });
  if (mig.status !== 0) throw new Error(`migrate falhou: status=${mig.status}\nstdout=${mig.stdout}\nstderr=${mig.stderr}`);
  const idx = await import("../src/db/index.js");
  db = idx.getDb();
  schema = await import("../src/db/schema.js");
  estado = await import("../src/lib/estado.js");
  restaurar = await import("../src/lib/restaurar.js");
  modInst = await import("../src/lib/instituicoes.js");
}

async function setup() {
  await db.delete(schema.auditLogs);
  await db.delete(schema.institutionRequests);
  await db.delete(schema.institutionInstallations);
  await db.delete(schema.institutions);
  await db.delete(schema.campaignRelogioMundo);
  await db.delete(schema.campaigns);
  await db.delete(schema.authSessions);
  await db.delete(schema.users);

  const agora = new Date();
  const usuarios: [string, string, string][] = [
    [IDS.userMestreA, "com2-mestre-a", "Mestre A"],
    [IDS.userJogadorA, "com2-jogador-a", "Jogador A"],
    [IDS.userEspectadorA, "com2-espectador-a", "Espectador A"],
    [IDS.userMestreB, "com2-mestre-b", "Mestre B"],
    [IDS.userFora, "com2-fora", "Fora"],
  ];
  for (const [id, username, displayName] of usuarios) {
    await db.insert(schema.users).values({
      id, username, displayName, passwordHash: "x", createdAt: agora, updatedAt: agora,
    });
  }
  await db.insert(schema.campaigns).values({
    id: IDS.campaignA, name: "Campanha A", ownerId: IDS.userMestreA, createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.campaigns).values({
    id: IDS.campaignB, name: "Campanha B", ownerId: IDS.userMestreB, createdAt: agora, updatedAt: agora,
  });
  const membros: [string, string, string, string][] = [
    [IDS.memMestreA, IDS.campaignA, IDS.userMestreA, "mestre"],
    [IDS.memJogadorA, IDS.campaignA, IDS.userJogadorA, "jogador"],
    [IDS.memEspectadorA, IDS.campaignA, IDS.userEspectadorA, "espectador"],
    [IDS.memMestreB, IDS.campaignB, IDS.userMestreB, "mestre"],
  ];
  for (const [id, campaignId, userId, role] of membros) {
    await db.insert(schema.memberships).values({
      id, campaignId, userId, role, status: "ativo", permissions: {},
      createdAt: agora, updatedAt: agora,
    });
  }
  const password = await import("../src/lib/password.js");
  const sessoes: [string, string, string][] = [
    ["sess-com2-mestre-a", IDS.userMestreA, TOKEN.mestreA],
    ["sess-com2-jogador-a", IDS.userJogadorA, TOKEN.jogadorA],
    ["sess-com2-espectador-a", IDS.userEspectadorA, TOKEN.espectadorA],
    ["sess-com2-mestre-b", IDS.userMestreB, TOKEN.mestreB],
    ["sess-com2-fora", IDS.userFora, TOKEN.fora],
  ];
  for (const [id, userId, token] of sessoes) {
    await db.insert(schema.authSessions).values({
      id, userId, tokenHash: await password.hashToken(token),
      expiresAt: new Date(Date.now() + 1000 * 60 * 60), createdAt: agora,
    });
  }

  await db.insert(schema.territories).values({
    id: IDS.territoryA, campaignId: IDS.campaignA, nome: "Centro", slug: "centro",
    tipo: "cidade", data: {}, createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.territories).values({
    id: IDS.territoryB, campaignId: IDS.campaignB, nome: "Centro B", slug: "centro",
    tipo: "cidade", data: {}, createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.worldPlaces).values([
    {
      id: IDS.placeA, campaignId: IDS.campaignA, nome: "Praça Central", tipo: "praca",
      territoryId: IDS.territoryA, acesso: "livre", posX: 0.2, posY: 0.3, data: {},
      arquivado: false, createdAt: agora, updatedAt: agora,
    },
    {
      id: IDS.placeArquivadoA, campaignId: IDS.campaignA, nome: "Prédio Arquivado", tipo: "predio",
      territoryId: IDS.territoryA, acesso: "livre", data: {},
      arquivado: true, createdAt: agora, updatedAt: agora,
    },
    {
      id: IDS.placeB, campaignId: IDS.campaignB, nome: "Praça B", tipo: "praca",
      territoryId: IDS.territoryB, acesso: "livre", data: {},
      arquivado: false, createdAt: agora, updatedAt: agora,
    },
  ]);
  await db.insert(schema.companies).values([
    {
      id: IDS.companyA, campaignId: IDS.campaignA, name: "Empresa Exemplo",
      category: "servicos", status: "ativo", data: {}, createdAt: agora, updatedAt: agora,
    },
    {
      id: IDS.companyB, campaignId: IDS.campaignB, name: "Empresa B",
      category: "servicos", status: "ativo", data: {}, createdAt: agora, updatedAt: agora,
    },
  ]);
  await db.insert(schema.publicOrgans).values([
    {
      id: IDS.organA, campaignId: IDS.campaignA, territoryId: IDS.territoryA,
      tipo: "educacao", nome: "Secretaria de Educação", sigla: "SED",
      data: {}, status: "ativo", createdAt: agora, updatedAt: agora,
    },
    {
      id: IDS.organB, campaignId: IDS.campaignB, territoryId: IDS.territoryB,
      tipo: "educacao", nome: "Secretaria B", sigla: "SB",
      data: {}, status: "ativo", createdAt: agora, updatedAt: agora,
    },
  ]);
  await db.insert(schema.characters).values([
    {
      id: IDS.charA, campaignId: IDS.campaignA, membershipId: IDS.memJogadorA,
      name: "Personagem A", data: {}, status: "aprovada", createdAt: agora, updatedAt: agora,
    },
    {
      id: IDS.charArquivadoA, campaignId: IDS.campaignA, membershipId: IDS.memJogadorA,
      name: "Personagem Arquivado", data: {}, status: "arquivado", createdAt: agora, updatedAt: agora,
    },
    {
      id: IDS.charB, campaignId: IDS.campaignB, membershipId: IDS.memMestreB,
      name: "Personagem B", data: {}, status: "aprovada", createdAt: agora, updatedAt: agora,
    },
  ]);
  await db.insert(schema.campaignRelogioMundo).values({
    campaignId: IDS.campaignA, acumuladoMs: 45_000, vivo: false, heartbeatMs: 0,
    atualizadoEm: Date.now(),
  });
}

const BASE_A = `/api/campaigns/${IDS.campaignA}/instituicoes`;
const BASE_B = `/api/campaigns/${IDS.campaignB}/instituicoes`;

const baseInstituicao = {
  nome: "Biblioteca Municipal",
  tipo: "biblioteca",
  estadoOperacional: "ativa",
};

let server: ReturnType<typeof createServer>;
let baseUrl: string;

async function req(
  method: string,
  path: string,
  token: string | null,
  body?: unknown,
) {
  const opts: RequestInit = { method, headers: {} as Record<string, string> };
  if (token) (opts.headers as Record<string, string>).authorization = `Bearer ${token}`;
  if (body !== undefined) {
    (opts.headers as Record<string, string>)["content-type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(new URL(path, baseUrl).toString(), opts);
  const txt = await res.text();
  const wrapped = new Response(txt, { status: res.status, statusText: res.statusText, headers: res.headers });
  Object.defineProperty(wrapped, "text", { value: async () => txt });
  Object.defineProperty(wrapped, "json", { value: async () => JSON.parse(txt) as unknown });
  return wrapped;
}

async function criarInst(body: Record<string, unknown>, token: string = TOKEN.mestreA, base: string = BASE_A) {
  return req("POST", base, token, body);
}

async function json<T = Record<string, unknown>>(r: Response): Promise<T> {
  return await r.json() as T;
}

describe("COMUNIDADE-2 — validação de schemas (sem defaults inventados)", () => {
  before(async () => { await bootstrap(); });

  it("aceita o mínimo sem inventar capacidade, acessibilidade ou horários", () => {
    const parsed = modInst.instituicaoCreateSchema.parse(baseInstituicao);
    assert.equal(parsed.capacidadeTotal, undefined);
    assert.equal(parsed.acessibilidade, undefined);
    assert.equal(parsed.horarios, undefined);
    assert.equal(parsed.notasMestre, undefined);
    assert.equal(parsed.requestId, undefined);
  });

  it("rejeita capacidade inválida, tipo/estado fora do enum e campos desconhecidos", () => {
    for (const capacidadeTotal of [0, -1, 1.5, "10"]) {
      assert.equal(modInst.instituicaoCreateSchema.safeParse({ ...baseInstituicao, capacidadeTotal }).success, false);
    }
    assert.equal(modInst.instituicaoCreateSchema.safeParse({ ...baseInstituicao, tipo: "forte" }).success, false);
    assert.equal(modInst.instituicaoCreateSchema.safeParse({ ...baseInstituicao, estadoOperacional: "aberta" }).success, false);
    // Nenhuma coordenada ou prédio é aceito pelo contrato: strict rejeita extras.
    assert.equal(modInst.instituicaoCreateSchema.safeParse({ ...baseInstituicao, posX: 0.1, posY: 0.2 }).success, false);
    assert.equal(modInst.instituicaoCreateSchema.safeParse({ ...baseInstituicao, endereco: "Rua X", inventado: true }).success, false);
    assert.equal(modInst.instituicaoPatchSchema.safeParse({ motivo: "ok", posX: 0.5 }).success, false);
  });

  it("acessibilidade é estrita e nunca pressupõe booleanos ausentes", () => {
    assert.equal(modInst.instituicaoCreateSchema.safeParse({
      ...baseInstituicao, acessibilidade: {},
    }).success, false);
    assert.equal(modInst.instituicaoCreateSchema.safeParse({
      ...baseInstituicao, acessibilidade: { rampa: "sim" },
    }).success, false);
    assert.equal(modInst.instituicaoCreateSchema.safeParse({
      ...baseInstituicao, acessibilidade: { rampa: true, campoInventado: true },
    }).success, false);
    const parsed = modInst.instituicaoCreateSchema.parse({
      ...baseInstituicao, acessibilidade: { rampa: false },
    });
    assert.deepEqual(parsed.acessibilidade, { rampa: false });
    assert.equal("elevador" in (parsed.acessibilidade ?? {}), false);
    assert.equal(modInst.instituicaoCreateSchema.safeParse({
      ...baseInstituicao, acessibilidade: null,
    }).success, true);
  });

  it("horários aceitam janelas válidas e rejeitam sobreposição ou intervalo invertido", () => {
    const valido = { diaSemana: "segunda", abre: "08:00", fecha: "12:00" };
    assert.equal(modInst.instituicaoCreateSchema.safeParse({
      ...baseInstituicao, horarios: [valido, { diaSemana: "segunda", abre: "13:00", fecha: "17:00" }],
    }).success, true);
    assert.equal(modInst.instituicaoCreateSchema.safeParse({
      ...baseInstituicao, horarios: [valido, { diaSemana: "terca", abre: "18:00", fecha: "21:00" }],
    }).success, true);
    assert.equal(modInst.instituicaoCreateSchema.safeParse({
      ...baseInstituicao, horarios: [valido, { diaSemana: "segunda", abre: "11:00", fecha: "14:00" }],
    }).success, false);
    assert.equal(modInst.instituicaoCreateSchema.safeParse({
      ...baseInstituicao, horarios: [{ diaSemana: "segunda", abre: "12:00", fecha: "12:00" }],
    }).success, false);
    assert.equal(modInst.instituicaoCreateSchema.safeParse({
      ...baseInstituicao, horarios: [{ diaSemana: "segunda", abre: "25:00", fecha: "26:00" }],
    }).success, false);
    assert.equal(modInst.instituicaoCreateSchema.safeParse({
      ...baseInstituicao, horarios: [],
    }).success, false);
    assert.equal(modInst.instituicaoCreateSchema.safeParse({
      ...baseInstituicao, horarios: [{ ...valido, campoExtra: "x" }],
    }).success, false);
  });

  it("coerência de mantenedora proíbe empresa e órgão simultâneos", () => {
    assert.equal(modInst.validarCoerenciaInstituicao({
      mantenedoraCompanyId: IDS.companyA, mantenedoraOrganId: IDS.organA,
    }), "mantenedora_ambigua");
    assert.equal(modInst.validarCoerenciaInstituicao({ mantenedoraCompanyId: IDS.companyA }), null);
    assert.equal(modInst.validarCoerenciaInstituicao({ mantenedoraOrganId: IDS.organA }), null);
    assert.equal(modInst.validarCoerenciaInstituicao({}), null);
  });
});

describe("COMUNIDADE-2 — API de instituições e instalações", () => {
  before(async () => {
    await bootstrap();
    await setup();
  });

  after(async () => {
    if (server?.listening) {
      await new Promise<void>((resolveClose, reject) => server.close((err) => err ? reject(err) : resolveClose()));
    }
    const { fecharBanco } = await import("../src/db/index.js");
    fecharBanco();
    rmSync(TMP, { recursive: true, force: true });
  });

  beforeEach(async () => {
    if (server?.listening) {
      await new Promise<void>((resolveClose, reject) => server.close((err) => err ? reject(err) : resolveClose()));
    }
    await setup();
    const express = await import("express");
    const app = express.default();
    app.use(express.json({ limit: "2mb" }));
    const { instituicoesRouter } = await import("../src/routes/instituicoes.js");
    const { campanhaIORouter } = await import("../src/routes/campanha-io.js");
    app.use("/api/campaigns/:campaignId/instituicoes", instituicoesRouter);
    app.use("/api/campaigns", campanhaIORouter);
    server = createServer(app);
    await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    if (server?.listening) {
      await new Promise<void>((resolveClose, reject) => server.close((err) => err ? reject(err) : resolveClose()));
    }
  });

  it("mestre cria instituição mínima; campos desconhecidos ficam NULL e auditoria grava relógio de mundo", async () => {
    const r = await criarInst(baseInstituicao);
    assert.equal(r.status, 201, await r.text());
    const body = await json<{ instituicao: Record<string, unknown>; replay: boolean }>(r);
    assert.equal(body.replay, false);
    const inst = body.instituicao;
    assert.equal(inst.nome, "Biblioteca Municipal");
    assert.equal(inst.tipo, "biblioteca");
    assert.equal(inst.estadoOperacional, "ativa");
    assert.equal(inst.capacidadeTotal, null);
    assert.equal(inst.acessibilidade, null);
    assert.equal(inst.horarios, null);
    assert.equal(inst.notasMestre, null);
    assert.equal(inst.arquivado, false);
    assert.equal(inst.versao, 1);
    assert.equal("posX" in inst, false);

    const id = inst.id as string;
    const row = await db.select().from(schema.institutions)
      .where((await import("drizzle-orm")).eq(schema.institutions.id, id)).get();
    assert.ok(row);
    assert.equal(row.capacidadeTotal, null);
    assert.equal(row.acessibilidade, null);
    assert.equal(row.horarios, null);

    const { eq, and } = await import("drizzle-orm");
    const audits = await db.select().from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.campaignId, IDS.campaignA), eq(schema.auditLogs.action, "instituicao.criada"))).all();
    assert.equal(audits.length, 1);
    assert.equal(audits[0].actorId, IDS.userMestreA);
    const det = audits[0].detail as Record<string, unknown>;
    assert.equal(det.op, "instituicao.criar");
    assert.equal(det.instituicaoId, id);
    assert.equal(det.motivo, null);
    assert.equal(det.versaoAnterior, null);
    assert.equal(det.versaoNova, 1);
    assert.equal(det.mundoAgoraMs, 45_000);
    assert.equal(det.registroAnterior, null);
    assert.equal((det.registroNovo as Record<string, unknown>).id, id);
  });

  it("projeção de jogador/espectador não expõe notasMestre nem ids internos de mantenedora/responsável", async () => {
    const criada = await criarInst({
      ...baseInstituicao,
      nome: "Escola Técnica",
      tipo: "escola",
      territoryId: IDS.territoryA,
      worldPlaceId: IDS.placeA,
      mantenedoraCompanyId: IDS.companyA,
      responsavelCharacterId: IDS.charA,
      notasMestre: "Anotação secreta do Mestre",
      capacidadeTotal: 120,
    });
    assert.equal(criada.status, 201, await criada.text());
    const id = (await json<{ instituicao: { id: string } }>(criada)).instituicao.id;

    const mestre = await req("GET", `${BASE_A}/${id}`, TOKEN.mestreA);
    assert.equal(mestre.status, 200);
    const corpoMestre = await json<{ instituicao: Record<string, unknown> }>(mestre);
    assert.equal(corpoMestre.instituicao.notasMestre, "Anotação secreta do Mestre");
    assert.equal(corpoMestre.instituicao.mantenedoraCompanyId, IDS.companyA);

    const jogador = await req("GET", `${BASE_A}/${id}`, TOKEN.jogadorA);
    assert.equal(jogador.status, 200);
    const corpoJogador = await json<{ instituicao: Record<string, unknown> }>(jogador);
    const pub = corpoJogador.instituicao;
    assert.equal("notasMestre" in pub, false);
    assert.equal("mantenedoraCompanyId" in pub, false);
    assert.equal("mantenedoraOrganId" in pub, false);
    assert.equal("responsavelCharacterId" in pub, false);
    assert.equal(pub.mantenedoraNome, "Empresa Exemplo");
    assert.equal(pub.responsavelNome, "Personagem A");
    assert.equal(pub.capacidadeTotal, 120);
    assert.equal(pub.territoryId, IDS.territoryA);

    const espectador = await req("GET", `${BASE_A}`, TOKEN.espectadorA);
    assert.equal(espectador.status, 200);
    const lista = await json<{ instituicoes: Record<string, unknown>[]; total: number }>(espectador);
    assert.equal(lista.total, 1);
    assert.equal(lista.instituicoes.length, 1);
    assert.equal("notasMestre" in lista.instituicoes[0], false);
    assert.equal("mantenedoraCompanyId" in lista.instituicoes[0], false);
  });

  it("resolve nome público de órgão mantenedor e rejeita mantenedora ambígua", async () => {
    const porOrgao = await criarInst({
      ...baseInstituicao,
      nome: "Escola Pública",
      tipo: "escola",
      mantenedoraOrganId: IDS.organA,
    });
    assert.equal(porOrgao.status, 201, await porOrgao.text());
    const id = (await json<{ instituicao: { id: string } }>(porOrgao)).instituicao.id;
    const pub = await json<{ instituicao: Record<string, unknown> }>(await req("GET", `${BASE_A}/${id}`, TOKEN.jogadorA));
    assert.equal(pub.instituicao.mantenedoraNome, "Secretaria de Educação");
    assert.equal("mantenedoraOrganId" in pub.instituicao, false);

    const ambigua = await criarInst({
      ...baseInstituicao,
      nome: "Instituição Ambígua",
      mantenedoraCompanyId: IDS.companyA,
      mantenedoraOrganId: IDS.organA,
    });
    assert.equal(ambigua.status, 400);
    assert.equal((await json(ambigua)).erro, "mantenedora_ambigua");
  });

  it("valida referências fracas NaTx: mesma campanha, lugar/personagem não arquivados", async () => {
    const casos: [Record<string, unknown>, number, string][] = [
      [{ territoryId: IDS.territoryB }, 404, "territorio_inexistente"],
      [{ worldPlaceId: IDS.placeB }, 404, "lugar_inexistente"],
      [{ worldPlaceId: IDS.placeArquivadoA }, 422, "lugar_arquivado"],
      [{ mantenedoraCompanyId: IDS.companyB }, 404, "empresa_inexistente"],
      [{ mantenedoraOrganId: IDS.organB }, 404, "orgao_inexistente"],
      [{ responsavelCharacterId: IDS.charB }, 404, "personagem_inexistente"],
      [{ responsavelCharacterId: IDS.charArquivadoA }, 422, "personagem_arquivado"],
    ];
    for (const [extra, status, erro] of casos) {
      const r = await criarInst({ ...baseInstituicao, nome: `Inválida ${erro}`, ...extra });
      assert.equal(r.status, status, `${erro}: ${await r.text()}`);
      assert.equal((await json(r)).erro, erro);
    }
    const total = await db.select().from(schema.institutions).all();
    assert.equal(total.length, 0);
  });

  it("autorização por campanha e papel: escrita só mestre; leitura só membro ativo", async () => {
    const criada = await criarInst(baseInstituicao);
    assert.equal(criada.status, 201);
    const id = (await json<{ instituicao: { id: string } }>(criada)).instituicao.id;

    assert.equal((await req("POST", BASE_A, TOKEN.jogadorA, baseInstituicao)).status, 403);
    assert.equal((await req("POST", BASE_A, TOKEN.espectadorA, baseInstituicao)).status, 403);
    assert.equal((await req("POST", BASE_A, TOKEN.mestreB, baseInstituicao)).status, 403);
    assert.equal((await req("PATCH", `${BASE_A}/${id}`, TOKEN.jogadorA, { motivo: "x", nome: "Outro" })).status, 403);
    assert.equal((await req("POST", `${BASE_A}/${id}/arquivar`, TOKEN.jogadorA, { motivo: "x" })).status, 403);
    assert.equal((await req("POST", `${BASE_A}/${id}/instalacoes`, TOKEN.jogadorA, {
      nome: "Sala", tipo: "sala", estadoOperacional: "ativa",
    })).status, 403);

    assert.equal((await req("GET", BASE_A, TOKEN.fora)).status, 403);
    assert.equal((await req("GET", `${BASE_A}/${id}`, TOKEN.fora)).status, 403);
    // Mestre de B enxerga a própria campanha (vazia); a instituição de A não vaza.
    const listaB = await req("GET", BASE_B, TOKEN.mestreB);
    assert.equal(listaB.status, 200);
    assert.equal((await json<{ total: number }>(listaB)).total, 0);
    assert.equal((await req("GET", `${BASE_B}/${id}`, TOKEN.mestreB)).status, 404);
  });

  it("PATCH exige motivo, incrementa versão e audita autor, data de mundo, motivo e versão/snapshot anteriores", async () => {
    const criada = await criarInst({ ...baseInstituicao, nome: "Teatro Municipal", tipo: "teatro" });
    assert.equal(criada.status, 201);
    const id = (await json<{ instituicao: { id: string } }>(criada)).instituicao.id;

    const semMotivo = await req("PATCH", `${BASE_A}/${id}`, TOKEN.mestreA, { nome: "Teatro Novo" });
    assert.equal(semMotivo.status, 400);

    const r = await req("PATCH", `${BASE_A}/${id}`, TOKEN.mestreA, {
      motivo: "Correção de cadastro",
      nome: "Teatro Municipal Renovado",
      capacidadeTotal: 300,
      acessibilidade: { rampa: true, elevador: false },
      horarios: [{ diaSemana: "sexta", abre: "19:00", fecha: "23:00" }],
      estadoOperacional: "em_manutencao",
    });
    assert.equal(r.status, 200, await r.text());
    const atualizada = (await json<{ instituicao: Record<string, unknown> }>(r)).instituicao;
    assert.equal(atualizada.versao, 2);
    assert.equal(atualizada.capacidadeTotal, 300);
    assert.deepEqual(atualizada.acessibilidade, { rampa: true, elevador: false });
    assert.equal(atualizada.estadoOperacional, "em_manutencao");

    const { eq, and, desc } = await import("drizzle-orm");
    const audit = await db.select().from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.campaignId, IDS.campaignA), eq(schema.auditLogs.action, "instituicao.alterada")))
      .orderBy(desc(schema.auditLogs.createdAt)).get();
    assert.ok(audit);
    assert.equal(audit.actorId, IDS.userMestreA);
    const det = audit.detail as Record<string, unknown>;
    assert.equal(det.motivo, "Correção de cadastro");
    assert.equal(det.versaoAnterior, 1);
    assert.equal(det.versaoNova, 2);
    assert.equal(det.mundoAgoraMs, 45_000);
    assert.equal((det.registroAnterior as Record<string, unknown>).nome, "Teatro Municipal");
    assert.equal((det.registroAnterior as Record<string, unknown>).capacidadeTotal, null);
    assert.equal((det.registroNovo as Record<string, unknown>).nome, "Teatro Municipal Renovado");
    assert.ok(Array.isArray(det.camposAlterados));
    assert.ok((det.camposAlterados as string[]).includes("capacidadeTotal"));
  });

  it("idempotência: replay idêntico devolve resultado gravado; hash divergente → 409", async () => {
    const pedido = { ...baseInstituicao, nome: "Museu Municipal", tipo: "museu", requestId: "req-create-1" };
    const primeira = await criarInst(pedido);
    assert.equal(primeira.status, 201);
    const p1 = await json<{ instituicao: { id: string }; replay: boolean }>(primeira);
    assert.equal(p1.replay, false);

    const segunda = await criarInst(pedido);
    assert.equal(segunda.status, 200);
    const p2 = await json<{ instituicao: { id: string }; replay: boolean }>(segunda);
    assert.equal(p2.replay, true);
    assert.equal(p2.instituicao.id, p1.instituicao.id);

    const divergente = await criarInst({ ...pedido, nome: "Outro Museu" });
    assert.equal(divergente.status, 409);
    assert.equal((await json(divergente)).erro, "requestid_divergente");

    // Mesmo requestId não pode ser reaproveitado em outra operação.
    const criarInstalacao = await req("POST", `${BASE_A}/${p1.instituicao.id}/instalacoes`, TOKEN.mestreA, {
      nome: "Sala 1", tipo: "sala", estadoOperacional: "ativa", requestId: "req-create-1",
    });
    assert.equal(criarInstalacao.status, 409);

    const { eq, and } = await import("drizzle-orm");
    const rows = await db.select().from(schema.institutions)
      .where(eq(schema.institutions.campaignId, IDS.campaignA)).all();
    assert.equal(rows.length, 1);
    const audits = await db.select().from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.campaignId, IDS.campaignA), eq(schema.auditLogs.action, "instituicao.criada"))).all();
    assert.equal(audits.length, 1);
    const pedidos = await db.select().from(schema.institutionRequests)
      .where(eq(schema.institutionRequests.campaignId, IDS.campaignA)).all();
    assert.equal(pedidos.length, 1);
    assert.equal(pedidos[0].op, "instituicao.criar");
  });

  it("arquivar/desarquivar exige motivo, oculta de não-mestre, preserva replay e bloqueia edição", async () => {
    const criada = await criarInst({ ...baseInstituicao, nome: "Associação do Bairro", tipo: "associacao" });
    assert.equal(criada.status, 201);
    const id = (await json<{ instituicao: { id: string } }>(criada)).instituicao.id;

    assert.equal((await req("POST", `${BASE_A}/${id}/arquivar`, TOKEN.mestreA, {})).status, 400);
    const arq = await req("POST", `${BASE_A}/${id}/arquivar`, TOKEN.mestreA, {
      motivo: "Fechada para reforma", requestId: "req-arq-1",
    });
    assert.equal(arq.status, 200, await arq.text());
    const arqBody = await json<{ instituicao: Record<string, unknown>; replay: boolean }>(arq);
    assert.equal(arqBody.instituicao.arquivado, true);
    assert.equal(arqBody.instituicao.versao, 2);
    assert.equal(arqBody.replay, false);

    const replay = await req("POST", `${BASE_A}/${id}/arquivar`, TOKEN.mestreA, {
      motivo: "Fechada para reforma", requestId: "req-arq-1",
    });
    assert.equal(replay.status, 200);
    const replayBody = await json<{ instituicao: Record<string, unknown>; replay: boolean }>(replay);
    assert.equal(replayBody.replay, true);
    assert.equal(replayBody.instituicao.versao, 2);

    // Default omite arquivadas para todos; `arquivados=1` só para mestre.
    const listaPadrao = await json<{ total: number }>(await req("GET", BASE_A, TOKEN.mestreA));
    assert.equal(listaPadrao.total, 0);
    const listaArqMestre = await json<{ total: number }>(await req("GET", `${BASE_A}?arquivados=1`, TOKEN.mestreA));
    assert.equal(listaArqMestre.total, 1);
    assert.equal((await req("GET", `${BASE_A}?arquivados=1`, TOKEN.jogadorA)).status, 403);
    assert.equal((await req("GET", `${BASE_A}/${id}`, TOKEN.jogadorA)).status, 404);
    assert.equal((await req("GET", `${BASE_A}/${id}?arquivados=1`, TOKEN.jogadorA)).status, 403);
    assert.equal((await req("GET", `${BASE_A}/${id}?arquivados=1`, TOKEN.mestreA)).status, 200);

    const patchArq = await req("PATCH", `${BASE_A}/${id}`, TOKEN.mestreA, { motivo: "tentativa", nome: "Outro" });
    assert.equal(patchArq.status, 409);
    assert.equal((await json(patchArq)).erro, "instituicao_arquivada");

    const { and, eq, desc } = await import("drizzle-orm");
    const audit = await db.select().from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.campaignId, IDS.campaignA), eq(schema.auditLogs.action, "instituicao.arquivada")))
      .orderBy(desc(schema.auditLogs.createdAt)).get();
    assert.ok(audit);
    const det = audit.detail as Record<string, unknown>;
    assert.equal(det.motivo, "Fechada para reforma");
    assert.equal(det.versaoAnterior, 1);
    assert.equal(det.versaoNova, 2);
    assert.equal((det.registroAnterior as Record<string, unknown>).arquivado, false);
    assert.equal((det.registroNovo as Record<string, unknown>).arquivado, true);

    const desarq = await req("POST", `${BASE_A}/${id}/desarquivar`, TOKEN.mestreA, { motivo: "Reaberta" });
    assert.equal(desarq.status, 200);
    const desarqBody = await json<{ instituicao: Record<string, unknown> }>(desarq);
    assert.equal(desarqBody.instituicao.arquivado, false);
    assert.equal(desarqBody.instituicao.versao, 3);
    assert.equal((await json<{ total: number }>(await req("GET", BASE_A, TOKEN.jogadorA))).total, 1);
  });

  it("instalações: CRUD mestre, projeção pública, auditoria, arquivamento e idempotência", async () => {
    const criada = await criarInst({ ...baseInstituicao, nome: "Centro Cultural", tipo: "centro_cultural" });
    assert.equal(criada.status, 201);
    const id = (await json<{ instituicao: { id: string } }>(criada)).instituicao.id;

    const pedidoInst = {
      nome: "Auditório Principal",
      tipo: "auditorio",
      worldPlaceId: IDS.placeA,
      capacidade: 250,
      acessibilidade: { rampa: true, libras: true },
      horarios: [{ diaSemana: "sabado", abre: "18:00", fecha: "22:00" }],
      estadoOperacional: "ativa",
      notasMestre: "Nota interna da instalação",
      motivo: "Cadastro inicial",
      requestId: "req-inst-1",
    };
    const rInst = await req("POST", `${BASE_A}/${id}/instalacoes`, TOKEN.mestreA, pedidoInst);
    assert.equal(rInst.status, 201, await rInst.text());
    const bodyInst = await json<{ instalacao: Record<string, unknown>; replay: boolean }>(rInst);
    assert.equal(bodyInst.replay, false);
    const instId = bodyInst.instalacao.id as string;
    assert.equal(bodyInst.instalacao.capacidade, 250);
    assert.equal(bodyInst.instalacao.institutionId, id);

    const replayInst = await req("POST", `${BASE_A}/${id}/instalacoes`, TOKEN.mestreA, pedidoInst);
    assert.equal(replayInst.status, 200);
    const replayBody = await json<{ instalacao: Record<string, unknown>; replay: boolean }>(replayInst);
    assert.equal(replayBody.replay, true);
    assert.equal(replayBody.instalacao.id, instId);

    const detalheMestre = await json<{
      instituicao: Record<string, unknown>;
      instalacoes: Record<string, unknown>[];
    }>(await req("GET", `${BASE_A}/${id}`, TOKEN.mestreA));
    assert.equal(detalheMestre.instalacoes.length, 1);
    assert.equal(detalheMestre.instalacoes[0].notasMestre, "Nota interna da instalação");

    const detalheJogador = await json<{
      instituicao: Record<string, unknown>;
      instalacoes: Record<string, unknown>[];
    }>(await req("GET", `${BASE_A}/${id}`, TOKEN.jogadorA));
    assert.equal(detalheJogador.instalacoes.length, 1);
    const pub = detalheJogador.instalacoes[0];
    assert.equal("notasMestre" in pub, false);
    assert.equal("campaignId" in pub, false);
    assert.equal("institutionId" in pub, false);
    assert.equal(pub.capacidade, 250);
    assert.equal(pub.worldPlaceId, IDS.placeA);

    const semMotivo = await req("PATCH", `${BASE_A}/${id}/instalacoes/${instId}`, TOKEN.mestreA, {
      capacidade: 300,
    });
    assert.equal(semMotivo.status, 400);

    const patch = await req("PATCH", `${BASE_A}/${id}/instalacoes/${instId}`, TOKEN.mestreA, {
      motivo: "Ampliação de capacidade",
      capacidade: 300,
      estadoOperacional: "em_manutencao",
      requestId: "req-inst-patch-1",
    });
    assert.equal(patch.status, 200, await patch.text());
    const patchBody = await json<{ instalacao: Record<string, unknown>; replay: boolean }>(patch);
    assert.equal(patchBody.instalacao.versao, 2);
    assert.equal(patchBody.instalacao.capacidade, 300);
    assert.equal(patchBody.replay, false);

    const patchReplay = await req("PATCH", `${BASE_A}/${id}/instalacoes/${instId}`, TOKEN.mestreA, {
      motivo: "Ampliação de capacidade",
      capacidade: 300,
      estadoOperacional: "em_manutencao",
      requestId: "req-inst-patch-1",
    });
    assert.equal(patchReplay.status, 200);
    assert.equal((await json<{ replay: boolean }>(patchReplay)).replay, true);

    const { and, eq } = await import("drizzle-orm");
    const auditsPatch = await db.select().from(schema.auditLogs)
      .where(and(eq(schema.auditLogs.campaignId, IDS.campaignA), eq(schema.auditLogs.action, "instalacao.alterada"))).all();
    assert.equal(auditsPatch.length, 1);
    const det = auditsPatch[0].detail as Record<string, unknown>;
    assert.equal(det.instalacaoId, instId);
    assert.equal(det.instituicaoId, id);
    assert.equal(det.motivo, "Ampliação de capacidade");
    assert.equal(det.versaoAnterior, 1);
    assert.equal(det.versaoNova, 2);
    assert.equal(det.mundoAgoraMs, 45_000);
    assert.equal((det.registroAnterior as Record<string, unknown>).capacidade, 250);

    // Arquivar instalação: some do detalhe público, aparece com arquivados=1 só para mestre.
    assert.equal((await req("POST", `${BASE_A}/${id}/instalacoes/${instId}/arquivar`, TOKEN.mestreA, {})).status, 400);
    const arq = await req("POST", `${BASE_A}/${id}/instalacoes/${instId}/arquivar`, TOKEN.mestreA, {
      motivo: "Interdição temporária",
    });
    assert.equal(arq.status, 200);
    assert.equal((await json<{ instalacao: Record<string, unknown> }>(arq)).instalacao.arquivado, true);

    const detalheJogadorArq = await json<{ instalacoes: Record<string, unknown>[] }>(
      await req("GET", `${BASE_A}/${id}`, TOKEN.jogadorA),
    );
    assert.equal(detalheJogadorArq.instalacoes.length, 0);
    const detalheMestreArq = await json<{ instalacoes: Record<string, unknown>[] }>(
      await req("GET", `${BASE_A}/${id}?arquivados=1`, TOKEN.mestreA),
    );
    assert.equal(detalheMestreArq.instalacoes.length, 1);
    assert.equal((await req("GET", `${BASE_A}/${id}/instalacoes?arquivados=1`, TOKEN.jogadorA)).status, 403);
    const listaMestreInst = await json<{ total: number; instalacoes: Record<string, unknown>[] }>(
      await req("GET", `${BASE_A}/${id}/instalacoes?arquivados=1&limite=10`, TOKEN.mestreA),
    );
    assert.equal(listaMestreInst.total, 1);
    assert.equal(listaMestreInst.instalacoes.length, 1);

    const patchArq = await req("PATCH", `${BASE_A}/${id}/instalacoes/${instId}`, TOKEN.mestreA, {
      motivo: "tentativa", capacidade: 10,
    });
    assert.equal(patchArq.status, 409);
    assert.equal((await json(patchArq)).erro, "instalacao_arquivada");

    const desarq = await req("POST", `${BASE_A}/${id}/instalacoes/${instId}/desarquivar`, TOKEN.mestreA, {
      motivo: "Liberada",
    });
    assert.equal(desarq.status, 200);
    assert.equal((await json<{ instalacao: Record<string, unknown> }>(desarq)).instalacao.arquivado, false);

    // Instituição arquivada bloqueia criação/edição/arquivamento de instalações.
    await req("POST", `${BASE_A}/${id}/arquivar`, TOKEN.mestreA, { motivo: "Fechada" });
    const novaInst = await req("POST", `${BASE_A}/${id}/instalacoes`, TOKEN.mestreA, {
      nome: "Sala Nova", tipo: "sala", estadoOperacional: "ativa",
    });
    assert.equal(novaInst.status, 409);
    assert.equal((await json(novaInst)).erro, "instituicao_arquivada");
    const patchPaiArq = await req("PATCH", `${BASE_A}/${id}/instalacoes/${instId}`, TOKEN.mestreA, {
      motivo: "tentativa", capacidade: 20,
    });
    assert.equal(patchPaiArq.status, 409);
    assert.equal((await json(patchPaiArq)).erro, "instituicao_arquivada");
  });

  it("instalação rejeita lugar inexistente/arquivado/de outra campanha e caminho cruzado entre campanhas", async () => {
    const criada = await criarInst(baseInstituicao);
    assert.equal(criada.status, 201);
    const id = (await json<{ instituicao: { id: string } }>(criada)).instituicao.id;

    const casos: [Record<string, unknown>, number, string][] = [
      [{ worldPlaceId: IDS.placeB }, 404, "lugar_inexistente"],
      [{ worldPlaceId: IDS.placeArquivadoA }, 422, "lugar_arquivado"],
    ];
    for (const [extra, status, erro] of casos) {
      const r = await req("POST", `${BASE_A}/${id}/instalacoes`, TOKEN.mestreA, {
        nome: "Sala", tipo: "sala", estadoOperacional: "ativa", ...extra,
      });
      assert.equal(r.status, status, `${erro}: ${await r.text()}`);
      assert.equal((await json(r)).erro, erro);
    }

    const ok = await req("POST", `${BASE_A}/${id}/instalacoes`, TOKEN.mestreA, {
      nome: "Quadra", tipo: "quadra", estadoOperacional: "ativa",
    });
    assert.equal(ok.status, 201);
    const instId = (await json<{ instalacao: { id: string } }>(ok)).instalacao.id;

    assert.equal((await req("GET", `${BASE_B}/${id}`, TOKEN.mestreB)).status, 404);
    assert.equal((await req("GET", `${BASE_B}/${id}/instalacoes`, TOKEN.mestreB)).status, 404);
    assert.equal((await req("PATCH", `${BASE_B}/${id}/instalacoes/${instId}`, TOKEN.mestreB, {
      motivo: "x", nome: "Outra",
    })).status, 404);
    assert.equal((await req("POST", `${BASE_B}/${id}/instalacoes`, TOKEN.mestreB, {
      nome: "Outra", tipo: "sala", estadoOperacional: "ativa",
    })).status, 404);
  });

  it("listagem filtra por tipo, estado, território, lugar e busca, com paginação validada", async () => {
    for (const body of [
      { nome: "Escola Alfa", tipo: "escola", estadoOperacional: "ativa", territoryId: IDS.territoryA, worldPlaceId: IDS.placeA },
      { nome: "Escola Beta", tipo: "escola", estadoOperacional: "inativa", territoryId: IDS.territoryA },
      { nome: "Museu Gama", tipo: "museu", estadoOperacional: "ativa" },
    ]) {
      assert.equal((await criarInst({ ...baseInstituicao, ...body })).status, 201);
    }
    const porTipo = await json<{ total: number; instituicoes: Record<string, unknown>[] }>(
      await req("GET", `${BASE_A}?tipo=escola`, TOKEN.mestreA),
    );
    assert.equal(porTipo.total, 2);
    const porEstado = await json<{ total: number }>(
      await req("GET", `${BASE_A}?estadoOperacional=ativa`, TOKEN.mestreA),
    );
    assert.equal(porEstado.total, 2);
    const porTerritorio = await json<{ total: number }>(
      await req("GET", `${BASE_A}?territoryId=${IDS.territoryA}`, TOKEN.mestreA),
    );
    assert.equal(porTerritorio.total, 2);
    const porLugar = await json<{ total: number }>(
      await req("GET", `${BASE_A}?worldPlaceId=${IDS.placeA}`, TOKEN.mestreA),
    );
    assert.equal(porLugar.total, 1);
    const busca = await json<{ total: number; instituicoes: Record<string, unknown>[] }>(
      await req("GET", `${BASE_A}?q=beta`, TOKEN.mestreA),
    );
    assert.equal(busca.total, 1);
    assert.equal(busca.instituicoes[0].nome, "Escola Beta");
    const paginada = await json<{ total: number; instituicoes: Record<string, unknown>[]; limite: number; offset: number }>(
      await req("GET", `${BASE_A}?limite=1&offset=1`, TOKEN.mestreA),
    );
    assert.equal(paginada.total, 3);
    assert.equal(paginada.instituicoes.length, 1);
    assert.equal(paginada.limite, 1);
    assert.equal(paginada.offset, 1);
    assert.equal((await req("GET", `${BASE_A}?limite=0`, TOKEN.mestreA)).status, 400);
    assert.equal((await req("GET", `${BASE_A}?limite=101`, TOKEN.mestreA)).status, 400);
    assert.equal((await req("GET", `${BASE_A}?offset=-1`, TOKEN.mestreA)).status, 400);
    assert.equal((await req("GET", `${BASE_A}?tipo=invalido`, TOKEN.mestreA)).status, 400);
  });

  it("restore preserva instituições, instalações, idempotência, árvore territorial e edições manuais", async () => {
    const { eq, and } = await import("drizzle-orm");
    const criada = await criarInst({
      ...baseInstituicao,
      nome: "Escola Restaurada",
      tipo: "escola",
      territoryId: IDS.territoryA,
      worldPlaceId: IDS.placeA,
      mantenedoraOrganId: IDS.organA,
      responsavelCharacterId: IDS.charA,
      capacidadeTotal: 500,
      requestId: "req-restore-inst",
    });
    assert.equal(criada.status, 201, await criada.text());
    const instId = (await json<{ instituicao: { id: string } }>(criada)).instituicao.id;
    const criadaInst = await req("POST", `${BASE_A}/${instId}/instalacoes`, TOKEN.mestreA, {
      nome: "Laboratório", tipo: "laboratorio", worldPlaceId: IDS.placeA,
      capacidade: 40, estadoOperacional: "ativa", requestId: "req-restore-sala",
    });
    assert.equal(criadaInst.status, 201);
    const salaId = (await json<{ instalacao: { id: string } }>(criadaInst)).instalacao.id;

    // Edições manuais do Mestre em lugar/território existentes devem sobreviver.
    await db.update(schema.worldPlaces).set({ posX: 0.42, posY: 0.37, nome: "Praça Editada" })
      .where(eq(schema.worldPlaces.id, IDS.placeA));
    await db.update(schema.territories).set({ nome: "Centro Editado" })
      .where(eq(schema.territories.id, IDS.territoryA));

    const est = await estado.exportarCampanha(IDS.campaignA);
    assert.equal("institutions" in est, false, "instituições são domínio civil preservado fora do EstadoCampanha");

    // Restore completo da campanha: estado atual é recapturado e preservado.
    await restaurar.restaurarEstado(IDS.campaignA, est, { origem: "interna" });

    const rows = await db.select().from(schema.institutions)
      .where(eq(schema.institutions.id, instId)).all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].nome, "Escola Restaurada");
    assert.equal(rows[0].territoryId, IDS.territoryA);
    assert.equal(rows[0].worldPlaceId, IDS.placeA);
    assert.equal(rows[0].mantenedoraOrganId, IDS.organA);
    assert.equal(rows[0].responsavelCharacterId, IDS.charA);
    assert.equal(rows[0].capacidadeTotal, 500);

    const salas = await db.select().from(schema.institutionInstallations)
      .where(eq(schema.institutionInstallations.id, salaId)).all();
    assert.equal(salas.length, 1);
    assert.equal(salas[0].institutionId, instId);
    assert.equal(salas[0].worldPlaceId, IDS.placeA);

    const pedidos = await db.select().from(schema.institutionRequests)
      .where(eq(schema.institutionRequests.campaignId, IDS.campaignA)).all();
    assert.equal(pedidos.length, 2);

    const lugar = await db.select().from(schema.worldPlaces).where(eq(schema.worldPlaces.id, IDS.placeA)).get();
    assert.equal(lugar?.posX, 0.42);
    assert.equal(lugar?.posY, 0.37);
    assert.equal(lugar?.nome, "Praça Editada");
    const terr = await db.select().from(schema.territories).where(eq(schema.territories.id, IDS.territoryA)).get();
    assert.equal(terr?.nome, "Centro Editado");

    // Replay idempotente continua funcionando após o restore.
    const replay = await criarInst({
      ...baseInstituicao,
      nome: "Escola Restaurada",
      tipo: "escola",
      territoryId: IDS.territoryA,
      worldPlaceId: IDS.placeA,
      mantenedoraOrganId: IDS.organA,
      responsavelCharacterId: IDS.charA,
      capacidadeTotal: 500,
      requestId: "req-restore-inst",
    });
    assert.equal(replay.status, 200);
    const replayBody = await json<{ replay: boolean; instituicao: { id: string } }>(replay);
    assert.equal(replayBody.replay, true);
    assert.equal(replayBody.instituicao.id, instId);

    // Instituição órfã de campanha (ref fraca para território de B) aborta o
    // restore fail-closed antes de qualquer limpeza.
    const agora = new Date();
    await db.insert(schema.institutions).values({
      id: "inst-com2-corrompida", campaignId: IDS.campaignA, nome: "Corrompida",
      tipo: "outro", territoryId: IDS.territoryB, estadoOperacional: "ativa",
      arquivado: false, versao: 1, createdAt: agora, updatedAt: agora,
    });
    await assert.rejects(
      () => restaurar.restaurarEstado(IDS.campaignA, est, { origem: "interna" }),
      /domínio civil inconsistente/,
    );
    const ainda = await db.select().from(schema.institutions)
      .where(and(eq(schema.institutions.campaignId, IDS.campaignA), eq(schema.institutions.id, "inst-com2-corrompida"))).all();
    assert.equal(ainda.length, 1, "falha de integridade não pode apagar dados");
  });
});
