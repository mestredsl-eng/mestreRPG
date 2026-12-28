import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { and, eq, getTableColumns, inArray, sql } from "drizzle-orm";
import { getDb, CAMINHOS } from "../db/index.js";
import {
  campaigns, memberships, invitations, sheetTemplates, sheetVersions, characters, characterFields,
  ruleSets, ruleDefinitions, itemTemplates, inventoryEntries, equipmentEntries, vehicles, vehicleRentals,
  financialAccounts, moneyTransactions, shops, shopManagers, shopOffers, shopOrders, companies,
  employments, companyManagers, jobOpenings, jobApplications,
  payrollObligations, payrollSettlements,
  sessions, turns, chatMessages, rolls, tests, notes, files, folders, noteAttachments,
  users, internetPublicacoes, internetPublicacaoFontes, npcPautas,
  internetAccounts, internetContacts, internetConversations,
  internetDenuncias, internetMessages, internetPages,
  internetParticipantes, internetPatrocinios, internetPerfis, internetSeguidores, internetSites,
  territories, civilRecords, publicOrgans, orgMembers, orgMemberAvaliacoes, civilRegistryEvents,
  fiscalTributos, fiscalCobrancas, fiscalOrcamentos, fiscalCompetencias,
  campaignTimeline, npcMemoria, worldPlaces, travelRequests, properties, propertyRequests,
  recipes, productionJobs,
  placeTypes, bookings, territoryUtilities, rideRequests, emergencyCalls, legalCases, transitRoutes, freightJobs,
  laws, gazetteIssues, gazetteEntries, companyLicenses, bankLoans,
  elections, ballots, courses, certificates, enrollments, incidents, disasters, prisonRecords,
  combatEncounters, combatEncounterResolutions, combatEncounterActions, deathOccurrences, worldRoutes, mapMarkers,
  factions, factionMembers, factionKnowledge, factionAccessGrants, factionEvidence,
  factionDossiers, factionDossierEvents,
  experimentalInstallations, experimentalInstallationStaff, experimentalInstallationAccess,
  experimentalInstallationTasks, experimentalInstallationAssets, experimentalInstallationSubjects,
  institutions, institutionInstallations, institutionRequests,
} from "../db/schema.js";
import { CHAVE_MORTE } from "./morte.js";
import { avaliarMorteComRegraDoCaixaoNaTx, CHAVE_CAIXAO_VAMPIRICO, CHAVE_VAMPIRO } from "./vampiros.js";
import { reconciliarIdsOcorrenciasMorteEmConflito } from "./mortes.js";
import { registrarEventoCivil } from "./civil-organs.js";
import { caminhoAprovadoValidoNaTx } from "./caminhos.js";
import { ordenarPublicacoesPorDependencia } from "./ordenar-publicacoes.js";
import { lerHp } from "./vida.js";
import type { EstadoCampanha } from "./estado.js";
import { marcarEncontrosImportadosSemEvidenciaXpVerificavel } from "./xp-recompensas-evidencia.js";
import { obterChaveAssinatura } from "./assinatura-xp.js";
import { comBypassTrilha } from "./trilha.js";
import { reconciliarDescobridoresAusentes, reconciliarIdsMarcadoresEmConflito } from "./map-markers.js";
import {
  montarContextoSaneamento, relatorioSaneamentoVazio, sanearPersonagemImportado,
  type OrigemEstado, type RelatorioSaneamento, type SaneamentoPersonagem, type TotaisSaneamento,
} from "./saneamento-importacao.js";

const db = getDb();
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const CAMPOS_CAMPANHA = ["name", "description", "system", "summary", "status", "settings", "coverImage"] as const;

export interface ResultadoRestauracao {
  arquivosRecuperados: number;
  arquivosAusentes: string[];
  saneamento: RelatorioSaneamento;
}

function reviverDatas(row: Record<string, unknown>, cols: Record<string, { dataType: string }>) {
  const out: Record<string, unknown> = { ...row };
  for (const [k, v] of Object.entries(out)) {
    if (typeof v === "string" && cols[k]?.dataType === "date") out[k] = new Date(v);
  }
  return out;
}

function inserir(tx: Tx, tabela: Parameters<typeof tx.insert>[0], rows: readonly unknown[] | undefined) {
  if (!rows?.length) return;
  const cols = getTableColumns(tabela as never) as Record<string, { dataType: string }>;
  const normalizados = (rows as Record<string, unknown>[]).map((r) => reviverDatas(r, cols));
  // SQLite pode limitar parâmetros por instrução. Divide a inserção sem sair
  // da transação atual, preservando atomicidade e ordem do snapshot.
  const parametrosPorLinha = Math.max(1, Object.keys(cols).length);
  const linhasPorLote = Math.max(1, Math.floor(30_000 / parametrosPorLinha));
  for (let inicio = 0; inicio < normalizados.length; inicio += linhasPorLote) {
    tx.insert(tabela).values(normalizados.slice(inicio, inicio + linhasPorLote) as never).run();
  }
}

// `data.__arquivamento` é metadado reservado, autoridade exclusiva do
// backend (rotas /arquivar e /desarquivar). Pacotes de importação ou
// snapshots adulterados não podem forjá-lo: personagem arquivado precisa
// de statusAnterior válido (senão assume rascunho); fora de arquivado a
// chave é sempre removida.
const STATUS_RESTAURO_VALORES = new Set(["rascunho", "aguardando_aprovacao", "devolvida", "reaberta", "aprovada", "bloqueada"]);
function sanitizarArquivamento(row: Record<string, unknown>) {
  const data = (row.data && typeof row.data === "object" ? { ...(row.data as Record<string, unknown>) } : {}) as Record<string, unknown>;
  const meta = data.__arquivamento as Record<string, unknown> | undefined;
  if (row.status === "arquivado") {
    const anterior = typeof meta?.statusAnterior === "string" && STATUS_RESTAURO_VALORES.has(meta.statusAnterior) ? meta.statusAnterior : "rascunho";
    data.__arquivamento = {
      statusAnterior: anterior,
      arquivadoEm: typeof meta?.arquivadoEm === "string" ? meta.arquivadoEm : null,
      arquivadoPor: typeof meta?.arquivadoPor === "string" ? meta.arquivadoPor : null,
    };
  } else {
    delete data.__arquivamento;
  }
  row.data = data;
}

// Issue #186/C3 (§13): `__sangue_sig` e `__xp.sig` são credenciais de
// TRANSPORTE — válidas só durante a verificação de uma importação
// externa. Nunca persistem em `characters.data`. Na origem interna não
// há verificação, então resíduos são removidos antes de inserir.
function removerCredenciaisTransporte(row: Record<string, unknown>) {
  const data = row.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) return;
  const d = data as Record<string, unknown>;
  delete d.__sangue_sig;
  const xp = d.__xp;
  if (xp && typeof xp === "object" && !Array.isArray(xp)) {
    delete (xp as Record<string, unknown>).sig;
  }
}

// Snapshots e pacotes exportados antes da migration 0023 podem conter
// (campaign_id, number) duplicados em sessions — a constraint única
// rejeitaria a restauração/importação. Mesma regra da migration: a
// ocorrência mais antiga de cada número é preservada e as demais recebem
// números acima do MAX da campanha, na ordem de criação. IDs e demais
// referências das sessões não mudam.
export function normalizarNumerosSessao(rows: unknown[] | undefined) {
  if (!rows?.length) return rows;
  const criadoEm = (r: Record<string, unknown>) => {
    const v = r.createdAt ?? r.created_at;
    if (v instanceof Date) return v.getTime();
    if (typeof v === "number") return v;
    const t = Date.parse(String(v ?? ""));
    return Number.isNaN(t) ? 0 : t;
  };
  const porCampanha = new Map<string, Record<string, unknown>[]>();
  for (const row of rows as Record<string, unknown>[]) {
    const cid = String(row.campaignId ?? row.campaign_id ?? "");
    const lista = porCampanha.get(cid) ?? [];
    lista.push(row);
    porCampanha.set(cid, lista);
  }
  for (const lista of porCampanha.values()) {
    const ordenada = [...lista].sort(
      (a, b) => criadoEm(a) - criadoEm(b) || String(a.id ?? "").localeCompare(String(b.id ?? "")),
    );
    const ocupados = new Set<number>();
    let proximo = Math.max(0, ...lista.map((r) => Number(r.number ?? 0) || 0)) + 1;
    for (const r of ordenada) {
      const n = Number(r.number ?? 0) || 0;
      if (!ocupados.has(n)) { ocupados.add(n); continue; }
      r.number = proximo++;
    }
  }
  return rows;
}

const repVazio = (): SaneamentoPersonagem => ({
  personagemId: "", nome: null, eventosXpDescartados: 0, ledgerXpInvalidado: false,
  financiadoRejeitados: 0, seloRemovido: false, bonusAjustado: false,
  pontosHistoricoDescartados: 0, hpHistoricoDescartados: 0, hpCorrigido: false, hpRemovido: false,
  vitalidadeHistoricoDescartados: 0, vitalidadeCorrigida: false, vitalidadeRemovida: false,
  retratoRemovido: false, npcVisivelRemovido: false,
  sangueRemovido: false, sangueAutenticado: false, sangueInvalido: false, motivoSangue: null,
});

function acumulou(r: SaneamentoPersonagem): boolean {
  return r.eventosXpDescartados > 0 || r.ledgerXpInvalidado || r.financiadoRejeitados > 0 ||
    r.seloRemovido || r.bonusAjustado || r.pontosHistoricoDescartados > 0 ||
    r.hpHistoricoDescartados > 0 || r.hpCorrigido || r.hpRemovido ||
    r.vitalidadeHistoricoDescartados > 0 || r.vitalidadeCorrigida || r.vitalidadeRemovida ||
    r.retratoRemovido || r.npcVisivelRemovido ||
    r.sangueRemovido || r.sangueAutenticado || r.sangueInvalido || r.motivoSangue !== null;
}

// ---- Domínio Internet (1.1.1/1.1.2 + público 1.1.2) — preservação no
// restore "substituir". O pacote EstadoCampanha NÃO carrega estas
// tabelas (P9; D6 pendente): sem preservação, o limpar apagaria
// mensageiro privado E conteúdo público fora do pacote. Captura
// integral por campaignId antes de qualquer delete; recriação em
// ordem FK após inserirEstado, com âncoras mínimas para contas cujo
// personagem não veio no pacote.
type ContaInternet = typeof internetAccounts.$inferSelect;
type ContatoInternet = typeof internetContacts.$inferSelect;
type ConversaInternet = typeof internetConversations.$inferSelect;
type ParticipanteInternet = typeof internetParticipantes.$inferSelect;
type MensagemInternet = typeof internetMessages.$inferSelect;
type SiteInternet = typeof internetSites.$inferSelect;
type PaginaInternet = typeof internetPages.$inferSelect;
type PublicacaoInternet = typeof internetPublicacoes.$inferSelect;
type PublicacaoFonte = typeof internetPublicacaoFontes.$inferSelect;
type NpcPauta = typeof npcPautas.$inferSelect;
type DenunciaInternet = typeof internetDenuncias.$inferSelect;
type PerfilInternet = typeof internetPerfis.$inferSelect;
type PatrocinioInternet = typeof internetPatrocinios.$inferSelect;
type SeguidorInternet = typeof internetSeguidores.$inferSelect;
type PersonagemRef = { id: string; name: string; membershipId: string; isNpc: boolean | null; createdAt: Date | null; updatedAt: Date | null };
type MembershipRow = typeof memberships.$inferSelect;

interface DominioInternetPreservado {
  contas: ContaInternet[];
  contatos: ContatoInternet[];
  conversas: ConversaInternet[];
  participantes: ParticipanteInternet[];
  mensagens: MensagemInternet[];
  sites: SiteInternet[];
  paginas: PaginaInternet[];
  publicacoes: PublicacaoInternet[];
  // #411 editorial: vínculos tipados e pautas — preservados junto ao
  // domínio Internet (referenciam publicacoes/characters da campanha).
  fontes: PublicacaoFonte[];
  pautas: NpcPauta[];
  denuncias: DenunciaInternet[];
  perfis: PerfilInternet[];
  patrocinios: PatrocinioInternet[];
  seguidores: SeguidorInternet[];
  personagens: PersonagemRef[];
  memberships: MembershipRow[];
}

function capturarDominioInternet(tx: Tx, campaignId: string): DominioInternetPreservado {
  const conversas = tx.select().from(internetConversations)
    .where(eq(internetConversations.campaignId, campaignId)).all();
  const convIds = conversas.map((c) => c.id);
  return {
    contas: tx.select().from(internetAccounts).where(eq(internetAccounts.campaignId, campaignId)).all(),
    contatos: tx.select().from(internetContacts).where(eq(internetContacts.campaignId, campaignId)).all(),
    conversas,
    // participantes não têm campaign_id — só das conversas capturadas
    participantes: convIds.length
      ? tx.select().from(internetParticipantes).where(inArray(internetParticipantes.conversaId, convIds)).all()
      : [],
    mensagens: tx.select().from(internetMessages).where(eq(internetMessages.campaignId, campaignId)).all(),
    sites: tx.select().from(internetSites).where(eq(internetSites.campaignId, campaignId)).all(),
    paginas: tx.select().from(internetPages).where(eq(internetPages.campaignId, campaignId)).all(),
    publicacoes: tx.select().from(internetPublicacoes).where(eq(internetPublicacoes.campaignId, campaignId)).all(),
    fontes: tx.select().from(internetPublicacaoFontes).where(eq(internetPublicacaoFontes.campaignId, campaignId)).all(),
    pautas: tx.select().from(npcPautas).where(eq(npcPautas.campaignId, campaignId)).all(),
    denuncias: tx.select().from(internetDenuncias).where(eq(internetDenuncias.campaignId, campaignId)).all(),
    perfis: tx.select().from(internetPerfis).where(eq(internetPerfis.campaignId, campaignId)).all(),
    patrocinios: tx.select().from(internetPatrocinios).where(eq(internetPatrocinios.campaignId, campaignId)).all(),
    seguidores: tx.select().from(internetSeguidores).where(eq(internetSeguidores.campaignId, campaignId)).all(),
    personagens: tx.select({
      id: characters.id, name: characters.name, membershipId: characters.membershipId,
      isNpc: characters.isNpc, createdAt: characters.createdAt, updatedAt: characters.updatedAt,
    }).from(characters).where(eq(characters.campaignId, campaignId)).all(),
    memberships: tx.select().from(memberships).where(eq(memberships.campaignId, campaignId)).all(),
  };
}

/** P1 integridade cross-campaign: IDs globais existentes em OUTRA
 *  campanha não são prova de pertencimento. Toda aresta do snapshot
 *  capturado precisa resolver DENTRO dos conjuntos da campanha-alvo —
 *  qualquer inconsistência lança erro e provoca rollback integral da
 *  transação; nunca filtrar, apagar ou reparar silenciosamente. */
