// POL-1 (#522, contrato TG 7678118205): denúncia → registro.
// Regra central: o relato é o que o denunciante AFIRMA — conhecimento,
// nunca fato. Status inicial sempre 'recebida'; classificação e
// despacho são POL-2+. `registrarDenunciaNaTx` é o serviço canônico
// reutilizável pelo motor N-VIVO (POL-1b, origem_tipo 'npc').
import { createHash, randomUUID } from "node:crypto";
import { and, eq, gt, inArray } from "drizzle-orm";
import { campaigns, denuncias, worldPlaces } from "../db/schema.js";
import type { Tx } from "./titularidade.js";
import { mundoAgoraNaTx } from "./relogio-mundo.js";
import { registrarEventoCivil } from "./civil-organs.js";

export const DENUNCIA_RELATO_MAX = 2000;
export const DENUNCIA_INTERVALO_PADRAO_HORAS_MUNDO = 4;

export class DenunciaErro extends Error {
  constructor(public codigo: string, public status = 422) { super(codigo); }
}

interface EntradaDenuncia {
  characterId: string;
  relato: string;
  tipoOcorrencia: string;
  localPlaceId?: string | null;
  ocorridoEmMundoMs?: number | null;
  anonima?: boolean;
  requestId?: string | null;
  actorId?: string | null;
  origemTipo?: "jogador" | "npc";
  /** Fatos que o denunciante efetivamente viu — declarado, nunca
   *  validado como verdade (contrato: conhecimento, não fato). */
  conhecimentos?: unknown;
}

const DENUNCIA_CONHECIMENTOS_MAX_BYTES = 16 * 1024;
const DENUNCIA_CONHECIMENTOS_MAX_DEPTH = 8;
const DENUNCIA_CONHECIMENTOS_MAX_NODES = 256;

/** JSON seguro, limitado e canônico para os conhecimentos declarados. */
function normalizarConhecimentos(valor: unknown): unknown {
  const raiz = valor ?? null;
  if (raiz !== null && !Array.isArray(raiz) && typeof raiz !== "object") {
    throw new DenunciaErro("conhecimentos_invalidos", 400);
  }
  let nodes = 0;
  const visitar = (item: unknown, profundidade: number): unknown => {
    nodes += 1;
    if (nodes > DENUNCIA_CONHECIMENTOS_MAX_NODES || profundidade > DENUNCIA_CONHECIMENTOS_MAX_DEPTH) {
      throw new DenunciaErro("conhecimentos_invalidos", 400);
    }
    if (item === null || typeof item === "boolean") return item;
    if (typeof item === "string") {
      if (item.length > 4096) throw new DenunciaErro("conhecimentos_invalidos", 400);
      return item;
    }
    if (typeof item === "number") {
      if (!Number.isFinite(item)) throw new DenunciaErro("conhecimentos_invalidos", 400);
      return item;
    }
    if (Array.isArray(item)) {
      if (item.length > 64) throw new DenunciaErro("conhecimentos_invalidos", 400);
      return item.map((filho) => visitar(filho, profundidade + 1));
    }
    if (typeof item === "object") {
      const proto = Object.getPrototypeOf(item);
      if (proto !== Object.prototype && proto !== null) throw new DenunciaErro("conhecimentos_invalidos", 400);
      const chaves = Object.keys(item as Record<string, unknown>).sort();
      if (chaves.length > 64) throw new DenunciaErro("conhecimentos_invalidos", 400);
      const saida: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
      for (const chave of chaves) {
        if (chave.length > 80 || chave === "__proto__" || chave === "prototype" || chave === "constructor") {
          throw new DenunciaErro("conhecimentos_invalidos", 400);
        }
        saida[chave] = visitar((item as Record<string, unknown>)[chave], profundidade + 1);
      }
      return saida;
    }
    throw new DenunciaErro("conhecimentos_invalidos", 400);
  };
  const normalizado = visitar(raiz, 0);
  const serializado = JSON.stringify(normalizado) ?? "null";
  if (Buffer.byteLength(serializado, "utf8") > DENUNCIA_CONHECIMENTOS_MAX_BYTES) {
    throw new DenunciaErro("conhecimentos_invalidos", 400);
  }
  return normalizado;
}

function hashPayload(e: EntradaDenuncia): string {
  return createHash("sha256").update(JSON.stringify({
    actorId: e.actorId ?? null,
    characterId: e.characterId,
    origemTipo: e.origemTipo ?? "jogador",
    relato: e.relato,
    tipoOcorrencia: e.tipoOcorrencia,
    localPlaceId: e.localPlaceId ?? null,
    ocorridoEmMundoMs: e.ocorridoEmMundoMs ?? null,
    anonima: !!e.anonima,
    conhecimentos: e.conhecimentos ?? null,
  })).digest("hex");
}

/** Intervalo anti-flood em ms de mundo — settings.denuncias.
 *  intervaloHorasMundo (default 4h). Configuração parcial é válida. */
