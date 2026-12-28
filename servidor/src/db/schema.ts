import { sqliteTable, text, integer, real, index, uniqueIndex, primaryKey, check } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

/**
 * Schema do Mestre RPG — fundação (Etapa 1).
 *
 * Princípio: tabelas estruturais têm colunas; o CONTEÚDO de regras e fichas
 * fica em colunas JSON validadas por Zod no servidor. Isso permite que o mestre
 * crie atributos, habilidades, poderes, vantagens, campos de ficha etc. sem
 * nenhuma alteração de banco — a plataforma fornece as ferramentas, o mestre
 * define o RPG (spec §6, §7, §34).
 */

const id = () => text("id").primaryKey();
const createdAt = () => integer("created_at", { mode: "timestamp_ms" }).notNull();
const updatedAt = () => integer("updated_at", { mode: "timestamp_ms" }).notNull();

// Papéis globais de conta (spec §3): admin do servidor; mestre/jogador/espectador
// são papéis POR CAMPANHA em `memberships`.
export const users = sqliteTable("users", {
  id: id(),
  username: text("username").notNull(),
  email: text("email"),
  displayName: text("display_name"),
  passwordHash: text("password_hash").notNull(),
  isAdmin: integer("is_admin", { mode: "boolean" }).notNull().default(false),
  status: text("status").notNull().default("ativo"), // ativo|bloqueado
  // Preferências visuais do usuário (JSON): ex. { dados: { corExterna, corInterna } }
  preferences: text("preferences", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("users_username_idx").on(t.username)]);

// Identidade imutável do administrador principal (v1.0): uma única linha
// apontando para o usuário que nasceu como admin da instalação. Triggers em
// `users` e nesta tabela (migração 0013) impedem promoção, rebaixamento,
// exclusão e alteração do identificador protegido.
export const adminPrincipal = sqliteTable("admin_principal", {
  userId: text("user_id").primaryKey().references(() => users.id),
  createdAt: createdAt(),
});

// Sessões de autenticação persistentes (cookie httpOnly → token hash).
// Distinta de `sessions` (sessões de jogo da campanha, spec §20).
export const authSessions = sqliteTable("auth_sessions", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  userAgent: text("user_agent"),
  ip: text("ip"),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("auth_sessions_token_idx").on(t.tokenHash), index("auth_sessions_user_idx").on(t.userId)]);

/**
 * Vínculo voluntário entre duas contas para identidade anti-farm.
 * O código de convite nunca fica em claro; tokenHash é SHA-256.
 * userAId/userBId são sempre ordenados lexicograficamente. A relação é
 * uma aresta independente de campanha; grupos de identidade são derivados
 * pelo fecho transitivo das arestas ativas, nunca por nome/e-mail.
 */
