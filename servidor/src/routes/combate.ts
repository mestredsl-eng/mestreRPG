// Combate C1 (#286, contrato TG 7403336502): encontros persistidos
// próprios — independente de sessão de Mesa/turns (C-INI Q1=B). Ordem
// de iniciativa gravada no encontro via cálculo canônico de
// iniciativa.ts. C1 cobre entidade+iniciativa+cursor+encerramento;
// resolução de ação/defesa/dano é C2–C4. Idempotência requestId+
// payloadHash na criação; mutações do mestre em audit_logs + eventos
// civis combate.* sanitizados.
import { Router, type Request, type Response } from "express";
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  auditLogs, characters, combatEncounters, combatEncounterResolutions, combatEncounterActions, equipmentEntries, inventoryEntries, sheetVersions,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { registrarEventoCivil } from "../lib/civil-organs.js";
import {
  avancarCursorEncontro, auditNaTx, encontroPorRequestIdNaTx,
  hashRequest, resolverParticipantesNaTx, rolarOrdemIniciativa,
  type CombatEncounterRow, type ParticipanteResolvido,
} from "../lib/combate.js";
import { atualizarCenasAtivas, atualizarLogRequestsCena, limparCenasAtivasNaRerolagem } from "../lib/combate-cenas.js";
import { estruturaFichaSchema, todosCampos, type EstruturaFicha } from "../lib/ficha.js";
import { carregarRegrasSincrono, impressaoDigitalRegras } from "../lib/regras.js";
import { categoriaEspecieMorte } from "../lib/mortes.js";
import {
  armaComMaterialDaMunicao, armaDeCadastro, armaDesarmado, dadosProtecaoArmadura, dadosProtecaoNaturalEspecie,
  nivelCampoFicha, poolDefesa, resolverAtaque, tipoArmaDoCadastro,
  type ArmaCombate, type DeclaracaoCenaCombate, type FichaCombatente, type TipoArmaCombate,
} from "../lib/combate-ataque.js";
import { aplicarDanoCombateNaTx } from "../lib/combate-vida.js";
import { hpAtualEfetivo, hpMaximo, lerVitalidade, resumoVitalidade } from "../lib/vida.js";
import { lerSangue, resolverCapacidadeSangue } from "../lib/sangue.js";
import { ehItemCaixaoPessoal, lerEstadoVampiro } from "../lib/vampiros.js";
import { obterChaveAssinatura } from "../lib/assinatura-xp.js";
import {
  capturarSnapshotsEfeitosXp, catalogarEfeitosXp, eventoEfeitoXpSchema, eventosExpiracaoEfeitosXp,
  hashEventoEfeitoXp, projetarEfeitosXp,
  type EfeitoCatalogoXp, type EventoEfeitoXp, type LinhaEventoEfeitoXp,
} from "../lib/xp-efeitos.js";
import { combinarAcoesXpNormalizadas, criarSnapshotAvaliacaoXpRodada, resumirAcoesPersonagemXp, type PerfilPersonagemXpRodada, type EstatisticaFichaXp } from "../lib/xp-avaliacao-rodada.js";
import {
  assinarDeclaracaoCenaCombate, verificarDeclaracaoCenaCombate,
} from "../lib/assinatura-cena-combate.js";
const db = getDb();
export const combateRouter = Router({ mergeParams: true });
combateRouter.use(requireAuth);

const cid = (req: Request) => req.params.campaignId as string;
const erro = (res: Response, status: number, mensagem: string) => res.status(status).json({ erro: mensagem });

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type LeitorEfeito = Pick<ReturnType<typeof getDb>, "select">;

const requestIdCampo = z.string().trim().min(8).max(100).optional();

const participanteSchema = z.discriminatedUnion("tipo", [
  z.object({
    tipo: z.literal("jogador"),
    membershipId: z.string().trim().min(1).max(200),
    /** Ficha aprovada escolhida explicitamente; permite vários personagens da mesma membership. */
    characterId: z.string().trim().min(1).max(200).optional(),
  }).strict(),
  z.object({ tipo: z.literal("npc"), characterId: z.string().trim().min(1).max(200) }).strict(),
]);

const criarSchema = z.object({
  nome: z.string().trim().min(1).max(200).optional(),
  local: z.string().trim().min(1).max(300).optional(),
  dados: z.number().int().min(1).max(10).optional(),
  participantes: z.array(participanteSchema).min(1).max(50),
  data: z.record(z.string(), z.unknown()).optional(),
  requestId: requestIdCampo,
}).strict();

const iniciativaSchema = z.object({
  dados: z.number().int().min(1).max(10).optional(),
  requestId: requestIdCampo,
}).strict();

const turnoSchema = z.object({
  acao: z.enum(["avancar", "voltar", "definir"]),
  indice: z.number().int().min(0).optional(),
}).strict();

const encerrarSchema = z.object({ requestId: requestIdCampo }).strict();

// ---- C2: economia + cadeia de ataque (contrato TG 7403336502 +
// adendos 7403496842/7403657718/7404048653) ----
const armaSchema = z.object({
  tipo: z.enum(["desarmado", "arma_branca", "arma_fogo"]),
  equipmentId: z.string().trim().min(1).max(200).optional(),
  inventarioId: z.string().trim().min(1).max(200).optional(),
  /** Pilha exata do inventário a consumir; necessária para escolher prata quando há munição comum do mesmo calibre. */
  municaoInventarioId: z.string().trim().min(1).max(200).optional(),
}).strict();

const cenaAtaqueSchema = z.object({
  linhaDeVisao: z.boolean(),
  cobertura: z.enum(["nenhuma", "parcial", "total"]),
  ajusteDados: z.number().int().min(-20).max(20).optional(),
  naturezaDanoEspecial: z.enum(["fogo", "luz_solar", "consagrado", "sobrenatural"]).optional(),
  motivo: z.string().trim().min(1).max(300),
}).strict();

const declararCenaSchema = z.object({
  atacanteAtorId: z.string().trim().min(1).max(300),
  alvoAtorId: z.string().trim().min(1).max(300),
  rodadaEsperada: z.number().int().min(1),
  cicloIniciativaId: z.string().uuid(),
  cena: cenaAtaqueSchema,
  requestId: requestIdCampo,
}).strict();

const ataqueSchema = z.object({
  alvoAtorId: z.string().trim().min(1).max(300),
  arma: armaSchema,
  // Campo usado apenas em ataques executados pelo Mestre. Jogadores recebem
  // a declaração do servidor, nunca enviam a própria geometria.
  cena: cenaAtaqueSchema.optional(),
  requestId: requestIdCampo,
}).strict();

const movimentoSchema = z.object({ requestId: requestIdCampo }).strict();

const efeitoEncontroSchema = z.discriminatedUnion("operacao", [
  z.object({
    operacao: z.literal("aplicar"),
    requestId: z.string().trim().min(8).max(80),
    actionRequestId: z.string().trim().min(1).max(160),
    efeitoKey: z.string().trim().min(1).max(120),
    targetCharacterId: z.string().trim().min(1).max(200).optional(),
    targetCharacterIds: z.array(z.string().trim().min(1).max(200)).min(1).max(20).optional(),
    motivo: z.string().trim().min(3).max(500),
  }).strict(),
  z.object({
    operacao: z.literal("renovar"),
    requestId: z.string().trim().min(8).max(100),
    actionRequestId: z.string().trim().min(1).max(160),
    effectId: z.string().uuid(),
    motivo: z.string().trim().min(3).max(500),
  }).strict(),
  z.object({
    operacao: z.literal("resistir"),
    requestId: z.string().trim().min(8).max(100),
    actionRequestId: z.string().trim().min(1).max(160),
    efeitoKey: z.string().trim().min(1).max(120),
    targetCharacterId: z.string().trim().min(1).max(200).optional(),
    targetCharacterIds: z.array(z.string().trim().min(1).max(200)).min(1).max(20).optional(),
    motivo: z.string().trim().min(3).max(500),
  }).strict(),
  z.object({
    operacao: z.literal("remover"),
    requestId: z.string().trim().min(8).max(100),
    effectId: z.string().uuid(),
    motivo: z.string().trim().min(3).max(500),
  }).strict(),
]);

const acaoLivreSchema = z.object({
  requestId: z.string().trim().min(8).max(100),
  characterId: z.string().trim().min(1).max(200),
  categoria: z.enum([
    "conducao", "manipulacao", "hacking", "investigacao", "policia", "trabalho",
    "social", "exploracao", "combate", "cura", "controle", "suporte", "objetivo",
    "interacao", "outro",
  ]),
  descricao: z.string().trim().min(3).max(500),
  // Ação gratuita só entra na contribuição XP quando o Mestre confirma
  // que houve impacto tático real; não cria dano/cura automaticamente.
  impactoTaticoConfirmado: z.literal(true),
  momentoCriticoConfirmado: z.boolean().optional(),
}).strict();

interface EconomiaRodada {
  rodada: number;
  porAtor: Record<string, { acao?: boolean; movimento?: boolean; reacao?: boolean }>;
}

function economiaNaTx(e: CombatEncounterRow): EconomiaRodada {
  const data = (e.data ?? {}) as Record<string, unknown>;
  const econ = data.economia as EconomiaRodada | undefined;
  if (econ && econ.rodada === e.rodada && econ.porAtor && typeof econ.porAtor === "object") {
    return { rodada: econ.rodada, porAtor: { ...econ.porAtor } };
  }
  return { rodada: e.rodada, porAtor: {} };
}

interface FichaCarregada extends FichaCombatente {
  characterId: string;
  nome: string;
  templateVersionId: string | null;
  dadosRow: Record<string, unknown>;
}

/** Personagem da ficha de um participante: NPC usa refId direto;
 *  jogador congela a ficha aprovada escolhida ao criar o encontro. Encontros
 *  legados sem o mapa histórico continuam usando o fallback anterior, mas
 *  seus snapshots XP ficam incompletos e não podem originar proposta. */
function fichaDoParticipanteNaTx(
  tx: Tx, campaignId: string, p: ParticipanteResolvido, dadosEncontro?: unknown,
): FichaCarregada | null {
  let charRow: { id: string; name: string; data: unknown; templateVersionId: string | null } | undefined;
  const dataSnapshot = dadosEncontro && typeof dadosEncontro === "object" && !Array.isArray(dadosEncontro)
    ? dadosEncontro as Record<string, unknown> : {};
  const identidadesXp = dataSnapshot.__xpPersonagens && typeof dataSnapshot.__xpPersonagens === "object"
    && !Array.isArray(dataSnapshot.__xpPersonagens)
    ? dataSnapshot.__xpPersonagens as Record<string, unknown> : {};
  const characterIdCongelado = identidadesXp[p.atorId];
  if (p.tipo === "jogador" && typeof characterIdCongelado === "string"
    && p.characterId && p.characterId !== characterIdCongelado) return null;
  if (p.tipo === "npc") {
    const id = typeof characterIdCongelado === "string" ? characterIdCongelado : p.refId;
    if (id !== p.refId) return null;
    [charRow] = tx.select({
      id: characters.id, name: characters.name, data: characters.data,
      templateVersionId: characters.templateVersionId,
    }).from(characters).where(and(
      eq(characters.id, id), eq(characters.campaignId, campaignId), eq(characters.isNpc, true),
    )).limit(1).all();
  } else if (typeof characterIdCongelado === "string" || typeof p.characterId === "string") {
    // Ficha explicitamente escolhida ou congelada ao criar o encontro.
    // A membership continua sendo conferida em todas as leituras.
    const characterId = typeof characterIdCongelado === "string" ? characterIdCongelado : p.characterId!;
    [charRow] = tx.select({
      id: characters.id, name: characters.name, data: characters.data,
      templateVersionId: characters.templateVersionId,
    }).from(characters).where(and(
      eq(characters.id, characterId),
      eq(characters.campaignId, campaignId),
      eq(characters.membershipId, p.refId),
      eq(characters.isNpc, false), eq(characters.status, "aprovada"),
    )).limit(1).all();
  } else {
    [charRow] = tx.select({
      id: characters.id, name: characters.name, data: characters.data,
      templateVersionId: characters.templateVersionId,
    }).from(characters).where(and(
      eq(characters.campaignId, campaignId),
      eq(characters.membershipId, p.refId),
      eq(characters.isNpc, false), eq(characters.status, "aprovada"),
    )).orderBy(desc(characters.updatedAt)).limit(1).all();
  }
  if (!charRow) return null;
  const parse = estruturaFichaSchema.safeParse(
    charRow.templateVersionId
      ? (tx.select({ structure: sheetVersions.structure })
          .from(sheetVersions).where(eq(sheetVersions.id, charRow.templateVersionId))
          .limit(1).get()?.structure ?? {})
      : {},
  );
  if (!parse.success) return null;
  return {
    characterId: charRow.id, nome: charRow.name,
    templateVersionId: charRow.templateVersionId,
    estrutura: parse.data,
    dados: (charRow.data ?? {}) as Record<string, unknown>,
    dadosRow: (charRow.data ?? {}) as Record<string, unknown>,
    regras: carregarRegrasSincrono(tx, campaignId) as FichaCombatente["regras"],
  };
}

type SnapshotXp = ReturnType<typeof criarSnapshotAvaliacaoXpRodada>;

function objetoXp(valor: unknown): Record<string, unknown> | null {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor)
    ? valor as Record<string, unknown> : null;
}

function numeroFichaXp(valor: unknown): number | null {
  return typeof valor === "number" && Number.isFinite(valor) && valor >= 0 ? valor : null;
}

/**
 * Congela a ficha aprovada que representa cada participante neste encontro.
 * A identidade é vinculada ao ator/membership no momento da criação; editar
 * updatedAt ou aprovar outra ficha depois não reatribui ações já realizadas.
 */
function congelarPersonagensXpNaTx(
  tx: Tx, campaignId: string, participantes: ParticipanteResolvido[],
): { porAtor: Record<string, string>; motivos: string[] } {
  const porAtor: Record<string, string> = {};
  const motivos: string[] = [];
  for (const participante of participantes) {
    // Explicit player characterId and NPC refId were validated by
    // resolverParticipantesNaTx in this transaction. Freeze that identity
    // independently of whether the ficha template is currently readable;
    // factual snapshot capture can still mark the profile incomplete.
    if (participante.tipo === "jogador" && participante.characterId) {
      porAtor[participante.atorId] = participante.characterId;
      continue;
    }
    if (participante.tipo === "npc") {
      porAtor[participante.atorId] = participante.refId;
      continue;
    }
    const ficha = fichaDoParticipanteNaTx(tx, campaignId, participante);
    if (!ficha) {
      motivos.push("ficha_indisponivel:" + participante.atorId);
      continue;
    }
    porAtor[participante.atorId] = ficha.characterId;
  }
  return { porAtor, motivos };
}

