// Estado reservado da ficha; o caixão ativo é sempre uma entrada de inventário.
import { and, eq, sql } from "drizzle-orm";
import { auditLogs, characters, equipmentEntries, inventoryEntries, internetPublicacoes } from "../db/schema.js";
import type { Tx } from "./folha.js";
import { avaliarMorte, morteVigente, noticiaMorteTexto, type EpochMorte } from "./morte.js";
import { categoriaEspecieMorte, configSangueNaTx, estruturaNaTx, registrarOcorrenciaMorteNaTx,
  type EntradaOcorrenciaMorte } from "./mortes.js";
import { carregarRegrasSincrono } from "./regras.js";
import { mundoAgoraNaTx, noiteMundo, proximaNoiteMundo } from "./relogio-mundo.js";
import { aplicarHp, CHAVE_HP, hpMaximo, lerHp } from "./vida.js";

export const CHAVE_VAMPIRO = "__vampiro";
type Personagem = typeof characters.$inferSelect;
type Dados = Record<string, unknown>;
type Atribuidos = EntradaOcorrenciaMorte["atribuidos"];
interface Vampiro {
  linhagem?: { progenitorId: string | null; geracao: number };
  caixao?: { itemId: string; destruidoEm?: string };
  queda?: { em: string; causa: string | null; retornoMundoMs: number; atribuidos?: Atribuidos };
  definitiva?: { em: string; raizId: string };
}
type Evento = { agora: Date; actorId: string | null; causa?: string | null; atribuidos?: Atribuidos; origem?: string };

function dadosFicha(dados: unknown): Dados {
  return dados && typeof dados === "object" && !Array.isArray(dados) ? dados as Dados : {};
}

export function lerVampiro(dados: unknown): Vampiro {
  return (dadosFicha(dados)[CHAVE_VAMPIRO] as Vampiro | undefined) ?? {};
}

export function vampiroNaTx(tx: Tx, p: Personagem, dados = dadosFicha(p.data)): boolean {
  if (dados[CHAVE_VAMPIRO]) return true;
  const estrutura = estruturaNaTx(tx, p.templateVersionId);
  return !!estrutura && categoriaEspecieMorte(estrutura, dados, configSangueNaTx(tx, p.campaignId)).categoria === "V";
}

function auditar(tx: Tx, p: Personagem, evento: Evento, action: string, detail: Dados) {
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), campaignId: p.campaignId, actorId: evento.actorId,
    createdAt: evento.agora, action, detail: { characterId: p.id, ...detail },
  }).run();
}

export function publicarMorteNaTx(tx: Tx, p: Personagem, morte: EpochMorte, evento: Evento, extra: Dados = {}) {
  const id = crypto.randomUUID();
  tx.insert(internetPublicacoes).values({
    id, campaignId: p.campaignId, tipo: "noticia",
    ...noticiaMorteTexto(p.name, morte.causa ?? null), formato: "texto", status: "publicado",
    visibilidade: "campanha", autorModo: "identificado",
    origem: "sistema", fonteRef: `morte:${p.id}`, personagemId: p.id,
    publicadoEm: evento.agora, createdAt: evento.agora, updatedAt: evento.agora,
  }).run();
  auditar(tx, p, evento, "personagem_morreu", {
    publicacaoId: id, morteEm: morte.em, ...(evento.origem ? { origem: evento.origem } : {}), ...extra,
  });
}

function salvar(tx: Tx, p: Personagem, dados: Dados, agora: Date) {
  tx.update(characters).set({ data: dados, updatedAt: agora }).where(eq(characters.id, p.id)).run();
}

function itemProprio(tx: Tx, p: Personagem, id: string) {
  return tx.select().from(inventoryEntries).where(and(eq(inventoryEntries.id, id),
    eq(inventoryEntries.characterId, p.id), eq(inventoryEntries.quantity, 1),
    sql`json_extract(${inventoryEntries.data}, '$.regra.kind') = 'item'`,
    sql`json_extract(${inventoryEntries.data}, '$.regra.key') = 'caixao_pessoal'`,
  )).get();
}

export function bloqueioRecuperacaoVampiroNaTx(tx: Tx, p: Personagem): string | null {
  if (lerVampiro(p.data).definitiva) return "morte_vampirica_definitiva";
  if (lerHp(dadosFicha(p.data))?.atual === 0 && !morteVigente(dadosFicha(p.data)) && vampiroNaTx(tx, p)) {
    return "use_retorno_noturno";
  }
  return null;
}

