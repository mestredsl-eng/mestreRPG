import crypto from "node:crypto";
import { and, asc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { auditLogs, characters, properties, propertyRequests, worldPlaces } from "../db/schema.js";
import { buscarCaminhoNaTx } from "./caminhos.js";
import { registrarEventoCivil } from "./civil-organs.js";
import type { Tx } from "./titularidade.js";

const LIMITE_CANDIDATOS_MORADIA_NPC = 16;

interface PropriedadeMoradiaNpc {
  id: string;
  tipo: string;
  status: string;
  characterId: string | null;
  occupantCharacterId: string | null;
  worldPlaceId: string | null;
}

function objetoMoradiaNpc(valor: unknown): Record<string, unknown> {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor)
    ? valor as Record<string, unknown> : {};
}

/** Registra uma única pendência crítica por transição/motivo; não cria abrigo ou coordenada fictícios. */
function registrarBloqueioMoradiaNaTx(
  tx: Tx, campaignId: string, characterId: string, dataNpc: unknown,
  motivo: string, mundoMs: number,
): void {
  const dados = objetoMoradiaNpc(dataNpc);
  const estadoAnterior = objetoMoradiaNpc(dados.__moradiaStatus);
  if (estadoAnterior.status === "bloqueada" && estadoAnterior.motivo === motivo) return;
  const novoEstado = { status: "bloqueada", motivo, desdeMundoMs: mundoMs };
  tx.update(characters).set({
    data: { ...dados, __moradiaStatus: novoEstado },
    updatedAt: new Date(),
  }).where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId))).run();
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
    action: "npc.moradia_sem_solucao",
    detail: {
      characterId, severidade: "critica", motivo, mundoMs,
      orientacao: "Cadastrar moradia elegível ou corrigir a origem/localização física do NPC.",
    },
    createdAt: new Date(),
  }).run();
}

/** Remove o alerta interno quando a ficha volta a ter uma solução habitacional válida. */
function limparBloqueioMoradiaNaTx(
  tx: Tx, campaignId: string, characterId: string, dataNpc: unknown, mundoMs: number,
): void {
  const dados = objetoMoradiaNpc(dataNpc);
  const estadoAnterior = objetoMoradiaNpc(dados.__moradiaStatus);
  if (estadoAnterior.status !== "bloqueada") return;
  const novosDados = { ...dados };
  delete novosDados.__moradiaStatus;
  tx.update(characters).set({ data: novosDados, updatedAt: new Date() })
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId))).run();
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
    action: "npc.moradia_solucao_encontrada",
    detail: { characterId, motivoAnterior: estadoAnterior.motivo ?? null, mundoMs },
    createdAt: new Date(),
  }).run();
}

/** Só aceita moradia residencial já titulada ou locada ao próprio NPC. */
export function propriedadeElegivelParaMoradiaNpc(
  propriedade: PropriedadeMoradiaNpc,
  characterId: string,
  localArquivado = false,
): boolean {
  if (localArquivado || !propriedade.id || !propriedade.worldPlaceId) return false;
  if (propriedade.tipo !== "casa" && propriedade.tipo !== "apartamento") return false;
  if (propriedade.status === "alugado") {
    return propriedade.occupantCharacterId === characterId;
  }
  if (propriedade.status !== "disponivel" && propriedade.status !== "ocupado") return false;
  return propriedade.characterId === characterId;
}

/**
 * Vincula NPC a uma moradia que ele já possui ou já aluga.
 * Não cria imóvel, contrato, dívida nem pagamento; não toma imóvel de terceiros.
 * O deslocamento físico continua sob responsabilidade do simulador NAV.
 */
