/**
 * Ciclo vampírico — extensão do domínio canônico de HP/morte/inventário.
 *
 * Os dados permanecem em characters.data.__vampiro e o vínculo do caixão
 * em inventory_entries.data.__caixaoVampirico. Não cria tabela de morte,
 * inventário, linhagem ou contador paralelo.
 */
import { and, eq, sql } from "drizzle-orm";
import { auditLogs, characters, inventoryEntries, internetPublicacoes, sheetVersions } from "../db/schema.js";
import type { Tx } from "./folha.js";
import { estruturaFichaSchema, type EstruturaFicha } from "./ficha.js";
import { carregarRegrasSincrono, type RegrasCampanha } from "./regras.js";
import { categoriaEspecieMorte, registrarOcorrenciaMorteNaTx } from "./mortes.js";
import { avaliarMorte, morteVigente, noticiaMorteTexto, type ResultadoMorte } from "./morte.js";
import { materializarNecessidadesPersonagemNaTx } from "./necessidades.js";
import { mundoAgoraNaTx } from "./relogio-mundo-tx.js";
import { aplicarHp, hpMaximo, lerHp, type EstadoHp } from "./vida.js";
import { lerSangue, registrarAjusteSangue, temFonteSangueElegivelParaDespertar } from "./sangue.js";
import { CHAVE_VAMPIRO, CHAVE_CAIXAO_VAMPIRICO, ehItemCaixaoPessoal } from "./caixao-inventario.js";
export { CHAVE_VAMPIRO, CHAVE_CAIXAO_VAMPIRICO, ehItemCaixaoPessoal } from "./caixao-inventario.js";

export interface EstadoVampiro {
  progenitorCharacterId: string | null;
  geracao: number;
  caixaoInventoryEntryId: string;
  caixaoDestruidoEm: string | null;
  caixaoDestruidoPor: string | null;
  /** Campo legado: HP zero nunca mais inicia o torpor. Mantido apenas
   *  para leitura de snapshots antigos; não participa do cálculo do ciclo. */
  torporIniciadoEm: string | null;
  /** Estado físico explícito: o vampiro está dentro do próprio caixão. */
  torporDentroCaixao: boolean;
  /** Instante do relógio de MUNDO em que entrou no caixão; null fora dele. */
  torporInicioMundoMs: number | null;
}

export interface MarcadorCaixaoVampirico {
  ownerCharacterId: string;
  inventoryEntryId: string;
}

const objeto = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;

const texto = (v: unknown): string | null =>
  typeof v === "string" && v.trim().length > 0 ? v : null;

const isoValida = (v: unknown): v is string =>
  typeof v === "string" && Number.isFinite(Date.parse(v));

/** Lê metadata reservada sem corrigir nem completar dados inválidos. */
export function lerEstadoVampiro(dados: Record<string, unknown>): EstadoVampiro | null {
  const bruto = objeto(dados[CHAVE_VAMPIRO]);
  if (!bruto) return null;
  const geracao = bruto.geracao;
  const caixaoInventoryEntryId = texto(bruto.caixaoInventoryEntryId);
  const progenitorCharacterId = bruto.progenitorCharacterId === null
    ? null : (texto(bruto.progenitorCharacterId) ?? undefined);
  const caixaoDestruidoEm = bruto.caixaoDestruidoEm === null
    ? null : (isoValida(bruto.caixaoDestruidoEm) ? bruto.caixaoDestruidoEm : undefined);
  const caixaoDestruidoPor = bruto.caixaoDestruidoPor === null
    ? null : (texto(bruto.caixaoDestruidoPor) ?? undefined);
  // Compatibilidade: timestamps legados de HP zero não comprovam entrada
  // física no caixão e nunca são reaproveitados para iniciar a contagem.
  const torporIniciadoEm = bruto.torporIniciadoEm === undefined || bruto.torporIniciadoEm === null
    ? null : (isoValida(bruto.torporIniciadoEm) ? bruto.torporIniciadoEm : undefined);
  const torporDentroCaixao = bruto.torporDentroCaixao === undefined
    ? false : (typeof bruto.torporDentroCaixao === "boolean" ? bruto.torporDentroCaixao : undefined);
  const torporInicioMundoMs = bruto.torporInicioMundoMs === undefined || bruto.torporInicioMundoMs === null
    ? null : (typeof bruto.torporInicioMundoMs === "number"
      && Number.isSafeInteger(bruto.torporInicioMundoMs) && bruto.torporInicioMundoMs >= 0
      ? bruto.torporInicioMundoMs : undefined);
  if (typeof geracao !== "number" || !Number.isSafeInteger(geracao) || geracao < 1
    || !caixaoInventoryEntryId
    || progenitorCharacterId === undefined
    || caixaoDestruidoEm === undefined
    || caixaoDestruidoPor === undefined
    || torporIniciadoEm === undefined
    || torporDentroCaixao === undefined
    || torporInicioMundoMs === undefined
    || torporDentroCaixao !== (torporInicioMundoMs !== null)) return null;
  if (progenitorCharacterId === null && geracao !== 1) return null;
  if (progenitorCharacterId !== null && geracao < 2) return null;
  return {
    geracao: geracao as number,
    progenitorCharacterId,
    caixaoInventoryEntryId,
    caixaoDestruidoEm,
    caixaoDestruidoPor,
    torporIniciadoEm,
    torporDentroCaixao,
    torporInicioMundoMs,
  };
}

