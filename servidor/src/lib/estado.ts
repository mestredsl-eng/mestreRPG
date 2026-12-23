import { readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import { asc, eq, inArray, getTableColumns } from "drizzle-orm";
import { getDb, CAMINHOS } from "../db/index.js";
import {
  assinarLedgerXp, assinarPacoteV2, obterChaveAssinatura, impressaoDigitalFicha,
  impressaoDigitalRegras, xpSemAssinaturaRaiz, type ContextoAssinatura,
} from "./assinatura-xp.js";
import {
  campaigns, memberships, invitations, sheetTemplates, sheetVersions, characters, characterFields,
  ruleSets, ruleDefinitions, itemTemplates, inventoryEntries, equipmentEntries, vehicles, vehicleRentals,
  financialAccounts, moneyTransactions, shops, shopManagers, shopOffers, shopOrders, companies,
  employments, companyManagers, jobOpenings, jobApplications, properties,
  experimentalInstallations, experimentalInstallationStaff, experimentalInstallationAccess,
  experimentalInstallationTasks, experimentalInstallationAssets, experimentalInstallationSubjects,
  payrollObligations, payrollSettlements,
  sessions, turns, chatMessages, rolls, tests, notes, files, folders, noteAttachments,
  combatEncounters, combatEncounterResolutions, combatEncounterActions, combatEncounterEffectEvents, deathOccurrences, worldPlaces, worldRoutes, mapMarkers,
  factions, factionMembers, factionKnowledge, factionAccessGrants, factionEvidence,
} from "../db/schema.js";

export interface EstadoCampanha {
  campanha: Record<string, unknown>;
  memberships: (typeof memberships.$inferSelect)[];
  invitations: (typeof invitations.$inferSelect)[];
  sheetTemplates: (typeof sheetTemplates.$inferSelect)[];
  sheetVersions: (typeof sheetVersions.$inferSelect)[];
  characters: (typeof characters.$inferSelect)[];
  characterFields: (typeof characterFields.$inferSelect)[];
  ruleSets: (typeof ruleSets.$inferSelect)[];
  ruleDefinitions: (typeof ruleDefinitions.$inferSelect)[];
  itemTemplates: (typeof itemTemplates.$inferSelect)[];
  inventoryEntries: (typeof inventoryEntries.$inferSelect)[];
  equipmentEntries: (typeof equipmentEntries.$inferSelect)[];
  vehicles: (typeof vehicles.$inferSelect)[];
  vehicleRentals: (typeof vehicleRentals.$inferSelect)[];
  financialAccounts: (typeof financialAccounts.$inferSelect)[];
  moneyTransactions: (typeof moneyTransactions.$inferSelect)[];
  shops: (typeof shops.$inferSelect)[];
  shopManagers: (typeof shopManagers.$inferSelect)[];
  shopOffers: (typeof shopOffers.$inferSelect)[];
  shopOrders: (typeof shopOrders.$inferSelect)[];
  companies: (typeof companies.$inferSelect)[];
  employments: (typeof employments.$inferSelect)[];
  payrollSettlements: (typeof payrollSettlements.$inferSelect)[];
  payrollObligations: (typeof payrollObligations.$inferSelect)[];
  companyManagers: (typeof companyManagers.$inferSelect)[];
  jobOpenings: (typeof jobOpenings.$inferSelect)[];
  jobApplications: (typeof jobApplications.$inferSelect)[];
  sessions: (typeof sessions.$inferSelect)[];
  turns: (typeof turns.$inferSelect)[];
  chatMessages: (typeof chatMessages.$inferSelect)[];
  rolls: (typeof rolls.$inferSelect)[];
  tests: (typeof tests.$inferSelect)[];
  notes: (typeof notes.$inferSelect)[];
  files: (typeof files.$inferSelect)[];
  folders: (typeof folders.$inferSelect)[];
  noteAttachments: (typeof noteAttachments.$inferSelect)[];
  // Combate C1: opcional como deathOccurrences — pacotes antigos não
  // carregam o campo; restore trata ausência como lista vazia.
  combatEncounters?: (typeof combatEncounters.$inferSelect)[];
  combatEncounterResolutions?: (typeof combatEncounterResolutions.$inferSelect)[];
  combatEncounterActions?: (typeof combatEncounterActions.$inferSelect)[];
  combatEncounterEffectEvents?: (typeof combatEncounterEffectEvents.$inferSelect)[];
  // SOC-1: facções ocultas — preservadas na exportação/restauração com
  // ACL e escopo de campanha; replay não duplica estado.
  factions: (typeof factions.$inferSelect)[];
  factionMembers: (typeof factionMembers.$inferSelect)[];
  factionKnowledge: (typeof factionKnowledge.$inferSelect)[];
  factionAccessGrants: (typeof factionAccessGrants.$inferSelect)[];
  factionEvidence: (typeof factionEvidence.$inferSelect)[];
  properties?: (typeof properties.$inferSelect)[];
  experimentalInstallations?: (typeof experimentalInstallations.$inferSelect)[];
  experimentalInstallationStaff?: (typeof experimentalInstallationStaff.$inferSelect)[];
  experimentalInstallationAccess?: (typeof experimentalInstallationAccess.$inferSelect)[];
  experimentalInstallationTasks?: (typeof experimentalInstallationTasks.$inferSelect)[];
  experimentalInstallationAssets?: (typeof experimentalInstallationAssets.$inferSelect)[];
  experimentalInstallationSubjects?: (typeof experimentalInstallationSubjects.$inferSelect)[];
  // v1.1.4 contadores de mortes: ocorrências canônicas + atribuições.
  // Opcional para pacotes antigos. Quando mapMarkers também está ausente,
  // restore preserva o domínio atual de marcadores + ocorrências como unidade
  // referencial; quando mapMarkers vem declarado, ambos são substituídos
  // atomicamente e ausência de deathOccurrences equivale a lista vazia.
  deathOccurrences?: (typeof deathOccurrences.$inferSelect)[];
  // Cartografia #546: lugares do mundo com posição no mapa.
  worldPlaces?: (typeof worldPlaces.$inferSelect)[];
  // N-MAPA-3: grafo físico explícito; opcional para compatibilidade com pacotes antigos.
  worldRoutes?: (typeof worldRoutes.$inferSelect)[];
  mapMarkers?: (typeof mapMarkers.$inferSelect)[];
}

/** Exporta o estado completo da campanha (spec §4/§5). */
export async function exportarCampanha(campaignId: string): Promise<EstadoCampanha> {
  const db = getDb();
  const campanha = (await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).limit(1))[0];
  const tplIds = (await db.select({ id: sheetTemplates.id }).from(sheetTemplates).where(eq(sheetTemplates.campaignId, campaignId))).map((r) => r.id);
  const charIds = (await db.select({ id: characters.id }).from(characters).where(eq(characters.campaignId, campaignId))).map((r) => r.id);
  const sessIds = (await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.campaignId, campaignId))).map((r) => r.id);
  const ruleSetIds = (await db.select({ id: ruleSets.id }).from(ruleSets).where(eq(ruleSets.campaignId, campaignId))).map((r) => r.id);
  const noteIds = (await db.select({ id: notes.id }).from(notes).where(eq(notes.campaignId, campaignId))).map((r) => r.id);
  const fileIds = (await db.select({ id: files.id }).from(files).where(eq(files.campaignId, campaignId))).map((r) => r.id);
  const encontrosCombate = await db.select().from(combatEncounters)
    .where(eq(combatEncounters.campaignId, campaignId));
  const idsEncontrosCombate = encontrosCombate.map((encontro) => encontro.id);
  const resolucoesCombateExportadas: (typeof combatEncounterResolutions.$inferSelect)[] = [];
  for (let inicio = 0; inicio < idsEncontrosCombate.length; inicio += 900) {
    const lote = idsEncontrosCombate.slice(inicio, inicio + 900);
    resolucoesCombateExportadas.push(...await db.select().from(combatEncounterResolutions)
      .where(inArray(combatEncounterResolutions.encounterId, lote))
      .orderBy(asc(combatEncounterResolutions.encounterId), asc(combatEncounterResolutions.sequence)));
  }
  resolucoesCombateExportadas.sort((a, b) =>
    a.encounterId.localeCompare(b.encounterId) || a.sequence - b.sequence,
  );
  const acoesCombateExportadas: (typeof combatEncounterActions.$inferSelect)[] = [];
  for (let inicio = 0; inicio < idsEncontrosCombate.length; inicio += 900) {
    const lote = idsEncontrosCombate.slice(inicio, inicio + 900);
    acoesCombateExportadas.push(...await db.select().from(combatEncounterActions)
      .where(inArray(combatEncounterActions.encounterId, lote))
      .orderBy(asc(combatEncounterActions.encounterId), asc(combatEncounterActions.sequence)));
  }
  acoesCombateExportadas.sort((a, b) =>
    a.encounterId.localeCompare(b.encounterId) || a.sequence - b.sequence,
  );
  const efeitosCombateExportados: (typeof combatEncounterEffectEvents.$inferSelect)[] = [];
  for (let inicio = 0; inicio < idsEncontrosCombate.length; inicio += 900) {
    const lote = idsEncontrosCombate.slice(inicio, inicio + 900);
    efeitosCombateExportados.push(...await db.select().from(combatEncounterEffectEvents)
      .where(inArray(combatEncounterEffectEvents.encounterId, lote))
      .orderBy(asc(combatEncounterEffectEvents.encounterId), asc(combatEncounterEffectEvents.sequence)));
  }
  efeitosCombateExportados.sort((a, b) =>
    a.encounterId.localeCompare(b.encounterId) || a.sequence - b.sequence,
  );

  const { id: _id, createdAt: _c, updatedAt: _u, ownerId: _o, ...restoCampanha } = campanha ?? {};

  return {
    campanha: restoCampanha as Record<string, unknown>,
    memberships: await db.select().from(memberships).where(eq(memberships.campaignId, campaignId)),
    invitations: await db.select().from(invitations).where(eq(invitations.campaignId, campaignId)),
    sheetTemplates: await db.select().from(sheetTemplates).where(eq(sheetTemplates.campaignId, campaignId)),
    sheetVersions: tplIds.length ? await db.select().from(sheetVersions).where(inArray(sheetVersions.templateId, tplIds)) : [],
    characters: await db.select().from(characters).where(eq(characters.campaignId, campaignId)),
    characterFields: charIds.length ? await db.select().from(characterFields).where(inArray(characterFields.characterId, charIds)) : [],
    ruleSets: await db.select().from(ruleSets).where(eq(ruleSets.campaignId, campaignId)),
    ruleDefinitions: ruleSetIds.length ? await db.select().from(ruleDefinitions).where(inArray(ruleDefinitions.ruleSetId, ruleSetIds)) : [],
    itemTemplates: await db.select().from(itemTemplates).where(eq(itemTemplates.campaignId, campaignId)),
    inventoryEntries: charIds.length ? await db.select().from(inventoryEntries).where(inArray(inventoryEntries.characterId, charIds)) : [],
    equipmentEntries: charIds.length ? await db.select().from(equipmentEntries).where(inArray(equipmentEntries.characterId, charIds)) : [],
    vehicles: await db.select().from(vehicles).where(eq(vehicles.campaignId, campaignId)),
    vehicleRentals: await db.select().from(vehicleRentals).where(eq(vehicleRentals.campaignId, campaignId)),
    financialAccounts: await db.select().from(financialAccounts).where(eq(financialAccounts.campaignId, campaignId)),
    moneyTransactions: await db.select().from(moneyTransactions).where(eq(moneyTransactions.campaignId, campaignId)),
    shops: await db.select().from(shops).where(eq(shops.campaignId, campaignId)),
    shopManagers: await db.select().from(shopManagers).where(eq(shopManagers.campaignId, campaignId)),
    shopOffers: await db.select().from(shopOffers).where(eq(shopOffers.campaignId, campaignId)),
    shopOrders: await db.select().from(shopOrders).where(eq(shopOrders.campaignId, campaignId)),
    companies: await db.select().from(companies).where(eq(companies.campaignId, campaignId)),
    properties: await db.select().from(properties).where(eq(properties.campaignId, campaignId)),
    experimentalInstallations: await db.select().from(experimentalInstallations).where(eq(experimentalInstallations.campaignId, campaignId)),
    experimentalInstallationStaff: await db.select().from(experimentalInstallationStaff).where(eq(experimentalInstallationStaff.campaignId, campaignId)),
    experimentalInstallationAccess: await db.select().from(experimentalInstallationAccess).where(eq(experimentalInstallationAccess.campaignId, campaignId)),
    experimentalInstallationTasks: await db.select().from(experimentalInstallationTasks).where(eq(experimentalInstallationTasks.campaignId, campaignId)),
    experimentalInstallationAssets: await db.select().from(experimentalInstallationAssets).where(eq(experimentalInstallationAssets.campaignId, campaignId)),
    experimentalInstallationSubjects: await db.select().from(experimentalInstallationSubjects).where(eq(experimentalInstallationSubjects.campaignId, campaignId)),
    employments: await db.select().from(employments).where(eq(employments.campaignId, campaignId)),
    // F6d 0072: settlements antes de obligations (referência lógica
    // settlement_id — mesma ordem do restaurar).
    payrollSettlements: await db.select().from(payrollSettlements).where(eq(payrollSettlements.campaignId, campaignId)),
    payrollObligations: await db.select().from(payrollObligations).where(eq(payrollObligations.campaignId, campaignId)),
    companyManagers: await db.select().from(companyManagers).where(eq(companyManagers.campaignId, campaignId)),
    jobOpenings: await db.select().from(jobOpenings).where(eq(jobOpenings.campaignId, campaignId)),
    jobApplications: await db.select().from(jobApplications).where(eq(jobApplications.campaignId, campaignId)),
    // vtt_state corrompido não pode impedir exportação/snapshot da campanha
    sessions: await (async () => {
      try {
        return await db.select().from(sessions).where(eq(sessions.campaignId, campaignId));
      } catch (e) {
        console.error("[vtt] falha ao exportar sessões (vtt_state inválido?) — exportando sem o estado VTT:", e);
        const { vttState: _omit, ...cols } = getTableColumns(sessions);
        const rows = await db.select(cols).from(sessions).where(eq(sessions.campaignId, campaignId));
        return rows.map((r) => ({ ...r, vttState: null }));
      }
    })(),
    turns: sessIds.length ? await db.select().from(turns).where(inArray(turns.sessionId, sessIds)) : [],
    chatMessages: await db.select().from(chatMessages).where(eq(chatMessages.campaignId, campaignId)),
    rolls: await db.select().from(rolls).where(eq(rolls.campaignId, campaignId)),
    tests: await db.select().from(tests).where(eq(tests.campaignId, campaignId)),
    notes: await db.select().from(notes).where(eq(notes.campaignId, campaignId)),
    files: await db.select().from(files).where(eq(files.campaignId, campaignId)),
    folders: await db.select().from(folders).where(eq(folders.campaignId, campaignId)),
    noteAttachments: noteIds.length && fileIds.length
      ? await db.select().from(noteAttachments).where(inArray(noteAttachments.noteId, noteIds))
      : [],
    combatEncounters: encontrosCombate,
    combatEncounterResolutions: resolucoesCombateExportadas,
    combatEncounterActions: acoesCombateExportadas,
    combatEncounterEffectEvents: efeitosCombateExportados,
    // Contadores de mortes (v1.1.4): ledger de ocorrências viaja com o
    // pacote — restore/snapshot preservam contadores e atribuições.
    deathOccurrences: await db.select().from(deathOccurrences).where(eq(deathOccurrences.campaignId, campaignId)),
    // Cartografia #546: lugares do mundo com posição no mapa.
    worldPlaces: await db.select().from(worldPlaces).where(eq(worldPlaces.campaignId, campaignId)),
    worldRoutes: await db.select().from(worldRoutes).where(eq(worldRoutes.campaignId, campaignId)),
    mapMarkers: await db.select().from(mapMarkers).where(eq(mapMarkers.campaignId, campaignId)),
    // SOC-1: facções ocultas — exportadas com ACL e escopo de campanha.
    factions: await db.select().from(factions).where(eq(factions.campaignId, campaignId)),
    factionMembers: await db.select().from(factionMembers).where(eq(factionMembers.campaignId, campaignId)),
    factionKnowledge: await db.select().from(factionKnowledge).where(eq(factionKnowledge.campaignId, campaignId)),
    factionAccessGrants: await db.select().from(factionAccessGrants).where(eq(factionAccessGrants.campaignId, campaignId)),
    factionEvidence: await db.select().from(factionEvidence).where(eq(factionEvidence.campaignId, campaignId)),
  };
}

