// Resolução e composição de fontes tipadas da Internet (#411 editorial,
// contrato TG 7259342819 + Dono 7259422483): a fonte é REFERÊNCIA
// (campanha+tipo+id) resolvida dentro da tx — nunca `fonteRef` livre
// como prova. No MVP só 'civil_registry_event' é fonte de fato;
// publicações jamais entram (mata a cadeia rumor→fato, INTER C2).
// Composição factual limitada: título/corpo saem SOMENTE de campos
// públicos allowlisted da fonte confirmada — nunca antes/depois bruto,
// dadosRestritos, ids internos ou conteúdo do ato além do público.
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  campaignTimeline, characters, civilRecords, civilRegistryEvents,
  internetPublicacaoFontes, orgMembers, publicOrgans, territories,
} from "../db/schema.js";
import type { Tx } from "./titularidade.js";

const db = getDb();

export interface FonteTipada {
  fonteTipo: string;
  fonteId: string;
}

export interface FonteResolvida {
  evento: typeof civilRegistryEvents.$inferSelect;
  timeline: typeof campaignTimeline.$inferSelect;
}

export type ResultadoFonte =
  | { ok: true; fonte: FonteResolvida }
  | { ok: false; codigo: string };

/** Resolve a fonte DENTRO da tx do caller: evento civil existe na
 *  campanha E tem projeção campaign_timeline 'confirmado'+'publica'.
 *  WHERE duplo por campaignId (IDOR cross-campaign → fonte_inexistente).
 *  Fonte privada/pendente/restrita → fonte_nao_publica; tipo fora do
 *  MVP → fonte_tipo_invalido. */
export function resolverFontePublicaNaTx(
  tx: Tx, cid: string, fonte: FonteTipada,
): ResultadoFonte {
  if (fonte.fonteTipo !== "civil_registry_event") {
    return { ok: false, codigo: "fonte_tipo_invalido" };
  }
  const [evento] = tx.select().from(civilRegistryEvents)
    .where(and(
      eq(civilRegistryEvents.id, fonte.fonteId),
      eq(civilRegistryEvents.campaignId, cid),
    )).limit(1).all();
  if (!evento) return { ok: false, codigo: "fonte_inexistente" };
  const [tl] = tx.select().from(campaignTimeline)
    .where(and(
      eq(campaignTimeline.campaignId, cid),
      eq(campaignTimeline.fonteTipo, "civil_registry_event"),
      eq(campaignTimeline.fonteId, fonte.fonteId),
      eq(campaignTimeline.statusCanonico, "confirmado"),
      eq(campaignTimeline.visibilidade, "publica"),
    )).limit(1).all();
  if (!tl) return { ok: false, codigo: "fonte_nao_publica" };
  return { ok: true, fonte: { evento, timeline: tl } };
}

// ---------- Metadado seguro para feed/resposta ----------
// Contrato TG §5: feed expõe só tipo+data+rótulo — nunca conteúdo do
// ato, ids internos ou depois/antes.

const ROTULO_ACAO: Record<string, string> = {
  "civil.criar": "Registro civil",
  "civil.alterar": "Atualização de registro civil",
  "civil.validar": "Validação de registro civil",
  "orgao.criar": "Órgão público",
  "orgao.alterar": "Atualização de órgão público",
  "orgao.nomear": "Nomeação em órgão público",
  "orgao.exonerar": "Exoneração em órgão público",
  "orgao.sucessao": "Sucessão em órgão público",
  "territorio.criar": "Território",
  "territorio.alterar": "Atualização de território",
  "territorio.excluir": "Território extinto",
};

export function rotuloSeguroEvento(acao: string): string {
  return ROTULO_ACAO[acao] ?? "Ato público";
}

// ---------- Composição factual (Dono P1-4) ----------
// Allowlist de campos PÚBLICOS por entidade — depois JSON é filtrado;
// nomes institucionais/personagem resolvem nas tabelas públicas.
// Nada de dadosRestritos, ids ou campos fora da lista.

const CAMPOS_PUBLICOS: Record<string, Set<string>> = {
  civil_record: new Set(["nomeCivil", "nomeSocial", "dataNascimento", "sexo", "genero", "estadoCivil", "nacionalidade", "situacao"]),
  public_organ: new Set(["nome", "tipo", "sigla"]),
  org_member: new Set(["cargo", "status", "motivo"]),
  territory: new Set(["nome", "tipo"]),
};

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function camposPublicosDe(depois: unknown, entidade: string): Record<string, string> {
  const allow = CAMPOS_PUBLICOS[entidade];
  const out: Record<string, string> = {};
  if (!depois || typeof depois !== "object" || Array.isArray(depois) || !allow) return out;
  for (const [k, v] of Object.entries(depois as Record<string, unknown>)) {
    if (!allow.has(k)) continue;
    const s = str(v);
    if (s) out[k] = s;
  }
  return out;
}

