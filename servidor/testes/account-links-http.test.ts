import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { criarBancoTemporario, fecharBanco } from "./_banco-temporario.js";

const USER_A = "usr-identity-a";
const USER_B = "usr-identity-b";
const USER_C = "usr-identity-c";
const TOKEN_A = "token-identity-a";
const TOKEN_B = "token-identity-b";
const TOKEN_C = "token-identity-c";

let db!: Awaited<ReturnType<typeof criarBancoTemporario>>["db"];
let schema!: typeof import("../src/db/schema.js");
let servidor: Server | undefined;
let baseUrl = "";

async function requisicao(method: string, path: string, body?: unknown, token = TOKEN_A) {
  const headers: Record<string, string> = { authorization: "Bearer " + token };
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  return fetch(baseUrl + path, init);
}

before(async () => {
  const temporario = await criarBancoTemporario();
  db = temporario.db;
  schema = await import("../src/db/schema.js");
  const { hashToken } = await import("../src/lib/password.js");
  const agora = new Date();

  db.insert(schema.users).values([
    { id: USER_A, username: "identity-a", displayName: "Conta A", passwordHash: "x", status: "ativo", createdAt: agora, updatedAt: agora },
    { id: USER_B, username: "identity-b", displayName: "Conta B", passwordHash: "x", status: "ativo", createdAt: agora, updatedAt: agora },
    { id: USER_C, username: "identity-c", displayName: "Conta C", passwordHash: "x", status: "ativo", createdAt: agora, updatedAt: agora },
  ]).run();

  db.insert(schema.authSessions).values([
    { id: "sess-identity-a", userId: USER_A, tokenHash: await hashToken(TOKEN_A), expiresAt: new Date(Date.now() + 60 * 60_000), createdAt: agora },
    { id: "sess-identity-b", userId: USER_B, tokenHash: await hashToken(TOKEN_B), expiresAt: new Date(Date.now() + 60 * 60_000), createdAt: agora },
    { id: "sess-identity-c", userId: USER_C, tokenHash: await hashToken(TOKEN_C), expiresAt: new Date(Date.now() + 60 * 60_000), createdAt: agora },
  ]).run();

  const express = (await import("express")).default;
  const { accountIdentityRouter } = await import("../src/routes/account-links.js");
  const app = express();
  app.use(express.json({ limit: "1mb" }));
  app.use("/api/account-links", accountIdentityRouter);
  servidor = createServer(app);
  await new Promise<void>((resolve) => servidor!.listen(0, "127.0.0.1", resolve));
  baseUrl = "http://127.0.0.1:" + (servidor.address() as AddressInfo).port;
});

after(async () => {
  if (servidor?.listening) {
    await new Promise<void>((resolve, reject) => {
      servidor!.close((err) => err ? reject(err) : resolve());
    });
  }
  await fecharBanco();
});