/** Registra a entrada física no próprio caixão usando o relógio do mundo. */
export function colocarVampiroNoCaixao(
  estado: EstadoVampiro,
  mundoMs: number,
): EstadoVampiro | null {
  if (!Number.isSafeInteger(mundoMs) || mundoMs < 0 || estado.caixaoDestruidoEm) return null;
  if (estado.torporDentroCaixao) return estado;
  return {
    ...estado,
    torporIniciadoEm: null,
    torporDentroCaixao: true,
    torporInicioMundoMs: mundoMs,
  };
}

/** Retirar o vampiro do caixão descarta todo o progresso acumulado. */
export function retirarVampiroDoCaixao(estado: EstadoVampiro): EstadoVampiro {
  return {
    ...estado,
    torporIniciadoEm: null,
    torporDentroCaixao: false,
    torporInicioMundoMs: null,
  };
}

const DIA_TORPOR_MS = 24 * 60 * 60 * 1000;
const INICIO_NOITE_TORPOR_MS = 20 * 60 * 60 * 1000;
const DURACAO_NOITE_TORPOR_MS = 10 * 60 * 60 * 1000;

/** Duração aprovada: gerações 1–9 = N noites; geração 10+ = N+2. */
export function duracaoTorporNoites(geracao: number): number | null {
  if (!Number.isSafeInteger(geracao) || geracao < 1) return null;
  const noites = geracao <= 9 ? geracao : geracao + 2;
  return Number.isSafeInteger(noites) && noites > 0 ? noites : null;
}

/**
 * Conta somente noites inteiras [20:00, 06:00] que começaram depois
 * da entrada efetiva no caixão e terminaram até o mundoAtualMs.
 * A noite já em andamento na hora da entrada nunca conta pela metade.
 */
export function contarNoitesCompletasDoTorpor(
  inicioMundoMs: number,
  mundoAtualMs: number,
): number {
  if (!Number.isSafeInteger(inicioMundoMs) || inicioMundoMs < 0
    || !Number.isSafeInteger(mundoAtualMs) || mundoAtualMs < inicioMundoMs) return 0;
  const deslocamento = Math.ceil((inicioMundoMs - INICIO_NOITE_TORPOR_MS) / DIA_TORPOR_MS);
  const primeiraNoiteInicio = INICIO_NOITE_TORPOR_MS + deslocamento * DIA_TORPOR_MS;
  const primeiraNoiteFim = primeiraNoiteInicio + DURACAO_NOITE_TORPOR_MS;
  if (mundoAtualMs < primeiraNoiteFim) return 0;
  return Math.floor((mundoAtualMs - primeiraNoiteFim) / DIA_TORPOR_MS) + 1;
}

export type NaturezaDanoEspecial = "fogo" | "luz_solar" | "consagrado" | "sobrenatural";

/**
 * Durante torpor, dano comum não altera HP; só as quatro fontes aprovadas.
 * Cain ainda não tem identidade canônica criada pela frente #566. Não inferir
 * imunidade solar pela geração: até existir o singleton/ID de Cain, todo
 * Vampiro atualmente cadastrado (inclusive qualquer geração 1) é vulnerável.
 */
