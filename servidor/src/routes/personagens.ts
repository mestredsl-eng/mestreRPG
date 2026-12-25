import express, { Router, type Request } from "express";
import { and, eq, desc, ne, lt, or, inArray, sql } from "drizzle-orm";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { getDb } from "../db/index.js";
import { characters, sheetTemplates, sheetVersions, memberships, users, tests, combatEncounters, moneyTransactions, financialAccounts, files, characterTransfers, auditLogs, internetPublicacoes, territories } from "../db/schema.js";
import { avaliarMorte, morteVigente, noticiaMorteTexto, reverterMorte } from "../lib/morte.js";
import { categoriaEspecieMorte, contadoresMortesDoPersonagem, registrarOcorrenciaMorteNaTx } from "../lib/mortes.js";
import { materializarNecessidadesPersonagemNaTx, necessidadesProjetadasNaTx } from "../lib/necessidades.js";
import { mundoAgoraNaTx } from "../lib/relogio-mundo-tx.js";
import { campoEhDefeito, campoEhPoder, defeitosIncompativeisComNatureza, naturezaPermitePoder, poderesIncompativeisComNatureza } from "../lib/ficha-poder-natureza.js";
import { resolverNaturezaSangue } from "../lib/sangue.js";
import {
  CHAVE_VAMPIRO, avaliarMorteComRegraDoCaixaoNaTx, ehVampiroNaFicha,
  processarCascataLinhagemVampiricaNaTx, podeSofrerDanoDuranteTorpor, lerEstadoVampiro,
  type NaturezaDanoEspecial,
} from "../lib/vampiros.js";

type TxPersonagem = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Notícia automática de morte + auditoria NA MESMA TX (DP-8):
 *  template server-side, origem='sistema', visibilidade='campanha',
 *  somente-leitura. Toda epoch nova de `__morte` gera UMA notícia —
 *  mortes subsequentes após ressurreição também são notícia (DP-9:
 *  correção de causa só por nova publicação do autor). */
function registrarNoticiaMorteTx(
  tx: TxPersonagem, cid: string, characterId: string, nome: string,
  morte: { em: string; causa?: string | null }, actorId: string | null,
) {
  const { titulo, corpo } = noticiaMorteTexto(nome, morte.causa ?? null);
  const pubId = crypto.randomUUID();
  const agora = new Date();
  tx.insert(internetPublicacoes).values({
    id: pubId, campaignId: cid, tipo: "noticia",
    titulo, corpo, formato: "texto", status: "publicado",
    visibilidade: "campanha", autorModo: "identificado",
    autorContaId: null, origem: "sistema",
    fonteRef: `morte:${characterId}`, personagemId: characterId,
    publicadoEm: agora, createdAt: agora, updatedAt: agora,
  }).run();
  tx.insert(auditLogs).values({
    id: crypto.randomUUID(), actorId, campaignId: cid, guildId: null,
    action: "personagem_morreu",
    detail: { characterId, publicacaoId: pubId, morteEm: morte.em },
    createdAt: agora,
  }).run();
}
import { CHAVE_NPC_VISIVEL, npcExpostoPublicamente } from "../lib/npc-visibility.js";
import { requireAuth } from "../middleware/auth.js";
import { requirePapel, requireLeasePersonagem, getMembership, permissoesDe } from "../lib/permissoes.js";
import {
  estruturaFichaSchema,
  validarFicha,
  calcularCampos,
  campoVisivelPara,
  campoEditavelPor,
  todosCampos,
  calcularPontos,
  parseNumeroBR,
  resumoCarteira,
  type EstruturaFicha,
  type Visibilidade,
  type EditavelPor,
} from "../lib/ficha.js";
import { resumoHp, resumoVitalidade, lerHp, lerVitalidade, aplicarHp, hpMaximo, nivelExigidoPorHp, vidaParaFicha, CHAVE_HP, CHAVE_VITALIDADE } from "../lib/vida.js";
import { lerPontos, bonusPontos, comSeloPontos, aplicarBonusPontos } from "../lib/pontos.js";
import { reconciliarFinanciadoXp } from "../lib/progressao.js";
import {
  carregarRegras,
  carregarRegrasSincrono,
  impressaoDigitalRegras,
  validarRegras,
  type ErroRegra,
  estruturaComCustosDeElementos,
  aplicarCustosSelecao,
  aplicarTransferencias,
  type RegrasCampanha,
} from "../lib/regras.js";
import { emitirCampanha } from "../lib/io.js";
import { audit } from "../lib/audit.js";
import { limiteUsuario } from "../lib/ratelimit.js";
import { retratoGaleriaPorId, urlRetratoGaleria } from "../lib/retratos.js";
import { personagemPerceptivelNaTx } from "../lib/percepcao.js";
import { arquivoVisivel, assinaturaImagemOk, caminhoFisico, caminhoLixeira, garantirDir } from "./arquivos.js";

const db = getDb();
export const personagensRouter = Router({ mergeParams: true });
personagensRouter.use(requireAuth);
// O lease de mutações por :characterId é aplicado POR ROTA (não em
// router.use): o parâmetro da rota só existe depois do match — em
// router.use req.params.characterId ainda não está ligado. Sob
// /api/campaigns/:campaignId/characters o mount já traz campaignId.

// ---------- helpers ----------

interface EstruturaCarregada {
  estrutura: EstruturaFicha;
  versionId: string;
  templateId: string;
}

async function carregarEstrutura(versionId: string): Promise<EstruturaCarregada | null> {
  const [v] = await db.select().from(sheetVersions).where(eq(sheetVersions.id, versionId)).limit(1);
  if (!v) return null;
  const parse = estruturaFichaSchema.safeParse(v.structure);
  if (!parse.success) return null;
  return { estrutura: parse.data, versionId: v.id, templateId: v.templateId };
}

type OverrideCampo = { visibilidade?: Visibilidade; editavelPor?: EditavelPor; destinatarios?: string[] };
type Overrides = Record<string, OverrideCampo>;

const ESTRUTURA_VAZIA: EstruturaFicha = { versao: 1, secoes: [], pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} } };

async function estruturaDoPersonagem(p: typeof characters.$inferSelect): Promise<EstruturaFicha> {
  if (!p.templateVersionId) return ESTRUTURA_VAZIA;
  const carregada = await carregarEstrutura(p.templateVersionId);
  return carregada?.estrutura ?? ESTRUTURA_VAZIA;
}

async function nomeUsuario(id: string): Promise<string> {
  const [u] = await db.select({ displayName: users.displayName, username: users.username }).from(users).where(eq(users.id, id)).limit(1);
  return u?.displayName || u?.username || "?";
}

function overridesDe(personagem: typeof characters.$inferSelect): Overrides {
  return (personagem.overrides ?? {}) as Overrides;
}

/** Comparação tolerante para detectar alteração real de um campo:
 *  null/undefined/"" equivalem a "vazio"; escalares comparam por valor. */
function mesmoValorCampo(a: unknown, b: unknown): boolean {
  const norm = (v: unknown) => (v === undefined || v === null || v === "" ? null : v);
  const na = norm(a), nb = norm(b);
  if (na === nb) return true;
  if (typeof na === "object" || typeof nb === "object") {
    return JSON.stringify(na ?? null) === JSON.stringify(nb ?? null);
  }
  return String(na) === String(nb);
}

function preservarAusenciaExplicitaNatureza(
  estrutura: EstruturaFicha,
  dadosValidados: Record<string, unknown>,
  dadosBrutos: Record<string, unknown>,
  campoNaturezaId?: string,
): Record<string, unknown> {
  const dados = { ...dadosValidados };
  const camposProtegidos = new Set([
    ...todosCampos(estrutura)
      .filter((campo) => campoEhPoder(campo) || campoEhDefeito(campo))
      .map((campo) => campo.id),
    ...(typeof campoNaturezaId === "string" ? [campoNaturezaId] : []),
  ]);
  for (const campoId of camposProtegidos) {
    if (!Object.prototype.hasOwnProperty.call(dadosBrutos, campoId)) continue;
    const valor = dadosBrutos[campoId];
    if (valor === null || valor === "") dados[campoId] = valor;
  }
  return dados;
}

function errosPoderesNatureza(
  estrutura: EstruturaFicha, dados: Record<string, unknown>, regras: RegrasCampanha, antes?: Record<string, unknown>,
) {
  const erros: { campoId: string; codigo: string; mensagem: string }[] = [
    ...poderesIncompativeisComNatureza(estrutura, dados, regras.config.sangue, antes).map((campo) => ({
      campoId: campo.id,
      codigo: "poder_natureza_incompativel",
      mensagem: "Poder incompatível com a natureza da ficha ou sem catálogo oficial habilitado",
    })),
    ...defeitosIncompativeisComNatureza(estrutura, dados, regras.config.sangue, antes).map((campo) => ({
      campoId: campo.id,
      codigo: "defeito_natureza_catalogo_pendente",
      mensagem: "Catálogo de Defeitos desta natureza ainda não possui fonte oficial cadastrada",
    })),
  ];

  // Criar/gerar um Lobisomem é válido; alterar uma ficha já existente de
  // outra espécie para L não é. Sem natureza anterior comprovada, falha
  // fechado quando o novo estado se resolve oficialmente como Lobisomem.
  const configSangue = regras.config.sangue;
  if (antes && configSangue?.habilitado && configSangue.campoNaturezaId) {
    // Resolve o estado antigo com os mesmos padrões do template; ausências
    // explícitas continuam ausências e não podem virar Lobisomem por default.
    const validacaoAntes = validarFicha(estrutura, antes, { estrito: false });
    const dadosAntesEfetivos = preservarAusenciaExplicitaNatureza(
      estrutura, validacaoAntes.dados, antes, configSangue.campoNaturezaId,
    );
    const categoriaAntes = categoriaEspecieMorte(estrutura, dadosAntesEfetivos, configSangue).categoria;
    const categoriaDepois = categoriaEspecieMorte(estrutura, dados, configSangue).categoria;
    if (categoriaDepois === "L" && categoriaAntes !== "L") {
      erros.push({
        campoId: configSangue.campoNaturezaId,
        codigo: "transformacao_lobisomem_proibida",
        mensagem: "Não é permitido transformar um personagem de outra natureza em Lobisomem",
      });
    }
  }
  return erros;
}

/**
 * Monta a ficha para resposta:
 * - ehMestre: tudo + calculados
 * - dono: campos conforme visibilidade (sem os "mestre") + calculados dos visíveis
 * - outros: sem acesso (tratado antes)
 */
function montarFicha(
  personagem: typeof characters.$inferSelect,
  estrutura: EstruturaFicha,
  ehMestre: boolean,
  ehDono: boolean,
  userId: string,
  membershipId: string,
  regras?: RegrasCampanha,
  dadosOverride?: Record<string, unknown>
) {
  const overrides = overridesDe(personagem);
  // A exposição da ficha não comprova que o observador conhece a natureza.
  const campoNaturezaPrivado = !ehMestre && !ehDono ? regras?.config.sangue?.campoNaturezaId : undefined;
  const dados = (dadosOverride ?? personagem.data ?? {}) as Record<string, unknown>;
  const campos: Record<string, unknown> = {};
  const estruturaFiltrada: EstruturaFicha = { ...estrutura, secoes: [] };

  // Uma seção é mantida se tiver campos visíveis OU subseções com campos
  // visíveis (seções de agrupamento, ex.: "Atributos", não têm campos próprios).
  const visMap = new Map<string, typeof estrutura.secoes[number]["campos"]>();
  for (const secao of estrutura.secoes) {
    visMap.set(secao.id, secao.campos.filter((c) =>
      c.id !== campoNaturezaPrivado && campoVisivelPara(c, overrides[c.id], ehMestre, ehDono, userId, membershipId)
    ));
  }
  const temFilhoVisivel = (id: string) =>
    estrutura.secoes.some((s) => s.parentId === id && (visMap.get(s.id)?.length ?? 0) > 0);

  for (const secao of estrutura.secoes) {
    const camposVisiveis = visMap.get(secao.id) ?? [];
    if (!camposVisiveis.length && !temFilhoVisivel(secao.id)) continue;
    estruturaFiltrada.secoes.push({
      ...secao,
      // editável efetivo para ESTE requisitante (template + overrides +
      // status) — o frontend usa para desabilitar campos exclusivos do
      // mestre em vez de deixar o jogador "achar" que salvou.
      campos: camposVisiveis.map((c) => ({
        ...c,
        editavel: campoEditavelPor(c, overrides[c.id], ehMestre, personagem.status),
      })),
    });
    for (const c of camposVisiveis) {
      if (c.tipo === "calculado") continue;
      // Carteira: o valor do campo são só as movimentações (array);
      // o saldo inicial fica na chave "<id>::saldo" dos dados.
      if (c.carteira) {
        campos[c.id] = Array.isArray(dados[c.id]) ? dados[c.id] : [];
        continue;
      }
      const ausenciaExplicita = dados[c.id] === null
        && Object.prototype.hasOwnProperty.call(dados, c.id)
        && (campoEhPoder(c) || campoEhDefeito(c));
      campos[c.id] = ausenciaExplicita ? null : (dados[c.id] ?? c.padrao ?? null);
    }
  }

  const calculados = ehMestre
    ? calcularCampos(estrutura, dados)
    : calcularCampos(
        { ...estrutura, secoes: estruturaFiltrada.secoes },
        campos as Record<string, unknown>
      );

  // Saldo de pontos calculado no servidor (spec §8.5); com Etapa 5,
  // a config do ruleset da campanha tem prioridade e campos vinculados
  // a elementos herdam custos da biblioteca. O bônus individual do
  // personagem (__pontos.bonus, concedido pelo mestre) soma no pool
  // principal — vale também na prévia de pontos.
  const bonus = bonusPontos((personagem.data ?? {}) as Record<string, unknown>);
  const basePontos = regras ? estruturaComCustosDeElementos(estrutura, regras, bonus) : estrutura;
  const estruturaPontosVisivel = ehMestre
    ? basePontos
    : { ...basePontos, secoes: estruturaFiltrada.secoes };
  // P4: o cálculo de pontos precisa conhecer os índices de transição
  // financiados por XP dos campos VISÍVEIS — sem isso o orçamento
  // cobraria de novo níveis já pagos com XP. O metadado interno
  // (__xp) nunca entra no JSON renderizado: só o recorte de
  // `financiado` dos campos que o requisitante pode ver é anexado
  // aos dados de cálculo. Campos ocultos ficam de fora.
  let dadosPontos = ehMestre ? dados : (campos as Record<string, unknown>);
  if (!ehMestre) {
    const idsVisiveis = new Set(estruturaFiltrada.secoes.flatMap((s) => s.campos.map((c) => c.id)));
    const finBruto = ((dados as Record<string, unknown>)["__xp"] as { financiado?: Record<string, unknown> } | undefined)?.financiado;
    if (finBruto && typeof finBruto === "object") {
      const finVisivel: Record<string, unknown> = {};
      for (const [campoId, v] of Object.entries(finBruto)) {
        if (idsVisiveis.has(campoId)) finVisivel[campoId] = v;
      }
      if (Object.keys(finVisivel).length) {
        dadosPontos = { ...(campos as Record<string, unknown>), __xp: { financiado: finVisivel } };
      }
    }
  }
  let pontos = calcularPontos(estruturaPontosVisivel, dadosPontos);
  if (regras) {
    pontos = aplicarTransferencias(aplicarCustosSelecao(pontos, estruturaPontosVisivel, dadosPontos, regras), regras);
  }

  // Validação de regras (pré-reqs, exclusividades, defeitos, pontos) — spec §9.
  // Para não-mestre, filtra erros de campos que ele não pode ver (privacidade).
  // Regras de natureza bloqueiam mutações. Na leitura, o estado salvo é usado
  // como baseline para não simular uma nova concessão ao abrir uma ficha legada.
  let validacao: { ok: boolean; erros: { campoId?: string; campoIds?: string[]; codigo: string; mensagem: string }[]; calculos?: Record<string, number> } | null = null;
  if (regras) {
    const r = validarRegras(estrutura, dados, regras, { bonusPontos: bonus });
    const visiveis = new Set(estruturaFiltrada.secoes.flatMap((s) => s.campos.map((c) => c.id)));
    const idNatureza = regras.config.sangue?.campoNaturezaId;
    const naturezaVisivel = ehMestre || (idNatureza ? visiveis.has(idNatureza) : false);
    // Em leitura, comparar a ficha consigo mesma preserva escolhas existentes.
    // A verificação de visibilidade continua impedindo exposição da natureza oculta.
    const errosNatureza: ErroRegra[] = (ehMestre || (ehDono && naturezaVisivel))
      ? errosPoderesNatureza(estrutura, dados, regras, dados)
      : [];
    // A obrigação "poder exige defeito" precisa ser calculada sobre o recorte
    // visível. Caso contrário, a presença de um Defeito oculto pode ser inferida
    // pela ausência do aviso no payload público.
    const rVisivel = ehMestre ? null : validarRegras(
      estruturaFiltrada, campos as Record<string, unknown>, regras, { bonusPontos: bonus },
    );
    const errosBase = ehMestre ? [...r.erros, ...errosNatureza] : [
      // Diagnósticos agregados são recalculados no recorte visível. Usar
      // campoIds do resultado completo pode associar um déficit público a
      // uma escolha privada de custo zero e ocultar um erro real do jogador.
      ...r.erros.filter((e) => e.codigo !== "poder_sem_defeito" && e.codigo !== "pontos"),
      ...(rVisivel?.erros.filter((e) => e.codigo === "poder_sem_defeito" || e.codigo === "pontos") ?? []),
      // Erros de natureza: cada um tem campoId. O filtro de visibilidade abaixo
      // remove os que referenciam campos ocultos (ex.: Poder em ficha de terceiro).
      ...errosNatureza,
    ];
    const erros = ehMestre ? [...r.erros, ...errosNatureza] : errosBase.flatMap((e) => {
      if (e.codigo === "poder_sem_defeito" && e.campoIds) {
        // O diagnóstico é público quando ao menos um poder visível o exige.
        // Remova do metadado os campos ocultos para não revelar a existência
        // nem a identidade de uma escolha privada que também contribuiu.
        const camposPublicos = e.campoIds.filter((id) => visiveis.has(id));
        return camposPublicos.length ? [{ ...e, campoIds: camposPublicos }] : [];
      }
      if ((e.codigo === "poder_natureza_incompativel" || e.codigo === "defeito_natureza_catalogo_pendente") && !naturezaVisivel) {
        return [];
      }
      const camposRelacionados = e.campoIds ?? (e.campoId ? [e.campoId] : null);
      // Mensagem agregada é privada se qualquer campo que a compõe estiver
      // oculto; não basta testar apenas o primeiro campo do grupo.
      // Para erros de natureza (poder_natureza_incompativel, defeito_natureza_catalogo_pendente),
      // o campoId pode estar oculto para terceiro — nesse caso o erro é suprimido.
      return camposRelacionados
        ? (camposRelacionados.every((id) => visiveis.has(id)) ? [e] : [])
        : [e];
    });
    validacao = { ok: erros.length === 0, erros, calculos: ehMestre ? r.calculos : undefined };
  }

  // Carteiras visíveis: resumo calculado no servidor (saldo inicial +
  // entradas - saídas). Escalar legado no campo vira saldo inicial.
  const carteiras: Record<string, { saldoInicial: number; entradas: number; saidas: number; saldo: number }> = {};
  for (const secao of estruturaFiltrada.secoes) {
    for (const c of secao.campos) {
      if (!c.carteira || c.tipo !== "tabela") continue;
      const bruto = dados[c.id];
      const linhas = Array.isArray(bruto) ? bruto : [];
      let saldoInicial = parseNumeroBR(dados[`${c.id}::saldo`]);
      if (saldoInicial === null && bruto !== undefined && bruto !== null && bruto !== "" && !Array.isArray(bruto)) {
        saldoInicial = parseNumeroBR(bruto); // valor antigo do campo = saldo
      }
      if (saldoInicial === null) saldoInicial = parseNumeroBR(c.padrao) ?? 0;
      carteiras[c.id] = { saldoInicial, ...resumoCarteira(linhas, saldoInicial) };
    }
  }

  // Pontos de Vida e Vitalidade (config da campanha; estado em data.__hp/__vitalidade)
  // Cálculo por leitor em vida.vidaParaFicha — mesma regra usada pelos
  // tokens da Mesa Virtual (NPC lido por não-mestre/não-dono calcula HP
  // sobre a visão filtrada dos campos).
  const vidaBase = vidaParaFicha({
    isNpc: personagem.isNpc, ehMestre, ehDono,
    dados, campos: campos as Record<string, unknown>,
    estrutura, estruturaFiltrada, regras,
  });
  const estadoVampiroFicha = lerEstadoVampiro(dados);
  const podeGerenciarTorpor = ehMestre && !!estadoVampiroFicha
    && !estadoVampiroFicha.caixaoDestruidoEm && !morteVigente(dados);
  const emTorporFicha = ehMestre && estadoVampiroFicha?.torporDentroCaixao === true;
  const vida = vidaBase ? {
    ...vidaBase,
    // Controles sobrenaturais são Mestre-only; não projetar estado de
    // torpor nem a possibilidade de classificar dano a outros observadores.
    podeGerenciarTorpor,
    torporDentroCaixao: emTorporFicha,
    podeClassificarDanoEspecial: emTorporFicha,
  } : null;

  // O dono pode não receber o campo de natureza quando ele é privado ao
  // Mestre. Entregamos somente os gates efetivos, nunca o valor/categoria
  // da natureza, para que a UI não bloqueie escolhas legítimas nem revele
  // metadados da ficha que estão fora da visibilidade do jogador.
  const configSangue = regras?.config.sangue;
  const idNaturezaPerm = configSangue?.campoNaturezaId;
  const visiveisPerm = new Set(estruturaFiltrada.secoes.flatMap((s) => s.campos.map((c) => c.id)));
  // P1 (INTER 7883062904): gates derivados da natureza oculta
  // particionam {H,MH,V,L} e vazam a classe sigilosa — mesmo critério
  // de `validacao`/`errosNatureza`. Titular sem visão do campo recebe
  // gates neutros (não particionam); terceiro segue sem o bloco.
  const naturezaVisivelPermissao = ehMestre
    || (ehDono && (idNaturezaPerm ? visiveisPerm.has(idNaturezaPerm) : false));
  const naturezaResolvida = configSangue?.habilitado === true && naturezaVisivelPermissao
    ? resolverNaturezaSangue(estrutura, dados, configSangue).natureza
    : null;
  const permissoesNatureza = ehMestre || ehDono
    ? naturezaVisivelPermissao
      ? {
          podeSelecionarPoder: configSangue?.habilitado !== true || naturezaPermitePoder(naturezaResolvida),
          podeSelecionarDefeito: configSangue?.habilitado !== true
            || naturezaResolvida?.categoriaContador === "H"
            || naturezaResolvida?.categoriaContador === "MH",
        }
      : { podeSelecionarPoder: true, podeSelecionarDefeito: true }
    : undefined;

  return {
    campos,
    calculados,
    pontos,
    estrutura: estruturaFiltrada,
    validacao,
    carteiras,
    vida,
    // Config Poderes×Defeitos da campanha — a ficha usa p/ UX (limite,
    // aviso de defeito obrigatório). A validação real é do backend.
    poderes: regras?.config.poderes ?? null,
    permissoesNatureza,
    // Bônus individual de pontos (__pontos): valor sempre visível;
    // histórico só para o mestre.
    pontosBonus: (() => {
      const est = lerPontos((personagem.data ?? {}) as Record<string, unknown>);
      return { bonus: est.bonus, selado: est.selo !== null, historico: ehMestre ? est.historico : undefined };
    })(),
  };
}

