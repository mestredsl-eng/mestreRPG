// F9g corridas por aplicativo (#411, contrato TG 7357831709): motor
// server-side do app de transporte — plataforma-empresa, tarifa
// determinística, motorista NPC, máquina de estados e materialização
// temporal no hook do relógio. Tudo NaTx; dinheiro via pernaFolha.
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  campaigns, characters, companies, employments, financialAccounts,
  memberships, rideRequests, vehicleRentals, vehicles, worldPlaces,
} from "../db/schema.js";
import { contaCorrentePersonagemNaTx, pernaFolha, type Tx } from "./folha.js";
import { morteVigente } from "./morte.js";

export const STATUS_CORRIDA_ATIVOS = [
  "solicitada", "aceita", "a_caminho", "em_andamento",
] as const;
export const STATUS_CORRIDA_FINAIS = [
  "concluida", "cancelada_pelo_passageiro", "cancelada_pelo_motorista",
  "expirada", "no_show", "resolvida_pelo_mestre",
] as const;

const DIAMETRO_PADRAO_KM = 20;
const JANELA_ACEITE_PADRAO_MS = 15 * 60 * 1000;   // ~15min de mundo
const JANELA_EMBARQUE_PADRAO_MS = 30 * 60 * 1000; // ~30min de mundo

type RideRow = typeof rideRequests.$inferSelect;
type PlaceRow = typeof worldPlaces.$inferSelect;

export function campanhaDataNaTx(tx: Tx, campaignId: string): Record<string, unknown> {
  const c = tx.select({ data: campaigns.settings }).from(campaigns)
    .where(eq(campaigns.id, campaignId)).get();
  return (c?.data ?? {}) as Record<string, unknown>;
}

/** Empresa-plataforma do app: companies.data.app_transporte=true.
 *  Exatamente uma — ausente → 'ausente' (422), >1 → 'ambigua' (409).
 *  Conta da plataforma: financial_accounts.companyId (obrigatória —
 *  comissão nunca cai em erário nem conta implícita). */
export function plataformaNaTx(
  tx: Tx, campaignId: string,
): { company: typeof companies.$inferSelect; conta: typeof financialAccounts.$inferSelect } | "ausente" | "ambigua" | "sem_conta" {
  const rows = tx.select().from(companies).where(and(
    eq(companies.campaignId, campaignId), eq(companies.status, "ativo"),
  )).all().filter((c) => {
    const d = (c.data ?? {}) as Record<string, unknown>;
    return d.app_transporte === true;
  });
  if (!rows.length) return "ausente";
  if (rows.length > 1) return "ambigua";
  const company = rows[0];
  const conta = tx.select().from(financialAccounts).where(and(
    eq(financialAccounts.campaignId, campaignId),
    eq(financialAccounts.companyId, company.id),
  )).all();
  // Conta única exigida — múltiplas sem escolha explícita é ambígua
  // (mesma régua pagador_ambiguo do fiscal/bookings).
  if (!conta.length) return "sem_conta";
  if (conta.length > 1) return "ambigua";
  return { company, conta: conta[0] };
}

/** Parâmetros de tarifa: empresa.data.tarifa_app primeiro, fallback
 *  campaign.data.tarifa_app (pin TG 7357831709). */
export function tarifaParamsNaTx(tx: Tx, campaignId: string, company: typeof companies.$inferSelect) {
  const camp = campanhaDataNaTx(tx, campaignId);
  const emp = ((company.data ?? {}) as Record<string, unknown>).tarifa_app as Record<string, unknown> | undefined;
  const campTarifa = camp.tarifa_app as Record<string, unknown> | undefined;
  const src = (emp && typeof emp === "object") ? emp : (campTarifa ?? {});
  const num = (v: unknown, d: number) => (typeof v === "number" && v >= 0 ? v : d);
  return {
    baseCents: num(src.base_cents, 500),
    porKmCents: num(src.por_km_cents, 150),
    porMinCents: num(src.por_min_cents, 30),
    comissaoBp: num(src.comissao_bp, 2000), // 20% default
    cancelamentoBp: num(src.cancelamento_bp, 2000), // taxa cancelamento §6
    velocidadeKmh: num(src.velocidade_media_kmh, 30),
    janelaAceiteMs: num(src.janela_aceite_mundo_ms, JANELA_ACEITE_PADRAO_MS),
    janelaEmbarqueMs: num(src.janela_embarque_mundo_ms, JANELA_EMBARQUE_PADRAO_MS),
  };
}