/** Avalia e registra a morte na mesma tx do escritor de HP ou da destruição. */
export function avaliarMortePersonagemNaTx(tx: Tx, p: Personagem, dados: Dados, evento: Evento) {
  const em = evento.agora.toISOString();
  const hpAtual = lerHp(dados)?.atual ?? null;
  const v = lerVampiro(dados);
  const alterados: string[] = [];
  let morteNova: EpochMorte | null = null;
  const registrar = (alvo: Personagem, d: Dados, causa: string | null, atribuidos: Atribuidos, raizId?: string) => {
    const r = avaliarMorte(d, { hpAtual: raizId ? 0 : lerHp(d)?.atual ?? null, em, causa });
    if (r.morteNova) {
      registrarOcorrenciaMorteNaTx(tx, {
        campaignId: p.campaignId, vitima: { ...alvo, data: r.dados },
        morteEm: em, causa, atribuidos,
      });
      publicarMorteNaTx(tx, alvo, r.morteNova, evento, raizId ? { raizLinhagemId: raizId } : {});
    }
    return r;
  };
  if (hpAtual === null || hpAtual > 0) return { dados, morteNova, alterados };
  if (!vampiroNaTx(tx, p, dados)) {
    const r = registrar(p, dados, evento.causa ?? null, evento.atribuidos);
    return { dados: r.dados, morteNova: r.morteNova, alterados };
  }
  if (v.definitiva) return { dados, morteNova, alterados };
  if (!v.caixao?.destruidoEm) {
    if (!v.queda && !morteVigente(dados)) {
      const mundo = mundoAgoraNaTx(tx, p.campaignId, evento.agora.getTime());
      dados = { ...dados, [CHAVE_VAMPIRO]: { ...v, queda: {
        em, causa: evento.causa ?? null, atribuidos: evento.atribuidos, retornoMundoMs: proximaNoiteMundo(mundo).inicio,
      } } };
    }
    return { dados, morteNova, alterados };
  }

  const causa = v.queda?.causa ?? evento.causa ?? "Destruição do caixão pessoal";
  const encerrar = (alvo: Personagem, d: Dados, causaMorte: string, atribuidos?: Atribuidos) => {
    const estado = lerVampiro(d);
    if (estado.definitiva) return { dados: d, morteNova: null };
    const { queda: _queda, ...resto } = estado;
    const definitivo = { ...d, [CHAVE_VAMPIRO]: { ...resto, definitiva: { em, raizId: p.id } } };
    const r = registrar(alvo, definitivo, causaMorte, atribuidos, p.id);
    if (!r.morteNova) {
      auditar(tx, alvo, evento, "vampiro.morte_definitiva", { raizLinhagemId: p.id, morteEm: morteVigente(d)?.em ?? null });
    }
    alterados.push(alvo.id);
    return r;
  };
  const raiz = encerrar(p, dados, causa, v.queda?.atribuidos ?? evento.atribuidos);
  if (v.linhagem) {
    const filhos = new Map<string, Personagem[]>();
    const fichas = tx.select().from(characters).where(and(eq(characters.campaignId, p.campaignId),
      sql`json_extract(${characters.data}, '$.__vampiro.linhagem.progenitorId') IS NOT NULL`)).all();
    for (const filho of fichas) {
      const pai = lerVampiro(filho.data).linhagem?.progenitorId;
      if (!pai) continue;
      const lista = filhos.get(pai) ?? [];
      lista.push(filho);
      filhos.set(pai, lista);
    }
    const fila = [p.id];
    const visitados = new Set(fila);
    for (let i = 0; i < fila.length; i++) {
      for (const filho of filhos.get(fila[i]) ?? []) {
        if (visitados.has(filho.id)) continue;
        visitados.add(filho.id);
        fila.push(filho.id);
        const d = dadosFicha(filho.data);
        if (lerVampiro(d).definitiva) continue;
        const hp = lerHp(d);
        const motivo = "Morte definitiva na linhagem vampírica";
        const zero = hp?.atual === 0 ? hp : aplicarHp(hp, hp?.atual ?? 0, -(hp?.atual ?? 0), {
          em, tipo: "ajuste", motivo, autorId: evento.actorId, autorNome: null,
        }).estado;
        // O algoz declarado na raiz não é atribuído automaticamente aos descendentes.
        const r = encerrar(filho, { ...d, [CHAVE_HP]: zero }, motivo);
        salvar(tx, filho, r.dados, evento.agora);
      }
    }
  }
  return { dados: raiz.dados, morteNova: raiz.morteNova, alterados };
}

export type AcaoVampiro =
  | { acao: "linhagem"; progenitorId: string | null }
  | { acao: "vincular-caixao" | "destruir-caixao"; itemId: string }
  | { acao: "retorno-noturno"; hp: number; quedaEm: string };