function validarIntegridadeDominioInternet(
  d: DominioInternetPreservado, campaignId: string,
  organIds: ReadonlySet<string>,
) {
  function falha(aresta: string, id: string): never {
    // detalhe rico só no log do servidor — a mensagem ao cliente é
    // genérica para não confirmar existência de id estrangeiro
    console.error(`restore: aresta Internet inconsistente — ${aresta} → ${id} fora do conjunto da campanha ${campaignId}`);
    throw new Error("restore: domínio Internet inconsistente — restauração abortada");
  }
  const contaIds = new Set(d.contas.map((c) => c.id));
  const charIds = new Set(d.personagens.map((c) => c.id));
  const memIds = new Set(d.memberships.map((m) => m.id));
  const convIds = new Set(d.conversas.map((c) => c.id));
  const siteIds = new Set(d.sites.map((s) => s.id));
  const pubIds = new Set(d.publicacoes.map((p) => p.id));
  const memPorId = new Map(d.memberships.map((m) => [m.id, m] as const));
  const charPorId = new Map(d.personagens.map((c) => [c.id, c] as const));

  for (const c of d.contas) {
    // personagem precisa ser DA campanha (characterId é global — um id
    // de outra campanha passaria no FK mas é corrupção de dados)
    const char = charPorId.get(c.characterId);
    if (!char) falha("internet_accounts.characterId", c.characterId);
    // membership do personagem precisa existir e ser da mesma campanha
    const mem = memPorId.get(char.membershipId);
    if (!mem || mem.campaignId !== campaignId) falha("characters.membershipId", char.membershipId);
  }
  for (const c of d.contatos) {
    if (!contaIds.has(c.contaOrigemId)) falha("internet_contacts.conta_origem_id", c.contaOrigemId);
    if (!contaIds.has(c.contaDestinoId)) falha("internet_contacts.conta_destino_id", c.contaDestinoId);
    if (c.bloqueadoPorContaId && !contaIds.has(c.bloqueadoPorContaId)) falha("internet_contacts.bloqueado_por_conta_id", c.bloqueadoPorContaId);
  }
  for (const c of d.conversas) {
    if (c.createdByContaId && !contaIds.has(c.createdByContaId)) falha("internet_conversations.created_by_conta_id", c.createdByContaId);
  }
  for (const p of d.participantes) {
    if (!contaIds.has(p.contaId)) falha("internet_participantes.conta_id", p.contaId);
    if (p.convidadoPorContaId && !contaIds.has(p.convidadoPorContaId)) falha("internet_participantes.convidado_por_conta_id", p.convidadoPorContaId);
  }
  for (const m of d.mensagens) {
    if (m.campaignId !== campaignId) falha("internet_messages.campaign_id", m.campaignId);
    if (!convIds.has(m.conversaId)) falha("internet_messages.conversa_id", m.conversaId);
    if (!contaIds.has(m.autorContaId)) falha("internet_messages.autor_conta_id", m.autorContaId);
  }
  for (const s of d.sites) {
    // D6: owner NULL = site importado sem conta local — legítimo
    if (s.ownerContaId && !contaIds.has(s.ownerContaId)) falha("internet_sites.owner_conta_id", s.ownerContaId);
  }
  for (const p of d.paginas) {
    if (p.campaignId !== campaignId) falha("internet_pages.campaign_id", p.campaignId);
    if (!siteIds.has(p.siteId)) falha("internet_pages.site_id", p.siteId);
    if (p.autorContaId && !contaIds.has(p.autorContaId)) falha("internet_pages.autor_conta_id", p.autorContaId);
  }
  for (const p of d.publicacoes) {
    if (p.campaignId !== campaignId) falha("internet_publicacoes.campaign_id", p.campaignId);
    if (p.autorContaId && !contaIds.has(p.autorContaId)) falha("internet_publicacoes.autor_conta_id", p.autorContaId);
    if (p.personagemId && !charIds.has(p.personagemId)) falha("internet_publicacoes.personagem_id", p.personagemId);
    // #411 editorial: órgão emissor e retificação resolvem DENTRO dos
    // conjuntos capturados da campanha — divergência aborta a tx.
    if (p.orgaoEmissorId && !organIds.has(p.orgaoEmissorId)) {
      falha("internet_publicacoes.orgao_emissor_id", p.orgaoEmissorId);
    }
    if (p.corrigePublicacaoId && !pubIds.has(p.corrigePublicacaoId)) {
      falha("internet_publicacoes.corrige_publicacao_id", p.corrigePublicacaoId);
    }
  }
  // Arestas do domínio editorial (#411): fontes→publicação da campanha;
  // pautas→personagem e→publicação (quando vinculada) da campanha.
  for (const f of d.fontes) {
    if (f.campaignId !== campaignId) falha("internet_publicacao_fontes.campaign_id", f.campaignId);
    if (!pubIds.has(f.publicacaoId)) falha("internet_publicacao_fontes.publicacao_id", f.publicacaoId);
  }
  for (const p of d.pautas) {
    if (p.campaignId !== campaignId) falha("npc_pautas.campaign_id", p.campaignId);
    if (!charIds.has(p.personagemId)) falha("npc_pautas.personagem_id", p.personagemId);
    if (p.publicacaoId && !pubIds.has(p.publicacaoId)) falha("npc_pautas.publicacao_id", p.publicacaoId);
  }
  for (const n of d.denuncias) {
    if (n.campaignId !== campaignId) falha("internet_denuncias.campaign_id", n.campaignId);
    if (!pubIds.has(n.publicacaoId)) falha("internet_denuncias.publicacao_id", n.publicacaoId);
    // D6: denunciante NULL = denúncia importada (ref opaca) — legítimo
    if (n.denuncianteContaId && !contaIds.has(n.denuncianteContaId)) falha("internet_denuncias.denunciante_conta_id", n.denuncianteContaId);
  }
  for (const p of d.perfis) {
    if (p.campaignId !== campaignId) falha("internet_perfis.campaign_id", p.campaignId);
    // characterId/avatarFileId NÃO abortam aqui: perfil sem personagem
    // restaurado é descartado explicitamente na recriação (TG #368
    // 7232390928 crit. 3-4) e avatar cross-campanha vira NULL — nenhum
    // descarte silencioso (contagem no log da restauração).
  }
  for (const g of d.seguidores) {
    if (g.campaignId !== campaignId) falha("internet_seguidores.campaign_id", g.campaignId);
    if (!contaIds.has(g.seguidorContaId)) falha("internet_seguidores.seguidor_conta_id", g.seguidorContaId);
    if (!contaIds.has(g.alvoContaId)) falha("internet_seguidores.alvo_conta_id", g.alvoContaId);
  }
  for (const a of d.patrocinios) {
    if (a.campaignId !== campaignId) falha("internet_patrocinios.campaign_id", a.campaignId);
    // partes/contas NÃO abortam aqui: acordo com parte ou conta
    // financeira ausente é descartado explicitamente na recriação
    // (TG 7232463932 P1) — log de contagem, nunca silencioso.
  }
}

/** Recria o domínio Internet preservado, em ordem FK. Personagens
 *  referenciados que não vieram no pacote ganham âncora mínima
 *  (status='arquivado', dados vazios, sem template) com o MESMO id —
 *  contas mantêm characterId e a titularidade resolve pelo novo
 *  membership via P7. Conta de âncora fica 'inativa' (gate
 *  contaAutorizadaPara já rejeita inativa/arquivado). Qualquer FK
 *  não resolvida aborta a transação inteira — nunca descarte
 *  silencioso de conversa. */
function restaurarDominioInternet(tx: Tx, campaignId: string, d: DominioInternetPreservado) {
  const vazio = !d.contas.length && !d.contatos.length && !d.conversas.length &&
    !d.mensagens.length && !d.sites.length && !d.paginas.length &&
    !d.publicacoes.length && !d.denuncias.length && !d.perfis.length && !d.patrocinios.length &&
    !d.seguidores.length && !d.fontes.length && !d.pautas.length;
  if (vazio) return;

  const charsPresentes = new Set(
    tx.select({ id: characters.id }).from(characters)
      .where(eq(characters.campaignId, campaignId)).all().map((r) => r.id),
  );
  const memPorUser = new Map(
    tx.select().from(memberships).where(eq(memberships.campaignId, campaignId)).all()
      .map((m) => [m.userId, m] as const),
  );
  const memAntigaPorId = new Map(d.memberships.map((m) => [m.id, m] as const));
  const charAntigoPorId = new Map(d.personagens.map((c) => [c.id, c] as const));
  const agora = new Date();

  // ids de personagem referenciados pelo domínio: contas + notícias de
  // sistema (publicacoes.personagemId). Qualquer ausência vira âncora.
  const idsReferenciados = new Set<string>();
  for (const c of d.contas) idsReferenciados.add(c.characterId);
  for (const p of d.publicacoes) if (p.personagemId) idsReferenciados.add(p.personagemId);
  // #411: pautas também ancora o personagem NPC autor quando ele não
  // veio no pacote (mesma regra das notícias de sistema).
  for (const p of d.pautas) idsReferenciados.add(p.personagemId);

  const contas = d.contas.map((c) => ({ ...c }));
  for (const charId of idsReferenciados) {
    if (charsPresentes.has(charId)) continue;
    const antigo = charAntigoPorId.get(charId);
    const memAntiga = antigo ? memAntigaPorId.get(antigo.membershipId) : undefined;
    const userId = memAntiga?.userId;
    if (!antigo || !memAntiga || !userId) {
      console.error(`restore: personagem ${charId} referenciado pela Internet sem membership resolvível — abortando`);
      throw new Error("restore: personagem referenciado sem vínculo resolvível — restauração abortada");
    }
    // membership alvo: a importada para o mesmo usuário, se houver;
    // senão reintroduz a antiga com status='removido' (nunca duplicata
    // — UNIQUE(campaignId,userId) já garantida pelo mapa acima).
    let memAlvo = memPorUser.get(userId);
    if (!memAlvo) {
      const reintro: MembershipRow = { ...memAntiga, status: "removido", updatedAt: agora };
      inserir(tx, memberships, [reintro]);
      memAlvo = reintro;
      memPorUser.set(userId, reintro);
    }
    inserir(tx, characters, [{
      id: charId, campaignId, membershipId: memAlvo.id,
      templateVersionId: null, name: antigo.name || "(personagem arquivado)",
      data: {}, overrides: {}, status: "arquivado", isNpc: antigo.isNpc ?? false,
      createdAt: antigo.createdAt ?? agora, updatedAt: agora,
    }]);
    charsPresentes.add(charId);
    for (const conta of contas) if (conta.characterId === charId) conta.status = "inativa";
  }

  inserir(tx, internetAccounts, contas);
  // Seguidores (métricas, ordem 7232090197): aresta social privada —
  // preservada como contatos. Validação já garantiu as duas pontas
  // dentro do conjunto de contas restauradas. internet_ao_vivo NÃO
  // entra: presença efêmera com TTL absoluto — as linhas morrem por
  // cascade com as contas e ressuscitá-las seria estado falso.
  inserir(tx, internetSeguidores, d.seguidores);
  inserir(tx, internetContacts, d.contatos);
  inserir(tx, internetConversations, d.conversas);
  inserir(tx, internetParticipantes, d.participantes);
  inserir(tx, internetMessages, d.mensagens);
  inserir(tx, internetSites, d.sites);
  inserir(tx, internetPages, d.paginas);
  // publicacoes/denuncias/fontes/pautas NÃO entram aqui: orgao_emissor_id
  // referencia public_organs, recriado no domínio civil DEPOIS — a
  // família de publicações é reinserida por restaurarPublicacoesInternet.


  // Perfis (W9/W10): NÃO entram em idsReferenciados — perfil é
  // conteúdo vivo do personagem, não tombstone (TG 7232390928 crit.4).
  // Linha cujo personagem não sobreviveu ao restore é descartada com
  // log explícito; avatarFileId que não resolve em `files` da mesma
  // campanha vira NULL (FK SET NULL coerente). Nada silencioso.
  if (d.perfis.length) {
    const fileIds = new Set(
      tx.select({ id: files.id }).from(files)
        .where(eq(files.campaignId, campaignId)).all().map((r) => r.id),
    );
    const perfisOk: PerfilInternet[] = [];
    let descartados = 0;
    for (const p of d.perfis) {
      if (!charsPresentes.has(p.characterId)) { descartados++; continue; }
      perfisOk.push(p.avatarFileId && !fileIds.has(p.avatarFileId)
        ? { ...p, avatarFileId: null }
        : p);
    }
    if (descartados) {
      console.warn(`restore: ${descartados} perfil(is) Internet descartados — personagem ausente no estado restaurado (campanha ${campaignId})`);
    }
    inserir(tx, internetPerfis, perfisOk);
  }

  // Patrocínios (veredito Dono 7232130363): acordo sem qualquer parte
  // ou conta financeira restaurada não pode existir (FK no action
  // quebraria o restore inteiro — TG 7232463932 P1). Descarte
  // explícito com log; contas/characters ausentes nunca são
  // re-ancoradas aqui — o acordo morre com a parte.
  if (d.patrocinios.length) {
    const contaIds = new Set(
      tx.select({ id: financialAccounts.id }).from(financialAccounts)
        .where(eq(financialAccounts.campaignId, campaignId)).all().map((r) => r.id),
    );
    const acordosOk: PatrocinioInternet[] = [];
    let descartados = 0;
    for (const a of d.patrocinios) {
      const partesOk = [a.proponenteCharacterId, a.pagadorCharacterId, a.beneficiarioCharacterId]
        .every((id) => charsPresentes.has(id));
      const contasOk = contaIds.has(a.pagadorAccountId)
        && (!a.beneficiarioAccountId || contaIds.has(a.beneficiarioAccountId));
      if (!partesOk || !contasOk) { descartados++; continue; }
      acordosOk.push(a);
    }
    if (descartados) {
      console.warn(`restore: ${descartados} acordo(s) de patrocínio descartados — parte ou conta ausente no estado restaurado (campanha ${campaignId})`);
    }
    inserir(tx, internetPatrocinios, acordosOk);
  }
}

/** Recria a família de publicações Internet preservada — chamada
 *  DEPOIS de restaurarDominioCivil porque orgao_emissor_id referencia
 *  public_organs (órgãos já recriados neste ponto). Ordem interna:
 *  publicacoes → fontes tipadas → pautas → denuncias. */
function restaurarPublicacoesInternet(tx: Tx, campaignId: string, d: DominioInternetPreservado) {
  const vazio = !d.publicacoes.length && !d.denuncias.length &&
    !d.fontes.length && !d.pautas.length;
  if (vazio) return;
  // Retificações têm self-FK: a publicação corrigida precisa existir antes
  // da correção, inclusive quando o INSERT é dividido em lotes SQLite.
  inserir(tx, internetPublicacoes, ordenarPublicacoesPorDependencia(d.publicacoes));
  inserir(tx, internetPublicacaoFontes, d.fontes);
  inserir(tx, npcPautas, d.pautas);
  inserir(tx, internetDenuncias, d.denuncias);
}

// ---- Domínio civil/órgãos/território (1.1.3 fatia 1, #411) ----
// Mesmo princípio do domínio Internet: o pacote EstadoCampanha NÃO
// carrega estas tabelas — captura integral por campaignId antes dos
// deletes e recriação preservada após inserirEstado, em ordem FK.
// Diferença de política de descarte (adjudicação TG #411):
//  - civil_records/org_members EXIGEM personagem restaurado (documento
//    e vínculo não existem sem a pessoa) → descarte com log, padrão
//    perfis/patrocínios;
//  - territoryId/organId/membershipId/atorId são SET NULL → referência
//    ausente vira NULL, nunca aborta;
//  - civil_registry_events é trilha de auditoria: sempre preservada,
//    com FKs opcionais anuladas quando a ponta não sobrevive.
type TerritoryRow = typeof territories.$inferSelect;
type CivilRecordRow = typeof civilRecords.$inferSelect;
type PublicOrganRow = typeof publicOrgans.$inferSelect;
type OrgMemberRow = typeof orgMembers.$inferSelect;
type OrgAvaliacaoRow = typeof orgMemberAvaliacoes.$inferSelect;
type CivilEventRow = typeof civilRegistryEvents.$inferSelect;
type TimelineRow = typeof campaignTimeline.$inferSelect;
type MemoriaRow = typeof npcMemoria.$inferSelect;
type WorldPlaceRow = typeof worldPlaces.$inferSelect;
type WorldRouteRow = typeof worldRoutes.$inferSelect;
type TravelRequestRow = typeof travelRequests.$inferSelect;
type PropertyRow = typeof properties.$inferSelect;
type PropertyRequestRow = typeof propertyRequests.$inferSelect;
type BookingRow = typeof bookings.$inferSelect;
type TerritoryUtilityRow = typeof territoryUtilities.$inferSelect;
type RideRequestRow = typeof rideRequests.$inferSelect;
type EmergencyCallRow = typeof emergencyCalls.$inferSelect;
type LegalCaseRow = typeof legalCases.$inferSelect;
type LawRow = typeof laws.$inferSelect;
type GazetteIssueRow = typeof gazetteIssues.$inferSelect;
type GazetteEntryRow = typeof gazetteEntries.$inferSelect;
type CompanyLicenseRow = typeof companyLicenses.$inferSelect;
type BankLoanRow = typeof bankLoans.$inferSelect;
type ElectionRow = typeof elections.$inferSelect;
type BallotRow = typeof ballots.$inferSelect;
type CourseRow = typeof courses.$inferSelect;
type CertificateRow = typeof certificates.$inferSelect;
type EnrollmentRow = typeof enrollments.$inferSelect;
type IncidentRow = typeof incidents.$inferSelect;
type DisasterRow = typeof disasters.$inferSelect;
type TransitRouteRow = typeof transitRoutes.$inferSelect;
type FreightJobRow = typeof freightJobs.$inferSelect;
type PrisonRecordRow = typeof prisonRecords.$inferSelect;
type FiscalTributoRow = typeof fiscalTributos.$inferSelect;
type FiscalCobrancaRow = typeof fiscalCobrancas.$inferSelect;
type FiscalOrcamentoRow = typeof fiscalOrcamentos.$inferSelect;
type FiscalCompetenciaRow = typeof fiscalCompetencias.$inferSelect;
type RecipeRow = typeof recipes.$inferSelect;
type ProductionJobRow = typeof productionJobs.$inferSelect;
// COMUNIDADE-2 (v1.1.4, contrato-mãe COMUNIDADE-1 #623): instituições e
// instalações são domínio civil preservado (fora do EstadoCampanha).
type InstitutionRow = typeof institutions.$inferSelect;
type InstitutionInstallationRow = typeof institutionInstallations.$inferSelect;
type InstitutionRequestRow = typeof institutionRequests.$inferSelect;

interface DominioCivilPreservado {
  territories: TerritoryRow[];
  worldPlaces: WorldPlaceRow[];
  worldRoutes: WorldRouteRow[];
  travelRequests: TravelRequestRow[];
  // P2 0073 (#411, contrato 7333843506 §4/T7): imóveis no domínio
  // civil — refs fracas place/territory, FKs reais character/company.
  properties: PropertyRow[];
  // Idempotência por operação (TG 7335234514): property_id ref fraca.
  propertyRequests: PropertyRequestRow[];
  // COMUNIDADE-2: cadastro institucional + instalações + idempotência
  // por operação. Refs a territórios/lugares/empresas/órgãos/personagens
  // são fracas e validadas na captura/recriação (mesma campanha).
  institutions: InstitutionRow[];
  institutionInstallations: InstitutionInstallationRow[];
  institutionRequests: InstitutionRequestRow[];
  // B+C (#286): produção unificada — recipes antes de production_jobs
  // (FK recipe_id); empresa_id/executor são refs validadas/fracas.
  recipes: RecipeRow[];
  productionJobs: ProductionJobRow[];
  // F1 (#286): reservas — resource_* polimórfico fraco; contas/
  // employment são FKs reais tratadas na inserção.
  bookings: BookingRow[];
  // I1 (#286): utilidades de território — territory_id FK real;
  // gestor orgao/company XOR validado na captura.
  territoryUtilities: TerritoryUtilityRow[];
  // F9g-1 (#411): corridas — refs places/characters/companies são
  // fracas; passageiro/origem/destino/plataforma NOT NULL ficam
  // pendentes mesmo órfãs (mesmo critério resource_* de bookings);
  // motorista_character_id NULL-able vira NULL com warn.
  rideRequests: RideRequestRow[];
  // C-V2 (#411): emergências — refs places/characters fracas;
  // place_id NOT NULL fica pendente mesmo órfão; character_id e
  // despachado_para_id NULL-able viram NULL com warn.
  emergencyCalls: EmergencyCallRow[];
  // C-J1 (#411): processos — refs characters/companies/territory/
  // procedures fracas; NULL-able viram NULL com warn na inserção.
  legalCases: LegalCaseRow[];
  // C-L1+C-D1 (#411): legislação + diário — refs fracas (territory/
  // company/criada_por) viram NULL com warn; entries após issues.
  laws: LawRow[];
  gazetteIssues: GazetteIssueRow[];
  gazetteEntries: GazetteEntryRow[];
  // C-L2 (#411): licenças — company_id FK real (órfã descarta);
  // organ_id/procedure_id refs fracas preservadas.
  companyLicenses: CompanyLicenseRow[];
  // C-B1 (#411): empréstimos — conta/company/character são FKs
  // reais (qualquer órfã descarta); lender_company_id é SET NULL.
  bankLoans: BankLoanRow[];
  // C-E1 (#411): eleições + votos — territory/characters são FKs
  // reais (órfãs descartam; voto sem eleição não existe).
  elections: ElectionRow[];
  ballots: BallotRow[];
  // C-ED1 (#411): educação — courses por campaign_id; certificates/
  // enrollments são filhas (course_id) — enrollments.certificate_id é
  // ref fraca (ciclo course→cert→enrollment).
  courses: CourseRow[];
  certificates: CertificateRow[];
  enrollments: EnrollmentRow[];
  // C-S1 (#411): incidentes de segurança — refs place/character/
  // despachado/procedure fracas; place_id NOT NULL fica pendente
  // mesmo órfão (mesmo critério emergency_calls).
  incidents: IncidentRow[];
  // C-DC1 (#411): desastres — territory_id FK real (órfã descarta);
  // emergency_calls gerados são domínio próprio (já restaurado).
  disasters: DisasterRow[];
  // C-T2 (#411): transporte — rotas fixas (refs de place FRACAS
  // preservadas, mesmo critério emergency_calls) e fretes (motorista/
  // contratante/veículo órfãos → NULL com warn).
  transitRoutes: TransitRouteRow[];
  freightJobs: FreightJobRow[];
  // C-P1 (#411): custódias — character/unidade/legal_case são refs
  // FRACAS; personagem ausente → descarte (mesmo critério civil).
  prisonRecords: PrisonRecordRow[];
  companyIds: string[];
  // F6 fiscal 0071: capturado no domínio civil (territory_id FK) —
  // inserido após territories E financial_accounts (restaurados por
  // inserirEstado antes desta função — ordem adjudicada 7323345937 §6).
  fiscalTributos: FiscalTributoRow[];
  fiscalCobrancas: FiscalCobrancaRow[];
  fiscalOrcamentos: FiscalOrcamentoRow[];
  fiscalCompetencias: FiscalCompetenciaRow[];
  civilRecords: CivilRecordRow[];
  publicOrgans: PublicOrganRow[];
  orgMembers: OrgMemberRow[];
  orgAvaliacoes: OrgAvaliacaoRow[];
  civilEvents: CivilEventRow[];
  timeline: TimelineRow[];
  memorias: MemoriaRow[];
  characterIds: string[];
  membershipIds: string[];
}

