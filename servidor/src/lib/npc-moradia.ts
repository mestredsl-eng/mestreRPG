import crypto from "node:crypto";
import { and, asc, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { auditLogs, characters, companies, financialAccounts, moneyTransactions, properties, propertyRequests, worldPlaces } from "../db/schema.js";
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

/**
 * Resultado da tentativa de celebração de novo contrato de locação por
 * iniciativa do NPC.
 */
export interface ResultadoLocacaoNpc {
  contratado: boolean;
  motivo:
    | "contratado"
    | "sem_imovel_disponivel"
    | "sem_conta_npc"
    | "sem_optin"
    | "sem_locador"
    | "moeda_incompativel"
    | "sem_saldo_para_caucao"
    | "contrato_existente";
  propertyId?: string | null;
  caucaoCents?: number | null;
  primeiroAluguelCents?: number | null;
}

/**
 * Celebra um novo contrato de locação por iniciativa do NPC.
 *
 * - O NPC precisa ter exatamente uma conta com npcAutonomia=true.
 * - O imóvel precisa estar disponível, não arquivado, tipo residencial.
 * - Caução = 1 mês de aluguel; primeiro aluguel = 1 período. Ambos pagos
 *   da conta do NPC para a conta do locador, na mesma transação.
 * - requestId determinístico protege retries/restarts.
 * - Não cria imóvel, dinheiro nem crédito: movimenta saldos existentes.
 */
export function contratarLocacaoNpcNaTx(
  tx: Tx,
  campaignId: string,
  characterId: string,
  mundoMs: number,
): ResultadoLocacaoNpc {
  const [npc] = tx.select({
    id: characters.id,
    isNpc: characters.isNpc,
    status: characters.status,
    residencePropertyId: characters.residencePropertyId,
    data: characters.data,
  }).from(characters).where(and(
    eq(characters.id, characterId),
    eq(characters.campaignId, campaignId),
  )).limit(1).all();
  if (!npc || !npc.isNpc || !["aprovada", "reaberta"].includes(npc.status)) {
    return { contratado: false, motivo: "sem_conta_npc" };
  }
  // NPC já tem vínculo residencial ativo: não celebra novo contrato.
  if (npc.residencePropertyId) {
    return { contratado: false, motivo: "contrato_existente", propertyId: npc.residencePropertyId };
  }

  // Valida a conta do NPC: exatamente uma, com opt-in, não cartão de crédito.
  const contasNpc = tx.select().from(financialAccounts).where(and(
    eq(financialAccounts.campaignId, campaignId),
    eq(financialAccounts.characterId, characterId),
  )).all().filter((conta) =>
    (conta.data !== null && typeof conta.data === "object" && !Array.isArray(conta.data)
      ? (conta.data as Record<string, unknown>).npcAutonomia === true
      : false) && conta.type !== "cartao_credito");
  if (contasNpc.length !== 1) {
    return { contratado: false, motivo: contasNpc.length > 1 ? "sem_conta_npc" : "sem_optin" };
  }
  const contaNpc = contasNpc[0];

  // Encontra um imóvel residencial disponível, não arquivado, sem ocupante.
  const candidatos = tx.select({
    propriedade: properties,
    placeId: worldPlaces.id,
  }).from(properties).innerJoin(worldPlaces, and(
    eq(worldPlaces.id, properties.worldPlaceId),
    eq(worldPlaces.campaignId, campaignId),
    eq(worldPlaces.arquivado, false),
  )).where(and(
    eq(properties.campaignId, campaignId),
    eq(properties.status, "disponivel"),
    isNull(properties.occupantCharacterId),
  )).orderBy(properties.id).limit(1).all()
    .filter((linha) =>
      linha.propriedade.tipo === "casa" || linha.propriedade.tipo === "apartamento");

  if (candidatos.length === 0) {
    return { contratado: false, motivo: "sem_imovel_disponivel" };
  }

  const prop = candidatos[0].propriedade;
  const aluguelCents = prop.aluguelCents;
  const periodicidade = prop.aluguelPeriodicidade ?? "mensal";
  const caucaoCents = aluguelCents ?? 0; // caução = 1 mês de aluguel
  const primeiroAluguelCents = aluguelCents ?? 0;
  const totalCents = caucaoCents + primeiroAluguelCents;

  // Encontra a conta do locador (titular do imóvel).
  let locadorId: string | null = null;
  let locadorNome: string | null = null;
  if (prop.characterId) {
    locadorId = prop.characterId;
    const [locador] = tx.select({ name: characters.name }).from(characters).where(and(
      eq(characters.id, prop.characterId),
      eq(characters.campaignId, campaignId),
    )).limit(1).all();
    locadorNome = locador?.name ?? null;
  } else if (prop.companyId) {
    const [empresa] = tx.select({ name: companies.name }).from(companies).where(and(
      eq(companies.id, prop.companyId),
      eq(companies.campaignId, campaignId),
    )).limit(1).all();
    locadorNome = empresa?.name ?? null;
    // Para imóvel de empresa, a conta credora é a conta da empresa.
  }

  let contasLocador: (typeof financialAccounts.$inferSelect)[];
  if (prop.characterId) {
    contasLocador = tx.select().from(financialAccounts).where(and(
      eq(financialAccounts.campaignId, campaignId),
      eq(financialAccounts.characterId, prop.characterId),
    )).all().filter((conta) => conta.type !== "cartao_credito");
  } else if (prop.companyId) {
    contasLocador = tx.select().from(financialAccounts).where(and(
      eq(financialAccounts.campaignId, campaignId),
      eq(financialAccounts.companyId, prop.companyId),
    )).all().filter((conta) => conta.type !== "cartao_credito");
  } else {
    contasLocador = [];
  }
  if (contasLocador.length !== 1) {
    return { contratado: false, motivo: "sem_locador" };
  }
  const contaLocador = contasLocador[0];
  if (contaNpc.currency !== contaLocador.currency) {
    return { contratado: false, motivo: "moeda_incompativel" };
  }

  // Verifica saldo suficiente para caução + primeiro aluguel.
  if (!Number.isSafeInteger(contaNpc.balanceCents) || contaNpc.balanceCents < totalCents) {
    return { contratado: false, motivo: "sem_saldo_para_caucao" };
  }

  // Idempotência: requestId estável por NPC + imóvel.
  const requestId = `npc-locacao:${campaignId}:${characterId}:${prop.id}`;
  const payloadHash = crypto.createHash("sha256")
    .update(JSON.stringify({ op: "npc_locacao_v1", campaignId, characterId, propertyId: prop.id }))
    .digest("hex");

  const [pedidoExistente] = tx.select().from(propertyRequests).where(and(
    eq(propertyRequests.campaignId, campaignId),
    eq(propertyRequests.requestId, requestId),
  )).limit(1).all();
  if (pedidoExistente) {
    return { contratado: pedidoExistente.propertyId === prop.id, motivo: "contratado", propertyId: prop.id };
  }

  const agora = new Date();
  const casasDecimais = 2;

  // --- Perna 1: caução (NPC → locador) ---
  const antesCaucao = contaNpc.balanceCents;
  const depoisCaucao = antesCaucao - caucaoCents;
  tx.update(financialAccounts).set({
    balanceCents: depoisCaucao, updatedAt: agora,
  }).where(and(
    eq(financialAccounts.id, contaNpc.id),
    eq(financialAccounts.balanceCents, antesCaucao),
  )).run();
  tx.insert(moneyTransactions).values({
    id: crypto.randomUUID(),
    characterId: contaNpc.characterId,
    shopId: contaNpc.shopId,
    companyId: contaNpc.companyId,
    territoryId: contaNpc.territoryId,
    campaignId,
    kind: "imovel_caucao",
    amount: caucaoCents / (10 ** casasDecimais),
    currency: contaNpc.currency,
    account: contaNpc.type,
    accountId: contaNpc.id,
    amountCents: -caucaoCents,
    balanceBeforeCents: antesCaucao,
    balanceAfterCents: depoisCaucao,
    counterparty: locadorNome ?? "Locador",
    description: `Caução do imóvel ${prop.id}`,
    requestId: `${requestId}:caucao`,
    createdBy: null,
    createdAt: agora,
  }).run();

  // --- Perna 2: primeiro aluguel (NPC → locador) ---
  const antesAluguel = contaNpc.balanceCents - caucaoCents;
  const depoisAluguel = antesAluguel - primeiroAluguelCents;
  tx.update(financialAccounts).set({
    balanceCents: depoisAluguel, updatedAt: agora,
  }).where(and(
    eq(financialAccounts.id, contaNpc.id),
    eq(financialAccounts.balanceCents, antesAluguel),
  )).run();
  tx.insert(moneyTransactions).values({
    id: crypto.randomUUID(),
    characterId: contaNpc.characterId,
    shopId: contaNpc.shopId,
    companyId: contaNpc.companyId,
    territoryId: contaNpc.territoryId,
    campaignId,
    kind: "imovel_aluguel",
    amount: primeiroAluguelCents / (10 ** casasDecimais),
    currency: contaNpc.currency,
    account: contaNpc.type,
    accountId: contaNpc.id,
    amountCents: -primeiroAluguelCents,
    balanceBeforeCents: antesAluguel,
    balanceAfterCents: depoisAluguel,
    counterparty: locadorNome ?? "Locador",
    description: `Primeiro aluguel do imóvel ${prop.id}, período 1`,
    requestId: `${requestId}:aluguel`,
    createdBy: null,
    createdAt: agora,
  }).run();

  // --- Crédito ao locador (caução + primeiro aluguel) ---
  const antesLocador = contaLocador.balanceCents;
  const depoisLocador = antesLocador + totalCents;
  tx.update(financialAccounts).set({
    balanceCents: depoisLocador, updatedAt: agora,
  }).where(and(
    eq(financialAccounts.id, contaLocador.id),
    eq(financialAccounts.balanceCents, antesLocador),
  )).run();
  tx.insert(moneyTransactions).values({
    id: crypto.randomUUID(),
    characterId: contaLocador.characterId,
    shopId: contaLocador.shopId,
    companyId: contaLocador.companyId,
    territoryId: contaLocador.territoryId,
    campaignId,
    kind: "imovel_aluguel",
    amount: totalCents / (10 ** casasDecimais),
    currency: contaLocador.currency,
    account: contaLocador.type,
    accountId: contaLocador.id,
    amountCents: totalCents,
    balanceBeforeCents: antesLocador,
    balanceAfterCents: depoisLocador,
    counterparty: `NPC: ${characterId}`,
    description: `Recebimento de caução e primeiro aluguel do imóvel ${prop.id}`,
    requestId: `${requestId}:credito_locador`,
    createdBy: null,
    createdAt: agora,
  }).run();

  // --- Atualiza o imóvel: status alugado, ocupante, termos ---
  tx.update(properties).set({
    occupantCharacterId: characterId,
    aluguelCents,
    aluguelPeriodicidade: periodicidade,
    status: "alugado",
    updatedAt: agora,
  }).where(and(eq(properties.id, prop.id))).run();

  // --- Atualiza o NPC: residencePropertyId ---
  tx.update(characters).set({
    residencePropertyId: prop.id,
    updatedAt: agora,
  }).where(and(
    eq(characters.id, characterId),
    eq(characters.campaignId, campaignId),
    isNull(characters.residencePropertyId),
  )).run();

  // --- Grava o pedido de imóvel para idempotência ---
  tx.insert(propertyRequests).values({
    campaignId,
    requestId,
    propertyId: prop.id,
    op: "locar",
    payloadHash,
    createdAt: agora,
  }).run();

  // --- Auditoria do evento civil ---
  registrarEventoCivil(tx, {
    campaignId, atorId: null, characterId,
    acao: "imovel.locar", entidade: "property", entidadeId: prop.id,
    antes: { status: "disponivel", occupantCharacterId: null },
    depois: {
      status: "alugado",
      occupantCharacterId: characterId,
      aluguelCents,
      aluguelPeriodicidade: periodicidade,
      origem: "locacao_autonoma_npc",
    },
  });
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
    action: "npc.moradia_definida",
    detail: {
      characterId, propertyId: prop.id, requestId, mundoMs,
      origem: "locacao_autonoma_npc",
      caucaoCents, primeiroAluguelCents, totalCents,
      deslocamentoRealizado: false,
    },
    createdAt: new Date(),
  }).run();

  return {
    contratado: true,
    motivo: "contratado",
    propertyId: prop.id,
    caucaoCents,
    primeiroAluguelCents,
  };
}