async function personagemPublico(
  p: typeof characters.$inferSelect,
  userId: string,
  membershipId: string,
  ehMestre: boolean
) {
  const carregada = p.templateVersionId ? await carregarEstrutura(p.templateVersionId) : null;
  const ehDono = p.membershipId === membershipId;
  if (!carregada) {
    return {
      personagem: {
        id: p.id, name: p.name, status: p.status, retrato: retratoPublico(p),
        // Contadores existem mesmo sem ficha carregável — derivam das
        // ocorrências, não da estrutura do template.
        contadoresMortes: contadoresMortesDoPersonagem(db, p.campaignId, p.id),
        // NEC-F1: necessidades são dado do titular/mestre — nunca de
        // terceiros (mesmo sem ficha carregável a projeção resolve
        // inelegível de forma fail-closed).
        necessidades: (ehDono || ehMestre) ? necessidadesProjetadasNaTx(db, p.campaignId, p) : undefined,
      },
      ficha: null,
    };
  }
  const regras = await carregarRegras(p.campaignId);
  const ficha = montarFicha(p, carregada.estrutura, ehMestre, ehDono, userId, membershipId, regras);
  // Nome do dono da ficha (displayName ou username) — exibido somente-leitura.
  // Dono 7264561296: NPC exposto lido por não-mestre não identifica a conta
  // do Mestre — donoNome sai nulo (UI exibe o rótulo fixo "Mestre (NPC)").
  const mascaraNpc = !ehMestre && p.isNpc && npcExpostoPublicamente(p);
  const [dono] = mascaraNpc
    ? [undefined]
    : await db
        .select({ displayName: users.displayName, username: users.username })
        .from(memberships)
        .innerJoin(users, eq(memberships.userId, users.id))
        .where(eq(memberships.id, p.membershipId))
        .limit(1);
  return {
    personagem: {
      id: p.id,
      campaignId: p.campaignId,
      name: p.name,
      status: p.status,
      templateVersionId: p.templateVersionId,
      templateId: carregada.templateId,
      donoNome: mascaraNpc ? null : (dono?.displayName ?? dono?.username ?? null),
      isNpc: p.isNpc,
      npcRevelado: p.isNpc ? npcExpostoPublicamente(p) : undefined,
      retrato: retratoPublico(p),
      ehEu: ehDono,
      // Contadores de mortes H/MH/V/L (contrato CONTADORES-MORTES):
      // derivados das ocorrências — sempre presentes, nunca editáveis.
      contadoresMortes: contadoresMortesDoPersonagem(db, p.campaignId, p.id),
      // NEC-F1 (#286): medidores fisiológicos — somente titular/mestre
      // (contrato §4: "dado do próprio titular/mestre").
      necessidades: (ehDono || ehMestre) ? necessidadesProjetadasNaTx(db, p.campaignId, p) : undefined,
      arquivadoDe: p.status === "arquivado" ? (metaArquivamento(p.data)?.statusAnterior ?? null) : null,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    },
    ficha,
  };
}

// ---------- listagem ----------

/** Status que o jogador pode excluir do próprio personagem. */
const STATUS_EXCLUIVEIS_JOGADOR = new Set(["rascunho", "devolvida", "reaberta"]);
/** Metadado interno de arquivamento (status anterior + auditoria). Reservado:
 *  nunca vem de campos da ficha — validarFicha descarta chaves fora do modelo. */
const CHAVE_ARQUIVAMENTO = "__arquivamento";
const STATUS_VALIDOS = new Set(["rascunho", "aguardando_aprovacao", "devolvida", "reaberta", "aprovada", "bloqueada"]);

function metaArquivamento(data: unknown): { statusAnterior?: string; arquivadoEm?: string; arquivadoPor?: string } | null {
  const meta = (data as Record<string, unknown> | null)?.[CHAVE_ARQUIVAMENTO];
  return meta && typeof meta === "object" ? (meta as { statusAnterior?: string }) : null;
}

// ---------- Retrato do personagem (Issue #129) ----------
// Metadado reservado em characters.data — nunca vem de campos da ficha
// (validarFicha descarta chaves fora do modelo; o PATCH não pode
// forjá-lo). Referência estável, nunca base64.
const CHAVE_RETRATO = "__retrato";

export type RetratoRef =
  | { tipo: "galeria"; id: string }
  | { tipo: "arquivo"; arquivoId: string };

function retratoDe(data: unknown): RetratoRef | null {
  const r = (data as Record<string, unknown> | null)?.[CHAVE_RETRATO];
  if (!r || typeof r !== "object") return null;
  const o = r as Record<string, unknown>;
  if (o.tipo === "galeria" && typeof o.id === "string" && retratoGaleriaPorId(o.id)) {
    return { tipo: "galeria", id: o.id };
  }
  if (o.tipo === "arquivo" && typeof o.arquivoId === "string" && o.arquivoId.length > 0) {
    return { tipo: "arquivo", arquivoId: o.arquivoId };
  }
  return null;
}

/** Retrato serializado para o cliente: `url` já vem resolvida —
 *  galeria aponta para o estático /retratos/, arquivo para o endpoint
 *  com checagem de acesso ao personagem (nunca a URL crua do arquivo,
 *  que poderia vazar a existência de arquivo de outra campanha). */
export function retratoPublico(p: typeof characters.$inferSelect): { tipo: string; url: string } | null {
  const r = retratoDe(p.data);
  if (!r) return null;
  if (r.tipo === "galeria") {
    const g = retratoGaleriaPorId(r.id);
    return g ? { tipo: "galeria", url: urlRetratoGaleria(g) } : null;
  }
  return { tipo: "arquivo", url: `/api/characters/${p.id}/retrato/imagem` };
}

// Paginação keyset da listagem (Dono 7264481680): ordem estável
// (updatedAt DESC, id DESC); cursor opaco base64 "<ms>|<id>" — mesmo
// padrão de /orgaos/:id/membros. Modo paginado só quando `limite` ou
// `cursor` são passados — consumidores legados (Mesa, Patrimônio,
// Regras, Diário, PainelSangue) seguem recebendo a lista integral.
const PERSONAGENS_LIMITE_PADRAO = 100;
const PERSONAGENS_LIMITE_MAX = 500;

