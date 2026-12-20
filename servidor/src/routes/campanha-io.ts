import { Router } from "express";
import { existsSync, mkdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, CAMINHOS } from "../db/index.js";
import {
  campaigns, characters, memberships, users, snapshots, sessions, guilds, sheetVersions, ruleSets,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel } from "../lib/permissoes.js";
import { ehGM } from "../lib/guildas.js";
import { audit } from "../lib/audit.js";
import { emitirCampanha, iniciarBarreiraRestauracao, liberarBarreiraRestauracao, retomarBarreiraPendenteRestauracao, notificarPermissaoAtualizada, reconciliarMembrosAposRestauracao, pausaTesteEmit } from "../lib/io.js";
import { exportarCampanha, exportarPacote, type EstadoCampanha, type PacoteExportacao } from "../lib/estado.js";
import { restaurarEstado, inserirEstado, inserirWorldPlacesPacote, validarWorldPlacesPacote, inserirWorldRoutesPacote, validarWorldRoutesPacote } from "../lib/restaurar.js";
import { validarMarcadoresPacote } from "../lib/map-markers.js";
import { obterChaveAssinatura } from "../lib/assinatura-xp.js";
import type { RelatorioSaneamento } from "../lib/saneamento-importacao.js";
import { limiteUsuario } from "../lib/ratelimit.js";
import { estruturaFichaSchema, todosCampos, validarFicha, type EstruturaFicha } from "../lib/ficha.js";
import type { ConfigSangue } from "../lib/sangue.js";
import { campoEhDefeito, campoEhPoder, defeitosIncompativeisComNatureza, poderesIncompativeisComNatureza } from "../lib/ficha-poder-natureza.js";

const db = getDb();
export const campanhaIORouter = Router({ mergeParams: true });
campanhaIORouter.use(requireAuth);

// Operações pesadas: exportar serializa a campanha inteira; importar grava
// até 80MB de pacote + binários (Etapa 15, R4).
const limiteExportar = limiteUsuario({ nome: "exportar-campanha", janelaMs: 5 * 60_000, max: 12 });
const limiteImportar = limiteUsuario({ nome: "importar-campanha", janelaMs: 10 * 60_000, max: 20 });

/** GET /api/campaigns/:campaignId/exportar — pacote completo da campanha (mestre) */
campanhaIORouter.get("/:campaignId/exportar", requirePapel("mestre"), limiteExportar, async (req, res) => {
  const pacote = await exportarPacote(req.params.campaignId);
  await audit(req, "campanha.exportada", { campaignId: req.params.campaignId });
  res.setHeader("content-disposition", `attachment; filename="campanha-${req.params.campaignId}.json"`);
  res.json(pacote);
});

const importarSchema = z.object({
  pacote: z.unknown(),
  modo: z.enum(["nova", "substituir"]).default("nova"),
  campaignId: z.string().optional(),
  confirmacao: z.string().optional(),
});

function pacoteValido(p: unknown): p is PacoteExportacao {
  const pacote = p as PacoteExportacao;
  return !!pacote && pacote.versao === 1 && typeof pacote.campanhaId === "string"
    && !!pacote.estado && typeof pacote.estado === "object"
    && typeof pacote.estado.campanha === "object" && pacote.estado.campanha !== null
    && Array.isArray(pacote.estado.memberships) && Array.isArray(pacote.estado.characters)
    && typeof pacote.arquivos === "object" && pacote.arquivos !== null;
}

const referenciaLugar = z.string().min(1).nullable();
const coordenadaLugar = z.number().min(0).max(1).nullable();
const lugaresPacoteSchema = z.array(z.object({
  id: z.string().min(1),
  campaignId: z.string().min(1),
  nome: z.string().min(1),
  tipo: z.string().min(1),
  placeTypeId: z.number().int().nullable(),
  organId: referenciaLugar,
  shopId: referenciaLugar,
  territoryId: referenciaLugar,
  parentId: referenciaLugar,
  acesso: z.enum(["livre", "condicionado", "restrito"]),
  acessoRegra: z.string().nullable(),
  posX: coordenadaLugar,
  posY: coordenadaLugar,
  mapaFileId: referenciaLugar,
  data: z.record(z.string(), z.unknown()),
  arquivado: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
}).refine((l) => (l.posX === null) === (l.posY === null))).optional();

