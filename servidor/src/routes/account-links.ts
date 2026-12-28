import { Router } from "express";
import { and, desc, eq, gt, inArray, or } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { getDb } from "../db/index.js";
import { accountIdentityLinks, auditLogs, users } from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { limiteUsuario } from "../lib/ratelimit.js";

const db = getDb();
export const accountIdentityRouter = Router();
accountIdentityRouter.use(requireAuth);

const limiteCriar = limiteUsuario({ nome: "vinculo-contas-criar", janelaMs: 60 * 60_000, max: 8 });
const limiteAceitar = limiteUsuario({ nome: "vinculo-contas-aceitar", janelaMs: 5 * 60_000, max: 12 });
const limiteConsultar = limiteUsuario({ nome: "vinculo-contas-consultar", janelaMs: 5 * 60_000, max: 40 });

const criarSchema = z.object({
  username: z.string().min(3).max(40),
  validadeHoras: z.number().int().min(1).max(72).default(24),
}).strict();

const aceitarSchema = z.object({
  codigo: z.string().min(32).max(100),
}).strict();

function hashCodigo(codigo: string): string {
  return createHash("sha256").update(codigo.trim()).digest("hex");
}

function ordenarPar(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}

function statusPublico(link: typeof accountIdentityLinks.$inferSelect, agora = new Date()) {
  if (link.status === "pendente" && link.expiresAt <= agora) return "expirado";
  return link.status;
}

function registrarAuditoria(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  actorId: string,
  action: string,
  detail: Record<string, unknown>,
  agora: Date,
) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(),
    actorId,
    campaignId: null,
    guildId: null,
    action,
    detail,
    createdAt: agora,
  }).run();
}

/**
 * Cria convite direcionado a uma conta específica.
 * A conta destinatária também precisa estar autenticada e aceitar o código.
 * O segredo é retornado uma única vez e nunca persistido em claro.
 */
accountIdentityRouter.post("/invitations", limiteCriar, async (req, res) => {
  const body = criarSchema.safeParse(req.body ?? {});
  if (!body.success) {
    res.status(400).json({ erro: "Informe o username da conta convidada e validade de 1 a 72 horas." });
    return;
  }

  const origemId = req.usuario!.id;
  const origem = db.select({ id: users.id, status: users.status })
    .from(users).where(eq(users.id, origemId)).get();
  const destino = db.select({
    id: users.id,
    username: users.username,
    displayName: users.displayName,
    status: users.status,
  }).from(users).where(eq(users.username, body.data.username)).get();

  if (!origem || origem.status !== "ativo" || !destino || destino.status !== "ativo") {
    // Mantém resposta indistinguível para conta inexistente/inativa.
    res.status(404).json({ erro: "Conta destinatária não encontrada." });
    return;
  }
  if (destino.id === origemId) {
    res.status(400).json({ erro: "Uma conta não pode ser vinculada a si mesma." });
    return;
  }

  const [userAId, userBId] = ordenarPar(origemId, destino.id);
  const agora = new Date();
  const expiraEm = new Date(agora.getTime() + body.data.validadeHoras * 60 * 60_000);
  const id = crypto.randomUUID();
  const codigo = randomBytes(32).toString("base64url");
  const tokenHash = hashCodigo(codigo);

  try {
    const criado = db.transaction((tx) => {
      const anterior = tx.select().from(accountIdentityLinks)
        .where(and(
          eq(accountIdentityLinks.userAId, userAId),
          eq(accountIdentityLinks.userBId, userBId),
          inArray(accountIdentityLinks.status, ["pendente", "ativo"]),
        ))
        .get();

      if (anterior?.status === "ativo") return { erro: "vinculo_ja_ativo" as const };
      if (anterior?.status === "pendente" && anterior.expiresAt > agora) {
        return { erro: "convite_pendente" as const };
      }
      if (anterior?.status === "pendente") {
        tx.update(accountIdentityLinks).set({
          status: "revogado",
          revokedAt: agora,
          updatedAt: agora,
        }).where(eq(accountIdentityLinks.id, anterior.id)).run();
        registrarAuditoria(tx, origemId, "conta.vinculo.convite_expirado", {
          linkId: anterior.id,
          recipientUserId: anterior.recipientUserId,
        }, agora);
      }

      tx.insert(accountIdentityLinks).values({
        id,
        userAId,
        userBId,
        invitedByUserId: origemId,
        recipientUserId: destino.id,
        tokenHash,
        status: "pendente",
        expiresAt: expiraEm,
        acceptedAt: null,
        revokedAt: null,
        createdAt: agora,
        updatedAt: agora,
      }).run();

      registrarAuditoria(tx, origemId, "conta.vinculo.convite_criado", {
        linkId: id,
        recipientUserId: destino.id,
        expiresAt: expiraEm.toISOString(),
      }, agora);
      return { ok: true as const };
    });

    if ("erro" in criado) {
      const texto = criado.erro === "vinculo_ja_ativo"
        ? "As contas já possuem vínculo ativo."
        : "Já existe um convite pendente para esse par de contas.";
      res.status(409).json({ erro: texto, codigo: criado.erro });
      return;
    }
  } catch (e) {
    // A restrição parcial UNIQUE também protege duas criações concorrentes.
    const concorrente = db.select().from(accountIdentityLinks).where(and(
      eq(accountIdentityLinks.userAId, userAId),
      eq(accountIdentityLinks.userBId, userBId),
      inArray(accountIdentityLinks.status, ["pendente", "ativo"]),
    )).get();
    if (concorrente) {
      res.status(409).json({ erro: "Já existe um convite ou vínculo para esse par de contas." });
      return;
    }
    throw e;
  }

  res.status(201).json({
    convite: {
      id,
      codigo,
      expiraEm,
      destinatario: {
        username: destino.username,
        displayName: destino.displayName,
      },
      usoUnico: true,
    },
  });
});

