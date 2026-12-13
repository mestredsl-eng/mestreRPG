// Domínio civil/órgãos/território — 1.1.3 fatia 1 (#411).
// Contrato TG (issue #411): cadastro civil é documento institucional
// separado da ficha; dadosRestritos NUNCA é público; eventos em
// civil_registry_events (append-only, consultável por órgão);
// org_members com membershipId NULL = NPC do órgão.
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/index.js";
import {
  characters, civilRecords, memberships, civilRegistryEvents,
} from "../db/schema.js";
import type { Tx } from "./titularidade.js";
import { classificarEventoCivil, projetarTimeline, registrarMemoriaDoSujeitoNpc } from "./timeline.js";


// ---------- Eventos (trilha append-only) ----------

export type AcaoEventoCivil =
  | "territorio.criar" | "territorio.alterar" | "territorio.excluir"
  | "territorio.rebaixar" // filho direto perdeu parentId na exclusão do pai (TG 7269128655)
  | "territorio.zoneamento" // C-Z1 (#411): zone_rules de data.zoneamento mudaram
  | "civil.criar" | "civil.alterar" | "civil.validar"
  | "orgao.criar" | "orgao.alterar"
  | "orgao.nomear" | "orgao.exonerar" | "orgao.sucessao"
  | "orgao.avaliar" | "orgao.promover" | "orgao.mandato_prorrogar" // F5b (#411, contrato TG 7298291059)
  | "orgao.perder_sede" // órgão perdeu territoryId na exclusão do território-sede (TG 7269128655)
  // F5a (#411, contrato v1.2 `7264334383` + adendo v1.2.1): 7 verbos
  // canônicos — entidade SEMPRE 'procedure_request' (catálogo
  // procedures não emite trilha civil).
  | "procedimento.abrir" | "procedimento.triar" | "procedimento.devolver"
  | "procedimento.decidir" | "procedimento.recorrer" | "procedimento.cancelar"
  | "procedimento.anular"
  // NAV (#411, contrato TG rev3.1): verbos de lugar/deslocamento —
  // classificação por allowlist no classificador (lugar.*→publica,
  // desconhecido→restrita fail-closed).
  | "lugar.criar" | "lugar.alterar" | "lugar.arquivar"
  | "deslocamento.criar" | "deslocamento.decidir" | "deslocamento.iniciar"
  | "deslocamento.concluir" | "deslocamento.interromper" | "deslocamento.cancelar"
  | "deslocamento.reposicionar"
  // máquina de condução N5 (adjudicação TG 7320984498 P2-3)
  | "deslocamento.conducao_exigir" | "deslocamento.conducao_revogar"
  | "deslocamento.conducao_vincular"
  // F6 fiscal (#411): SOMENTE gestão — fiscal.cobranca_* nunca emite
  // evento civil (adjudicação TG 7323963279 §3, F19).
  | "fiscal.tributo_criar" | "fiscal.orcamento_criar" | "fiscal.orcamento_encerrar"
  | "fiscal.competencia_alterar" | "fiscal.despesa" | "fiscal.despesa_estornar"
  // P2 (#411, contrato TG 7333843506): registro imobiliário é público
  // por natureza (cartório) — todos os 4 verbos na allowlist do
  // classificador; verbo novo cai fail-closed 'restrita'.
  | "imovel.registrar" | "imovel.transferir" | "imovel.locar" | "imovel.desocupar"
  // #286 (regra Dono 7394306776): vínculo de moradia é fato civil
  // público do registro — onde cada personagem reside.
  | "imovel.morar" | "imovel.morador_sair"
  // F1 (#286): cancelamento de reserva é ato civil auditável — evento
  // público (quem cancelou o quê é dado do recurso, não sigilo).
  | "reserva.cancelada"
  // B+C (#286): receita criada e conclusão de produção são fatos
  // públicos do mundo (quem produziu o quê é dado da campanha).
  | "producao.receita_criada" | "producao.concluida"
  // I1 (#286, contrato-i1 + adjudicação): status de utilidade pública
  // (interrupção/manutenção afeta todos) — motivo público vai em
  // depois.motivo; motivo_restrito em depois.data (nunca projetado).
  | "infraestrutura.utilidade_status"
  // D1 (#286, contrato TG 07:14): fatos veiculares públicos —
  // venda e ciclo de locação; abastecimento/manutenção/estacionamento
  // ficam em audit_logs (uso privado do bem, não fato civil).
  | "veiculo.vendido" | "veiculo.locacao_criada"
  | "veiculo.locacao_devolvida" | "veiculo.locacao_cancelada"
  // E1 (#286, contrato TG 7337358843 + adjudicação 7337524946):
  // perda de estoque por validade e exceção de horário — fatos
  // comerciais públicos por allowlist no classificador.
  | "comercio.estoque_perdido" | "comercio.horario_excecao"
  // J1 (#286): pedido de balcão atendido por funcionário NPC —
  // observável publicamente (quem atendeu é fato do estabelecimento).
  | "comercio.pedido_atendido_npc"
  // N1 (#286, contrato TG 7390226907): transição de nível de
  // detalhamento do habitante NPC — decisão interna do mestre,
  // classificador fail-closed mantém 'restrita'.
  | "npc.detalhe"
  // NEC-F1 (#286, contrato TG 7390227384): colapso fisiológico é
  // consequência narrativa (nunca kill); satisfação é ato privado
  // do titular — ambos 'restrita' no classificador.
  | "personagem.colapso" | "necessidade.satisfazer"
  // F9g-1 (#411, contrato TG 7357831709 §eventos): ciclo da corrida é
  // fato público do mundo — DEPOIS sanitizado na rota (sem tarifa,
  // comissão ou contas; valores só em audit_logs).
  | "corrida.solicitada" | "corrida.aceita" | "corrida.a_caminho"
  | "corrida.iniciada" | "corrida.concluida" | "corrida.cancelada"
  | "corrida.disputada" | "corrida.expirada" | "corrida.no_show"
  | "corrida.resolvida"
  // C-V2 (#411, contrato TG 7361594371): chamado de emergência é fato
  // público do mundo — DEPOIS sanitizado (sem descrição/custos).
  | "emergencia.chamado" | "emergencia.despachado"
  | "emergencia.resolvido" | "emergencia.cancelado"
  // C-J1 (#411, contrato TG 7361594371): tramitação judicial é fato
  // público do mundo — DEPOIS sanitizado (sem partes/valores/decisão).
  | "justica.acao_aberta" | "justica.audiencia" | "justica.sentenca"
  | "justica.cumprida" | "justica.arquivada"
  // C-L1+C-D1 (#411, contrato TG 7361605249): ato legislativo e
  // publicação do diário são fatos públicos do mundo — DEPOIS
  // sanitizado (sem texto integral sensível).
  | "legislacao.proposta" | "legislacao.promulgada" | "legislacao.revogada"
  | "diario.publicado"
  // C-L2 (#411, contrato TG 7361605249): ciclo da licença é fato
  // público do mundo — publicado no diário oficial; DEPOIS
  // sanitizado (sem dados internos da empresa).
  | "licenca.pedida" | "licenca.aprovada" | "licenca.negada"
  | "licenca.revogada"
  // C-B1 (#411, contrato TG 7361605249): ciclo do empréstimo é
  // registrado civilmente por exigência do contrato, mas o domínio
  // é financeiro PRIVADO — classificador fail-closed mantém
  // 'restrita' em todos os verbos emprestimo.* (nunca 'publica').
  | "emprestimo.concedido" | "emprestimo.parcela" | "emprestimo.quitado"
  | "emprestimo.vencido" | "emprestimo.perdoado"
  // C-E1 (#411, contratos-iii): apuração/encerramento de eleição são
  // fatos públicos — DEPOIS sanitizado (agregado, nunca votos).
  | "eleicao.apurada" | "eleicao.encerrada"
  // C-ED1 (#411, contratos-iii): matrícula e conclusão de curso são
  // fatos do mundo — DEPOIS sanitizado (sem dados de pagamento).
  | "educacao.matricula" | "educacao.conclusao"
  // C-S1 (#411, contratos-iii): incidente de segurança é fato público
  // do mundo — DEPOIS sanitizado (sem descrição/custos/partes).
  | "seguranca.incidente" | "seguranca.resolucao"
  // POL-1 (#522, contrato TG 7678118205): denúncia recebida — feed
  // sanitizado (tipo+local+origem; relato e identidade de anônima
  // jamais saem). Classificação 'restrita' via prefixo seguranca.*.
  | "seguranca.denuncia"
  // C-DC1 (#411, contratos-iii): desastre/verba de emergência são
  // fatos públicos do mundo — DEPOIS sanitizado (sem custos).
  | "defesa.incidente" | "defesa.verba" | "defesa.resposta"
  // C-T2 (#411, contratos-iii): transporte público/carga — fatos
  // públicos do mundo (rota criada, frete mudou de status), DEPOIS
  // sanitizado sem valores monetários.
  | "transporte.rota" | "transporte.frete" | "transporte.entregue"
  // C-V1 (#411, contratos-I): atendimento de saúde é fato público
  // do mundo — DEPOIS sanitizado (diagnóstico NUNCA sai).
  | "saude.atendimento"
  // C-P1 (#411, contratos-I): custódia prisional — fatos públicos
  // (entrada/libertação/fuga/progressão), DEPOIS sanitizado.
  | "prisao.registro" | "prisao.liberacao" | "prisao.fuga" | "prisao.progressao"
  // Combate C1 (#286, contrato TG 7403336502): ciclo do encontro é
  // fato público do mundo — DEPOIS sanitizado (sem rolagens/dados).
  | "combate.encontro" | "combate.encerrado" | "combate.iniciativa"
  | "combate.ataque" | "combate.movimento" | "combate.cena";

