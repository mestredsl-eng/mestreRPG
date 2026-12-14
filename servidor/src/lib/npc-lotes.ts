// Fábrica de NPCs em lote (#411) — contrato TG 7252404297 + paths
// canônicos + correções Dono 7257232956 + prescrição TG 7257258093:
//  - ficha REAL: versão de ficha publicada gravada no lote; cada item
//    gera dados válidos contra estrutura+regras daquela versão, valida
//    estrito e sela pontos — item que não fecha vira statusItem='falhou'
//    com erro legível, NUNCA aprovada incompleta (dry-run fail-closed
//    no POST rejeita perfil incompatível antes de gravar);
//  - proveniência: data.__npc = {origem:'lote', loteId, indice, perfil,
//    perfilVersion, territorioId?} — marcador separado dos campos;
//  - perfil = chave do catálogo NPC_PERFIS versionado (8 chaves do
//    contrato factory); perfilVersion deve casar com a versão do catálogo;
//  - escopo v1: SÓ territórios — territorioId determinístico por item
//    (índice mod N sobre ids ordenados), distribuição na prévia;
//    escopo.orgaos → 400 escopo_nao_suportado (vínculo canônico de
//    órgão é fatia própria, não lote genérico);
//  - concorrência: claim CAS do lote + seleção de pendentes DENTRO da
//    tx de bloco + CAS por item (statusItem='pendente') + re-leitura
//    do status do lote dentro da tx — dois commits simultâneos não
//    duplicam; cancelar durante commit aborta sem nascer NPC novo;
//  - tetos: quantidade ≤5000, blocoTamanho ∈[10,1000] default 500,
//    itens criados em fatias ≤500/tx, commit processa no máx.
//    limiteBlocos (default 50) blocos/request → 'pausado' real.
import crypto from "node:crypto";
import { and, asc, eq, inArray, lt, or, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, civilRecords, equipmentEntries, inventoryEntries,
  memberships, npcLoteItens, npcLotes, serverSettings, sheetTemplates, sheetVersions,
  territories, vehicles,
} from "../db/schema.js";
import { registrarEventoCivil } from "./civil-organs.js";
import { estruturaFichaSchema, todosCampos, type EstruturaFicha } from "./ficha.js";
import { defeitosIncompativeisComNatureza, poderesIncompativeisComNatureza } from "./ficha-poder-natureza.js";
import { carregarRegrasSincrono, impressaoDigitalRegras, type ElementoRegra, type RegrasCampanha } from "./regras.js";
import { dadosCelularCanonicoNpc, gerarFichaNpc, pacoteDigitalNpcIndices } from "./npc-ficha.js";
import { perfilConhecido, type PerfilNpc } from "./npc-perfis.js";
import { resolverEquipamentoProfissao } from "./npc-profissao-equipamento.js";
import type { Tx } from "./titularidade.js";
import { pontoFalha } from "./io.js";

const db = getDb();

// Limites server-side (prescrição TG §5 — ajustáveis por config futura,
// não contrato rígido). Bloco de 500 é o ponto medido no benchmark #426.
export const MAX_QUANTIDADE = 5_000;
export const BLOCO_TAMANHO_PADRAO = 500;
export const BLOCO_TAMANHO_MIN = 10;
export const BLOCO_TAMANHO_MAX = 1_000;
export const BLOCOS_POR_COMMIT_PADRAO = 50;
export const BLOCOS_POR_COMMIT_MAX = 500;
const FATIA_ITENS_CRIACAO = 500;             // TG §5: ≤500 inserts por tx
const LOCK_STALE_MS = 120_000;               // 'processando' órfão de crash
// Status a partir dos quais um COMMIT pode clamar o lote. 'processando'
// NÃO entra aqui — o branch stale-lock do claim é o único caminho para
// retomar um lock órfão de crash (>LOCK_STALE_MS); incluí-lo tornaria
// o CAS do lote sempre verdadeiro e dois commits correriam juntos
// (P2 INTER 7257600953 / TG 7257670619).
const STATUS_COMMITAVEIS = ["rascunho", "confirmado", "pausado", "falhou"] as const;
// Status a partir dos quais um CANCELAMENTO é aceito — inclui
// 'processando': cancelar durante commit é operação válida (o loop
// aborta na revalidação do próximo bloco).
const STATUS_CANCELAVEIS = ["rascunho", "confirmado", "processando", "pausado", "falhou"] as const;
// 'preparando' NÃO é cancelável nem comittável: é o estado transitório
// da criação dos itens — só sai para 'confirmado' após count===total
// verificado em tx (Dono P1-3 / TG §4).

