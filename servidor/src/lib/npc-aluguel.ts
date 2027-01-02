import crypto from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import {
  auditLogs, characters, companies, financialAccounts, moneyTransactions, properties, worldPlaces,
} from "../db/schema.js";
import { carregarRegrasSincrono } from "./regras.js";
import { DIA_MUNDO_MS } from "./fase-temporal-mundo.js";
import type { Tx } from "./titularidade.js";

const PERIODOS_ALUGUEL_MS: Record<string, number> = {
  semanal: 7 * DIA_MUNDO_MS,
  mensal: 30 * DIA_MUNDO_MS,
  anual: 365 * DIA_MUNDO_MS,
};
const MAX_PARCELAS_POR_TICK = 3;

interface EstadoPagamentoAluguelNpc {
  propertyId: string;
  assinaturaContrato: string;
  inicioMundoMs: number;
  proximoPeriodoIndex: number;
  status: string;
  motivo?: string;
  ultimoPagamentoMundoMs?: number;
  atrasoPeriodos?: number;
  atrasoCents?: number;
}

function objetoAluguelNpc(valor: unknown): Record<string, unknown> {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor)
    ? valor as Record<string, unknown> : {};
}

function lerEstadoPagamento(valor: unknown): EstadoPagamentoAluguelNpc | null {
  const estado = objetoAluguelNpc(valor);
  if (typeof estado.propertyId !== "string"
      || typeof estado.assinaturaContrato !== "string"
      || !Number.isSafeInteger(estado.inicioMundoMs)
      || !Number.isSafeInteger(estado.proximoPeriodoIndex)
      || Number(estado.proximoPeriodoIndex) < 0
      || typeof estado.status !== "string") return null;
  return estado as unknown as EstadoPagamentoAluguelNpc;
}

function lerPendenciasAluguel(valor: unknown): EstadoPagamentoAluguelNpc[] {
  if (!Array.isArray(valor)) return [];
  return valor
    .map(lerEstadoPagamento)
    .filter((estado): estado is EstadoPagamentoAluguelNpc => estado !== null);
}

function estadoExigeRevisaoAoEncerrar(estado: EstadoPagamentoAluguelNpc): boolean {
  return estado.status === "inadimplente"
    || estado.status === "regularizando_atraso"
    || estado.status === "pendente_conta"
    || estado.status === "inconsistencia_ledger"
    || estado.status === "contrato_alterado"
    || (Number.isSafeInteger(estado.atrasoCents) && Number(estado.atrasoCents) > 0)
    || (Number.isSafeInteger(estado.atrasoPeriodos) && Number(estado.atrasoPeriodos) > 0);
}

function assinaturaContratoAluguel(prop: typeof properties.$inferSelect): string {
  return [
    prop.id, prop.characterId ?? "", prop.companyId ?? "",
    String(prop.aluguelCents ?? ""), prop.aluguelPeriodicidade ?? "",
    prop.occupantCharacterId ?? "",
  ].join("|");
}

function requestIdAluguelNpc(
  campaignId: string, characterId: string, propertyId: string, periodo: number,
): string {
  const digest = crypto.createHash("sha256")
    .update([campaignId, characterId, propertyId, String(periodo)].join(":"))
    .digest("hex");
  return `npc-rent:${digest.slice(0, 40)}`;
}

function registrarTransacaoAluguelNaTx(
  tx: Tx,
  campaignId: string,
  conta: typeof financialAccounts.$inferSelect,
  amountCents: number,
  requestId: string,
  contraparte: string,
  descricao: string,
  casasDecimais: number,
): void {
  const antes = conta.balanceCents;
  const depois = antes + amountCents;
  if (!Number.isSafeInteger(antes) || !Number.isSafeInteger(depois) || depois < 0) {
    throw new Error("npc_aluguel_saldo_invalido");
  }
  const atualizado = tx.update(financialAccounts).set({
    balanceCents: depois,
    updatedAt: new Date(),
  }).where(and(
    eq(financialAccounts.id, conta.id),
    eq(financialAccounts.balanceCents, antes),
  )).run();
  if (atualizado.changes !== 1) throw new Error("npc_aluguel_conta_alterada");

  tx.insert(moneyTransactions).values({
    id: crypto.randomUUID(),
    characterId: conta.characterId,
    shopId: conta.shopId,
    companyId: conta.companyId,
    territoryId: conta.territoryId,
    campaignId,
    kind: "imovel_aluguel",
    amount: amountCents / (10 ** casasDecimais),
    currency: conta.currency,
    account: conta.type,
    accountId: conta.id,
    amountCents,
    balanceBeforeCents: antes,
    balanceAfterCents: depois,
    counterparty: contraparte,
    description: descricao,
    requestId,
    createdBy: null,
    createdAt: new Date(),
  }).run();
}