/** Distância estimada: euclidiana em posX/posY [0,1] ×
 *  campaign.data.mundo_km_diametro (default 20). Qualquer ponta sem
 *  coordenada → null (rota devolve 422, nunca estima inventado). */
export function kmEstimadoNaTx(tx: Tx, campaignId: string, origemId: string, destinoId: string): number | null {
  const places = tx.select({ id: worldPlaces.id, posX: worldPlaces.posX, posY: worldPlaces.posY })
    .from(worldPlaces)
    .where(and(eq(worldPlaces.campaignId, campaignId), inArray(worldPlaces.id, [origemId, destinoId]))).all();
  const a = places.find((p) => p.id === origemId);
  const b = places.find((p) => p.id === destinoId);
  if (!a || !b || a.posX == null || a.posY == null || b.posX == null || b.posY == null) return null;
  const camp = campanhaDataNaTx(tx, campaignId);
  const dKm = typeof camp.mundo_km_diametro === "number" && camp.mundo_km_diametro > 0
    ? camp.mundo_km_diametro : DIAMETRO_PADRAO_KM;
  const dx = a.posX - b.posX, dy = a.posY - b.posY;
  return Math.sqrt(dx * dx + dy * dy) * dKm;
}

export function tarifaCentsNaTx(
  km: number, params: ReturnType<typeof tarifaParamsNaTx>,
): { tarifaCents: number; comissaoCents: number; minEstimado: number } {
  const minEstimado = params.velocidadeKmh > 0 ? (km / params.velocidadeKmh) * 60 : 0;
  const tarifaCents = Math.round(
    params.baseCents + km * params.porKmCents + minEstimado * params.porMinCents);
  const comissaoCents = Math.round(tarifaCents * params.comissaoBp / 10000);
  return { tarifaCents, comissaoCents, minEstimado };
}

/** Motorista NPC disponível: is_npc + employment ATIVO na empresa-
 *  plataforma + nenhuma corrida em status ativo designada a ele.
 *  Seleção determinística: employment.createdAt, character.id —
 *  mesmo padrão processarComoNpcNaTx, sem LLM. */
export function motoristasNpcDisponiveisNaTx(
  tx: Tx, campaignId: string, plataformaCompanyId: string,
  excetoRideId?: string, excetoCharacterId?: string, origemPlaceId?: string,
): (typeof characters.$inferSelect)[] {
  const rows = tx.select({ character: characters, employmentId: employments.id, empCreated: employments.createdAt })
    .from(employments)
    .innerJoin(characters, eq(characters.id, employments.characterId))
    .where(and(
      eq(employments.campaignId, campaignId),
      eq(employments.companyId, plataformaCompanyId),
      eq(employments.status, "ativo"),
      eq(characters.campaignId, campaignId),
      inArray(characters.status, ["aprovada", "reaberta"]),
      eq(characters.isNpc, true),
    )).all()
    .sort((x, y) => (x.empCreated?.getTime() ?? 0) - (y.empCreated?.getTime() ?? 0)
      || x.character.id.localeCompare(y.character.id));
  const disponiveis: (typeof characters.$inferSelect)[] = [];
  for (const r of rows) {
    if (excetoCharacterId && r.character.id === excetoCharacterId) continue;
    if (origemPlaceId && r.character.currentPlaceId !== origemPlaceId) continue;
    // Elegibilidade de motorista exige ficha ativa, viva e sem outra
    // viagem cotidiana pendente/em trânsito. Uma ficha que já está se
    // deslocando não pode ser escalada para uma segunda viagem simultânea.
    const dadosMotorista = (r.character.data ?? {}) as Record<string, unknown>;
    if (morteVigente(dadosMotorista) !== null) continue;
    const viagemMotorista = dadosMotorista.__viagem;
    if (viagemMotorista && typeof viagemMotorista === "object"
      && ["pendente", "em_transito"].includes(String((viagemMotorista as Record<string, unknown>).status))) continue;
    const ocupada = tx.select({ id: rideRequests.id }).from(rideRequests)
      .where(and(
        eq(rideRequests.campaignId, campaignId),
        eq(rideRequests.motoristaCharacterId, r.character.id),
        inArray(rideRequests.status, [...STATUS_CORRIDA_ATIVOS]),
        ...(excetoRideId ? [sql`${rideRequests.id} != ${excetoRideId}`] : []),
      )).limit(1).all()[0];
    if (!ocupada) disponiveis.push(r.character);
  }
  return disponiveis;
}

