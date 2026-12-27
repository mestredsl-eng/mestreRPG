import { and, asc, desc, eq, inArray, isNull, lte, or } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { geografiaCampanhaSchema } from "../lib/geografia-campanha.js";
import {
  campaigns, sessions, chatMessages, memberships, characters, notes,
  campaignRuleBooks, ruleBooks, iaMestreTurnJobs, sheetVersions, sheetTemplates,
} from "../db/schema.js";
import { npcExpostoPublicamente } from "../lib/npc-visibility.js";
import { estruturaFichaSchema, mapaCampos, campoElegivelParaTeste, campoVisivelPara } from "../lib/ficha.js";
import { edicoesNarrativas, universosNarrativos } from "./contratos.js";
import { recuperarConhecimentoAcervo } from "./conhecimento.js";
import { mapearReferenciasAcervo, type EntradaTurnoMestreIA } from "./runtime.js";

type UniversoMestreIA = (typeof universosNarrativos)[number];
type EdicaoMestreIA = (typeof edicoesNarrativas)[number];

export interface ConfiguracaoPersistidaMestreIA {
  universo: UniversoMestreIA;
  edicao: EdicaoMestreIA;
  incluirContextoReservado?: boolean;
  usuarioConsentiuId?: string | null;
}

export interface ContextoPublicoTurnoMestreIA {
  entrada: EntradaTurnoMestreIA;
  identificadores: {
    personagemIdPorAlias: Record<string, string>;
    npcIdPorAlias: Record<string, string>;
    campoIdPorAlias: Record<string, Record<string, string>>;
  };
  coberturaConhecimento: {
    livrosCompativeis: number;
    itensDisponiveis: number;
    itensRecuperados: number;
    recuperacaoLimitada: boolean;
  };
}

export class ErroContextoPublicoMestreIA extends Error {
  constructor(
    public readonly status: number,
    public readonly codigo: string,
    message: string,
  ) {
    super(message);
    this.name = "ErroContextoPublicoMestreIA";
  }
}

const EDICOES_VAMPIRO = new Set(["V3", "Revised", "V20", "V5"]);
const EDICOES_LOBISOMEM = new Set(["W20", "W5"]);
const STATUS_PERSONAGEM_ATIVO = ["aprovada", "reaberta"] as const;

export function validarConfiguracaoMestreIA(sistemaCampanha: string | null, config: ConfiguracaoPersistidaMestreIA): void {
  if (config.universo === "vampire_the_masquerade" && !EDICOES_VAMPIRO.has(config.edicao)) {
    throw new ErroContextoPublicoMestreIA(409, "edicao_incompativel", "A edição selecionada não pertence a Vampire: The Masquerade.");
  }
  if (config.universo === "werewolf_the_apocalypse" && !EDICOES_LOBISOMEM.has(config.edicao)) {
    throw new ErroContextoPublicoMestreIA(409, "edicao_incompativel", "A edição selecionada não pertence a Werewolf: The Apocalypse.");
  }
  if (config.universo === "original" && config.edicao !== "original") {
    throw new ErroContextoPublicoMestreIA(409, "edicao_incompativel", "Campanhas originais devem usar a edição original.");
  }

  const sistema = (sistemaCampanha ?? "").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");
  const campanhaVampiro = /vampir|vampire|masquerade|mascara/.test(sistema);
  const campanhaLobisomem = /lobisomem|werewolf|garou|apocalypse/.test(sistema);
  if (campanhaVampiro && config.universo !== "vampire_the_masquerade") {
    throw new ErroContextoPublicoMestreIA(409, "universo_incompativel", "A campanha está configurada para Vampiro.");
  }
  if (campanhaLobisomem && config.universo !== "werewolf_the_apocalypse") {
    throw new ErroContextoPublicoMestreIA(409, "universo_incompativel", "A campanha está configurada para Lobisomem.");
  }
}

function limitarTexto(value: string | null | undefined, max: number): string {
  return (value ?? "").trim().slice(0, max);
}