function capturarDominioCivil(tx: Tx, campaignId: string): DominioCivilPreservado {
  return {
    territories: tx.select().from(territories).where(eq(territories.campaignId, campaignId)).all(),
    // NAV (#411): world_places após territories (territory_id FK);
    // travel_requests após world_places e antes de orgMembers
    // (adjudicação Dono — to/from_place_id FK física resolve aqui).
    worldPlaces: tx.select().from(worldPlaces).where(eq(worldPlaces.campaignId, campaignId)).all(),
    worldRoutes: tx.select().from(worldRoutes).where(eq(worldRoutes.campaignId, campaignId)).all(),
    travelRequests: tx.select().from(travelRequests).where(eq(travelRequests.campaignId, campaignId)).all(),
    properties: tx.select().from(properties).where(eq(properties.campaignId, campaignId)).all(),
    propertyRequests: tx.select().from(propertyRequests).where(eq(propertyRequests.campaignId, campaignId)).all(),
    institutions: tx.select().from(institutions).where(eq(institutions.campaignId, campaignId)).all(),
    institutionInstallations: tx.select().from(institutionInstallations)
      .where(eq(institutionInstallations.campaignId, campaignId)).all(),
    institutionRequests: tx.select().from(institutionRequests)
      .where(eq(institutionRequests.campaignId, campaignId)).all(),
    recipes: tx.select().from(recipes).where(eq(recipes.campaignId, campaignId)).all(),
    productionJobs: tx.select().from(productionJobs).where(eq(productionJobs.campaignId, campaignId)).all(),
    bookings: tx.select().from(bookings).where(eq(bookings.campaignId, campaignId)).all(),
    territoryUtilities: tx.select().from(territoryUtilities).where(eq(territoryUtilities.campaignId, campaignId)).all(),
    rideRequests: tx.select().from(rideRequests).where(eq(rideRequests.campaignId, campaignId)).all(),
    emergencyCalls: tx.select().from(emergencyCalls).where(eq(emergencyCalls.campaignId, campaignId)).all(),
    legalCases: tx.select().from(legalCases).where(eq(legalCases.campaignId, campaignId)).all(),
    laws: tx.select().from(laws).where(eq(laws.campaignId, campaignId)).all(),
    gazetteIssues: tx.select().from(gazetteIssues).where(eq(gazetteIssues.campaignId, campaignId)).all(),
    gazetteEntries: tx.select().from(gazetteEntries).where(eq(gazetteEntries.campaignId, campaignId)).all(),
    companyLicenses: tx.select().from(companyLicenses).where(eq(companyLicenses.campaignId, campaignId)).all(),
    bankLoans: tx.select().from(bankLoans).where(eq(bankLoans.campaignId, campaignId)).all(),
    elections: tx.select().from(elections).where(eq(elections.campaignId, campaignId)).all(),
    ballots: tx.select().from(ballots).where(eq(ballots.electionId, sql`(select id from elections where campaign_id = ${campaignId})`)).all(),
    courses: tx.select().from(courses).where(eq(courses.campaignId, campaignId)).all(),
    certificates: tx.select().from(certificates)
      .where(eq(certificates.courseId, sql`(select id from courses where campaign_id = ${campaignId})`)).all(),
    enrollments: tx.select().from(enrollments)
      .where(eq(enrollments.courseId, sql`(select id from courses where campaign_id = ${campaignId})`)).all(),
    incidents: tx.select().from(incidents).where(eq(incidents.campaignId, campaignId)).all(),
    disasters: tx.select().from(disasters).where(eq(disasters.campaignId, campaignId)).all(),
    transitRoutes: tx.select().from(transitRoutes).where(eq(transitRoutes.campaignId, campaignId)).all(),
    freightJobs: tx.select().from(freightJobs).where(eq(freightJobs.campaignId, campaignId)).all(),
    prisonRecords: tx.select().from(prisonRecords).where(eq(prisonRecords.campaignId, campaignId)).all(),
    companyIds: tx.select({ id: companies.id }).from(companies)
      .where(eq(companies.campaignId, campaignId)).all().map((r) => r.id),
    fiscalTributos: tx.select().from(fiscalTributos).where(eq(fiscalTributos.campaignId, campaignId)).all(),
    fiscalCobrancas: tx.select().from(fiscalCobrancas).where(eq(fiscalCobrancas.campaignId, campaignId)).all(),
    fiscalOrcamentos: tx.select().from(fiscalOrcamentos).where(eq(fiscalOrcamentos.campaignId, campaignId)).all(),
    fiscalCompetencias: tx.select().from(fiscalCompetencias).where(eq(fiscalCompetencias.campaignId, campaignId)).all(),
    civilRecords: tx.select().from(civilRecords).where(eq(civilRecords.campaignId, campaignId)).all(),
    publicOrgans: tx.select().from(publicOrgans).where(eq(publicOrgans.campaignId, campaignId)).all(),
    orgMembers: tx.select().from(orgMembers).where(eq(orgMembers.campaignId, campaignId)).all(),
    orgAvaliacoes: tx.select().from(orgMemberAvaliacoes).where(eq(orgMemberAvaliacoes.campaignId, campaignId)).all(),
    civilEvents: tx.select().from(civilRegistryEvents).where(eq(civilRegistryEvents.campaignId, campaignId)).all(),
    timeline: tx.select().from(campaignTimeline).where(eq(campaignTimeline.campaignId, campaignId)).all(),
    memorias: tx.select().from(npcMemoria).where(eq(npcMemoria.campaignId, campaignId)).all(),
    characterIds: tx.select({ id: characters.id }).from(characters)
      .where(eq(characters.campaignId, campaignId)).all().map((r) => r.id),
    membershipIds: tx.select({ id: memberships.id }).from(memberships)
      .where(eq(memberships.campaignId, campaignId)).all().map((r) => r.id),
  };
}

function validarIntegridadeDominioCivil(d: DominioCivilPreservado, campaignId: string) {
  function falha(aresta: string, id: string): never {
    console.error(`restore: aresta civil inconsistente — ${aresta} → ${id} fora do conjunto da campanha ${campaignId}`);
    throw new Error("restore: domínio civil inconsistente — restauração abortada");
  }
  const terrIds = new Set(d.territories.map((t) => t.id));
  const placeIds = new Set(d.worldPlaces?.map((p) => p.id) ?? []);
  const organIds = new Set(d.publicOrgans.map((o) => o.id));
  const charIds = new Set(d.characterIds);
  const memIds = new Set(d.membershipIds);
  const companyIds = new Set(d.companyIds);

  for (const t of d.territories) {
    if (t.campaignId !== campaignId) falha("territories.campaign_id", t.campaignId);
    // parentId pode apontar para território que não veio no pacote de
    // captura? Não — captura é por campaignId e parent é mesma campanha
    // por construção; divergência é corrupção → aborta.
    if (t.parentId && !terrIds.has(t.parentId)) falha("territories.parent_id", t.parentId);
  }
  for (const p of d.worldPlaces ?? []) {
    if (p.campaignId !== campaignId) falha("world_places.campaign_id", p.campaignId);
    if (p.territoryId && !terrIds.has(p.territoryId)) falha("world_places.territory_id", p.territoryId);
    // parent_id é ref fraca (ciclo na tx) — divergência de campanha é
    // corrupção; ponteiro para lugar do próprio conjunto ou externo
    // histórico é tolerado (restore preserva hierarquia).
    if (p.parentId) {
      const pai = d.worldPlaces.find((x) => x.id === p.parentId);
      if (pai && pai.campaignId !== campaignId) falha("world_places.parent_id", p.parentId);
    }
  }
  // As arestas também são refs fracas: ambas as pontas precisam pertencer
  // ao conjunto de lugares desta campanha antes de qualquer limpeza.
  for (const rota of d.worldRoutes ?? []) {
    if (rota.campaignId !== campaignId) falha("world_routes.campaign_id", rota.campaignId);
    if (!placeIds.has(rota.origemPlaceId)) falha("world_routes.origem_place_id", rota.origemPlaceId);
    if (!placeIds.has(rota.destinoPlaceId)) falha("world_routes.destino_place_id", rota.destinoPlaceId);
  }
  for (const tr of d.travelRequests) {
    if (tr.campaignId !== campaignId) falha("travel_requests.campaign_id", tr.campaignId);
    if (!charIds.has(tr.characterId)) falha("travel_requests.character_id", tr.characterId);
    if (!placeIds.has(tr.toPlaceId)) falha("travel_requests.to_place_id", tr.toPlaceId);
    if (tr.fromPlaceId && !placeIds.has(tr.fromPlaceId)) falha("travel_requests.from_place_id", tr.fromPlaceId);
  }
  // P2 0073: properties — titular XOR (CHECK também garante); FKs
  // reais character/company precisam estar no conjunto da campanha;
  // occupant é SET NULL na FK (ausente tolerado); territory/place são
  // refs fracas — ponteiro para fora do conjunto é tolerado (dado
  // histórico, app revalida na escrita).
  for (const p of d.properties) {
    if (p.campaignId !== campaignId) falha("properties.campaign_id", p.campaignId);
    const titulares = [p.characterId, p.companyId].filter((x) => x !== null).length;
    if (titulares !== 1) falha("properties.titular_unico", p.id);
    if (p.characterId && !charIds.has(p.characterId)) falha("properties.character_id", p.characterId);
    if (p.companyId && !companyIds.has(p.companyId)) falha("properties.company_id", p.companyId);
  }
  // property_requests: campaign_id deve bater; property_id é ref
  // FRACA — órfão (imóvel descartado) é tolerado com warn na inserção.
  for (const pr of d.propertyRequests) {
    if (pr.campaignId !== campaignId) falha("property_requests.campaign_id", pr.campaignId);
  }
  // COMUNIDADE-2: instituições — campaign_id e refs fracas precisam resolver
  // DENTRO do conjunto da campanha capturado; ponteiro para outra campanha =
  // corrupção (abort). Pontas da mesma campanha ausentes no pacote de destino
  // viram NULL na recriação (mesmo critério SET NULL das FKs opcionais).
  const institutionIds = new Set(d.institutions.map((i) => i.id));
  for (const i of d.institutions) {
    if (i.campaignId !== campaignId) falha("institutions.campaign_id", i.campaignId);
    if (i.territoryId && !terrIds.has(i.territoryId)) falha("institutions.territory_id", i.territoryId);
    if (i.worldPlaceId && !placeIds.has(i.worldPlaceId)) falha("institutions.world_place_id", i.worldPlaceId);
    if (i.mantenedoraCompanyId && !companyIds.has(i.mantenedoraCompanyId)) {
      falha("institutions.mantenedora_company_id", i.mantenedoraCompanyId);
    }
    if (i.mantenedoraOrganId && !organIds.has(i.mantenedoraOrganId)) {
      falha("institutions.mantenedora_organ_id", i.mantenedoraOrganId);
    }
    if (i.responsavelCharacterId && !charIds.has(i.responsavelCharacterId)) {
      falha("institutions.responsavel_character_id", i.responsavelCharacterId);
    }
    if (i.mantenedoraCompanyId && i.mantenedoraOrganId) {
      falha("institutions.mantenedora_xor", i.id);
    }
  }
  for (const inst of d.institutionInstallations) {
    if (inst.campaignId !== campaignId) {
      falha("institution_installations.campaign_id", inst.campaignId);
    }
    if (!institutionIds.has(inst.institutionId)) {
      falha("institution_installations.institution_id", inst.institutionId);
    }
    if (inst.worldPlaceId && !placeIds.has(inst.worldPlaceId)) {
      falha("institution_installations.world_place_id", inst.worldPlaceId);
    }
  }
  for (const rq of d.institutionRequests) {
    if (rq.campaignId !== campaignId) falha("institution_requests.campaign_id", rq.campaignId);
  }
  // B+C: recipes — campaign_id deve bater; empresa_id é FK real
  // (set null) → empresa fora do conjunto vira NULL na inserção.
  const recipeIds = new Set(d.recipes.map((r) => r.id));
  for (const r of d.recipes) {
    if (r.campaignId !== campaignId) falha("recipes.campaign_id", r.campaignId);
    if (r.empresaId && !companyIds.has(r.empresaId)) { /* vira NULL abaixo */ }
  }
  // production_jobs: recipe_id é FK real — job de receita ausente é
  // descartado com warn (não há como restaurar sem a receita).
  for (const j of d.productionJobs) {
    if (j.campaignId !== campaignId) falha("production_jobs.campaign_id", j.campaignId);
    if (!recipeIds.has(j.recipeId)) { /* descartado abaixo */ }
  }
  // F1: bookings — campaign_id deve bater; refs de conta/emprego são
  // FKs reais resolvidas na inserção (órfão → NULL, reserva preservada).
  for (const bk of d.bookings) {
    if (bk.campaignId !== campaignId) falha("bookings.campaign_id", bk.campaignId);
  }
  // F9g-1: ride_requests — só campaign_id é validável aqui; refs são
  // fracas resolvidas na inserção (órfãs → NULL-warn onde nullable).
  for (const rr of d.rideRequests) {
    if (rr.campaignId !== campaignId) falha("ride_requests.campaign_id", rr.campaignId);
  }
  // C-V2: emergency_calls — só campaign_id é validável; refs fracas.
  for (const ec of d.emergencyCalls) {
    if (ec.campaignId !== campaignId) falha("emergency_calls.campaign_id", ec.campaignId);
  }
  // C-J1: legal_cases — só campaign_id é validável; refs fracas.
  for (const lc of d.legalCases) {
    if (lc.campaignId !== campaignId) falha("legal_cases.campaign_id", lc.campaignId);
  }
  // C-L1+C-D1: laws/gazette_issues/gazette_entries — só campaign_id;
  // ref_id polimórfica é fraca por contrato.
  for (const lw of d.laws) {
    if (lw.campaignId !== campaignId) falha("laws.campaign_id", lw.campaignId);
  }
  for (const gi of d.gazetteIssues) {
    if (gi.campaignId !== campaignId) falha("gazette_issues.campaign_id", gi.campaignId);
  }
  for (const ge of d.gazetteEntries) {
    if (ge.campaignId !== campaignId) falha("gazette_entries.campaign_id", ge.campaignId);
  }
  // C-L2: company_licenses — só campaign_id; company_id FK real
  // validada na inserção (órfã descarta com warn).
  for (const cl of d.companyLicenses) {
    if (cl.campaignId !== campaignId) falha("company_licenses.campaign_id", cl.campaignId);
  }
  // C-B1: bank_loans — só campaign_id; arestas FK reais validadas
  // na inserção (qualquer órfã descarta — empréstimo sem conta não
  // pode existir).
  for (const bl of d.bankLoans) {
    if (bl.campaignId !== campaignId) falha("bank_loans.campaign_id", bl.campaignId);
  }
  // C-E1: elections — territory_id FK real validada na inserção;
  // ballots não tem campaign_id (filha de election) — validação por
  // aresta na inserção.
  for (const el of d.elections) {
    if (el.campaignId !== campaignId) falha("elections.campaign_id", el.campaignId);
  }
  // C-ED1: courses/enrollments/certificates — certificates e
  // enrollments não têm campaign_id (filhas de course) — validadas
  // por pertinência na inserção.
  for (const cu of d.courses) {
    if (cu.campaignId !== campaignId) falha("courses.campaign_id", cu.campaignId);
  }
  for (const inc of d.incidents) {
    if (inc.campaignId !== campaignId) falha("incidents.campaign_id", inc.campaignId);
  }
  for (const ds of d.disasters) {
    if (ds.campaignId !== campaignId) falha("disasters.campaign_id", ds.campaignId);
  }
  for (const tr of d.transitRoutes) {
    if (tr.campaignId !== campaignId) falha("transit_routes.campaign_id", tr.campaignId);
  }
  for (const fj of d.freightJobs) {
    if (fj.campaignId !== campaignId) falha("freight_jobs.campaign_id", fj.campaignId);
  }
  for (const pr of d.prisonRecords) {
    if (pr.campaignId !== campaignId) falha("prison_records.campaign_id", pr.campaignId);
  }
  // I1: territory_id é FK real (cascade) — ausente = backup corrompido.
  // Gestor orgao/company são FKs reais: referência fora do conjunto
  // falha aqui (a linha não pode nascer órfã de gestor).
  for (const u of d.territoryUtilities) {
    if (u.campaignId !== campaignId) falha("territory_utilities.campaign_id", u.campaignId);
    if (!terrIds.has(u.territoryId)) falha("territory_utilities.territory_id", u.territoryId);
    const gestores = [u.orgaoId, u.companyId].filter((x) => x !== null).length;
    if (gestores > 1) falha("territory_utilities.gestor_xor", u.id);
    if (u.orgaoId && !organIds.has(u.orgaoId)) falha("territory_utilities.orgao_id", u.orgaoId);
    if (u.companyId && !companyIds.has(u.companyId)) falha("territory_utilities.company_id", u.companyId);
  }
  // F6 fiscal: integridade de arestas — territory_id deve existir no
  // conjunto; cobrança referencia tributo do próprio conjunto.
  const tributoIds = new Set(d.fiscalTributos.map((t) => t.id));
  for (const t of d.fiscalTributos) {
    if (t.campaignId !== campaignId) falha("fiscal_tributos.campaign_id", t.campaignId);
    if (!terrIds.has(t.territoryId)) falha("fiscal_tributos.territory_id", t.territoryId);
  }
  for (const c of d.fiscalCobrancas) {
    if (c.campaignId !== campaignId) falha("fiscal_cobrancas.campaign_id", c.campaignId);
    if (!terrIds.has(c.territoryId)) falha("fiscal_cobrancas.territory_id", c.territoryId);
    if (!tributoIds.has(c.tributoId)) falha("fiscal_cobrancas.tributo_id", c.tributoId);
  }
  for (const o of d.fiscalOrcamentos) {
    if (o.campaignId !== campaignId) falha("fiscal_orcamentos.campaign_id", o.campaignId);
    if (!terrIds.has(o.territoryId)) falha("fiscal_orcamentos.territory_id", o.territoryId);
  }
  for (const cp of d.fiscalCompetencias) {
    if (cp.campaignId !== campaignId) falha("fiscal_competencias.campaign_id", cp.campaignId);
    if (!terrIds.has(cp.territoryId)) falha("fiscal_competencias.territory_id", cp.territoryId);
  }
  for (const c of d.civilRecords) {
    if (c.campaignId !== campaignId) falha("civil_records.campaign_id", c.campaignId);
    if (!charIds.has(c.characterId)) falha("civil_records.character_id", c.characterId);
  }
  for (const o of d.publicOrgans) {
    if (o.campaignId !== campaignId) falha("public_organs.campaign_id", o.campaignId);
    if (o.territoryId && !terrIds.has(o.territoryId)) falha("public_organs.territory_id", o.territoryId);
  }
  for (const m of d.orgMembers) {
    if (m.campaignId !== campaignId) falha("org_members.campaign_id", m.campaignId);
    if (!organIds.has(m.organId)) falha("org_members.organ_id", m.organId);
    if (!charIds.has(m.characterId)) falha("org_members.character_id", m.characterId);
    if (m.membershipId && !memIds.has(m.membershipId)) falha("org_members.membership_id", m.membershipId);
  }
  const membroIds = new Set(d.orgMembers.map((m) => m.id));
  for (const a of d.orgAvaliacoes) {
    if (a.campaignId !== campaignId) falha("org_member_avaliacoes.campaign_id", a.campaignId);
    if (!organIds.has(a.organId)) falha("org_member_avaliacoes.organ_id", a.organId);
    if (!membroIds.has(a.memberId)) falha("org_member_avaliacoes.member_id", a.memberId);
  }
  for (const e of d.civilEvents) {
    if (e.campaignId !== campaignId) falha("civil_registry_events.campaign_id", e.campaignId);
    // FKs opcionais (organ/ator/personagem) não abortam: viram NULL na
    // recriação — a trilha de auditoria nunca é descartada.
    if (e.organId && !organIds.has(e.organId)) { /* vira NULL abaixo */ }
    if (e.characterId && !charIds.has(e.characterId)) { /* vira NULL abaixo */ }
  }
  for (const t of d.timeline) {
    if (t.campaignId !== campaignId) falha("campaign_timeline.campaign_id", t.campaignId);
  }
  for (const m of d.memorias) {
    if (m.campaignId !== campaignId) falha("npc_memoria.campaign_id", m.campaignId);
    if (!charIds.has(m.characterId)) falha("npc_memoria.character_id", m.characterId);
  }
}