function registrarTransicaoAluguel(
  tx: Tx,
  campaignId: string,
  characterId: string,
  propertyId: string,
  estadoAnterior: string,
  estadoNovo: string,
  motivo: string | null | undefined,
  mundoMs: number,
  atrasoCents = 0,
): void {
  if (estadoAnterior === estadoNovo) return;
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(),
    actorId: null,
    campaignId,
    guildId: null,
    action: estadoNovo === "em_dia" ? "npc.aluguel_regularizado" : "npc.aluguel_estado",
    detail: {
      characterId, propertyId, estadoAnterior, estadoNovo,
      ...(motivo ? { motivo } : {}),
      ...(atrasoCents > 0 ? { atrasoCents } : {}),
      mundoMs,
    },
    createdAt: new Date(),
  }).run();
}

/**
 * Cobra parcelas de uma locação já contratada no tempo lógico do mundo.
 *
 * - Só movimenta conta do NPC explicitamente marcada npcAutonomia=true.
 * - Credita somente uma conta inequívoca do proprietário, na mesma moeda.
 * - Não cria crédito, conta, dívida bancária ou saldo.
 * - O primeiro tick ancora o contrato e nunca cobra períodos anteriores
 *   à primeira observação pela simulação.
 * - Falha de saldo/conta mantém a próxima parcela pendente; retries usam
 *   requestIds determinísticos e o ledger existente.
 * - Recupera até três parcelas vencidas por tick, evitando trabalho ilimitado.
 */
