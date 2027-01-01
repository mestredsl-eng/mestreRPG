// N-VIVO-4 (#522, contrato Dono 7668195244 + adendo TG 7677934959):
// resolução do local de trabalho do NPC a partir do vínculo REAL de
// emprego — employments(ativo) → companies(ativa) → shops(companyId,
// is_open) → world_places(shop_id, não arquivado, mesma campanha).
//
// Nada aqui inventa expediente, empresa ou lugar: os locais vêm do
// cadastro canônico (mesma cadeia que `auditar-lote-npc.mjs` usa para
// auditar vínculos) e o horário de funcionamento é o `shops.data.
// horario` canônico interpretado por `lojaAbertaEmMundo`.
import crypto from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  auditLogs, characters, companies, employments, financialAccounts,
  jobApplications, jobOpenings, shops, worldPlaces,
} from "../db/schema.js";
import type { Tx } from "./titularidade.js";
import { gateInternetDoNpcNaTx } from "./gate-internet.js";
import { npcPodeCandidatar } from "./npc-candidatura.js";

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


/** Candidatura não pendente é terminal para aquela vaga, mas não para a busca inteira do NPC. */
export function candidaturaNpcTerminal(status: string | null | undefined): boolean {
  return status != null && status !== "pendente";
}

/** Intervalo de mundo entre buscas sem vínculo para evitar varrer vagas a cada heartbeat. */
export const NPC_BUSCA_VAGA_INTERVALO_MUNDO_MS = 6 * 60 * 60 * 1000;

export interface EstadoBuscaVagaNpc {
  ultimaBuscaMundoMs: number | null;
  proximaBuscaMundoMs: number | null;
  ultimoResultado: string | null;
}

function objetoBuscaVagaNpc(valor: unknown): Record<string, unknown> {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor)
    ? valor as Record<string, unknown> : {};
}

/** Estado interno durável de busca; valores inválidos falham abertos para não bloquear a contratação. */
export function lerEstadoBuscaVagaNpc(data: unknown): EstadoBuscaVagaNpc {
  const raiz = objetoBuscaVagaNpc(data);
  const estado = objetoBuscaVagaNpc(raiz.__trabalhoBusca);
  const ultima = estado.ultimaBuscaMundoMs;
  const proxima = estado.proximaBuscaMundoMs;
  return {
    ultimaBuscaMundoMs: typeof ultima === "number" && Number.isSafeInteger(ultima) && ultima >= 0 ? ultima : null,
    proximaBuscaMundoMs: typeof proxima === "number" && Number.isSafeInteger(proxima) && proxima >= 0 ? proxima : null,
    ultimoResultado: typeof estado.ultimoResultado === "string" ? estado.ultimoResultado.slice(0, 80) : null,
  };
}

/** Permite a primeira busca e reavalia após o prazo do relógio lógico. */
export function deveBuscarVagaNpc(
  data: unknown,
  mundoMs: number,
  intervaloMs = NPC_BUSCA_VAGA_INTERVALO_MUNDO_MS,
): boolean {
  if (!Number.isSafeInteger(mundoMs) || mundoMs < 0
      || !Number.isSafeInteger(intervaloMs) || intervaloMs < 1) return false;
  const estado = lerEstadoBuscaVagaNpc(data);
  if (estado.ultimaBuscaMundoMs === null) return true;
  if (mundoMs < estado.ultimaBuscaMundoMs) return true;
  if (estado.proximaBuscaMundoMs !== null) return mundoMs >= estado.proximaBuscaMundoMs;
  return mundoMs - estado.ultimaBuscaMundoMs >= intervaloMs;
}

/** Persiste a tentativa e seu próximo vencimento na própria ficha NPC. */
export function registrarBuscaVagaNpc(
  data: unknown,
  mundoMs: number,
  resultado: string,
  intervaloMs = NPC_BUSCA_VAGA_INTERVALO_MUNDO_MS,
): Record<string, unknown> {
  if (!Number.isSafeInteger(mundoMs) || mundoMs < 0
      || !Number.isSafeInteger(intervaloMs) || intervaloMs < 1) {
    throw new Error("busca_vaga_tempo_invalido");
  }
  const proximaBuscaMundoMs = mundoMs + intervaloMs;
  if (!Number.isSafeInteger(proximaBuscaMundoMs)) throw new Error("busca_vaga_tempo_invalido");
  const raiz = objetoBuscaVagaNpc(data);
  return {
    ...raiz,
    __trabalhoBusca: {
      ultimaBuscaMundoMs: mundoMs,
      proximaBuscaMundoMs,
      ultimoResultado: resultado.slice(0, 80),
    },
  };
}