// Valida a hierarquia depois de unir o pacote aos lugares preservados.
// A validação prévia do pacote, isoladamente, não vê os ancestrais locais.
function erroHierarquiaWorldPlacesUnida(rows: readonly WorldPlaceRow[]): string | null {
  const pais = new Map(rows.map((p) => [p.id, p.parentId]));
  for (const id of pais.keys()) {
    let pai = pais.get(id) ?? null;
    let profundidade = 0;
    const vistos = new Set([id]);
    while (pai && pais.has(pai)) {
      if (vistos.has(pai)) return "Restauração cartográfica contém ciclo na hierarquia de lugares";
      vistos.add(pai);
      if (++profundidade > 8) return "Restauração cartográfica excede a profundidade da hierarquia de lugares";
      pai = pais.get(pai) ?? null;
    }
  }
  return null;
}

// O estado existente preserva as arestas civis; o pacote só substitui
// os dados cartográficos dos lugares já existentes.
export function inserirLugares(tx: Tx, campaignId: string, pacote: readonly WorldPlaceRow[] = [],
  preservados: readonly WorldPlaceRow[] = [], territorioIds = new Set<string>(), orgaoIds = new Set<string>()) {
  const porId = new Map(preservados.map((p) => [p.id, p]));
  if (!pacote.length && !porId.size) return new Set<string>();
  const ids = new Set([...porId.keys(), ...pacote.map((p) => p.id)]);
  const idsArquivos = new Set(tx.select({ id: files.id }).from(files).where(eq(files.campaignId, campaignId)).all().map((f) => f.id));
  const idsLojas = new Set(tx.select({ id: shops.id }).from(shops).where(eq(shops.campaignId, campaignId)).all().map((l) => l.id));
  for (const p of pacote) {
    const atual = porId.get(p.id);
    const mapaFileId = p.mapaFileId && idsArquivos.has(p.mapaFileId) ? p.mapaFileId : null;
    porId.set(p.id, atual ? { ...atual, posX: p.posX, posY: p.posY, mapaFileId } : {
      ...p, campaignId, mapaFileId,
      parentId: p.parentId && ids.has(p.parentId) ? p.parentId : null,
      organId: p.organId && orgaoIds.has(p.organId) ? p.organId : null,
      shopId: p.shopId && idsLojas.has(p.shopId) ? p.shopId : null,
    });
  }
  // Campanhas novas não incluem territórios; no restauro, só usamos
  // territórios da campanha que já foram reinseridos.
  const lugaresFinais = [...porId.values()];
  const erroHierarquia = erroHierarquiaWorldPlacesUnida(lugaresFinais);
  if (erroHierarquia) throw new Error(erroHierarquia);

  const placeTypeIds = new Set(tx.select({ id: placeTypes.id }).from(placeTypes).all().map((r) => r.id));
  let placesTypeOrfaos = 0;
  inserir(tx, worldPlaces, lugaresFinais.map((p) => {
    const tipoOrfao = p.placeTypeId != null && !placeTypeIds.has(p.placeTypeId);
    if (tipoOrfao) placesTypeOrfaos++;
    return {
      ...p,
      territoryId: p.territoryId && territorioIds.has(p.territoryId) ? p.territoryId : null,
      placeTypeId: tipoOrfao ? null : p.placeTypeId,
    };
  }));
  if (placesTypeOrfaos) {
    console.warn(`restore: ${placesTypeOrfaos} lugar(es) com place_type_id órfão anulado (campanha ${campaignId})`);
  }
  return ids;
}

