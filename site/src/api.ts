import type { PreferenciasVisuais } from "./temasVisuais";

const API_BASE = "/api";

export interface HealthStatus {
  status: string;
  servico: string;
  timestamp: string;
}

export interface GuildaResumo {
  guildId: string;
  nome: string;
  role: "gm" | "membro";
  souGM: boolean;
}

export interface Usuario {
  id: string;
  username: string;
  email: string | null;
  displayName: string | null;
  isAdmin: boolean;
  /** true apenas para a conta administradora original protegida (admin_principal). */
  adminPrincipal?: boolean;
  /** Guildas ativas do usuário com o papel efetivo (gm|membro). */
  guildas?: GuildaResumo[];
  preferences?: {
    dados?: { corExterna: string; corInterna: string };
    temaMesa?: string;
    visibilidade?: { aparencia?: boolean; bandeja?: boolean; rolagens?: boolean };
    /** Preferências visuais da conta (Issue #132) — objeto completo das seis dimensões. */
    visual?: PreferenciasVisuais;
    /** Aprendizado visual (Issue #132): opt-in explícito + histórico das combinações aplicadas (máx. 8). */
    visualAprendizado?: { optIn?: boolean; historico?: PreferenciasVisuais[] };
  } & Record<string, unknown>;
}

export interface SessaoConta {
  id: string;
  userAgent: string | null;
  ip: string | null;
  createdAt: string;
  expiresAt: string;
  /** true para a sessão que originou esta requisição. */
  atual: boolean;
}

export interface VinculoConta {
  id: string;
  status: "pendente" | "ativo" | "revogado" | "expirado" | string;
  criadoEm: string;
  expiraEm: string;
  aceitoEm: string | null;
  revogadoEm: string | null;
  criadoPorMim: boolean;
  souDestinatario: boolean;
  outraConta: { id: string; username: string; displayName: string | null } | null;
}

export interface ConviteVinculoConta {
  id: string;
  codigo: string;
  expiraEm: string;
  destinatario: { username: string; displayName: string | null };
  usoUnico: boolean;
}

export interface UsuarioAdmin extends Usuario {
  status: string;
  createdAt: string;
  /** Guildas onde o usuário é GM ativo. */
  gmDe?: { guildId: string; nome: string }[];
}

export interface Guilda {
  id: string;
  name: string;
  description: string | null;
  status: string;
  createdBy: string;
  responsavelId: string | null;
  meuPapel: "gm" | "membro" | "admin" | null;
  souGM: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GuildaMembro {
  userId: string;
  username: string;
  displayName: string | null;
  role: "gm" | "membro";
  status: string;
  // status da CONTA (ativo|bloqueado) — independente do vínculo;
  // bloqueados seguem visíveis no roster mas não são elegíveis a
  // transferência de responsabilidade
  contaStatus: string;
  joinedAt: string | null;
  ehEu: boolean;
}

export interface GuildaCampanha {
  id: string;
  name: string;
  status: string;
  ownerId: string;
}

export interface GuildaCampanhaCandidata extends GuildaCampanha {
  guildId: string | null;
}

/** Convite interno de guilda — gerência pelo GM/ADMIN (Issue #65). */
export interface ConviteInternoGuilda {
  id: string;
  /** código opaco — exibido UMA vez na criação, nunca na listagem */
  codigo?: string;
  expiraEm: string;
  maxUsos: number;
  usos: number;
  status: "ativo" | "esgotado" | "expirado" | "revogado" | string;
}

/** Preview público do convite — não consome usos nem vaza dados privados. */
export interface ConviteGuildaPreview {
  guilda: { id: string; nome: string };
  expiraEm: string;
  usosRestantes: number;
  status: string;
}

export class ApiError extends Error {
  detalhes?: unknown;
  status: number;
  constructor(mensagem: string, detalhes?: unknown, status = 0) {
    super(mensagem);
    this.detalhes = detalhes;
    this.status = status;
  }
}

async function requisicao<T>(caminho: string, opcoes: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${caminho}`, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(opcoes.headers ?? {}) },
    ...opcoes,
  });
  const corpo = await res.json().catch(() => ({}));
  if (!res.ok) {
    const c = corpo as { erro?: string; mensagem?: string; detalhes?: unknown };
    throw new ApiError(c.mensagem ?? c.erro ?? `HTTP ${res.status}`, c.detalhes, res.status);
  }
  return corpo as T;
}


export type XpCriterioRecompensa = "quantidade" | "impactoTatico" | "objetivos" | "momentoCritico" | "controle" | "suporte" | "resultadoColetivo";
export type TierRecompensaXp = "boss" | "mvp" | "deus";
export type ConfiguracaoRecompensaXp = {
  versao: 1;
  pesos: Record<XpCriterioRecompensa, number>;
  bases: Record<TierRecompensaXp, number>;
  multiplicadores: { dificuldade: number; risco: number };
  arredondamentoTotal: "floor" | "ceil" | "round";
};
export interface PropostaRecompensaXp {
  id: string;
  requestId: string;
  status: "pendente" | "rejeitada" | "aprovada";
  criadaEm: string;
  configuracaoRevisao: number;
  desafio: { characterId: string; nome: string; tier: TierRecompensaXp };
  avaliacao: {
     origem: "complemento_mestre" | "automatica_parcial";
     versaoFormulaRodada?: number;
     fatoresRodada: { rodada: number; dificuldade: number; risco: number }[];
     justificativas: Record<string, string>;
     indicadoresAutomaticos?: Record<string, { quantidade: number; impactoTatico: number; objetivos?: number; momentoCritico?: number; controle?: number; suporte?: number; resultadoColetivo?: number }>;
     objetivosAutomaticos?: Record<string, number>;
   };
  calculo: {
    tier: TierRecompensaXp;
    base: number;
    mediaDificuldade: number;
    mediaRisco: number;
    totalAntesArredondamento: number;
    totalXp: number;
    parcelas: {
       membershipId: string; characterId: string; primeiraParticipacaoEm: string;
       pontuacao: number; quantidade: number; contribuicaoMinimaGarantida?: boolean; valores: Record<XpCriterioRecompensa, number>;
     }[];
    personagensDescartadosPorMembership: { membershipId: string; characterId: string; selecionadoCharacterId: string; motivo: string }[];
  };
  parcelasAjustadas?: { membershipId: string; characterId: string; quantidade: number }[];
  ajuste?: { motivo: string; autorId: string; em: string };
  rejeicao?: { motivo: string; autorId: string; em: string };
  aprovacao?: { requestId: string; loteRequestId: string; em: string; totalXp: number };
}
export type ParticipanteEntradaCombate =
  | { tipo: "jogador"; membershipId: string; characterId?: string }
  | { tipo: "npc"; characterId: string };

export interface EncontroCombateMesa {
  id: string;
  nome: string | null;
  estado: "ativo" | "encerrado";
  rodada: number;
  participantes: {
    atorId: string; nome: string; tipo: "jogador" | "npc"; refId: string; characterId?: string;
  }[];
  ordem: string[];
  atual: number | null;
  /** JSON completo é visível apenas ao Mestre e inclui as ações do ledger. */
  data?: {
    [key: string]: unknown;
    /** Dados privados presentes apenas na projeção Mestre; usados para refletir economia da rodada. */
    economia?: { rodada: number; porAtor: Record<string, { acao?: boolean; movimento?: boolean; reacao?: boolean }> };
  };
}

export interface EncontroRecompensaXp {
  id: string;
  nome: string;
  rodada: number;
  atualizadoEm: string | number | Date;
  desafios: { characterId: string; nome: string; tier: TierRecompensaXp; derrotadoDefinitivamente: boolean }[];
  propostaStatus: "pendente" | "rejeitada" | "aprovada" | null;
  evidenciaVerificavel: boolean;
}
export interface EvidenciaContribuicaoMinimaXp {
  tiposAcoes: {
    ataques: number;
    defesas: number;
    movimentos: number;
    testesD10: number;
    acoesLegitimas: number;
    acoesGratuitasComImpacto: number;
  };
  oportunidadesConsumidas: {
    acaoPrincipal: number;
    reacao: number;
    movimento: number;
  };
  recursosGastos: {
    sangue: number;
    municao: number;
    poderes: number;
  };
  unidades: number;
}

export interface MetricasObservadasXp {
  ataquesRegistrados: number;
  ataquesBemSucedidos: number;
  etapasD10: number;
  etapasD10Passaram: number;
  danoAplicado: number;
  danoRecebido: number;
  danoAbsorvido: number;
  defesasTentadas: number;
  esquivasBemSucedidas: number;
  testesAcao: number;
  testesAcaoBemSucedidos: number;
  acoesLivres: number;
  acoesLegitimas: number;
  acoesPorCategoria: Record<string, number>;
  sucessosPorCategoria: Record<string, number>;
  acoesObjetivoD10ComSucesso: number;
  poderesUsados: number;
  poderesPorKey: Record<string, number>;
  sangueGasto: number;
  municaoConsumida: number;
  municoesPorTipo: Record<string, number>;
  evidenciaContribuicaoMinima: EvidenciaContribuicaoMinimaXp;
  rodadas: number[];
  movimentos: number;
  curaAplicada: number;
  alvosControleConfirmados: number;
  alvosSuporteConfirmados: number;
  objetivosAvancados: number;
  objetivosConcluidos: number;
  momentosCriticosConfirmados: number;
}

export interface EstatisticaSnapshotXp {
  campoId: string;
  rotulo: string;
  semantico: string;
  categoria: string | null;
  regraKind: string | null;
  regraKey: string | null;
  elementoKey: string | null;
  valor: number;
}

export interface SnapshotPersonagemXp {
  atorId: string;
  characterId: string;
  nome: string;
  tipo: "jogador" | "npc";
  tier: "comum" | "boss" | "mvp" | "deus";
  geracao: number | null;
  especie: "H" | "MH" | "V" | "L" | null;
  progressao: {
    estatisticas: EstatisticaSnapshotXp[];
    geracao: number | null;
    tier: "comum" | "boss" | "mvp" | "deus";
  };
  sobrevivencia: {
    hpMaximo: number | null;
    hpAtual: number | null;
    vitalidadeNivel: number;
    vitalidadeNome: string | null;
    penalidadeVitalidade: number | null;
    bloqueiaAcoes: boolean | null;
    poolEsquiva: number;
    defesaGenerica: boolean;
    protecaoArmadura: { quantidade: number; lados: number }[];
    protecaoNatural: { quantidade: number; lados: number }[];
  };
  ofensiva: {
    pools: Record<string, number>;
    armas: {
      id: string; nome: string; origem: "equipamento" | "inventario";
      tipo: "arma_fogo" | "arma_branca" | "desconhecida";
      danoMaximo: number | null; lados: number | null; quantidade: number; equipada: boolean;
    }[];
    poderes: EstatisticaSnapshotXp[];
  };
  recursos: {
    sangueSaldo: number | null;
    sangueCapacidade: number | null;
    sangueValido: boolean;
    municoes: { itemId: string; nome: string; tipo: string; quantidade: number }[];
    acoes: {
      ataques: number; defesas: number; movimentos: number; testesD10: number;
      testesD10Sucesso: number; poderesUsados: number; sangueGasto: number;
      curaAplicada: number; acoesPorCategoria: Record<string, number>;
      sucessosPorCategoria: Record<string, number>;
    };
  };
  capacidadesEspeciais: {
    imunidadesConhecidas: string[];
    fraquezasConhecidas: string[];
    naturezaOculta: boolean | null;
    emTorpor: boolean;
    caixaoDestruido: boolean;
    poderesAtivos: EstatisticaSnapshotXp[];
    defeitos: EstatisticaSnapshotXp[];
  };
}

export interface SnapshotAvaliacaoXpRodada {
  versao: 1;
  rodada: number;
  capturadaEm: string;
  origem: "inicio_encontro" | "inicio_rodada";
  completa: boolean;
  motivosIncompletude: string[];
  quantidadeJogadores: number;
  quantidadeNpcs: number;
  participantes: SnapshotPersonagemXp[];
  hash: string;
}

export interface EvidenciaEncontroXp {
  encontro: { id: string; nome: string; estado: string; rodada: number };
  avaliacaoXp: {
    snapshotsCompletos: boolean;
    motivo: string | null;
    snapshotsEncontrados: number;
    snapshotsInvalidos: number;
    snapshotsEsperados: number;
  };
  snapshotsAvaliacaoXp: SnapshotAvaliacaoXpRodada[];
  evidencia: { completa: boolean; motivoIncompleto: string | null; resolucoesLidas: number; resolucoesContadas: number; duplicatasIgnoradas: number; resolucoesInvalidas: number; acoesLidas: number; acoesContadas: number; acoesDuplicadas: number; acoesInvalidas: number };
  participantes: {
    membershipId: string; characterId: string; nome: string; primeiraParticipacaoEm: string | null;
    indicadoresAutomaticos: { quantidade: number; impactoTatico: number; objetivos: number; momentoCritico: number; controle: number; suporte: number; resultadoColetivo: number };
    metricasObservadas: MetricasObservadasXp;
  }[];
  participantesSemContribuicaoMinima: {
    membershipId: string;
    characterId: string;
    nome: string;
    motivo: string;
    indicadoresAutomaticos: { quantidade: number; impactoTatico: number; objetivos: number; momentoCritico: number; controle: number; suporte: number; resultadoColetivo: number };
    evidenciaContribuicaoMinima: EvidenciaContribuicaoMinimaXp;
  }[];
  desafios: EncontroRecompensaXp["desafios"];
  rodadasNecessarias: number[];
  fatoresAutomaticosRodada: { rodada: number; dificuldade: number; risco: number }[];
  fatoresAutomaticosDisponiveis: boolean;
  motivoFatoresAutomaticos: string | null;
  evidenciaPorRodada: {
    rodada: number; ataques: number; defesas: number; testesAcao: number;
    testesAcaoBemSucedidos: number; acoesLivres: number; acoesLegitimas: number;
    acoesPorCategoria: Record<string, number>;
    sucessosPorCategoria: Record<string, number>;
    movimentos: number; etapasD10: number;
    danoAplicado: number; danoAbsorvido: number; curaAplicada: number;
    alvosControleConfirmados: number; alvosSuporteConfirmados: number;
    objetivosAvancados: number; objetivosConcluidos: number; momentosCriticosConfirmados: number;
    poderesUsados: number; poderesPorKey: Record<string, number>;
    sangueGasto: number; municaoConsumida: number;
    municoesPorTipo: Record<string, number>; personagensAtuantes: number;
  }[];
}

export const api = {
  health: () => requisicao<HealthStatus>("/health"),


  obterConfiguracaoRecompensaXp: (cid: string) =>
    requisicao<{ revisao: number; configuracao: ConfiguracaoRecompensaXp | null; calibracaoInicial: ConfiguracaoRecompensaXp; fatoresRodadaPermitidos: number[]; criterios: XpCriterioRecompensa[]; exigeConfiguracaoExplicita: boolean }>(
      "/campaigns/" + cid + "/xp-recompensas/config"),
  salvarConfiguracaoRecompensaXp: (cid: string, configuracao: ConfiguracaoRecompensaXp) =>
    requisicao<{ ok: boolean; revisao: number; configuracao: ConfiguracaoRecompensaXp }>(
      "/campaigns/" + cid + "/xp-recompensas/config", { method: "PUT", body: JSON.stringify(configuracao) }),
  listarEncontrosRecompensaXp: (cid: string, cursor?: string) => {
    const parametros = new URLSearchParams({ limite: "50" });
    if (cursor) parametros.set("cursor", cursor);
    return requisicao<{
      encontros: EncontroRecompensaXp[];
      paginacao: { limite: number; temMais: boolean; proximoCursor: string | null };
    }>("/campaigns/" + cid + "/xp-recompensas/encontros?" + parametros.toString());
  },
  obterEvidenciaEncontroXp: (cid: string, encontroId: string) =>
    requisicao<EvidenciaEncontroXp>("/campaigns/" + cid + "/xp-recompensas/encontros/" + encodeURIComponent(encontroId) + "/evidencias"),
  listarPropostasRecompensaXp: (cid: string, cursor?: string) => {
    const parametros = new URLSearchParams({ limite: "50" });
    if (cursor) parametros.set("cursor", cursor);
    return requisicao<{
      propostas: { encontroId: string; encontroNome: string; encontroRodada: number; proposta: PropostaRecompensaXp; evidenciaVerificavel: boolean }[];
      paginacao: { limite: number; temMais: boolean; proximoCursor: string | null };
    }>("/campaigns/" + cid + "/xp-recompensas/propostas?" + parametros.toString());
  },
  criarPropostaRecompensaXp: (cid: string, dados: {
    requestId: string; encontroId: string; desafioCharacterId: string;
    contribuicoes: { characterId: string; justificativa: string }[];
  }) => requisicao<{ ok: boolean; replay: boolean; proposta: PropostaRecompensaXp }>(
    "/campaigns/" + cid + "/xp-recompensas/propostas", { method: "POST", body: JSON.stringify(dados) }),
  ajustarPropostaRecompensaXp: (cid: string, encontroId: string, dados: {
    requestId: string; motivo: string; parcelas: { characterId: string; quantidade: number }[];
  }) => requisicao<{ ok: boolean; replay: boolean; proposta: PropostaRecompensaXp }>(
    "/campaigns/" + cid + "/xp-recompensas/propostas/" + encodeURIComponent(encontroId) + "/ajustar",
    { method: "POST", body: JSON.stringify(dados) }),
  rejeitarPropostaRecompensaXp: (cid: string, encontroId: string, requestId: string, motivo: string) =>
    requisicao<{ ok: boolean; replay: boolean; proposta: PropostaRecompensaXp }>(
      "/campaigns/" + cid + "/xp-recompensas/propostas/" + encodeURIComponent(encontroId) + "/rejeitar",
      { method: "POST", body: JSON.stringify({ requestId, motivo }) }),
  aprovarPropostaRecompensaXp: (cid: string, encontroId: string, requestId: string) =>
    requisicao<{ ok: boolean; replay: boolean; totalXp: number; parcelas: { characterId: string; quantidade: number; saldoResultante?: number }[] }>(
      "/campaigns/" + cid + "/xp-recompensas/propostas/" + encodeURIComponent(encontroId) + "/aprovar",
      { method: "POST", body: JSON.stringify({ requestId }) }),

  setup: (dados: { username: string; password: string; displayName?: string; email?: string }) =>
    requisicao<{ ok: boolean }>("/auth/setup", { method: "POST", body: JSON.stringify(dados) }),

  login: (username: string, password: string) =>
    requisicao<{ usuario: Usuario }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),

  /** Cadastro de jogador por convite — retorna sessão ativa (cookie). */
  registrar: (dados: { codigo: string; username: string; password: string; displayName?: string; email?: string }) =>
    requisicao<{ usuario: Usuario }>("/auth/registrar", { method: "POST", body: JSON.stringify(dados) }),

  logout: () => requisicao<{ ok: boolean }>("/auth/logout", { method: "POST" }),

  me: () => requisicao<{ usuario: Usuario }>("/auth/me"),

  listarSessoesAuth: () => requisicao<{ sessoes: SessaoConta[] }>("/auth/sessions"),
  revogarSessaoAuth: (id: string) =>
    requisicao<{ ok: boolean }>(`/auth/sessions/${id}`, { method: "DELETE" }),

  listarVinculosContas: () =>
    requisicao<{ vinculos: VinculoConta[] }>("/account-links"),
  criarConviteVinculoConta: (username: string) =>
    requisicao<{ convite: ConviteVinculoConta }>("/account-links/invitations", {
      method: "POST", body: JSON.stringify({ username }),
    }),
  aceitarVinculoConta: (codigo: string) =>
    requisicao<{ ok: boolean; replay: boolean; vinculoId: string; status: string }>("/account-links/accept", {
      method: "POST", body: JSON.stringify({ codigo }),
    }),
  revogarVinculoConta: (id: string) =>
    requisicao<{ ok: boolean; replay: boolean; vinculoId: string; status: string }>(`/account-links/${id}`, {
      method: "DELETE",
    }),


  changePassword: (senhaAtual: string, novaSenha: string) =>
    requisicao<{ ok: boolean }>("/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ senhaAtual, novaSenha }),
    }),

  atualizarPreferenciasDados: (corExterna: string, corInterna: string) =>
    requisicao<{ ok: boolean; preferences: Usuario["preferences"] }>("/auth/preferences", {
      method: "PATCH",
      body: JSON.stringify({ dados: { corExterna, corInterna } }),
    }),

  atualizarTemaMesa: (temaMesa: string) =>
    requisicao<{ ok: boolean; preferences: Usuario["preferences"] }>("/auth/preferences", {
      method: "PATCH",
      body: JSON.stringify({ temaMesa }),
    }),

  /** Preferências de visibilidade da mesa (Issue #147) — merge parcial no servidor. */
  atualizarVisibilidadeMesa: (visibilidade: { aparencia?: boolean; bandeja?: boolean; rolagens?: boolean }) =>
    requisicao<{ ok: boolean; preferences: Usuario["preferences"] }>("/auth/preferences", {
      method: "PATCH",
      body: JSON.stringify({ visibilidade }),
    }),

  /** Preferências visuais (Issue #132) — envia o objeto `visual` completo; o servidor preserva as demais chaves. */
  atualizarPreferenciasVisuais: (visual: PreferenciasVisuais) =>
    requisicao<{ ok: boolean; preferences: Usuario["preferences"] }>("/auth/preferences", {
      method: "PATCH",
      body: JSON.stringify({ visual }),
    }),

  /** Aprendizado visual (Issue #132) — PATCH parcial de `visualAprendizado`; o servidor mescla por chave. */
  atualizarPreferenciasAprendizado: (aprendizado: { optIn?: boolean; historico?: PreferenciasVisuais[] }) =>
    requisicao<{ ok: boolean; preferences: Usuario["preferences"] }>("/auth/preferences", {
      method: "PATCH",
      body: JSON.stringify({ visualAprendizado: aprendizado }),
    }),

  // Administração (somente admin)
  listarUsuarios: () => requisicao<{ usuarios: UsuarioAdmin[]; souAdminPrincipal?: boolean }>("/admin/users"),
  criarUsuario: (dados: {
    username: string;
    password: string;
    email?: string;
    displayName?: string;
    isAdmin?: boolean;
  }) => requisicao<{ usuario: UsuarioAdmin }>("/admin/users", { method: "POST", body: JSON.stringify(dados) }),
  atualizarUsuario: (id: string, dados: Partial<{ username: string; email: string; displayName: string; password: string; isAdmin: boolean; status: string }>) =>
    requisicao<{ usuario: UsuarioAdmin }>(`/admin/users/${id}`, { method: "PATCH", body: JSON.stringify(dados) }),
  removerUsuario: (id: string) =>
    requisicao<{ ok: boolean }>(`/admin/users/${id}`, { method: "DELETE" }),

  // Guildas e GUILD MASTER (Issue #65)
  listarGuildas: (todas = false) =>
    requisicao<{ guildas: Guilda[] }>(`/guildas${todas ? "?todas=1" : ""}`),
  criarGuilda: (dados: { name: string; description?: string }) =>
    requisicao<{ guilda: Guilda }>("/guildas", { method: "POST", body: JSON.stringify(dados) }),
  obterGuilda: (id: string) =>
    requisicao<{ guilda: Guilda; totalMembros: number; totalCampanhas: number }>(`/guildas/${id}`),
  atualizarGuilda: (id: string, dados: Partial<{ name: string; description: string; status: "ativa" | "arquivada" }>) =>
    requisicao<{ guilda: Guilda }>(`/guildas/${id}`, { method: "PATCH", body: JSON.stringify(dados) }),
  transferirResponsavelGuilda: (id: string, userId: string) =>
    requisicao<{ ok: boolean; responsavelAnteriorId: string | null; responsavelId: string }>(`/guildas/${id}/responsavel`, { method: "PUT", body: JSON.stringify({ userId }) }),
  listarMembrosGuilda: (id: string) =>
    requisicao<{ membros: GuildaMembro[] }>(`/guildas/${id}/membros`),
  adicionarMembroGuilda: (id: string, dados: { username?: string; userId?: string }) =>
    requisicao<{ ok: boolean }>(`/guildas/${id}/membros`, { method: "POST", body: JSON.stringify(dados) }),
  atualizarMembroGuilda: (id: string, userId: string, dados: { role?: "gm" | "membro"; status?: "ativo" | "removido" }) =>
    requisicao<{ membro: { userId: string; role: string; status: string } }>(`/guildas/${id}/membros/${userId}`, { method: "PATCH", body: JSON.stringify(dados) }),
  removerMembroGuilda: (id: string, userId: string) =>
    requisicao<{ ok: boolean }>(`/guildas/${id}/membros/${userId}`, { method: "DELETE" }),
  listarCampanhasGuilda: (id: string) =>
    requisicao<{ campanhas: GuildaCampanha[] }>(`/guildas/${id}/campanhas`),
  listarCampanhasCandidatasGuilda: (id: string) =>
    requisicao<{ campanhas: GuildaCampanhaCandidata[] }>(`/guildas/${id}/campanhas-candidatas`),
  vincularCampanhaGuilda: (id: string, campaignId: string, acao: "vincular" | "desvincular") =>
    requisicao<{ ok: boolean }>(`/guildas/${id}/campanhas/${campaignId}`, { method: "PUT", body: JSON.stringify({ acao }) }),

  // Convites internos de guilda (Issue #65) — gestão GM/ADMIN
  listarConvitesInternosGuilda: (id: string) =>
    requisicao<{ convites: ConviteInternoGuilda[] }>(`/guildas/${id}/convites-internos`),
  criarConviteInternoGuilda: (id: string, dados: { validadeHoras: number; maxUsos: number }) =>
    requisicao<{ convite: ConviteInternoGuilda }>(`/guildas/${id}/convites-internos`, { method: "POST", body: JSON.stringify(dados) }),
  revogarConviteInternoGuilda: (id: string, conviteId: string) =>
    requisicao<{ ok: boolean }>(`/guildas/${id}/convites-internos/${conviteId}`, { method: "DELETE" }),
  // Consulta e aceite pelo código opaco do link (qualquer autenticado)
  obterConviteGuilda: (codigo: string) =>
    requisicao<{ convite: ConviteGuildaPreview }>(`/convites-guilda/${encodeURIComponent(codigo)}`),
  aceitarConviteGuilda: (codigo: string) =>
    requisicao<{ ok: boolean; guildaId: string; papel: string }>(`/convites-guilda/${encodeURIComponent(codigo)}/aceitar`, { method: "POST" }),

  // Campanhas (Etapa 3)
  listarCampanhas: () =>
    requisicao<{ campanhas: CampanhaResumo[] }>("/campaigns"),
  criarCampanha: (dados: { name: string; description?: string; system?: string; guildId?: string }) =>
    requisicao<{ campanha: CampanhaResumo }>("/campaigns", { method: "POST", body: JSON.stringify(dados) }),
  obterCampanha: (id: string) =>
    requisicao<{ campanha: CampanhaResumo }>(`/campaigns/${id}`),
  atualizarCampanha: (id: string, dados: Partial<{ name: string; description: string; system: string; status: string; coverImage: string | null; summary: string | null }> & {
    transporte?: { velocidadeCaminhadaKmh: number | null };
  }) =>
    requisicao<{ campanha: Campanha }>(`/campaigns/${id}`, { method: "PATCH", body: JSON.stringify(dados) }),
  listarMembros: (id: string) =>
    requisicao<{ membros: Membro[] }>(`/campaigns/${id}/members`),
  buscarMembros: (id: string, opcoes: {
    busca?: string; limite?: number; offset?: number; somenteAtivos?: boolean;
    somenteElegiveis?: boolean; excluirRemovidos?: boolean; ids?: string[]; usuarios?: string[];
  } = {}) => {
    const params = new URLSearchParams();
    if (opcoes.busca) params.set("busca", opcoes.busca);
    if (opcoes.limite !== undefined) params.set("limite", String(opcoes.limite));
    if (opcoes.offset !== undefined) params.set("offset", String(opcoes.offset));
    if (opcoes.somenteAtivos) params.set("somenteAtivos", "1");
    if (opcoes.somenteElegiveis) params.set("somenteElegiveis", "1");
    if (opcoes.excluirRemovidos) params.set("excluirRemovidos", "1");
    if (opcoes.ids?.length) params.set("ids", opcoes.ids.join(","));
    if (opcoes.usuarios?.length) params.set("usuarios", opcoes.usuarios.join(","));
    const query = params.toString();
    return requisicao<{
      membros: Membro[];
      paginacao?: { limite: number; offset: number; temMais: boolean; mestresAtivos?: number };
    }>(`/campaigns/${id}/members${query ? `?${query}` : ""}`);
  },
  atualizarMembro: (campaignId: string, membershipId: string, dados: { role?: string; status?: string; permissions?: PermissoesMembro }) =>
    requisicao<{ ok: boolean }>(`/campaigns/${campaignId}/members/${membershipId}`, { method: "PATCH", body: JSON.stringify(dados) }),
  removerMembro: (campaignId: string, membershipId: string) =>
    requisicao<{ ok: boolean }>(`/campaigns/${campaignId}/members/${membershipId}`, { method: "DELETE" }),
  transferirTitularidade: (campaignId: string, membershipId: string) =>
    requisicao<{ ok: boolean }>(`/campaigns/${campaignId}/transferir/${membershipId}`, { method: "POST" }),
  criarConvite: (campaignId: string, dados: { role?: string; maxUses?: number; expiresInHours?: number; requiresApproval?: boolean }) =>
    requisicao<{ convite: { id: string; code: string } }>(`/campaigns/${campaignId}/invitations`, { method: "POST", body: JSON.stringify(dados) }),
  listarConvites: (campaignId: string) =>
    requisicao<{ convites: Convite[] }>(`/campaigns/${campaignId}/invitations`),
  revogarConvite: (campaignId: string, invitationId: string) =>
    requisicao<{ ok: boolean }>(`/campaigns/${campaignId}/invitations/${invitationId}`, { method: "PATCH", body: JSON.stringify({ action: "revogar" }) }),

  // Relógio lógico de mundo (#411, spec TG 7279270130) — somente mestre
  obterRelogio: (id: string) =>
    requisicao<{ mundoAgora: number; acumuladoMs: number; vivo: boolean; revisaoPendente?: number; fase?: "diurno" | "noturno" }>(`/campaigns/${id}/relogio`),
  avancarRelogio: (id: string, dados: { tipo: "proximo_dia" | "periodo"; periodo?: { horas?: number; dias?: number }; comandoId: string }) =>
    requisicao<{ ok?: boolean; mundoAntes: number; mundoDepois: number; duracaoMs: number; replay?: boolean }>(`/campaigns/${id}/relogio/avancar`, { method: "POST", body: JSON.stringify(dados) }),

  // Convites públicos (Etapa 3)
  validarConvite: (codigo: string) =>
    requisicao<{ convite: ConviteInfo }>(`/convites/${encodeURIComponent(codigo)}`),
  /** Prévia pública do convite (anônimo) — sem dados de membership. */
  previewConvite: (codigo: string) =>
    requisicao<{ convite: ConvitePreview }>(`/convites/${encodeURIComponent(codigo)}/preview`),
  aceitarConvite: (codigo: string) =>
    requisicao<{ ok: boolean; status: string; mensagem: string }>(`/convites/${encodeURIComponent(codigo)}/aceitar`, { method: "POST" }),

  // Modelos de ficha (Etapa 4)
  listarModelos: (cid: string) =>
    requisicao<{ modelos: ModeloResumo[] }>(`/campaigns/${cid}/sheet-templates`),
  criarModelo: (cid: string, dados: { name: string; description?: string }) =>
    requisicao<{ modelo: { id: string; versionId: string } }>(`/campaigns/${cid}/sheet-templates`, { method: "POST", body: JSON.stringify(dados) }),
  obterModelo: (cid: string, tid: string) =>
    requisicao<{ modelo: ModeloResumo; versoes: VersaoModelo[] }>(`/campaigns/${cid}/sheet-templates/${tid}`),
  atualizarModelo: (cid: string, tid: string, dados: { name?: string; description?: string | null; isActive?: boolean; isDefault?: boolean }) =>
    requisicao<{ modelo: ModeloResumo }>(`/campaigns/${cid}/sheet-templates/${tid}`, { method: "PATCH", body: JSON.stringify(dados) }),
  duplicarModelo: (cid: string, tid: string) =>
    requisicao<{ modelo: { id: string; versionId: string } }>(`/campaigns/${cid}/sheet-templates/${tid}/duplicate`, { method: "POST" }),
  criarVersaoModelo: (cid: string, tid: string) =>
    requisicao<{ versionId: string }>(`/campaigns/${cid}/sheet-templates/${tid}/versions`, { method: "POST" }),
  salvarEstrutura: (cid: string, tid: string, vid: string, estrutura: EstruturaFicha) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/sheet-templates/${tid}/versions/${vid}`, { method: "PUT", body: JSON.stringify({ estrutura }) }),
  publicarVersao: (cid: string, tid: string, versionId: string) =>
    requisicao<{ ok: boolean; version: number }>(`/campaigns/${cid}/sheet-templates/${tid}/publish`, { method: "POST", body: JSON.stringify({ versionId }) }),

