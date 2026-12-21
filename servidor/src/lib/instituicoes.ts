// COMUNIDADE-2 (v1.1.4, contrato-mãe COMUNIDADE-1 #623):
// instituições e instalações comunitárias/escolares/culturais/esportivas.
//
// Fronteira desta fatia: cadastro operacional do Mestre (identificação,
// tipo, mantenedora/responsável, unidade, endereço/lugar existente,
// instalações, capacidade, acessibilidade, horários, estado operacional
// e auditoria). NÃO cria world_places, coordenadas, prédios, capacidades,
// responsáveis, cursos/turmas/matrículas ou eventos. Reutiliza lugares,
// territórios, empresas, órgãos públicos e personagens existentes apenas
// como referências fracas validadas na escrita (mesma campanha).
// Nunca reutiliza guilds (grupos de contas) nem rule_books (Acervo).
import { createHash, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "./titularidade.js";
import {
  auditLogs, characters, companies, institutionInstallations, institutionRequests,
  institutions, publicOrgans, territories, worldPlaces,
} from "../db/schema.js";

export const TIPOS_INSTITUICAO = [
  "escola", "universidade", "biblioteca", "centro_cultural", "museu",
  "cinema", "teatro", "casa_espetaculo", "estadio", "academia",
  "clube", "associacao", "praca", "parque", "outro",
] as const;
export type TipoInstituicao = (typeof TIPOS_INSTITUICAO)[number];

export const ESTADOS_OPERACIONAIS = [
  "ativa", "inativa", "em_manutencao", "suspensa", "fechada", "interditada",
] as const;
export type EstadoOperacional = (typeof ESTADOS_OPERACIONAIS)[number];

export const DIAS_SEMANA = [
  "domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado",
] as const;
export type DiaSemana = (typeof DIAS_SEMANA)[number];

const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// Acessibilidade: todos os campos são opcionais e ausentes = desconhecido.
// Nenhum default booleano é inventado (false não é presumido).
export const acessibilidadeSchema = z.object({
  rampa: z.boolean().optional(),
  elevador: z.boolean().optional(),
  banheiroAcessivel: z.boolean().optional(),
  pisoTatil: z.boolean().optional(),
  libras: z.boolean().optional(),
  braile: z.boolean().optional(),
  audioDescricao: z.boolean().optional(),
  leitorTela: z.boolean().optional(),
  observacoes: z.string().trim().min(1).max(300).optional(),
}).strict().refine((v) => Object.keys(v).length > 0, { message: "acessibilidade_vazia" });
export type Acessibilidade = z.infer<typeof acessibilidadeSchema>;

// Horários: janelas explícitas em HH:MM (hora local da campanha).
// Múltiplas janelas no mesmo dia são aceitas se não se sobrepõem.
export const horarioJanelaSchema = z.object({
  diaSemana: z.enum(DIAS_SEMANA),
  abre: z.string().regex(HORA_RE, "hora_invalida"),
  fecha: z.string().regex(HORA_RE, "hora_invalida"),
  observacao: z.string().trim().min(1).max(200).optional(),
}).strict();
export type HorarioJanela = z.infer<typeof horarioJanelaSchema>;

export const horariosSchema = z.array(horarioJanelaSchema).min(1).max(50)
  .superRefine((janelas, ctx) => {
    for (let i = 0; i < janelas.length; i++) {
      const atual = janelas[i];
      if (atual.abre >= atual.fecha) {
        ctx.addIssue({ code: "custom", path: [i, "fecha"], message: "horario_invalido" });
      }
      for (let k = 0; k < i; k++) {
        const anterior = janelas[k];
        if (anterior.diaSemana === atual.diaSemana
          && anterior.abre < atual.fecha && atual.abre < anterior.fecha) {
          ctx.addIssue({ code: "custom", path: [i], message: "horario_sobreposto" });
        }
      }
    }
  });
export type Horarios = z.infer<typeof horariosSchema>;

const textoOpcional = (max: number) => z.string().trim().min(1).max(max).nullable().optional();
const refOpcional = () => z.string().trim().min(1).max(120).nullable().optional();
const capacidadeOpcional = () => z.number().int().positive().max(1_000_000_000).nullable().optional();
const requestIdSchema = z.string().trim().min(1).max(100);

export const instituicaoCreateSchema = z.object({
  nome: z.string().trim().min(1).max(160),
  tipo: z.enum(TIPOS_INSTITUICAO),
  unidade: textoOpcional(160),
  descricao: textoOpcional(2000),
  endereco: textoOpcional(300),
  territoryId: refOpcional(),
  worldPlaceId: refOpcional(),
  mantenedoraNome: textoOpcional(160),
  mantenedoraCompanyId: refOpcional(),
  mantenedoraOrganId: refOpcional(),
  responsavelNome: textoOpcional(160),
  responsavelCharacterId: refOpcional(),
  capacidadeTotal: capacidadeOpcional(),
  acessibilidade: acessibilidadeSchema.nullable().optional(),
  horarios: horariosSchema.nullable().optional(),
  estadoOperacional: z.enum(ESTADOS_OPERACIONAIS),
  notasMestre: textoOpcional(2000),
  motivo: z.string().trim().min(1).max(300).optional(),
  requestId: requestIdSchema.optional(),
}).strict();
export type InstituicaoCreate = z.infer<typeof instituicaoCreateSchema>;

export const instituicaoPatchSchema = z.object({
  nome: z.string().trim().min(1).max(160).optional(),
  tipo: z.enum(TIPOS_INSTITUICAO).optional(),
  unidade: textoOpcional(160),
  descricao: textoOpcional(2000),
  endereco: textoOpcional(300),
  territoryId: refOpcional(),
  worldPlaceId: refOpcional(),
  mantenedoraNome: textoOpcional(160),
  mantenedoraCompanyId: refOpcional(),
  mantenedoraOrganId: refOpcional(),
  responsavelNome: textoOpcional(160),
  responsavelCharacterId: refOpcional(),
  capacidadeTotal: capacidadeOpcional(),
  acessibilidade: acessibilidadeSchema.nullable().optional(),
  horarios: horariosSchema.nullable().optional(),
  estadoOperacional: z.enum(ESTADOS_OPERACIONAIS).optional(),
  notasMestre: textoOpcional(2000),
  motivo: z.string().trim().min(1).max(300),
  requestId: requestIdSchema.optional(),
}).strict();
export type InstituicaoPatch = z.infer<typeof instituicaoPatchSchema>;

export const instalacaoCreateSchema = z.object({
  nome: z.string().trim().min(1).max(160),
  tipo: z.string().trim().min(1).max(80),
  descricao: textoOpcional(2000),
  worldPlaceId: refOpcional(),
  capacidade: capacidadeOpcional(),
  acessibilidade: acessibilidadeSchema.nullable().optional(),
  horarios: horariosSchema.nullable().optional(),
  estadoOperacional: z.enum(ESTADOS_OPERACIONAIS),
  notasMestre: textoOpcional(2000),
  motivo: z.string().trim().min(1).max(300).optional(),
  requestId: requestIdSchema.optional(),
}).strict();
export type InstalacaoCreate = z.infer<typeof instalacaoCreateSchema>;

export const instalacaoPatchSchema = z.object({
  nome: z.string().trim().min(1).max(160).optional(),
  tipo: z.string().trim().min(1).max(80).optional(),
  descricao: textoOpcional(2000),
  worldPlaceId: refOpcional(),
  capacidade: capacidadeOpcional(),
  acessibilidade: acessibilidadeSchema.nullable().optional(),
  horarios: horariosSchema.nullable().optional(),
  estadoOperacional: z.enum(ESTADOS_OPERACIONAIS).optional(),
  notasMestre: textoOpcional(2000),
  motivo: z.string().trim().min(1).max(300),
  requestId: requestIdSchema.optional(),
}).strict();
export type InstalacaoPatch = z.infer<typeof instalacaoPatchSchema>;

export const arquivarSchema = z.object({
  motivo: z.string().trim().min(1).max(300),
  requestId: requestIdSchema.optional(),
}).strict();

export const CAMPOS_INSTITUICAO_MUTAVEIS = [
  "nome", "tipo", "unidade", "descricao", "endereco", "territoryId", "worldPlaceId",
  "mantenedoraNome", "mantenedoraCompanyId", "mantenedoraOrganId",
  "responsavelNome", "responsavelCharacterId", "capacidadeTotal",
  "acessibilidade", "horarios", "estadoOperacional", "notasMestre",
] as const;

export const CAMPOS_INSTALACAO_MUTAVEIS = [
  "nome", "tipo", "descricao", "worldPlaceId", "capacidade",
  "acessibilidade", "horarios", "estadoOperacional", "notasMestre",
] as const;

export type InstitutionRow = typeof institutions.$inferSelect;
export type InstitutionInstallationRow = typeof institutionInstallations.$inferSelect;
export type InstitutionRequestRow = typeof institutionRequests.$inferSelect;

/** Coerência de mantenedora: empresa OU órgão público (nunca ambos). */
export function validarCoerenciaInstituicao(
  v: { mantenedoraCompanyId?: string | null; mantenedoraOrganId?: string | null },
): string | null {
  if (v.mantenedoraCompanyId && v.mantenedoraOrganId) return "mantenedora_ambigua";
  return null;
}

export interface RefsInstituicao {
  territoryId?: string | null;
  worldPlaceId?: string | null;
  mantenedoraCompanyId?: string | null;
  mantenedoraOrganId?: string | null;
  responsavelCharacterId?: string | null;
}

/** Validação NaTx de todas as refs fracas: existem E pertencem à campanha.
 *  Lugar arquivado e personagem arquivado são rejeitados. */
export function validarRefsInstituicaoNaTx(
  tx: Tx,
  cid: string,
  refs: RefsInstituicao,
): string | null {
  if (refs.territoryId) {
    const t = tx.select({ id: territories.id }).from(territories)
      .where(and(eq(territories.id, refs.territoryId), eq(territories.campaignId, cid)))
      .limit(1).get();
    if (!t) return "territorio_inexistente";
  }
  if (refs.worldPlaceId) {
    const p = tx.select({ id: worldPlaces.id, arquivado: worldPlaces.arquivado }).from(worldPlaces)
      .where(and(eq(worldPlaces.id, refs.worldPlaceId), eq(worldPlaces.campaignId, cid)))
      .limit(1).get();
    if (!p) return "lugar_inexistente";
    if (p.arquivado) return "lugar_arquivado";
  }
  if (refs.mantenedoraCompanyId) {
    const e = tx.select({ id: companies.id }).from(companies)
      .where(and(eq(companies.id, refs.mantenedoraCompanyId), eq(companies.campaignId, cid)))
      .limit(1).get();
    if (!e) return "empresa_inexistente";
  }
  if (refs.mantenedoraOrganId) {
    const o = tx.select({ id: publicOrgans.id }).from(publicOrgans)
      .where(and(eq(publicOrgans.id, refs.mantenedoraOrganId), eq(publicOrgans.campaignId, cid)))
      .limit(1).get();
    if (!o) return "orgao_inexistente";
  }
  if (refs.responsavelCharacterId) {
    const c = tx.select({ id: characters.id, status: characters.status }).from(characters)
      .where(and(eq(characters.id, refs.responsavelCharacterId), eq(characters.campaignId, cid)))
      .limit(1).get();
    if (!c) return "personagem_inexistente";
    if (c.status === "arquivado") return "personagem_arquivado";
  }
  return null;
}

/** Idempotência por operação: (campaignId, requestId) cobre create e
 *  mutações; hash divergente → requestid_divergente (409). */
export function consultarPedidoInstituicaoNaTx(
  tx: Tx,
  cid: string,
  requestId: string | undefined,
  payloadHash: string | null,
): InstitutionRequestRow | null {
  if (!requestId) return null;
  const row = tx.select().from(institutionRequests)
    .where(and(eq(institutionRequests.campaignId, cid), eq(institutionRequests.requestId, requestId)))
    .limit(1).get();
  if (!row) return null;
  if (row.payloadHash !== payloadHash) throw new Error("requestid_divergente");
  return row;
}

export function gravarPedidoInstituicaoNaTx(
  tx: Tx,
  cid: string,
  requestId: string | undefined,
  institutionId: string,
  installationId: string | null,
  op: string,
  payloadHash: string | null,
) {
  if (!requestId) return;
  tx.insert(institutionRequests).values({
    campaignId: cid, requestId, institutionId, installationId,
    op, payloadHash: payloadHash ?? "", createdAt: new Date(),
  }).run();
}

export function hashInstituicao(
  atorMembershipId: string,
  op: string,
  dados: Record<string, unknown>,
): string {
  return createHash("sha256")
    .update(JSON.stringify({ ator: atorMembershipId, op, dados }))
    .digest("hex");
}

/** Auditoria transacional do domínio institucional (privado/institucional):
 *  grava em audit_logs na MESMA tx da mutação, com autor, data de jogo,
 *  motivo, versão anterior e snapshot do registro anterior. */
export function auditarInstituicaoNaTx(
  tx: Tx,
  actorId: string | null,
  cid: string,
  action: string,
  detail: {
    instituicaoId: string;
    instalacaoId?: string | null;
    mundoAgoraMs: number;
    motivo: string | null;
    versaoAnterior: number | null;
    versaoNova: number;
    registroAnterior: Record<string, unknown> | null;
    registroNovo?: Record<string, unknown> | null;
    camposAlterados?: string[];
    op: string;
  },
) {
  tx.insert(auditLogs).values({
    id: randomUUID(),
    actorId,
    campaignId: cid,
    guildId: null,
    action,
    detail,
    createdAt: new Date(),
  }).run();
}

function iso(v: Date | null | undefined) {
  return v instanceof Date ? v.toISOString() : null;
}

export function snapshotInstituicao(row: InstitutionRow) {
  return {
    id: row.id, campaignId: row.campaignId, nome: row.nome, tipo: row.tipo,
    unidade: row.unidade, descricao: row.descricao, endereco: row.endereco,
    territoryId: row.territoryId, worldPlaceId: row.worldPlaceId,
    mantenedoraNome: row.mantenedoraNome,
    mantenedoraCompanyId: row.mantenedoraCompanyId,
    mantenedoraOrganId: row.mantenedoraOrganId,
    responsavelNome: row.responsavelNome,
    responsavelCharacterId: row.responsavelCharacterId,
    capacidadeTotal: row.capacidadeTotal,
    acessibilidade: row.acessibilidade ?? null,
    horarios: row.horarios ?? null,
    estadoOperacional: row.estadoOperacional,
    notasMestre: row.notasMestre,
    arquivado: row.arquivado, versao: row.versao,
    createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt),
  };
}