const LABEL_CAMPO: Record<string, string> = {
  nomeCivil: "nome civil", nomeSocial: "nome social", dataNascimento: "nascimento",
  sexo: "sexo", genero: "gênero", estadoCivil: "estado civil", nacionalidade: "nacionalidade",
  situacao: "situação", nome: "nome", tipo: "tipo", sigla: "sigla",
  cargo: "cargo", status: "status", motivo: "motivo",
};

interface Resolvido {
  nomeEntidade: string | null;   // nome público do ente afetado
  nomeAgente: string | null;     // personagem afetado (eventos de órgão)
  contexto: string | null;       // órgão/território pai quando aplicável
}

/** Resolve nomes públicos da entidade afetada — só dados que já são
 *  públicos por DP-civil (nome civil, nome do órgão, nome do
 *  personagem, nome do território). Retorna nulls quando a linha
 *  entidade não existe mais → composição falha fechada. */
function resolverNomes(tx: Tx, cid: string, e: typeof civilRegistryEvents.$inferSelect): Resolvido | null {
  const base: Resolvido = { nomeEntidade: null, nomeAgente: null, contexto: null };
  switch (e.entidade) {
    case "civil_record": {
      const [r] = tx.select({ nomeCivil: civilRecords.nomeCivil, nomeSocial: civilRecords.nomeSocial })
        .from(civilRecords)
        .where(and(eq(civilRecords.id, e.entidadeId), eq(civilRecords.campaignId, cid)))
        .limit(1).all();
      if (!r) return null;
      base.nomeEntidade = r.nomeSocial ?? r.nomeCivil;
      return base;
    }
    case "public_organ": {
      const [o] = tx.select({ nome: publicOrgans.nome })
        .from(publicOrgans)
        .where(and(eq(publicOrgans.id, e.entidadeId), eq(publicOrgans.campaignId, cid)))
        .limit(1).all();
      if (!o) return null;
      base.nomeEntidade = o.nome;
      return base;
    }
    case "org_member": {
      const [m] = tx.select({ cargo: orgMembers.cargo, organId: orgMembers.organId, characterId: orgMembers.characterId })
        .from(orgMembers)
        .where(and(eq(orgMembers.id, e.entidadeId), eq(orgMembers.campaignId, cid)))
        .limit(1).all();
      if (!m) return null;
      const [org] = tx.select({ nome: publicOrgans.nome }).from(publicOrgans)
        .where(and(eq(publicOrgans.id, m.organId), eq(publicOrgans.campaignId, cid))).limit(1).all();
      const [pers] = tx.select({ name: characters.name }).from(characters)
        .where(and(eq(characters.id, m.characterId), eq(characters.campaignId, cid))).limit(1).all();
      if (!org || !pers) return null;
      base.nomeEntidade = org.nome;
      base.nomeAgente = pers.name;
      base.contexto = m.cargo;
      return base;
    }
    case "territory": {
      const [t] = tx.select({ nome: territories.nome })
        .from(territories)
        .where(and(eq(territories.id, e.entidadeId), eq(territories.campaignId, cid)))
        .limit(1).all();
      if (!t) return null;
      base.nomeEntidade = t.nome;
      return base;
    }
    default:
      return null;
  }
}

/** Compõe título+corpo da reportagem SOMENTE com campos públicos
 *  allowlisted + nomes resolvidos. Retorna null quando a fonte não
 *  sustenta conteúdo → caller responde 'dados_insuficientes'. */
