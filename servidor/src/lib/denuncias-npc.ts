// POL-1B: NPC testemunha uma ocorrência pública no local onde está
// e pode relatar somente o que percebeu. Nenhum evento privado/global é
// consultado; memória e denúncia compartilham a tx/savepoint do tick N-VIVO.
import { and, asc, eq, gt, inArray, lte, notExists, or, sql } from "drizzle-orm";
import { denuncias, incidents, npcMemoria } from "../db/schema.js";
import { celularPresenteNaTx } from "./emergencia.js";
import { DenunciaErro, intervaloAntiFloodNaTx, registrarDenunciaNaTx } from "./denuncias.js";
import { registrarMemoriaNpc } from "./npc-memoria.js";
import { entidadesVisiveisNaTx } from "./percepcao.js";
import { TIPOS_INCIDENTE, STATUS_INCIDENTE_ATIVOS } from "./seguranca.js";
import { morteVigente } from "./morte.js";
import { lerHp, resumoVitalidade } from "./vida.js";
import { carregarRegrasSincrono } from "./regras.js";
import type { Tx } from "./titularidade.js";

const MAX_INCIDENTES_OBSERVAVEIS_POR_TICK = 20;

export interface TestemunhaNpc {
  id: string;
  data: unknown;
  currentPlaceId: string | null;
}

export interface ResultadoDenunciaNpc {
  observou: boolean;
  denunciou: boolean;
  motivo: "sem_local" | "sem_ocorrencia" | "sem_canal" | "incapacitado"
    | "ocupado" | "gravidade_baixa" | "anti_flood" | "ja_denunciada"
    | "denuncia_registrada" | "replay";
  incidenteId?: string;
  denunciaId?: string;
}

function objeto(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
}

function requestIdNpc(characterId: string, incidentId: string): string {
  return `npc-pol1b:${characterId}:${incidentId}`;
}

/** O evento é elegível somente se o NPC estiver fisicamente no local
 *  incluído na sua própria projeção de percepção. Lugares vizinhos não
 *  bastam para afirmar que testemunhou a ocorrência. */