export function motoristaNpcDisponivelNaTx(
  tx: Tx, campaignId: string, plataformaCompanyId: string,
  excetoRideId?: string, excetoCharacterId?: string, origemPlaceId?: string,
): typeof characters.$inferSelect | null {
  return motoristasNpcDisponiveisNaTx(
    tx, campaignId, plataformaCompanyId, excetoRideId, excetoCharacterId, origemPlaceId,
  )[0] ?? null;
}

/** Passageiro = personagem do usuário. Sem id → resolve único
 *  personagem não-NPC, não-arquivado da membership ativa; ambíguo
 *  → null (rota devolve 422 personagem_ambiguo). Mestre pode passar
 *  qualquer characterId da campanha (revalidado pelo caller). */
export function passageiroDoUsuarioNaTx(
  tx: Tx, campaignId: string, userId: string, characterId?: string,
): typeof characters.$inferSelect | null {
  const rows = tx.select({ character: characters, role: memberships.role, memStatus: memberships.status })
    .from(characters)
    .innerJoin(memberships, eq(characters.membershipId, memberships.id))
    .where(and(
      eq(characters.campaignId, campaignId),
      eq(characters.isNpc, false),
      inArray(characters.status, ["aprovada", "reaberta"]),
      eq(memberships.campaignId, campaignId),
      eq(memberships.userId, userId),
      eq(memberships.status, "ativo"),
    )).all();
  if (characterId) {
    const hit = rows.find((r) => r.character.id === characterId);
    return hit ? hit.character : null;
  }
  return rows.length === 1 ? rows[0].character : null;
}

/** Veículos autorizados do motorista-jogador (F9g-2 §1-E3 + F9g-3a):
 *  próprio (`vehicles.characterId` = candidato — cobre owner_type
 *  'personagem' e legado NULL) + locação vigente (`vehicle_rentals`
 *  status='ativa', locatário = candidato, fim_mundo_ms > agora_mundo)
 *  + VEÍCULO DE EMPRESA (F9g-3a): owner_type='empresa' com owner_id
 *  = companyId onde o candidato tem `employments.status='ativo'` —
 *  threat model INTER: só entra se houver vínculo empregatício
 *  ATIVO na empresa dona NA HORA do aceite; veículo de empresa sem
 *  vínculo ou de empresa alheia nunca entra no conjunto. Veículo de
 *  terceiro fora do conjunto → caller rejeita 422
 *  veiculo_nao_autorizado. */