  // Personagens (Etapa 4)
  listarPersonagens: (cid: string, arquivados = false, filtros?: {
    q?: string; tipo?: "jogador" | "npc"; status?: string; territorio?: string;
    cursor?: string; limite?: number;
  }) => {
    const params = new URLSearchParams();
    if (arquivados) params.set("arquivados", "1");
    if (filtros?.q) params.set("q", filtros.q);
    if (filtros?.tipo) params.set("tipo", filtros.tipo);
    if (filtros?.status) params.set("status", filtros.status);
    if (filtros?.territorio) params.set("territorio", filtros.territorio);
    if (filtros?.cursor) params.set("cursor", filtros.cursor);
    if (filtros?.limite !== undefined) params.set("limite", String(filtros.limite));
    const qs = params.toString();
    return requisicao<{ personagens: PersonagemResumo[]; nextCursor: string | null }>(
      `/campaigns/${cid}/characters${qs ? `?${qs}` : ""}`);
  },
  criarPersonagem: (cid: string, dados: { name: string; templateVersionId?: string; data?: Record<string, unknown>; isNpc?: boolean }) =>
    requisicao<PersonagemDetalhe>(`/campaigns/${cid}/characters`, { method: "POST", body: JSON.stringify(dados) }),
  obterPersonagem: (charId: string) =>
    requisicao<PersonagemDetalhe>(`/characters/${charId}`),
  definirRetrato: (charId: string, retrato: { tipo: "galeria"; id: string } | { tipo: "arquivo"; arquivoId: string } | null) =>
    requisicao<{ ok: boolean; retrato: RetratoPersonagem | null }>(`/characters/${charId}/retrato`, { method: "PUT", body: JSON.stringify({ retrato }) }),
  uploadRetrato: async (charId: string, arquivo: File) => {
    const res = await fetch(`${API_BASE}/characters/${charId}/retrato/upload`, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-File-Name": encodeURIComponent(arquivo.name),
        "X-File-Mime": arquivo.type || "application/octet-stream",
      },
      body: arquivo,
    });
    const corpo = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError((corpo as { erro?: string }).erro ?? `HTTP ${res.status}`);
    return corpo as { ok: boolean; retrato: RetratoPersonagem | null };
  },
  previaPontos: (charId: string, dados: Record<string, unknown>) =>
    requisicao<{ pontos: ResultadoPontos; validacao?: { ok: boolean; erros: { campoId?: string; codigo: string; mensagem: string }[] } | null }>(`/characters/${charId}/pontos-previa`, { method: "POST", body: JSON.stringify({ dados }) }),
  atualizarPersonagem: (charId: string, dados: { name?: string; data?: Record<string, unknown>; status?: string; overrides?: Record<string, unknown>; ignorarPontos?: boolean; baseUpdatedAt?: string }) =>
    requisicao<PersonagemDetalhe>(`/characters/${charId}`, { method: "PATCH", body: JSON.stringify(dados) }),
  alterarHp: (charId: string, dados: {
    acao: "dano" | "recuperar" | "ajuste";
    quantidade?: number;
    motivo?: string;
    naturezaDanoEspecial?: "fogo" | "luz_solar" | "consagrado" | "sobrenatural";
    encontroId?: string;
    testId?: string;
  }) =>
    requisicao<{ ok: boolean; hp: NonNullable<NonNullable<PersonagemDetalhe["ficha"]>["vida"]>["hp"]; vitalidade?: NonNullable<NonNullable<PersonagemDetalhe["ficha"]>["vida"]>["vitalidade"]; ferimento?: { de: number; para: number } }>(`/characters/${charId}/hp`, { method: "POST", body: JSON.stringify(dados) }),
  alterarTorporVampiro: (charId: string, acao: "colocar" | "retirar") =>
    requisicao<{ ok: boolean; dentroCaixao: boolean; inicioMundoMs: number | null; alterado: boolean }>(
      `/characters/${charId}/vampiro/torpor`, { method: "POST", body: JSON.stringify({ acao }) },
    ),
  alterarVitalidade: (charId: string, nivel: number, motivo?: string) =>
    requisicao<{ ok: boolean; vitalidade: NonNullable<NonNullable<PersonagemDetalhe["ficha"]>["vida"]>["vitalidade"] }>(`/characters/${charId}/vitalidade`, { method: "POST", body: JSON.stringify({ nivel, motivo }) }),
  /** Bônus individual de pontos — somente mestre. */
  /** Somente mestre: decide se a ficha do NPC fica visível para leitura pelos jogadores. */
  definirNpcVisibilidade: (charId: string, visivel: boolean) =>
    requisicao<{ ok: boolean; visivel: boolean }>(`/characters/${charId}/npc-visibilidade`, { method: "POST", body: JSON.stringify({ visivel }) }),
  /** Somente mestre: liga/desliga o NPC no diretório público de habitantes
   *  (flag __npcDiretorio — independente de npc-visibilidade). */
  definirNpcDiretorio: (charId: string, visivel: boolean) =>
    requisicao<{ ok: boolean; visivel: boolean }>(`/characters/${charId}/npc-diretorio`, { method: "POST", body: JSON.stringify({ visivel }) }),

  // Lotes de NPCs (#411) — somente mestre; operação em blocos com cursor.
  listarLotesNpc: (cid: string) =>
    requisicao<{ lotes: NpcLote[] }>(`/campaigns/${cid}/npc/lotes`),
  criarLoteNpc: (cid: string, dados: {
    quantidade: number; perfil: string; perfilVersion?: number;
    blocoTamanho?: number; seed?: string; requestId: string;
    diretorioPadrao?: "catalogo" | "todos_publicos" | "todos_privados";
    escopo?: { territorios?: string[] };
  }) =>
    requisicao<{ lote: NpcLote; replay: boolean; previa: unknown }>(`/campaigns/${cid}/npc/lotes`, { method: "POST", body: JSON.stringify(dados) }),
  commitarLoteNpc: (cid: string, loteId: string, limiteBlocos?: number) =>
    requisicao<{ lote: NpcLote; concluido: boolean; pausado: boolean }>(`/campaigns/${cid}/npc/lotes/${loteId}/commit`, { method: "POST", body: JSON.stringify(limiteBlocos ? { limiteBlocos } : {}) }),
  cancelarLoteNpc: (cid: string, loteId: string) =>
    requisicao<{ lote: NpcLote }>(`/campaigns/${cid}/npc/lotes/${loteId}/cancelar`, { method: "POST" }),
  obterLoteNpc: (cid: string, loteId: string) =>
    requisicao<{ lote: NpcLote; itens: { status: string; total: number }[] }>(`/campaigns/${cid}/npc/lotes/${loteId}`),
  adminPontos: (charId: string, dados: { acao: "conceder" | "remover"; quantidade: number; motivo: string }) =>
    requisicao<{ ok: boolean; pontos: { bonus: number; selado: boolean; historico: { em: string; quantidade: number; motivo: string; autorNome: string | null }[] } }>(`/characters/${charId}/pontos`, { method: "POST", body: JSON.stringify(dados) }),
  excluirPersonagem: (charId: string) =>
    requisicao<{ ok: boolean }>(`/characters/${charId}`, { method: "DELETE" }),
  arquivarPersonagem: (charId: string) =>
    requisicao<{ ok: boolean; statusAnterior?: string; jaArquivado?: boolean }>(`/characters/${charId}/arquivar`, { method: "POST" }),
  desarquivarPersonagem: (charId: string) =>
    requisicao<{ ok: boolean; status?: string }>(`/characters/${charId}/desarquivar`, { method: "POST" }),

  // Painel de defeitos da Mesa — somente mestre (GET /campaigns/:cid/defeitos)
  listarDefeitos: (cid: string) =>
    requisicao<{ personagens: PersonagemComDefeitos[] }>(`/campaigns/${cid}/defeitos`),

  // Regras da campanha (Etapa 5)
  obterRegras: (cid: string) =>
    requisicao<RegrasCampanha>(`/campaigns/${cid}/regras`),
  obterConfigRegras: (cid: string) =>
    requisicao<{ config: ConfigRegrasLeitura }>(`/campaigns/${cid}/regras/config`),
  listarEfeitosCombate: (cid: string) =>
    requisicao<{ elementos: ElementoRegra[] }>(`/campaigns/${cid}/regras/efeitos-combate`),
  listarAcervoCampanha: (cid: string) =>
    requisicao<{ livros: LivroAcervoCampanha[] }>("/campaigns/" + cid + "/regras/acervo"),
  aplicarLivroAcervo: (cid: string, bookId: string, decisoes: Record<string, DecisaoAcervo>, estadoToken: string) =>
    requisicao<ResultadoSyncAcervo>(
      "/campaigns/" + cid + "/regras/acervo/" + bookId + "/aplicar",
      { method: "POST", body: JSON.stringify({ decisoes, estadoToken }) },
    ),
  previaLivroAcervo: (cid: string, bookId: string) =>
    requisicao<DiffAcervoCampanha>("/campaigns/" + cid + "/regras/acervo/" + bookId + "/diff"),
  removerVinculoAcervo: (cid: string, bookId: string) =>
    requisicao<{ ok: boolean }>("/campaigns/" + cid + "/regras/acervo/" + bookId + "/vinculo", { method: "DELETE" }),
  criarElementoRegra: (cid: string, dados: ElementoRegraInput) =>
    requisicao<{ id: string }>(`/campaigns/${cid}/regras/elementos`, { method: "POST", body: JSON.stringify(dados) }),
  atualizarElementoRegra: (cid: string, elementId: string, dados: Partial<ElementoRegraInput>) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/regras/elementos/${elementId}`, { method: "PATCH", body: JSON.stringify(dados) }),
  removerElementoRegra: (cid: string, elementId: string) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/regras/elementos/${elementId}`, { method: "DELETE" }),
  duplicarElementoRegra: (cid: string, elementId: string) =>
    requisicao<{ id: string }>(`/campaigns/${cid}/regras/duplicar/${elementId}`, { method: "POST" }),
  atualizarConfigRegras: (cid: string, config: Partial<ConfigRegras>) =>
    requisicao<{ ok: boolean; config: ConfigRegras }>(`/campaigns/${cid}/regras/config`, { method: "PUT", body: JSON.stringify(config) }),
  semearBiblioteca: (cid: string) =>
    requisicao<{ ok: boolean; inseridos: number }>(`/campaigns/${cid}/regras/seed`, { method: "POST" }),
  validarFichaRegras: (cid: string, characterId: string) =>
    requisicao<ResultadoValidacaoRegras>(`/campaigns/${cid}/regras/validacao/${characterId}`),
  obterVinculaveis: (cid: string) =>
    requisicao<{
      kinds: string[];
      elementos: Record<string, ElementoVinculavel[]>;
      metadadosPoderes?: MetadadoPoder[];
    }>(`/campaigns/${cid}/regras/vinculaveis`),
  /** Simulador da prévia do editor — mesmo pipeline da ficha real, sem gravar nada. */
  simularFicha: (cid: string, dados: { estrutura: EstruturaFicha; dados: Record<string, unknown>; pontosFicticios?: number }) =>
    requisicao<SimulacaoResultado>(`/campaigns/${cid}/regras/simulacao`, { method: "POST", body: JSON.stringify(dados) }),

  // Patrimônio (Etapa 6)
  listarRequisitosPatrimonio: (charId: string) =>
    requisicao<{ requisitos: Record<string, DisponibilidadeAcervo> }>(`/characters/${charId}/patrimonio/requisitos`),
  listarInventario: (charId: string) =>
    requisicao<{ itens: ItemInventario[]; pesoTotal: number | null; pesoMaximo: number | null; pesoExcedido: boolean }>(`/characters/${charId}/inventario`),
  listarInventarioPagina: (charId: string, opcoes: { limite?: number; offset?: number; q?: string; categoria?: string } = {}) => {
    const params = new URLSearchParams({
      limite: String(opcoes.limite ?? 50),
      offset: String(opcoes.offset ?? 0),
    });
    if (opcoes.q) params.set("q", opcoes.q);
    if (opcoes.categoria) params.set("categoria", opcoes.categoria);
    return requisicao<{
      itens: ItemInventario[];
      categorias: string[];
      pesoTotal: number | null;
      pesoMaximo: number | null;
      pesoExcedido: boolean;
      paginacao: { limite: number; offset: number; temMais: boolean };
    }>(`/characters/${charId}/inventario?${params.toString()}`);
  },
  adicionarItem: (charId: string, dados: ItemInventarioInput) =>
    requisicao<{ id: string }>(`/characters/${charId}/inventario`, { method: "POST", body: JSON.stringify(dados) }),
  atualizarItem: (charId: string, itemId: string, dados: Partial<ItemInventarioInput>) =>
    requisicao<{ ok: boolean }>(`/characters/${charId}/inventario/${itemId}`, { method: "PATCH", body: JSON.stringify(dados) }),
  removerItem: (charId: string, itemId: string) =>
    requisicao<{ ok: boolean }>(`/characters/${charId}/inventario/${itemId}`, { method: "DELETE" }),
  transferirItem: (charId: string, itemId: string, destinoCharacterId: string, quantidade?: number) =>
    requisicao<{ ok: boolean }>(`/characters/${charId}/inventario/${itemId}/transferir`, { method: "POST", body: JSON.stringify({ destinoCharacterId, quantidade }) }),
  equiparItem: (charId: string, itemId: string, slot?: string, requestId?: string) =>
    requisicao<{ id: string; deduplicado?: boolean }>(`/characters/${charId}/inventario/${itemId}/equipar`, { method: "POST", body: JSON.stringify({ slot, requestId }) }),
  listarSlotsEquipamento: (charId: string) =>
    requisicao<{ slots: string[] }>(`/characters/${charId}/equipamentos/slots`),
  listarEquipamentos: (charId: string) =>
    requisicao<{ equipamentos: Equipamento[]; slots: string[] }>(`/characters/${charId}/equipamentos`),
  adicionarEquipamento: (charId: string, dados: { name: string; kind?: string; slot?: string; equipped?: boolean; description?: string }) =>
    requisicao<{ id: string }>(`/characters/${charId}/equipamentos`, { method: "POST", body: JSON.stringify(dados) }),
  atualizarEquipamento: (charId: string, equipId: string, dados: { name?: string; kind?: string; slot?: string; equipped?: boolean; description?: string }) =>
    requisicao<{ ok: boolean }>(`/characters/${charId}/equipamentos/${equipId}`, { method: "PATCH", body: JSON.stringify(dados) }),
  desequipar: (charId: string, equipId: string) =>
    requisicao<{ ok: boolean }>(`/characters/${charId}/equipamentos/${equipId}/desequipar`, { method: "POST" }),
  listarVeiculos: (charId: string) =>
    requisicao<{ veiculos: Veiculo[] }>(`/characters/${charId}/veiculos`),
  adicionarVeiculo: (charId: string, dados: VeiculoInput) =>
    requisicao<{ id: string }>(`/characters/${charId}/veiculos`, { method: "POST", body: JSON.stringify(dados) }),
  atualizarVeiculo: (charId: string, veiculoId: string, dados: Partial<VeiculoInput>) =>
    requisicao<{ ok: boolean }>(`/characters/${charId}/veiculos/${veiculoId}`, { method: "PATCH", body: JSON.stringify(dados) }),
  removerVeiculo: (charId: string, veiculoId: string) =>
    requisicao<{ ok: boolean }>(`/characters/${charId}/veiculos/${veiculoId}`, { method: "DELETE" }),
  obterFinanceiro: (charId: string) =>
    requisicao<Financeiro>(`/characters/${charId}/financeiro`),
  obterContasFinanceiro: (charId: string) =>
    requisicao<{ config: Financeiro["config"]; contas: Financeiro["contas"] }>(`/characters/${charId}/financeiro/contas`),
  criarConta: (charId: string, dados: ContaInput) =>
    requisicao<{ id: string }>(`/characters/${charId}/financeiro/contas`, { method: "POST", body: JSON.stringify(dados) }),
  atualizarConta: (charId: string, contaId: string, dados: Partial<ContaInput>) =>
    requisicao<{ ok: boolean }>(`/characters/${charId}/financeiro/contas/${contaId}`, { method: "PATCH", body: JSON.stringify(dados) }),
  movimentar: (charId: string, dados: { accountId: string; tipo: "entrada" | "saida" | "ajuste"; valor: number; descricao?: string; requestId?: string }) =>
    requisicao<{ id: string; saldo: number }>(`/characters/${charId}/financeiro/movimentar`, { method: "POST", body: JSON.stringify(dados) }),
  transferirFinanceiro: (charId: string, dados: { origemAccountId: string; destinoAccountId: string; valor: number; descricao?: string; requestId?: string }) =>
    requisicao<{ ok: boolean; tipo: string }>(`/characters/${charId}/financeiro/transferir`, { method: "POST", body: JSON.stringify(dados) }),
  operacaoFinanceira: (charId: string, dados: { tipo: "compra" | "venda"; accountId?: string; valor?: number; pagar?: boolean; descricao?: string; itemId?: string; item?: ItemInventarioInput; templateId?: string; quantidade?: number; contraparte?: string; requestId?: string; regra?: RegraRef; ignorarPrerequisitos?: boolean }) =>
    requisicao<{ ok: boolean; saldo: number | null; semMovimentacao?: boolean }>(`/characters/${charId}/financeiro/operacao`, { method: "POST", body: JSON.stringify(dados) }),
  estornarOperacao: (charId: string, opId: string) =>
    requisicao<{ ok: boolean; saldo: number | null; semMovimentacao?: boolean }>(`/characters/${charId}/financeiro/operacoes/${encodeURIComponent(opId)}/estornar`, { method: "POST" }),

  // Comércio diegético 1.1.0 (backend: PRs #328/#329 — contrato LOJA-A/B)
  comercioElegibilidade: (charId: string) =>
    requisicao<{ elegivel: boolean; motivos: string[] }>(`/characters/${charId}/comercio/elegibilidade`),
  // ?personagem= obrigatório desde o gate nas leituras (#329 @ 55f8adc):
  // o servidor valida dono/mestre + gateInternet a cada chamada; sem o
  // parâmetro → 400, inelegível → 403 internet_indisponivel sem dados.
  comercioLojas: (cid: string, charId: string, opcoes: { limite?: number; offset?: number } = {}) => {
    const params = new URLSearchParams({
      personagem: charId,
      limite: String(opcoes.limite ?? 20),
      offset: String(opcoes.offset ?? 0),
    });
    return requisicao<{ lojas: LojaComercio[]; paginacao: { total: number; limite: number; offset: number; temMais: boolean } }>(
      `/campaigns/${cid}/comercio/lojas?${params.toString()}`,
    );
  },
  comercioLoja: (cid: string, charId: string, shopId: string) =>
    requisicao<{ loja: LojaComercio }>(
      `/campaigns/${cid}/comercio/lojas/${encodeURIComponent(shopId)}?personagem=${encodeURIComponent(charId)}`,
    ),
  comercioOfertasLoja: (cid: string, charId: string, shopId: string, opcoes: { categoria?: string; limite?: number; offset?: number; incluirInativas?: boolean } = {}) => {
    const params = new URLSearchParams({ personagem: charId, limite: String(opcoes.limite ?? 20), offset: String(opcoes.offset ?? 0) });
    if (opcoes.categoria) params.set("categoria", opcoes.categoria);
    if (opcoes.incluirInativas) params.set("incluirInativas", "1");
    return requisicao<{ ofertas: OfertaComercio[]; categorias: string[]; paginacao: { total: number; limite: number; offset: number; temMais: boolean } }>(
      `/campaigns/${cid}/comercio/lojas/${encodeURIComponent(shopId)}/ofertas?${params.toString()}`,
    );
  },
  criarLoja: (cid: string, dados: { name: string; category?: string; location?: string; description?: string }) =>
    requisicao<{ id: string }>(`/campaigns/${cid}/comercio/lojas`, { method: "POST", body: JSON.stringify(dados) }),
  atualizarLoja: (cid: string, shopId: string, dados: Partial<{ name: string; category: string; location: string; description: string; isOpen: boolean }>) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/comercio/lojas/${shopId}`, { method: "PATCH", body: JSON.stringify(dados) }),
  adicionarGestorLoja: (cid: string, shopId: string, dados: { membershipId: string; role: "gestor" | "proprietario" }) =>
    requisicao<{ id: string }>(`/campaigns/${cid}/comercio/lojas/${shopId}/gestores`, { method: "POST", body: JSON.stringify(dados) }),
  removerGestorLoja: (cid: string, shopId: string, managerId: string) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/comercio/lojas/${shopId}/gestores/${managerId}`, { method: "DELETE" }),
  listarContasLoja: (cid: string, shopId: string) =>
    requisicao<{ contas: ContaLoja[] }>(`/campaigns/${cid}/comercio/lojas/${shopId}/contas`),
  criarContaLoja: (cid: string, shopId: string, dados: { type: string; name: string; balanceReais?: number; currency?: string; papel: "caixa" | "reserva" }) =>
    requisicao<{ id: string }>(`/campaigns/${cid}/comercio/lojas/${shopId}/contas`, { method: "POST", body: JSON.stringify(dados) }),
  criarOfertaLoja: (cid: string, shopId: string, dados: { name: string; category?: string | null; description?: string; priceCents: number; currency?: string; stockQty?: number | null; itemTemplateId?: string }) =>
    requisicao<{ id: string }>(`/campaigns/${cid}/comercio/lojas/${shopId}/ofertas`, { method: "POST", body: JSON.stringify(dados) }),
  atualizarOfertaLoja: (cid: string, shopId: string, offerId: string, dados: Partial<{ name: string; category: string | null; description: string; priceCents: number; currency: string; stockQty: number | null; itemTemplateId: string; isActive: boolean }>) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/comercio/lojas/${shopId}/ofertas/${offerId}`, { method: "PATCH", body: JSON.stringify(dados) }),
  comercioComprar: (charId: string, dados: { shopId: string; accountId: string; items: { offerId: string; qty: number; expectedUnitCents?: number }[]; requestId: string }) =>
    requisicao<{ id: string; replay?: boolean; totalCents?: number; itens?: { offerId: string; name: string; qty: number; unitCents: number }[] }>(`/characters/${charId}/comercio/comprar`, { method: "POST", body: JSON.stringify(dados) }),
  comercioVender: (charId: string, dados: { shopId: string; inventoryEntryId: string; qty: number; accountId: string; expectedUnitCents?: number; requestId: string }) =>
    requisicao<{ id: string; replay?: boolean; totalCents?: number }>(`/characters/${charId}/comercio/vender`, { method: "POST", body: JSON.stringify(dados) }),
  comercioPedidos: (charId: string, opcoes: { limite?: number; offset?: number; direcao?: "compra" | "venda_para_loja" } = {}) => {
    const params = new URLSearchParams({
      limite: String(opcoes.limite ?? 30),
      offset: String(opcoes.offset ?? 0),
    });
    if (opcoes.direcao) params.set("direcao", opcoes.direcao);
    return requisicao<{
      pedidos: PedidoComercioResumo[];
      paginacao: { limite: number; offset: number; temMais: boolean };
    }>(`/characters/${charId}/comercio/pedidos?${params.toString()}`);
  },
  comercioPedido: (charId: string, orderId: string) =>
    requisicao<{ pedido: PedidoComercio }>(`/characters/${charId}/comercio/pedidos/${orderId}`),

  // Catálogo de itens (Etapa 6)
  listarAcervoItens: (cid: string) =>
    requisicao<{ acervo: AcervoCatalogoItem[] }>(`/campaigns/${cid}/inventario/acervo`),
  listarCategoriasCatalogo: (cid: string) =>
    requisicao<{ categorias: string[] }>(`/campaigns/${cid}/inventario/categorias`),
  listarCatalogo: (cid: string) =>
    requisicao<{ itens: ItemCatalogo[]; categorias: string[]; acervo?: AcervoCatalogoItem[] }>(`/campaigns/${cid}/inventario`),
  buscarItensCatalogo: (cid: string, opcoes: { busca?: string; limite?: number; offset?: number } = {}) => {
    const params = new URLSearchParams({
      limite: String(opcoes.limite ?? 30),
      offset: String(opcoes.offset ?? 0),
    });
    if (opcoes.busca) params.set("busca", opcoes.busca);
    return requisicao<{
      itens: Pick<ItemCatalogo, "id" | "name" | "category" | "description">[];
      paginacao: { limite: number; offset: number; temMais: boolean };
    }>(`/campaigns/${cid}/inventario/buscar?${params.toString()}`);
  },
  criarItemCatalogo: (cid: string, dados: ItemCatalogoInput) =>
    requisicao<{ id: string }>(`/campaigns/${cid}/inventario`, { method: "POST", body: JSON.stringify(dados) }),
  atualizarItemCatalogo: (cid: string, templateId: string, dados: Partial<ItemCatalogoInput>) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/inventario/${templateId}`, { method: "PATCH", body: JSON.stringify(dados) }),
  removerItemCatalogo: (cid: string, templateId: string) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/inventario/${templateId}`, { method: "DELETE" }),

  // Sessões / mesa (Etapa 7)
  listarEncontrosCombate: (cid: string) =>
    requisicao<{ encontros: EncontroCombateMesa[] }>(`/campaigns/${cid}/encontros`),
  criarEncontroCombate: (cid: string, dados: {
    nome?: string; local?: string; dados?: number;
    participantes: ParticipanteEntradaCombate[];
    requestId?: string;
  }) => requisicao<{ encontro: EncontroCombateMesa; replay: boolean }>(
    `/campaigns/${cid}/encontros`, { method: "POST", body: JSON.stringify(dados) }),
  atualizarTurnoEncontro: (cid: string, encontroId: string, dados: {
    acao: "avancar" | "voltar" | "definir"; indice?: number;
  }) => requisicao<{ encontro: EncontroCombateMesa }>(
    `/campaigns/${cid}/encontros/${encodeURIComponent(encontroId)}/turno`,
    { method: "POST", body: JSON.stringify(dados) }),
  registrarAcaoLivreCombate: (cid: string, encontroId: string, dados: {
    requestId: string; characterId: string; categoria: string; descricao: string;
    impactoTaticoConfirmado: true; momentoCriticoConfirmado?: boolean;
  }) => requisicao<{ encontro: EncontroCombateMesa; replay: boolean }>(
    `/campaigns/${cid}/encontros/${encodeURIComponent(encontroId)}/acoes-livres`,
    { method: "POST", body: JSON.stringify(dados) }),
  removerEfeitoCombate: (cid: string, encontroId: string, effectId: string, dados: {
    requestId: string; motivo: string;
  }) => requisicao<{ ok: boolean; replay: boolean; encontro: EncontroCombateMesa }>(
    `/campaigns/${cid}/encontros/${encodeURIComponent(encontroId)}/efeitos/${encodeURIComponent(effectId)}/remover`,
    { method: "POST", body: JSON.stringify(dados) }),
  registrarAcaoLegitimaCombate: (cid: string, encontroId: string, dados: {
    requestId: string; categoria: string; descricao: string;
  }) => requisicao<{ encontro: EncontroCombateMesa; replay: boolean }>(
    `/campaigns/${cid}/encontros/${encodeURIComponent(encontroId)}/acoes-legitimas`,
    { method: "POST", body: JSON.stringify(dados) }),
  encerrarEncontroCombate: (cid: string, encontroId: string, requestId: string) =>
    requisicao<{ encontro: EncontroCombateMesa; replay: boolean }>(
      `/campaigns/${cid}/encontros/${encodeURIComponent(encontroId)}/encerrar`,
      { method: "POST", body: JSON.stringify({ requestId }) }),
  listarSessoes: (cid: string) =>
    requisicao<{ sessoes: Sessao[] }>(`/campaigns/${cid}/sessoes`),
  listarSessoesPagina: (cid: string, opcoes: { limite?: number; offset?: number } = {}) => {
    const params = new URLSearchParams({
      limite: String(opcoes.limite ?? 50),
      offset: String(opcoes.offset ?? 0),
    });
    return requisicao<{
      sessoes: Sessao[];
      paginacao: {
        limite: number; offset: number; temMais: boolean; total: number; encerradas: number;
        ultimaEncerrada: Pick<Sessao, "id" | "number" | "name" | "startedAt"> | null;
      };
    }>(`/campaigns/${cid}/sessoes?${params.toString()}`);
  },
  criarSessao: (cid: string, name?: string) =>
    requisicao<{ sessao: Sessao }>(`/campaigns/${cid}/sessoes`, { method: "POST", body: JSON.stringify({ name }) }),
  atualizarSessao: (cid: string, sid: string, dados: { name?: string; summary?: string; status?: "ativa" | "pausada" | "encerrada" }) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/sessoes/${sid}`, { method: "PATCH", body: JSON.stringify(dados) }),
  obterSessao: (cid: string, sid: string) =>
    requisicao<{ sessao: Sessao; turnos: TurnosState }>(`/campaigns/${cid}/sessoes/${sid}`),
  obterEstadoMesa: (cid: string, sid: string) =>
    requisicao<{ sessao: Sessao; turnos: TurnosState; agora: number }>(`/campaigns/${cid}/sessoes/${sid}/estado`),
  listarMensagens: (cid: string, sid: string, limite = 300) =>
    requisicao<{ mensagens: MensagemMesa[] }>(`/campaigns/${cid}/sessoes/${sid}/mensagens?limite=${limite}`),
  listarTestes: (cid: string, sid: string) =>
    requisicao<{ testes: TesteMesa[] }>(`/campaigns/${cid}/sessoes/${sid}/testes`),

  // ---- Etapa 8: diário, anotações, snapshots, histórico ----
  listarAnotacoes: (cid: string, tipo?: string, personagemId?: string) =>
    requisicao<{ anotacoes: Anotacao[] }>(`/campaigns/${cid}/anotacoes?tipo=${tipo ?? "diario"}${personagemId ? `&personagemId=${personagemId}` : ""}`),
  criarAnotacao: (cid: string, dados: Partial<Anotacao> & { tipo?: string; personagemId?: string }) =>
    requisicao<{ id: string }>(`/campaigns/${cid}/anotacoes`, { method: "POST", body: JSON.stringify(dados) }),
  atualizarAnotacao: (cid: string, aid: string, dados: Partial<Anotacao>) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/anotacoes/${aid}`, { method: "PATCH", body: JSON.stringify(dados) }),
  excluirAnotacao: (cid: string, aid: string) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/anotacoes/${aid}`, { method: "DELETE" }),
  anexarArquivoNota: (cid: string, aid: string, fileId: string) =>
    requisicao<{ id: string }>(`/campaigns/${cid}/anotacoes/${aid}/anexos`, { method: "POST", body: JSON.stringify({ fileId }) }),
  removerAnexoNota: (cid: string, aid: string, fileId: string) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/anotacoes/${aid}/anexos/${fileId}`, { method: "DELETE" }),
  historicoSessao: (cid: string, sid: string, opcoes?: {
    limite?: number;
    eventosOffset?: number;
    testesOffset?: number;
    rolagensOffset?: number;
    alteracoesOffset?: number;
  }) => {
    const params = new URLSearchParams();
    if (opcoes) {
      params.set("limite", String(opcoes.limite ?? 100));
      for (const chave of ["eventosOffset", "testesOffset", "rolagensOffset", "alteracoesOffset"] as const) {
        if (opcoes[chave] !== undefined) params.set(chave, String(opcoes[chave]));
      }
    }
    const query = params.toString();
    return requisicao<HistoricoSessao>(`/campaigns/${cid}/sessoes/${sid}/historico${query ? `?${query}` : ""}`);
  },
  listarSnapshots: (cid: string) =>
    requisicao<{ snapshots: Snapshot[] }>(`/campaigns/${cid}/snapshots`),
  listarSnapshotsPagina: (cid: string, opcoes: { limite?: number; offset?: number } = {}) => {
    const params = new URLSearchParams({
      limite: String(opcoes.limite ?? 50),
      offset: String(opcoes.offset ?? 0),
    });
    return requisicao<{
      snapshots: Snapshot[];
      paginacao: { limite: number; offset: number; temMais: boolean; total: number };
    }>(`/campaigns/${cid}/snapshots?${params.toString()}`);
  },
  criarSnapshot: (cid: string, description?: string) =>
    requisicao<{ id: string }>(`/campaigns/${cid}/snapshots`, { method: "POST", body: JSON.stringify({ description }) }),
  restaurarSnapshot: (cid: string, sid: string) =>
    requisicao<{ ok: boolean; preSnapshotId: string; arquivosRecuperados?: number; arquivosAusentes?: string[] }>(`/campaigns/${cid}/snapshots/${sid}/restaurar`, { method: "POST", body: JSON.stringify({ confirmacao: "RESTAURAR" }) }),
  estadoCampanha: (cid: string) =>
    requisicao<EstadoAtualCampanha>(`/campaigns/${cid}/snapshots/estado`),
  listarRestauracoes: (cid: string) =>
    requisicao<{ restauracoes: Restauracao[] }>(`/campaigns/${cid}/snapshots/restauracoes`),
  exportarCampanha: async (cid: string): Promise<PacoteCampanha> => {
    const res = await fetch(`${API_BASE}/campaigns/${cid}/exportar`, { credentials: "same-origin" });
    const corpo = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError((corpo as { erro?: string }).erro ?? `HTTP ${res.status}`);
    return corpo as PacoteCampanha;
  },
  importarCampanha: (pacote: PacoteCampanha, modo: "nova" | "substituir", campaignId?: string) =>
    requisicao<{ ok: boolean; campaignId: string; modo: string; arquivosGravados?: number }>(`/campaigns/importar`, {
      method: "POST",
      body: JSON.stringify({ pacote, modo, campaignId, confirmacao: modo === "substituir" ? "SUBSTITUIR" : undefined }),
    }),

  // ---- Central de Novidades (Issue #42) ----
  listarNovidades: () =>
    requisicao<{ novidades: Novidade[]; naoLidas: number }>("/novidades"),
  novidadesNaoLidas: () =>
    requisicao<{ naoLidas: number }>("/novidades/nao-lidas"),
  obterNovidade: (id: string) =>
    requisicao<{ novidade: Novidade }>(`/novidades/${id}`),
  marcarNovidadeLida: (id: string, revisao: string) =>
    requisicao<{ ok: boolean }>(`/novidades/${id}/lida`, { method: "POST", body: JSON.stringify({ revisao }) }),
  // Administração de novidades (somente admin)
  listarNovidadesAdmin: () =>
    requisicao<{ novidades: NovidadeAdmin[] }>("/admin/novidades"),
  obterNovidadeAdmin: (id: string) =>
    requisicao<{ novidade: NovidadeAdmin }>(`/admin/novidades/${id}`),
  criarNovidade: (dados: NovidadeInput) =>
    requisicao<{ novidade: NovidadeAdmin }>("/admin/novidades", { method: "POST", body: JSON.stringify(dados) }),
  atualizarNovidade: (id: string, dados: Partial<NovidadeInput>) =>
    requisicao<{ novidade: NovidadeAdmin }>(`/admin/novidades/${id}`, { method: "PATCH", body: JSON.stringify(dados) }),
  publicarNovidade: (id: string) =>
    requisicao<{ novidade: NovidadeAdmin }>(`/admin/novidades/${id}/publicar`, { method: "POST" }),
  despublicarNovidade: (id: string) =>
    requisicao<{ novidade: NovidadeAdmin }>(`/admin/novidades/${id}/despublicar`, { method: "POST" }),
  removerNovidade: (id: string) =>
    requisicao<{ ok: boolean }>(`/admin/novidades/${id}`, { method: "DELETE" }),

  // ---- Etapa 9: biblioteca de arquivos ----
  listarArquivos: (cid: string, opcoes: {
    q?: string; pasta?: string; categoria?: string; status?: "aprovado" | "pendente" | "rejeitado";
    cursor?: string; limite?: number;
  } = {}) => {
    const params = new URLSearchParams();
    if (opcoes.q) params.set("q", opcoes.q);
    if (opcoes.pasta) params.set("pasta", opcoes.pasta);
    if (opcoes.categoria) params.set("categoria", opcoes.categoria);
    if (opcoes.status) params.set("status", opcoes.status);
    if (opcoes.cursor) params.set("cursor", opcoes.cursor);
    if (opcoes.limite !== undefined) params.set("limite", String(opcoes.limite));
    const query = params.toString();
    return requisicao<{
      arquivos: ArquivoBiblioteca[];
      nextCursor: string | null;
      limites: { tamanhoMaxMb: number };
      config: { jogadoresEnviam: boolean; espectadorVe: boolean };
    }>(`/campaigns/${cid}/arquivos${query ? `?${query}` : ""}`);
  },
  listarImagensMapa: (cid: string, opcoes: { limite?: number; cursor?: string; ids?: string[]; busca?: string } = {}) => {
    const params = new URLSearchParams();
    if (opcoes.limite !== undefined) params.set("limite", String(opcoes.limite));
    if (opcoes.cursor) params.set("cursor", opcoes.cursor);
    if (opcoes.ids?.length) params.set("ids", opcoes.ids.join(","));
    if (opcoes.busca) params.set("busca", opcoes.busca);
    const qs = params.toString();
    return requisicao<{ arquivos: ImagemMapaBiblioteca[]; nextCursor: string | null }>(
      `/campaigns/${cid}/arquivos/mapas${qs ? `?${qs}` : ""}`,
    );
  },
  listarPastas: (cid: string) =>
    requisicao<{ pastas: PastaBiblioteca[] }>(`/campaigns/${cid}/arquivos/pastas`),
  criarPasta: (cid: string, dados: { name: string; parentId?: string | null }) =>
    requisicao<{ id: string }>(`/campaigns/${cid}/arquivos/pastas`, { method: "POST", body: JSON.stringify(dados) }),
  atualizarPasta: (cid: string, pid: string, dados: { name?: string; parentId?: string | null; allowPlayerUploads?: boolean }) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/arquivos/pastas/${pid}`, { method: "PATCH", body: JSON.stringify(dados) }),
  excluirPasta: (cid: string, pid: string) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/arquivos/pastas/${pid}`, { method: "DELETE" }),
  enviarArquivo: async (cid: string, arquivo: File, meta: { folderId?: string | null; displayName?: string; description?: string; category?: string; visibility?: string; recipients?: string[] }) => {
    const res = await fetch(`${API_BASE}/campaigns/${cid}/arquivos/upload`, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-File-Name": encodeURIComponent(arquivo.name),
        "X-File-Mime": arquivo.type || "application/octet-stream",
        ...(meta.folderId ? { "X-Folder-Id": meta.folderId } : {}),
        ...(meta.displayName ? { "X-Display-Name": encodeURIComponent(meta.displayName) } : {}),
        ...(meta.description ? { "X-Description": encodeURIComponent(meta.description) } : {}),
        ...(meta.category ? { "X-Category": encodeURIComponent(meta.category) } : {}),
        ...(meta.visibility ? { "X-Visibility": meta.visibility } : {}),
        ...(meta.recipients?.length ? { "X-Recipients": meta.recipients.join(",") } : {}),
      },
      body: arquivo,
    });
    const corpo = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError((corpo as { erro?: string }).erro ?? `HTTP ${res.status}`);
    return corpo as { id: string };
  },
  atualizarArquivo: (cid: string, fid: string, dados: Partial<ArquivoBiblioteca>) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/arquivos/${fid}`, { method: "PATCH", body: JSON.stringify(dados) }),
  moderarArquivo: (cid: string, fid: string, acao: "aprovar" | "rejeitar") =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/arquivos/${fid}/moderacao`, { method: "PATCH", body: JSON.stringify({ acao }) }),
  excluirArquivo: (cid: string, fid: string) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/arquivos/${fid}`, { method: "DELETE" }),
  urlArquivo: (cid: string, fid: string, download = false) =>
    `${API_BASE}/campaigns/${cid}/arquivos/${fid}${download ? "?download=1" : ""}`,

  // ---- Etapa 10: administração do servidor ----
  statusServidor: () => requisicao<StatusServidor>("/admin/servidor/status"),
  configServidor: () => requisicao<ConfigServidor>("/admin/servidor/config"),
  salvarConfigServidor: (dados: Partial<ConfigServidor>) =>
    requisicao<{ ok: boolean }>("/admin/servidor/config", { method: "PUT", body: JSON.stringify(dados) }),
  logsServidor: (limite = 200) => requisicao<{ logs: LogServidor[] }>(`/admin/servidor/logs?limite=${limite}`),
  listarBackupsServidor: () => requisicao<{ backups: BackupServidor[] }>("/admin/servidor/backups"),
  criarBackupServidor: (nota?: string) =>
    requisicao<{ id: string; sucesso: boolean; erros: string[] }>("/admin/servidor/backups", { method: "POST", body: JSON.stringify({ nota }) }),
  verificarBackupServidor: (id: string) =>
    requisicao<{ ok: boolean; detalhes: string[] }>(`/admin/servidor/backups/${id}/verificar`, { method: "POST", body: "{}" }),
  restaurarBackupServidor: (id: string, modo: "preparar" | "agora" = "preparar") =>
    requisicao<{ ok: boolean; seguranca?: string; mensagem?: string; proximoPasso?: string }>(`/admin/servidor/backups/${id}/restaurar`, { method: "POST", body: JSON.stringify({ confirmacao: "RESTAURAR", modo }) }),
  desligarServidor: () =>
    requisicao<{ ok: boolean; mensagem?: string }>("/admin/servidor/desligar", { method: "POST", body: "{}" }),

  // ---- Acervo global de livros de regras ----

  listarLivrosAcervo: (q?: string, tipo?: string, incluirExcluidos = false, signal?: AbortSignal) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (tipo) params.set("tipo", tipo);
    if (incluirExcluidos) params.set("incluirExcluidos", "1");
    const qs = params.toString();
    return requisicao<{ livros: LivroAcervoResumo[]; total: number }>(`/biblioteca/livros${qs ? `?${qs}` : ""}`, { signal });
  },
  obterLivroAcervo: (id: string, signal?: AbortSignal) =>
    requisicao<{ livro: LivroAcervoResumo; itens: ItemLivroAcervo[] }>(`/biblioteca/livros/${id}`, { signal }),
  criarLivroAcervo: (dados: LivroAcervoInput) =>
    requisicao<{ livro: LivroAcervoResumo }>("/biblioteca/livros", { method: "POST", body: JSON.stringify(dados) }),
  atualizarLivroAcervo: (id: string, dados: Partial<LivroAcervoInput>) =>
    requisicao<{ livro: LivroAcervoResumo }>(`/biblioteca/livros/${id}`, { method: "PATCH", body: JSON.stringify(dados) }),
  removerLivroAcervo: (id: string, definitivo = false) =>
    requisicao<{ ok: boolean; excluido?: boolean; definitivo?: boolean }>(`/biblioteca/livros/${id}${definitivo ? "?definitivo=1" : ""}`, { method: "DELETE" }),
  restaurarLivroAcervo: (id: string) =>
    requisicao<{ livro: LivroAcervoResumo }>(`/biblioteca/livros/${id}/restaurar`, { method: "POST", body: "{}" }),
  adicionarItemLivro: (bookId: string, dados: ItemLivroInput) =>
    requisicao<{ ok: boolean; id: string }>(`/biblioteca/livros/${bookId}/itens`, { method: "POST", body: JSON.stringify(dados) }),
  atualizarItemLivro: (bookId: string, itemId: string, dados: Partial<ItemLivroInput>) =>
    requisicao<{ ok: boolean }>(`/biblioteca/livros/${bookId}/itens/${itemId}`, { method: "PATCH", body: JSON.stringify(dados) }),
  removerItemLivro: (bookId: string, itemId: string) =>
    requisicao<{ ok: boolean }>(`/biblioteca/livros/${bookId}/itens/${itemId}`, { method: "DELETE" }),
  reordenarItensLivro: (bookId: string, itens: { id: string; ordem: number }[]) =>
    requisicao<{ ok: boolean }>(`/biblioteca/livros/${bookId}/itens/ordem`, { method: "PUT", body: JSON.stringify({ itens }) }),
  previaImportacaoAcervo: (envelope: EnvelopeAcervo) =>
    requisicao<PreviaImportacaoAcervo>("/biblioteca/importar/previa", { method: "POST", body: JSON.stringify(envelope) }),
  confirmarImportacaoAcervo: (envelope: EnvelopeAcervo, decisoes: DecisaoImportacao[]) =>
    requisicao<{ ok: boolean; resultados: { indice: number; titulo: string; acao: string; bookId: string }[] }>(
      "/biblioteca/importar/confirmar",
      { method: "POST", body: JSON.stringify({ envelope, decisoes: { decisoes } }) }
    ),
  urlExportarAcervo: () => `${API_BASE}/biblioteca/exportar`,
  urlExportarLivro: (id: string) => `${API_BASE}/biblioteca/livros/${id}/exportar`,
  listarBackupsLivro: (bookId: string, signal?: AbortSignal) =>
    requisicao<{ backups: BackupLivro[] }>(`/biblioteca/livros/${bookId}/backups`, { signal }),
  obterBackupLivro: (backupId: string) =>
    requisicao<{ backup: { id: string; bookId: string; motivo: string; createdAt: string; snapshot: unknown } }>(`/biblioteca/backups/${backupId}`),
  restaurarBackupLivro: (backupId: string) =>
    requisicao<{ ok: boolean }>(`/biblioteca/backups/${backupId}/restaurar`, { method: "POST", body: "{}" }),

  // ---- Cadastro civil / órgãos / território (1.1.3 F1+F2, #411) ----
  // DP-civil: `dadosRestritos` só vem na resposta para titular/Mestre —
  // o tipo opcional reflete isso; a UI nunca deve renderizá-lo para
  // terceiros (o servidor já o omite).
  civilDoPersonagem: (cid: string, characterId: string) =>
    requisicao<{ registro: CivilRegistro }>(`/campaigns/${cid}/civil/personagens/${encodeURIComponent(characterId)}`),
  civilCriar: (cid: string, dados: CivilRegistroInput) =>
    requisicao<{ registro: { id: string; situacao: string } }>(`/campaigns/${cid}/civil`, { method: "POST", body: JSON.stringify(dados) }),
  civilAtualizar: (cid: string, id: string, dados: Partial<CivilRegistroInput> & { nomeSocial?: string | null; dadosRestritos?: Record<string, unknown> }) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/civil/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(dados) }),
  civilEventos: (cid: string, filtro: {
    organId?: string; characterId?: string; limite?: number; cursor?: string;
  }) => {
    const qs = new URLSearchParams();
    if (filtro.organId) qs.set("organId", filtro.organId);
    if (filtro.characterId) qs.set("characterId", filtro.characterId);
    if (filtro.limite !== undefined) qs.set("limite", String(filtro.limite));
    if (filtro.cursor) qs.set("cursor", filtro.cursor);
    const sufixo = qs.size ? `?${qs}` : "";
    return requisicao<{ eventos: CivilEvento[]; proximoCursor: string | null }>(`/campaigns/${cid}/civil/eventos${sufixo}`);
  },
  // F3 — diretório de órgãos (leitura; escrita continua só mestre).
  territorios: (cid: string) =>
    requisicao<{ territorios: Territorio[] }>(`/campaigns/${cid}/territorios`),
  orgaos: (cid: string, filtro?: {
    territoryId?: string; tipo?: string; q?: string; status?: string;
    limite?: number; cursor?: string;
  }) => {
    const qs = new URLSearchParams();
    if (filtro?.territoryId) qs.set("territoryId", filtro.territoryId);
    if (filtro?.tipo) qs.set("tipo", filtro.tipo);
    if (filtro?.q) qs.set("q", filtro.q);
    if (filtro?.status) qs.set("status", filtro.status);
    if (filtro?.limite !== undefined) qs.set("limite", String(filtro.limite));
    if (filtro?.cursor) qs.set("cursor", filtro.cursor);
    const sufixo = qs.size ? `?${qs}` : "";
    return requisicao<{ orgaos: OrgaoResumo[]; nextCursor?: string | null }>(`/campaigns/${cid}/orgaos${sufixo}`);
  },
  orgaosResumoTerritorios: (cid: string) =>
    requisicao<{ contagens: { territoryId: string; total: number }[] }>(`/campaigns/${cid}/orgaos/resumo-territorios`),
  criarOrgao: (cid: string, dados: OrgaoInput) =>
    requisicao<{ orgao: { id: string } }>(`/campaigns/${cid}/orgaos`, {
      method: "POST", body: JSON.stringify(dados),
    }),
  atualizarOrgao: (cid: string, orgaoId: string, dados: Partial<OrgaoInput>) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/orgaos/${encodeURIComponent(orgaoId)}`, {
      method: "PATCH", body: JSON.stringify(dados),
    }),
  orgaoDetalhe: (cid: string, orgaoId: string, pagina?: { cursor?: string; limite?: number }) => {
    const qs = new URLSearchParams();
    if (pagina?.cursor) qs.set("cursor", pagina.cursor);
    if (pagina?.limite) qs.set("limite", String(pagina.limite));
    const sufixo = qs.size ? `?${qs}` : "";
    return requisicao<OrgaoDetalhe>(`/campaigns/${cid}/orgaos/${encodeURIComponent(orgaoId)}${sufixo}`);
  },
  orgaoMembros: (cid: string, orgaoId: string, pagina: { cursor?: string; limite?: number }) => {
    const qs = new URLSearchParams();
    if (pagina.cursor) qs.set("cursor", pagina.cursor);
    if (pagina.limite) qs.set("limite", String(pagina.limite));
    const sufixo = qs.size ? `?${qs}` : "";
    return requisicao<{ membros: MembroOrgao[]; nextCursor: string | null }>(
      `/campaigns/${cid}/orgaos/${encodeURIComponent(orgaoId)}/membros${sufixo}`);
  },
  // COMUNIDADE-2 (v1.1.4, contrato-mãe #623) — instituições e instalações.
  instituicoes: (cid: string, filtro?: {
    q?: string; tipo?: string; estadoOperacional?: string;
    territoryId?: string; worldPlaceId?: string; arquivados?: boolean;
    limite?: number; offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (filtro?.q) qs.set("q", filtro.q);
    if (filtro?.tipo) qs.set("tipo", filtro.tipo);
    if (filtro?.estadoOperacional) qs.set("estadoOperacional", filtro.estadoOperacional);
    if (filtro?.territoryId) qs.set("territoryId", filtro.territoryId);
    if (filtro?.worldPlaceId) qs.set("worldPlaceId", filtro.worldPlaceId);
    if (filtro?.arquivados) qs.set("arquivados", "1");
    if (filtro?.limite !== undefined) qs.set("limite", String(filtro.limite));
    if (filtro?.offset !== undefined) qs.set("offset", String(filtro.offset));
    const sufixo = qs.size ? `?${qs}` : "";
    return requisicao<{
      instituicoes: InstituicaoCampanha[]; total: number; limite: number; offset: number;
    }>(`/campaigns/${cid}/instituicoes${sufixo}`);
  },
  instituicaoDetalhe: (cid: string, id: string, opcoes?: { arquivados?: boolean }) =>
    requisicao<{ instituicao: InstituicaoCampanha; instalacoes: InstalacaoCampanha[] }>(
      `/campaigns/${cid}/instituicoes/${encodeURIComponent(id)}${opcoes?.arquivados ? "?arquivados=1" : ""}`),
  instituicaoInstalacoes: (cid: string, id: string, opcoes?: {
    arquivados?: boolean; limite?: number; offset?: number;
  }) => {
    const qs = new URLSearchParams();
    if (opcoes?.arquivados) qs.set("arquivados", "1");
    if (opcoes?.limite !== undefined) qs.set("limite", String(opcoes.limite));
    if (opcoes?.offset !== undefined) qs.set("offset", String(opcoes.offset));
    const sufixo = qs.size ? `?${qs}` : "";
    return requisicao<{
      instalacoes: InstalacaoCampanha[]; total: number; limite: number; offset: number;
    }>(`/campaigns/${cid}/instituicoes/${encodeURIComponent(id)}/instalacoes${sufixo}`);
  },
  instituicaoCriar: (cid: string, dados: InstituicaoInput) =>
    requisicao<{ instituicao: InstituicaoCampanha; replay: boolean }>(`/campaigns/${cid}/instituicoes`, {
      method: "POST", body: JSON.stringify(dados),
    }),
  instituicaoAtualizar: (cid: string, id: string, dados: InstituicaoInput) =>
    requisicao<{ instituicao: InstituicaoCampanha; replay: boolean }>(
      `/campaigns/${cid}/instituicoes/${encodeURIComponent(id)}`, {
        method: "PATCH", body: JSON.stringify(dados),
      }),
  instituicaoArquivar: (cid: string, id: string, dados: { motivo: string; requestId?: string }) =>
    requisicao<{ instituicao: InstituicaoCampanha; replay: boolean }>(
      `/campaigns/${cid}/instituicoes/${encodeURIComponent(id)}/arquivar`, {
        method: "POST", body: JSON.stringify(dados),
      }),
  instituicaoDesarquivar: (cid: string, id: string, dados: { motivo: string; requestId?: string }) =>
    requisicao<{ instituicao: InstituicaoCampanha; replay: boolean }>(
      `/campaigns/${cid}/instituicoes/${encodeURIComponent(id)}/desarquivar`, {
        method: "POST", body: JSON.stringify(dados),
      }),
  instalacaoCriar: (cid: string, instituicaoId: string, dados: InstalacaoInput) =>
    requisicao<{ instalacao: InstalacaoCampanha; replay: boolean }>(
      `/campaigns/${cid}/instituicoes/${encodeURIComponent(instituicaoId)}/instalacoes`, {
        method: "POST", body: JSON.stringify(dados),
      }),
  instalacaoAtualizar: (cid: string, instituicaoId: string, instalacaoId: string, dados: InstalacaoInput) =>
    requisicao<{ instalacao: InstalacaoCampanha; replay: boolean }>(
      `/campaigns/${cid}/instituicoes/${encodeURIComponent(instituicaoId)}/instalacoes/${encodeURIComponent(instalacaoId)}`, {
        method: "PATCH", body: JSON.stringify(dados),
      }),
  instalacaoArquivar: (cid: string, instituicaoId: string, instalacaoId: string, dados: { motivo: string; requestId?: string }) =>
    requisicao<{ instalacao: InstalacaoCampanha; replay: boolean }>(
      `/campaigns/${cid}/instituicoes/${encodeURIComponent(instituicaoId)}/instalacoes/${encodeURIComponent(instalacaoId)}/arquivar`, {
        method: "POST", body: JSON.stringify(dados),
      }),
  instalacaoDesarquivar: (cid: string, instituicaoId: string, instalacaoId: string, dados: { motivo: string; requestId?: string }) =>
    requisicao<{ instalacao: InstalacaoCampanha; replay: boolean }>(
      `/campaigns/${cid}/instituicoes/${encodeURIComponent(instituicaoId)}/instalacoes/${encodeURIComponent(instalacaoId)}/desarquivar`, {
        method: "POST", body: JSON.stringify(dados),
      }),
  // F4 — gestão territorial (escrita só mestre; servidor é a barreira).
  territorioCriar: (cid: string, dados: TerritorioInput) =>
    requisicao<{ territorio: { id: string } }>(`/campaigns/${cid}/territorios`, { method: "POST", body: JSON.stringify(dados) }),
  territorioAtualizar: (cid: string, id: string, dados: Partial<TerritorioInput>) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/territorios/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(dados) }),
  territorioExcluir: (cid: string, id: string) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/territorios/${encodeURIComponent(id)}`, { method: "DELETE" }),

  // ---- Lugares físicos da campanha (world_places) ----
  tiposLugar: () => requisicao<{ tipos: TipoLugar[] }>("/place-types"),
  lugares: (cid: string, filtro?: {
    busca?: string; incluirArquivados?: boolean; limite?: number; cursor?: string; ids?: string[];
    mapaFileId?: string; semMapa?: boolean; comPosicao?: boolean; semPosicao?: boolean;
  }) => {
    const qs = new URLSearchParams();
    if (filtro?.busca) qs.set("busca", filtro.busca);
    if (filtro?.incluirArquivados) qs.set("incluirArquivados", "true");
    if (filtro?.limite) qs.set("limite", String(filtro.limite));
    if (filtro?.cursor) qs.set("cursor", filtro.cursor);
    if (filtro?.ids?.length) qs.set("ids", filtro.ids.join(","));
    if (filtro?.mapaFileId) qs.set("mapaFileId", filtro.mapaFileId);
    if (filtro?.semMapa) qs.set("semMapa", "true");
    if (filtro?.comPosicao) qs.set("comPosicao", "true");
    if (filtro?.semPosicao) qs.set("semPosicao", "true");
    const sufixo = qs.size ? `?${qs}` : "";
    return requisicao<{ lugares: LugarCampanha[]; nextCursor: string | null }>(`/campaigns/${cid}/lugares${sufixo}`);
  },
  lugarDetalhe: (cid: string, id: string) =>
    requisicao<{ lugar: LugarCampanha }>(`/campaigns/${cid}/lugares/${encodeURIComponent(id)}`),
  listarLugaresMapa: (cid: string, filtro: {
    mapaFileId?: string; semMapa?: boolean; comPosicao?: boolean; semPosicao?: boolean;
    limite?: number; cursor?: string;
  } = {}) => {
    const qs = new URLSearchParams({ projecao: "mapa" });
    if (filtro.mapaFileId) qs.set("mapaFileId", filtro.mapaFileId);
    if (filtro.semMapa) qs.set("semMapa", "true");
    if (filtro.comPosicao) qs.set("comPosicao", "true");
    if (filtro.semPosicao) qs.set("semPosicao", "true");
    if (filtro.limite !== undefined) qs.set("limite", String(filtro.limite));
    if (filtro.cursor) qs.set("cursor", filtro.cursor);
    return requisicao<{ lugares: LugarMapaCanvas[]; nextCursor: string | null }>(
      `/campaigns/${cid}/lugares?${qs.toString()}`,
    );
  },
  lugarCriar: (cid: string, dados: LugarInput) =>
    requisicao<{ lugar: LugarCampanha }>(`/campaigns/${cid}/lugares`, { method: "POST", body: JSON.stringify(dados) }),
  lugarAtualizar: (cid: string, id: string, dados: Partial<LugarInput>) =>
    requisicao<{ lugar: LugarCampanha }>(`/campaigns/${cid}/lugares/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(dados) }),
  lugarArquivar: (cid: string, id: string) =>
    requisicao<{ lugar: LugarCampanha }>(`/campaigns/${cid}/lugares/${encodeURIComponent(id)}/arquivar`, { method: "POST", body: "{}" }),

  // ---- Caminhos físicos explícitos (N-MAPA-3) ----
  caminhos: async (cid: string, personagem?: string) => {
    const caminhos: CaminhoCampanha[] = [];
    let cursor: string | null = null;
    let visao: "mestre" | "habitante" | null = null;
    do {
      const qs = new URLSearchParams();
      if (personagem) qs.set("personagem", personagem);
      if (cursor) qs.set("cursor", cursor);
      const sufixo = qs.size ? `?${qs.toString()}` : "";
      const pagina = await requisicao<{
        caminhos: CaminhoCampanha[];
        visao: "mestre" | "habitante";
        nextCursor?: string | null;
      }>(`/campaigns/${cid}/caminhos${sufixo}`);
      caminhos.push(...pagina.caminhos);
      visao = pagina.visao;
      const proximo = pagina.nextCursor ?? null;
      if (proximo && proximo === cursor) throw new Error("Paginação de caminhos não avançou o cursor.");
      cursor = proximo;
    } while (cursor);
    return { caminhos, visao: visao ?? (personagem ? "habitante" : "mestre") };
  },
  caminhosPagina: (cid: string, opcoes: { cursor?: string; limite?: number; personagem?: string } = {}) => {
    const params = new URLSearchParams();
    if (opcoes.cursor) params.set("cursor", opcoes.cursor);
    if (opcoes.limite !== undefined) params.set("limite", String(opcoes.limite));
    if (opcoes.personagem) params.set("personagem", opcoes.personagem);
    const qs = params.toString();
    return requisicao<{
      caminhos: CaminhoCampanha[];
      visao: "mestre" | "habitante";
      nextCursor?: string | null;
    }>(`/campaigns/${cid}/caminhos${qs ? `?${qs}` : ""}`);
  },
  caminhoCriar: (cid: string, dados: CaminhoInput) =>
    requisicao<{ caminho: CaminhoCampanha; replay?: boolean }>(`/campaigns/${cid}/caminhos`, { method: "POST", body: JSON.stringify(dados) }),
  caminhoAtualizar: (cid: string, id: string, dados: Partial<CaminhoInput>) =>
    requisicao<{ caminho: CaminhoCampanha }>(`/campaigns/${cid}/caminhos/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(dados) }),
  caminhoArquivar: (cid: string, id: string) =>
    requisicao<{ caminho: CaminhoCampanha }>(`/campaigns/${cid}/caminhos/${encodeURIComponent(id)}/arquivar`, { method: "POST", body: "{}" }),

  /** Reposicionamento administrativo de personagem para um lugar ativo.
   *  O servidor recusa a ação se houver deslocamento pendente/em trânsito. */
  reposicionarPersonagem: (cid: string, characterId: string, placeId: string) =>
    requisicao<{ personagem: { id: string; currentPlaceId: string } }>(
      `/campaigns/${cid}/personagens/${encodeURIComponent(characterId)}/reposicionar`,
      { method: "POST", body: JSON.stringify({ placeId }) },
    ),

  // Visão integral e administrativa da população NPC — acesso exclusivo do Mestre.
  mapaPopulacaoMestre: (cid: string, opcoes: { cursor?: string; limite?: number; busca?: string } = {}) => {
    const params = new URLSearchParams();
    if (opcoes.cursor) params.set("cursor", opcoes.cursor);
    if (opcoes.busca?.trim()) params.set("busca", opcoes.busca.trim());
    params.set("limite", String(opcoes.limite ?? 100));
    return requisicao<PaginaPopulacaoMapaMestre>(
      `/campaigns/${cid}/mapa/populacao?${params.toString()}`,
    );
  },

  // Geocodificação e residência de personagem (#600): moradia é registro
  // próprio; não escreve em characters.data nem altera residencePropertyId.
  geocodificarEndereco: (cid: string, consulta: string) =>
    requisicao<{ resultados: ResultadoGeocodificacaoEndereco[]; atribuicao: string }>(
      `/campaigns/${cid}/geocodificar?q=${encodeURIComponent(consulta)}`,
    ),
  personagemResidencia: (cid: string, characterId: string) =>
    requisicao<{ residencia: ResidenciaPersonagem | null }>(
      `/campaigns/${cid}/personagens/${encodeURIComponent(characterId)}/residencia`,
    ),
  personagemResidenciaDefinir: (cid: string, characterId: string, dados: {
    anchorPlaceId: string; displayName: string; city?: string | null; country?: string | null;
    lat: number; lon: number; osmType: string; osmId: string;
    osmClass?: string | null; osmCategory?: string | null;
  }) => requisicao<{ residencia: ResidenciaPersonagem }>(
    `/campaigns/${cid}/personagens/${encodeURIComponent(characterId)}/residencia`,
    { method: "PUT", body: JSON.stringify(dados) },
  ),
  personagemResidenciaRemover: (cid: string, characterId: string) =>
    requisicao<{ ok: boolean; removida: boolean }>(
      `/campaigns/${cid}/personagens/${encodeURIComponent(characterId)}/residencia`,
      { method: "DELETE" },
    ),
  deslocamentoCriar: (cid: string, characterId: string, dados: {
    toPlaceId: string; modo: "caminhada" | "veiculo_proprio" | "transporte_publico";
    requestId: string; contexto?: Record<string, unknown>;
  }) => requisicao<{ deslocamento: { id: string; status: string } }>(
    `/campaigns/${cid}/personagens/${encodeURIComponent(characterId)}/deslocamento`,
    { method: "POST", body: JSON.stringify(dados) },
  ),

  // Marcadores narrativos do mapa (#555) — gestão exclusiva do Mestre.
  listarMarcadoresMapa: (cid: string, opcoes: { cursor?: string; limite?: number } = {}) => {
    const params = new URLSearchParams();
    if (opcoes.cursor) params.set("cursorMarcadores", opcoes.cursor);
    params.set("limiteMarcadores", String(opcoes.limite ?? 100));
    return requisicao<{ marcadores: MarcadorMapa[]; proximoCursorMarcadores: string | null }>(
      `/campaigns/${cid}/mapa/marcadores?${params.toString()}`);
  },
  // Projeção completa da cena por personagem — o servidor aplica alcance e ACL.
  mapaCenaPersonagem: (cid: string, characterId: string, opcoes: {
    cursorMarcadores?: string;
    limiteMarcadores?: number;
    cursorPersonagens?: string;
    limitePersonagens?: number;
    visaoMestre?: boolean;
  } = {}) => {
    const params = new URLSearchParams({ personagem: characterId });
    if (opcoes.cursorMarcadores) params.set("cursorMarcadores", opcoes.cursorMarcadores);
    if (opcoes.cursorPersonagens !== undefined) params.set("cursorPersonagens", opcoes.cursorPersonagens);
    if (opcoes.visaoMestre) params.set("visao", "mestre");
    params.set("limiteMarcadores", String(opcoes.limiteMarcadores ?? 100));
    params.set("limitePersonagens", String(opcoes.limitePersonagens ?? 50));
    return requisicao<MapaCenaPersonagem>(`/campaigns/${cid}/mapa?${params.toString()}`);
  },
  // Compatibilidade do editor: mantém o retorno de marcadores da projeção de habitante.
  listarMarcadoresMapaPersonagem: (cid: string, characterId: string, opcoes: { cursor?: string; limite?: number } = {}) => {
    const params = new URLSearchParams({ personagem: characterId });
    if (opcoes.cursor) params.set("cursorMarcadores", opcoes.cursor);
    params.set("limiteMarcadores", String(opcoes.limite ?? 100));
    return requisicao<{ marcadores: MarcadorMapaPersonagem[]; proximoCursorMarcadores: string | null }>(
      `/campaigns/${cid}/mapa?${params.toString()}`);
  },
  criarMarcadorMapa: (cid: string, dados: MarcadorMapaInput) =>
    requisicao<MarcadorMapa>(`/campaigns/${cid}/mapa/marcadores`, { method: "POST", body: JSON.stringify(dados) }),
  atualizarMarcadorMapa: (cid: string, id: string, dados: Partial<MarcadorMapaInput> & { expectedUpdatedAt: string }) =>
    requisicao<MarcadorMapa>(`/campaigns/${cid}/mapa/marcadores/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(dados) }),

  // ---- F5b — avaliação e progressão de cargo (1.1.3, #411) ----
  orgaoMembroAvaliacoes: (cid: string, memberId: string) =>
    requisicao<{ avaliacoes: AvaliacaoOrgao[] }>(`/campaigns/${cid}/orgaos/membros/${encodeURIComponent(memberId)}/avaliacoes`),
  orgaoMembroAvaliar: (cid: string, memberId: string, dados: { periodo: string; resultado: "insuficiente" | "adequada" | "destaque"; justificativa: string; characterId?: string }) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/orgaos/membros/${encodeURIComponent(memberId)}/avaliacoes`, { method: "POST", body: JSON.stringify(dados) }),
  orgaoMembroProgredir: (cid: string, memberId: string, dados: { novoCargo: string; justificativa: string }) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/orgaos/membros/${encodeURIComponent(memberId)}/progressao`, { method: "POST", body: JSON.stringify(dados) }),

  // Board global self-scoped + descoberta gestor + gestão via
  // acessoEmpresa. Tipos no fim do arquivo (seção F6c).
  trabalhoVagas: (cid: string, opcoes: { categoria?: string; limite?: number; offset?: number } = {}) => {
    const params = new URLSearchParams({ limite: String(opcoes.limite ?? 25), offset: String(opcoes.offset ?? 0) });
    if (opcoes.categoria) params.set("categoria", opcoes.categoria);
    return requisicao<{ vagas: VagaBoard[]; categorias: string[]; paginacao: { total: number; limite: number; offset: number; temMais: boolean } }>(
      `/campaigns/${cid}/trabalho/vagas?${params.toString()}`,
    );
  },
  trabalhoEmpresas: (cid: string) =>
    requisicao<{ empresas: EmpresaGestao[] }>(`/campaigns/${cid}/trabalho/empresas`),
  trabalhoCandidaturas: (cid: string, opcoes: { limite?: number; offset?: number } = {}) => {
    const params = new URLSearchParams({
      limite: String(opcoes.limite ?? 50),
      offset: String(opcoes.offset ?? 0),
    });
    return requisicao<{
      candidaturas: CandidaturaMinha[];
      paginacao: { total: number; limite: number; offset: number; temMais: boolean };
    }>(`/campaigns/${cid}/trabalho/candidaturas?${params.toString()}`);
  },
  empresasListar: (cid: string) =>
    requisicao<{ empresas: EmpresaResumo[] }>(`/campaigns/${cid}/companies`),
  empresaCriar: (cid: string, dados: { name: string; category?: string; description?: string; data?: Record<string, unknown> }) =>
    requisicao<{ id: string }>(`/campaigns/${cid}/companies`, { method: "POST", body: JSON.stringify(dados) }),
  empresaObter: (cid: string, empresaId: string) =>
    requisicao<{ empresa: EmpresaCorridasDetalhe; contas: EmpresaCorridasDetalhe["contas"]; lojas: unknown[] }>(`/campaigns/${cid}/companies/${encodeURIComponent(empresaId)}`),
  empresaContaCriar: (cid: string, empresaId: string, dados: { type: string; name: string; balanceReais?: number; currency?: string }) =>
    requisicao<{ id: string }>(`/campaigns/${cid}/companies/${encodeURIComponent(empresaId)}/contas`, { method: "POST", body: JSON.stringify(dados) }),

  // ---- Transporte por aplicativo (F9g) ----
  corridasLugares: (cid: string, cursor?: string, busca?: string) => {
    const params = new URLSearchParams({ limite: "50", comPosicao: "true" });
    if (cursor) params.set("cursor", cursor);
    if (busca?.trim()) params.set("busca", busca.trim());
    return requisicao<{ lugares: LugarCampanha[]; nextCursor: string | null }>(
      `/campaigns/${cid}/lugares?${params.toString()}`,
    );
  },
  corridasMinhas: (cid: string, opcoes: { limite?: number; offset?: number } = {}) => {
    const params = new URLSearchParams({ limite: String(opcoes.limite ?? 50), offset: String(opcoes.offset ?? 0) });
    return requisicao<{
      corridas: CorridaResumo[];
      paginacao: { total: number; limite: number; offset: number; temMais: boolean };
    }>(`/campaigns/${cid}/corridas?${params.toString()}`);
  },
  corridasAbertas: (cid: string, opcoes: { limite?: number; offset?: number } = {}) => {
    const params = new URLSearchParams({ fila: "abertas", limite: String(opcoes.limite ?? 50), offset: String(opcoes.offset ?? 0) });
    return requisicao<{
      corridas: CorridaResumo[];
      paginacao: { total: number; limite: number; offset: number; temMais: boolean };
    }>(`/campaigns/${cid}/corridas?${params.toString()}`);
  },
  corridaSolicitar: (cid: string, dados: { destinoPlaceId: string; origemPlaceId: string; passageiroCharacterId: string; requestId: string }) =>
    requisicao<{ corrida: CorridaResumo }>(`/campaigns/${cid}/corridas`, { method: "POST", body: JSON.stringify(dados) }),
  corridaModoMotoristaObter: (cid: string, characterId: string) =>
    requisicao<{ characterId: string; modo_motorista: boolean }>(`/campaigns/${cid}/corridas/presenca?character_id=${encodeURIComponent(characterId)}`),
  corridaModoMotorista: (cid: string, characterId: string, modo: boolean) =>
    requisicao<{ characterId: string; modo_motorista: boolean }>(`/campaigns/${cid}/corridas/presenca`, { method: "POST", body: JSON.stringify({ character_id: characterId, modo_motorista: modo }) }),
  corridaAceitar: (cid: string, rideId: string, dados: { motoristaCharacterId?: string; veiculoId?: string; requestId: string }) =>
    requisicao<{ corrida: CorridaResumo }>(`/campaigns/${cid}/corridas/${encodeURIComponent(rideId)}/aceitar`, { method: "POST", body: JSON.stringify(dados) }),
  corridaACaminho: (cid: string, rideId: string) =>
    requisicao<{ corrida: CorridaResumo }>(`/campaigns/${cid}/corridas/${encodeURIComponent(rideId)}/a-caminho`, { method: "POST", body: JSON.stringify({}) }),
  corridaIniciar: (cid: string, rideId: string) =>
    requisicao<{ corrida: CorridaResumo }>(`/campaigns/${cid}/corridas/${encodeURIComponent(rideId)}/iniciar`, { method: "POST", body: JSON.stringify({}) }),
  corridaConcluir: (cid: string, rideId: string) =>
    requisicao<{ corrida: CorridaResumo }>(`/campaigns/${cid}/corridas/${encodeURIComponent(rideId)}/concluir`, { method: "POST", body: JSON.stringify({ requestId: crypto.randomUUID() }) }),
  corridaCancelar: (cid: string, rideId: string) =>
    requisicao<{ corrida: CorridaResumo }>(`/campaigns/${cid}/corridas/${encodeURIComponent(rideId)}/cancelar`, { method: "POST", body: JSON.stringify({ requestId: crypto.randomUUID() }) }),
  empresaVagas: (cid: string, empresaId: string) =>
    requisicao<{ vagas: VagaEmpresa[] }>(`/campaigns/${cid}/companies/${encodeURIComponent(empresaId)}/vagas`),
  empresaVagaCriar: (cid: string, empresaId: string, dados: VagaInput) =>
    requisicao<{ id: string; replay?: boolean }>(`/campaigns/${cid}/companies/${encodeURIComponent(empresaId)}/vagas`, { method: "POST", body: JSON.stringify(dados) }),
  empresaVagaEditar: (cid: string, empresaId: string, vagaId: string, dados: Partial<VagaInput>) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/companies/${encodeURIComponent(empresaId)}/vagas/${encodeURIComponent(vagaId)}`, { method: "PATCH", body: JSON.stringify(dados) }),
  empresaVagaFechar: (cid: string, empresaId: string, vagaId: string) =>
    requisicao<{ ok: boolean; replay?: boolean }>(`/campaigns/${cid}/companies/${encodeURIComponent(empresaId)}/vagas/${encodeURIComponent(vagaId)}/fechar`, { method: "POST" }),
  empresaVagaCancelar: (cid: string, empresaId: string, vagaId: string) =>
    requisicao<{ ok: boolean; replay?: boolean }>(`/campaigns/${cid}/companies/${encodeURIComponent(empresaId)}/vagas/${encodeURIComponent(vagaId)}/cancelar`, { method: "POST" }),
  empresaVagaCandidaturas: (cid: string, empresaId: string, vagaId: string, opcoes: { limite?: number; offset?: number } = {}) => {
    const params = new URLSearchParams({ limite: String(opcoes.limite ?? 50), offset: String(opcoes.offset ?? 0) });
    return requisicao<{
      candidaturas: CandidaturaEmpresa[];
      paginacao: { total: number; limite: number; offset: number; temMais: boolean };
    }>(`/campaigns/${cid}/companies/${encodeURIComponent(empresaId)}/vagas/${encodeURIComponent(vagaId)}/candidaturas?${params.toString()}`);
  },
  empresaCandidaturas: (cid: string, empresaId: string, opcoes: { limite?: number; offset?: number } = {}) => {
    const params = new URLSearchParams({ limite: String(opcoes.limite ?? 50), offset: String(opcoes.offset ?? 0) });
    return requisicao<{
      candidaturas: CandidaturaEmpresaTodas[];
      paginacao: { total: number; limite: number; offset: number; temMais: boolean };
    }>(`/campaigns/${cid}/companies/${encodeURIComponent(empresaId)}/candidaturas?${params.toString()}`);
  },
  empresaCandidaturaCriar: (cid: string, empresaId: string, vagaId: string, dados: { characterId: string; requestId?: string }) =>
    requisicao<{ id: string; replay?: boolean }>(`/campaigns/${cid}/companies/${encodeURIComponent(empresaId)}/vagas/${encodeURIComponent(vagaId)}/candidaturas`, { method: "POST", body: JSON.stringify(dados) }),
  empresaCandidaturaDesistir: (cid: string, empresaId: string, vagaId: string, candidaturaId: string) =>
    requisicao<{ ok: boolean; replay?: boolean }>(`/campaigns/${cid}/companies/${encodeURIComponent(empresaId)}/vagas/${encodeURIComponent(vagaId)}/candidaturas/${encodeURIComponent(candidaturaId)}/desistir`, { method: "POST" }),
  empresaCandidaturaAceitar: (cid: string, empresaId: string, vagaId: string, candidaturaId: string) =>
    requisicao<{ employmentId: string }>(`/campaigns/${cid}/companies/${encodeURIComponent(empresaId)}/vagas/${encodeURIComponent(vagaId)}/candidaturas/${encodeURIComponent(candidaturaId)}/aceitar`, { method: "POST" }),
  empresaCandidaturaRecusar: (cid: string, empresaId: string, vagaId: string, candidaturaId: string, motivo?: string) =>
    requisicao<{ ok: boolean }>(`/campaigns/${cid}/companies/${encodeURIComponent(empresaId)}/vagas/${encodeURIComponent(vagaId)}/candidaturas/${encodeURIComponent(candidaturaId)}/recusar`, { method: "POST", body: JSON.stringify({ motivo }) }),
};