export const accountIdentityLinks = sqliteTable("account_identity_links", {
  id: id(),
  userAId: text("user_a_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  userBId: text("user_b_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  invitedByUserId: text("invited_by_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  recipientUserId: text("recipient_user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull(),
  // pendente|ativo|revogado
  status: text("status").notNull().default("pendente"),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  acceptedAt: integer("accepted_at", { mode: "timestamp_ms" }),
  revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  check("account_identity_links_pair_check", sql`${t.userAId} < ${t.userBId}`),
  check("account_identity_links_participants_check", sql`(${t.invitedByUserId} = ${t.userAId} AND ${t.recipientUserId} = ${t.userBId}) OR (${t.invitedByUserId} = ${t.userBId} AND ${t.recipientUserId} = ${t.userAId})`),
  check("account_identity_links_status_check", sql`${t.status} IN ('pendente', 'ativo', 'revogado')`),
  uniqueIndex("account_identity_links_token_idx").on(t.tokenHash),
  uniqueIndex("account_identity_links_open_pair_idx").on(t.userAId, t.userBId).where(sql`status IN ('pendente', 'ativo')`),
  index("account_identity_links_user_a_idx").on(t.userAId, t.status),
  index("account_identity_links_user_b_idx").on(t.userBId, t.status),
]);

// ---------- Guildas e GUILD MASTER (Issue #65) ----------
// Escopo intermediário entre conta e campanha: o GM administra membros,
// convites internos e associação de campanhas DA(S) SUA(S) GUILDA(S).
// NÃO é papel de campanha nem privilégio global — os três escopos são
// independentes (ver docs/hierarquia-contas.md). Declarado antes de
// `campaigns` porque a tabela referencia guilds.id.
export const guilds = sqliteTable("guilds", {
  id: id(),
  name: text("name").notNull(),
  description: text("description"),
  status: text("status").notNull().default("ativa"), // ativa|arquivada
  createdBy: text("created_by").notNull().references(() => users.id),
  // Responsável administrativo atual — transferível via API; NUNCA é
  // confundido com created_by (autoria histórica imutável) nem com o
  // papel GM de guild_members (vários GMs podem coexistir).
  responsibleUserId: text("responsible_user_id").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("guilds_name_idx").on(t.name)]);

// Vínculo usuário↔guilda. role: gm|membro — uma guilda pode ter vários
// GMs ativos; a remoção do último GM ativo é bloqueada pela API até que
// outro membro seja promovido (proteção no serviço, não no schema).
export const guildMembers = sqliteTable("guild_members", {
  id: id(),
  guildId: text("guild_id").notNull().references(() => guilds.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull().default("membro"), // gm|membro
  status: text("status").notNull().default("ativo"), // ativo|removido
  joinedAt: integer("joined_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("guild_members_guild_user_idx").on(t.guildId, t.userId),
  index("guild_members_user_idx").on(t.userId),
]);

// Convites internos de guilda (Issue #65): código secreto nunca persistido
// em claro — apenas o hash SHA-256 (mesmo padrão de `invitations.code`).
// Concessão exclusiva do papel `membro`; nunca GM/ADMIN.
export const guildInvites = sqliteTable("guild_invites", {
  id: id(),
  guildId: text("guild_id").notNull().references(() => guilds.id, { onDelete: "cascade" }),
  code: text("code").notNull(), // SHA-256 hex do código apresentado
  createdBy: text("created_by").notNull().references(() => users.id),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  maxUses: integer("max_uses").notNull(),
  uses: integer("uses").notNull().default(0),
  revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("guild_invites_code_idx").on(t.code),
  index("guild_invites_guild_idx").on(t.guildId),
]);

export const campaigns = sqliteTable("campaigns", {
  id: id(),
  name: text("name").notNull(),
  description: text("description"),
  system: text("system"), // sistema de RPG em texto livre (ex.: "Caçadores & Caçados")
  coverImage: text("cover_image"), // caminho do arquivo de capa em arquivos/campanhas/
  summary: text("summary"), // resumo geral escrito pelo mestre (Etapa 8)
  // Mutações de status DEVEM passar por transicionarPredicadoNaTx
  // (lib/relogio-mundo.ts) — entrada do predicado mundo-vivo (§3 spec TG).
  status: text("status").notNull().default("preparacao"), // preparacao|andamento|pausada|concluida|arquivada (spec §19.5)
  ownerId: text("owner_id").notNull().references(() => users.id),
  // Guilda à qual a campanha está vinculada (Issue #65). null = campanha
  // pessoal/legada sem guilda — permanece válida e fora do escopo de GM.
  guildId: text("guild_id").references(() => guilds.id),
  // Regras/configurações da campanha em JSON (custos, limites, pontuação — spec §8)
  settings: text("settings", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("campaigns_owner_idx").on(t.ownerId)]);

// Participante de uma campanha com papel local (spec §3, §21)
export const memberships = sqliteTable("memberships", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").notNull(), // mestre|jogador|espectador
  // Permissões granulares do espectador/jogador em JSON (spec §21.2)
  permissions: text("permissions", { mode: "json" }).notNull().default({}),
  status: text("status").notNull().default("ativo"), // ativo|bloqueado|removido
  joinedAt: integer("joined_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("memberships_campaign_user_idx").on(t.campaignId, t.userId),
  index("memberships_user_idx").on(t.userId),
  index("memberships_campaign_status_joined_id_idx").on(t.campaignId, t.status, t.joinedAt, t.id),
]);

// Convites por link/código (spec §4)
export const invitations = sqliteTable("invitations", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  role: text("role").notNull().default("jogador"), // jogador|espectador
  createdBy: text("created_by").notNull().references(() => users.id),
  maxUses: integer("max_uses"),
  uses: integer("uses").notNull().default(0),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
  requiresApproval: integer("requires_approval", { mode: "boolean" }).notNull().default(false),
  revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("invitations_code_idx").on(t.code)]);

// Modelos de ficha reutilizáveis e versionados (spec §6.5)
// `structure` = JSON com seções, subseções e definições de campos (tipos da §6.2)
export const sheetTemplates = sqliteTable("sheet_templates", {
  id: id(),
  // null = modelo global da conta; preenchido = modelo da campanha (spec §3)
  campaignId: text("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  ownerId: text("owner_id").notNull().references(() => users.id),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false), // modelo para novos personagens
  currentVersionId: text("current_version_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("sheet_templates_campaign_idx").on(t.campaignId)]);

export const sheetVersions = sqliteTable("sheet_versions", {
  id: id(),
  templateId: text("template_id").notNull().references(() => sheetTemplates.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  structure: text("structure", { mode: "json" }).notNull(), // seções/campos/tipos/regras de exibição
  publishedAt: integer("published_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
});

// Personagens — `data` guarda os valores dos campos conforme o template (spec §6)
export const characters = sqliteTable("characters", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  membershipId: text("membership_id").notNull().references(() => memberships.id, { onDelete: "cascade" }),
  templateVersionId: text("template_version_id").references(() => sheetVersions.id),
  name: text("name").notNull(),
  // Valores dos campos em JSON; chaves = ids dos campos do template
  data: text("data", { mode: "json" }).notNull().default({}),
  // Ajustes por personagem definidos pelo mestre: visibilidade/edição por campo (spec §8)
  overrides: text("overrides", { mode: "json" }).notNull().default({}),
  status: text("status").notNull().default("rascunho"), // rascunho|aguardando_aprovacao|devolvida|reaberta|aprovada|bloqueada (spec §6.7)
  isNpc: integer("is_npc", { mode: "boolean" }).notNull().default(false), // personagem controlado pelo mestre (NPC/inimigo)
  // NAV (#411): lugar físico atual — referência FRACA a world_places.id
  // (adjudicação Dono: sem FK física; characters é inserido antes de
  // world_places no restore e validarIntegridade falha em órfão).
  currentPlaceId: text("current_place_id"),
  // Moradia (#286 regra Dono 7394306776): imóvel onde o personagem
  // reside — referência FRACA a properties.id, independente de
  // titularidade e de locação (occupant_character_id). Um personagem
  // tem no máximo UMA moradia; um imóvel pode ter N moradores.
  residencePropertyId: text("residence_property_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("characters_campaign_idx").on(t.campaignId)]);

// Campos calculados/valores avulsos de personagem (inventário, dinheiro etc. podem
// viver aqui ou nas tabelas dedicadas abaixo — o mestre decide via template)
export const characterFields = sqliteTable("character_fields", {
  id: id(),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  fieldKey: text("field_key").notNull(),
  value: text("value", { mode: "json" }),
  updatedBy: text("updated_by").references(() => users.id),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("character_fields_char_key_idx").on(t.characterId, t.fieldKey)]);

// Conjuntos de regras customizáveis por campanha (spec §7, §8)
// `definition` JSON: atributos, talentos, conhecimentos, profissões, poderes,
// vantagens, defeitos, tabelas de custo, pré-requisitos, exclusividades.
export const ruleSets = sqliteTable("rule_sets", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  version: integer("version").notNull().default(1),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(false),
  // Configuração do motor de regras: pontos, reservas, custos, auto-aprovação etc. (spec §5, §9)
  config: text("config", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const ruleDefinitions = sqliteTable("rule_definitions", {
  id: id(),
  ruleSetId: text("rule_set_id").notNull().references(() => ruleSets.id, { onDelete: "cascade" }),
  // tipo: atributo|conhecimento|habilidade|profissao|poder|vantagem|defeito|talento|moeda|item...
  kind: text("kind").notNull(),
  key: text("key").notNull(),
  name: text("name").notNull(),
  category: text("category"), // ex.: Ciências, Tecnologia, Mecânica (biblioteca §7.2)
  parentKey: text("parent_key"), // especialização → habilidade pai (§7.3)
  definition: text("definition", { mode: "json" }).notNull().default({}), // custos, bônus, pré-reqs, exclusividades
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("rule_definitions_set_kind_key_idx").on(t.ruleSetId, t.kind, t.key)]);

// ---------- Acervo global de livros de regras (independente de campanha) ----------
// Livros e suplementos agrupam elementos de regras (kind/key/definition
// flexíveis — estendem os tipos da biblioteca por campanha sem substituí-la).

export const ruleBooks = sqliteTable("rule_books", {
  id: id(),
  titulo: text("titulo").notNull(),
  descricao: text("descricao"),
  autor: text("autor"),
  sistema: text("sistema"),
  edicao: text("edicao"),
  tipo: text("tipo").notNull().default("livro"), // livro|suplemento
  versao: integer("versao").notNull().default(1), // revisão interna do conteúdo
  formatoVersao: integer("formato_versao").notNull().default(1), // versão do envelope de import/export
  origem: text("origem").notNull().default("manual"), // manual|importado
  // Soft delete: livro "excluído" sai das consultas mas mantém itens e
  // backups — exclusão definitiva só via DELETE ?definitivo=1.
  excluidoEm: integer("excluido_em", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("rule_books_titulo_idx").on(t.titulo)]);

export const ruleBookItems = sqliteTable("rule_book_items", {
  id: id(),
  bookId: text("book_id").notNull().references(() => ruleBooks.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(), // tipo extensível: atributo|habilidade|regra_combate|tabela|...
  key: text("key").notNull(),
  name: text("name").notNull(),
  category: text("category"),
  parentKey: text("parent_key"),
  definition: text("definition", { mode: "json" }).notNull().default({}),
  ordem: integer("ordem").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("rule_book_items_book_kind_key_idx").on(t.bookId, t.kind, t.key),
  index("rule_book_items_book_idx").on(t.bookId),
]);

// Snapshots completos do livro (metadados + itens) antes de atualizações
// em massa — base do mecanismo de reversão do acervo.
export const ruleBookBackups = sqliteTable("rule_book_backups", {
  id: id(),
  bookId: text("book_id").notNull().references(() => ruleBooks.id, { onDelete: "cascade" }),
  snapshot: text("snapshot", { mode: "json" }).notNull(),
  motivo: text("motivo").notNull(),
  createdAt: createdAt(),
}, (t) => [index("rule_book_backups_book_idx").on(t.bookId)]);

// Aplicação explícita de livros do Acervo em campanhas (snapshot, nunca vínculo vivo).
export const campaignRuleBooks = sqliteTable("campaign_rule_books", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  bookId: text("book_id").notNull().references(() => ruleBooks.id, { onDelete: "cascade" }),
  appliedVersion: integer("applied_version").notNull(),
  // Snapshot da origem no momento da aplicação; permite diff/sync futuro sem
  // confundir regras personalizadas da campanha com conteúdo do Acervo.
  snapshot: text("snapshot", { mode: "json" }).notNull().default([]),
  appliedAt: integer("applied_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("campaign_rule_books_campaign_book_idx").on(t.campaignId, t.bookId),
  index("campaign_rule_books_campaign_idx").on(t.campaignId),
]);

// Inventário dentro da ficha (spec §9.1)
export const inventoryEntries = sqliteTable("inventory_entries", {
  id: id(),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  quantity: real("quantity").notNull().default(1),
  description: text("description"),
  category: text("category"),
  location: text("location"), // onde está guardado
  condition: text("condition"), // estado de conservação
  weight: real("weight"),
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("inventory_entries_char_idx").on(t.characterId),
  index("inventory_entries_character_name_id_idx").on(t.characterId, t.name, t.id),
]);

// Equipamentos na ficha (spec §9.2)
export const equipmentEntries = sqliteTable("equipment_entries", {
  id: id(),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  kind: text("kind"), // arma|protecao|roupa|ferramenta|eletronico|especial...
  slot: text("slot"),
  equipped: integer("equipped", { mode: "boolean" }).notNull().default(false),
  description: text("description"),
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("equipment_entries_char_idx").on(t.characterId)]);

// Catálogo de itens gerenciado pelo mestre (Etapa 6, spec §3/§13)
export const itemTemplates = sqliteTable("item_templates", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  category: text("category"),
  description: text("description"),
  // dados padrão aplicados ao criar item do catálogo: peso, valor, etc.
  data: text("data", { mode: "json" }).notNull().default({}),
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("item_templates_camp_idx").on(t.campaignId),
  index("item_templates_campaign_active_name_id_idx").on(t.campaignId, t.isActive, t.name, t.id),
]);

// Contas financeiras fictícias do personagem (Etapa 6, spec §7):
// especie | banco | cartao_debito | cartao_credito | pre_pago | pix | outro
export const financialAccounts = sqliteTable("financial_accounts", {
  id: id(),
  // Titular da conta: exatamente um de characterId/shopId/companyId
  // (invariante de aplicação — o schema não usa CHECK). characterId
  // nullable desde 1.1.0 para contas de estabelecimento (Issue #286);
  // companyId desde F6a (1.1.3, GO Dono 7289393257).
  characterId: text("character_id").references(() => characters.id, { onDelete: "cascade" }),
  shopId: text("shop_id").references(() => shops.id),
  companyId: text("company_id").references(() => companies.id),
  // 4º titular (F6 fiscal 0071, GO Dono 7323345937): erário do
  // território. REFERENCES sem onDelete — apagar território com
  // conta falha fechado (nunca zera titular silenciosamente).
  territoryId: text("territory_id").references((): any => territories.id),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  name: text("name").notNull(),
  institution: text("institution"), // banco/emissor fictício
  agency: text("agency"),
  accountNumber: text("account_number"), // fictício — nunca dado real
  holder: text("holder"),
  currency: text("currency").notNull().default("BRL"),
  balanceCents: integer("balance_cents").notNull().default(0), // centavos — sem float
  creditLimitCents: integer("credit_limit_cents"), // cartões de crédito
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("fin_accounts_char_idx").on(t.characterId),
  index("fin_accounts_company_idx").on(t.companyId),
  index("fin_accounts_territory_idx").on(t.territoryId),
  // P3 INTER 7326480053: um erário (tesouraria territory-titular) por
  // território por campanha — UNIQUE parcial fecha duplicata silenciosa
  // de erarioNaTx sem bloquear contas territory genéricas (F25).
  uniqueIndex("fin_accounts_territory_unico").on(t.campaignId, t.territoryId)
    .where(sql`territory_id IS NOT NULL AND type = 'tesouraria'`),
  // C-DC1 (#411): um fundo de emergência por território por campanha
  // — mesmo padrão do erário (UNIQUE parcial fecha duplicata).
  uniqueIndex("fin_accounts_fundo_unico").on(t.campaignId, t.territoryId)
    .where(sql`territory_id IS NOT NULL AND type = 'fundo_emergencia'`),
  // F6 0071: exatamente um titular entre os 4 — CHECK DB-level
  // (adjudicação 7322603366: só em financial_accounts; pernas de
  // money_transactions podem ter character_id+shop_id históricos).
  check("fin_accounts_titular_unico", sql`(character_id IS NOT NULL)+(shop_id IS NOT NULL)+(company_id IS NOT NULL)+(territory_id IS NOT NULL) = 1`),
]);

// Veículos do personagem (Etapa 6, spec §6)
export const vehicles = sqliteTable("vehicles", {
  id: id(),
  // D1 (#286, contrato TG 07:14): dono polimórfico validado NaTx.
  // characterId permanece para compat — sempre = owner_id quando
  // owner_type='personagem'; NULL quando 'empresa'. Linhas legadas
  // (owner_type NULL) são tratadas como personagem via characterId.
  characterId: text("character_id").references(() => characters.id, { onDelete: "cascade" }),
  ownerType: text("owner_type"), // personagem|empresa (NULL = legado)
  ownerId: text("owner_id"), // characterId ou companyId conforme ownerType
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  kind: text("kind"), // carro|moto|caminhao|barco|heli|aviao|militar|futurista...
  brand: text("brand"),
  model: text("model"),
  year: integer("year"),
  color: text("color"),
  plate: text("plate"),
  serialNumber: text("serial_number"),
  condition: text("condition"),
  valueCents: integer("value_cents"),
  fuel: text("fuel"),
  capacity: text("capacity"),
  ownership: text("ownership").notNull().default("propriedade"), // propriedade|compartilhado
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("vehicles_char_idx").on(t.characterId),
  check("vehicles_owner_type", sql`owner_type IS NULL OR owner_type IN ('personagem','empresa')`),
]);

// Locação de veículo (D1-d, #286): contrato temporal análogo a
// imovel_aluguel — veículo de frota comercial (owner_type='empresa')
// cedido a personagem. data.locatario_atual no veículo marca o uso
// vigente; devolução compara estado/km e cobra avarias via ledger.
export const vehicleRentals = sqliteTable("vehicle_rentals", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  vehicleId: text("vehicle_id").notNull().references(() => vehicles.id, { onDelete: "cascade" }),
  locadoraCompanyId: text("locadora_company_id").notNull().references(() => companies.id),
  locatarioCharacterId: text("locatario_character_id").notNull().references(() => characters.id),
  inicioMundoMs: integer("inicio_mundo_ms").notNull(),
  fimMundoMs: integer("fim_mundo_ms").notNull(),
  diariaCents: integer("diaria_cents").notNull(),
  caucaoCents: integer("caucao_cents"),
  status: text("status").notNull().default("ativa"), // ativa|devolvida|cancelada
  kmRetirada: integer("km_retirada"),
  estadoRetirada: text("estado_retirada", { mode: "json" }),
  // P2-6 TG #477: avarias_pendentes_cents + metadados da devolução
  // quando a cobrança excede a caução e o locatário não tem conta.
  data: text("data", { mode: "json" }).notNull().default({}),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("vehicle_rental_req_idx").on(t.campaignId, t.requestId)
    .where(sql`request_id IS NOT NULL`),
  index("vehicle_rental_vehicle_idx").on(t.vehicleId, t.status),
  index("vehicle_rental_locatario_idx").on(t.locatarioCharacterId),
]);

// Dinheiro fictício e transações (inclui "PIX fictício" — spec §9.3)
export const moneyTransactions = sqliteTable("money_transactions", {
  id: id(),
  // Titular da movimentação: characterId (conta de personagem), shopId
  // (conta de estabelecimento) ou companyId (conta de empresa — F6a).
  // Cada perna de uma transferência registra o SEU titular; o mesmo
  // requestId base liga as duas pernas (sufixos :out/:in).
  characterId: text("character_id").references(() => characters.id, { onDelete: "cascade" }),
  shopId: text("shop_id").references(() => shops.id),
  companyId: text("company_id").references(() => companies.id),
  // F6 0071 (adjudicação 7322603366): contexto DERIVADO da conta
  // (account_id → financial_accounts.territory_id), NÃO 4º titular —
  // sem CHECK porque pernas históricas de comércio carregam
  // character_id+shop_id juntos. Invariante NaTx simétrico:
  // mt.territory_id == fa.territory_id, ambos NULL ou iguais.
  // Só rotas fiscais escrevem este campo.
  territoryId: text("territory_id").references((): any => territories.id),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  // tipo: saldo_inicial|entrada|saida|pix_ficticio|ajuste_mestre|transferencia
  // F6: + arrecadacao|despesa_publica|estorno_fiscal|folha (F6d 0072)
  kind: text("kind").notNull(),
  amount: real("amount").notNull(),
  currency: text("currency").notNull().default("BRL"),
  account: text("account"), // especie|banco|pix_ficticio|outro
  counterparty: text("counterparty"), // NPC, outro personagem, loja etc.
  counterpartyCharacterId: text("counterparty_character_id").references(() => characters.id),
  accountId: text("account_id").references(() => financialAccounts.id),
  description: text("description"),
  // Precisão monetária em centavos + saldos para auditoria (spec §8/§14)
  amountCents: integer("amount_cents"),
  balanceBeforeCents: integer("balance_before_cents"),
  balanceAfterCents: integer("balance_after_cents"),
  requestId: text("request_id"), // idempotência — impede duplicação
  // F6-T3 (contrato v2 7299915484): id da perna original estornada —
  // UNIQUE parcial garante no máximo 1 estorno por perna.
  estornoDe: text("estorno_de"),
  // Vínculo explícito com a operação de patrimônio que gerou a
  // movimentação (compra/venda/estorno): requestId da operação, id do
  // item de inventário afetado e metadados necessários ao estorno.
  inventoryItemId: text("inventory_item_id"),
  operacao: text("operacao", { mode: "json" }),
  createdBy: text("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  index("money_tx_char_idx").on(t.characterId),
  index("money_tx_company_idx").on(t.companyId),
  index("money_tx_territory_idx").on(t.territoryId),
  uniqueIndex("money_tx_request_idx").on(t.campaignId, t.requestId),
  uniqueIndex("money_tx_estorno_idx").on(t.campaignId, t.estornoDe)
    .where(sql`estorno_de IS NOT NULL`),
]);

// Registro persistente de estornos de operações de patrimônio que NÃO
// geram transação financeira (ex.: compra com pagar=false). Sem ele, a
// segunda tentativa de estorno não teria como distinguir "operação já
// estornada" de "operação inexistente" — o item já foi removido.
// O escopo de idempotência das operações sem pagamento é por
// PERSONAGEM (characterId + requestId), então a unicidade aqui também
// é por personagem: dois personagens podem usar o mesmo requestId e
// estornar independentemente. UNIQUE(campaign, character, operacao)
// torna o registro à prova de corrida.
export const operacaoEstornos = sqliteTable("operacao_estornos", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  operacaoId: text("operacao_id").notNull(), // requestId da operação estornada
  tipo: text("tipo").notNull(), // compra_sem_pagamento (futuros tipos aqui)
  createdBy: text("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("operacao_estorno_char_op_idx").on(t.campaignId, t.characterId, t.operacaoId),
]);

// Lotes de concessão de XP (Issue #185 item 3): registro idempotente por
// (campaignId, requestId). `itens` guarda o resultado por personagem
// (saldo resultante) para que um retry devolva exatamente o que foi
// gravado — sem duplicar saldo, histórico ou auditoria. `payloadHash`
// distingue retry idêntico (devolve resultado) de requestId reutilizado
// com payload divergente (409).
export const xpLotes = sqliteTable("xp_lotes", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  requestId: text("request_id").notNull(),
  payloadHash: text("payload_hash").notNull(),
  motivo: text("motivo").notNull(),
  itens: text("itens", { mode: "json" }).notNull(), // [{characterId, quantidade, saldoResultante}]
  totalPersonagens: integer("total_personagens").notNull(),
  totalXp: integer("total_xp").notNull(),
  createdBy: text("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("xp_lote_request_idx").on(t.campaignId, t.requestId),
]);

// Estornos auditados de XP (Issue #185 item 1): idempotência por
// (characterId, requestId) — mesmo padrão de xp_lotes, escopo
// personagem. `resultado` guarda o que foi efetivado (nível revertido,
// XP creditado, saldo) para retry idêntico devolver o gravado sem
// duplicar evento; `payloadHash` distingue retry de requestId
// reutilizado com payload divergente (409).
export const xpEstornos = sqliteTable("xp_estornos", {
  id: id(),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  requestId: text("request_id").notNull(),
  payloadHash: text("payload_hash").notNull(),
  resultado: text("resultado", { mode: "json" }).notNull(),
  createdBy: text("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("xp_estorno_request_idx").on(t.characterId, t.requestId),
]);

// Sessões de jogo (spec §20)
export const sessions = sqliteTable("sessions", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  number: integer("number").notNull(),
  name: text("name"),
  summary: text("summary"), // resumo escrito pelo mestre
  startedAt: integer("started_at", { mode: "timestamp_ms" }),
  endedAt: integer("ended_at", { mode: "timestamp_ms" }),
  // Mutações de status DEVEM passar por transicionarPredicadoNaTx
  // (lib/relogio-mundo.ts) — entrada do predicado mundo-vivo (§3 spec TG).
  status: text("status").notNull().default("ativa"), // ativa|pausada|encerrada
  timerState: text("timer_state", { mode: "json" }), // temporizador sincronizado pelo servidor (Etapa 7)
  // Mesa virtual (mapa + tokens) — JSON por sessão, mesmo padrão do timerState
  vttState: text("vtt_state", { mode: "json" }),
  createdBy: text("created_by").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("sessions_campaign_idx").on(t.campaignId),
  // Número da sessão é sequencial por campanha e exibido ao usuário —
  // criações simultâneas não podem gerar duplicatas.
  uniqueIndex("sessions_campaign_number_idx").on(t.campaignId, t.number),
]);

// Controle de turnos (spec §14) — estado atual da rodada em JSON
export const turns = sqliteTable("turns", {
  id: id(),
  sessionId: text("session_id").notNull().references(() => sessions.id, { onDelete: "cascade" }),
  state: text("state", { mode: "json" }).notNull().default({}), // ordem, atual, pausado etc.
  updatedBy: text("updated_by").references(() => users.id),
  updatedAt: updatedAt(),
});

// Chat da campanha (spec §11) — visibility garante sigilo no servidor (§11.3, §24)
// visibility: publica|privada|mestre|sistema; `recipients` em JSON para privadas
export const chatMessages = sqliteTable("chat_messages", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  sessionId: text("session_id").references(() => sessions.id, { onDelete: "set null" }),
  authorId: text("author_id").references(() => users.id), // null = mensagem do sistema
  kind: text("kind").notNull().default("texto"), // texto|teste|rolagem|evento|decisao
  content: text("content").notNull(),
  visibility: text("visibility").notNull().default("publica"),
  recipients: text("recipients", { mode: "json" }), // ids de usuários/memberships para privadas
  // Identidade vocal não substitui author_id, preservado para auditoria.
  // Sem FK intencional: o histórico sobrevive à remoção do personagem.
  speakerCharacterId: text("speaker_character_id"),
  speakerName: text("speaker_name"),
  speakerGender: text("speaker_gender"), // feminina|masculina|null
  createdAt: createdAt(),
}, (t) => [
  index("chat_campaign_idx").on(t.campaignId, t.createdAt),
  index("chat_messages_campaign_session_created_idx").on(t.campaignId, t.sessionId, t.createdAt, t.id),
]);

// Rolagens de dados (spec §12) — resultado gravado no servidor, imutável para o jogador
export const rolls = sqliteTable("rolls", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  sessionId: text("session_id").references(() => sessions.id, { onDelete: "set null" }),
  characterId: text("character_id").references(() => characters.id, { onDelete: "set null" }),
  userId: text("user_id").notNull().references(() => users.id),
  dice: text("dice", { mode: "json" }).notNull(), // [{sides:10,count:2}] — arquitetura permite novos dados (§12.1)
  results: text("results", { mode: "json" }).notNull(), // resultados individuais + totais
  reason: text("reason"), // motivo da rolagem
  visibility: text("visibility").notNull().default("publica"), // publica|privada|secreta (§12.4)
  requestId: text("request_id"), // idempotência do cliente
  createdAt: createdAt(),
}, (t) => [
  index("rolls_campaign_idx").on(t.campaignId, t.createdAt),
  index("rolls_campaign_session_created_idx").on(t.campaignId, t.sessionId, t.createdAt, t.id),
  uniqueIndex("rolls_request_idx").on(t.campaignId, t.requestId),
]);

// Testes de habilidades (spec §13) — o sistema organiza e calcula; o mestre decide
export const tests = sqliteTable("tests", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  sessionId: text("session_id").references(() => sessions.id, { onDelete: "set null" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  requestedBy: text("requested_by").notNull().references(() => users.id),
  // Habilidade/atributo usado, nível na ficha, bônus, penalidades, dados finais (§13.2, §13.5)
  skillRef: text("skill_ref", { mode: "json" }),
  modifiers: text("modifiers", { mode: "json" }).notNull().default({}),
  diceCount: integer("dice_count").notNull(),
  diceSides: integer("dice_sides").notNull().default(10),
  target: integer("target"), // mínimo de referência INTERNO — pode ficar oculto (§13.3)
  status: text("status").notNull().default("pendente"), // pendente|rolado|decidido|cancelado
  rollId: text("roll_id").references(() => rolls.id, { onDelete: "set null" }),
  outcome: text("outcome"), // TEST-1: erro_critico|erro|acerto|acerto_critico (legado: sucesso|parcial|falha|falha_critica|personalizado — só leitura)
  outcomeNote: text("outcome_note"), // explicação narrativa do mestre (obrigatória p/ override da sugestão)
  // TEST-1 (#411): contexto de ação declarada, vínculo de disputa e
  // faixa calculada pelo motor compartilhado (snapshot p/ auditoria).
  acao: text("acao"),
  acaoCategoria: text("acao_categoria"),
  oponenteRef: text("oponente_ref"),
  outcomeSugerido: text("outcome_sugerido"),
  visibility: text("visibility").notNull().default("publica"),
  requestId: text("request_id"), // idempotência do cliente
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("tests_campaign_idx").on(t.campaignId, t.createdAt),
  index("tests_campaign_session_created_idx").on(t.campaignId, t.sessionId, t.createdAt, t.id),
  uniqueIndex("tests_request_idx").on(t.campaignId, t.requestId),
]);

// Diário do jogador e anotações do mestre (spec §18) — visibilidade no servidor
export const notes = sqliteTable("notes", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  ownerId: text("owner_id").notNull().references(() => users.id), // dono da anotação
  characterId: text("character_id").references(() => characters.id, { onDelete: "set null" }),
  kind: text("kind").notNull().default("diario"), // diario|mestre (Etapa 8)
  category: text("category"),
  title: text("title").notNull(),
  content: text("content").notNull().default(""),
  important: integer("important").notNull().default(0), // marcado como importante
  // visibilidade: privada|mestre|publica|selecionada; recipients em JSON (§18.4)
  visibility: text("visibility").notNull().default("privada"),
  recipients: text("recipients", { mode: "json" }),
  status: text("status").notNull().default("pendente"), // pendente|concluida
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("notes_campaign_idx").on(t.campaignId)]);

// Pastas da biblioteca de arquivos (Etapa 9)
export const folders = sqliteTable("folders", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  parentId: text("parent_id"), // null = raiz; referência fraca a folders.id (mesma campanha)
  name: text("name").notNull(),
  allowPlayerUploads: integer("allow_player_uploads", { mode: "boolean" }).notNull().default(false),
  createdBy: text("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("folders_campaign_idx").on(t.campaignId)]);

// Arquivos da campanha (spec §22) — metadados; conteúdo em arquivos/campanhas/
export const files = sqliteTable("files", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  folderPath: text("folder_path").notNull().default("/"),
  folderId: text("folder_id"), // pasta lógica (Etapa 9); folderPath mantido por compatibilidade
  displayName: text("display_name"),
  description: text("description"),
  category: text("category"),
  status: text("status").notNull().default("aprovado"), // aprovado|pendente|rejeitado (uploads de jogadores)
  storageName: text("storage_name"), // nome físico seguro gerado no servidor
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type"),
  sizeBytes: integer("size_bytes"),
  uploadedBy: text("uploaded_by").notNull().references(() => users.id),
  visibility: text("visibility").notNull().default("mestre"), // mestre|publica|selecionada
  recipients: text("recipients", { mode: "json" }),
  createdAt: createdAt(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }),
}, (t) => [
  index("files_campaign_idx").on(t.campaignId),
  index("files_campaign_status_created_idx").on(t.campaignId, t.status, t.createdAt, t.id),
]);

// Anexos de anotações do diário/mestre (Etapa 11) — vínculo nota ↔ arquivo da biblioteca
export const noteAttachments = sqliteTable("note_attachments", {
  id: id(),
  noteId: text("note_id").notNull().references(() => notes.id, { onDelete: "cascade" }),
  fileId: text("file_id").notNull().references(() => files.id, { onDelete: "cascade" }),
  createdBy: text("created_by").references(() => users.id),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("note_att_unique_idx").on(t.noteId, t.fileId),
  index("note_att_note_idx").on(t.noteId),
]);

// Backups (spec §23)
export const backups = sqliteTable("backups", {
  id: id(),
  campaignId: text("campaign_id").references(() => campaigns.id, { onDelete: "cascade" }), // null = backup completo do servidor
  kind: text("kind").notNull().default("manual"), // automatico|manual|pre_restauracao
  filePath: text("file_path").notNull(),
  sizeBytes: integer("size_bytes"),
  note: text("note"),
  createdBy: text("created_by").references(() => users.id),
  createdAt: createdAt(),
});

// Pontos de recuperação da campanha (Etapa 8, spec §5)
export const snapshots = sqliteTable("snapshots", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  kind: text("kind").notNull().default("manual"), // manual|automatico|pre_restauracao
  description: text("description"),
  data: text("data", { mode: "json" }).notNull(), // estado completo da campanha em JSON
  createdBy: text("created_by").notNull().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index("snapshots_campaign_idx").on(t.campaignId, t.createdAt)]);

// Configurações globais do servidor (Etapa 10) — chave/valor JSON
export const serverSettings = sqliteTable("server_settings", {
  key: text("key").primaryKey(),
  value: text("value", { mode: "json" }),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }),
});

// Trilha de auditoria administrativa (spec §24)
export const auditLogs = sqliteTable("audit_logs", {
  id: id(),
  actorId: text("actor_id").references(() => users.id),
  campaignId: text("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  guildId: text("guild_id").references(() => guilds.id, { onDelete: "set null" }),
  action: text("action").notNull(),
  detail: text("detail", { mode: "json" }),
  createdAt: createdAt(),
}, (t) => [
  index("audit_campaign_idx").on(t.campaignId, t.createdAt),
  index("audit_logs_campaign_created_id_idx").on(t.campaignId, t.createdAt, t.id),
]);

// ---------- Central de Novidades (Issue #42) ----------
// Publicações do administrador para todos os usuários autenticados.
// estado: rascunho (invisível fora do admin) | publicada.
// categoria: novidade | melhoria | correcao.
export const novidades = sqliteTable("novidades", {
  id: id(),
  titulo: text("titulo").notNull(),
  resumo: text("resumo"),
  conteudo: text("conteudo").notNull().default(""),
  versao: text("versao"),
  categoria: text("categoria").notNull().default("novidade"), // novidade|melhoria|correcao
  estado: text("estado").notNull().default("rascunho"), // rascunho|publicada
  publicadoEm: integer("publicado_em", { mode: "timestamp_ms" }),
  autorId: text("autor_id").references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("novidades_estado_publicado_idx").on(t.estado, t.publicadoEm)]);

// Leitura individual por usuário — unique(novidade_id, user_id) impede
// duplicidade mesmo com marcações concorrentes (INSERT OR IGNORE).
export const novidadesLeituras = sqliteTable("novidade_leituras", {
  id: id(),
  novidadeId: text("novidade_id").notNull().references(() => novidades.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  lidaEm: integer("lida_em", { mode: "timestamp_ms" }).notNull(),
}, (t) => [
  uniqueIndex("novidade_leitura_unica_idx").on(t.novidadeId, t.userId),
  index("novidade_leitura_user_idx").on(t.userId),
]);

// ---------- Comércio — lojas na Internet (Issue #286, release 1.1.0) ----------
// Estabelecimento comercial diegético. O caixa da loja vive em
// financial_accounts/money_transactions com shop_id (titular =
// estabelecimento, nunca personagem/NPC nem carteira do gestor).

export const shops = sqliteTable("shops", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  category: text("category"), // ex.: mercadoria, servicos, classificados
  location: text("location"), // descrição livre do estabelecimento
  description: text("description"),
  isOpen: integer("is_open", { mode: "boolean" }).notNull().default(true),
  // A1 (#286): tipo canônico do catálogo place_types; category texto
  // permanece intocado (zero migração legada — decisão TG).
  placeTypeId: integer("place_type_id").references(() => placeTypes.id, { onDelete: "set null" }),
  // Propriedade (F6a): NULL = loja independente; set = empresa dona (1:N).
  companyId: text("company_id").references(() => companies.id, { onDelete: "set null" }),
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("shops_campaign_idx").on(t.campaignId),
  index("shops_company_idx").on(t.companyId),
]);

// Empresa do setor privado (1.1.3 F6a, #411 — GO Dono 7289393257):
// organização diegética EMPREGADORA, distinta de shop (ponto de venda)
// e de public_organs (domínio público — nunca fundir). shops.companyId
// é 1:N: uma empresa possui várias lojas; loja sem empresa segue válida.
// Extinção é estado lógico (status), nunca delete físico com histórico.
export const companies = sqliteTable("companies", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  category: text("category"), // livre: comercio|industria|servicos|…
  description: text("description"),
  status: text("status").notNull().default("ativo"), // ativo|extinto
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("companies_campaign_idx").on(t.campaignId)]);

// Vínculo empregatício (1.1.3 F6b, #411 — contrato TG 7293371618):
// molde org_members, domínio PRIVADO — zero civil_registry_events,
// trilha só em audit_logs. membershipId NULL = funcionário NPC
// (admissão manual pelo mestre). salaryCents+periodicidade nullables
// EM CONJUNTO (regra de coerência na camada de app); alteração
// contratual é prospectiva — F6d consome só ciclos futuros.
// Desligamento = status 'desligado' + fim, nunca delete físico;
// readmissão cria NOVO registro (UNIQUE parcial só cobre ativos).
export const employments = sqliteTable("employments", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  companyId: text("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  membershipId: text("membership_id").references(() => memberships.id, { onDelete: "set null" }),
  cargo: text("cargo").notNull(),
  salaryCents: integer("salary_cents"), // NULL = sem remuneração fixa
  periodicidade: text("periodicidade"), // semanal|quinzenal|mensal — NULL junto de salaryCents
  inicio: integer("inicio", { mode: "timestamp_ms" }).notNull(),
  fim: integer("fim", { mode: "timestamp_ms" }), // NULL = vínculo atual
  // F6d 0072 (contrato TG 7328222078 D1): marco zero da folha em ms de
  // MUNDO — nunca wall-clock. NULL em vínculos pré-0072 → âncora =
  // mundoAgoraNaTx da primeira geração (backfill único na tx).
  inicioMundoMs: integer("inicio_mundo_ms"),
  // F6d D1/D2: fim do vínculo em ms de mundo (pro-rata do ciclo do
  // desligamento). NULL legado → tratado como vigente até correção.
  fimMundoMs: integer("fim_mundo_ms"),
  status: text("status").notNull().default("ativo"), // ativo|desligado
  // Idempotência da admissão (Dono 7294056534 §2): requestId opcional
  // escopado por (campaignId, companyId) + payloadHash cobrindo
  // payload+ator — retry idêntico devolve o vínculo gravado; mesma
  // chave com payload divergente → 409. Padrão xp_lotes.
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("employment_ativo_unico_idx").on(t.companyId, t.characterId)
    .where(sql`status = 'ativo'`),
  uniqueIndex("employment_request_idx").on(t.campaignId, t.companyId, t.requestId),
  index("employments_company_idx").on(t.companyId, t.status),
  index("employments_character_idx").on(t.characterId),
]);

// F6d folha privada (contrato TG 7328222078, migration 0072): a
// obrigação É a folha — 1 linha por (vínculo, ciclo de mundo).
// UNIQUE (employment_id, period_index) é a trava anti-dupla-execução
// (tick/restart/replay não duplicam). Domínio PRIVADO: zero
// civil_registry_events; trilha só audit_logs. amount_cents é
// snapshot do salaryCents do ciclo — alteração contratual não
// retroage (regra F6b prospectiva).
export const payrollObligations = sqliteTable("payroll_obligations", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  companyId: text("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  employmentId: text("employment_id").notNull().references(() => employments.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  periodicidade: text("periodicidade").notNull(), // semanal|quinzenal|mensal (snapshot)
  periodIndex: integer("period_index").notNull(),
  periodStartMundoMs: integer("period_start_mundo_ms").notNull(),
  periodEndMundoMs: integer("period_end_mundo_ms").notNull(),
  amountCents: integer("amount_cents").notNull(),
  status: text("status").notNull().default("pendente"), // pendente|paga|cancelada
  settlementId: text("settlement_id"), // → payroll_settlements.id (referência lógica, sem FK)
  paidAtMundoMs: integer("paid_at_mundo_ms"),
  requestId: text("request_id"), // determinístico folha:{emp}:{idx}
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("payroll_obrigacao_ciclo_idx").on(t.employmentId, t.periodIndex),
  index("payroll_obrigacoes_company_idx").on(t.companyId, t.status),
  index("payroll_obrigacoes_character_idx").on(t.characterId, t.status),
  index("payroll_obrigacoes_campaign_idx").on(t.campaignId, t.status),
]);

// Lote de pagamento: UNIQUE parcial (campaign_id, company_id,
// request_id) — retry do lote devolve o mesmo settlement, zero
// pernas novas (contrato §1/§3).
export const payrollSettlements = sqliteTable("payroll_settlements", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  companyId: text("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  totalCents: integer("total_cents").notNull(),
  obrigacaoIds: text("obrigacao_ids", { mode: "json" }).notNull(), // string[]
  paidAtMundoMs: integer("paid_at_mundo_ms").notNull(),
  createdBy: text("created_by"), // membershipId do pagador
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("payroll_settlement_request_idx").on(t.campaignId, t.companyId, t.requestId)
    .where(sql`request_id IS NOT NULL`),
]);

// Gestores da empresa (F6b): molde shop_managers. role gestor|proprietario
// com poderes IDÊNTICOS nesta fatia (contrato §2). Vínculo/remoção
// exclusivamente pelo mestre — ninguém se autopromove.
export const companyManagers = sqliteTable("company_managers", {
  id: id(),
  companyId: text("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  membershipId: text("membership_id").notNull().references(() => memberships.id, { onDelete: "cascade" }),
  role: text("role").notNull().default("gestor"), // gestor|proprietario
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("company_manager_unico_idx").on(t.companyId, t.membershipId),
  index("company_manager_membership_idx").on(t.membershipId),
]);

// Vagas de emprego (1.1.3 F6c, #411 — contrato TG 7295866399 +
// caminhos 7296072821, GO Dono 7296803143). Domínio privado: trilha só
// audit_logs, zero civil_registry_events, zero projeção pública.
// Criar já publica (status='aberta'); fechar/cancelar são terminais e
// irreversíveis — reabrir = nova vaga. Sem campo de vigência wall-clock
// (F6d usa relógio de mundo). PATCH prospectivo: employment copia os
// valores NO ACEITE.
export const jobOpenings = sqliteTable("job_openings", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  companyId: text("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  cargo: text("cargo").notNull(),
  category: text("category"), // categoria profissional da vaga, distinta do setor da empresa
  descricao: text("descricao"),
  salaryCents: integer("salary_cents"), // NULL junto de periodicidade (coerência app)
  periodicidade: text("periodicidade"), // semanal|quinzenal|mensal
  status: text("status").notNull().default("aberta"), // aberta|fechada|cancelada
  // Idempotência da criação (contrato §B "requestId+payloadHash
  // opcionais, mesmo molde" — colunas além do §1, justificadas pela
  // rota; molde employments/job_applications).
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("job_opening_request_idx").on(t.campaignId, t.companyId, t.requestId),
  index("job_openings_campaign_company_status_idx").on(t.campaignId, t.companyId, t.status),
  index("job_openings_campaign_status_created_idx").on(t.campaignId, t.status, t.createdAt, t.id),
  index("job_openings_campaign_status_category_created_idx").on(t.campaignId, t.status, t.category, t.createdAt, t.id),
  index("job_openings_company_idx").on(t.companyId),
]);

// Candidaturas (F6c). pendente é o único status não-terminal; toda
// transição via CAS dentro de db.transaction. membershipId gravado no
// ato é SNAPSHOT de auditoria — o self-scope usa o membership AO VIVO
// do personagem (adjudicação TG R1, 7296635518). decididoPor =
// membershipId de quem decidiu (aceite/recusa=decisor, desistida=
// candidato, encerrada=executor do fechar/cancelar) — texto sem FK,
// snapshot de auditoria.
export const jobApplications = sqliteTable("job_applications", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  openingId: text("opening_id").notNull().references(() => jobOpenings.id, { onDelete: "cascade" }),
  companyId: text("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }), // denormalizado = opening.companyId, validado na tx
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  membershipId: text("membership_id").references(() => memberships.id, { onDelete: "set null" }),
  status: text("status").notNull().default("pendente"), // pendente|aceita|recusada|desistida|encerrada
  requestId: text("request_id"), // idempotência — molde employments
  payloadHash: text("payload_hash"),
  motivo: text("motivo"), // recusa opcional ≤500 — projetado em /trabalho/candidaturas (paths 7296072821 §A)
  decididoEm: integer("decidido_em", { mode: "timestamp_ms" }),
  decididoPor: text("decidido_por"), // membershipId do decisor (snapshot)
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("job_app_pendente_unico_idx").on(t.openingId, t.characterId)
    .where(sql`status = 'pendente'`),
  uniqueIndex("job_app_request_idx").on(t.campaignId, t.companyId, t.requestId),
  index("job_app_opening_status_idx").on(t.openingId, t.status),
  index("job_app_character_idx").on(t.characterId),
  index("job_app_company_status_idx").on(t.companyId, t.status),
]);

// Gestores da loja: memberships (usuários) com papel de gestão. O mestre
// da campanha sempre tem bypass; gestor é jogador não-mestre explicitamente
// vinculado à loja.
export const shopManagers = sqliteTable("shop_managers", {
  id: id(),
  shopId: text("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  membershipId: text("membership_id").notNull().references(() => memberships.id, { onDelete: "cascade" }),
  role: text("role").notNull().default("gestor"), // gestor|proprietario
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("shop_manager_unico_idx").on(t.shopId, t.membershipId),
  index("shop_manager_membership_idx").on(t.membershipId),
]);

// Oferta comercial da loja (vitrine). Estoque comercial próprio, separado do
// inventário do personagem; stockQty NULL = ilimitado.
export const shopOffers = sqliteTable("shop_offers", {
  id: id(),
  shopId: text("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  itemTemplateId: text("item_template_id").references(() => itemTemplates.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  category: text("category"), // categoria do produto/oferta, distinta da categoria da loja
  description: text("description"),
  priceCents: integer("price_cents").notNull(),
  currency: text("currency").notNull().default("BRL"),
  stockQty: integer("stock_qty"), // NULL = ilimitado
  isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("shop_offers_shop_idx").on(t.shopId),
  index("shop_offers_campaign_idx").on(t.campaignId),
  index("shop_offers_campaign_shop_active_created_idx").on(t.campaignId, t.shopId, t.isActive, t.createdAt, t.id),
  index("shop_offers_campaign_shop_active_category_created_idx").on(t.campaignId, t.shopId, t.isActive, t.category, t.createdAt, t.id),
]);

// Pedido/recibo de compra na loja. Escopo idempotente aceito na matriz
// #289: campanha + usuário humano iniciador (createdBy) + direção
// (compra|venda_para_loja) + requestId — NÃO global por campanha.
export const shopOrders = sqliteTable("shop_orders", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  shopId: text("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" }),
  requestId: text("request_id").notNull(),
  createdBy: text("created_by").notNull(), // user id do iniciador humano
  direction: text("direction").notNull(), // compra | venda_para_loja | compra_para_empresa
  // E1-b (#286): comprador XOR — personagem (balcão/LOJA-B) OU empresa
  // (institucional). Exatamente um NOT NULL (CHECK na migration 0075).
  buyerCharacterId: text("buyer_character_id").references(() => characters.id, { onDelete: "cascade" }),
  buyerCompanyId: text("buyer_company_id").references(() => companies.id, { onDelete: "cascade" }),
  // J1 (#286, contrato TG 7337359508): atendimento do pedido —
  // 'jogador'|'npc'|NULL (NULL = legado, atendimento por jogador).
  // O NPC nunca é characterId: a autoridade é o vínculo
  // employments (cargo/empresa/status NaTx) — membershipId NULL.
  attendantKind: text("attendant_kind"),
  attendantEmploymentId: text("attendant_employment_id").references(() => employments.id, { onDelete: "set null" }),
  items: text("items", { mode: "json" }).notNull(), // [{offerId, name, qty, unitCents}]
  totalCents: integer("total_cents").notNull(),
  currency: text("currency").notNull().default("BRL"),
  status: text("status").notNull().default("concluido"), // concluido|estornado
  moneyTransactionIds: text("money_transaction_ids", { mode: "json" }).notNull().default([]),
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("shop_order_request_idx").on(t.campaignId, t.createdBy, t.direction, t.requestId),
  index("shop_orders_shop_idx").on(t.shopId),
  index("shop_orders_buyer_idx").on(t.buyerCharacterId),
  index("shop_orders_buyer_company_idx").on(t.buyerCompanyId),
  // E1-b: exatamente um comprador (personagem XOR empresa) — compra
  // institucional nunca mistura os dois titulares.
  check("shop_order_buyer_xor", sql`(buyer_character_id IS NOT NULL) + (buyer_company_id IS NOT NULL) = 1`),
  index("shop_orders_character_created_idx").on(t.campaignId, t.buyerCharacterId, t.createdAt, t.id),
  index("shop_orders_character_direction_created_idx").on(t.campaignId, t.buyerCharacterId, t.direction, t.createdAt, t.id),
]);

// ---------- Internet diegética — contas e mensagens (Issue #349/#350, v1.1.1) ----------
// Escopo aprovado P1–P12 (contrato docs/ISSUE-349-ARQUITETURA-CONTRATO.md):
// conta opt-in 1:1 por personagem, contatos por aresta dirigida, conversas
// diretas/grupo e mensagens persistentes. NUNCA entram em exportação de
// campanha (P9) — exportarCampanha enumera tabelas explicitamente e estas
// ficam de fora por omissão deliberada. P13: sem rotina de expurgo — o
// createdAt indexado permite o job futuro sem migration destrutiva.

// Conta diegética: uma por personagem (opt-in do titular). O handle é
// legível e normalizado, único por campanha; a identidade real nunca
// aparece — autorização sempre resolve personagem→membership→userId.
export const internetAccounts = sqliteTable("internet_accounts", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  handle: text("handle").notNull(), // normalizado: minúsculas, [a-z0-9._-]
  displayName: text("display_name"),
  status: text("status").notNull().default("ativa"), // ativa|inativa|arquivada
  // P11 — perfil público mínimo: presença e "digitando" desligados por padrão
  mostrarPresenca: integer("mostrar_presenca", { mode: "boolean" }).notNull().default(false),
  mostrarDigitando: integer("mostrar_digitando", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("internet_accounts_handle_idx").on(t.campaignId, t.handle),
  uniqueIndex("internet_accounts_char_idx").on(t.characterId),
  index("internet_accounts_campaign_idx").on(t.campaignId),
]);

// Contato = aresta DIRIGIDA origem→destino (pedido unilateral, P2).
// `bloqueado` tem efeito bilateral de facto (P3): a checagem de envio
// olha as duas direções. Remoção/recusa apagam a aresta — o histórico
// das conversas é preservado (P12) e fica na auditoria.
export const internetContacts = sqliteTable("internet_contacts", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  contaOrigemId: text("conta_origem_id").notNull().references(() => internetAccounts.id, { onDelete: "cascade" }),
  contaDestinoId: text("conta_destino_id").notNull().references(() => internetAccounts.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("pendente"), // pendente|aceito|bloqueado
  // P3 (deliberação do proprietário): qualquer ponta da aresta pode
  // iniciar o bloqueio — este campo registra QUAL conta o iniciou
  // (auditoria + autorização de remoção). NULL fora de `bloqueado`.
  bloqueadoPorContaId: text("bloqueado_por_conta_id").references(() => internetAccounts.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  respondedAt: integer("responded_at", { mode: "timestamp_ms" }),
}, (t) => [
  uniqueIndex("internet_contacts_aresta_idx").on(t.campaignId, t.contaOrigemId, t.contaDestinoId),
  index("internet_contacts_origem_idx").on(t.contaOrigemId),
  index("internet_contacts_destino_idx").on(t.contaDestinoId),
]);

// Conversa direta ou grupo. `parKey` só existe em diretas
// (min|max dos contaIds) — UNIQUE(campaignId,parKey) resolve a criação
// concorrente pela constraint, sem check-then-act. Grupos: parKey NULL
// (NULLs são distintos no SQLite — várias conversas grupo coexistem).
export const internetConversations = sqliteTable("internet_conversations", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  tipo: text("tipo").notNull(), // direta|grupo
  parKey: text("par_key"),
  nome: text("nome"), // título do grupo (opcional)
  status: text("status").notNull().default("ativa"), // ativa|arquivada
  createdByContaId: text("created_by_conta_id").references(() => internetAccounts.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("internet_conv_par_idx").on(t.campaignId, t.parKey),
  index("internet_conv_campaign_idx").on(t.campaignId),
]);

// Participante da conversa. Cursor de leitura `(lastReadCreatedAt,
// lastReadMessageId)` vive NESTA linha — fonte única de verdade (D2),
// atualizado na mesma transação da leitura. Reconvite reativa a mesma
// linha (trilha preservada em audit_logs), nunca apaga+recria.
export const internetParticipantes = sqliteTable("internet_participantes", {
  id: id(),
  conversaId: text("conversa_id").notNull().references(() => internetConversations.id, { onDelete: "cascade" }),
  contaId: text("conta_id").notNull().references(() => internetAccounts.id, { onDelete: "cascade" }),
  papel: text("papel").notNull().default("membro"), // dono|membro
  status: text("status").notNull().default("convidado"), // convidado|ativo|recusado|cancelado|saiu
  convidadoPorContaId: text("convidado_por_conta_id").references(() => internetAccounts.id),
  convidadoEm: integer("convidado_em", { mode: "timestamp_ms" }),
  decididoEm: integer("decidido_em", { mode: "timestamp_ms" }),
  saiuEm: integer("saiu_em", { mode: "timestamp_ms" }),
  lastReadCreatedAt: integer("last_read_created_at", { mode: "timestamp_ms" }),
  lastReadMessageId: text("last_read_message_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("internet_part_conv_conta_idx").on(t.conversaId, t.contaId),
  index("internet_part_conta_idx").on(t.contaId),
  index("internet_part_status_idx").on(t.conversaId, t.status),
]);

// Mensagem diegética persistente. Ordenação canônica (createdAt,id);
// idempotência por UNIQUE(conversaId,autorContaId,requestId) + payloadHash
// (SHA-256 do conteúdo NFC-normalizado). `campaignId` desnormalizado
// para escopo/auditoria sem join.
export const internetMessages = sqliteTable("internet_messages", {
  id: id(),
  conversaId: text("conversa_id").notNull().references(() => internetConversations.id, { onDelete: "cascade" }),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  autorContaId: text("autor_conta_id").notNull().references(() => internetAccounts.id),
  requestId: text("request_id").notNull(),
  payloadHash: text("payload_hash").notNull(),
  conteudo: text("conteudo").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
}, (t) => [
  uniqueIndex("internet_msg_idem_idx").on(t.conversaId, t.autorContaId, t.requestId),
  index("internet_msg_conv_ordem_idx").on(t.conversaId, t.createdAt, t.id),
  index("internet_msg_campaign_idx").on(t.campaignId, t.createdAt),
]);

// Internet pública 1.1.2 (#365, fatia W1/W3 — somente leitura): sites
// e páginas de campanha. Site = espaço nomeado do personagem
// (ownerContaId administra); página = conteúdo publicado derivado no
// menu do site (D13-a). Fronteira de campanha absoluta (D1) e sites
// descobríveis por todos os elegíveis da campanha (D2) — conteúdo com
// escopo `contatos` NÃO existe nesta fatia. `campaignId`
// desnormalizado em páginas para escopo sem join (mesmo padrão de
// internet_messages). Criação/edição depende de decisão de produto
// pendente — nesta fatia as tabelas só são lidas.
export const internetSites = sqliteTable("internet_sites", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  slug: text("slug").notNull(),
  nome: text("nome").notNull(),
  descricao: text("descricao"),
  // D6: nullable — sites importados sem conta local ficam read-only
  ownerContaId: text("owner_conta_id").references(() => internetAccounts.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("ativo"), // ativo|arquivado
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("internet_sites_slug_idx").on(t.campaignId, t.slug),
  index("internet_sites_campaign_idx").on(t.campaignId),
]);

export const internetPages = sqliteTable("internet_pages", {
  id: id(),
  siteId: text("site_id").notNull().references(() => internetSites.id, { onDelete: "cascade" }),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  slug: text("slug").notNull(),
  titulo: text("titulo").notNull(),
  corpo: text("corpo").notNull(),
  formato: text("formato").notNull().default("texto"), // texto|markdown-subset
  status: text("status").notNull().default("publicado"), // rascunho|publicado|retirado|arquivado
  version: integer("version").notNull().default(1),
  // D6: nullable — páginas importadas sem conta local ficam read-only
  autorContaId: text("autor_conta_id").references(() => internetAccounts.id, { onDelete: "cascade" }),
  publishedAt: integer("published_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("internet_pages_slug_idx").on(t.siteId, t.slug),
  index("internet_pages_site_idx").on(t.siteId, t.status),
  index("internet_pages_campaign_idx").on(t.campaignId),
]);

// Publicações da Internet pública 1.1.2 (#365, fatia W4/W5 — contrato
// docs/CONTRATO-W4W5-PUBLICACOES-365.md): notícias e posts de perfil.
// Autoria server-side (autorContaId/origem/publicadoEm nunca vêm do
// body); `origem='sistema'` = notícia automática de morte (DP-8/9),
// somente leitura para todos. `visibilidade='contatos'` restringe a
// aresta aceita vigente — invisível em busca/agregados (Quiz 2).
// `autorModo='anonimo'` existe no schema mas é rejeitado nesta fatia
// (DP-6: só classificado/anuncio — fatias W6/W7).
export const internetPublicacoes = sqliteTable("internet_publicacoes", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  tipo: text("tipo").notNull(), // noticia|post_perfil|anuncio|classificado
  titulo: text("titulo").notNull(),
  corpo: text("corpo").notNull(),
  formato: text("formato").notNull().default("markdown-subset"),
  status: text("status").notNull().default("rascunho"), // rascunho|publicado|retirado|removido
  visibilidade: text("visibilidade").notNull().default("campanha"), // campanha|contatos
  autorModo: text("autor_modo").notNull().default("identificado"), // identificado|pseudonimo|anonimo
  pseudoNome: text("pseudo_nome"),
  autorContaId: text("autor_conta_id").references(() => internetAccounts.id),
  // D6: ref opaca do pacote de origem p/ anon importado — agrupa o
  // "mesmo anônimo" num reexport sem reidentificar (A3/A18).
  autorAnonRef: text("autor_anon_ref"),
  origem: text("origem").notNull().default("usuario"), // usuario|sistema|importado|npc (#411: NPC sem conta)
  // #411 (Dono adjudicação): natureza editorial CANÔNICA do contrato
  // Internet-viva — fato|reportagem|comunicado|opiniao|rumor|correcao.
  // NULL = legado/anterior ao campo (sem backfill especulativo).
  natureza: text("natureza"),
  fonteRef: text("fonte_ref"),
  personagemId: text("personagem_id").references(() => characters.id),
  // #411 editorial (Dono 7259422483 P1-2): órgão emissor institucional
  // do comunicado — persistido, nunca inferido do vínculo na leitura.
  orgaoEmissorId: text("orgao_emissor_id").references(() => publicOrgans.id, { onDelete: "set null" }),
  // #411 editorial (TG 7259342819 §5): retificação aponta a publicação
  // corrigida — self-FK lógica; aciclicidade validada na escrita
  // (traversal completo, mesma campanha — Dono P2-6).
  corrigePublicacaoId: text("corrige_publicacao_id")
    .references((): any => internetPublicacoes.id, { onDelete: "set null" }),
  // N-SOCIAL-2: conversa; não é retificação editorial nem fonte factual.
  respondePublicacaoId: text("responde_publicacao_id")
    .references((): any => internetPublicacoes.id, { onDelete: "set null" }),
  publicadoEm: integer("publicado_em", { mode: "timestamp_ms" }),
  // D11 (W6/W7): validade opcional de anuncio/classificado — estado
  // expirado é derivado na leitura, nunca por job/cron.
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
  retiradoEm: integer("retirado_em", { mode: "timestamp_ms" }),
  retiradoMotivo: text("retirado_motivo"),
  denunciaAberta: integer("denuncia_aberta").notNull().default(0),
  denunciaGrave: integer("denuncia_grave").notNull().default(0),
  // views brutas (M6/M12 — sem dedupe por decisão TG: unique-view é
  // over-engineering p/ 1.1.2). Incremento atômico na leitura de
  // matéria publicada; nunca exposto em conteúdo restrito/removido.
  viewsCount: integer("views_count").notNull().default(0),
  version: integer("version").notNull().default(1),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("internet_publicacoes_feed_idx").on(t.campaignId, t.tipo, t.status, t.publicadoEm),
  index("internet_publicacoes_npc_updated_feed_idx").on(t.campaignId, t.tipo, t.status, t.updatedAt, t.id),
  index("internet_publicacoes_autor_idx").on(t.autorContaId, t.status),
  index("internet_publicacoes_personagem_idx").on(t.personagemId),
  index("internet_publicacoes_orgao_idx").on(t.orgaoEmissorId),
  index("internet_publicacoes_responde_idx").on(t.campaignId, t.respondePublicacaoId),
  // Idempotência do executor NPC no BANCO (Dono P1-3/TG E3): uma
  // publicação por (campanha, fonteRef) entre as de origem='npc' —
  // replay devolve a existente, nunca duplica.
  uniqueIndex("internet_publicacoes_npc_fonte_idx").on(t.campaignId, t.fonteRef)
    .where(sql`origem = 'npc' AND fonte_ref IS NOT NULL`),
]);

// Vínculo tipado publicação↔fonte (1.1.3 editorial, #411 — TG
// 7259342819 §5): N:N idempotente; fonteRef texto segue como resumo
// legado de apresentação. No MVP só fonteTipo='civil_registry_event'.
// Publicação NUNCA é fonte de outra publicação (mata rumor→fato).
export const internetPublicacaoFontes = sqliteTable("internet_publicacao_fontes", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  publicacaoId: text("publicacao_id").notNull().references(() => internetPublicacoes.id, { onDelete: "cascade" }),
  fonteTipo: text("fonte_tipo").notNull(), // 'civil_registry_event' no MVP
  fonteId: text("fonte_id").notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("internet_pub_fontes_unica_idx").on(t.campaignId, t.publicacaoId, t.fonteTipo, t.fonteId),
  index("internet_pub_fontes_pub_idx").on(t.publicacaoId),
  index("internet_pub_fontes_fonte_idx").on(t.campaignId, t.fonteTipo, t.fonteId),
]);

// Pauta editorial (1.1.3, #411 — TG 7259342819 + Dono 7259422483):
// TRABALHO do NPC, nunca fato — não toca timeline/memória até a
// publicação. Máquina de estados com CAS: aberta→em_apuracao→pronta
// →publicada | descartada. Emissor = mestre, ação explícita; NPCs
// não se auto-atribuem no MVP. UNIQUE(campaignId,eventoRef,
// personagemId) = dedupe/replay; TETO_COBERTURAS=3 aplicado na tx.
export const npcPautas = sqliteTable("npc_pautas", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  // Referência da fonte-fato: 'civil_registry_event:<eventoId>' —
  // aponta o EVENTO-fonte, não a linha de timeline.
  eventoRef: text("evento_ref").notNull(),
  personagemId: text("personagem_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("aberta"), // aberta|em_apuracao|pronta|publicada|descartada
  publicacaoId: text("publicacao_id").references(() => internetPublicacoes.id, { onDelete: "set null" }),
  criadoPor: text("criado_por").references(() => users.id, { onDelete: "set null" }),
  publicadaEm: integer("publicada_em", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("npc_pautas_dedupe_idx").on(t.campaignId, t.eventoRef, t.personagemId),
  index("npc_pautas_status_idx").on(t.campaignId, t.status),
  index("npc_pautas_evento_idx").on(t.campaignId, t.eventoRef),
]);

// Denúncias de publicações (DP-2/DP-3): máquina
// aberta→contestada|em_analise→auto_removida|resolvida_admin|encerrada.
// Limiar de auto-remoção: ≥2 denúncias distintas OU 1 denunciaGrave —
// aplicado na mesma tx do registro. Contestações resolvem admin da
// plataforma (não mestre). Uma denúncia por par (publicação, conta).
export const internetDenuncias = sqliteTable("internet_denuncias", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  publicacaoId: text("publicacao_id").notNull().references(() => internetPublicacoes.id, { onDelete: "cascade" }),
  // D6: nullable + denunciante_ref opaca — denunciante importado não
  // tem conta local; a ref preserva dedupe sem reidentificar (A10).
  denuncianteContaId: text("denunciante_conta_id").references(() => internetAccounts.id),
  denuncianteRef: text("denunciante_ref").notNull(),
  motivo: text("motivo").notNull(),
  denunciaGrave: integer("denuncia_grave").notNull().default(0),
  status: text("status").notNull().default("aberta"), // aberta|contestada|em_analise|auto_removida|resolvida_admin|encerrada
  resolucao: text("resolucao"),
  resolvidoPor: text("resolvido_por"),
  prazoContestacaoEm: integer("prazo_contestacao_em", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("internet_denuncias_par_idx").on(t.publicacaoId, t.denuncianteRef),
  index("internet_denuncias_pub_idx").on(t.publicacaoId, t.status),
  index("internet_denuncias_campaign_idx").on(t.campaignId),
]);

// Perfil público 1.1.2 (#365, fatia W9/W10 — D10/DP-4/DP-5): opcional,
// ativação IRREVERSÍVEL, segue o PERSONAGEM (characterId) — transferência
// P7 e ressurreição preservam o perfil. Localizador público = handle da
// conta Internet do mesmo personagem (não duplicado aqui). Exibe só
// nome público (default = nome do personagem), avatar (arquivo da
// biblioteca `files`) e descrição — nunca ids internos (V-08). Não há
// status ativo/inativo: a linha existir É o perfil ativado.
export const internetPerfis = sqliteTable("internet_perfis", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  nomePublico: text("nome_publico"), // null → cai no characters.name
  descricao: text("descricao"),
  avatarFileId: text("avatar_file_id").references(() => files.id, { onDelete: "set null" }),
  ativadoEm: integer("ativado_em", { mode: "timestamp_ms" }).notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("internet_perfis_char_idx").on(t.characterId),
  index("internet_perfis_campaign_idx").on(t.campaignId),
]);

// Acordo de patrocínio (veredito Dono 7232130363 — modo AUTOMÁTICO):
// partes, campanha, valor em centavos, condição de liquidação
// verificável server-side e estado. NÃO é transação financeira — a
// liquidação gera as pernas em money_transactions na mesma tx do CAS
// de estado (atomicidade + idempotência por requestId por perna).
// Estados: proposto|aceito|cancelado|liquidado|falha_liquidacao;
// `expirado` é derivado na leitura (now > expiresAt), mesmo padrão D11.
export const internetPatrocinios = sqliteTable("internet_patrocinios", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  proponenteCharacterId: text("proponente_character_id").notNull().references(() => characters.id),
  pagadorCharacterId: text("pagador_character_id").notNull().references(() => characters.id),
  beneficiarioCharacterId: text("beneficiario_character_id").notNull().references(() => characters.id),
  pagadorAccountId: text("pagador_account_id").notNull().references(() => financialAccounts.id),
  beneficiarioAccountId: text("beneficiario_account_id").references(() => financialAccounts.id), // fixada no aceite
  amountCents: integer("amount_cents").notNull(), // centavos inteiros > 0
  currency: text("currency").notNull().default("BRL"),
  condicaoTipo: text("condicao_tipo").notNull(), // imediato|data_alvo|metrica_publicacao
  condicaoJson: text("condicao_json", { mode: "json" }).notNull().default({}),
  estado: text("estado").notNull().default("proposto"),
  propostaRequestId: text("proposta_request_id"), // idempotência da proposta
  liquidacaoRequestId: text("liquidacao_request_id"), // requestId base das pernas
  propostoEm: integer("proposto_em", { mode: "timestamp_ms" }).notNull(),
  aceitoEm: integer("aceito_em", { mode: "timestamp_ms" }),
  aceitoPor: text("aceito_por").references(() => users.id),
  canceladoEm: integer("cancelado_em", { mode: "timestamp_ms" }),
  canceladoPor: text("cancelado_por").references(() => users.id),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
  liquidadoEm: integer("liquidado_em", { mode: "timestamp_ms" }),
  falhaMotivo: text("falha_motivo"),
  // Relógio lógico de mundo (contrato TG 7271009273 §2): prazo data_alvo
  // convertido de wall-clock para tempo de mundo no aceite/migração.
  // Sem em_mundo_ms → nunca liquida (fail-closed).
  emMundoMs: integer("em_mundo_ms"),
  // Migracao dos acordos pre-relógio: 'ok'|'revisao_pendente'|NULL.
  migracaoEstado: text("migracao_estado"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("internet_patrocinios_campaign_idx").on(t.campaignId, t.estado),
  index("internet_patrocinios_pagador_idx").on(t.pagadorCharacterId),
  index("internet_patrocinios_beneficiario_idx").on(t.beneficiarioCharacterId),
  uniqueIndex("internet_patrocinios_prop_req_idx").on(t.campaignId, t.propostaRequestId),
]);

// ---------- Relógio lógico de mundo (contrato TG 7271009273 §1) ----------
// Estado persistido por campanha — única fonte de tempo de mundo.
// `acumulado_ms` = tempo de mundo já creditado; `segmento_inicio_ms` +
// `vivo` = segmento aberto derivado (não somado): mundoAgora =
// acumulado + (vivo ? agora_wall − segmento_inicio : 0). Fechamento
// exato nas txs que mutam as entradas do predicado mundo-vivo;
// heartbeat do sweep só confirma vivo; boot credita só até o último
// heartbeat (nunca downtime). Colunas de tempo de mundo são ms
// inteiros puros — NÃO timestamp_ms (não são wall-clock).
export const campaignRelogioMundo = sqliteTable("campaign_relogio_mundo", {
  campaignId: text("campaign_id").primaryKey().references(() => campaigns.id, { onDelete: "cascade" }),
  acumuladoMs: integer("acumulado_ms").notNull().default(0),
  segmentoInicioMs: integer("segmento_inicio_ms"),
  vivo: integer("vivo", { mode: "boolean" }).notNull().default(false),
  heartbeatMs: integer("heartbeat_ms").notNull().default(0), // último heartbeat confirmado (wall ms; 0 = nunca)
  atualizadoEm: integer("atualizado_em").notNull(), // wall ms da última escrita
});

// Comandos de avanço manual do Mestre (contrato §4 + spec TG 7271559136 §1):
// PK (campaignId, comandoId) — retry devolve o resultado reconstruído das
// colunas gravadas (mundo_antes/depois + duracao), nunca reaplica o salto.
export const relogioComandos = sqliteTable("relogio_comandos", {
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  comandoId: text("comando_id").notNull(),
  tipo: text("tipo").notNull(), // proximo_dia|periodo
  duracaoMs: integer("duracao_ms").notNull(),
  mundoAntesMs: integer("mundo_antes_ms").notNull(),
  mundoDepoisMs: integer("mundo_depois_ms").notNull(),
  atorId: text("ator_id"),
  createdAt: createdAt(),
}, (t) => [
  primaryKey({ columns: [t.campaignId, t.comandoId] }),
]);

// Sessão AO VIVO simulada (Streamer/Influencer — ordem Dono
// 7232090197 item 3; adjudicação TG 7233180172): presença efêmera com
// texto básico, SEM mídia real. Não é publicação — expira por TTL
// derivado na leitura (mesmo padrão expiresAt D11, sem job). Gate
// fail-closed: pericia:streamer OU profissao:streamer OU
// pericia:influencer no ruleset ativo + requisitos reais da ficha.
// Live é identidade de perfil — anônimo proibido (M5).
export const internetAoVivo = sqliteTable("internet_ao_vivo", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  contaId: text("conta_id").notNull().references(() => internetAccounts.id, { onDelete: "cascade" }),
  personagemId: text("personagem_id").notNull().references(() => characters.id),
  titulo: text("titulo").notNull(),
  descricao: text("descricao"),
  iniciadoEm: integer("iniciado_em", { mode: "timestamp_ms" }).notNull(),
  expiraEm: integer("expira_em", { mode: "timestamp_ms" }).notNull(),
  encerradoEm: integer("encerrado_em", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("internet_ao_vivo_campaign_idx").on(t.campaignId, t.encerradoEm),
  // no máximo 1 live aberta por conta (índice parcial — encerrado_em
  // NULL = vigente; corridas de "entrar" perdem no UNIQUE).
  uniqueIndex("internet_ao_vivo_conta_viva_idx").on(t.contaId).where(sql`encerrado_em is null`),
]);

// Seguidor unidirecional (métricas básicas — M7): aresta idempotente
// UNIQUE(seguidor,alvo); contador é COUNT derivado na leitura, nunca
// campo incrementável. Privado como contatos — não entra no pacote
// público D6 (grafo social não é conteúdo exportável).
export const internetSeguidores = sqliteTable("internet_seguidores", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  seguidorContaId: text("seguidor_conta_id").notNull().references(() => internetAccounts.id, { onDelete: "cascade" }),
  alvoContaId: text("alvo_conta_id").notNull().references(() => internetAccounts.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("internet_seguidores_par_idx").on(t.seguidorContaId, t.alvoContaId),
  index("internet_seguidores_alvo_idx").on(t.alvoContaId),
]);

// Transferência de personagem (P7, contrato #349): convite do titular
// atual + aceite explícito do novo titular. No máximo 1 `pendente` por
// personagem (índice parcial). Conta diegética e histórico acompanham
// por characterId sem mudança; o aceite é atômico (UPDATE condicional
// do titular + status do pedido na mesma tx).
export const characterTransfers = sqliteTable("character_transfers", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  fromMembershipId: text("from_membership_id").notNull().references(() => memberships.id),
  toMembershipId: text("to_membership_id").notNull().references(() => memberships.id),
  status: text("status").notNull().default("pendente"), // pendente|aceita|recusada|cancelada
  createdAt: createdAt(),
  decidedAt: integer("decided_at", { mode: "timestamp_ms" }),
}, (t) => [
  uniqueIndex("char_transf_pendente_idx").on(t.characterId).where(sql`status = 'pendente'`),
  index("char_transf_campaign_idx").on(t.campaignId),
  index("char_transf_to_idx").on(t.toMembershipId, t.status),
]);

// ---------- 1.1.3 Fatia 1 (#411) — cadastro civil, território, órgãos ----------
// Contrato TG (issue #411): tudo campaignId NOT NULL + cascade; nenhuma
// entidade é global. Território hierárquico por parentId sem materialized
// path; civil é documento institucional separado da ficha (characters);
// órgão público campanhado NÃO estende shops; org_members generaliza
// shop_managers (membershipId NULL = NPC do órgão); eventos civis em
// tabela própria consultável por órgão (audit_logs segue p/ admin global).

// Territórios do mundo da campanha — regiões institucionais (país,
// estado, cidade, bairro…). Slug único por campanha inteira (adjudicação
// TG: unicidade global evita ambiguidade; NULL em parentId não participa
// de UNIQUE em SQLite, então a unicidade é no par campaignId+slug).
export const territories = sqliteTable("territories", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  parentId: text("parent_id").references((): any => territories.id, { onDelete: "set null" }),
  nome: text("nome").notNull(),
  slug: text("slug").notNull(),
  tipo: text("tipo"), // livre: país|estado|cidade|bairro…
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("territories_campaign_slug_idx").on(t.campaignId, t.slug),
  index("territories_campaign_idx").on(t.campaignId),
  index("territories_parent_idx").on(t.parentId),
  index("territories_campaign_nome_id_idx").on(t.campaignId, t.nome, t.id),
  index("territories_campaign_parent_nome_id_idx").on(t.campaignId, t.parentId, t.nome, t.id),
]);

// I1 (#286): utilidades de território (energia/água/esgoto/resíduos/
// telecom/iluminação). Registro por (território,tipo); hierarquia é de
// LEITURA — a escrita vale só no território dono do registro e a
// composição herda do ancestral mais próximo COM registro. Gerenciado
// por órgão público (mandato F5b autoriza escrita) XOR empresa; o
// status público sai em evento civil com motivo; motivo_restrito fica
// em data do evento (nunca público).
export const territoryUtilities = sqliteTable("territory_utilities", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  territoryId: text("territory_id").notNull().references(() => territories.id, { onDelete: "cascade" }),
  tipo: text("tipo").notNull(), // energia|agua|esgoto|residuos|telecom|iluminacao
  status: text("status").notNull().default("operante"), // operante|manutencao|interrompido
  gerenciadoPor: text("gerenciado_por"), // publico|empresa|NULL (sem gestor declarado — só mestre escreve)
  orgaoId: text("orgao_id").references(() => publicOrgans.id),
  companyId: text("company_id").references(() => companies.id),
  cobrancaAtiva: integer("cobranca_ativa", { mode: "boolean" }).notNull().default(false),
  motivo: text("motivo"),
  statusDesdeMundoMs: integer("status_desde_mundo_ms"),
  inicioInterrupcaoMundoMs: integer("inicio_interrupcao_mundo_ms"),
  fimPrevistoMundoMs: integer("fim_previsto_mundo_ms"),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("territory_utilities_dominio_idx").on(t.campaignId, t.territoryId, t.tipo),
  index("territory_utilities_campaign_idx").on(t.campaignId),
]);

// Registro civil do indivíduo — 1 por personagem por campanha. A ficha
// (characters.data) é mecânica de jogo; isto é documento do mundo.
// dadosRestritos NUNCA é público (endereço, documentos, filiação).
export const civilRecords = sqliteTable("civil_records", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  nomeCivil: text("nome_civil").notNull(),
  nomeSocial: text("nome_social"),
  dataNascimento: text("data_nascimento"), // 'YYYY' ou 'YYYY-MM-DD' (zod)
  sexo: text("sexo"),
  genero: text("genero"),
  estadoCivil: text("estado_civil"),
  nacionalidade: text("nacionalidade"),
  dadosRestritos: text("dados_restritos", { mode: "json" }).notNull().default({}),
  situacao: text("situacao").notNull().default("ativo"), // ativo|falecido|registro_pendente
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("civil_character_unico_idx").on(t.campaignId, t.characterId),
  index("civil_campaign_idx").on(t.campaignId),
]);

// Órgão público campanhado — prefeitura, polícia, justiça, saúde,
// educação, banco, outro. Competência/serviços vivem em `data` JSON;
// caixa/tesouraria futura via financial_accounts holder=órgão.
export const publicOrgans = sqliteTable("public_organs", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  territoryId: text("territory_id").references(() => territories.id, { onDelete: "set null" }), // sede
  tipo: text("tipo").notNull(), // prefeitura|policia|justica|saude|educacao|banco|outro
  nome: text("nome").notNull(),
  sigla: text("sigla"),
  data: text("data", { mode: "json" }).notNull().default({}), // horários, competências
  status: text("status").notNull().default("ativo"), // ativo|extinto
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("organs_campaign_idx").on(t.campaignId),
  index("organs_campaign_name_id_idx").on(t.campaignId, t.nome, t.id),
  index("organs_territory_idx").on(t.territoryId),
  index("organs_campaign_territory_idx").on(t.campaignId, t.territoryId),
  index("organs_tipo_idx").on(t.campaignId, t.tipo),
]);

// Vínculo ocupante↔órgão. membershipId NULL = NPC do órgão (operação por
// NPC quando cargo vago). 'vice'/'substituto' são cargos reservados de
// sucessão — podem repetir; demais cargos: 1 titular ativo por órgão
// (partial unique) e 1 pessoa não acumula 2 cargos ativos no órgão.
export const orgMembers = sqliteTable("org_members", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  organId: text("organ_id").notNull().references(() => publicOrgans.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  membershipId: text("membership_id").references(() => memberships.id, { onDelete: "set null" }),
  cargo: text("cargo").notNull(), // livre por tipo; 'vice'|'substituto' reservados
  inicio: integer("inicio", { mode: "timestamp_ms" }).notNull(),
  fim: integer("fim", { mode: "timestamp_ms" }), // NULL = mandato atual
  // F5b-B (#411, adendo TG relógio `7298478019` + contrato δ1 `7299132230`):
  // recorte temporal no relógio de MUNDO (ms inteiros, não wall-clock).
  // NULL/NULL = sem mandato temporal → vigente (não-regressão). `fim`
  // alcançado (fim <= mundoAgora) = vencido → poder negado fail-closed.
  // inicio/fim wall-clock acima seguem metadados de auditoria apenas.
  mandatoInicioMundoMs: integer("mandato_inicio_mundo_ms"),
  mandatoFimMundoMs: integer("mandato_fim_mundo_ms"),
  status: text("status").notNull().default("ativo"), // ativo|afastado|exonerado
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("org_member_cargo_ativo_idx").on(t.organId, t.cargo)
    .where(sql`status = 'ativo' AND cargo NOT IN ('vice','substituto')`),
  uniqueIndex("org_member_pessoa_ativa_idx").on(t.organId, t.characterId)
    .where(sql`status = 'ativo'`),
  index("org_members_organ_idx").on(t.organId, t.status),
  index("org_members_character_idx").on(t.characterId),
]);

// POL-2A: configuração canônica de escala, jurisdição, regras e recursos
// policiais. A escala nunca é inferida do cargo/mandato; os vínculos
// explícitos conectam cada turno ao org_member que pode estar de serviço.
export const publicOrganJurisdictions = sqliteTable("public_organ_jurisdictions", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  organId: text("organ_id").notNull().references(() => publicOrgans.id, { onDelete: "cascade" }),
  territoryId: text("territory_id").notNull().references(() => territories.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("ativo"), // ativo|revogado
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("public_organ_jurisdiction_unique_idx").on(t.campaignId, t.organId, t.territoryId),
  index("public_organ_jurisdiction_territory_idx").on(t.campaignId, t.territoryId, t.status),
]);

export const publicOrganShifts = sqliteTable("public_organ_shifts", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  organId: text("organ_id").notNull().references(() => publicOrgans.id, { onDelete: "cascade" }),
  nome: text("nome").notNull(),
  // Dias 0..6 (domingo..sábado) no calendário de sete dias do relógio do mundo.
  diasSemana: text("dias_semana", { mode: "json" }).notNull().default([]),
  // Minutos desde 00:00. fim <= início representa turno que cruza a meia-noite.
  inicioMinuto: integer("inicio_minuto").notNull(),
  fimMinuto: integer("fim_minuto").notNull(),
  status: text("status").notNull().default("ativo"), // ativo|pausado|arquivado
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("public_organ_shifts_active_idx").on(t.campaignId, t.organId, t.status),
  check("public_organ_shift_start_minute_check", sql`inicio_minuto >= 0 AND inicio_minuto < 1440`),
  check("public_organ_shift_end_minute_check", sql`fim_minuto >= 0 AND fim_minuto < 1440`),
  check("public_organ_shift_not_empty_check", sql`inicio_minuto != fim_minuto`),
]);

export const publicOrganShiftMembers = sqliteTable("public_organ_shift_members", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  shiftId: text("shift_id").notNull().references(() => publicOrganShifts.id, { onDelete: "cascade" }),
  orgMemberId: text("org_member_id").notNull().references(() => orgMembers.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("ativo"), // ativo|removido
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("public_organ_shift_member_unique_idx").on(t.campaignId, t.shiftId, t.orgMemberId),
  index("public_organ_shift_member_active_idx").on(t.campaignId, t.orgMemberId, t.status),
]);

// Afastamentos e indisponibilidades explícitos prevalecem sobre a escala recorrente.
export const publicOrganShiftExceptions = sqliteTable("public_organ_shift_exceptions", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  organId: text("organ_id").notNull().references(() => publicOrgans.id, { onDelete: "cascade" }),
  orgMemberId: text("org_member_id").notNull().references(() => orgMembers.id, { onDelete: "cascade" }),
  inicioMundoMs: integer("inicio_mundo_ms").notNull(),
  fimMundoMs: integer("fim_mundo_ms").notNull(),
  tipo: text("tipo").notNull(), // afastamento|indisponivel
  motivo: text("motivo"),
  status: text("status").notNull().default("ativo"), // ativo|cancelado
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("public_organ_shift_exception_member_idx").on(t.campaignId, t.organId, t.orgMemberId, t.status, t.inicioMundoMs, t.fimMundoMs),
  index("public_organ_shift_exception_range_idx").on(t.campaignId, t.organId, t.status, t.inicioMundoMs, t.fimMundoMs),
  check("public_organ_shift_exception_range_check", sql`inicio_mundo_ms < fim_mundo_ms`),
  check("public_organ_shift_exception_type_check", sql`tipo IN ('afastamento','indisponivel')`),
]);

export const publicOrganDispatchRules = sqliteTable("public_organ_dispatch_rules", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  organId: text("organ_id").notNull().references(() => publicOrgans.id, { onDelete: "cascade" }),
  occurrenceType: text("occurrence_type").notNull(),
  mission: text("mission").notNull().default("resposta_inicial"),
  // Arrays explícitos de cargos, tipos de viatura/equipamento e modalidades.
  // [] não significa "qualquer": a validação do serviço bloqueia regra incompleta.
  requiredCargos: text("required_cargos", { mode: "json" }).notNull().default([]),
  requiredVehicleKinds: text("required_vehicle_kinds", { mode: "json" }).notNull().default([]),
  requiredEquipmentKinds: text("required_equipment_kinds", { mode: "json" }).notNull().default([]),
  allowedTransportModes: text("allowed_transport_modes", { mode: "json" }).notNull().default([]),
  priorityBase: integer("priority_base").notNull().default(50),
  status: text("status").notNull().default("ativo"), // ativo|desativado
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("public_organ_dispatch_rule_unique_idx").on(t.campaignId, t.organId, t.occurrenceType, t.mission),
  index("public_organ_dispatch_rule_active_idx").on(t.campaignId, t.occurrenceType, t.status),
  check("public_organ_dispatch_rule_priority_check", sql`priority_base >= 1 AND priority_base <= 100`),
]);

export const publicOrganResources = sqliteTable("public_organ_resources", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  organId: text("organ_id").notNull().references(() => publicOrgans.id, { onDelete: "cascade" }),
  // resource_id aponta para vehicles, equipment_entries ou inventory_entries.
  // O serviço valida a existência e titularidade real da linha referenciada.
  resourceType: text("resource_type").notNull(), // veiculo|equipamento|inventario
  resourceId: text("resource_id").notNull(),
  assignedOrgMemberId: text("assigned_org_member_id").references(() => orgMembers.id, { onDelete: "set null" }),
  status: text("status").notNull().default("disponivel"), // disponivel|indisponivel|arquivado
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("public_organ_resource_unique_idx").on(t.campaignId, t.resourceType, t.resourceId),
  index("public_organ_resource_available_idx").on(t.campaignId, t.organId, t.status, t.resourceType),
  check("public_organ_resource_type_check", sql`resource_type IN ('veiculo','equipamento','inventario')`),
]);

// POL-2B: despacho oficial por ocorrência, com reservas transacionais.
// sourceId é referência fraca a incidents.id ou emergency_calls.id (um dos dois).
export const publicPoliceDispatches = sqliteTable("public_police_dispatches", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  organId: text("organ_id").references(() => publicOrgans.id, { onDelete: "set null" }),
  sourceType: text("source_type").notNull(), // incidente|emergencia
  sourceId: text("source_id").notNull(),
  occurrenceType: text("occurrence_type").notNull(),
  mission: text("mission").notNull(),
  placeId: text("place_id").notNull(),
  priority: integer("priority"),
  // pendente|despachado|em_transito|em_cena|cancelado|concluido
  status: text("status").notNull().default("pendente"),
  motivoPendente: text("motivo_pendente"),
  abertoMundoMs: integer("aberto_mundo_ms").notNull(),
  despachadoMundoMs: integer("despachado_mundo_ms"),
  chegadaMundoMs: integer("chegada_mundo_ms"),
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("public_police_dispatch_source_unique_idx")
    .on(t.campaignId, t.sourceType, t.sourceId, t.mission),
  index("public_police_dispatch_status_priority_idx")
    .on(t.campaignId, t.status, t.priority, t.abertoMundoMs, t.id),
  index("public_police_dispatch_organ_status_idx")
    .on(t.campaignId, t.organId, t.status),
  check("public_police_dispatch_source_type_check", sql`source_type IN ('incidente','emergencia')`),
  check("public_police_dispatch_priority_check", sql`priority IS NULL OR (priority >= 1 AND priority <= 100)`),
  check("public_police_dispatch_status_check", sql`status IN ('pendente','despachado','em_transito','em_cena','cancelado','concluido')`),
]);

export const publicPoliceDispatchMembers = sqliteTable("public_police_dispatch_members", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  dispatchId: text("dispatch_id").notNull().references(() => publicPoliceDispatches.id, { onDelete: "cascade" }),
  organId: text("organ_id").notNull().references(() => publicOrgans.id, { onDelete: "cascade" }),
  orgMemberId: text("org_member_id").notNull().references(() => orgMembers.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  origemPlaceId: text("origem_place_id"),
  placeIds: text("place_ids", { mode: "json" }).notNull().default([]),
  routeIds: text("route_ids", { mode: "json" }).notNull().default([]),
  // reservado|em_transito|em_cena|liberado|cancelado
  status: text("status").notNull().default("reservado"),
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("public_police_dispatch_member_unique_idx").on(t.dispatchId, t.orgMemberId),
  uniqueIndex("public_police_dispatch_member_active_idx").on(t.campaignId, t.orgMemberId)
    .where(sql`status IN ('reservado','em_transito','em_cena')`),
  index("public_police_dispatch_member_dispatch_idx").on(t.campaignId, t.dispatchId, t.status),
  index("public_police_dispatch_member_character_idx").on(t.campaignId, t.characterId, t.status),
  check("public_police_dispatch_member_status_check", sql`status IN ('reservado','em_transito','em_cena','liberado','cancelado')`),
]);

export const publicPoliceDispatchResources = sqliteTable("public_police_dispatch_resources", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  dispatchId: text("dispatch_id").notNull().references(() => publicPoliceDispatches.id, { onDelete: "cascade" }),
  organResourceId: text("organ_resource_id").notNull().references(() => publicOrganResources.id, { onDelete: "cascade" }),
  resourceType: text("resource_type").notNull(),
  resourceId: text("resource_id").notNull(),
  // reservado|liberado|cancelado
  status: text("status").notNull().default("reservado"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("public_police_dispatch_resource_unique_idx").on(t.dispatchId, t.organResourceId),
  uniqueIndex("public_police_dispatch_resource_active_idx").on(t.campaignId, t.resourceType, t.resourceId)
    .where(sql`status = 'reservado'`),
  index("public_police_dispatch_resource_dispatch_idx").on(t.campaignId, t.dispatchId, t.status),
  check("public_police_dispatch_resource_type_check", sql`resource_type IN ('veiculo','equipamento','inventario')`),
  check("public_police_dispatch_resource_status_check", sql`status IN ('reservado','liberado','cancelado')`),
]);

// Avaliações de mandato/cargo (1.1.3 F5b-A, #411 — contrato TG v2
// `7298291059` + GO parcial Dono `7298456382`). APPEND-ONLY: triggers
// `org_avalacoes_no_update`/`org_avalacoes_no_delete` na migration 0068
// leem o MESMO trilha_controle.bypass da #435 — restore funciona via
// comBypassTrilha sem código extra; UPDATE sempre aborta. avaliadorId =
// user do ator (sempre); characterId = avaliador NPC declarado
// (opcional). Desempenho é
// INTERNO: evento civil orgao.avaliar classifica 'restrita' fail-closed.
// SOC-1 (#607): filiação, função, autoridade, conhecimento e evidência são fatos separados.
// Nenhum emprego, cargo, papel ou vínculo empresarial concede acesso narrativo.
export const factions = sqliteTable("factions", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  category: text("category"),
  description: text("description"),
  discoveryScope: text("discovery_scope").notNull().default("concedida"),
  status: text("status").notNull().default("ativa"),
  companyId: text("company_id").references(() => companies.id, { onDelete: "set null" }),
  createdByMembershipId: text("created_by_membership_id").references(() => memberships.id, { onDelete: "set null" }),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  check("factions_discovery_scope_check", sql`discovery_scope IN ('campanha','concedida')`),
  check("factions_status_check", sql`status IN ('ativa','arquivada')`),
  index("factions_campaign_status_id_idx").on(t.campaignId, t.status, t.id),
  index("factions_company_idx").on(t.campaignId, t.companyId),
  uniqueIndex("factions_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
]);

export const factionMembers = sqliteTable("faction_members", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  factionId: text("faction_id").notNull().references(() => factions.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  affiliation: text("affiliation").notNull().default("membro"),
  functionKey: text("function_key"),
  authorityKey: text("authority_key"),
  status: text("status").notNull().default("ativo"),
  createdByMembershipId: text("created_by_membership_id").references(() => memberships.id, { onDelete: "set null" }),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  check("faction_members_status_check", sql`status IN ('ativo','suspenso','encerrado')`),
  uniqueIndex("faction_members_active_idx").on(t.factionId, t.characterId).where(sql`status = 'ativo'`),
  uniqueIndex("faction_members_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("faction_members_campaign_faction_status_idx").on(t.campaignId, t.factionId, t.status, t.characterId),
  index("faction_members_character_idx").on(t.characterId),
]);

export const factionKnowledge = sqliteTable("faction_knowledge", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  factionId: text("faction_id").notNull().references(() => factions.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  label: text("label").notNull(),
  content: text("content").notNull(),
  accessScope: text("access_scope").notNull().default("concedida"),
  status: text("status").notNull().default("ativo"),
  createdByMembershipId: text("created_by_membership_id").references(() => memberships.id, { onDelete: "set null" }),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  check("faction_knowledge_scope_check", sql`access_scope IN ('campanha','concedida')`),
  check("faction_knowledge_status_check", sql`status IN ('ativo','arquivado')`),
  uniqueIndex("faction_knowledge_faction_key_idx").on(t.campaignId, t.factionId, t.key),
  uniqueIndex("faction_knowledge_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("faction_knowledge_faction_status_idx").on(t.campaignId, t.factionId, t.status),
]);


export const factionDossiers = sqliteTable("faction_dossiers", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  factionId: text("faction_id").notNull().references(() => factions.id, { onDelete: "cascade" }),
  targetCharacterId: text("target_character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  knowledgeId: text("knowledge_id").notNull().references(() => factionKnowledge.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("pista"),
  statusBeforeConfirmation: text("status_before_confirmation"),
  confirmationBasis: text("confirmation_basis"),
  confirmedByMembershipId: text("confirmed_by_membership_id").references(() => memberships.id, { onDelete: "set null" }),
  confirmationReason: text("confirmation_reason"),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  check("faction_dossiers_status_check", sql.raw("status IN ('pista','suspeito','sob_vigilancia','identificado','sobrenatural_confirmado','captura_planejada','captura_em_tentativa','capturado','perdido','abortado','escapou','resgatado','libertado','transferido')")),
  check("faction_dossiers_previous_status_check", sql.raw("status_before_confirmation IS NULL OR status_before_confirmation IN ('pista','suspeito','sob_vigilancia','identificado')")),
  check("faction_dossiers_confirmation_basis_check", sql.raw("confirmation_basis IS NULL OR confirmation_basis IN ('duas_fontes_independentes','evidencia_direta_inequivoca')")),
  uniqueIndex("faction_dossiers_target_idx").on(t.campaignId, t.factionId, t.targetCharacterId),
  uniqueIndex("faction_dossiers_request_idx").on(t.campaignId, t.requestId).where(sql.raw("request_id IS NOT NULL")),
  index("faction_dossiers_status_idx").on(t.campaignId, t.factionId, t.status, t.updatedAt),
]);

export const factionAccessGrants = sqliteTable("faction_access_grants", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  factionId: text("faction_id").notNull().references(() => factions.id, { onDelete: "cascade" }),
  factionMemberId: text("faction_member_id").notNull().references(() => factionMembers.id, { onDelete: "cascade" }),
  targetType: text("target_type").notNull(),
  targetId: text("target_id").notNull(),
  status: text("status").notNull().default("ativa"),
  reason: text("reason"),
  revokedReason: text("revoked_reason"),
  grantedByMembershipId: text("granted_by_membership_id").references(() => memberships.id, { onDelete: "set null" }),
  revokedByMembershipId: text("revoked_by_membership_id").references(() => memberships.id, { onDelete: "set null" }),
  grantedAt: integer("granted_at", { mode: "timestamp_ms" }).notNull(),
  revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
}, (t) => [
  check("faction_access_target_check", sql`(target_type='existencia' AND target_id='__existencia__') OR (target_type='conhecimento' AND target_id<>'__existencia__')`),
  check("faction_access_status_check", sql`status IN ('ativa','revogada')`),
  uniqueIndex("faction_access_grants_active_idx").on(t.factionMemberId, t.targetType, t.targetId).where(sql`status = 'ativa'`),
  uniqueIndex("faction_access_grants_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("faction_access_grants_faction_idx").on(t.campaignId, t.factionId),
  index("faction_access_grants_member_idx").on(t.campaignId, t.factionMemberId, t.status),
]);

export const factionEvidence = sqliteTable("faction_evidence", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  factionId: text("faction_id").notNull().references(() => factions.id, { onDelete: "cascade" }),
  knowledgeId: text("knowledge_id").notNull().references(() => factionKnowledge.id, { onDelete: "cascade" }),
  sourceType: text("source_type").notNull(),
  sourceId: text("source_id"),
  originId: text("origin_id"),
  classification: text("classification").notNull().default("indireta"),
  nature: text("nature").notNull().default("indireta"),
  dossierId: text("dossier_id").references(() => factionDossiers.id, { onDelete: "set null" }),
  parentEvidenceId: text("parent_evidence_id"),
  observedAtWorldMs: integer("observed_at_world_ms"),
  locationId: text("location_id"),
  method: text("method"),
  context: text("context"),
  integrityStatus: text("integrity_status").notNull().default("integra"),
  adjudicatedByMembershipId: text("adjudicated_by_membership_id").references(() => memberships.id, { onDelete: "set null" }),
  adjudicationReason: text("adjudication_reason"),
  summary: text("summary").notNull(),
  confidence: text("confidence").notNull().default("duvidosa"),
  recordedByMembershipId: text("recorded_by_membership_id").references(() => memberships.id, { onDelete: "set null" }),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  recordedAt: integer("recorded_at", { mode: "timestamp_ms" }).notNull(),
}, (t) => [
  check("faction_evidence_source_check", sql`source_type IN ('manual','npc_memoria','publicacao','audit_log','world_place','character','external_url')`),
  check("faction_evidence_confidence_check", sql`confidence IN ('certeza','provavel','duvidosa')`),
  check("faction_evidence_classification_check", sql.raw("classification IN ('direta','indireta','testemunhal','documental','derivada')")),
  check("faction_evidence_nature_check", sql.raw("nature IN ('direta','indireta')")),
  check("faction_evidence_integrity_check", sql.raw("integrity_status IN ('integra','contestada','cadeia_comprometida')")),
  uniqueIndex("faction_evidence_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("faction_evidence_knowledge_idx").on(t.campaignId, t.factionId, t.knowledgeId, t.recordedAt, t.id),
  index("faction_evidence_dossier_idx").on(t.campaignId, t.factionId, t.dossierId, t.recordedAt, t.id),
  index("faction_evidence_origin_idx").on(t.campaignId, t.factionId, t.dossierId, t.originId),
]);

export const factionDossierEvents = sqliteTable("faction_dossier_events", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  factionId: text("faction_id").notNull().references(() => factions.id, { onDelete: "cascade" }),
  dossierId: text("dossier_id").notNull().references(() => factionDossiers.id, { onDelete: "cascade" }),
  evidenceId: text("evidence_id").references(() => factionEvidence.id, { onDelete: "set null" }),
  eventType: text("event_type").notNull(),
  previousStatus: text("previous_status"),
  nextStatus: text("next_status"),
  reason: text("reason").notNull(),
  actorMembershipId: text("actor_membership_id").references(() => memberships.id, { onDelete: "set null" }),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
}, (t) => [
  check("faction_dossier_events_type_check", sql.raw("event_type IN ('dossie_criado','estado_alterado','confirmacao_concedida','confirmacao_retirada','evidencia_registrada','evidencia_contestada','cadeia_comprometida','cadeia_revalidada')")),
  uniqueIndex("faction_dossier_events_request_idx").on(t.campaignId, t.requestId).where(sql.raw("request_id IS NOT NULL")),
  index("faction_dossier_events_dossier_idx").on(t.campaignId, t.factionId, t.dossierId, t.createdAt, t.id),
  index("faction_dossier_events_evidence_idx").on(t.campaignId, t.evidenceId, t.createdAt),
]);


// EXP-1: os dados da instalação são separados da fachada, do emprego e do conhecimento.
export const experimentalInstallations = sqliteTable("experimental_installations", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  factionId: text("faction_id").notNull().references(() => factions.id, { onDelete: "cascade" }),
  propertyId: text("property_id").notNull().references(() => properties.id, { onDelete: "restrict" }),
  companyId: text("company_id").references(() => companies.id, { onDelete: "set null" }),
  codename: text("codename").notNull(),
  purpose: text("purpose").notNull(),
  category: text("category"),
  status: text("status").notNull().default("configurada"),
  secrecy: text("secrecy").notNull().default("restrita"),
  notes: text("notes"),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdByMembershipId: text("created_by_membership_id").references(() => memberships.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  check("experimental_installations_status_check", sql`status IN ('configurada','ativa','suspensa','encerrada')`),
  check("experimental_installations_secrecy_check", sql`secrecy IN ('restrita','sigilosa','compartimentada')`),
  uniqueIndex("experimental_installations_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("experimental_installations_campaign_status_idx").on(t.campaignId, t.status, t.id),
  index("experimental_installations_faction_idx").on(t.campaignId, t.factionId),
  index("experimental_installations_property_idx").on(t.campaignId, t.propertyId),
]);

export const experimentalInstallationStaff = sqliteTable("experimental_installation_staff", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  installationId: text("installation_id").notNull().references(() => experimentalInstallations.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  employmentId: text("employment_id").references(() => employments.id, { onDelete: "set null" }),
  factionMemberId: text("faction_member_id").references(() => factionMembers.id, { onDelete: "set null" }),
  functionKey: text("function_key"),
  status: text("status").notNull().default("ativo"),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  addedByMembershipId: text("added_by_membership_id").references(() => memberships.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  check("experimental_installation_staff_status_check", sql`status IN ('ativo','suspenso','encerrado')`),
  uniqueIndex("experimental_installation_staff_active_idx").on(t.installationId, t.characterId).where(sql`status = 'ativo'`),
  uniqueIndex("experimental_installation_staff_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("experimental_installation_staff_installation_idx").on(t.campaignId, t.installationId, t.status),
  index("experimental_installation_staff_character_idx").on(t.campaignId, t.characterId),
]);

export const experimentalInstallationAccess = sqliteTable("experimental_installation_access", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  installationId: text("installation_id").notNull().references(() => experimentalInstallations.id, { onDelete: "cascade" }),
  staffId: text("staff_id").notNull().references(() => experimentalInstallationStaff.id, { onDelete: "cascade" }),
  scope: text("scope").notNull(),
  targetId: text("target_id").notNull().default("__all__"),
  status: text("status").notNull().default("ativa"),
  reason: text("reason"),
  grantedByMembershipId: text("granted_by_membership_id").references(() => memberships.id, { onDelete: "set null" }),
  revokedByMembershipId: text("revoked_by_membership_id").references(() => memberships.id, { onDelete: "set null" }),
  grantedAt: integer("granted_at", { mode: "timestamp_ms" }).notNull(),
  revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
}, (t) => [
  check("experimental_installation_access_scope_check", sql`scope IN ('existencia','localizacao','tarefa','equipe','recursos','finalidade','sujeitos')`),
  check("experimental_installation_access_status_check", sql`status IN ('ativa','revogada')`),
  check("experimental_installation_access_target_check", sql`(scope = 'existencia' AND target_id = '__existencia__') OR (scope = 'tarefa') OR (scope IN ('localizacao','equipe','recursos','finalidade','sujeitos') AND target_id = '__all__')`),
  uniqueIndex("experimental_installation_access_active_idx").on(t.staffId, t.scope, t.targetId).where(sql`status = 'ativa'`),
  index("experimental_installation_access_installation_idx").on(t.campaignId, t.installationId, t.status),
  index("experimental_installation_access_staff_idx").on(t.campaignId, t.staffId, t.status),
]);

export const experimentalInstallationTasks = sqliteTable("experimental_installation_tasks", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  installationId: text("installation_id").notNull().references(() => experimentalInstallations.id, { onDelete: "cascade" }),
  assignedStaffId: text("assigned_staff_id").references(() => experimentalInstallationStaff.id, { onDelete: "set null" }),
  title: text("title").notNull(),
  instructions: text("instructions").notNull(),
  status: text("status").notNull().default("pendente"),
  priority: integer("priority").notNull().default(0),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdByMembershipId: text("created_by_membership_id").references(() => memberships.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  check("experimental_installation_tasks_status_check", sql`status IN ('pendente','em_andamento','concluida','cancelada','bloqueada')`),
  uniqueIndex("experimental_installation_tasks_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("experimental_installation_tasks_installation_idx").on(t.campaignId, t.installationId, t.status, t.id),
  index("experimental_installation_tasks_staff_idx").on(t.assignedStaffId, t.status),
]);

export const experimentalInstallationAssets = sqliteTable("experimental_installation_assets", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  installationId: text("installation_id").notNull().references(() => experimentalInstallations.id, { onDelete: "cascade" }),
  resourceType: text("resource_type").notNull(),
  resourceId: text("resource_id").notNull(),
  status: text("status").notNull().default("vinculado"),
  notes: text("notes"),
  linkedByMembershipId: text("linked_by_membership_id").references(() => memberships.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [
  check("experimental_installation_assets_type_check", sql`resource_type IN ('vehicle','inventory','equipment','money_transaction')`),
  check("experimental_installation_assets_status_check", sql`status IN ('vinculado','removido')`),
  uniqueIndex("experimental_installation_assets_resource_idx").on(t.installationId, t.resourceType, t.resourceId),
  index("experimental_installation_assets_installation_idx").on(t.campaignId, t.installationId, t.status),
]);

export const experimentalInstallationSubjects = sqliteTable("experimental_installation_subjects", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  installationId: text("installation_id").notNull().references(() => experimentalInstallations.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  relation: text("relation").notNull(),
  status: text("status").notNull().default("ativo"),
  notes: text("notes"),
  recordedByMembershipId: text("recorded_by_membership_id").references(() => memberships.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  check("experimental_installation_subjects_relation_check", sql`relation IN ('observado','retido','em_estudo','liberado','transferido')`),
  check("experimental_installation_subjects_status_check", sql`status IN ('ativo','encerrado')`),
  uniqueIndex("experimental_installation_subjects_active_idx").on(t.installationId, t.characterId).where(sql`status = 'ativo'`),
  index("experimental_installation_subjects_installation_idx").on(t.campaignId, t.installationId, t.status),
]);

export const orgMemberAvaliacoes = sqliteTable("org_member_avaliacoes", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  organId: text("organ_id").notNull().references(() => publicOrgans.id, { onDelete: "cascade" }),
  memberId: text("member_id").notNull().references(() => orgMembers.id, { onDelete: "cascade" }),
  avaliadoEm: integer("avaliado_em", { mode: "timestamp_ms" }).notNull(),
  periodo: text("periodo").notNull(),
  resultado: text("resultado").notNull(), // insuficiente|adequada|destaque
  justificativa: text("justificativa").notNull(),
  avaliadorId: text("avaliador_id").references(() => users.id, { onDelete: "set null" }), // user do ator — sempre preenchido
  characterId: text("character_id").references(() => characters.id, { onDelete: "set null" }), // avaliador NPC declarado — opcional MVP
  createdAt: createdAt(),
}, (t) => [
  index("org_avalacoes_member_idx").on(t.organId, t.memberId),
  index("org_avalacoes_campaign_idx").on(t.campaignId),
]);

// Motor de Procedimentos Públicos Comuns (1.1.3 fatia F5a, #411 —
// contrato TG v1.2 `7264334383` + adendo v1.2.1 `7272511934`, GO Dono
// `7278526383`): `procedures` = serviço oferecido pelo órgão (catálogo,
// sem trilha civil); `procedure_requests` = protocolo do cidadão/NPC.
// Trilha ÚNICA = civil_registry_events (7 verbos procedimento.*,
// entidade='procedure_request') — PROIBIDA tabela procedure_events ou
// coluna paralela de histórico. Taxa registra pendente sem ledger (F6).
export const procedures = sqliteTable("procedures", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  organId: text("organ_id").notNull().references(() => publicOrgans.id, { onDelete: "cascade" }),
  tipo: text("tipo").notNull(), // certidao|registro|licenca|atendimento|outro (livre)
  nome: text("nome").notNull(),
  descricao: text("descricao"),
  requisitos: text("requisitos", { mode: "json" }).notNull().default([]), // [{campo,rotulo,restrito?}]
  taxaCents: integer("taxa_cents").notNull().default(0),
  prazoDias: integer("prazo_dias"), // declarado, nunca simulado
  status: text("status").notNull().default("ativo"), // ativo|suspenso|extinto
  data: text("data", { mode: "json" }).notNull().default({}), // cargosAceitos[], presencial…
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("procedures_campaign_idx").on(t.campaignId),
  index("procedures_organ_idx").on(t.organId),
]);

export const procedureRequests = sqliteTable("procedure_requests", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  procedureId: text("procedure_id").notNull().references(() => procedures.id, { onDelete: "cascade" }),
  // Desnormalizado do procedures.organId — escopo do funcionário e dos
  // eventos civil (organ_id obrigatório) sem join extra.
  organId: text("organ_id").notNull().references(() => publicOrgans.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  // NULL = requerente NPC puro (sem conta); vínculo usuário quando há.
  membershipId: text("membership_id").references(() => memberships.id, { onDelete: "set null" }),
  // protocolo|triagem|em_analise|aguardando_complemento|deferido|
  // indeferido|cancelado|recurso — 'recurso' marca a sub-instância.
  status: text("status").notNull().default("protocolo"),
  protocolo: text("protocolo").notNull(), // AAAA-NNNN sequencial por (campanha, órgão, ano)
  dados: text("dados", { mode: "json" }).notNull().default({}), // respostas do requerente — sigilo por papel
  resultado: text("resultado", { mode: "json" }), // deferido: documento/efeito; indeferido: motivo
  taxaCents: integer("taxa_cents").notNull().default(0), // snapshot da taxa vigente na abertura
  taxaStatus: text("taxa_status").notNull().default("pendente"), // pendente|isenta — NUNCA ledger em F5a
  decididoPor: text("decidido_por").references(() => users.id, { onDelete: "set null" }), // NULL = NPC designado
  decididoEm: integer("decidido_em", { mode: "timestamp_ms" }),
  motivo: text("motivo"), // motivo de indeferimento/devolução/recurso/anulação
  recursoDe: text("recurso_de"), // self-ref ao pedido contestado (soft, mesmo padrão da trilha)
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("proc_req_protocolo_idx").on(t.campaignId, t.organId, t.protocolo),
  // Anti-duplicidade (contrato v1.1 §8): 1 pedido em andamento por
  // (procedureId, characterId); deferido/indeferido/cancelado liberam.
  uniqueIndex("proc_req_andamento_idx").on(t.procedureId, t.characterId)
    .where(sql`status IN ('protocolo','triagem','em_analise','aguardando_complemento','recurso')`),
  index("proc_req_campaign_idx").on(t.campaignId, t.status),
  index("proc_req_procedure_idx").on(t.procedureId),
  index("proc_req_character_idx").on(t.characterId),
  index("proc_req_organ_idx").on(t.organId, t.status),
]);

// NAV 2b/13b (#411, contrato TG rev3.1 `7299170814`): lugares do mundo.
// Visibilidade UNIVERSAL na campanha — `acesso` rege a regra de entrada
// (livre|condicionado|restrito), nunca esconde o lugar. `data` é
// mestre-only; `acessoRegra` é coluna dedicada pública (saiu de `data`
// no adendo N2). parentId self-ref SEM FK (ciclo/profundidade validados
// na tx; restore insere antes dos filhos). organId/shopId/mapaFileId são
// referências fracas validadas por aplicação (mesma campanha).
// Catálogo tipado de lugares/estabelecimentos (#286 A1, contrato TG
// 7336686931): seed GLOBAL canônico — não campaign-scoped no MVP.
// id INTEGER explícito no seed → referências estáveis entre ambientes.
// classe: auto (base mínima) | porte (por porte/região) | mestre
// (configurável) | ctx (contextual/regulado). ativo=0 = resolúvel por
// id mas fora da listagem padrão (ambíguos/contextuais sensíveis).
export const placeTypes = sqliteTable("place_types", {
  id: integer("id").primaryKey(),
  slug: text("slug").notNull(),
  nome: text("nome").notNull(),
  categoria: text("categoria").notNull(), // 14 categorias da matriz 7336653033
  classe: text("classe").notNull(), // auto|porte|mestre|ctx
  porteMin: integer("porte_min").notNull().default(0),
  sistemas: text("sistemas", { mode: "json" }).notNull().default([]),
  dependencias: text("dependencias", { mode: "json" }).notNull().default([]),
  restricoes: text("restricoes", { mode: "json" }).notNull().default([]),
  horariosTemplate: text("horarios_template", { mode: "json" }),
  capacidade: integer("capacidade"),
  ativo: integer("ativo", { mode: "boolean" }).notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("place_types_slug_idx").on(t.slug),
  index("place_types_categoria_idx").on(t.categoria),
  check("place_types_classe_check", sql`${t.classe} in ('auto','porte','mestre','ctx')`),
]);

export const worldPlaces = sqliteTable("world_places", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  nome: text("nome").notNull(),
  tipo: text("tipo").notNull(), // orgao|poi|residencia|comercio|predio|unidade|estrada|... (texto livre)
  placeTypeId: integer("place_type_id").references(() => placeTypes.id, { onDelete: "set null" }),
  organId: text("organ_id"), // ref fraca → public_organs.id
  shopId: text("shop_id"), // ref fraca → shops.id
  territoryId: text("territory_id").references(() => territories.id, { onDelete: "set null" }),
  parentId: text("parent_id"), // ref fraca self → world_places.id (sem FK: ciclo na tx)
  acesso: text("acesso").notNull().default("livre"), // livre|condicionado|restrito
  acessoRegra: text("acesso_regra"), // pública; obrigatória iff acesso=condicionado
  posX: real("pos_x"), // [0,1] ou ambas null
  posY: real("pos_y"),
  mapaFileId: text("mapa_file_id"), // ref fraca → files.id; projeção via arquivoVisivel
  data: text("data", { mode: "json" }).notNull().default({}), // notas internas — mestre-only
  arquivado: integer("arquivado", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("world_places_campaign_idx").on(t.campaignId),
  index("world_places_campaign_archive_created_idx").on(t.campaignId, t.arquivado, t.createdAt, t.id),
  index("world_places_campaign_created_idx").on(t.campaignId, t.createdAt, t.id),
  index("world_places_campaign_archive_map_created_idx").on(t.campaignId, t.arquivado, t.mapaFileId, t.createdAt, t.id),
  index("world_places_campaign_archive_pos_created_idx").on(t.campaignId, t.arquivado, t.posX, t.createdAt, t.id),
  index("world_places_parent_idx").on(t.parentId),
  index("world_places_territory_idx").on(t.territoryId),
  index("world_places_tipo_idx").on(t.tipo),
  index("world_places_place_type_idx").on(t.placeTypeId),
]);

// Grafo físico N-MAPA-3 (#522): arestas explícitas entre lugares.
 // Geometria é apresentação (nunca conectividade); transit_routes segue
 // separado para transporte público programado (C-T2). Refs de endpoints
 // e arquivo são fracas e validadas na camada de aplicação/mesma campanha.
export const worldRoutes = sqliteTable("world_routes", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  origemPlaceId: text("origem_place_id").notNull(),
  destinoPlaceId: text("destino_place_id").notNull(),
  tipo: text("tipo").notNull(), // rua|calcada|trilha|ponte|tunel|escada|passagem|outro
  sentido: text("sentido").notNull().default("bidirecional"), // bidirecional|origem_para_destino|destino_para_origem
  acesso: text("acesso").notNull().default("livre"), // livre|condicionado|restrito
  acessoRegra: text("acesso_regra"),
  visibilidade: text("visibilidade").notNull().default("publica"), // publica|mestre
  mapaFileId: text("mapa_file_id"), // ref fraca → files.id
  distanciaMetros: integer("distancia_metros"), // medida física informada pelo Mestre; null = desconhecida
  geometria: text("geometria", { mode: "json" }).notNull().default([]), // pontos normalizados {x,y}; só renderização
  arquivado: integer("arquivado", { mode: "boolean" }).notNull().default(false),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("world_routes_campaign_archive_idx").on(t.campaignId, t.arquivado),
  index("world_routes_campaign_archive_id_idx").on(t.campaignId, t.arquivado, t.id),
  index("world_routes_origin_active_idx").on(t.campaignId, t.origemPlaceId, t.arquivado),
  index("world_routes_dest_active_idx").on(t.campaignId, t.destinoPlaceId, t.arquivado),
  uniqueIndex("world_routes_request_idx").on(t.campaignId, t.requestId)
    .where(sql`request_id IS NOT NULL`),
]);

// N-MAPA-4: marcadores são anotações diegéticas do mapa, com ciclo de
// vida e visibilidade próprios. Os vínculos nunca alteram a entidade de origem.
export const mapMarkers = sqliteTable("map_markers", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  tipo: text("tipo", { enum: ["pista", "evidencia", "objeto", "cadaver", "testemunha", "esconderijo", "ocorrencia"] }).notNull(),
  titulo: text("titulo").notNull(),
  descricao: text("descricao").notNull().default(""),
  placeId: text("place_id"), // vínculo fraco: mantém o marcador se o lugar for excluído
  deathOccurrenceId: text("death_occurrence_id"), // vínculo fraco; somente administrativo
  posX: real("pos_x"),
  posY: real("pos_y"),
  visibilidade: text("visibilidade", { enum: ["mestre", "descoberta", "publica"] }).notNull().default("mestre"),
  descobertoPor: text("descoberto_por", { mode: "json" }).$type<string[]>().notNull().default([]),
  arquivado: integer("arquivado", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("map_markers_campaign_idx").on(t.campaignId, t.id),
]);

// Deslocamentos físicos (#411): pedido → decisão do mestre → conclusão
// grava characters.current_place_id na MESMA tx. 1 pedido ativo por
// personagem (índice parcial). `data` guarda snapshot acessoDestino,
// contexto de condução e motivo — nunca projetado cru p/ jogador.
// testeConducaoId UNIQUE parcial: o mesmo teste D10 não vincula dois
// pedidos; interrompido RETÉM o vínculo (só revogar limpa — N5b).
export const travelRequests = sqliteTable("travel_requests", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  fromPlaceId: text("from_place_id").references(() => worldPlaces.id, { onDelete: "set null" }),
  toPlaceId: text("to_place_id").notNull().references(() => worldPlaces.id, { onDelete: "restrict" }),
  modo: text("modo").notNull(), // caminhada|veiculo_proprio|transporte_publico
  vehicleId: text("vehicle_id").references(() => vehicles.id, { onDelete: "set null" }),
  // pendente|autorizado|em_andamento|concluido|indeferido|interrompido|cancelado
  status: text("status").notNull().default("pendente"),
  solicitadoPor: text("solicitado_por").notNull().references(() => users.id),
  decididoPor: text("decidido_por").references(() => users.id, { onDelete: "set null" }),
  motivo: text("motivo"),
  data: text("data", { mode: "json" }).notNull().default({}), // acessoDestino snapshot, contexto, conducao
  requestId: text("request_id"), // idempotência N4 (com payloadHash)
  payloadHash: text("payload_hash"),
  testeConducaoId: text("teste_conducao_id").references(() => tests.id, { onDelete: "set null" }),
  // nao_exigida|exigida_pendente|teste_vinculado (tabela N5 rev3.1)
  conducaoEstado: text("conducao_estado").notNull().default("nao_exigida"),
  concluidoEm: integer("concluido_em", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("travel_req_campaign_idx").on(t.campaignId, t.status),
  index("travel_req_character_idx").on(t.characterId),
  uniqueIndex("travel_req_idem_idx").on(t.campaignId, t.requestId),
  uniqueIndex("travel_req_ativo_idx").on(t.characterId)
    .where(sql`status IN ('pendente','autorizado','em_andamento')`),
  uniqueIndex("travel_req_teste_idx").on(t.testeConducaoId)
    .where(sql`teste_conducao_id IS NOT NULL`),
]);

// ---------- P2 civil/território/imóveis (1.1.3, GO Dono 7333984114, contrato TG 7333843506, migration 0073) ----------
// Imóvel: registro público territorial, titularidade XOR personagem/empresa,
// locação manual (sem recorrência automática nesta fatia). Pagamento de
// compra/aluguel NÃO acopla — perna money_transactions kind='imovel_*' à parte.
export const properties = sqliteTable("properties", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  // Refs FRACAS validadas na aplicação (mesma campanha; place/território
  // existente, place arquivado rejeita) — SEM FK física, lição 0071/restore DAG.
  territoryId: text("territory_id"),
  worldPlaceId: text("world_place_id"),
  tipo: text("tipo").notNull(), // casa|apartamento|terreno|comercial|rural|outro
  descricao: text("descricao"),
  enderecoLivre: text("endereco_livre"),
  valorCents: integer("valor_cents"), // mercado; NULL = não declarado
  // Titular: exatamente um de characterId/companyId (CHECK no DDL).
  characterId: text("character_id").references(() => characters.id, { onDelete: "cascade" }),
  companyId: text("company_id").references(() => companies.id, { onDelete: "cascade" }),
  occupantCharacterId: text("occupant_character_id").references(() => characters.id, { onDelete: "set null" }),
  aluguelCents: integer("aluguel_cents"),
  aluguelPeriodicidade: text("aluguel_periodicidade"), // mensal|semanal|anual|unico — NULL sem locação
  // disponivel|ocupado|alugado — 'ocupado' inalcançável nesta fatia
  // (sem rota de morador; occupant só é locatário).
  status: text("status").notNull().default("disponivel"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  check("properties_titular_unico", sql`(character_id IS NOT NULL) + (company_id IS NOT NULL) = 1`),
  index("properties_campaign_idx").on(t.campaignId, t.status),
  index("properties_territory_idx").on(t.campaignId, t.territoryId),
]);

// Idempotência por OPERAÇÃO (TG 7335234514, adjudicação INTER
// 7334642114): requestId+payloadHash por (campanha, requestId) cobre
// create E mutações — o slot único na linha de properties só lembrava
// a última mutação e replay de operação superada re-executava.
// property_id é ref FRACA (imóvel pode ser descartado no restore).
export const propertyRequests = sqliteTable("property_requests", {
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  requestId: text("request_id").notNull(),
  propertyId: text("property_id").notNull(), // ref fraca → properties.id
  op: text("op").notNull(), // registrar|transferir|locar|desocupar
  payloadHash: text("payload_hash").notNull(),
  createdAt: createdAt(),
}, (t) => [
  primaryKey({ columns: [t.campaignId, t.requestId] }),
]);

// ---------- B+C produção unificada (#286, contrato-BC + adjudicação) ----------
// Um primitivo insumo→produto para rural/industrial/artesanal —
// diferenças são dados (domain+JSONs), nunca código paralelo.
// Tempo 100% ms de mundo; inputs consumidos atomicamente na criação;
// conclusão SÓ no hook do relógio; cancel em fila reembolsa, em
// producao é irreversível (override mestre perde inputs, auditado).

// Receita campal-scoped. slug UNIQUE por campanha; inputs/outputs são
// JSON [{itemTemplateId, qty(, destino?)}]; tempo_mundo_ms >0;
// skill JSON {pericia, gd, perda_total?} opcional; rendimento_faixa
// JSON {min,max} multiplicador de output (default 1..1 fixo);
// empresa_id NULL = receita do personagem/pública, set = receita B2B.
export const recipes = sqliteTable("recipes", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  slug: text("slug").notNull(),
  nome: text("nome").notNull(),
  domain: text("domain").notNull(), // rural|industrial|artesanal
  descricao: text("descricao"),
  inputs: text("inputs", { mode: "json" }).notNull(),
  outputs: text("outputs", { mode: "json" }).notNull(),
  tempoMundoMs: integer("tempo_mundo_ms").notNull(),
  skill: text("skill", { mode: "json" }),
  rendimentoFaixa: text("rendimento_faixa", { mode: "json" }),
  empresaId: text("empresa_id").references(() => companies.id, { onDelete: "set null" }),
  ativo: integer("ativo", { mode: "boolean" }).notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("recipes_slug_idx").on(t.campaignId, t.slug),
  index("recipes_campaign_idx").on(t.campaignId, t.ativo),
]);

// Job de produção. executor_type personagem|empresa|npc (npc fora de
// escopo nesta fatia — validado na rota); executor_id é ref fraca por
// tipo (characterId|companyId|employmentId). iniciado/concluido em ms
// de mundo — concluido = iniciado + tempo da receita NO INÍCIO
// (imutável depois). local_* NULL = itinerante. inputs_snapshot JSON
// congela o consumo p/ reembolso exato no cancel em fila;
// output_destination JSON congela o destino na criação (vínculo
// executor pode mudar durante a produção — decisão contrato).
export const productionJobs = sqliteTable("production_jobs", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  recipeId: text("recipe_id").notNull().references(() => recipes.id, { onDelete: "cascade" }),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  status: text("status").notNull().default("fila"), // fila|producao|concluido|cancelado
  executorType: text("executor_type").notNull(), // personagem|empresa|npc
  executorId: text("executor_id").notNull(),
  iniciadoMundoMs: integer("iniciado_mundo_ms").notNull(),
  concluidoMundoMs: integer("concluido_mundo_ms").notNull(),
  localType: text("local_type"), // world_place|property|empresa — NULL itinerante
  localId: text("local_id"),
  skillResult: text("skill_result", { mode: "json" }),
  inputsSnapshot: text("inputs_snapshot", { mode: "json" }),
  outputDestination: text("output_destination", { mode: "json" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("production_jobs_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("production_jobs_status_idx").on(t.campaignId, t.status, t.concluidoMundoMs),
  index("production_jobs_executor_idx").on(t.campaignId, t.executorType, t.executorId),
]);

// ---------- F1 bookings genérica (#286, contrato F1 + adjudicação 7337524946) ----------
// Um primitivo de reserva temporal para hotel/lazer/saúde/jazigo.
// resource_type polimórfico por string tipada (SEM FK física — recurso
// pode ser place/property/recurso abstrato do mestre); integridade
// é responsabilidade da rota NaTx. vagas = pessoas cobertas; a
// capacidade EFETIVA nunca é coluna mutável — derivada NaTx na tx de
// escrita (worldPlaces.data.capacidade / placeTypes.capacidade /
// generico.capacidade declarada / property=1). Status temporal
// (em_curso|realizada|expirada) derivado do relógio de mundo —
// materializado no hook do avanço, nunca por wall-clock.
// Enum adjudicado tg-286-adjudicacao.md: aberta|confirmada|em_curso|
// realizada|cancelada|expirada|no_show; recurso inclui 'shop'.
export const bookings = sqliteTable("bookings", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  resourceType: text("resource_type").notNull(), // world_place|property|generico|shop
  resourceId: text("resource_id").notNull(),
  resourceLabel: text("resource_label"),
  customerType: text("customer_type").notNull(), // personagem|empresa|npc
  customerId: text("customer_id").notNull(),
  nomeConvidado: text("nome_convidado"),
  vagas: integer("vagas").notNull().default(1),
  // declaração de capacidade do recurso (usada p/ 'generico' sem
  // registro próprio; ignorada nos demais tipos).
  capacidade: integer("capacidade"),
  startMundoMs: integer("start_mundo_ms").notNull(),
  endMundoMs: integer("end_mundo_ms").notNull(),
  // aberta|confirmada|em_curso|realizada|cancelada|expirada|no_show
  status: text("status").notNull().default("aberta"),
  precoCentavos: integer("preco_centavos"),
  sinalCentavos: integer("sinal_centavos"),
  contaDestinoId: text("conta_destino_id").references(() => financialAccounts.id),
  contaPagadoraId: text("conta_pagadora_id").references(() => financialAccounts.id),
  pagoCentavos: integer("pago_centavos").notNull().default(0),
  politicaCancelamento: text("politica_cancelamento", { mode: "json" }),
  dadosRestritos: integer("dados_restritos", { mode: "boolean" }).notNull().default(false),
  // dados JSON livres p/ saúde/jazigo (adjudicação — sigilosos sob
  // dados_restritos; nunca projetados a terceiros).
  dados: text("dados", { mode: "json" }),
  atendenteId: text("atendente_id").references(() => employments.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("bookings_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("bookings_recurso_idx").on(t.campaignId, t.resourceType, t.resourceId, t.status),
  index("bookings_cliente_idx").on(t.campaignId, t.customerType, t.customerId),
]);

// ---------- F6 fiscal público (1.1.3, GO Dono 7323345937, migration 0071) ----------
// Erário por território + tributos + cobranças + orçamento + competência.
// Zero ledger paralelo: toda movimentação é perna em money_transactions.

// Tributo cadastrado por território. formaCalculo: 'valor' (valorCents
// fixo) | 'percentual' (aliquotaBp ∈ [0,10000] sobre saldo das contas do
// contribuinte). Exatamente um dos dois conforme a forma (T8).
// periodicidade 'unico' ⇒ periodoAno NULL forçado; 'anual' ⇒ obrigatório.
export const fiscalTributos = sqliteTable("fiscal_tributos", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  territoryId: text("territory_id").notNull().references(() => territories.id),
  nome: text("nome").notNull(),
  descricao: text("descricao"),
  baseTipo: text("base_tipo").notNull().default("ambos"), // personagem|empresa|ambos
  formaCalculo: text("forma_calculo").notNull(), // valor|percentual
  aliquotaBp: integer("aliquota_bp"),
  valorCents: integer("valor_cents"),
  periodicidade: text("periodicidade").notNull().default("anual"), // unico|anual
  periodoAno: integer("periodo_ano"), // ano de mundo; NULL quando unico
  status: text("status").notNull().default("ativo"), // ativo|inativo
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("fiscal_tributos_territory_idx").on(t.campaignId, t.territoryId),
]);

// Cobrança de tributo a contribuinte. contribuinteKind+contribuinteId é
// par normalizado (F6-T2 — UNIQUE de domínio expressável sem COALESCE
// em character_id/company_id legados). Lançamento NÃO gera perna
// (débito só na arrecadação — T6 adjudicado). erarioAccountId e
// pagadorAccountId fixados no lançamento; valorCents é a ÚNICA fonte
// do valor (T7 — nunca re-derivado na liquidação).
export const fiscalCobrancas = sqliteTable("fiscal_cobrancas", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  tributoId: text("tributo_id").notNull().references(() => fiscalTributos.id),
  territoryId: text("territory_id").notNull().references(() => territories.id),
  contribuinteKind: text("contribuinte_kind").notNull(), // personagem|empresa
  contribuinteId: text("contribuinte_id").notNull(), // character_id|company_id polimórfico
  periodoAno: integer("periodo_ano"),
  valorCents: integer("valor_cents").notNull(),
  // pendente|pago|cancelado — 'vencido' é DERIVADO na leitura (T12),
  // nunca gravado.
  status: text("status").notNull().default("pendente"),
  erarioAccountId: text("erario_account_id").references(() => financialAccounts.id),
  pagadorAccountId: text("pagador_account_id").references(() => financialAccounts.id),
  requestId: text("request_id"), // idempotência N4-like (com payloadHash)
  payloadHash: text("payload_hash"),
  venceMundoMs: integer("vence_mundo_ms"), // NULL = sem prazo
  pagoMundoMs: integer("pago_mundo_ms"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("fiscal_cobrancas_territory_idx").on(t.campaignId, t.territoryId, t.status),
  // F6-T2: mesmo tributo+contribuinte+período → 409; 'cancelado' libera
  // relançamento (índice parcial). IFNULL cobre unico com periodo NULL.
  uniqueIndex("fiscal_cobranca_dominio_idx").on(
    t.campaignId, t.tributoId, t.contribuinteKind, t.contribuinteId,
    sql`IFNULL(periodo_ano, -1)`,
  ).where(sql`status != 'cancelado'`),
  uniqueIndex("fiscal_cobranca_request_idx").on(t.campaignId, t.requestId)
    .where(sql`request_id IS NOT NULL`),
]);

// Dotação orçamentária por território em ms de relógio de MUNDO.
// empenhado é DERIVADO (Σ pernas despesa_publica do orçamento) — nunca
// coluna mutável. Sobreposição com 'vigente' do mesmo território → 409
// (check NaTx, F6-T5). 'encerrado' não bloqueia sobreposição futura.
export const fiscalOrcamentos = sqliteTable("fiscal_orcamentos", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  territoryId: text("territory_id").notNull().references(() => territories.id),
  nome: text("nome").notNull(),
  periodoInicioMundoMs: integer("periodo_inicio_mundo_ms").notNull(),
  periodoFimMundoMs: integer("periodo_fim_mundo_ms").notNull(),
  valorDotadoCents: integer("valor_dotado_cents").notNull(),
  status: text("status").notNull().default("vigente"), // vigente|encerrado
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("fiscal_orcamentos_territory_idx").on(t.campaignId, t.territoryId, t.status),
]);

// Competência fiscal por território (F6-T4): cargos que arrecadam e
// que gastam. ESCRITA somente mestre — gestor nunca auto-concede.
// cargosArrecadacao/cargosGasto são listas JSON de cargos de
// org_members; leitura das listas é NaTx com mandatoVigenteSql.
export const fiscalCompetencias = sqliteTable("fiscal_competencias", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  territoryId: text("territory_id").notNull().references(() => territories.id),
  cargosArrecadacao: text("cargos_arrecadacao", { mode: "json" }).notNull().default([]),
  cargosGasto: text("cargos_gasto", { mode: "json" }).notNull().default([]),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("fiscal_competencia_territory_idx").on(t.campaignId, t.territoryId),
]);

// Lote de geração de NPCs (#411, contrato TG 7252404297 + paths
// 725411xxxx): operação lógica com checkpoint — NUNCA uma transação
// única para o lote inteiro. Cada bloco de `blocoTamanho` itens é uma
// tx própria (characters+civil_records+eventos, tudo-ou-nada);
// `cursorBloco/cursorItem` retomam sem refazer. `requestId` UNIQUE por
// campanha → replay retorna o lote, nunca duplica. Itens têm
// `chaveItem` determinística (requestId+loteId+indice+perfilVersion+seed)
// → idempotência fina mesmo em retomada/retry.
export const npcLotes = sqliteTable("npc_lotes", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  requestId: text("request_id").notNull(),
  status: text("status").notNull().default("preparando"), // preparando|rascunho|confirmado|processando|pausado|concluido|cancelado|falhou
  perfil: text("perfil").notNull(), // chave do catálogo NPC_PERFIS (versionado)
  perfilVersion: integer("perfil_version").notNull().default(1),
  // versão de ficha publicada resolvida na criação — a geração usa
  // ESTA estrutura (não a corrente no commit), reproduzível por versão
  templateVersionId: text("template_version_id").references(() => sheetVersions.id, { onDelete: "set null" }),
  // impressão digital do ruleset congelada na criação — o commit
  // revalida a cada bloco; divergência → lote 'falhou' (ruleset
  // trocado no meio do lote nunca gera silenciosamente)
  regrasFingerprint: text("regras_fingerprint"),
  escopoJson: text("escopo_json", { mode: "json" }).notNull().default({}), // {territorios[], orgaos[]}
  seed: text("seed").notNull(),
  totalPlanejado: integer("total_planejado").notNull(),
  blocoTamanho: integer("bloco_tamanho").notNull(),
  cursorBloco: integer("cursor_bloco").notNull().default(0),
  cursorItem: integer("cursor_item").notNull().default(0),
  processados: integer("processados").notNull().default(0),
  falhas: integer("falhas").notNull().default(0),
  criadoPor: text("criado_por").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("npc_lotes_request_idx").on(t.campaignId, t.requestId),
  index("npc_lotes_status_idx").on(t.campaignId, t.status),
]);

export const npcLoteItens = sqliteTable("npc_lote_itens", {
  id: id(),
  loteId: text("lote_id").notNull().references(() => npcLotes.id, { onDelete: "cascade" }),
  indice: integer("indice").notNull(),
  chaveItem: text("chave_item").notNull(), // hash determinístico — replay não duplica
  characterId: text("character_id").references(() => characters.id, { onDelete: "set null" }),
  civilRecordId: text("civil_record_id").references(() => civilRecords.id, { onDelete: "set null" }),
  statusItem: text("status_item").notNull().default("pendente"), // pendente|materializado|erro
  erro: text("erro"),
  processadoEm: integer("processado_em", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("npc_lote_itens_indice_idx").on(t.loteId, t.indice),
  uniqueIndex("npc_lote_itens_chave_idx").on(t.chaveItem),
  index("npc_lote_itens_status_idx").on(t.loteId, t.statusItem),
]);

// Evento civil/órgão imutável append-only — consultável por órgão
// (organId) com antes/depois estruturado. audit_logs segue para
// eventos administrativos globais.
// P1-2 (#411, desenho TG+GerExec 7260932015): triggers no_update/no_delete
// tornam a trilha imutável a UPDATE/DELETE arbitrários; deletes
// autorizados (restore substitutivo, delete de campanha) passam por
// comBypassTrilha dentro da mesma tx.
// ATENÇÃO — referências de entidade são SOFT (sem .references): uma FK
// ON DELETE SET NULL dispararia UPDATE nesta tabela e o trigger
// abortaria a exclusão legítima do personagem/órgão (provado:
// ações de FK disparam triggers no SQLite). A trilha é fato histórico —
// o id permanece mesmo se a entidade for removida (entidadeId já era
// texto puro, mesmo padrão). campaignId mantém cascade: a raiz de
// propriedade define o destino da trilha junto com a campanha.
export const civilRegistryEvents = sqliteTable("civil_registry_events", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  organId: text("organ_id"),
  atorId: text("ator_id"),
  characterId: text("character_id"),
  acao: text("acao").notNull(), // civil.criar|civil.alterar|org.nomear|org.exonerar|territorio.*
  entidade: text("entidade").notNull(), // civil_record|public_organ|org_member|territory
  entidadeId: text("entidade_id").notNull(),
  antes: text("antes", { mode: "json" }),
  depois: text("depois", { mode: "json" }),
  // Evidência de memória NPC DECLARADA pelo emissor no ato (contrato TG
  // 7271524221 §B): 'participacao'|'exposicao_publica'|NULL legado.
  // Fonte fiel para projeções/backfill — sem ela, evento legado nunca
  // gera memória (fail-closed, não fabrica conhecimento retroativo).
  memoriaEvidencia: text("memoria_evidencia"),
  createdAt: createdAt(),
}, (t) => [
  index("civil_events_campaign_idx").on(t.campaignId, t.createdAt),
  index("civil_events_organ_idx").on(t.organId, t.createdAt),
  index("civil_events_campaign_organ_created_id_idx").on(t.campaignId, t.organId, t.createdAt, t.id),
  index("civil_events_campaign_character_created_id_idx").on(t.campaignId, t.characterId, t.createdAt, t.id),
]);

// Singleton de controle do bypass append-only (P1-2): bypass=1 existe
// SOMENTE dentro de uma tx autorizada via comBypassTrilha (set→delete→
// reset→commit na mesma tx — uncommitted, invisível a outras conexões).
// UPDATE jamais tem bypass: correção de trilha é evento novo.
// O CHECK(id=1) vai no SQL da migration (drizzle não expressa CHECK).
export const trilhaControle = sqliteTable("trilha_controle", {
  id: integer("id").primaryKey(),
  bypass: integer("bypass", { mode: "boolean" }).notNull().default(false),
});

// Timeline compartilhada da campanha (1.1.3, #411 — contrato TG
// tg-411-timeline-memoria): PROJEÇÃO indexada das fontes verdadeiras,
// nunca segunda fonte de verdade e nunca ingestão de audit_logs.
// Só ponteiros + metadados de acesso — o conteúdo do fato vive na
// fonte (fonteTipo/fonteId). UNIQUE(campaignId,fonteTipo,fonteId) dá
// idempotência por construção (backfill/replay não duplicam).
export const campaignTimeline = sqliteTable("campaign_timeline", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  fonteTipo: text("fonte_tipo").notNull(), // 'civil_registry_event' no MVP
  fonteId: text("fonte_id").notNull(),
  entidadeTipo: text("entidade_tipo"),
  entidadeId: text("entidade_id"),
  // Pessoa afetada pelo ato (TG #431 P2): dimensão consultável —
  // "história do personagem/NPC" filtra direto, sem join externo.
  personagemId: text("personagem_id").references(() => characters.id, { onDelete: "set null" }),
  tempoMundo: text("tempo_mundo"), // 'YYYY-MM-DD' diegético ou NULL (sem relógio hoje)
  // Data do evento-fonte (adjudicação TG 7259500815) — distinta de
  // created_at (quando a projeção nasceu). Ordenação/cursor usam
  // coalesce(ocorrido_em, created_at).
  ocorridoEm: integer("ocorrido_em", { mode: "timestamp_ms" }),
  statusCanonico: text("status_canonico").notNull(), // 'confirmado'|'proposto' no MVP
  visibilidade: text("visibilidade").notNull(), // 'publica'|'restrita'|'privada'
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("timeline_fonte_idx").on(t.campaignId, t.fonteTipo, t.fonteId),
  index("timeline_campaign_idx").on(t.campaignId, t.createdAt),
  index("timeline_ocorrido_idx").on(t.campaignId, t.ocorridoEm),
  index("timeline_entidade_idx").on(t.campaignId, t.entidadeId),
  index("timeline_personagem_idx").on(t.campaignId, t.personagemId),
  index("timeline_visibilidade_idx").on(t.campaignId, t.visibilidade),
]);

// Memória individual de NPC (1.1.3, #411): aquisição lazy e canalizada
// — NPCs de lote nascem SEM memória; cada linha exige canal plausível
// e fonte real. Sem onisciência, sem retroatividade (adquiridoEm =
// createdAt do evento-fonte), sem catch-up de servidor desligado.
// desatualizadoEm NULL = vigente; invalidação nunca reescreve.
export const npcMemoria = sqliteTable("npc_memoria", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  fonteTipo: text("fonte_tipo").notNull(),
  fonteId: text("fonte_id").notNull(),
  canal: text("canal").notNull(), // 'presenciou'|'participou'|'informado'|'investigou'
  confianca: text("confianca").notNull().default("certeza"), // 'certeza'|'provavel'|'duvidoso'
  adquiridoEm: integer("adquirido_em", { mode: "timestamp_ms" }).notNull(),
  desatualizadoEm: integer("desatualizado_em", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
}, (t) => [
  // UNIQUE garante dedupe no banco (não só SELECT+INSERT) — uma
  // memória por NPC por evento-fonte, replay/backfill nunca duplica.
  uniqueIndex("npc_memoria_fonte_unica_idx").on(t.campaignId, t.characterId, t.fonteTipo, t.fonteId),
  index("npc_memoria_personagem_idx").on(t.campaignId, t.characterId),
  index("npc_memoria_fonte_idx").on(t.campaignId, t.fonteTipo, t.fonteId),
]);

// ---------- F9g corridas por aplicativo (#411, contrato TG 7357831709, migration 0081) ----------
// Corrida ponto-a-ponto sob demanda — passageiro→motorista (NPC na
// F9g-1; jogador na F9g-2). Refs de lugar/personagem/empresa são
// FRACAS resolvidas NaTx (padrão F1/D1) — integridade é da rota.
// tarifa/comissao são SNAPSHOT fechado na criação; valores monetários
// nunca vão ao evento civil público (só audit_logs). Máquina de
// estados pinada no contrato §3: solicitada→aceita→a_caminho→
// em_andamento→concluida + cancelada_*/expirada/no_show/disputada.
export const rideRequests = sqliteTable("ride_requests", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  passageiroCharacterId: text("passageiro_character_id").notNull(), // ref fraca → characters
  motoristaCharacterId: text("motorista_character_id"), // NULL até designação/aceite
  origemPlaceId: text("origem_place_id").notNull(), // ref fraca → world_places
  destinoPlaceId: text("destino_place_id").notNull(),
  distanciaKm: real("distancia_km").notNull(), // snapshot euclid×diametro
  tarifaCents: integer("tarifa_cents").notNull(), // snapshot fechado
  comissaoCents: integer("comissao_cents").notNull(), // tarifa × comissao_bp
  // solicitada|aceita|a_caminho|em_andamento|concluida|cancelada_pelo_passageiro|
  // cancelada_pelo_motorista|expirada|no_show|disputada|resolvida_pelo_mestre
  status: text("status").notNull().default("solicitada"),
  aceiteAteMundoMs: integer("aceite_ate_mundo_ms"),
  inicioMundoMs: integer("inicio_mundo_ms"),
  fimPrevistoMundoMs: integer("fim_previsto_mundo_ms"),
  startedMundoMs: integer("started_mundo_ms"),
  endedMundoMs: integer("ended_mundo_ms"),
  cancelamentoCents: integer("cancelamento_cents").notNull().default(0),
  motivo: text("motivo"),
  plataformaCompanyId: text("plataforma_company_id").notNull(), // ref fraca → companies (app_transporte)
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  // snapshots da estimativa + lado do no_show + quem aceitou/cancelou
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("ride_requests_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("ride_requests_status_idx").on(t.campaignId, t.status),
  index("ride_requests_motorista_idx").on(t.motoristaCharacterId, t.status),
  index("ride_requests_passageiro_idx").on(t.campaignId, t.passageiroCharacterId),
]);

// C-V2 (#411, contrato TG 7361594371): chamados de emergência —
// socorro despachado por NPC empregado da empresa-operadora
// (companies.data.app_emergencia), resolução materializada por ticks
// do relógio (settings.regras.emergencia_tempo_resolucao, default 3).
// place/character são refs FRACAS resolvidas NaTx (padrão F1/F9g);
// valores monetários nunca vão ao evento civil público.
export const emergencyCalls = sqliteTable("emergency_calls", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  placeId: text("place_id").notNull(), // ref fraca → world_places
  characterId: text("character_id"), // ref fraca → characters (chamador; NULL no cancelamento de órfão)
  // medica|incendio|seguranca|desastre
  tipo: text("tipo").notNull(),
  // aberto|despachado|em_campo|resolvido|cancelado
  status: text("status").notNull().default("aberto"),
  despachadoParaId: text("despachado_para_id"), // ref fraca → characters (NPC); NULL até despacho
  despachadoParaTipo: text("despachado_para_tipo"), // 'npc'|'empresa' — reserva p/ despacho não-NPC
  custoCents: integer("custo_cents"), // snapshot tarifário; NULL = sem custo configurado
  cobrarCidadao: integer("cobrar_cidadao", { mode: "boolean" }).notNull().default(false),
  descricao: text("descricao"),
  abertoMundoMs: integer("aberto_mundo_ms").notNull(),
  fimMundoMs: integer("fim_mundo_ms"), // resolvido ou cancelado
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  // ticks decorridos, custo_rateado_para, cobranca_pendente, etc.
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("emergency_calls_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("emergency_calls_status_idx").on(t.campaignId, t.status),
  index("emergency_calls_place_idx").on(t.campaignId, t.placeId),
]);

// C-J1 (#411, contrato TG 7361594371): processos judiciais —
// abertura pelo mestre (delegacia/promotoria; cidadão peticiona via
// procedure_request existente, não vira legal_case direto), audiência
// agendada via bookings F1 em world_place tribunal/vara, sentença com
// efeitos NaTx (multa ledger + pena_privativa flag) e cumprimento.
// Refs places/territory/characters/companies/procedures FRACAS —
// integridade é da rota (padrão F1/F9g/C-V2). Valores monetários
// nunca vão ao evento civil público.
export const legalCases = sqliteTable("legal_cases", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  territoryId: text("territory_id"), // ref fraca → territories
  autorCharacterId: text("autor_character_id"), // ref fraca → characters
  reuCharacterId: text("reu_character_id"), // ref fraca → characters
  reuCompanyId: text("reu_company_id"), // ref fraca → companies
  // civel|criminal
  tipo: text("tipo").notNull(),
  // aberto|em_audiencia|sentenciado|cumprido|arquivado
  status: text("status").notNull().default("aberto"),
  titulo: text("titulo").notNull(),
  descricao: text("descricao"),
  decisao: text("decisao"),
  multaCents: integer("multa_cents"),
  penaMundoHoras: integer("pena_mundo_horas"),
  procedureId: text("procedure_id"), // ref fraca → procedures (origem processual)
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  // audiencia_booking_id, audiencia_mundo_ms, juiz_character_id,
  // multa_pendente, pena flags etc.
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("legal_cases_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("legal_cases_status_idx").on(t.campaignId, t.status),
]);

// C-L1+C-D1 (#411, contrato TG 7361605249): legislação por
// território/empresa + diário oficial imutável. Revogação nunca
// deleta (histórico); issue publicada congela entradas — retificação
// é nova entrada apontando a anterior. Refs territory/company/proc
// FRACAS; numero_seq por campanha via MAX+1 NaTx.
export const laws = sqliteTable("laws", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  territoryId: text("territory_id"), // NULL = vale para a campanha toda
  companyId: text("company_id"), // NULL = não restrita a empresa
  // lei|decreto|portaria|resolucao
  tipo: text("tipo").notNull(),
  numero: text("numero").notNull(),
  ementa: text("ementa").notNull(),
  texto: text("texto").notNull(),
  // vigente|revogada — revogação nunca deleta a linha
  status: text("status").notNull().default("vigente"),
  vigenteDeMundoMs: integer("vigente_de_mundo_ms").notNull(),
  criadaPor: text("criada_por"), // users.id do mestre autor
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("laws_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("laws_scope_idx").on(t.campaignId, t.status, t.territoryId, t.tipo),
]);

export const gazetteIssues = sqliteTable("gazette_issues", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  numeroSeq: integer("numero_seq").notNull(), // sequencial por campanha (MAX+1 NaTx)
  dataMundoMs: integer("data_mundo_ms").notNull(), // dia de mundo da edição
  // rascunho|publicado
  status: text("status").notNull().default("rascunho"),
  publicadaEmMundoMs: integer("publicada_em_mundo_ms"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("gazette_issues_seq_idx").on(t.campaignId, t.numeroSeq),
  index("gazette_issues_dia_idx").on(t.campaignId, t.dataMundoMs),
]);

export const gazetteEntries = sqliteTable("gazette_entries", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  issueId: text("issue_id").notNull().references(() => gazetteIssues.id, { onDelete: "cascade" }),
  // lei|edital|licitacao|nomeacao|retificacao|outro
  tipo: text("tipo").notNull(),
  refTipo: text("ref_tipo"), // lei|company_license|election|procedure|...
  refId: text("ref_id"),
  titulo: text("titulo").notNull(),
  resumo: text("resumo"),
  dados: text("dados", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
}, (t) => [
  index("gazette_entries_issue_idx").on(t.issueId),
  index("gazette_entries_ref_idx").on(t.campaignId, t.refTipo, t.refId),
]);

// C-L2 (#411, contrato TG 7361605249): licenciamento empresa↔órgão.
// V1 = registro + publicação no diário (C-D1); bloqueio de operação
// por licença vencida fica V2. organ_id é ref fraca polimórfica
// (world_places.id ou public_organs.id). Decisão só mestre; taxa é
// fail-soft (sem conta → taxa_pendente em dados, licença aprova).
export const companyLicenses = sqliteTable("company_licenses", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  companyId: text("company_id").notNull().references(() => companies.id, { onDelete: "cascade" }),
  organId: text("organ_id"), // world_places.id | public_organs.id — NULL = pedido genérico
  tipoLicenca: text("tipo_licenca").notNull(), // alvara|registro|certidao|outro (texto livre)
  numero: text("numero"), // atribuído na aprovação se ausente
  // pedida|aprovada|negada|vencida|revogada
  status: text("status").notNull().default("pedida"),
  pedidaMundoMs: integer("pedida_mundo_ms").notNull(),
  decididaMundoMs: integer("decidida_mundo_ms"),
  validadeMundoMs: integer("validade_mundo_ms"),
  taxaCents: integer("taxa_cents"),
  procedureId: text("procedure_id"), // ref fraca → procedures.id
  motivo: text("motivo"), // razão da negativa/revogação
  dados: text("dados", { mode: "json" }).notNull().default({}),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("company_licenses_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("company_licenses_company_idx").on(t.campaignId, t.companyId, t.status),
]);

// C-B1 (#411, contrato TG 7361605249): empréstimos — mutuario é
// empresa (app_banco concede) OU personagem, XOR; conta_id é a conta
// type='banco' do mutuário. Amortização mensal dirigida pelo relógio
// de mundo (âncora inicio_mundo_ms, periodIndex em dados.json —
// mesmo padrão folha F6d). Inadimplência → 'vencido' + evento civil
// restrito. Domínio financeiro privado: eventos nunca públicos.
export const bankLoans = sqliteTable("bank_loans", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  companyId: text("company_id").references(() => companies.id, { onDelete: "cascade" }),
  characterId: text("character_id").references(() => characters.id, { onDelete: "cascade" }),
  contaId: text("conta_id").notNull().references(() => financialAccounts.id, { onDelete: "cascade" }),
  lenderCompanyId: text("lender_company_id").references(() => companies.id, { onDelete: "set null" }),
  principalCents: integer("principal_cents").notNull(),
  jurosBpAoPeriodo: integer("juros_bp_ao_periodo").notNull().default(0), // basis points/mês
  parcelas: integer("parcelas").notNull(),
  pagoCents: integer("pago_cents").notNull().default(0),
  // ativo|quitado|vencido|perdoado
  status: text("status").notNull().default("ativo"),
  inicioMundoMs: integer("inicio_mundo_ms").notNull(),
  dados: text("dados", { mode: "json" }).notNull().default({}), // parcelas_pagas, amort_cents, quitacao
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("bank_loans_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("bank_loans_status_idx").on(t.campaignId, t.status),
]);

// C-E1 (#411, contrato TG contratos-iii): eleições — voto secreto
// (ballots nunca projetados; só agregado após apuração). Candidatos
// em elections.candidatos json (character_ids registrados pelo
// mestre). Apuração no hook do relógio em fim_mundo_ms → vencedores
// + evento civil público + entrada no diário oficial (C-D1).
// Segundo turno/campanha política/coligações = V2 (fora do contrato).
export const elections = sqliteTable("elections", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  territoryId: text("territory_id").notNull().references(() => territories.id, { onDelete: "cascade" }),
  // cargo_executivo|vereador|outro
  tipo: text("tipo").notNull(),
  titulo: text("titulo").notNull(),
  // convocatoria|em_campanha|votacao|apurada|encerrada
  status: text("status").notNull().default("convocatoria"),
  inicioMundoMs: integer("inicio_mundo_ms").notNull(),
  fimMundoMs: integer("fim_mundo_ms").notNull(),
  candidatos: text("candidatos", { mode: "json" }).notNull().default([]), // character_ids
  vencedores: text("vencedores", { mode: "json" }), // [{characterId, votos}] — só após apuração
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("elections_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("elections_territory_idx").on(t.campaignId, t.territoryId, t.status),
]);

export const ballots = sqliteTable("ballots", {
  id: id(),
  electionId: text("election_id").notNull().references(() => elections.id, { onDelete: "cascade" }),
  voterCharacterId: text("voter_character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  candidateCharacterId: text("candidate_character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  castMundoMs: integer("cast_mundo_ms").notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("ballots_voto_unico_idx").on(t.electionId, t.voterCharacterId),
  index("ballots_election_idx").on(t.electionId),
]);

// C-ED1 (#411, contratos-iii): educação — cursos globais ou por
// lugar; matrícula cobra via ledger (conta corrente do personagem,
// padrão F6d) e gera certificado na conclusão (hook do relógio em
// fim_mundo_ms). EAD = enrollments puro com timer; presencial usa
// bookings F1 no place (camada de app, não aqui). UNIQUE parcial
// impede matrícula dupla ativa no mesmo curso.
export const courses = sqliteTable("courses", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  worldPlaceId: text("world_place_id").references(() => worldPlaces.id, { onDelete: "set null" }), // NULL = curso global/EAD
  titulo: text("titulo").notNull(),
  disciplina: text("disciplina").notNull(),
  nivel: text("nivel").notNull(), // basico|intermediario|avancado|livre
  duracaoMundoHoras: integer("duracao_mundo_horas").notNull(),
  custoCents: integer("custo_cents"), // NULL = gratuito
  dados: text("dados", { mode: "json" }).notNull().default({}),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("courses_campaign_idx").on(t.campaignId),
]);

export const certificates = sqliteTable("certificates", {
  id: id(),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  courseId: text("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
  codigo: text("codigo").notNull(),
  emitidoMundoMs: integer("emitido_mundo_ms").notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("certificates_codigo_idx").on(t.codigo),
  index("certificates_character_idx").on(t.characterId),
]);

export const enrollments = sqliteTable("enrollments", {
  id: id(),
  courseId: text("course_id").notNull().references(() => courses.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  // matriculado|cursando|concluido|evadido
  status: text("status").notNull().default("matriculado"),
  inicioMundoMs: integer("inicio_mundo_ms").notNull(),
  fimMundoMs: integer("fim_mundo_ms").notNull(),
  certificateId: text("certificate_id"), // ref fraca → certificates.id (ciclo)
  dados: text("dados", { mode: "json" }).notNull().default({}), // mensalidade_pendente etc.
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("enrollments_ativa_idx").on(t.courseId, t.characterId)
    .where(sql`status IN ('matriculado','cursando')`),
  index("enrollments_character_idx").on(t.characterId, t.status),
]);

// C-S1 (#411, contrato contratos-iii): incidentes de segurança —
// vítima/mestre reporta no place; empresa-segurança (companies.data
// .app_seguranca) despacha NPC empregado cargo guarda|policial;
// resolução por ticks do relógio com rateio de custo fail-soft
// (erário do território → chamador → empresa absorve); gravidade
// 'grave' abre legal_case C-J1 automático na resolução. Refs
// place/character/despachado/procedure FRACAS (padrão C-V2/C-J1).
export const incidents = sqliteTable("incidents", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  placeId: text("place_id").notNull(), // ref fraca → world_places
  characterId: text("character_id"), // ref fraca → characters (vítima/reportador; NULL no cancelamento de órfão)
  // roubo|assalto|vandalismo|perturbacao
  tipo: text("tipo").notNull(),
  // reportado|em_atuacao|resolvido|arquivado
  status: text("status").notNull().default("reportado"),
  // leve|moderada|grave
  gravidade: text("gravidade").notNull().default("moderada"),
  descricao: text("descricao"),
  procedureId: text("procedure_id"), // ref fraca → procedures
  custos: text("custos", { mode: "json" }).notNull().default({}), // valor_cents, rateado_para, cobranca_pendente, legal_case_id
  despachadoParaId: text("despachado_para_id"), // ref fraca → characters (NPC guarda)
  abertoMundoMs: integer("aberto_mundo_ms").notNull(),
  fimMundoMs: integer("fim_mundo_ms"), // resolvido ou arquivado
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  // ticks decorridos, seguranca_company_id, origem do custo etc.
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("incidents_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("incidents_status_idx").on(t.campaignId, t.status),
  index("incidents_place_idx").on(t.campaignId, t.placeId),
]);

// C-DC1 (#411, contrato contratos-iii): defesa civil + fundo de
// emergência — desastres por território com ciclo manual do mestre
// (V1: sem gatilho automático/cron); resposta em massa reusa
// emergency_calls tipo 'desastre' (dedupe por requestId); verbas e
// doações movimentam a conta financial_accounts tipo
// 'fundo_emergencia' do território (UNIQUE parcial acima). Custo do
// desastre rateado na encerramento: fundo→erário, fail-soft.
export const disasters = sqliteTable("disasters", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  territoryId: text("territory_id").notNull().references(() => territories.id, { onDelete: "cascade" }),
  // enchente|incendio_floresta|colapso|outro
  tipo: text("tipo").notNull(),
  // leve|moderada|grave|extrema
  intensidade: text("intensidade").notNull().default("moderada"),
  // monitoramento|ativo|contido|encerrado
  status: text("status").notNull().default("ativo"),
  inicioMundoMs: integer("inicio_mundo_ms").notNull(),
  fimMundoMs: integer("fim_mundo_ms"),
  affectedPlaces: text("affected_places", { mode: "json" }).notNull().default([]), // [{place_id, severidade?}]
  custoCents: integer("custo_cents"), // custo estimado da resposta — rateado no encerramento
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  // chamadas_gerados, custo_rateado_para, custo_pendente etc.
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("disasters_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("disasters_status_idx").on(t.campaignId, t.status),
  index("disasters_territory_idx").on(t.campaignId, t.territoryId),
]);

// C-T2 (#411, contrato contratos-iii 7361619933): transporte público
// e carga — fecha a linha transporte (app-corridas F9g + público/
// agendado + carga = domínio completo). transit_routes = rotas fixas
// com horários de mundo; embarque reusa bookings F1 com
// resourceType 'transit_route' (lotação pela capacidade da rota,
// overlap semiaberto [start,end) já canônico). freight_jobs =
// análogo a ride_requests sem passageiro: aceite com titularidade+
// habilitação+veículo autorizado (mesma régua F9g-2), entrega
// materializada no relógio por distância×mundo_km_diametro.
// Refs de place/character/vehicle FRACAS — integridade NaTx.
// RESGATE-2: bases operacionais de bombeiros e quadro/escala da equipe.
// Place e território são validados na camada de aplicação dentro da campanha;
// nenhuma instalação ou coordenada é criada implicitamente.
export const fireStations = sqliteTable("fire_stations", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  nome: text("nome").notNull(),
  placeId: text("place_id").notNull(), // ref fraca → world_places; validação NaTx
  territoryId: text("territory_id").references(() => territories.id, { onDelete: "set null" }),
  companyId: text("company_id").references(() => companies.id, { onDelete: "set null" }),
  coberturaTerritorios: text("cobertura_territorios", { mode: "json" }).$type<string[]>().notNull().default([]),
  status: text("status").notNull().default("ativo"), // ativo|suspenso|extinto
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("fire_stations_request_idx").on(t.campaignId, t.requestId)
    .where(sql`request_id IS NOT NULL`),
  uniqueIndex("fire_stations_active_place_idx").on(t.campaignId, t.placeId)
    .where(sql`status IN ('ativo','suspenso')`),
  index("fire_stations_campaign_status_idx").on(t.campaignId, t.status, t.id),
  index("fire_stations_company_idx").on(t.companyId, t.status),
]);

export const fireStationCrew = sqliteTable("fire_station_crew", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  stationId: text("station_id").notNull().references(() => fireStations.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "cascade" }),
  employmentId: text("employment_id").references(() => employments.id, { onDelete: "set null" }),
  funcao: text("funcao").notNull(), // bombeiro|chefe_guarnicao|motorista|socorrista|resgatista|operador
  qualificacoes: text("qualificacoes", { mode: "json" }).$type<string[]>().notNull().default([]),
  escala: text("escala", { mode: "json" }).$type<{
    diasSemana: number[];
    inicioMinuto: number;
    fimMinuto: number;
  }>().notNull(),
  status: text("status").notNull().default("ativo"), // ativo|afastado|desligado
  inicioMundoMs: integer("inicio_mundo_ms").notNull(),
  fimMundoMs: integer("fim_mundo_ms"),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("fire_station_crew_request_idx").on(t.campaignId, t.stationId, t.requestId)
    .where(sql`request_id IS NOT NULL`),
  uniqueIndex("fire_station_crew_active_person_idx").on(t.campaignId, t.stationId, t.characterId)
    .where(sql`status = 'ativo'`),
  index("fire_station_crew_station_status_idx").on(t.campaignId, t.stationId, t.status),
  index("fire_station_crew_character_status_idx").on(t.campaignId, t.characterId, t.status),
]);

// RESGATE-3: frota vinculada a bases e estoque físico com ledger de movimentos.
// Veículos sempre referenciam bens empresariais já existentes; recursos são cadastrados pelo Mestre.
export const fireStationVehicles = sqliteTable("fire_station_vehicles", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  stationId: text("station_id").notNull().references(() => fireStations.id, { onDelete: "cascade" }),
  vehicleId: text("vehicle_id").notNull().references(() => vehicles.id, { onDelete: "restrict" }),
  funcao: text("funcao").notNull(), // combate|resgate|escada|comando|apoio|transporte
  status: text("status").notNull().default("operacional"), // operacional|manutencao|inoperante|desvinculada
  qualificacoes: text("qualificacoes", { mode: "json" }).$type<string[]>().notNull().default([]),
  data: text("data", { mode: "json" }).notNull().default({}),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("fire_station_vehicles_request_idx").on(t.campaignId, t.stationId, t.requestId)
    .where(sql`request_id IS NOT NULL`),
  uniqueIndex("fire_station_vehicles_vehicle_active_idx").on(t.campaignId, t.vehicleId)
    .where(sql`status != 'desvinculada'`),
  index("fire_station_vehicles_station_status_idx").on(t.campaignId, t.stationId, t.status),
]);

