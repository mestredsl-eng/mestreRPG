import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/index.js";
import { auditLogs, characters, deathOccurrences, mapMarkers, worldPlaces } from "../db/schema.js";
import { mapasVisiveisNaTx } from "./caminhos.js";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
const referencia = z.string().min(1).max(128);
const coordenada = z.number().min(0).max(1).nullable();
const descobertoPor = z.array(referencia).max(100);

const campos = z.object({
  tipo: z.enum(["pista", "evidencia", "objeto", "cadaver", "testemunha", "esconderijo", "ocorrencia"]),
  titulo: z.string().trim().min(1).max(160),
  descricao: z.string().max(4000),
  placeId: referencia.nullable(),
  deathOccurrenceId: referencia.nullable(),
  posX: coordenada,
  posY: coordenada,
  visibilidade: z.enum(["mestre", "descoberta", "publica"]),
  descobertoPor,
  arquivado: z.boolean(),
}).strict();

export const criarMarcadorSchema = campos.partial({
  descricao: true, placeId: true, deathOccurrenceId: true, posX: true, posY: true,
  visibilidade: true, descobertoPor: true, arquivado: true,
});
export const editarMarcadorSchema = campos.partial().refine((v) => Object.keys(v).length > 0);
export const editarMarcadorComVersaoSchema = campos.partial().extend({
  expectedUpdatedAt: z.iso.datetime(),
}).refine((v) => Object.keys(v).some((k) => k !== "expectedUpdatedAt"));
export const paginaMarcadoresSchema = z.object({
  cursorMarcadores: referencia.optional(),
  limiteMarcadores: z.coerce.number().int().min(1).max(100).default(50),
});

export const marcadoresPacoteSchema = z.array(campos.extend({
  id: referencia,
  campaignId: referencia,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})).optional();

export interface ReferenciasMarcadoresPacote {
  lugarIds: ReadonlySet<string>;
  deathOccurrenceIds: ReadonlySet<string>;
  personagemIds: ReadonlySet<string>;
}

/** Remove concessões de descoberta cujo personagem já não existe no pacote.
 * O marcador permanece íntegro; sem o personagem, não há mais identidade a
 * quem atribuir a descoberta. */
export function reconciliarDescobridoresAusentes<T extends { descobertoPor: string[] }>(
  rows: readonly T[],
  personagemIds: ReadonlySet<string>,
): T[] {
  return rows.map((row) => ({
    ...row,
    descobertoPor: row.descobertoPor.filter((id) => personagemIds.has(id)),
  }));
}

/** Evita colisões da PK global ao restaurar pacotes de campanhas distintas.
 * IDs de marcador não são referências relacionais: em conflito, remapeia só
 * o marcador restaurado, preservando todos os demais vínculos do registro. */
export function reconciliarIdsMarcadoresEmConflito<T extends { id: string }>(
  rows: readonly T[],
  idsOcupados: ReadonlySet<string>,
): T[] {
  const usados = new Set(idsOcupados);
  return rows.map((row) => {
    if (!usados.has(row.id)) {
      usados.add(row.id);
      return row;
    }
    let id = randomUUID();
    while (usados.has(id)) id = randomUUID();
    usados.add(id);
    return { ...row, id };
  });
}

export function validarMarcadoresPacote(
  rows: unknown,
  campaignId: string,
  referencias?: ReferenciasMarcadoresPacote,
): boolean {
  const parsed = marcadoresPacoteSchema.safeParse(rows);
  if (!parsed.success) return false;
  const ids = new Set<string>();
  for (const row of parsed.data ?? []) {
    if (row.campaignId !== campaignId || ids.has(row.id) || (row.posX === null) !== (row.posY === null)) return false;
    // No pacote, vínculos fracos precisam continuar resolvíveis no estado
    // final que será restaurado; do contrário a pista fica invisível.
    if (referencias && row.placeId !== null && !referencias.lugarIds.has(row.placeId)) return false;
    if (referencias && row.deathOccurrenceId !== null
      && !referencias.deathOccurrenceIds.has(row.deathOccurrenceId)) return false;
    // descobertoPor é vínculo histórico fraco: personagens podem ter sido
    // excluídos depois da descoberta. A restauração remove apenas esses IDs
    // órfãos, sem rejeitar um pacote exportado pelo próprio servidor.
    ids.add(row.id);
  }
  return true;
}