/** Garante que todas as entidades do pacote pertencem ao campaignId declarado (anti-adulteração). */
function coerenteComCampanha(estado: EstadoCampanha, cid: string): boolean {
  // Pacotes legados omitem o domínio inteiro; nunca aceite só o ledger de mortes.
  // inserirEstado só importa deathOccurrences quando mapMarkers está presente.
  if (estado.mapMarkers === undefined && estado.deathOccurrences !== undefined) return false;
  const lugares = lugaresPacoteSchema.safeParse(estado.worldPlaces);
  if (!lugares.success) return false;
  const ids = new Set<string>();
  for (const l of lugares.data ?? []) {
    if (l.campaignId !== cid || ids.has(l.id)) return false;
    ids.add(l.id);
  }
  const colecoes = [
    estado.memberships, estado.invitations, estado.sheetTemplates, estado.characters,
    estado.ruleSets, estado.itemTemplates, estado.vehicles, estado.financialAccounts,
    estado.moneyTransactions, estado.shops, estado.shopManagers, estado.shopOffers,
    estado.shopOrders, estado.sessions, estado.chatMessages, estado.rolls,
    estado.tests, estado.notes, estado.files, estado.folders,
    estado.combatEncounters ?? [], estado.deathOccurrences,
    estado.properties, estado.factions, estado.factionMembers, estado.factionKnowledge,
    estado.factionAccessGrants, estado.factionEvidence,
    estado.experimentalInstallations, estado.experimentalInstallationStaff,
    estado.experimentalInstallationAccess, estado.experimentalInstallationTasks,
    estado.experimentalInstallationAssets, estado.experimentalInstallationSubjects,
  ];
  const colecoesCoerentes = colecoes.every((rows) =>
    (rows ?? []).every((r) => (r as { campaignId?: string }).campaignId === cid));
  const soc1 = [estado.factions, estado.factionMembers, estado.factionKnowledge, estado.factionAccessGrants, estado.factionEvidence];
  const exp1 = [estado.experimentalInstallations, estado.experimentalInstallationStaff, estado.experimentalInstallationAccess,
    estado.experimentalInstallationTasks, estado.experimentalInstallationAssets, estado.experimentalInstallationSubjects];
  // Os domínios são envelopes atômicos: não aceite pacote parcial que
  // restaure instalações sem ACL/dependências ou facções sem concessões.
  if (soc1.some((rows) => rows !== undefined) && soc1.some((rows) => !Array.isArray(rows))) return false;
  if (exp1.some((rows) => rows !== undefined) &&
      (exp1.some((rows) => !Array.isArray(rows)) || !Array.isArray(estado.properties) || soc1.some((rows) => !Array.isArray(rows)))) return false;
  const factionIds = new Set((estado.factions ?? []).map((r) => r.id));
  const factionMemberById = new Map((estado.factionMembers ?? []).map((r) => [r.id, r]));
  const knowledgeById = new Map((estado.factionKnowledge ?? []).map((r) => [r.id, r]));
  const propertyIds = new Set((estado.properties ?? []).map((r) => r.id));
  const factionById = new Map((estado.factions ?? []).map((r) => [r.id, r]));
  const propertyById = new Map((estado.properties ?? []).map((r) => [r.id, r]));
  const installationIds = new Set((estado.experimentalInstallations ?? []).map((r) => r.id));
  const installationById = new Map((estado.experimentalInstallations ?? []).map((r) => [r.id, r]));
  const staffById = new Map((estado.experimentalInstallationStaff ?? []).map((r) => [r.id, r]));
  const taskIds = new Set((estado.experimentalInstallationTasks ?? []).map((r) => r.id));
  const characterIds = new Set((estado.characters ?? []).map((r) => r.id));
  const companyIds = new Set((estado.companies ?? []).map((r) => r.id));
  const membershipIds = new Set((estado.memberships ?? []).map((r) => r.id));
  const employmentIds = new Set((estado.employments ?? []).map((r) => r.id));
  const vehicleIds = new Set((estado.vehicles ?? []).map((r) => r.id));
  const inventoryIds = new Set((estado.inventoryEntries ?? []).map((r) => r.id));
  const equipmentIds = new Set((estado.equipmentEntries ?? []).map((r) => r.id));
  const transactionIds = new Set((estado.moneyTransactions ?? []).map((r) => r.id));
  const socRefsOk =
    (estado.factions ?? []).every((r) => (!r.companyId || companyIds.has(r.companyId)) && (!r.createdByMembershipId || membershipIds.has(r.createdByMembershipId))) &&
    (estado.factionMembers ?? []).every((r) => factionIds.has(r.factionId) && characterIds.has(r.characterId) && (!r.createdByMembershipId || membershipIds.has(r.createdByMembershipId))) &&
    (estado.factionKnowledge ?? []).every((r) => factionIds.has(r.factionId) && (!r.createdByMembershipId || membershipIds.has(r.createdByMembershipId))) &&
    (estado.factionAccessGrants ?? []).every((r) => {
      const member = factionMemberById.get(r.factionMemberId);
      const knowledge = knowledgeById.get(r.targetId);
      return factionIds.has(r.factionId) && !!member && member.factionId === r.factionId &&
        (r.targetType !== "conhecimento" || (!!knowledge && knowledge.factionId === r.factionId)) &&
        (!r.grantedByMembershipId || membershipIds.has(r.grantedByMembershipId)) &&
        (!r.revokedByMembershipId || membershipIds.has(r.revokedByMembershipId));
    }) &&
    (estado.factionEvidence ?? []).every((r) => {
      const knowledge = knowledgeById.get(r.knowledgeId);
      return factionIds.has(r.factionId) && !!knowledge && knowledge.factionId === r.factionId &&
        (!r.recordedByMembershipId || membershipIds.has(r.recordedByMembershipId));
    });
  const expRefsOk =
    (estado.properties ?? []).every((r) => (!r.characterId || characterIds.has(r.characterId)) &&
      (!r.companyId || companyIds.has(r.companyId)) && (!r.occupantCharacterId || characterIds.has(r.occupantCharacterId))) &&
    (estado.experimentalInstallations ?? []).every((r) => {
      const faction = factionById.get(r.factionId);
      const property = propertyById.get(r.propertyId);
      const empresasLigadas = [faction?.companyId, property?.companyId, r.companyId].filter((id): id is string => !!id);
      return !!faction && !!property && new Set(empresasLigadas).size <= 1 &&
        (!r.companyId || companyIds.has(r.companyId)) &&
        (!r.createdByMembershipId || membershipIds.has(r.createdByMembershipId));
    }) &&
    (estado.experimentalInstallationStaff ?? []).every((r) => {
      const installation = installationById.get(r.installationId);
      const factionMember = r.factionMemberId ? factionMemberById.get(r.factionMemberId) : null;
      return !!installation && characterIds.has(r.characterId) &&
        (!r.employmentId || employmentIds.has(r.employmentId)) &&
        (!r.addedByMembershipId || membershipIds.has(r.addedByMembershipId)) &&
        (!r.factionMemberId || (!!factionMember && factionMember.factionId === installation.factionId &&
          factionMember.characterId === r.characterId));
    }) &&
    (estado.experimentalInstallationAccess ?? []).every((r) => {
      const staff = staffById.get(r.staffId);
      return !!staff && staff.installationId === r.installationId &&
        (!r.grantedByMembershipId || membershipIds.has(r.grantedByMembershipId)) &&
        (r.scope !== "tarefa" || r.targetId === "__all__" || taskIds.has(r.targetId));
    }) &&
    (estado.experimentalInstallationTasks ?? []).every((r) => {
      const staff = r.assignedStaffId ? staffById.get(r.assignedStaffId) : null;
      return installationIds.has(r.installationId) &&
        (!r.assignedStaffId || (!!staff && staff.installationId === r.installationId)) &&
        (!r.createdByMembershipId || membershipIds.has(r.createdByMembershipId));
    }) &&
    (estado.experimentalInstallationAssets ?? []).every((r) => installationIds.has(r.installationId) &&
      (!r.linkedByMembershipId || membershipIds.has(r.linkedByMembershipId)) &&
      (r.resourceType === "vehicle" ? vehicleIds.has(r.resourceId) :
       r.resourceType === "inventory" ? inventoryIds.has(r.resourceId) :
       r.resourceType === "equipment" ? equipmentIds.has(r.resourceId) :
       r.resourceType === "money_transaction" ? transactionIds.has(r.resourceId) : false)) &&
    (estado.experimentalInstallationSubjects ?? []).every((r) => installationIds.has(r.installationId) &&
      characterIds.has(r.characterId) && (!r.recordedByMembershipId || membershipIds.has(r.recordedByMembershipId)));
  if (!socRefsOk || !expRefsOk) return false;
  // worldPlaces é opcional em pacotes antigos, mas quando presente precisa
  // ser uma coleção íntegra; não deixe payloads malformados virarem 500.
  const lugaresCoerentes = validarWorldPlacesPacote(estado.worldPlaces, cid) === null;
  // Rotas e marcadores são opcionais em pacotes antigos; toda referência deve
  // permanecer dentro das entidades incluídas no pacote da mesma campanha.
  const rotasCoerentes = validarWorldRoutesPacote(estado.worldRoutes, cid, estado.worldPlaces, estado.files) === null;
  const referenciasMarcadores = {
    lugarIds: new Set((estado.worldPlaces ?? []).map((l) => l.id)),
    deathOccurrenceIds: new Set((estado.deathOccurrences ?? []).map((o) => o.id)),
    personagemIds: new Set(estado.characters.map((p) => p.id)),
  };
  return colecoesCoerentes && lugaresCoerentes && rotasCoerentes
    && validarMarcadoresPacote(estado.mapMarkers, cid, referenciasMarcadores);
}