function restaurarDominioCivil(tx: Tx, campaignId: string, d: DominioCivilPreservado, pacotesLugares: EstadoCampanha["worldPlaces"], pacotesRotas: EstadoCampanha["worldRoutes"], pacotesProperties: EstadoCampanha["properties"]) {
  const propriedadesParaRestaurar = pacotesProperties ?? d.properties;
  const vazio = !pacotesLugares?.length && !pacotesRotas?.length && !d.territories.length && !d.worldPlaces?.length && !d.worldRoutes.length && !d.travelRequests.length &&
    !propriedadesParaRestaurar.length && !d.propertyRequests.length && !d.institutions.length && !d.institutionInstallations.length && !d.institutionRequests.length &&
    !d.recipes.length && !d.productionJobs.length && !d.bookings.length && !d.territoryUtilities.length &&
    !d.rideRequests.length && !d.emergencyCalls.length && !d.legalCases.length &&
    !d.laws.length && !d.gazetteIssues.length && !d.gazetteEntries.length &&
    !d.companyLicenses.length && !d.bankLoans.length &&
    !d.elections.length && !d.ballots.length &&
    !d.courses.length && !d.certificates.length && !d.enrollments.length &&
    !d.incidents.length && !d.disasters.length && !d.transitRoutes.length && !d.freightJobs.length &&
    !d.prisonRecords.length &&
    !d.fiscalTributos.length && !d.fiscalCobrancas.length && !d.fiscalOrcamentos.length &&
    !d.fiscalCompetencias.length &&
    !d.civilRecords.length && !d.publicOrgans.length &&
    !d.orgMembers.length && !d.orgAvaliacoes.length && !d.civilEvents.length && !d.timeline.length && !d.memorias.length;
  if (vazio) return;

  const charsPresentes = new Set(
    tx.select({ id: characters.id }).from(characters)
      .where(eq(characters.campaignId, campaignId)).all().map((r) => r.id),
  );
  const memsPresentes = new Set(
    tx.select({ id: memberships.id }).from(memberships)
      .where(eq(memberships.campaignId, campaignId)).all().map((r) => r.id),
  );

  // Territórios: inserção pais→filhos (parentId set-null FK exige o pai
  // já presente). Profundidade típica <5 — loop até estabilizar.
  const terrOk = new Map<string, TerritoryRow>();
  let pendentes = [...d.territories];
  while (pendentes.length) {
    const ainda: TerritoryRow[] = [];
    let progresso = false;
    for (const t of pendentes) {
      if (!t.parentId || terrOk.has(t.parentId)) {
        terrOk.set(t.id, t);
        inserir(tx, territories, [t]);
        progresso = true;
      } else ainda.push(t);
    }
    if (!progresso) {
      // ciclo ou pai fora do conjunto — parent vira NULL (FK set null)
      for (const t of ainda) {
        inserir(tx, territories, [{ ...t, parentId: null }]);
        terrOk.set(t.id, t);
      }
      break;
    }
    pendentes = ainda;
  }
  const terrIds = new Set(terrOk.keys());

  const placeIdsOk = inserirLugares(tx, campaignId, pacotesLugares, d.worldPlaces, terrIds,
    new Set(d.publicOrgans.map((o) => o.id)));

  // As rotas só são inseridas depois dos lugares e arquivos. Se o pacote
  // for antigo (worldRoutes ausente), preserva o grafo já existente; uma
  // coleção explícita vazia, por outro lado, substitui-o por vazio.
  const rotasParaRestaurar = pacotesRotas ?? d.worldRoutes;
  const lugaresNaTx = tx.select().from(worldPlaces).where(eq(worldPlaces.campaignId, campaignId)).all();
  const arquivosNaTx = tx.select().from(files).where(eq(files.campaignId, campaignId)).all();
  const idsArquivosNaTx = new Set(arquivosNaTx.map((arquivo) => arquivo.id));
  // Snapshot antigo não enumerava worldRoutes nem seus arquivos associados.
  // Se o arquivo de mapa não sobreviveu ao snapshot, preservamos a conectividade
  // histórica, mas removemos a geometria e tornamos a rota mestre-only.
  // Desanexar mapa sem restringir visibilidade ampliaria a leitura para todos
  // os jogadores (a ausência de mapa normalmente é pública). O Mestre poderá
  // reassociar um mapa e reabrir a visibilidade explicitamente.
  const rotasCompatibilidade = pacotesRotas === undefined
    ? rotasParaRestaurar.map((rota) => rota.mapaFileId && !idsArquivosNaTx.has(rota.mapaFileId)
      ? { ...rota, mapaFileId: null, geometria: [], visibilidade: "mestre" }
      : rota)
    : rotasParaRestaurar;
  inserirWorldRoutesPacote(tx, campaignId, rotasCompatibilidade, lugaresNaTx, arquivosNaTx);

  // P2 0073 (contrato 7333843506 §4/T7): properties após world_places —
  // characters/companies já inseridas por inserirEstado; occupant
  // ausente vira NULL (FK SET NULL); refs fracas territory/place
  // preservadas como capturadas (histórico — app revalida na escrita).
  const propsOk: PropertyRow[] = [];
  let propsDescartadas = 0;
  for (const p of propriedadesParaRestaurar) {
    const charsOk = !p.characterId || charsPresentes.has(p.characterId);
    const compsOk = !p.companyId ||
      tx.select({ id: companies.id }).from(companies)
        .where(and(eq(companies.id, p.companyId), eq(companies.campaignId, campaignId))).limit(1).get() !== undefined;
    // titular ausente no estado restaurado → imóvel órfão descartado
    // com warn (mesmo padrão civil_records/memorias).
    if ((p.characterId && !charsOk) || (p.companyId && !compsOk)) { propsDescartadas++; continue; }
    propsOk.push({
      ...p,
      occupantCharacterId: p.occupantCharacterId && charsPresentes.has(p.occupantCharacterId)
        ? p.occupantCharacterId : null,
    });
  }
  if (propsDescartadas) {
    console.warn(`restore: ${propsDescartadas} imóvel(is) descartados — titular ausente no estado restaurado (campanha ${campaignId})`);
  }
  if (pacotesProperties === undefined) inserir(tx, properties, propsOk);

  // property_requests após properties: property_id órfão (imóvel
  // descartado acima) é descartado com warn — ref fraca por contrato.
  const propIdsOk = new Set(propsOk.map((p) => p.id));
  const pedidosOk = d.propertyRequests.filter((pr) => propIdsOk.has(pr.propertyId));
  const pedidosOrfaos = d.propertyRequests.length - pedidosOk.length;
  if (pedidosOrfaos) {
    console.warn(`restore: ${pedidosOrfaos} pedido(s) de imóvel descartados — imóvel ausente no estado restaurado (campanha ${campaignId})`);
  }
  inserir(tx, propertyRequests, pedidosOk);

  // B+C (#286): recipes após companies (empresa_id FK set-null);
  // empresa fora do conjunto restaurado vira NULL (receita pública).
  const empIdsOk = new Set(
    tx.select({ id: companies.id }).from(companies)
      .where(eq(companies.campaignId, campaignId)).all().map((r) => r.id));
  const recipesOk = d.recipes.map((r) => ({
    ...r,
    empresaId: r.empresaId && empIdsOk.has(r.empresaId) ? r.empresaId : null,
  }));
  inserir(tx, recipes, recipesOk);
  const recipeIdsOk = new Set(recipesOk.map((r) => r.id));

  // production_jobs após recipes: job de receita ausente é descartado
  // com warn (FK real — sem receita não há como restaurar o job).
  // concluido_mundo_ms absoluto: relógio restaurado anterior apenas
  // atrasa a conclusão — sem efeito colateral (contrato §riscos).
  const jobsOk: ProductionJobRow[] = [];
  let jobsDescartados = 0;
  for (const j of d.productionJobs) {
    if (!recipeIdsOk.has(j.recipeId)) { jobsDescartados++; continue; }
    jobsOk.push(j);
  }
  if (jobsDescartados) {
    console.warn(`restore: ${jobsDescartados} job(s) de produção descartados — receita ausente no estado restaurado (campanha ${campaignId})`);
  }
  inserir(tx, productionJobs, jobsOk);

  // F1 (#286): bookings após properties — contas/empregos já restaurados
  // por inserirEstado; refs órfãs viram NULL (reserva histórica
  // preservada; recurso polimórfico é ref fraca por contrato).
  const contaIdsOk = new Set(
    tx.select({ id: financialAccounts.id }).from(financialAccounts)
      .where(eq(financialAccounts.campaignId, campaignId)).all().map((r) => r.id));
  const empregosIdsOk = new Set(
    tx.select({ id: employments.id }).from(employments)
      .where(eq(employments.campaignId, campaignId)).all().map((r) => r.id));
  const bookingsOk = d.bookings.map((bk) => ({
    ...bk,
    contaDestinoId: bk.contaDestinoId && contaIdsOk.has(bk.contaDestinoId) ? bk.contaDestinoId : null,
    contaPagadoraId: bk.contaPagadoraId && contaIdsOk.has(bk.contaPagadoraId) ? bk.contaPagadoraId : null,
    atendenteId: bk.atendenteId && empregosIdsOk.has(bk.atendenteId) ? bk.atendenteId : null,
  }));
  inserir(tx, bookings, bookingsOk);

  // F9g-1 (#411): ride_requests após bookings — places/characters/
  // companies já restaurados; refs fracas NOT NULL preservadas
  // (pendentes), motorista órfão vira NULL com warn.
  const charsOk = new Set(
    tx.select({ id: characters.id }).from(characters)
      .where(eq(characters.campaignId, campaignId)).all().map((r) => r.id));
  let motoristasNulos = 0;
  const ridesOk = d.rideRequests.map((rr) => {
    if (rr.motoristaCharacterId && !charsOk.has(rr.motoristaCharacterId)) {
      motoristasNulos++;
      return { ...rr, motoristaCharacterId: null };
    }
    return rr;
  });
  if (motoristasNulos) {
    console.warn(`restore: ${motoristasNulos} corrida(s) com motorista órfão — motorista_character_id anulado (campanha ${campaignId})`);
  }
  inserir(tx, rideRequests, ridesOk);

  // C-V2 (#411): emergency_calls após ride_requests — chamador e
  // despachado órfãos viram NULL com warn (mesmo critério do
  // motorista); place_id NOT NULL é ref fraca preservada.
  let chamadoresNulos = 0, despachosNulos = 0;
  const emergenciasOk = d.emergencyCalls.map((ec) => {
    let out = ec;
    if (ec.characterId && !charsOk.has(ec.characterId)) { chamadoresNulos++; out = { ...out, characterId: null }; }
    if (ec.despachadoParaId && !charsOk.has(ec.despachadoParaId)) { despachosNulos++; out = { ...out, despachadoParaId: null, despachadoParaTipo: null }; }
    return out;
  });
  if (chamadoresNulos || despachosNulos) {
    console.warn(`restore: ${chamadoresNulos} chamado(s) sem chamador e ${despachosNulos} sem despacho — refs anuladas (campanha ${campaignId})`);
  }
  inserir(tx, emergencyCalls, emergenciasOk);

  // C-J1 (#411): legal_cases após emergency_calls — refs NULL-able
  // (autor/reu-character/territory) órfãs viram NULL com warn;
  // reu_company/procedure são refs fracas preservadas (mesmo critério
  // resource_* de bookings); título/decisão nunca se apagam.
  let partesNulas = 0;
  const casosOk = d.legalCases.map((lc) => {
    const out = { ...lc };
    let tocou = false;
    if (out.autorCharacterId && !charsOk.has(out.autorCharacterId)) { out.autorCharacterId = null; tocou = true; }
    if (out.reuCharacterId && !charsOk.has(out.reuCharacterId)) { out.reuCharacterId = null; tocou = true; }
    if (out.territoryId && !terrIds.has(out.territoryId)) { out.territoryId = null; tocou = true; }
    if (tocou) partesNulas++;
    return out;
  });
  if (partesNulas) {
    console.warn(`restore: ${partesNulas} processo(s) com refs órfãs anuladas (campanha ${campaignId})`);
  }
  inserir(tx, legalCases, casosOk);

  // C-L1+C-D1 (#411): laws — refs fracas (territory/company/criada_por)
  // órfãs viram NULL com warn (lei preservada; escopo perdido é
  // degradável). gazette_entries exige issue_id (FK real) — entry
  // órfã é descartada com warn; depois issues, depois laws.
  const companyIdsOk = new Set(d.companyIds);
  let escoposNulos = 0;
  const leisOk = d.laws.map((lw) => {
    const out = { ...lw };
    let tocou = false;
    if (out.territoryId && !terrIds.has(out.territoryId)) { out.territoryId = null; tocou = true; }
    if (out.companyId && !companyIdsOk.has(out.companyId)) { out.companyId = null; tocou = true; }
    if (tocou) escoposNulos++;
    return out;
  });
  if (escoposNulos) {
    console.warn(`restore: ${escoposNulos} lei(s) com escopo órfão anulado (campanha ${campaignId})`);
  }
  inserir(tx, laws, leisOk);
  // gazette_issues antes de entries (FK issue_id).
  inserir(tx, gazetteIssues, d.gazetteIssues);
  const issuesOk = new Set(d.gazetteIssues.map((gi) => gi.id));
  const entriesOk = d.gazetteEntries.filter((ge) => issuesOk.has(ge.issueId));
  const entriesDescartadas = d.gazetteEntries.length - entriesOk.length;
  if (entriesDescartadas) {
    console.warn(`restore: ${entriesDescartadas} entrada(s) do diário com issue ausente — descartadas (campanha ${campaignId})`);
  }
  inserir(tx, gazetteEntries, entriesOk);

  // C-L2 (#411): company_licenses — company_id é FK real (companies
  // restauradas por inserirEstado); licença de empresa ausente é
  // descartada com warn (mesmo critério de properties). organ_id e
  // procedure_id são refs fracas preservadas (app revalida na escrita).
  const licencasOk = d.companyLicenses.filter((cl) => companyIdsOk.has(cl.companyId));
  const licencasDescartadas = d.companyLicenses.length - licencasOk.length;
  if (licencasDescartadas) {
    console.warn(`restore: ${licencasDescartadas} licença(s) de empresa ausente — descartadas (campanha ${campaignId})`);
  }
  inserir(tx, companyLicenses, licencasOk);

  // C-B1 (#411): bank_loans — conta/company/character/lender são
  // FKs reais já restauradas (financial_accounts por inserirEstado,
  // companies/characters idem); qualquer aresta órfã descarta o
  // empréstimo com warn (sem conta não há como amortizar).
  const contasIds = new Set(
    tx.select({ id: financialAccounts.id }).from(financialAccounts)
      .where(eq(financialAccounts.campaignId, campaignId)).all().map((r) => r.id));
  const emprestimosOk = d.bankLoans.filter((bl) =>
    contasIds.has(bl.contaId) &&
    (bl.companyId === null || companyIdsOk.has(bl.companyId)) &&
    (bl.characterId === null || charsPresentes.has(bl.characterId)) &&
    (bl.lenderCompanyId === null || companyIdsOk.has(bl.lenderCompanyId)));
  const emprestimosDescartados = d.bankLoans.length - emprestimosOk.length;
  if (emprestimosDescartados) {
    console.warn(`restore: ${emprestimosDescartados} empréstimo(s) com arestas órfãs — descartados (campanha ${campaignId})`);
  }
  inserir(tx, bankLoans, emprestimosOk);

  // C-E1 (#411): elections — territory_id FK real (territories já
  // restaurados); eleição de território ausente descarta com warn.
  // ballots depois (FK election + 2× character reais): voto órfão
  // de qualquer aresta descarta — sigilo preservado (nunca completa).
  const eleicoesOk = d.elections.filter((el) => terrIds.has(el.territoryId));
  const eleicoesDescartadas = d.elections.length - eleicoesOk.length;
  if (eleicoesDescartadas) {
    console.warn(`restore: ${eleicoesDescartadas} eleição(ões) de território ausente — descartadas (campanha ${campaignId})`);
  }
  inserir(tx, elections, eleicoesOk);
  const eleicoesIds = new Set(eleicoesOk.map((el) => el.id));
  const votosOk = d.ballots.filter((bl) =>
    eleicoesIds.has(bl.electionId) &&
    charsPresentes.has(bl.voterCharacterId) &&
    charsPresentes.has(bl.candidateCharacterId));
  const votosDescartados = d.ballots.length - votosOk.length;
  if (votosDescartados) {
    console.warn(`restore: ${votosDescartados} voto(s) com arestas órfãs — descartados (campanha ${campaignId})`);
  }
  inserir(tx, ballots, votosOk);

  // C-ED1 (#411): courses — world_place_id é FK real com SET NULL;
  // lugar ausente no estado restaurado vira NULL (curso segue
  // global) em vez de descartar. certificates/enrollments exigem
  // course+character reais — órfã descarta com warn.
  const cursosOk: CourseRow[] = d.courses.map((cu) =>
    cu.worldPlaceId && !placeIdsOk.has(cu.worldPlaceId) ? { ...cu, worldPlaceId: null } : cu);
  const cursosDescartados = d.courses.filter((cu) => cu.worldPlaceId && !placeIdsOk.has(cu.worldPlaceId)).length;
  if (cursosDescartados) {
    console.warn(`restore: ${cursosDescartados} curso(s) com world_place ausente — place_id anulado (campanha ${campaignId})`);
  }
  inserir(tx, courses, cursosOk);
  const cursoIds = new Set(cursosOk.map((cu) => cu.id));
  const certsOk = d.certificates.filter((ce) =>
    cursoIds.has(ce.courseId) && charsPresentes.has(ce.characterId));
  const certsDescartados = d.certificates.length - certsOk.length;
  if (certsDescartados) {
    console.warn(`restore: ${certsDescartados} certificado(s) com arestas órfãs — descartados (campanha ${campaignId})`);
  }
  inserir(tx, certificates, certsOk);
  const certIdsOk = new Set(certsOk.map((ce) => ce.id));
  const matsOk = d.enrollments.filter((en) =>
    cursoIds.has(en.courseId) && charsPresentes.has(en.characterId) &&
    (en.certificateId === null || certIdsOk.has(en.certificateId)));
  const matsDescartados = d.enrollments.length - matsOk.length;
  if (matsDescartados) {
    console.warn(`restore: ${matsDescartados} matrícula(s) com arestas órfãs — descartadas (campanha ${campaignId})`);
  }
  inserir(tx, enrollments, matsOk);

  // C-S1 (#411): incidents — place_id é NOT NULL com ref fraca:
  // place ausente no estado restaurado → incidente pendente não
  // restaurado (mesmo critério place_id de emergency_calls).
  // character_id/despachado/procedure NULL-able viram NULL com warn.
  const incsOk: IncidentRow[] = [];
  let incsDescartados = 0;
  for (const inc of d.incidents) {
    if (!placeIdsOk.has(inc.placeId)) { incsDescartados++; continue; }
    incsOk.push({
      ...inc,
      characterId: inc.characterId && !charsPresentes.has(inc.characterId) ? null : inc.characterId,
      despachadoParaId: inc.despachadoParaId && !charsPresentes.has(inc.despachadoParaId) ? null : inc.despachadoParaId,
    });
  }
  if (incsDescartados) {
    console.warn(`restore: ${incsDescartados} incidente(s) de segurança com place ausente — descartados (campanha ${campaignId})`);
  }
  inserir(tx, incidents, incsOk);

  // C-DC1 (#411): disasters — territory_id é FK real (territories já
  // restaurados); desastre de território ausente descarta com warn
  // (mesmo critério elections/incidents).
  const desastresOk = d.disasters.filter((ds) => terrIds.has(ds.territoryId));
  const desastresDescartados = d.disasters.length - desastresOk.length;
  if (desastresDescartados) {
    console.warn(`restore: ${desastresDescartados} desastre(s) de território ausente — descartados (campanha ${campaignId})`);
  }
  inserir(tx, disasters, desastresOk);

  // C-T2 (#411): transit_routes — origem/destino são refs FRACAS
  // NOT NULL preservadas (mesmo critério place_id de
  // emergency_calls: integridade é da rota NaTx, não do restore).
  inserir(tx, transitRoutes, d.transitRoutes);

  // freight_jobs — lugares NOT NULL fracos preservados; motorista/
  // contratante órfãos → NULL com warn; vehicle_id órfão → NULL.
  const vehIds = new Set(
    tx.select({ id: vehicles.id }).from(vehicles)
      .where(eq(vehicles.campaignId, campaignId)).all().map((r) => r.id));
  let motoristasNulosF = 0, contratantesNulos = 0, veiculosNulos = 0;
  const fretesOk = d.freightJobs.map((fj) => {
    let out = fj;
    if (fj.driverCharacterId && !charsOk.has(fj.driverCharacterId)) {
      motoristasNulosF++; out = { ...out, driverCharacterId: null };
    }
    if (fj.contratanteCharacterId && !charsOk.has(fj.contratanteCharacterId)) {
      contratantesNulos++; out = { ...out, contratanteCharacterId: null };
    }
    if (fj.vehicleId && !vehIds.has(fj.vehicleId)) {
      veiculosNulos++; out = { ...out, vehicleId: null };
    }
    return out;
  });
  if (motoristasNulosF || contratantesNulos || veiculosNulos) {
    console.warn(`restore: ${motoristasNulosF} frete(s) sem motorista, ${contratantesNulos} sem contratante e ${veiculosNulos} sem veículo — refs anuladas (campanha ${campaignId})`);
  }
  inserir(tx, freightJobs, fretesOk);

  // C-P1 (#411): prison_records — personagem ausente descarta com
  // warn (custódia sem detido é órfã); unidade/legal_case são refs
  // FRACAS preservadas (mesmo critério emergency_calls.place_id).
  const custociasOk = d.prisonRecords.filter((pr) => charsPresentes.has(pr.characterId));
  const custociasDescartadas = d.prisonRecords.length - custociasOk.length;
  if (custociasDescartadas) {
    console.warn(`restore: ${custociasDescartadas} custódia(s) sem personagem — descartadas (campanha ${campaignId})`);
  }
  inserir(tx, prisonRecords, custociasOk);

  // Órgãos: sede (territoryId) ausente vira NULL.
  const organsOk = d.publicOrgans.map((o) =>
    o.territoryId && !terrIds.has(o.territoryId) ? { ...o, territoryId: null } : o);
  inserir(tx, publicOrgans, organsOk);
  const organIds = new Set(organsOk.map((o) => o.id));

  // I1: territory_utilities após órgãos/territórios/empresas — gestor
  // XOR já validado na captura; territory órfão não chega aqui (falha).
  inserir(tx, territoryUtilities, d.territoryUtilities);

  // Civil: sem personagem restaurado o documento não existe — descarte
  // explícito com contagem (mesmo padrão perfis/patrocínios).
  const civisOk: CivilRecordRow[] = [];
  let civisDescartados = 0;
  for (const c of d.civilRecords) {
    if (!charsPresentes.has(c.characterId)) { civisDescartados++; continue; }
    civisOk.push(c);
  }
  if (civisDescartados) {
    console.warn(`restore: ${civisDescartados} registro(s) civil(is) descartados — personagem ausente no estado restaurado (campanha ${campaignId})`);
  }
  inserir(tx, civilRecords, civisOk);

  // Membros de órgão: exige órgão E personagem; membership ausente vira
  // NULL (semântica "NPC puro" — ocupante sem jogador).
  const membrosOk: OrgMemberRow[] = [];
  let membrosDescartados = 0;
  for (const m of d.orgMembers) {
    if (!organIds.has(m.organId) || !charsPresentes.has(m.characterId)) { membrosDescartados++; continue; }
    membrosOk.push(m.membershipId && !memsPresentes.has(m.membershipId) ? { ...m, membershipId: null } : m);
  }
  if (membrosDescartados) {
    console.warn(`restore: ${membrosDescartados} vínculo(s) de órgão descartados — órgão ou personagem ausente no estado restaurado (campanha ${campaignId})`);
  }
  inserir(tx, orgMembers, membrosOk);

  // COMUNIDADE-2: cadastro institucional preservado — recriado após
  // world_places/territories/companies/characters/public_organs já estarem
  // no lugar (inserirEstado + blocos acima). Refs fracas para pontas
  // ausentes no estado restaurado viram NULL com warn (mesmo critério
  // SET NULL das FKs opcionais), nunca descartam a instituição.
  const compsPresentes = new Set(
    tx.select({ id: companies.id }).from(companies)
      .where(eq(companies.campaignId, campaignId)).all().map((r) => r.id),
  );
  let refsInstituicaoAnuladas = 0;
  const instituicoesOk: InstitutionRow[] = d.institutions.map((i) => {
    const manterTerritorio = !!i.territoryId && terrIds.has(i.territoryId);
    const manterLugar = !!i.worldPlaceId && placeIdsOk.has(i.worldPlaceId);
    const manterEmpresa = !!i.mantenedoraCompanyId && compsPresentes.has(i.mantenedoraCompanyId);
    const manterOrgao = !!i.mantenedoraOrganId && organIds.has(i.mantenedoraOrganId);
    const manterResponsavel = !!i.responsavelCharacterId && charsPresentes.has(i.responsavelCharacterId);
    if ((i.territoryId && !manterTerritorio) || (i.worldPlaceId && !manterLugar)
      || (i.mantenedoraCompanyId && !manterEmpresa) || (i.mantenedoraOrganId && !manterOrgao)
      || (i.responsavelCharacterId && !manterResponsavel)) refsInstituicaoAnuladas++;
    return {
      ...i,
      territoryId: manterTerritorio ? i.territoryId : null,
      worldPlaceId: manterLugar ? i.worldPlaceId : null,
      mantenedoraCompanyId: manterEmpresa ? i.mantenedoraCompanyId : null,
      mantenedoraOrganId: manterOrgao ? i.mantenedoraOrganId : null,
      responsavelCharacterId: manterResponsavel ? i.responsavelCharacterId : null,
    };
  });
  if (refsInstituicaoAnuladas) {
    console.warn(`restore: ${refsInstituicaoAnuladas} referência(s) de instituição anulada(s) — ponta ausente no estado restaurado (campanha ${campaignId})`);
  }
  inserir(tx, institutions, instituicoesOk);
  const instituicoesIdsOk = new Set(instituicoesOk.map((i) => i.id));
  let refsInstalacaoAnuladas = 0;
  const instalacoesOk: InstitutionInstallationRow[] = [];
  for (const it of d.institutionInstallations) {
    if (!instituicoesIdsOk.has(it.institutionId)) continue;
    const manterLugar = !!it.worldPlaceId && placeIdsOk.has(it.worldPlaceId);
    if (it.worldPlaceId && !manterLugar) refsInstalacaoAnuladas++;
    instalacoesOk.push({ ...it, worldPlaceId: manterLugar ? it.worldPlaceId : null });
  }
  if (refsInstalacaoAnuladas) {
    console.warn(`restore: ${refsInstalacaoAnuladas} referência(s) de instalação anulada(s) — lugar ausente no estado restaurado (campanha ${campaignId})`);
  }
  inserir(tx, institutionInstallations, instalacoesOk);
  inserir(tx, institutionRequests, d.institutionRequests);

  // NAV: travel_requests após world_places e orgMembers (adjudicação:
  // FK física to/from_place_id resolve aqui; characterId já existe —
  // inserido por inserirEstado). vehicle_id/teste_conducao_id ausentes
  // no estado restaurado viram NULL (mesma semântica SET NULL da FK).
  const veicIds = new Set(
    tx.select({ id: vehicles.id }).from(vehicles).where(eq(vehicles.campaignId, campaignId)).all().map((r) => r.id));
  const testeIds = new Set(
    tx.select({ id: tests.id }).from(tests).where(eq(tests.campaignId, campaignId)).all().map((r) => r.id));
  const travelOk: TravelRequestRow[] = [];
  let travelDescartados = 0;
  for (const tr of d.travelRequests) {
    if (!charsPresentes.has(tr.characterId)) { travelDescartados++; continue; }
    travelOk.push({
      ...tr,
      vehicleId: tr.vehicleId && veicIds.has(tr.vehicleId) ? tr.vehicleId : null,
      testeConducaoId: tr.testeConducaoId && testeIds.has(tr.testeConducaoId) ? tr.testeConducaoId : null,
    });
  }
  if (travelDescartados) {
    console.warn(`restore: ${travelDescartados} pedido(s) de deslocamento descartados — personagem ausente no estado restaurado (campanha ${campaignId})`);
  }
  // Integridade current_place_id (adjudicação): ref fraca — órfão
  // aborta a restauração inteira (fail-closed, nunca reescreve dado).
  const orfaos = tx.select({ id: characters.id, currentPlaceId: characters.currentPlaceId })
    .from(characters).where(eq(characters.campaignId, campaignId)).all()
    .filter((c) => c.currentPlaceId && !placeIdsOk.has(c.currentPlaceId));
  if (orfaos.length) {
    console.error(`restore: characters.current_place_id órfão — ${orfaos.length} personagem(ns) apontam para world_places ausente (campanha ${campaignId})`);
    throw new Error("restore: current_place_id órfão — restauração abortada");
  }
  // #286: residence_property_id é ref fraca a properties — mesma
  // barreira fail-closed do current_place_id (nunca reescreve dado).
  // propIdsOk (linha ~974) já é o conjunto de imóveis efetivamente
  // restaurados (descartados por titular ausente ficam de fora).
  const orfaosMoradia = tx.select({ id: characters.id, residencePropertyId: characters.residencePropertyId })
    .from(characters).where(eq(characters.campaignId, campaignId)).all()
    .filter((c) => c.residencePropertyId && !propIdsOk.has(c.residencePropertyId));
  if (orfaosMoradia.length) {
    console.error(`restore: characters.residence_property_id órfão — ${orfaosMoradia.length} personagem(ns) apontam para properties ausente (campanha ${campaignId})`);
    throw new Error("restore: residence_property_id órfão — restauração abortada");
  }
  // Um restore pode remover/arquivar uma aresta que sustentava um pedido
  // ativo criado depois do snapshot. Não deixe o pedido pendente até falhar
  // na conclusão: interrompa-o nesta mesma transação e registre o motivo.
  const travelConciliados = travelOk.map((tr) => {
    if (!["pendente", "autorizado", "em_andamento"].includes(tr.status)) return tr;
    const dados = tr.data && typeof tr.data === "object" && !Array.isArray(tr.data)
      ? tr.data as Record<string, unknown> : {};
    const snapshot = dados.caminhoFisico;
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return tr;
    const identidade = snapshot as {
      visaoMestre?: unknown;
      solicitanteUserId?: unknown;
      solicitanteMembershipId?: unknown;
      placeIds?: unknown;
      routeIds?: unknown;
    };
    const visaoMestre = identidade.visaoMestre === true;
    const membershipIdsMapa = [
      identidade.solicitanteUserId,
      identidade.solicitanteMembershipId,
    ].filter((id): id is string => typeof id === "string");
    // A restauração deve aplicar exatamente a ACL do solicitante original.
    // Sem os dois IDs em viagem de jogador, falha fechado; não trate o mapa
    // selecionado como público só porque a revalidação ocorreu sem sessão.
    const identidadeValida = visaoMestre || membershipIdsMapa.length === 2;
    const caminhoValido = identidadeValida && !!tr.fromPlaceId && caminhoAprovadoValidoNaTx(
      tx, campaignId, tr.fromPlaceId, tr.toPlaceId,
      identidade, visaoMestre, membershipIdsMapa,
    );
    if (caminhoValido) return tr;
    const motivo = "Trajeto físico interrompido porque as conexões mudaram durante a restauração";
    registrarEventoCivil(tx, {
      campaignId, atorId: null, characterId: tr.characterId,
      acao: "deslocamento.interromper", entidade: "travel_request", entidadeId: tr.id,
      antes: { status: tr.status }, depois: { status: "interrompido", motivo },
    });
    return { ...tr, status: "interrompido", motivo, updatedAt: new Date() };
  });
  inserir(tx, travelRequests, travelConciliados);

  // F5b-A: avaliações depois dos membros (FK member_id), antes dos
  // eventos — organId/memberId já validados; usuário/personagem
  // avaliador ausente → NULL (mesma semântica dos eventos).
  inserir(tx, orgMemberAvaliacoes, d.orgAvaliacoes);

  // Eventos: trilha append-only — sempre preservada; pontas ausentes
  // viram NULL (ator pode ser usuário removido, órgão/personagem idem).
  inserir(tx, civilRegistryEvents, d.civilEvents.map((e) => ({
    ...e,
    organId: e.organId && !organIds.has(e.organId) ? null : e.organId,
    characterId: e.characterId && !charsPresentes.has(e.characterId) ? null : e.characterId,
  })));

  // Timeline/memória (1.1.3): projeções derivadas — preservadas;
  // personagemId órfão vira NULL (mesma semântica de SET NULL que a FK
  // aplicaria, mas a linha-mãe já foi limpa — Dono 7260067151 P2);
  // memória de personagem ausente é descartada com warn
  // (characterId é NOT NULL, não pode virar NULL como nos eventos).
  let orfaosTimeline = 0;
  const timelineOk = d.timeline.map((t) => {
    const manter = !t.personagemId || charsPresentes.has(t.personagemId);
    if (!manter) orfaosTimeline++;
    return { ...t, personagemId: manter ? t.personagemId : null };
  });
  if (orfaosTimeline) {
    console.warn(`restore: ${orfaosTimeline} linha(s) de campaign_timeline com personagem_id órfão → NULL (campanha ${campaignId})`);
  }
  inserir(tx, campaignTimeline, timelineOk);
  const memoriasOk = d.memorias.filter((m) => charsPresentes.has(m.characterId));
  const memoriasDescartadas = d.memorias.length - memoriasOk.length;
  if (memoriasDescartadas) {
    console.warn(`restore: ${memoriasDescartadas} memória(s) de NPC descartadas — personagem ausente no estado restaurado (campanha ${campaignId})`);
  }
  inserir(tx, npcMemoria, memoriasOk);

  // F6 fiscal 0071 (ordem adjudicada 7323345937 §6):
  // territories → financial_accounts → money_transactions → fiscal_*.
  // territories e contas já estão no lugar (inserirEstado + bloco
  // acima); erario/pagador_account_id ausentes no estado restaurado
  // viram NULL (FK NO ACTION exige ajuste — conta de erário é
  // recriada sob demanda; cobrança sem conta fixada fica inconsistente
  // para liquidação, então também é descartada com warn).
  const contaIds = new Set(
    tx.select({ id: financialAccounts.id }).from(financialAccounts)
      .where(eq(financialAccounts.campaignId, campaignId)).all().map((r) => r.id));
  const tributosOk: FiscalTributoRow[] = d.fiscalTributos.filter((t) => terrIds.has(t.territoryId));
  inserir(tx, fiscalTributos, tributosOk);
  const tributoIdsOk = new Set(tributosOk.map((t) => t.id));
  inserir(tx, fiscalOrcamentos, d.fiscalOrcamentos.filter((o) => terrIds.has(o.territoryId)));
  inserir(tx, fiscalCompetencias, d.fiscalCompetencias.filter((cp) => terrIds.has(cp.territoryId)));
  let cobrancasDescartadas = 0;
  const cobrancasOk: FiscalCobrancaRow[] = [];
  for (const c of d.fiscalCobrancas) {
    const contasOk = (!c.erarioAccountId || contaIds.has(c.erarioAccountId))
      && (!c.pagadorAccountId || contaIds.has(c.pagadorAccountId));
    if (!terrIds.has(c.territoryId) || !tributoIdsOk.has(c.tributoId) || !contasOk) {
      cobrancasDescartadas++;
      continue;
    }
    cobrancasOk.push(c);
  }
  if (cobrancasDescartadas) {
    console.warn(`restore: ${cobrancasDescartadas} cobrança(s) fiscal(is) descartadas — aresta ausente no estado restaurado (campanha ${campaignId})`);
  }
  inserir(tx, fiscalCobrancas, cobrancasOk);
}