export function veiculosElegiveisMotoristaNaTx(
  tx: Tx, campaignId: string, characterId: string, mundoMs: number,
): Set<string> {
  const ids = new Set<string>();
  const proprios = tx.select({ id: vehicles.id }).from(vehicles)
    .where(and(eq(vehicles.campaignId, campaignId), eq(vehicles.characterId, characterId))).all();
  for (const v of proprios) ids.add(v.id);
  const locados = tx.select({ vehicleId: vehicleRentals.vehicleId }).from(vehicleRentals)
    .where(and(
      eq(vehicleRentals.campaignId, campaignId),
      eq(vehicleRentals.locatarioCharacterId, characterId),
      eq(vehicleRentals.status, "ativa"),
      sql`${vehicleRentals.fimMundoMs} > ${mundoMs}`,
    )).all();
  for (const r of locados) ids.add(r.vehicleId);
  // F9g-3a: frota da empresa — employment ATIVO do candidato na
  // empresa dona do veículo (owner_type='empresa', owner_id=companyId).
  const empresasVinculo = tx.select({ companyId: employments.companyId }).from(employments)
    .where(and(
      eq(employments.campaignId, campaignId),
      eq(employments.characterId, characterId),
      eq(employments.status, "ativo"),
    )).all().map((e) => e.companyId);
  if (empresasVinculo.length) {
    const frota = tx.select({ id: vehicles.id }).from(vehicles)
      .where(and(
        eq(vehicles.campaignId, campaignId),
        eq(vehicles.ownerType, "empresa"),
        inArray(vehicles.ownerId, empresasVinculo),
      )).all();
    for (const v of frota) ids.add(v.id);
  }
  return ids;
}

/** F9g-3c: presença/modo motorista — flag `characters.data.
 *  modo_motorista` (default OFF). Jogador "fica online" como
 *  motorista; corrida só aparece na fila e só aceita com a flag
 *  ligada no personagem usado. Sem heartbeat/WS — polling GET. */
export function personagemEmModoMotoristaNaTx(
  tx: Tx, campaignId: string, characterId: string,
): boolean {
  const ch = tx.select({ data: characters.data }).from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, campaignId))).get();
  const dados = (ch?.data ?? {}) as Record<string, unknown>;
  return dados.modo_motorista === true;
}

/** Materialização temporal no hook do relógio (5º hook, mesma tx —
 *  contrato F9g-1):
 *  - `solicitada` com aceite_ate_mundo_ms vencido → `expirada`;
 *  - `aceita`/`a_caminho` com janela de embarque vencida → `no_show`
 *    (lado em data.no_show_lado — marcado por quem declara falta;
 *    default 'passageiro' quando ninguém declarou — pin contrato §3:
 *    no_show_passageiro tarifa integral, no_show_motorista sem custo).
 *  Idempotente por predicado de status (padrão materializarBookingsNaTx). */