function objetoJsonPacote(valor: unknown): Record<string, unknown> {
  if (valor && typeof valor === "object" && !Array.isArray(valor)) return valor as Record<string, unknown>;
  if (typeof valor === "string") {
    try {
      const parseado: unknown = JSON.parse(valor);
      if (parseado && typeof parseado === "object" && !Array.isArray(parseado)) return parseado as Record<string, unknown>;
    } catch { /* dados malformados não se tornam regra permissiva */ }
  }
  return {};
}

/** validarFicha aplica o padrão também a null e string vazia. No gate de
 * natureza, esses valores explícitos significam ausência e precisam refletir
 * o que será persistido pelo importador (que grava os dados brutos). */
function preservarNaturezaExplicita(
  dadosValidados: Record<string, unknown>,
  dadosBrutos: Record<string, unknown>,
  config?: ConfigSangue,
): Record<string, unknown> {
  const campo = config?.campoNaturezaId;
  if (typeof campo !== "string" || !Object.prototype.hasOwnProperty.call(dadosBrutos, campo)) {
    return dadosValidados;
  }
  const valor = dadosBrutos[campo];
  if (valor !== null && valor !== "") return dadosValidados;
  return { ...dadosValidados, [campo]: valor };
}

/** Padrões de Poder/Defeito não provam que uma escolha existia no estado
 * persistido. Ao comparar legado, use apenas valores realmente gravados;
 * os demais campos continuam normalizados pela ficha canônica. */