export function podeSofrerDanoDuranteTorpor(
  dados: Record<string, unknown>,
  natureza: NaturezaDanoEspecial | null | undefined,
): boolean {
  if (!Object.prototype.hasOwnProperty.call(dados, CHAVE_VAMPIRO)) return true;
  const bruto = objeto(dados[CHAVE_VAMPIRO]);
  // A chave reservada existe, mas null/primitivo/array não é um estado
  // confiável. Nunca liberar dano ou recuperação por falha de parsing.
  if (!bruto) return false;
  const estado = lerEstadoVampiro(dados);
  if (!estado) return false;
  if (!estado.torporDentroCaixao) return true;
  return natureza === "fogo" || natureza === "luz_solar"
    || natureza === "consagrado" || natureza === "sobrenatural";
}

export interface ResultadoTorporMaterializado {
  examinados: number;
  despertados: string[];
  aguardandoSangue: string[];
  bloqueados: number;
}

/**
 * Executa despertar no avanço canônico do relógio, dentro da mesma tx.
 * O ledger __sangue guarda a reserva por lotes de origem: com HP 0,
 * somente um ponto comprovadamente vindo de criatura não vampírica pode
 * ser debitado atomicamente; saldo legado/desconhecido mantém o torpor.
 */
export function materializarTorporVampiricoNaTx(
  tx: Tx,
  campaignId: string,
  mundoMs: number,
): ResultadoTorporMaterializado {
  const candidatos = tx.select().from(characters).where(and(
    eq(characters.campaignId, campaignId),
    sql`json_extract(${characters.data}, '$.__vampiro.torporDentroCaixao') = 1`,
  )).all();

  const resultado: ResultadoTorporMaterializado = {
    examinados: 0, despertados: [], aguardandoSangue: [], bloqueados: 0,
  };
  for (const personagem of candidatos) {
    resultado.examinados++;
    const dados = (personagem.data ?? {}) as Record<string, unknown>;
    const estado = lerEstadoVampiro(dados);
    if (!estado) {
      registrarInconsistenciaVampiricaNaTx(
        tx, campaignId, personagem.id, "metadata_vampirica_invalida_durante_torpor",
        new Date().toISOString(),
      );
      resultado.bloqueados++;
      continue;
    }
    if (!estado.torporDentroCaixao || estado.torporInicioMundoMs === null) {
      registrarInconsistenciaVampiricaNaTx(
        tx, campaignId, personagem.id, "presenca_no_caixao_sem_inicio_valido",
        new Date().toISOString(),
      );
      resultado.bloqueados++;
      continue;
    }
    if (estado.caixaoDestruidoEm) {
      registrarInconsistenciaVampiricaNaTx(
        tx, campaignId, personagem.id, "caixao_destruido_com_torpor_ativo",
        new Date().toISOString(),
      );
      resultado.bloqueados++;
      continue;
    }
    if (morteVigente(dados)) {
      registrarInconsistenciaVampiricaNaTx(
        tx, campaignId, personagem.id, "personagem_morto_com_torpor_ativo",
        new Date().toISOString(),
      );
      resultado.bloqueados++;
      continue;
    }
    const caixao = tx.select().from(inventoryEntries).where(and(
      eq(inventoryEntries.id, estado.caixaoInventoryEntryId),
      eq(inventoryEntries.characterId, personagem.id),
    )).limit(1).get();
    if (!caixao) {
      registrarInconsistenciaVampiricaNaTx(
        tx, campaignId, personagem.id, "item_caixao_vinculado_ausente",
        new Date().toISOString(),
      );
      resultado.bloqueados++;
      continue;
    }
    const marcadorCaixao = lerMarcadorCaixaoVampirico(caixao.data);
    if (!marcadorCaixao
      || marcadorCaixao.ownerCharacterId !== personagem.id
      || marcadorCaixao.inventoryEntryId !== caixao.id) {
      registrarInconsistenciaVampiricaNaTx(
        tx, campaignId, personagem.id, "marcador_caixao_invalido",
        new Date().toISOString(),
      );
      resultado.bloqueados++;
      continue;
    }
    const noitesNecessarias = duracaoTorporNoites(estado.geracao);
    if (noitesNecessarias === null
      || contarNoitesCompletasDoTorpor(estado.torporInicioMundoMs, mundoMs) < noitesNecessarias) {
      continue;
    }

    if (!personagem.templateVersionId) {
      resultado.bloqueados++;
      continue;
    }
    const [versao] = tx.select({ structure: sheetVersions.structure })
      .from(sheetVersions).where(eq(sheetVersions.id, personagem.templateVersionId))
      .limit(1).all();
    const estrutura = estruturaFichaSchema.safeParse(versao?.structure);
    const regras = carregarRegrasSincrono(tx, campaignId);
    if (!estrutura.success || !regras?.config?.hp) {
      resultado.bloqueados++;
      continue;
    }
    const hpMax = hpMaximo(regras.config.hp, estrutura.data, dados);
    if (hpMax === null || !Number.isFinite(hpMax) || hpMax <= 0) {
      resultado.bloqueados++;
      continue;
    }
    // Ficha sem __hp explícito começa no máximo, como resumoHp/aplicarHp.
    const hpAtual = lerHp(dados) ?? { atual: hpMax, historico: [] };
    if (!Number.isFinite(hpAtual.atual) || hpAtual.atual < 0 || hpAtual.atual > hpMax) {
      resultado.bloqueados++;
      continue;
    }

    let novosDados = { ...dados };
    let hpDestino = hpMax * 0.25;
    if (hpAtual.atual === 0) {
      const reserva = lerSangue(dados);
      if (!reserva.valido || !temFonteSangueElegivelParaDespertar(reserva.estado)) {
        resultado.aguardandoSangue.push(personagem.id);
        continue;
      }
      const consumo = registrarAjusteSangue(dados, {
        personagemId: personagem.id,
        autorId: null,
        autorNome: "Sistema",
        motivo: "Ponto de sangue para despertar do torpor",
        delta: -1,
        consumirFonteElegivel: true,
      });
      if (!consumo.ok) {
        resultado.aguardandoSangue.push(personagem.id);
        continue;
      }
      novosDados = consumo.dados;
      hpDestino = 1;
    }

    const hpBase = lerHp(novosDados) ?? hpAtual;
    const delta = hpDestino - hpBase.atual;
    const agoraIso = new Date().toISOString();
    let hpNovo: EstadoHp = hpBase;
    if (delta !== 0) {
      const aplicado = aplicarHp(hpBase, hpMax, delta, {
        em: agoraIso,
        tipo: delta < 0 ? "ajuste" : "recuperacao",
        quantidade: delta,
        motivo: hpDestino === 1
          ? "Despertar do torpor com 1 ponto de sangue"
          : "Despertar automático do torpor",
        autorId: null,
        autorNome: "Sistema",
      });
      if (aplicado.erro) {
        resultado.bloqueados++;
        continue;
      }
      hpNovo = aplicado.estado;
    }

    const estadoAcordado: EstadoVampiro = {
      ...estado,
      torporIniciadoEm: null,
      torporDentroCaixao: false,
      torporInicioMundoMs: null,
    };
    novosDados = {
      ...novosDados,
      __hp: hpNovo,
      [CHAVE_VAMPIRO]: estadoAcordado,
    };
    const agora = new Date();
    tx.update(characters).set({ data: novosDados, updatedAt: agora })
      .where(eq(characters.id, personagem.id)).run();
    tx.insert(auditLogs).values({
      id: crypto.randomUUID(),
      actorId: null,
      campaignId,
      guildId: null,
      action: "vampiro_torpor_despertado",
      detail: {
        characterId: personagem.id,
        geracao: estado.geracao,
        noitesNecessarias,
        noitesCompletas: contarNoitesCompletasDoTorpor(estado.torporInicioMundoMs, mundoMs),
        mundoMs,
        hpAntes: hpAtual.atual,
        hpDepois: hpDestino,
        consumiuSangue: hpAtual.atual === 0,
      },
      createdAt: agora,
    }).run();
    resultado.despertados.push(personagem.id);
  }
  return resultado;
}