export interface PacoteExportacao {
  versao: 1;
  exportadoEm: string;
  campanhaId: string;
  estado: EstadoCampanha;
  /** Conteúdo dos arquivos físicos em base64, indexado por fileId. */
  arquivos: Record<string, { conteudo: string; mimeType: string | null }>;
}

/** Monta o pacote de exportação da campanha incluindo os binários dos arquivos. */
export async function exportarPacote(campaignId: string): Promise<PacoteExportacao> {
  const estado = await exportarCampanha(campaignId);
  const db = getDb();
  const baseDir = resolve(CAMINHOS.arquivos, campaignId);
  const arquivos: PacoteExportacao["arquivos"] = {};
  for (const f of estado.files) {
    if (!f.storageName) continue;
    const caminho = resolve(baseDir, f.storageName);
    if (!caminho.startsWith(baseDir + sep)) continue;
    try {
      arquivos[f.id] = { conteudo: readFileSync(caminho).toString("base64"), mimeType: f.mimeType ?? null };
    } catch { /* arquivo físico ausente — metadados ainda exportados */ }
  }

  // Issue #162/B1-B2: assina o ledger XP de cada personagem — o pacote
  // não pode ser sua própria autoridade. A chave fica em server_settings
  // (não exportada); a assinatura cobre personagem, ledger integral e a
  // impressão digital das regras do pacote.
  const chave = await obterChaveAssinatura(db);
  const ctxAss: ContextoAssinatura = {
    chave,
    regrasFp: impressaoDigitalRegras(estado.ruleSets, estado.ruleDefinitions),
    // Issue #186/C3: a campanha de origem é o envelope do pacote —
    // contexto de proveniência validado na importação (NÃO entra no
    // payload canônico assinado). Em "nova" o id é preservado; em
    // "substituir" pacote.campanhaId === campaignId (validado na rota).
    campanhaIdOrigem: campaignId,
  };
  // C3 (bloqueio 2 — fail-closed): a v2 só é emitida quando TODOS os
  // elos do fingerprint existem de verdade. Regras do pacote:
  //   - exatamente UM ruleset ativo, sem IDs duplicados;
  //   - `config.sangue` do ruleset ativo presente e objeto;
  //   - personagem com templateVersionId → sheetVersion PUBLICADA
  //     (publishedAt) com structure → sheetTemplate da MESMA campanha.
  // Qualquer elo ausente → o personagem NÃO recebe v2 (seu __xp segue
  // com sig v1 e seu __sangue fica sem prova — a importação descarta).
  const idsRulesVistos = new Set<string>();
  let rulesIdsDuplicados = false;
  for (const r of estado.ruleSets ?? []) {
    const id = String((r as { id?: unknown }).id ?? "");
    if (idsRulesVistos.has(id)) rulesIdsDuplicados = true;
    idsRulesVistos.add(id);
  }
  const rsAtivosExp = (estado.ruleSets ?? []).filter((r) => r.isActive === true || (r as { isActive?: unknown }).isActive === 1);
  const rsUnicoExp = !rulesIdsDuplicados && rsAtivosExp.length === 1 ? rsAtivosExp[0] : null;
  const configSangueExport = rsUnicoExp
    ? ((rsUnicoExp.config as Record<string, unknown> | undefined)?.sangue ?? null)
    : null;
  const pacoteSangueElegivel =
    !!rsUnicoExp &&
    !!configSangueExport && typeof configSangueExport === "object" && !Array.isArray(configSangueExport);
  const versaoPorIdExp = new Map(
    (estado.sheetVersions ?? []).map((v) => [String(v.id), v]),
  );
  const templatePorIdExp = new Map(
    (estado.sheetTemplates ?? []).map((t) => [String(t.id), t]),
  );
  const fichaFpExport = (row: (typeof estado.characters)[number]): string | null => {
    if (!pacoteSangueElegivel) return null;
    const tvId = (row as { templateVersionId?: unknown }).templateVersionId;
    if (typeof tvId !== "string" || !tvId) return null;
    const ver = versaoPorIdExp.get(tvId);
    if (!ver || ver.publishedAt == null || ver.structure == null) return null;
    const tpl = templatePorIdExp.get(String(ver.templateId ?? ""));
    if (!tpl || tpl.campaignId !== campaignId) return null;
    return impressaoDigitalFicha({
      templateVersionId: tvId,
      estrutura: ver.structure,
      configSangue: configSangueExport,
    });
  };
  for (const row of estado.characters ?? []) {
    const data = row.data as Record<string, unknown> | null;
    if (!data || typeof data !== "object") continue;
    const xp = data.__xp;
    const sangue = data.__sangue;
    // C3: personagem com ledger Sangue recebe assinatura CONJUNTA v2
    // (`__sangue_sig`, propriedade irmã do ledger) cobrindo XP+Sangue+
    // regrasFp+fichaFp — a cadeia até a campanha de origem é validada
    // como proveniência, não assinada. O `sig` v1 residual de
    // `__xp` é removido — nunca coexistem credenciais de transporte.
    if (sangue !== undefined && sangue !== null) {
      const fichaFp = fichaFpExport(row);
      if (fichaFp !== null) {
        const xpSem = xpSemAssinaturaRaiz(xp);
        data.__sangue_sig = assinarPacoteV2(ctxAss, {
          personagemId: String(row.id),
          xp: xpSem,
          sangue,
          fichaFp,
        });
        if (xp && typeof xp === "object" && !Array.isArray(xp)) {
          delete (xp as Record<string, unknown>).sig;
        }
        continue;
      }
      // cadeia incompleta → sem v2: __xp cai no fluxo v1 abaixo e
      // __sangue viaja sem prova (importação descarta + reporta)
    }
    if (!xp || typeof xp !== "object" || Array.isArray(xp)) continue;
    const xpObj = xp as Record<string, unknown>;
    const { sig: _antiga, ...xpSem } = xpObj;
    xpObj.sig = assinarLedgerXp(ctxAss, String(row.id), xpSem);
  }
  return { versao: 1, exportadoEm: new Date().toISOString(), campanhaId: campaignId, estado, arquivos };
}