/**
 * Insere todas as entidades do estado na ordem de dependência
 * (restauração e importação). `origem` é explícita e o padrão é
 * "externa": qualquer chamador novo é tratado como pacote não
 * confiável até provar o contrário. Snapshots criados pelo servidor
 * passam "interna" e preservam os metadados reservados integralmente.
 * Retorna o RelatorioSaneamento (vazio quando origem="interna").
 */
/** Último evento de HP negativo do histórico saneado — aproximação do
 *  evento letal para datar a epoch de morte importada (em/causa). */
function eventoLetalHp(d: Record<string, unknown>): { em: string; causa: string | null } | null {
  const hp = lerHp(d);
  if (!hp) return null;
  for (let i = hp.historico.length - 1; i >= 0; i--) {
    const e = hp.historico[i];
    if (typeof e.quantidade === "number" && e.quantidade < 0 && typeof e.em === "string") {
      return { em: e.em, causa: typeof e.motivo === "string" ? e.motivo : null };
    }
  }
  return null;
}

/**
 * Insere os lugares exportados ao criar uma campanha nova.
 * A restauração de uma campanha existente usa restaurarDominioCivil, que
 * também preserva territórios e os demais dados civis fora do pacote.
 */
/** Valida os lugares do pacote antes de qualquer efeito colateral da importação. */
export function validarWorldPlacesPacote(rows: unknown, campaignId: string): string | null {
  if (rows === undefined) return null; // compatibilidade com pacotes antigos
  if (!Array.isArray(rows)) return "Pacote cartográfico inválido: coleção de lugares malformada";
  const pais = new Map<string, string | null>();
  for (const item of rows) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return "Pacote cartográfico inválido: lugar malformado";
    }
    const p = item as Record<string, unknown>;
    if (typeof p.id !== "string" || !p.id.trim() || pais.has(p.id)) {
      return "Pacote cartográfico contém IDs de lugares duplicados ou vazios";
    }
    pais.set(p.id, typeof p.parentId === "string" ? p.parentId : null);
    if (p.campaignId !== campaignId) return "Pacote cartográfico contém lugar de outra campanha";
    if (typeof p.nome !== "string" || !p.nome.trim() || typeof p.tipo !== "string" || !p.tipo.trim()) {
      return "Pacote cartográfico contém lugar sem nome ou tipo";
    }
    const x = p.posX ?? null;
    const y = p.posY ?? null;
    if ((x === null) !== (y === null) ||
      (x !== null && (typeof x !== "number" || !Number.isFinite(x) || x < 0 || x > 1)) ||
      (y !== null && (typeof y !== "number" || !Number.isFinite(y) || y < 0 || y > 1))) {
      return "Pacote cartográfico contém coordenadas inválidas";
    }
    if (typeof p.acesso !== "string" || !["livre", "condicionado", "restrito"].includes(p.acesso)) {
      return "Pacote cartográfico contém regra de acesso inválida";
    }
    if (p.acesso === "condicionado" && !(typeof p.acessoRegra === "string" && p.acessoRegra.trim())) {
      return "Lugar com acesso condicionado precisa informar a regra de acesso";
    }
    if (p.acesso !== "condicionado" && typeof p.acessoRegra === "string" && p.acessoRegra.trim()) {
      return "Lugar tem regra incompatível com o tipo de acesso";
    }
  }
  // O limite de oito ancestrais é o mesmo da criação/edição de lugares.
  for (const id of pais.keys()) {
    let pai = pais.get(id);
    let profundidade = 0;
    const vistos = new Set([id]);
    while (pai && pais.has(pai)) {
      if (vistos.has(pai)) return "Pacote cartográfico contém ciclo na hierarquia de lugares";
      vistos.add(pai);
      if (++profundidade > 8) return "Pacote cartográfico excede a profundidade da hierarquia de lugares";
      pai = pais.get(pai);
    }
  }
  return null;
}

/**
 * Valida as arestas físicas de um pacote antes de qualquer efeito colateral.
 * `undefined` representa pacote antigo; `[]` representa coleção atual vazia.
 */
export function validarWorldRoutesPacote(
  rows: unknown,
  campaignId: string,
  lugaresRows: unknown,
  arquivosRows: unknown,
): string | null {
  if (rows === undefined) return null; // compatibilidade com pacotes antigos
  if (!Array.isArray(rows)) return "Pacote cartográfico inválido: coleção de caminhos malformada";

  const lugares = Array.isArray(lugaresRows) ? lugaresRows as Record<string, unknown>[] : [];
  const lugarIds = new Set(lugares
    .filter((p) => p.campaignId === campaignId && typeof p.id === "string")
    .map((p) => p.id as string));
  const arquivos = Array.isArray(arquivosRows) ? arquivosRows as Record<string, unknown>[] : [];
  const arquivosPorId = new Map(arquivos
    .filter((f) => f.campaignId === campaignId && typeof f.id === "string")
    .map((f) => [f.id as string, f]));

  const ids = new Set<string>();
  const requestIds = new Set<string>();
  const dataValida = (v: unknown) =>
    v instanceof Date ? Number.isFinite(v.getTime())
      : typeof v === "number" ? Number.isFinite(v)
      : typeof v === "string" && Number.isFinite(Date.parse(v));

  for (const item of rows) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return "Pacote cartográfico inválido: caminho malformado";
    }
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || !r.id.trim() || ids.has(r.id)) {
      return "Pacote cartográfico contém IDs de caminhos duplicados ou vazios";
    }
    ids.add(r.id);
    if (r.campaignId !== campaignId) return "Pacote cartográfico contém caminho de outra campanha";
    if (typeof r.origemPlaceId !== "string" || !lugarIds.has(r.origemPlaceId)
        || typeof r.destinoPlaceId !== "string" || !lugarIds.has(r.destinoPlaceId)
        || r.origemPlaceId === r.destinoPlaceId) {
      return "Pacote cartográfico contém caminho com endpoints inválidos";
    }
    if (typeof r.tipo !== "string" || !r.tipo.trim() || r.tipo.length > 40) {
      return "Pacote cartográfico contém tipo de caminho inválido";
    }
    if (!["bidirecional", "origem_para_destino", "destino_para_origem"].includes(String(r.sentido))) {
      return "Pacote cartográfico contém sentido de caminho inválido";
    }
    if (!["livre", "condicionado", "restrito"].includes(String(r.acesso))) {
      return "Pacote cartográfico contém acesso de caminho inválido";
    }
    if (r.acessoRegra != null && (typeof r.acessoRegra !== "string" || r.acessoRegra.trim().length > 500)) {
      return "Pacote cartográfico contém regra de acesso inválida";
    }
    const regra = typeof r.acessoRegra === "string" ? r.acessoRegra.trim() : "";
    if ((r.acesso === "condicionado" && !regra) || (r.acesso !== "condicionado" && regra)) {
      return "Pacote cartográfico contém regra de acesso incompatível";
    }
    if (!["publica", "mestre"].includes(String(r.visibilidade))) {
      return "Pacote cartográfico contém visibilidade de caminho inválida";
    }
    if (typeof r.arquivado !== "boolean") return "Pacote cartográfico contém estado de arquivamento inválido";
    if (!dataValida(r.createdAt) || !dataValida(r.updatedAt)) {
      return "Pacote cartográfico contém datas de caminho inválidas";
    }
    if (r.requestId != null) {
      if (typeof r.requestId !== "string" || !r.requestId || r.requestId.length > 120 || requestIds.has(r.requestId)) {
        return "Pacote cartográfico contém requestId inválido ou duplicado";
      }
      requestIds.add(r.requestId);
    }
    if (r.payloadHash != null && typeof r.payloadHash !== "string") {
      return "Pacote cartográfico contém hash de caminho inválido";
    }
    if (!Array.isArray(r.geometria) || r.geometria.length > 256 || r.geometria.length === 1) {
      return "Pacote cartográfico contém geometria inválida";
    }
    for (const ponto of r.geometria) {
      if (!ponto || typeof ponto !== "object" || Array.isArray(ponto)) {
        return "Pacote cartográfico contém ponto de geometria inválido";
      }
      const p = ponto as Record<string, unknown>;
      if (typeof p.x !== "number" || !Number.isFinite(p.x) || p.x < 0 || p.x > 1
          || typeof p.y !== "number" || !Number.isFinite(p.y) || p.y < 0 || p.y > 1) {
        return "Pacote cartográfico contém coordenadas de caminho inválidas";
      }
    }
    if (r.geometria.length > 0 && typeof r.mapaFileId !== "string") {
      return "Caminho com geometria precisa referenciar um mapa";
    }
    if (r.mapaFileId != null) {
      if (typeof r.mapaFileId !== "string" || !r.mapaFileId.trim()) {
        return "Pacote cartográfico contém mapa de caminho inválido";
      }
      const arquivo = arquivosPorId.get(r.mapaFileId);
      if (!arquivo) return "Pacote cartográfico referencia mapa ausente ou de outra campanha";
      // A visibilidade do arquivo pode ser revogada depois da criação da rota.
      // Isso não invalida a referência histórica nem pode tornar backups
      // irrestauráveis; o NAV continua aplicando o gate de leitura do mapa.
    }
  }
  return null;
}

export function inserirWorldRoutesPacote(
  tx: Tx,
  campaignId: string,
  rows: WorldRouteRow[] | undefined,
  lugaresRows: unknown,
  arquivosRows: unknown,
): void {
  if (rows === undefined || rows.length === 0) return;
  const erro = validarWorldRoutesPacote(rows, campaignId, lugaresRows, arquivosRows);
  if (erro) throw new Error(erro);
  const idsRotas = rows.map((r) => r.id);
  for (let inicio = 0; inicio < idsRotas.length; inicio += 900) {
    const lote = idsRotas.slice(inicio, inicio + 900);
    const existente = tx.select({ id: worldRoutes.id }).from(worldRoutes)
      .where(inArray(worldRoutes.id, lote)).limit(1).get();
    if (existente) throw new Error("Pacote cartográfico colide com IDs de caminhos já existentes");
  }
  inserir(tx, worldRoutes, rows);
}