export const fireStationStocks = sqliteTable("fire_station_stocks", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  stationId: text("station_id").notNull().references(() => fireStations.id, { onDelete: "cascade" }),
  vehicleId: text("vehicle_id").references(() => vehicles.id, { onDelete: "restrict" }),
  scopeKey: text("scope_key").notNull(), // "base" ou o UUID da viatura
  codigo: text("codigo").notNull(),
  nome: text("nome").notNull(),
  unidade: text("unidade").notNull(),
  quantidade: real("quantidade").notNull().default(0),
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("fire_station_stocks_scope_code_idx").on(t.campaignId, t.stationId, t.scopeKey, t.codigo),
  index("fire_station_stocks_station_idx").on(t.campaignId, t.stationId, t.id),
  index("fire_station_stocks_vehicle_idx").on(t.vehicleId),
  check("fire_station_stocks_quantidade_nonnegative", sql`quantidade >= 0`),
]);

export const fireStationResourceMovements = sqliteTable("fire_station_resource_movements", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  stationId: text("station_id").notNull().references(() => fireStations.id, { onDelete: "cascade" }),
  stockId: text("stock_id").notNull().references(() => fireStationStocks.id, { onDelete: "restrict" }),
  actorId: text("actor_id").references(() => users.id, { onDelete: "set null" }),
  tipo: text("tipo").notNull(), // entrada|consumo
  quantidade: real("quantidade").notNull(),
  saldoAntes: real("saldo_antes").notNull(),
  saldoDepois: real("saldo_depois").notNull(),
  motivo: text("motivo").notNull(),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("fire_station_resource_movements_request_idx").on(t.campaignId, t.requestId)
    .where(sql`request_id IS NOT NULL`),
  index("fire_station_resource_movements_stock_created_idx").on(t.campaignId, t.stockId, t.createdAt, t.id),
  index("fire_station_resource_movements_station_created_idx").on(t.campaignId, t.stationId, t.createdAt, t.id),
  check("fire_station_resource_movements_quantity_positive", sql`quantidade > 0`),
  check("fire_station_resource_movements_balance_nonnegative", sql`saldo_antes >= 0 AND saldo_depois >= 0`),
]);

