// D1 (#286, contrato TG 07:14): helpers do domínio veicular comercial —
// dono polimórfico (owner_type/owner_id + characterId legado), contas
// por titular, cobrança ledger, combustível e locação vigente.
// Tudo validado NaTx; nunca confia em owner declarado pelo cliente.
import { and, eq } from "drizzle-orm";
import {
  characters, companies, companyManagers, financialAccounts,
  vehicleRentals, vehicles,
} from "../db/schema.js";
import { contaCorrentePersonagemNaTx, contaDebitoEmpresaNaTx, pernaFolha, type Tx } from "./folha.js";
import type { MembershipInfo } from "./permissoes.js";

export type VehicleRow = typeof vehicles.$inferSelect;
export type RentalRow = typeof vehicleRentals.$inferSelect;
export type ContaRow = typeof financialAccounts.$inferSelect;

export type DonoVeiculo = { tipo: "personagem" | "empresa"; id: string };

/** Dono efetivo do veículo: owner_type/owner_id quando presente;
 *  fallback characterId (linhas legadas pré-D1 = sempre personagem). */
export function donoVeiculoNaTx(v: VehicleRow): DonoVeiculo | null {
  if (v.ownerType === "empresa" && v.ownerId) return { tipo: "empresa", id: v.ownerId };
  if (v.ownerType === "personagem" && v.ownerId) return { tipo: "personagem", id: v.ownerId };
  if (v.characterId) return { tipo: "personagem", id: v.characterId };
  return null;
}

/** Locatário vigente = data.locatario_atual (uso cedido por locação). */
export function locatarioAtualNaTx(v: VehicleRow): string | null {
  const d = (v.data ?? {}) as Record<string, unknown>;
  return typeof d.locatario_atual === "string" ? d.locatario_atual : null;
}

/** Titularidade para MUTAÇÕES de domínio (vender/abastecer/
 *  manutencao/estacionar): mestre | dono do veículo
 *  (personagem da própria membership / gestor da empresa dona).
 *  Locatário NÃO muta o bem — só usa (NAV). */
export function gestorVeiculoNaTx(
  tx: Tx, campaignId: string, membership: MembershipInfo, v: VehicleRow,
): boolean {
  if (membership.role === "mestre") return true;
  const dono = donoVeiculoNaTx(v);
  if (!dono) return false;
  if (dono.tipo === "personagem") {
    const [ch] = tx.select({ membershipId: characters.membershipId }).from(characters)
      .where(and(eq(characters.id, dono.id), eq(characters.campaignId, campaignId))).limit(1).all();
    return ch?.membershipId === membership.id;
  }
  return !!tx.select({ id: companyManagers.id }).from(companyManagers)
    .where(and(eq(companyManagers.companyId, dono.id), eq(companyManagers.campaignId, campaignId),
      eq(companyManagers.membershipId, membership.id))).limit(1).all()[0];
}

/** Titularidade para USO do veículo (deslocamento/condução):
 *  dono OU locatário vigente. */
export function usuarioVeiculoNaTx(
  tx: Tx, campaignId: string, membership: MembershipInfo, v: VehicleRow,
): boolean {
  if (gestorVeiculoNaTx(tx, campaignId, membership, v)) return true;
  const loc = locatarioAtualNaTx(v);
  if (!loc) return false;
  const [ch] = tx.select({ membershipId: characters.membershipId }).from(characters)
    .where(and(eq(characters.id, loc), eq(characters.campaignId, campaignId))).limit(1).all();
  return ch?.membershipId === membership.id;
}

/** Conta do titular para RECEBER pagamento (crédito):
 *  personagem → conta corrente on-demand; empresa → conta única ou
 *  criada on-demand; shop → caixa (papel) ou única. */
export function contaRecebedoraNaTx(
  tx: Tx, campaignId: string,
  titular: { characterId?: string; companyId?: string; shopId?: string; nome?: string },
): ContaRow | "sem_conta" | "ambigua" {
  const agora = new Date();
  const criar = (extra: Partial<typeof financialAccounts.$inferInsert>) => {
    const id = crypto.randomUUID();
    tx.insert(financialAccounts).values({
      id, campaignId, type: "banco",
      name: titular.nome ?? "Conta", currency: "BRL", balanceCents: 0,
      data: {}, createdAt: agora, updatedAt: agora,
      ...extra,
    }).run();
    return tx.select().from(financialAccounts).where(eq(financialAccounts.id, id)).get()!;
  };
  if (titular.characterId) {
    const r = contaCorrentePersonagemNaTx(tx, campaignId, titular.characterId);
    return r === "conta_ambigua" ? "ambigua" : r;
  }
  if (titular.companyId) {
    const r = contaDebitoEmpresaNaTx(tx, campaignId, titular.companyId);
    if (r === "sem_conta") return criar({ companyId: titular.companyId, name: titular.nome ?? "Conta da empresa" });
    return r === "ambigua" ? "ambigua" : r;
  }
  if (titular.shopId) {
    const contas = tx.select().from(financialAccounts)
      .where(and(eq(financialAccounts.campaignId, campaignId), eq(financialAccounts.shopId, titular.shopId))).all();
    const caixa = contas.find((c) => (c.data as Record<string, unknown> | null)?.papel === "caixa");
    if (caixa) return caixa;
    if (contas.length === 1) return contas[0];
    if (contas.length > 1) return "ambigua";
    return criar({ shopId: titular.shopId, name: titular.nome ?? "Caixa da loja", data: { papel: "caixa" } });
  }
  return "sem_conta";
}

