// N1 (#286, contrato TG 7390226907): habitante NPC + níveis de
// detalhamento progressivo. `characters.data.nivel_detalhe` ∈
// {comum, relevante, atuante} — default 'comum' para isNpc=true;
// personagens de jogador NUNCA recebem o campo.
//
// Modelo de projeção (fail-closed):
//  - comum: dados essenciais — esconde chaves de nível superior;
//  - relevante: comum + personalidade/objetivos/memória/relações/
//    histórico/recursos — esconde o bloco de ficha Caçadores & Caçados;
//  - atuante: ficha integral — mesmos characters.id/template/sheet,
//    nunca personagem novo.
// Chaves de ficha são resolvidas pela ESTRUTURA do templateVersion
// (sheet_versions.structure → mapaCampos) — ids arbitrários, nunca
// lista hardcoded. Conteúdo livre de nível 'relevante' segue a
// convenção: chaves listadas em CAMPOS_NIVEL_RELEVANTE ficam ocultas
// em 'comum'.
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, sheetTemplates, sheetVersions,
} from "../db/schema.js";
import {
  estruturaFichaSchema, mapaCampos, todosCampos, validarFicha, type EstruturaFicha,
} from "./ficha.js";
import { carregarRegrasSincrono, validarRegras } from "./regras.js";
import { retirarTierNpcDaProjecao, tierNpcDe } from "./npc-tier.js";
import { registrarEventoCivil } from "./civil-organs.js";

const db = getDb();

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const NIVEIS_DETALHE = ["comum", "relevante", "atuante"] as const;
export type NivelDetalhe = (typeof NIVEIS_DETALHE)[number];
export const NIVEL_DETALHE_PADRAO: NivelDetalhe = "comum";

/** Chaves de `data` que só existem a partir do nível 'relevante'
 *  (personalidade, objetivos, memória, relações, histórico, recursos).
 *  Convenção documentada — conteúdo novo de nível intermediário usa
 *  estas chaves ou o sub-objeto `data.relevante`. */
export const CAMPOS_NIVEL_RELEVANTE = [
  "relevante", "personalidade", "objetivos", "historico", "recursos", "relacoes",
] as const;
const RELEVANTE_SET = new Set<string>(CAMPOS_NIVEL_RELEVANTE);

export function nivelDetalheDe(data: unknown): NivelDetalhe {
  const v = (data as Record<string, unknown> | null | undefined)?.nivel_detalhe;
  return v === "relevante" || v === "atuante" ? v : NIVEL_DETALHE_PADRAO;
}

/** Grava o nível no data do NPC (caller garante isNpc). */
export function comNivelDetalhe(data: Record<string, unknown>, nivel: NivelDetalhe): Record<string, unknown> {
  return { ...data, nivel_detalhe: nivel };
}

/** Ficha Caçadores & Caçados do personagem: estrutura do
 *  templateVersion + ids dos campos. Null quando não resolvível. */
export function estruturaDoPersonagemNaTx(
  tx: Pick<typeof db, "select">, templateVersionId: string | null | undefined,
): { estrutura: EstruturaFicha; camposIds: Set<string> } | null {
  if (!templateVersionId) return null;
  const [ver] = tx.select({ structure: sheetVersions.structure })
    .from(sheetVersions).where(eq(sheetVersions.id, templateVersionId)).limit(1).all();
  if (!ver?.structure) return null;
  const parse = estruturaFichaSchema.safeParse(ver.structure);
  if (!parse.success) return null;
  return { estrutura: parse.data, camposIds: new Set(mapaCampos(parse.data).keys()) };
}

/** Projeção fail-closed do `data` conforme o nível:
 *  - comum: sem chaves de ficha (ids da estrutura) e sem CAMPOS_NIVEL_RELEVANTE;
 *  - relevante: sem chaves de ficha (bloco Caçadores oculto);
 *  - atuante: integral.
 *  Chaves `__*` de infraestrutura (npcVisivel/diretorio/hp/morte)
 *  são preservadas, mas `__simulacao` é sempre removida desta projeção:
 *  o estado interno de rotina só pode ser lido pelo endpoint administrativo
 *  do Mestre. */
export function projetarDataNpcPorNivel(
  data: Record<string, unknown> | null | undefined,
  nivel: NivelDetalhe,
  camposIds: Set<string> | null,
): Record<string, unknown> {
  const d = { ...(data ?? {}) };
  // A linhagem/geração e o vínculo do caixão são metadados exclusivos
  // do Mestre. As chaves __* preservadas abaixo não incluem este domínio.
  delete d.__vampiro;
  // Estado do simulador é privado ao motor/Mestre e nunca integra a ficha
  // projetada a jogadores, mesmo no nível 'atuante'. O GET mestre usa
  // a projeção administrativa própria e pode inspecioná-lo.
  delete d.__simulacao;
  // Estado de contratação, moradia e obrigações financeiras é operacional
  // e não pode atravessar a projeção de jogadores, nem no nível atuante.
  delete d.__trabalhoBusca;
  delete d.__moradiaStatus;
  delete d.__moradiaPagamento;
  delete d.__moradiaPendenciasAluguel;
  // N-VIVO-4: viagem/jornada são estado operacional privado do motor —
  // mesma fronteira de `__simulacao` (só Mestre lê via projeção admin).
  delete d.__viagem;
  delete d.__jornada;
  // Tier de ameaça é exposto em campo próprio; a chave interna nunca atravessa a projeção.
  delete d.__npcTier;
  // Chave interna de idempotência registra tipo, horário e medidores de
  // consumo. Nunca deve atravessar a fronteira da ficha projetada a jogadores.
  delete d.necessidades_requests;
  // NEC-F1 é estado operacional privado, mesmo quando o NPC está revelado
  // e atuante. Não exponha valores, âncora de mundo ou multiplicador de
  // decaimento em projeções de jogador/espectador.
  delete d.necessidades;
  delete d.necessidades_colapso;
  delete d.necessidades_mundo_ultimo;
  delete d.taxa_necessidades_lobisomem;
  if (nivel === "atuante") return d;
  for (const k of Object.keys(d)) {
    if (k.startsWith("__")) continue;
    if (camposIds?.has(k)) { delete d[k]; continue; }
    if (nivel === "comum" && RELEVANTE_SET.has(k)) delete d[k];
  }
  return d;
}