export function intervaloAntiFloodNaTx(tx: Tx, campaignId: string): number {
  const [camp] = tx.select({ settings: campaigns.settings }).from(campaigns)
    .where(eq(campaigns.id, campaignId)).limit(1).all();
  const s = (camp?.settings ?? {}) as Record<string, unknown>;
  const d = (s.denuncias ?? {}) as Record<string, unknown>;
  const horas = typeof d.intervaloHorasMundo === "number" && Number.isFinite(d.intervaloHorasMundo)
    ? Math.max(0, d.intervaloHorasMundo) : DENUNCIA_INTERVALO_PADRAO_HORAS_MUNDO;
  return horas * 60 * 60 * 1000;
}

/** Registra uma denúncia dentro da tx do caller. Idempotente por
 *  (campaignId, requestId): replay idêntico devolve a existente;
 *  mesma chave com payload divergente → DenunciaErro 409.
 *  Anti-flood: no máximo 1 denúncia aberta (recebida|classificada) por
 *  personagem dentro da janela de mundo configurada → 429.
 *  Nunca confirma fato: status sai 'recebida' e o evento civil leva
 *  só tipo+local+origem — relato jamais vai para o feed. */
export function registrarDenunciaNaTx(
  tx: Tx, campaignId: string, entrada: EntradaDenuncia,
): { denuncia: typeof denuncias.$inferSelect; replay: boolean } {
  const relato = (entrada.relato ?? "").trim();
  if (!relato || relato.length > DENUNCIA_RELATO_MAX) {
    throw new DenunciaErro("relato_invalido", 400);
  }
  const tipoOcorrencia = (entrada.tipoOcorrencia ?? "").trim();
  if (!tipoOcorrencia || tipoOcorrencia.length > 80) {
    throw new DenunciaErro("tipo_ocorrencia_invalido", 400);
  }
  const normalizada: EntradaDenuncia = {
    ...entrada, relato, tipoOcorrencia,
    localPlaceId: entrada.localPlaceId?.trim() || null,
    origemTipo: entrada.origemTipo ?? "jogador",
    conhecimentos: normalizarConhecimentos(entrada.conhecimentos),
  };
  const payloadHash = hashPayload(normalizada);

  if (entrada.requestId) {
    const [existente] = tx.select().from(denuncias).where(and(
      eq(denuncias.campaignId, campaignId),
      eq(denuncias.requestId, entrada.requestId),
    )).limit(1).all();
    if (existente) {
      if (existente.payloadHash && existente.payloadHash !== payloadHash) {
        throw new DenunciaErro("request_conflito", 409);
      }
      return { denuncia: existente, replay: true };
    }
  }

  const mundoMs = mundoAgoraNaTx(tx, campaignId);

  // Anti-flood: 1 denúncia aberta por personagem por janela de mundo.
  const janelaMs = intervaloAntiFloodNaTx(tx, campaignId);
  if (janelaMs > 0) {
    const [ultima] = tx.select({ id: denuncias.id }).from(denuncias).where(and(
      eq(denuncias.campaignId, campaignId),
      eq(denuncias.characterId, entrada.characterId),
      inArray(denuncias.status, ["recebida", "classificada"]),
      gt(denuncias.registradoEmMundoMs, mundoMs - janelaMs),
    )).limit(1).all();
    if (ultima) throw new DenunciaErro("denuncia_flood", 429);
  }

  // Local opcional — precisa existir e não estar arquivado.
  let localPlaceId: string | null = null;
  if (normalizada.localPlaceId) {
    const [lugar] = tx.select({ id: worldPlaces.id, arquivado: worldPlaces.arquivado })
      .from(worldPlaces).where(and(
        eq(worldPlaces.id, normalizada.localPlaceId),
        eq(worldPlaces.campaignId, campaignId),
      )).limit(1).all();
    if (!lugar || lugar.arquivado) throw new DenunciaErro("local_invalido", 422);
    localPlaceId = lugar.id;
  }

  const agora = new Date();
  const id = randomUUID();
  const anonima = !!entrada.anonima;
  const dados = {
    // Conhecimentos declarados pelo denunciante — só o que ele viu.
    // Nunca verdade universal; POL-2 decide o que a polícia aceita.
    conhecimentos: normalizada.conhecimentos,
  };
  tx.insert(denuncias).values({
    id, campaignId, origemTipo: normalizada.origemTipo!,
    characterId: normalizada.characterId, relato, tipoOcorrencia,
    localPlaceId,
    ocorridoEmMundoMs: entrada.ocorridoEmMundoMs ?? null,
    registradoEmMundoMs: mundoMs, anonima, status: "recebida",
    requestId: entrada.requestId ?? null, payloadHash,
    dados, createdAt: agora, updatedAt: agora,
  }).run();

  // Evento civil sanitizado: tipo+local+origem apenas — relato NUNCA
  // entra no feed. characterId omitido quando anonima (projeção
  // pública não identifica; Mestre lê a tabela direto).
  registrarEventoCivil(tx, {
    campaignId,
    atorId: entrada.actorId ?? null,
    characterId: anonima ? null : entrada.characterId,
    acao: "seguranca.denuncia",
    entidade: "denuncia",
    entidadeId: id,
    depois: {
      tipoOcorrencia, localPlaceId,
      origemTipo: normalizada.origemTipo!, anonima,
    },
  });

  const [gravada] = tx.select().from(denuncias)
    .where(eq(denuncias.id, id)).limit(1).all();
  return { denuncia: gravada, replay: false };
}