/**
 * Registra uma inconsistência vampírica que exige reconciliação explícita
 * do Mestre. Deduplica por campanha + personagem + motivo para que cada
 * avanço do relógio ou repetição de dano não crie uma linha por tick.
 *
 * Este evento nunca declara destruição nem morte: é apenas trilha privada
 * de integridade para estados em que a regra de caixão não pode decidir.
 */
function registrarInconsistenciaVampiricaNaTx(
  tx: Tx,
  campaignId: string,
  characterId: string,
  motivo: string,
  em: string,
): void {
  const [existente] = tx.select({ id: auditLogs.id }).from(auditLogs).where(and(
    eq(auditLogs.campaignId, campaignId),
    eq(auditLogs.action, "vampiro_estado_inconsistente"),
    sql`json_extract(${auditLogs.detail}, '$.characterId') = ${characterId}`,
    sql`json_extract(${auditLogs.detail}, '$.motivo') = ${motivo}`,
    sql`json_extract(${auditLogs.detail}, '$.status') = 'reconciliacao_mestre_pendente'`,
  )).limit(1).all();
  if (existente) return;

  const instante = new Date(em);
  const createdAt = Number.isFinite(instante.getTime()) ? instante : new Date();
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(),
    actorId: null,
    campaignId,
    guildId: null,
    action: "vampiro_estado_inconsistente",
    detail: {
      characterId,
      motivo,
      status: "reconciliacao_mestre_pendente",
      observadoEm: Number.isFinite(instante.getTime()) ? instante.toISOString() : null,
    },
    createdAt,
  }).run();
}