export function registrarEventoCivil(
  tx: Tx,
  e: {
    campaignId: string;
    organId?: string | null;
    atorId?: string | null;
    characterId?: string | null;
    acao: AcaoEventoCivil;
    entidade: "territory" | "civil_record" | "public_organ" | "org_member" | "procedure_request" | "world_place" | "travel_request"
      | "fiscal_tributo" | "fiscal_orcamento" | "fiscal_competencia" | "fiscal_despesa" | "property"
      | "booking" | "recipe" | "production_job" | "territory_utility" | "shop" | "shop_offer" | "shop_order"
      | "vehicle" | "vehicle_rental" | "ride_request" | "emergency_call" | "legal_case"
      | "law" | "gazette_issue" | "company_license" | "bank_loan" | "election" | "enrollment" | "security_incident" | "disaster" | "transit_route" | "freight_job" | "prison_record" | "combat_encounter" | "npc_character" | "character" | "denuncia";
    entidadeId: string;
    antes?: unknown;
    depois?: unknown;
    /** Transição formal de situação do registro civil (TG 7259841438):
     *  declarada pelo emissor no ponto da mutação — o classificador
     *  nunca infere de snapshots/ausência de chave. Obrigatória em
     *  todo evento civil.*; ausente em org/território. */
    situacaoRegistro?: { antes: string | null; depois: string | null };
    /** Flag explícita: a mutação tocou dadosRestritos (declarada pelo
     *  emissor — não comparação de subtree). */
    camposRestritosAlterados?: boolean;
    /** Opt-in de memória (TG 7259841438 §2): o emissor declara a
     *  evidência de exposição/participação do NPC — helper não adivinha. */
    memoria?: { evidencia: "exposicao_publica" | "participacao" };
  },
) {
  const eventoId = crypto.randomUUID();
  const agora = new Date();
  tx.insert(civilRegistryEvents).values({
    id: eventoId,
    campaignId: e.campaignId,
    organId: e.organId ?? null,
    atorId: e.atorId ?? null,
    characterId: e.characterId ?? null,
    acao: e.acao,
    entidade: e.entidade,
    entidadeId: e.entidadeId,
    // coluna é mode:"json" — o driver serializa; stringify aqui
    // duplicava o encoding (antes/depois chegavam como string).
    antes: e.antes ?? null,
    depois: e.depois ?? null,
    // Evidência declarada persiste no evento (TG 7271524221 §B) — fonte
    // fiel para backfill/projeções futuras; legado fica NULL de propósito.
    memoriaEvidencia: e.memoria?.evidencia ?? null,
    createdAt: agora,
  }).run();
  // Classificação canônica (TG 7259500815 + 7259841438): metadados
  // declarados pelo emissor — situacaoRegistro + camposRestritosAlterados.
  // Ponto único — nenhum caller classifica sozinho.
  const classif = classificarEventoCivil({
    acao: e.acao,
    situacaoRegistro: e.situacaoRegistro ?? null,
    camposRestritosAlterados: !!e.camposRestritosAlterados,
  });
  // Timeline compartilhada (#411, contrato TG): projeção na MESMA tx
  // do evento — rollback do evento não deixa projeção órfã. audit_logs
  // nunca entra; visibilidade/status vêm da classificação, não de
  // hardcode.
  projetarTimeline(tx, {
    campaignId: e.campaignId,
    fonteTipo: "civil_registry_event",
    fonteId: eventoId,
    entidadeTipo: e.entidade,
    entidadeId: e.entidadeId,
    personagemId: e.characterId ?? null,
    ocorridoEm: agora,
    statusCanonico: classif.statusCanonico,
    visibilidade: classif.visibilidade,
  });
  // Memória NPC: opt-in do emissor (e.memoria) + whitelist de atos com
  // participação comprovada + NPC aprovado + fonte pública — os três
  // gates dentro de registrarMemoriaDoSujeitoNpc.
  if (e.characterId && e.memoria) {
    registrarMemoriaDoSujeitoNpc(tx, e.campaignId, e.characterId, e.acao, e.memoria, classif.visibilidade, "civil_registry_event", eventoId, agora);
  }
}