export function inserirWorldPlacesPacote(tx: Tx, campaignId: string, rows: WorldPlaceRow[] | undefined): void {
  if (!rows?.length) return;
  const erro = validarWorldPlacesPacote(rows, campaignId);
  if (erro) throw new Error(erro);
  const idsLugares = rows.map((p) => p.id);
  for (let inicio = 0; inicio < idsLugares.length; inicio += 900) {
    const lote = idsLugares.slice(inicio, inicio + 900);
    const existente = tx.select({ id: worldPlaces.id }).from(worldPlaces)
      .where(inArray(worldPlaces.id, lote)).limit(1).get();
    if (existente) throw new Error("Pacote cartográfico colide com IDs de lugares já existentes");
  }
  inserirLugares(tx, campaignId, rows);
}

export function inserirEstado(tx: Tx, dados: EstadoCampanha, opts: { origem?: OrigemEstado; chaveAssinatura?: Buffer | null; campanhaIdOrigem?: string | null } = {}): RelatorioSaneamento {
  const substituirDominioMarcadores = dados.mapMarkers !== undefined;
  const origem: OrigemEstado = opts.origem ?? "externa";
  const rel = relatorioSaneamentoVazio(origem);
  const chars = (dados.characters ?? []) as Record<string, unknown>[];
  for (const r of chars) sanitizarArquivamento(r);
  if (origem === "interna") {
    // C3/§13: credenciais de transporte (`__sangue_sig` e `__xp.sig`)
    // nunca sobrevivem à persistência — snapshots internos não passam
    // por verificação, então resíduos são removidos defensivamente.
    for (const r of chars) removerCredenciaisTransporte(r);
  }

  // __morte é server-managed (Internet pública v2.6 + DP-8/9): pacote
  // externo não forja epochs — descartadas e re-derivadas do __hp
  // saneado. HP≤0 ⇒ epoch + notícia de sistema na mesma tx (apenas
  // primeira morte da ficha). Snapshots internos (origem='interna')
  // não passam por aqui — estado confiável preservado integralmente.
  if (origem === "externa" && chars.length) {
    // autoria: autorId precisa existir nesta instalação para manter o nome
    const autores = new Map<string, string | null>();
    for (const u of tx.select({ id: users.id, displayName: users.displayName, username: users.username }).from(users).all()) {
      autores.set(u.id, u.displayName ?? u.username ?? null);
    }
    const ctx = montarContextoSaneamento(dados, autores, {
      chaveAssinatura: opts.chaveAssinatura ?? null,
      // C3: envelope do pacote — contexto de proveniência da cadeia
      // (NÃO assinado); validado contra sheetTemplates.campaignId
      campanhaIdOrigem: opts.campanhaIdOrigem ?? null,
    });
    for (const row of chars) {
      const rep = repVazio();
      rep.personagemId = String(row.id ?? "");
      rep.nome = typeof row.name === "string" ? row.name : null;
      sanearPersonagemImportado(row, ctx, rep);
      const dadosRow = row.data;
      if (dadosRow && typeof dadosRow === "object" && !Array.isArray(dadosRow)) {
        const d = dadosRow as Record<string, unknown>;
        delete d[CHAVE_MORTE];
        // Pacotes externos não podem forjar linhagem, caixão ou destruição.
        // Snapshots internos preservam estes metadados server-managed.
        delete d[CHAVE_VAMPIRO];
        const hpAtual = lerHp(d)?.atual ?? null;
        if (hpAtual !== null && hpAtual <= 0) {
          const letal = eventoLetalHp(d);
          const r = avaliarMorteComRegraDoCaixaoNaTx(tx, {
            id: String(row.id ?? ""),
            campaignId: typeof row.campaignId === "string" ? row.campaignId : "",
            templateVersionId: typeof row.templateVersionId === "string" ? row.templateVersionId : null,
          }, d, {
            hpAtual,
            em: letal?.em ?? new Date().toISOString(),
            causa: letal?.causa ?? null,
          });
          // DP-8/9: a epoch é re-derivada para dedup futuro, mas a
          // importação NÃO gera notícia retroativa — mortes do
          // histórico já foram (ou não foram) notícia na origem.
          if (r.morteNova) row.data = r.dados;
        }
      }
      if (!acumulou(rep)) continue;
      rel.personagens.push(rep);
      const t = rel.totais as TotaisSaneamento;
      t.personagensAfetados++;
      t.eventosXpDescartados += rep.eventosXpDescartados;
      if (rep.ledgerXpInvalidado) t.ledgersXpInvalidos++;
      t.financiadoRejeitados += rep.financiadoRejeitados;
      if (rep.seloRemovido) t.selosRemovidos++;
      if (rep.bonusAjustado) t.bonusAjustados++;
      t.pontosHistoricoDescartados += rep.pontosHistoricoDescartados;
      t.hpHistoricoDescartados += rep.hpHistoricoDescartados;
      if (rep.hpCorrigido) t.hpCorrigidos++;
      if (rep.hpRemovido) t.hpRemovidos++;
      t.vitalidadeHistoricoDescartados += rep.vitalidadeHistoricoDescartados;
      if (rep.vitalidadeCorrigida) t.vitalidadeCorrigidas++;
      if (rep.vitalidadeRemovida) t.vitalidadeRemovidas++;
      if (rep.retratoRemovido) t.retratosRemovidos++;
      if (rep.npcVisivelRemovido) t.npcVisivelRemovidos++;
      if (rep.sangueRemovido) t.sanguesRemovidos++;
      if (rep.sangueAutenticado) t.sanguesAutenticados++;
      if (rep.sangueInvalido) t.sanguesInvalidos++;
    }
  }
  inserir(tx, memberships, dados.memberships);
  inserir(tx, invitations, dados.invitations);
  inserir(tx, sheetTemplates, dados.sheetTemplates);
  inserir(tx, sheetVersions, dados.sheetVersions);
  inserir(tx, characters, dados.characters);
  // v1.1.4 contadores de mortes: ocorrências viajam no pacote —
  // saneadas (estado/categoria válidos) e inseridas após characters
  // (refs de vítima/atribuídos são fracas — sem FK).
  const mortesOk = (substituirDominioMarcadores ? (dados.deathOccurrences ?? []) : []).map((o) => ({
    ...o,
    estado: o.estado === "anulada" ? "anulada" : "ativa",
    categoria: o.categoria === "H" || o.categoria === "MH" || o.categoria === "V" || o.categoria === "L" ? o.categoria : null,
    especieRotulo: typeof o.especieRotulo === "string" ? o.especieRotulo : null,
    causa: typeof o.causa === "string" ? o.causa : null,
    atribuidosJson: Array.isArray(o.atribuidosJson) ? o.atribuidosJson : [],
  }));
  // death_occurrences.id é PK global (não composta por campaign_id).
  // Pacote importado em outra campanha pode colidir com uma ocorrência externa;
  // remapeie somente IDs ocupados e preserve a referência nos map_markers.
  const idsOcorrenciasPacote = mortesOk.map((o) => o.id);
  const idsOcorrenciasOcupados = new Set<string>();
  for (let inicio = 0; inicio < idsOcorrenciasPacote.length; inicio += 900) {
    const lote = idsOcorrenciasPacote.slice(inicio, inicio + 900);
    const existentes = tx.select({ id: deathOccurrences.id }).from(deathOccurrences)
      .where(inArray(deathOccurrences.id, lote)).all();
    for (const existente of existentes) idsOcorrenciasOcupados.add(existente.id);
  }
  const ocorrenciasReconciliadas = reconciliarIdsOcorrenciasMorteEmConflito(
    mortesOk, idsOcorrenciasOcupados,
  );
  inserir(tx, deathOccurrences, ocorrenciasReconciliadas.rows);

  const personagensDoPacote = new Set(chars
    .map((row) => typeof row.id === "string" ? row.id : null)
    .filter((id): id is string => id !== null));
  const marcadoresComOcorrenciasRemapeadas = (substituirDominioMarcadores ? (dados.mapMarkers ?? []) : []).map((marcador) => {
    if (marcador.deathOccurrenceId === null) return marcador;
    const deathOccurrenceId = ocorrenciasReconciliadas.idPorOriginal.get(marcador.deathOccurrenceId);
    if (!deathOccurrenceId) {
      throw new Error(
        `Marcador ${marcador.id} referencia ocorrência de morte ausente no pacote: ${marcador.deathOccurrenceId}`,
      );
    }
    return { ...marcador, deathOccurrenceId };
  });
  const marcadoresSemDescobridoresOrfaos = reconciliarDescobridoresAusentes(
    marcadoresComOcorrenciasRemapeadas, personagensDoPacote,
  );
  // IDs são PK globais, embora os marcadores pertençam a campanhas isoladas.
  // Um snapshot antigo pode precisar restaurar um ID que outra campanha já
  // ocupou; remapeie somente os IDs em conflito dentro da mesma transação.
  const idsMarcadoresOcupados = new Set<string>();
  const idsMarcadoresPacote = marcadoresSemDescobridoresOrfaos.map((m) => m.id);
  for (let inicio = 0; inicio < idsMarcadoresPacote.length; inicio += 900) {
    const lote = idsMarcadoresPacote.slice(inicio, inicio + 900);
    const existentes = tx.select({ id: mapMarkers.id }).from(mapMarkers)
      .where(inArray(mapMarkers.id, lote)).all();
    for (const existente of existentes) idsMarcadoresOcupados.add(existente.id);
  }
  const marcadoresReconciliados = reconciliarIdsMarcadoresEmConflito(
    marcadoresSemDescobridoresOrfaos, idsMarcadoresOcupados,
  );
  inserir(tx, mapMarkers, marcadoresReconciliados);
  inserir(tx, characterFields, dados.characterFields);
  inserir(tx, ruleSets, dados.ruleSets);
  inserir(tx, ruleDefinitions, dados.ruleDefinitions);
  inserir(tx, itemTemplates, dados.itemTemplates);
  const inventarioImportado = [...(dados.inventoryEntries ?? [])];
  if (origem === "externa") {
    for (const item of inventarioImportado as Record<string, unknown>[]) {
      const itemData = item.data && typeof item.data === "object" && !Array.isArray(item.data)
        ? item.data as Record<string, unknown> : null;
      if (itemData) delete itemData[CHAVE_CAIXAO_VAMPIRICO];
    }
  }
  inserir(tx, inventoryEntries, inventarioImportado);
  inserir(tx, equipmentEntries, dados.equipmentEntries);
  inserir(tx, vehicles, dados.vehicles);
  // companies antes de shops/financialAccounts/moneyTransactions:
  // shops.companyId e os holders companyId são FK delas (F6a, #411).
  inserir(tx, companies, dados.companies);
  // EXP-1: propriedades e facções são pais das instalações e dos vínculos.
  if (dados.properties !== undefined) inserir(tx, properties, dados.properties);
  inserir(tx, factions, dados.factions);
  inserir(tx, factionMembers, dados.factionMembers);
  inserir(tx, factionKnowledge, dados.factionKnowledge);
  inserir(tx, factionDossiers, dados.factionDossiers ?? []);
  inserir(tx, factionAccessGrants, dados.factionAccessGrants);
  inserir(tx, factionEvidence, dados.factionEvidence);
  inserir(tx, factionDossierEvents, dados.factionDossierEvents ?? []);
  // F6b (#411): employments/company_managers referenciam companies +
  // characters/memberships — depois dos pais, antes das filhas de loja.
  inserir(tx, employments, dados.employments);
  // EXP-1: ordem pai→filhas; funcionários dependem de empregos e filiações.
  inserir(tx, experimentalInstallations, dados.experimentalInstallations);
  inserir(tx, experimentalInstallationStaff, dados.experimentalInstallationStaff);
  inserir(tx, experimentalInstallationAccess, dados.experimentalInstallationAccess);
  inserir(tx, experimentalInstallationTasks, dados.experimentalInstallationTasks);
  inserir(tx, experimentalInstallationAssets, dados.experimentalInstallationAssets);
  inserir(tx, experimentalInstallationSubjects, dados.experimentalInstallationSubjects);
  // F6d 0072 (#411): folha privada — settlements antes de obligations
  // (obrigations.settlement_id é referência lógica; ambas têm FK para
  // companies/employments/characters já inseridas acima).
  inserir(tx, payrollSettlements, dados.payrollSettlements);
  inserir(tx, payrollObligations, dados.payrollObligations);
  inserir(tx, companyManagers, dados.companyManagers);
  // D1 (#286): locações referenciam vehicles+companies+characters —
  // depois dos três pais.
  inserir(tx, vehicleRentals, dados.vehicleRentals ?? []);
  // F6c (#411): openings antes de applications (FK opening_id); ambas
  // depois de companies/characters/memberships.
  inserir(tx, jobOpenings, dados.jobOpenings);
  inserir(tx, jobApplications, dados.jobApplications);
  // lojas antes de financialAccounts/moneyTransactions: shop_id é FK delas.
  // A1 (#286): place_type_id órfão → NULL com warn (catálogo global).
  const placeTypeIdsGlobal = new Set(tx.select({ id: placeTypes.id }).from(placeTypes).all().map((r) => r.id));
  let shopsTypeOrfaos = 0;
  const shopsOk = (dados.shops ?? []).map((s) => {
    if (s.placeTypeId != null && !placeTypeIdsGlobal.has(s.placeTypeId)) {
      shopsTypeOrfaos++;
      return { ...s, placeTypeId: null };
    }
    return s;
  });
  if (shopsTypeOrfaos) {
    console.warn(`restore: ${shopsTypeOrfaos} loja(s) com place_type_id órfão anulado`);
  }
  inserir(tx, shops, shopsOk);
  inserir(tx, shopManagers, dados.shopManagers);
  inserir(tx, shopOffers, dados.shopOffers);
  inserir(tx, financialAccounts, dados.financialAccounts);
  inserir(tx, moneyTransactions, dados.moneyTransactions);
  inserir(tx, shopOrders, dados.shopOrders);
  inserir(tx, sessions, normalizarNumerosSessao(dados.sessions));
  inserir(tx, turns, dados.turns);
  inserir(tx, chatMessages, dados.chatMessages);
  inserir(tx, rolls, dados.rolls);
  inserir(tx, tests, dados.tests);
  inserir(tx, notes, dados.notes);
  inserir(tx, folders, dados.folders);
  inserir(tx, files, dados.files);
  inserir(tx, noteAttachments, dados.noteAttachments);
  // Combate C1 (#286): encontros — sem arestas físicas (participantes/
  // Pacote externo não prova a autoria dos eventos/hash de contribuição XP.
  // Preservamos o histórico para consulta, mas bloqueamos novas recompensas
  // automáticas a partir de evidência que o destino não consegue verificar.
  // Restauração interna permanece íntegra e não recebe o marcador.
  const encontrosImportados = marcarEncontrosImportadosSemEvidenciaXpVerificavel(
    dados.combatEncounters ?? [],
    origem,
  );
  inserir(tx, combatEncounters, encontrosImportados);
  // Resoluções normalizadas são restauradas depois dos encontros (FK pai);
  // pacotes antigos continuam válidos por meio do JSON legado.
  inserir(tx, combatEncounterResolutions, dados.combatEncounterResolutions);
  // Decisões D10 normalizadas seguem o encontro pai; pacotes antigos que não
  // declaram a tabela continuam válidos com os eventos legados em data.acoes.
  inserir(tx, combatEncounterActions, dados.combatEncounterActions);
  return rel;
}

/**
 * Restaura o estado de uma campanha a partir de um EstadoCampanha exportado.
 * Transacional no banco; arquivos físicos movidos para a lixeira e recuperados
 * em seguida (best-effort, nunca deixa registros apontando para caminho inválido).
 */