type Mutacao = z.infer<typeof editarMarcadorSchema>;
type Pagina = z.infer<typeof paginaMarcadoresSchema>;
type Salvamento = { marcador: typeof mapMarkers.$inferSelect } | { erro: string; status: 400 | 404 | 409 };

export function salvarMarcadorNaTx(
  tx: Tx, campaignId: string, actorId: string, dados: Mutacao, id?: string, expectedUpdatedAt?: string,
): Salvamento {
  const atual = id ? tx.select().from(mapMarkers).where(and(
    eq(mapMarkers.campaignId, campaignId), eq(mapMarkers.id, id),
  )).get() : undefined;
  if (id && !atual) return { erro: "marcador_nao_encontrado", status: 404 } as const;
  if (id && (!expectedUpdatedAt || new Date(expectedUpdatedAt).getTime() !== atual!.updatedAt.getTime())) {
    return { erro: "marcador_desatualizado", status: 409 } as const;
  }
  const { id: _id, campaignId: _campanha, createdAt: _criacao, updatedAt: _atualizacao, ...anteriores } = atual ?? {};
  const novos = campos.parse({
    descricao: "", placeId: null, deathOccurrenceId: null, posX: null, posY: null,
    visibilidade: "mestre", descobertoPor: [], arquivado: false,
    ...anteriores,
    ...dados,
  });
  if ((novos.posX === null) !== (novos.posY === null)) {
    return { erro: "coordenadas_parciais", status: 400 } as const;
  }
  if (novos.placeId && (dados.placeId !== undefined || !atual) && !tx.select({ id: worldPlaces.id })
    .from(worldPlaces).where(and(
      eq(worldPlaces.campaignId, campaignId), eq(worldPlaces.id, novos.placeId), eq(worldPlaces.arquivado, false),
    )).get()) {
    return { erro: "lugar_invalido", status: 400 } as const;
  }
  if (novos.deathOccurrenceId && (dados.deathOccurrenceId !== undefined || !atual) && !tx.select({ id: deathOccurrences.id })
    .from(deathOccurrences).where(and(
      eq(deathOccurrences.campaignId, campaignId), eq(deathOccurrences.id, novos.deathOccurrenceId),
    )).get()) {
    return { erro: "ocorrencia_invalida", status: 400 } as const;
  }
  novos.descobertoPor = [...new Set(novos.descobertoPor)].sort();
  if (dados.descobertoPor !== undefined && novos.descobertoPor.length) {
    // IDs já persistidos são referências históricas: personagens excluídos
    // não podem ser reatribuídos, mas também não devem impedir novas concessões.
    // Validamos no banco somente os IDs adicionados nesta mutação.
    const anterioresPersistidos = new Set(atual?.descobertoPor ?? []);
    const novosIds = novos.descobertoPor.filter((personagem) => !anterioresPersistidos.has(personagem));
    if (novosIds.length) {
      const encontrados = tx.select({ id: characters.id }).from(characters).where(and(
        eq(characters.campaignId, campaignId), inArray(characters.id, novosIds),
      )).all();
      if (encontrados.length !== novosIds.length) {
        return { erro: "personagem_invalido", status: 400 } as const;
      }
    }
  }

  // Monotonicidade por marcador: duas gravações no mesmo milissegundo ainda
  // precisam produzir versões distintas para o controle otimista de PATCH.
  const instante = new Date(Math.max(Date.now(), (atual?.updatedAt.getTime() ?? 0) + 1));
  const marcador = {
    id: atual?.id ?? crypto.randomUUID(), campaignId, ...novos,
    createdAt: atual?.createdAt ?? instante, updatedAt: instante,
  };
  if (atual) {
    tx.update(mapMarkers).set({ ...novos, updatedAt: instante }).where(and(
      eq(mapMarkers.campaignId, campaignId), eq(mapMarkers.id, atual.id),
    )).run();
  } else {
    tx.insert(mapMarkers).values(marcador).run();
  }
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), campaignId, actorId, createdAt: instante,
    action: atual ? "mapa.marcador.editar" : "mapa.marcador.criar",
    detail: {
      marcadorId: marcador.id, visibilidade: novos.visibilidade, arquivado: novos.arquivado,
      concedidos: novos.descobertoPor.filter((personagem) => !atual?.descobertoPor.includes(personagem)),
      revogados: (atual?.descobertoPor ?? []).filter((personagem) => !novos.descobertoPor.includes(personagem)),
    },
  }).run();
  return { marcador };
}