/**
 * Captura os fatos dos seis grupos aprovados no início de cada rodada:
 * progressão/geração/tier; quantidade; sobrevivência; capacidade ofensiva;
 * recursos/uso; capacidades especiais. Dados não são convertidos em
 * dificuldade/risco porque a escala numérica correspondente ainda não foi
 * aprovada. O snapshot é exclusivo do Mestre e fica congelado no encontro.
 */
function capturarAvaliacaoXpRodadaNaTx(
  tx: Tx,
  campaignId: string,
  encontroId: string,
  participantes: ParticipanteResolvido[],
  dadosEncontro: Record<string, unknown>,
  rodada: number,
  origem: "inicio_encontro" | "inicio_rodada",
): SnapshotXp {
  const capturadaEm = new Date().toISOString();
  const perfis: PerfilPersonagemXpRodada[] = [];
  const motivos = Array.isArray(dadosEncontro.__xpMotivosIdentidade)
    ? (dadosEncontro.__xpMotivosIdentidade as unknown[]).filter((x): x is string => typeof x === "string")
    : [];
  const historicoResolucao = resolucoesPersistidasNaTx(tx, encontroId, dadosEncontro);
  const resolucoes = Array.isArray(historicoResolucao) ? historicoResolucao : [];
  const acoesNormalizadas = tx.select({
    requestId: combatEncounterActions.requestId,
    payloadHash: combatEncounterActions.payloadHash,
    payload: combatEncounterActions.payload,
  }).from(combatEncounterActions)
    .where(eq(combatEncounterActions.encounterId, encontroId))
    .orderBy(asc(combatEncounterActions.sequence))
    .all();
  const historicoAcoes = combinarAcoesXpNormalizadas(dadosEncontro.acoes, acoesNormalizadas);
  if (historicoAcoes.invalidas) motivos.push("acoes_normalizadas_invalidas");
  const acoes = historicoAcoes.acoes;

  const identidadesCongeladas = objetoXp(dadosEncontro.__xpPersonagens) ?? {};
  for (const participante of participantes) {
    if (participante.tipo === "jogador" && typeof identidadesCongeladas[participante.atorId] !== "string") {
      motivos.push("identidade_da_ficha_nao_congelada:" + participante.atorId);
      continue;
    }
    const ficha = fichaDoParticipanteNaTx(tx, campaignId, participante, dadosEncontro);
    if (!ficha) {
      motivos.push("ficha_historica_indisponivel:" + participante.atorId);
      continue;
    }
    const regras = ficha.regras;
    if (!regras) {
      motivos.push("regras_indisponiveis:" + ficha.characterId);
      continue;
    }
    const dados = ficha.dadosRow;
    const equipamentos = tx.select().from(equipmentEntries)
      .where(eq(equipmentEntries.characterId, ficha.characterId)).all();
    const inventario = tx.select().from(inventoryEntries)
      .where(eq(inventoryEntries.characterId, ficha.characterId)).all();
    const categoria = categoriaEspecieMorte(ficha.estrutura, dados, regras.config.sangue).categoria;
    const estadoVampiro = Object.prototype.hasOwnProperty.call(dados, "__vampiro")
      ? lerEstadoVampiro(dados) : null;
    const tierRaw = objetoXp(dados.__npcTier);
    const tierValor = tierRaw?.tier ?? dados.__npcTier;
    const tier = participante.tipo !== "npc" ? "comum"
      : tierValor === "boss" || tierValor === "mvp" || tierValor === "deus" ? tierValor : "comum";

    const estatisticas: EstatisticaFichaXp[] = [];
    for (const campo of todosCampos(ficha.estrutura)) {
      const valor = dados[campo.id];
      const semantico = typeof campo.semantico === "string" ? campo.semantico : "nao_classificado";
      const regraKind = typeof campo.regraKind === "string" ? campo.regraKind
        : typeof campo.regra?.kind === "string" ? campo.regra.kind : null;
      const regraKey = typeof campo.regra?.key === "string" ? campo.regra.key : null;
      const base = {
        campoId: campo.id,
        rotulo: campo.label,
        semantico,
        categoria: typeof campo.categoria === "string" ? campo.categoria : null,
        regraKind,
        regraKey,
      };
      const nivel = numeroFichaXp(valor);
      if (nivel !== null) {
        estatisticas.push({ ...base, elementoKey: null, valor: nivel });
      } else if (Array.isArray(valor)) {
        for (const item of valor) {
          const elemento = objetoXp(item);
          const nivelItem = numeroFichaXp(elemento?.nivel);
          const key = typeof elemento?.key === "string" ? elemento.key : null;
          if (nivelItem === null || !key) continue;
          estatisticas.push({
            ...base,
            campoId: campo.id + ":" + key,
            rotulo: campo.label + " — " + (typeof elemento?.nome === "string" ? elemento.nome : key),
            elementoKey: key,
            valor: nivelItem,
          });
        }
      }
    }
    const poderes = estatisticas.filter((item) =>
      item.regraKind === "poder" || item.semantico === "poder",
    );
    const defeitos = estatisticas.filter((item) =>
      item.regraKind === "defeito" || item.semantico === "defeito",
    );

    const pools: Record<string, number> = {};
    const camposTeste = [
      ["forca", "Força"], ["destreza", "Destreza"], ["armas_fogo", "Armas de Fogo"],
      ["armas_brancas", "Armas Brancas"], ["luta", "Luta"], ["humanidade", "Humanidade"],
      ["coragem", "Coragem"], ["auto_controlhe", "Auto Controlhe"],
    ] as const;
    for (const [chave, rotulo] of camposTeste) {
      pools[chave] = nivelCampoFicha(ficha.estrutura, dados, chave, rotulo)?.nivel ?? 0;
    }

    const armas = [
      ...equipamentos.map((item) => ({
        id: item.id, nome: item.name, data: item.data, kind: item.kind,
        origem: "equipamento" as const, quantidade: 1, equipada: item.equipped,
      })),
      ...inventario.map((item) => ({
        id: item.id, nome: item.name, data: item.data, kind: null,
        origem: "inventario" as const,
        quantidade: Number.isFinite(item.quantity) ? Math.max(0, Math.floor(item.quantity)) : 0,
        equipada: false,
      })),
    ].flatMap((item) => {
      const tipo = tipoArmaDoCadastro(item.data, item.kind, regras);
      if (!tipo) return [];
      const arma = armaDeCadastro(item.data, tipo, item.nome, regras);
      return [{
        id: item.id,
        nome: item.nome,
        origem: item.origem,
        tipo,
        danoMaximo: arma.danoMaximo ?? null,
        lados: arma.lados ?? null,
        quantidade: item.quantidade,
        equipada: item.equipada,
      }];
    });

    const sangue = lerSangue(dados);
    const capacidadeSangue = resolverCapacidadeSangue(ficha.estrutura, dados, regras.config.sangue);
    const municoes = inventario.flatMap((item) => {
      const tipo = municaoTipoDaArma(item.data);
      if (!tipo) return [];
      const quantidade = Number.isFinite(item.quantity) && item.quantity >= 0 ? item.quantity : 0;
      return [{ itemId: item.id, nome: item.name, tipo, quantidade }];
    });
    const vitalidade = resumoVitalidade(regras.config.vitalidade, dados);
    const hpMaximoAtual = hpMaximo(regras.config.hp, ficha.estrutura, dados);
    const hpAtual = hpAtualEfetivo(regras.config.hp, ficha.estrutura, dados);
    const defesa = poolDefesa(ficha);
    const protecaoArmadura = dadosProtecaoArmadura(equipamentos.filter((item) => item.equipped));
    const protecaoNatural = dadosProtecaoNaturalEspecie(categoria);
    const acoesRodada = resumirAcoesPersonagemXp({
      characterId: ficha.characterId,
      atorId: participante.atorId,
      rodada,
      resolucoes,
      acoes,
    });
    const imunidadesConhecidas = categoria === "V" || categoria === "L"
      ? ["armas_comuns_e_desarmado"] : [];
    const emTorpor = estadoVampiro?.torporDentroCaixao === true;
    const fraquezasConhecidas = emTorpor
      ? ["fogo", "luz_solar", "consagrado", "sobrenatural"] : [];

    perfis.push({
      atorId: participante.atorId,
      characterId: ficha.characterId,
      nome: ficha.nome,
      tipo: participante.tipo,
      tier,
      geracao: estadoVampiro?.geracao ?? null,
      especie: categoria,
      progressao: { estatisticas, geracao: estadoVampiro?.geracao ?? null, tier },
      sobrevivencia: {
        hpMaximo: hpMaximoAtual,
        hpAtual,
        vitalidadeNivel: lerVitalidade(dados).nivel,
        vitalidadeNome: vitalidade?.nome ?? null,
        penalidadeVitalidade: vitalidade?.penalidadeDados ?? null,
        bloqueiaAcoes: vitalidade?.bloqueiaAcoes ?? null,
        poolEsquiva: defesa.pool,
        defesaGenerica: defesa.generico,
        protecaoArmadura,
        protecaoNatural,
      },
      ofensiva: { pools, armas, poderes },
      recursos: {
        sangueSaldo: sangue.valido ? sangue.estado.saldo : null,
        sangueCapacidade: capacidadeSangue.disponivel ? capacidadeSangue.capacidade : null,
        sangueValido: sangue.valido,
        municoes,
        acoes: acoesRodada,
      },
      capacidadesEspeciais: {
        imunidadesConhecidas,
        fraquezasConhecidas,
        naturezaOculta: null,
        emTorpor,
        caixaoDestruido: !!estadoVampiro?.caixaoDestruidoEm,
        poderesAtivos: poderes,
        defeitos,
      },
    });
  }

  return criarSnapshotAvaliacaoXpRodada({
    rodada,
    capturadaEm,
    origem,
    participantes: perfis,
    motivosIncompletude: motivos,
  });
}

function municaoTipoDaArma(armaData: unknown): string | null {
  const d = (typeof armaData === "object" && armaData !== null ? armaData : {}) as Record<string, unknown>;
  const c = (typeof d.combate === "object" && d.combate !== null ? d.combate : d) as Record<string, unknown>;
  return typeof c.municaoTipo === "string" && c.municaoTipo.trim() ? c.municaoTipo.trim() : null;
}

function acharMuniçãoNaTx(
  tx: Tx, characterId: string, tipo: string, inventarioId?: string,
): { id: string; quantity: number; data: unknown } | null {
  const rows = tx.select({ id: inventoryEntries.id, quantity: inventoryEntries.quantity, data: inventoryEntries.data })
    .from(inventoryEntries).where(eq(inventoryEntries.characterId, characterId)).all();
  const [personagem] = tx.select({ data: characters.data }).from(characters)
    .where(eq(characters.id, characterId)).limit(1).all();
  const compativeis = rows
    .filter((r) => r.quantity > 0)
    // Caixão pessoal é entidade protegida do ciclo vampírico, nunca
    // uma pilha consumível mesmo que o item tenha metadata de munição.
    .filter((r) => !ehItemCaixaoPessoal(personagem?.data, r))
    .filter((r) => {
      const d = (typeof r.data === "object" && r.data !== null ? r.data : {}) as Record<string, unknown>;
      const c = (typeof d.combate === "object" && d.combate !== null ? d.combate : d) as Record<string, unknown>;
      return c.municaoTipo === tipo;
    });
  // Quando o cliente escolhe uma pilha, validar titularidade e calibre
  // sobre a mesma linha que será debitada. Sem escolha, preservar o
  // fallback C2 (menor pilha compatível) para clientes existentes.
  const escolhida = inventarioId
    ? compativeis.find((r) => r.id === inventarioId)
    : compativeis.sort((a, b) => a.quantity - b.quantity)[0];
  return escolhida
    ? { id: escolhida.id, quantity: escolhida.quantity, data: escolhida.data }
    : null;
}

function consumirMuniçãoNaTx(tx: Tx, itemId: string, quantity: number) {
  if (quantity <= 1) {
    tx.delete(inventoryEntries).where(eq(inventoryEntries.id, itemId)).run();
  } else {
    tx.update(inventoryEntries)
      .set({ quantity: quantity - 1, updatedAt: new Date() })
      .where(eq(inventoryEntries.id, itemId)).run();
  }
}

interface ResolucaoGravada {
  requestId?: string | null;
  hash?: string | null;
  em: string;
  rodada: number;
  atacante: { atorId: string; nome: string; characterId: string };
  alvo: { atorId: string; nome: string; characterId: string };
  arma: { tipo: string; rotulo: string | null; entryId: string | null };
  municaoConsumida?: { itemId: string; tipo: string; quantidade: number } | null;
  resultado: unknown;
  cena?: DeclaracaoCenaCombate & {
    atorId: string;
    origem: "mestre";
    atacanteAtorId: string;
    alvoAtorId: string;
  };
  danoHp: { antes: number | null; depois: number | null; morte: boolean; morteEm?: string | null } | null;
}

function resolucoesPersistidasNaTx(tx: Tx, encontroId: string, data: Record<string, unknown>): unknown {
  const legado = data.resolucoes;
  if (legado !== undefined && legado !== null && !Array.isArray(legado)) return legado;
  const novas = tx.select({ payload: combatEncounterResolutions.payload })
    .from(combatEncounterResolutions)
    .where(eq(combatEncounterResolutions.encounterId, encontroId))
    .orderBy(combatEncounterResolutions.sequence)
    .all()
    .map((linha) => linha.payload);
  return [...(Array.isArray(legado) ? legado : []), ...novas];
}

function resolucoesPersistidasNoDb(e: CombatEncounterRow): unknown {
  const data = (e.data ?? {}) as Record<string, unknown>;
  const legado = data.resolucoes;
  if (legado !== undefined && legado !== null && !Array.isArray(legado)) return legado;
  const novas = db.select({ payload: combatEncounterResolutions.payload })
    .from(combatEncounterResolutions)
    .where(eq(combatEncounterResolutions.encounterId, e.id))
    .orderBy(combatEncounterResolutions.sequence)
    .all()
    .map((linha) => linha.payload);
  return [...(Array.isArray(legado) ? legado : []), ...novas];
}