// RESGATE-4: despacho especializado de uma guarnição real para chamado de incêndio.
export const fireDispatches = sqliteTable("fire_dispatches", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  emergencyCallId: text("emergency_call_id").notNull().references(() => emergencyCalls.id, { onDelete: "cascade" }),
  stationId: text("station_id").notNull().references(() => fireStations.id, { onDelete: "restrict" }),
  stationVehicleId: text("station_vehicle_id").notNull().references(() => fireStationVehicles.id, { onDelete: "restrict" }),
  leaderCharacterId: text("leader_character_id").notNull().references(() => characters.id, { onDelete: "restrict" }),
  waterStockId: text("water_stock_id").notNull().references(() => fireStationStocks.id, { onDelete: "restrict" }),
  status: text("status").notNull().default("despachado"), // despachado|em_campo|concluido|cancelado
  routePlaceIds: text("route_place_ids", { mode: "json" }).$type<string[]>().notNull().default([]),
  routeIds: text("route_ids", { mode: "json" }).$type<string[]>().notNull().default([]),
  inicioMundoMs: integer("inicio_mundo_ms").notNull(),
  fimMundoMs: integer("fim_mundo_ms"),
  resultado: text("resultado"),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("fire_dispatch_call_idx").on(t.campaignId, t.emergencyCallId),
  uniqueIndex("fire_dispatch_request_idx").on(t.campaignId, t.requestId)
    .where(sql`request_id IS NOT NULL`),
  uniqueIndex("fire_dispatch_vehicle_active_idx").on(t.campaignId, t.stationVehicleId)
    .where(sql`status IN ('despachado','em_campo')`),
  index("fire_dispatch_station_status_idx").on(t.campaignId, t.stationId, t.status, t.createdAt),
]);