// ---------- Titularidade (personagem ↔ usuário via membership) ----------

/** Personagem pertence ao usuário? (membership ativa do usuário é a
 *  dona do personagem — sem conta Internet, domínio civil não é
 *  diegético-internet). */
export function personagemDoUsuario(
  cid: string, characterId: string, userId: string,
): { character: typeof characters.$inferSelect; isMestre: boolean } | null {
  const db = getDb();
  const [row] = db.select({
    character: characters,
    role: memberships.role,
    status: memberships.status,
  }).from(characters)
    .innerJoin(memberships, eq(characters.membershipId, memberships.id))
    .where(and(
      eq(characters.id, characterId),
      eq(characters.campaignId, cid),
      eq(memberships.userId, userId),
      eq(memberships.status, "ativo"),
    ))
    .limit(1).all();
  if (!row) return null;
  return { character: row.character, isMestre: row.role === "mestre" };
}

/** Versão síncrona dentro da tx — revalida posse no commit (padrão
 *  titularDePersonagemNaTx dos TOCTOUs #401/#402). */
export function personagemDoUsuarioNaTx(
  tx: Tx, cid: string, characterId: string, userId: string,
): { isMestre: boolean } | null {
  const [row] = tx.select({
    role: memberships.role,
    status: memberships.status,
  }).from(characters)
    .innerJoin(memberships, eq(characters.membershipId, memberships.id))
    .where(and(
      eq(characters.id, characterId),
      eq(characters.campaignId, cid),
      eq(memberships.userId, userId),
      eq(memberships.status, "ativo"),
    ))
    .limit(1).all();
  if (!row) return null;
  return { isMestre: row.role === "mestre" };
}