/** Hidrata vários encontros com consultas em lotes (evita N+1 e respeita
 * o limite de parâmetros do SQLite em campanhas com muitos combates). */
function resolucoesDosEncontrosNoDb(encontros: readonly CombatEncounterRow[]): Map<string, unknown> {
  const ids = encontros.map((encontro) => encontro.id);
  const porEncontro = new Map<string, unknown[]>();
  for (let inicio = 0; inicio < ids.length; inicio += 900) {
    const lote = ids.slice(inicio, inicio + 900);
    const linhas = db.select({
      encounterId: combatEncounterResolutions.encounterId,
      sequence: combatEncounterResolutions.sequence,
      payload: combatEncounterResolutions.payload,
    }).from(combatEncounterResolutions)
      .where(inArray(combatEncounterResolutions.encounterId, lote))
      .orderBy(asc(combatEncounterResolutions.encounterId), asc(combatEncounterResolutions.sequence))
      .all();
    for (const linha of linhas) {
      const lista = porEncontro.get(linha.encounterId) ?? [];
      lista.push(linha.payload);
      porEncontro.set(linha.encounterId, lista);
    }
  }
  return new Map(encontros.map((encontro) => {
    const data = (encontro.data ?? {}) as Record<string, unknown>;
    const legado = data.resolucoes;
    if (legado !== undefined && legado !== null && !Array.isArray(legado)) {
      return [encontro.id, legado];
    }
    return [encontro.id, [
      ...(Array.isArray(legado) ? legado : []),
      ...(porEncontro.get(encontro.id) ?? []),
    ]];
  }));
}

type AcoesEncontroHidratadas = { acoes: unknown; invalidas: boolean };

function acoesPersistidasNoDb(encontro: CombatEncounterRow): AcoesEncontroHidratadas {
  const dados = (encontro.data ?? {}) as Record<string, unknown>;
  const linhas = db.select({
    requestId: combatEncounterActions.requestId,
    payloadHash: combatEncounterActions.payloadHash,
    payload: combatEncounterActions.payload,
  }).from(combatEncounterActions)
    .where(eq(combatEncounterActions.encounterId, encontro.id))
    .orderBy(asc(combatEncounterActions.sequence))
    .all();
  return combinarAcoesXpNormalizadas(dados.acoes, linhas);
}

/** Hidratação em lotes para não criar N+1 ao listar encontros do Mestre. */
function acoesDosEncontrosNoDb(encontros: readonly CombatEncounterRow[]): Map<string, AcoesEncontroHidratadas> {
  const ids = encontros.map((encontro) => encontro.id);
  const porEncontro = new Map<string, Array<{
    requestId: string | null;
    payloadHash: string | null;
    payload: unknown;
  }>>();
  for (let inicio = 0; inicio < ids.length; inicio += 900) {
    const lote = ids.slice(inicio, inicio + 900);
    const linhas = db.select({
      encounterId: combatEncounterActions.encounterId,
      sequence: combatEncounterActions.sequence,
      requestId: combatEncounterActions.requestId,
      payloadHash: combatEncounterActions.payloadHash,
      payload: combatEncounterActions.payload,
    }).from(combatEncounterActions)
      .where(inArray(combatEncounterActions.encounterId, lote))
      .orderBy(asc(combatEncounterActions.encounterId), asc(combatEncounterActions.sequence))
      .all();
    for (const linha of linhas) {
      const lista = porEncontro.get(linha.encounterId) ?? [];
      lista.push({
        requestId: linha.requestId,
        payloadHash: linha.payloadHash,
        payload: linha.payload,
      });
      porEncontro.set(linha.encounterId, lista);
    }
  }
  return new Map(encontros.map((encontro) => {
    const dados = (encontro.data ?? {}) as Record<string, unknown>;
    return [encontro.id, combinarAcoesXpNormalizadas(
      dados.acoes,
      porEncontro.get(encontro.id) ?? [],
    )];
  }));
}

/**
 * Replay procura só o requestId pedido. A tabela filha possui índice UNIQUE
 * (encontro, requestId), evitando carregar/materializar o combate inteiro a
 * cada ataque. O JSON legado continua consultado (máximo histórico antigo)
 * e conflito entre legado/normalizado é tratado como corrupção.
 */
function resolucaoPorRequestIdNaTx(
  tx: Tx,
  e: CombatEncounterRow,
  requestId: string,
): ResolucaoGravada | null {
  const data = (e.data ?? {}) as Record<string, unknown>;
  const bruto = data.resolucoes;
  if (bruto !== undefined && bruto !== null && !Array.isArray(bruto)) {
    fail(409, "resolucoes_invalidas");
  }
  const legadas = Array.isArray(bruto)
    ? bruto.filter((valor): valor is ResolucaoGravada =>
      !!valor && typeof valor === "object" && !Array.isArray(valor)
      && (valor as Record<string, unknown>).requestId === requestId)
    : [];
  const normalizada = tx.select({
    requestId: combatEncounterResolutions.requestId,
    payloadHash: combatEncounterResolutions.payloadHash,
    payload: combatEncounterResolutions.payload,
  }).from(combatEncounterResolutions)
    .where(and(
      eq(combatEncounterResolutions.encounterId, e.id),
      eq(combatEncounterResolutions.requestId, requestId),
    ))
    .get();
  if (legadas.length + (normalizada ? 1 : 0) > 1) {
    fail(409, "requestId de resolução duplicado");
  }
  if (normalizada) {
    const payload = normalizada.payload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)
      || (payload as Record<string, unknown>).requestId !== normalizada.requestId
      || (payload as Record<string, unknown>).hash !== normalizada.payloadHash) {
      fail(409, "resolucoes_invalidas");
    }
    return payload as ResolucaoGravada;
  }
  return legadas[0] ?? null;
}

function detalheAuditoriaComoObjeto(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed as Record<string, unknown> : null;
    } catch { return null; }
  }
  return null;
}

/** A autorização vem da trilha gravada atomicamente pelo endpoint do Mestre,
 * nunca de cenasC4, que é JSON legado e pode ter sido enviado pelo criador. */
function cenaAuditadaNaTx(
  tx: Tx, campaignId: string, encounterId: string,
  atacanteAtorId: string, alvoAtorId: string, rodada: number,
): { cena: z.infer<typeof cenaAtaqueSchema>; atorId: string } | null {
  const logs = tx.select({ actorId: auditLogs.actorId, detail: auditLogs.detail })
    .from(auditLogs).where(and(
      eq(auditLogs.campaignId, campaignId),
      eq(auditLogs.action, "combate.cena_declarada"),
    )).orderBy(desc(auditLogs.createdAt)).all();
  for (const log of logs) {
    if (!log.actorId) continue;
    const detail = detalheAuditoriaComoObjeto(log.detail);
    if (!detail
      || detail.encontroId !== encounterId
      || detail.rodada !== rodada
      || detail.atacanteAtorId !== atacanteAtorId
      || detail.alvoAtorId !== alvoAtorId) continue;
    const cena = cenaAtaqueSchema.safeParse(detail.cena);
    if (cena.success) return { cena: cena.data, atorId: log.actorId };
  }
  return null;
}

function auditoriaRequestCenaNaTx(
  tx: Tx, campaignId: string, encounterId: string, actorId: string,
  requestId: string,
): { hash: string | null } | null {
  const logs = tx.select({ detail: auditLogs.detail }).from(auditLogs).where(and(
    eq(auditLogs.campaignId, campaignId),
    eq(auditLogs.actorId, actorId),
    eq(auditLogs.action, "combate.cena_declarada"),
  )).orderBy(desc(auditLogs.createdAt)).all();
  for (const log of logs) {
    const detail = detalheAuditoriaComoObjeto(log.detail);
    if (detail?.encontroId === encounterId && detail.requestId === requestId) {
      return { hash: typeof detail.hash === "string" ? detail.hash : null };
    }
  }
  return null;
}

type ResultadoCenaAtiva =
  | { status: "ausente" }
  | { status: "nao_confiavel" }
  | { status: "confiavel"; cena: z.infer<typeof cenaAtaqueSchema>; atorId: string };

export function cenaAtivaAuditadaNaTx(
  tx: Tx, campaignId: string, encounterId: string,
  atacanteAtorId: string, alvoAtorId: string, rodada: number, chaveProveniencia: Buffer,
): ResultadoCenaAtiva {
  const encontro = tx.select({ data: combatEncounters.data }).from(combatEncounters)
    .where(and(eq(combatEncounters.id, encounterId), eq(combatEncounters.campaignId, campaignId)))
    .limit(1).get();
  const data = (encontro?.data ?? {}) as Record<string, unknown>;
  const ativas = Array.isArray(data.cenasC4Ativas)
    ? data.cenasC4Ativas.filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x))
    : [];
  const ativa = [...ativas].reverse().find((x) =>
    x.atacanteAtorId === atacanteAtorId
    && x.alvoAtorId === alvoAtorId
    && x.rodada === rodada
    && typeof x.declaracaoId === "string");
  if (!ativa) return { status: "ausente" };

  // A declaração assinada acompanha o encontro no export/import, mas a trilha
  // de auditoria não viaja no pacote (auditLogs não é exportado/restaurado).
  // Por isso, na instalação de destino, a assinatura sozinha nunca eleva a
  // decisão a confiável: a autoridade continua sendo o log de auditoria.
  const campanhaIdOrigem = typeof ativa.campanhaIdOrigem === "string"
    ? ativa.campanhaIdOrigem
    : null;
  if (campanhaIdOrigem) {
    const cena = cenaAtaqueSchema.safeParse({
      linhaDeVisao: ativa.linhaDeVisao,
      cobertura: ativa.cobertura,
      ajusteDados: ativa.ajusteDados,
      motivo: ativa.motivo,
    });
    const atorId = typeof ativa.atorId === "string" ? ativa.atorId : null;
    if (!cena.success || !atorId) return { status: "nao_confiavel" };

    // A assinatura HMAC autentica a declaração integral e seu autor. A trilha
    // audit_logs pode não acompanhar export/import; exigir esse log aqui
    // invalidaria uma prova válida mesmo quando a instalação compartilha a
    // chave de origem. Sem chave/prova válida, continua fail-closed.
    if (!verificarDeclaracaoCenaCombate(
      chaveProveniencia, campanhaIdOrigem, encounterId, ativa, ativa.assinaturaProveniencia,
    )) return { status: "nao_confiavel" };
    return { status: "confiavel", cena: cena.data, atorId };
  }

  // Compatibilidade com declarações anteriores à assinatura: na instalação
  // de origem a trilha continua sendo autoridade. Logs ausentes ou não
  // correspondentes nunca elevam JSON importado a uma decisão confiável.
  const logs = tx.select({ actorId: auditLogs.actorId, detail: auditLogs.detail })
    .from(auditLogs).where(and(
      eq(auditLogs.campaignId, campaignId),
      eq(auditLogs.action, "combate.cena_declarada"),
    )).orderBy(desc(auditLogs.createdAt)).all();
  for (const log of logs) {
    const detail = detalheAuditoriaComoObjeto(log.detail);
    if (!log.actorId || !detail
      || detail.declaracaoId !== ativa.declaracaoId
      || detail.encontroId !== encounterId
      || detail.rodada !== rodada
      || detail.atacanteAtorId !== atacanteAtorId
      || detail.alvoAtorId !== alvoAtorId) continue;
    const cena = cenaAtaqueSchema.safeParse(detail.cena);
    if (cena.success) return { status: "confiavel", cena: cena.data, atorId: log.actorId };
  }
  return { status: "nao_confiavel" };
}

/** Resposta de mutação não pode expor declaração espacial privada do Mestre. */
function resolucaoPublica(resolucao: unknown, ehMestre: boolean): unknown {
  if (ehMestre || !resolucao || typeof resolucao !== "object" || Array.isArray(resolucao)) {
    return resolucao;
  }
  const copia = { ...(resolucao as Record<string, unknown>) };
  delete copia.cena;
  const resultado = copia.resultado;
  if (resultado && typeof resultado === "object" && !Array.isArray(resultado)) {
    const resultadoCopia = { ...(resultado as Record<string, unknown>) };
    if (resultadoCopia.abortouEm === "cena") {
      delete resultadoCopia.abortouEm;
      resultadoCopia.motivo = "ataque_bloqueado";
    }
    copia.resultado = resultadoCopia;
  } else if (copia.abortouEm === "cena") {
    delete copia.abortouEm;
    copia.motivo = "ataque_bloqueado";
  }
  return copia;
}

/** Ator da vez = ordem[atual]. Jogador só age quando a vez é dele. */
function atorDaVez(e: CombatEncounterRow): string | null {
  if (e.estado !== "ativo" || e.atual === null) return null;
  const ordem = e.ordem as string[];
  return ordem[e.atual] ?? null;
}

function fail(status: number, msg: string): never {
  throw Object.assign(new Error(msg), { status });
}

function encontroNaTx(tx: Tx, campaignId: string, id: string): CombatEncounterRow {
  const row = tx.select().from(combatEncounters)
    .where(and(eq(combatEncounters.id, id), eq(combatEncounters.campaignId, campaignId))).get();
  if (!row) fail(404, "encontro_inexistente");
  return row;
}

function eventosEfeitoNaTx(tx: LeitorEfeito, encounterId: string): EventoEfeitoXp[] {
  const linhas = tx.select({
    requestId: combatEncounterActions.requestId,
    payloadHash: combatEncounterActions.payloadHash,
    payload: combatEncounterActions.payload,
  }).from(combatEncounterActions)
    .where(eq(combatEncounterActions.encounterId, encounterId))
    .orderBy(asc(combatEncounterActions.sequence))
    .all();
  const eventos: EventoEfeitoXp[] = [];
  for (const linha of linhas) {
    const payload = objetoXp(linha.payload);
    if (payload?.tipo !== "efeito_evento") continue;
    const parsed = eventoEfeitoXpSchema.safeParse(payload);
    if (!parsed.success || linha.requestId !== parsed.data.requestId
      || linha.payloadHash !== hashEventoEfeitoXp(payload)) {
      fail(409, "historico_efeitos_invalido");
    }
    eventos.push(parsed.data);
  }
  return eventos;
}

function linhasEfeitoSequenciadasNaTx(tx: LeitorEfeito, encounterId: string): LinhaEventoEfeitoXp[] {
  return tx.select({
    sequence: combatEncounterActions.sequence,
    payload: combatEncounterActions.payload,
  }).from(combatEncounterActions)
    .where(eq(combatEncounterActions.encounterId, encounterId))
    .orderBy(asc(combatEncounterActions.sequence))
    .all()
    .flatMap((linha) => objetoXp(linha.payload)?.tipo === "efeito_evento"
      ? [{ sequence: linha.sequence, payload: linha.payload }]
      : []);
}

