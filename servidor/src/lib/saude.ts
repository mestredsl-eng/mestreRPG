// C-V1 (#411, contrato contratos-I): saúde diegética — atendimento
// via bookings F1 em world_place de saúde (farmácia/hospital/
// clínica/posto/UBS…), prontuário mínimo em bookings.dados.saude
// (diagnostico|tratamento|status aberto→concluido|cronico), sigilo
// por dadosRestritos (já implementado no F1 — nunca projetado a
// terceiros), cobrança via contaPagadoraNaTx/pernaFolha na conclusão.
// DECISÃO PAI: zero migration — o contrato prefere reuso de
// procedures+ledger e bookings já carrega agendamento, titularidade,
// dadosRestritos, atendenteId e dados JSON "p/ saúde/jazigo".
// Sem triagem automática na V1; NPC-médico = employment ativo na
// empresa do place (mesmo padrão J1/F9g-2).
import { and, eq, isNotNull } from "drizzle-orm";
import {
  bookings, characters, companies, emergencyCalls, employments,
  financialAccounts, placeTypes, shops, worldPlaces,
} from "../db/schema.js";
import type { Tx } from "./folha.js";

export const STATUS_SAUDE = ["aberto", "concluido", "cronico"] as const;

// Vocabulário de place de saúde (V1): tipo livre do world_places +
// nome + place_type — qualquer um que bata marca o lugar como
// unidade de saúde para o domínio saude.*.
const TERMOS_SAUDE = [
  "farmacia", "farmácia", "hospital", "clinica", "clínica",
  "posto", "ubs", "upae", "saude", "saúde", "medico", "médico",
  "odontolog", "psicolog", "veterinari",
];

function textoSaude(...partes: (string | null | undefined)[]): boolean {
  const blob = partes.filter(Boolean).join(" ").toLowerCase();
  return TERMOS_SAUDE.some((t) => blob.includes(t));
}

export interface SaudeBookingData {
  diagnostico?: string;
  tratamento?: string;
  status?: string;
  custo_cents?: number | null;
  concluido_em_mundo_ms?: number;
  concluido_por?: string; // atorId (user) ou 'npc:<employmentId>'
  criado_em_mundo_ms?: number;
  // C-V1 ponte emergência (adjudicação TG 7362279760): registros
  // gerados de emergency_calls tipo='medica' resolvidas.
  origem?: "emergencia";
  ref_call_id?: string;
}

/** C-V1 ponte emergência→prontuário (adjudicação TG 7362279760):
 *  toda emergency_calls 'resolvido' tipo='medica' com chamador gera
 *  registro de prontuário — representado como booking 'realizada'
 *  em world_place com dados.saude{origem:'emergencia',ref_call_id}
 *  (prontuário C-V1 = bookings, zero migration). Idempotente por
 *  requestId determinístico 'emergencia-prontuario:{callId}':
 *  backfill lazy — chamadas históricas resolvidas são cobertas na
 *  primeira passada do hook do relógio (e no GET /prontuario). */
export function materializarProntuariosEmergenciaNaTx(tx: Tx, campaignId: string) {
  const calls = tx.select().from(emergencyCalls).where(and(
    eq(emergencyCalls.campaignId, campaignId),
    eq(emergencyCalls.status, "resolvido"),
    eq(emergencyCalls.tipo, "medica"),
    isNotNull(emergencyCalls.characterId),
  )).all();
  for (const call of calls) {
    const requestId = `emergencia-prontuario:${call.id}`;
    const existe = tx.select({ id: bookings.id }).from(bookings)
      .where(and(eq(bookings.campaignId, campaignId), eq(bookings.requestId, requestId))).get();
    if (existe) continue;
    const fim = call.fimMundoMs ?? call.abertoMundoMs;
    const agora = new Date();
    tx.insert(bookings).values({
      id: crypto.randomUUID(), campaignId,
      requestId, payloadHash: null,
      resourceType: "world_place", resourceId: call.placeId,
      resourceLabel: "Atendimento de emergência",
      customerType: "personagem", customerId: call.characterId!,
      vagas: 1, capacidade: null,
      startMundoMs: call.abertoMundoMs, endMundoMs: Math.max(fim, call.abertoMundoMs),
      status: "realizada",
      precoCentavos: null, sinalCentavos: null,
      pagoCentavos: 0, politicaCancelamento: null,
      dadosRestritos: true,
      dados: {
        saude: {
          diagnostico: "Atendimento de emergência — chamado médico",
          tratamento: call.descricao ?? null,
          status: "concluido",
          origem: "emergencia",
          ref_call_id: call.id,
          custo_cents: call.custoCents ?? null,
          criado_em_mundo_ms: call.abertoMundoMs,
          concluido_em_mundo_ms: fim,
          concluido_por: "sistema:emergencia",
        },
      },
      atendenteId: null, createdAt: agora, updatedAt: agora,
    }).run();
  }
}