export interface ResultadoContratacaoNpc {
  contratado: boolean;
  motivo: "contratado" | "sem_profissao" | "sem_vaga_compativel" | "empresa_sem_optin"
    | "sem_caixa" | "vinculo_existente" | "candidatura_existente" | "sem_acesso_para_candidatura";
  employmentId?: string;
  openingId?: string;
}

/** Contratação NPC opt-in, determinística e inteiramente transacional.
 *  Uma empresa só contrata autonomamente quando o Mestre habilita
 *  companies.data.autonomiaNpc=true. A profissão precisa corresponder
 *  exatamente ao cargo/categoria da vaga e o caixa precisa cobrir um
 *  ciclo salarial. Não cria vaga, empresa, conta ou dinheiro.
 *
 *  O registro de candidatura e o vínculo são gravados juntos; a chave
 *  estável por NPC+vaga protege retries/restarts e a unicidade parcial
 *  de employments impede dois vínculos ativos concorrentes.
 */
export function contratarNpcEmVagaCompativelNaTx(
  tx: Tx, campaignId: string, characterId: string, mundoMs: number,
): ResultadoContratacaoNpc {
  const personagem = tx.select().from(characters).where(and(
    eq(characters.id, characterId),
    eq(characters.campaignId, campaignId),
  )).limit(1).get();

  if (!personagem || !personagem.isNpc || !["aprovada", "reaberta"].includes(personagem.status)) {
    return { contratado: false, motivo: "sem_profissao" };
  }

  const dados = personagem.data !== null && typeof personagem.data === "object" && !Array.isArray(personagem.data)
    ? personagem.data as Record<string, unknown> : {};
  const profissaoRaw = dados["profissao-npc"] ?? dados.profissao;
  const profissao = typeof profissaoRaw === "string" ? normalizarCargoNpc(profissaoRaw) : "";
  if (!profissao) return { contratado: false, motivo: "sem_profissao" };

  const vinculo = tx.select({ id: employments.id }).from(employments).where(and(
    eq(employments.campaignId, campaignId),
    eq(employments.characterId, characterId),
    eq(employments.status, "ativo"),
  )).limit(1).get();
  if (vinculo) return { contratado: false, motivo: "vinculo_existente" };

  const vagas = tx.select({
    id: jobOpenings.id, companyId: jobOpenings.companyId, cargo: jobOpenings.cargo,
    category: jobOpenings.category, salaryCents: jobOpenings.salaryCents,
    periodicidade: jobOpenings.periodicidade,
    companyData: companies.data, companyStatus: companies.status,
  }).from(jobOpenings).innerJoin(companies, and(
    eq(companies.id, jobOpenings.companyId),
    eq(companies.campaignId, campaignId),
  )).where(and(
    eq(jobOpenings.campaignId, campaignId),
    eq(jobOpenings.status, "aberta"),
    eq(companies.status, "ativo"),
  )).orderBy(asc(jobOpenings.id)).limit(256).all();

  const compativeis = vagas.filter((vaga) => {
    const cargo = normalizarCargoNpc(vaga.cargo);
    const categoria = normalizarCargoNpc(vaga.category ?? "");
    return profissao === cargo || (categoria.length > 0 && profissao === categoria);
  });
  if (compativeis.length === 0) return { contratado: false, motivo: "sem_vaga_compativel" };

  let acessoCandidaturaDisponivel = false;
  let empresaComOptin = false;
  let candidaturaTerminalEncontrada = false;
  for (const vaga of compativeis) {
    const dadosEmpresa = vaga.companyData !== null && typeof vaga.companyData === "object" && !Array.isArray(vaga.companyData)
      ? vaga.companyData as Record<string, unknown> : {};
    if (dadosEmpresa.autonomiaNpc !== true) continue;
    empresaComOptin = true;

    // Candidatura pode ser remota (Internet diegética validada) ou
    // presencial (NPC fisicamente no world_place da empresa). Estar em
    // qualquer outro lugar não equivale a estar na empresa.
    const presenteNaEmpresa = personagem.currentPlaceId
      ? !!tx.select({ id: worldPlaces.id }).from(worldPlaces)
          .innerJoin(shops, and(
            eq(shops.id, worldPlaces.shopId),
            eq(shops.campaignId, campaignId),
            eq(shops.companyId, vaga.companyId),
            eq(shops.isOpen, true),
          ))
          .where(and(
            eq(worldPlaces.id, personagem.currentPlaceId),
            eq(worldPlaces.campaignId, campaignId),
            eq(worldPlaces.arquivado, false),
          )).limit(1).get()
      : false;
    const acessoRemoto = presenteNaEmpresa
      ? false
      : gateInternetDoNpcNaTx(tx, personagem).elegivel;
    if (!npcPodeCandidatar({ presenteNoLocal: presenteNaEmpresa, internetElegivel: acessoRemoto })) continue;
    acessoCandidaturaDisponivel = true;

    // Uma vaga representa uma posição. Como o schema não declara
    // capacidade múltipla, candidatura já aceita ocupa a vaga; não
    // supercontratar por repetição de ticks.
    const ocupada = tx.select({ id: jobApplications.id }).from(jobApplications).where(and(
      eq(jobApplications.openingId, vaga.id),
      eq(jobApplications.status, "aceita"),
    )).limit(1).get();
    if (ocupada) continue;

    // Só contratos remunerados e coerentes podem ser automatizados.
    if (vaga.salaryCents === null || vaga.salaryCents <= 0
        || !["semanal", "quinzenal", "mensal"].includes(vaga.periodicidade ?? "")) continue;

    const requestId = `npc-contratacao:${characterId}:${vaga.id}`;
    const existente = tx.select({ id: jobApplications.id, status: jobApplications.status })
      .from(jobApplications).where(and(
        eq(jobApplications.campaignId, campaignId),
        eq(jobApplications.companyId, vaga.companyId),
        eq(jobApplications.requestId, requestId),
      )).limit(1).get();
    if (existente && candidaturaNpcTerminal(existente.status)) {
      // O histórico terminal bloqueia repetição nesta vaga, não a busca
      // por outras empresas/vagas compatíveis no mesmo ciclo.
      candidaturaTerminalEncontrada = true;
      continue;
    }

    const conta = tx.select({
      id: financialAccounts.id, saldo: financialAccounts.balanceCents,
    }).from(financialAccounts).where(and(
      eq(financialAccounts.campaignId, campaignId),
      eq(financialAccounts.companyId, vaga.companyId),
    )).orderBy(asc(financialAccounts.id)).all();
    // Sem conta única, a candidatura continua persistida, mas a admissão
    // fica bloqueada até o Mestre resolver a configuração financeira.
    if (conta.length !== 1) {
      if (!existente) {
        const agora = new Date();
        const payloadHash = crypto.createHash("sha256")
          .update(JSON.stringify({ campaignId, characterId, openingId: vaga.id, salaryCents: vaga.salaryCents }))
          .digest("hex");
        tx.insert(jobApplications).values({
          id: crypto.randomUUID(), campaignId, openingId: vaga.id, companyId: vaga.companyId,
          characterId, membershipId: null, status: "pendente", requestId, payloadHash,
          motivo: "aguardando_conta_unica_da_empresa", decididoEm: null, decididoPor: null,
          createdAt: agora, updatedAt: agora,
        }).run();
      }
      continue;
    }

    // Reserva conservadora de uma folha mensal equivalente: evita
    // contratar vários NPCs no mesmo tick usando repetidamente o mesmo
    // saldo sem contabilizar a massa salarial já comprometida.
    const ativos = tx.select({
      salaryCents: employments.salaryCents,
      periodicidade: employments.periodicidade,
    }).from(employments).where(and(
      eq(employments.campaignId, campaignId),
      eq(employments.companyId, vaga.companyId),
      eq(employments.status, "ativo"),
    )).all();
    const custoMensalAtivo = ativos.reduce((total, emprego) => {
      if (emprego.salaryCents == null) return total;
      const fator = emprego.periodicidade === "semanal" ? 5
        : emprego.periodicidade === "quinzenal" ? 3
        : emprego.periodicidade === "mensal" ? 1 : 0;
      return total + emprego.salaryCents * fator;
    }, 0);
    const fatorNovo = vaga.periodicidade === "semanal" ? 5
      : vaga.periodicidade === "quinzenal" ? 3 : 1;
    const custoMensalNovo = vaga.salaryCents * fatorNovo;
    const agora = new Date();
    const applicationId = existente?.id ?? crypto.randomUUID();
    const employmentId = crypto.randomUUID();
    const payloadHash = crypto.createHash("sha256")
      .update(JSON.stringify({ campaignId, characterId, openingId: vaga.id, salaryCents: vaga.salaryCents }))
      .digest("hex");

    if (!Number.isSafeInteger(custoMensalAtivo + custoMensalNovo)
        || conta[0].saldo < custoMensalAtivo + custoMensalNovo) {
      // A candidatura fica persistida e pode ser reavaliada em um tick
      // futuro, quando houver caixa. Não fecha a vaga nem cria vínculo.
      if (!existente) {
        tx.insert(jobApplications).values({
          id: applicationId, campaignId, openingId: vaga.id, companyId: vaga.companyId,
          characterId, membershipId: null, status: "pendente", requestId, payloadHash,
          motivo: "aguardando_orcamento_de_folha", decididoEm: null, decididoPor: null,
          createdAt: agora, updatedAt: agora,
        }).run();
      }
      continue;
    }

    if (existente) {
      const promovida = tx.update(jobApplications).set({
        status: "aceita", motivo: null, decididoEm: agora, decididoPor: null, updatedAt: agora,
      }).where(and(eq(jobApplications.id, existente.id), eq(jobApplications.status, "pendente"))).run();
      if (promovida.changes !== 1) continue;
    } else {
      tx.insert(jobApplications).values({
        id: applicationId, campaignId, openingId: vaga.id, companyId: vaga.companyId,
        characterId, membershipId: null, status: "aceita", requestId, payloadHash,
        motivo: null, decididoEm: agora, decididoPor: null, createdAt: agora, updatedAt: agora,
      }).run();
    }

    tx.insert(employments).values({
      id: employmentId, campaignId, companyId: vaga.companyId, characterId,
      membershipId: null, cargo: vaga.cargo, salaryCents: vaga.salaryCents,
      periodicidade: vaga.periodicidade, inicio: agora, fim: null,
      inicioMundoMs: mundoMs, fimMundoMs: null, status: "ativo",
      requestId, payloadHash, createdAt: agora, updatedAt: agora,
    }).run();

    const vagaFechada = tx.update(jobOpenings).set({ status: "fechada", updatedAt: agora })
      .where(and(eq(jobOpenings.id, vaga.id), eq(jobOpenings.status, "aberta"))).run();
    if (vagaFechada.changes !== 1) throw new Error("vaga_encerrada");
    const candidaturasEncerradas = tx.update(jobApplications).set({
      status: "encerrada", decididoEm: agora, decididoPor: null, updatedAt: agora,
    }).where(and(
      eq(jobApplications.openingId, vaga.id),
      eq(jobApplications.status, "pendente"),
    )).run().changes;

    tx.insert(auditLogs).values({
      id: crypto.randomUUID(), actorId: null, campaignId, guildId: null,
      action: "npc.contratacao",
      detail: {
        npcId: characterId, companyId: vaga.companyId, openingId: vaga.id,
        applicationId, employmentId, cargo: vaga.cargo,
        salaryCents: vaga.salaryCents, periodicidade: vaga.periodicidade, mundoMs,
        candidaturasEncerradas,
      },
      createdAt: agora,
    }).run();

    return { contratado: true, motivo: "contratado", employmentId, openingId: vaga.id };
  }

  if (empresaComOptin && !acessoCandidaturaDisponivel) {
    return { contratado: false, motivo: "sem_acesso_para_candidatura" };
  }
  if (candidaturaTerminalEncontrada) {
    return { contratado: false, motivo: "candidatura_existente" };
  }
  return { contratado: false, motivo: empresaComOptin ? "sem_caixa" : "empresa_sem_optin" };
}

function normalizarCargoNpc(valor: string): string {
  return valor.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim().toLocaleLowerCase("pt-BR");
}