/**
 * Carrega a população autorizada de personagens por keyset, sem confiar
 * em um limite arbitrário de página. Útil para seletores que precisam da
 * lista completa, como XP em lote, trabalho e transporte.
 */
export async function listarTodosPersonagens(
  cid: string,
  arquivados = false,
  filtros?: {
    q?: string;
    tipo?: "jogador" | "npc";
    status?: string;
    territorio?: string;
  },
): Promise<PersonagemResumo[]> {
  const todos: PersonagemResumo[] = [];
  const ids = new Set<string>();
  const cursoresVisitados = new Set<string>();
  let cursor: string | undefined;

  while (true) {
    const pagina = await api.listarPersonagens(cid, arquivados, {
      ...filtros,
      limite: 100,
      ...(cursor ? { cursor } : {}),
    });
    for (const personagem of pagina.personagens) {
      // Um registro atualizado durante a varredura pode cruzar a fronteira
      // entre páginas; não exibir nem processar o mesmo ID duas vezes.
      if (ids.has(personagem.id)) continue;
      ids.add(personagem.id);
      todos.push(personagem);
    }

    const proximo = pagina.nextCursor ?? undefined;
    if (!proximo) return todos;
    if (proximo === cursor || cursoresVisitados.has(proximo)) {
      throw new Error("Paginação de personagens repetiu um cursor.");
    }
    cursoresVisitados.add(proximo);
    cursor = proximo;
  }
}

