// Testes HTTP do Editor Cartográfico (#546).
// Banco temporário exclusivo com migrações oficiais. Nunca toca no banco real da campanha.
// Executar: npm run build && npx tsx --test servidor/testes/editor-cartografico-http.test.ts
import assert from "node:assert/strict";
import { describe, it, before, beforeEach, afterEach, after } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { AddressInfo } from "node:net";

const __dirname = dirname(fileURLToPath(import.meta.url));
const RAIZ_REPO = resolve(__dirname, "..", "..");

// ---------- Banco temporário exclusivo (env definidos antes de qualquer importação que use getDb) ----------
const TMP = mkdtempSync(join(tmpdir(), "editor-cartografico-http-"));
const BANCO = join(TMP, "banco", "mestre-rpg.db");
const ARQUIVOS = join(TMP, "arquivos", "campanhas");
const BACKUPS = join(TMP, "backups");
const STATE = join(TMP, "state");

process.env.MESTRE_BANCO = BANCO;
process.env.MESTRE_ARQUIVOS = ARQUIVOS;
process.env.MESTRE_BACKUPS = BACKUPS;
process.env.MESTRE_STATE_DIR = STATE;
process.env.MESTRE_AUTOSAVE_DEBOUNCE_MS = "20";

const userId = "usr-editor-http";
const playerId = "usr-editor-http-jogador";
const campaignId = "cmp-editor-http";
const token = "token-editor-http-secreto";
const playerToken = "token-editor-http-jogador-secreto";

let getDb: () => import("../src/db/index.js").Db;
let schema: typeof import("../src/db/schema.js");
let db: import("../src/db/index.js").Db;
let navRouter: typeof import("../src/routes/nav.js").navRouter;
let arquivosRouter: typeof import("../src/routes/arquivos.js").arquivosRouter;

async function bootstrap() {
  const auth = spawnSync("node", [join(RAIZ_REPO, "scripts", "autorizar-bootstrap.mjs"), "--confirmar-provisionamento"], {
    env: { ...process.env }, encoding: "utf8",
  });
  if (auth.status !== 0) throw new Error(`autorizar-bootstrap falhou: status=${auth.status}\nstdout=${auth.stdout}\nstderr=${auth.stderr}`);
  const mig = spawnSync("node", [join(RAIZ_REPO, "servidor", "dist", "db", "migrate.js")], {
    env: { ...process.env }, encoding: "utf8",
  });
  if (mig.status !== 0) throw new Error(`migrate falhou: status=${mig.status}\nstdout=${mig.stdout}\nstderr=${mig.stderr}`);
  // Somente após bootstrap+migrate importa módulos que inicializam getDb().
  const idx = await import("../src/db/index.js");
  getDb = idx.getDb;
  db = getDb();
  schema = await import("../src/db/schema.js");
  const nav = await import("../src/routes/nav.js");
  navRouter = nav.navRouter;
  const arquivos = await import("../src/routes/arquivos.js");
  arquivosRouter = arquivos.arquivosRouter;
}