export function liquidarAluguelNpcNaTx(
  tx: Tx,
  campaignId: string,
  characterId: string,
  mundoMs: number,
  dataNpc: unknown,
): { dados: Record<string, unknown>; parcelasPagas: number; status: string } {
  let dados = objetoAluguelNpc(dataNpc);

  const arquivarPendenciaAluguel = (
    estado: EstadoPagamentoAluguelNpc | null,
    motivo: string,
  ): boolean => {
    if (!estado || !estadoExigeRevisaoAoEncerrar(estado)) return false;
    const encerrado: EstadoPagamentoAluguelNpc = {
      ...estado,
      status: "locacao_encerrada_com_pendencia",
      motivo,
    };
    const pendencias = lerPendenciasAluguel(dados.__moradiaPendenciasAluguel);
    const chave = (item: EstadoPagamentoAluguelNpc) =>
      `${item.propertyId}|${item.assinaturaContrato}|${item.proximoPeriodoIndex}`;
    const chaveAtual = chave(encerrado);
    const indice = pendencias.findIndex((item) => chave(item) === chaveAtual);
    if (indice >= 0) pendencias[indice] = encerrado;
    else pendencias.push(encerrado);
    dados = { ...dados, __moradiaPendenciasAluguel: pendencias };
    registrarTransicaoAluguel(tx, campaignId, characterId, estado.propertyId,
      estado.status, encerrado.status, motivo, mundoMs,
      Number.isSafeInteger(estado.atrasoCents) ? Number(estado.atrasoCents) : 0);
    return true;
  };

  const limparEstado = (motivo = "vinculo_locatício_encerrado") => {
    const estado = lerEstadoPagamento(dados.__moradiaPagamento);
    const pendenciaPreservada = arquivarPendenciaAluguel(estado, motivo);
    const novosDados = { ...dados };
    delete novosDados.__moradiaPagamento;
    return {
      dados: novosDados,
      parcelasPagas: 0,
      status: pendenciaPreservada ? "pendencia_locacao_encerrada" : "sem_locacao",
    };
  };

  const [npc] = tx.select({
    id: characters.id,
    isNpc: characters.isNpc,
    status: characters.status,
    residencePropertyId: characters.residencePropertyId,
  }).from(characters).where(and(
    eq(characters.id, characterId),
    eq(characters.campaignId, campaignId),
  )).limit(1).all();
  if (!npc || !npc.isNpc || !["aprovada", "reaberta"].includes(npc.status) || !npc.residencePropertyId) {
    return limparEstado("npc_sem_vinculo_residencial_ativo");
  }

  const [linha] = tx.select({ propriedade: properties }).from(properties)
    .innerJoin(worldPlaces, and(
      eq(worldPlaces.id, properties.worldPlaceId),
      eq(worldPlaces.campaignId, campaignId),
      eq(worldPlaces.arquivado, false),
    )).where(and(
      eq(properties.id, npc.residencePropertyId),
      eq(properties.campaignId, campaignId),
    )).limit(1).all();
  const prop = linha?.propriedade;
  if (!prop || prop.status !== "alugado" || prop.occupantCharacterId !== characterId) {
    return limparEstado("contrato_de_locacao_nao_esta_mais_ativo");
  }

  const periodicidade = prop.aluguelPeriodicidade ?? "";
  const periodoMs = periodicidade === "unico" ? 0 : PERIODOS_ALUGUEL_MS[periodicidade];
  const valorCents = prop.aluguelCents;
  if (valorCents == null || !Number.isSafeInteger(valorCents) || valorCents < 0
      || (periodoMs === undefined && periodicidade !== "unico")) {
    const anterior = lerEstadoPagamento(dados.__moradiaPagamento)?.status ?? "desconhecido";
    const estado: EstadoPagamentoAluguelNpc = {
      propertyId: prop.id,
      assinaturaContrato: assinaturaContratoAluguel(prop),
      inicioMundoMs: mundoMs,
      proximoPeriodoIndex: 0,
      status: "contrato_invalido",
      motivo: "valor_ou_periodicidade_invalida",
    };
    registrarTransicaoAluguel(tx, campaignId, characterId, prop.id,
      anterior, estado.status, estado.motivo, mundoMs);
    return { dados: { ...dados, __moradiaPagamento: estado }, parcelasPagas: 0, status: estado.status };
  }

  const assinatura = assinaturaContratoAluguel(prop);
  let estado = lerEstadoPagamento(dados.__moradiaPagamento);
  if (estado && estado.propertyId !== prop.id) {
    // Mudança de residência não apaga inadimplência ou inconsistência do
    // contrato anterior. Mantém o histórico interno para revisão do Mestre.
    arquivarPendenciaAluguel(estado, "npc_mudou_para_outra_residencia");
    estado = null;
  }
  if (!estado) {
    estado = {
      propertyId: prop.id,
      assinaturaContrato: assinatura,
      inicioMundoMs: mundoMs,
      proximoPeriodoIndex: 0,
      status: "em_dia",
    };
  } else if (estado.assinaturaContrato !== assinatura) {
    // Mudança de proprietário, valor ou periodicidade durante a locação
    // exige adjudicação: não redirecionar nem reprecificar parcelas antigas.
    const anterior = estado.status;
    estado = { ...estado, status: "contrato_alterado", motivo: "termos_da_locacao_mudaram" };
    registrarTransicaoAluguel(tx, campaignId, characterId, prop.id,
      anterior, estado.status, estado.motivo, mundoMs,
      Number.isSafeInteger(estado.atrasoCents) ? Number(estado.atrasoCents) : 0);
    return { dados: { ...dados, __moradiaPagamento: estado }, parcelasPagas: 0, status: estado.status };
  } else if (estado.status === "contrato_alterado" || estado.status === "inconsistencia_ledger"
      || estado.status === "contrato_invalido") {
    return { dados: { ...dados, __moradiaPagamento: estado }, parcelasPagas: 0, status: estado.status };
  }

  // O endpoint de locação permite valor zero. Tratar como moradia gratuita
  // explicitamente evita classificá-la como contrato inválido ou criar
  // obrigações/contas financeiras desnecessárias.
  if (valorCents === 0) {
    const anterior = estado.status;
    estado = {
      ...estado, status: "sem_custo", motivo: "locacao_sem_cobranca",
      atrasoPeriodos: 0, atrasoCents: 0,
    };
    registrarTransicaoAluguel(tx, campaignId, characterId, prop.id,
      anterior, estado.status, estado.motivo, mundoMs);
    return { dados: { ...dados, __moradiaPagamento: estado }, parcelasPagas: 0, status: estado.status };
  }

  const ultimoPeriodoDevido = periodoMs === 0
    ? 0
    : Math.floor((mundoMs - estado.inicioMundoMs) / periodoMs) - 1;
  const resumirAtrasoAtual = () => {
    const atrasoPeriodos = Math.max(0, ultimoPeriodoDevido - estado!.proximoPeriodoIndex + 1);
    const totalBruto = atrasoPeriodos * valorCents;
    return {
      atrasoPeriodos,
      atrasoCents: Number.isSafeInteger(totalBruto) ? totalBruto : Number.MAX_SAFE_INTEGER,
    };
  };
  if (ultimoPeriodoDevido < estado.proximoPeriodoIndex) {
    return { dados: { ...dados, __moradiaPagamento: estado }, parcelasPagas: 0, status: estado.status };
  }

  const contasNpc = tx.select().from(financialAccounts).where(and(
    eq(financialAccounts.campaignId, campaignId),
    eq(financialAccounts.characterId, characterId),
  )).all().filter((conta) =>
    objetoAluguelNpc(conta.data).npcAutonomia === true && conta.type !== "cartao_credito");
  const contaDevedora = contasNpc.length === 1 ? contasNpc[0] : null;

  let contasCredoras: (typeof financialAccounts.$inferSelect)[];
  let nomeProprietario: string;
  if (prop.characterId) {
    if (prop.characterId === characterId) {
      const anterior = estado.status;
      estado = { ...estado, status: "contrato_invalido", motivo: "npc_nao_pode_pagar_aluguel_a_si_proprio" };
      registrarTransicaoAluguel(tx, campaignId, characterId, prop.id,
        anterior, estado.status, estado.motivo, mundoMs);
      return { dados: { ...dados, __moradiaPagamento: estado }, parcelasPagas: 0, status: estado.status };
    }
    const [proprietario] = tx.select({ name: characters.name, status: characters.status })
      .from(characters).where(and(
        eq(characters.id, prop.characterId),
        eq(characters.campaignId, campaignId),
      )).limit(1).all();
    if (!proprietario || proprietario.status === "arquivado") {
      const anterior = estado.status;
      estado = {
        ...estado, status: "pendente_conta", motivo: "proprietario_indisponivel",
        ...resumirAtrasoAtual(),
      };
      registrarTransicaoAluguel(tx, campaignId, characterId, prop.id,
        anterior, estado.status, estado.motivo, mundoMs, estado.atrasoCents ?? 0);
      return { dados: { ...dados, __moradiaPagamento: estado }, parcelasPagas: 0, status: estado.status };
    }
    nomeProprietario = proprietario.name;
    contasCredoras = tx.select().from(financialAccounts).where(and(
      eq(financialAccounts.campaignId, campaignId),
      eq(financialAccounts.characterId, prop.characterId),
    )).all().filter((conta) => conta.type !== "cartao_credito");
  } else if (prop.companyId) {
    const [empresa] = tx.select({ name: companies.name, status: companies.status })
      .from(companies).where(and(
        eq(companies.id, prop.companyId),
        eq(companies.campaignId, campaignId),
      )).limit(1).all();
    if (!empresa || empresa.status !== "ativo") {
      const anterior = estado.status;
      estado = {
        ...estado, status: "pendente_conta", motivo: "proprietario_indisponivel",
        ...resumirAtrasoAtual(),
      };
      registrarTransicaoAluguel(tx, campaignId, characterId, prop.id,
        anterior, estado.status, estado.motivo, mundoMs, estado.atrasoCents ?? 0);
      return { dados: { ...dados, __moradiaPagamento: estado }, parcelasPagas: 0, status: estado.status };
    }
    nomeProprietario = empresa.name;
    contasCredoras = tx.select().from(financialAccounts).where(and(
      eq(financialAccounts.campaignId, campaignId),
      eq(financialAccounts.companyId, prop.companyId),
    )).all().filter((conta) => conta.type !== "cartao_credito");
  } else {
    const anterior = estado.status;
    estado = { ...estado, status: "contrato_invalido", motivo: "proprietario_ausente" };
    registrarTransicaoAluguel(tx, campaignId, characterId, prop.id,
      anterior, estado.status, estado.motivo, mundoMs);
    return { dados: { ...dados, __moradiaPagamento: estado }, parcelasPagas: 0, status: estado.status };
  }

  const contaCredora = contasCredoras.length === 1 ? contasCredoras[0] : null;
  if (!contaDevedora || !contaCredora || contaDevedora.currency !== contaCredora.currency) {
    const motivo = !contaDevedora ? (contasNpc.length > 1 ? "conta_npc_ambigua" : "conta_npc_sem_optin")
      : !contaCredora ? (contasCredoras.length > 1 ? "conta_proprietario_ambigua" : "conta_proprietario_ausente")
      : "moeda_incompativel";
    const anterior = estado.status;
    estado = {
      ...estado, status: "pendente_conta", motivo, ...resumirAtrasoAtual(),
    };
    registrarTransicaoAluguel(tx, campaignId, characterId, prop.id,
      anterior, estado.status, motivo, mundoMs, estado.atrasoCents ?? 0);
    return { dados: { ...dados, __moradiaPagamento: estado }, parcelasPagas: 0, status: estado.status };
  }

  const regrasFinanceiras = carregarRegrasSincrono(tx, campaignId);
  const casasDecimaisBrutas = regrasFinanceiras?.config?.financeiro?.casasDecimais;
  const casasDecimais = Number.isInteger(casasDecimaisBrutas)
      && Number(casasDecimaisBrutas) >= 0 && Number(casasDecimaisBrutas) <= 6
    ? Number(casasDecimaisBrutas) : 2;

  const statusAntesDaLiquidacao = estado.status;
  let parcelasPagas = 0;
  let saldoInsuficiente = false;
  let inconsistenciaLedger = false;
  for (let periodo = estado.proximoPeriodoIndex;
       periodo <= ultimoPeriodoDevido && parcelasPagas < MAX_PARCELAS_POR_TICK;
       periodo++) {
    const requestBase = requestIdAluguelNpc(campaignId, characterId, prop.id, periodo);
    const requestDebito = `${requestBase}:debito`;
    const requestCredito = `${requestBase}:credito`;
    const existentes = tx.select().from(moneyTransactions).where(and(
      eq(moneyTransactions.campaignId, campaignId),
      inArray(moneyTransactions.requestId, [requestDebito, requestCredito]),
    )).all();
    const debitoExistente = existentes.find((txMoney) => txMoney.requestId === requestDebito);
    const creditoExistente = existentes.find((txMoney) => txMoney.requestId === requestCredito);
    if (debitoExistente || creditoExistente) {
      const parCompleto = !!debitoExistente && !!creditoExistente
        && debitoExistente.kind === "imovel_aluguel"
        && creditoExistente.kind === "imovel_aluguel"
        && debitoExistente.accountId === contaDevedora.id
        && creditoExistente.accountId === contaCredora.id
        && debitoExistente.currency === contaDevedora.currency
        && creditoExistente.currency === contaCredora.currency
        && debitoExistente.amountCents === -valorCents
        && creditoExistente.amountCents === valorCents
        && Number.isSafeInteger(debitoExistente.balanceBeforeCents)
        && Number.isSafeInteger(debitoExistente.balanceAfterCents)
        && Number.isSafeInteger(creditoExistente.balanceBeforeCents)
        && Number.isSafeInteger(creditoExistente.balanceAfterCents)
        && debitoExistente.balanceAfterCents === debitoExistente.balanceBeforeCents! - valorCents
        && creditoExistente.balanceAfterCents === creditoExistente.balanceBeforeCents! + valorCents;
      if (!parCompleto) {
        const anterior = estado.status;
        estado = { ...estado, status: "inconsistencia_ledger", motivo: "pernas_de_aluguel_incompletas_ou_divergentes" };
        inconsistenciaLedger = true;
        registrarTransicaoAluguel(tx, campaignId, characterId, prop.id,
          anterior, estado.status, estado.motivo, mundoMs);
        break;
      }
      estado = { ...estado, proximoPeriodoIndex: periodo + 1, ultimoPagamentoMundoMs: mundoMs };
      parcelasPagas++;
      continue;
    }

    if (contaDevedora.balanceCents < valorCents) {
      const anterior = estado.status;
      const atrasoPeriodos = ultimoPeriodoDevido - periodo + 1;
      const atrasoCentsBrutos = atrasoPeriodos * valorCents;
      const atrasoCents = Number.isSafeInteger(atrasoCentsBrutos) ? atrasoCentsBrutos : Number.MAX_SAFE_INTEGER;
      estado = {
        ...estado, status: "inadimplente", motivo: "saldo_insuficiente",
        atrasoPeriodos, atrasoCents,
      };
      saldoInsuficiente = true;
      registrarTransicaoAluguel(tx, campaignId, characterId, prop.id,
        anterior, estado.status, estado.motivo, mundoMs, atrasoCents);
      break;
    }

    registrarTransacaoAluguelNaTx(
      tx, campaignId, contaDevedora, -valorCents, requestDebito,
      `Proprietário: ${nomeProprietario}`, `Aluguel do imóvel ${prop.id}, período ${periodo}`, casasDecimais,
    );
    registrarTransacaoAluguelNaTx(
      tx, campaignId, contaCredora, valorCents, requestCredito,
      `Locatário NPC: ${characterId}`, `Recebimento de aluguel do imóvel ${prop.id}, período ${periodo}`, casasDecimais,
    );
    contaDevedora.balanceCents -= valorCents;
    contaCredora.balanceCents += valorCents;
    estado = {
      ...estado, proximoPeriodoIndex: periodo + 1, ultimoPagamentoMundoMs: mundoMs,
    };
    parcelasPagas++;
  }

  const periodosRestantes = Math.max(0, ultimoPeriodoDevido - estado.proximoPeriodoIndex + 1);
  // A regularização só é declarada depois de quitar todas as parcelas
  // vencidas. Se ainda há saldo em atraso após o teto por tick, mantém
  // estado explícito de recuperação; se o caixa falhou, preserva
  // inadimplente em vez de mascarar a falta de saldo.
  if (!saldoInsuficiente && !inconsistenciaLedger
      && estado.status !== "contrato_alterado" && estado.status !== "contrato_invalido") {
    if (periodosRestantes > 0 && parcelasPagas > 0) {
      const atrasoCentsBrutos = periodosRestantes * valorCents;
      const atrasoCents = Number.isSafeInteger(atrasoCentsBrutos) ? atrasoCentsBrutos : Number.MAX_SAFE_INTEGER;
      estado = {
        ...estado, status: "regularizando_atraso", motivo: "limite_de_parcelas_por_tick",
        atrasoPeriodos: periodosRestantes, atrasoCents,
      };
      registrarTransicaoAluguel(tx, campaignId, characterId, prop.id,
        statusAntesDaLiquidacao, estado.status, estado.motivo, mundoMs, atrasoCents);
    } else if (periodosRestantes === 0 && parcelasPagas > 0 && estado.status !== "em_dia") {
      estado = {
        ...estado, status: "em_dia", motivo: undefined,
        atrasoPeriodos: 0, atrasoCents: 0,
      };
      registrarTransicaoAluguel(tx, campaignId, characterId, prop.id,
        statusAntesDaLiquidacao, estado.status, null, mundoMs);
    } else if (estado.status === "em_dia" && periodosRestantes > 0) {
      const atrasoCentsBrutos = periodosRestantes * valorCents;
      const atrasoCents = Number.isSafeInteger(atrasoCentsBrutos) ? atrasoCentsBrutos : Number.MAX_SAFE_INTEGER;
      estado = {
        ...estado, status: "regularizando_atraso", motivo: "limite_de_parcelas_por_tick",
        atrasoPeriodos: periodosRestantes, atrasoCents,
      };
      registrarTransicaoAluguel(tx, campaignId, characterId, prop.id,
        statusAntesDaLiquidacao, estado.status, estado.motivo, mundoMs, atrasoCents);
    }
  }

  return { dados: { ...dados, __moradiaPagamento: estado }, parcelasPagas, status: estado.status };
}