export function snapshotInstalacao(row: InstitutionInstallationRow) {
  return {
    id: row.id, campaignId: row.campaignId, institutionId: row.institutionId,
    nome: row.nome, tipo: row.tipo, descricao: row.descricao,
    worldPlaceId: row.worldPlaceId, capacidade: row.capacidade,
    acessibilidade: row.acessibilidade ?? null,
    horarios: row.horarios ?? null,
    estadoOperacional: row.estadoOperacional,
    notasMestre: row.notasMestre,
    arquivado: row.arquivado, versao: row.versao,
    createdAt: iso(row.createdAt), updatedAt: iso(row.updatedAt),
  };
}

/** Projeção allowlist: jogador/espectador recebem só dados públicos;
 *  ids internos de mantenedora/responsável e notasMestre nunca saem. */
export function projetarInstituicao(
  row: InstitutionRow,
  mestre: boolean,
  nomes?: { mantenedora?: string | null; responsavel?: string | null },
) {
  if (mestre) return { ...row };
  return {
    id: row.id,
    nome: row.nome,
    tipo: row.tipo,
    unidade: row.unidade,
    descricao: row.descricao,
    endereco: row.endereco,
    territoryId: row.territoryId,
    worldPlaceId: row.worldPlaceId,
    mantenedoraNome: row.mantenedoraNome ?? nomes?.mantenedora ?? null,
    responsavelNome: row.responsavelNome ?? nomes?.responsavel ?? null,
    capacidadeTotal: row.capacidadeTotal,
    acessibilidade: row.acessibilidade ?? null,
    horarios: row.horarios ?? null,
    estadoOperacional: row.estadoOperacional,
    arquivado: row.arquivado,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function projetarInstalacao(row: InstitutionInstallationRow, mestre: boolean) {
  if (mestre) return { ...row };
  return {
    id: row.id,
    nome: row.nome,
    tipo: row.tipo,
    descricao: row.descricao,
    worldPlaceId: row.worldPlaceId,
    capacidade: row.capacidade,
    acessibilidade: row.acessibilidade ?? null,
    horarios: row.horarios ?? null,
    estadoOperacional: row.estadoOperacional,
    arquivado: row.arquivado,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** Resolve nomes públicos de mantenedora/responsável referenciados,
 *  em lote, sem vazar ids internos. */
export function resolverNomesInstituicoes(
  tx: Tx,
  cid: string,
  rows: InstitutionRow[],
): Map<string, { mantenedora?: string | null; responsavel?: string | null }> {
  const out = new Map<string, { mantenedora?: string | null; responsavel?: string | null }>();
  const companyIds = [...new Set(rows.map((r) => r.mantenedoraCompanyId).filter((x): x is string => !!x))];
  const organIds = [...new Set(rows.map((r) => r.mantenedoraOrganId).filter((x): x is string => !!x))];
  const charIds = [...new Set(rows.map((r) => r.responsavelCharacterId).filter((x): x is string => !!x))];
  const companiesPorId = new Map<string, string>();
  const organsPorId = new Map<string, string>();
  const charsPorId = new Map<string, string>();
  for (const id of companyIds) {
    const r = tx.select({ name: companies.name }).from(companies)
      .where(and(eq(companies.id, id), eq(companies.campaignId, cid))).limit(1).get();
    if (r) companiesPorId.set(id, r.name);
  }
  for (const id of organIds) {
    const r = tx.select({ nome: publicOrgans.nome }).from(publicOrgans)
      .where(and(eq(publicOrgans.id, id), eq(publicOrgans.campaignId, cid))).limit(1).get();
    if (r) organsPorId.set(id, r.nome);
  }
  for (const id of charIds) {
    const r = tx.select({ name: characters.name }).from(characters)
      .where(and(eq(characters.id, id), eq(characters.campaignId, cid))).limit(1).get();
    if (r) charsPorId.set(id, r.name);
  }
  for (const row of rows) {
    out.set(row.id, {
      mantenedora: row.mantenedoraCompanyId
        ? companiesPorId.get(row.mantenedoraCompanyId) ?? null
        : row.mantenedoraOrganId
          ? organsPorId.get(row.mantenedoraOrganId) ?? null
          : null,
      responsavel: row.responsavelCharacterId
        ? charsPorId.get(row.responsavelCharacterId) ?? null
        : null,
    });
  }
  return out;
}
