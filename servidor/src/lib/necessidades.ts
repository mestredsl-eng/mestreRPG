// NEC-F1 (#286, contrato TG 7390227384): necessidades fisiológicas —
// medidores de urgência 0-100 em `characters.data.necessidades`
// {fome, hidratacao, sanitario} (0=satisfeito, 100=colapso), com
// âncora `data.necessidades_mundo_ultimo` no relógio de mundo.
//
// Invariantes do contrato:
//  - Decaimento SOMENTE com mundo ativo: delta calculado sobre
//    `mundoAgoraNaTx` — servidor desligado/pause congela sem
//    compensação offline (fail-closed, zero catch-up).
//  - Faixas por medidor: 0-25 ok, 26-50 leve, 51-75 moderado,
//    76-90 critico, 91-100 colapso. Colapso gera evento civil
//    `personagem.colapso` (uma vez por entrada em colapso) —
//    NUNCA morte instantânea.
//  - Público-alvo por espécie (categoriaEspecieMorte via config.sangue):
//    H/MH/L elegíveis; Vampiro EXCLUÍDO (sistema Sangue preservado);
//    espécie não resolvida → sem medidores (fail-closed).
//  - Lobisomem: multiplicador `data.taxa_necessidades_lobisomem`
//    (default 1.0, só finito positivo) sobre as taxas — transformação
//    não presume bônus (adendo literal).
//  - Satisfação: POST /characters/:id/necessidades/satisfazer —
//    comer/beber consomem item do inventário; sanitario exige
//    world_place atual com place_type de saneamento OU
//    data.sanitario=true. Idempotente por requestId (mapa limitado
//    em data.necessidades_requests — zero migration).
//  - Efeitos proporcionais por faixa: expostos na projeção
//    (`faixa`/`efeito`); penalidades de perícia aguardam a regra de
//    fadiga/desvantagem (contrato deixa "a definir" — não inventado).
import { and, asc, eq, gt, or, sql } from "drizzle-orm";
import type { getDb } from "../db/index.js";
import {
  auditLogs, characters, inventoryEntries, placeTypes, sheetVersions, worldPlaces,
} from "../db/schema.js";
import { estruturaFichaSchema, type EstruturaFicha } from "./ficha.js";
import { carregarRegrasSincrono, type RegrasCampanha } from "./regras.js";
import { categoriaEspecieMorte } from "./mortes.js";
import type { ConfigSangue } from "./sangue.js";
import { mundoAgoraNaTx } from "./relogio-mundo-tx.js";
import { registrarEventoCivil } from "./civil-organs.js";
import type { Tx } from "./titularidade.js";
import { ehItemCaixaoPessoal } from "./caixao-inventario.js";

const HORA_MUNDO_MS = 60 * 60 * 1000;
const LIMITE_PEDIDOS = 100;

export const NECESSIDADES_KEYS = ["fome", "hidratacao", "sanitario"] as const;
export type NecessidadeMedidor = (typeof NECESSIDADES_KEYS)[number];
export type FaixaNecessidade = "ok" | "leve" | "moderado" | "critico" | "colapso";

export interface MedidoresNecessidade {
  fome: number; hidratacao: number; sanitario: number;
}

export function faixaDeNecessidade(v: number): FaixaNecessidade {
  if (v <= 25) return "ok";
  if (v <= 50) return "leve";
  if (v <= 75) return "moderado";
  if (v <= 90) return "critico";
  return "colapso";
}

/** Efeito proporcional declarado (contrato §3): rótulo da faixa —
 *  a penalidade mecânica depende da regra de fadiga/desvantagem
 *  ainda não definida; a projeção expõe o rótulo canônico. */
export const EFEITO_FAIXA: Record<FaixaNecessidade, string> = {
  ok: "nenhum",
  leve: "penalidade_leve",
  moderado: "penalidade_moderada",
  critico: "penalidade_forte_acao_prioritaria",
  colapso: "colapso_evento_narrativo",
};