function preservarEscolhasLegadasPersistidas(
  estrutura: EstruturaFicha,
  dadosValidados: Record<string, unknown>,
  dadosBrutos: Record<string, unknown>,
): Record<string, unknown> {
  const dados = { ...dadosValidados };
  for (const campo of todosCampos(estrutura).filter((item) => campoEhPoder(item) || campoEhDefeito(item))) {
    if (Object.prototype.hasOwnProperty.call(dadosBrutos, campo.id)) {
      dados[campo.id] = dadosBrutos[campo.id];
    } else {
      delete dados[campo.id];
    }
  }
  return dados;
}

/** Null/vazio em Poder/Defeito também é ausência explícita no estado novo.
 *  Não aplique o padrão do template sobre esses valores, pois o importador
 *  persiste o payload bruto. Chaves omitidas continuam normalizadas: isso
 *  mantém o gate contra concessão de Poder por default. */
function preservarAusenciaExplicitaEscolhas(
  estrutura: EstruturaFicha,
  dadosValidados: Record<string, unknown>,
  dadosBrutos: Record<string, unknown>,
): Record<string, unknown> {
  const dados = { ...dadosValidados };
  for (const campo of todosCampos(estrutura).filter((item) => campoEhPoder(item) || campoEhDefeito(item))) {
    if (!Object.prototype.hasOwnProperty.call(dadosBrutos, campo.id)) continue;
    const valor = dadosBrutos[campo.id];
    if (valor === null || valor === "") dados[campo.id] = valor;
  }
  return dados;
}

/** Não aceite pacote que injete Poder incompatível com a natureza da ficha.
 *  Usa os mesmos templates, rulesets e validação do POST/PATCH/compras por XP. */
interface ContextoFichaAntesImportacao {
  dados: Record<string, unknown>;
  estrutura?: EstruturaFicha;
  configSangue?: ConfigSangue;
}

function validarPoderesPorNaturezaNoPacote(
  estado: EstadoCampanha,
  dadosAntesPorId: Map<string, ContextoFichaAntesImportacao> = new Map(),
): { personagemId: string; campos: string[]; codigo?: "template_versao_ausente" | "template_estrutura_invalida" }[] {
  // Pacotes v1 mínimos podem omitir coleções vazias.
  const versoes = new Map((estado.sheetVersions ?? []).map((v) => [v.id, v]));
  const regraAtiva = (estado.ruleSets ?? []).find((r) => r.isActive);
  const config = objetoJsonPacote(regraAtiva?.config).sangue as import("../lib/sangue.js").ConfigSangue | undefined;
  const erros: { personagemId: string; campos: string[]; codigo?: "template_versao_ausente" | "template_estrutura_invalida" }[] = [];
  for (const personagem of estado.characters) {
    if (!personagem.templateVersionId) continue;
    const versao = versoes.get(personagem.templateVersionId);
    if (!versao) {
      // Uma referência não resolvida no próprio pacote não pode cair no
      // banco local durante o restore: ela poderia apontar para uma ficha
      // pertencente a outra campanha e escapar da validação semântica.
      erros.push({ personagemId: personagem.id, campos: ["templateVersionId"], codigo: "template_versao_ausente" });
      continue;
    }
    const estruturaRaw = versao.structure;
    const estruturaValor = typeof estruturaRaw === "string"
      ? (() => { try { return JSON.parse(estruturaRaw); } catch { return null; } })()
      : estruturaRaw;
    const estrutura = estruturaFichaSchema.safeParse(estruturaValor);
    if (!estrutura.success) {
      erros.push({ personagemId: personagem.id, campos: ["templateVersionId"], codigo: "template_estrutura_invalida" });
      continue;
    }
    const dadosBrutos = objetoJsonPacote(personagem.data);
    // Igual ao POST/PATCH: aplica padrões do template somente aos campos ausentes
    // e preserva valores explícitos, inclusive false. Erros em campos que
    // participam do gate não podem ser descartados junto com a cópia inválida.
    const validacaoFicha = validarFicha(estrutura.data, dadosBrutos, { estrito: false });
    const dados = preservarNaturezaExplicita(
      preservarAusenciaExplicitaEscolhas(estrutura.data, validacaoFicha.dados, dadosBrutos),
      dadosBrutos,
      config,
    );
    const camposProtegidos = new Set([
      ...todosCampos(estrutura.data)
        .filter((campo) => campoEhPoder(campo) || campoEhDefeito(campo))
        .map((campo) => campo.id),
      ...(typeof config?.campoNaturezaId === "string" ? [config.campoNaturezaId] : []),
    ]);
    const errosCamposProtegidos = Object.keys(validacaoFicha.erros)
      .filter((campoId) => camposProtegidos.has(campoId));
    if (errosCamposProtegidos.length) {
      erros.push({ personagemId: personagem.id, campos: errosCamposProtegidos });
      continue;
    }
    // validarFicha aplica o padrão do template ao campo ausente, mas o
    // importador persiste personagem.data. Materialize a natureza efetiva
    // no pacote antes do restore; caso contrário, a ficha exibida pode ser
    // Meta humano enquanto a progressão lê natureza ausente e bloqueia XP.
    // null/vazio explícitos permanecem ausências explícitas.
    const campoNaturezaId = config?.campoNaturezaId;
    if (typeof campoNaturezaId === "string"
      && !Object.prototype.hasOwnProperty.call(dadosBrutos, campoNaturezaId)
      && Object.prototype.hasOwnProperty.call(dados, campoNaturezaId)) {
      const dadosMaterializados = { ...dadosBrutos, [campoNaturezaId]: dados[campoNaturezaId] };
      personagem.data = typeof personagem.data === "string"
        ? JSON.stringify(dadosMaterializados)
        : dadosMaterializados;
    }
    const dadosAntes = dadosAntesPorId.get(personagem.id);
    // A presença do contexto diferencia importação sem estrutura anterior
    // de PATCH comum (que usa a estrutura atual como identidade do campo).
    const contextoAntes = dadosAntes
      ? { estrutura: dadosAntes.estrutura, config: dadosAntes.configSangue }
      : undefined;
    const camposPoder = poderesIncompativeisComNatureza(
      estrutura.data, dados, config, dadosAntes?.dados, contextoAntes,
    ).map((campo) => campo.id);
    const camposDefeito = defeitosIncompativeisComNatureza(
      estrutura.data, dados, config, dadosAntes?.dados, contextoAntes,
    ).map((campo) => campo.id);
    if (camposPoder.length || camposDefeito.length) {
      erros.push({ personagemId: personagem.id, campos: [...camposPoder, ...camposDefeito] });
    }
  }
  return erros;
}