function anexarEventoEfeitoNaTx(
  tx: Tx,
  encounterId: string,
  evento: EventoEfeitoXp,
  createdAt: Date,
): void {
  const payloadHash = hashEventoEfeitoXp(evento);
  const existente = tx.select({
    payloadHash: combatEncounterActions.payloadHash,
  }).from(combatEncounterActions).where(and(
    eq(combatEncounterActions.encounterId, encounterId),
    eq(combatEncounterActions.requestId, evento.requestId),
  )).limit(1).get();
  if (existente) {
    if (existente.payloadHash === payloadHash) return;
    fail(409, "request_id_efeito_divergente");
  }
  const ultima = tx.select({ sequence: combatEncounterActions.sequence })
    .from(combatEncounterActions)
    .where(eq(combatEncounterActions.encounterId, encounterId))
    .orderBy(desc(combatEncounterActions.sequence)).limit(1).get();
  tx.insert(combatEncounterActions).values({
    encounterId,
    sequence: (ultima?.sequence ?? -1) + 1,
    requestId: evento.requestId,
    payloadHash,
    payload: evento,
    createdAt,
  }).run();
}

function participanteEfeitoPorFicha(
  participantes: Record<string, unknown>[],
  identidades: Record<string, unknown>,
  characterId: string,
): { atorId: string; tipo: "jogador" | "npc"; refId: string } | null {
  for (const bruto of participantes) {
    const atorId = typeof bruto.atorId === "string" ? bruto.atorId : "";
    const tipo = bruto.tipo;
    const refId = typeof bruto.refId === "string" ? bruto.refId : "";
    const fichaCongelada = typeof identidades[atorId] === "string" ? identidades[atorId] : null;
    const ficha = fichaCongelada ?? (tipo === "npc" ? refId : bruto.characterId);
    if (ficha !== characterId || !atorId || !refId) continue;
    if (tipo !== "jogador" && tipo !== "npc") continue;
    return { atorId, tipo, refId };
  }
  return null;
}

function validarIdentidadeEfeitoNaTx(
  tx: Tx,
  campaignId: string,
  participante: { atorId: string; tipo: "jogador" | "npc"; refId: string },
  characterId: string,
): void {
  const personagem = tx.select({
    id: characters.id,
    membershipId: characters.membershipId,
    isNpc: characters.isNpc,
  }).from(characters).where(and(
    eq(characters.id, characterId),
    eq(characters.campaignId, campaignId),
  )).limit(1).get();
  if (!personagem || (participante.tipo === "npc"
    ? !personagem.isNpc || personagem.id !== participante.refId || participante.atorId !== "npc:" + characterId
    : personagem.isNpc || personagem.membershipId !== participante.refId)) {
    fail(422, "identidade_efeito_divergente");
  }
}

function depoisEncontro(e: CombatEncounterRow) {
  const participantes = Array.isArray(e.participantes) ? e.participantes : [];
  return {
    nome: e.nome ?? null, estado: e.estado, rodada: e.rodada,
    participantes: participantes.map((p) => (p as { nome?: string }).nome ?? null),
  };
}

function cicloIniciativaId(encontro: CombatEncounterRow): string {
  const ciclo = (encontro.data as Record<string, unknown>)?.cicloIniciativaId;
  return typeof ciclo === "string" ? ciclo : encontro.id;
}

/** Projeção de leitura: `data` é espaço do mestre (declarações de
 *  cobertura/LoS e notas internas) — jogador nunca recebe. */
function encontroPublico(
  e: CombatEncounterRow,
  ehMestre: boolean,
  resolucoesOverride?: unknown,
  acoesOverride?: AcoesEncontroHidratadas,
) {
  if (ehMestre) {
    const data: Record<string, unknown> = {
      ...(e.data as Record<string, unknown>),
      cicloIniciativaId: cicloIniciativaId(e),
    };
    const resolucoes = resolucoesOverride === undefined
      ? resolucoesPersistidasNoDb(e)
      : resolucoesOverride;
    if (Array.isArray(resolucoes)) data.resolucoes = resolucoes;
    const acoesPersistidas = acoesOverride === undefined
      ? acoesPersistidasNoDb(e)
      : acoesOverride;
    if (Array.isArray(acoesPersistidas.acoes)) data.acoes = acoesPersistidas.acoes;
    if (acoesPersistidas.invalidas) data.__xpAcoesNormalizadasInvalidas = true;
    else delete data.__xpAcoesNormalizadasInvalidas;
    return { ...e, data };
  }
  const { data: _omit, ...resto } = e;
  const participantes = (e.participantes as ParticipanteResolvido[]).map((p) => {
    if (p.tipo !== "jogador" || !p.characterId) return p;
    const { characterId: _idPrivado, ...publico } = p;
    return publico;
  });
  return { ...resto, participantes };
}

function eventoCombate(tx: Tx, campaignId: string, atorId: string | undefined, acao: "combate.encontro" | "combate.encerrado" | "combate.iniciativa" | "combate.ataque" | "combate.movimento" | "combate.cena", e: CombatEncounterRow) {
  registrarEventoCivil(tx, {
    campaignId,
    acao,
    entidade: "combat_encounter",
    entidadeId: e.id,
    antes: null,
    depois: depoisEncontro(e),
    atorId: atorId ?? null,
  });
}

// ------------------------------------------------------------ ENCONTROS
// Leitura: fatos do mundo — mestre e jogador leem; mutações abaixo.
combateRouter.get("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const ehMestre = req.membership?.role === "mestre";
  const rows = db.select().from(combatEncounters)
    .where(eq(combatEncounters.campaignId, cid(req))).all()
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const resolucoes = ehMestre ? resolucoesDosEncontrosNoDb(rows) : null;
  const acoes = ehMestre ? acoesDosEncontrosNoDb(rows) : null;
  res.json({
    encontros: rows.map((e) => encontroPublico(
      e, ehMestre, resolucoes?.get(e.id), acoes?.get(e.id),
    )),
  });
});

combateRouter.get("/:encontroId", requirePapel("mestre", "jogador"), async (req, res) => {
  const row = db.select().from(combatEncounters)
    .where(and(eq(combatEncounters.id, req.params.encontroId), eq(combatEncounters.campaignId, cid(req)))).get();
  if (!row) return erro(res, 404, "encontro_inexistente");
  res.json({ encontro: encontroPublico(row, req.membership?.role === "mestre") });
});

// Criação: mestre cria qualquer encontro; jogador só cria encontro do
// qual participa — e não pode incluir outros jogadores (só a si mesmo
// + NPCs). Espectador não cria.
combateRouter.post("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = criarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const hash = d.requestId ? hashRequest(req.membership!.id, { ...d }) : null;
  const {
    economia: _economia, resolucoes: _resolucoes, acoes: _acoes,
    cenasC4: _cenasC4, cenasC4Ativas: _cenasC4Ativas,
    cenasC4Requests: _cenasC4Requests,
    __xpPersonagens: _xpPersonagens, __xpRodadas: _xpRodadas,
    __xpMotivosIdentidade: _xpMotivosIdentidade,
    __xpEvidenciaImportadaNaoVerificada: _xpEvidenciaImportadaNaoVerificada,
    xpRecompensa: _xpRecompensa,
    ...data
  } = d.data ?? {};
  try {
    const out = db.transaction((tx) => {
      if (d.requestId) {
        const ex = encontroPorRequestIdNaTx(tx, campaignId, d.requestId);
        if (ex) {
          if (hash && ex.payloadHash !== hash) fail(409, "requestId já utilizado com payload diferente");
          return { encontro: ex, replay: true };
        }
      }
      const participantes = resolverParticipantesNaTx(tx, campaignId, d.participantes);
      if (req.membership!.role === "jogador") {
        const meuAtor = req.membership!.id;
        const outrosJogadores = participantes.filter((p) => p.tipo === "jogador" && p.refId !== meuAtor);
        const euParticipo = participantes.some((p) => p.tipo === "jogador" && p.refId === meuAtor);
        if (!euParticipo || outrosJogadores.length) fail(403, "jogador só cria encontro do qual participa, sem outros jogadores");
      }
      const iniciativa = rolarOrdemIniciativa(participantes, d.dados ?? 1);
      const ordem = iniciativa.map((r) => r.atorId);
      const encontroId = crypto.randomUUID();
      const identidadesXp = congelarPersonagensXpNaTx(tx, campaignId, participantes);
      const dataComIdentidades = {
        ...data,
        __xpPersonagens: identidadesXp.porAtor,
        __xpMotivosIdentidade: identidadesXp.motivos,
      };
      const snapshotInicialXp = capturarAvaliacaoXpRodadaNaTx(
        tx, campaignId, encontroId, participantes, dataComIdentidades, 1, "inicio_encontro",
      );
      const capturaInicialEfeitos = new Date().toISOString();
      const snapshotInicialEfeitos = capturarSnapshotsEfeitosXp(
        [], 1, [], capturaInicialEfeitos,
      )[0]!;
      const [row] = tx.insert(combatEncounters).values({
        id: encontroId, campaignId,
        nome: d.nome ?? null, estado: "ativo", rodada: 1,
        iniciativa, ordem, atual: ordem.length ? 0 : null,
        participantes, local: d.local ?? null,
        requestId: d.requestId ?? null, payloadHash: hash,
        createdBy: req.usuario!.id,
        data: {
          ...dataComIdentidades,
          __xpRodadas: [snapshotInicialXp],
          __xpEfeitosRodadas: [snapshotInicialEfeitos],
          cicloIniciativaId: crypto.randomUUID(),
        },
        createdAt: new Date(), updatedAt: new Date(),
      }).returning().all();
      auditNaTx(tx, req.usuario!.id, campaignId, "combate.encontro_criado", {
        encontroId: row.id, participantes: participantes.map((p) => p.atorId), dados: d.dados ?? 1,
      });
      eventoCombate(tx, campaignId, req.usuario!.id, "combate.encontro", row);
      return { encontro: row, replay: false };
    });
    res.status(out.replay ? 200 : 201).json({
      ...out, encontro: encontroPublico(out.encontro, req.membership!.role === "mestre"),
    });
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 403 || s === 404 || s === 409) return erro(res, s, (e as Error).message);
    const msg = (e as Error).message;
    if (msg === "jogador_invalido") return erro(res, 422, "jogador_invalido");
    if (msg === "personagem_jogador_invalido") return erro(res, 422, "personagem_jogador_invalido");
    if (msg === "npc_invalido") return erro(res, 422, "npc_invalido");
    if (msg === "participante_duplicado") return erro(res, 422, "participante_duplicado");
    if (msg === "participantes_vazio") return erro(res, 422, "participantes_vazio");
    throw e;
  }
});

// Re-rolagem de iniciativa — mestre-only (C-INI: ordem é do encontro,
// não da mesa; re-rolar zera o cursor).
combateRouter.post("/:encontroId/iniciativa", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = iniciativaSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const hash = d.requestId ? hashRequest(req.membership!.id, { encontro: req.params.encontroId, ...d }) : null;
  try {
    const out = db.transaction((tx) => {
      const e = encontroNaTx(tx, campaignId, req.params.encontroId);
      if (e.estado === "encerrado") fail(409, "encontro_encerrado");
      if (eventosEfeitoNaTx(tx, e.id).length > 0) {
        fail(409, "nao_pode_rerrolar_iniciativa_com_efeitos_registrados");
      }
      const dataAtual = (e.data ?? {}) as Record<string, unknown>;
      const pedidosIniciativaAnteriores = Array.isArray(dataAtual.__iniciativaRequests)
        ? dataAtual.__iniciativaRequests.filter((x): x is Record<string, unknown> =>
            !!x && typeof x === "object" && !Array.isArray(x))
        : [];
      if (d.requestId) {
        // O histórico é por encontro, não apenas a última requisição: retry
        // atrasado de uma rerrolagem antiga nunca pode criar outro ciclo.
        const pedidoAnterior = pedidosIniciativaAnteriores.find((x) => x.requestId === d.requestId);
        if (pedidoAnterior) {
          if (pedidoAnterior.hash !== hash) fail(409, "requestId já utilizado com payload diferente");
          return { encontro: e, replay: true };
        }
        // Compatibilidade com encontros criados antes do histórico completo.
        if (dataAtual.__iniciativaRequestId === d.requestId) {
          if (dataAtual.__iniciativaHash !== hash) fail(409, "requestId já utilizado com payload diferente");
          return { encontro: e, replay: true };
        }
      }
      const participantes = (e.participantes as { atorId: string; nome: string }[]);
      const iniciativa = rolarOrdemIniciativa(participantes, d.dados ?? 1);
      const ordem = iniciativa.map((r) => r.atorId);
      const requestsIniciativa = d.requestId
        ? atualizarLogRequestsCena(pedidosIniciativaAnteriores, { requestId: d.requestId, hash })
        : pedidosIniciativaAnteriores;
      const dataNovo = limparCenasAtivasNaRerolagem({
        ...(e.data as Record<string, unknown>),
        __iniciativaRequestId: d.requestId ?? null,
        __iniciativaHash: hash,
        __iniciativaRequests: requestsIniciativa,
        cicloIniciativaId: crypto.randomUUID(),
      });
      const snapshotsXpAntigos = Array.isArray(dataNovo.__xpRodadas) ? dataNovo.__xpRodadas : [];
      const snapshotsXpRodada1 = snapshotsXpAntigos.filter((valor) => {
        const snapshotRodada = objetoXp(valor)?.rodada;
        if (!Number.isSafeInteger(snapshotRodada) || (snapshotRodada as number) < 1) {
          fail(409, "snapshot_xp_invalido");
        }
        return snapshotRodada === 1;
      });
      const snapshotsEfeitosAntigos = Array.isArray(dataNovo.__xpEfeitosRodadas)
        ? dataNovo.__xpEfeitosRodadas : [];
      const snapshotsEfeitosRodada1 = snapshotsEfeitosAntigos.filter((valor) => {
        const snapshotRodada = objetoXp(valor)?.rodada;
        if (!Number.isSafeInteger(snapshotRodada) || (snapshotRodada as number) < 1) {
          fail(409, "snapshot_efeito_invalido");
        }
        return snapshotRodada === 1;
      });
      const agora = new Date();
      const snapshotsEfeitosNovos = capturarSnapshotsEfeitosXp(
        linhasEfeitoSequenciadasNaTx(tx, e.id),
        1,
        snapshotsEfeitosRodada1,
        agora.toISOString(),
      );
      const dataComSnapshotsReiniciados = {
        ...dataNovo,
        __xpRodadas: snapshotsXpRodada1,
        __xpEfeitosRodadas: snapshotsEfeitosNovos,
      };
      const [row] = tx.update(combatEncounters).set({
        iniciativa, ordem, atual: ordem.length ? 0 : null, rodada: 1,
        data: dataComSnapshotsReiniciados, updatedAt: agora,
      }).where(eq(combatEncounters.id, e.id)).returning().all();
      auditNaTx(tx, req.usuario!.id, campaignId, "combate.iniciativa_rerolada", {
        encontroId: e.id, dados: d.dados ?? 1,
      });
      eventoCombate(tx, campaignId, req.usuario!.id, "combate.iniciativa", row);
      return { encontro: row, replay: false };
    });
    res.json(out);
  } catch (e2) {
    const s = (e2 as { status?: number }).status;
    if (s === 403 || s === 404 || s === 409) return erro(res, s, (e2 as Error).message);
    throw e2;
  }
});