/** Payload de leitura do habitante (GET /npc/:id): sempre expõe
 *  nivel_detalhe + data projetada; atuante recebe a ficha integral
 *  (data sem filtro). */
export function npcDetalheJson(
  p: { id: string; name: string; status: string | null; isNpc: boolean | null; currentPlaceId: string | null; templateVersionId: string | null; data: unknown },
  camposIds: Set<string> | null,
) {
  const data = (p.data && typeof p.data === "object" && !Array.isArray(p.data) ? p.data : {}) as Record<string, unknown>;
  const nivel = nivelDetalheDe(data);
  return {
    id: p.id, name: p.name, status: p.status, isNpc: p.isNpc === true,
    nivelDetalhe: nivel,
    tier: tierNpcDe(data),
    currentPlaceId: p.currentPlaceId,
    data: retirarTierNpcDaProjecao(projetarDataNpcPorNivel(data, nivel, camposIds)),
  };
}

// ---------- Transição de nível ----------

export class DetalheErro extends Error {
  status: number;
  constructor(status: number, msg: string) { super(msg); this.status = status; }
}

/** Gate 'atuante' = ficha completa: templateVersionId resolvível na
 *  campanha + validarFicha estrito (mesmos parâmetros da aprovação)
 *  + validarRegras da campanha. Devolve a estrutura validada. */
function validarFichaAtuanteNaTx(tx: Tx, campaignId: string, p: typeof characters.$inferSelect) {
  const res = estruturaDoPersonagemNaTx(tx, p.templateVersionId);
  if (!res) throw new DetalheErro(422, "atuante_exige_template_resolvivel");
  const data = (p.data && typeof p.data === "object" && !Array.isArray(p.data) ? p.data : {}) as Record<string, unknown>;
  const carteirasTodas = new Set(todosCampos(res.estrutura).filter((c) => c.carteira).map((c) => c.id));
  const vf = validarFicha(res.estrutura, data, { estrito: true, aplicarPadroes: false, carteirasSaldo: carteirasTodas });
  if (!vf.ok) throw new DetalheErro(422, "atuante_ficha_incompleta");
  // Campanha sem ruleset ativo não tem regras a violar — mesmo
  // tratamento do loader síncrono (null = sem gate de regras).
  const regras = carregarRegrasSincrono(tx, campaignId);
  if (regras) {
    const vr = validarRegras(res.estrutura, vf.dados, regras);
    if (!vr.ok) throw new DetalheErro(422, "atuante_regras_violadas");
  }
}

/** Transição auditada (contrato §2): NaTx, audit_logs + evento civil
 *  `npc.detalhe` {de, para, motivo}; rebaixamento exige motivo.
 *  Direção livre (comum→atuante permitido como atalho auditado —
 *  decisão TG do contrato). */
export function transitarNivelDetalheNaTx(
  tx: Tx,
  opts: {
    campaignId: string; actorId?: string;
    personagem: typeof characters.$inferSelect;
    nivel: NivelDetalhe; motivo?: string;
  },
) {
  const { campaignId, personagem: p, nivel } = opts;
  if (!p.isNpc) throw new DetalheErro(422, "nivel_detalhe_so_npc");
  const dataAtual = (p.data && typeof p.data === "object" && !Array.isArray(p.data) ? p.data : {}) as Record<string, unknown>;
  const de = nivelDetalheDe(dataAtual);
  if (de === nivel) return { personagem: p, de, para: nivel, inalterado: true };
  const ehRebaixamento = NIVEIS_DETALHE.indexOf(nivel) < NIVEIS_DETALHE.indexOf(de);
  if (ehRebaixamento && !opts.motivo?.trim()) {
    throw new DetalheErro(422, "rebaixamento_exige_motivo");
  }
  if (nivel === "atuante") validarFichaAtuanteNaTx(tx, campaignId, p);
  const dataNovo = comNivelDetalhe(dataAtual, nivel);
  const agora = new Date();
  tx.update(characters).set({ data: dataNovo, updatedAt: agora })
    .where(and(eq(characters.id, p.id), eq(characters.campaignId, campaignId))).run();
  const detalhe = { de, para: nivel, motivo: opts.motivo?.trim() || null, npcId: p.id };
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: opts.actorId ?? null, campaignId,
    guildId: null, action: "npc.detalhe", detail: detalhe, createdAt: agora,
  }).run();
  registrarEventoCivil(tx, {
    campaignId, atorId: opts.actorId ?? null, characterId: p.id,
    acao: "npc.detalhe", entidade: "npc_character", entidadeId: p.id,
    antes: { nivelDetalhe: de }, depois: { nivelDetalhe: nivel },
  });
  return { personagem: { ...p, data: dataNovo }, de, para: nivel, inalterado: false };
}