/** Captura o estado anterior das fichas para validar preservação de escolhas legadas.
 *  Deve ser executado novamente depois da barreira de restauração, pois o
 *  estado pode mudar entre a validação otimista e a drenagem das operações. */
async function capturarContextoFichasAntes(cid: string): Promise<Map<string, ContextoFichaAntesImportacao>> {
  const personagensAtuais = await db.select({
    id: characters.id,
    data: characters.data,
    templateVersionId: characters.templateVersionId,
  }).from(characters).where(eq(characters.campaignId, cid)).all();
  const idsVersoesAntes = [...new Set(
    personagensAtuais.map((personagem) => personagem.templateVersionId).filter((id): id is string => !!id),
  )];
  const versoesAntes = idsVersoesAntes.length
    ? await db.select().from(sheetVersions).where(inArray(sheetVersions.id, idsVersoesAntes)).all()
    : [];
  const versoesAntesPorId = new Map(versoesAntes.map((versao) => [versao.id, versao]));
  const [regrasAntes] = await db.select().from(ruleSets)
    .where(and(eq(ruleSets.campaignId, cid), eq(ruleSets.isActive, true))).limit(1);
  const configSangueAntes = objetoJsonPacote(regrasAntes?.config).sangue as ConfigSangue | undefined;
  const dadosAntesPorId = new Map<string, ContextoFichaAntesImportacao>();
  for (const personagem of personagensAtuais) {
    const dadosBrutos = objetoJsonPacote(personagem.data);
    const versao = personagem.templateVersionId
      ? versoesAntesPorId.get(personagem.templateVersionId)
      : undefined;
    const estruturaAntes = versao
      ? estruturaFichaSchema.safeParse(versao.structure)
      : null;
    if (estruturaAntes?.success) {
      dadosAntesPorId.set(personagem.id, {
        dados: preservarNaturezaExplicita(
          preservarEscolhasLegadasPersistidas(
            estruturaAntes.data,
            validarFicha(estruturaAntes.data, dadosBrutos, { estrito: false }).dados,
            dadosBrutos,
          ),
          dadosBrutos,
          configSangueAntes,
        ),
        estrutura: estruturaAntes.data,
        configSangue: configSangueAntes,
      });
    } else {
      dadosAntesPorId.set(personagem.id, { dados: dadosBrutos, configSangue: configSangueAntes });
    }
  }
  return dadosAntesPorId;
}