// Cursor de turno — mestre-only. Avançar no wrap fecha a rodada
// (rodada+1, volta ao primeiro); voltar no wrap retrocede (piso 1).
combateRouter.post("/:encontroId/turno", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = turnoSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const e = encontroNaTx(tx, campaignId, req.params.encontroId);
      if (e.estado !== "ativo") fail(409, "encontro_nao_ativo");
      const ordem = e.ordem as string[];
      const { atual, deltaRodada } = avancarCursorEncontro(ordem, e.atual, d.acao, d.indice);
      const rodada = Math.max(1, e.rodada + deltaRodada);
      const dataAtual = (e.data ?? {}) as Record<string, unknown>;
      let dataAtualizada = dataAtual;
      const agora = new Date();
      if (deltaRodada < 0) {
        const eventosExistentes = eventosEfeitoNaTx(tx, e.id);
        if (eventosExistentes.some((evento) => evento.rodada > rodada)) {
          fail(409, "nao_pode_recuar_rodada_com_efeitos_registrados");
        }
        // O ledger é append-only: ao voltar sem eventos posteriores, trunca
        // apenas snapshots futuros e reconstrói a rodada que voltou a ficar ativa.
        const snapshotsBrutos = Array.isArray(dataAtual.__xpEfeitosRodadas)
          ? dataAtual.__xpEfeitosRodadas : [];
        const snapshotsAnteriores = snapshotsBrutos.filter((valor) => {
          const rodadaSnapshot = objetoXp(valor)?.rodada;
          if (!Number.isSafeInteger(rodadaSnapshot) || (rodadaSnapshot as number) < 1) {
            fail(409, "snapshot_efeito_invalido");
          }
          return (rodadaSnapshot as number) <= rodada;
        });
        const snapshotsXpBrutos = Array.isArray(dataAtual.__xpRodadas)
          ? dataAtual.__xpRodadas : [];
        const snapshotsXpAnteriores = snapshotsXpBrutos.filter((valor) => {
          const rodadaSnapshot = objetoXp(valor)?.rodada;
          if (!Number.isSafeInteger(rodadaSnapshot) || (rodadaSnapshot as number) < 1) {
            fail(409, "snapshot_xp_invalido");
          }
          return (rodadaSnapshot as number) <= rodada;
        });
        dataAtualizada = {
          ...dataAtual,
          __xpRodadas: snapshotsXpAnteriores,
          __xpEfeitosRodadas: capturarSnapshotsEfeitosXp(
            linhasEfeitoSequenciadasNaTx(tx, e.id),
            rodada,
            snapshotsAnteriores,
            agora.toISOString(),
          ),
        };
      }
      if (deltaRodada > 0) {
        const eventosAntes = eventosEfeitoNaTx(tx, e.id);
        const estadoAntes = projetarEfeitosXp(eventosAntes, e.rodada);
        if (estadoAntes.invalidos.length) fail(409, "historico_efeitos_invalido");
        const expiracoes = eventosExpiracaoEfeitosXp(estadoAntes.ativos, rodada, agora.toISOString());
        for (const evento of expiracoes) anexarEventoEfeitoNaTx(tx, e.id, evento, agora);
        const linhasEfeito = linhasEfeitoSequenciadasNaTx(tx, e.id);
        // Recalcula a nova rodada e preenche retratos históricos ausentes de
        // encontros legados, sem presumir efeitos antes da primeira gravação.
        const snapshotsEfeitos = capturarSnapshotsEfeitosXp(
          linhasEfeito,
          rodada,
          Array.isArray(dataAtual.__xpEfeitosRodadas) ? dataAtual.__xpEfeitosRodadas : [],
          agora.toISOString(),
        );
        const snapshotsAtuais = Array.isArray(dataAtual.__xpRodadas) ? dataAtual.__xpRodadas : [];
        const snapshotDaRodada = snapshotsAtuais.some((valor) =>
          objetoXp(valor)?.rodada === rodada,
        );
        dataAtualizada = {
          ...dataAtual,
          ...(snapshotDaRodada ? {} : {
            __xpRodadas: [
              ...snapshotsAtuais,
              capturarAvaliacaoXpRodadaNaTx(
                tx, campaignId, e.id, e.participantes as ParticipanteResolvido[],
                dataAtual, rodada, "inicio_rodada",
              ),
            ],
          }),
          __xpEfeitosRodadas: snapshotsEfeitos,
        };
      }
      const [row] = tx.update(combatEncounters).set({
        atual, rodada, data: dataAtualizada, updatedAt: agora,
      }).where(eq(combatEncounters.id, e.id)).returning().all();
      auditNaTx(tx, req.usuario!.id, campaignId, "combate.turno", {
        encontroId: e.id, acao: d.acao, atual, rodada,
      });
      return { encontro: row };
    });
    res.json(out);
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404 || s === 409) return erro(res, s, (e as Error).message);
    const msg = (e as Error).message;
    if (msg === "ordem_vazia" || msg === "indice_invalido") return erro(res, 422, msg);
    if (msg.startsWith("efeitos_") || msg.startsWith("evento_efeito_")
      || msg.startsWith("snapshot_efeito_")) return erro(res, 409, msg);
    throw e;
  }
});

// Encerramento — mestre-only; encontro encerrado não recebe turno nem
// re-rolagem (histórico preservado).
combateRouter.post("/:encontroId/encerrar", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = encerrarSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const e = encontroNaTx(tx, campaignId, req.params.encontroId);
      if (e.estado === "encerrado") {
        const dataAtual = (e.data ?? {}) as Record<string, unknown>;
        if (d.requestId && dataAtual.__encerrarRequestId === d.requestId) {
          return { encontro: e, replay: true };
        }
        fail(409, "encontro_ja_encerrado");
      }
      const [row] = tx.update(combatEncounters).set({
        estado: "encerrado", updatedAt: new Date(),
        data: { ...(e.data as Record<string, unknown>), __encerrarRequestId: d.requestId ?? null },
      }).where(eq(combatEncounters.id, e.id)).returning().all();
      auditNaTx(tx, req.usuario!.id, campaignId, "combate.encerrado", { encontroId: e.id });
      eventoCombate(tx, campaignId, req.usuario!.id, "combate.encerrado", row);
      return { encontro: row, replay: false };
    });
    res.json(out);
  } catch (e) {
    const s = (e as { status?: number }).status;
    if (s === 404 || s === 409) return erro(res, s, (e as Error).message);
    throw e;
  }
});



 // Ação tática livre — confirmação exclusiva do Mestre, sem teste D10.
 // Registra quantidade/participação; não presume consequência mecânica.
combateRouter.post("/:encontroId/acoes-livres", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = acaoLivreSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const actionRequestId = "acao-livre:" + d.requestId;
  const requestHash = hashRequest(req.membership!.id, {
    encontroId: req.params.encontroId, characterId: d.characterId,
    categoria: d.categoria, descricao: d.descricao, requestId: d.requestId,
    impactoTaticoConfirmado: d.impactoTaticoConfirmado,
    momentoCriticoConfirmado: d.momentoCriticoConfirmado ?? false,
  });
  try {
    const out = db.transaction((tx) => {
      const encontro = encontroNaTx(tx, campaignId, req.params.encontroId);
      if (encontro.estado !== "ativo") fail(409, "encontro_nao_ativo");
      const data = objetoXp(encontro.data) ?? {};
      if (data.__xpEvidenciaImportadaNaoVerificada === true) fail(409, "evidencia_importada_nao_verificada");
      const participantes = Array.isArray(encontro.participantes)
        ? encontro.participantes.map(objetoXp).filter((p): p is Record<string, unknown> => !!p) : [];
      const identidades = objetoXp(data.__xpPersonagens) ?? {};
      const participante = participantes.find((p) =>
        typeof p.atorId === "string" && identidades[p.atorId] === d.characterId
        && (p.tipo === "npc"
          ? p.refId === d.characterId && p.atorId === "npc:" + d.characterId
          : p.tipo === "jogador" && typeof p.refId === "string"
            && (p.characterId === undefined || p.characterId === d.characterId)),
      );
      if (!participante || typeof participante.atorId !== "string") fail(422, "personagem_nao_participa_do_encontro");
      const [personagem] = tx.select({
        id: characters.id, membershipId: characters.membershipId, isNpc: characters.isNpc,
      }).from(characters).where(and(
        eq(characters.id, d.characterId), eq(characters.campaignId, campaignId),
      )).limit(1).all();
      if (!personagem
        || (participante.tipo === "npc"
          ? !personagem.isNpc || personagem.id !== participante.refId
          : personagem.isNpc || personagem.membershipId !== participante.refId)) {
        fail(422, "identidade_do_personagem_divergente");
      }
      const existente = tx.select().from(combatEncounterActions).where(and(
        eq(combatEncounterActions.encounterId, encontro.id),
        eq(combatEncounterActions.requestId, actionRequestId),
      )).limit(1).get();
      if (existente) {
        const payload = objetoXp(existente.payload);
        const hashPayload = payload ? createHash("sha256").update(JSON.stringify(payload)).digest("hex") : null;
        if (!payload || existente.payloadHash !== hashPayload || payload.hash !== requestHash
          || payload.characterId !== d.characterId || payload.categoria !== d.categoria || payload.descricao !== d.descricao) {
          fail(409, "request_id_acao_livre_divergente");
        }
        return { encontro, replay: true };
      }
      const agora = new Date();
      const acao = {
        requestId: actionRequestId, hash: requestHash, atorId: participante.atorId,
        characterId: d.characterId, tipo: "acao_livre", categoria: d.categoria,
        descricao: d.descricao, justificativaMestre: d.descricao, estado: "decidida",
        impactoTaticoConfirmado: d.impactoTaticoConfirmado,
        ...(d.momentoCriticoConfirmado ? { momentoCriticoConfirmado: true } : {}),
        rodada: encontro.rodada, em: agora.toISOString(),
      };
      const payloadHash = createHash("sha256").update(JSON.stringify(acao)).digest("hex");
      const ultima = tx.select({ sequence: combatEncounterActions.sequence })
        .from(combatEncounterActions).where(eq(combatEncounterActions.encounterId, encontro.id))
        .orderBy(desc(combatEncounterActions.sequence)).limit(1).get();
      tx.insert(combatEncounterActions).values({
        encounterId: encontro.id, sequence: (ultima?.sequence ?? -1) + 1,
        requestId: actionRequestId, payloadHash, payload: acao, createdAt: agora,
      }).run();
      const [atualizado] = tx.update(combatEncounters).set({ updatedAt: agora })
        .where(eq(combatEncounters.id, encontro.id)).returning().all();
      auditNaTx(tx, req.usuario!.id, campaignId, "combate.acao_livre_mestre", {
        encontroId: encontro.id, atorId: participante.atorId, characterId: d.characterId,
        categoria: d.categoria,
        impactoTaticoConfirmado: d.impactoTaticoConfirmado,
        momentoCriticoConfirmado: d.momentoCriticoConfirmado === true,
        rodada: encontro.rodada, requestId: actionRequestId,
      });
      return { encontro: atualizado, replay: false };
    });
    res.json({ encontro: encontroPublico(out.encontro, true), replay: out.replay });
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 403 || status === 404 || status === 409 || status === 422) return erro(res, status, (e as Error).message);
    throw e;
  }
});

// ------------------------------------------------------------ C2
// Catálogo e estado de efeitos — Mestre-only. A fonte é o ruleset ativo
// e a trilha append-only combat_encounter_actions; o cliente não define números.
combateRouter.get("/:encontroId/efeitos", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  try {
    const encontro = db.select().from(combatEncounters).where(and(
      eq(combatEncounters.id, req.params.encontroId),
      eq(combatEncounters.campaignId, campaignId),
    )).limit(1).get();
    if (!encontro) return erro(res, 404, "encontro_inexistente");
    const regras = carregarRegrasSincrono(db, campaignId);
    const catalogo = catalogarEfeitosXp([...(regras?.elementos.values() ?? [])]);
    const fingerprintAtual = regras
      ? createHash("sha256").update(impressaoDigitalRegras(regras)).digest("hex") : "";
    const eventos = eventosEfeitoNaTx(db, encontro.id);
    const estado = projetarEfeitosXp(eventos, encontro.rodada);
    if (estado.invalidos.length) return erro(res, 409, "historico_efeitos_invalido");
    const ativos = estado.ativos.map((efeito) => ({
      ...efeito,
      rulesetCompativel: !!regras
        && efeito.ruleSetId === regras.ruleSetId
        && efeito.ruleSetFingerprint === fingerprintAtual,
    }));
    res.json({
      encontroId: encontro.id,
      rodada: encontro.rodada,
      catalogo,
      ativos,
    });
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 404 || status === 409 || status === 422) return erro(res, status, (e as Error).message);
    const msg = e instanceof Error ? e.message : "falha";
    if (msg.startsWith("catalogo_efeitos_") || msg.startsWith("efeitos_")
      || msg.startsWith("evento_efeito_") || msg.startsWith("snapshot_efeito_")) {
      return erro(res, 409, msg);
    }
    throw e;
  }
});

