// Regeneração natural de Lobisomens — regra aprovada em #522.
// A âncora usa exclusivamente tempo de mundo; o avanço e o HP são
// materializados na mesma transação do relógio, sem catch-up offline.
import { randomInt } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { characters, sheetVersions } from "../db/schema.js";
import { estruturaFichaSchema, type EstruturaFicha } from "./ficha.js";
import { carregarRegrasSincrono } from "./regras.js";
import { categoriaEspecieMorte } from "./mortes.js";
import type { ConfigSangue } from "./sangue.js";
import { aplicarHp, hpMaximo, lerHp, type EstadoHp } from "./vida.js";
import { morteVigente } from "./morte.js";
import type { Tx } from "./titularidade.js";

export const HORA_REGENERACAO_LOBISOMEM_MS = 60 * 60 * 1000;
export const CHAVE_REGENERACAO_LOBISOMEM = "__regeneracaoLobisomem";

type AncoraRegeneracao = { mundoMs: number };

function dadosDe(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : null;
}

function lerAncora(data: Record<string, unknown>): number | null {
  const bruto = data[CHAVE_REGENERACAO_LOBISOMEM];
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) return null;
  const mundoMs = (bruto as Record<string, unknown>).mundoMs;
  return typeof mundoMs === "number" && Number.isSafeInteger(mundoMs) && mundoMs >= 0
    ? mundoMs
    : null;
}

function estruturaNaTx(tx: Tx, templateVersionId: string | null): EstruturaFicha | null {
  if (!templateVersionId) return null;
  const [versao] = tx.select({ structure: sheetVersions.structure })
    .from(sheetVersions)
    .where(eq(sheetVersions.id, templateVersionId))
    .limit(1)
    .all();
  if (!versao?.structure) return null;
  const parsed = estruturaFichaSchema.safeParse(versao.structure);
  return parsed.success ? parsed.data : null;
}

/** Aplica uma rolagem D4 por cada hora completa, sem passar do HP máximo.
 *  A rolagem é injetável para testes; em produção usa crypto.randomInt. */
export function aplicarRegeneracaoLobisomem(
  estado: EstadoHp,
  maximo: number,
  horasCompletas: number,
  sortearD4: () => number = () => randomInt(1, 5),
  em: string = new Date().toISOString(),
): { estado: EstadoHp; curado: number; rolagens: number[] } {
  if (!Number.isFinite(maximo) || maximo <= 0 ||
      !Number.isInteger(horasCompletas) || horasCompletas <= 0 ||
      !Number.isFinite(estado.atual) || estado.atual <= 0 || estado.atual >= maximo) {
    return { estado, curado: 0, rolagens: [] };
  }

  let atual = estado.atual;
  const rolagens: number[] = [];
  for (let hora = 0; hora < horasCompletas && atual < maximo; hora++) {
    const d4 = sortearD4();
    if (!Number.isInteger(d4) || d4 < 1 || d4 > 4) {
      throw new Error("rolagem_d4_invalida");
    }
    rolagens.push(d4);
    atual = Math.min(maximo, atual + d4);
  }

  const curado = atual - estado.atual;
  if (curado <= 0) return { estado, curado: 0, rolagens };
  const aplicado = aplicarHp(estado, maximo, curado, {
    em,
    tipo: "recuperacao",
    motivo: `Regeneração natural de Lobisomem (1D4 por hora): ${rolagens.join(" + ")}`,
    autorId: null,
    autorNome: "Regeneração natural",
  });
  if (aplicado.erro) throw new Error(aplicado.erro);
  return { estado: aplicado.estado, curado: aplicado.estado.atual - estado.atual, rolagens };
}

/**
 * Materializa a regeneração no mesmo avanço transacional do relógio.
 * Cada personagem tem âncora própria; primeira observação começa em
 * mundoAntes (sem conceder cura retroativa anterior à implantação).
 * Personagem morto/HP zero nunca é ressuscitado por regeneração.
 */