// ---- Tipos da Etapa 4: fichas e personagens ----

export type TipoCampo =
  | "texto" | "texto_longo" | "inteiro" | "decimal" | "moeda" | "data"
  | "checkbox" | "selecao_unica" | "selecao_multipla" | "selecao_nivel" | "lista" | "tabela"
  | "calculado" | "referencia";

export interface CampoDef {
  id: string;
  label: string;
  descricao?: string;
  tipo: TipoCampo;
  semantico: string;
  categoria?: string;
  parentKey?: string;
  obrigatorio: boolean;
  padrao?: unknown;
  minimo?: number;
  maximo?: number;
  maxCaracteres?: number;
  opcoes?: string[];
  repetivel: boolean;
  colunas?: { key: string; label: string; tipo: string; opcoes?: string[] }[];
  formula?: string;
  referencia?: string;
  visibilidade: string;
  destinatarios?: string[];
  editavelPor: string;
  /** Editabilidade efetiva para o requisitante (template + overrides + status). */
  editavel?: boolean;
  usadoEmTestes?: boolean;
  custoPontos?: number;
  custoProgressivo?: number[];
  reservaPontos?: string;
  regra?: { kind: string; key: string };
  regraKind?: string;
  carteira?: { saldoEditavelPor: string };
}

export interface SecaoDef {
  id: string;
  titulo: string;
  descricao?: string;
  parentId?: string;
  ordem: number;
  campos: CampoDef[];
}