combateRouter.post("/:encontroId/efeitos", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = efeitoEncontroSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const alvoIds = d.operacao === "aplicar" || d.operacao === "resistir"
    ? (d.targetCharacterIds ?? (d.targetCharacterId ? [d.targetCharacterId] : []))
    : [];
  if ((d.operacao === "aplicar" || d.operacao === "resistir")
    && (!alvoIds.length || alvoIds.length > 20 || new Set(alvoIds).size !== alvoIds.length
      || (d.targetCharacterId !== undefined && d.targetCharacterIds !== undefined))) {
    return erro(res, 400, "alvos_efeito_invalidos");
  }
  const prefixoRequest = "efeito:" + d.requestId + ":";
  const solicitacaoHash = hashRequest(req.membership!.id, {
    encontroId: req.params.encontroId,
    ...d,
  });
  try {
    const out = db.transaction((tx) => {
      const encontro = encontroNaTx(tx, campaignId, req.params.encontroId);
      if (encontro.estado !== "ativo") fail(409, "encontro_nao_ativo");
      const dados = objetoXp(encontro.data) ?? {};
      if (dados.__xpEvidenciaImportadaNaoVerificada === true) fail(409, "evidencia_importada_nao_verificada");
      const eventos = eventosEfeitoNaTx(tx, encontro.id);
      const estado = projetarEfeitosXp(eventos, encontro.rodada);
      if (estado.invalidos.length) fail(409, "historico_efeitos_invalido");

      const todos = tx.select({
        requestId: combatEncounterActions.requestId,
        payloadHash: combatEncounterActions.payloadHash,
        payload: combatEncounterActions.payload,
      }).from(combatEncounterActions)
        .where(eq(combatEncounterActions.encounterId, encontro.id))
        .orderBy(asc(combatEncounterActions.sequence)).all();
      const pedidosAnteriores = todos.map((linha) => objetoXp(linha.payload))
        .filter((payload): payload is Record<string, unknown> =>
          payload?.tipo === "efeito_evento"
          && typeof payload.requestId === "string"
          && payload.requestId.startsWith(prefixoRequest));
      if (pedidosAnteriores.length) {
        if (pedidosAnteriores.some((payload) => payload.solicitacaoHash !== solicitacaoHash)) {
          fail(409, "request_id_efeito_divergente");
        }
        return { encontro, eventos: pedidosAnteriores as unknown as EventoEfeitoXp[], replay: true };
      }

      const agora = new Date();
      const em = agora.toISOString();
      const participantes = Array.isArray(encontro.participantes)
        ? encontro.participantes.map(objetoXp).filter((p): p is Record<string, unknown> => !!p) : [];
      const identidades = objetoXp(dados.__xpPersonagens) ?? {};
      const novas: EventoEfeitoXp[] = [];

      const buscarAcaoD10 = (actionRequestId: string) => {
        const linha = todos.find((item) => item.requestId === actionRequestId);
        if (!linha) fail(422, "acao_d10_efeito_inexistente");
        const payload = objetoXp(linha.payload);
        const hashOriginalBase = payload ? {
          encontroId: encontro.id,
          testId: payload.testId,
          atorId: payload.atorId,
          characterId: payload.characterId,
          rodada: payload.rodada,
          categoria: payload.categoria,
          acao: payload.acao,
          dadosLados: payload.dadosLados,
        } : null;
        const hashOriginalAcao = hashOriginalBase
          ? hashEventoEfeitoXp(typeof payload?.poderKey === "string"
            ? {
                ...hashOriginalBase,
                poderKey: payload.poderKey,
                ruleSetId: payload.ruleSetId,
                ruleSetFingerprint: payload.ruleSetFingerprint,
              }
            : hashOriginalBase)
          : null;
        if (!payload || linha.payloadHash !== hashEventoEfeitoXp(payload)
          || payload.requestId !== actionRequestId || payload.tipo !== "teste"
          || payload.dadosLados !== 10
          || payload.estado !== "decidida"
          || payload.rodada !== encontro.rodada
          || payload.hash !== hashOriginalAcao) {
          fail(409, "acao_d10_efeito_invalida");
        }
        return payload;
      };

      const regras = carregarRegrasSincrono(tx, campaignId);
      const ruleSetIdAtual = typeof regras?.ruleSetId === "string" ? regras.ruleSetId : "";
      const ruleSetFingerprintAtual = regras
        ? createHash("sha256").update(impressaoDigitalRegras(regras)).digest("hex") : "";
      const catalogo = catalogarEfeitosXp([...(regras?.elementos.values() ?? [])]);
      const serializarEvento = (
        evento: EventoEfeitoXp["evento"],
        effect: Omit<EventoEfeitoXp, "evento" | "requestId" | "solicitacaoHash" | "rodada" | "em" | "motivo">,
        sufixo: string,
        actionRequestId: string,
      ): EventoEfeitoXp => eventoEfeitoXpSchema.parse({
        ...effect,
        tipo: "efeito_evento",
        evento,
        requestId: prefixoRequest + sufixo,
        solicitacaoHash,
        actionRequestId,
        rodada: encontro.rodada,
        em,
        motivo: d.motivo,
      });

      if (d.operacao === "remover") {
        const ativo = estado.ativos.find((efeito) => efeito.effectId === d.effectId);
        if (!ativo) fail(409, "efeito_nao_ativo");
        const { evento: _evento, inicioRodada: _inicioRodada, ...dadosAtivos } = ativo;
        novas.push(serializarEvento("removido", dadosAtivos, "remover:" + ativo.effectId, ativo.actionRequestId));
      } else {
        const acao = buscarAcaoD10(d.actionRequestId);
        const acaoCategoria = typeof acao.categoria === "string" ? acao.categoria : "";
        const poderKey = typeof acao.poderKey === "string" ? acao.poderKey : "";
        const atorOrigem = typeof acao.atorId === "string" ? acao.atorId : "";
        const fichaOrigem = typeof acao.characterId === "string" ? acao.characterId : "";
        if (!poderKey || !atorOrigem || !fichaOrigem) fail(422, "poder_ou_origem_ausente");
        if (typeof acao.efeitoKeySelecionado === "string"
          && acao.efeitoKeySelecionado !== (d.operacao === "renovar"
            ? estado.ativos.find((item) => item.effectId === d.effectId)?.effectKey
            : d.efeitoKey)) {
          fail(422, "efeito_selecionado_na_decisao_divergente");
        }
        if (!ruleSetIdAtual || !ruleSetFingerprintAtual
          || acao.ruleSetId !== ruleSetIdAtual
          || acao.ruleSetFingerprint !== ruleSetFingerprintAtual) {
          fail(409, "ruleset_efeito_divergente_da_acao_d10");
        }
        const origem = participanteEfeitoPorFicha(participantes, identidades, fichaOrigem);
        if (!origem || origem.atorId !== atorOrigem) fail(422, "origem_efeito_fora_do_encontro");
        validarIdentidadeEfeitoNaTx(tx, campaignId, origem, fichaOrigem);

        const efeito = d.operacao === "renovar"
          ? estado.ativos.find((item) => item.effectId === d.effectId)
          : catalogo.find((item) => item.efeitoKey === d.efeitoKey && item.poderKey === poderKey);
        if (!efeito) fail(422, "efeito_nao_definido_no_ruleset");
        const efeitoKeyNormalizada = "efeitoKey" in efeito ? efeito.efeitoKey : efeito.effectKey;
        if ((efeito.categoria === "controle" || efeito.categoria === "suporte") && acaoCategoria !== efeito.categoria) fail(422, "categoria_efeito_divergente");
        if (!["conducao", "manipulacao", "hacking", "investigacao", "policia", "trabalho", "social", "exploracao", "combate", "outro", "cura", "controle", "suporte", "objetivo", "interacao"].includes(acaoCategoria)) fail(422, "categoria_acao_efeito_invalida");
        if (acao.poderKey !== efeito.poderKey) fail(422, "poder_efeito_divergente");

        let alvo: { atorId: string; tipo: "jogador" | "npc"; refId: string };
        if (d.operacao === "renovar") {
          const ativo = estado.ativos.find((item) => item.effectId === d.effectId);
          if (!ativo) fail(409, "efeito_nao_ativo");
          if (ativo.sourceActorId !== atorOrigem || ativo.sourceCharacterId !== fichaOrigem) fail(403, "somente_origem_pode_renovar_efeito");
          if (ativo.ruleSetId !== ruleSetIdAtual
            || ativo.ruleSetFingerprint !== ruleSetFingerprintAtual) {
            fail(409, "ruleset_efeito_alterado_no_meio_do_encontro");
          }
          alvo = { atorId: ativo.targetActorId, tipo: participantes.find((p) => p.atorId === ativo.targetActorId)?.tipo as "jogador" | "npc", refId: typeof participantes.find((p) => p.atorId === ativo.targetActorId)?.refId === "string" ? String(participantes.find((p) => p.atorId === ativo.targetActorId)?.refId) : "" };
          if (!alvo.tipo || !alvo.refId) fail(422, "alvo_efeito_fora_do_encontro");
          validarIdentidadeEfeitoNaTx(tx, campaignId, alvo, ativo.targetCharacterId);
          if (acao.outcomeMestre !== "acerto" && acao.outcomeMestre !== "acerto_critico") fail(422, "renovacao_exige_sucesso_d10");
          if (acao.alvosEfeitoConfirmado && !Array.isArray(acao.alvosEfeitoConfirmado)) fail(422, "alvos_efeito_invalidos");
          if (Array.isArray(acao.alvosEfeitoConfirmado) && !acao.alvosEfeitoConfirmado.includes(ativo.targetCharacterId)) fail(422, "alvo_efeito_nao_confirmado_na_acao");
          if (efeito.politicaAcumulo !== "renovar") fail(409, "politica_efeito_nao_permite_renovar");
          const { evento: _evento, inicioRodada: _inicioRodada, ...dadosAtivos } = ativo;
          const novaExpiracaoRodada = encontro.rodada + ativo.duracaoRodadas;
          if (novaExpiracaoRodada <= ativo.expiresAtRoundExclusive) fail(409, "renovacao_sem_extensao");
          const renovado = {
            ...dadosAtivos,
            evento: "renovado" as const,
            requestId: prefixoRequest + "renovar:" + ativo.effectId,
            solicitacaoHash,
            actionRequestId: d.actionRequestId,
            rodada: encontro.rodada,
            expiresAtRoundExclusive: novaExpiracaoRodada,
            em,
            motivo: d.motivo,
          };
          novas.push(eventoEfeitoXpSchema.parse(renovado));
        } else {
          for (const alvoId of alvoIds) {
          const target = participanteEfeitoPorFicha(participantes, identidades, alvoId);
          if (!target) fail(422, "alvo_efeito_fora_do_encontro");
          validarIdentidadeEfeitoNaTx(tx, campaignId, target, alvoId!);
          const alvosAutorizados = d.operacao === "resistir"
            ? acao.alvosEfeitoResistido
            : acao.alvosEfeitoConfirmado;
          if (!Array.isArray(alvosAutorizados) || !alvosAutorizados.includes(alvoId!)) {
            fail(422, d.operacao === "resistir" ? "alvo_efeito_resistido_na_acao" : "alvo_efeito_nao_confirmado_na_acao");
          }
          if (d.operacao === "aplicar") {
            if (acao.outcomeMestre !== "acerto" && acao.outcomeMestre !== "acerto_critico") fail(422, "aplicacao_exige_sucesso_d10");
            const existentes = estado.ativos.filter((item) => item.effectKey === efeitoKeyNormalizada
              && item.targetActorId === target.atorId
              && item.targetCharacterId === alvoId);
            if (efeito.politicaAcumulo === "rejeitar" && existentes.length) fail(409, "efeito_ja_ativo_politica_rejeitar");
            if (efeito.politicaAcumulo === "renovar") {
              if (existentes.length > 1) fail(409, "efeitos_renovacao_ambiguos");
              if (existentes.length === 1) {
                const ativo = existentes[0]!;
                if (ativo.sourceActorId !== atorOrigem) fail(403, "somente_origem_pode_renovar_efeito");
                if (ativo.poderNome !== efeito.poderNome
                  || ativo.magnitude !== efeito.magnitude
                  || ativo.unidade !== efeito.unidade
                  || ativo.duracaoRodadas !== efeito.duracaoRodadas
                  || ativo.politicaAcumulo !== efeito.politicaAcumulo
                  || ativo.maxStacks !== efeito.maxStacks
                  || ativo.modificadorD10 !== efeito.modificadorD10) {
                  fail(409, "ruleset_efeito_alterado_no_meio_do_encontro");
                }
                const novaExpiracaoRodada = encontro.rodada + ativo.duracaoRodadas;
                if (novaExpiracaoRodada <= ativo.expiresAtRoundExclusive) fail(409, "renovacao_sem_extensao");
                const { evento: _evento, inicioRodada: _inicioRodada, ...dadosAtivos } = ativo;
                novas.push(eventoEfeitoXpSchema.parse({
                  ...dadosAtivos,
                  evento: "renovado",
                  requestId: prefixoRequest + "renovar:" + ativo.effectId,
                  solicitacaoHash,
                  actionRequestId: d.actionRequestId,
                  rodada: encontro.rodada,
                  expiresAtRoundExclusive: novaExpiracaoRodada,
                  em,
                  motivo: d.motivo,
                }));
              } else {
                const effectId = randomUUID();
                novas.push(serializarEvento("aplicado", {
                  effectId, effectKey: efeitoKeyNormalizada, poderKey: efeito.poderKey,
                  poderNome: efeito.poderNome, categoria: efeito.categoria,
                  magnitude: efeito.magnitude, unidade: efeito.unidade,
                  duracaoRodadas: efeito.duracaoRodadas, politicaAcumulo: efeito.politicaAcumulo,
                  expiresAtRoundExclusive: encontro.rodada + efeito.duracaoRodadas,
                  maxStacks: efeito.maxStacks, modificadorD10: efeito.modificadorD10,
                  ruleSetId: ruleSetIdAtual, ruleSetFingerprint: ruleSetFingerprintAtual, sourceActorId: atorOrigem, sourceCharacterId: fichaOrigem,
                  targetActorId: target.atorId, targetCharacterId: alvoId!,
                } as Omit<EventoEfeitoXp, "evento" | "requestId" | "solicitacaoHash" | "rodada" | "em" | "motivo">, "aplicar:" + effectId, d.actionRequestId));
              }
            } else {
              if (efeito.politicaAcumulo === "acumular" && existentes.length >= efeito.maxStacks) fail(409, "efeito_limite_stacks");
              if (efeito.politicaAcumulo === "substituir") {
                for (const ativo of existentes) {
                  const { evento: _evento, inicioRodada: _inicioRodada, ...dadosAtivos } = ativo;
                  novas.push(serializarEvento("removido", dadosAtivos, "substituir:" + ativo.effectId, ativo.actionRequestId));
                }
              }
              const effectId = randomUUID();
              novas.push(serializarEvento("aplicado", {
                effectId, effectKey: efeitoKeyNormalizada, poderKey: efeito.poderKey,
                poderNome: efeito.poderNome, categoria: efeito.categoria,
                magnitude: efeito.magnitude, unidade: efeito.unidade,
                duracaoRodadas: efeito.duracaoRodadas, politicaAcumulo: efeito.politicaAcumulo,
                  expiresAtRoundExclusive: encontro.rodada + efeito.duracaoRodadas,
                maxStacks: efeito.maxStacks, modificadorD10: efeito.modificadorD10,
                  ruleSetId: ruleSetIdAtual, ruleSetFingerprint: ruleSetFingerprintAtual, sourceActorId: atorOrigem, sourceCharacterId: fichaOrigem,
                targetActorId: target.atorId, targetCharacterId: alvoId!,
              } as Omit<EventoEfeitoXp, "evento" | "requestId" | "solicitacaoHash" | "rodada" | "em" | "motivo">, "aplicar:" + effectId, d.actionRequestId));
            }
          } else {
            if (acao.outcomeMestre !== "erro" && acao.outcomeMestre !== "erro_critico") fail(422, "resistencia_exige_falha_d10");
            const effectId = randomUUID();
            novas.push(serializarEvento("resistido", {
              effectId, effectKey: efeitoKeyNormalizada, poderKey: efeito.poderKey,
              poderNome: efeito.poderNome, categoria: efeito.categoria,
              magnitude: efeito.magnitude, unidade: efeito.unidade,
              duracaoRodadas: efeito.duracaoRodadas, politicaAcumulo: efeito.politicaAcumulo,
                  expiresAtRoundExclusive: encontro.rodada + efeito.duracaoRodadas,
              maxStacks: efeito.maxStacks, modificadorD10: efeito.modificadorD10,
                  ruleSetId: ruleSetIdAtual, ruleSetFingerprint: ruleSetFingerprintAtual, sourceActorId: atorOrigem, sourceCharacterId: fichaOrigem,
              targetActorId: target.atorId, targetCharacterId: alvoId!,
            } as Omit<EventoEfeitoXp, "evento" | "requestId" | "solicitacaoHash" | "rodada" | "em" | "motivo">, "resistir:" + effectId, d.actionRequestId));
          }
          }
        }
      }

      for (const evento of novas) anexarEventoEfeitoNaTx(tx, encontro.id, evento, agora);
      const snapshotsEfeitos = capturarSnapshotsEfeitosXp(
        linhasEfeitoSequenciadasNaTx(tx, encontro.id),
        encontro.rodada,
        Array.isArray(dados.__xpEfeitosRodadas) ? dados.__xpEfeitosRodadas : [],
        agora.toISOString(),
      );
      const dadosAtualizados = {
        ...dados,
        __xpEfeitosRodadas: snapshotsEfeitos,
      };
      const [atualizado] = tx.update(combatEncounters).set({ data: dadosAtualizados, updatedAt: agora })
        .where(eq(combatEncounters.id, encontro.id)).returning().all();
      auditNaTx(tx, req.usuario!.id, campaignId, "combate.efeito_" + d.operacao, {
        encontroId: encontro.id, operacao: d.operacao, requestId: d.requestId,
        eventos: novas.map((item) => ({ evento: item.evento, effectId: item.effectId, targetActorId: item.targetActorId })),
        rodada: encontro.rodada,
      });
      return { encontro: atualizado, eventos: novas, replay: false };
    });
    res.json({ ok: true, replay: out.replay, eventos: out.eventos, ativos: projetarEfeitosXp(
      [...eventosEfeitoNaTx(db, out.encontro.id)],
      out.encontro.rodada,
    ).ativos });
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 403 || status === 404 || status === 409 || status === 422) return erro(res, status, (e as Error).message);
    const msg = e instanceof Error ? e.message : "falha";
    if (msg.startsWith("catalogo_efeitos_") || msg.startsWith("efeitos_")
      || msg.startsWith("evento_efeito_") || msg.startsWith("snapshot_efeito_")) {
      return erro(res, 409, msg);
    }
    throw e;
  }
});