// Pool nominal ≥150×150 (Dono P2 / TG §4): >22k combinações — suficiente
// para o teto de 5000 sem exigir unicidade global de nome civil.
const lista = (s: string) => s.trim().split(/\s+/);
const NOMES = lista(`
Adriano Adriana Alan Alex Almeida Albuquerque Alice Alzira Amanda Andre
Andréa Andreia Anderson Antonio Aparecida Araújo Arthur Augusto Beatriz
Bento Bernardo Bianca Breno Bruna Bruno Caio Camila Carla Carlos Carmem
Carolina Cassio Catarina Cecilia Celia Cezar Clara Claudio Conceição
Cristiano Cristina Daniel Daniela Davi David Debora Denise Diana Diego
Diogo Dora Douglas Duque Eduardo Eduarda Elias Elisa Emanuel Fabiana
Fabio Felipe Fernanda Fernando Flavia Francisca Gabriel Gabriela Galdino
Geraldo Gilberto Giovanna Glauber Graça Guilherme Gustavo Helena Heitor
Henrique Herbert Hipólito Horacio Hugo Ian Igor Inacio Ingrid Irene
Isabel Isadora Ismael Ivan Jade Jaime Janaina Jefferson Jessica João
Jonas Jonas Jorge Jose Julia Juliana Juliano Karen Karina Katia Kauã
Kaua Kelma Kellen Larissa Laura Lauro Lazaro Leonardo Leticia Lia
Lilian Lima Livingstone Lorena Lucas Lucia Luis Luiza Luna Maicon
Manuela Marcelo Marcos Margarida Maria Mariana Marilia Marisa Marlon
Marta Matheus Maurício Mauro Mel Maia Melissa Miguel Milena Mirella
Murilo Nádia Naiara Natan Nathan Nereu Neusa Nicole Nilce Nina Noemi
Norberto Nora Olavo Olga Olivia Otavio Otavio Pablo Paloma Pamela
Patricia Paulo Pedro Pietra Priscila Quésia Queila Rafael Raissa
Ramiro Raul Rebeca Regina Renato Ricardo Rita Roberto Rodrigo Romario
Rosa Rosana Ruben Sabrina Salomão Samanta Samuel Sandra Sara Saul
Sebastião Sergio Sheila Sidney Silvana Silvio Simone Sofia Solange
Sonia Sonia Soraia Stefanio Sueli Taina Tainá Tales Tamires Tania
Tatiana Tereza Thales Theo Thomas Tiago Ticiane Tomás Ursula Uriel
Valdemar Valdir Valeria Valquíria Vanessa Vera Vicente Vitor Vitoria
Viviane Vócolo Wagner Walter Washington Wesley William Yago Yan
Yara Yara Yvonne Zaira Zeca Zenilda Zilda Zoe Zuleica
`);
const SOBRENOMES = lista(`
Abreu Aguiar Albuquerque Alves Alvim Amaral Amaro Anacleto Andrade
Antônio Araujo Arantes Aranha Araújo Arantes Araripe Arantes Barbosa
Barros Bastos Bessa Bezerra Borges Braga Brandão Brito Bulhões
Cabral Caiado Caldas Camargo Campos Cândido Cardoso Carneiro Carvalho
Casagrande Castro Cavalcanti Chaves Clemente Coelho Collares Colomba
Conceição Coelho Cordeiro Correia Costa Coutinho Cravo Cruz Cunha
Dantas Dias Domingues Drummond Duarte Duque Eaton Esteves Farias
Fernandes Figueiredo Figueira Fonseca Fontoura Fortes Franco Freitas
Furtado Galvão Gama Garcia Gama Garrido Godinho Gomes Gouveia Graça
Guimarães Henriques Hollanda Itaboraí Lacerda Lago Lemos Leão Lins
Lobato Lopes Loureiro Luna Macedo Magalhães Maia Maior Marinho
Maringá Marques Martins Mascarenhas Matos Medeiros Melo Mendonça
Mendes Menezes Mesquita Monteiro Moraes Moreira Moura Nascimento
Negreiros Neves Nogueira Noronha Novaes Nunes Otero Paes Paiva Paranhos
Pardo Pedrosa Penteado Pessoa Peixoto Pereira Pessoa Pinto Poeiras
Porto Prado Quaresma Queiroz Quintela Reis Rezende Ribeiro Rios Rocha
Rodrigues Saldanha Sales Sampaio Sanches Santana Santos Seabra Serpa
Siqueira Sobreira Sodré Solano Sombra Sousa Souza Tavares Teles Teixeira
Toledo Toledo Tosta Torres Tovar Trindade Vahia Valadares Valente
Vasconcelos Vellasco Ventura Veríssimo Vieira Vilela Xavier Zimba
`);

