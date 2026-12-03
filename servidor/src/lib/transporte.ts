// C-T2 (#411, contrato contratos-iii 7361619933): transporte público
// e carga — fecha a linha transporte (F9g app-corridas + público/
// agendado + carga). Ônibus = bookings F1 resourceType
// 'transit_route' (lotação pela capacidade da rota, overlap canônico,
// tarifa default = tarifa_cents da rota, destino default = erário do
// território da origem). Frete = freight_jobs análogo a ride_requests
// sem passageiro: aceite com titularidade+habilitação+veículo
// autorizado (régua F9g-2), entrega materializada no relógio por
// distância×mundo_km_diametro, pagamento contratante→motorista
// integral na entrega (fail-soft → cobranca_pendente).
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  campaigns, characters, companies, employments, freightJobs,
  transitRoutes, worldPlaces,
} from "../db/schema.js";
import { contaCorrentePersonagemNaTx, pernaFolha, type Tx } from "./folha.js";
import { kmEstimadoNaTx } from "./corridas.js";

export const TIPOS_ROTA = ["onibus", "trem", "barco", "aviao"] as const;
export const CARGA_TIPOS = ["mercadoria", "equipamento", "pessoa", "outro"] as const;
export const STATUS_FRETE_ATIVOS = ["aberta", "aceita", "em_transito"] as const;
export const STATUS_FRETE_FINAIS = ["entregue", "cancelada"] as const;

const DIAMETRO_PADRAO_KM = 20;
const VELOCIDADE_FRETE_PADRAO_KMH = 40;

type FreteRow = typeof freightJobs.$inferSelect;
type RotaRow = typeof transitRoutes.$inferSelect;

export function campanhaDataTransporteNaTx(tx: Tx, campaignId: string): Record<string, unknown> {
  const c = tx.select({ data: campaigns.settings }).from(campaigns)
    .where(eq(campaigns.id, campaignId)).get();
  return ((c?.data ?? {}) as Record<string, unknown>).transporte as Record<string, unknown> ?? {};
}

/** Velocidade média do frete (km/h de mundo) — settings
 *  campaign.data.transporte.velocidade_kmh, default 40. */
export function velocidadeFreteKmhNaTx(tx: Tx, campaignId: string): number {
  const v = campanhaDataTransporteNaTx(tx, campaignId).velocidade_kmh;
  return typeof v === "number" && v > 0 ? v : VELOCIDADE_FRETE_PADRAO_KMH;
}

/** Duração estimada do frete em mundo_ms: km euclid×diametro ÷
 *  velocidade (mesma régua F9g — nunca inventa rota viária). */
export function duracaoFreteMsNaTx(
  tx: Tx, campaignId: string, origemId: string, destinoId: string,
): { km: number; duracaoMs: number } | null {
  const km = kmEstimadoNaTx(tx, campaignId, origemId, destinoId);
  if (km == null) return null;
  const vel = velocidadeFreteKmhNaTx(tx, campaignId);
  return { km, duracaoMs: Math.round((km / vel) * 3600000) };
}

/** Transição válida do frete (V1): aberta→aceita→em_transito→
 *  entregue|cancelada; cancelamento permitido até em_transito.
 *  Devolve status ou null. */
export function proximaTransicaoFrete(atual: string, verbo: string): string | null {
  const mapa: Record<string, Record<string, string>> = {
    aberta: { aceitar: "aceita", cancelar: "cancelada" },
    aceita: { iniciar: "em_transito", cancelar: "cancelada" },
    em_transito: { entregar: "entregue", cancelar: "cancelada" },
  };
  return mapa[atual]?.[verbo] ?? null;
}

/** Motorista NPC de frota disponível para frete: is_npc + employment
 *  ATIVO em empresa companies.data.app_transporte===true + nenhuma
 *  carga em status ativo designada. Seleção determinística por
 *  employment.createdAt, character.id (padrão motoristaNpcDisponivelNaTx). */