// ---------- Titularidade do ocupante (P1-1, TG 7260852877) ----------

/** Regra inequívoca validada DENTRO da tx de nomeação/sucessão:
 *  - ocupante is_npc=false (personagem de jogador): membershipId é
 *    OBRIGATÓRIO e deve ser exatamente characters.membershipId —
 *    divergência ou ausência → 422 membership_incompativel. O
 *    servidor compara com a ficha; o cliente nunca prova titularidade;
 *  - ocupante is_npc=true: membershipId deve ser NULL — valor enviado
 *    → 422 (NPC não tem conta; vínculo orgânico é characterId);
 *  - membership resolvida precisa pertencer à campanha + status='ativo'
 *    → 404 membership_inexistente (mantido).
 *  Efeito colateral do contrato: podeVerHistoricoDoOrgao passa a ser
 *  correto por construção — a linha só nasce com vínculo validado. */
export function validarTitularidadeMembroNaTx(
  tx: Tx, cid: string, characterId: string, membershipId: string | null | undefined,
):
  | { ok: true; membershipId: string | null; character: typeof characters.$inferSelect }
  | { ok: false; status: number; codigo: string } {
  const [char] = tx.select().from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, cid)))
    .limit(1).all();
  if (!char || char.status === "arquivado") {
    return { ok: false, status: 404, codigo: "personagem_inexistente" };
  }
  if (char.isNpc) {
    if (membershipId != null) {
      return { ok: false, status: 422, codigo: "membership_incompativel" };
    }
    return { ok: true, membershipId: null, character: char };
  }
  if (!membershipId || membershipId !== char.membershipId) {
    return { ok: false, status: 422, codigo: "membership_incompativel" };
  }
  const [mem] = tx.select({ id: memberships.id }).from(memberships)
    .where(and(
      eq(memberships.id, membershipId), eq(memberships.campaignId, cid),
      eq(memberships.status, "ativo"),
    )).limit(1).all();
  if (!mem) return { ok: false, status: 404, codigo: "membership_inexistente" };
  return { ok: true, membershipId, character: char };
}