// Movimento — ação separada da ação principal (C-ACT: 1 ação + 1
// movimento por rodada). Só o ator da vez gasta; jogador só na própria
// vez. Marcação em data.economia (renova a cada rodada).
combateRouter.post("/:encontroId/movimento", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = movimentoSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  try {
    const out = db.transaction((tx) => {
      const e = encontroNaTx(tx, campaignId, req.params.encontroId);
      const atorId = atorDaVez(e);
      if (!atorId) fail(409, "sem_vez");
      const participantes = e.participantes as ParticipanteResolvido[];
      const participante = participantes.find((p) => p.atorId === atorId);
      if (!participante) fail(422, "participante_invalido");
      if (req.membership!.role === "jogador" && (participante.tipo !== "jogador" || participante.refId !== req.membership!.id)) {
        fail(403, "nao_e_sua_vez");
      }
      const fichaMovimento = fichaDoParticipanteNaTx(tx, campaignId, participante, e.data);
      if (!fichaMovimento) fail(422, "ficha_indisponivel");
      if (Object.prototype.hasOwnProperty.call(fichaMovimento.dadosRow, "__vampiro")) {
        const estadoVampiro = lerEstadoVampiro(fichaMovimento.dadosRow);
        if (!estadoVampiro || estadoVampiro.torporDentroCaixao) {
          fail(409, "vampiro_em_torpor_imovel");
        }
      }
      const dataEncontro = (e.data ?? {}) as Record<string, unknown>;
      const acoesAtuais = Array.isArray(dataEncontro.acoes) ? dataEncontro.acoes : [];
      const movimentoRequestId = "movimento:" + e.id + ":" + atorId + ":" + e.rodada;
      const movimentoHash = hashRequest(atorId, {
        encontroId: e.id, atorId, characterId: fichaMovimento.characterId,
        tipo: "movimento", rodada: e.rodada, requestIdCliente: d.requestId ?? null,
      });
      const movimentoExistente = acoesAtuais
        .map((valor) => valor && typeof valor === "object" && !Array.isArray(valor) ? valor as Record<string, unknown> : null)
        .find((acao) => acao?.requestId === movimentoRequestId);
      if (movimentoExistente) {
        // Sem requestId do cliente, uma segunda chamada é uma nova tentativa,
        // não um replay comprovável. Com requestId, só repetição idêntica do
        // pedido original pode receber ACK de replay.
        if (!d.requestId || movimentoExistente.requestIdCliente !== d.requestId) {
          fail(409, "movimento_ja_usado");
        }
        if (movimentoExistente.hash !== movimentoHash) fail(409, "movimento_replay_divergente");
        return { encontro: e, replay: true };
      }
      const econ = economiaNaTx(e);
      const uso = econ.porAtor[atorId] ?? {};
      if (uso.movimento) fail(409, "movimento_ja_usado");
      econ.porAtor[atorId] = { ...uso, movimento: true };
      const agora = new Date();
      const acaoMovimento = {
        requestId: movimentoRequestId,
        hash: movimentoHash,
        atorId,
        characterId: fichaMovimento.characterId,
        tipo: "movimento",
        rodada: e.rodada,
        requestIdCliente: d.requestId ?? null,
        em: agora.toISOString(),
      };
      const [row] = tx.update(combatEncounters).set({
        data: { ...dataEncontro, economia: econ, acoes: [...acoesAtuais, acaoMovimento] },
        updatedAt: agora,
      }).where(eq(combatEncounters.id, e.id)).returning().all();
      auditNaTx(tx, req.usuario!.id, campaignId, "combate.movimento", {
        encontroId: e.id, atorId, characterId: fichaMovimento.characterId, rodada: e.rodada,
      });
      eventoCombate(tx, campaignId, req.usuario!.id, "combate.movimento", row);
      return { encontro: row, replay: false };
    });
    res.json({ encontro: encontroPublico(out.encontro, req.membership!.role === "mestre"), replay: out.replay ?? false });
  } catch (e2) {
    const s = (e2 as { status?: number }).status;
    if (s === 403 || s === 404 || s === 409) return erro(res, s, (e2 as Error).message);
    throw e2;
  }
});

// Declaração espacial — somente o Mestre define cobertura/linha de visão.
// Uma declaração é vinculada a atacante, alvo e rodada; o dado fica no
 // espaço privado do encontro e será consumido pela rota de ataque do jogador.
combateRouter.post("/:encontroId/cena", requirePapel("mestre"), async (req, res) => {
  const campaignId = cid(req);
  const b = declararCenaSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const hash = d.requestId
    ? hashRequest(req.membership!.id, { encontro: req.params.encontroId, ...d })
    : null;
  try {
    const chaveProveniencia = await obterChaveAssinatura(db);
    const out = db.transaction((tx) => {
      const e = encontroNaTx(tx, campaignId, req.params.encontroId);
      if (e.estado !== "ativo") fail(409, "encontro_nao_ativo");
      const participantes = e.participantes as ParticipanteResolvido[];
      const atacante = participantes.find((p) => p.atorId === d.atacanteAtorId);
      const alvo = participantes.find((p) => p.atorId === d.alvoAtorId);
      if (!atacante || !alvo) fail(422, "participante_invalido");
      if (d.atacanteAtorId === d.alvoAtorId) fail(422, "alvo_invalido");
      // Replay só é confiável quando há uma auditoria persistida da mesma
      // identidade/payload. JSON legado de encontro criado por jogador não
      // pode fabricar uma repetição nem uma declaração de Mestre.
      const dados = (e.data ?? {}) as Record<string, unknown>;
      const pedidosAnteriores = Array.isArray(dados.cenasC4Requests)
        ? dados.cenasC4Requests.filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x))
        : [];
      if (d.requestId) {
        const auditoriaAnterior = auditoriaRequestCenaNaTx(
          tx, campaignId, e.id, req.usuario!.id, d.requestId,
        );
        if (auditoriaAnterior) {
          if (auditoriaAnterior.hash !== hash) {
            fail(409, "requestId já utilizado com payload diferente");
          }
          return { encontro: e, replay: true };
        }
      }
      if (d.cicloIniciativaId !== cicloIniciativaId(e)) fail(409, "ciclo_iniciativa_alterado");
      if (d.rodadaEsperada !== e.rodada) fail(409, "rodada_alterada");
      const agora = new Date();
      const declaracaoId = crypto.randomUUID();
      const declaracaoBase = {
        declaracaoId,
        // ID do envelope de origem assinado: modo "nova" pode remapear a
        // campanha destino, mas o ID global do encontro permanece estável.
        campanhaIdOrigem: campaignId,
        cicloIniciativaId: d.cicloIniciativaId,
        ...d.cena,
        atacanteAtorId: d.atacanteAtorId,
        alvoAtorId: d.alvoAtorId,
        rodada: e.rodada,
        atorId: req.usuario!.id,
        requestId: d.requestId ?? null,
        hash,
        em: agora.toISOString(),
        origem: "mestre" as const,
      };
      const declaracao = {
        ...declaracaoBase,
        assinaturaProveniencia: assinarDeclaracaoCenaCombate(
          chaveProveniencia, campaignId, e.id, declaracaoBase,
        ),
      };
      const cenasAnteriores = Array.isArray(dados.cenasC4)
        ? dados.cenasC4.filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x))
        : [];
      const cenasAtivasAnteriores = Array.isArray(dados.cenasC4Ativas)
        ? dados.cenasC4Ativas.filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x))
        : [];
      const cenasC4 = atualizarCenasAtivas(cenasAnteriores, declaracao);
      const cenasC4Ativas = atualizarCenasAtivas(cenasAtivasAnteriores, declaracao);
      const cenasC4Requests = d.requestId
        ? atualizarLogRequestsCena(pedidosAnteriores, {
            requestId: d.requestId, hash, rodada: e.rodada,
            atacanteAtorId: d.atacanteAtorId, alvoAtorId: d.alvoAtorId,
            em: agora.toISOString(),
          })
        : pedidosAnteriores;
      const [row] = tx.update(combatEncounters).set({
        data: { ...dados, cicloIniciativaId: d.cicloIniciativaId, cenasC4, cenasC4Ativas, cenasC4Requests },
        updatedAt: agora,
      }).where(eq(combatEncounters.id, e.id)).returning().all();
      auditNaTx(tx, req.usuario!.id, campaignId, "combate.cena_declarada", {
        encontroId: e.id, rodada: e.rodada,
        atacanteAtorId: d.atacanteAtorId, alvoAtorId: d.alvoAtorId,
        requestId: d.requestId ?? null, hash, declaracaoId, cicloIniciativaId: d.cicloIniciativaId,
        assinaturaProveniencia: declaracao.assinaturaProveniencia,
        cena: d.cena,
      });
      eventoCombate(tx, campaignId, req.usuario!.id, "combate.cena", row);
      return { encontro: row, replay: false };
    });
    res.status(out.replay ? 200 : 201).json({
      ok: true, replay: out.replay,
      encontro: encontroPublico(out.encontro, true),
    });
  } catch (e) {
    const status = (e as { status?: number }).status;
    if (status === 404 || status === 409 || status === 422) return erro(res, status, (e as Error).message);
    throw e;
  }
});