export function materializarCorridasNaTx(
  tx: Tx, campaignId: string, mundoMs: number,
  emitir?: (evento: { acao: string; ride: RideRow }) => void,
) {
  const expiradas = tx.update(rideRequests).set({ status: "expirada", endedMundoMs: mundoMs, updatedAt: new Date() })
    .where(and(
      eq(rideRequests.campaignId, campaignId),
      eq(rideRequests.status, "solicitada"),
      sql`${rideRequests.aceiteAteMundoMs} IS NOT NULL`,
      sql`${rideRequests.aceiteAteMundoMs} < ${mundoMs}`,
    )).returning().all();
  for (const r of expiradas) emitir?.({ acao: "corrida.expirada", ride: r });
  const candidatas = tx.select().from(rideRequests)
    .where(and(
      eq(rideRequests.campaignId, campaignId),
      inArray(rideRequests.status, ["aceita", "a_caminho"]),
    )).all();
  for (const r of candidatas) {
    const d = (r.data ?? {}) as Record<string, unknown>;
    const embarqueAte = typeof d.embarque_ate_mundo_ms === "number" ? d.embarque_ate_mundo_ms : null;
    if (embarqueAte == null || embarqueAte >= mundoMs) continue;
    const lado = d.no_show_lado === "motorista" ? "motorista" : "passageiro";
    // no_show_passageiro → tarifa integral (contrato §6). Fail-soft:
    // pré-valida TUDO antes de qualquer perna — saldo insuficiente ou
    // conta ausente/ambígua NUNCA aborta o avanço do relógio nem
    // deixa perna parcial; marca cobranca_pendente p/ resolução
    // manual (disputa/resolver). Após o pré-check passar, a cobrança
    // não tem caminho de falha esperado — erro real aborta a tx
    // (fail-loud, mesmo padrão das demais materializações).
    let data: Record<string, unknown> = { ...d, no_show_lado: lado };
    if (lado === "passageiro" && d.cobranca_pendente !== true) {
      if (!cobrancaNoShowViavelNaTx(tx, campaignId, r)) {
        data = { ...data, cobranca_pendente: true };
      } else {
        const contaPlataformaId = contaPlataformaNaTx(tx, campaignId, r.plataformaCompanyId);
        cobrarTarifaCorridaNaTx(tx, campaignId, r, undefined, null,
          `noshow-hook:${r.id}`, contaPlataformaId);
      }
    }
    // F9g-3b: no_show do motorista → taxa cancelamento_bp do
    // motorista ao passageiro (espelho best-effort — nunca aborta
    // o avanço; requestId determinístico por corrida+lado).
    if (lado === "motorista") {
      taxaNoShowMotoristaNaTx(tx, campaignId, r, null, `noshow-hook:${r.id}`);
    }
    const upd = tx.update(rideRequests).set({
      status: "no_show",
      data,
      endedMundoMs: mundoMs,
      updatedAt: new Date(),
    }).where(and(eq(rideRequests.id, r.id), inArray(rideRequests.status, ["aceita", "a_caminho"]))).returning().all();
    for (const u of upd) emitir?.({ acao: "corrida.no_show", ride: u });
  }
}

/** Transição válida da máquina pinada (contrato §3/F9g-1). Devolve o
 *  status resultante ou null se inválida — a rota mapeia p/ 409. */
export function proximaTransicaoCorrida(atual: string, verbo: string): string | null {
  const mapa: Record<string, Record<string, string>> = {
    solicitada: { aceitar: "aceita", cancelar: "cancelada_pelo_passageiro", expirar: "expirada", disputar: "disputada" },
    aceita: { a_caminho: "a_caminho", cancelar: "cancelada_pelo_passageiro", no_show: "no_show", disputar: "disputada" },
    a_caminho: { iniciar: "em_andamento", cancelar: "cancelada_pelo_motorista", no_show: "no_show", disputar: "disputada" },
    em_andamento: { concluir: "concluida", cancelar: "cancelada_pelo_motorista", disputar: "disputada" },
    disputada: { resolver_concluida: "resolvida_pelo_mestre", resolver_cancelada: "resolvida_pelo_mestre" },
  };
  return mapa[atual]?.[verbo] ?? null;
}

// ------------------------------------------------------------- dinheiro
/** Conta corrente do personagem para pernas de corrida — helper folha
 *  (determinística, cria on-demand). contaId explícito valida
 *  titularidade; ambígua/inválida propagam como string de erro. */
export function contaCorridaNaTx(
  tx: Tx, campaignId: string, characterId: string, contaId?: string,
): typeof financialAccounts.$inferSelect | "sem_conta" | "conta_ambigua" | "conta_invalida" {
  if (contaId) {
    const c = tx.select().from(financialAccounts)
      .where(and(eq(financialAccounts.id, contaId), eq(financialAccounts.campaignId, campaignId), eq(financialAccounts.characterId, characterId))).get();
    return c ?? "conta_invalida";
  }
  const r = contaCorrentePersonagemNaTx(tx, campaignId, characterId);
  return typeof r === "string" ? r : r;
}