type PersonagemRow = typeof characters.$inferSelect;
type PersonagemNecessidade = Pick<PersonagemRow, "id" | "templateVersionId" | "data" | "currentPlaceId">;
type PersonagemDecaimento = Pick<PersonagemRow, "id" | "data">;

function dadosDe(p: { data: unknown }): Record<string, unknown> {
  return p.data && typeof p.data === "object" && !Array.isArray(p.data)
    ? { ...(p.data as Record<string, unknown>) } : {};
}

function clamp100(n: number): number {
  return Math.min(100, Math.max(0, Math.round(n * 10) / 10));
}

/** Lê os 3 medidores do data (sanitiza: só números finitos, clamp
 *  0-100). Null quando ausente/inválido. */
export function medidoresDeData(data: unknown): MedidoresNecessidade | null {
  const nec = (data as Record<string, unknown> | null)?.necessidades;
  if (!nec || typeof nec !== "object" || Array.isArray(nec)) return null;
  const n = nec as Record<string, unknown>;
  const num = (k: string) => typeof n[k] === "number" && Number.isFinite(n[k] as number) ? n[k] as number : null;
  const fome = num("fome"), hidratacao = num("hidratacao"), sanitario = num("sanitario");
  if (fome === null || hidratacao === null || sanitario === null) return null;
  return { fome: clamp100(fome), hidratacao: clamp100(hidratacao), sanitario: clamp100(sanitario) };
}