function codificarCursorPersonagens(ms: number, id: string): string {
  return Buffer.from(`${ms}|${id}`, "utf8").toString("base64");
}
function decodificarCursorPersonagens(raw: string): { ms: number; id: string } | null {
  // Buffer.from(..., "base64") é permissivo; exija codificação canônica
  // e tamanho limitado para não aceitar lixo como um cursor parcial.
  if (!raw || raw.length > 256 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return null;
  const dec = Buffer.from(raw, "base64").toString("utf8");
  if (Buffer.from(dec, "utf8").toString("base64") !== raw) return null;
  const m = /^(\d{1,15})\|([^\r\n]{1,128})$/.exec(dec);
  if (!m) return null;
  const ms = Number(m[1]);
  if (!Number.isSafeInteger(ms) || !Number.isFinite(new Date(ms).getTime())) return null;
  return { ms, id: m[2] };
}
function escaparLike(q: string): string {
  return q.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** GET /api/campaigns/:campaignId/characters — mestre vê todos; jogador só os seus.
 *  Arquivados ficam fora da listagem ativa; `?arquivados=1` lista só eles.
 *  Filtros server-side (Dono 7264481680): `q` (nome, username ou displayName,
 *  LIKE escapado), `tipo` (jogador|npc), `status`, `territorio` (habitantes via
 *  data.__npc.territorioId — único vínculo íntegro personagem↔território;
 *  filtro valida território da campanha). Jogador: consulta ÚNICA —
 *  próprios OU NPCs com exposição pública canônica
 *  (isNpc + aprovada/reaberta + __npcVisivel.visivel===true), predicado
 *  equivalente ao npcExpostoPublicamente via json_type (sem N+1 e sem
 *  divergência boolean/number). */
personagensRouter.get("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const campaignId = req.params.campaignId;
  const ehMestre = req.membership!.role === "mestre";
  const soArquivados = req.query.arquivados === "1" || req.query.arquivados === "true";
  // A consulta de arquivados é exclusiva do mestre — jogador recebe 403
  // em vez de uma listagem vazia, para não sugerir filtro disponível.
  if (soArquivados && !ehMestre) {
    res.status(403).json({ erro: "Apenas o mestre pode consultar personagens arquivados" });
    return;
  }
  const filtroStatus = soArquivados
    ? eq(characters.status, "arquivado")
    : ne(characters.status, "arquivado");

  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const tipo = typeof req.query.tipo === "string" ? req.query.tipo : "";
  const status = typeof req.query.status === "string" ? req.query.status : "";
  const territorio = typeof req.query.territorio === "string" ? req.query.territorio.trim() : "";
  const cursorFoiInformado = req.query.cursor !== undefined;
  const cursorRaw = cursorFoiInformado && typeof req.query.cursor === "string" ? req.query.cursor : "";
  const paginado = cursorFoiInformado || req.query.limite !== undefined;
  if (cursorFoiInformado && (!cursorRaw || cursorRaw.length > 256)) {
    res.status(400).json({ erro: "cursor_invalido" });
    return;
  }

  if (tipo && tipo !== "jogador" && tipo !== "npc") {
    res.status(400).json({ erro: "tipo_invalido" });
    return;
  }
  if (status && status !== "arquivado" && !STATUS_VALIDOS.has(status)) {
    res.status(400).json({ erro: "status_invalido" });
    return;
  }
  if (territorio) {
    const [t] = db.select({ id: territories.id }).from(territories)
      .where(and(eq(territories.id, territorio), eq(territories.campaignId, campaignId)))
      .limit(1).all();
    if (!t) {
      res.status(400).json({ erro: "territorio_invalido" });
      return;
    }
  }
  const cursor = cursorFoiInformado ? decodificarCursorPersonagens(cursorRaw) : null;
  if (cursorFoiInformado && !cursor) {
    res.status(400).json({ erro: "cursor_invalido" });
    return;
  }
  let valorLimite = PERSONAGENS_LIMITE_PADRAO;
  if (req.query.limite !== undefined) {
    const limiteRaw = req.query.limite;
    if (typeof limiteRaw !== "string" || !/^\d+$/.test(limiteRaw)
      || !Number.isSafeInteger(Number(limiteRaw))) {
      res.status(400).json({ erro: "limite_invalido" });
      return;
    }
    valorLimite = Number(limiteRaw);
  }
  const limite = paginado
    ? Math.min(PERSONAGENS_LIMITE_MAX, Math.max(1, valorLimite || PERSONAGENS_LIMITE_PADRAO))
    : null;

  // A busca por titular só pode participar quando o requisitante já tem
  // direito de ver essa identidade. NPC público de outro membro mascara
  // username/displayName; buscar por esses campos revelaria indiretamente
  // quais NPCs pertencem à conta do Mestre.
  const termoNome = sql`${characters.name} LIKE ${`%${escaparLike(q)}%`} ESCAPE '\\'`;
  const termoTitular = or(
    sql`${users.username} LIKE ${`%${escaparLike(q)}%`} ESCAPE '\\'`,
    sql`${users.displayName} LIKE ${`%${escaparLike(q)}%`} ESCAPE '\\'`,
  )!;
  const buscaSql = ehMestre
    ? or(termoNome, termoTitular)
    : or(termoNome, and(eq(characters.membershipId, req.membership!.id), termoTitular));

  const conds = [
    eq(characters.campaignId, campaignId),
    filtroStatus,
    q ? buscaSql : undefined,
    tipo === "npc" ? eq(characters.isNpc, true) : undefined,
    tipo === "jogador" ? eq(characters.isNpc, false) : undefined,
    status ? eq(characters.status, status) : undefined,
    territorio
      ? sql`json_extract(${characters.data}, '$.__npc.territorioId') = ${territorio}`
      : undefined,
    ehMestre
      ? undefined
      : or(
          eq(memberships.userId, req.usuario!.id),
          and(
            eq(characters.isNpc, true),
            inArray(characters.status, ["aprovada", "reaberta"]),
            sql`json_type(${characters.data}, '$.__npcVisivel.visivel') = 'true'`,
          ),
        ),
    cursor
      ? or(
          lt(characters.updatedAt, new Date(cursor.ms)),
          and(eq(characters.updatedAt, new Date(cursor.ms)), lt(characters.id, cursor.id)),
        )
      : undefined,
  ];

  const base = db
    .select({ personagem: characters, user: users, membership: memberships })
    .from(characters)
    .innerJoin(memberships, eq(characters.membershipId, memberships.id))
    .innerJoin(users, eq(memberships.userId, users.id))
    .where(and(...conds))
    .orderBy(desc(characters.updatedAt), desc(characters.id));
  const rows = limite === null ? await base : await base.limit(limite + 1);
  const pagina = limite === null ? rows : rows.slice(0, limite);
  const ultimo = pagina[pagina.length - 1];
  const nextCursor = limite !== null && rows.length > limite && ultimo
    ? codificarCursorPersonagens(ultimo.personagem.updatedAt.getTime(), ultimo.personagem.id)
    : null;

  res.json({
    personagens: pagina.map((r) => {
      const ehEu = r.membership.userId === req.usuario!.id;
      // Dono 7264561296: para não-mestre, NPC exposto não devolve a conta
      // do Mestre (username/displayName/membershipId) — rótulo fixo.
      const mascaraNpc = !ehMestre && r.personagem.isNpc && !ehEu;
      return {
        id: r.personagem.id,
        name: r.personagem.name,
        status: r.personagem.status,
        dono: mascaraNpc ? null : r.user.username,
        displayName: mascaraNpc ? "Mestre (NPC)" : r.user.displayName,
        membershipId: mascaraNpc ? null : r.personagem.membershipId,
        ehEu,
        isNpc: r.personagem.isNpc,
        npcRevelado: r.personagem.isNpc ? npcExpostoPublicamente(r.personagem) : undefined,
        retrato: retratoPublico(r.personagem),
        arquivadoDe: r.personagem.status === "arquivado" ? (metaArquivamento(r.personagem.data)?.statusAnterior ?? null) : null,
        updatedAt: r.personagem.updatedAt,
      };
    }),
    nextCursor,
  });
});

// ---------- criação ----------

const criarSchema = z.object({
  name: z.string().min(1).max(120),
  templateVersionId: z.string().optional(),
  data: z.record(z.string(), z.unknown()).default({}),
  // NPC: personagem controlado pelo mestre (inimigo, aliado, figurante).
  // Nasce aprovado e com pontos selados; só o mestre cria.
  isNpc: z.boolean().optional(),
});

/** POST /api/campaigns/:campaignId/characters — jogador cria o próprio personagem */
personagensRouter.post("/", requirePapel("mestre", "jogador"), async (req, res) => {
  const body = criarSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues });
    return;
  }

  // Resolve a versão publicada do modelo
  let versionId = body.data.templateVersionId;
  if (!versionId) {
    const [tpl] = await db
      .select()
      .from(sheetTemplates)
      .where(
        and(
          eq(sheetTemplates.campaignId, req.params.campaignId),
          eq(sheetTemplates.isActive, true),
          eq(sheetTemplates.isDefault, true)
        )
      )
      .limit(1);
    if (!tpl?.currentVersionId) {
      res.status(400).json({ erro: "Nenhum modelo de ficha publicado disponível. Peça ao mestre para publicar uma ficha." });
      return;
    }
    versionId = tpl.currentVersionId;
  }
  const carregada = await carregarEstrutura(versionId);
  if (!carregada) {
    res.status(400).json({ erro: "Modelo de ficha inválido" });
    return;
  }
  const [versao] = await db.select().from(sheetVersions).where(eq(sheetVersions.id, versionId)).limit(1);
  if (!versao?.publishedAt) {
    res.status(400).json({ erro: "O modelo precisa estar publicado pelo mestre antes de criar personagens." });
    return;
  }

  const ehMestreCriacao = req.membership!.role === "mestre";
  const isNpc = body.data.isNpc === true;
  if (isNpc && !ehMestreCriacao) {
    res.status(403).json({ erro: "Apenas o mestre pode criar personagens NPC" });
    return;
  }
  const carteirasSaldoCriacao = new Set<string>();
  for (const c of todosCampos(carregada.estrutura)) {
    if (!c.carteira) continue;
    const saldoOk = ehMestreCriacao || c.carteira.saldoEditavelPor !== "mestre";
    const campoOk = ehMestreCriacao || campoEditavelPor(c, undefined, false, "rascunho");
    if (saldoOk && campoOk) carteirasSaldoCriacao.add(c.id);
  }
  const validacao = validarFicha(carregada.estrutura, body.data.data ?? {}, { estrito: false, carteirasSaldo: carteirasSaldoCriacao });
  if (!validacao.ok) {
    res.status(400).json({ erro: "Dados da ficha inválidos", detalhes: validacao.erros });
    return;
  }
  // Motor de regras da campanha (Etapa 5): pontos + pré-requisitos +
  // exclusividades + defeitos obrigatórios. Mestre pode ignorar via
  // ajuste administrativo? Na criação sempre valida (é o jogador criando).
  // NPC é exceção (decisão Dono #411): nasce rascunho para o mestre
  // preencher — regras dependentes do preenchimento final só são
  // exigidas na transição para aprovada (PATCH), nunca no INSERT.
  const regras = await carregarRegras(req.params.campaignId);
  const dadosValidados = preservarAusenciaExplicitaNatureza(
    carregada.estrutura,
    validacao.dados,
    body.data.data ?? {},
    regras.config.sangue?.campoNaturezaId,
  );
  const campoNatureza = todosCampos(carregada.estrutura).find((campo) => campo.id === regras.config.sangue?.campoNaturezaId);
  if (campoNatureza && !campoEditavelPor(campoNatureza, undefined, ehMestreCriacao, "rascunho")
    && campoNatureza.id in (body.data.data ?? {})
    && !mesmoValorCampo(dadosValidados[campoNatureza.id], campoNatureza.padrao)) {
    res.status(400).json({ erro: `Sem permissão para alterar o campo "${campoNatureza.label}"` });
    return;
  }
  const errosNatureza = errosPoderesNatureza(carregada.estrutura, dadosValidados, regras);
  if (errosNatureza.length) {
    res.status(400).json({ erro: "Ficha viola as regras da campanha", detalhes: { erros: errosNatureza } });
    return;
  }
  if (!isNpc) {
    const validacaoRegras = validarRegras(carregada.estrutura, dadosValidados, regras);
    if (!validacaoRegras.ok) {
      res.status(400).json({ erro: "Ficha viola as regras da campanha", detalhes: { erros: validacaoRegras.erros } });
      return;
    }
  }

  // HP começa cheio na criação quando a campanha habilita Pontos de Vida.
  let dadosCriacao = { ...dadosValidados } as Record<string, unknown>;
  const hpMax = hpMaximo(regras.config.hp, carregada.estrutura, dadosCriacao);
  let morteCriacao: { em: string; causa?: string | null } | null = null;
  if (hpMax !== null) {
    dadosCriacao[CHAVE_HP] = {
      atual: hpMax,
      historico: [{ em: new Date().toISOString(), tipo: "inicial", quantidade: hpMax, motivo: "HP inicial", autorId: req.usuario!.id, autorNome: null }],
    };
    // Config patológica (base=0 e atributo=0) ⇒ HP inicial ≤ 0: o
    // personagem nasce morto — avaliarMorte registra a epoch e a
    // notícia sai após o insert (criação não é transacional).
    // Vampiro com HP inicial zerado permanece pendente até o Mestre
    // vincular e destruir o caixão pessoal; não nasce morto por omissão
    // de uma condição que ainda não foi configurada.
    const morteIni = ehVampiroNaFicha(carregada.estrutura, dadosCriacao, regras.config.sangue)
      ? null
      : avaliarMorte(dadosCriacao, {
          hpAtual: hpMax, em: new Date().toISOString(), causa: "HP inicial zerado pela configuração",
        });
    if (morteIni?.morteNova) { dadosCriacao = morteIni.dados; morteCriacao = morteIni.morteNova; }
  }
  // NPC nasce RASCUNHO sem selo (decisão Dono #411 — ciclo de vida
  // canônico): o mestre preenche a ficha em edição e só a transição
  // para aprovada (PATCH) aplica validação estrita + selo de pontos,
  // reutilizando a esteira existente sem bypass.
  // N1 (#286, contrato TG 7390226907): habitante NPC nasce no nível
  // de detalhe 'comum' — promover a relevante/atuante é transição
  // auditada via POST /npc/:id/detalhe. Jogador nunca recebe o campo
  // (validarFicha só repassa ids da estrutura — injeção impossível).
  if (isNpc) dadosCriacao = { ...dadosCriacao, nivel_detalhe: "comum" };

  const agora = new Date();
  const id = crypto.randomUUID();
  // LIMIT-1 (#286, checklist v1.1.4 §B): limite de personagens ativos
  // por conta de jogador — config.personagens.limiteAtivosPorConta
  // (padrão 1; null desativa). Conta somente não-NPC do MESMO
  // membership, excluindo arquivados e mortos (epoch __morte
  // vigente não ocupa vaga; histórico preservado). Check + insert
  // na mesma tx: fail-closed em criações concorrentes (SQLite
  // serializa escritores — o par nunca intercala).
  const resultado = db.transaction((tx) => {
    if (!isNpc) {
      const regrasTx = carregarRegrasSincrono(tx, req.params.campaignId);
      const limite = regrasTx?.config.personagens?.limiteAtivosPorConta ?? null;
      if (limite !== null) {
        const ativos = tx
          .select({ status: characters.status, data: characters.data })
          .from(characters)
          .where(and(
            eq(characters.campaignId, req.params.campaignId),
            eq(characters.membershipId, req.membership!.id),
            eq(characters.isNpc, false),
            ne(characters.status, "arquivado"),
          ))
          .all();
        const ocupados = ativos.filter(
          (c) => !morteVigente((c.data ?? {}) as Record<string, unknown>),
        ).length;
        if (ocupados >= limite) return { limiteAtingido: true as const, ocupados, limite };
      }
    }
    tx.insert(characters).values({
      id,
      campaignId: req.params.campaignId,
      membershipId: req.membership!.id,
      templateVersionId: versionId,
      name: body.data.name,
      data: dadosCriacao,
      overrides: {},
      status: "rascunho",
      isNpc,
      createdAt: agora,
      updatedAt: agora,
    }).run();
    return { limiteAtingido: false as const };
  });
  if (resultado.limiteAtingido) {
    res.status(409).json({
      erro: "Limite de personagens ativos atingido nesta campanha",
      limite: resultado.limite,
      ativos: resultado.ocupados,
    });
    return;
  }
  if (morteCriacao) {
    // Nascimento com HP ≤ 0 (config patológica): mesma notícia de
    // sistema + auditoria do caminho de HP — fora de tx porque a
    // criação em si não é transacional.
    const { titulo, corpo } = noticiaMorteTexto(body.data.name, morteCriacao.causa ?? null);
    const pubId = crypto.randomUUID();
    await db.insert(internetPublicacoes).values({
      id: pubId, campaignId: req.params.campaignId, tipo: "noticia",
      titulo, corpo, formato: "texto", status: "publicado",
      visibilidade: "campanha", autorModo: "identificado",
      autorContaId: null, origem: "sistema",
      fonteRef: `morte:${id}`, personagemId: id,
      publicadoEm: agora, createdAt: agora, updatedAt: agora,
    });
    await db.insert(auditLogs).values({
      id: crypto.randomUUID(), actorId: req.usuario!.id,
      campaignId: req.params.campaignId, guildId: null,
      action: "personagem_morreu",
      detail: { characterId: id, publicacaoId: pubId, morteEm: morteCriacao.em, origem: "criacao" },
      createdAt: agora,
    });
    // Ocorrência canônica dos contadores de mortes (v1.1.4): mesma
    // chave de dedup do epoch — nascimento morto não tem algoz.
    db.transaction((tx) => registrarOcorrenciaMorteNaTx(tx, {
      campaignId: req.params.campaignId,
      vitima: { id, templateVersionId: versionId, data: dadosCriacao },
      morteEm: morteCriacao.em,
      causa: morteCriacao.causa ?? null,
    }));
  }
  await audit(req, "personagem.criado", { characterId: id, name: body.data.name, isNpc });
  emitirCampanha(req.params.campaignId, "personagens:atualizados", { characterId: id });

  const [p] = await db.select().from(characters).where(eq(characters.id, id)).limit(1);
  const resp = await personagemPublico(p, req.usuario!.id, req.membership!.id, req.membership!.role === "mestre");
  res.status(201).json(resp);
});

// ---------- leitura/edição por id ----------

export async function carregarPersonagemComAcesso(req: Request) {
  const [p] = await db.select().from(characters).where(eq(characters.id, req.params.characterId)).limit(1);
  if (!p) return { erro: 404 as const };
  const membership = await getMembership(p.campaignId, req.usuario!.id);
  const ehMestre = membership?.role === "mestre";
  const [membroDono] = await db.select().from(memberships).where(eq(memberships.id, p.membershipId)).limit(1);
  const ehDono = membroDono?.userId === req.usuario!.id;
  if (!membership || membership.status !== "ativo" || (!ehMestre && !ehDono)) {
    return { erro: 403 as const };
  }
  return { personagem: p, membership, ehMestre, ehDono, membershipId: p.membershipId };
}

/** GET /api/characters/:characterId — ficha conforme permissões de visibilidade.
 *  Exceção de leitura: NPC com ficha liberada pelo mestre (`__npcVisivel`)
 *  pode ser lido por qualquer membro ativo — montarFicha já filtra os
 *  campos "mestre"/"dono_mestre" para não-mestres/não-donos. */
personagensRouter.get("/:characterId", async (req, res) => {
  const acesso = await carregarPersonagemComAcesso(req);
  if ("erro" in acesso) {
    if (acesso.erro === 403) {
      const [p] = await db.select().from(characters).where(eq(characters.id, req.params.characterId)).limit(1);
      const membership = p ? await getMembership(p.campaignId, req.usuario!.id) : null;
      if (p && p.isNpc && membership?.status === "ativo" && npcExpostoPublicamente(p)) {
        // membershipId = membership do REQUISITANTE → ehDono=false:
        // campos "dono"/"dono_mestre" do NPC não vazam para o jogador.
        const resp = await personagemPublico(p, req.usuario!.id, membership.id, false);
        res.json(resp);
        return;
      }
    }
    res.status(acesso.erro ?? 500).json({ erro: acesso.erro === 404 ? "Personagem não encontrado" : "Sem permissão" });
    return;
  }
  const resp = await personagemPublico(acesso.personagem, req.usuario!.id, acesso.membershipId, acesso.ehMestre);
  res.json(resp);
});

const npcVisibilidadeSchema = z.object({ visivel: z.boolean() });

/** POST /api/characters/:characterId/npc-visibilidade — somente mestre:
 *  decide se a ficha do NPC fica visível para leitura pelos jogadores.
 *  Edição do NPC continua exclusiva do mestre; jogadores só leem os
 *  campos cuja visibilidade os autoriza (montarFicha filtra). */
personagensRouter.post("/:characterId/npc-visibilidade", requireLeasePersonagem(), async (req, res) => {
  const acesso = await carregarPersonagemComAcesso(req);
  if ("erro" in acesso) {
    res.status(acesso.erro ?? 500).json({ erro: acesso.erro === 404 ? "Personagem não encontrado" : "Sem permissão" });
    return;
  }
  const { personagem: p, ehMestre } = acesso;
  if (!ehMestre) {
    res.status(403).json({ erro: "Somente o mestre controla a visibilidade do NPC" });
    return;
  }
  if (!p.isNpc) {
    res.status(400).json({ erro: "Personagem não é um NPC" });
    return;
  }
  const body = npcVisibilidadeSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ erro: "Dados inválidos" });
    return;
  }
  const dados = {
    ...((p.data ?? {}) as Record<string, unknown>),
    [CHAVE_NPC_VISIVEL]: { visivel: body.data.visivel, em: new Date().toISOString(), por: req.usuario!.id },
  };
  await db.update(characters).set({ data: dados, updatedAt: new Date() }).where(eq(characters.id, p.id));
  await audit(req, "personagem.npc_visibilidade", { characterId: p.id, visivel: body.data.visivel });
  emitirCampanha(p.campaignId, "personagens:atualizados", { characterId: p.id });
  res.json({ ok: true, visivel: body.data.visivel });
});

/** POST /api/characters/:characterId/npc-diretorio — somente mestre:
 *  liga/desliga a entrada do NPC no diretório público de habitantes
 *  (TG 7272581748 §2). Flag __npcDiretorio é INDEPENDENTE de
 *  __npcVisivel — uma não implica a outra; origem 'lote'|'manual'
 *  preservada quando já existe (toggle é decisão manual posterior). */
personagensRouter.post("/:characterId/npc-diretorio", requireLeasePersonagem(), async (req, res) => {
  const acesso = await carregarPersonagemComAcesso(req);
  if ("erro" in acesso) {
    res.status(acesso.erro ?? 500).json({ erro: acesso.erro === 404 ? "Personagem não encontrado" : "Sem permissão" });
    return;
  }
  const { personagem: p, ehMestre } = acesso;
  if (!ehMestre) {
    res.status(403).json({ erro: "Somente o mestre controla o diretório do NPC" });
    return;
  }
  if (!p.isNpc) {
    res.status(400).json({ erro: "Personagem não é um NPC" });
    return;
  }
  const body = npcVisibilidadeSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ erro: "Dados inválidos" });
    return;
  }
  const dadosAtuais = (p.data ?? {}) as Record<string, unknown>;
  const dirAtual = dadosAtuais["__npcDiretorio"];
  const dirObj = dirAtual && typeof dirAtual === "object" && !Array.isArray(dirAtual)
    ? dirAtual as Record<string, unknown> : {};
  const dados = {
    ...dadosAtuais,
    "__npcDiretorio": {
      ...dirObj,
      visivel: body.data.visivel,
      em: new Date().toISOString(),
      por: req.usuario!.id,
      origem: typeof dirObj.origem === "string" ? dirObj.origem : "manual",
    },
  };
  await db.update(characters).set({ data: dados, updatedAt: new Date() }).where(eq(characters.id, p.id));
  await audit(req, "personagem.npc_diretorio", { characterId: p.id, visivel: body.data.visivel });
  emitirCampanha(p.campaignId, "personagens:atualizados", { characterId: p.id });
  res.json({ ok: true, visivel: body.data.visivel });
});

const previaPontosSchema = z.object({
  dados: z.record(z.string(), z.unknown()).default({}),
});

/**
 * POST /api/characters/:characterId/pontos-previa — saldo de pontos e erros
 * de regras para um rascunho de dados, sem salvar. Usa exatamente o mesmo
 * pipeline do GET (custos da biblioteca, seleção e transferências de
 * reservas + validarRegras), respeitando a visibilidade do solicitante.
 * Não substitui a validação do PATCH.
 */