async function setup() {
  await db.delete(schema.worldPlaces);
  await db.delete(schema.authSessions);
  await db.delete(schema.memberships);
  await db.delete(schema.campaigns);
  await db.delete(schema.users);

  const agora = new Date();
  await db.insert(schema.users).values({
    id: userId, username: "mestre-http", passwordHash: "x", email: "m@e.com",
    displayName: "Mestre HTTP", createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.users).values({
    id: playerId, username: "jogador-http", passwordHash: "x", email: "j@e.com",
    displayName: "Jogador HTTP", createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.campaigns).values({
    id: campaignId, name: "Campanha HTTP", ownerId: userId, createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.memberships).values({
    id: "mem-http", campaignId, userId, role: "mestre", status: "ativo",
    permissions: "{}", createdAt: agora, updatedAt: agora,
  });
  await db.insert(schema.memberships).values({
    id: "mem-http-jogador", campaignId, userId: playerId, role: "jogador", status: "ativo",
    permissions: "{}", createdAt: agora, updatedAt: agora,
  });
  const password = await import("../src/lib/password.js");
  await db.insert(schema.authSessions).values({
    id: "sess-http", userId, tokenHash: await password.hashToken(token),
    expiresAt: new Date(Date.now() + 1000 * 60 * 60), createdAt: agora,
  });
  await db.insert(schema.authSessions).values({
    id: "sess-http-jogador", userId: playerId, tokenHash: await password.hashToken(playerToken),
    expiresAt: new Date(Date.now() + 1000 * 60 * 60), createdAt: agora,
  });
}

describe("editor cartográfico - rotas lugares (HTTP real)", () => {
  let server: ReturnType<typeof createServer>;
  let baseUrl: string;

  before(async () => {
    try {
      await bootstrap();
      await setup();
    } catch (err: unknown) {
      const causa = err instanceof Error ? err.cause ?? err : String(err);
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`setup falhou: ${msg}\nCAUSA: ${causa instanceof Error ? causa.stack : causa}`);
    }
  });

  beforeEach(async () => {
    const express = await import("express");
    const app = express.default();
    app.use(express.json({ limit: "2mb" }));
    const { campanhaIORouter } = await import("../src/routes/campanha-io.js");
    const { campanhasRouter } = await import("../src/routes/campanhas.js");
    app.use("/api/campaigns", campanhaIORouter);
    app.use("/api/campaigns", campanhasRouter);
    app.use("/api/campaigns/:campaignId", navRouter);
    app.use("/api/campaigns/:campaignId/arquivos", arquivosRouter);
    server = createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    if (server?.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => err ? reject(err) : resolve());
      });
    }
  });

  async function req(method: string, path: string, body?: unknown, headers?: Record<string, string>, auth = true) {
    const url = new URL(path, baseUrl);
    const h: Record<string, string> = auth ? { authorization: `Bearer ${token}` } : {};
    const opts: RequestInit = { method, headers: { ...h, ...headers } };
    if (body !== undefined) {
      opts.headers = { ...opts.headers, "content-type": "application/json" } as Record<string, string>;
      opts.body = JSON.stringify(body);
    }
    return fetch(url.toString(), opts);
  }

  async function criarLugar(body: unknown) {
    return req("POST", `/api/campaigns/${campaignId}/lugares`, body);
  }

  it("retry do mesmo POST após restauração real preserva a rota e não duplica", async () => {
    const { and, eq, sql } = await import("drizzle-orm");
    const lugar = async (nome: string) => {
      const resposta = await criarLugar({ nome, tipo: "poi", acesso: "livre" });
      assert.equal(resposta.status, 201);
      return (await resposta.json() as { lugar: { id: string } }).lugar.id;
    };
    const base = `/api/campaigns/${campaignId}`;
    const pedido = {
      origemPlaceId: await lugar("Origem replay"), destinoPlaceId: await lugar("Destino replay"),
      tipo: "rua", requestId: "replay-restauracao",
    };
    const rotas = () => db.select().from(schema.worldRoutes).where(and(
      eq(schema.worldRoutes.campaignId, campaignId), eq(schema.worldRoutes.origemPlaceId, pedido.origemPlaceId),
    )).all();
    const origem = eq(schema.worldPlaces.id, pedido.origemPlaceId);
    const posicao = () => db.select({ posX: schema.worldPlaces.posX, posY: schema.worldPlaces.posY })
      .from(schema.worldPlaces).where(origem).get();
    const criar = () => req("POST", `${base}/caminhos`, pedido);
    const criada = await criar();
    assert.equal(criada.status, 201);
    const { caminho } = await criada.json() as { caminho: { id: string } };
    const original = rotas();
    assert.equal(original.length, 1);
    assert.equal(original[0].requestId, pedido.requestId);
    assert.ok(original[0].payloadHash);
    const exportado = await req("GET", `${base}/exportar`);
    assert.equal(exportado.status, 200);
    const pacote = await exportado.json();
    const restaurar = () => req("POST", "/api/campaigns/importar", {
      pacote, modo: "substituir", campaignId, confirmacao: "SUBSTITUIR",
    });
    const alterada = await req("PATCH", `${base}/caminhos/${caminho.id}`, { tipo: "trilha" });
    assert.equal(alterada.status, 200);
    const posterior = rotas();
    assert.equal(posterior[0].tipo, "trilha");
    db.update(schema.worldPlaces).set({ posX: 0.4, posY: 0.6 }).where(origem).run();
    db.run(sql`CREATE TEMP TRIGGER falha_rota BEFORE INSERT ON world_routes
      WHEN NEW.request_id = 'replay-restauracao' BEGIN SELECT RAISE(ABORT, 'falha_rota'); END`);
    const falha = await restaurar().finally(() => db.run(sql`DROP TRIGGER falha_rota`));
    assert.equal(falha.status, 500);
    assert.deepEqual(posicao(), { posX: 0.4, posY: 0.6 });
    assert.deepEqual(rotas(), posterior);
    const restaurada = await restaurar();
    assert.equal(restaurada.status, 200, await restaurada.text());
    assert.deepEqual(posicao(), { posX: null, posY: null });
    assert.deepEqual(rotas(), original);
    const repetida = await criar();
    assert.equal(repetida.status, 200);
    const replay = await repetida.json() as { replay: boolean; caminho: { id: string } };
    assert.equal(replay.replay, true);
    assert.equal(replay.caminho.id, caminho.id);
    assert.deepEqual(rotas(), original);
  });

  async function versaoMarcador(id: string): Promise<string> {
    const { eq } = await import("drizzle-orm");
    const row = await db.select({ updatedAt: schema.mapMarkers.updatedAt }).from(schema.mapMarkers)
      .where(eq(schema.mapMarkers.id, id)).get();
    assert.ok(row, `marcador ${id} precisa existir`);
    return row.updatedAt.toISOString();
  }

  async function patchMarcador(id: string, dados: Record<string, unknown>, expectedUpdatedAt?: string) {
    const versao = expectedUpdatedAt ?? await versaoMarcador(id);
    return req("PATCH", `/api/campaigns/${campaignId}/mapa/marcadores/${id}`, {
      ...dados, expectedUpdatedAt: versao,
    });
  }

  it("POST /lugares cria lugar com placeTypeId válido", async () => {
    const r = await criarLugar({
      nome: "Taverna do Porto",
      tipo: "comercio",
      acesso: "livre",
      placeTypeId: 20,
      posX: 0.2,
      posY: 0.3,
    });
    assert.strictEqual(r.status, 201);
    const json = await r.json() as { lugar: { id: string; nome: string; placeTypeId: number | null } };
    assert.strictEqual(json.lugar.nome, "Taverna do Porto");
    assert.strictEqual(json.lugar.placeTypeId, 20);
  });

  it("importação nova valida os lugares e remove referências a territórios não exportados", async () => {
    const { exportarPacote } = await import("../src/lib/estado.js");
    const criado = await criarLugar({ nome: "Lugar para importar", tipo: "comercio", posX: 0.2, posY: 0.3 });
    assert.equal(criado.status, 201);
    const pacote = await exportarPacote(campaignId);
    const novoId = "cmp-editor-importado";
    // O pacote leva apenas o lugar abaixo, sem as rotas da campanha de origem.
    const base = { ...pacote, campanhaId: novoId, estado: { ...pacote.estado, memberships: [], worldRoutes: [] } };
    const exportado = pacote.estado.worldPlaces?.find((p) => p.nome === "Lugar para importar");
    assert.ok(exportado);
    const lugar = { ...exportado, campaignId: novoId, id: "lugar-importado", territoryId: "territorio-nao-exportado" };
    const importar = (worldPlaces: unknown, mapMarkers?: unknown) => req("POST", "/api/campaigns/importar", {
      modo: "nova", pacote: { ...base, estado: { ...base.estado, worldPlaces, mapMarkers } },
    });

    assert.equal((await importar([{ ...lugar, campaignId }])).status, 400);
    assert.equal((await importar([{ ...lugar, posX: "0.2" }])).status, 400);
    assert.equal((await importar([lugar, lugar])).status, 400);
    const marcadorBase = {
      campaignId: novoId, tipo: "pista" as const, titulo: "Pista importada",
      descricao: "", placeId: lugar.id, deathOccurrenceId: null, posX: 0.2, posY: 0.3,
      visibilidade: "mestre" as const, descobertoPor: [] as string[], arquivado: false,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    const marcador = { ...marcadorBase, id: "marcador-importado" };
    assert.equal((await importar([lugar], [{ ...marcador, campaignId }])).status, 400);
    const marcadoresLote = Array.from({ length: 2_500 }, (_, i) => ({
      ...marcadorBase, id: `marcador-importado-${String(i).padStart(4, "0")}`,
      titulo: `Pista importada ${i}`,
    }));
    const importado = await importar([lugar], marcadoresLote);
    assert.equal(importado.status, 201, await importado.text());
    const res = await req("GET", `/api/campaigns/${novoId}/lugares/${lugar.id}`);
    assert.equal(res.status, 200);
    const { lugar: salvo } = await res.json() as { lugar: typeof lugar };
    assert.equal(salvo.posX, 0.2);
    assert.equal(salvo.posY, 0.3);
    assert.equal(salvo.territoryId, null);
    const { eq } = await import("drizzle-orm");
    const marcadoresSalvos = await db.select().from(schema.mapMarkers)
      .where(eq(schema.mapMarkers.campaignId, novoId)).all();
    assert.equal(marcadoresSalvos.length, 2_500);
    assert.ok(marcadoresSalvos.some((m) => m.id === "marcador-importado-0000" && m.titulo === "Pista importada 0"));
  });

  it("restauração valida profundidade usando lugares do pacote e ancestrais preservados", async () => {
    const { eq } = await import("drizzle-orm");
    const { exportarPacote } = await import("../src/lib/estado.js");
    const agora = new Date();
    // A suíte compartilha a campanha entre subtestes; preserve também os
    // lugares criados pelos cenários anteriores desta mesma fixture.
    const idsExistentesAntes = await db.select({ id: schema.worldPlaces.id })
      .from(schema.worldPlaces).where(eq(schema.worldPlaces.campaignId, campaignId));
    const idsPreservados: string[] = [];
    let parentId: string | null = null;

    // A cadeia existente chega ao limite permitido de oito ancestrais.
    for (let nivel = 0; nivel <= 8; nivel++) {
      const id = `place-hierarquia-preservada-${nivel}`;
      await db.insert(schema.worldPlaces).values({
        id, campaignId, nome: `Lugar preservado ${nivel}`, tipo: "poi",
        acesso: "livre", parentId, posX: null, posY: null, data: {},
        arquivado: false, createdAt: agora, updatedAt: agora,
      });
      idsPreservados.push(id);
      parentId = id;
    }

    const exportado = await exportarPacote(campaignId);
    const novoId = "place-hierarquia-importado-profundo";
    const novoLugar = {
      id: novoId, campaignId, nome: "Novo filho profundo", tipo: "poi",
      placeTypeId: null, organId: null, shopId: null, territoryId: null,
      acesso: "livre", acessoRegra: null, parentId,
      posX: null, posY: null, mapaFileId: null, data: {},
      arquivado: false, createdAt: agora.toISOString(), updatedAt: agora.toISOString(),
    };
    // exportarPacote() é o núcleo interno e não acrescenta campanhaId ao
    // envelope HTTP; a rota de exportação normalmente faz essa composição.
    // Reproduzimos o envelope de produção sem alterar a validação real.
    const pacoteRestore = {
      ...exportado,
      campanhaId: campaignId,
      estado: { ...exportado.estado, worldPlaces: [novoLugar as never], worldRoutes: [] },
    };

    const restaurado = await req("POST", "/api/campaigns/importar", {
      pacote: pacoteRestore, modo: "substituir", campaignId, confirmacao: "SUBSTITUIR",
    });
    assert.equal(restaurado.status, 500, await restaurado.text());

    // O restore é transacional: nem o filho inválido nem a cadeia antiga
    // podem ser parcialmente gravados/removidos após a validação falhar.
    const preservadosDepois = await db.select({ id: schema.worldPlaces.id, parentId: schema.worldPlaces.parentId })
      .from(schema.worldPlaces).where(eq(schema.worldPlaces.campaignId, campaignId));
    const idsEsperados = [...idsExistentesAntes.map((p) => p.id), ...idsPreservados].sort();
    assert.equal(preservadosDepois.length, idsEsperados.length);
    assert.deepEqual(
      preservadosDepois.map((p) => p.id).sort(),
      idsEsperados,
    );
    assert.equal(preservadosDepois.find((p) => p.id === idsPreservados[8])?.parentId, idsPreservados[7]);
    assert.equal(preservadosDepois.some((p) => p.id === novoId), false);
  });

  it("POST /lugares rejeita placeTypeId inexistente", async () => {
    const r = await criarLugar({
      nome: "X", tipo: "comercio", acesso: "livre", placeTypeId: 99999,
    });
    assert.strictEqual(r.status, 400);
    const json = await r.json() as { erro: string };
    assert.ok(json.erro.includes("placeTypeId"), json.erro);
  });

  it("GET /lugares lista lugares da campanha", async () => {
    await criarLugar({ nome: "A", tipo: "comercio", acesso: "livre", placeTypeId: null });
    await criarLugar({ nome: "B", tipo: "praça", acesso: "livre", placeTypeId: null });
    const r = await req("GET", `/api/campaigns/${campaignId}/lugares`);
    assert.strictEqual(r.status, 200);
    const json = await r.json() as { lugares: Array<{ id: string }> };
    assert.ok(Array.isArray(json.lugares));
    assert.ok(json.lugares.length >= 2);
  });

  it("PATCH /lugares/:id atualiza e permite remover explicitamente o mapa", async () => {
    await db.insert(schema.files).values({
      id: "arquivo-mapa-http", campaignId, fileName: "mapa.png", uploadedBy: userId, createdAt: new Date(),
    });
    const criacao = await criarLugar({
      nome: "Antigo", tipo: "comercio", acesso: "livre", placeTypeId: null,
      mapaFileId: "arquivo-mapa-http",
    });
    const json = await criacao.json() as { lugar: { id: string } };
    const r = await req("PATCH", `/api/campaigns/${campaignId}/lugares/${json.lugar.id}`, { nome: "Novo" });
    assert.strictEqual(r.status, 200);
    const atualizado = await r.json() as { lugar: { nome: string } };
    assert.strictEqual(atualizado.lugar.nome, "Novo");

    const limparMapa = await req("PATCH", `/api/campaigns/${campaignId}/lugares/${json.lugar.id}`, {
      posX: 0.4, posY: 0.6, mapaFileId: null,
    });
    assert.strictEqual(limparMapa.status, 200);
    const persistido = await db.select().from(schema.worldPlaces).where(
      (await import("drizzle-orm")).eq(schema.worldPlaces.id, json.lugar.id),
    ).get();
    assert.ok(persistido);
    assert.strictEqual(persistido.mapaFileId, null);
    assert.strictEqual(persistido.posX, 0.4);
    assert.strictEqual(persistido.posY, 0.6);
  });

  it("POST /lugares/:id/arquivar arquiva", async () => {
    const criacao = await criarLugar({ nome: "Arquivar", tipo: "comercio", acesso: "livre", placeTypeId: null });
    const json = await criacao.json() as { lugar: { id: string } };
    const r = await req("POST", `/api/campaigns/${campaignId}/lugares/${json.lugar.id}/arquivar`, {});
    assert.strictEqual(r.status, 200);
    const arquivado = await r.json() as { lugar: { arquivado: boolean } };
    assert.strictEqual(arquivado.lugar.arquivado, true);
  });

  it("DELETE de mapa referenciado por caminho retorna 409 e preserva o arquivo", async () => {
    const fileId = "arquivo-mapa-referenciado";
    await db.insert(schema.files).values({
      id: fileId, campaignId, fileName: "mapa-referenciado.png", uploadedBy: userId, createdAt: new Date(),
    });
    const origem = await criarLugar({ nome: "Origem mapa", tipo: "poi", acesso: "livre" });
    const destino = await criarLugar({ nome: "Destino mapa", tipo: "poi", acesso: "livre" });
    const origemId = (await origem.json() as { lugar: { id: string } }).lugar.id;
    const destinoId = (await destino.json() as { lugar: { id: string } }).lugar.id;
    const agora = new Date();
    await db.insert(schema.worldRoutes).values({
      id: "rota-mapa-referenciado", campaignId,
      origemPlaceId: origemId, destinoPlaceId: destinoId,
      tipo: "rua", sentido: "bidirecional", acesso: "livre",
      visibilidade: "publica", mapaFileId: fileId, geometria: [],
      arquivado: true, createdAt: agora, updatedAt: agora,
    });
    const removido = await req("DELETE", `/api/campaigns/${campaignId}/arquivos/${fileId}`);
    assert.equal(removido.status, 409);
    const arquivoPersistido = await db.select().from(schema.files)
      .where((await import("drizzle-orm")).eq(schema.files.id, fileId)).get();
    assert.ok(arquivoPersistido);
    assert.equal((await db.select().from(schema.worldRoutes)
      .where((await import("drizzle-orm")).eq(schema.worldRoutes.id, "rota-mapa-referenciado")).get())?.mapaFileId, fileId);
  });

  it("DELETE /lugares/:id retorna 409 (exclusão física bloqueada)", async () => {
    const criacao = await criarLugar({ nome: "Deletar", tipo: "comercio", acesso: "livre", placeTypeId: null });
    const json = await criacao.json() as { lugar: { id: string } };
    const r = await req("DELETE", `/api/campaigns/${campaignId}/lugares/${json.lugar.id}`);
    assert.strictEqual(r.status, 409);
  });

  it("jogador autenticado não pode criar lugar (403)", async () => {
    const r = await req("POST", `/api/campaigns/${campaignId}/lugares`, {
      nome: "Lugar indevido", tipo: "comercio", acesso: "livre", placeTypeId: null,
    }, { authorization: `Bearer ${playerToken}` });
    assert.strictEqual(r.status, 403);
  });

  it("administra marcadores sem compartilhar pistas entre personagens ou campanhas", async () => {
    const agora = new Date();
    const outroCid = "cmp-editor-campanha-isolada";
    await db.insert(schema.campaigns).values({
      id: outroCid, name: "Campanha isolada", ownerId: userId, createdAt: agora, updatedAt: agora,
    });
    await db.insert(schema.memberships).values({
      id: "outro-mem", campaignId: outroCid, userId, role: "mestre", status: "ativo",
      createdAt: agora, updatedAt: agora,
    });
    await db.insert(schema.characters).values([
      { id: "observador-a", campaignId, membershipId: "mem-http-jogador", name: "A", status: "aprovada", createdAt: agora, updatedAt: agora },
      { id: "observador-b", campaignId, membershipId: "mem-http-jogador", name: "B", status: "aprovada", createdAt: agora, updatedAt: agora },
      { id: "observador-excluido", campaignId, membershipId: "mem-http-jogador", name: "Excluído", status: "aprovada", createdAt: agora, updatedAt: agora },
      { id: "observador-fora", campaignId: outroCid, membershipId: "outro-mem", name: "Fora", status: "aprovada", createdAt: agora, updatedAt: agora },
    ]);
    const admin = `/api/campaigns/${campaignId}/mapa/marcadores`;
    const jogador = { authorization: `Bearer ${playerToken}` };
    const publica = { tipo: "ocorrencia", titulo: "Ocorrência pública", visibilidade: "publica" };
    assert.equal((await req("GET", admin, undefined, jogador)).status, 403);
    assert.equal((await req("POST", admin, publica, jogador)).status, 403);
    assert.equal((await req("POST", admin, { ...publica, posX: 0.5 })).status, 400);
    assert.equal((await req("POST", admin, { ...publica, descobertoPor: ["observador-fora"] })).status, 400);

    const rPublica = await req("POST", admin, publica);
    assert.equal(rPublica.status, 201);
    const idPublico = (await rPublica.json()).id;
    const rPista = await req("POST", admin, {
      tipo: "pista", titulo: "Pista privada", descricao: "Conteúdo sigiloso",
      posX: 0.2, posY: 0.3, visibilidade: "descoberta", descobertoPor: ["observador-a"],
    });
    assert.equal(rPista.status, 201);
    const idPista = (await rPista.json()).id;
    const versaoPistaOriginal = await versaoMarcador(idPista);
    const tituloAtualizado = await patchMarcador(idPista, { titulo: "Pista privada revisada" }, versaoPistaOriginal);
    assert.equal(tituloAtualizado.status, 200);
    const patchObsoleto = await patchMarcador(idPista, { visibilidade: "publica" }, versaoPistaOriginal);
    assert.equal(patchObsoleto.status, 409, "formulário antigo não pode sobrescrever a versão atual");
    const { eq } = await import("drizzle-orm");
    const pistaSemExposicao = await db.select().from(schema.mapMarkers)
      .where(eq(schema.mapMarkers.id, idPista)).get();
    assert.equal(pistaSemExposicao?.visibilidade, "descoberta");
    const publicarPista = { visibilidade: "publica", expectedUpdatedAt: await versaoMarcador(idPista) };
    assert.equal((await req("PATCH", `/api/campaigns/${outroCid}/mapa/marcadores/${idPista}`, publicarPista)).status, 404);
    assert.equal((await req("PATCH", `${admin}/${idPista}`, publicarPista, jogador)).status, 403);

    // Descoberta é um vínculo histórico: excluir o personagem não deve
    // impedir adicionar outro descobridor, nem permitir novas referências inválidas.
    const rHistorico = await req("POST", admin, {
      tipo: "pista", titulo: "Pista histórica", visibilidade: "mestre",
      descobertoPor: ["observador-excluido"],
    });
    assert.equal(rHistorico.status, 201);
    const idHistorico = (await rHistorico.json()).id;
    await db.delete(schema.characters).where(eq(schema.characters.id, "observador-excluido"));
    const acrescentarDescobridor = await patchMarcador(idHistorico, {
      descobertoPor: ["observador-excluido", "observador-b"],
    });
    assert.equal(acrescentarDescobridor.status, 200, await acrescentarDescobridor.text());
    const historicoSalvo = await db.select().from(schema.mapMarkers)
      .where(eq(schema.mapMarkers.id, idHistorico)).get();
    assert.ok(historicoSalvo);
    assert.deepEqual([...historicoSalvo.descobertoPor].sort(), ["observador-b", "observador-excluido"]);
    const concessaoInvalida = await patchMarcador(idHistorico, {
      descobertoPor: ["observador-excluido", "observador-b", "personagem-inexistente"],
    });
    assert.equal(concessaoInvalida.status, 400);
    const aposConcessaoInvalida = await db.select().from(schema.mapMarkers)
      .where(eq(schema.mapMarkers.id, idHistorico)).get();
    assert.deepEqual([...aposConcessaoInvalida!.descobertoPor].sort(), ["observador-b", "observador-excluido"]);

    const mapa = (personagem: string, query = "") =>
      req("GET", `/api/campaigns/${campaignId}/mapa?personagem=${personagem}${query}`, undefined, jogador);
    const respostaA = await mapa("observador-a");
    assert.equal(respostaA.status, 200);
    const visaoA = (await respostaA.json()).marcadores;
    assert.deepEqual(new Set(visaoA.map((m: { id: string }) => m.id)), new Set([idPublico, idPista]));
    const pista = visaoA.find((m: { id: string }) => m.id === idPista);
    assert.equal(pista.descricao, "Conteúdo sigiloso");
    assert.equal("descobertoPor" in pista, false);
    assert.equal("deathOccurrenceId" in pista, false);
    const respostaB = await mapa("observador-b");
    assert.equal(respostaB.status, 200);
    const textoB = await respostaB.text();
    assert.deepEqual(JSON.parse(textoB).marcadores.map((m: { id: string }) => m.id), [idPublico]);
    assert.equal(textoB.includes("sigiloso"), false);
    assert.equal((await mapa("observador-b", "&visao=mestre")).status, 403);

    const idsEsperados = [idPublico, idPista, idHistorico];
    const idsPaginados: string[] = [];
    const consulta = new URLSearchParams({ limiteMarcadores: "1" });
    for (let i = 0; i < idsEsperados.length; i++) {
      const resposta = await req("GET", `${admin}?${consulta}`);
      assert.equal(resposta.status, 200);
      const pagina = await resposta.json() as {
        marcadores: Array<{ id: string }>;
        proximoCursorMarcadores: string | null;
      };
      assert.equal(pagina.marcadores.length, 1);
      idsPaginados.push(pagina.marcadores[0].id);
      if (i < idsEsperados.length - 1) {
        assert.ok(pagina.proximoCursorMarcadores);
        consulta.set("cursorMarcadores", pagina.proximoCursorMarcadores);
      } else {
        assert.equal(pagina.proximoCursorMarcadores, null);
      }
    }
    assert.deepEqual(idsPaginados.sort(), idsEsperados.sort());

    const oculta = await patchMarcador(idPista, { posX: 0.75, arquivado: true });
    assert.equal(oculta.status, 200);
    const pacote = await (await req("GET", `/api/campaigns/${campaignId}/exportar`)).json();
    const salva = pacote.estado.mapMarkers.find((m: { id: string }) => m.id === idPista);
    assert.equal(salva.posX, 0.75);
    assert.equal(salva.arquivado, true);
    assert.deepEqual(salva.descobertoPor, ["observador-a"]);

    const editar = await patchMarcador(idPista, { arquivado: false });
    assert.equal(editar.status, 200);
    const restaurado = await req("POST", "/api/campaigns/importar", {
      modo: "substituir", campaignId, confirmacao: "SUBSTITUIR", pacote,
    });
    assert.equal(restaurado.status, 200, await restaurado.text());
    assert.deepEqual((await (await mapa("observador-a")).json()).marcadores.map((m: {id: string}) => m.id), [idPublico]);
    const listaMestre = await (await req("GET", admin)).json();
    assert.equal(listaMestre.marcadores.find((m: { id: string }) => m.id === idPista).arquivado, true);
  });

  it("restaurar marcador invalida editores anteriores à restauração", async () => {
    const criado = await req("POST", `/api/campaigns/${campaignId}/mapa/marcadores`, {
      tipo: "pista", titulo: "Pista original",
    });
    assert.equal(criado.status, 201);
    const { id, updatedAt } = await criado.json();
    const pacote = await (await req("GET", `/api/campaigns/${campaignId}/exportar`)).json();
    assert.equal((await patchMarcador(id, { arquivado: true }, updatedAt)).status, 200);
    const versaoArquivada = await versaoMarcador(id);
    const resposta = await req("POST", "/api/campaigns/importar", {
      modo: "substituir", campaignId, confirmacao: "SUBSTITUIR", pacote,
    });
    assert.equal(resposta.status, 200, await resposta.text());
    for (const versao of [updatedAt, versaoArquivada]) {
      assert.equal((await patchMarcador(id, { titulo: "Edição antiga" }, versao)).status, 409);
    }
    const atual = await patchMarcador(id, { descricao: "Revisada" });
    assert.equal(atual.status, 200);
    const restaurado = await atual.json();
    assert.equal(restaurado.arquivado, false);
    assert.equal(restaurado.titulo, "Pista original");
  });

  it("criar e arquivar marcador agenda snapshot automático após o commit", async () => {
    const criado = await req("POST", `/api/campaigns/${campaignId}/mapa/marcadores`, {
      tipo: "pista", titulo: `Autosave de pista ${Date.now()}`, visibilidade: "mestre",
    });
    assert.equal(criado.status, 201);
    const marcador = await criado.json() as { id: string };
    assert.ok(marcador.id);

    const snapshotContem = async (arquivado: boolean) => {
      const limite = Date.now() + 3_000;
      while (Date.now() < limite) {
        const snapshots = await db.select().from(schema.snapshots).all();
        const encontrado = snapshots.some((snapshot) => {
          if (snapshot.campaignId !== campaignId || snapshot.kind !== "automatico") return false;
          const estado = snapshot.data as unknown as {
            mapMarkers?: Array<{ id: string; arquivado: boolean }>;
          };
          return (estado.mapMarkers ?? []).some((item) =>
            item.id === marcador.id && item.arquivado === arquivado,
          );
        });
        if (encontrado) return true;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return false;
    };

    assert.equal(await snapshotContem(false), true, "criação deve entrar no próximo snapshot automático");
    const arquivado = await patchMarcador(marcador.id, { arquivado: true });
    assert.equal(arquivado.status, 200);
    assert.equal(await snapshotContem(true), true, "arquivamento deve entrar no próximo snapshot automático");
  }, { timeout: 10_000 });

  it("projeta ocupantes do mapa do Mestre com cursor independente e allowlist", async () => {
    const sufixo = String(Date.now());
    const criado = await criarLugar({
      tipo: "poi",
      nome: `Ponto Atlas ${sufixo}`,
      acesso: "livre",
      posX: 0.4,
      posY: 0.6,
    });
    const corpoCriacao = await criado.text();
    assert.equal(criado.status, 201, corpoCriacao);
    const { lugar } = JSON.parse(corpoCriacao) as { lugar: { id: string } };
    const agora = new Date();
    const ids = [`atlas-${sufixo}-a`, `atlas-${sufixo}-b`];
    await db.insert(schema.characters).values(ids.map((id, indice) => ({
      id,
      campaignId,
      membershipId: "mem-http",
      templateVersionId: null,
      name: `Habitante Atlas ${indice + 1}`,
      data: { __viagem: { status: "em_transito", destinoPlaceId: "destino-privado" } },
      overrides: {},
      status: "aprovada",
      isNpc: indice === 0,
      currentPlaceId: lugar.id,
      residencePropertyId: null,
      createdAt: agora,
      updatedAt: agora,
    })));

    const base = `/api/campaigns/${campaignId}/lugares?projecao=mapa&semMapa=true&comPosicao=true&limite=10&incluirOcupantes=true&limitePersonagens=1`;
    const primeira = await req("GET", base);
    assert.equal(primeira.status, 200);
    assert.match(primeira.headers.get("cache-control") ?? "", /private.*no-store/);
    const pagina1 = await primeira.json() as {
      lugares: Array<{ id: string }>;
      personagens: Array<Record<string, unknown>>;
      nextCursorPersonagens: string | null;
    };
    assert.ok(pagina1.lugares.some((item) => item.id === lugar.id));
    assert.equal(pagina1.personagens.length, 1);
    assert.ok(pagina1.nextCursorPersonagens);
    assert.deepEqual(
      Object.keys(pagina1.personagens[0]).sort(),
      ["currentPlaceId", "id", "isNpc", "name", "status"],
    );
    assert.equal("data" in pagina1.personagens[0], false);
    assert.equal(JSON.stringify(pagina1.personagens).includes("destino-privado"), false);

    const segunda = await req("GET", `${base}&cursorPersonagens=${encodeURIComponent(pagina1.nextCursorPersonagens!)}`);
    assert.equal(segunda.status, 200);
    const pagina2 = await segunda.json() as {
      personagens: Array<{ id: string; currentPlaceId: string }>;
      nextCursorPersonagens: string | null;
    };
    assert.equal(pagina2.personagens.length, 1);
    assert.notEqual(pagina2.personagens[0].id, pagina1.personagens[0].id);
    assert.equal(pagina2.personagens[0].currentPlaceId, lugar.id);
    assert.equal(pagina2.nextCursorPersonagens, null);

    const jogador = await req("GET", base, undefined, { authorization: `Bearer ${playerToken}` });
    assert.equal(jogador.status, 403);
  });

  it("sem sessão retorna 401", async () => {
    const r = await req("GET", `/api/campaigns/${campaignId}/lugares`, undefined, {}, false);
    assert.strictEqual(r.status, 401);
  });
});

after(async () => {
  try {
    const idx = await import("../src/db/index.js");
    idx.fecharBanco();
  } finally {
    rmSync(TMP, { recursive: true, force: true });
  }
});