export function assegurarMoradiaNpcNaTx(
  tx: Tx,
  campaignId: string,
  characterId: string,
  mundoMs: number,
): string | null {
  const [npc] = tx.select({
    id: characters.id,
    isNpc: characters.isNpc,
    status: characters.status,
    currentPlaceId: characters.currentPlaceId,
    residencePropertyId: characters.residencePropertyId,
    data: characters.data,
  }).from(characters).where(and(
    eq(characters.id, characterId),
    eq(characters.campaignId, campaignId),
  )).limit(1).all();
  if (!npc || !npc.isNpc || !["aprovada", "reaberta"].includes(npc.status)) return null;
  if (npc.residencePropertyId) {
    const [residenciaAtual] = tx.select({
      id: properties.id,
      tipo: properties.tipo,
      status: properties.status,
      characterId: properties.characterId,
      occupantCharacterId: properties.occupantCharacterId,
      worldPlaceId: properties.worldPlaceId,
    }).from(properties).where(and(
      eq(properties.id, npc.residencePropertyId),
      eq(properties.campaignId, campaignId),
    )).limit(1).all();
    const [localAtual] = residenciaAtual?.worldPlaceId
      ? tx.select({ id: worldPlaces.id, arquivado: worldPlaces.arquivado }).from(worldPlaces)
          .where(and(
            eq(worldPlaces.id, residenciaAtual.worldPlaceId),
            eq(worldPlaces.campaignId, campaignId),
          )).limit(1).all()
      : [];
    if (residenciaAtual && localAtual
        && propriedadeElegivelParaMoradiaNpc(residenciaAtual, characterId, localAtual.arquivado)) {
      limparBloqueioMoradiaNaTx(tx, campaignId, characterId, npc.data, mundoMs);
      return residenciaAtual.id;
    }

    // Um ID antigo não mantém uma moradia válida: imóvel vendido,
    // locação encerrada, local removido/arquivado ou referência órfã
    // precisa ser desvinculado antes de procurar outra opção legítima.
    const motivo = !residenciaAtual ? "imovel_inexistente"
      : !localAtual || localAtual.arquivado ? "local_residencial_indisponivel"
      : "titularidade_ou_locacao_encerrada";
    const removido = tx.update(characters).set({
      residencePropertyId: null,
      updatedAt: new Date(),
    }).where(and(
      eq(characters.id, characterId),
      eq(characters.campaignId, campaignId),
      eq(characters.residencePropertyId, npc.residencePropertyId),
    )).run();
    if (removido.changes === 1) {
      registrarEventoCivil(tx, {
        campaignId, atorId: null, characterId,
        acao: "imovel.morador_sair", entidade: "property",
        entidadeId: npc.residencePropertyId,
        antes: { residencePropertyId: npc.residencePropertyId },
        depois: { residencePropertyId: null, motivo },
      });
      tx.insert(auditLogs).values({
        id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
        action: "npc.moradia_vinculo_invalidado",
        detail: { characterId, propertyId: npc.residencePropertyId, motivo, mundoMs },
        createdAt: new Date(),
      }).run();
    } else {
      // Outra transação alterou o vínculo; não reutilizar o ID sem
      // validar novamente a propriedade e o lugar. O próximo tick reavalia.
      return null;
    }
  }
  // Limita candidatos e filtra lugar arquivado no SQL antes do LIMIT:
  // uma campanha grande não pode esconder uma moradia válida atrás de
  // 16 imóveis antigos/inválidos.
  const candidatos = tx.select({
    property: properties,
    placeId: worldPlaces.id,
  }).from(properties).innerJoin(worldPlaces, and(
    eq(worldPlaces.id, properties.worldPlaceId),
    eq(worldPlaces.campaignId, campaignId),
    eq(worldPlaces.arquivado, false),
  )).where(and(
    eq(properties.campaignId, campaignId),
    inArray(properties.tipo, ["casa", "apartamento"]),
    inArray(properties.status, ["disponivel", "ocupado", "alugado"]),
    isNotNull(properties.worldPlaceId),
    or(eq(properties.characterId, characterId), eq(properties.occupantCharacterId, characterId)),
  )).orderBy(asc(properties.id)).limit(LIMITE_CANDIDATOS_MORADIA_NPC).all()
    .filter((linha) => propriedadeElegivelParaMoradiaNpc(linha.property, characterId));

  // Sem origem física ainda é possível registrar como residência um imóvel
  // que o NPC já possui/aluga. Isso NÃO move o personagem: apenas associa
  // o vínculo civil; o deslocamento NAV continua bloqueado sem currentPlaceId.
  const escolha = !npc.currentPlaceId
    ? (candidatos[0] ? { property: candidatos[0].property, distancia: 0 } : null)
    : candidatos.flatMap((linha) => {
        const caminho = buscarCaminhoNaTx(tx, campaignId, npc.currentPlaceId!, linha.placeId, {});
        if (!caminho.ok) return [];
        return [{ property: linha.property, distancia: caminho.placeIds.length - 1 }];
      }).sort((a, b) =>
        a.distancia - b.distancia || a.property.id.localeCompare(b.property.id))[0] ?? null;

  const escolhido = escolha?.property;
  if (!escolhido) {
    registrarBloqueioMoradiaNaTx(
      tx, campaignId, characterId, npc.data,
      !npc.currentPlaceId ? "origem_fisica_ausente" : "sem_moradia_propria_ou_locada_alcancavel",
      mundoMs,
    );
    return null;
  }

  const requestId = "npc-moradia:" + crypto.createHash("sha256")
    .update([campaignId, characterId, String(mundoMs)].join(":")).digest("hex").slice(0, 40);
  const payloadHash = crypto.createHash("sha256")
    .update(JSON.stringify({ op: "npc_moradia_existente_v1", campaignId, characterId, propertyId: escolhido.id }))
    .digest("hex");

  const [pedido] = tx.select().from(propertyRequests).where(and(
    eq(propertyRequests.campaignId, campaignId),
    eq(propertyRequests.requestId, requestId),
  )).limit(1).all();
  if (pedido) {
    return pedido.propertyId === npc.residencePropertyId ? pedido.propertyId : null;
  }

  const atualizado = tx.update(characters).set({
    residencePropertyId: escolhido.id,
    updatedAt: new Date(),
  }).where(and(
    eq(characters.id, characterId),
    eq(characters.campaignId, campaignId),
    isNull(characters.residencePropertyId),
  )).run();
  if (atualizado.changes !== 1) {
    const [atual] = tx.select({ residencePropertyId: characters.residencePropertyId })
      .from(characters).where(eq(characters.id, characterId)).limit(1).all();
    return atual?.residencePropertyId ?? null;
  }

  if (escolhido.status === "disponivel") {
    tx.update(properties).set({ status: "ocupado", updatedAt: new Date() })
      .where(and(eq(properties.id, escolhido.id), eq(properties.status, "disponivel"))).run();
  }
  limparBloqueioMoradiaNaTx(tx, campaignId, characterId, npc.data, mundoMs);
  tx.insert(propertyRequests).values({
    campaignId, requestId, propertyId: escolhido.id, op: "morar", payloadHash, createdAt: new Date(),
  }).run();
  registrarEventoCivil(tx, {
    campaignId, atorId: null, characterId,
    acao: "imovel.morar", entidade: "property", entidadeId: escolhido.id,
    antes: { residencePropertyId: null },
    depois: {
      residencePropertyId: escolhido.id,
      origem: "moradia_existente_npc",
      origemFisicaAusente: !npc.currentPlaceId,
      deslocamentoRealizado: false,
    },
  });
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
    action: "npc.moradia_definida",
    detail: {
      characterId, propertyId: escolhido.id, requestId, mundoMs,
      origemFisicaAusente: !npc.currentPlaceId,
      deslocamentoRealizado: false,
    },
    createdAt: new Date(),
  }).run();

  return escolhido.id;
}