export const fireDispatchCrew = sqliteTable("fire_dispatch_crew", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  dispatchId: text("dispatch_id").notNull().references(() => fireDispatches.id, { onDelete: "cascade" }),
  crewMemberId: text("crew_member_id").notNull().references(() => fireStationCrew.id, { onDelete: "restrict" }),
  characterId: text("character_id").notNull().references(() => characters.id, { onDelete: "restrict" }),
  funcao: text("funcao").notNull(),
  qualificacoes: text("qualificacoes", { mode: "json" }).$type<string[]>().notNull().default([]),
  status: text("status").notNull().default("reservado"), // reservado|liberado
  reservadoMundoMs: integer("reservado_mundo_ms").notNull(),
  liberadoMundoMs: integer("liberado_mundo_ms"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("fire_dispatch_crew_member_active_idx").on(t.campaignId, t.crewMemberId)
    .where(sql`status = 'reservado'`),
  uniqueIndex("fire_dispatch_crew_character_active_idx").on(t.campaignId, t.characterId)
    .where(sql`status = 'reservado'`),
  index("fire_dispatch_crew_dispatch_idx").on(t.campaignId, t.dispatchId, t.status),
]);

// RESGATE-5: perfis ambientais explícitos, ocorrências de incêndio e zonas de risco.
export const firePlaceProfiles = sqliteTable("fire_place_profiles", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  placeId: text("place_id").notNull().references(() => worldPlaces.id, { onDelete: "restrict" }),
  cargaCombustivel: integer("carga_combustivel").notNull().default(0), // 0..100; sem perfil não há propagação
  resistenciaIgnicao: integer("resistencia_ignicao").notNull().default(100), // 0..100
  geracaoFumaca: integer("geracao_fumaca").notNull().default(0), // 0..5
  geracaoCalor: integer("geracao_calor").notNull().default(0), // 0..5
  geracaoGases: integer("geracao_gases").notNull().default(0), // 0..5
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("fire_place_profiles_place_idx").on(t.campaignId, t.placeId),
  index("fire_place_profiles_campaign_fuel_idx").on(t.campaignId, t.cargaCombustivel),
  check("fire_place_profiles_fuel_range", sql`carga_combustivel BETWEEN 0 AND 100`),
  check("fire_place_profiles_ignition_range", sql`resistencia_ignicao BETWEEN 0 AND 100`),
  check("fire_place_profiles_smoke_range", sql`geracao_fumaca BETWEEN 0 AND 5`),
  check("fire_place_profiles_heat_range", sql`geracao_calor BETWEEN 0 AND 5`),
  check("fire_place_profiles_gas_range", sql`geracao_gases BETWEEN 0 AND 5`),
]);

