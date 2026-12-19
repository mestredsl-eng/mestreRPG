// Combate C2 (#522): aplicação de dano resolvido pelo encontro sobre
// o caminho canônico de vida — MESMA sequência do PATCH /hp de
// personagens.ts: aplicarHp → conversão de ferimento → avaliarMorte
// → notícia de sistema + ocorrência de contadores, tudo na tx do
// ataque. Extraído para lib para o combate não duplicar a orquestração
// nem criar motor paralelo (vida.ts/morte.ts/mortes.ts intactos).
import { eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { auditLogs, characters, internetPublicacoes, sheetVersions } from "../db/schema.js";
import { estruturaFichaSchema, type EstruturaFicha } from "./ficha.js";
import { carregarRegrasSincrono } from "./regras.js";
import {
  aplicarHp, hpMaximo, lerHp, lerVitalidade, nivelExigidoPorHp,
  resumoVitalidade, CHAVE_HP, CHAVE_VITALIDADE,
} from "./vida.js";
import { morteVigente, noticiaMorteTexto } from "./morte.js";
import {
  avaliarMorteComRegraDoCaixaoNaTx,
  processarCascataLinhagemVampiricaNaTx,
  podeSofrerDanoDuranteTorpor,
  type NaturezaDanoEspecial,
} from "./vampiros.js";
import { materializarNecessidadesPersonagemNaTx } from "./necessidades.js";
import { mundoAgoraNaTx } from "./relogio-mundo-tx.js";
import { registrarOcorrenciaMorteNaTx } from "./mortes.js";

const db = getDb();
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface ResultadoDanoCombate {
  ok: boolean;
  erro?: "personagem_inexistente" | "sem_hp" | "hp_erro" | "torpor_protegido";
  detalheHp?: string;
  hp?: unknown;
  deltaHp?: number;
  vitalidade?: unknown;
  ferimento?: { de: number; para: number };
  morteNova?: { em: string; causa?: string | null } | null;
}

function registrarNoticiaMorteCombateTx(
  tx: Tx, cid: string, characterId: string, nome: string,
  morte: { em: string; causa?: string | null }, actorId: string | null,
) {
  const { titulo, corpo } = noticiaMorteTexto(nome, morte.causa ?? null);
  const pubId = crypto.randomUUID();
  const agora = new Date();
  tx.insert(internetPublicacoes).values({
    id: pubId, campaignId: cid, tipo: "noticia",
    titulo, corpo, formato: "texto", status: "publicado",
    visibilidade: "campanha", autorModo: "identificado",
    autorContaId: null, origem: "sistema",
    fonteRef: `morte:${characterId}`, personagemId: characterId,
    publicadoEm: agora, createdAt: agora, updatedAt: agora,
  }).run();
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId, campaignId: cid, guildId: null,
    action: "personagem_morreu",
    detail: { characterId, publicacaoId: pubId, morteEm: morte.em, origem: "combate" },
    createdAt: agora,
  }).run();
}

/** Aplica `delta` (negativo = dano) no HP do personagem DENTRO da tx.
 *  Espelha o bloco do PATCH /hp: histórico, conversão de ferimento,
 *  avaliarMorte, notícia + ocorrência de contadores. Mortos por
 *  combate usam o avaliador único — nenhuma regra paralela. */