personagensRouter.post("/:characterId/pontos-previa", requireLeasePersonagem(), limiteUsuario({ nome: "pontos-previa", janelaMs: 5 * 60_000, max: 240 }), async (req, res) => {
  const acesso = await carregarPersonagemComAcesso(req);
  if ("erro" in acesso) {
    res.status(acesso.erro ?? 500).json({ erro: acesso.erro === 404 ? "Personagem não encontrado" : "Sem permissão" });
    return;
  }
  const body = previaPontosSchema.safeParse(req.body ?? {});
  if (!body.success) {
    res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues });
    return;
  }
  const carregada = acesso.personagem.templateVersionId ? await carregarEstrutura(acesso.personagem.templateVersionId) : null;
  if (!carregada) {
    res.json({ pontos: { habilitado: false, pools: [], detalhes: [], erros: [] } });
    return;
  }
  const regras = await carregarRegras(acesso.personagem.campaignId);

  // Mesma semântica do PATCH: o rascunho só altera campos que o solicitante
  // pode editar (template + overrides + status); campos ocultos ou
  // não-editáveis preservam o valor persistido — um jogador não consegue
  // influenciar a validação enviando valores artificiais para campos
  // que não deveria ver. Nada é persistido.
  const p = acesso.personagem;
  const overrides = overridesDe(p);
  const dadosPersistidos = (p.data ?? {}) as Record<string, unknown>;
  const estruturaPrev = carregada.estrutura;
  const carteirasSaldoPrev = new Set<string>();
  for (const c of todosCampos(estruturaPrev)) {
    if (!c.carteira) continue;
    const saldoOk = acesso.ehMestre || c.carteira.saldoEditavelPor !== "mestre";
    const campoOk = acesso.ehMestre || campoEditavelPor(c, overrides[c.id], false, p.status);
    if (saldoOk && campoOk) carteirasSaldoPrev.add(c.id);
  }
  let dadosMesclados = dadosPersistidos;
  const rascunho = body.data.dados ?? {};
  if (Object.keys(rascunho).length > 0) {
    const vf = acesso.ehMestre
      ? validarFicha(estruturaPrev, rascunho, { estrito: false, aplicarPadroes: false, carteirasSaldo: carteirasSaldoPrev })
      : validarFicha(estruturaPrev, rascunho, {
          apenasCamposPermitidos: new Set(
            todosCampos(estruturaPrev)
              .filter((c) => campoEditavelPor(c, overrides[c.id], false, p.status))
              .map((c) => c.id)
          ),
          aplicarPadroes: false,
          carteirasSaldo: carteirasSaldoPrev,
        });
    // vf.dados só contém campos permitidos e normalizados — chaves ocultas
    // ou inválidas enviadas pelo cliente são descartadas aqui.
    dadosMesclados = { ...dadosPersistidos, ...(vf.dados ?? {}) };
    // P4: mesma reconciliação do PATCH — reduções no rascunho consomem
    // primeiro os índices financiados por XP. Pura, nada persiste.
    dadosMesclados = reconciliarFinanciadoXp(dadosPersistidos, dadosMesclados);
  }

  const ficha = montarFicha(
    acesso.personagem,
    carregada.estrutura,
    acesso.ehMestre,
    acesso.ehDono,
    req.usuario!.id,
    acesso.membershipId,
    regras,
    dadosMesclados
  );
  // ficha.validacao já reflete o rascunho (dadosOverride) e filtra erros
  // de campos invisíveis para não-mestre — mesma regra do GET.
  res.json({ pontos: ficha.pontos, validacao: ficha.validacao });
});

const atualizarSchema = z.object({
  name: z.string().min(1).max(120).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  status: z.enum(["rascunho", "aguardando_aprovacao", "devolvida", "reaberta", "aprovada", "bloqueada"]).optional(),
  overrides: z.record(z.string(), z.object({
    visibilidade: z.enum(["todos", "dono_mestre", "mestre", "selecionados"]).optional(),
    editavelPor: z.enum(["jogador", "mestre", "ambos"]).optional(),
    destinatarios: z.array(z.string()).optional(),
  })).optional(),
  // Ajuste administrativo do mestre: permite salvar mesmo estourando pontos (spec §8.5)
  ignorarPontos: z.boolean().optional(),
  // BUG_0002: token de concorrência otimista (updatedAt da ficha que o
  // cliente carregou). Obrigatório quando o PATCH altera campo com
  // nível financiado por XP — snapshot velho não reverte nível pago.
  baseUpdatedAt: z.string().max(40).optional(),
});

/** PATCH /api/characters/:characterId — dono edita campos permitidos; mestre tudo */
personagensRouter.patch("/:characterId", requireLeasePersonagem(), async (req, res) => {
  const acesso = await carregarPersonagemComAcesso(req);
  if ("erro" in acesso) {
    res.status(acesso.erro ?? 500).json({ erro: acesso.erro === 404 ? "Personagem não encontrado" : "Sem permissão" });
    return;
  }
  const { personagem: p, ehMestre, ehDono } = acesso;
  // Personagem arquivado é somente leitura por rotas comuns — inclusive
  // para o mestre. A saída é desarquivar (POST /desarquivar) e então editar.
  if (p.status === "arquivado") {
    res.status(403).json({ erro: "Personagem arquivado — restaure-o antes de alterar" });
    return;
  }
  const body = atualizarSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues });
    return;
  }

  const carregada = p.templateVersionId ? await carregarEstrutura(p.templateVersionId) : null;
  const estrutura = carregada?.estrutura ?? { versao: 1 as const, secoes: [], pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} } };
  const overridesPersistidos = overridesDe(p);
  // Overrides enviados pelo cliente só valem para o mestre (que pode
  // ajustar permissões do campo). Para o jogador a autorização usa
  // EXCLUSIVAMENTE os overrides persistidos — caso contrário ele se
  // concederia editavelPor:"jogador" num único request.
  const overrides = { ...overridesPersistidos, ...(ehMestre ? (body.data.overrides ?? {}) : {}) } as Overrides;
  const dados = { ...((p.data ?? {}) as Record<string, unknown>), ...(body.data.data ?? {}) };

  // Carteiras cujo saldo inicial o requerente pode alterar: mestre sempre;
  // jogador só se o campo for editável por ele e saldoEditavelPor != "mestre".
  const carteirasSaldo = new Set<string>();
  for (const c of todosCampos(estrutura)) {
    if (!c.carteira) continue;
    const saldoOk = ehMestre || c.carteira.saldoEditavelPor !== "mestre";
    const campoOk = ehMestre || campoEditavelPor(c, overrides[c.id], false, p.status);
    if (saldoOk && campoOk) carteirasSaldo.add(c.id);
  }

  // Dono: só campos editáveis conforme template + overrides
  let dadosFinais = dados;
  if (!ehMestre && body.data.data) {
    const permitidos = new Set<string>();
    for (const campo of todosCampos(estrutura)) {
      const ov = overrides[campo.id];
      if (campoEditavelPor(campo, ov, false, p.status)) permitidos.add(campo.id);
    }
    // Rejeita tentativa de alterar campo não editável: valor enviado
    // diferente do persistido -> 400 atômico (nada é gravado, inclusive
    // os campos legítimos que vieram junto). Valor idêntico ao salvo é
    // ignorado silenciosamente — a ficha pode reenviar a ficha inteira.
    const dadosAtuais = (p.data ?? {}) as Record<string, unknown>;
    for (const campo of todosCampos(estrutura)) {
      if (permitidos.has(campo.id) || !(campo.id in body.data.data)) continue;
      if (!mesmoValorCampo(body.data.data[campo.id], dadosAtuais[campo.id])) {
        res.status(400).json({ erro: `Sem permissão para alterar o campo "${campo.label}"`, detalhes: { campoId: campo.id, codigo: "sem_permissao", mensagem: `O campo "${campo.label}" só pode ser alterado pelo mestre` } });
        return;
      }
    }
    const validacao = validarFicha(estrutura, body.data.data, { apenasCamposPermitidos: permitidos, aplicarPadroes: false, carteirasSaldo });
    if (!validacao.ok) {
      res.status(400).json({ erro: "Dados inválidos", detalhes: validacao.erros });
      return;
    }
    dadosFinais = { ...(p.data as Record<string, unknown>), ...validacao.dados };
  } else if (ehMestre && body.data.data) {
    const validacao = validarFicha(estrutura, body.data.data, { estrito: false, aplicarPadroes: false, carteirasSaldo });
    if (!validacao.ok) {
      res.status(400).json({ erro: "Dados inválidos", detalhes: validacao.erros });
      return;
    }
    dadosFinais = { ...(p.data as Record<string, unknown>), ...validacao.dados };
  }

  // #304 O7.2: esvaziar explicitamente um campo obrigatório no payload é
  // rejeitado com 400 ANTES de qualquer gravação — o PATCH inteiro é
  // atômico. Só campos obrigatórios explicitamente enviados são
  // examinados; obrigatórios históricos omitidos não são revalidados.
  {
    const enviadas = (body.data.data ?? {}) as Record<string, unknown>;
    for (const campo of todosCampos(estrutura)) {
      if (!campo.obrigatorio || !(campo.id in enviadas)) continue;
      const v = enviadas[campo.id];
      const vazio = v === undefined || v === null || v === ""
        || (["lista", "selecao_multipla", "selecao_nivel", "tabela"].includes(campo.tipo)
          && Array.isArray(v) && v.length === 0);
      if (vazio) {
        res.status(400).json({ erro: `O campo obrigatório "${campo.label}" não pode ser esvaziado`, detalhes: { campoId: campo.id, codigo: "campo_obrigatorio" } });
        return;
      }
    }
  }

  // BUG_0002: se este PATCH altera o valor de um campo que possui
  // nível financiado por XP, exige que o cliente prove que editou
  // sobre o estado atual (baseUpdatedAt == updatedAt carregado).
  // Roda ANTES da reconciliação — senão a própria reconciliação já
  // teria consumido o marcador `financiado` e o check não veria nada.
  // Sem o token — ou com token velho — a escrita poderia ser um
  // snapshot anterior à compra revertendo nível pago: responde 409
  // e o cliente sincroniza explicitamente.
  {
    const dadosAntes = (p.data ?? {}) as Record<string, unknown>;
    const finaisRec = dadosFinais as Record<string, unknown>;
    const xpState = finaisRec["__xp"] as { financiado?: Record<string, unknown> } | undefined;
    const financiados = Object.keys(xpState?.financiado ?? {});
    const tocaFinanciado = financiados.some((campoId) =>
      !mesmoValorCampo(finaisRec[campoId], dadosAntes[campoId]));
    if (tocaFinanciado) {
      const isoAtual = p.updatedAt instanceof Date ? p.updatedAt.toISOString() : String(p.updatedAt);
      if (!body.data.baseUpdatedAt || body.data.baseUpdatedAt !== isoAtual) {
        res.status(409).json({
          erro: "A ficha possui níveis comprados com XP e foi alterada depois do seu carregamento. Atualize os dados e tente novamente.",
          codigo: "conflito_base",
          detalhes: { atualizarAntesDeTentar: true },
        });
        return;
      }
    }
  }

  // BUG_0001: níveis financiados por XP seguem a ficha — reduções
  // via PATCH consomem primeiro os níveis pagos com XP e aumentos
  // não-XP viram financiamento por pontos de criação. Roda ANTES da
  // validação de regras para que o orçamento veja o financiado novo.
  dadosFinais = reconciliarFinanciadoXp(
    (p.data ?? {}) as Record<string, unknown>,
    dadosFinais as Record<string, unknown>,
  ) as typeof dadosFinais;

  // Validação do motor de regras (spec §9): jogador sempre validado;
  // mestre também, salvo ajuste administrativo explícito (ignorarPontos).
  // O bônus individual (__pontos.bonus) entra no pool principal.
  const regras = await carregarRegras(p.campaignId);
  const errosNatureza = errosPoderesNatureza(estrutura, dadosFinais, regras, (p.data ?? {}) as Record<string, unknown>);
  if (errosNatureza.length) {
    res.status(400).json({ erro: "Ficha viola as regras da campanha", detalhes: { erros: errosNatureza } });
    return;
  }
  const bonusAtual = bonusPontos((p.data ?? {}) as Record<string, unknown>);
  let validacaoRegras = validarRegras(estrutura, dadosFinais, regras, { bonusPontos: bonusAtual });
  if (!(ehMestre && body.data.ignorarPontos) && !validacaoRegras.ok) {
    res.status(400).json({ erro: "Ficha viola as regras da campanha", detalhes: { erros: validacaoRegras.erros } });
    return;
  }

  // Trava de pontos selados: ficha já aprovada não pode ter o total de
  // pontos alterado pelo jogador — só o mestre (edição direta ou o
  // endpoint /pontos). A comparação usa o pipeline real do servidor,
  // nunca um total enviado pelo cliente.
  const dadosAntigos = (p.data ?? {}) as Record<string, unknown>;
  if (!ehMestre && lerPontos(dadosAntigos).selo) {
    const pontosAntes = validarRegras(estrutura, dadosAntigos, regras, { bonusPontos: bonusAtual }).pontos;
    const assinatura = (pts: typeof validacaoRegras.pontos) =>
      JSON.stringify(pts.pools.map((x) => [x.id, x.disponiveis, x.gastos, x.saldo, x.cedidos ?? 0, x.recebidos ?? 0]));
    if (assinatura(pontosAntes) !== assinatura(validacaoRegras.pontos)) {
      res.status(403).json({ erro: "Ficha selada: o total de pontos só pode ser alterado pelo mestre" });
      return;
    }
  }

  // Personagens antigos sem estado de HP: inicializa cheio na primeira gravação.
  // Se o máximo calculado for ≤ 0 (config patológica), o init já nasce
  // morto — a epoch/notícia é avaliada DENTRO da tx de gravação abaixo.
  let hpInicialZeradoEm: string | null = null;
  if (regras.config.hp.habilitado && dadosFinais[CHAVE_HP] === undefined) {
    const hpMax = hpMaximo(regras.config.hp, estrutura, dadosFinais);
    if (hpMax !== null) {
      const emIni = new Date().toISOString();
      dadosFinais = {
        ...dadosFinais,
        [CHAVE_HP]: {
          atual: hpMax,
          historico: [{ em: emIni, tipo: "inicial", quantidade: hpMax, motivo: "HP inicial", autorId: req.usuario!.id, autorNome: null }],
        },
      };
      if (hpMax <= 0) hpInicialZeradoEm = emIni;
    }
  }

  // `__arquivamento` é metadado reservado do backend — o PATCH nunca o
  // grava, mesmo que um modelo de ficha use um campo com esse id.
  delete (dadosFinais as Record<string, unknown>).__arquivamento;
  // `__npcVisivel` idem: só o endpoint /npc-visibilidade o altera.
  const npcVisAntes = (p.data as Record<string, unknown> | null)?.[CHAVE_NPC_VISIVEL];
  delete (dadosFinais as Record<string, unknown>)[CHAVE_NPC_VISIVEL];
  if (npcVisAntes !== undefined) (dadosFinais as Record<string, unknown>)[CHAVE_NPC_VISIVEL] = npcVisAntes;

  // Transições de status
  let novoStatus = body.data.status ?? p.status;
  // Jogador não tira a ficha de aprovada/bloqueada — só o mestre reabre
  // ("reaberta") ou desbloqueia. Sem isso daria para contornar a trava
  // de pontos voltando o status para rascunho.
  if (!ehMestre && (p.status === "aprovada" || p.status === "bloqueada") && body.data.status && body.data.status !== p.status) {
    res.status(403).json({ erro: "Apenas o mestre pode alterar o status de uma ficha aprovada ou bloqueada" });
    return;
  }
  if (!ehMestre && body.data.status && body.data.status !== "aguardando_aprovacao" && body.data.status !== "rascunho") {
    res.status(403).json({ erro: "Apenas o mestre pode aprovar, reprovar, reabrir ou bloquear fichas" });
    return;
  }
  if (ehMestre) {
    const permitidos = new Set(["rascunho", "aguardando_aprovacao", "devolvida", "reaberta", "aprovada", "bloqueada"]);
    if (body.data.status && !permitidos.has(body.data.status)) {
      res.status(400).json({ erro: "Status inválido" });
      return;
    }
    // "Reabrir" só faz sentido sobre ficha aprovada — libera edição
    // narrativa sem remover o selo de pontos.
    if (body.data.status === "reaberta" && p.status !== "aprovada") {
      res.status(400).json({ erro: "Só é possível reabrir uma ficha aprovada" });
      return;
    }
  }

  // Aprovação automática quando configurada e regras cumpridas (spec §9).
  // Padrão é aprovação manual — o mestre sempre decide.
  if (
    !ehMestre &&
    novoStatus === "aguardando_aprovacao" &&
    regras.config.aprovacaoAutomatica &&
    validacaoRegras.ok
  ) {
    novoStatus = "aprovada";
  }

  // #304: transição para aguardando_aprovacao/aprovada valida o estado
  // final pós-merge (dadosFinais) em modo estrito, sem aplicar padrões —
  // default já materializado conta. Ficha legada já aprovada que não
  // muda de status (PATCH neutro) não é revalidada.
  if ((novoStatus === "aguardando_aprovacao" || novoStatus === "aprovada") && p.status !== novoStatus) {
    const carteirasTodas = new Set(todosCampos(estrutura).filter((c) => c.carteira).map((c) => c.id));
    const validacaoEstrita = validarFicha(estrutura, dadosFinais as Record<string, unknown>, { estrito: true, aplicarPadroes: false, carteirasSaldo: carteirasTodas });
    if (!validacaoEstrita.ok) {
      res.status(400).json({ erro: "Ficha incompleta para aprovação", detalhes: { erros: validacaoEstrita.erros } });
      return;
    }
  }

  // Aprovação sela os pontos: a partir daqui o jogador não altera mais
  // campos que mudem o total de pontos (o selo nunca é removido por
  // Reabrir/Devolver — só o mestre concede/remove via /pontos).
  if (novoStatus === "aprovada" && !lerPontos(dadosFinais).selo) {
    dadosFinais = comSeloPontos(dadosFinais, { id: req.usuario!.id, nome: await nomeUsuario(req.usuario!.id) });
  }

  // O PATCH foi validado a partir do snapshot carregado no início da
  // requisição. Antes de gravar, compara esse snapshot dentro de uma
  // transação síncrona: HP, Vitalidade, pontos ou outro PATCH que tenham
  // sido salvos enquanto validávamos não podem ser sobrescritos por JSON velho.
  // #304: a mesma comparação cobre campaignId, templateVersionId, o
  // snapshot da estrutura (sheetVersions.structure relido na tx) e a
  // impressão digital completa do ruleset ativo — divergência ou ausência
  // é conflito fechado (409), pois a validação pode ter usado base velha.
  const estruturaFp = JSON.stringify(estrutura);
  const regrasFp = impressaoDigitalRegras(regras);
  const conflito = db.transaction((tx) => {
    const [atual] = tx.select().from(characters).where(eq(characters.id, p.id)).limit(1).all();
    if (!atual) return "ausente" as const;
    const mesmaData = JSON.stringify(atual.data ?? {}) === JSON.stringify(p.data ?? {});
    const mesmosOverrides = JSON.stringify(atual.overrides ?? {}) === JSON.stringify(p.overrides ?? {});
    const mesmoUpdatedAt = atual.updatedAt instanceof Date && p.updatedAt instanceof Date
      ? atual.updatedAt.getTime() === p.updatedAt.getTime()
      : String(atual.updatedAt) === String(p.updatedAt);
    if (!mesmaData || !mesmosOverrides || !mesmoUpdatedAt || atual.name !== p.name || atual.status !== p.status
      || atual.campaignId !== p.campaignId || atual.templateVersionId !== p.templateVersionId) {
      return "conflito" as const;
    }
    if (atual.templateVersionId) {
      const [ver] = tx.select().from(sheetVersions).where(eq(sheetVersions.id, atual.templateVersionId)).limit(1).all();
      const parseVer = ver ? estruturaFichaSchema.safeParse(ver.structure) : null;
      if (!parseVer?.success || JSON.stringify(parseVer.data) !== estruturaFp) return "conflito" as const;
    }
    const regrasTx = carregarRegrasSincrono(tx, p.campaignId);
    if (!regrasTx || impressaoDigitalRegras(regrasTx) !== regrasFp) return "conflito" as const;
    let dadosFinaisTx = dadosFinais;
    if (hpInicialZeradoEm) {
      // Init de __hp com máximo ≤ 0 ⇒ morte na primeira gravação:
      // epoch + notícia de sistema na mesma tx (cobre TODOS os
      // escritores de __hp — aqui o init legado).
      const m = avaliarMorteComRegraDoCaixaoNaTx(tx, atual, dadosFinaisTx, {
        hpAtual: lerHp(dadosFinaisTx)?.atual ?? null,
        em: hpInicialZeradoEm,
        causa: "HP inicial zerado pela configuração",
      });
      dadosFinaisTx = m.dados;
      if (m.morteNova) {
        dadosFinaisTx = m.dados;
        if (atual.isNpc && !morteVigente((atual.data ?? {}) as Record<string, unknown>)) {
          const necessidades = materializarNecessidadesPersonagemNaTx(
            tx, p.campaignId, { ...atual, data: dadosFinaisTx }, mundoAgoraNaTx(tx, p.campaignId),
          );
          if (necessidades) dadosFinaisTx = necessidades.dados;
        }
        registrarNoticiaMorteTx(tx, p.campaignId, p.id, atual.name, m.morteNova, req.usuario?.id ?? null);
        // Contadores de mortes (v1.1.4): ocorrência canônica na mesma
        // tx do epoch — init de HP ≤ 0 também é morte confirmada.
        registrarOcorrenciaMorteNaTx(tx, {
          campaignId: p.campaignId,
          vitima: { id: p.id, templateVersionId: atual.templateVersionId, data: dadosFinaisTx },
          morteEm: m.morteNova.em,
          causa: m.morteNova.causa ?? null,
        });
        processarCascataLinhagemVampiricaNaTx(tx, p.id, m.morteNova.em);
      }
    }
    tx.update(characters)
      .set({
        name: body.data.name ?? atual.name,
        data: dadosFinaisTx,
        overrides: ehMestre ? overrides : (atual.overrides ?? {}),
        status: novoStatus,
        updatedAt: new Date(),
      })
      .where(eq(characters.id, p.id))
      .run();
    return null;
  });
  if (conflito === "ausente") {
    res.status(404).json({ erro: "Personagem não encontrado" });
    return;
  }
  if (conflito === "conflito") {
    res.status(409).json({ erro: "A ficha foi alterada por outra operação. Atualize os dados e tente novamente." });
    return;
  }

  await audit(req, "personagem.atualizado", { characterId: p.id, status: novoStatus });
  emitirCampanha(p.campaignId, "personagens:atualizados", { characterId: p.id });

  const [atualizado] = await db.select().from(characters).where(eq(characters.id, p.id)).limit(1);
  const resp = await personagemPublico(atualizado, req.usuario!.id, acesso.membershipId, ehMestre);
  res.json(resp);
});