/** Determina espécie pelo campo/configuração canônicos da ficha. */
export function ehVampiroNaFicha(
  estrutura: EstruturaFicha,
  dados: Record<string, unknown>,
  config: RegrasCampanha["config"]["sangue"] | null | undefined,
): boolean {
  return categoriaEspecieMorte(estrutura, dados, config).categoria === "V";
}

/** Confirma a espécie por estrutura publicada e ruleset da campanha. */
export function ehVampiroNaTx(
  tx: Tx,
  personagem: { id: string; campaignId: string; templateVersionId: string | null },
  dados: Record<string, unknown>,
): boolean {
  // A presença da chave reservada já identifica o vínculo vampírico.
  // Se o conteúdo estiver corrompido (null/primitivo/array), falhar fechado
  // impede que a ausência temporária de ficha/ruleset confirme morte humana.
  if (Object.prototype.hasOwnProperty.call(dados, CHAVE_VAMPIRO)) return true;
  if (!personagem.templateVersionId) return false;
  const [versao] = tx.select({ structure: sheetVersions.structure })
    .from(sheetVersions).where(eq(sheetVersions.id, personagem.templateVersionId))
    .limit(1).all();
  const parse = estruturaFichaSchema.safeParse(versao?.structure);
  if (!parse.success) return false;
  const regras = carregarRegrasSincrono(tx, personagem.campaignId);
  return ehVampiroNaFicha(parse.data, dados, regras?.config.sangue);
}

/**
 * Usa o avaliador de morte existente, mas aplica o requisito adicional
 * aprovado para Vampiros: HP zero só confirma morte quando o caixão
 * pessoal foi destruído intencionalmente e isso está registrado.
 *
 * Falta de metadata, caixão não vinculado, item ausente sem marcação de
 * destruição ou estrutura/configuração não resolvida nunca significam
 * "caixão destruído". Nesses casos, a morte fica pendente.
 */
export function avaliarMorteComRegraDoCaixaoNaTx(
  tx: Tx,
  personagem: { id: string; campaignId: string; templateVersionId: string | null },
  dados: Record<string, unknown>,
  opts: { hpAtual: number | null; em: string; causa?: string | null },
): ResultadoMorte {
  if (!ehVampiroNaTx(tx, personagem, dados)) return avaliarMorte(dados, opts);
  const estado = lerEstadoVampiro(dados);
  if (!estado) {
    if (opts.hpAtual !== null && opts.hpAtual <= 0) {
      registrarInconsistenciaVampiricaNaTx(
        tx,
        personagem.campaignId,
        personagem.id,
        "metadata_vampirica_ausente_ou_invalida",
        opts.em,
      );
    }
    // Metadata ausente/corrompida nunca prova destruição do caixão.
    return { dados, morteNova: null, primeiraMorte: false };
  }
  if (estado.caixaoDestruidoEm) return avaliarMorte(dados, opts);

  if (opts.hpAtual !== null && opts.hpAtual <= 0) {
    const [caixao] = tx.select().from(inventoryEntries).where(and(
      eq(inventoryEntries.id, estado.caixaoInventoryEntryId),
      eq(inventoryEntries.characterId, personagem.id),
    )).limit(1).all();
    if (!caixao) {
      registrarInconsistenciaVampiricaNaTx(
        tx,
        personagem.campaignId,
        personagem.id,
        "item_caixao_vinculado_ausente",
        opts.em,
      );
    } else {
      const marcador = lerMarcadorCaixaoVampirico(caixao.data);
      if (!marcador
        || marcador.ownerCharacterId !== personagem.id
        || marcador.inventoryEntryId !== caixao.id) {
        registrarInconsistenciaVampiricaNaTx(
          tx,
          personagem.campaignId,
          personagem.id,
          "marcador_caixao_invalido",
          opts.em,
        );
      }
    }
  }

  // HP zero com um vínculo válido e caixão íntegro continua pendente; só
  // a destruição explícita e registrada do item autoriza a morte definitiva.
  return { dados, morteNova: null, primeiraMorte: false };
}