export function comporDaFonte(
  tx: Tx, cid: string, fonte: FonteResolvida,
): { titulo: string; corpo: string } | null {
  const e = fonte.evento;
  const nomes = resolverNomes(tx, cid, e);
  if (!nomes) return null;
  const campos = camposPublicosDe(e.depois, e.entidade);
  const alvo = nomes.nomeEntidade ?? campos.nomeCivil ?? campos.nome ?? null;
  if (!alvo) return null;

  let titulo: string;
  let corpo: string;
  const detalhes = Object.entries(campos)
    .filter(([k]) => k !== "nome" && k !== "nomeCivil")
    .map(([k, v]) => `- ${LABEL_CAMPO[k] ?? k}: ${v}`)
    .join("\n");

  switch (e.acao) {
    case "civil.criar":
      titulo = `Registro civil: ${alvo}`;
      corpo = `Foi registrado o civil de ${alvo}.${detalhes ? `\n\n${detalhes}` : ""}`;
      break;
    case "civil.alterar":
    case "civil.validar":
      titulo = `Atualização de registro civil: ${alvo}`;
      corpo = `O registro civil de ${alvo} foi atualizado.${detalhes ? `\n\n${detalhes}` : ""}`;
      break;
    case "orgao.criar":
      titulo = `Órgão público: ${alvo}`;
      corpo = `Foi criado o órgão público ${alvo}.${detalhes ? `\n\n${detalhes}` : ""}`;
      break;
    case "orgao.alterar":
      titulo = `Atualização de órgão público: ${alvo}`;
      corpo = `O órgão público ${alvo} foi atualizado.${detalhes ? `\n\n${detalhes}` : ""}`;
      break;
    case "orgao.nomear":
      if (!nomes.nomeAgente) return null;
      titulo = `${nomes.nomeAgente} assume cargo em ${alvo}`;
      corpo = `${nomes.nomeAgente} foi nomeado(a) para ${nomes.contexto ?? "cargo"} no órgão ${alvo}.${detalhes ? `\n\n${detalhes}` : ""}`;
      break;
    case "orgao.exonerar":
      if (!nomes.nomeAgente) return null;
      titulo = `Exoneração em ${alvo}`;
      corpo = `${nomes.nomeAgente} foi exonerado(a) do cargo ${nomes.contexto ?? ""} no órgão ${alvo}.${detalhes ? `\n\n${detalhes}` : ""}`.replace("  ", " ");
      break;
    case "orgao.sucessao":
      if (!nomes.nomeAgente) return null;
      titulo = `Sucessão em ${alvo}`;
      corpo = `${nomes.nomeAgente} assumiu ${nomes.contexto ?? "cargo"} no órgão ${alvo} em sucessão.${detalhes ? `\n\n${detalhes}` : ""}`;
      break;
    case "territorio.criar":
      titulo = `Território: ${alvo}`;
      corpo = `Foi instituído o território ${alvo}.${detalhes ? `\n\n${detalhes}` : ""}`;
      break;
    case "territorio.alterar":
      titulo = `Atualização de território: ${alvo}`;
      corpo = `O território ${alvo} foi atualizado.${detalhes ? `\n\n${detalhes}` : ""}`;
      break;
    case "territorio.excluir":
      titulo = `Território extinto: ${alvo}`;
      corpo = `O território ${alvo} foi extinto.${detalhes ? `\n\n${detalhes}` : ""}`;
      break;
    default:
      return null;
  }
  return { titulo, corpo };
}

// ---------- Leitura pública (feed/detalhe) ----------
// Metadado seguro por publicação: {fonteTipo, rotulo, ocorridoEm} —
// nunca fonteId/id interno nem conteúdo do ato (TG §5, INTER B4).

export interface FonteSegura {
  fonteTipo: string;
  rotulo: string;
  ocorridoEm: Date | null;
}

/** Fontes tipadas das publicações → metadados seguros indexados por
 *  publicacaoId. Lote único (sem N+1); fonteTipo fora do conhecido
 *  ainda aparece com rótulo genérico — publicação nunca é fonte. */
export async function fontesSegurasDasPublicacoes(
  cid: string, publicacaoIds: string[],
): Promise<Map<string, FonteSegura[]>> {
  const mapa = new Map<string, FonteSegura[]>();
  if (!publicacaoIds.length) return mapa;
  const rows = await db.select().from(internetPublicacaoFontes)
    .where(and(
      eq(internetPublicacaoFontes.campaignId, cid),
      inArray(internetPublicacaoFontes.publicacaoId, publicacaoIds),
    ));
  const eventoIds = [...new Set(
    rows.filter((r) => r.fonteTipo === "civil_registry_event").map((r) => r.fonteId),
  )];
  const eventos = eventoIds.length
    ? await db.select({
        id: civilRegistryEvents.id, acao: civilRegistryEvents.acao,
        createdAt: civilRegistryEvents.createdAt,
      }).from(civilRegistryEvents)
        .where(and(
          eq(civilRegistryEvents.campaignId, cid),
          inArray(civilRegistryEvents.id, eventoIds),
        ))
    : [];
  const evPorId = new Map(eventos.map((e) => [e.id, e]));
  for (const r of rows) {
    const ev = r.fonteTipo === "civil_registry_event" ? evPorId.get(r.fonteId) : undefined;
    const lista = mapa.get(r.publicacaoId) ?? [];
    lista.push({
      fonteTipo: r.fonteTipo,
      rotulo: ev ? rotuloSeguroEvento(ev.acao) : "Fonte pública",
      ocorridoEm: ev?.createdAt ?? null,
    });
    mapa.set(r.publicacaoId, lista);
  }
  return mapa;
}

/** Órgãos emissores das publicações → {nome,sigla} por organId.
 *  Selo institucional do comunicado (Dono P1-2) — só nomes públicos. */
export async function orgaosEmissores(
  cid: string, organIds: string[],
): Promise<Map<string, { nome: string; sigla: string | null }>> {
  const mapa = new Map<string, { nome: string; sigla: string | null }>();
  const ids = [...new Set(organIds.filter(Boolean))];
  if (!ids.length) return mapa;
  const rows = await db.select({ id: publicOrgans.id, nome: publicOrgans.nome, sigla: publicOrgans.sigla })
    .from(publicOrgans)
    .where(and(eq(publicOrgans.campaignId, cid), inArray(publicOrgans.id, ids)));
  for (const o of rows) mapa.set(o.id, { nome: o.nome, sigla: o.sigla });
  return mapa;
}