export interface EstruturaFicha {
  versao: number;
  secoes: SecaoDef[];
  pontos: { habilitado: boolean; pontosIniciais: number; pools: { id: string; nome: string; pontos: number }[]; custos: Record<string, number[]> };
}

export interface ModeloResumo {
  id: string;
  campaignId: string | null;
  name: string;
  description: string | null;
  isActive: boolean;
  isDefault: boolean;
  currentVersionId: string | null;
  versaoAtual: { id: string; version: number; publishedAt: string | null } | null;
  createdAt: string;
  updatedAt: string;
}

export interface VersaoModelo {
  id: string;
  version: number;
  publishedAt: string | null;
  rascunho: boolean;
  estrutura?: EstruturaFicha;
}

export interface RetratoPersonagem {
  tipo: "galeria" | "arquivo";
  /** URL pronta para <img>: estático da galeria ou endpoint com
   *  checagem de acesso ao personagem. */
  url: string;
}

export interface PersonagemResumo {
  id: string;
  name: string;
  status: string;
  /** Null para NPC exposto visto por não-mestre — a conta do Mestre
   *  nunca é identificada (Dono 7264561296); displayName traz o rótulo
   *  fixo "Mestre (NPC)". */
  dono: string | null;
  displayName: string | null;
  /** Null para NPC exposto visto por não-mestre. */
  membershipId: string | null;
  ehEu: boolean;
  isNpc?: boolean;
  npcRevelado?: boolean;
  retrato?: RetratoPersonagem | null;
  arquivadoDe?: string | null;
  updatedAt: string;
}