export const fireRouteProfiles = sqliteTable("fire_route_profiles", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  routeId: text("route_id").notNull().references(() => worldRoutes.id, { onDelete: "restrict" }),
  propagacaoFogo: integer("propagacao_fogo").notNull().default(0), // 0..100
  propagacaoFumaca: integer("propagacao_fumaca").notNull().default(0),
  propagacaoCalor: integer("propagacao_calor").notNull().default(0),
  propagacaoGases: integer("propagacao_gases").notNull().default(0),
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("fire_route_profiles_route_idx").on(t.campaignId, t.routeId),
  index("fire_route_profiles_campaign_idx").on(t.campaignId, t.id),
  check("fire_route_profiles_fire_range", sql`propagacao_fogo BETWEEN 0 AND 100`),
  check("fire_route_profiles_smoke_range", sql`propagacao_fumaca BETWEEN 0 AND 100`),
  check("fire_route_profiles_heat_range", sql`propagacao_calor BETWEEN 0 AND 100`),
  check("fire_route_profiles_gas_range", sql`propagacao_gases BETWEEN 0 AND 100`),
]);

export const fireIncidents = sqliteTable("fire_incidents", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  emergencyCallId: text("emergency_call_id").notNull().references(() => emergencyCalls.id, { onDelete: "cascade" }),
  placeId: text("place_id").notNull().references(() => worldPlaces.id, { onDelete: "restrict" }),
  status: text("status").notNull().default("ativo"), // ativo|contido|extinto|encerrado
  intensidade: integer("intensidade").notNull().default(1), // 1..5
  inicioMundoMs: integer("inicio_mundo_ms").notNull(),
  ultimoTickMundoMs: integer("ultimo_tick_mundo_ms").notNull(),
  fimMundoMs: integer("fim_mundo_ms"),
  data: text("data", { mode: "json" }).notNull().default({}), // chamadas relacionadas, origem/causa não confirmada
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("fire_incidents_call_idx").on(t.campaignId, t.emergencyCallId),
  index("fire_incidents_active_tick_idx").on(t.campaignId, t.status, t.ultimoTickMundoMs, t.id),
  index("fire_incidents_place_status_idx").on(t.campaignId, t.placeId, t.status),
  check("fire_incidents_intensity_range", sql`intensidade BETWEEN 1 AND 5`),
]);