export function motoristaFrotaDisponivelNaTx(
  tx: Tx, campaignId: string, excetoFreteId?: string,
): typeof characters.$inferSelect | null {
  const frota = tx.select().from(companies).where(and(
    eq(companies.campaignId, campaignId), eq(companies.status, "ativo"),
  )).all().filter((c) => {
    const d = (c.data ?? {}) as Record<string, unknown>;
    return d.app_transporte === true;
  }).map((c) => c.id);
  if (!frota.length) return null;
  const rows = tx.select({ character: characters, empCreated: employments.createdAt })
    .from(employments)
    .innerJoin(characters, eq(characters.id, employments.characterId))
    .where(and(
      eq(employments.campaignId, campaignId),
      inArray(employments.companyId, frota),
      eq(employments.status, "ativo"),
      eq(characters.campaignId, campaignId),
      eq(characters.isNpc, true),
    )).all()
    .sort((x, y) => (x.empCreated?.getTime() ?? 0) - (y.empCreated?.getTime() ?? 0) || x.character.id.localeCompare(y.character.id));
  for (const r of rows) {
    const ocupada = tx.select({ id: freightJobs.id }).from(freightJobs)
      .where(and(
        eq(freightJobs.campaignId, campaignId),
        eq(freightJobs.driverCharacterId, r.character.id),
        inArray(freightJobs.status, [...STATUS_FRETE_ATIVOS]),
        ...(excetoFreteId ? [sql`${freightJobs.id} != ${excetoFreteId}`] : []),
      )).limit(1).all()[0];
    if (!ocupada) return r.character;
  }
  return null;
}

/** Veículo autorizado do motorista-jogador — MESMA régua F9g-2 E3:
 *  próprio (vehicles.characterId) + locação vigente. Reexporta o
 *  helper canônico para não duplicar a regra. */
export { veiculosElegiveisMotoristaNaTx } from "./corridas.js";

/** Pagamento da entrega: contratante→motorista integral (sem
 *  plataforma/comissão — contrato C-T2 não pinha split). Tudo ou
 *  nada: saldo insuficiente/conta ambígua → erro tipado (caller
 *  decide fail-soft no hook ou 422 na rota). contratante NULL
 *  (carga pública) → no-op. */
export function pagarFreteNaTx(
  tx: Tx, campaignId: string, frete: FreteRow,
  actorId: string | null, baseRequestId: string,
) {
  if (!frete.contratanteCharacterId || frete.recompensaCents <= 0) return;
  if (!frete.driverCharacterId) return;
  const contratante = contaCorrentePersonagemNaTx(tx, campaignId, frete.contratanteCharacterId);
  if (typeof contratante === "string") {
    throw Object.assign(new Error(contratante), { status: 422 });
  }
  if (contratante.balanceCents < frete.recompensaCents) {
    throw Object.assign(new Error("saldo_insuficiente"), { status: 422 });
  }
  const motorista = contaCorrentePersonagemNaTx(tx, campaignId, frete.driverCharacterId);
  if (typeof motorista === "string") {
    throw Object.assign(new Error(motorista), { status: 422 });
  }
  pernaFolha(tx, contratante.id, campaignId, {
    kind: "frete", amountCents: -frete.recompensaCents,
    requestId: `${baseRequestId}:frete:debito`, counterparty: motorista.id, createdBy: actorId,
  });
  pernaFolha(tx, motorista.id, campaignId, {
    kind: "frete", amountCents: frete.recompensaCents,
    requestId: `${baseRequestId}:frete:credito`, counterparty: contratante.id, createdBy: actorId,
  });
}

/** Pré-checagem da cobrança no hook do relógio — resolve contas e
 *  saldo SEM escrever pernas. false → caller marca
 *  cobranca_pendente (relógio nunca aborta por pobreza). */