/** Lista somente relações em que a conta autenticada é uma das partes. */
accountIdentityRouter.get("/", limiteConsultar, (req, res) => {
  const userId = req.usuario!.id;
  const rows = db.select().from(accountIdentityLinks)
    .where(or(
      eq(accountIdentityLinks.userAId, userId),
      eq(accountIdentityLinks.userBId, userId),
    ))
    .orderBy(desc(accountIdentityLinks.createdAt))
    .all();

  const outrosIds = [...new Set(rows.map((row) =>
    row.userAId === userId ? row.userBId : row.userAId
  ))];
  const contas = outrosIds.length
    ? db.select({
      id: users.id,
      username: users.username,
      displayName: users.displayName,
    }).from(users).where(inArray(users.id, outrosIds)).all()
    : [];
  const porId = new Map(contas.map((conta) => [conta.id, conta]));

  res.json({
    vinculos: rows.map((row) => ({
      id: row.id,
      status: statusPublico(row),
      criadoEm: row.createdAt,
      expiraEm: row.expiresAt,
      aceitoEm: row.acceptedAt,
      revogadoEm: row.revokedAt,
      criadoPorMim: row.invitedByUserId === userId,
      souDestinatario: row.recipientUserId === userId,
      outraConta: porId.get(row.userAId === userId ? row.userBId : row.userAId) ?? null,
    })),
  });
});

/**
 * Aceitação exige sessão da conta destinatária e código de uso único.
 * O UPDATE condicional faz o aceite atômico; replay não cria outra relação.
 */