function ancoraMundoDeData(data: unknown): number | null {
  const v = (data as Record<string, unknown> | null)?.necessidades_mundo_ultimo;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function multiplicadorNecessidades(data: Record<string, unknown>): number {
  const v = data.taxa_necessidades_lobisomem;
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 1;
}

function configNecessidades(regras: RegrasCampanha | null) {
  const cfg = regras?.config?.necessidades;
  if (!cfg || cfg.habilitado !== true) return null;
  return {
    taxa: cfg.taxaPorHoraMundo,
    pontos: cfg.pontosPorUnidade,
  };
}

function configSangueNaTx(tx: Pick<ReturnType<typeof getDb>, "select">, campaignId: string): ConfigSangue | null {
  const regras = carregarRegrasSincrono(tx, campaignId);
  return (regras?.config?.sangue ?? null) as ConfigSangue | null;
}

function estruturaNaTx(
  tx: Pick<ReturnType<typeof getDb>, "select">, templateVersionId: string | null | undefined,
): EstruturaFicha | null {
  if (!templateVersionId) return null;
  const [ver] = tx.select({ structure: sheetVersions.structure })
    .from(sheetVersions).where(eq(sheetVersions.id, templateVersionId)).limit(1).all();
  if (!ver?.structure) return null;
  const parse = estruturaFichaSchema.safeParse(ver.structure);
  return parse.success ? parse.data : null;
}

/** Categoria de espécie do personagem para necessidades:
 *  H/MH/L elegíveis; V excluído; null = não resolvida → inelegível. */
export function categoriaNecessidadesNaTx(
  tx: Pick<ReturnType<typeof getDb>, "select">, campaignId: string, p: Pick<PersonagemNecessidade, "templateVersionId" | "data">,
): "H" | "MH" | "L" | "V" | null {
  const estrutura = estruturaNaTx(tx, p.templateVersionId);
  if (!estrutura) return null;
  const dados = dadosDe(p);
  const cat = categoriaEspecieMorte(estrutura, dados, configSangueNaTx(tx, campaignId)).categoria;
  return cat === "H" || cat === "MH" || cat === "V" || cat === "L" ? cat : null;
}

function elegivelNecessidades(categoria: "H" | "MH" | "V" | "L" | null): categoria is "H" | "MH" | "L" {
  return categoria === "H" || categoria === "MH" || categoria === "L";
}

/** Decaimento puro: aplica delta de mundo sobre os medidores.
 *  Retorna novos medidores + flag de colapso corrente. */
function decair(
  med: MedidoresNecessidade, horas: number, cfg: { taxa: { fome: number; hidratacao: number; sanitario: number } }, mult: number,
): MedidoresNecessidade {
  if (horas <= 0) return med;
  return {
    fome: clamp100(med.fome + cfg.taxa.fome * horas * mult),
    hidratacao: clamp100(med.hidratacao + cfg.taxa.hidratacao * horas * mult),
    sanitario: clamp100(med.sanitario + cfg.taxa.sanitario * horas * mult),
  };
}

function algumColapso(med: MedidoresNecessidade): boolean {
  return med.fome >= 91 || med.hidratacao >= 91 || med.sanitario >= 91;
}

/** Materializa necessidades de um único personagem dentro do tick.
 *  Evita a varredura global de NEC-F1 para manter o orçamento keyset
 *  do simulador. A classificação de espécie e o colapso são os mesmos
 *  do serviço canônico; Vampiro/desconhecida continuam fail-closed. */
export interface ResultadoNecessidadesPersonagem {
  categoria: "H" | "MH" | "L";
  medidores: MedidoresNecessidade;
  dados: Record<string, unknown>;
  colapsoEntrou: boolean;
}

export function materializarNecessidadesPersonagemNaTx(
  tx: Tx,
  campaignId: string,
  p: PersonagemNecessidade,
  mundo: number,
  emitirEvento?: (e: Parameters<typeof registrarEventoCivil>[1]) => void,
): ResultadoNecessidadesPersonagem | null {
  const regras = carregarRegrasSincrono(tx, campaignId);
  const cfg = configNecessidades(regras);
  if (!cfg) return null;
  const estrutura = estruturaNaTx(tx, p.templateVersionId);
  if (!estrutura) return null;
  const sangue = (regras?.config?.sangue ?? null) as ConfigSangue | null;
  const categoria = categoriaEspecieMorte(estrutura, dadosDe(p), sangue).categoria;
  if (!elegivelNecessidades(categoria)) return null;
  const resultado = decairPersonagemNaTx(tx, campaignId, p, mundo, cfg, categoria);
  if (!resultado) return null;
  if (resultado.colapsoEntrou) {
    const evento = {
      campaignId, characterId: p.id, acao: "personagem.colapso" as const,
      entidade: "character" as const, entidadeId: p.id, antes: null,
      depois: { necessidade_colapso: true, medidores: resultado.medidores },
    };
    if (emitirEvento) emitirEvento(evento);
    else registrarEventoCivil(tx, evento);
  }
  return { categoria, ...resultado };
}

export interface NecessidadesProjetadas {
  elegivel: boolean;
  medidores: MedidoresNecessidade | null;
  faixas: Record<NecessidadeMedidor, { faixa: FaixaNecessidade; efeito: string }> | null;
}

/** Projeção de leitura (GET): aplica o decaimento pendente EM MEMÓRIA
 *  sobre o relógio atual — nunca escreve. Serve para ficha e rotas. */
export function necessidadesProjetadasNaTx(
  tx: Pick<ReturnType<typeof getDb>, "select">, campaignId: string, p: PersonagemRow,
): NecessidadesProjetadas {
  const categoria = categoriaNecessidadesNaTx(tx, campaignId, p);
  if (!elegivelNecessidades(categoria)) return { elegivel: false, medidores: null, faixas: null };
  const cfg = configNecessidades(carregarRegrasSincrono(tx, campaignId));
  if (!cfg) return { elegivel: false, medidores: null, faixas: null };
  const dados = dadosDe(p);
  const mundo = mundoAgoraNaTx(tx as Tx, campaignId);
  const med = medidoresDeData(dados) ?? { fome: 0, hidratacao: 0, sanitario: 0 };
  const ancora = ancoraMundoDeData(dados) ?? mundo;
  const horas = Math.max(0, (mundo - ancora) / HORA_MUNDO_MS);
  const projetado = decair(med, horas, cfg, categoria === "L" ? multiplicadorNecessidades(dados) : 1);
  return {
    elegivel: true,
    medidores: projetado,
    faixas: {
      fome: { faixa: faixaDeNecessidade(projetado.fome), efeito: EFEITO_FAIXA[faixaDeNecessidade(projetado.fome)] },
      hidratacao: { faixa: faixaDeNecessidade(projetado.hidratacao), efeito: EFEITO_FAIXA[faixaDeNecessidade(projetado.hidratacao)] },
      sanitario: { faixa: faixaDeNecessidade(projetado.sanitario), efeito: EFEITO_FAIXA[faixaDeNecessidade(projetado.sanitario)] },
    },
  };
}

/** Decai e PERSISTE os medidores de um personagem dentro da tx.
 *  Retorna os medidores atualizados (null = inelegível/desabilitado).
 *  Emite `personagem.colapso` UMA vez por entrada em colapso. */
function decairPersonagemNaTx(
  tx: Tx, campaignId: string, p: PersonagemDecaimento, mundo: number,
  cfg: { taxa: { fome: number; hidratacao: number; sanitario: number }; pontos: { comer: number; beber: number } },
  categoria: "H" | "MH" | "L",
): { medidores: MedidoresNecessidade; dados: Record<string, unknown>; colapsoEntrou: boolean } | null {
  const dados = dadosDe(p);
  const med = medidoresDeData(dados) ?? { fome: 0, hidratacao: 0, sanitario: 0 };
  const ancora = ancoraMundoDeData(dados) ?? mundo;
  const horas = Math.max(0, (mundo - ancora) / HORA_MUNDO_MS);
  const mult = categoria === "L" ? multiplicadorNecessidades(dados) : 1;
  const novo = decair(med, horas, cfg, mult);
  const colapsoAntes = dados.necessidades_colapso === true;
  const colapsoAgora = algumColapso(novo);
  const dadosNovo = {
    ...dados,
    necessidades: novo,
    necessidades_mundo_ultimo: mundo,
    necessidades_colapso: colapsoAgora,
  };
  const agora = new Date();
  tx.update(characters).set({ data: dadosNovo, updatedAt: agora })
    .where(and(eq(characters.id, p.id), eq(characters.campaignId, campaignId))).run();
  return { medidores: novo, dados: dadosNovo, colapsoEntrou: colapsoAgora && !colapsoAntes };
}

/** Hook do relógio de mundo (mesmo ponto de folha/fiscal/produção):
 *  materializa fichas de jogadores até `mundo` (já avançado pelo caller).
 *  NPCs ficam fora desta varredura e entram apenas na fatia orçamentada
 *  do simulador, com SAVEPOINT por personagem para rollback de decaimento,
 *  consumo, estado e auditoria. Colapso emite evento civil; nunca mata. */
export function materializarNecessidadesNaTx(
  tx: Tx, campaignId: string, mundo: number,
  emitirEvento?: (e: Parameters<typeof registrarEventoCivil>[1]) => void,
): { processados: number; colapsos: number } {
  const regras = carregarRegrasSincrono(tx, campaignId);
  const cfg = configNecessidades(regras);
  if (!cfg) return { processados: 0, colapsos: 0 };
  // Fichas de jogadores continuam no hook global NEC-F1. NPCs são
  // materializados exclusivamente pela fatia orçamentada N-VIVO-1/2,
  // dentro do SAVEPOINT individual que também cobre atividade e auditoria.
  const personagens = tx.select({
    id: characters.id, campaignId: characters.campaignId,
    templateVersionId: characters.templateVersionId, data: characters.data,
  }).from(characters).where(and(
    eq(characters.campaignId, campaignId),
    eq(characters.isNpc, false),
  )).all() as unknown as PersonagemRow[];
  // Cache de estruturas por templateVersion (lotes compartilham).
  const estruturas = new Map<string, EstruturaFicha | null>();
  const estruturaDe = (tvid: string | null) => {
    if (!tvid) return null;
    if (!estruturas.has(tvid)) estruturas.set(tvid, estruturaNaTx(tx, tvid));
    return estruturas.get(tvid) ?? null;
  };
  const configSangue = configSangueNaTx(tx, campaignId);
  let processados = 0, colapsos = 0;
  for (const p of personagens) {
    const estrutura = estruturaDe(p.templateVersionId);
    if (!estrutura) continue;
    const cat = categoriaEspecieMorte(estrutura, dadosDe(p), configSangue).categoria;
    if (!elegivelNecessidades(cat)) continue;
    // Lobisomem: multiplicador só se a taxa existir; demais usam 1.
    const r = decairPersonagemNaTx(tx, campaignId, p, mundo, cfg, cat);
    if (!r) continue;
    processados++;
    if (r.colapsoEntrou) {
      colapsos++;
      const em = { necessidade_colapso: true, medidores: r.medidores };
      if (emitirEvento) {
        emitirEvento({
          campaignId, characterId: p.id, acao: "personagem.colapso",
          entidade: "character", entidadeId: p.id,
          antes: null, depois: em,
        });
      } else {
        registrarEventoCivil(tx, {
          campaignId, characterId: p.id, acao: "personagem.colapso",
          entidade: "character", entidadeId: p.id, antes: null, depois: em,
        });
      }
    }
  }
  return { processados, colapsos };
}

// ---------- F2: satisfação ----------

export class NecessidadeErro extends Error {
  status: number; codigo: string;
  constructor(status: number, codigo: string) { super(codigo); this.status = status; this.codigo = codigo; }
}

const COMESTIVEIS = /comida|alimento|comest|racao|lanche|refeicao|merenda/i;
const BEBIVEIS = /bebida|drink|agua|refrigerante|suco|cerveja|vinho|cafe|whisky|gin|vodka|destilado/i;

interface ClassificacaoItem { tipo: "comer" | "beber"; pontos: number | null }

/** Classifica um item do inventário para consumo: declaração explícita
 *  `data.necessidade {tipo, pontos?}` tem prioridade; senão categoria
 *  textual (comida/bebida). Sem match → null. */
function classificarItemNecessidade(
  entry: { category: string | null; data: unknown },
  pontosDefault: { comer: number; beber: number },
): ClassificacaoItem | null {
  const d = entry.data && typeof entry.data === "object" && !Array.isArray(entry.data)
    ? entry.data as Record<string, unknown> : {};
  const nec = d.necessidade;
  if (nec && typeof nec === "object" && !Array.isArray(nec)) {
    const n = nec as Record<string, unknown>;
    if (n.tipo === "comer" || n.tipo === "beber") {
      const pts = typeof n.pontos === "number" && Number.isFinite(n.pontos) && n.pontos >= 0 ? n.pontos : null;
      return { tipo: n.tipo, pontos: pts };
    }
  }
  const cat = (entry.category ?? "").toLowerCase();
  if (COMESTIVEIS.test(cat)) return { tipo: "comer", pontos: null };
  if (BEBIVEIS.test(cat)) return { tipo: "beber", pontos: null };
  return null;
}

/** Resolve deterministicamente o primeiro item compatível e disponível
 *  no inventário canônico. A regra de classificação é a mesma que o
 *  serviço de satisfação usa; a consulta é por personagem e limitada a
 *  uma linha, sem varrer inventário alheio ou criar catálogo paralelo. */
export function primeiroItemCompativelComNecessidadeNaTx(
  tx: Tx, characterId: string, tipo: "comer" | "beber",
): string | null {
  const [personagem] = tx.select({ data: characters.data }).from(characters)
    .where(eq(characters.id, characterId)).limit(1).all();
  if (!personagem) return null;
  const dadosPersonagem = personagem.data && typeof personagem.data === "object" && !Array.isArray(personagem.data)
    ? personagem.data as Record<string, unknown> : {};
  const estadoVampiro = dadosPersonagem.__vampiro && typeof dadosPersonagem.__vampiro === "object"
    && !Array.isArray(dadosPersonagem.__vampiro)
    ? dadosPersonagem.__vampiro as Record<string, unknown> : {};
  const caixaoId = typeof estadoVampiro.caixaoInventoryEntryId === "string"
    ? estadoVampiro.caixaoInventoryEntryId : null;
  // json_type distingue chave ausente de chave presente com valor JSON null.
  // A reserva é a própria presença da chave, não o formato/conteúdo do valor.
  const semMarcadorCaixao = sql`json_type(${inventoryEntries.data}, '$.__caixaoVampirico') IS NULL`;
  const semVinculoCaixao = caixaoId
    ? sql`${inventoryEntries.id} <> ${caixaoId}`
    : sql`true`;
  const padroes = tipo === "comer"
    ? ["%comida%", "%alimento%", "%comest%", "%racao%", "%lanche%", "%refeicao%", "%merenda%"]
    : ["%bebida%", "%drink%", "%agua%", "%refrigerante%", "%suco%", "%cerveja%", "%vinho%", "%cafe%", "%whisky%", "%gin%", "%vodka%", "%destilado%"];
  const tipoDeclarado = sql`json_extract(${inventoryEntries.data}, '$.necessidade.tipo')`;
  const categoriaMatch = or(...padroes.map((p) => sql`lower(coalesce(${inventoryEntries.category}, '')) LIKE ${p}`));
  const categoriaComestivel = or(
    ...["%comida%", "%alimento%", "%comest%", "%racao%", "%lanche%", "%refeicao%", "%merenda%"]
      .map((p) => sql`lower(coalesce(${inventoryEntries.category}, '')) LIKE ${p}`),
  );
  // classificarItemNecessidade prioriza COMESTIVEIS sobre BEBIVEIS.
  // A SQL precisa excluir categorias mistas dessa busca por bebida para
  // que um primeiro falso positivo não esconda uma bebida válida seguinte.
  const categoriaPorPrioridade = tipo === "beber"
    ? and(categoriaMatch!, sql`NOT (${categoriaComestivel!})`)
    : categoriaMatch!;
  const compativel = or(
    sql`${tipoDeclarado} = ${tipo}`,
    and(sql`(${tipoDeclarado} IS NULL OR ${tipoDeclarado} NOT IN ('comer','beber'))`, categoriaPorPrioridade!),
  )!;
  const [item] = tx.select({
    id: inventoryEntries.id, category: inventoryEntries.category, data: inventoryEntries.data,
  }).from(inventoryEntries).where(and(
    eq(inventoryEntries.characterId, characterId),
    sql`${inventoryEntries.quantity} >= 1`,
    semMarcadorCaixao,
    semVinculoCaixao,
    compativel,
  )).orderBy(asc(inventoryEntries.id)).limit(1).all();
  if (!item || ehItemCaixaoPessoal(personagem.data, item)
      || classificarItemNecessidade(item, { comer: 0, beber: 0 })?.tipo !== tipo) return null;
  return item.id;
}

/** Lugar atual permite ação sanitária: place_type da categoria
 *  'saneamento' (catálogo da campanha) ou slug canônico 'esgoto', OU
 *  data.sanitario=true no world_place (contrato §7). */
export function lugarPermiteSanitarioNaTx(
  tx: Tx, place: typeof worldPlaces.$inferSelect,
): boolean {
  const dados = place.data && typeof place.data === "object" && !Array.isArray(place.data)
    ? place.data as Record<string, unknown> : {};
  if (dados.sanitario === true) return true;
  if (!place.placeTypeId) return false;
  const [pt] = tx.select({ categoria: placeTypes.categoria, slug: placeTypes.slug })
    .from(placeTypes).where(eq(placeTypes.id, place.placeTypeId)).limit(1).all();
  if (!pt) return false;
  return pt.categoria === "saneamento" || pt.slug === "esgoto";
}

export interface PedidoSatisfazer {
  tipo: "comer" | "beber" | "sanitario";
  itemId?: string;
  placeId?: string;
  requestId: string;
  actorId?: string | null;
  /** Marca durável para ocultar ações autônomas mesmo após excluir o NPC. */
  origemPrivadaNpc?: boolean;
}

export interface ResultadoSatisfazer {
  replay: boolean;
  medidores: MedidoresNecessidade;
  consumido: { itemId: string; nome: string; quantidade: number } | null;
}

/** POST /characters/:id/necessidades/satisfazer — atômico:
 *  decai → idempotência → valida → consome/satisfaz → grava →
 *  audit + evento civil sanitizado. */
export function satisfazerNecessidadeNaTx(
  tx: Tx, campaignId: string, p: PersonagemNecessidade, pedido: PedidoSatisfazer,
  mundoOverride?: number,
): ResultadoSatisfazer {
  const regras = carregarRegrasSincrono(tx, campaignId);
  const cfg = configNecessidades(regras);
  if (!cfg) throw new NecessidadeErro(409, "necessidades_desabilitadas");
  const categoria = categoriaNecessidadesNaTx(tx, campaignId, p);
  if (!elegivelNecessidades(categoria)) throw new NecessidadeErro(422, "personagem_sem_necessidades");

  const mundo = typeof mundoOverride === "number" && Number.isFinite(mundoOverride)
    ? mundoOverride
    : mundoAgoraNaTx(tx, campaignId);
  // Decaimento pendente ANTES de qualquer mutação — satisfazer age
  // sobre o estado real do relógio.
  const decaido = decairPersonagemNaTx(tx, campaignId, p, mundo, cfg, categoria);
  if (!decaido) throw new NecessidadeErro(422, "personagem_sem_necessidades");
  let dados = decaido.dados;
  const medidores = { ...decaido.medidores };

  // O decaimento pendente também pode fazer o NPC entrar em colapso antes
  // da satisfação manual. Registre a transição antes do retorno de replay:
  // o pedido pode estar duplicado, mas o relógio pode ter cruzado o limiar.
  if (decaido.colapsoEntrou) {
    registrarEventoCivil(tx, {
      campaignId, atorId: pedido.actorId ?? null, characterId: p.id,
      acao: "personagem.colapso", entidade: "character", entidadeId: p.id,
      antes: null,
      depois: { necessidade_colapso: true, medidores: decaido.medidores },
    });
  }

  // Idempotência por requestId (mapa limitado em data — zero
  // migration; padrão property_requests adaptado ao blob).
  const armazenados = (dados.necessidades_requests && typeof dados.necessidades_requests === "object" && !Array.isArray(dados.necessidades_requests)
    ? { ...(dados.necessidades_requests as Record<string, unknown>) } : {}) as Record<string, {
      tipo?: string; medidores?: MedidoresNecessidade; em?: number; requestId?: string;
    }>;
  const reqs: typeof armazenados = {};
  for (const [chave, registro] of Object.entries(armazenados)) {
    if (!registro || typeof registro !== "object") continue;
    const id = registro.requestId;
    if (typeof id === "string" && (chave === `manual:${id}` || chave === `npc:${id}`)) {
      reqs[chave] = registro;
    } else {
      reqs[`manual:${chave}`] ??= { ...registro, requestId: chave };
    }
  }
  const chavePedido = pedido.origemPrivadaNpc
    ? `npc:${pedido.requestId}`
    : `manual:${pedido.requestId}`;
  const anterior = reqs[chavePedido];
  if (anterior) {
    return {
      replay: true,
      medidores: anterior.medidores ?? medidores,
      consumido: null,
    };
  }


  const agora = new Date();
  let consumido: ResultadoSatisfazer["consumido"] = null;

  if (pedido.tipo === "sanitario") {
    // Gate de local: world_place atual com saneamento OU flag.
    if (!p.currentPlaceId) throw new NecessidadeErro(422, "sanitario_exige_lugar_atual");
    if (pedido.placeId && pedido.placeId !== p.currentPlaceId) {
      throw new NecessidadeErro(422, "sanitario_lugar_divergente");
    }
    const [place] = tx.select().from(worldPlaces)
      .where(and(eq(worldPlaces.id, p.currentPlaceId), eq(worldPlaces.campaignId, campaignId))).limit(1).all();
    if (!place || place.arquivado) throw new NecessidadeErro(422, "sanitario_lugar_invalido");
    if (!lugarPermiteSanitarioNaTx(tx, place)) throw new NecessidadeErro(422, "lugar_sem_saneamento");
    medidores.sanitario = 0;
  } else {
    // comer|beber: consome 1 unidade de item classificado do inventário.
    if (!pedido.itemId) throw new NecessidadeErro(422, "item_obrigatorio");
    const [item] = tx.select().from(inventoryEntries)
      .where(and(eq(inventoryEntries.id, pedido.itemId), eq(inventoryEntries.characterId, p.id)))
      .limit(1).all();
    if (!item || item.quantity <= 0) throw new NecessidadeErro(422, "item_inexistente");
    const [personagemAtual] = tx.select({ data: characters.data }).from(characters)
      .where(and(eq(characters.id, p.id), eq(characters.campaignId, campaignId))).limit(1).all();
    if (ehItemCaixaoPessoal(personagemAtual?.data ?? p.data, item)) {
      throw new NecessidadeErro(409, "caixao_pessoal_protegido");
    }
    const cls = classificarItemNecessidade(item, cfg.pontos);
    const medidor = pedido.tipo === "comer" ? "fome" : "hidratacao";
    const tipoItem = pedido.tipo === "comer" ? "comer" : "beber";
    if (!cls || cls.tipo !== tipoItem) throw new NecessidadeErro(422, "item_nao_serve_para_tipo");
    const pontos = cls.pontos ?? cfg.pontos[tipoItem];
    // Consome 1 unidade; pilha zerada é removida (mesmo efeito de
    // descarte — quantidade 0 não é item utilizável).
    if (item.quantity <= 1) {
      tx.delete(inventoryEntries).where(eq(inventoryEntries.id, item.id)).run();
    } else {
      tx.update(inventoryEntries)
        .set({ quantity: item.quantity - 1, updatedAt: agora })
        .where(eq(inventoryEntries.id, item.id)).run();
    }
    medidores[medidor] = clamp100(medidores[medidor] - pontos);
    consumido = { itemId: item.id, nome: item.name, quantidade: 1 };
  }

  // Persiste medidores + pedido. O FIFO é independente por origem: a
  // rotina autônoma não pode expulsar confirmações manuais pendentes.
  const chavesMesmaOrigem = Object.keys(reqs)
    .filter((chave) => chave.startsWith("npc:") === (pedido.origemPrivadaNpc === true));
  if (chavesMesmaOrigem.length >= LIMITE_PEDIDOS) delete reqs[chavesMesmaOrigem[0]];
  reqs[chavePedido] = { tipo: pedido.tipo, medidores, em: mundo, requestId: pedido.requestId };
  dados = { ...dados, necessidades: medidores, necessidades_colapso: algumColapso(medidores), necessidades_requests: reqs };
  tx.update(characters).set({ data: dados, updatedAt: agora })
    .where(and(eq(characters.id, p.id), eq(characters.campaignId, campaignId))).run();

  // Trilha: audit detalhado + evento civil sanitizado (só tipo e
  // medidor — nome do item/local não é fato público nesta fatia).
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: pedido.actorId ?? null, campaignId,
    guildId: null, action: "necessidade.satisfazer",
    detail: {
      characterId: p.id, tipo: pedido.tipo, requestId: pedido.requestId,
      ...(pedido.origemPrivadaNpc ? { origemPrivadaNpc: true } : {}),
      medidor: pedido.tipo === "sanitario" ? "sanitario" : (pedido.tipo === "comer" ? "fome" : "hidratacao"),
      itemId: consumido?.itemId ?? null, placeId: p.currentPlaceId ?? null,
      medidores,
    },
    createdAt: agora,
  }).run();
  registrarEventoCivil(tx, {
    campaignId, atorId: pedido.actorId ?? null, characterId: p.id,
    acao: "necessidade.satisfazer", entidade: "character", entidadeId: p.id,
    antes: null,
    depois: {
      tipo: pedido.tipo,
      medidor: pedido.tipo === "sanitario" ? "sanitario" : (pedido.tipo === "comer" ? "fome" : "hidratacao"),
    },
  });
  return { replay: false, medidores, consumido };
}