function cobrancaFreteViavelNaTx(tx: Tx, campaignId: string, frete: FreteRow): boolean {
  if (!frete.contratanteCharacterId || frete.recompensaCents <= 0 || !frete.driverCharacterId) return true;
  const c = contaCorrentePersonagemNaTx(tx, campaignId, frete.contratanteCharacterId);
  if (typeof c === "string" || c.balanceCents < frete.recompensaCents) return false;
  const m = contaCorrentePersonagemNaTx(tx, campaignId, frete.driverCharacterId);
  return typeof m !== "string";
}

/** Materialização temporal no hook do relógio:
 *  - em_transito com fim_previsto_mundo_ms vencido → entregue +
 *    pagamento contratante→motorista (fail-soft: sem saldo/conta →
 *    cobranca_pendente, entrega nunca aborta);
 *  - aberta com janela de aceite vencida → cancelada? Contrato não
 *    pina expiração de frete — V1 sem expiração automática (aberta
 *    permanece até cancelamento). */
export function materializarFretesNaTx(
  tx: Tx, campaignId: string, mundoMs: number,
  emitir?: (evento: { acao: string; frete: FreteRow }) => void,
) {
  const vencidos = tx.select().from(freightJobs).where(and(
    eq(freightJobs.campaignId, campaignId),
    eq(freightJobs.status, "em_transito"),
  )).all().filter((f) => f.fimPrevistoMundoMs != null && mundoMs >= f.fimPrevistoMundoMs);
  for (const f of vencidos) {
    const d = (f.data ?? {}) as Record<string, unknown>;
    let data: Record<string, unknown> = d;
    if (d.cobranca_pendente !== true) {
      if (cobrancaFreteViavelNaTx(tx, campaignId, f)) {
        try {
          pagarFreteNaTx(tx, campaignId, f, null, `frete-hook:${f.id}`);
        } catch {
          data = { ...data, cobranca_pendente: true };
        }
      } else {
        data = { ...data, cobranca_pendente: true };
      }
    }
    const upd = tx.update(freightJobs).set({
      status: "entregue", endedMundoMs: mundoMs, data, updatedAt: new Date(),
    }).where(and(eq(freightJobs.id, f.id), eq(freightJobs.status, "em_transito"))).returning().all();
    for (const u of upd) emitir?.({ acao: "transporte.entregue", frete: u });
  }
}

/** Rota de trânsito válida para embarque: existe na campanha.
 *  Devolve a linha ou null. */
export function rotaNaTx(tx: Tx, campaignId: string, rotaId: string): RotaRow | null {
  return tx.select().from(transitRoutes)
    .where(and(eq(transitRoutes.id, rotaId), eq(transitRoutes.campaignId, campaignId))).get() ?? null;
}

/** Horários de partida da rota (mundo_ms ordenados). */
export function horariosRotaNaTx(rota: RotaRow): number[] {
  const h = rota.horariosMundoMs;
  return Array.isArray(h) ? h.filter((x): x is number => typeof x === "number").sort((a, b) => a - b) : [];
}

/** Lugares das pontas da rota/frete existem e não estão arquivados —
 *  used na criação (422 place_invalido). */
export function lugaresValidosNaTx(
  tx: Tx, campaignId: string, ids: string[],
): { ok: boolean; invalidos: string[] } {
  const rows = tx.select({ id: worldPlaces.id, arquivado: worldPlaces.arquivado })
    .from(worldPlaces)
    .where(and(eq(worldPlaces.campaignId, campaignId), inArray(worldPlaces.id, ids))).all();
  const ok = new Set(rows.filter((r) => !r.arquivado).map((r) => r.id));
  const invalidos = ids.filter((id) => !ok.has(id));
  return { ok: invalidos.length === 0, invalidos };
}

/** Território do lugar (para conta destino default do embarque). */
export function territorioDoLugarNaTx(tx: Tx, campaignId: string, placeId: string): string | null {
  const p = tx.select({ territoryId: worldPlaces.territoryId }).from(worldPlaces)
    .where(and(eq(worldPlaces.id, placeId), eq(worldPlaces.campaignId, campaignId))).get();
  return p?.territoryId ?? null;
}

export type { FreteRow, RotaRow };