accountIdentityRouter.post("/accept", limiteAceitar, (req, res) => {
  const body = aceitarSchema.safeParse(req.body ?? {});
  if (!body.success) {
    res.status(400).json({ erro: "Código de convite inválido." });
    return;
  }

  const userId = req.usuario!.id;
  const tokenHash = hashCodigo(body.data.codigo);
  const convite = db.select().from(accountIdentityLinks)
    .where(and(
      eq(accountIdentityLinks.tokenHash, tokenHash),
      eq(accountIdentityLinks.recipientUserId, userId),
    ))
    .get();

  if (!convite) {
    res.status(404).json({ erro: "Convite não encontrado para esta conta." });
    return;
  }
  if (convite.status === "ativo") {
    res.json({ ok: true, replay: true, vinculoId: convite.id, status: "ativo" });
    return;
  }
  if (convite.status !== "pendente") {
    res.status(410).json({ erro: "Este convite não está mais disponível." });
    return;
  }

  const resultadoAceite = db.transaction((tx) => {
    const agoraTransacao = new Date();
    if (convite.expiresAt <= agoraTransacao) {
      const expirado = tx.update(accountIdentityLinks).set({
        status: "revogado",
        revokedAt: agoraTransacao,
        updatedAt: agoraTransacao,
      }).where(and(
        eq(accountIdentityLinks.id, convite.id),
        eq(accountIdentityLinks.recipientUserId, userId),
        eq(accountIdentityLinks.status, "pendente"),
      )).run();
      if (expirado.changes === 1) {
        registrarAuditoria(tx, userId, "conta.vinculo.convite_expirado", {
          linkId: convite.id,
          recipientUserId: userId,
        }, agoraTransacao);
      }
      return "expirado" as const;
    }
    const mudou = tx.update(accountIdentityLinks).set({
      status: "ativo",
      acceptedAt: agoraTransacao,
      updatedAt: agoraTransacao,
    }).where(and(
      eq(accountIdentityLinks.id, convite.id),
      eq(accountIdentityLinks.recipientUserId, userId),
      eq(accountIdentityLinks.status, "pendente"),
      gt(accountIdentityLinks.expiresAt, agoraTransacao),
    )).run();
    if (mudou.changes !== 1) return "alterado" as const;
    registrarAuditoria(tx, userId, "conta.vinculo.aceito", {
      linkId: convite.id,
      invitedByUserId: convite.invitedByUserId,
    }, agoraTransacao);
    return "aceito" as const;
  });
  if (resultadoAceite === "expirado") {
    res.status(410).json({ erro: "Convite expirado." });
    return;
  }
  if (resultadoAceite === "aceito") {
    res.json({ ok: true, replay: false, vinculoId: convite.id, status: "ativo" });
    return;
  }
  if (resultadoAceite === "alterado") {
    const atual = db.select().from(accountIdentityLinks)
      .where(eq(accountIdentityLinks.id, convite.id)).get();
    if (atual?.status === "ativo") {
      res.json({ ok: true, replay: true, vinculoId: convite.id, status: "ativo" });
      return;
    }
    res.status(409).json({ erro: "O convite foi alterado ou consumido por outra requisição." });
    return;
  }

  res.json({ ok: true, replay: false, vinculoId: convite.id, status: "ativo" });
});

/** Qualquer uma das contas pode revogar; o histórico é preservado. */
accountIdentityRouter.delete("/:linkId", limiteAceitar, (req, res) => {
  const userId = req.usuario!.id;
  const link = db.select().from(accountIdentityLinks)
    .where(and(
      eq(accountIdentityLinks.id, req.params.linkId),
      or(
        eq(accountIdentityLinks.userAId, userId),
        eq(accountIdentityLinks.userBId, userId),
      ),
    ))
    .get();

  if (!link) {
    res.status(404).json({ erro: "Vínculo não encontrado." });
    return;
  }
  if (link.status === "revogado") {
    res.json({ ok: true, replay: true, vinculoId: link.id, status: "revogado" });
    return;
  }

  const agora = new Date();
  const revogado = db.transaction((tx) => {
    const atual = tx.select().from(accountIdentityLinks)
      .where(eq(accountIdentityLinks.id, link.id)).get();
    if (!atual) return false;
    const mudou = tx.update(accountIdentityLinks).set({
      status: "revogado",
      revokedAt: agora,
      updatedAt: agora,
    }).where(and(
      eq(accountIdentityLinks.id, link.id),
      inArray(accountIdentityLinks.status, ["pendente", "ativo"]),
    )).run();
    if (mudou.changes !== 1) return false;

    const acao = atual.status === "pendente"
      ? atual.recipientUserId === userId
        ? "conta.vinculo.convite_recusado"
        : "conta.vinculo.convite_cancelado"
      : "conta.vinculo.revogado";
    registrarAuditoria(tx, userId, acao, {
      linkId: link.id,
      outroUsuarioId: atual.userAId === userId ? atual.userBId : atual.userAId,
      statusAnterior: atual.status,
    }, agora);
    return true;
  });

  if (!revogado) {
    const atual = db.select().from(accountIdentityLinks)
      .where(eq(accountIdentityLinks.id, link.id)).get();
    if (atual?.status === "revogado"
      && (atual.userAId === userId || atual.userBId === userId)) {
      res.json({ ok: true, replay: true, vinculoId: link.id, status: "revogado" });
      return;
    }
    res.status(409).json({ erro: "O vínculo foi alterado por outra requisição." });
    return;
  }
  res.json({ ok: true, replay: false, vinculoId: link.id, status: "revogado" });
});