export function materializarRegeneracaoLobisomemNaTx(
  tx: Tx,
  campaignId: string,
  mundoAntes: number,
  mundoDepois: number,
  sortearD4: () => number = () => randomInt(1, 5),
): { processados: number; curados: number; rolagens: number } {
  if (!Number.isSafeInteger(mundoAntes) || !Number.isSafeInteger(mundoDepois) ||
      mundoAntes < 0 || mundoDepois < mundoAntes) {
    return { processados: 0, curados: 0, rolagens: 0 };
  }

  const regras = carregarRegrasSincrono(tx, campaignId);
  if (!regras) return { processados: 0, curados: 0, rolagens: 0 };
  const configSangue = (regras.config.sangue ?? null) as ConfigSangue | null;
  const personagens = tx.select().from(characters)
    .where(eq(characters.campaignId, campaignId)).all();
  const estruturas = new Map<string, EstruturaFicha | null>();
  const estruturaDe = (id: string | null) => {
    if (!id) return null;
    if (!estruturas.has(id)) estruturas.set(id, estruturaNaTx(tx, id));
    return estruturas.get(id) ?? null;
  };

  let processados = 0;
  let curados = 0;
  let totalRolagens = 0;
  const em = new Date().toISOString();

  for (const personagem of personagens) {
    const dados = dadosDe(personagem.data);
    if (!dados) continue;
    const temAncora = Object.prototype.hasOwnProperty.call(dados, CHAVE_REGENERACAO_LOBISOMEM);
    const estrutura = estruturaDe(personagem.templateVersionId);
    const categoria = estrutura
      ? categoriaEspecieMorte(estrutura, dados, configSangue).categoria
      : null;

    // Se deixou de ser Lobisomem ou sua espécie não pode ser resolvida,
    // descarta a âncora antiga para não acumular horas fora da espécie.
    if (categoria !== "L") {
      if (temAncora) {
        const novosDados = { ...dados };
        delete novosDados[CHAVE_REGENERACAO_LOBISOMEM];
        tx.update(characters).set({ data: novosDados, updatedAt: new Date() })
          .where(and(eq(characters.id, personagem.id), eq(characters.campaignId, campaignId))).run();
        processados++;
      }
      continue;
    }

    const ancoraSalva = lerAncora(dados);
    // Chave ausente: começa no início deste avanço, sem backfill.
    // Chave corrompida/futura: reancora no fim e não credita intervalo
    // cujo histórico não pode ser comprovado.
    const ancora = ancoraSalva !== null
      ? (ancoraSalva <= mundoDepois ? ancoraSalva : mundoDepois)
      : (temAncora ? mundoDepois : mundoAntes);
    const horasCompletas = Math.max(0, Math.floor((mundoDepois - ancora) / HORA_REGENERACAO_LOBISOMEM_MS));
    const proximaAncora = ancora + horasCompletas * HORA_REGENERACAO_LOBISOMEM_MS;
    const novosDados: Record<string, unknown> = { ...dados };
    let curado = 0;
    let rolagens = 0;

    const hpConfig = regras.config.hp;
    const hpAtual = lerHp(dados);
    const maximo = estrutura && hpConfig?.habilitado
      ? hpMaximo(hpConfig, estrutura, dados)
      : null;
    const estaMorto = morteVigente(dados) !== null;

    if (horasCompletas > 0 && hpAtual && maximo !== null && !estaMorto && hpAtual.atual > 0) {
      const resultado = aplicarRegeneracaoLobisomem(hpAtual, maximo, horasCompletas, sortearD4, em);
      if (resultado.curado > 0) {
        novosDados.__hp = resultado.estado;
        curado = resultado.curado;
        rolagens = resultado.rolagens.length;
      }
    }

    novosDados[CHAVE_REGENERACAO_LOBISOMEM] = {
      mundoMs: proximaAncora,
    } satisfies AncoraRegeneracao;

    const ancoraMudou = ancoraSalva !== proximaAncora;
    if (curado > 0 || ancoraMudou || !temAncora) {
      tx.update(characters).set({ data: novosDados, updatedAt: new Date() })
        .where(and(eq(characters.id, personagem.id), eq(characters.campaignId, campaignId))).run();
      processados++;
    }
    if (curado > 0) curados++;
    totalRolagens += rolagens;
  }

  return { processados, curados, rolagens: totalRolagens };
}
