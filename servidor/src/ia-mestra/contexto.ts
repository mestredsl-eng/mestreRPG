import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  campaigns, sessions, chatMessages, ruleSets, ruleDefinitions,
  characters, npcMemoria, iaNarrativeItems, campaignRuleBooks, ruleBooks,
} from "../db/schema.js";
import type { EntradaGeracao } from "./contratos.js";
import { recuperarConhecimentoAcervo } from "./conhecimento.js";

const db = getDb();

export class ErroContextoIA extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = "ErroContextoIA";
  }
}

function limitar(texto: string | null | undefined, limite: number): string {
  return (texto ?? "").slice(0, limite);
}

export async function montarContextoMestre(campaignId: string, userId: string, input: EntradaGeracao) {
  const [campaign] = await db.select({
    id: campaigns.id,
    name: campaigns.name,
    system: campaigns.system,
    description: campaigns.description,
    summary: campaigns.summary,
  }).from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);

  if (!campaign) throw new ErroContextoIA(404, "Campanha não encontrada.");

  const sistema = (campaign.system ?? "").toLocaleLowerCase("pt-BR");
  const campanhaVampiro = /vampir|vampire|máscara|mascara/.test(sistema);
  const campanhaLobisomem = /lobisomem|werewolf/.test(sistema);
  if (campanhaVampiro && input.universe !== "vampire_the_masquerade") {
    throw new ErroContextoIA(409, "Esta campanha usa Vampiro. Selecione o universo Vampire: The Masquerade e uma edição compatível.");
  }
  if (campanhaLobisomem && input.universe !== "werewolf_the_apocalypse") {
    throw new ErroContextoIA(409, "Esta campanha usa Lobisomem. Selecione Werewolf: The Apocalypse e uma edição compatível.");
  }
  if (input.universe === "vampire_the_masquerade" && campanhaLobisomem) {
    throw new ErroContextoIA(409, "Não é permitido misturar Vampiro e Lobisomem nesta campanha.");
  }
  if (input.universe === "werewolf_the_apocalypse" && campanhaVampiro) {
    throw new ErroContextoIA(409, "Não é permitido misturar Lobisomem e Vampiro nesta campanha.");
  }

  let session: { id: string; number: number; name: string | null; summary: string | null; status: string } | null = null;
  if (input.sessionId) {
    const [found] = await db.select({
      id: sessions.id, number: sessions.number, name: sessions.name,
      summary: sessions.summary, status: sessions.status,
    }).from(sessions).where(and(
      eq(sessions.id, input.sessionId),
      eq(sessions.campaignId, campaignId),
    )).limit(1);
    if (!found) throw new ErroContextoIA(404, "A sessão informada não pertence a esta campanha.");
    session = found;
  }

  let character: { id: string; name: string } | null = null;
  let npcKnowledgeSources: {
    fonteTipo: string; fonteId: string; canal: string; confianca: string; adquiridoEm: Date;
  }[] = [];
  if (input.characterId) {
    const [found] = await db.select({
      id: characters.id, name: characters.name,
    }).from(characters).where(and(
      eq(characters.id, input.characterId),
      eq(characters.campaignId, campaignId),
      eq(characters.isNpc, true),
    )).limit(1);
    if (!found) throw new ErroContextoIA(404, "NPC não encontrado nesta campanha.");
    character = found;

    // Reutiliza a proveniência da memória de NPC existente. Os identificadores
    // de fonte não autorizam presumir conteúdo que não foi recuperado.
    npcKnowledgeSources = await db.select({
      fonteTipo: npcMemoria.fonteTipo,
      fonteId: npcMemoria.fonteId,
      canal: npcMemoria.canal,
      confianca: npcMemoria.confianca,
      adquiridoEm: npcMemoria.adquiridoEm,
    }).from(npcMemoria).where(and(
      eq(npcMemoria.campaignId, campaignId),
      eq(npcMemoria.characterId, found.id),
      isNull(npcMemoria.desatualizadoEm),
    )).orderBy(desc(npcMemoria.adquiridoEm)).limit(30);
  }

  // A geração geral é Mestre-only e pode usar contexto reservado após consentimento.
  // No modo NPC, contexto do Mestre não é conhecimento do personagem: não carregamos
  // histórico de chat, resumos, memórias narrativas privadas nem regras personalizadas.
  const mensagens = input.mode === "npc" ? [] : await db.select({
    kind: chatMessages.kind,
    content: chatMessages.content,
    visibility: chatMessages.visibility,
    createdAt: chatMessages.createdAt,
  }).from(chatMessages).where(input.sessionId
    ? and(
      eq(chatMessages.campaignId, campaignId),
      eq(chatMessages.sessionId, input.sessionId),
      inArray(chatMessages.visibility, ["publica", "sistema", "mestre"]),
    )
    : and(
      eq(chatMessages.campaignId, campaignId),
      inArray(chatMessages.visibility, ["publica", "sistema", "mestre"]),
    )
  ).orderBy(desc(chatMessages.createdAt)).limit(20);

  const activeRules = input.mode === "npc" ? null : (await db.select({
    id: ruleSets.id, name: ruleSets.name, version: ruleSets.version,
  }).from(ruleSets).where(and(
    eq(ruleSets.campaignId, campaignId),
    eq(ruleSets.isActive, true),
  )).limit(1))[0] ?? null;

  // O contexto da IA usa os snapshots dos livros realmente aplicados à campanha,
  // não o conteúdo global atual do Acervo. Isso preserva a versão que o Mestre aplicou.
  const vinculosAcervo = input.mode === "npc" ? [] : await db.select({
    titulo: ruleBooks.titulo,
    sistema: ruleBooks.sistema,
    edicao: ruleBooks.edicao,
    versaoAplicada: campaignRuleBooks.appliedVersion,
    snapshot: campaignRuleBooks.snapshot,
  }).from(campaignRuleBooks)
    .innerJoin(ruleBooks, eq(campaignRuleBooks.bookId, ruleBooks.id))
    .where(eq(campaignRuleBooks.campaignId, campaignId));

  const conhecimentoAcervo = recuperarConhecimentoAcervo(
    vinculosAcervo,
    input.universe,
    input.edition,
    input.prompt,
    { limiteItens: 24, limiteCaracteres: 5200 },
  );

  const definitions = activeRules
    ? await db.select({
      kind: ruleDefinitions.kind,
      key: ruleDefinitions.key,
      name: ruleDefinitions.name,
      category: ruleDefinitions.category,
      definition: ruleDefinitions.definition,
    }).from(ruleDefinitions).where(eq(ruleDefinitions.ruleSetId, activeRules.id)).limit(40)
    : [];

  const memories = input.mode === "npc" ? [] : await db.select({
    title: iaNarrativeItems.title,
    content: iaNarrativeItems.content,
    universe: iaNarrativeItems.universe,
    edition: iaNarrativeItems.edition,
  }).from(iaNarrativeItems).where(and(
    eq(iaNarrativeItems.campaignId, campaignId),
    eq(iaNarrativeItems.ownerId, userId),
    eq(iaNarrativeItems.kind, "memoria"),
    eq(iaNarrativeItems.status, "aprovado"),
  )).orderBy(desc(iaNarrativeItems.updatedAt)).limit(12);

  const regrasCompactas = definitions.map((item) => ({
    tipo: item.kind,
    chave: item.key,
    nome: item.name,
    categoria: item.category,
    definicao: limitar(JSON.stringify(item.definition ?? {}), 700),
  }));
  const mensagensCompactas = mensagens.reverse().map((item) => ({
    tipo: item.kind,
    visibilidade: item.visibility,
    texto: limitar(item.content, 1400),
    data: item.createdAt.toISOString(),
  }));
  const memoriasCompactas = memories.map((item) => ({
    titulo: item.title,
    universo: item.universe,
    edicao: item.edition,
    texto: limitar(item.content, 1800),
  }));

  return {
    campanha: {
      nome: input.mode === "npc" ? "" : campaign.name,
      sistema: input.mode === "npc" ? "" : limitar(campaign.system, 180),
      descricao: input.mode === "npc" ? "" : limitar(campaign.description, 1200),
      resumo: input.mode === "npc" ? "" : limitar(campaign.summary, 3000),
    },
    sessao: input.mode === "npc" ? null : (session ? {
      numero: session.number,
      nome: session.name,
      estado: session.status,
      resumo: limitar(session.summary, 1800),
    } : null),
    npcFoco: character ? { name: character.name } : null,
    // Só metadados de proveniência; não encaminha IDs nem infere conteúdo-fonte.
    fontesConhecidasPeloNpc: npcKnowledgeSources.map((source) => ({
      canal: source.canal,
      confianca: source.confianca,
      adquiridoEm: source.adquiridoEm.toISOString(),
    })),
    fatosExplicitamenteConhecidosPeloNpc: input.mode === "npc" ? input.npcKnowledgeFacts : [],
    conjuntoRegras: activeRules ? {
      nome: activeRules.name, versao: activeRules.version, definicoes: regrasCompactas,
    } : null,
    conhecimentoAcervoAplicado: conhecimentoAcervo,
    mensagensPermitidas: mensagensCompactas,
    memoriaNarrativaAprovada: memoriasCompactas,
    politicaDePrivacidade: {
      contextoExclusivoDoMestre: true,
      mensagensPrivadasDeJogadoresExcluidas: true,
      planejamentoReservadoNuncaVaiParaJogadores: true,
      auditLogsExcluida: true,
      contextoReservadoDoMestreExcluidoNoModoNpc: input.mode === "npc",
      fatosNpcLimitadosAoQueFoiDeclaradoExplicitamente: true,
      fontesDeConhecimentoNpcNaoEquivalemAoConteudoIntegral: true,
    },
  };
}