// ---------- Serialização civil (DP-civil) ----------

/** Campos públicos do registro civil — nunca inclui dadosRestritos. */
export function civilPublico(r: typeof civilRecords.$inferSelect) {
  return {
    id: r.id,
    characterId: r.characterId,
    nomeCivil: r.nomeCivil,
    nomeSocial: r.nomeSocial,
    dataNascimento: r.dataNascimento,
    sexo: r.sexo,
    genero: r.genero,
    estadoCivil: r.estadoCivil,
    nacionalidade: r.nacionalidade,
    situacao: r.situacao,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

/** Visão completa — dadosRestritos FILTRADO por papel (P2 L4,
 *  contrato 7333843506 §4): 'mestre' vê tudo; 'titular' vê só campos
 *  classe titular; 'outro' só classe publico (hoje nenhum). */
export function civilCompleto(
  r: typeof civilRecords.$inferSelect,
  // INTER P3-4 (#468): default fail-closed — caller que esquecer o
  // papel recebe visão de "outro", nunca "titular".
  papel: "mestre" | "titular" | "outro" = "outro",
) {
  return { ...civilPublico(r), dadosRestritos: dadosRestritosPara(r.dadosRestritos, papel) };
}

// ---------- Nome público canônico + snapshots de domínio (P2, TG 7260852877) ----------

/** Nome público canônico do ocupante em qualquer serialização pública
 *  (diretório, detalhe, timeline futura, imprensa, seletor do mestre):
 *  registro civil situacao='ativo' → nomeSocial ?? nomeCivil ?? nome da
 *  ficha; qualquer outro caso (sem registro/pendente/falecido) →
 *  characters.name. dadosRestritos nunca entra — o helper não o recebe. */
export function nomePublicoCanonico(
  civil: Pick<typeof civilRecords.$inferSelect, "nomeCivil" | "nomeSocial" | "situacao"> | null | undefined,
  nomePersonagem: string,
): string {
  if (civil?.situacao === "ativo") {
    return civil.nomeSocial ?? civil.nomeCivil ?? nomePersonagem;
  }
  return nomePersonagem;
}

/** Snapshots completos e sanitizados p/ civil_registry_events — regra
 *  P2 (TG 7260852877): antes/depois = TODOS os campos de domínio da
 *  entidade (shape do serializador da entidade, sem dadosRestritos/PII),
 *  nunca row crua nem diff parcial. Vale daqui pra frente; eventos
 *  legados append-only não são reescritos. */
export function territorioSnapshot(t: {
  nome: string; slug: string; parentId: string | null;
  tipo: string | null; data: unknown;
}) {
  return { nome: t.nome, slug: t.slug, parentId: t.parentId, tipo: t.tipo, data: t.data };
}
export function orgaoSnapshot(o: {
  nome: string; tipo: string; sigla: string | null;
  territoryId: string | null; data: unknown; status: string;
}) {
  return {
    nome: o.nome, tipo: o.tipo, sigla: o.sigla,
    territoryId: o.territoryId, data: o.data, status: o.status,
  };
}
export function mandatoSnapshot(m: {
  cargo: string; membershipId: string | null;
  status: string; inicio: Date; fim: Date | null;
  mandatoInicioMundoMs?: number | null; mandatoFimMundoMs?: number | null;
}) {
  return {
    cargo: m.cargo, membershipId: m.membershipId,
    status: m.status, inicio: m.inicio, fim: m.fim,
    // F5b-B: par de mundo no snapshot — ms de mundo, nunca wall-clock.
    mandatoInicioMundoMs: m.mandatoInicioMundoMs ?? null,
    mandatoFimMundoMs: m.mandatoFimMundoMs ?? null,
  };
}

// ---------- Schemas zod ----------

// P2 (TG 7260852877): calendário real — 'YYYY' parcial segue aceito;
// 'YYYY-MM-DD' valida mês 1–12 e dia conforme mês + ano bissexto
// (div 4, exceto 100 salvo 400). Rejeita 2025-02-31, 2025-99-99, dia 0.
const DATA_NASC_RE = /^(\d{4})(?:-(\d{2})-(\d{2}))?$/;
function dataNascimentoValida(d: string): boolean {
  const m = DATA_NASC_RE.exec(d);
  if (!m) return false;
  if (m[2] === undefined) return true; // ano apenas
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  const dia = Number(m[3]);
  if (mes < 1 || mes > 12 || dia < 1) return false;
  const bissexto = ano % 4 === 0 && (ano % 100 !== 0 || ano % 400 === 0);
  const diasNoMes = [31, bissexto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1];
  return dia <= diasNoMes;
}
const dataNascimentoSchema = z.string().refine(dataNascimentoValida, "data de nascimento inválida");

// ---------- dadosRestritos tipado + classificado (P2 L4, contrato TG 7333843506 §4) ----------
// Subcampos conhecidos com shape; 'outros' é o único livre. Chaves
// desconhecidas são PRESERVADAS na escrita (looseObject) e caem na
// classificação fail-closed 'mestre' na leitura — nunca descartadas
// silenciosamente nem expostas por acidente.
// endereco/documento/filiacao aceitam objeto tipado OU string livre —
// registros legados e fixtures antigas gravam texto corrido; a
// classificação é por CHAVE, não pelo shape do valor.
const textoOuObjeto = (campos: Record<string, z.ZodTypeAny>) =>
  z.union([z.looseObject(campos), z.string().max(2000)]);
const dadosRestritosSchema = z.looseObject({
  endereco: textoOuObjeto({
    logradouro: z.string().max(200).optional(),
    numero: z.string().max(40).optional(),
    bairro: z.string().max(120).optional(),
    cidade: z.string().max(120).optional(),
    uf: z.string().max(2).optional(),
    cep: z.string().max(12).optional(),
  }).optional(),
  documento: textoOuObjeto({
    tipo: z.string().max(40).optional(),
    numero: z.string().max(60).optional(),
    orgaoEmissor: z.string().max(120).optional(),
  }).optional(),
  filiacao: textoOuObjeto({
    mae: z.string().max(160).optional(),
    pai: z.string().max(160).optional(),
    responsavel: z.string().max(160).optional(),
  }).optional(),
  observacoesMestre: z.string().max(2000).optional(),
  outros: z.record(z.string(), z.unknown()).optional(),
});

/** Classificação por campo (contrato §4): endereco|documento|filiacao
 *  → 'titular'; observacoesMestre|outros → 'mestre'; qualquer chave
 *  desconhecida → 'mestre' (fail-closed, mesmo padrão timeline). */
const DADOS_RESTRITOS_CLASSE: Record<string, "publico" | "titular" | "mestre"> = {
  endereco: "titular", documento: "titular", filiacao: "titular",
  observacoesMestre: "mestre", outros: "mestre",
};
function classeDadosRestritos(campo: string): "publico" | "titular" | "mestre" {
  return DADOS_RESTRITOS_CLASSE[campo] ?? "mestre";
}

/** Projeção de dadosRestritos por papel — 'mestre' vê tudo;
 *  'titular' vê campos classe 'titular' (+ 'publico' se existir);
 *  qualquer outro papel vê só 'publico' (hoje nenhum campo). */
export function dadosRestritosPara(
  dados: unknown, papel: "mestre" | "titular" | "outro",
): Record<string, unknown> {
  if (!dados || typeof dados !== "object" || Array.isArray(dados)) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(dados as Record<string, unknown>)) {
    const c = classeDadosRestritos(k);
    if (papel === "mestre" || c === papel || c === "publico") out[k] = v;
  }
  return out;
}

/** Normalização canônica do contrato §3.1/L5: NFKD → minúsculas →
 *  remove diacríticos → remove tudo que não é [a-z0-9]. Compartilhada
 *  pelo gate L2 (tipo↔ato), possivelDuplicata e futuras comparações. */
export function normalizarTexto(s: string): string {
  return s.normalize("NFKD").toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "")
}