export function denunciarOcorrenciaPresenciadaNpcNaTx(
  tx: Tx,
  e: {
    campaignId: string;
    npc: TestemunhaNpc;
    placeId: string | null;
    mundoMs: number;
    podeAgir: boolean;
  },
): ResultadoDenunciaNpc {
  const { campaignId, npc, placeId, mundoMs } = e;
  if (!placeId || npc.currentPlaceId !== placeId) {
    return { observou: false, denunciou: false, motivo: "sem_local" };
  }

  const percepcao = entidadesVisiveisNaTx(tx, {
    campaignId,
    characterId: npc.id,
  });
  if (!percepcao?.proprio || percepcao.proprio.papel !== "npc"
      || percepcao.proprio.placeId !== placeId
      || !percepcao.alcance.includes(placeId)) {
    return { observou: false, denunciou: false, motivo: "sem_local" };
  }

  // O canal só é considerado apto quando o NPC também pode agir.
  // Incapacitados ainda adquirem memória, mas uma ocorrência já conhecida
  // não pode ficar reentrando na fila de relatos pendentes.
  const temTelefone = celularPresenteNaTx(tx, campaignId, npc.id);
  const dados = objeto(npc.data);
  const hp = lerHp(dados);
  const regras = carregarRegrasSincrono(tx, campaignId);
  const vitalidade = regras
    ? resumoVitalidade(regras.config?.vitalidade, dados)
    : null;
  const incapacitado = morteVigente(dados) || (hp !== null && hp.atual <= 0)
    || dados.necessidades_colapso === true || vitalidade?.bloqueiaAcoes === true;
  const temCanalParaAgir = e.podeAgir && temTelefone && !incapacitado;

  // Reproduz exatamente a janela anti-flood do serviço canônico. Enquanto
  // houver denúncia recebida/classificada recente, relatos já memorizados
  // aguardam a janela terminar; fatos ainda não observados continuam
  // adquirindo memória uma única vez, sem martelar o serviço com retries.
  const janelaAntiFloodMs = intervaloAntiFloodNaTx(tx, campaignId);
  const semFloodAtivo = janelaAntiFloodMs <= 0
    ? sql`true`
    : notExists(tx.select({ id: denuncias.id }).from(denuncias).where(and(
      eq(denuncias.campaignId, campaignId),
      eq(denuncias.characterId, npc.id),
      inArray(denuncias.status, ["recebida", "classificada"]),
      gt(denuncias.registradoEmMundoMs, mundoMs - janelaAntiFloodMs),
    )));
  const semMemoria = notExists(tx.select({ id: npcMemoria.id }).from(npcMemoria).where(and(
    eq(npcMemoria.campaignId, campaignId),
    eq(npcMemoria.characterId, npc.id),
    eq(npcMemoria.fonteTipo, "security_incident"),
    eq(npcMemoria.fonteId, incidents.id),
  )));
  const semDenuncia = notExists(tx.select({ id: denuncias.id }).from(denuncias).where(and(
    eq(denuncias.campaignId, campaignId),
    eq(denuncias.characterId, npc.id),
    eq(denuncias.requestId, sql<string>`'npc-pol1b:' || ${npc.id} || ':' || ${incidents.id}`),
  )));
  const relatoPendente = temCanalParaAgir
    ? and(inArray(incidents.gravidade, ["moderada", "grave"]), semDenuncia, semFloodAtivo)
    : sql`false`;

  // Leitura limitada e progressiva: incidentes já conhecidos e já
  // denunciados saem da janela ANTES do LIMIT 20. Assim, registros antigos
  // não ocupam todas as páginas e o 21º+ incidente consegue avançar.
  const incidentes = tx.select({
    id: incidents.id,
    placeId: incidents.placeId,
    tipo: incidents.tipo,
    gravidade: incidents.gravidade,
    abertoMundoMs: incidents.abertoMundoMs,
  }).from(incidents).where(and(
    eq(incidents.campaignId, campaignId),
    eq(incidents.placeId, placeId),
    inArray(incidents.status, [...STATUS_INCIDENTE_ATIVOS]),
    lte(incidents.abertoMundoMs, mundoMs),
    inArray(incidents.tipo, [...TIPOS_INCIDENTE]),
    inArray(incidents.gravidade, ["leve", "moderada", "grave"]),
    or(and(semMemoria, semDenuncia), relatoPendente),
  )).orderBy(asc(incidents.abertoMundoMs), asc(incidents.id))
    .limit(MAX_INCIDENTES_OBSERVAVEIS_POR_TICK).all();

  const incidente = incidentes[0];
  if (!incidente) {
    return { observou: false, denunciou: false, motivo: "sem_ocorrencia" };
  }

  registrarMemoriaNpc(tx, {
    campaignId,
    characterId: npc.id,
    fonteTipo: "security_incident",
    fonteId: incidente.id,
    canal: "presenciou",
    confianca: "certeza",
    adquiridoEm: new Date(),
    visibilidadeFonte: "publica",
  });

  if (incapacitado) {
    return { observou: true, denunciou: false, motivo: "incapacitado", incidenteId: incidente.id };
  }

  // O NPC pode testemunhar e guardar memória sem conseguir comunicar.
  // A única entrada diegética de comunicação automatizada nesta fatia
  // é o telefone físico canônico do Acervo (o mesmo gate do C-V2/911).
  if (!temTelefone) {
    return { observou: true, denunciou: false, motivo: "sem_canal", incidenteId: incidente.id };
  }
  if (!e.podeAgir) {
    return { observou: true, denunciou: false, motivo: "ocupado", incidenteId: incidente.id };
  }
  // Ocorrência leve fica registrada na memória, mas não aciona chamada
  // autônoma; moderada/grave podem gerar relato suplementar.
  if (incidente.gravidade === "leve") {
    return { observou: true, denunciou: false, motivo: "gravidade_baixa", incidenteId: incidente.id };
  }

  const tipo = incidente.tipo;
  const relato = `Observei uma ocorrência ativa do tipo ${tipo} no local onde me encontrava. Não identifiquei responsáveis.`;
  try {
    const resultado = registrarDenunciaNaTx(tx, campaignId, {
      characterId: npc.id,
      relato,
      tipoOcorrencia: tipo,
      localPlaceId: incidente.placeId,
      ocorridoEmMundoMs: incidente.abertoMundoMs,
      anonima: true,
      requestId: requestIdNpc(npc.id, incidente.id),
      actorId: null,
      origemTipo: "npc",
      conhecimentos: {
        fonte: "ocorrencia_publica_presenciada",
        placeId: incidente.placeId,
        tipo,
        gravidade: incidente.gravidade,
        ocorridoEmMundoMs: incidente.abertoMundoMs,
      },
    });
    return {
      observou: true,
      denunciou: !resultado.replay,
      motivo: resultado.replay ? "replay" : "denuncia_registrada",
      incidenteId: incidente.id,
      denunciaId: resultado.denuncia.id,
    };
  } catch (erro) {
    if (erro instanceof DenunciaErro && erro.codigo === "denuncia_flood") {
      return { observou: true, denunciou: false, motivo: "anti_flood", incidenteId: incidente.id };
    }
    throw erro;
  }
}