// ---------- Pontos de Vida e Vitalidade ----------

const hpSchema = z.object({
  acao: z.enum(["dano", "recuperar", "ajuste"]),
  quantidade: z.number().optional(),
  motivo: z.string().max(300).optional(),
  naturezaDanoEspecial: z.enum(["fogo", "luz_solar", "consagrado", "sobrenatural"]).optional(),
  // Recuperação dentro de combate: vínculo opcional a ação D10 já
  // registrada no encontro. Não cria trilha paralela de HP/XP.
  encontroId: z.string().trim().min(1).max(100).optional(),
  testId: z.string().trim().min(1).max(100).optional(),
  // v1.1.4 contadores de mortes: vínculo declarado PELO MESTRE entre o
  // evento letal e os personagens algozes/suspeitos (crédito integral
  // por ocorrência, contrato §2.2.5–2.2.6). Só tem efeito quando o HP
  // resultante confirma morte — nunca infere algoz de texto livre.
  atribuicao: z.array(z.object({
    characterId: z.string().trim().min(1).max(80),
    papel: z.enum(["responsavel", "suspeito"]).optional(),
  }).strict()).max(20).optional(),
});

/** POST /api/characters/:characterId/hp — dano/recuperação/ajuste de HP.
 *  O HP atual nunca fica negativo nem acima do máximo; histórico gravado. */
personagensRouter.post("/:characterId/hp", requireLeasePersonagem(), async (req, res) => {
  const acesso = await carregarPersonagemComAcesso(req);
  if ("erro" in acesso) {
    res.status(acesso.erro ?? 500).json({ erro: acesso.erro === 404 ? "Personagem não encontrado" : "Sem permissão" });
    return;
  }
  const { personagem: p, ehMestre, ehDono } = acesso;
  if (p.status === "arquivado") {
    res.status(403).json({ erro: "Personagem arquivado — restaure-o antes de alterar" });
    return;
  }
  const body = hpSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues });
    return;
  }
  const vinculacaoCuraSolicitada = body.data.encontroId !== undefined || body.data.testId !== undefined;
  if (vinculacaoCuraSolicitada && (!body.data.encontroId || !body.data.testId)) {
    res.status(400).json({ erro: "Recuperação de combate exige encontroId e testId juntos" });
    return;
  }
  if (vinculacaoCuraSolicitada && (body.data.acao !== "recuperar" || !ehMestre)) {
    res.status(403).json({ erro: "Recuperação vinculada ao combate exige ação recuperar executada pelo Mestre" });
    return;
  }
  const regras = await carregarRegras(p.campaignId);
  const cfg = regras.config.hp;
  if (!cfg.habilitado) {
    res.status(400).json({ erro: "Pontos de vida não estão habilitados nesta campanha" });
    return;
  }
  const estrutura = await estruturaDoPersonagem(p);
  if (!ehMestre && !(ehDono && cfg.edicaoPor !== "mestre")) {
    res.status(403).json({ erro: "Sem permissão para alterar o HP deste personagem" });
    return;
  }
  // Atribuição de morte é declaração do mestre (registro autoritativo);
  // jogador nunca nomeia algozes — fail-closed.
  const pedidas = body.data.atribuicao ?? [];
  if (pedidas.length && !ehMestre) {
    res.status(403).json({ erro: "Atribuição de morte exige permissão de mestre" });
    return;
  }
  if (body.data.naturezaDanoEspecial
    && (!ehMestre || body.data.acao !== "dano")) {
    res.status(403).json({ erro: "Classificação de dano especial é exclusiva do Mestre e só vale para dano" });
    return;
  }
  let atribuidos: { characterId: string; papel?: "responsavel" | "suspeito" }[] = [];
  if (pedidas.length) {
    const ids = [...new Set(pedidas.map((a) => a.characterId))];
    const achados = await db.select({ id: characters.id }).from(characters)
      .where(and(eq(characters.campaignId, p.campaignId), inArray(characters.id, ids))).all();
    const validos = new Set(achados.map((c) => c.id));
    if (ids.some((id) => !validos.has(id))) {
      res.status(400).json({ erro: "Atribuição referencia personagem inexistente nesta campanha" });
      return;
    }
    atribuidos = pedidas.map((a) => ({ characterId: a.characterId, papel: a.papel }));
  }

  const { acao, motivo } = body.data;
  let delta = 0;
  if (acao === "ajuste") {
    delta = body.data.quantidade ?? 0;
    if (!Number.isFinite(delta) || delta === 0) {
      res.status(400).json({ erro: "Ajuste exige uma quantidade diferente de zero" });
      return;
    }
  } else {
    const q = body.data.quantidade;
    if (typeof q !== "number" || !Number.isFinite(q) || q <= 0) {
      res.status(400).json({ erro: "Quantidade deve ser um número positivo" });
      return;
    }
    delta = acao === "dano" ? -Math.abs(q) : Math.abs(q);
  }

  // Releitura + cálculo + gravação na MESMA transação: duas alterações
  // simultâneas não perdem entradas do histórico (read-modify-write atômico).
  const agora = new Date();
  const autorNome = await nomeUsuario(req.usuario!.id);
  let resposta: { hp: unknown; deltaHp: number; vitalidade?: unknown; ferimento?: { de: number; para: number } } | null = null;
  let erroHp: string | null = null;
  let sumiu = false;
  await db.transaction((tx) => {
    const [atual] = tx.select().from(characters).where(eq(characters.id, p.id)).limit(1).all();
    if (!atual) { sumiu = true; return; }
    const dadosTx = (atual.data ?? {}) as Record<string, unknown>;
    let vinculoCura: {
      encontroId: string; requestId: string; hash: string; testId: string;
      modifiers: Record<string, unknown>; xpMeta: Record<string, unknown>;
    } | null = null;
    if (vinculacaoCuraSolicitada) {
      const [testeCura] = tx.select().from(tests).where(and(
        eq(tests.id, body.data.testId!),
        eq(tests.campaignId, p.campaignId),
      )).limit(1).all();
      const modifiers = testeCura?.modifiers && typeof testeCura.modifiers === "object" && !Array.isArray(testeCura.modifiers)
        ? testeCura.modifiers as Record<string, unknown> : {};
      const xpMeta = modifiers.__xpCombate && typeof modifiers.__xpCombate === "object" && !Array.isArray(modifiers.__xpCombate)
        ? modifiers.__xpCombate as Record<string, unknown> : null;
      if (!testeCura || !xpMeta || xpMeta.encontroId !== body.data.encontroId
        || testeCura.status !== "decidido") {
        erroHp = "teste_de_cura_nao_vinculado_ou_nao_resolvido";
        return;
      }
      const [encontroCura] = tx.select().from(combatEncounters).where(and(
        eq(combatEncounters.id, body.data.encontroId!),
        eq(combatEncounters.campaignId, p.campaignId),
      )).limit(1).all();
      if (!encontroCura || encontroCura.estado !== "ativo") {
        erroHp = "encontro_de_cura_nao_ativo";
        return;
      }
      const dadosEncontro = encontroCura.data && typeof encontroCura.data === "object" && !Array.isArray(encontroCura.data)
        ? encontroCura.data as Record<string, unknown> : {};
      const acoesEncontro = Array.isArray(dadosEncontro.acoes) ? dadosEncontro.acoes : [];
      const requestIdAcao = typeof xpMeta.requestId === "string" ? xpMeta.requestId : "";
      const hashAcao = typeof xpMeta.hash === "string" ? xpMeta.hash : "";
      const acaoCura = acoesEncontro.find((valor) =>
        valor && typeof valor === "object" && !Array.isArray(valor)
        && (valor as Record<string, unknown>).requestId === requestIdAcao,
      ) as Record<string, unknown> | undefined;
      const resultadoMestre = acaoCura?.outcomeMestre;
      const faixaEfetiva = typeof resultadoMestre === "string" ? resultadoMestre : acaoCura?.faixa;
      const categoriaCuraValida = acaoCura?.categoria === "cura" || acaoCura?.categoria === "suporte";
      const estadoCuraValido = acaoCura?.estado === "decidida";
      if (!acaoCura || acaoCura.hash !== hashAcao || acaoCura.testId !== testeCura.id
        || testeCura.characterId !== acaoCura.characterId || !categoriaCuraValida || !estadoCuraValido
        || (faixaEfetiva !== "acerto" && faixaEfetiva !== "acerto_critico")
        || Object.prototype.hasOwnProperty.call(acaoCura, "curaAplicada")) {
        erroHp = "acao_de_cura_sem_sucesso_ou_ja_aplicada";
        return;
      }
      const participantes = Array.isArray(encontroCura.participantes) ? encontroCura.participantes as {
        tipo?: string; refId?: string; atorId?: string;
      }[] : [];
      const dadosBrutosEncontro = encontroCura.data && typeof encontroCura.data === "object" && !Array.isArray(encontroCura.data)
        ? encontroCura.data as Record<string, unknown> : {};
      const acoesHistoricas = Array.isArray(dadosBrutosEncontro.acoes) ? dadosBrutosEncontro.acoes : [];
      const resolucoesHistoricas = Array.isArray(dadosBrutosEncontro.resolucoes) ? dadosBrutosEncontro.resolucoes : [];
      const atoresSnapshot = new Set(participantes
        .filter((m) => m.tipo === "jogador" && typeof m.atorId === "string" && m.refId === m.atorId)
        .map((m) => m.atorId as string));
      // Para ficha de jogador, nunca deduzir identidade histórica a partir
      // do membershipId atual da ficha. Exigir uma ação/resolução anterior
      // que tenha gravado ESSE characterId sob um ator do snapshot imutável.
      const alvoEmAcaoHistorica = acoesHistoricas.some((valor) => {
        if (!valor || typeof valor !== "object" || Array.isArray(valor)) return false;
        const acao = valor as Record<string, unknown>;
        return acao.characterId === atual.id && typeof acao.atorId === "string" && atoresSnapshot.has(acao.atorId);
      });
      const alvoEmResolucaoHistorica = resolucoesHistoricas.some((valor) => {
        if (!valor || typeof valor !== "object" || Array.isArray(valor)) return false;
        const resolucao = valor as Record<string, unknown>;
        const atacante = resolucao.atacante && typeof resolucao.atacante === "object" && !Array.isArray(resolucao.atacante)
          ? resolucao.atacante as Record<string, unknown> : {};
        const alvo = resolucao.alvo && typeof resolucao.alvo === "object" && !Array.isArray(resolucao.alvo)
          ? resolucao.alvo as Record<string, unknown> : {};
        return (atacante.characterId === atual.id && typeof atacante.atorId === "string" && atoresSnapshot.has(atacante.atorId))
          || (alvo.characterId === atual.id && typeof alvo.atorId === "string" && atoresSnapshot.has(alvo.atorId));
      });
      const alvoNoEncontro = atual.isNpc === true
        ? participantes.some((m) => m.tipo === "npc" && m.refId === atual.id && m.atorId === "npc:" + atual.id)
        : alvoEmAcaoHistorica || alvoEmResolucaoHistorica;
      if (!alvoNoEncontro) {
        erroHp = "alvo_da_cura_fora_do_encontro_ou_sem_identidade_historica";
        return;
      }
      vinculoCura = {
        encontroId: encontroCura.id, requestId: requestIdAcao, hash: hashAcao,
        testId: testeCura.id, modifiers, xpMeta,
      };
    }
    if (Object.prototype.hasOwnProperty.call(dadosTx, CHAVE_VAMPIRO)) {
      const natureza = body.data.acao === "dano"
        ? body.data.naturezaDanoEspecial as NaturezaDanoEspecial | undefined
        : undefined;
      if (body.data.acao !== "dano" || !podeSofrerDanoDuranteTorpor(dadosTx, natureza)) {
        erroHp = "vampiro_em_torpor_protegido";
        return;
      }
    }
    const maxTx = hpMaximo(cfg, estrutura, dadosTx);
    if (maxTx === null) { erroHp = "maximo"; return; }
    const estado = lerHp(dadosTx);
    const { estado: novo, erro } = aplicarHp(estado, maxTx, delta, {
      em: agora.toISOString(),
      tipo: acao === "dano" ? "dano" : acao === "recuperar" ? "recuperacao" : "ajuste",
      motivo: motivo?.trim() || (acao === "dano" ? "Dano" : acao === "recuperar" ? "Recuperação" : "Ajuste"),
      autorId: req.usuario!.id,
      autorNome,
    });
    if (erro) { erroHp = erro; return; }
    const deltaEfetivo = novo.atual - (estado?.atual ?? maxTx);
    if (vinculoCura && (!Number.isSafeInteger(deltaEfetivo) || deltaEfetivo <= 0)) {
      erroHp = "cura_de_combate_sem_recuperacao_efetiva";
      return;
    }
    let novosDados: Record<string, unknown> = { ...dadosTx, [CHAVE_HP]: novo };
    // Conversão de ferimentos: somente quando o HP caiu de fato e a
    // campanha habilitou a regra. O nível nunca desce automaticamente.
    let vitalidadeNova: unknown;
    let ferimento: { de: number; para: number } | undefined;
    if (deltaEfetivo < 0) {
      const conv = regras.config.conversaoFerimento;
      const cfgVit = regras.config.vitalidade;
      const totalNiveis = cfgVit?.niveis?.length ?? 0;
      if (conv?.habilitada && totalNiveis > 0) {
        const pctHp = maxTx > 0 ? (novo.atual / maxTx) * 100 : 0;
        const exigido = nivelExigidoPorHp(conv, pctHp);
        if (exigido !== null) {
          const vitAnt = lerVitalidade(dadosTx);
          const nivelBase = Math.min(vitAnt.nivel, totalNiveis - 1);
          const nivelNovo = Math.min(exigido, totalNiveis - 1);
          if (nivelNovo > nivelBase) {
            const estadoVit = {
              ...vitAnt,
              nivel: nivelNovo,
              alteradoEm: agora.toISOString(),
              alteradoPor: req.usuario!.id,
              historico: [
                ...(vitAnt.historico ?? []),
                {
                  em: agora.toISOString(),
                  nivelAnterior: nivelBase,
                  nivelNovo,
                  motivo: `Ferimento por dano de ${Math.abs(deltaEfetivo)} HP`,
                  autorId: req.usuario!.id,
                  autorNome,
                  origem: "conversao-ferimento" as const,
                  // snapshot dos limiares que produziram este evento:
                  // a leitura pública de NPC usa ESTA regra (e não a
                  // config atual, mutável) para decidir o que é
                  // justificável pelo HP público
                  limiares: conv.limiares,
                },
              ].slice(-100),
            };
            novosDados = { ...novosDados, [CHAVE_VITALIDADE]: estadoVit };
            vitalidadeNova = resumoVitalidade(cfgVit, novosDados);
            ferimento = { de: nivelBase, para: nivelNovo };
          }
        }
      }
    }
    // Morte (Internet pública v2.6 + DP-8/DP-9, #365): avaliador único
    // sobre o HP resultante — cobre este caminho de escrita de __hp.
    // Toda epoch nova ⇒ notícia automática de sistema NA MESMA TX
    // (imutável, origem='sistema', visibilidade='campanha').
    const morte = avaliarMorteComRegraDoCaixaoNaTx(tx, atual, novosDados, {
      hpAtual: lerHp(novosDados)?.atual ?? null,
      em: agora.toISOString(),
      causa: motivo?.trim() || null,
    });
    // O gate retorna também a nova metadata reservada de torpor.
    novosDados = morte.dados;
    if (morte.morteNova) {
      novosDados = morte.dados;
      // A morte retira o NPC das próximas fatias. Materialize a janela
      // pendente ANTES de tornar a morte definitiva para não perder um
      // colapso que ocorreu entre o último tick e este dano letal.
      if (atual.isNpc === true && !morteVigente((atual.data ?? {}) as Record<string, unknown>)) {
        const necessidades = materializarNecessidadesPersonagemNaTx(
          tx,
          p.campaignId,
          {
            id: atual.id,
            templateVersionId: atual.templateVersionId,
            data: novosDados,
            currentPlaceId: atual.currentPlaceId,
          },
          mundoAgoraNaTx(tx, p.campaignId),
        );
        if (necessidades) novosDados = necessidades.dados;
      }
      registrarNoticiaMorteTx(tx, p.campaignId, p.id, atual.name, morte.morteNova, req.usuario?.id ?? null);
      // Contadores de mortes (v1.1.4): ocorrência canônica + vínculos
      // declarados pelo mestre — mesma tx do epoch e da notícia.
      registrarOcorrenciaMorteNaTx(tx, {
        campaignId: p.campaignId,
        vitima: { id: p.id, templateVersionId: atual.templateVersionId, data: novosDados },
        morteEm: morte.morteNova.em,
        causa: morte.morteNova.causa ?? null,
        atribuidos,
      });
      processarCascataLinhagemVampiricaNaTx(tx, p.id, morte.morteNova.em);
    }
    if (vinculoCura) {
      const [encontroCura] = tx.select().from(combatEncounters).where(and(
        eq(combatEncounters.id, vinculoCura.encontroId), eq(combatEncounters.campaignId, p.campaignId),
      )).limit(1).all();
      if (!encontroCura || encontroCura.estado !== "ativo") {
        erroHp = "encontro_de_cura_nao_ativo";
        return;
      }
      const dadosEncontro = encontroCura.data && typeof encontroCura.data === "object" && !Array.isArray(encontroCura.data)
        ? encontroCura.data as Record<string, unknown> : {};
      const acoesEncontro = Array.isArray(dadosEncontro.acoes) ? dadosEncontro.acoes : [];
      let encontrouAcao = false;
      const acoesAtualizadas = acoesEncontro.map((valor) => {
        if (!valor || typeof valor !== "object" || Array.isArray(valor)) return valor;
        const acao = valor as Record<string, unknown>;
        if (acao.requestId !== vinculoCura!.requestId) return valor;
        if (acao.hash !== vinculoCura!.hash || Object.prototype.hasOwnProperty.call(acao, "curaAplicada")) {
          erroHp = "acao_de_cura_ja_aplicada_ou_divergente";
          return valor;
        }
        encontrouAcao = true;
        return {
          ...acao,
          curaAplicada: deltaEfetivo,
          alvoCharacterId: p.id,
          curaEm: agora.toISOString(),
        };
      });
      if (erroHp || !encontrouAcao) {
        erroHp = erroHp ?? "acao_de_cura_vinculada_ausente";
        return;
      }
      tx.update(combatEncounters).set({
        data: { ...dadosEncontro, acoes: acoesAtualizadas }, updatedAt: agora,
      }).where(eq(combatEncounters.id, encontroCura.id)).run();
      tx.update(tests).set({
        modifiers: {
          ...vinculoCura.modifiers,
          __xpCombate: { ...vinculoCura.xpMeta, curaAplicada: deltaEfetivo, alvoCharacterId: p.id },
        } as never,
        updatedAt: agora,
      }).where(eq(tests.id, vinculoCura.testId)).run();
    }
    tx.update(characters).set({ data: novosDados, updatedAt: agora }).where(eq(characters.id, p.id)).run();
    resposta = { hp: resumoHp(cfg, estrutura, novosDados), deltaHp: deltaEfetivo, vitalidade: vitalidadeNova, ferimento };
  });
  if (sumiu) { res.status(404).json({ erro: "Personagem não encontrado" }); return; }
  if (erroHp === "maximo") {
    res.status(400).json({ erro: "Não foi possível calcular o HP máximo (verifique o atributo configurado)" });
    return;
  }
  if (erroHp) { res.status(400).json({ erro: erroHp }); return; }
  await audit(req, "personagem.hp", { characterId: p.id, acao, delta: resposta!.deltaHp, ferimento: resposta!.ferimento ?? null });
  emitirCampanha(p.campaignId, "personagens:atualizados", { characterId: p.id });
  res.json({ ok: true, hp: resposta!.hp, vitalidade: resposta!.vitalidade, ferimento: resposta!.ferimento });
});