/**
 * Monta contexto exclusivo para a condução pública da mesa.
 * A configuração deve vir do controlador de sessão carregado pelo servidor,
 * nunca de um payload de jogador. Não usa resumos do Mestre, mensagens
 * privadas, logs, ficha bruta ou memória reservada.
 *
 * IDs internos são substituídos por aliases antes de qualquer envio ao modelo.
 * O mapa reverso fica somente no servidor para validar e traduzir a resposta.
 */
export async function montarContextoPublicoTurnoMestreIA(
  campaignId: string,
  sessionId: string,
  sourceMessageId: string,
  configPersistida: ConfiguracaoPersistidaMestreIA,
): Promise<ContextoPublicoTurnoMestreIA> {
  const db = getDb();

  const [campanha] = await db.select({
    id: campaigns.id,
    nome: campaigns.name,
    sistema: campaigns.system,
    descricao: campaigns.description,
    settings: campaigns.settings,
  }).from(campaigns).where(eq(campaigns.id, campaignId)).limit(1);
  if (!campanha) {
    throw new ErroContextoPublicoMestreIA(404, "campanha_nao_encontrada", "Campanha não encontrada.");
  }
  validarConfiguracaoMestreIA(campanha.sistema, configPersistida);

  // Somente a georreferência municipal pública entra no contexto autônomo.
  // Localizações residenciais individuais pertencem ao fluxo NAV e nunca são
  // projetadas para o provedor como coordenadas GPS dos personagens.
  const settingsCampanha = campanha.settings !== null
    && typeof campanha.settings === "object" && !Array.isArray(campanha.settings)
    ? campanha.settings as Record<string, unknown> : {};
  const geografiaRaw = settingsCampanha.geografia;
  let geografia: ReturnType<typeof geografiaCampanhaSchema.parse> | null = null;
  if (geografiaRaw !== undefined && geografiaRaw !== null) {
    const geografiaParseada = geografiaCampanhaSchema.safeParse(geografiaRaw);
    if (!geografiaParseada.success) {
      throw new ErroContextoPublicoMestreIA(
        409, "geografia_campanha_invalida",
        "A georreferência pública da campanha está inválida; corrija-a antes de ativar o Mestre IA.",
      );
    }
    geografia = geografiaParseada.data;
  }

  const [sessao] = await db.select({
    id: sessions.id,
    campaignId: sessions.campaignId,
    number: sessions.number,
    status: sessions.status,
  }).from(sessions).where(and(
    eq(sessions.id, sessionId),
    eq(sessions.campaignId, campaignId),
  )).limit(1);
  if (!sessao) {
    throw new ErroContextoPublicoMestreIA(404, "sessao_nao_encontrada", "Sessão não encontrada nesta campanha.");
  }
  if (sessao.status !== "ativa") {
    throw new ErroContextoPublicoMestreIA(409, "sessao_inativa", "A sessão não está ativa para receber ações do Mestre IA.");
  }

  const [mensagemOrigem] = await db.select({
    id: chatMessages.id,
    authorId: chatMessages.authorId,
    kind: chatMessages.kind,
    content: chatMessages.content,
    visibility: chatMessages.visibility,
    speakerCharacterId: chatMessages.speakerCharacterId,
    createdAt: chatMessages.createdAt,
  }).from(chatMessages).where(and(
    eq(chatMessages.id, sourceMessageId),
    eq(chatMessages.campaignId, campaignId),
    eq(chatMessages.sessionId, sessionId),
  )).limit(1);

  if (!mensagemOrigem || mensagemOrigem.visibility !== "publica"
      || !mensagemOrigem.authorId
      || (mensagemOrigem.kind !== "texto" && mensagemOrigem.kind !== "acao" && mensagemOrigem.kind !== "rolagem")
      || !limitarTexto(mensagemOrigem.content, 4000)) {
    throw new ErroContextoPublicoMestreIA(404, "evento_publico_nao_encontrado", "A origem não é uma fala, ação ou rolagem pública elegível.");
  }

  // Continuidade pública: recupera somente o resumo do último turno concluído
  // da mesma sessão. Notas privadas do Mestre nunca entram nesta projeção.
  const [turnoAnterior] = await db.select({
    resultJson: iaMestreTurnJobs.resultJson,
  }).from(iaMestreTurnJobs).where(and(
    eq(iaMestreTurnJobs.campaignId, campaignId),
    eq(iaMestreTurnJobs.sessionId, sessionId),
    eq(iaMestreTurnJobs.status, "concluido"),
    lte(iaMestreTurnJobs.createdAt, mensagemOrigem.createdAt),
  )).orderBy(desc(iaMestreTurnJobs.createdAt), desc(iaMestreTurnJobs.id)).limit(1);
  const resultadoAnterior = turnoAnterior?.resultJson && typeof turnoAnterior.resultJson === "object"
    ? turnoAnterior.resultJson as { output?: { resumoContinuidade?: unknown } }
    : null;
  const resumoContinuidade = typeof resultadoAnterior?.output?.resumoContinuidade === "string"
    ? limitarTexto(resultadoAnterior.output.resumoContinuidade, 3000)
    : "";

  const membrosAtivos = await db.select({
    id: memberships.id,
    userId: memberships.userId,
    role: memberships.role,
  }).from(memberships).where(and(
    eq(memberships.campaignId, campaignId),
    eq(memberships.status, "ativo"),
  )).orderBy(asc(memberships.id));

  let notasReservadasMestre: { titulo: string; conteudo: string; categoria: string | null }[] = [];
  if (configPersistida.incluirContextoReservado === true) {
    const usuarioConsentiuId = configPersistida.usuarioConsentiuId;
    const mestresAtivos = membrosAtivos.filter((membro) => membro.role === "mestre");
    if (!usuarioConsentiuId || !mestresAtivos.some((mestre) => mestre.userId === usuarioConsentiuId)) {
      throw new ErroContextoPublicoMestreIA(403, "consentimento_reservado_revogado", "O Mestre que autorizou o contexto reservado não está mais ativo na campanha.");
    }
    // O opt-in vale somente para as anotações do próprio Mestre que o
    // concedeu. Mesmo notas compartilhadas com outros Mestres não podem ser
    // enviadas por consentimento de um terceiro.
    const notas = await db.select({
      titulo: notes.title,
      conteudo: notes.content,
      categoria: notes.category,
      important: notes.important,
      updatedAt: notes.updatedAt,
    }).from(notes).where(and(
      eq(notes.campaignId, campaignId),
      eq(notes.ownerId, usuarioConsentiuId),
      eq(notes.kind, "mestre"),
      inArray(notes.visibility, ["mestre", "privada"]),
    )).orderBy(desc(notes.important), desc(notes.updatedAt)).limit(40);

    let restante = 10_000;
    notasReservadasMestre = notas.flatMap((nota) => {
      if (restante <= 0) return [];
      const titulo = limitarTexto(nota.titulo, 200);
      const conteudo = limitarTexto(nota.conteudo, Math.min(1200, restante));
      if (!titulo || !conteudo) return [];
      restante -= titulo.length + conteudo.length;
      return [{ titulo, conteudo, categoria: limitarTexto(nota.categoria, 120) || null }];
    }).slice(0, 20);
  }

  const membroAutor = membrosAtivos.find((membro) => membro.userId === mensagemOrigem.authorId);
  const rolagemPublica = mensagemOrigem.kind === "rolagem";
  if (!membroAutor) {
    throw new ErroContextoPublicoMestreIA(403, "autor_nao_elegivel", "O autor não possui membership ativa nesta campanha.");
  }
  const roleElegivel = rolagemPublica
    ? membroAutor.role === "jogador" || membroAutor.role === "mestre"
    : membroAutor.role === "jogador";
  if (!roleElegivel) {
    throw new ErroContextoPublicoMestreIA(
      403,
      "autor_nao_elegivel",
      rolagemPublica
        ? "Somente jogadores ou Mestres ativos podem publicar resultados mecânicos para o narrador."
        : "Somente mensagens públicas de jogadores ativos podem acionar o narrador.",
    );
  }

  const jogadoresAtivos = membrosAtivos.filter((membro) => membro.role === "jogador");
  const aliasJogadorPorMembership = new Map(
    jogadoresAtivos.map((membro, index) => [membro.id, "jogador_" + (index + 1)] as const),
  );
  const aliasJogadorAutor = membroAutor.role === "mestre"
    ? "mestre"
    : aliasJogadorPorMembership.get(membroAutor.id);
  if (!aliasJogadorAutor) {
    throw new ErroContextoPublicoMestreIA(403, "autor_nao_elegivel", "O autor não possui identidade ativa na campanha.");
  }

  const membershipIdsJogadores = jogadoresAtivos.map((membro) => membro.id);
  const linhasPersonagens = await db.select({
    id: characters.id,
    membershipId: characters.membershipId,
    nome: characters.name,
    templateVersionId: characters.templateVersionId,
    data: characters.data,
    overrides: characters.overrides,
  }).from(characters).where(and(
    eq(characters.campaignId, campaignId),
    eq(characters.isNpc, false),
    inArray(characters.membershipId, membershipIdsJogadores),
    inArray(characters.status, [...STATUS_PERSONAGEM_ATIVO]),
  )).orderBy(asc(characters.name), asc(characters.id)).limit(128);

  const personagemOrigem = membroAutor.role === "jogador" && mensagemOrigem.speakerCharacterId
    ? linhasPersonagens.find((personagem) =>
        personagem.id === mensagemOrigem.speakerCharacterId && personagem.membershipId === membroAutor.id
      )
    : null;
  if (mensagemOrigem.speakerCharacterId && !personagemOrigem) {
    throw new ErroContextoPublicoMestreIA(409, "personagem_origem_invalido", "A mensagem usa uma ficha que não pertence ao jogador ou não está ativa.");
  }

  const personagensOrdenados = [...linhasPersonagens].sort((a, b) => {
    if (a.id === mensagemOrigem.speakerCharacterId) return -1;
    if (b.id === mensagemOrigem.speakerCharacterId) return 1;
    return a.nome.localeCompare(b.nome, "pt-BR") || a.id.localeCompare(b.id);
  }).slice(0, 16);

  const versoesDeFicha = [...new Set(personagensOrdenados
    .map((personagem) => personagem.templateVersionId)
    .filter((id): id is string => typeof id === "string" && id.length > 0))];
  const estruturasBrutas = versoesDeFicha.length
    ? await db.select({ id: sheetVersions.id, structure: sheetVersions.structure })
      .from(sheetVersions)
      .innerJoin(sheetTemplates, eq(sheetVersions.templateId, sheetTemplates.id))
      .where(and(
        inArray(sheetVersions.id, versoesDeFicha),
        or(isNull(sheetTemplates.campaignId), eq(sheetTemplates.campaignId, campaignId)),
      ))
    : [];
  const estruturaPorVersao = new Map(estruturasBrutas.flatMap((versao) => {
    const parsed = estruturaFichaSchema.safeParse(versao.structure);
    return parsed.success ? [[versao.id, parsed.data] as const] : [];
  }));

  const aliasPersonagemPorId = new Map<string, string>();
  const personagemIdPorAlias: Record<string, string> = {};
  const campoIdPorAlias: Record<string, Record<string, string>> = {};
  const personagensJogadores = personagensOrdenados.map((personagem, index) => {
    const alias = "pc_" + (index + 1);
    aliasPersonagemPorId.set(personagem.id, alias);
    personagemIdPorAlias[alias] = personagem.id;
    const indiceJogador = jogadoresAtivos.findIndex((membro) => membro.id === personagem.membershipId);
    const estrutura = personagem.templateVersionId
      ? estruturaPorVersao.get(personagem.templateVersionId)
      : undefined;
    const dados = personagem.data && typeof personagem.data === "object" && !Array.isArray(personagem.data)
      ? personagem.data as Record<string, unknown>
      : {};
    const campos = estrutura ? [...mapaCampos(estrutura).values()] : [];
    const overrides = personagem.overrides && typeof personagem.overrides === "object" && !Array.isArray(personagem.overrides)
      ? personagem.overrides as Record<string, { visibilidade?: "todos" | "dono_mestre" | "mestre" | "selecionados"; destinatarios?: string[] }>
      : {};
    const dono = jogadoresAtivos.find((membro) => membro.id === personagem.membershipId);
    const camposPermitidos = campos.filter((campo) => {
      if (!dono || !campoVisivelPara(campo, overrides[campo.id], false, true, dono.userId, dono.id)) return false;
      if (!campoElegivelParaTeste(campo)) return false;
      if (campo.semantico === "poder" || campo.regraKind === "poder" || campo.regra?.kind === "poder") return false;
      const valor = dados[campo.id];
      return typeof valor === "number" && Number.isFinite(valor) && valor >= 0;
    }).slice(0, 64);
    const campoAliases: Record<string, string> = {};
    const capacidadesTestaveis = camposPermitidos.map((campo, campoIndex) => {
      const campoAlias = "cap_" + (campoIndex + 1);
      campoAliases[campoAlias] = campo.id;
      return { campoId: campoAlias, nome: limitarTexto(campo.label, 120) };
    });
    campoIdPorAlias[alias] = campoAliases;
    return {
      id: alias,
      nome: limitarTexto(personagem.nome, 120),
      jogador: "Jogador " + (indiceJogador + 1),
      capacidadesTestaveis,
    };
  });

  const linhasNpc = await db.select({
    id: characters.id,
    name: characters.name,
    isNpc: characters.isNpc,
    status: characters.status,
    data: characters.data,
  }).from(characters).where(and(
    eq(characters.campaignId, campaignId),
    eq(characters.isNpc, true),
    inArray(characters.status, [...STATUS_PERSONAGEM_ATIVO]),
  )).orderBy(asc(characters.name), asc(characters.id)).limit(160);

  const npcsPublicos = linhasNpc.filter((npc) => npcExpostoPublicamente(npc)).slice(0, 40);
  const aliasNpcPorId = new Map<string, string>();
  const npcIdPorAlias: Record<string, string> = {};
  const npcsDisponiveis = npcsPublicos.map((npc, index) => {
    const alias = "npc_" + (index + 1);
    aliasNpcPorId.set(npc.id, alias);
    npcIdPorAlias[alias] = npc.id;
    return {
      id: alias,
      nome: limitarTexto(npc.name, 120),
      // Não há projetor reutilizável de resumo público do NPC; não enviar data bruta.
      resumoPublico: "",
    };
  });

  const historicoBruto = await db.select({
    id: chatMessages.id,
    authorId: chatMessages.authorId,
    content: chatMessages.content,
    speakerCharacterId: chatMessages.speakerCharacterId,
  }).from(chatMessages).where(and(
    eq(chatMessages.campaignId, campaignId),
    eq(chatMessages.sessionId, sessionId),
    inArray(chatMessages.visibility, ["publica", "sistema"]),
    lte(chatMessages.createdAt, mensagemOrigem.createdAt),
  )).orderBy(desc(chatMessages.createdAt), desc(chatMessages.id)).limit(32);

  const rolePorAutor = new Map(membrosAtivos.map((membro) => [membro.userId, membro.role] as const));
  const emissorPorAutor = new Map(
    jogadoresAtivos.map((membro, index) => [membro.userId, "Jogador " + (index + 1)] as const),
  );

  type MensagemHistoricoRuntime = EntradaTurnoMestreIA["contextoPublico"]["historico"][number];
  const historico: MensagemHistoricoRuntime[] = [];

  for (const mensagem of historicoBruto.reverse()) {
    if (mensagem.id === mensagemOrigem.id) continue;
    const conteudo = limitarTexto(mensagem.content, 1600);
    if (!conteudo) continue;

    // O evento público pode ter sido registrado pelo Mestre em nome de um NPC.
    // A identidade NPC só é usada se a ficha estiver aprovada e publicamente exposta.
    const npcConhecido = mensagem.speakerCharacterId
      ? npcsPublicos.find((npc) => npc.id === mensagem.speakerCharacterId)
      : undefined;
    if (npcConhecido) {
      historico.push({
        tipo: "npc",
        emissor: limitarTexto(npcConhecido.name, 120) || "NPC",
        conteudo,
      });
      continue;
    }

    if (mensagem.authorId === null) {
      historico.push({ tipo: "sistema", emissor: "Sistema", conteudo });
      continue;
    }

    const role = rolePorAutor.get(mensagem.authorId);
    if (role === "jogador") {
      const personagem = mensagem.speakerCharacterId
        ? personagensOrdenados.find((item) => item.id === mensagem.speakerCharacterId)
        : undefined;
      historico.push({
        tipo: "jogador",
        emissor: personagem?.nome ?? emissorPorAutor.get(mensagem.authorId) ?? "Jogador",
        conteudo,
      });
      continue;
    }
    if (role === "mestre") {
      historico.push({ tipo: "narrador", emissor: "Narrador", conteudo });
    }
  }

  if (historico.length > 24) historico.splice(0, historico.length - 24);

  const livrosAplicados = await db.select({
    titulo: ruleBooks.titulo,
    sistema: ruleBooks.sistema,
    edicao: ruleBooks.edicao,
    versaoAplicada: campaignRuleBooks.appliedVersion,
    snapshot: campaignRuleBooks.snapshot,
  }).from(campaignRuleBooks)
    .innerJoin(ruleBooks, eq(ruleBooks.id, campaignRuleBooks.bookId))
    .where(eq(campaignRuleBooks.campaignId, campaignId));

  const conhecimento = recuperarConhecimentoAcervo(
    livrosAplicados,
    configPersistida.universo,
    configPersistida.edicao,
    [mensagemOrigem.content, ...historico.map((mensagem) => mensagem.conteudo)].join("\n"),
    { limiteItens: 40, limiteCaracteres: 6500 },
  );

  const personagemAliasAtual = mensagemOrigem.speakerCharacterId
    ? aliasPersonagemPorId.get(mensagemOrigem.speakerCharacterId) ?? null
    : null;
  const entrada = {
    modoOperacional: "mestre_ia" as const,
    campanha: {
      id: "campanha_ativa",
      nome: limitarTexto(campanha.nome, 180),
      sistema: limitarTexto(campanha.sistema, 180) || "Sistema não definido",
      universo: configPersistida.universo,
      edicao: configPersistida.edicao,
      // A descrição é pública e funciona como cenário/cânone de ambientação.
      // campaigns.summary continua fora do contexto autônomo por poder conter
      // planejamento ou spoilers reservados ao Mestre.
      resumo: limitarTexto(campanha.descricao, 4000),
      geografia,
    },
    sessao: {
      id: "sessao_ativa",
      numero: sessao.number,
      nome: null,
      resumo: "",
    },
    mensagemJogador: {
      id: "mensagem_atual",
      autorId: aliasJogadorAutor,
      personagemId: personagemAliasAtual,
      emissor: personagemOrigem?.nome ?? (membroAutor.role === "mestre"
        ? "Mestre"
        : "Jogador " + (jogadoresAtivos.findIndex((membro) => membro.id === membroAutor.id) + 1)),
      tipo: mensagemOrigem.kind as "texto" | "acao" | "rolagem",
      conteudo: limitarTexto(mensagemOrigem.content, 4000),
    },
    contextoPublico: {
      estadoNarrativo: resumoContinuidade || "Não há resumo público consolidado; use somente o histórico público desta sessão e as referências de regras fornecidas.",
      historico,
      personagensJogadores,
      npcsDisponiveis,
      referenciasRegras: mapearReferenciasAcervo(conhecimento),
    },
    contextoReservado: {
      notasMestre: notasReservadasMestre,
    },
  } satisfies EntradaTurnoMestreIA;

  return {
    entrada,
    identificadores: { personagemIdPorAlias, npcIdPorAlias, campoIdPorAlias },
    coberturaConhecimento: {
      livrosCompativeis: conhecimento.livrosCompativeis.length,
      itensDisponiveis: conhecimento.totalItensDisponiveis,
      itensRecuperados: conhecimento.totalItensRecuperados,
      recuperacaoLimitada: conhecimento.recuperacaoLimitada,
    },
  };
}