export function aplicarDanoCombateNaTx(tx: Tx, e: {
  campaignId: string;
  characterId: string;
  delta: number; // já sinalizado (dano < 0)
  motivo: string;
  naturezaDanoEspecial?: NaturezaDanoEspecial | null;
  autorId: string | null;
  autorNome?: string | null;
}): ResultadoDanoCombate {
  const [atual] = tx.select().from(characters)
    .where(eq(characters.id, e.characterId)).limit(1).all();
  if (!atual || atual.campaignId !== e.campaignId) {
    return { ok: false, erro: "personagem_inexistente" };
  }
  const [ver] = atual.templateVersionId
    ? tx.select({ structure: sheetVersions.structure })
        .from(sheetVersions).where(eq(sheetVersions.id, atual.templateVersionId)).limit(1).all()
    : [undefined];
  const parse = estruturaFichaSchema.safeParse(ver?.structure ?? {});
  const estrutura: EstruturaFicha | null = parse.success ? parse.data : null;
  if (!estrutura) return { ok: false, erro: "sem_hp", detalheHp: "estrutura_indisponivel" };

  const regras = carregarRegrasSincrono(tx, e.campaignId);
  const cfg = regras?.config ?? null;
  if (!cfg) return { ok: false, erro: "sem_hp", detalheHp: "regras_indisponiveis" };

  const agora = new Date();
  const dadosTx = (atual.data ?? {}) as Record<string, unknown>;
  if (e.delta < 0 && !podeSofrerDanoDuranteTorpor(dadosTx, e.naturezaDanoEspecial)) {
    return { ok: false, erro: "torpor_protegido", detalheHp: "somente_dano_especial_afeta_vampiro_em_torpor" };
  }
  const maxTx = hpMaximo(cfg.hp, estrutura, dadosTx);
  if (maxTx === null) return { ok: false, erro: "sem_hp", detalheHp: "hp_maximo_indisponivel" };

  const estado = lerHp(dadosTx);
  const { estado: novo, erro } = aplicarHp(estado, maxTx, e.delta, {
    em: agora.toISOString(),
    tipo: e.delta < 0 ? "dano" : "recuperacao",
    motivo: e.motivo,
    autorId: e.autorId,
    autorNome: e.autorNome ?? null,
  });
  if (erro) return { ok: false, erro: "hp_erro", detalheHp: erro };

  const deltaEfetivo = novo.atual - (estado?.atual ?? maxTx);
  let novosDados: Record<string, unknown> = { ...dadosTx, [CHAVE_HP]: novo };
  let vitalidadeNova: unknown;
  let ferimento: { de: number; para: number } | undefined;
  if (deltaEfetivo < 0) {
    const conv = cfg.conversaoFerimento;
    const cfgVit = cfg.vitalidade;
    const totalNiveis = cfgVit?.niveis?.length ?? 0;
    if (conv?.habilitada && totalNiveis > 0) {
      const pctHp = maxTx > 0 ? (novo.atual / maxTx) * 100 : 0;
      const exigido = nivelExigidoPorHp(conv, pctHp);
      if (exigido !== null) {
        const vitAnt = lerVitalidade(dadosTx);
        const nivelBase = Math.min(vitAnt.nivel, totalNiveis - 1);
        const nivelNovo = Math.min(exigido, totalNiveis - 1);
        if (nivelNovo > nivelBase) {
          const estadoVit = {
            ...vitAnt,
            nivel: nivelNovo,
            alteradoEm: agora.toISOString(),
            alteradoPor: e.autorId,
            historico: [
              ...(vitAnt.historico ?? []),
              {
                em: agora.toISOString(),
                nivelAnterior: nivelBase,
                nivelNovo,
                motivo: `Ferimento por dano de ${Math.abs(deltaEfetivo)} HP`,
                autorId: e.autorId,
                autorNome: e.autorNome ?? null,
                origem: "conversao-ferimento" as const,
                limiares: conv.limiares,
              },
            ].slice(-100),
          };
          novosDados = { ...novosDados, [CHAVE_VITALIDADE]: estadoVit };
          vitalidadeNova = resumoVitalidade(cfgVit, novosDados);
          ferimento = { de: nivelBase, para: nivelNovo };
        }
      }
    }
  }

  // Avaliador único de morte — mesma regra do PATCH /hp.
  const morte = avaliarMorteComRegraDoCaixaoNaTx(tx, atual, novosDados, {
    hpAtual: lerHp(novosDados)?.atual ?? null,
    em: agora.toISOString(),
    causa: e.motivo,
  });
  // Persiste também metadata de torpor quando não há morte definitiva.
  novosDados = morte.dados;
  let morteNova: { em: string; causa?: string | null } | null = null;
  if (morte.morteNova) {
    novosDados = morte.dados;
    morteNova = morte.morteNova;
    // O NPC morto não voltará a entrar na fila orçamentada. Antes de
    // registrar a morte, fecha sua janela de necessidades dentro desta tx
    // para preservar um eventual evento de colapso ocorrido fora da fatia.
    if (atual.isNpc === true && !morteVigente(dadosTx)) {
      const necessidades = materializarNecessidadesPersonagemNaTx(
        tx,
        e.campaignId,
        {
          id: atual.id,
          templateVersionId: atual.templateVersionId,
          data: novosDados,
          currentPlaceId: atual.currentPlaceId,
        },
        mundoAgoraNaTx(tx, e.campaignId),
      );
      if (necessidades) novosDados = necessidades.dados;
    }
    registrarNoticiaMorteCombateTx(tx, e.campaignId, e.characterId, atual.name, morte.morteNova, e.autorId);
    registrarOcorrenciaMorteNaTx(tx, {
      campaignId: e.campaignId,
      vitima: { id: e.characterId, templateVersionId: atual.templateVersionId, data: novosDados },
      morteEm: morte.morteNova.em,
      causa: morte.morteNova.causa ?? null,
      atribuidos: [],
    });
    processarCascataLinhagemVampiricaNaTx(tx, e.characterId, morte.morteNova.em);
  }

  tx.update(characters).set({ data: novosDados, updatedAt: agora })
    .where(eq(characters.id, e.characterId)).run();
  return {
    ok: true,
    hp: novo, deltaHp: deltaEfetivo, vitalidade: vitalidadeNova,
    ferimento, morteNova,
  };
}