const ressuscitarSchema = z.object({
  motivo: z.string().trim().max(300).optional(),
}).strict();

/** POST /api/characters/:characterId/ressuscitar — ação mestre auditada
 *  (DP-8, Internet pública v2.6): marca `revertidaEm` na epoch vigente
 *  de `__morte`. NÃO apaga nem edita a notícia de sistema — ela
 *  permanece publicada; correção de causa só por nova publicação
 *  (DP-9). Exige morte vigente — personagem vivo → 409. */
personagensRouter.post("/:characterId/ressuscitar", requireLeasePersonagem(), async (req, res) => {
  const acesso = await carregarPersonagemComAcesso(req);
  if ("erro" in acesso) {
    res.status(acesso.erro ?? 500).json({ erro: acesso.erro === 404 ? "Personagem não encontrado" : "Sem permissão" });
    return;
  }
  const { personagem: p, ehMestre } = acesso;
  if (!ehMestre) { res.status(403).json({ erro: "Somente o mestre pode registrar ressurreição" }); return; }
  if (p.status === "arquivado") {
    res.status(403).json({ erro: "Personagem arquivado — restaure-o antes de alterar" });
    return;
  }
  const body = ressuscitarSchema.safeParse(req.body ?? {});
  if (!body.success) {
    res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues });
    return;
  }
  const agora = new Date();
  let semMorte = false;
  await db.transaction((tx) => {
    const [atual] = tx.select().from(characters).where(eq(characters.id, p.id)).limit(1).all();
    if (!atual) { semMorte = true; return; }
    const dadosTx = (atual.data ?? {}) as Record<string, unknown>;
    const r = reverterMorte(dadosTx, agora.toISOString());
    if (!r.revertida) { semMorte = true; return; }
    tx.update(characters).set({ data: r.dados, updatedAt: agora }).where(eq(characters.id, p.id)).run();
    tx.insert(auditLogs).values({
      id: crypto.randomUUID(), actorId: req.usuario!.id,
      campaignId: p.campaignId, guildId: null,
      action: "personagem_ressuscitado",
      detail: {
        characterId: p.id, morteEm: r.revertida.em,
        motivo: body.data.motivo?.trim() || null,
      },
      createdAt: agora,
    }).run();
  });
  if (semMorte) { res.status(409).json({ erro: "sem_morte_vigente" }); return; }
  // Auditoria única e atômica: gravada dentro da tx acima
  // (action 'personagem_ressuscitado', com motivo) — sem audit() pós-tx
  // para não duplicar a trilha.
  emitirCampanha(p.campaignId, "personagens:atualizados", { characterId: p.id });
  res.json({ ok: true });
});

const vitalidadeSchema = z.object({ nivel: z.number().int().min(0), motivo: z.string().max(300).optional() });

/** POST /api/characters/:characterId/vitalidade — define o nível de ferimento. */
personagensRouter.post("/:characterId/vitalidade", requireLeasePersonagem(), async (req, res) => {
  const acesso = await carregarPersonagemComAcesso(req);
  if ("erro" in acesso) {
    res.status(acesso.erro ?? 500).json({ erro: acesso.erro === 404 ? "Personagem não encontrado" : "Sem permissão" });
    return;
  }
  const { personagem: p, ehMestre, ehDono } = acesso;
  if (p.status === "arquivado") {
    res.status(403).json({ erro: "Personagem arquivado — restaure-o antes de alterar" });
    return;
  }
  const body = vitalidadeSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues });
    return;
  }
  const regras = await carregarRegras(p.campaignId);
  const cfg = regras.config.vitalidade;
  if (body.data.nivel >= cfg.niveis.length) {
    res.status(400).json({ erro: `Nível inválido (0 a ${cfg.niveis.length - 1})` });
    return;
  }
  if (!ehMestre && !(ehDono && cfg.edicaoPor !== "mestre")) {
    res.status(403).json({ erro: "Sem permissão para alterar a vitalidade deste personagem" });
    return;
  }
  // Releitura + cálculo + gravação na MESMA transação: alterações
  // simultâneas não perdem entradas do histórico.
  const agora = new Date();
  const autorNome = await nomeUsuario(req.usuario!.id);
  let resposta: unknown = null;
  let sumiu = false;
  await db.transaction((tx) => {
    const [atual] = tx.select().from(characters).where(eq(characters.id, p.id)).limit(1).all();
    if (!atual) { sumiu = true; return; }
    const dadosTx = (atual.data ?? {}) as Record<string, unknown>;
    const anterior = lerVitalidade(dadosTx);
    const estado = {
      ...anterior,
      nivel: body.data.nivel,
      // piso narrativo persistido: sobrevive ao slice(-100) do histórico
      // e nunca é sobrescrito por conversões automáticas
      nivelManual: body.data.nivel,
      alteradoEm: agora.toISOString(),
      alteradoPor: req.usuario!.id,
      historico: [
        ...(anterior.historico ?? []),
        {
          em: agora.toISOString(),
          nivelAnterior: anterior.nivel,
          nivelNovo: body.data.nivel,
          motivo: body.data.motivo?.trim() || null,
          autorId: req.usuario!.id,
          autorNome,
          origem: "manual" as const,
        },
      ].slice(-100),
    };
    const novosDados = { ...dadosTx, [CHAVE_VITALIDADE]: estado };
    tx.update(characters).set({ data: novosDados, updatedAt: agora }).where(eq(characters.id, p.id)).run();
    resposta = resumoVitalidade(cfg, novosDados);
  });
  if (sumiu) { res.status(404).json({ erro: "Personagem não encontrado" }); return; }
  await audit(req, "personagem.vitalidade", { characterId: p.id, nivel: body.data.nivel });
  emitirCampanha(p.campaignId, "personagens:atualizados", { characterId: p.id });
  res.json({ ok: true, vitalidade: resposta });
});

// ---------- Bônus individual de pontos (somente mestre) ----------

const pontosSchema = z.object({
  acao: z.enum(["conceder", "remover"]),
  quantidade: z.number().int().min(1).max(10000),
  motivo: z.string().trim().min(1).max(300),
});

/**
 * POST /api/characters/:characterId/pontos — concede/remove pontos do
 * bônus individual (__pontos.bonus), com motivo e histórico. Somente o
 * mestre: o bônus soma no pool principal do personagem e pode ser
 * distribuído por ele mesmo quando a ficha está selada.
 */
personagensRouter.post("/:characterId/pontos", requireLeasePersonagem(), async (req, res) => {
  const acesso = await carregarPersonagemComAcesso(req);
  if ("erro" in acesso) {
    res.status(acesso.erro ?? 500).json({ erro: acesso.erro === 404 ? "Personagem não encontrado" : "Sem permissão" });
    return;
  }
  const { personagem: p, ehMestre } = acesso;
  if (!ehMestre) {
    res.status(403).json({ erro: "Apenas o mestre pode conceder ou remover pontos" });
    return;
  }
  if (p.status === "arquivado") {
    res.status(403).json({ erro: "Personagem arquivado — restaure-o antes de alterar" });
    return;
  }
  const body = pontosSchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues });
    return;
  }
  const delta = body.data.acao === "conceder" ? body.data.quantidade : -body.data.quantidade;
  const autorNome = await nomeUsuario(req.usuario!.id);

  // Barreira determinística exclusiva de teste (TOCTOU): exige modo de
  // teste explícito (NODE_ENV=test) E MESTRE_PONTOS_GATE_DIR definido E o
  // arquivo "armar" no diretório. Em produção qualquer um dos três
  // ausente faz o endpoint ignorar a configuração por completo.
  const gateDir = process.env.NODE_ENV === "test" ? process.env.MESTRE_PONTOS_GATE_DIR : undefined;
  if (gateDir && existsSync(join(gateDir, "armar"))) {
    try {
      writeFileSync(join(gateDir, "chegou"), String(Date.now()));
      const limite = Date.now() + 10_000;
      while (!existsSync(join(gateDir, "liberar")) && Date.now() < limite) {
        await new Promise((r) => setTimeout(r, 5));
      }
    } catch { /* gate é best-effort; nunca bloqueia a requisição por erro de FS */ }
  }

  // Transação: relê vínculo, ficha, calcula, grava atomicamente
  const agora = new Date();
  let resposta: { ok: true; pontos: { bonus: number; selado: boolean; historico: unknown[] } } | null = null;
  let sumiu = false;
  let revogado = false;
  await db.transaction((tx) => {
    // Revalidação transacional: o vínculo pode ter sido revogado/rebaixado
    // entre a checagem inicial e esta mutação — não confiar no ehMestre.
    const [vinculo] = tx.select().from(memberships)
      .where(and(
        eq(memberships.campaignId, p.campaignId),
        eq(memberships.userId, req.usuario!.id),
        eq(memberships.status, "ativo"),
      ))
      .limit(1).all();
    if (!vinculo || vinculo.role !== "mestre") { revogado = true; return; }
    const [atual] = tx.select().from(characters).where(eq(characters.id, p.id)).limit(1).all();
    if (!atual || atual.campaignId !== p.campaignId) { sumiu = true; return; }
    const dados = (atual.data ?? {}) as Record<string, unknown>;
    const { dados: novosDados, estado } = aplicarBonusPontos(dados, delta, {
      motivo: body.data.motivo,
      autorId: req.usuario!.id,
      autorNome,
    });
    tx.update(characters).set({ data: novosDados, updatedAt: agora }).where(eq(characters.id, p.id)).run();
    resposta = { ok: true, pontos: { bonus: estado.bonus, selado: estado.selo !== null, historico: estado.historico } };
  });
  if (sumiu) {
    res.status(404).json({ erro: "Personagem não encontrado" });
    return;
  }
  if (revogado) {
    res.status(403).json({ erro: "Apenas o mestre pode conceder ou remover pontos" });
    return;
  }

  await audit(req, "personagem.pontos", { characterId: p.id, acao: body.data.acao, quantidade: body.data.quantidade, motivo: body.data.motivo });
  emitirCampanha(p.campaignId, "personagens:atualizados", { characterId: p.id });
  res.json(resposta);
});

// ---------- Exclusão física e arquivamento ----------

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Revalida o vínculo do REQUISITANTE dentro da transação: entre a
 *  checagem HTTP (carregarPersonagemComAcesso) e a escrita o vínculo pode
 *  ter sido removido, bloqueado ou o papel rebaixado — o papel capturado
 *  antes da transação nunca é autoridade definitiva. */
function membroAutorizadoTx(tx: Tx, membershipId: string, usuarioId: string, campaignId: string) {
  const [m] = tx.select().from(memberships)
    .where(and(
      eq(memberships.id, membershipId),
      eq(memberships.campaignId, campaignId),
      eq(memberships.userId, usuarioId),
      eq(memberships.status, "ativo"),
    ))
    .limit(1).all();
  return m ?? null;
}

/**
 * DELETE /api/characters/:characterId — exclusão física definitiva.
 * Mestre: qualquer status. Jogador: somente o próprio personagem em
 * rascunho/devolvida/reaberta.
 *
 * Preservação histórica (política fixa):
 * - character_fields, inventory_entries, equipment_entries,
 *   financial_accounts, vehicles → cascata (dados exclusivos do personagem);
 * - rolls.characterId, notes.characterId → SET NULL automático (histórico);
 * - tests do personagem ou money_transactions PRÓPRIAS → 409 (arquivar);
 * - money_transactions.counterpartyCharacterId de terceiros → anulado na
 *   mesma transação (a movimentação do outro personagem é preservada);
 * - contas financeiras referenciadas por transações de terceiros → 409.
 */
personagensRouter.delete("/:characterId", requireLeasePersonagem(), async (req, res) => {
  const acesso = await carregarPersonagemComAcesso(req);
  if ("erro" in acesso) {
    res.status(acesso.erro ?? 500).json({ erro: acesso.erro === 404 ? "Personagem não encontrado" : "Sem permissão" });
    return;
  }
  const { personagem: p } = acesso;

  type Resultado = "ok" | "ausente" | "sem_permissao" | "historico_testes" | "historico_financeiro" | "conta_referenciada" | "linhagem_vampirica";
  const resultado = db.transaction((tx): Resultado => {
    // Revalida TUDO com dados frescos dentro da transação — personagem,
    // vínculo do requisitante (papel atual) e propriedade (status e dono
    // podem ter mudado desde a checagem inicial — TOCTOU).
    const [atual] = tx.select().from(characters).where(eq(characters.id, p.id)).limit(1).all();
    if (!atual || atual.campaignId !== p.campaignId) return "ausente";
    const memb = membroAutorizadoTx(tx, acesso.membership.id, req.usuario!.id, p.campaignId);
    if (!memb) return "sem_permissao";
    const papelAtual = memb.role === "mestre";
    if (!papelAtual) {
      const [dono] = tx.select({ userId: memberships.userId, status: memberships.status, campaignId: memberships.campaignId })
        .from(memberships).where(eq(memberships.id, atual.membershipId)).limit(1).all();
      if (dono?.userId !== req.usuario!.id || dono.status !== "ativo" || dono.campaignId !== p.campaignId
        || !STATUS_EXCLUIVEIS_JOGADOR.has(atual.status)) {
        return "sem_permissao";
      }
    }
    const temTeste = tx.select({ id: tests.id }).from(tests).where(eq(tests.characterId, p.id)).limit(1).all().length > 0;
    if (temTeste) return "historico_testes";
    const temTxPropria = tx.select({ id: moneyTransactions.id }).from(moneyTransactions).where(eq(moneyTransactions.characterId, p.id)).limit(1).all().length > 0;
    if (temTxPropria) return "historico_financeiro";
    // Contas do personagem referenciadas por transações de terceiros:
    // apagá-las violaria a FK de money_transactions.account_id — bloqueia.
    const contaIds = tx.select({ id: financialAccounts.id }).from(financialAccounts).where(eq(financialAccounts.characterId, p.id)).all().map((r) => r.id);
    if (contaIds.length) {
      const refExterna = tx.select({ id: moneyTransactions.id }).from(moneyTransactions)
        .where(and(eq(moneyTransactions.campaignId, p.campaignId), inArray(moneyTransactions.accountId, contaIds)))
        .limit(1).all().length > 0;
      if (refExterna) return "conta_referenciada";
    }
    // A exclusão física apagaria inventory_entries por FK CASCADE e
    // quebraria os vínculos progenitor/descendente sem destruir o caixão
    // pelo fluxo canônico. Arquivamento é reversível e preserva a linhagem.
    const dadosAtuais = (atual.data ?? {}) as Record<string, unknown>;
    if (Object.prototype.hasOwnProperty.call(dadosAtuais, CHAVE_VAMPIRO)) {
      return "linhagem_vampirica";
    }

    // Um NPC elegível deixa de existir após esta exclusão. Materialize
    // seu decaimento até o relógio atual na MESMA tx antes de apagar a ficha:
    // o evento civil de colapso não pode depender de uma fatia futura.
    const dadosNpc = (atual.data ?? {}) as Record<string, unknown>;
    if (atual.isNpc === true
      && (atual.status === "aprovada" || atual.status === "reaberta")
      && !morteVigente(dadosNpc)) {
      materializarNecessidadesPersonagemNaTx(
        tx,
        atual.campaignId,
        {
          id: atual.id,
          templateVersionId: atual.templateVersionId,
          data: dadosNpc,
          currentPlaceId: atual.currentPlaceId,
        },
        mundoAgoraNaTx(tx, atual.campaignId),
      );
    }
    // Contraparte em movimentações de terceiros: preserva a transação,
    // apenas desfaz o vínculo com o personagem excluído.
    tx.update(moneyTransactions).set({ counterpartyCharacterId: null })
      .where(eq(moneyTransactions.counterpartyCharacterId, p.id)).run();
    // Cascatas do schema removem os dados exclusivos do personagem.
    tx.delete(characters).where(eq(characters.id, p.id)).run();
    return "ok";
  });

  if (resultado === "ausente") { res.status(404).json({ erro: "Personagem não encontrado" }); return; }
  if (resultado === "sem_permissao") {
    res.status(403).json({ erro: "Sem permissão para excluir este personagem" });
    return;
  }
  if (resultado === "historico_testes") {
    res.status(409).json({ erro: "Personagem possui histórico de testes em sessões — exclusão bloqueada para preservar o histórico. Arquive o personagem.", codigo: "historico_testes" });
    return;
  }
  if (resultado === "historico_financeiro") {
    res.status(409).json({ erro: "Personagem possui histórico financeiro — exclusão bloqueada para preservar o histórico. Arquive o personagem.", codigo: "historico_financeiro" });
    return;
  }
  if (resultado === "conta_referenciada") {
    res.status(409).json({ erro: "As contas do personagem são referenciadas por movimentações de terceiros — exclusão bloqueada. Arquive o personagem.", codigo: "conta_referenciada" });
    return;
  }
  if (resultado === "linhagem_vampirica") {
    res.status(409).json({
      erro: "A exclusão física de uma ficha vinculada à linhagem vampírica é bloqueada para preservar o caixão e a genealogia. Use arquivamento reversível.",
      codigo: "linhagem_vampirica",
    });
    return;
  }

  await audit(req, "personagem.excluido", { characterId: p.id, name: p.name, statusAnterior: p.status });
  emitirCampanha(p.campaignId, "personagens:atualizados", { characterId: p.id });
  res.json({ ok: true });
});