export interface DefeitoPainel {
  kind: string;
  key: string;
  nome: string;
  nivel: number;
  descricao: string | null;
}

export interface PersonagemComDefeitos {
  id: string;
  nome: string;
  jogador: string;
  ehNpc: boolean;
  defeitos: DefeitoPainel[];
}

export interface PoolPontos {
  id: string;
  nome: string;
  disponiveis: number;
  gastos: number;
  saldo: number;
  cedidos?: number;
  recebidos?: number;
}

export interface ResultadoPontos {
  habilitado: boolean;
  pools: PoolPontos[];
  detalhes: { campoId: string; label: string; poolId: string; custo: number }[];
  erros: string[];
  transferencias?: { de: string; para: string; pontos: number }[];
}

export interface FichaRenderizada {
  campos: Record<string, unknown>;
  calculados: Record<string, number | string>;
  pontos?: ResultadoPontos;
  estrutura: EstruturaFicha;
  validacao?: { ok: boolean; erros: { campoId?: string; codigo: string; mensagem: string }[]; calculos?: Record<string, number> };
  poderes?: ConfigPoderes | null;
  /** Gates calculados pelo servidor quando a natureza salva não é visível ao dono. */
  permissoesNatureza?: { podeSelecionarPoder: boolean; podeSelecionarDefeito: boolean };
  carteiras?: Record<string, { saldoInicial: number; entradas: number; saidas: number; saldo: number }>;
  vida?: {
    hp: { maximo: number; atual: number; historico: { em: string; tipo: string; quantidade: number; motivo: string | null; autorNome: string | null }[] } | null;
    vitalidade: { nivel: number; nome: string; penalidadeDados: number; bloqueiaAcoes: boolean; niveis: { indice: number; nome: string; penalidadeDados: number; bloqueiaAcoes: boolean }[]; alteradoEm: string | null; alteradoPor: string | null; historico: { em: string; nivelAnterior: number; nivelNovo: number; motivo: string | null; autorNome: string | null; origem?: string | null }[] } | null;
    podeEditarHp: boolean;
    podeEditarVitalidade: boolean;
    /** Controles e estado do torpor são projetados apenas ao Mestre. */
    podeGerenciarTorpor?: boolean;
    torporDentroCaixao?: boolean;
    podeClassificarDanoEspecial?: boolean;
  } | null;
  /** Bônus individual de pontos concedido pelo mestre (__pontos). */
  pontosBonus?: { bonus: number; selado: boolean; historico?: { em: string; quantidade: number; motivo: string; autorNome: string | null }[] };
}

/** Configuração Poderes×Defeitos da campanha (regras). */
export interface ConfigPoderes {
  limitePoderes: number | null;   // null = sem limite
  exigirDefeito: boolean;
  limiteDefeitos?: number | null;  // null/undefined = sem limite
}

// ---- Tipos da Etapa 5: motor de regras ----

export type TipoRegra =
  | "atributo" | "talento" | "habilidade" | "conhecimento" | "profissao"
  | "especializacao" | "vantagem" | "defeito" | "poder" | "disciplina"
  | "pericia" | "caracteristica" | "item" | "veiculo" | "dinheiro";

export interface DefinicaoElemento {
  descricao?: string;
  subcategoria?: string;
  custoPontos?: number;
  custoProgressivo?: number[];
  niveis?: { descricao?: string; custo?: number }[];
  minimo?: number;
  maximo?: number;
  prerequisitos?: { kind: string; key: string; minLevel?: number }[];
  dependencias?: { kind: string; key: string }[];
  limitacoes?: { kind: string; key: string; maximo?: number }[];
  grupoExclusividade?: string;
  gruposExclusividade?: string[];
  exclusivos?: string[];
  obrigatorios?: string[];
  reservaPontos?: string;
  /** Definição mecânica canônica usada pelo ciclo persistente de efeitos. */
  efeitoCombate?: {
    categoria: "buff" | "debuff" | "controle" | "suporte";
    unidade: string;
    magnitudesPermitidas: number[];
    duracaoMaximaRodadas: number;
    politicaEmpilhamento: "acumular" | "substituir" | "renovar" | "rejeitar";
    modificadorD10?: "bonus_dados" | "penalidade_dados";
  };
  /** Uso deste Poder só deve ser registrado no fluxo de teste D10. */
  exigeTeste?: boolean;
  disponivel?: boolean;
  ordem?: number;
  formulas?: Record<string, string>;
}

export interface ElementoRegra {
  id: string;
  kind: TipoRegra;
  key: string;
  name: string;
  category: string | null;
  parentKey: string | null;
  definition: DefinicaoElemento;
  createdAt: string;
  updatedAt: string;
}

export interface ElementoRegraInput {
  kind: TipoRegra;
  key: string;
  name: string;
  category?: string;
  parentKey?: string;
  definition?: DefinicaoElemento;
}

export interface ConfigRegras {
  aprovacaoAutomatica: boolean;
  pontos: {
    habilitado: boolean;
    pontosIniciais: number;
    pools: { id: string; nome: string; pontos: number }[];
    custos: Record<string, number[]>;
  };
  pontosExtras: number;
  transferivelEntreReservas: boolean;
  transferencias: { origem: string; destino: string; limite?: number }[];
  poderes?: ConfigPoderes;
  hp?: {
    habilitado: boolean;
    base: number;
    porNivel: number;
    campoId?: string;
    semantico?: string;
    edicaoPor: string;
  };
  vitalidade?: {
    niveis: { nome: string; penalidadeDados: number; bloqueiaAcoes: boolean }[];
    edicaoPor: string;
  };
  conversaoFerimento?: {
    habilitada: boolean;
    limiares: { ate: number; nivel: number }[];
  };
  dados?: {
    d10SucessoMinimo: number;
  };
  /** Pontos de Sangue (Issue #186, C1) — espelha config.sangue do schema
   *  servidor/src/lib/regras.ts. Apenas vínculos; custo/recuperação em
   *  jogo ainda não fazem parte deste contrato. */
  sangue?: ConfigSangue;
  notas?: {
    jogadorCompartilha: boolean;
    espectadorLeCompartilhadas: boolean;
  };
  vtt?: {
    vidaCompartilhada: boolean;
  };
}

export interface ConfigRegrasLeitura {
  notas: { jogadorCompartilha: boolean; espectadorLeCompartilhadas: boolean };
  dados: { d10SucessoMinimo: number };
  patrimonio: {
    jogadorAdicionaItens: boolean;
    jogadorRemoveItens: boolean;
    jogadorEditaEquipamentos: boolean;
    jogadorEditaVeiculos: boolean;
    jogadorCriaContas: boolean;
  };
  financeiro: { jogadorCompraVenda: boolean; jogadorPix: boolean };
  arquivos: { jogadoresEnviam: boolean; espectadorVe: boolean; formatosExtras: string[] };
}

// ---------- Pontos de Sangue (Issue #186, C1) ----------

export type ModoCapacidadeSangue = "valor" | "somaNiveis" | "mapa";

export interface ConfigCapacidadeSangue {
  modo?: ModoCapacidadeSangue;
  /** modo "mapa": rótulo do campo → capacidade (rótulos são da campanha). */
  mapa?: Record<string, number>;
  /** Bônus opcional por Qualidade — coeficiente é da campanha, nunca inventado. */
  bonusQualidade?: {
    campoId?: string;
    coeficiente?: number;
    modo?: ModoCapacidadeSangue;
    mapa?: Record<string, number>;
  };
}

export interface ConfigNaturezaSangue {
  metaHumanoComPoder?: boolean;
  /** Ação canônica de recuperação (contrato #216) — nunca string livre. */
  recuperacao?: "descansar" | "alimentar";
}

/** Ação canônica de recuperação de Sangue (Descansar/Alimentar-se). */
export interface ConfigAcaoRecuperacao {
  /** Obrigatória quando a ação está presente; false = inerte. */
  habilitada?: boolean;
  /** Obrigatória > 0 quando habilitada:true; ausente/inválida → 400. */
  quantidade?: number;
}

export interface ConfigSangue {
  habilitado?: boolean;
  campoCapacidadeId?: string;
  campoNaturezaId?: string;
  capacidade?: ConfigCapacidadeSangue;
  /** Rótulos de natureza livres da campanha; sem mapeamento = desconhecida (fail-closed). */
  naturezas?: Record<string, ConfigNaturezaSangue>;
  /** Ausência nunca habilita recuperação — só habilitado:true liga. */
  recuperacaoSangue?: {
    habilitado?: boolean;
    /** Ações canônicas; ação ausente = desabilitada. */
    acoes?: {
      descansar?: ConfigAcaoRecuperacao;
      alimentar?: ConfigAcaoRecuperacao;
    };
  };
  /** Custo de Sangue por Poder (key de rule_definitions kind="poder").
   *  Campo sem entrada = gratuito; custo deve ser finito >= 0. */
  poderes?: Record<string, { custo: number }>;
}

export interface RegrasCampanha {
  config: ConfigRegras;
  ruleSetId: string | null;
  kinds: TipoRegra[];
  elementos: ElementoRegra[];
  total: number;
}

/** Elemento da biblioteca exposto ao editor/ficha (vinculaveis). */
export interface ElementoVinculavel {
  key: string;
  name: string;
  category: string | null;
  descricao?: string;
  niveis?: { descricao?: string; custo?: number }[];
  custoPontos?: number;
  maximo?: number;
  /** true = uso exige D10; ausente/false = preserva ativação narrativa. */
  exigeTeste?: boolean;
}

/** Metadados de regra dos Poderes, inclusive os inativos na biblioteca. */
export interface MetadadoPoder {
  key: string;
  exigeTeste: boolean;
}

export interface ResultadoValidacaoRegras {
  ok: boolean;
  erros: { campoId?: string; codigo: string; mensagem: string }[];
  calculos?: Record<string, number>;
  pontosHabilitados: boolean;
  totalErros: number;
}

/** Resumo de HP/Vitalidade (vida.ts) — ficha real ou simulação. */
export interface VidaResumo {
  hp: { maximo: number; atual: number; historico: { em: string; tipo: string; quantidade: number; motivo: string | null; autorNome: string | null }[] } | null;
  vitalidade: { nivel: number; nome: string; penalidadeDados: number; bloqueiaAcoes: boolean; niveis: { indice: number; nome: string; penalidadeDados: number; bloqueiaAcoes: boolean }[]; alteradoEm: string | null; alteradoPor: string | null; historico: { em: string; nivelAnterior: number; nivelNovo: number; motivo: string | null; autorNome: string | null; origem?: string | null }[] } | null;
}

/** Resposta do simulador da prévia do editor (POST /regras/simulacao). */
export interface SimulacaoResultado {
  ok: boolean;
  erros: { campoId?: string; codigo: string; mensagem: string }[];
  calculos: Record<string, number>;
  pontos: ResultadoPontos;
  pontosCfg: EstruturaFicha["pontos"];
  vida?: VidaResumo;
}

// ---- Tipos da Etapa 6: patrimônio e finanças ----