function cursor(pagina: Pagina) {
  return pagina.cursorMarcadores ? gt(mapMarkers.id, pagina.cursorMarcadores) : undefined;
}

function paginar<T extends { id: string }>(linhas: T[], limite: number) {
  const marcadores = linhas.slice(0, limite);
  return { marcadores, proximoCursorMarcadores: linhas.length > limite ? marcadores.at(-1)!.id : null };
}

export function listarMarcadoresMestreNaTx(tx: Tx, campaignId: string, pagina: Pagina) {
  const linhas = tx.select().from(mapMarkers).where(and(
    eq(mapMarkers.campaignId, campaignId), cursor(pagina),
  )).orderBy(asc(mapMarkers.id)).limit(pagina.limiteMarcadores + 1).all();
  return paginar(linhas, pagina.limiteMarcadores);
}

export function projetarMarcadoresNaTx(
  tx: Tx,
  campaignId: string,
  characterId: string,
  alcance: string[],
  pagina: Pagina,
  membershipIds: string[] = [],
) {
  // Projeção explícita: ligações administrativas e destinatários não são enviados ao navegador.
  const linhas = tx.select({
    id: mapMarkers.id, tipo: mapMarkers.tipo, titulo: mapMarkers.titulo, descricao: mapMarkers.descricao,
    placeId: mapMarkers.placeId, posX: mapMarkers.posX, posY: mapMarkers.posY,
  }).from(mapMarkers).where(and(
    eq(mapMarkers.campaignId, campaignId), eq(mapMarkers.arquivado, false), cursor(pagina),
    or(isNull(mapMarkers.placeId), alcance.length ? inArray(mapMarkers.placeId, alcance) : undefined),
    or(
      eq(mapMarkers.visibilidade, "publica"),
      and(eq(mapMarkers.visibilidade, "descoberta"), sql`exists (
        select 1 from json_each(${mapMarkers.descobertoPor}) where value = ${characterId}
      )`),
    ),
  )).orderBy(asc(mapMarkers.id)).limit(pagina.limiteMarcadores + 1).all();
  const paginaProjetada = paginar(linhas, pagina.limiteMarcadores);
  const placeIds = [...new Set(paginaProjetada.marcadores
    .map((marcador) => marcador.placeId)
    .filter((id): id is string => typeof id === "string" && id.length > 0))];
  const lugares = placeIds.length
    ? tx.select({ id: worldPlaces.id, mapaFileId: worldPlaces.mapaFileId })
      .from(worldPlaces).where(and(
        eq(worldPlaces.campaignId, campaignId),
        eq(worldPlaces.arquivado, false),
        inArray(worldPlaces.id, placeIds),
      )).all()
    : [];
  const mapaIds = [...new Set(lugares
    .map((lugar) => lugar.mapaFileId)
    .filter((id): id is string => typeof id === "string" && id.length > 0))];
  const mapasVisiveis = mapasVisiveisNaTx(tx, campaignId, mapaIds, membershipIds);
  const mapaPorLugar = new Map(lugares.map((lugar) => [lugar.id, lugar.mapaFileId]));

  return {
    marcadores: paginaProjetada.marcadores.map((marcador) => {
      const mapaId = marcador.placeId ? mapaPorLugar.get(marcador.placeId) : null;
      const mapaOk = !!mapaId && mapasVisiveis.has(mapaId);
      return {
        ...marcador,
        // Coordenadas de pistas também são relativas à imagem do lugar.
        // Sem mapa acessível (ou sem lugar), a pista continua visível,
        // mas sua posição não pode ser inferida pela resposta HTTP.
        posX: mapaOk ? marcador.posX : null,
        posY: mapaOk ? marcador.posY : null,
      };
    }),
    proximoCursorMarcadores: paginaProjetada.proximoCursorMarcadores,
  };
}