/**
 * POST /api/characters/:characterId/arquivar — somente mestre.
 * Reversível: guarda o status anterior em data.__arquivamento (metadado
 * interno — o cliente nunca escreve essa chave; validarFicha a descarta).
 */
personagensRouter.post("/:characterId/arquivar", requireLeasePersonagem(), async (req, res) => {
  const acesso = await carregarPersonagemComAcesso(req);
  if ("erro" in acesso) {
    res.status(acesso.erro ?? 500).json({ erro: acesso.erro === 404 ? "Personagem não encontrado" : "Sem permissão" });
    return;
  }
  const { personagem: p } = acesso;
  if (!acesso.ehMestre) {
    res.status(403).json({ erro: "Apenas o mestre pode arquivar personagens" });
    return;
  }
  const agora = new Date();
  let statusAnterior: string | null = null;
  const resultado = db.transaction((tx): "ok" | "ja_arquivado" | "ausente" | "sem_permissao" => {
    const [atual] = tx.select().from(characters).where(eq(characters.id, p.id)).limit(1).all();
    if (!atual || atual.campaignId !== p.campaignId) return "ausente";
    // O papel é revalidado com o vínculo atual dentro da transação —
    // um mestre rebaixado/removido entre a checagem e a escrita é recusado.
    const memb = membroAutorizadoTx(tx, acesso.membership.id, req.usuario!.id, p.campaignId);
    if (!memb || memb.role !== "mestre") return "sem_permissao";
    if (atual.status === "arquivado") return "ja_arquivado";
    let dados = { ...((atual.data ?? {}) as Record<string, unknown>) };
    // Um NPC sai da fila de simulação ao ser arquivado. Antes de excluí-lo
    // da fila, materialize o decaimento pendente na mesma transação; assim,
    // uma entrada em colapso ocorrida no intervalo sem fatia não se perde
    // definitivamente da trilha civil.
    if (atual.isNpc === true
      && (atual.status === "aprovada" || atual.status === "reaberta")
      && !morteVigente(dados)) {
      const necessidades = materializarNecessidadesPersonagemNaTx(
        tx,
        atual.campaignId,
        {
          id: atual.id,
          templateVersionId: atual.templateVersionId,
          data: dados,
          currentPlaceId: atual.currentPlaceId,
        },
        mundoAgoraNaTx(tx, atual.campaignId),
      );
      if (necessidades) dados = necessidades.dados;
    }
    dados[CHAVE_ARQUIVAMENTO] = {
      statusAnterior: atual.status,
      arquivadoEm: agora.toISOString(),
      arquivadoPor: req.usuario!.id,
    };
    statusAnterior = atual.status;
    tx.update(characters).set({ data: dados, status: "arquivado", updatedAt: agora }).where(eq(characters.id, p.id)).run();
    return "ok";
  });
  if (resultado === "ausente") { res.status(404).json({ erro: "Personagem não encontrado" }); return; }
  if (resultado === "sem_permissao") { res.status(403).json({ erro: "Sem permissão para arquivar este personagem" }); return; }
  if (resultado === "ja_arquivado") { res.json({ ok: true, jaArquivado: true }); return; }
  await audit(req, "personagem.arquivado", { characterId: p.id, statusAnterior });
  emitirCampanha(p.campaignId, "personagens:atualizados", { characterId: p.id });
  res.json({ ok: true, statusAnterior });
});

/**
 * POST /api/characters/:characterId/desarquivar — somente mestre.
 * Restaura exatamente o status anterior gravado no arquivamento e remove
 * o metadado. Personagem não arquivado → 409 (sem restauração duplicada).
 */
personagensRouter.post("/:characterId/desarquivar", requireLeasePersonagem(), async (req, res) => {
  const acesso = await carregarPersonagemComAcesso(req);
  if ("erro" in acesso) {
    res.status(acesso.erro ?? 500).json({ erro: acesso.erro === 404 ? "Personagem não encontrado" : "Sem permissão" });
    return;
  }
  const { personagem: p } = acesso;
  if (!acesso.ehMestre) {
    res.status(403).json({ erro: "Apenas o mestre pode restaurar personagens" });
    return;
  }
  const agora = new Date();
  let restaurado: string | null = null;
  const resultado = db.transaction((tx): "ok" | "nao_arquivado" | "ausente" | "sem_permissao" => {
    const [atual] = tx.select().from(characters).where(eq(characters.id, p.id)).limit(1).all();
    if (!atual || atual.campaignId !== p.campaignId) return "ausente";
    const memb = membroAutorizadoTx(tx, acesso.membership.id, req.usuario!.id, p.campaignId);
    if (!memb || memb.role !== "mestre") return "sem_permissao";
    if (atual.status !== "arquivado") return "nao_arquivado";
    const dados = { ...((atual.data ?? {}) as Record<string, unknown>) };
    const meta = metaArquivamento(dados);
    const anterior = meta?.statusAnterior && STATUS_VALIDOS.has(meta.statusAnterior) ? meta.statusAnterior : "rascunho";
    delete dados[CHAVE_ARQUIVAMENTO];
    restaurado = anterior;
    tx.update(characters).set({ data: dados, status: anterior, updatedAt: agora }).where(eq(characters.id, p.id)).run();
    return "ok";
  });
  if (resultado === "ausente") { res.status(404).json({ erro: "Personagem não encontrado" }); return; }
  if (resultado === "sem_permissao") { res.status(403).json({ erro: "Sem permissão para restaurar este personagem" }); return; }
  if (resultado === "nao_arquivado") { res.status(409).json({ erro: "Personagem não está arquivado" }); return; }
  await audit(req, "personagem.desarquivado", { characterId: p.id, statusRestaurado: restaurado });
  emitirCampanha(p.campaignId, "personagens:atualizados", { characterId: p.id });
  res.json({ ok: true, status: restaurado });
});

// ---------- Retrato do personagem (Issue #129) ----------
// O retrato é metadado do personagem (characters.data.__retrato),
// independente da arte do token VTT. Referência estável: id da galeria
// padrão ou arquivoId da biblioteca da campanha — nunca base64.

const EXT_IMAGEM_RETRATO = new Set(["png", "jpg", "jpeg", "webp"]);
const RETRATO_MAX_BYTES = 5 * 1024 * 1024;
const RETRATO_MAX_DIM = 4096;

/** Dimensões reais do arquivo (PNG IHDR / JPEG SOF / WebP) — null se
 *  o conteúdo não puder ser reconhecido como a imagem declarada. */
function dimensoesImagem(ext: string, buf: Buffer): { w: number; h: number } | null {
  try {
    if (ext === "png" && buf.length > 24) {
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    }
    if (ext === "jpg" || ext === "jpeg") {
      let off = 2;
      while (off + 9 < buf.length) {
        if (buf[off] !== 0xff) { off++; continue; }
        const marker = buf[off + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { off += 2; continue; }
        const len = buf.readUInt16BE(off + 2);
        if (len < 2) return null;
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { h: buf.readUInt16BE(off + 5), w: buf.readUInt16BE(off + 7) };
        }
        off += 2 + len;
      }
      return null;
    }
    if (ext === "webp" && buf.length > 30) {
      const fourcc = buf.toString("ascii", 12, 16);
      if (fourcc === "VP8X") return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
      if (fourcc === "VP8L") {
        const b = buf.readUInt32LE(21);
        return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
      }
      if (fourcc === "VP8 ") {
        return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      }
    }
  } catch { /* conteúdo inesperado → null */ }
  return null;
}

const MIME_RETRATO_OK = new Set(["image/png", "image/jpeg", "image/webp"]);

/** Lê e valida um arquivo da biblioteca para uso como retrato: somente
 *  raster da allowlist (PNG/JPEG/WebP), MIME coerente, magic bytes reais
 *  e dimensões 16–4096px. SVG e qualquer conteúdo ativo retornam null —
 *  vale para o PUT (escolha) e para o GET (defesa contra referências
 *  gravadas antes da validação existir). */
async function imagemRetratoValida(f: typeof files.$inferSelect, cid: string): Promise<Buffer | null> {
  const ext = (f.storageName ?? "").split(".").pop()?.toLowerCase() ?? "";
  if (!EXT_IMAGEM_RETRATO.has(ext)) return null;
  if (!MIME_RETRATO_OK.has((f.mimeType ?? "").toLowerCase())) return null;
  if (!f.storageName || !f.sizeBytes || f.sizeBytes > RETRATO_MAX_BYTES) return null;
  let caminho = caminhoFisico(cid, f.storageName);
  if (!caminho || !existsSync(caminho)) {
    const lix = caminhoLixeira(cid, f.storageName);
    if (existsSync(lix)) {
      try { renameSync(lix, caminho!); } catch { return null; }
    } else { return null; }
  }
  if (!caminho) return null;
  let buf: Buffer;
  try { buf = readFileSync(caminho); } catch { return null; }
  if (buf.length === 0 || buf.length > RETRATO_MAX_BYTES) return null;
  if (!assinaturaImagemOk(ext, buf)) return null;
  const dim = dimensoesImagem(ext, buf);
  if (!dim || dim.w < 16 || dim.h < 16 || dim.w > RETRATO_MAX_DIM || dim.h > RETRATO_MAX_DIM) return null;
  return buf;
}

/** Acesso para LEITURA do retrato: mesma regra do GET da ficha —
 *  dono/mestre ou NPC com ficha revelada pelo mestre. */
async function acessoLeituraRetrato(req: Request) {
  const acesso = await carregarPersonagemComAcesso(req);
  if ("erro" in acesso) {
    if (acesso.erro === 403) {
      const [p] = await db.select().from(characters).where(eq(characters.id, req.params.characterId)).limit(1);
      const membership = p ? await getMembership(p.campaignId, req.usuario!.id) : null;
      if (p && membership?.status === "ativo") {
        if (p.isNpc && npcExpostoPublicamente(p)) {
          return { personagem: p, somenteLeitura: true };
        }
        const observadorId = typeof req.query.observador === "string" ? req.query.observador : "";
        if (!p.isNpc && membership.role === "jogador" && observadorId.length > 0 && observadorId.length <= 128) {
          const perceptivel = db.transaction((tx) => personagemPerceptivelNaTx(tx, {
            campaignId: p.campaignId,
            personagemId: p.id,
            observadorId,
            membershipId: membership.id,
            membershipIds: [req.usuario!.id, membership.id],
          }));
          if (perceptivel) return { personagem: p, somenteLeitura: true };
        }
      }
    }
    return acesso;
  }
  return { ...acesso, somenteLeitura: false };
}

/** Acesso para ESCRITA do retrato: mestre ou dono; NPC só mestre;
 *  arquivado é somente leitura. */
async function acessoEscritaRetrato(req: Request, res: express.Response) {
  const acesso = await carregarPersonagemComAcesso(req);
  if ("erro" in acesso) {
    res.status(acesso.erro ?? 500).json({ erro: acesso.erro === 404 ? "Personagem não encontrado" : "Sem permissão" });
    return null;
  }
  const { personagem: p, ehMestre } = acesso;
  if (p.status === "arquivado") {
    res.status(403).json({ erro: "Personagem arquivado — restaure-o antes de alterar" });
    return null;
  }
  if (p.isNpc && !ehMestre) {
    res.status(403).json({ erro: "Somente o mestre define o retrato de um NPC" });
    return null;
  }
  return acesso;
}

const retratoBodySchema = z.object({
  retrato: z.union([
    z.null(),
    z.object({ tipo: z.literal("galeria"), id: z.string().min(1).max(80) }),
    z.object({ tipo: z.literal("arquivo"), arquivoId: z.string().min(1).max(80) }),
  ]),
});

/** PUT /api/characters/:characterId/retrato — define/troca/remove o
 *  retrato: {retrato:null} remove; {tipo:"galeria",id} usa a galeria
 *  padrão; {tipo:"arquivo",arquivoId} usa imagem da biblioteca da
 *  mesma campanha (sem duplicar o arquivo). */
personagensRouter.put("/:characterId/retrato", requireLeasePersonagem(), async (req, res) => {
  const acesso = await acessoEscritaRetrato(req, res);
  if (!acesso) return;
  const body = retratoBodySchema.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues });
    return;
  }
  const p = acesso.personagem;
  const entrada = body.data.retrato;
  let ref: RetratoRef | null = null;
  if (entrada !== null) {
    if (entrada.tipo === "galeria") {
      if (!retratoGaleriaPorId(entrada.id)) {
        res.status(400).json({ erro: "Retrato da galeria não encontrado" });
        return;
      }
      ref = { tipo: "galeria", id: entrada.id };
    } else {
      const [f] = await db.select().from(files)
        .where(and(eq(files.id, entrada.arquivoId), eq(files.campaignId, p.campaignId))).limit(1);
      if (!f) {
        res.status(400).json({ erro: "Imagem da biblioteca não encontrada nesta campanha" });
        return;
      }
      // Mesma autorização do download da biblioteca: visibilidade,
      // destinatários e estado de moderação — não basta ser da campanha.
      const memReq = acesso.membership;
      if (memReq?.role === "espectador") {
        const regras = await carregarRegras(p.campaignId);
        if (!regras.config.arquivos?.espectadorVe || permissoesDe(memReq).verBiblioteca === false) {
          res.status(403).json({ erro: "Sem acesso à biblioteca" });
          return;
        }
      }
      const membershipIds = new Set([req.usuario!.id, memReq?.id].filter((x): x is string => !!x));
      if (!arquivoVisivel(f, req.usuario!.id, acesso.ehMestre, membershipIds)) {
        res.status(403).json({ erro: "Sem permissão para usar este arquivo" });
        return;
      }
      if (f.status !== "aprovado") {
        res.status(403).json({ erro: "Arquivo ainda não foi aprovado na biblioteca" });
        return;
      }
      if (!(await imagemRetratoValida(f, p.campaignId))) {
        res.status(415).json({ erro: "Arquivo não é uma imagem raster válida (PNG, JPG ou WebP)" });
        return;
      }
      ref = { tipo: "arquivo", arquivoId: f.id };
    }
  }
  const dados = { ...((p.data ?? {}) as Record<string, unknown>) };
  if (ref) dados[CHAVE_RETRATO] = ref; else delete dados[CHAVE_RETRATO];
  const [atualizado] = await db.update(characters).set({ data: dados, updatedAt: new Date() })
    .where(eq(characters.id, p.id)).returning();
  await audit(req, "personagem.retrato", { characterId: p.id, retrato: ref ?? "removido" });
  emitirCampanha(p.campaignId, "personagens:atualizados", { characterId: p.id });
  res.json({ ok: true, retrato: retratoPublico(atualizado) });
});

/** POST /api/characters/:characterId/retrato/upload — envia imagem
 *  própria (PNG/JPEG/WebP, máx. 5 MB, máx. 4096px). Valida magic bytes
 *  E dimensões reais; SVG e qualquer conteúdo ativo são rejeitados.
 *  O arquivo entra na biblioteca da campanha com visibilidade "mestre"
 *  (não aparece na listagem do jogador) e o retrato aponta para ele —
 *  a imagem só é servida pelo endpoint com checagem de acesso ao
 *  personagem. */