/** Cobrança integral da corrida — débito passageiro tarifa / crédito
 *  motorista (tarifa−comissão) / crédito plataforma comissão. Tudo ou
 *  nada: qualquer falha lança erro tipado e aborta a tx (contrato §6:
 *  saldo_insuficiente → corrida fica em_andamento p/ retry/disputa).
 *  contaPlataformaId resolvida pelo caller via contaPlataformaNaTx. */
export function cobrarTarifaCorridaNaTx(
  tx: Tx, campaignId: string, ride: RideRow,
  contaPagadoraId: string | undefined, actorId: string | null, baseRequestId: string,
  contaPlataformaId: string,
) {
  const pagadora = contaCorridaNaTx(tx, campaignId, ride.passageiroCharacterId, contaPagadoraId);
  if (typeof pagadora === "string") {
    throw Object.assign(new Error(pagadora === "conta_ambigua" ? "pagador_ambiguo" : pagadora), { status: 422 });
  }
  if (pagadora.balanceCents < ride.tarifaCents) {
    throw Object.assign(new Error("saldo_insuficiente"), { status: 422 });
  }
  const motorista = ride.motoristaCharacterId
    ? contaCorridaNaTx(tx, campaignId, ride.motoristaCharacterId)
    : "sem_conta";
  // F9g-2 C1: motorista-jogador NUNCA pode ficar sem perna de crédito
  // (contaCorridaNaTx cria on-demand — sem_conta aqui = motorista
  // designado ausente, o que para jogador é falha dura, não skip).
  const motoristaTipo = ((ride.data ?? {}) as Record<string, unknown>).motorista_tipo;
  if (motorista === "sem_conta" && motoristaTipo === "jogador") {
    throw Object.assign(new Error("motorista_sem_conta"), { status: 422 });
  }
  if (typeof motorista === "string" && motorista !== "sem_conta") {
    throw Object.assign(new Error(motorista === "conta_ambigua" ? "motorista_conta_ambigua" : motorista), { status: 422 });
  }
  const plat = tx.select().from(financialAccounts).where(eq(financialAccounts.id, contaPlataformaId)).get();
  if (!plat) throw Object.assign(new Error("plataforma_sem_conta"), { status: 422 });
  const motoristaConta = typeof motorista === "string" ? null : motorista;
  const liquido = ride.tarifaCents - ride.comissaoCents;
  pernaFolha(tx, pagadora.id, campaignId, {
    kind: "corrida", amountCents: -ride.tarifaCents,
    requestId: `${baseRequestId}:corrida:debito`, counterparty: "app_transporte", createdBy: actorId,
  });
  if (motoristaConta && liquido > 0) {
    pernaFolha(tx, motoristaConta.id, campaignId, {
      kind: "corrida", amountCents: liquido,
      requestId: `${baseRequestId}:corrida:credito_motorista`, counterparty: ride.passageiroCharacterId, createdBy: actorId,
    });
  }
  if (ride.comissaoCents > 0) {
    pernaFolha(tx, plat.id, campaignId, {
      kind: "corrida", amountCents: ride.comissaoCents,
      requestId: `${baseRequestId}:corrida:comissao`, counterparty: "app_transporte", createdBy: actorId,
    });
  }
}

/** Conta única da empresa-plataforma — revalidada NaTx (empresa pode
 *  ter ganho/perdido conta entre create e cobrança). */
export function contaPlataformaNaTx(tx: Tx, campaignId: string, companyId: string): string {
  const contas = tx.select().from(financialAccounts)
    .where(and(eq(financialAccounts.campaignId, campaignId), eq(financialAccounts.companyId, companyId))).all();
  if (contas.length === 0) throw Object.assign(new Error("plataforma_sem_conta"), { status: 422 });
  if (contas.length > 1) throw Object.assign(new Error("plataforma_conta_ambigua"), { status: 422 });
  return contas[0].id;
}

/** Pré-checagem da cobrança de no_show_passageiro no hook do relógio —
 *  resolve as 3 contas e o saldo SEM escrever pernas. Retorna false →
 *  caller marca cobranca_pendente (nunca lança: o relógio não pode
 *  abortar por pobreza do passageiro). */