/** Valida se inventory_entries.data contém o marcador servidor do caixão. */
export function lerMarcadorCaixaoVampirico(data: unknown): MarcadorCaixaoVampirico | null {
  const bruto = objeto(objeto(data)?.[CHAVE_CAIXAO_VAMPIRICO]);
  if (!bruto) return null;
  const ownerCharacterId = texto(bruto.ownerCharacterId);
  const inventoryEntryId = texto(bruto.inventoryEntryId);
  if (!ownerCharacterId || !inventoryEntryId) return null;
  return { ownerCharacterId, inventoryEntryId };
}

/**
 * Marca destruição do caixão no mesmo TX da exclusão de inventory_entries.
 * Não infere destruição de um registro ausente. O chamador deve excluir
 * a linha do inventário somente depois desta função retornar ok.
 */
export function marcarCaixaoVampiricoDestruidoNaTx(
  tx: Tx,
  opts: { characterId: string; inventoryEntryId: string; actorId: string; em: string },
): { ok: true; personagem: typeof characters.$inferSelect; dados: Record<string, unknown>; jaDestruido: boolean }
  | { ok: false; erro: "caixao_nao_encontrado" | "vinculo_caixao_invalido" } {
  const [personagem] = tx.select().from(characters)
    .where(eq(characters.id, opts.characterId)).limit(1).all();
  if (!personagem) return { ok: false, erro: "caixao_nao_encontrado" };
  const dados = (personagem.data ?? {}) as Record<string, unknown>;
  const estado = lerEstadoVampiro(dados);
  if (!estado || estado.caixaoInventoryEntryId !== opts.inventoryEntryId) {
    return { ok: false, erro: "vinculo_caixao_invalido" };
  }
  if (estado.caixaoDestruidoEm) {
    return { ok: true, personagem, dados, jaDestruido: true };
  }
  const [item] = tx.select().from(inventoryEntries).where(and(
    eq(inventoryEntries.id, opts.inventoryEntryId),
    eq(inventoryEntries.characterId, opts.characterId),
  )).limit(1).all();
  if (!item) return { ok: false, erro: "caixao_nao_encontrado" };
  const marcador = lerMarcadorCaixaoVampirico(item.data);
  if (!marcador || marcador.ownerCharacterId !== opts.characterId
    || marcador.inventoryEntryId !== opts.inventoryEntryId) {
    return { ok: false, erro: "vinculo_caixao_invalido" };
  }
  const novoEstado: EstadoVampiro = {
    ...estado,
    caixaoDestruidoEm: opts.em,
    caixaoDestruidoPor: opts.actorId,
    // Caixão destruído não mantém o vampiro em torpor nem conserva prazo.
    torporIniciadoEm: null,
    torporDentroCaixao: false,
    torporInicioMundoMs: null,
  };
  const novosDados = { ...dados, [CHAVE_VAMPIRO]: novoEstado };
  const em = new Date(opts.em);
  tx.update(characters).set({ data: novosDados, updatedAt: em })
    .where(eq(characters.id, opts.characterId)).run();
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId: opts.actorId,
    campaignId: personagem.campaignId, guildId: null,
    action: "vampiro_caixao_destruido",
    detail: { characterId: opts.characterId, inventoryEntryId: opts.inventoryEntryId, em: opts.em },
    createdAt: em,
  }).run();
  return { ok: true, personagem: { ...personagem, data: novosDados, updatedAt: em }, dados: novosDados, jaDestruido: false };
}


/**
 * Confirma a morte definitiva depois da destruição validada do caixão.
 * Mantém a mesma sequência canônica: epoch __morte, fechamento da janela
 * de necessidades de NPC, notícia de sistema, auditoria e death_occurrences,
 * tudo dentro da transação que também exclui o item-caixão.
 */