personagensRouter.post("/:characterId/retrato/upload", requireLeasePersonagem(), limiteUsuario({ nome: "retrato-upload", janelaMs: 5 * 60_000, max: 20 }), express.raw({ type: () => true, limit: "6mb" }), async (req, res) => {
  const acesso = await acessoEscritaRetrato(req, res);
  if (!acesso) return;
  const p = acesso.personagem;
  const cid = p.campaignId;
  const nomeHeader = String(req.headers["x-file-name"] ?? "");
  let fileName: string;
  try {
    fileName = decodeURIComponent(nomeHeader).slice(0, 255) || "retrato";
  } catch {
    res.status(400).json({ erro: "Nome de arquivo inválido" });
    return;
  }
  const ext = fileName.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") ?? "";
  if (!EXT_IMAGEM_RETRATO.has(ext)) {
    res.status(415).json({ erro: "Formato não suportado — use PNG, JPG ou WebP" });
    return;
  }
  const buffer = req.body as Buffer;
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    res.status(400).json({ erro: "Arquivo vazio" });
    return;
  }
  if (buffer.length > RETRATO_MAX_BYTES) {
    res.status(413).json({ erro: "Imagem excede o limite de 5 MB" });
    return;
  }
  if (!assinaturaImagemOk(ext, buffer)) {
    res.status(415).json({ erro: "Conteúdo do arquivo não corresponde a uma imagem válida" });
    return;
  }
  const dim = dimensoesImagem(ext, buffer);
  if (!dim || dim.w < 16 || dim.h < 16 || dim.w > RETRATO_MAX_DIM || dim.h > RETRATO_MAX_DIM) {
    res.status(415).json({ erro: "Dimensões da imagem inválidas ou acima de 4096px" });
    return;
  }

  const id = crypto.randomUUID();
  const storageName = `${id}.${ext}`;
  const mimeType = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  garantirDir(cid);
  try {
    writeFileSync(caminhoFisico(cid, storageName)!, buffer);
  } catch {
    res.status(500).json({ erro: "Falha ao gravar imagem" });
    return;
  }
  await db.insert(files).values({
    id, campaignId: cid, folderId: null, folderPath: "/",
    fileName, displayName: fileName, description: "Retrato de personagem",
    category: "retrato", storageName, mimeType, sizeBytes: buffer.length,
    status: "aprovado", visibility: "mestre", recipients: null,
    uploadedBy: req.usuario!.id, createdAt: new Date(), updatedAt: new Date(),
  });
  const dados = { ...((p.data ?? {}) as Record<string, unknown>), [CHAVE_RETRATO]: { tipo: "arquivo", arquivoId: id } satisfies RetratoRef };
  const [atualizado] = await db.update(characters).set({ data: dados, updatedAt: new Date() })
    .where(eq(characters.id, p.id)).returning();
  await audit(req, "personagem.retrato_upload", { characterId: p.id, fileId: id, bytes: buffer.length });
  emitirCampanha(cid, "personagens:atualizados", { characterId: p.id });
  res.status(201).json({ ok: true, retrato: retratoPublico(atualizado) });
});

/** GET /api/characters/:characterId/retrato/imagem — serve o retrato
 *  após revalidar o acesso ao personagem (mesma regra do GET da
 *  ficha, incluindo NPC revelado). Galeria → redirect para o estático;
 *  arquivo → stream do storage da campanha, com recuperação da lixeira.
 *  Personagem sem retrato ou arquivo ausente → 404 (o cliente exibe o
 *  fallback visual; não há loop de requisições). */
personagensRouter.get("/:characterId/retrato/imagem", async (req, res) => {
  const acesso = await acessoLeituraRetrato(req);
  if ("erro" in acesso) {
    res.status(acesso.erro ?? 500).json({ erro: acesso.erro === 404 ? "Personagem não encontrado" : "Sem permissão" });
    return;
  }
  const p = acesso.personagem;
  const r = retratoDe(p.data);
  if (!r) { res.status(404).json({ erro: "Personagem sem retrato" }); return; }
  if (r.tipo === "galeria") {
    const g = retratoGaleriaPorId(r.id);
    if (!g) { res.status(404).json({ erro: "Retrato indisponível" }); return; }
    res.redirect(302, urlRetratoGaleria(g));
    return;
  }
  const [f] = await db.select().from(files)
    .where(and(eq(files.id, r.arquivoId), eq(files.campaignId, p.campaignId))).limit(1);
  if (!f) { res.status(404).json({ erro: "Imagem indisponível" }); return; }
  // Revalida raster real no GET: referências gravadas antes da
  // validação (ou arquivos alterados depois) não servem SVG/ativo.
  const buf = await imagemRetratoValida(f, p.campaignId);
  if (!buf) { res.status(404).json({ erro: "Imagem indisponível" }); return; }
  res.setHeader("Content-Type", f.mimeType ?? "application/octet-stream");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "private, max-age=300");
  res.send(buf);
});


// ---------- P7: transferência de personagem (contrato #349) ----------
// Convite do titular atual + aceite explícito do novo titular. A conta
// diegética e o histórico acompanham por characterId sem mudança; o
// aceite é atômico (CAS do titular + revalidações TOCTOU na mesma
// escrita + status do pedido), com auditoria só de ids.

const transferenciaCriarSchema = z.object({ membershipId: z.string().min(1) }).strict();
const transferenciaResponderSchema = z.object({ aceitar: z.boolean() }).strict();

function transferenciaPublica(
  t: typeof characterTransfers.$inferSelect,
  nomes: Map<string, string>,
) {
  return {
    id: t.id, status: t.status,
    fromMembershipId: t.fromMembershipId, toMembershipId: t.toMembershipId,
    fromNome: nomes.get(t.fromMembershipId) ?? null,
    toNome: nomes.get(t.toMembershipId) ?? null,
    createdAt: t.createdAt, decidedAt: t.decidedAt,
  };
}

async function nomesDasMemberships(ids: string[]): Promise<Map<string, string>> {
  const unicos = [...new Set(ids)];
  const mapa = new Map<string, string>();
  if (!unicos.length) return mapa;
  const rows = await db.select({
    membershipId: memberships.id,
    displayName: users.displayName, username: users.username,
  }).from(memberships).innerJoin(users, eq(memberships.userId, users.id))
    .where(inArray(memberships.id, unicos));
  for (const r of rows) mapa.set(r.membershipId, r.displayName || r.username || "?");
  return mapa;
}

/** POST /:characterId/transferencias — titular atual oferece a
 *  transferência para outra membership ATIVA da mesma campanha
 *  (jogador|mestre). No máximo 1 pendente por personagem. */
personagensRouter.post("/:characterId/transferencias", requireLeasePersonagem(), async (req, res) => {
  const [p] = await db.select().from(characters).where(eq(characters.id, req.params.characterId)).limit(1);
  if (!p || (req.params.campaignId && p.campaignId !== req.params.campaignId)) {
    res.status(404).json({ erro: "Personagem não encontrado" }); return;
  }
  const membership = await getMembership(p.campaignId, req.usuario!.id);
  if (!membership || membership.status !== "ativo") {
    res.status(403).json({ erro: "Sem participação ativa na campanha" }); return;
  }
  if (p.membershipId !== membership.id) {
    res.status(403).json({ erro: "Somente o titular atual pode oferecer transferência" }); return;
  }
  if (p.isNpc) { res.status(403).json({ erro: "NPC não pode ser transferido" }); return; }
  if (p.status === "arquivado") {
    res.status(409).json({ erro: "Personagem arquivado não pode ser transferido" }); return;
  }
  const body = transferenciaCriarSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues }); return; }
  if (body.data.membershipId === p.membershipId) {
    res.status(400).json({ erro: "O personagem já pertence a essa membership" }); return;
  }
  const [destino] = await db.select().from(memberships)
    .where(and(eq(memberships.id, body.data.membershipId), eq(memberships.campaignId, p.campaignId))).limit(1);
  if (!destino || destino.status !== "ativo" || (destino.role !== "jogador" && destino.role !== "mestre")) {
    res.status(400).json({ erro: "O novo titular precisa ser jogador ou mestre ativo desta campanha" }); return;
  }
  const id = crypto.randomUUID();
  const agora = new Date();
  // Escrita atômica: a tx revalida TUDO o que foi checado na leitura —
  // uma transferência aceita entre a leitura e este ponto não pode
  // gerar convite obsoleto com from_membership_id velho (o CAS do
  // aceite falharia e o pedido bloquearia novas transferências).
  let resultado: { ok: true } | { erro: "estado" | "pendente" | "conflito" };
  try {
    resultado = db.transaction((tx) => {
      const [p2] = tx.select().from(characters)
        .where(eq(characters.id, p.id)).limit(1).all();
      if (!p2 || p2.membershipId !== membership.id
          || p2.isNpc || p2.status === "arquivado"
          || (req.params.campaignId && p2.campaignId !== req.params.campaignId)) {
        return { erro: "estado" as const };
      }
      const origemOk = tx.select({ id: memberships.id }).from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(
          eq(memberships.id, membership.id),
          eq(memberships.campaignId, p.campaignId),
          eq(memberships.status, "ativo"),
          inArray(memberships.role, ["jogador", "mestre"]),
          eq(users.status, "ativo"),
        )).limit(1).all();
      if (!origemOk.length) return { erro: "estado" as const };
      const destinoOk = tx.select({ id: memberships.id }).from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(
          eq(memberships.id, destino.id),
          eq(memberships.campaignId, p.campaignId),
          eq(memberships.status, "ativo"),
          inArray(memberships.role, ["jogador", "mestre"]),
          eq(users.status, "ativo"),
        )).limit(1).all();
      if (!destinoOk.length) return { erro: "conflito" as const };
      const pendente = tx.select({ id: characterTransfers.id }).from(characterTransfers)
        .where(and(eq(characterTransfers.characterId, p.id), eq(characterTransfers.status, "pendente")))
        .limit(1).all();
      if (pendente.length) return { erro: "pendente" as const };
      tx.insert(characterTransfers).values({
        id, campaignId: p.campaignId, characterId: p.id,
        fromMembershipId: p2.membershipId, toMembershipId: destino.id,
        status: "pendente", createdAt: agora,
      }).run();
      return { ok: true as const };
    });
  } catch (e) {
    // índice parcial UNIQUE(character_id) WHERE pendente — corrida de
    // dois convites simultâneos resolve aqui em vez de duplicar
    if (String(e).includes("UNIQUE")) { resultado = { erro: "pendente" }; }
    else { throw e; }
  }
  if ("erro" in resultado) {
    res.status(409).json({ erro: resultado.erro === "pendente"
      ? "Já existe transferência pendente para este personagem"
      : "Personagem ou participante mudou de estado — tente novamente" });
    return;
  }
  await audit(req, "personagem.transferencia_iniciada",
    { characterId: p.id, de: membership.id, para: destino.id });
  res.status(201).json({ ok: true, transferencia: { id, status: "pendente" } });
});

/** GET /:characterId/transferencias — titular atual, candidato ou
 *  mestre leem a trilha do personagem. */
personagensRouter.get("/:characterId/transferencias", async (req, res) => {
  const [p] = await db.select().from(characters).where(eq(characters.id, req.params.characterId)).limit(1);
  const campaignParam = (req.params as Record<string, string | undefined>).campaignId;
  if (!p || (campaignParam && p.campaignId !== campaignParam)) {
    res.status(404).json({ erro: "Personagem não encontrado" }); return;
  }
  const membership = await getMembership(p.campaignId, req.usuario!.id);
  const rows = await db.select().from(characterTransfers)
    .where(eq(characterTransfers.characterId, p.id))
    .orderBy(desc(characterTransfers.createdAt));
  const nomes = await nomesDasMemberships(rows.flatMap((r) => [r.fromMembershipId, r.toMembershipId]));
  const ehMestre = membership?.role === "mestre";
  const visiveis = rows.filter((r) =>
    ehMestre || membership?.id === r.fromMembershipId || membership?.id === r.toMembershipId);
  res.json({ transferencias: visiveis.map((r) => transferenciaPublica(r, nomes)) });
});

/** POST /transferencias/:tid/responder — SOMENTE o usuário dono da
 *  membership destino decide. Aceite = tx atômica: UPDATE condicional
 *  do titular (CAS) + revalidações TOCTOU do destino na mesma escrita
 *  + status do pedido — changes=0 → 409 sem efeito colateral. */
personagensRouter.post("/transferencias/:tid/responder", requireLeasePersonagem(), async (req, res) => {
  const [t] = await db.select().from(characterTransfers)
    .where(eq(characterTransfers.id, req.params.tid)).limit(1);
  if (!t || (req.params.campaignId && t.campaignId !== req.params.campaignId)) {
    res.status(404).json({ erro: "Transferência não encontrada" }); return;
  }
  const [destino] = await db.select().from(memberships)
    .where(eq(memberships.id, t.toMembershipId)).limit(1);
  if (!destino || destino.userId !== req.usuario!.id) {
    res.status(403).json({ erro: "Somente o novo titular pode responder" }); return;
  }
  const body = transferenciaResponderSchema.safeParse(req.body);
  if (!body.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: body.error.issues }); return; }
  if (t.status !== "pendente") { res.status(409).json({ erro: "Transferência já respondida" }); return; }
  const agora = new Date();

  if (!body.data.aceitar) {
    const r = await db.update(characterTransfers)
      .set({ status: "recusada", decidedAt: agora })
      .where(and(eq(characterTransfers.id, t.id), eq(characterTransfers.status, "pendente")))
      .run();
    // aceite/cancelamento concorrente venceu — a resposta e a
    // auditoria precisam refletir o estado vencedor, não mentir
    if (r.changes === 0) {
      res.status(409).json({ erro: "Transferência já respondida" }); return;
    }
    await audit(req, "personagem.transferencia_recusada",
      { characterId: t.characterId, transferId: t.id });
    res.json({ ok: true, status: "recusada" });
    return;
  }

  // Aceite atômico — tudo ou nada. O UPDATE do personagem carrega o
  // CAS (membership_id ainda = from) E as revalidações TOCTOU do
  // destino DENTRO da escrita: membership ativa jogador|mestre, user
  // ativo, personagem não-arquivado/não-NPC — nada do que foi checado
  // na criação pode ter mudado entre convite e aceite sem reprovar.
  let resultado: { ok: true } | { erro: "indisponivel" };
  try {
    resultado = db.transaction((tx) => {
    const r = tx.update(characters)
      .set({ membershipId: t.toMembershipId, updatedAt: agora })
      .where(and(
        eq(characters.id, t.characterId),
        eq(characters.membershipId, t.fromMembershipId),
        ne(characters.status, "arquivado"),
        eq(characters.isNpc, false),
        sql`EXISTS (
          SELECT 1 FROM memberships m
          WHERE m.id = ${t.toMembershipId}
            AND m.campaign_id = ${t.campaignId}
            AND m.status = 'ativo'
            AND m.role IN ('jogador', 'mestre')
        )`,
        sql`EXISTS (
          SELECT 1 FROM memberships mt JOIN users ut ON ut.id = mt.user_id
          WHERE mt.id = ${t.toMembershipId} AND ut.status = 'ativo'
        )`,
        sql`EXISTS (
          SELECT 1 FROM memberships mf JOIN users uf ON uf.id = mf.user_id
          WHERE mf.id = ${t.fromMembershipId} AND uf.status = 'ativo'
        )`,
      ))
      .run();
    if (r.changes === 0) return { erro: "indisponivel" as const };
    const r2 = tx.update(characterTransfers)
      .set({ status: "aceita", decidedAt: agora })
      .where(and(eq(characterTransfers.id, t.id), eq(characterTransfers.status, "pendente")))
      .run();
    // recusa/cancelamento concorrente marcou o pedido entre a leitura
    // e esta tx — desfaz a movimentação do personagem para não ficar
    // "aceita de fato, recusada no papel"
    if (r2.changes === 0) throw new Error("transferencia_ja_respondida");
    return { ok: true as const };
    });
  } catch (e) {
    if (e instanceof Error && e.message === "transferencia_ja_respondida") {
      resultado = { erro: "indisponivel" };
    } else { throw e; }
  }
  if ("erro" in resultado) {
    // pedido permanece pendente — o titular atual pode cancelar;
    // novo titular pode tentar de novo se a inelegibilidade for
    // transitória (ex.: conta reativada)
    res.status(409).json({ erro: "Transferência não pode ser concluída — titular mudou ou destino não está mais elegível" });
    return;
  }
  await audit(req, "personagem.transferencia_aceita",
    { characterId: t.characterId, transferId: t.id, de: t.fromMembershipId, para: t.toMembershipId });
  res.json({ ok: true, status: "aceita" });
});

/** POST /transferencias/:tid/cancelar — somente o titular atual
 *  (dono da from_membership), enquanto o pedido estiver pendente. */
personagensRouter.post("/transferencias/:tid/cancelar", requireLeasePersonagem(), async (req, res) => {
  const [t] = await db.select().from(characterTransfers)
    .where(eq(characterTransfers.id, req.params.tid)).limit(1);
  if (!t || (req.params.campaignId && t.campaignId !== req.params.campaignId)) {
    res.status(404).json({ erro: "Transferência não encontrada" }); return;
  }
  const [de] = await db.select().from(memberships)
    .where(eq(memberships.id, t.fromMembershipId)).limit(1);
  if (!de || de.userId !== req.usuario!.id) {
    res.status(403).json({ erro: "Somente o titular atual pode cancelar" }); return;
  }
  const r = await db.update(characterTransfers)
    .set({ status: "cancelada", decidedAt: new Date() })
    .where(and(eq(characterTransfers.id, t.id), eq(characterTransfers.status, "pendente")))
    .run();
  if (r.changes === 0) { res.status(409).json({ erro: "Transferência já respondida" }); return; }
  await audit(req, "personagem.transferencia_cancelada",
    { characterId: t.characterId, transferId: t.id });
  res.json({ ok: true, status: "cancelada" });
});

// F9g-1/F9g-2 (#411, pin TG 7357831709): habilitação de condução vive em
// characters.data.habilitacao_conducao — escrita EXCLUSIVA do mestre
// (jogador nunca se autoconcede). Só tem efeito quando a campanha liga
// settings.regras.conducao_exigida; a flag é lida NaTx pelo consumidor
// (F9g-2). Personagem arquivado/bloqueado também recebe a marca — a
// elegibilidade é avaliada no uso, não no cadastro.
const habilitacaoConducaoSchema = z.object({
  habilitado: z.boolean(),
  motivo: z.string().max(300).optional(),
}).strict();

personagensRouter.patch("/:characterId/habilitacao-conducao", requirePapel("mestre"), async (req, res) => {
  const campaignId = req.params.campaignId;
  if (!campaignId) { res.status(400).json({ erro: "campaign_obrigatoria" }); return; }
  const b = habilitacaoConducaoSchema.safeParse(req.body ?? {});
  if (!b.success) { res.status(400).json({ erro: "Dados inválidos", detalhes: b.error.issues }); return; }
  const [p] = await db.select().from(characters)
    .where(and(eq(characters.id, req.params.characterId), eq(characters.campaignId, campaignId))).limit(1);
  if (!p) { res.status(404).json({ erro: "Personagem não encontrado" }); return; }
  const dataAtual = (p.data ?? {}) as Record<string, unknown>;
  const anterior = dataAtual.habilitacao_conducao ?? null;
  const dataNova = {
    ...dataAtual,
    habilitacao_conducao: {
      habilitado: b.data.habilitado,
      motivo: b.data.motivo ?? null,
      atualizado_em: new Date().toISOString(),
      atualizado_por: req.usuario!.id,
    },
  };
  await db.update(characters)
    .set({ data: dataNova, updatedAt: new Date() })
    .where(eq(characters.id, p.id)).run();
  await audit(req, "personagem.habilitacao_conducao",
    { characterId: p.id, habilitado: b.data.habilitado, anterior });
  res.json({ personagem: { id: p.id, habilitacao_conducao: dataNova.habilitacao_conducao } });
});