function cobrancaNoShowViavelNaTx(tx: Tx, campaignId: string, ride: RideRow): boolean {
  const pagadora = contaCorridaNaTx(tx, campaignId, ride.passageiroCharacterId);
  if (typeof pagadora === "string" || pagadora.balanceCents < ride.tarifaCents) return false;
  if (ride.motoristaCharacterId) {
    const mot = contaCorridaNaTx(tx, campaignId, ride.motoristaCharacterId);
    if (typeof mot === "string" && mot !== "sem_conta") return false;
  }
  try {
    contaPlataformaNaTx(tx, campaignId, ride.plataformaCompanyId);
  } catch {
    return false;
  }
  return true;
}

/** Taxa de no-show do MOTORISTA (F9g-3b): no_show lado='motorista'
 *  cobra `cancelamentoCents` (cancelamento_bp do snapshot) do
 *  motorista AO passageiro — espelho exato de
 *  taxaCancelamentoPassageiroNaTx. Best-effort idêntico: sem perna
 *  quando taxa=0, sem passageiro, conta ausente/ambígua ou saldo
 *  insuficiente — a falta nunca fica refém de pobreza. */
export function taxaNoShowMotoristaNaTx(
  tx: Tx, campaignId: string, ride: RideRow,
  actorId: string | null, baseRequestId: string,
) {
  const taxa = ride.cancelamentoCents;
  if (taxa <= 0 || !ride.motoristaCharacterId) return;
  const pagadora = contaCorridaNaTx(tx, campaignId, ride.motoristaCharacterId);
  const recebedor = contaCorridaNaTx(tx, campaignId, ride.passageiroCharacterId);
  if (typeof pagadora === "string" || typeof recebedor === "string") return;
  if (pagadora.balanceCents < taxa) return;
  pernaFolha(tx, pagadora.id, campaignId, {
    kind: "corrida_cancelamento", amountCents: -taxa,
    requestId: `${baseRequestId}:noshow-mot:debito`, counterparty: ride.passageiroCharacterId, createdBy: actorId,
  });
  pernaFolha(tx, recebedor.id, campaignId, {
    kind: "corrida_cancelamento", amountCents: taxa,
    requestId: `${baseRequestId}:noshow-mot:credito`, counterparty: ride.motoristaCharacterId, createdBy: actorId,
  });
}

/** Taxa de cancelamento passageiro→motorista (cancelamento_bp do
 *  snapshot tarifário, default 20% — contrato §6). Best-effort: sem
 *  perna quando taxa=0, sem motorista, conta ausente/ambígua ou
 *  saldo insuficiente — cancelamento nunca fica refém de pobreza do
 *  NPC (contrato não pinha perna obrigatória na taxa). */
export function taxaCancelamentoPassageiroNaTx(
  tx: Tx, campaignId: string, ride: RideRow,
  actorId: string, baseRequestId: string,
) {
  const taxa = ride.cancelamentoCents;
  if (taxa <= 0 || !ride.motoristaCharacterId) return;
  const pagadora = contaCorridaNaTx(tx, campaignId, ride.passageiroCharacterId);
  const motorista = contaCorridaNaTx(tx, campaignId, ride.motoristaCharacterId);
  if (typeof pagadora === "string" || typeof motorista === "string") return;
  if (pagadora.balanceCents < taxa) return;
  pernaFolha(tx, pagadora.id, campaignId, {
    kind: "corrida_cancelamento", amountCents: -taxa,
    requestId: `${baseRequestId}:cancel:debito`, counterparty: ride.motoristaCharacterId, createdBy: actorId,
  });
  pernaFolha(tx, motorista.id, campaignId, {
    kind: "corrida_cancelamento", amountCents: taxa,
    requestId: `${baseRequestId}:cancel:credito`, counterparty: ride.passageiroCharacterId, createdBy: actorId,
  });
}