/** PRNG determinístico (mulberry32) a partir de hash estável. */
function rngDe(seed: string, indice: number): () => number {
  const h = crypto.createHash("sha256").update(`${seed}:${indice}`).digest();
  let a = h.readUInt32LE(0);
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tentativas de geração por item: algumas seeds produzem combinações
 *  de campos que o pipeline canônico rejeita (ex.: pacote digital +
 *  perfil cidadao — regressão detectada pelo GerExec em
 *  teste-mundo-vivo). Retry usa streams derivadas DETERMINÍSTICAS
 *  (`seed:fN`) — estável por (seed,indice,tentativa), idempotente em
 *  replay/restore, zero RNG externo. Nome/índice/chave do item não
 *  mudam: só o conteúdo da ficha tenta outro sorteio. */
const FICHA_TENTATIVAS = 4;

function gerarFichaNpcComRetry(
  estrutura: EstruturaFicha,
  regras: RegrasCampanha | null,
  seed: string,
  indice: number,
  seloAutor: { id: string; nome: string | null },
  perfil: PerfilNpc | null,
  ctx?: { nome?: string; recebePacoteDigital?: boolean },
): Record<string, unknown> | null {
  for (let tent = 0; tent < FICHA_TENTATIVAS; tent++) {
    const rng = tent === 0 ? rngDe(seed, indice) : rngDe(`${seed}:f${tent}`, indice);
    const dados = gerarFichaNpc(estrutura, regras, rng, seloAutor, perfil, ctx);
    if (!dados) continue;
    // A fábrica em lote precisa aplicar os mesmos gates de criação direta.
    // Sem catálogo oficial V/L, nunca aprove um Defeito compartilhado nem
    // um Poder fora do catálogo MH; falhe/retry em vez de gravar a ficha.
    const configSangue = regras?.config.sangue;
    if (configSangue?.habilitado === true) {
      if (poderesIncompativeisComNatureza(estrutura, dados, configSangue).length
        || defeitosIncompativeisComNatureza(estrutura, dados, configSangue).length) continue;
    }
    return dados;
  }
  return null;
}

interface PatrimonioProfissionalNpc {
  itens: ElementoRegra[];
  equipamentos: ElementoRegra[];
  veiculo: ElementoRegra | null;
  tipoVeiculo: "carro" | "moto" | null;
}

function tipoVeiculoProfissional(elemento: ElementoRegra): "carro" | "moto" | null {
  if (elemento.category === "Automóveis") return "carro";
  if (elemento.category === "Motocicletas") return "moto";
  return null;
}

function resolverPatrimonioProfissional(
  estrutura: EstruturaFicha,
  dados: Record<string, unknown>,
  regras: RegrasCampanha,
  rng: () => number,
): ResultadoLote<PatrimonioProfissionalNpc> {
  const campos = todosCampos(estrutura).filter((campo) => (campo.regraKind ?? campo.regra?.kind) === "profissao");
  const profissoes = [...new Set(campos
    .map((campo) => dados[campo.id])
    .filter((valor): valor is string => typeof valor === "string" && valor.length > 0))];
  if (profissoes.length > 1) return { ok: false, codigo: "profissao_ambigua" };
  if (profissoes.length === 0) return { ok: true, valor: { itens: [], equipamentos: [], veiculo: null, tipoVeiculo: null } };

  const matriz = resolverEquipamentoProfissao(profissoes[0]!);
  if (!matriz) return { ok: true, valor: { itens: [], equipamentos: [], veiculo: null, tipoVeiculo: null } };

  const itensProfissao: ElementoRegra[] = [];
  for (const key of new Set(matriz.itens)) {
    const item = regras.elementos.get(`item:${key}`);
    if (!item || item.definition.disponivel === false) {
      return { ok: false, codigo: "patrimonio_profissional_indisponivel" };
    }
    itensProfissao.push(item);
  }
  const equipamento = matriz.armaProfissional
    ? itensProfissao.find((item) => item.key === "pistola_servico" || item.key === "pistola_alta_capacidade")
    : undefined;
  if (matriz.armaProfissional && !equipamento) {
    return { ok: false, codigo: "patrimonio_profissional_indisponivel" };
  }
  const equipamentos = equipamento ? [equipamento] : [];
  const itens = itensProfissao.filter((item) => !equipamentos.includes(item));

  if (!matriz.veiculoObrigatorio) {
    return { ok: true, valor: { itens, equipamentos, veiculo: null, tipoVeiculo: null } };
  }

  const veiculos = matriz.veiculosProprios
    .map((key) => regras.elementos.get(`veiculo:${key}`))
    .filter((elemento): elemento is ElementoRegra =>
      !!elemento && elemento.definition.disponivel !== false && tipoVeiculoProfissional(elemento) !== null);
  if (!veiculos.length) return { ok: false, codigo: "patrimonio_profissional_indisponivel" };

  const veiculo = veiculos[Math.floor(rng() * veiculos.length)]!;
  return {
    ok: true,
    valor: { itens, equipamentos, veiculo, tipoVeiculo: tipoVeiculoProfissional(veiculo) },
  };
}

export function nomeGerado(seed: string, indice: number): string {
  const r = rngDe(seed, indice);
  return `${NOMES[Math.floor(r() * NOMES.length)]} ${SOBRENOMES[Math.floor(r() * SOBRENOMES.length)]}`;
}

export function chaveItemDe(requestId: string, loteId: string, indice: number, perfilVersion: number, seed: string): string {
  return crypto.createHash("sha256")
    .update(`${requestId}|${loteId}|${indice}|${perfilVersion}|${seed}`)
    .digest("hex");
}

export type ResultadoLote<T> = { ok: true; valor: T } | { ok: false; codigo: string; teto?: number; populacaoAtual?: number };

// Teto de população NPC por campanha (TG 7271543397): a conta é do
// mundo — isNpc=1 em characters da campanha, qualquer origem (lote ou
// outros caminhos). Config server_settings.npc_populacao_teto;
// ausente/inválida/≤0 → 50.000 (fail-closed para o default, nunca
// ilimitado). Sem migration: config/runtime, contagem usa o índice
// de characters(campaignId).
export const TETO_POPULACAO_NPC_PADRAO = 50_000;
const CHAVE_TETO_POPULACAO = "npc_populacao_teto";

function tetoPopulacaoDe(valor: unknown): number {
  const n = typeof valor === "number" ? valor
    : typeof valor === "string" ? Number.parseInt(valor, 10) : NaN;
  return Number.isInteger(n) && n > 0 ? n : TETO_POPULACAO_NPC_PADRAO;
}

function tetoPopulacaoNaTx(tx: Tx): number {
  const row = tx.select({ value: serverSettings.value }).from(serverSettings)
    .where(eq(serverSettings.key, CHAVE_TETO_POPULACAO)).get();
  return tetoPopulacaoDe(row?.value);
}

async function tetoPopulacaoConfig(): Promise<number> {
  const row = await db.select({ value: serverSettings.value }).from(serverSettings)
    .where(eq(serverSettings.key, CHAVE_TETO_POPULACAO)).get();
  return tetoPopulacaoDe(row?.value);
}

function populacaoNpcNaTx(tx: Tx, cid: string): number {
  const [row] = tx.select({ n: sql<number>`count(*)` }).from(characters)
    .where(and(eq(characters.campaignId, cid), eq(characters.isNpc, true))).all();
  return Number(row?.n ?? 0);
}

async function populacaoNpcAtual(cid: string): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)` }).from(characters)
    .where(and(eq(characters.campaignId, cid), eq(characters.isNpc, true)));
  return Number(row?.n ?? 0);
}



export interface EscopoLote {
  territorios?: string[];
  orgaos?: string[];
}

export interface CriarLoteInput {
  quantidade: number;
  perfil: string;
  perfilVersion?: number;
  escopo?: EscopoLote;
  seed?: string;
  blocoTamanho?: number;
  requestId: string;
  // Diretório público de habitantes (TG 7272581748 §3): opt-out por
  // lote — 'catalogo' (default) segue perfil.diretorioPublico,
  // 'todos_publicos'/'todos_privados' forçam o valor para todos.
  diretorioPadrao?: "catalogo" | "todos_publicos" | "todos_privados";
}

export const DIRETORIO_PADROES = ["catalogo", "todos_publicos", "todos_privados"] as const;

export type LoteSerializado = typeof npcLotes.$inferSelect;

/** Versão de ficha publicada que o lote vai usar: template default
 *  ativo da campanha → currentVersionId. Fail-closed sem ela. */
async function resolverVersaoFicha(cid: string) {
  const [tpl] = await db.select().from(sheetTemplates)
    .where(and(eq(sheetTemplates.campaignId, cid), eq(sheetTemplates.isActive, true), eq(sheetTemplates.isDefault, true)))
    .limit(1);
  if (!tpl?.currentVersionId) return null;
  const [ver] = await db.select().from(sheetVersions).where(eq(sheetVersions.id, tpl.currentVersionId)).limit(1);
  return ver ?? null;
}

function estruturaDaVersao(ver: typeof sheetVersions.$inferSelect) {
  const parse = estruturaFichaSchema.safeParse(ver.structure);
  return parse.success ? parse.data : null;
}

/** Territórios do escopo: existem e pertencem à campanha. Ordem
 *  canônica = id asc — a atribuição por índice é reproduzível. */
async function territoriosValidos(cid: string, ids: string[]): Promise<string[] | null> {
  const unicos = [...new Set(ids)];
  if (!unicos.length) return [];
  const rows = await db.select({ id: territories.id }).from(territories)
    .where(and(eq(territories.campaignId, cid), inArray(territories.id, unicos)));
  if (rows.length !== unicos.length) return null;
  return rows.map((r) => r.id).sort();
}

/** Completa a preparação de um lote 'preparando' de forma idempotente:
 *  insere os itens faltantes em fatias ≤500/tx (índices ausentes por
 *  (loteId,indice) UNIQUE + onConflictDoNothing — retomada após crash
 *  nunca duplica) e só então, dentro de tx, verifica
 *  count(itens)===totalPlanejado para transicionar a 'confirmado'.
 *  Lote preparando órfão é recuperável pelo replay do requestId. */
async function completarPreparacao(
  cid: string,
  lote: LoteSerializado,
): Promise<{ ok: true; valor: { lote: LoteSerializado; replay: boolean; previa: unknown } } | { ok: false; codigo: string }> {
  const existentes = await db.select({ indice: npcLoteItens.indice }).from(npcLoteItens)
    .where(eq(npcLoteItens.loteId, lote.id));
  const feitos = new Set(existentes.map((e) => e.indice));
  const agora = new Date();
  for (let ini = 0; ini < lote.totalPlanejado; ini += FATIA_ITENS_CRIACAO) {
    const faltantes: number[] = [];
    for (let i = ini; i < Math.min(ini + FATIA_ITENS_CRIACAO, lote.totalPlanejado); i++) {
      if (!feitos.has(i)) faltantes.push(i);
    }
    if (!faltantes.length) continue;
    db.transaction((tx) => {
      for (const i of faltantes) {
        tx.insert(npcLoteItens).values({
          id: crypto.randomUUID(), loteId: lote.id, indice: i,
          chaveItem: chaveItemDe(lote.requestId, lote.id, i, lote.perfilVersion, lote.seed),
          statusItem: "pendente", createdAt: agora,
        }).onConflictDoNothing().run();
      }
    });
    for (const i of faltantes) feitos.add(i);
  }
  // transição para 'confirmado' SOMENTE com contagem verificada em tx
  db.transaction((tx) => {
    const [{ n }] = tx.select({ n: sql<number>`count(*)` }).from(npcLoteItens)
      .where(eq(npcLoteItens.loteId, lote.id)).all();
    if (Number(n) === lote.totalPlanejado) {
      tx.update(npcLotes).set({ status: "confirmado", updatedAt: new Date() })
        .where(and(eq(npcLotes.id, lote.id), eq(npcLotes.status, "preparando"))).run();
    }
  });
  const [final] = await db.select().from(npcLotes).where(eq(npcLotes.id, lote.id)).limit(1);
  if (!final) return { ok: false, codigo: "lote_inexistente" };
  if (final.status === "preparando") return { ok: false, codigo: "preparacao_incompleta" };
  return { ok: true, valor: { lote: final, replay: true, previa: null } };
}

/** Prévia determinística: amostra de nomes + distribuição territorial
 *  (mesma atribuição índice mod N do commit). */
function montarPrevia(lote: LoteSerializado, quantidade: number, blocoTamanho: number) {
  const amostra = Array.from({ length: Math.min(3, quantidade) }, (_, i) => nomeGerado(lote.seed, i));
  const escopoTerr = Array.isArray((lote.escopoJson as { territorios?: unknown })?.territorios)
    ? ((lote.escopoJson as { territorios: string[] }).territorios).slice().sort()
    : [];
  let distribuicao: { territorioId: string; total: number }[] | undefined;
  if (escopoTerr.length) {
    const contagem = new Map<string, number>();
    for (let i = 0; i < quantidade; i++) {
      const tId = escopoTerr[i % escopoTerr.length]!;
      contagem.set(tId, (contagem.get(tId) ?? 0) + 1);
    }
    distribuicao = [...contagem.entries()].map(([territorioId, total]) => ({ territorioId, total }));
  }
  return {
    amostra, distribuicao,
    estimativa: { total: quantidade, blocos: Math.ceil(quantidade / blocoTamanho), blocoTamanho },
  };
}

/** Cria o lote em estado 'preparando' + itens pendentes em fatias
 *  ≤500/tx; transiciona a 'confirmado' só após count===total em tx.
 *  Idempotente por requestId: replay retoma a preparação por índice;
 *  corrida na UNIQUE relê a linha vencedora (nunca 500). Fail-closed
 *  na prévia: perfil fora do catálogo, ficha/regras indisponíveis ou
 *  geração que não passa no pipeline canônico → nada é gravado. */
export async function criarLote(cid: string, userId: string, input: CriarLoteInput) {
  const requestId = input.requestId?.trim();
  if (!requestId || requestId.length > 120) return { ok: false as const, codigo: "request_id_invalido" };
  if (!Number.isInteger(input.quantidade) || input.quantidade < 1 || input.quantidade > MAX_QUANTIDADE) {
    return { ok: false as const, codigo: "quantidade_invalida" };
  }
  const perfil = input.perfil?.trim() ?? "";
  const perfilCat = perfilConhecido(perfil);
  if (!perfilCat) return { ok: false as const, codigo: "perfil_desconhecido" };
  const perfilVersion = input.perfilVersion ?? perfilCat.versao;
  if (perfilVersion !== perfilCat.versao) return { ok: false as const, codigo: "perfil_version_incompativel" };
  // Escopo v1 (TG §3): territórios implementados (atribuição
  // determinística + distribuição na prévia); órgãos rejeitados —
  // vínculo org_members em massa exige a fatia de população de órgão.
  if (input.escopo?.orgaos?.length) return { ok: false as const, codigo: "escopo_nao_suportado" };
  const terrIds = input.escopo?.territorios?.length
    ? await territoriosValidos(cid, input.escopo.territorios)
    : [];
  if (terrIds === null) return { ok: false as const, codigo: "territorio_invalido" };
  const diretorioPadrao = input.diretorioPadrao ?? "catalogo";
  if (!DIRETORIO_PADROES.includes(diretorioPadrao)) {
    return { ok: false as const, codigo: "diretorio_padrao_invalido" };
  }
  const blocoTamanho = input.blocoTamanho ?? BLOCO_TAMANHO_PADRAO;
  if (!Number.isInteger(blocoTamanho) || blocoTamanho < BLOCO_TAMANHO_MIN || blocoTamanho > BLOCO_TAMANHO_MAX) {
    return { ok: false as const, codigo: "bloco_tamanho_invalido" };
  }
  const seed = (input.seed?.trim() || requestId).slice(0, 80);

  // replay idempotente: requestId já usado nesta campanha → mesmo lote;
  // 'preparando' órfão retoma a preparação por índice (nunca declara
  // lote truncado como pronto)
  const [existente] = await db.select().from(npcLotes)
    .where(and(eq(npcLotes.campaignId, cid), eq(npcLotes.requestId, requestId))).limit(1);
  if (existente) {
    if (existente.status === "preparando") {
      const r = await completarPreparacao(cid, existente);
      if (r.ok) return { ok: true as const, valor: { ...r.valor, previa: montarPrevia(r.valor.lote, r.valor.lote.totalPlanejado, r.valor.lote.blocoTamanho) } };
      return r;
    }
    return { ok: true as const, valor: { lote: existente, replay: true, previa: null } };
  }

  // Teto de população (TG 7271543397): criação falha cedo quando a
  // campanha já atingiu o teto; abaixo dele o lote nasce e a decisão
  // fina (truncar bloco / pausar) fica no commitarLote, por bloco.
  const tetoPop = await tetoPopulacaoConfig();
  const popAtualCriacao = await populacaoNpcAtual(cid);
  if (popAtualCriacao >= tetoPop) {
    return { ok: false as const, codigo: "populacao_teto", teto: tetoPop, populacaoAtual: popAtualCriacao };
  }

  // fail-closed na prévia: sem ficha publicada, sem ruleset ou perfil
  // que não gera ficha válida no pipeline canônico → o lote nem nasce.
  const versao = await resolverVersaoFicha(cid);
  const estrutura = versao ? estruturaDaVersao(versao) : null;
  if (!versao || !estrutura) return { ok: false as const, codigo: "ficha_indisponivel" };
  const regras = carregarRegrasSincrono(db, cid);
  if (!regras) return { ok: false as const, codigo: "regras_indisponiveis" };
  // congela a impressão digital do ruleset — o commit revalida a cada
  // bloco; ruleset trocado no meio do lote → lote 'falhou' (TG §1)
  const regrasFingerprint = impressaoDigitalRegras(regras);
  const indicesPacoteDigitalPreview = pacoteDigitalNpcIndices(seed, input.quantidade);
  const dryRun = gerarFichaNpcComRetry(
    estrutura,
    regras,
    seed,
    0,
    { id: userId, nome: null },
    perfilCat,
    {
      nome: nomeGerado(seed, 0),
      recebePacoteDigital: indicesPacoteDigitalPreview.has(0),
    },
  );
  if (!dryRun) return { ok: false as const, codigo: "perfil_incompativel" };

  const agora = new Date();
  const loteId = crypto.randomUUID();
  try {
    db.transaction((tx) => {
      tx.insert(npcLotes).values({
        id: loteId, campaignId: cid, requestId, status: "preparando",
        perfil, perfilVersion, templateVersionId: versao.id,
        regrasFingerprint,
        escopoJson: { territorios: terrIds, diretorioPadrao }, seed,
        totalPlanejado: input.quantidade, blocoTamanho,
        criadoPor: userId, createdAt: agora, updatedAt: agora,
      }).run();
    });
  } catch (e) {
    // corrida requestId: UNIQUE violation → relê a linha vencedora e
    // devolve/retoma — nunca 500 (Dono P2 / TG §4)
    const isUnique = e instanceof Error && /unique|constraint/i.test(e.message);
    if (!isUnique) throw e;
    const [vencedor] = await db.select().from(npcLotes)
      .where(and(eq(npcLotes.campaignId, cid), eq(npcLotes.requestId, requestId))).limit(1);
    if (!vencedor) throw e;
    if (vencedor.status === "preparando") {
      const r = await completarPreparacao(cid, vencedor);
      if (r.ok) return { ok: true as const, valor: { ...r.valor, previa: montarPrevia(r.valor.lote, r.valor.lote.totalPlanejado, r.valor.lote.blocoTamanho) } };
      return r;
    }
    return { ok: true as const, valor: { lote: vencedor, replay: true, previa: null } };
  }
  const [criado] = await db.select().from(npcLotes).where(eq(npcLotes.id, loteId)).limit(1);
  const prep = await completarPreparacao(cid, criado!);
  if (!prep.ok) return prep;
  return {
    ok: true as const,
    valor: {
      lote: prep.valor.lote, replay: false,
      previa: montarPrevia(prep.valor.lote, input.quantidade, blocoTamanho),
    },
  };
}

export async function obterLote(cid: string, loteId: string) {
  const [lote] = await db.select().from(npcLotes)
    .where(and(eq(npcLotes.id, loteId), eq(npcLotes.campaignId, cid))).limit(1);
  return lote ?? null;
}

export async function listarLotes(cid: string) {
  return db.select().from(npcLotes)
    .where(eq(npcLotes.campaignId, cid))
    .orderBy(sql`${npcLotes.createdAt} desc`);
}

/** Membership "dona" dos NPCs do lote: a do criador quando ativa;
 *  fallback = primeira membership mestre da campanha. */
async function membershipParaNpc(cid: string, criadoPor: string | null) {
  if (criadoPor) {
    const [m] = await db.select().from(memberships)
      .where(and(eq(memberships.campaignId, cid), eq(memberships.userId, criadoPor), eq(memberships.status, "ativo")))
      .limit(1);
    if (m) return m.id;
  }
  const [m] = await db.select().from(memberships)
    .where(and(eq(memberships.campaignId, cid), eq(memberships.role, "mestre"), eq(memberships.status, "ativo")))
    .limit(1);
  return m?.id ?? null;
}

class LoteAbortado extends Error {
  constructor(mensagem: string, public readonly teto?: { teto: number; populacaoAtual: number }) {
    super(mensagem);
  }
}

/** Processa no máximo `limiteBlocos` blocos a partir do cursor.
 *  Claim CAS do lote (um worker por vez; 'processando' órfão de crash
 *  expira em LOCK_STALE_MS); dentro de cada tx de bloco: re-leitura do
 *  status do lote (cancelado/concluído aborta), seleção de pendentes,
 *  CAS por item — cancelamento ou corrida entre blocos nunca gera NPC
 *  após o ponto de aborto nem duplica personagem. Item cuja ficha não
 *  valida vira 'falhou' com erro legível (não aborta o bloco). */
export async function commitarLote(
  cid: string,
  loteId: string,
  limiteBlocos: number = BLOCOS_POR_COMMIT_PADRAO,
  atorId: string | null = null,
): Promise<ResultadoLote<{ lote: LoteSerializado; concluido: boolean; pausado: boolean }>> {
  if (!Number.isInteger(limiteBlocos) || limiteBlocos < 1 || limiteBlocos > BLOCOS_POR_COMMIT_MAX) {
    return { ok: false, codigo: "limite_blocos_invalido" };
  }
  const lote = await obterLote(cid, loteId);
  if (!lote) return { ok: false, codigo: "lote_inexistente" };
  if (lote.status === "concluido" || lote.status === "cancelado" || lote.status === "preparando") {
    return { ok: false, codigo: "transicao_invalida" };
  }
  // SEM gate de Mundo Vivo aqui (Dono 7270145872, TG 7270400960 P1-1):
  // commit por comando explícito do Mestre é autoria/configuração,
  // não simulação autônoma — permitido em preparacao sem mesa ativa.
  // O predicado mundoVivoAtivo rege apenas processos autônomos.
  const membershipId = await membershipParaNpc(cid, lote.criadoPor);
  if (!membershipId) return { ok: false, codigo: "sem_membership" };

  // claim CAS: status cancelável direto; 'processando' só se o lock
  // estiver stale (crash) — dois commits simultâneos: um vence.
  const agoraClaim = new Date();
  const staleAntes = new Date(agoraClaim.getTime() - LOCK_STALE_MS);
  const claim = await db.update(npcLotes).set({ status: "processando", updatedAt: agoraClaim })
    .where(and(
      eq(npcLotes.id, lote.id), eq(npcLotes.campaignId, cid),
      or(
        inArray(npcLotes.status, [...STATUS_COMMITAVEIS]),
        and(eq(npcLotes.status, "processando"), lt(npcLotes.updatedAt, staleAntes)),
      ),
    )).run();
  if (claim.changes === 0) {
    const [atual] = await db.select().from(npcLotes).where(eq(npcLotes.id, lote.id)).limit(1);
    return { ok: false, codigo: atual?.status === "processando" ? "commit_em_andamento" : "transicao_invalida" };
  }

  // estrutura/regras resolvidas UMA vez por commit (o lote carrega a
  // versão de ficha da criação — reproduzível mesmo se o template mudar)
  const [ver] = lote.templateVersionId
    ? await db.select().from(sheetVersions).where(eq(sheetVersions.id, lote.templateVersionId)).limit(1)
    : [undefined];
  const estrutura = ver ? estruturaDaVersao(ver) : null;
  if (!estrutura) {
    await db.update(npcLotes).set({ status: "falhou", updatedAt: new Date() }).where(eq(npcLotes.id, lote.id));
    return { ok: false, codigo: "ficha_indisponivel" };
  }
  const perfilCat = perfilConhecido(lote.perfil);
  if (!perfilCat || lote.perfilVersion !== perfilCat.versao) {
    await db.update(npcLotes).set({ status: "falhou", updatedAt: new Date() }).where(eq(npcLotes.id, lote.id));
    return { ok: false, codigo: "perfil_incompativel" };
  }
  const seloAutor = { id: lote.criadoPor ?? "sistema", nome: "Gerador de lote NPC" };
  // escopo territorial persistido na criação — ids já validados
  const escopoTerr = Array.isArray((lote.escopoJson as { territorios?: unknown })?.territorios)
    ? ((lote.escopoJson as { territorios: string[] }).territorios).slice().sort()
    : [];
  // Override de diretório congelado na criação (TG 7272581748 §3):
  // 'catalogo' → perfil.diretorioPublico; forçados vencem o perfil.
  const dirPadrao = (lote.escopoJson as { diretorioPadrao?: string } | null)?.diretorioPadrao;

  let blocos = 0;
  let abortado: string | null = null;
  let tetoAbort: { teto: number; populacaoAtual: number } | null = null;
  let tetoAtingido: { teto: number } | null = null;
  for (;;) {
    if (blocos >= limiteBlocos) break;
    const agora = new Date();
    let processadosBloco = 0;
    try {
      db.transaction((tx) => {
        // revalidação DENTRO da tx: lote cancelado/concluído aborta —
        // cancelar durante commit nunca deixa NPC nascer depois
        const [loteTx] = tx.select().from(npcLotes).where(eq(npcLotes.id, lote.id)).limit(1).all();
        if (!loteTx || loteTx.status === "cancelado" || loteTx.status === "concluido") {
          throw new LoteAbortado(loteTx?.status ?? "ausente");
        }
        // seleção de pendentes DENTRO da tx — worker concorrente que já
        // commitou enxerga o estado novo e não duplica inserts
        const itens = tx.select().from(npcLoteItens)
          .where(and(eq(npcLoteItens.loteId, lote.id), eq(npcLoteItens.statusItem, "pendente")))
          .orderBy(asc(npcLoteItens.indice))
          .limit(lote.blocoTamanho).all();
        if (!itens.length) return;
        const regrasTx = carregarRegrasSincrono(tx, cid);
        // ruleset congelado no lote: fingerprint divergente (ruleset
        // trocado no meio do lote) → aborta e o lote vai a 'falhou' —
        // retomada exige decisão, nunca geração silenciosa sobre base nova
        if (!regrasTx || impressaoDigitalRegras(regrasTx) !== lote.regrasFingerprint) {
          throw new LoteAbortado("regras_alteradas");
        }
        // Teto de população NPC (TG 7271543397): contagem + materialização
        // na mesma tx — serializada por better-sqlite3, commits simultâneos
        // não furam o teto. restante<=0 → aborta para 'pausado' com motivo
        // populacao_teto (retomar não ajuda, cap não diminui); menor que o
        // bloco → fatia os itens, nunca ultrapassa o teto.
        const teto = tetoPopulacaoNaTx(tx);
        const popAtual = populacaoNpcNaTx(tx, cid);
        const restante = teto - popAtual;
        if (restante <= 0) {
          // audit NÃO entra na tx: o throw reverte tudo — gravado no
          // tratamento do abort, fora da transação.
          throw new LoteAbortado("populacao_teto", { teto, populacaoAtual: popAtual });
        }
        const itensBloco = restante < itens.length ? itens.slice(0, restante) : itens;
        if (itensBloco.length < itens.length) tetoAtingido = { teto };
        const indicesPacoteDigital = pacoteDigitalNpcIndices(lote.seed, lote.totalPlanejado);
        for (const item of itensBloco) {
          // re-check por item: a seleção já foi dentro da tx (better-
          // sqlite3 serializa escritores), mas o CAS final
          // (WHERE statusItem='pendente') torna a garantia explícita —
          // changes===0 ⇒ outro commit tomou, sem duplicar characters
          const territorioId = escopoTerr.length ? escopoTerr[item.indice % escopoTerr.length]! : null;
          const nome = nomeGerado(lote.seed, item.indice);
          const recebePacoteDigital = indicesPacoteDigital.has(item.indice);
          const dados = gerarFichaNpcComRetry(
            estrutura,
            regrasTx,
            lote.seed,
            item.indice,
            seloAutor,
            perfilCat,
            { nome, recebePacoteDigital },
          );
          if (!dados) {
            // item falha com erro legível — nunca aprovada incompleta;
            // o bloco segue (demais itens não são reféns de um perfil)
            tx.update(npcLoteItens).set({
              statusItem: "erro", erro: "ficha_gerada_invalida", processadoEm: agora,
            }).where(and(eq(npcLoteItens.id, item.id), eq(npcLoteItens.statusItem, "pendente"))).run();
            continue;
          }
          const patrimonio = resolverPatrimonioProfissional(
            estrutura, dados, regrasTx, rngDe(`${lote.seed}:patrimonio`, item.indice),
          );
          if (!patrimonio.ok) {
            tx.update(npcLoteItens).set({
              statusItem: "erro", erro: patrimonio.codigo, processadoEm: agora,
            }).where(and(eq(npcLoteItens.id, item.id), eq(npcLoteItens.statusItem, "pendente"))).run();
            continue;
          }
          // N1 (#286, contrato TG 7390226907): habitante de lote nasce
          // no nível 'comum' — a ficha gerada permanece no data, mas a
          // projeção fail-closed só a expõe em 'atuante'.
          dados.nivel_detalhe = "comum";
          // Todo NPC gerado automaticamente inicia no tier comum; Boss/MVP/DEUS exigem ação explícita do Mestre.
          dados.__npcTier = "comum";
          dados.__npc = {
            origem: "lote", loteId: lote.id, indice: item.indice,
            perfil: lote.perfil, perfilVersion: lote.perfilVersion,
            ...(territorioId ? { territorioId } : {}),
          };
          // Diretório público (TG 7272581748 §3): marcador INDEPENDENTE
          // de __npcVisivel — a geração nunca marca a ficha; cada NPC
          // pode ser desligado depois pelo toggle do mestre.
          const dirVisivel = dirPadrao === "todos_publicos" ? true
            : dirPadrao === "todos_privados" ? false
            : perfilCat.diretorioPublico === true;
          dados.__npcDiretorio = {
            visivel: dirVisivel, em: agora.toISOString(),
            por: lote.criadoPor ?? "sistema", origem: "lote",
          };
          const charId = crypto.randomUUID();
          const civilId = crypto.randomUUID();
          tx.insert(characters).values({
            id: charId, campaignId: cid, membershipId,
            templateVersionId: lote.templateVersionId, name: nome,
            data: dados, overrides: {}, status: "aprovada", isNpc: true,
            createdAt: agora, updatedAt: agora,
          }).run();
          const itensCanonicosJaMaterializados = new Set<string>();
          // TG 7507633422: degrade registrado — ficha sem campo de
          // conhecimento não recebe smartphone (sem competência digital
          // o aparelho não teria uso; conceder seria fachada).
          const pacoteDigitalIndisponivel =
            (dados.__pacoteDigital as { status?: string } | undefined)?.status === "indisponivel";
          if (recebePacoteDigital && !pacoteDigitalIndisponivel) {
            const dadosCelular = dadosCelularCanonicoNpc(lote.id);
            tx.insert(inventoryEntries).values({
              id: crypto.randomUUID(),
              characterId: charId,
              name: "Smartphone básico de uso diário",
              quantity: 1,
              description: "Smartphone básico de uso diário. Objeto ou acessório voltado à comunicação móvel, alimentação, conexão ou proteção de aparelhos celulares.",
              category: "Telefonia móvel e acessórios",
              location: "Inventário pessoal",
              condition: "novo",
              weight: null,
              data: dadosCelular,
              createdAt: agora,
              updatedAt: agora,
            }).run();
            const regraCelular = dadosCelular.regra;
            if (
              regraCelular && typeof regraCelular === "object" &&
              "kind" in regraCelular && regraCelular.kind === "item" &&
              "key" in regraCelular && typeof regraCelular.key === "string"
            ) {
              itensCanonicosJaMaterializados.add(regraCelular.key);
            }
          }
          tx.insert(civilRecords).values({
            id: civilId, campaignId: cid, characterId: charId,
            nomeCivil: nome, dadosRestritos: {}, situacao: "ativo",
            createdAt: agora, updatedAt: agora,
          }).run();
          // registrarEventoCivil projeta campaign_timeline na mesma
          // tx (#411); civil.criar NUNCA gera npc_memoria — NPCs de
          // lote nascem sem memória (adjudicação Dono 7258444251).
          registrarEventoCivil(tx, {
            campaignId: cid, atorId: lote.criadoPor, characterId: charId,
            acao: "civil.criar", entidade: "civil_record", entidadeId: civilId,
            depois: { nomeCivil: nome, origem: "npc_lote", loteId: lote.id, indice: item.indice },
            // Registro de lote nasce formal 'ativo' — declarado
            // explicitamente (TG 7259841438 §1, checklist call sites).
            situacaoRegistro: { antes: null, depois: "ativo" },
          });
          for (const elemento of patrimonio.valor.itens) {
            if (itensCanonicosJaMaterializados.has(elemento.key)) continue;
            const definicao = elemento.definition;
            tx.insert(inventoryEntries).values({
              id: crypto.randomUUID(),
              characterId: charId,
              name: elemento.name,
              quantity: 1,
              description: definicao.descricao ?? null,
              category: elemento.category,
              weight: definicao.weight ?? null,
              data: {
                regra: { kind: "item", key: elemento.key },
                ...(definicao.weight !== undefined ? { weight: definicao.weight } : {}),
                ...(definicao.valueCents !== undefined ? { valueCents: definicao.valueCents } : {}),
                ...(definicao.economia !== undefined ? { economia: definicao.economia } : {}),
              },
              createdAt: agora,
              updatedAt: agora,
            }).run();
          }
          for (const elemento of patrimonio.valor.equipamentos) {
            const definicao = elemento.definition;
            tx.insert(equipmentEntries).values({
              id: crypto.randomUUID(),
              characterId: charId,
              name: elemento.name,
              kind: "arma",
              slot: null,
              equipped: false,
              description: definicao.descricao ?? null,
              data: {
                regra: { kind: "item", key: elemento.key },
                ...(definicao.weight !== undefined ? { weight: definicao.weight } : {}),
                ...(definicao.valueCents !== undefined ? { valueCents: definicao.valueCents } : {}),
                ...(definicao.economia !== undefined ? { economia: definicao.economia } : {}),
              },
              createdAt: agora,
              updatedAt: agora,
            }).run();
          }
          if (patrimonio.valor.veiculo && patrimonio.valor.tipoVeiculo) {
            const elemento = patrimonio.valor.veiculo;
            const definicao = elemento.definition;
            tx.insert(vehicles).values({
              id: crypto.randomUUID(),
              characterId: charId,
              ownerType: "personagem",
              ownerId: charId,
              campaignId: cid,
              name: elemento.name,
              kind: patrimonio.valor.tipoVeiculo,
              valueCents: definicao.valueCents ?? null,
              fuel: definicao.fuel ?? null,
              capacity: definicao.capacity ?? null,
              ownership: "propriedade",
              data: {
                regra: { kind: "veiculo", key: elemento.key },
                ...(definicao.weight !== undefined ? { weight: definicao.weight } : {}),
                ...(definicao.valueCents !== undefined ? { valueCents: definicao.valueCents } : {}),
                ...(definicao.economia !== undefined ? { economia: definicao.economia } : {}),
                ...(definicao.fuel !== undefined ? { fuel: definicao.fuel } : {}),
                ...(definicao.capacity !== undefined ? { capacity: definicao.capacity } : {}),
                ...(definicao.veiculo !== undefined ? { veiculo: definicao.veiculo } : {}),
              },
              createdAt: agora,
              updatedAt: agora,
            }).run();
          }
          const casItem = tx.update(npcLoteItens).set({
            characterId: charId, civilRecordId: civilId,
            statusItem: "materializado", erro: null, processadoEm: agora,
          }).where(and(eq(npcLoteItens.id, item.id), eq(npcLoteItens.statusItem, "pendente"))).run();
          if (casItem.changes > 0) processadosBloco++;
        }
        if (processadosBloco > 0) {
          tx.update(npcLotes).set({
            cursorBloco: lote.cursorBloco + blocos + 1,
            processados: sql`${npcLotes.processados} + ${processadosBloco}`,
            updatedAt: agora,
          }).where(eq(npcLotes.id, lote.id)).run();
        }
      });
    } catch (e) {
      if (e instanceof LoteAbortado) { abortado = e.message; tetoAbort = e.teto ?? null; break; }
      await db.update(npcLotes).set({ status: "falhou", updatedAt: new Date() }).where(eq(npcLotes.id, lote.id));
      return { ok: false, codigo: "falha_bloco" };
    }
    if (processadosBloco === 0) break; // nada pendente neste bloco
    blocos++;
    // gancho de teste: falha injetada ENTRE blocos — one-shot, só test
    const restantes = await db.select({ n: sql<number>`count(*)` }).from(npcLoteItens)
      .where(and(eq(npcLoteItens.loteId, lote.id), eq(npcLoteItens.statusItem, "pendente")));
    if (Number(restantes[0]?.n ?? 0) > 0) {
      try { pontoFalha("npc-lote-bloco"); }
      catch {
        await db.update(npcLotes).set({ status: "falhou", updatedAt: new Date() }).where(eq(npcLotes.id, lote.id));
        return { ok: false, codigo: "falha_bloco" };
      }
    }
  }

  if (abortado === "cancelado" || abortado === "concluido") {
    // status terminal já gravado pela tx/cancelamento — não reativar
    return { ok: false, codigo: "transicao_invalida" };
  }
  if (abortado === "regras_alteradas") {
    await db.update(npcLotes).set({ status: "falhou", updatedAt: new Date() })
      .where(and(eq(npcLotes.id, lote.id), sql`${npcLotes.status} NOT IN ('cancelado','concluido')`)).run();
    return { ok: false, codigo: "regras_alteradas" };
  }
  if (abortado === "populacao_teto") {
    // 'pausado', não 'falhou': o lote está íntegro e retomável — só não
    // há vaga; motivo persistido via audit na tx do bloco + resposta 409.
    await db.update(npcLotes).set({ status: "pausado", updatedAt: new Date() })
      .where(and(eq(npcLotes.id, lote.id), sql`${npcLotes.status} NOT IN ('cancelado','concluido')`)).run();
    await db.insert(auditLogs).values({
      id: crypto.randomUUID(), actorId: atorId, campaignId: cid, guildId: null,
      action: "npc_lote.populacao_teto",
      detail: { loteId: lote.id, teto: tetoAbort?.teto ?? null, populacaoAtual: tetoAbort?.populacaoAtual ?? null },
      createdAt: new Date(),
    });
    return { ok: false, codigo: "populacao_teto", teto: tetoAbort?.teto, populacaoAtual: tetoAbort?.populacaoAtual };
  }
  const pendentes = await db.select({ n: sql<number>`count(*)` }).from(npcLoteItens)
    .where(and(eq(npcLoteItens.loteId, lote.id), eq(npcLoteItens.statusItem, "pendente")));
  const restam = Number(pendentes[0]?.n ?? 0);
  const statusFinal = restam > 0 ? "pausado" : "concluido";
  // não sobrescreve terminal: cancelamento entre blocos já gravou o
  // status correto — este UPDATE é condicional
  await db.update(npcLotes).set({ status: statusFinal, updatedAt: new Date() })
    .where(and(
      eq(npcLotes.id, lote.id),
      sql`${npcLotes.status} NOT IN ('cancelado','concluido')`,
    )).run();
  const [final] = await db.select().from(npcLotes).where(eq(npcLotes.id, lote.id)).limit(1);
  // Bloco truncado pelo teto sem bloco seguinte nesta chamada
  // (limiteBlocos atingido): sinaliza populacao_teto do mesmo jeito —
  // a próxima retomada cairá no abort restante<=0 acima.
  const tetoTrunc = tetoAtingido as { teto: number } | null;
  if (tetoTrunc && final!.status === "pausado") {
    const popFinal = await populacaoNpcAtual(cid);
    await db.insert(auditLogs).values({
      id: crypto.randomUUID(), actorId: atorId, campaignId: cid, guildId: null,
      action: "npc_lote.populacao_teto",
      detail: { loteId: lote.id, teto: tetoTrunc.teto, populacaoAtual: popFinal, motivo: "bloco_truncado" },
      createdAt: new Date(),
    });
    return { ok: false, codigo: "populacao_teto", teto: tetoTrunc.teto, populacaoAtual: popFinal };
  }
  return { ok: true, valor: { lote: final!, concluido: final!.status === "concluido", pausado: final!.status === "pausado" } };
}

export async function cancelarLote(cid: string, loteId: string): Promise<ResultadoLote<{ lote: LoteSerializado }>> {
  const lote = await obterLote(cid, loteId);
  if (!lote) return { ok: false, codigo: "lote_inexistente" };
  if (lote.status === "cancelado") return { ok: true, valor: { lote } }; // replay
  if (lote.status === "concluido") return { ok: false, codigo: "transicao_invalida" };
  // CAS (TG §4.4): só transiciona a partir de status canceláveis —
  // commit em andamento aborta na revalidação do próximo bloco
  const cas = await db.update(npcLotes).set({ status: "cancelado", updatedAt: new Date() })
    .where(and(eq(npcLotes.id, lote.id), inArray(npcLotes.status, [...STATUS_CANCELAVEIS]))).run();
  if (cas.changes === 0) return { ok: false, codigo: "transicao_invalida" };
  const [final] = await db.select().from(npcLotes).where(eq(npcLotes.id, lote.id)).limit(1);
  return { ok: true, valor: { lote: final! } };
}