export function cicloVampiroNaTx(tx: Tx, campaignId: string, characterId: string, acao: AcaoVampiro, evento: Evento) {
  const buscar = (id: string) => tx.select().from(characters).where(and(eq(characters.campaignId, campaignId),
    eq(characters.id, id))).get();
  const p = buscar(characterId);
  const falha = (erro: string) => ({ erro } as const);
  if (!p) return falha("personagem_inexistente");
  if (!vampiroNaTx(tx, p)) return falha("especie_nao_vampirica");
  const dados = dadosFicha(p.data);
  const v = lerVampiro(dados);
  const em = evento.agora.toISOString();
  let alterados = [p.id];
  const resultado = (estado: Vampiro, ids: string[] = []) => ({ estado, alterados: ids });
  // Replay de comandos bem sucedidos não deixa novas entradas.
  if (acao.acao === "linhagem" && v.linhagem?.progenitorId === acao.progenitorId) return resultado(v);
  if (acao.acao === "vincular-caixao" && v.caixao?.itemId === acao.itemId && !v.caixao.destruidoEm
    && itemProprio(tx, p, acao.itemId)) return resultado(v);
  if (acao.acao === "destruir-caixao" && v.caixao?.itemId === acao.itemId && v.caixao.destruidoEm) return resultado(v);
  if (v.definitiva || p.status === "arquivado") return falha("vampiro_indisponivel");

  const novo = { ...v };
  let d = dados;
  let detail: Dados = {};
  switch (acao.acao) {
    case "linhagem": {
      if (v.linhagem) return falha("linhagem_ja_definida");
      const pai = acao.progenitorId === null ? null : buscar(acao.progenitorId);
      const paiV = lerVampiro(pai?.data);
      if (acao.progenitorId !== null) {
        if (!pai || pai.id === p.id || !paiV.linhagem || paiV.definitiva || morteVigente(dadosFicha(pai.data))) {
          return falha("progenitor_invalido");
        }
      } else if (tx.select({ id: characters.id }).from(characters).where(and(
        eq(characters.campaignId, campaignId),
        sql`json_extract(${characters.data}, '$.__vampiro.linhagem.geracao') = 1`,
      )).get()) {
        return falha("cain_ja_definido");
      }
      novo.linhagem = { progenitorId: acao.progenitorId, geracao: (paiV.linhagem?.geracao ?? 0) + 1 };
      detail = novo.linhagem;
      break;
    }
    case "vincular-caixao":
      if (v.caixao) return falha("caixao_ja_vinculado");
      if (!itemProprio(tx, p, acao.itemId)) return falha("caixao_proprio_invalido");
      novo.caixao = { itemId: acao.itemId };
      detail = novo.caixao;
      break;
    case "destruir-caixao": {
      const item = v.caixao?.itemId === acao.itemId ? itemProprio(tx, p, acao.itemId) : null;
      if (!item) return falha("caixao_proprio_invalido");
      const equipado = tx.select({ id: equipmentEntries.id }).from(equipmentEntries).where(and(
        eq(equipmentEntries.characterId, p.id),
        sql`json_extract(${equipmentEntries.data}, '$.inventoryEntryId') = ${acao.itemId}`,
      )).get();
      if (equipado || (item.data as Dados | null)?.equipped === true) return falha("caixao_equipado");
      tx.delete(inventoryEntries).where(eq(inventoryEntries.id, acao.itemId)).run();
      novo.caixao = { itemId: acao.itemId, destruidoEm: em };
      detail = { ...novo.caixao, nomeItem: item.name, localizacao: item.location };
      break;
    }
    case "retorno-noturno": {
      const hp = lerHp(dados);
      if (!v.queda || v.queda.em !== acao.quedaEm || hp?.atual !== 0 || morteVigente(dados)) return falha("sem_queda_vampirica");
      if (!v.caixao || v.caixao.destruidoEm || !itemProprio(tx, p, v.caixao.itemId)) return falha("caixao_proprio_invalido");
      const mundo = mundoAgoraNaTx(tx, campaignId, evento.agora.getTime());
      const janela = noiteMundo(v.queda.retornoMundoMs);
      if (mundo < janela.inicio || mundo >= janela.fim) return falha("retorno_fora_da_noite");
      const cfg = carregarRegrasSincrono(tx, campaignId)?.config.hp;
      const estrutura = estruturaNaTx(tx, p.templateVersionId);
      const max = cfg && estrutura ? hpMaximo(cfg, estrutura, dados) : null;
      if (max === null || !Number.isFinite(acao.hp) || acao.hp <= 0 || acao.hp > max) return falha("hp_retorno_invalido");
      d = { ...dados, [CHAVE_HP]: aplicarHp(hp, max, acao.hp, {
        em, tipo: "recuperacao", motivo: "Retorno noturno", autorId: evento.actorId, autorNome: null,
      }).estado };
      detail = { quedaEm: v.queda.em, hp: acao.hp };
      delete novo.queda;
      break;
    }
  }
  d = { ...d, [CHAVE_VAMPIRO]: novo };
  if (acao.acao === "destruir-caixao" || acao.acao === "vincular-caixao") {
    const r = avaliarMortePersonagemNaTx(tx, p, d, evento);
    d = r.dados;
    alterados = [...new Set([...alterados, ...r.alterados])];
  }
  salvar(tx, p, d, evento.agora);
  auditar(tx, p, evento, `vampiro.${acao.acao}`, detail);
  return resultado(lerVampiro(d), alterados);
}