export interface ItemInventario {
  id: string;
  name: string;
  quantity: number;
  description: string | null;
  category: string | null;
  location: string | null;
  condition: string | null;
  weight: number | null;
  data: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface ItemInventarioInput {
  name: string;
  quantity?: number;
  description?: string;
  category?: string;
  location?: string;
  condition?: string;
  weight?: number;
  valueCents?: number;
  transferable?: boolean;
  templateId?: string;
  regra?: RegraRef;
  ignorarPrerequisitos?: boolean;
  data?: Record<string, unknown>;
}

/** Referência a elemento do Acervo (kind:key) — validada no servidor. */
export interface RegraRef { kind: string; key: string }

/** Referência econômica do Acervo (Issue #103): preço de referência
 *  em BRL — sugestão de catálogo, nunca valor efetivamente pago. */
export interface EconomiaReferencia {
  moeda: string;
  precoReferenciaBRL: number | null;
  faixaPrecoBRL: { min: number; max: number } | null;
  unidadeCompra: string;
  mercadoReferencia: string;
  dataReferencia: string;
  base: string;
  observacao: string;
}

/** Campos econômicos de referência presentes na definição do Acervo. */
export interface EconomiaAcervo {
  weight?: number;
  valueCents?: number;
  economia?: EconomiaReferencia;
  fuel?: string;
  capacity?: string;
  veiculo?: { consumoOuAutonomia?: string; baseDoPeso?: string };
}

/** Elemento do Acervo exposto no catálogo de patrimônio. */
export interface AcervoCatalogoItem extends EconomiaAcervo {
  regra: RegraRef;
  nome: string;
  categoria: string | null;
  descricao: string | null;
  prerequisitos: { kind: string; key: string; nome: string; minLevel: number }[];
}

/** Disponibilidade de um elemento do Acervo para o personagem —
 *  calculada no servidor (nível atual da ficha vs exigido). */
export interface DisponibilidadeAcervo {
  ok: boolean;
  nome: string;
  categoria: string | null;
  prerequisitos: { kind: string; key: string; nome: string; minLevel: number; nivelAtual: number; atendido: boolean; inexistente?: boolean; indisponivel?: boolean }[];
  mensagens: string[];
}

export interface Equipamento {
  id: string;
  name: string;
  kind: string | null;
  slot: string | null;
  equipped: boolean;
  description: string | null;
  data: Record<string, unknown>;
}

export interface Veiculo {
  id: string;
  name: string;
  kind: string | null;
  brand: string | null;
  model: string | null;
  year: number | null;
  color: string | null;
  plate: string | null;
  serialNumber: string | null;
  condition: string | null;
  valueCents: number | null;
  fuel: string | null;
  capacity: string | null;
  ownership: string;
  data: Record<string, unknown>;
}

export interface VeiculoInput {
  name: string;
  kind?: string;
  brand?: string;
  model?: string;
  year?: number;
  color?: string;
  plate?: string;
  serialNumber?: string;
  condition?: string;
  valueCents?: number;
  fuel?: string;
  capacity?: string;
  ownership?: "propriedade" | "compartilhado";
  regra?: RegraRef;
  ignorarPrerequisitos?: boolean;
  data?: Record<string, unknown>;
}

export interface ContaFinanceira {
  id: string;
  type: string;
  name: string;
  institution: string | null;
  agency: string | null;
  accountNumber: string | null;
  holder: string | null;
  currency: string;
  balanceCents: number;
  saldo: number;
  creditLimitCents: number | null;
  data: Record<string, unknown>;
}

export interface ContaInput {
  type: "especie" | "banco" | "cartao_debito" | "cartao_credito" | "pre_pago" | "pix" | "outro";
  name: string;
  institution?: string;
  agency?: string;
  accountNumber?: string;
  holder?: string;
  currency?: string;
  balanceReais?: number;
  creditLimitReais?: number;
  data?: Record<string, unknown>;
}

export interface TransacaoFinanceira {
  id: string;
  kind: string;
  amount: number;
  amountCents: number | null;
  currency: string;
  account: string | null;
  accountId: string | null;
  counterparty: string | null;
  counterpartyCharacterId: string | null;
  description: string | null;
  balanceBeforeCents: number | null;
  balanceAfterCents: number | null;
  inventoryItemId: string | null;
  operacao: {
    tipo?: string;
    quantidade?: number;
    valorCents?: number;
    moeda?: string;
    contaId?: string;
    itemId?: string | null;
    itemNome?: string | null;
    semPagamento?: boolean;
    estornoDe?: string;
    operacaoOriginal?: unknown;
    item?: { id?: string; name?: string; quantity?: number; category?: string | null; description?: string | null; location?: string | null; condition?: string | null; weight?: number | null; data?: Record<string, unknown> | null };
  } | null;
  requestId: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface Financeiro {
  config: {
    moedaPrincipal: string;
    simbolo: string;
    casasDecimais: number;
    permitirSaldoNegativo: boolean;
    jogadorPix: boolean;
    jogadorCompraVenda: boolean;
    moedas: { codigo: string; nome: string; simbolo?: string; conversaoParaPrincipal?: number }[];
    faturaCartaoCredito: boolean;
  };
  contas: ContaFinanceira[];
  historico: TransacaoFinanceira[];
}

// ---- Comércio diegético 1.1.0 (lojas/ofertas/pedidos) ----

export interface OfertaComercio {
  id: string;
  shopId: string;
  name: string;
  category: string | null;
  description: string | null;
  priceCents: number;
  currency: string;
  stockQty: number | null;
  isActive: boolean;
  itemTemplateId: string | null;
  /** calculado no servidor: stockQty NULL = ilimitado */
  emEstoque: boolean;
  data: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface GestorLoja {
  id: string;
  membershipId: string;
  role: "gestor" | "proprietario" | string;
}

export interface ContaLoja {
  id: string;
  type: string;
  name: string;
  currency: string;
  balanceCents: number;
  data: Record<string, unknown>;
}

export interface LojaComercio {
  id: string;
  campaignId: string;
  name: string;
  category: string | null;
  location: string | null;
  description: string | null;
  isOpen: boolean;
  /** Calculado pelo servidor para o usuário da sessão. */
  podeGerenciar?: boolean;
  /** Só vem na resposta do mestre; nunca exposto a compradores comuns. */
  gestores?: GestorLoja[];
  data: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  ofertas: OfertaComercio[];
}

export interface PedidoComercioItem {
  offerId?: string;
  inventoryEntryId?: string;
  name: string;
  qty: number;
  unitCents: number;
}

export interface PedidoComercioResumo {
  id: string;
  shopId: string;
  shopName: string | null;
  totalCents: number;
  currency: string;
  status: string;
  direction: string;
  direcao: string;
  createdAt: string;
}

export interface PedidoComercio {
  id: string;
  campaignId: string;
  shopId: string;
  requestId: string;
  buyerCharacterId: string;
  items: PedidoComercioItem[];
  totalCents: number;
  currency: string;
  status: string;
  moneyTransactionIds: string[];
  /** Direção canônica do pedido (contrato #329 @ 858aeab+). */
  direction?: string;
  /** Alias serializado pelo servidor; data.direction mantém compatibilidade legada. */
  direcao?: string;
  data: { fingerprint?: string; direction?: string } & Record<string, unknown>;
  createdAt: string;
}

export interface ItemCatalogo {
  id: string;
  name: string;
  category: string | null;
  description: string | null;
  data: Record<string, unknown>;
  isActive: boolean;
}

export interface ItemCatalogoInput {
  name: string;
  category?: string;
  description?: string;
  /** Vínculo opcional que o mestre escolhe no Acervo da campanha. */
  regra?: RegraRef | null;
  data?: Record<string, unknown>;
  isActive?: boolean;
}

// ---- Tipos da Etapa 7: mesa ----

export interface Sessao {
  id: string;
  campaignId: string;
  number: number;
  name: string | null;
  summary: string | null;
  status: string; // ativa|pausada|encerrada
  startedAt: string | null;
  endedAt: string | null;
  timerState: TimerState | null;
  vttState?: VttState | null;
  createdAt: string;
}

export interface VidaTokenVtt {
  hp: { atual: number; maximo: number } | null;
  vitalidade: { nivel: number; nome: string } | null;
}
export interface TokenVtt {
  id: string; nome: string; cor: string; x: number; y: number;
  personagemId?: string | null; userId?: string | null; ativo: boolean;
  oculto?: boolean;
  vida?: VidaTokenVtt | null;
}
export interface PontoNevoa { x: number; y: number }
export interface TracoNevoa { id: string; raioX: number; raioY: number; pontos: PontoNevoa[] }
export interface NevoaVtt { ativa: boolean; revelados: TracoNevoa[] }
export interface CalibracaoRegua {
  unidade: string;
  distanciaReferencia: number;
  valorReferencia: number;
}
export interface VttState {
  mapa: { fileId: string; nome: string; largura?: number; altura?: number } | null;
  tokens: TokenVtt[];
  nevoa?: NevoaVtt;
  regua?: CalibracaoRegua | null;
}
export const arquivoUrl = (cid: string, fid: string) =>
  `${API_BASE}/campaigns/${cid}/arquivos/${fid}`;

export interface TimerState {
  status?: "rodando" | "pausado" | "parado";
  endsAt?: number;
  remainingMs?: number;
  totalMs?: number;
}

export interface TurnosState {
  ordem: string[]; // membershipIds ou IDs de NPC prefixados com "npc:"
  atual: number;
  ativo: boolean;
  iniciativa?: { atorId: string; nome: string; dados: number[]; total: number }[];
}

export interface MensagemMesa {
  id: string;
  sessionId: string | null;
  authorId: string | null;
  kind: string;
  content: string;
  visibility: string;
  recipients: string[] | null;
  speakerCharacterId?: string | null;
  speakerName?: string | null;
  speakerGender?: "feminina" | "masculina" | null;
  createdAt: string;
  autorNome?: string;
  autor?: { id: string; username: string; displayName: string | null } | null;
}

export interface TesteMesa {
  id: string;
  sessionId: string | null;
  characterId: string;
  requestedBy: string;
  skillRef: unknown;
  rotulo?: string | null;
  modifiers: { bonus?: number; malus?: number; valorCampo?: number | null; positivos?: number };
  encontroId?: string | null;
  curaAplicada?: number | null;
  curaAlvoCharacterId?: string | null;
  dados?: { lados: number; count: number };
  pool?: { positivos: number; negativos: number; dadosLados: number };
  alvo?: number | null;
  privado?: boolean;
  d10?: { minimo: number; lancados: number; sucessos: number; falhas: number } | null;
  diceCount: number;
  diceSides: number;
  target: number | null;
  status: string;
  rollId: string | null;
  outcome: string | null;
  outcomeNote: string | null;
  outcomeSugerido?: string | null;
  acao?: string | null;
  acaoCategoria?: string | null;
  visibility: string;
  createdAt: string;
}

export interface PersonagemDetalhe {
  personagem: {
    id: string;
    campaignId: string;
    name: string;
    status: string;
    templateVersionId: string | null;
    templateId?: string;
    donoNome?: string | null;
    isNpc?: boolean;
    npcRevelado?: boolean;
    retrato?: RetratoPersonagem | null;
    ehEu?: boolean;
    arquivadoDe?: string | null;
    createdAt?: string;
    updatedAt?: string;
    /** Contadores de mortes H/MH/V/L (v1.1.4) — derivados no servidor,
     *  sempre presentes; nunca editáveis pelo cliente. */
    contadoresMortes?: { H: number; MH: number; V: number; L: number };
  };
  ficha: FichaRenderizada | null;
}

// ---- Tipos da Etapa 3 ----

export interface Campanha {
  id: string;
  name: string;
  description: string | null;
  system: string | null;
  coverImage: string | null;
  status: string;
  ownerId: string;
  /** Guilda vinculada (Issue #65) — null = campanha pessoal/legada. */
  guildId?: string | null;
  guildNome?: string | null;
  settings: unknown;
  summary: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PermissoesMembro {
  enviarMensagens?: boolean;
  verBiblioteca?: boolean;
  verHistorico?: boolean;
}

export interface CampanhaResumo extends Campanha {
  meuPapel: string;
  meuStatus: string;
  meuPermissions?: PermissoesMembro;
}

export interface Membro {
  membershipId: string;
  userId: string;
  username: string;
  displayName: string | null;
  email: string | null;
  role: string;
  status: string;
  permissions: unknown;
  joinedAt: string | null;
  ehEu: boolean;
}

export interface Convite {
  id: string;
  role: string;
  maxUses: number | null;
  uses: number;
  expiresAt: string | null;
  requiresApproval: boolean;
  status: string;
  createdAt: string;
}

export interface ConviteInfo {
  role: string;
  requiresApproval: boolean;
  status: string;
  campanha: { id: string; name: string; system: string | null; status: string };
  jaParticipa: boolean;
  meuStatus: string | null;
}

/** Prévia pública do convite (anônimo) — não inclui membership. */
export interface ConvitePreview {
  role: string;
  requiresApproval: boolean;
  status: string;
  campanha: { name: string; system: string | null };
}

// ---- Tipos da Etapa 8 ----

export interface Anotacao {
  id: string;
  campaignId: string;
  ownerId: string;
  characterId: string | null;
  kind: "diario" | "mestre";
  category: string | null;
  title: string;
  content: string;
  important: number | boolean;
  visibility: "privada" | "mestre" | "publica" | "selecionada";
  recipients: string[] | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  owner?: { username: string; displayName: string | null } | null;
  ehMinha?: boolean;
  anexos?: { id: string; fileId: string; fileName: string; displayName: string; mimeType: string | null; sizeBytes: number | null }[];
}

export interface Snapshot {
  id: string;
  kind: "manual" | "automatico" | "pre_restauracao";
  description: string | null;
  createdAt: string;
  createdBy: string;
  autor?: { username: string; displayName: string | null } | null;
}

export interface EstadoAtualCampanha {
  campanha: { id: string; name: string; status: string; updatedAt: string } | null;
  sessaoAtiva: { id: string; status: string; number: number; startedAt: string | null; endedAt: string | null } | null;
  totais: { personagens: number; mensagens: number; membrosAtivos: number };
  ultimoPonto: { id: string; kind: string; description: string | null; createdAt: string } | null;
}

export interface Restauracao {
  id: string;
  createdAt: string;
  autor: { username: string; displayName: string | null } | null;
  detalhe: { snapshotId?: string; descricao?: string; arquivosRecuperados?: number; arquivosAusentes?: number } | null;
}

export interface PacoteCampanha {
  versao: number;
  exportadoEm: string;
  campanhaId: string;
  estado: Record<string, unknown>;
  arquivos: Record<string, { conteudo: string; mimeType: string | null }>;
}

export interface RolagemHistorico {
  id: string;
  sessionId: string | null;
  characterId: string | null;
  userId: string;
  dice: { sides: number; count: number }[];
  results: {
    grupos?: { sides?: number; lados?: number; count?: number; resultados?: number[] }[];
    total?: number;
    d10?: { positivos: number; negativos: number; minimo: number; lancados: number; sucessos: number; falhas: number } | null;
    modo?: string | null;
  } | null;
  reason: string | null;
  visibility: string;
  createdAt: string;
  autor: { id: string; username: string; displayName: string | null } | null;
}

export interface HistoricoSessao {
  sessao: Sessao;
  duracaoMs: number | null;
  participantes: { id: string; username: string; displayName: string | null }[];
  eventos: { id: string; kind: string; content: string; createdAt: string; autor: { id: string; username: string; displayName: string | null } | null }[];
  testes: TesteMesa[];
  rolagens: RolagemHistorico[];
  alteracoes?: { id: string; action: string; createdAt: string; autor: { id: string; username: string; displayName: string | null } | null; detalhe?: unknown }[];
  paginacao?: {
    limite: number;
    colecoesCarregadas: ("eventos" | "testes" | "rolagens" | "alteracoes")[];
    eventos: { offset: number; total: number; temMais: boolean };
    testes: { offset: number; total: number; temMais: boolean };
    rolagens: { offset: number; total: number; temMais: boolean };
    alteracoes: { offset: number; total: number; temMais: boolean };
  };
  resumo: string | null;
}

// ---- Tipos da Etapa 9: biblioteca de arquivos ----

export interface PastaBiblioteca {
  id: string;
  campaignId: string;
  parentId: string | null;
  name: string;
  allowPlayerUploads: boolean;
  createdBy: string;
  createdAt: string;
}

export interface ImagemMapaBiblioteca {
  id: string;
  displayName: string | null;
  fileName: string;
  mimeType: string | null;
  status: "aprovado" | "pendente" | "rejeitado";
}
export interface ArquivoBiblioteca {
  id: string;
  folderId: string | null;
  folderPath: string;
  fileName: string;
  displayName: string;
  description: string | null;
  category: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  status: "aprovado" | "pendente" | "rejeitado";
  visibility: "mestre" | "publica" | "selecionada";
  recipients: string[] | null;
  uploadedBy: string;
  uploader: { username: string; displayName: string | null } | null;
  ehMeu: boolean;
  createdAt: string;
  updatedAt: string | null;
}

// ---- Tipos da Etapa 10: administração do servidor ----
export interface StatusServidor {
  servidor: { status: string; uptimeSegundos: number; versao: string; node: string; plataforma: string };
  banco: { acessivel: boolean };
  arquivos: { diretorioOk: boolean; tamanhoBytes: number };
  disco: { livreBytes: number; totalBytes: number };
  contagens: { campanhas: number; usuarios: number; sessoesMesa: number; sessoesLoginAtivas: number };
  backup: { id: string; criadoEm: string; tamanhoBytes: number | null; sucesso: boolean | undefined } | null;
  alertas: string[];
}
export interface ConfigServidor {
  nomeInstalacao: string;
  backup: { agenda: string; hora: string; retencaoDiarios: number; retencaoSemanais: number; pasta: string };
  acesso: { dominioPublico: string; proxyHops: number; https: boolean };
  arquivos: { tamanhoMaxMb: number };
}
export interface LogServidor { ts: string; nivel: string; msg: string; detalhe?: unknown }
export interface BackupServidor { id: string; kind: string; filePath: string; sizeBytes: number | null; note: string | null; createdAt: string; sucesso?: boolean }

// ---- Acervo global de livros de regras ----

export interface LivroAcervoCampanha {
  id: string;
  titulo: string;
  descricao: string | null;
  autor: string | null;
  sistema: string | null;
  edicao: string | null;
  tipo: string;
  versao: number;
  totalItens: number;
  aplicado: boolean;
  versaoAplicada: number | null;
  aplicadoEm: string | null;
  atualizacaoDisponivel: boolean;
  excluido?: boolean;
  selecionavel?: boolean;
}

export interface ValorDiffAcervo {
  name: string;
  category: string | null;
  parentKey: string | null;
  definition: Record<string, unknown>;
}

export interface ItemDiffAcervo {
  chave: string;
  tipo: string;
  origem: string | null;
  pendente: boolean;
  nomeNoLivro: string;
  nomeNaCampanha: string;
  tipoDecisao: "conteudo" | "colisao" | "preservar_remocao" | null;
  decisoesPossiveis: string[];
  anterior: ValorDiffAcervo | null;
  livro: ValorDiffAcervo | null;
  campanha: ValorDiffAcervo | null;
}

export type DecisaoAcervo = "manter_campanha" | "usar_livro" | "preservar_remocao";

export interface DiffAcervoCampanha {
  ok: boolean;
  livroId: string;
  titulo?: string;
  versao: number;
  versaoAplicada: number | null;
  estadoToken: string;
  totais: {
    itensNoLivro: number;
    novos: number;
    identicos: number;
    convergidos: number;
    atualizar: number;
    conflitos: number;
    resolvidos: number;
    invalidos: number;
    incompativeis: number;
    removidosDoLivro: number;
    removidosDaCampanha: number;
    preservadosNaCampanha: number;
  };
  tiposIncompativeis?: string[];
  aplicavelIntegralmente?: boolean;
  conflitos: {
    chave: string;
    nomeNoLivro: string;
    nomeNaCampanha: string;
    tipo: string | null;
    origem: string | null;
    decisoesPossiveis: string[];
  }[];
  itens: ItemDiffAcervo[];
  semDiferencas: boolean;
}

export interface ResultadoSyncAcervo {
  ok: boolean;
  livroId: string;
  versaoAplicada: number;
  inseridos: number;
  atualizados: number;
  mantidos: number;
  preservados?: number;
  semAlteracao?: boolean;
  estadoToken: string;
}

export interface LivroAcervoResumo {
  id: string;
  titulo: string;
  descricao: string | null;
  autor: string | null;
  sistema: string | null;
  edicao: string | null;
  tipo: "livro" | "suplemento" | string;
  versao: number;
  formatoVersao: number;
  origem: "manual" | "importado" | string;
  excluidoEm?: string | null;
  totalItens?: number;
  createdAt: string;
  updatedAt: string;
}

export interface ItemLivroAcervo {
  id: string;
  bookId?: string;
  kind: string;
  key: string;
  name: string;
  category: string | null;
  parentKey: string | null;
  definition: Record<string, unknown>;
  ordem: number;
}

export interface LivroAcervoInput {
  titulo: string;
  descricao?: string | null;
  autor?: string | null;
  sistema?: string | null;
  edicao?: string | null;
  tipo?: "livro" | "suplemento";
  itens?: ItemLivroInput[];
}

export interface ItemLivroInput {
  kind: string;
  key: string;
  name: string;
  category?: string | null;
  parentKey?: string | null;
  definition?: Record<string, unknown>;
  ordem?: number;
}

export interface LivroEnvelope {
  id?: string;
  titulo: string;
  descricao?: string | null;
  autor?: string | null;
  sistema?: string | null;
  edicao?: string | null;
  tipo?: "livro" | "suplemento";
  versao?: number;
  formatoVersao?: number;
  itens: (ItemLivroInput & { id?: string })[];
}

export interface EnvelopeAcervo {
  formato: "mestre-rpg-biblioteca";
  versao: number;
  livros: LivroEnvelope[];
  exportadoEm?: string;
}

export interface PreviaLivro {
  indice: number;
  titulo: string;
  acao: "novo" | "atualizar";
  bookId: string | null;
  metadadosAlterados: { campo: string; de: unknown; para: unknown }[];
  resumo: { itensNovos: number; itensAlterados: number; itensIdenticos: number; itensAusentesPreservados: number };
  conflitos: { kind: string; key: string; name: string; campos: string[] }[];
  aviso: string;
}

export interface PreviaImportacaoAcervo {
  formato: string;
  versao: number;
  totalLivros: number;
  novos: number;
  atualizacoes: number;
  livros: PreviaLivro[];
}

export interface DecisaoImportacao {
  indice: number;
  metadados: "atualizar" | "manter";
  itens: Record<string, "atualizar" | "manter">;
}

export interface BackupLivro {
  id: string;
  motivo: string;
  createdAt: string;
  itens: number;
}

// ---- Central de Novidades (Issue #42) ----
export type CategoriaNovidade = "novidade" | "melhoria" | "correcao";
export type EstadoNovidade = "rascunho" | "publicada";

export interface Novidade {
  id: string;
  titulo: string;
  resumo: string | null;
  conteudo: string;
  versao: string | null;
  categoria: CategoriaNovidade;
  estado: EstadoNovidade;
  publicadoEm: string | null;
  criadoEm: string;
  /** Token da versão do conteúdo exibido — obrigatório para marcar como lida. */
  revisao: string;
  lida?: boolean;
}

export interface NovidadeAdmin extends Novidade {
  leituras: number;
}

export interface NovidadeInput {
  titulo: string;
  resumo?: string | null;
  conteudo?: string;
  versao?: string | null;
  categoria?: CategoriaNovidade;
  estado?: EstadoNovidade;
}

// ---- Cadastro civil (1.1.3 F1, #411) ----
export type SituacaoCivil = "ativo" | "falecido" | "registro_pendente";

export interface CivilRegistro {
  id: string;
  characterId: string;
  nomeCivil: string;
  nomeSocial: string | null;
  dataNascimento: string | null;
  sexo: string | null;
  genero: string | null;
  estadoCivil: string | null;
  nacionalidade: string | null;
  situacao: SituacaoCivil;
  createdAt: number;
  updatedAt: number;
  /** Só presente para titular/Mestre — nunca renderizar para terceiros. */
  dadosRestritos?: Record<string, unknown>;
}

export interface CivilRegistroInput {
  characterId: string;
  nomeCivil: string;
  nomeSocial?: string | null;
  dataNascimento?: string | null;
  sexo?: string | null;
  genero?: string | null;
  estadoCivil?: string | null;
  nacionalidade?: string | null;
  dadosRestritos?: Record<string, unknown>;
  situacao?: SituacaoCivil;
}

export interface CivilEvento {
  id: string;
  acao: string;
  createdAt: number | string;
  /** Mestre recebe o payload integral; não-mestre recebe só
   *  {id, acao, createdAt} (projeção F3 — nunca renderizar os campos
   *  abaixo para terceiros; eles simplesmente não vêm). */
  entidade?: string;
  entidadeId?: string;
  characterId?: string | null;
  organId?: string | null;
  antes?: unknown;
  depois?: unknown;
}

// ---- Diretório de órgãos / território (1.1.3 F3, #411) ----
// Leitura pública da campanha; `data` e membershipId só chegam ao
// mestre (projeção server-side — o tipo reflete o que o servidor manda).
/** Lote de NPCs (#411) — operação em blocos com checkpoint. */
export interface NpcLote {
  id: string;
  status: "preparando" | "rascunho" | "confirmado" | "processando" | "pausado" | "concluido" | "cancelado" | "falhou" | string;
  perfil: string;
  perfilVersion: number;
  regrasFingerprint: string | null;
  escopo: { territorios?: string[]; diretorioPadrao?: string };
  seed: string;
  totalPlanejado: number;
  blocoTamanho: number;
  cursorBloco: number;
  cursorItem: number;
  processados: number;
  falhas: number;
  requestId: string;
  criadoPor: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Territorio {
  id: string;
  parentId: string | null;
  nome: string;
  slug: string;
  tipo: string | null;
  /** JSON livre do mestre — zoneamento/urbanismo são chaves canônicas
   *  (F4). PATCH substitui `data` inteiro: a UI SEMPRE mescla antes. */
  data?: Record<string, unknown>;
}

export interface TerritorioInput {
  nome: string;
  slug?: string;
  parentId?: string | null;
  tipo?: string | null;
  data?: Record<string, unknown>;
}

export interface TipoLugar {
  id: number;
  slug: string;
  nome: string;
  categoria: string;
  classe: string;
  ativo: boolean;
}
export interface LugarCampanha {
  id: string;
  nome: string;
  tipo: string;
  placeTypeId: number | null;
  territoryId: string | null;
  parentId: string | null;
  acesso: "livre" | "condicionado" | "restrito";
  acessoRegra: string | null;
  posX: number | null;
  posY: number | null;
  organId?: string | null;
  shopId?: string | null;
  mapaFileId?: string | null;
  imagemCenaFileId?: string | null;
  data?: Record<string, unknown>;
  arquivado?: boolean;
}
export interface LugarMapaCanvas {
  id: string;
  nome: string;
  tipo: string;
  placeTypeId: number | null;
  mapaFileId: string | null;
  posX: number | null;
  posY: number | null;
  arquivado: boolean;
}
export interface LugarInput {
  nome: string;
  tipo: string;
  placeTypeId?: number | null;
  territoryId?: string | null;
  parentId?: string | null;
  acesso?: "livre" | "condicionado" | "restrito";
  acessoRegra?: string | null;
  posX?: number | null;
  posY?: number | null;
  mapaFileId?: string | null;
  imagemCenaFileId?: string | null;
  data?: Record<string, unknown>;
}

export type SentidoCaminho = "bidirecional" | "origem_para_destino" | "destino_para_origem";
export interface PontoCaminho { x: number; y: number; }
export interface CaminhoCampanha {
  id: string;
  origemPlaceId: string;
  destinoPlaceId: string;
  tipo: string;
  sentido: SentidoCaminho;
  acesso?: "livre" | "condicionado" | "restrito";
  acessoRegra?: string | null;
  visibilidade?: "publica" | "mestre";
  mapaFileId?: string | null;
  geometria: PontoCaminho[];
  distanciaMetros?: number | null;
  arquivado?: boolean;
}
export interface ResultadoGeocodificacaoEndereco {
  displayName: string;
  lat: number;
  lon: number;
  osmType: string;
  osmId: string;
  osmClass: string | null;
  osmCategory: string | null;
  city: string | null;
  country: string | null;
}
export interface ResidenciaPersonagem {
  id: string;
  campaignId: string;
  characterId: string;
  anchorPlaceId: string;
  anchorPlaceName?: string | null;
  displayName: string;
  city: string | null;
  country: string | null;
  lat: number;
  lon: number;
  osmType: string;
  osmId: string;
  osmClass: string | null;
  osmCategory: string | null;
  createdAt: number;
  updatedAt: number;
  source: "OpenStreetMap";
  etapaFinal: "aproximada";
}
export interface CaminhoInput {
  origemPlaceId: string;
  destinoPlaceId: string;
  tipo: string;
  sentido?: SentidoCaminho;
  acesso?: "livre" | "condicionado" | "restrito";
  acessoRegra?: string | null;
  visibilidade?: "publica" | "mestre";
  mapaFileId?: string | null;
  geometria?: PontoCaminho[];
  distanciaMetros?: number | null;
  requestId?: string;
}

export type TipoMarcadorMapa = "pista" | "evidencia" | "objeto" | "cadaver" | "testemunha" | "esconderijo" | "ocorrencia";
export type VisibilidadeMarcadorMapa = "mestre" | "descoberta" | "publica";
export interface MarcadorMapa {
  id: string;
  campaignId: string;
  tipo: TipoMarcadorMapa;
  titulo: string;
  descricao: string;
  placeId: string | null;
  deathOccurrenceId: string | null;
  posX: number | null;
  posY: number | null;
  visibilidade: VisibilidadeMarcadorMapa;
  descobertoPor: string[];
  arquivado: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Marcador projetado para um personagem — sem campos administrativos (visibilidade, descobertoPor). */
export interface MarcadorMapaPersonagem {
  id: string;
  campaignId: string;
  tipo: TipoMarcadorMapa;
  titulo: string;
  descricao: string;
  placeId: string | null;
  deathOccurrenceId: string | null;
  posX: number | null;
  posY: number | null;
  arquivado: boolean;
  createdAt: string;
  updatedAt: string;
}
/** Projeção geográfica autorizada para um personagem (N-MAPA-2). */
export interface DeslocamentoMapaVisivel {
  estado: "em_transito" | "aguardando";
  modoTransporte: string | null;
  finalidade: string | null;
  origemTrechoPlaceId: string | null;
  destinoTrechoPlaceId: string | null;
  objetivoPlaceId: string | null;
  routeId: string | null;
}

export interface PersonagemMapaVisivel {
  id: string;
  nome: string;
  placeId: string | null;
  papel: "npc" | "jogador";
  self?: boolean;
  especie?: string | null;
  especieCategoria?: string | null;
  emprego?: string | null;
  retrato?: RetratoPersonagem | null;
  deslocamento: DeslocamentoMapaVisivel | null;
}

/** Resposta da cena local: somente o alcance perceptível do personagem consultado. */
export interface MarcadorCenaMapa {
  id: string;
  tipo: TipoMarcadorMapa;
  titulo: string;
  descricao: string;
  placeId: string | null;
  posX: number | null;
  posY: number | null;
  arquivado?: boolean;
}

export interface MapaCenaPersonagem {
  alcance: string[];
  lugares: { id: string; nome: string; tipo: string; posX: number | null; posY: number | null; imagemCenaFileId?: string | null }[];
  npcs: PersonagemMapaVisivel[];
  jogadores: PersonagemMapaVisivel[];
  proprio: PersonagemMapaVisivel | null;
  marcadores: MarcadorCenaMapa[];
  proximoCursorMarcadores: string | null;
  proximoCursorPersonagens: string | null;
  fase?: unknown;
  visao: "mestre" | "habitante";
}

export interface LugarMapaMestre {
  id: string;
  nome: string;
  tipo: string;
  territoryId: string | null;
  posX: number | null;
  posY: number | null;
  mapaFileId: string | null;
  arquivado: boolean;
}

export interface NpcPopulacaoMapaMestre {
  id: string;
  nome: string;
  status: string;
  participaCamadaViva: boolean;
  lugarAtual: LugarMapaMestre | null;
  atividade: {
    acao: string | null;
    motivo: string | null;
    mundoMs: number | null;
    desdeMundoMs: number | null;
    atualizadoEm: string | null;
  };
  deslocamento: {
    status: "pendente" | "em_transito";
    finalidade: string | null;
    modoTransporte: string | null;
    destinoPlaceId: string | null;
    proximoPlaceId: string | null;
    passo: number | null;
    totalEtapas: number | null;
    motivo: string | null;
    destino: LugarMapaMestre | null;
    proximaParada: LugarMapaMestre | null;
    geometriaTrecho: {
      routeId: string;
      mapaFileId: string;
      pontos: { x: number; y: number }[];
    } | null;
  } | null;
}

export interface PaginaPopulacaoMapaMestre {
  npcs: NpcPopulacaoMapaMestre[];
  proximoCursor: string | null;
  temMais: boolean;
  limite: number;
}

export interface MarcadorMapaInput {
  tipo: TipoMarcadorMapa;
  titulo: string;
  descricao?: string;
  placeId?: string | null;
  deathOccurrenceId?: string | null;
  posX?: number | null;
  posY?: number | null;
  visibilidade?: VisibilidadeMarcadorMapa;
  descobertoPor?: string[];
  arquivado?: boolean;
}

export interface OrgaoResumo {
  id: string;
  nome: string;
  sigla: string | null;
  tipo: string;
  territoryId: string | null;
  status: string;
  /** Só mestre recebe o restante da row (data, campaignId, timestamps). */
  data?: Record<string, unknown>;
}

export type TipoOrgaoPublico =
  | "prefeitura" | "policia" | "justica" | "saude"
  | "educacao" | "banco" | "outro";

/** Campos de cadastro/edição aceitos pelo contrato do servidor. */
export interface OrgaoInput {
  nome: string;
  tipo: TipoOrgaoPublico;
  sigla?: string | null;
  territoryId?: string | null;
}

export interface MembroOrgao {
  /** Só mestre recebe — projeção pública omite (minimização, #411). */
  characterId?: string;
  cargo: string;
  /** epoch-ms (mestre) ou ISO string — `new Date()` aceita ambos. */
  inicio: number | string;
  status: string;
  nome: string;
  isNpc: boolean;
  /** Só mestre recebe (projeção F3 remove para os demais). */
  id?: string;
  membershipId?: string | null;
}

export interface OrgaoDetalhe {
  orgao: OrgaoResumo;
  territorio: { id: string; nome: string } | null;
  membros: MembroOrgao[];
  /** Cursor keyset da próxima página de ocupantes (null = fim). */
  membrosCursor?: string | null;
  /** Mestre sempre true; não-mestre só com vínculo ativo no órgão. */
  podeVerHistorico: boolean;
}

// ---- COMUNIDADE-2 (v1.1.4, contrato-mãe #623) — instituições e instalações ----

export const TIPOS_INSTITUICAO = [
  "escola", "universidade", "biblioteca", "centro_cultural", "museu",
  "cinema", "teatro", "casa_espetaculo", "estadio", "academia",
  "clube", "associacao", "praca", "parque", "outro",
] as const;
export type TipoInstituicao = (typeof TIPOS_INSTITUICAO)[number];

export const ESTADOS_OPERACIONAIS_INSTITUICAO = [
  "ativa", "inativa", "em_manutencao", "suspensa", "fechada", "interditada",
] as const;
export type EstadoOperacionalInstituicao = (typeof ESTADOS_OPERACIONAIS_INSTITUICAO)[number];

export const DIAS_SEMANA_INSTITUICAO = [
  "domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado",
] as const;
export type DiaSemanaInstituicao = (typeof DIAS_SEMANA_INSTITUICAO)[number];

export interface AcessibilidadeInstituicao {
  rampa?: boolean;
  elevador?: boolean;
  banheiroAcessivel?: boolean;
  pisoTatil?: boolean;
  libras?: boolean;
  braile?: boolean;
  audioDescricao?: boolean;
  leitorTela?: boolean;
  observacoes?: string;
}

export interface HorarioInstituicao {
  diaSemana: DiaSemanaInstituicao;
  abre: string;
  fecha: string;
  observacao?: string;
}

interface InstituicaoCamposPublicos {
  id: string;
  nome: string;
  tipo: string;
  unidade: string | null;
  descricao: string | null;
  endereco: string | null;
  territoryId: string | null;
  worldPlaceId: string | null;
  mantenedoraNome: string | null;
  responsavelNome: string | null;
  capacidadeTotal: number | null;
  acessibilidade: AcessibilidadeInstituicao | null;
  horarios: HorarioInstituicao[] | null;
  estadoOperacional: string;
  arquivado: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Projeção pública (jogador/espectador) — nunca traz notasMestre nem ids
 *  internos de mantenedora/responsável; o mestre recebe o snapshot completo. */
export interface InstituicaoCampanha extends InstituicaoCamposPublicos {
  campaignId?: string;
  mantenedoraCompanyId?: string | null;
  mantenedoraOrganId?: string | null;
  responsavelCharacterId?: string | null;
  notasMestre?: string | null;
  versao?: number;
}

export interface InstituicaoInput {
  nome: string;
  tipo: TipoInstituicao;
  unidade?: string | null;
  descricao?: string | null;
  endereco?: string | null;
  territoryId?: string | null;
  worldPlaceId?: string | null;
  mantenedoraNome?: string | null;
  mantenedoraCompanyId?: string | null;
  mantenedoraOrganId?: string | null;
  responsavelNome?: string | null;
  responsavelCharacterId?: string | null;
  capacidadeTotal?: number | null;
  acessibilidade?: AcessibilidadeInstituicao | null;
  horarios?: HorarioInstituicao[] | null;
  estadoOperacional: EstadoOperacionalInstituicao;
  notasMestre?: string | null;
  motivo?: string;
  requestId?: string;
}

interface InstalacaoCamposPublicos {
  id: string;
  nome: string;
  tipo: string;
  descricao: string | null;
  worldPlaceId: string | null;
  capacidade: number | null;
  acessibilidade: AcessibilidadeInstituicao | null;
  horarios: HorarioInstituicao[] | null;
  estadoOperacional: string;
  arquivado: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface InstalacaoCampanha extends InstalacaoCamposPublicos {
  campaignId?: string;
  institutionId?: string;
  notasMestre?: string | null;
  versao?: number;
}

export interface InstalacaoInput {
  nome: string;
  tipo: string;
  descricao?: string | null;
  worldPlaceId?: string | null;
  capacidade?: number | null;
  acessibilidade?: AcessibilidadeInstituicao | null;
  horarios?: HorarioInstituicao[] | null;
  estadoOperacional: EstadoOperacionalInstituicao;
  notasMestre?: string | null;
  motivo?: string;
  requestId?: string;
}

// ---- Trabalho — vagas e candidaturas (1.1.3 F6c, #411) ----

export type StatusVaga = "aberta" | "fechada" | "cancelada";
export type StatusCandidatura = "pendente" | "aceita" | "recusada" | "desistida" | "encerrada";
export type PeriodicidadeVaga = "semanal" | "quinzenal" | "mensal";

/** Vaga no board global — só 'aberta' de empresa não-extinta. */
export interface VagaBoard {
  id: string;
  empresaId: string;
  empresaNome: string;
  cargo: string;
  category: string | null;
  descricao: string | null;
  salaryCents: number | null;
  periodicidade: PeriodicidadeVaga | null;
  createdAt: number;
  minhasCandidaturas: {
    id: string;
    characterId: string;
    characterNome: string | null;
    status: StatusCandidatura;
    createdAt: number;
  }[];
}

/** Empresa que o ator gerencia (company_managers ativo). */
export interface EmpresaGestao {
  id: string;
  nome: string;
  status: string;
  papel: string;
}

/** Candidatura do próprio ator (self-scope). */
export interface CandidaturaMinha {
  id: string;
  status: StatusCandidatura;
  motivo: string | null;
  decididoEm: number | null;
  createdAt: number;
  vagaId: string;
  empresaId: string;
  empresaNome: string;
  cargo: string;
  statusDaVaga: StatusVaga;
}

/** Linha completa de vaga no lado empresa (todos os status). */
export interface VagaEmpresa {
  id: string;
  campaignId: string;
  companyId: string;
  cargo: string;
  category: string | null;
  descricao: string | null;
  salaryCents: number | null;
  periodicidade: PeriodicidadeVaga | null;
  status: StatusVaga;
  createdAt: number;
  updatedAt: number;
}

export interface VagaInput {
  cargo: string;
  category?: string | null;
  descricao?: string | null;
  salaryCents?: number | null;
  periodicidade?: PeriodicidadeVaga | null;
  requestId?: string;
}

/** Candidatura vista pelo gestor (com nome do personagem — R10). */
export interface CandidaturaEmpresa {
  id: string;
  status: StatusCandidatura;
  motivo: string | null;
  decididoEm: number | null;
  decididoPor: string | null;
  createdAt: number;
  characterId: string;
  characterNome: string;
  membershipId: string | null;
}

export interface CandidaturaEmpresaTodas extends CandidaturaEmpresa {
  openingId: string;
  cargo: string;
  vagaStatus: StatusVaga;
}

/** Empresa do CRUD mestre (GET /companies). */
export interface EmpresaResumo {
  id: string;
  name: string;
  category: string | null;
  description: string | null;
  status: string;
  createdAt: number;
  updatedAt: number;
  data?: Record<string, unknown>;
}

export interface CorridaResumo {
  id: string;
  status: string;
  passageiroCharacterId: string;
  motoristaCharacterId: string | null;
  origemPlaceId: string;
  destinoPlaceId: string;
  distanciaKm: number;
  tarifaCents?: number;
  comissaoCents?: number;
  cancelamentoCents?: number;
  origemNome?: string | null;
  destinoNome?: string | null;
  motivo?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EmpresaCorridasDetalhe extends EmpresaResumo {
  contas?: { id: string; name: string; type: string; balanceCents: number; currency: string }[];
}

// ---- F5b — avaliações de cargo (1.1.3, #411) — somente mestre ----
export interface AvaliacaoOrgao {
  id: string;
  memberId: string;
  avaliadoEm: number;
  periodo: string;
  resultado: "insuficiente" | "adequada" | "destaque";
  justificativa: string;
  avaliadorId: string | null;
  characterId: string | null;
  createdAt: number;
}