export async function restaurarEstado(campaignId: string, dados: EstadoCampanha, opts: { gravarArquivos?: Record<string, { conteudo: string }>; origem?: OrigemEstado; campanhaIdOrigem?: string | null } = {}): Promise<ResultadoRestauracao> {
  // ids necessários para deletes com FK indireta (calculados antes da transação)
  const charIds = (await db.select({ id: characters.id }).from(characters).where(eq(characters.campaignId, campaignId))).map((r) => r.id);
  const tplIds = (await db.select({ id: sheetTemplates.id }).from(sheetTemplates).where(eq(sheetTemplates.campaignId, campaignId))).map((r) => r.id);
  const sessIds = (await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.campaignId, campaignId))).map((r) => r.id);
  const ruleSetIds = (await db.select({ id: ruleSets.id }).from(ruleSets).where(eq(ruleSets.campaignId, campaignId))).map((r) => r.id);
  const noteIds = (await db.select({ id: notes.id }).from(notes).where(eq(notes.campaignId, campaignId))).map((r) => r.id);
  // arquivos físicos dos registros que serão substituídos vão para a lixeira (recuperáveis)
  const arquivosAtuais = await db.select({ storageName: files.storageName }).from(files).where(eq(files.campaignId, campaignId));
  const baseDir = resolve(CAMINHOS.arquivos, campaignId);
  const lixeira = resolve(baseDir, ".lixeira");
  const moverParaLixeira = (storageName: string | null) => {
    if (!storageName) return;
    const origem = resolve(baseDir, storageName);
    if (!origem.startsWith(baseDir + sep)) return;
    const destino = resolve(lixeira, storageName);
    if (existsSync(origem) && !existsSync(destino)) {
      mkdirSync(lixeira, { recursive: true });
      try { renameSync(origem, destino); } catch { /* best-effort */ }
    }
  };

  let saneamento = relatorioSaneamentoVazio(opts.origem ?? "externa");
  // B1: a verificação de proveniência do ledger exige a chave de
  // assinatura da instalação — buscada FORA da transação (get-or-create).
  const chaveAssinatura = (opts.origem ?? "externa") === "externa"
    ? await obterChaveAssinatura(db)
    : null;
  db.transaction((tx) => {
    const limpar = (tabela: Parameters<typeof tx.delete>[0], where: unknown) =>
      tx.delete(tabela).where(where as never).run();
    // Pacotes legados sem SOC-1/EXP-1 não podem apagar dados desses módulos.
    const temSoc1 = !!tx.select({ id: factions.id }).from(factions).where(eq(factions.campaignId, campaignId)).limit(1).get();
    const temExp1 = !!tx.select({ id: experimentalInstallations.id }).from(experimentalInstallations).where(eq(experimentalInstallations.campaignId, campaignId)).limit(1).get();
    if (temSoc1 && dados.factions === undefined) throw new Error("Pacote legado sem SOC-1: substituição abortada para preservar facções e ACL");
    if (temExp1 && dados.experimentalInstallations === undefined) throw new Error("Pacote legado sem EXP-1: substituição abortada para preservar instalações e ACL");
    const camposSoc1 = [dados.factions, dados.factionMembers, dados.factionKnowledge, dados.factionAccessGrants, dados.factionEvidence];
    if (camposSoc1.some((v) => v !== undefined) && camposSoc1.some((v) => v === undefined)) throw new Error("Pacote SOC-1 incompleto: restauração abortada");
    const camposExp1 = [dados.experimentalInstallations, dados.experimentalInstallationStaff, dados.experimentalInstallationAccess,
      dados.experimentalInstallationTasks, dados.experimentalInstallationAssets, dados.experimentalInstallationSubjects];
    if (camposExp1.some((v) => v !== undefined) &&
        (camposExp1.some((v) => v === undefined) || dados.properties === undefined || dados.factions === undefined)) {
      throw new Error("Pacote EXP-1 incompleto: restauração abortada");
    }
    // Domínio Internet ANTES de qualquer delete: o pacote não o carrega
    // (P9/D6) — captura integral para recriação preservada ao final.
    const dominioInternet = capturarDominioInternet(tx, campaignId);
    // Domínio civil/órgãos/território (1.1.3 fatia 1, #411): também
    // fora do pacote EstadoCampanha — captura + validação fail-closed
    // antes de qualquer delete.
    const dominioCivil = capturarDominioCivil(tx, campaignId);
    validarIntegridadeDominioCivil(dominioCivil, campaignId);
    // P1: arestas precisam resolver DENTRO da campanha — id global de
    // outra campanha não é prova de pertencimento. Inconsistência
    // lança erro → rollback integral, sem filtro/reparo silencioso.
    // organIds do domínio civil validam orgao_emissor_id das
    // publicações (#411 editorial).
    validarIntegridadeDominioInternet(
      dominioInternet, campaignId,
      new Set(dominioCivil.publicOrgans.map((o) => o.id)),
    );
    // filhos primeiro
    limpar(tests, eq(tests.campaignId, campaignId));
    limpar(rolls, eq(rolls.campaignId, campaignId));
    limpar(chatMessages, eq(chatMessages.campaignId, campaignId));
    if (sessIds.length) limpar(turns, inArray(turns.sessionId, sessIds));
    limpar(sessions, eq(sessions.campaignId, campaignId));
    limpar(moneyTransactions, eq(moneyTransactions.campaignId, campaignId));
    // F6 fiscal 0071: filhas→pais — cobranças (FK tributos+contas)
    // antes de tributos/orçamentos/competências e de territories/
    // financial_accounts (ambos apagados depois nesta tx).
    limpar(fiscalCobrancas, eq(fiscalCobrancas.campaignId, campaignId));
    limpar(fiscalTributos, eq(fiscalTributos.campaignId, campaignId));
    limpar(fiscalOrcamentos, eq(fiscalOrcamentos.campaignId, campaignId));
    limpar(fiscalCompetencias, eq(fiscalCompetencias.campaignId, campaignId));
    // patrocínios referenciam financial_accounts/characters com FK
    // NO ACTION — precisam sair antes das contas (e dos personagens).
    limpar(internetPatrocinios, eq(internetPatrocinios.campaignId, campaignId));
    limpar(financialAccounts, eq(financialAccounts.campaignId, campaignId));
    // lojas: filhas primeiro; shops só depois das contas/transações que a referenciam
    limpar(shopOrders, eq(shopOrders.campaignId, campaignId));
    limpar(shopOffers, eq(shopOffers.campaignId, campaignId));
    limpar(shopManagers, eq(shopManagers.campaignId, campaignId));
    limpar(shops, eq(shops.campaignId, campaignId));
    // EXP-1: filhos e instalações antes dos imóveis (property_id RESTRICT).
    if (dados.experimentalInstallations !== undefined) {
      limpar(experimentalInstallationTasks, eq(experimentalInstallationTasks.campaignId, campaignId));
      limpar(experimentalInstallationAccess, eq(experimentalInstallationAccess.campaignId, campaignId));
      limpar(experimentalInstallationAssets, eq(experimentalInstallationAssets.campaignId, campaignId));
      limpar(experimentalInstallationSubjects, eq(experimentalInstallationSubjects.campaignId, campaignId));
      limpar(experimentalInstallationStaff, eq(experimentalInstallationStaff.campaignId, campaignId));
      limpar(experimentalInstallations, eq(experimentalInstallations.campaignId, campaignId));
    }
    // P2 0073: properties + property_requests (idempotência por
    // operação) — domínio civil preservado, limpos antes dos pais.
    limpar(propertyRequests, eq(propertyRequests.campaignId, campaignId));
    limpar(properties, eq(properties.campaignId, campaignId));
    // COMUNIDADE-2: instalações (FK institution_id) antes de instituições;
    // requests sem FK real — capturados e recriados preservados.
    limpar(institutionRequests, eq(institutionRequests.campaignId, campaignId));
    limpar(institutionInstallations, eq(institutionInstallations.campaignId, campaignId));
    limpar(institutions, eq(institutions.campaignId, campaignId));
    // B+C: production_jobs (FK recipe) antes de recipes; recipes
    // referencia companies — sai antes delas também (companies é
    // limpa adiante nesta tx).
    limpar(productionJobs, eq(productionJobs.campaignId, campaignId));
    limpar(recipes, eq(recipes.campaignId, campaignId));
    // F1: reservas — filhas de financial_accounts/employments.
    limpar(bookings, eq(bookings.campaignId, campaignId));
    limpar(rideRequests, eq(rideRequests.campaignId, campaignId));
    limpar(emergencyCalls, eq(emergencyCalls.campaignId, campaignId));
    limpar(legalCases, eq(legalCases.campaignId, campaignId));
    // C-L1+C-D1: entries (filha de issues) antes de issues; laws
    // sem filhos civis — sai junto.
    limpar(gazetteEntries, eq(gazetteEntries.campaignId, campaignId));
    limpar(gazetteIssues, eq(gazetteIssues.campaignId, campaignId));
    limpar(laws, eq(laws.campaignId, campaignId));
    limpar(companyLicenses, eq(companyLicenses.campaignId, campaignId));
    limpar(bankLoans, eq(bankLoans.campaignId, campaignId));
    // C-E1: ballots (filha de elections, sem campaign_id) antes de elections.
    limpar(ballots, sql`${ballots.electionId} in (select id from elections where campaign_id = ${campaignId})`);
    limpar(elections, eq(elections.campaignId, campaignId));
    limpar(enrollments, sql`${enrollments.courseId} in (select id from courses where campaign_id = ${campaignId})`);
    limpar(certificates, sql`${certificates.courseId} in (select id from courses where campaign_id = ${campaignId})`);
    limpar(courses, eq(courses.campaignId, campaignId));
    limpar(incidents, eq(incidents.campaignId, campaignId));
    limpar(disasters, eq(disasters.campaignId, campaignId));
    limpar(transitRoutes, eq(transitRoutes.campaignId, campaignId));
    limpar(freightJobs, eq(freightJobs.campaignId, campaignId));
    // I1: filhas de territories/public_organs/companies — saem antes.
    limpar(territoryUtilities, eq(territoryUtilities.campaignId, campaignId));
    // F6c: applications (filha de openings/companies/characters) antes
    // dos pais; openings antes de companies.
    limpar(jobApplications, eq(jobApplications.campaignId, campaignId));
    limpar(jobOpenings, eq(jobOpenings.campaignId, campaignId));
    // F6d 0072: obrigações de folha (FK employments/companies/
    // characters) antes dos pais; settlements não referencia obrigações.
    limpar(payrollObligations, eq(payrollObligations.campaignId, campaignId));
    limpar(payrollSettlements, eq(payrollSettlements.campaignId, campaignId));
    // F6b: filhas de companies/memberships/characters antes dos pais.
    limpar(employments, eq(employments.campaignId, campaignId));
    limpar(companyManagers, eq(companyManagers.campaignId, campaignId));
    // D1: vehicle_rentals referencia vehicles+companies+characters —
    // filha antes dos três pais.
    limpar(vehicleRentals, eq(vehicleRentals.campaignId, campaignId));
    // companies depois das filhas que a referenciam (shops.companyId,
    // financial_accounts/money_transactions.companyId — F6a).
    limpar(companies, eq(companies.campaignId, campaignId));
    limpar(vehicles, eq(vehicles.campaignId, campaignId));
    if (charIds.length) {
      limpar(equipmentEntries, inArray(equipmentEntries.characterId, charIds));
      limpar(inventoryEntries, inArray(inventoryEntries.characterId, charIds));
      limpar(characterFields, inArray(characterFields.characterId, charIds));
    }
    if (noteIds.length) limpar(noteAttachments, inArray(noteAttachments.noteId, noteIds));
    limpar(notes, eq(notes.campaignId, campaignId));
    limpar(files, eq(files.campaignId, campaignId));
    limpar(folders, eq(folders.campaignId, campaignId));
    // Domínio Internet diegética/pública (1.1.1/1.1.2): o pacote de
    // exportação NÃO carrega estas tabelas (P9; export do domínio
    // público é decisão D6 pendente). As linhas foram capturadas no
    // início da tx e serão recriadas preservadas após inserirEstado —
    // a limpeza existe só para a reinserção com os mesmos IDs e para
    // o delete em cascata de characters não perder a ordem FK.
    // Ordem filhas→pais. #411 editorial: fontes e pautas referenciam
    // publicacoes — limpas antes dela (capturadas no início da tx).
    limpar(internetDenuncias, eq(internetDenuncias.campaignId, campaignId));
    limpar(internetPublicacaoFontes, eq(internetPublicacaoFontes.campaignId, campaignId));
    limpar(npcPautas, eq(npcPautas.campaignId, campaignId));
    limpar(internetPublicacoes, eq(internetPublicacoes.campaignId, campaignId));
    limpar(internetMessages, eq(internetMessages.campaignId, campaignId));
    // participantes não têm campaign_id — resolve via conversas da campanha
    const convIds = tx.select({ id: internetConversations.id }).from(internetConversations)
      .where(eq(internetConversations.campaignId, campaignId)).all().map((r) => r.id);
    if (convIds.length) limpar(internetParticipantes, inArray(internetParticipantes.conversaId, convIds));
    limpar(internetConversations, eq(internetConversations.campaignId, campaignId));
    limpar(internetContacts, eq(internetContacts.campaignId, campaignId));
    limpar(internetPages, eq(internetPages.campaignId, campaignId));
    limpar(internetSites, eq(internetSites.campaignId, campaignId));
    limpar(internetAccounts, eq(internetAccounts.campaignId, campaignId));
    limpar(internetPerfis, eq(internetPerfis.campaignId, campaignId));
    // Domínio civil/órgãos (1.1.3 fatia 1): filhas→pais antes de
    // characters/memberships — eventos e vínculos primeiro, órgãos,
    // registros civis e territórios por último (territories é raiz,
    // self-ref parent_id). Linhas já capturadas no início da tx.
    limpar(npcMemoria, eq(npcMemoria.campaignId, campaignId));
    limpar(campaignTimeline, eq(campaignTimeline.campaignId, campaignId));
    // mapMarkers e deathOccurrences formam um domínio referencial:
    // marcador de cadáver/evidência pode apontar para uma ocorrência.
    // Pacote legado sem mapMarkers preserva os marcadores existentes; precisa
    // preservar também as ocorrências, ou a restauração criaria links órfãos.
    // Quando o pacote declara mapMarkers (inclusive []), declara o domínio
    // completo e ambas as coleções são substituídas na mesma transação.
    const substituirDominioMarcadores = dados.mapMarkers !== undefined;
    if (substituirDominioMarcadores) {
      limpar(deathOccurrences, eq(deathOccurrences.campaignId, campaignId));
    }
    let versaoRestauro = Date.now();
    if (substituirDominioMarcadores) {
      const ultimaVersao = tx.select({ ms: sql<number>`coalesce(max(${mapMarkers.updatedAt}), 0)` })
        .from(mapMarkers).where(eq(mapMarkers.campaignId, campaignId)).get()!;
      versaoRestauro = Math.max(Date.now(), ultimaVersao.ms + 1);
      limpar(mapMarkers, eq(mapMarkers.campaignId, campaignId));
    }
    // P1-2 (#411): delete da trilha é o ÚNICO caminho autorizado de
    // remoção — bypass ligado só dentro desta tx (set→delete→reset→
    // commit); linhas capturadas no início da tx são recriadas ao final.
    comBypassTrilha(tx, () => {
      limpar(civilRegistryEvents, eq(civilRegistryEvents.campaignId, campaignId));
      // F5b-A: avaliações também são append-only (trigger 0068) — o
      // DELETE do wipe só é autorizado dentro do mesmo bypass.
      limpar(orgMemberAvaliacoes, eq(orgMemberAvaliacoes.campaignId, campaignId));
    });
    limpar(orgMembers, eq(orgMembers.campaignId, campaignId));
    limpar(publicOrgans, eq(publicOrgans.campaignId, campaignId));
    limpar(civilRecords, eq(civilRecords.campaignId, campaignId));
    // NAV: travel_requests antes de world_places (FK to_place RESTRICT)
    // e ambos antes de territories/characters (cascatas).
    limpar(travelRequests, eq(travelRequests.campaignId, campaignId));
    limpar(worldRoutes, eq(worldRoutes.campaignId, campaignId));
    limpar(worldPlaces, eq(worldPlaces.campaignId, campaignId));
    limpar(territories, eq(territories.campaignId, campaignId));
    // Combate C1 (#286): encontros viajam no pacote EstadoCampanha —
    // wipe aqui, reinserção por inserirEstado (sem arestas físicas).
    limpar(combatEncounters, eq(combatEncounters.campaignId, campaignId));
    // Facções SOC-1: wipe em ordem de FK antes de characters e memberships.
    if (dados.factions !== undefined) {
      // EXP-2: remover primeiro os eventos e evidências dependentes; depois
      // os dossiês; por fim a estrutura SOC-1 que serve de pai.
      limpar(factionDossierEvents, eq(factionDossierEvents.campaignId, campaignId));
      limpar(factionDossiers, eq(factionDossiers.campaignId, campaignId));
      limpar(factionAccessGrants, eq(factionAccessGrants.campaignId, campaignId));
      limpar(factionEvidence, eq(factionEvidence.campaignId, campaignId));
      limpar(factionKnowledge, eq(factionKnowledge.campaignId, campaignId));
      limpar(factionMembers, eq(factionMembers.campaignId, campaignId));
      limpar(factions, eq(factions.campaignId, campaignId));
    }
    limpar(characters, eq(characters.campaignId, campaignId));
    if (tplIds.length) limpar(sheetVersions, inArray(sheetVersions.templateId, tplIds));
    limpar(sheetTemplates, eq(sheetTemplates.campaignId, campaignId));
    if (ruleSetIds.length) limpar(ruleDefinitions, inArray(ruleDefinitions.ruleSetId, ruleSetIds));
    limpar(ruleSets, eq(ruleSets.campaignId, campaignId));
    limpar(itemTemplates, eq(itemTemplates.campaignId, campaignId));
    limpar(invitations, eq(invitations.campaignId, campaignId));
    limpar(memberships, eq(memberships.campaignId, campaignId));

    // campos mutáveis da campanha
    const c = dados.campanha ?? {};
    const upd: Record<string, unknown> = { updatedAt: new Date() };
    for (const k of CAMPOS_CAMPANHA) if (c[k] !== undefined) upd[k] = c[k];
    tx.update(campaigns).set(upd).where(eq(campaigns.id, campaignId)).run();

    // reinsere na ordem de dependência (datas voltam de ISO string para Date)
    saneamento = inserirEstado(tx, {
      ...dados,
      mapMarkers: dados.mapMarkers?.map((marcador) => ({
        ...marcador,
        updatedAt: new Date(Math.max(versaoRestauro, new Date(marcador.updatedAt).getTime() + 1)),
      })),
    }, {
      origem: opts.origem,
      chaveAssinatura,
      campanhaIdOrigem: opts.campanhaIdOrigem ?? null,
    });
    // Domínio Internet preservado: recriado por último, já com
    // memberships/characters do pacote no lugar — âncoras cobrem os
    // personagens ausentes e contas ancoradas ficam inativas.
    restaurarDominioInternet(tx, campaignId, dominioInternet);
    // Domínio civil/órgãos preservado: recriado após o Internet —
    // characters/memberships do pacote já estão no lugar para resolver
    // civil_records/org_members; FKs opcionais ausentes viram NULL.
    restaurarDominioCivil(tx, campaignId, dominioCivil, dados.worldPlaces, dados.worldRoutes, dados.properties);
    // Publicações Internet por último do domínio: órgãos emissores
    // (#411) já existem — FK orgao_emissor_id resolve de verdade.
    restaurarPublicacoesInternet(tx, campaignId, dominioInternet);
  });

  // ---- arquivos físicos: lixeira dos substituídos + gravação dos importados ----
  for (const a of arquivosAtuais) moverParaLixeira(a.storageName);
  let arquivosRecuperados = 0;
  const arquivosAusentes: string[] = [];
  const binarios = opts.gravarArquivos ?? {};
  for (const f of dados.files ?? []) {
    if (!f.storageName) continue;
    const vivo = resolve(baseDir, f.storageName);
    const naLixeira = resolve(lixeira, f.storageName);
    if (vivo.startsWith(baseDir + sep) && existsSync(naLixeira) && !existsSync(vivo)) {
      mkdirSync(baseDir, { recursive: true });
      try { renameSync(naLixeira, vivo); } catch { /* segue */ }
    }
    // pacote de importação pode trazer o binário embutido
    const embutido = binarios[f.id];
    if (embutido && !existsSync(vivo)) {
      try {
        mkdirSync(baseDir, { recursive: true });
        writeFileSync(vivo, Buffer.from(embutido.conteudo, "base64"));
      } catch { /* segue */ }
    }
    if (existsSync(vivo)) arquivosRecuperados++;
    else arquivosAusentes.push(f.fileName ?? f.id);
  }

  return { arquivosRecuperados, arquivosAusentes, saneamento };
}
