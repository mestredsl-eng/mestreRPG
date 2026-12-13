// N-VIVO-4 (#522, contrato Dono 7668195244 + adendo TG 7677934959):
// resolução do local de trabalho do NPC a partir do vínculo REAL de
// emprego — employments(ativo) → companies(ativa) → shops(companyId,
// is_open) → world_places(shop_id, não arquivado, mesma campanha).
//
// Nada aqui inventa expediente, empresa ou lugar: os locais vêm do
// cadastro canônico (mesma cadeia que `auditar-lote-npc.mjs` usa para
// auditar vínculos) e o horário de funcionamento é o `shops.data.
// horario` canônico interpretado por `lojaAbertaEmMundo`.
import { and, asc, eq, inArray } from "drizzle-orm";
import { companies, employments, shops, worldPlaces } from "../db/schema.js";
import type { Tx } from "./titularidade.js";

export interface LocalTrabalhoNpc {
  placeId: string;
  shopId: string;
  /** `shops.data` bruto — entrada de `lojaAbertaEmMundo` (expediente). */
  shopData: unknown;
}

export interface TrabalhoAtivoNpc {
  employmentId: string;
  companyId: string;
  cargo: string;
  /** Locais de trabalho da empresa, ordenados por placeId —
   *  determinístico para escolha de destino/validação de presença. */
  locais: LocalTrabalhoNpc[];
}

interface LinhaLugarTrabalho {
  placeId: string;
  shopId: string;
  shopData: unknown;
}

/** Vínculos de emprego ATIVOS dos personagens informados, já com os
 *  locais de trabalho resolvidos. Uma query de employments + uma de
 *  lugares por página de candidatos — nunca varredura global.
 *  Emprego de empresa inativa/extinta ou sem loja aberta NÃO entra
 *  (empresa precisa estar ativa; local precisa de loja aberta). */
export function trabalhosAtivosNpcNaTx(
  tx: Tx, campaignId: string, characterIds: readonly string[],
): Map<string, TrabalhoAtivoNpc> {
  const mapa = new Map<string, TrabalhoAtivoNpc>();
  const ids = [...new Set(characterIds.filter(Boolean))];
  if (ids.length === 0) return mapa;

  const rows = tx.select({
    id: employments.id,
    characterId: employments.characterId,
    companyId: employments.companyId,
    cargo: employments.cargo,
    empresaStatus: companies.status,
  }).from(employments)
    .innerJoin(companies, and(
      eq(employments.companyId, companies.id),
      eq(companies.campaignId, campaignId),
    ))
    .where(and(
      eq(employments.campaignId, campaignId),
      eq(employments.status, "ativo"),
      inArray(employments.characterId, ids),
    ))
    .orderBy(asc(employments.id)).all();

  // Primeiro vínculo ativo por personagem (ordem estável por id) —
  // determinístico quando há mais de uma empresa.
  const porPersonagem = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    if (r.empresaStatus !== "ativo") continue;
    if (!porPersonagem.has(r.characterId)) porPersonagem.set(r.characterId, r);
  }
  if (porPersonagem.size === 0) return mapa;

  const companyIds = [...new Set([...porPersonagem.values()].map((r) => r.companyId))];
  const lugares = tx.select({
    placeId: worldPlaces.id,
    shopId: shops.id,
    shopData: shops.data,
    companyId: shops.companyId,
  }).from(worldPlaces)
    .innerJoin(shops, and(
      eq(worldPlaces.shopId, shops.id),
      eq(shops.campaignId, campaignId),
      eq(shops.isOpen, true),
    ))
    .where(and(
      eq(worldPlaces.campaignId, campaignId),
      eq(worldPlaces.arquivado, false),
      inArray(shops.companyId, companyIds),
    ))
    .orderBy(asc(worldPlaces.id)).all() as unknown as (LinhaLugarTrabalho & { companyId: string | null })[];

  const locaisPorEmpresa = new Map<string, LocalTrabalhoNpc[]>();
  for (const l of lugares) {
    if (!l.companyId || !l.shopId) continue;
    const arr = locaisPorEmpresa.get(l.companyId) ?? [];
    arr.push({ placeId: l.placeId, shopId: l.shopId, shopData: l.shopData });
    locaisPorEmpresa.set(l.companyId, arr);
  }

  for (const [charId, emp] of porPersonagem) {
    mapa.set(charId, {
      employmentId: emp.id,
      companyId: emp.companyId,
      cargo: emp.cargo,
      locais: locaisPorEmpresa.get(emp.companyId) ?? [],
    });
  }
  return mapa;
}