/** POST /api/campaigns/importar — importa pacote exportado (Etapa 12) */
campanhaIORouter.post("/importar", limiteImportar, async (req, res) => {
  const body = importarSchema.safeParse(req.body ?? {});
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos" }); return; }
  const { pacote, modo } = body.data;
  if (!pacoteValido(pacote)) { res.status(400).json({ erro: "Pacote de campanha inválido ou incompatível" }); return; }
  const estado = pacote.estado;

  // ---- modo substituir: restaura sobre campanha existente do próprio usuário ----
  if (modo === "substituir") {
    const cid = body.data.campaignId;
    if (!cid) { res.status(400).json({ erro: "campaignId obrigatório no modo substituir" }); return; }
    if (body.data.confirmacao !== "SUBSTITUIR") {
      res.status(400).json({ erro: 'Confirmação obrigatória: { "confirmacao": "SUBSTITUIR" }' }); return;
    }
    const [m] = await db.select().from(memberships)
      .where(and(eq(memberships.campaignId, cid), eq(memberships.userId, req.usuario!.id), eq(memberships.role, "mestre"), eq(memberships.status, "ativo"))).limit(1);
    if (!m) { res.status(403).json({ erro: "Somente o mestre da campanha pode substituí-la" }); return; }
    // Recuperação pendente vem antes da validação semântica do pacote:
    // até repetir o mesmo pacote rejeitado precisa conseguir liberar a campanha.
    const recuperacaoPendente = await retomarBarreiraPendenteRestauracao(cid);
    if (recuperacaoPendente === "ativa") {
      res.status(409).json({ erro: "Já existe uma restauração em andamento nesta campanha" });
      return;
    }
    if (recuperacaoPendente === "falha") {
      res.status(503).json({
        erro: "A campanha permanece protegida enquanto a recuperação das salas não conclui. Repita a operação para retomar a liberação.",
        codigo: "restauracao_recuperacao_pendente",
      });
      return;
    }
    if (pacote.campanhaId !== cid || !coerenteComCampanha(estado, cid)) {
      res.status(400).json({ erro: "O pacote não pertence a esta campanha" }); return;
    }
    const dadosAntesPorId = await capturarContextoFichasAntes(cid);
    const errosNatureza = validarPoderesPorNaturezaNoPacote(estado, dadosAntesPorId);
    if (errosNatureza.length) {
      res.status(422).json({
        erro: errosNatureza.some((item) => item.codigo)
          ? "Pacote referencia uma versão de ficha ausente ou inválida"
          : "Pacote viola as regras de Poder por natureza",
        codigo: errosNatureza.some((item) => item.codigo)
          ? "template_versao_invalida"
          : "poder_natureza_incompativel",
        personagens: errosNatureza,
      });
      return;
    }

    // mesma barreira exclusiva do snapshot: drena leases, evacua
    // sockets e bloqueia entradas/operações ANTES de capturar o
    // estado; uma segunda substituição recebe 409 e NUNCA cria
    // snapshot prévio próprio
    // Janela determinística para provar que a validação será repetida após a drenagem.
    await pausaTesteEmit("importar:pre-barreira");
    const restoreId = await iniciarBarreiraRestauracao(cid);
    if (restoreId === "timeout") {
      res.status(503).json({ erro: "Substituição abortada: operações em andamento não terminaram a tempo — tente novamente" });
      return;
    }
    if (restoreId === "falha") {
      res.status(503).json({ erro: "Substituição abortada: falha ao preparar a barreira — tente novamente" });
      return;
    }
    if (!restoreId) {
      res.status(409).json({ erro: "Já existe uma restauração em andamento nesta campanha" });
      return;
    }
    // REVALIDAÇÃO pós-barreira: o papel de mestre foi verificado antes
    // da drenagem — a membership pode ter mudado nesse intervalo.
    // Sem mestre ativo, libera em modo falha (nada commitado) e 403.
    await pausaTesteEmit("importar:revalidar");
    const [mAgora] = await db.select().from(memberships)
      .where(and(eq(memberships.campaignId, cid), eq(memberships.userId, req.usuario!.id), eq(memberships.role, "mestre"), eq(memberships.status, "ativo"))).limit(1);
    if (!mAgora) {
      await liberarBarreiraRestauracao(cid, restoreId, "falha").catch(() => false);
      res.status(403).json({ erro: "Autorização revogada antes da substituição" });
      return;
    }
    let commitado = false;
    try {
      // A primeira validação é otimista. Depois da barreira, todas as operações
      // anteriores terminaram; releia as fichas para que um PATCH concluído na
      // janela pré-barreira não autorize restaurar uma escolha que já foi removida.
      const dadosAntesPosBarreira = await capturarContextoFichasAntes(cid);
      const errosNaturezaPosBarreira = validarPoderesPorNaturezaNoPacote(estado, dadosAntesPosBarreira);
      if (errosNaturezaPosBarreira.length) {
        const liberouBarreira = await liberarBarreiraRestauracao(cid, restoreId, "falha").catch(() => false);
        if (!liberouBarreira) {
          res.status(503).json({
            erro: "O pacote foi rejeitado, mas a recuperação das salas continua pendente. Repita a operação para retomar a liberação da campanha.",
            codigo: "restauracao_recuperacao_pendente",
          });
          return;
        }
        res.status(422).json({
          erro: errosNaturezaPosBarreira.some((item) => item.codigo)
            ? "Pacote referencia uma versão de ficha ausente ou inválida"
            : "Pacote viola as regras de Poder por natureza",
          codigo: errosNaturezaPosBarreira.some((item) => item.codigo)
            ? "template_versao_invalida"
            : "poder_natureza_incompativel",
          personagens: errosNaturezaPosBarreira,
        });
        return;
      }
      const delayBarreira = Number(process.env.MESTRE_RESTORE_DELAY_MS ?? 0);
      if (process.env.NODE_ENV === "test" && delayBarreira > 0) {
        await new Promise((r) => setTimeout(r, delayBarreira));
      }
      // snapshot do estado atual DEPOIS da drenagem: captura
      // consistente, sem leases em voo (spec §5)
      const preSnapId = crypto.randomUUID();
      await db.insert(snapshots).values({
        id: preSnapId, campaignId: cid, kind: "pre_restauracao",
        description: `Automático — antes de importar pacote sobre a campanha`,
        data: (await exportarCampanha(cid)) as never, createdBy: req.usuario!.id, createdAt: new Date(),
      });
      // membros atuais ANTES de substituir: quem não constar no pacote
      // precisa ser revogado e notificado — consultar só o estado final
      // perderia esses usuários.
      const membrosAntes = await db.select().from(memberships).where(eq(memberships.campaignId, cid));
      const sessoesAntes = (await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.campaignId, cid))).map((s) => s.id);
      let resultado;
      try {
        resultado = await restaurarEstado(cid, estado, {
          gravarArquivos: pacote.arquivos,
          origem: "externa",
          // C3: envelope do pacote — contexto de proveniência da cadeia
          // validada na importação (pacote.campanhaId === cid já foi
          // verificado acima)
          campanhaIdOrigem: pacote.campanhaId,
        });
        commitado = true;
      } catch (e) {
        await liberarBarreiraRestauracao(cid, restoreId, "falha");
        res.status(500).json({ erro: "Falha ao importar/substituir", detalhe: String(e) });
        return;
      }
      const membrosDepois = await db.select().from(memberships).where(eq(memberships.campaignId, cid));
      const sessoesDepois = (await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.campaignId, cid))).map((s) => s.id);
      const rec = await reconciliarMembrosAposRestauracao(cid, membrosAntes, membrosDepois, sessoesAntes, sessoesDepois);
      if (rec.falhas.length) {
        await liberarBarreiraRestauracao(cid, restoreId, "sucesso");
        res.status(500).json({ erro: "Importação aplicada, mas a reconciliação de sockets falhou para alguns membros", detalhes: rec.falhas });
        return;
      }
      const liberou = await liberarBarreiraRestauracao(cid, restoreId, "sucesso");
      if (!liberou) {
        res.status(500).json({ erro: "Importação aplicada, mas a reconstrução das salas falhou — a campanha permanece bloqueada e a recuperação será retomada" });
        return;
      }
      await audit(req, "campanha.importada_substituida", { campaignId: cid, preSnapshotId: preSnapId, ...resultado });
      res.json({ ok: true, campaignId: cid, modo, ...resultado });
      return;
    } catch (e) {
      console.error(`[importar] falha não tratada campanha=${cid}:`, e);
      await liberarBarreiraRestauracao(cid, restoreId, commitado ? "sucesso" : "falha").catch(() => false);
      if (!res.headersSent) {
        res.status(500).json({ erro: commitado ? "Importação aplicada, mas a finalização falhou" : "Falha ao importar/substituir", detalhe: String(e) });
      }
      return;
    }
  }

  // ---- modo nova: cria campanha a partir do pacote ----
  const cid = pacote.campanhaId ?? crypto.randomUUID();
  if (typeof cid !== "string" || !/^[\w-]{8,64}$/.test(cid)) { res.status(400).json({ erro: "Identificador de campanha inválido no pacote" }); return; }
  if (!coerenteComCampanha(estado, cid)) {
    res.status(400).json({ erro: "Pacote inconsistente: entidades de outra campanha" }); return;
  }
  const errosNatureza = validarPoderesPorNaturezaNoPacote(estado);
  if (errosNatureza.length) {
    res.status(422).json({
      erro: "Pacote viola as regras de Poder por natureza",
      codigo: "poder_natureza_incompativel",
      personagens: errosNatureza,
    });
    return;
  }
  const [existente] = await db.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.id, cid)).limit(1);
  if (existente) {
    res.status(409).json({ erro: "Já existe uma campanha com este identificador", sugestao: "Use modo 'substituir' (somente o mestre da campanha) ou edite o pacote." });
    return;
  }

  // membros do pacote precisam existir nesta instalação
  const userIds = [...new Set((estado.memberships as { userId: string }[]).map((m) => m.userId))];
  if (userIds.length) {
    const encontrados = await db.select({ id: users.id }).from(users).where(inArray(users.id, userIds));
    const set = new Set(encontrados.map((u) => u.id));
    const faltando = userIds.filter((u) => !set.has(u));
    if (faltando.length) {
      res.status(422).json({ erro: "O pacote referencia usuários que não existem nesta instalação", usuariosAusentes: faltando.length });
      return;
    }
  }

  // grava binários ANTES da transação: se o SQLite falhar, removemos apenas o
  // que esta operação criou (arquivos preexistentes nunca são tocados)
  const baseDir = resolve(CAMINHOS.arquivos, cid);
  const gravados = new Set<string>();
  for (const [fileId, arq] of Object.entries(pacote.arquivos ?? {})) {
    const meta = (estado.files as { id: string; storageName: string | null }[]).find((f) => f.id === fileId);
    if (!meta?.storageName || !arq?.conteudo) continue;
    const destino = resolve(baseDir, meta.storageName);
    if (!destino.startsWith(baseDir + sep) || gravados.has(destino)) continue;
    try {
      mkdirSync(baseDir, { recursive: true });
      writeFileSync(destino, Buffer.from(arq.conteudo, "base64"));
      gravados.add(destino);
    } catch { /* best-effort: arquivo fica ausente, metadados ainda importam */ }
  }

  // guildId vem do pacote e pode ser forjado: só é honrado se o
  // importador for ADMIN ou GM ativo daquela guilda — caso contrário
  // a campanha nasceria vinculada à guilda de terceiros (IDOR).
  // (validado ANTES da transação: better-sqlite3 não aceita await dentro)
  const camposCampanha = estado.campanha as Record<string, unknown>;
  const guildIdPacote = typeof camposCampanha.guildId === "string" ? camposCampanha.guildId : null;
  let guildIdValido: string | null = null;
  if (guildIdPacote) {
    const [g] = await db.select({ id: guilds.id }).from(guilds)
      .where(and(eq(guilds.id, guildIdPacote), eq(guilds.status, "ativa"))).limit(1);
    if (g && (req.usuario!.isAdmin || (await ehGM(g.id, req.usuario!.id)))) guildIdValido = g.id;
  }

  const precisaMembroExtra = !(estado.memberships as { userId: string }[]).some((m) => m.userId === req.usuario!.id);
  // B1: chave de assinatura da instalação para verificar proveniência
  // do ledger XP — fora da transação (get-or-create em server_settings).
  const chaveAssinatura = await obterChaveAssinatura(db);
  let saneamento: RelatorioSaneamento | null = null;
  try {
    db.transaction((tx) => {
      const { id: _i, ownerId: _o, createdAt: _c, updatedAt: _u, ...campos } = camposCampanha;
      tx.insert(campaigns).values({
        id: cid, ownerId: req.usuario!.id,
        ...(campos as object),
        guildId: guildIdValido,
        createdAt: new Date(), updatedAt: new Date(),
      } as never).run();
      // pacote externo: origem "externa" — metadados reservados passam
      // por validação/saneamento e o relatório vai para resposta+auditoria.
      // B1: chave de assinatura buscada antes da transação (get-or-create).
      saneamento = inserirEstado(tx, estado, {
        origem: "externa",
        chaveAssinatura,
        campanhaIdOrigem: pacote.campanhaId,
      });
      if (modo === "nova") {
        // A campanha recém-importada começa no relógio local (normalmente 0).
        // Não carregue a trava temporal do NPC do relógio da origem, senão
        // ele pode aguardar vários ticks antes da primeira leitura.
        const npcs = tx.select({ id: characters.id, data: characters.data })
          .from(characters).where(and(
            eq(characters.campaignId, cid), eq(characters.isNpc, true),
          )).all();
        for (const npc of npcs) {
          const dados = npc.data && typeof npc.data === "object" && !Array.isArray(npc.data)
            ? npc.data as Record<string, unknown> : {};
          const simulacao = dados.__simulacao && typeof dados.__simulacao === "object"
            && !Array.isArray(dados.__simulacao)
              ? dados.__simulacao as Record<string, unknown> : null;
          // N-VIVO-4: viagem/jornada referenciam placeIds/rotas da
          // campanha de ORIGEM — nunca podem atravessar o import
          // (contrato: zero progresso herdado, zero rota entre campanhas).
          const dadosLimpos = { ...dados };
          delete dadosLimpos.__viagem;
          delete dadosLimpos.__jornada;
          if (!simulacao && dados.__viagem === undefined && dados.__jornada === undefined) continue;
          tx.update(characters).set({
            data: {
              ...dadosLimpos,
              ...(simulacao ? {
                __simulacao: {
                  ...simulacao,
                  mundoMs: null,
                  ultimaLeituraInternetMundoMs: null,
                },
              } : {}),
            },
          }).where(eq(characters.id, npc.id)).run();
        }
      }
      inserirWorldPlacesPacote(tx, cid, estado.worldPlaces);
      inserirWorldRoutesPacote(tx, cid, estado.worldRoutes, estado.worldPlaces, estado.files);
      // garante o importador como mestre mesmo que o pacote não o tenha
      if (precisaMembroExtra) {
        tx.insert(memberships).values({
          id: crypto.randomUUID(), campaignId: cid, userId: req.usuario!.id, role: "mestre",
          permissions: {}, status: "ativo", joinedAt: new Date(), createdAt: new Date(), updatedAt: new Date(),
        } as never).run();
      }
    });
  } catch (e) {
    // rollback dos artefatos físicos criados por esta operação
    for (const p of gravados) { try { rmSync(p); } catch { /* ignora */ } }
    try { rmdirSync(baseDir); } catch { /* diretório pode ter conteúdo preexistente */ }
    res.status(422).json({ erro: "Falha de integridade ao importar pacote", detalhe: String(e) });
    return;
  }

  // A importação pode criar/reactivar memberships de usuários já conectados
  // (userIds validados acima) — notifica cada um com seu papel/status atuais.
  const membrosImportados = await db.select().from(memberships).where(eq(memberships.campaignId, cid));
  for (const m of membrosImportados) {
    notificarPermissaoAtualizada(cid, { userId: m.userId, role: m.role, status: m.status, permissions: m.permissions });
  }
  await audit(req, "campanha.importada", { campaignId: cid, arquivosGravados: gravados.size, saneamento });
  res.status(201).json({ ok: true, campaignId: cid, modo, arquivosGravados: gravados.size, saneamento });
});