export function registrarMorteAposDestruicaoCaixaoNaTx(
  tx: Tx,
  personagem: typeof characters.$inferSelect,
  dadosComCaixaoDestruido: Record<string, unknown>,
  actorId: string,
  em: string,
): { dados: Record<string, unknown>; morteNova: { em: string; causa?: string | null } | null } {
  const morte = avaliarMorteComRegraDoCaixaoNaTx(tx, personagem, dadosComCaixaoDestruido, {
    hpAtual: lerHp(dadosComCaixaoDestruido)?.atual ?? null,
    em,
    causa: "Destruição do caixão pessoal",
  });
  if (!morte.morteNova) return { dados: dadosComCaixaoDestruido, morteNova: null };

  let dadosFinais = morte.dados;
  if (personagem.isNpc === true && !morteVigente((personagem.data ?? {}) as Record<string, unknown>)) {
    const necessidades = materializarNecessidadesPersonagemNaTx(
      tx,
      personagem.campaignId,
      {
        id: personagem.id,
        templateVersionId: personagem.templateVersionId,
        data: dadosFinais,
        currentPlaceId: personagem.currentPlaceId,
      },
      mundoAgoraNaTx(tx, personagem.campaignId),
    );
    if (necessidades) dadosFinais = necessidades.dados;
  }

  // A causa detalhada fica na epoch privada/auditoria. A notícia é pública
  // para a campanha e não pode revelar a existência ou destruição do caixão.
  const noticia = noticiaMorteTexto(personagem.name, null);
  const publicacaoId = crypto.randomUUID();
  const data = new Date(em);
  tx.insert(internetPublicacoes).values({
    id: publicacaoId, campaignId: personagem.campaignId, tipo: "noticia",
    titulo: noticia.titulo, corpo: noticia.corpo, formato: "texto", status: "publicado",
    visibilidade: "campanha", autorModo: "identificado",
    autorContaId: null, origem: "sistema",
    fonteRef: "morte:" + personagem.id, personagemId: personagem.id,
    publicadoEm: data, createdAt: data, updatedAt: data,
  }).run();
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId,
    campaignId: personagem.campaignId, guildId: null,
    action: "personagem_morreu",
    detail: { characterId: personagem.id, publicacaoId, morteEm: morte.morteNova.em, origem: "caixao_vampirico" },
    createdAt: data,
  }).run();
  registrarOcorrenciaMorteNaTx(tx, {
    campaignId: personagem.campaignId,
    vitima: { id: personagem.id, templateVersionId: personagem.templateVersionId, data: dadosFinais },
    morteEm: morte.morteNova.em,
    causa: morte.morteNova.causa ?? null,
    atribuidos: [],
  });
  tx.update(characters).set({ data: dadosFinais, updatedAt: data })
    .where(eq(characters.id, personagem.id)).run();
  processarCascataLinhagemVampiricaNaTx(tx, personagem.id, morte.morteNova.em);
  return { dados: dadosFinais, morteNova: morte.morteNova };
}

/**
 * Encerra em cascata os descendentes diretos/indiretos de um Vampiro
 * cuja morte definitiva já foi confirmada pelo chamador. Usa a mesma
 * epoch __morte, notícia, auditoria e death_occurrences de todo o domínio;
 * não reduz HP nem cria tabela/contador paralelo. A causa pública fica
 * neutra para não revelar linhagem sobrenatural a quem não a conhece.
 *
 * Retorna os IDs novos encerrados. Descendentes já mortos continuam na
 * travessia para que a cascata alcance também a geração abaixo deles.
 */