/** Débito+crédito atômico via ledger (pernaFolha): tudo-ou-nada com
 *  checagem de saldo do pagador. `sufixo` diferencia operações do
 *  mesmo requestId base (:out/:in). */
export function cobrarNaTx(
  tx: Tx, campaignId: string,
  pagador: ContaRow, recebedor: ContaRow, amountCents: number,
  requestIdBase: string, kind: string, createdBy?: string | null,
) {
  if (amountCents <= 0) return;
  if (pagador.balanceCents < amountCents) {
    throw Object.assign(new Error("saldo_insuficiente"), { status: 422 });
  }
  pernaFolha(tx, pagador.id, campaignId, {
    kind, amountCents: -amountCents, requestId: `${requestIdBase}:out`,
    counterparty: recebedor.name, createdBy: createdBy ?? null,
  });
  pernaFolha(tx, recebedor.id, campaignId, {
    kind, amountCents, requestId: `${requestIdBase}:in`,
    counterparty: pagador.name, createdBy: createdBy ?? null,
  });
}

/** Combustível: nível em litros (data.fuel_level), tanque default
 *  50L (data.fuel_tank_litros), consumo L/km por data.consumo_por_km
 *  ou tabela por kind. */
export const CONSUMO_PADRAO_POR_KM: Record<string, number> = {
  carro: 0.08, moto: 0.04, caminhao: 0.25, onibus: 0.3,
  barco: 0.15, heli: 0.5, aviao: 1.2,
};

export function fuelLevelNaTx(v: VehicleRow): number {
  const d = (v.data ?? {}) as Record<string, unknown>;
  return typeof d.fuel_level === "number" ? d.fuel_level : 0;
}
export function fuelTankNaTx(v: VehicleRow): number {
  const d = (v.data ?? {}) as Record<string, unknown>;
  return typeof d.fuel_tank_litros === "number" && d.fuel_tank_litros > 0 ? d.fuel_tank_litros : 50;
}
export function consumoPorKmNaTx(v: VehicleRow): number {
  const d = (v.data ?? {}) as Record<string, unknown>;
  if (typeof d.consumo_por_km === "number" && d.consumo_por_km > 0) return d.consumo_por_km;
  return CONSUMO_PADRAO_POR_KM[v.kind ?? ""] ?? 0.1;
}

/** Registra consumo de uma viagem concluída: debita fuel_level
 *  (piso 0), acumula data.km e audita em data.ultimas_viagens
 *  (cap 20). Retorna {km, consumoLitros}. */
export function registrarConsumoViagemNaTx(
  tx: Tx, v: VehicleRow, km: number, pedidoId: string,
): { km: number; consumoLitros: number } {
  const d = (v.data ?? {}) as Record<string, unknown>;
  const consumo = Math.max(0, km) * consumoPorKmNaTx(v);
  const nivel = Math.max(0, fuelLevelNaTx(v) - consumo);
  const kmTotal = (typeof d.km === "number" ? d.km : 0) + Math.max(0, km);
  const ultimas = Array.isArray(d.ultimas_viagens) ? [...(d.ultimas_viagens as unknown[])] : [];
  ultimas.push({ pedidoId, km: Math.round(km * 100) / 100, consumoLitros: Math.round(consumo * 1000) / 1000 });
  tx.update(vehicles).set({
    data: { ...d, fuel_level: nivel, km: kmTotal, ultimas_viagens: ultimas.slice(-20) },
    updatedAt: new Date(),
  }).where(eq(vehicles.id, v.id)).run();
  return { km: Math.max(0, km), consumoLitros: consumo };
}

/** Contrato de locação aberto do veículo: status 'ativa' — o bem
 *  segue com o locatário até devolução/cancelamento explícita,
 *  mesmo após fim_mundo_ms (atraso não libera venda — o veículo
 *  físico continua fora da locadora). */
export function locacaoVigenteNaTx(
  tx: Tx, campaignId: string, vehicleId: string,
): RentalRow | null {
  return tx.select().from(vehicleRentals)
    .where(and(eq(vehicleRentals.campaignId, campaignId), eq(vehicleRentals.vehicleId, vehicleId),
      eq(vehicleRentals.status, "ativa")))
    .orderBy(vehicleRentals.createdAt).limit(1).all()[0] ?? null;
}