// Ataque — C2: resolvedor da cadeia de testes da ficha (contrato C-ATK
// + matriz espécie→campo do adendo 2) + economia de munição (C-AMMO:
// arma de fogo exige `data.combate.municaoTipo` e consome 1 unidade de
// inventory_entries do ATACANTE, atomicamente na tx). O ator é SEMPRE
// o da vez (ordem[atual]) — jogador só ataca na própria vez. Dano só é
// aplicado se >0, pelo caminho canônico vida/morte (combate-vida.ts).
combateRouter.post("/:encontroId/ataque", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = cid(req);
  const b = ataqueSchema.safeParse(req.body ?? {});
  if (!b.success) return erro(res, 400, "dados_invalidos");
  const d = b.data;
  const ehMestre = req.membership!.role === "mestre";
  if (d.cena && !ehMestre) return erro(res, 403, "cena_exclusiva_do_mestre");
  const hash = d.requestId ? hashRequest(req.membership!.id, { encontro: req.params.encontroId, ...d }) : null;
  try {
    const chaveProveniencia = await obterChaveAssinatura(db);
    const out = db.transaction((tx) => {
      const e = encontroNaTx(tx, campaignId, req.params.encontroId);
      if (e.estado !== "ativo") fail(409, "encontro_nao_ativo");
      const atorId = atorDaVez(e);
      if (!atorId) fail(409, "sem_vez");
      const participanteDaVez = (e.participantes as ParticipanteResolvido[]).find((p) => p.atorId === atorId);
      if (!participanteDaVez) fail(422, "participante_invalido");
      if (req.membership!.role === "jogador" && (participanteDaVez.tipo !== "jogador" || participanteDaVez.refId !== req.membership!.id)) {
        fail(403, "nao_e_sua_vez");
      }
      // Idempotência por requestId: replay devolve a resolução gravada.
      if (d.requestId) {
        const prev = resolucaoPorRequestIdNaTx(tx, e, d.requestId);
        if (prev) {
          if (hash && prev.hash !== hash) fail(409, "requestId já utilizado com payload diferente");
          return { resolucao: prev.cena ? prev : prev.resultado, encontro: e, replay: true };
        }
      }
      const participantes = e.participantes as ParticipanteResolvido[];
      const atacanteP = participantes.find((p) => p.atorId === atorId);
      const alvoP = participantes.find((p) => p.atorId === d.alvoAtorId);
      if (!atacanteP || !alvoP) fail(422, "participante_invalido");
      if (atacanteP.atorId === alvoP.atorId) fail(422, "alvo_invalido");

      // Nunca autorize pelo JSON cenasC4: ele pode ter vindo de um encontro
      // antigo criado por jogador. A fonte confiável é a auditoria gravada
      // atomicamente com a declaração do Mestre, incluindo os dados da cena.
      const estadoCena = cenaAtivaAuditadaNaTx(
        tx, campaignId, e.id, atorId, d.alvoAtorId, e.rodada, chaveProveniencia,
      );
      const cenaAuditada = estadoCena.status === "confiavel" ? estadoCena : null;
      if (!ehMestre && !cenaAuditada) fail(409, "cena_nao_declarada");
      // Um ponteiro restaurado sem prova de origem não pode deixar o Mestre
      // contornar uma declaração bloqueada atacando sem override explícito.
      if (ehMestre && estadoCena.status === "nao_confiavel" && !d.cena) {
        fail(409, "cena_declaracao_nao_confiavel");
      }
      // A declaração ativa restaurada aplica-se aos dois papéis. O Mestre
      // ainda pode fazer override explícito no próprio ataque.
      const cenaEfetiva: DeclaracaoCenaCombate | undefined = d.cena ?? cenaAuditada?.cena;
      const cenaParaRegistro = cenaEfetiva ? {
        ...cenaEfetiva,
        atorId: d.cena ? req.usuario!.id : String(cenaAuditada?.atorId ?? req.usuario!.id),
        origem: "mestre" as const,
        atacanteAtorId: atorId,
        alvoAtorId: d.alvoAtorId,
      } : undefined;

      const econ = economiaNaTx(e);
      const usoAtacante = econ.porAtor[atorId] ?? {};
      if (usoAtacante.acao) fail(409, "acao_ja_usada");

      const fichaAtacante = fichaDoParticipanteNaTx(tx, campaignId, atacanteP, e.data);
      const fichaAlvo = fichaDoParticipanteNaTx(tx, campaignId, alvoP, e.data);
      if (!fichaAtacante || !fichaAlvo) fail(422, "ficha_indisponivel");
      const estadoVampiroAtacante = Object.prototype.hasOwnProperty.call(fichaAtacante.dadosRow, "__vampiro")
        ? lerEstadoVampiro(fichaAtacante.dadosRow) : null;
      if (Object.prototype.hasOwnProperty.call(fichaAtacante.dadosRow, "__vampiro")
        && (!estadoVampiroAtacante || estadoVampiroAtacante.torporDentroCaixao)) {
        fail(409, "vampiro_em_torpor_imovel");
      }
      const temMetadataVampiroAlvo = Object.prototype.hasOwnProperty.call(fichaAlvo.dadosRow, "__vampiro");
      const estadoVampiroAlvo = temMetadataVampiroAlvo ? lerEstadoVampiro(fichaAlvo.dadosRow) : null;
      const alvoEmTorpor = temMetadataVampiroAlvo
        && (!estadoVampiroAlvo || estadoVampiroAlvo.torporDentroCaixao);
      const regras = fichaAtacante.regras;
      if (!regras) fail(422, "regras_indisponiveis");

      // ---- Arma ----
      if (d.arma.tipo !== "arma_fogo" && d.arma.municaoInventarioId) fail(422, "municao_so_para_arma_fogo");
      let arma: ArmaCombate;
      let tipoArmaEfetivo: TipoArmaCombate = d.arma.tipo;
      let entryId: string | null = null;
      let municao: { id: string; quantity: number; data: unknown } | null = null;
      if (d.arma.tipo === "desarmado") {
        if (d.arma.equipmentId || d.arma.inventarioId) fail(422, "arma_desarmado_sem_item");
        const forca = nivelCampoFicha(fichaAtacante.estrutura, fichaAtacante.dados, "forca", "Força")?.nivel ?? 0;
        arma = armaDesarmado(forca);
      } else {
        const temEq = !!d.arma.equipmentId, temInv = !!d.arma.inventarioId;
        if (temEq === temInv) fail(422, "arma_requer_um_item");
        const row = temEq
          ? tx.select().from(equipmentEntries).where(and(
              eq(equipmentEntries.id, d.arma.equipmentId!),
              eq(equipmentEntries.characterId, fichaAtacante.characterId),
            )).limit(1).get()
          : tx.select().from(inventoryEntries).where(and(
              eq(inventoryEntries.id, d.arma.inventarioId!),
              eq(inventoryEntries.characterId, fichaAtacante.characterId),
            )).limit(1).get();
        if (!row) fail(422, "arma_inexistente");
        entryId = row.id;
        // P1: tipo da arma é autoridade do cadastro canônico do item,
        // nunca confiado do cliente (impede bypass de munição/cadeia).
        const tipoCadastro = tipoArmaDoCadastro(
          (row as { data?: unknown }).data,
          (row as { kind?: string | null }).kind,
          regras,
        );
        if (!tipoCadastro) fail(422, "arma_sem_tipo_cadastrado");
        if (tipoCadastro !== d.arma.tipo) fail(422, "arma_tipo_divergente");
        tipoArmaEfetivo = tipoCadastro;
        arma = armaDeCadastro((row as { data?: unknown }).data, tipoCadastro, (row as { name?: string }).name, regras);
        if (!arma.danoMaximo || arma.danoMaximo <= 0) fail(422, "arma_sem_dano_cadastrado");
        // C-AMMO: arma de fogo exige tipo de munição declarado e
        // estoque compatível no inventário do atacante.
        if (tipoCadastro === "arma_fogo") {
          const tipoMun = municaoTipoDaArma((row as { data?: unknown }).data);
          if (!tipoMun) fail(422, "arma_sem_tipo_municao");
          municao = acharMuniçãoNaTx(tx, fichaAtacante.characterId, tipoMun, d.arma.municaoInventarioId);
          if (!municao) fail(422, "sem_municao_compativel");
          // A bala selecionada define o material efetivo do disparo
          // (ex.: prata atravessa a imunidade de Vampiros/Lobisomens).
          arma = armaComMaterialDaMunicao(arma, municao.data, regras);
        }
      }

      // ---- Resolução da cadeia (lib pura, RNG CSPRNG) ----
      const especieAlvo = categoriaEspecieMorte(
        fichaAlvo.estrutura, fichaAlvo.dados, regras.config?.sangue ?? null,
      ).categoria;
      const equipadosAlvo = tx.select({ data: equipmentEntries.data })
        .from(equipmentEntries).where(and(
          eq(equipmentEntries.characterId, fichaAlvo.characterId),
          eq(equipmentEntries.equipped, true),
        )).all();
      // C3: proteção de equipamento + armadura natural do Lobisomem
      // (1D20). Ambas são roladas pela mesma etapa do resolvedor.
      const protecaoAlvo = [
        ...dadosProtecaoArmadura(equipadosAlvo),
        ...dadosProtecaoNaturalEspecie(especieAlvo),
      ];
      const hpAntes = hpAtualEfetivo(
        fichaAlvo.regras.config.hp, fichaAlvo.estrutura, fichaAlvo.dadosRow,
      );
      const usoAlvo = econ.porAtor[alvoP.atorId] ?? {};
      // Em torpor, o alvo continua consciente, mas está fisicamente imóvel:
      // não pode esquivar nem gastar reação defensiva.
      const defesaPermitida = !usoAlvo.reacao && !alvoEmTorpor;

      const resultado = resolverAtaque({
        atacante: { estrutura: fichaAtacante.estrutura, dados: fichaAtacante.dados, regras },
        defensor: { estrutura: fichaAlvo.estrutura, dados: fichaAlvo.dados, regras },
        especieAlvo, arma, protecaoAlvo, defesaPermitida, cena: cenaEfetiva,
        alvoEmTorpor,
      });

      // ---- Dano no HP canônico (só se houver dano final > 0) ----
      let danoHp: ResolucaoGravada["danoHp"] = null;
      if (resultado.dano && resultado.dano.final > 0) {
        const r = aplicarDanoCombateNaTx(tx, {
          campaignId, characterId: fichaAlvo.characterId,
          delta: -resultado.dano.final,
          motivo: `Combate — ${arma.rotulo ?? tipoArmaEfetivo}`,
          naturezaDanoEspecial: arma.naturezaDanoEspecial ?? cenaEfetiva?.naturezaDanoEspecial ?? null,
          autorId: req.usuario!.id,
          autorNome: req.usuario!.displayName || req.usuario!.username,
        });
        if (!r.ok) fail(422, `dano_falhou:${r.erro ?? "desconhecido"}`);
        danoHp = {
          antes: hpAntes,
          depois: typeof (r.hp as { atual?: number })?.atual === "number" ? (r.hp as { atual: number }).atual : null,
          morte: !!r.morteNova,
          // Vínculo imutável entre a morte canônica e a resolução que a causou.
          morteEm: r.morteNova?.em ?? null,
        };
      }

      // Munição debitada atomicamente na mesma tx — C-AMMO "cada
      // disparo consome". Disparo = ataque de arma de fogo cuja etapa
      // inicial (Armas de Fogo) foi superada; falha nela = arma não
      // disparou, sem consumo (decisão documentada p/ revisão TG).
      const disparou = tipoArmaEfetivo === "arma_fogo" && resultado.testes[0]?.passou === true;
      let municaoConsumida: NonNullable<ResolucaoGravada["municaoConsumida"]> | null = null;
      if (municao && disparou) {
        const tipoConsumido = municaoTipoDaArma(municao.data);
        if (!tipoConsumido) fail(422, "arma_sem_tipo_municao");
        municaoConsumida = { itemId: municao.id, tipo: tipoConsumido, quantidade: 1 };
        consumirMuniçãoNaTx(tx, municao.id, municao.quantity);
      }

      // ---- Registro + economia ----
      const agora = new Date();
      econ.porAtor[atorId] = { ...usoAtacante, acao: true };
      if (resultado.defesa.teste !== null) {
        econ.porAtor[alvoP.atorId] = { ...usoAlvo, reacao: true };
      }
      const resolucao: ResolucaoGravada = {
        requestId: d.requestId ?? null, hash,
        em: agora.toISOString(), rodada: e.rodada,
        atacante: { atorId, nome: atacanteP.nome, characterId: fichaAtacante.characterId },
        alvo: { atorId: alvoP.atorId, nome: alvoP.nome, characterId: fichaAlvo.characterId },
        arma: { tipo: tipoArmaEfetivo, rotulo: arma.rotulo ?? null, entryId },
        municaoConsumida,
        resultado,
        ...(cenaParaRegistro ? { cena: cenaParaRegistro } : {}),
        danoHp,
      };
      const dadosAtuais = (e.data ?? {}) as Record<string, unknown>;
      const ultimaSequencia = tx.select({ sequence: combatEncounterResolutions.sequence })
        .from(combatEncounterResolutions)
        .where(eq(combatEncounterResolutions.encounterId, e.id))
        .orderBy(desc(combatEncounterResolutions.sequence))
        .limit(1)
        .get();
      const resolucoesLegadas = Array.isArray(dadosAtuais.resolucoes) ? dadosAtuais.resolucoes : [];
      const sequence = Math.max(resolucoesLegadas.length, (ultimaSequencia?.sequence ?? -1) + 1);
      tx.insert(combatEncounterResolutions).values({
        encounterId: e.id,
        sequence,
        requestId: resolucao.requestId,
        payloadHash: resolucao.hash,
        payload: resolucao,
        createdAt: agora,
      }).run();
      const [row] = tx.update(combatEncounters).set({
        data: { ...dadosAtuais, economia: econ },
        updatedAt: agora,
      }).where(eq(combatEncounters.id, e.id)).returning().all();
      auditNaTx(tx, req.usuario!.id, campaignId, "combate.ataque", {
        encontroId: e.id, requestId: d.requestId ?? null,
        atacante: atorId, alvo: alvoP.atorId,
        danoFinal: resultado.dano?.final ?? 0, imunidade: resultado.imunidade,
        ...(resolucao.cena ? { cena: resolucao.cena, motivoResolucao: resultado.motivo } : {}),
      });
      eventoCombate(tx, campaignId, req.usuario!.id, "combate.ataque", row);
      return { resolucao, encontro: row, replay: false };
    });
    res.status(out.replay ? 200 : 201).json({
      ...out,
      resolucao: resolucaoPublica(out.resolucao, ehMestre),
      encontro: encontroPublico(out.encontro, ehMestre),
    });
  } catch (e2) {
    const s = (e2 as { status?: number }).status;
    if (s === 403 || s === 404 || s === 409) return erro(res, s, (e2 as Error).message);
    const msg = (e2 as Error).message;
    if (msg.startsWith("dano_falhou:")) return erro(res, 422, msg);
    if (["participante_invalido", "alvo_invalido", "ficha_indisponivel", "regras_indisponiveis",
      "arma_desarmado_sem_item", "arma_requer_um_item", "arma_inexistente",
      "arma_sem_tipo_cadastrado", "arma_tipo_divergente",
      "arma_sem_dano_cadastrado", "arma_sem_tipo_municao", "sem_municao_compativel",
      "municao_so_para_arma_fogo"].includes(msg)) {
      return erro(res, 422, msg);
    }
    throw e2;
  }
});