describe("vínculo consentido entre contas — N-XP-2", () => {
  it("exige conta destinatária, aceita uma vez, lista sem e-mail e permite revogação por qualquer lado", async () => {
    const criado = await requisicao("POST", "/api/account-links/invitations", {
      username: "identity-b",
      validadeHoras: 24,
    });
    assert.equal(criado.status, 201, await criado.clone().text());
    const corpoCriado = await criado.json() as {
      convite: { id: string; codigo: string; destinatario: { username: string }; usoUnico: boolean };
    };
    const { id, codigo } = corpoCriado.convite;
    assert.equal(corpoCriado.convite.destinatario.username, "identity-b");
    assert.equal(corpoCriado.convite.usoUnico, true);
    assert.ok(codigo.length >= 32);

    const wrongAccount = await requisicao("POST", "/api/account-links/accept", { codigo }, TOKEN_C);
    assert.equal(wrongAccount.status, 404, "uma terceira conta não pode consumir o convite");
    const inviterCannotAccept = await requisicao("POST", "/api/account-links/accept", { codigo }, TOKEN_A);
    assert.equal(inviterCannotAccept.status, 404, "a conta que enviou o convite não pode aceitá-lo");
    const codigoAdulterado = codigo.slice(0, -1) + (codigo.endsWith("A") ? "B" : "A");
    const adulterado = await requisicao("POST", "/api/account-links/accept", { codigo: codigoAdulterado }, TOKEN_B);
    assert.equal(adulterado.status, 404, "um segredo adulterado não pode localizar nem consumir o convite");
    const semAutenticacao = await fetch(baseUrl + "/api/account-links");
    assert.equal(semAutenticacao.status, 401, "listar vínculos exige autenticação");

    const aceito = await requisicao("POST", "/api/account-links/accept", { codigo }, TOKEN_B);
    assert.equal(aceito.status, 200, await aceito.clone().text());
    assert.deepEqual(await aceito.json(), { ok: true, replay: false, vinculoId: id, status: "ativo" });

    const replay = await requisicao("POST", "/api/account-links/accept", { codigo }, TOKEN_B);
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), { ok: true, replay: true, vinculoId: id, status: "ativo" });

    const row = db.select().from(schema.accountIdentityLinks)
      .where(eq(schema.accountIdentityLinks.id, id)).get();
    assert.ok(row);
    assert.notEqual(row.tokenHash, codigo, "o segredo não pode ser persistido em claro");
    assert.equal(row.status, "ativo");
    assert.ok(row.acceptedAt instanceof Date);

    const listaA = await requisicao("GET", "/api/account-links", undefined, TOKEN_A);
    assert.equal(listaA.status, 200);
    const jsonA = await listaA.json() as { vinculos: Array<{ id: string; status: string; outraConta: Record<string, unknown> }> };
    assert.equal(jsonA.vinculos.length, 1);
    assert.equal(jsonA.vinculos[0]?.status, "ativo");
    assert.equal(jsonA.vinculos[0]?.outraConta.username, "identity-b");
    assert.equal("email" in (jsonA.vinculos[0]?.outraConta ?? {}), false);

    const listaB = await requisicao("GET", "/api/account-links", undefined, TOKEN_B);
    assert.equal(listaB.status, 200);
    const jsonB = await listaB.json() as { vinculos: Array<{ id: string; status: string }> };
    assert.equal(jsonB.vinculos[0]?.id, id);
    const listaC = await requisicao("GET", "/api/account-links", undefined, TOKEN_C);
    assert.equal(listaC.status, 200);
    assert.deepEqual(await listaC.json(), { vinculos: [] }, "terceiros não podem enumerar vínculos alheios");
    const revogarPorTerceiro = await requisicao("DELETE", "/api/account-links/" + id, undefined, TOKEN_C);
    assert.equal(revogarPorTerceiro.status, 404, "terceiros não podem revogar vínculos alheios");

    const duplicado = await requisicao("POST", "/api/account-links/invitations", {
      username: "identity-b",
    });
    assert.equal(duplicado.status, 409, "não deve haver segundo vínculo ativo para o mesmo par");

    const revogado = await requisicao("DELETE", "/api/account-links/" + id, undefined, TOKEN_B);
    assert.equal(revogado.status, 200, await revogado.clone().text());
    assert.deepEqual(await revogado.json(), { ok: true, replay: false, vinculoId: id, status: "revogado" });

    const revogacaoRepetida = await requisicao("DELETE", "/api/account-links/" + id, undefined, TOKEN_A);
    assert.equal(revogacaoRepetida.status, 200);
    assert.deepEqual(await revogacaoRepetida.json(), { ok: true, replay: true, vinculoId: id, status: "revogado" });
  });

  it("impede auto-vínculo, expiração e reaproveitamento de código", async () => {
    const self = await requisicao("POST", "/api/account-links/invitations", { username: "identity-a" });
    assert.equal(self.status, 400);

    const criado = await requisicao("POST", "/api/account-links/invitations", {
      username: "identity-c",
      validadeHoras: 1,
    });
    assert.equal(criado.status, 201, await criado.clone().text());
    const { convite } = await criado.json() as { convite: { id: string; codigo: string } };

    db.update(schema.accountIdentityLinks)
      .set({ expiresAt: new Date(Date.now() - 1000), updatedAt: new Date() })
      .where(eq(schema.accountIdentityLinks.id, convite.id)).run();

    const expiracoesConcorrentes = await Promise.all([
      requisicao("POST", "/api/account-links/accept", { codigo: convite.codigo }, TOKEN_C),
      requisicao("POST", "/api/account-links/accept", { codigo: convite.codigo }, TOKEN_C),
    ]);
    assert.deepEqual(expiracoesConcorrentes.map((resposta) => resposta.status), [410, 410]);
    const linhaExpirada = db.select().from(schema.accountIdentityLinks)
      .where(eq(schema.accountIdentityLinks.id, convite.id)).get();
    assert.equal(linhaExpirada?.status, "revogado");
    assert.ok(linhaExpirada?.revokedAt);
    const auditoriasExpiracao = db.select().from(schema.auditLogs).all()
      .filter((linha) => linha.action === "conta.vinculo.convite_expirado"
        && (linha.detail as { linkId?: string } | null)?.linkId === convite.id);
    assert.equal(auditoriasExpiracao.length, 1, "expiração concorrente deve gerar uma única auditoria");

    const reaproveitado = await requisicao("POST", "/api/account-links/accept", { codigo: convite.codigo }, TOKEN_C);
    assert.equal(reaproveitado.status, 410);
  });

  it("permite que a conta destinatária recuse um convite pendente com auditoria própria", async () => {
    const criado = await requisicao("POST", "/api/account-links/invitations", {
      username: "identity-c",
    });
    assert.equal(criado.status, 201, await criado.clone().text());
    const { convite } = await criado.json() as { convite: { id: string; codigo: string } };

    const recusado = await requisicao("DELETE", "/api/account-links/" + convite.id, undefined, TOKEN_C);
    assert.equal(recusado.status, 200, await recusado.clone().text());
    assert.deepEqual(await recusado.json(), {
      ok: true, replay: false, vinculoId: convite.id, status: "revogado",
    });
    const linha = db.select().from(schema.accountIdentityLinks)
      .where(eq(schema.accountIdentityLinks.id, convite.id)).get();
    assert.equal(linha?.status, "revogado");
    const auditoria = db.select().from(schema.auditLogs).all().filter((registro) =>
      registro.action === "conta.vinculo.convite_recusado"
      && (registro.detail as { linkId?: string } | null)?.linkId === convite.id);
    assert.equal(auditoria.length, 1);
    const aceitePosterior = await requisicao(
      "POST", "/api/account-links/accept", { codigo: convite.codigo }, TOKEN_C,
    );
    assert.equal(aceitePosterior.status, 410);
  });

  it("serializa criações concorrentes para o mesmo par sem duplicar convite/auditoria", async () => {
    const respostas = await Promise.all([
      requisicao("POST", "/api/account-links/invitations", { username: "identity-c" }, TOKEN_A),
      requisicao("POST", "/api/account-links/invitations", { username: "identity-c" }, TOKEN_A),
    ]);
    assert.deepEqual(respostas.map((resposta) => resposta.status).sort(), [201, 409]);
    const vencedora = respostas.find((resposta) => resposta.status === 201);
    assert.ok(vencedora);
    const { convite } = await vencedora.json() as { convite: { id: string } };
    const par = db.select().from(schema.accountIdentityLinks).all().filter((linha) =>
      linha.userAId === USER_A && linha.userBId === USER_C
      && ["pendente", "ativo"].includes(linha.status));
    assert.equal(par.length, 1);
    assert.equal(par[0]?.id, convite.id);
    const auditorias = db.select().from(schema.auditLogs).all().filter((registro) =>
      registro.action === "conta.vinculo.convite_criado"
      && (registro.detail as { linkId?: string } | null)?.linkId === convite.id);
    assert.equal(auditorias.length, 1);

    const cancelado = await requisicao("DELETE", "/api/account-links/" + convite.id, undefined, TOKEN_A);
    assert.equal(cancelado.status, 200);
    assert.equal((await cancelado.json() as { status: string }).status, "revogado");
    const auditoriaCancelamento = db.select().from(schema.auditLogs).all().filter((registro) =>
      registro.action === "conta.vinculo.convite_cancelado"
      && (registro.detail as { linkId?: string } | null)?.linkId === convite.id);
    assert.equal(auditoriaCancelamento.length, 1,
      "a conta remetente deve cancelar o convite pendente com evento próprio");
  });

  it("serializa dois aceites concorrentes sem duplicar trilha de aceite", async () => {
    const criado = await requisicao("POST", "/api/account-links/invitations", {
      username: "identity-b",
    });
    assert.equal(criado.status, 201, await criado.clone().text());
    const { convite } = await criado.json() as { convite: { id: string; codigo: string } };

    const respostas = await Promise.all([
      requisicao("POST", "/api/account-links/accept", { codigo: convite.codigo }, TOKEN_B),
      requisicao("POST", "/api/account-links/accept", { codigo: convite.codigo }, TOKEN_B),
    ]);
    const corpos = await Promise.all(respostas.map(async (resposta) => {
      assert.equal(resposta.status, 200, await resposta.clone().text());
      return resposta.json() as Promise<{ replay: boolean; vinculoId: string }>;
    }));
    assert.ok(corpos.every((corpo) => corpo.vinculoId === convite.id));
    assert.equal(corpos.filter((corpo) => !corpo.replay).length, 1);
    assert.equal(corpos.filter((corpo) => corpo.replay).length, 1);

    const aceitesAuditados = db.select().from(schema.auditLogs)
      .all().filter((linha) => linha.action === "conta.vinculo.aceito" && (linha.detail as { linkId?: string } | null)?.linkId === convite.id);
    assert.equal(aceitesAuditados.length, 1);
  });
});