/** Place é unidade de saúde? Devolve a row ou null. */
export function placeSaudeNaTx(
  tx: Tx, campaignId: string, placeId: string,
): typeof worldPlaces.$inferSelect | null {
  const p = tx.select().from(worldPlaces)
    .where(and(eq(worldPlaces.id, placeId), eq(worldPlaces.campaignId, campaignId))).get();
  if (!p || p.arquivado) return null;
  let placeTypeNome: string | null = null;
  if (p.placeTypeId != null) {
    placeTypeNome = tx.select({ nome: placeTypes.nome }).from(placeTypes)
      .where(eq(placeTypes.id, p.placeTypeId)).get()?.nome ?? null;
  }
  const dados = (p.data ?? {}) as Record<string, unknown>;
  if (dados.unidade_saude === true) return p;
  if (textoSaude(p.tipo, p.nome, placeTypeNome)) return p;
  return null;
}

/** Dados.saude do booking (prontuário) — null quando não é
 *  atendimento de saúde. */
export function saudeDoBooking(b: typeof bookings.$inferSelect): SaudeBookingData | null {
  const dados = (b.dados ?? null) as Record<string, unknown> | null;
  const s = dados?.saude;
  return s && typeof s === "object" ? (s as SaudeBookingData) : null;
}

/** Empresa dona do place de saúde: place.shopId → shops.companyId.
 *  NULL quando o lugar não tem empresa vinculada (saúde pública). */
export function empresaDoPlaceNaTx(
  tx: Tx, campaignId: string, place: typeof worldPlaces.$inferSelect,
): typeof companies.$inferSelect | null {
  if (!place.shopId) return null;
  const shop = tx.select().from(shops)
    .where(and(eq(shops.id, place.shopId), eq(shops.campaignId, campaignId))).get();
  if (!shop?.companyId) return null;
  return tx.select().from(companies)
    .where(and(eq(companies.id, shop.companyId), eq(companies.campaignId, campaignId))).get() ?? null;
}

/** Atendente autorizado a concluir o atendimento: mestre OU membro
 *  com employment ATIVO na empresa dona do place (NPC-atendente é
 *  o employment designado no booking — a conclusão humana/gestora
 *  segue a titularidade da empresa). Place sem empresa → só mestre. */
export function podeAtenderSaudeNaTx(
  tx: Tx, campaignId: string, place: typeof worldPlaces.$inferSelect,
  membershipId: string | null, isMestre: boolean,
): boolean {
  if (isMestre) return true;
  if (!membershipId) return false;
  const empresa = empresaDoPlaceNaTx(tx, campaignId, place);
  if (!empresa) return false;
  return !!tx.select({ id: employments.id }).from(employments)
    .innerJoin(characters, eq(employments.characterId, characters.id))
    .where(and(
      eq(employments.campaignId, campaignId),
      eq(employments.companyId, empresa.id),
      eq(employments.status, "ativo"),
      eq(characters.membershipId, membershipId),
      eq(characters.campaignId, campaignId),
    )).get();
}

/** Conta de destino da cobrança de saúde: conta da empresa dona do
 *  place (primeira 'banco'/'caixa') → senão erário tesouraria do
 *  território do place → null (fail-closed, 422 na rota). */
export function contaDestinoSaudeNaTx(
  tx: Tx, campaignId: string, place: typeof worldPlaces.$inferSelect,
): typeof financialAccounts.$inferSelect | null {
  const empresa = empresaDoPlaceNaTx(tx, campaignId, place);
  if (empresa) {
    const conta = tx.select().from(financialAccounts).where(and(
      eq(financialAccounts.campaignId, campaignId),
      eq(financialAccounts.companyId, empresa.id),
    )).all()[0];
    if (conta) return conta;
  }
  if (place.territoryId) {
    const erario = tx.select().from(financialAccounts).where(and(
      eq(financialAccounts.campaignId, campaignId),
      eq(financialAccounts.territoryId, place.territoryId),
      eq(financialAccounts.type, "tesouraria"),
    )).get();
    if (erario) return erario;
  }
  return null;
}

/** Conta pagadora do paciente — mesmo padrão bookings F1:
 *  explícita validada OU única conta do titular; ambígua →
 *  fail-closed. customerType personagem|empresa (V1: personagem). */
export function contaPagadoraSaudeNaTx(
  tx: Tx, campaignId: string, customerType: string, customerId: string,
  contaId?: string,
): typeof financialAccounts.$inferSelect | "sem_conta" | "pagador_invalido" | "pagador_ambiguo" {
  const contas = customerType === "personagem"
    ? tx.select().from(financialAccounts)
        .where(and(eq(financialAccounts.campaignId, campaignId), eq(financialAccounts.characterId, customerId))).all()
    : tx.select().from(financialAccounts)
        .where(and(eq(financialAccounts.campaignId, campaignId), eq(financialAccounts.companyId, customerId))).all();
  if (contaId) {
    const c = contas.find((x) => x.id === contaId);
    return c ?? "pagador_invalido";
  }
  if (!contas.length) return "sem_conta";
  if (contas.length === 1) return contas[0];
  return "pagador_ambiguo";
}