export const fireHazards = sqliteTable("fire_hazards", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  fireIncidentId: text("fire_incident_id").notNull().references(() => fireIncidents.id, { onDelete: "cascade" }),
  placeId: text("place_id").notNull().references(() => worldPlaces.id, { onDelete: "restrict" }),
  tipo: text("tipo").notNull(), // fogo|fumaca|calor|gases
  nivel: integer("nivel").notNull(),
  primeiroMundoMs: integer("primeiro_mundo_ms").notNull(),
  atualizadoMundoMs: integer("atualizado_mundo_ms").notNull(),
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("fire_hazards_incident_place_type_idx").on(t.campaignId, t.fireIncidentId, t.placeId, t.tipo),
  index("fire_hazards_place_idx").on(t.campaignId, t.placeId, t.tipo, t.nivel),
  index("fire_hazards_incident_type_tick_idx").on(t.campaignId, t.fireIncidentId, t.tipo, t.atualizadoMundoMs),
  check("fire_hazards_level_range", sql`nivel BETWEEN 1 AND 5`),
]);


export const transitRoutes = sqliteTable("transit_routes", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  origemPlaceId: text("origem_place_id").notNull(), // ref fraca → world_places
  destinoPlaceId: text("destino_place_id").notNull(),
  // onibus|trem|barco|aviao
  tipo: text("tipo").notNull(),
  // horários de partida em mundo_ms — embarque só nestes instantes
  horariosMundoMs: text("horarios_mundo_ms", { mode: "json" }).notNull().default([]),
  tarifaCents: integer("tarifa_cents").notNull().default(0),
  // lotação por viagem (assentos/lugares) — capacidade do recurso F1
  capacidade: integer("capacidade").notNull().default(1),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  // empresa_id operadora (motoristas NPC), duracao_ms padrão da
  // viagem, conta_destino_id do erário/operação etc.
  dados: text("dados", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("transit_routes_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("transit_routes_par_idx").on(t.campaignId, t.origemPlaceId, t.destinoPlaceId),
]);

// Carga sob demanda — espelho enxuto de ride_requests: quem contrata
// (contratante, opcional — mestre pode criar carga pública/erário),
// motorista designado (jogador ou NPC de frota), veículo, recompensa
// snapshot. Pagamento na entrega: contratante→motorista integral
// (sem plataforma/comissão — contrato não pinha split).
export const freightJobs = sqliteTable("freight_jobs", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  origemPlaceId: text("origem_place_id").notNull(), // ref fraca → world_places
  destinoPlaceId: text("destino_place_id").notNull(),
  cargaTipo: text("carga_tipo").notNull(), // mercadoria|equipamento|pessoa|outro
  pesoKg: real("peso_kg").notNull().default(0),
  recompensaCents: integer("recompensa_cents").notNull().default(0),
  // aberta|aceita|em_transito|entregue|cancelada
  status: text("status").notNull().default("aberta"),
  vehicleId: text("vehicle_id"), // ref fraca → vehicles
  driverCharacterId: text("driver_character_id"), // ref fraca → characters
  // contratanteCharacterId NULL = carga pública (sem pagamento na entrega)
  contratanteCharacterId: text("contratante_character_id"),
  distanciaKm: real("distancia_km"), // snapshot euclid×diametro (NULL se sem coords)
  inicioMundoMs: integer("inicio_mundo_ms"),
  fimPrevistoMundoMs: integer("fim_previsto_mundo_ms"),
  endedMundoMs: integer("ended_mundo_ms"),
  motivo: text("motivo"),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  // motorista_tipo, cobranca_pendente, aceito_por etc.
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("freight_jobs_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("freight_jobs_status_idx").on(t.campaignId, t.status),
  index("freight_jobs_driver_idx").on(t.driverCharacterId, t.status),
]);

// C-P1 (#411, contrato contratos-I): custódia prisional — entrada,
// regime, progressão, soltura. Origem: flag manual do mestre (V1) ou
// legal_case.sentenciado com pena (integração C-J1). person/character
// e unidade são refs FRACAS; legal_case_id FK fraca (processo pode
// não existir em restores parciais). characters.data.custodia é a
// ponte leve de consulta — sem coluna nova em characters.
export const prisonRecords = sqliteTable("prison_records", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  characterId: text("character_id").notNull(), // ref fraca → characters
  legalCaseId: text("legal_case_id"), // ref fraca → legal_cases
  unidadePlaceId: text("unidade_place_id").notNull(), // ref fraca → world_places (prisão)
  // preventiva|condenado|progredido|solto|fuga
  status: text("status").notNull().default("preventiva"),
  inicioMundoMs: integer("inicio_mundo_ms").notNull(),
  fimPrevistoMundoMs: integer("fim_previsto_mundo_ms"),
  faltamDias: integer("faltam_dias"), // dias de mundo restantes (null = indeterminado)
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  // regime, motivo, progredido_em, solto_em, fuga_em etc.
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("prison_records_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("prison_records_status_idx").on(t.campaignId, t.status),
  index("prison_records_char_idx").on(t.characterId, t.status),
]);

// Combate C1 (#286, contrato TG 7403336502): encontro persistido
// próprio — independente de sessão de Mesa/turns. Ordem de
// iniciativa gravada no encontro (reuso do cálculo de iniciativa.ts).
// participantes/iniciativa/ordem são snapshots JSON — atorId segue a
// convenção da mesa (membershipId p/ jogador, 'npc:{characterId}' p/
// NPC); sem FK física (mesmo critério refs fracas do domínio civil).
export const combatEncounters = sqliteTable("combat_encounters", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  nome: text("nome"),
  // rascunho|ativo|encerrado
  estado: text("estado").notNull().default("ativo"),
  rodada: integer("rodada").notNull().default(1),
  // [{atorId,nome,dados:[],total}] — resultado cru da rolagem de iniciativa
  iniciativa: text("iniciativa", { mode: "json" }).notNull().default([]),
  // [atorId,...] — ordem canônica derivada (total desc, nome, atorId)
  ordem: text("ordem", { mode: "json" }).notNull().default([]),
  // índice do participante com a vez; null = antes do primeiro
  atual: integer("atual"),
  // [{atorId,nome,tipo:'jogador'|'npc',refId}]
  participantes: text("participantes", { mode: "json" }).notNull().default([]),
  local: text("local"), // texto livre do mestre (local físico do encontro)
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  createdBy: text("created_by"), // ref fraca → users
  // dados do mestre: cobertura/LoS declarada, notas etc. (C4 usa)
  data: text("data", { mode: "json" }).notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("combat_encounters_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
  index("combat_encounters_estado_idx").on(t.campaignId, t.estado),
]);

// Novos eventos de ataque são append-only e não regravam o JSON do encontro.
// A sequência é estável por encontro; payload preserva a resolução canônica
// completa. Resoluções anteriores à migration permanecem em data.resolucoes.
export const combatEncounterResolutions = sqliteTable("combat_encounter_resolutions", {
  encounterId: text("encounter_id").notNull().references(() => combatEncounters.id, { onDelete: "cascade" }),
  sequence: integer("sequence").notNull(),
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  payload: text("payload", { mode: "json" }).notNull(),
  createdAt: createdAt(),
}, (t) => [
  primaryKey({
    columns: [t.encounterId, t.sequence],
    name: "combat_encounter_resolutions_encounter_id_sequence_pk",
  }),
  index("combat_encounter_resolutions_encounter_sequence_idx").on(t.encounterId, t.sequence),
  uniqueIndex("combat_encounter_resolutions_encounter_request_uq").on(t.encounterId, t.requestId),
]);

// Decisões D10 vinculadas a encontros são append-only, separadas do JSON mutável
// da mesa. Uma decisão finaliza a ação e grava o payload/hash na mesma tx do
// CAS de tests; eventos antigos continuam em data.acoes.
export const combatEncounterActions = sqliteTable("combat_encounter_actions", {
  encounterId: text("encounter_id").notNull().references(() => combatEncounters.id, { onDelete: "cascade" }),
  sequence: integer("sequence").notNull(),
  requestId: text("request_id").notNull(),
  payloadHash: text("payload_hash").notNull(),
  payload: text("payload", { mode: "json" }).notNull(),
  createdAt: createdAt(),
}, (t) => [
  primaryKey({
    columns: [t.encounterId, t.sequence],
    name: "combat_encounter_actions_encounter_id_sequence_pk",
  }),
  index("combat_encounter_actions_encounter_sequence_idx").on(t.encounterId, t.sequence),
  uniqueIndex("combat_encounter_actions_encounter_request_uq").on(t.encounterId, t.requestId),
]);

// ---------- Contadores de mortes H/MH/V/L (v1.1.4, contrato docs/CONTRATO-CONTADORES-MORTES.md) ----------
// Ocorrência canônica por morte confirmada — criada NA MESMA TX do epoch
// __morte (avaliarMorte). Dedup por UNIQUE(campaignId, victim, morteEm):
// replay/restore nunca duplica. Atribuições são JSON [{characterId, papel,
// estado, em}] — refs FRACAS (sem FK): characters pode ser substituído por
// restore e a ocorrência é histórico auditável, não vínculo vivo.
// Contadores NÃO são coluna — derivados na leitura (ocorrência ativa +
// atribuição ativa); correção remove só o efeito daquele personagem e
// restauração de backup preserva a tabela pelo domínio civil.
// estado: 'ativa' | 'anulada' (falsa morte — 2.3.3)
// categoria: 'H'|'MH'|'V'|'L'|null — espécie da VÍTIMA no momento da
// confirmação; null = desconhecida (não conta até confirmação, 2.1.5).
export const deathOccurrences = sqliteTable("death_occurrences", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  victimCharacterId: text("victim_character_id").notNull(), // ref fraca → characters
  morteEm: text("morte_em").notNull(), // epoch ISO — mesma chave de dedup do __morte
  especieRotulo: text("especie_rotulo"), // rótulo bruto da natureza na confirmação
  categoria: text("categoria"), // 'H'|'MH'|'V'|'L'|null (desconhecida)
  causa: text("causa"),
  estado: text("estado").notNull().default("ativa"), // ativa|anulada
  // [{characterId, papel:'responsavel'|'suspeito', estado:'ativo'|'inocentado', em}]
  atribuidosJson: text("atribuicoes_json", { mode: "json" }).notNull().default([]),
  requestId: text("request_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("death_occurrences_unica_idx").on(t.campaignId, t.victimCharacterId, t.morteEm),
  index("death_occurrences_vitima_idx").on(t.campaignId, t.victimCharacterId),
  index("death_occurrences_request_idx").on(t.campaignId, t.requestId).where(sql`request_id IS NOT NULL`),
]);

// POL-1 (#522, contrato TG 7678118205): denúncia → registro. O relato é
// o que o denunciante AFIRMA — nunca fato confirmado; status inicial
// sempre 'recebida'. characterId é preservado para o Mestre mesmo com
// anonima=true (a projeção pública é quem omite a identidade).
// dados.conhecimentos carrega só o que o denunciante efetivamente viu.
export const denuncias = sqliteTable("denuncias", {
  id: id(),
  campaignId: text("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  origemTipo: text("origem_tipo").notNull(), // jogador|npc
  characterId: text("character_id"), // ref fraca → characters (null só legado)
  relato: text("relato").notNull(), // ≤2000 chars — afirmação do denunciante
  tipoOcorrencia: text("tipo_ocorrencia").notNull(), // enum aberto
  localPlaceId: text("local_place_id"), // ref fraca → world_places
  ocorridoEmMundoMs: integer("ocorrido_em_mundo_ms"), // quando o fato ocorreu (mundo)
  registradoEmMundoMs: integer("registrado_em_mundo_ms").notNull(), // mundo do registro
  anonima: integer("anonima", { mode: "boolean" }).notNull().default(false),
  status: text("status").notNull().default("recebida"), // recebida|classificada|arquivada
  requestId: text("request_id"),
  payloadHash: text("payload_hash"),
  dados: text("dados", { mode: "json" }).notNull().default({}), // conhecimentos declarados
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("denuncias_campaign_status_idx").on(t.campaignId, t.status),
  index("denuncias_character_idx").on(t.campaignId, t.characterId, t.registradoEmMundoMs),
  uniqueIndex("denuncias_request_idx").on(t.campaignId, t.requestId)
    .where(sql`request_id IS NOT NULL`),
]);