export function processarCascataLinhagemVampiricaNaTx(
  tx: Tx,
  progenitorCharacterId: string,
  em: string,
): string[] {
  const [progenitor] = tx.select().from(characters)
    .where(eq(characters.id, progenitorCharacterId)).limit(1).all();
  if (!progenitor) return [];
  const estadoProgenitor = lerEstadoVampiro((progenitor.data ?? {}) as Record<string, unknown>);
  if (!estadoProgenitor) return [];

  const personagens = tx.select().from(characters)
    .where(eq(characters.campaignId, progenitor.campaignId)).all();
  const porId = new Map(personagens.map(personagem => [personagem.id, personagem] as const));
  const encerrados: string[] = [];
  for (const filhoId of idsDescendentesLinhagemVampirica(progenitorCharacterId, personagens)) {
      const filho = porId.get(filhoId);
      if (!filho) continue;
      const dadosAntes = (filho.data ?? {}) as Record<string, unknown>;
      if (morteVigente(dadosAntes)) continue;
      // A morte por quebra da linhagem é uma consequência sobrenatural
      // aprovada, não dano físico. Registra-se a epoch canônica sem
      // falsificar o histórico/valor atual de HP do descendente.
      const morte = avaliarMorte(dadosAntes, { hpAtual: 0, em, causa: null });
      if (!morte.morteNova) continue;
      let dadosFinais = morte.dados;
      const estadoVampiricoFilho = lerEstadoVampiro(dadosAntes);
      if (estadoVampiricoFilho) {
        // A morte por quebra da linhagem encerra também o estado físico de
        // torpor; deixar o descendente morto "dentro do caixão" faria cada
        // avanço do relógio registrar uma inconsistência permanente.
        dadosFinais = {
          ...dadosFinais,
          [CHAVE_VAMPIRO]: {
            ...estadoVampiricoFilho,
            torporIniciadoEm: null,
            torporDentroCaixao: false,
            torporInicioMundoMs: null,
          },
        };
      }
      if (filho.isNpc === true) {
        const necessidades = materializarNecessidadesPersonagemNaTx(
          tx, filho.campaignId, {
            id: filho.id,
            templateVersionId: filho.templateVersionId,
            data: dadosFinais,
            currentPlaceId: filho.currentPlaceId,
          },
          mundoAgoraNaTx(tx, filho.campaignId),
        );
        if (necessidades) dadosFinais = necessidades.dados;
      }

      const noticia = noticiaMorteTexto(filho.name, null);
      const publicacaoId = crypto.randomUUID();
      const data = new Date(em);
      tx.insert(internetPublicacoes).values({
        id: publicacaoId, campaignId: filho.campaignId, tipo: "noticia",
        titulo: noticia.titulo, corpo: noticia.corpo, formato: "texto", status: "publicado",
        visibilidade: "campanha", autorModo: "identificado",
        autorContaId: null, origem: "sistema",
        fonteRef: "morte:" + filho.id, personagemId: filho.id,
        publicadoEm: data, createdAt: data, updatedAt: data,
      }).run();
      tx.insert(auditLogs).values({
        id: crypto.randomUUID(), actorId: null,
        campaignId: filho.campaignId, guildId: null,
        action: "vampiro_linhagem_encerrada",
        detail: { progenitorCharacterId, descendantCharacterId: filho.id, publicacaoId, morteEm: em },
        createdAt: data,
      }).run();
      registrarOcorrenciaMorteNaTx(tx, {
        campaignId: filho.campaignId,
        vitima: { id: filho.id, templateVersionId: filho.templateVersionId, data: dadosFinais },
        morteEm: em,
        causa: null,
        atribuidos: [],
      });
      tx.update(characters).set({ data: dadosFinais, updatedAt: data })
        .where(eq(characters.id, filho.id)).run();
      encerrados.push(filho.id);
  }
  return encerrados;
}

/** Retorna descendentes diretos/indiretos em largura, com ordem estável. */
export function idsDescendentesLinhagemVampirica(
  progenitorCharacterId: string,
  personagens: Array<{ id: string; data: unknown }>,
): string[] {
  const filhosPorPai = new Map<string, string[]>();
  for (const candidato of personagens) {
    if (candidato.id === progenitorCharacterId) continue;
    const dados = candidato.data && typeof candidato.data === "object" && !Array.isArray(candidato.data)
      ? candidato.data as Record<string, unknown> : {};
    const estado = lerEstadoVampiro(dados);
    if (!estado?.progenitorCharacterId) continue;
    const lista = filhosPorPai.get(estado.progenitorCharacterId) ?? [];
    lista.push(candidato.id);
    filhosPorPai.set(estado.progenitorCharacterId, lista);
  }

  const visitados = new Set<string>([progenitorCharacterId]);
  const fila = [progenitorCharacterId];
  const resultado: string[] = [];
  while (fila.length) {
    const paiId = fila.shift()!;
    const filhos = (filhosPorPai.get(paiId) ?? []).sort((a, b) => a.localeCompare(b));
    for (const filhoId of filhos) {
      if (visitados.has(filhoId)) continue;
      visitados.add(filhoId);
      fila.push(filhoId);
      resultado.push(filhoId);
    }
  }
  return resultado;
}