export const civilCreateSchema = z.object({
  characterId: z.string().min(1),
  nomeCivil: z.string().min(1).max(200),
  nomeSocial: z.string().max(200).nullish(),
  dataNascimento: dataNascimentoSchema.nullish(),
  sexo: z.string().max(50).nullish(),
  genero: z.string().max(50).nullish(),
  estadoCivil: z.string().max(50).nullish(),
  nacionalidade: z.string().max(100).nullish(),
  dadosRestritos: dadosRestritosSchema.optional(),
  situacao: z.enum(["ativo", "falecido", "registro_pendente"]).optional(),
});

/** PATCH do mestre — qualquer campo civil + lastro L2 (P2, contrato
 *  7333843506 §3): procedureRequestId de pedido deferido de tipo
 *  correspondente OU forcarMestre+motivo para campos sensíveis. */
export const civilPatchMestreSchema = civilCreateSchema.partial().omit({ characterId: true })
  .extend({
    procedureRequestId: z.string().min(1).optional(),
    forcarMestre: z.boolean().optional(),
    motivo: z.string().max(2000).optional(),
  });

/** PATCH do titular — SOMENTE dados restritos próprios + nome social
 *  (DP-civil: campos formais são documento institucional, não auto-
 *  declaração). */
export const civilPatchTitularSchema = z.object({
  nomeSocial: z.string().max(200).nullish(),
  dadosRestritos: dadosRestritosSchema.optional(),
});

export const territorioCreateSchema = z.object({
  nome: z.string().min(1).max(200),
  slug: z.string().min(1).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "slug kebab-case"),
  parentId: z.string().nullish(),
  tipo: z.string().max(50).nullish(),
  data: z.record(z.string(), z.unknown()).optional(),
});
export const territorioPatchSchema = territorioCreateSchema.partial().omit({ slug: true });

export const TIPO_ORGAO = ["prefeitura", "policia", "justica", "saude", "educacao", "banco", "outro"] as const;

export const orgaoCreateSchema = z.object({
  nome: z.string().min(1).max(200),
  tipo: z.enum(TIPO_ORGAO),
  sigla: z.string().max(20).nullish(),
  territoryId: z.string().nullish(),
  data: z.record(z.string(), z.unknown()).optional(),
});
export const orgaoPatchSchema = orgaoCreateSchema.partial();

export const CARGOS_RESERVADOS = new Set(["vice", "substituto"]);

export const membroCreateSchema = z.object({
  characterId: z.string().min(1),
  membershipId: z.string().nullish(), // NULL = NPC puro do órgão
  // P3 (TG 7260852877): trim + caixa canônica na escrita — 'Prefeito' e
  // 'prefeito ' são o mesmo cargo p/ os índices semânticos.
  cargo: z.string().trim().min(1).max(100).toLowerCase(),
  inicio: z.number().int().positive().optional(), // epoch-ms; default agora
  // F5b-B (#411, adendo TG relógio `7298478019`): duração do mandato em
  // DIAS DE MUNDO — o par (inicio,fim) em ms de mundo é computado na tx
  // a partir de mundoAgoraNaTx; ausente → NULL/NULL (sem recorte).
  mandatoDias: z.number().int().positive().max(1_000_000).optional(),
});

export const sucessaoSchema = z.object({
  cargo: z.string().trim().min(1).max(100).toLowerCase(),
  characterId: z.string().min(1), // novo ocupante
  membershipId: z.string().nullish(),
  // P2 (TG 7260852877): mandato substituído — SEMPRE obrigatório
  // (nullish aqui só p/ emitir o código substitui_obrigatorio na rota,
  // não o genérico dados_invalidos).
  substituiMembroId: z.string().nullish(),
  motivo: z.string().max(500).optional(),
  // F5b-B: novo mandato do sucessor pode nascer com recorte de mundo
  // (mesma semântica do /membros — não herda o do extinto).
  mandatoDias: z.number().int().positive().max(1_000_000).optional(),
}).strict(); // Dono 7261812009: campo desconhecido → 400, nunca strip silencioso
