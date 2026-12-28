import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/index.js";
import { ruleSets, ruleDefinitions, campaigns } from "../db/schema.js";
import {
  avaliarFormula,
  calcularPontos,
  mapaCampos,
  referenciasFormula,
  todosCampos,
  type EstruturaFicha,
  type CampoDef,
  type TipoCampo,
  type PontosConfig,
  pontosConfigSchema,
} from "./ficha.js";


// ---------- Tipos ----------

export const TIPOS_REGRA = [
  "atributo",
  "talento",
  "habilidade",
  "conhecimento",
  "profissao",
  "especializacao",
  "vantagem",
  "defeito",
  "poder",
  "disciplina",
  "pericia",
  "caracteristica",
  "item",
  "veiculo",
  "dinheiro",
] as const;
export type TipoRegra = (typeof TIPOS_REGRA)[number];

export const configRegrasSchema = z.object({
  aprovacaoAutomatica: z.boolean().default(false), // spec §9: padrão = aprovação manual
  pontos: pontosConfigSchema.default({ habilitado: false, pontosIniciais: 0, pools: [], custos: {} }),
  pontosExtras: z.number().default(0), // pontos adicionais por personagem (spec §5)
  transferivelEntreReservas: z.boolean().default(false), // spec §5.3
  // Arestas autorizadas de transferência: origem pode ceder pontos ao destino.
  // `limite` = máximo transferível por personagem (opcional).
  transferencias: z
    .array(
      z.object({
        origem: z.string().min(1).max(80),
        destino: z.string().min(1).max(80),
        limite: z.number().nonnegative().optional(),
      })
    )
    .max(100)
    .default([]),
  // Sistema financeiro fictício da campanha (Etapa 6, spec §7/§8)
  financeiro: z
    .object({
      moedaPrincipal: z.string().max(10).default("BRL"),
      simbolo: z.string().max(10).default("R$"),
      casasDecimais: z.number().int().min(0).max(4).default(2),
      permitirSaldoNegativo: z.boolean().default(false),
      jogadorPix: z.boolean().default(true),       // jogador pode fazer PIX fictício
      jogadorCompraVenda: z.boolean().default(true), // jogador registra compra/venda própria
      moedas: z
        .array(
          z.object({
            codigo: z.string().max(10),
            nome: z.string().max(60),
            simbolo: z.string().max(10).optional(),
            conversaoParaPrincipal: z.number().positive().optional(), // unidades da moeda principal por 1 unidade
          })
        )
        .max(20)
        .default([]),
      faturaCartaoCredito: z.boolean().default(true), // controla limite utilizado/faturas
    })
    .default({
      moedaPrincipal: "BRL",
      simbolo: "R$",
      casasDecimais: 2,
      permitirSaldoNegativo: false,
      jogadorPix: true,
      jogadorCompraVenda: true,
      moedas: [],
      faturaCartaoCredito: true,
    }),
  // Inventário/equipamentos/veículos (Etapa 6, spec §3/§4/§10/§12)
  patrimonio: z
    .object({
      pesoAtivo: z.boolean().default(false),
      pesoMaximo: z.number().nonnegative().default(0),
      jogadorAdicionaItens: z.boolean().default(true),
      jogadorRemoveItens: z.boolean().default(false),
      jogadorEditaEquipamentos: z.boolean().default(true),
      jogadorEditaVeiculos: z.boolean().default(true),
      jogadorCriaContas: z.boolean().default(true),
      slotsEquipamento: z.array(z.string().max(60)).max(30).default([]), // posições configuráveis
    })
    .default({
      pesoAtivo: false,
      pesoMaximo: 0,
      jogadorAdicionaItens: true,
      jogadorRemoveItens: false,
      jogadorEditaEquipamentos: true,
      jogadorEditaVeiculos: true,
      jogadorCriaContas: true,
      slotsEquipamento: [],
    }),
  // Gate de elegibilidade da Internet diegética (Issue #286, 1.1.0):
  // (pontos em perícia/conhecimento do grupo A OU grupo B >= 1) E
  // (item físico dispositivo no patrimônio). Chaves = `key` dos elementos
  // do ruleset/Acervo; templateIds = ids de item_templates do catálogo.
  internet: z
    .object({
      grupoPericiasA: z.array(z.string().min(1).max(80)).max(20).default(["computador"]),
      grupoPericiasB: z.array(z.string().min(1).max(80)).max(20).default(["tecnologia"]),
      dispositivoChaves: z.array(z.string().min(1).max(80)).max(30).default([
        "notebook", "notebook_campo", "celular_descartavel", "celular_reforcado",
        "telefone_rugged", "smartphone_basico_de_uso_diario", "smartphone_intermediario",
        "smartphone_avancado", "celular_basico_com_teclado_fisico",
      ]),
      dispositivoTemplateIds: z.array(z.string().min(1).max(80)).max(30).default([]),
    })
    .default({
      grupoPericiasA: ["computador"],
      grupoPericiasB: ["tecnologia"],
      dispositivoChaves: [
        "notebook", "notebook_campo", "celular_descartavel", "celular_reforcado",
        "telefone_rugged", "smartphone_basico_de_uso_diario", "smartphone_intermediario",
        "smartphone_avancado", "celular_basico_com_teclado_fisico",
      ],
      dispositivoTemplateIds: [],
    }),
  // Mesa em tempo real (Etapa 7)
  mesa: z
    .object({
      acaoForaDeTurno: z.boolean().default(true),   // jogadores podem declarar ações fora do turno
      espectadorLe: z.boolean().default(true),      // espectador acompanha chat/rolagens públicas
    })
    .default({ acaoForaDeTurno: true, espectadorLe: true }),
  // Diário e anotações (Etapa 8)
  notas: z
    .object({
      jogadorCompartilha: z.boolean().default(true), // jogador pode compartilhar anotações do diário
      espectadorLeCompartilhadas: z.boolean().default(true), // espectador vê anotações públicas/selecionadas para ele
    })
    .default({ jogadorCompartilha: true, espectadorLeCompartilhadas: true }),
  // Biblioteca de arquivos (Etapa 9)
  arquivos: z
    .object({
      jogadoresEnviam: z.boolean().default(true),   // jogadores podem enviar arquivos (vão p/ aprovação)
      espectadorVe: z.boolean().default(true),      // espectador vê arquivos públicos
      formatosExtras: z.array(z.string().max(10)).max(50).default([]), // extensões adicionais permitidas pelo mestre
    })
    .default({ jogadoresEnviam: true, espectadorVe: true, formatosExtras: [] }),
  // Relação Poderes × Defeitos (campos selecao_multipla/selecao_nivel ligados
  // a elementos kind "poder"/"defeito").
  poderes: z
    .object({
      // Máximo de poderes distintos por personagem. null = sem limite.
      limitePoderes: z.number().int().min(1).max(50).nullable().default(1),
      // Poder selecionado exige ao menos 1 defeito (qualquer um).
      exigirDefeito: z.boolean().default(false),
      // Máximo de defeitos distintos. null/undefined = sem limite.
      limiteDefeitos: z.number().int().min(1).max(50).nullable().optional(),
    })
    .default({ limitePoderes: 1, exigirDefeito: false }),
  // Pontos de Vida (HP): máximo derivado de atributo configurável.
  hp: z
    .object({
      habilitado: z.boolean().default(false),
      base: z.number().nonnegative().default(100),
      porNivel: z.number().nonnegative().default(20),
      // Atributo do cálculo: campoId explícito tem prioridade; senão,
      // primeiro campo numérico com este semântico.
      campoId: z.string().max(80).optional(),
      semantico: z.string().max(40).optional(),
      // Quem pode aplicar dano/recuperação/ajuste na ficha.
      edicaoPor: z.enum(["jogador", "mestre", "ambos"]).default("mestre"),
    })
    .default({ habilitado: false, base: 100, porNivel: 20, edicaoPor: "mestre" }),
  // Vitalidade: escala ordenada de ferimentos; penalidadeDados = dados
  // removidos da rolagem; bloqueiaAcoes = impede ações (mestre autoriza).
  vitalidade: z
    .object({
      niveis: z
        .array(
          z.object({
            nome: z.string().min(1).max(60),
            penalidadeDados: z.number().int().min(0).max(30).default(0),
            bloqueiaAcoes: z.boolean().default(false),
          })
        )
        .min(1)
        .max(20)
        .default([
          { nome: "Escoriado", penalidadeDados: 0, bloqueiaAcoes: false },
          { nome: "Machucado", penalidadeDados: 1, bloqueiaAcoes: false },
          { nome: "Ferido", penalidadeDados: 1, bloqueiaAcoes: false },
          { nome: "Ferido gravemente", penalidadeDados: 2, bloqueiaAcoes: false },
          { nome: "Espancado", penalidadeDados: 2, bloqueiaAcoes: false },
          { nome: "Aleijado", penalidadeDados: 5, bloqueiaAcoes: false },
          { nome: "Incapacitado", penalidadeDados: 0, bloqueiaAcoes: true },
        ]),
      edicaoPor: z.enum(["jogador", "mestre", "ambos"]).default("mestre"),
    })
    .default({
      edicaoPor: "mestre",
      niveis: [
        { nome: "Escoriado", penalidadeDados: 0, bloqueiaAcoes: false },
        { nome: "Machucado", penalidadeDados: 1, bloqueiaAcoes: false },
        { nome: "Ferido", penalidadeDados: 1, bloqueiaAcoes: false },
        { nome: "Ferido gravemente", penalidadeDados: 2, bloqueiaAcoes: false },
        { nome: "Espancado", penalidadeDados: 2, bloqueiaAcoes: false },
        { nome: "Aleijado", penalidadeDados: 5, bloqueiaAcoes: false },
        { nome: "Incapacitado", penalidadeDados: 0, bloqueiaAcoes: true },
      ],
    }),
  // Conversão de ferimentos (opcional): quando o HP restante cruza um
  // limiar configurado, a Vitalidade sobe automaticamente até o nível
  // correspondente — somente para cima; recuperar HP nunca reduz a
  // Vitalidade e a alteração manual continua disponível ao mestre.
  conversaoFerimento: z
    .object({
      habilitada: z.boolean().default(false),
      // Faixas de HP restante: pct <= `ate` exige nível de vitalidade
      // `nivel` (índice em vitalidade.niveis). Percentuais únicos.
      limiares: z
        .array(
          z.object({
            ate: z.number().min(0).max(100),
            nivel: z.number().int().min(0),
          })
        )
        .max(20)
        .default([]),
    })
    .default({ habilitada: false, limiares: [] }),
  // Mesa virtual: indicadores de vida nos tokens.
  // vidaCompartilhada=false (padrão): jogador/espectador veem vida só do
  // próprio personagem; mestre vê todos os tokens que recebe.
  // true: vida visível em todo token revelado (NPC calculado sobre a
  // visão filtrada dos campos — nunca vaza atributo privado).
  vtt: z
    .object({ vidaCompartilhada: z.boolean().default(false) })
    .default({ vidaCompartilhada: false }),
  // Pontos de Sangue (Issue #186, C1): bloco aditivo — campanhas sem
  // `sangue` permanecem com o recurso desabilitado. Estruturalmente
  // compatível com ConfigSangue/ConfigCapacidadeSangue da C2 (PR #194),
  // sem importar o módulo (dependência circular). Nenhum valor de regra
  // é preenchido: nomes de naturezas, IDs, custos, coeficientes e
  // fórmulas são decididos pela campanha — nunca por default.
  sangue: z
    .object({
      habilitado: z.boolean().default(false),
      campoCapacidadeId: z.string().max(80).optional(),
      campoNaturezaId: z.string().max(80).optional(),
      capacidade: z
        .object({
          modo: z.enum(["valor", "somaNiveis", "mapa"]).optional(),
          // modo "mapa": rótulo do campo → capacidade (rótulos são da
          // campanha; o servidor nunca assume nomes).
          mapa: z.record(z.string().min(1).max(120), z.number().nonnegative()).optional(),
          // Bônus opcional por Qualidade (ponto de extensão da D3):
          // coeficiente da campanha — nunca inventado. Alinhado à C2:
          // finito >= 0 (zero é no-op válido); NaN/Infinity rejeitados.
          bonusQualidade: z
            .object({
              campoId: z.string().max(80).optional(),
              coeficiente: z.number().nonnegative().optional(),
              modo: z.enum(["valor", "somaNiveis", "mapa"]).optional(),
              mapa: z.record(z.string().min(1).max(120), z.number().nonnegative()).optional(),
            })
            .optional(),
        })
        .optional(),
      // Rótulos de natureza são livres da campanha; cada entrada pode
      // declarar metaHumanoComPoder e a ação de recuperação mapeada.
      // Natureza sem mapeamento permanece desconhecida (fail-closed).
      // `recuperacao` referencia uma das ações canônicas de
      // `recuperacaoSangue.acoes` — nunca string livre (contrato de
      // produto #7055515759: a ação é Descansar ou Alimentar-se).
      naturezas: z
        .record(
          z.string().min(1).max(80),
          z.object({
            metaHumanoComPoder: z.boolean().optional(),
            recuperacao: z.enum(["descansar", "alimentar"]).optional(),
            // v1.1.4 contadores de mortes: override explícito da
            // categoria H/MH/V/L por natureza (opcional — sem ele o
            // servidor infere pelo rótulo canônico).
            categoriaContador: z.enum(["H", "MH", "V", "L"]).optional(),
          })
        )
        .optional(),
      // Ações canônicas de recuperação (Issue #186, contrato aprovado):
      // "descansar" e "alimentar". Cada ação exige `habilitada` boolean
      // explícita e `quantidade` positiva finita quando habilitada —
      // configuração parcial é rejeitada na validação (fail-closed),
      // nunca completada com valor inventado. Ação ausente ou
      // `habilitada:false` = desabilitada.
      recuperacaoSangue: z
        .object({
          habilitado: z.boolean().optional(),
          acoes: z
            .object({
              descansar: z
                .object({
                  habilitada: z.boolean().optional(),
                  quantidade: z.number().positive().optional(),
                })
                .optional(),
              alimentar: z
                .object({
                  habilitada: z.boolean().optional(),
                  quantidade: z.number().positive().optional(),
                })
                .optional(),
            })
            .optional(),
        })
        .optional(),
      // Custo de ativação por Poder (Issue #186, contrato aprovado):
      // chave = `key` do elemento kind="poder" em rule_definitions do
      // MESMO rule_set da campanha (identidade de Poder é ruleset-scoped,
      // não template-scoped — ver PR). Campo sem entrada = gratuito;
      // custo zero é válido; negativo/NaN/Infinity rejeitados.
      poderes: z
        .record(
          z.string().min(1).max(80),
          z.object({ custo: z.number().nonnegative() })
        )
        .optional(),
    })
    .default({ habilitado: false }),
  // Lançador de dados (D10): meta mínima que conta como sucesso.
  dados: z
    .object({
      d10SucessoMinimo: z.number().int().min(2).max(10).default(6),
    })
    .default({ d10SucessoMinimo: 6 }),
  // NEC-F1 (#286, contrato TG 7390227384): medidores fisiológicos
  // (fome/hidratação/sanitário) — urgência 0-100 que decai no relógio
  // de mundo. `taxaPorHoraMundo` = pontos de urgência por hora de
  // mundo ativo (defaults conservadores); `pontosPorUnidade` =
  // restauração default quando o item consumido não declara
  // `data.necessidade.pontos`. Item pode sobrepor via
  // data.necessidade {tipo:'comer'|'beber', pontos}.
  necessidades: z
    .object({
      habilitado: z.boolean().default(true),
      taxaPorHoraMundo: z
        .object({
          fome: z.number().nonnegative().default(4),
          hidratacao: z.number().nonnegative().default(6),
          sanitario: z.number().nonnegative().default(10),
        })
        .default({ fome: 4, hidratacao: 6, sanitario: 10 }),
      pontosPorUnidade: z
        .object({
          comer: z.number().nonnegative().default(30),
          beber: z.number().nonnegative().default(30),
        })
        .default({ comer: 30, beber: 30 }),
    })
    .default({
      habilitado: true,
      taxaPorHoraMundo: { fome: 4, hidratacao: 6, sanitario: 10 },
      pontosPorUnidade: { comer: 30, beber: 30 },
    }),
  // LIMIT-1 (#286, checklist v1.1.4 §B): máximo de personagens ativos
  // por conta de jogador na campanha. Padrão 1; null desativa o
  // limite. "Ativo" = não arquivado e sem epoch __morte vigente;
  // NPCs (is_npc) nunca contam. Configurável pelo mestre via
  // PUT /regras/config.
  personagens: z
    .object({
      limiteAtivosPorConta: z.number().int().min(1).max(50).nullable().default(1),
    })
    .default({ limiteAtivosPorConta: 1 }),
});
export type ConfigRegras = z.infer<typeof configRegrasSchema>;

/** Valida a conversão de ferimentos contra o restante da config
 *  (HP habilitado, escala de vitalidade e índices/percentuais válidos).
 *  Retorna mensagens de erro; lista vazia = configuração coerente. */
export function errosConversaoFerimento(config: ConfigRegras): string[] {
  const erros: string[] = [];
  const conv = config.conversaoFerimento;
  if (!conv?.habilitada) return erros;
  if (!config.hp?.habilitado) {
    erros.push("Conversão de ferimentos exige Pontos de Vida habilitados.");
  }
  const totalNiveis = config.vitalidade?.niveis?.length ?? 0;
  if (totalNiveis === 0) {
    erros.push("Conversão de ferimentos exige ao menos um nível de Vitalidade.");
  }
  const vistos = new Set<number>();
  for (const [i, l] of (conv.limiares ?? []).entries()) {
    const rot = `Conversão de ferimentos, limiar ${i + 1}`;
    if (!Number.isFinite(l.ate) || l.ate < 0 || l.ate > 100) {
      erros.push(`${rot}: o percentual de HP deve estar entre 0 e 100.`);
    }
    if (vistos.has(l.ate)) {
      erros.push(`${rot}: percentual ${l.ate}% duplicado.`);
    }
    vistos.add(l.ate);
    if (!Number.isInteger(l.nivel) || l.nivel < 0 || l.nivel >= totalNiveis) {
      erros.push(`${rot}: nível de vitalidade inválido (0 a ${Math.max(totalNiveis - 1, 0)}).`);
    }
  }
  return erros;
}

// ---------- Vínculos de config.sangue (Issue #186, C1) ----------
// Validação ESTRUTURAL dos IDs contra as fichas publicadas em uso —
// não resolve valores nem inventa regra. Um vínculo que nenhuma
// estrutura ativa consegue atender é rejeitado (400), nunca ignorado.

type ModoCapacidadeSangue = "valor" | "somaNiveis" | "mapa";

/** Tipos de campo que produzem número direto para o modo "valor". */
const TIPOS_CAPACIDADE_VALOR: readonly TipoCampo[] = ["inteiro", "decimal", "moeda"];
/** Tipos de campo com itens/níveis somáveis para "somaNiveis". */
const TIPOS_CAPACIDADE_SOMA: readonly TipoCampo[] = ["selecao_nivel", "selecao_multipla", "lista"];
/** Tipos de campo que produzem rótulo selecionável para "mapa". */
const TIPOS_CAPACIDADE_MAPA: readonly TipoCampo[] = ["selecao_unica", "selecao_multipla", "selecao_nivel", "lista"];
/** Tipos de campo que produzem rótulo para a natureza/espécie. */
const TIPOS_NATUREZA: readonly TipoCampo[] = ["selecao_unica", "selecao_multipla", "selecao_nivel", "lista"];

/** Mesma inferência da C2 (modoInferido em sangue.ts) — mantida aqui
 *  de forma estrutural para não importar o módulo do Pai. */
function modoCapacidadeInferido(tipo: TipoCampo): ModoCapacidadeSangue {
  if (tipo === "inteiro" || tipo === "decimal" || tipo === "moeda") return "valor";
  if (tipo === "selecao_nivel") return "somaNiveis";
  return "mapa";
}

function tiposDoModo(modo: ModoCapacidadeSangue): readonly TipoCampo[] {
  if (modo === "valor") return TIPOS_CAPACIDADE_VALOR;
  if (modo === "somaNiveis") return TIPOS_CAPACIDADE_SOMA;
  return TIPOS_CAPACIDADE_MAPA;
}

interface VinculoCapacidade {
  campoId: string | undefined;
  modo: ModoCapacidadeSangue | undefined;
  mapa: Record<string, number> | undefined;
}

/** Valida UM vínculo de capacidade (base ou bônus) contra uma estrutura.
 *  `rotulo` identifica o vínculo nas mensagens de erro. */
function errosVinculoCapacidade(
  estrutura: EstruturaFicha,
  vinculo: VinculoCapacidade,
  rotulo: string,
  erros: string[],
): void {
  if (!vinculo.campoId) return;
  const campo = mapaCampos(estrutura).get(vinculo.campoId);
  if (!campo) {
    erros.push(`${rotulo}: campo "${vinculo.campoId}" não existe na estrutura da ficha`);
    return;
  }
  const modo = vinculo.modo ?? modoCapacidadeInferido(campo.tipo);
  if (!tiposDoModo(modo).includes(campo.tipo)) {
    erros.push(
      `${rotulo}: campo "${vinculo.campoId}" (tipo ${campo.tipo}) é incompatível com o modo "${modo}" de capacidade`,
    );
    return;
  }
  if (modo === "mapa" && (!vinculo.mapa || Object.keys(vinculo.mapa).length === 0)) {
    erros.push(`${rotulo}: modo "mapa" exige mapa com ao menos um rótulo configurado`);
  }
}

/**
 * Valida os vínculos de `config.sangue` contra CADA estrutura de ficha
 * ativa informada (templateVersionId → estrutura parseada).
 *
 * Regras:
 *  - recurso desabilitado E sem vínculos declarados → nada a validar;
 *  - `habilitado:true` exige `campoCapacidadeId` (a natureza é opcional
 *    — natureza ausente não desabilita o recurso, só impede Meta humano);
 *  - vínculo declarado deve existir em TODAS as estruturas ativas —
 *    uma configuração única da campanha não pode ignorar a incompatível;
 *  - compatibilidade de tipo é por modo (valor/somaNiveis/mapa), com a
 *    mesma inferência da C2 quando `modo` é omitido.
 *
 * Retorna mensagens de erro; vazio = válido. A coleta das estruturas
 * ativas (characters.templateVersionId → sheet_versions) é responsabilidade
 * da rota — esta função é pura e testável.
 */
export function errosVinculosSangueConfig(
  config: ConfigRegras,
  estruturas: ReadonlyMap<string, EstruturaFicha>,
): string[] {
  const erros: string[] = [];
  const sang = config.sangue;
  if (!sang) return erros;
  // Qualquer chave definida em bonusQualidade torna o bloco ATIVO para
  // a C2 — parcial (só campoId, só coeficiente, só modo/mapa) é config
  // inválida que mataria a capacidade em runtime. O par campoId +
  // coeficiente finito é exigido aqui, antes de validar os vínculos.
  const bq = sang.capacidade?.bonusQualidade;
  const bqAtivo = !!bq && Object.values(bq).some((v) => v !== undefined);
  const acoes = sang.recuperacaoSangue?.acoes;
  const temAcao = !!acoes && (acoes.descansar !== undefined || acoes.alimentar !== undefined);
  const poderes = sang.poderes;
  const temPoderes = !!poderes && Object.keys(poderes).length > 0;
  const temVinculo = !!(
    sang.campoCapacidadeId ||
    sang.campoNaturezaId ||
    bqAtivo ||
    temAcao ||
    temPoderes
  );
  if (!sang.habilitado && !temVinculo) return erros;
  // Checagens de nível de config SEMPRE executam — mesmo sem nenhuma
  // estrutura elegível: config sintaticamente inválida nunca é salva.
  if (bqAtivo && (typeof bq!.campoId !== "string" || !bq!.campoId || typeof bq!.coeficiente !== "number" || !Number.isFinite(bq!.coeficiente))) {
    erros.push(
      "config.sangue.capacidade.bonusQualidade: exige campoId e coeficiente numérico finito quando qualquer opção é definida",
    );
    return erros;
  }
  // Ações de recuperação (contrato #7055515759): objeto de ação presente
  // exige `habilitada` boolean explícita; ação habilitada exige
  // `quantidade` finita > 0. Configuração incompleta/parcial é rejeitada
  // — nunca completada com valor inventado. Ação ausente ou
  // `habilitada:false` permanece desabilitada.
  if (temAcao) {
    for (const nome of ["descansar", "alimentar"] as const) {
      const acao = acoes![nome];
      if (acao === undefined) continue;
      if (typeof acao.habilitada !== "boolean") {
        erros.push(`config.sangue.recuperacaoSangue.acoes.${nome}: exige habilitada (boolean) explícita`);
        continue;
      }
      if (acao.habilitada === true) {
        const q = acao.quantidade;
        if (typeof q !== "number" || !Number.isFinite(q) || q <= 0) {
          erros.push(`config.sangue.recuperacaoSangue.acoes.${nome}: habilitada exige quantidade finita > 0`);
        }
      }
    }
    if (erros.length) return erros;
  }
  if (sang.habilitado && !sang.campoCapacidadeId) {
    erros.push("config.sangue: habilitado exige campoCapacidadeId");
    return erros;
  }
  // Sem estruturas elegíveis não há vínculo a comparar — a config
  // sintaticamente válida é aceita; a resolução concreta por
  // personagem continua fail-closed em C2 no uso.
  if (estruturas.size === 0) return erros;
  for (const [versao, estrutura] of estruturas) {
    const prefixo = `config.sangue (ficha ${versao})`;
    errosVinculoCapacidade(
      estrutura,
      {
        campoId: sang.campoCapacidadeId,
        modo: sang.capacidade?.modo,
        mapa: sang.capacidade?.mapa,
      },
      `${prefixo} capacidade`,
      erros,
    );
    const bq = sang.capacidade?.bonusQualidade;
    if (bq?.campoId) {
      errosVinculoCapacidade(
        estrutura,
        { campoId: bq.campoId, modo: bq.modo, mapa: bq.mapa },
        `${prefixo} bônus de qualidade`,
        erros,
      );
    }
    if (sang.campoNaturezaId) {
      const campoNat = mapaCampos(estrutura).get(sang.campoNaturezaId);
      if (!campoNat) {
        erros.push(`${prefixo}: campoNaturezaId "${sang.campoNaturezaId}" não existe na estrutura da ficha`);
      } else if (!TIPOS_NATUREZA.includes(campoNat.tipo)) {
        erros.push(
          `${prefixo}: campoNaturezaId "${sang.campoNaturezaId}" (tipo ${campoNat.tipo}) não produz rótulo selecionável`,
        );
      }
    }
  }
  return erros;
}

/**
 * Valida `config.sangue.poderes` contra as chaves de elementos
 * kind="poder" do MESMO rule_set da campanha.
 *
 * Identidade de Poder = `key` em rule_definitions (ruleset-scoped,
 * único por (ruleSetId, kind, key)) — NÃO é campoId de ficha nem
 * templateVersionId. A coleta das chaves é responsabilidade da rota;
 * esta função é pura. Custo já vem validado pelo schema
 * (nonnegative); a checagem finita aqui é defesa em profundidade.
 */
export function errosPoderesSangueConfig(
  config: ConfigRegras,
  chavesPoderesValidas: ReadonlySet<string>,
): string[] {
  const erros: string[] = [];
  const poderes = config.sangue?.poderes;
  if (!poderes) return erros;
  for (const [key, entrada] of Object.entries(poderes)) {
    if (!chavesPoderesValidas.has(key)) {
      erros.push(
        `config.sangue.poderes: "${key}" não é um Poder (kind="poder") das regras desta campanha`,
      );
    }
    const custo = entrada?.custo;
    if (typeof custo !== "number" || !Number.isFinite(custo) || custo < 0) {
      erros.push(`config.sangue.poderes."${key}".custo: exige número finito >= 0`);
    }
  }
  return erros;
}

// null/vazio em campo opcional é tratado como "ausente" (clientes HTTP
// serializam campos vazios como null). Strings numéricas são convertidas;
// valores realmente inválidos continuam rejeitados pelo schema interno.
const nuloComoAusente = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === null ? undefined : v), schema);

const numOpcional = z.preprocess((v) => {
  if (v === null || v === undefined) return undefined;
  if (typeof v === "string") {
    const t = v.trim().replace(",", ".");
    if (t === "" || Number.isNaN(Number(t))) return v; // deixa o schema rejeitar
    return Number(t);
  }
  return v;
}, z.number().optional());

const listaNumeros = z.preprocess((v) => {
  if (v === null) return undefined;
  if (!Array.isArray(v)) return v;
  return v
    .map((x) => {
      if (x === null || x === undefined) return undefined;
      if (typeof x === "string") {
        const t = x.trim().replace(",", ".");
        return t === "" ? undefined : Number(t);
      }
      return x;
    })
    .filter((x) => x !== undefined);
}, z.array(z.number()).max(100).optional());

const listaOuVazia = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === null ? undefined : v), schema);

// Referência econômica do Acervo (Issue #103): peso e preço de
// referência em BRL — informação de catálogo, nunca valor pago nem
// gatilho de débito. Campos ausentes permanecem ausentes.
//
// Tolerância granular (auditoria PR #108): os metadados econômicos são
// OPCIONAIS — um campo ausente/inválido é sanitizado individualmente
// (descartado) sem invalidar o elemento inteiro nem os demais campos
// econômicos válidos. A validação estrita continua valendo para os
// campos estruturais das regras (custoPontos, prerequisitos etc.).

const numeroEconomicoValido = (v: unknown, inteiro: boolean): number | undefined => {
  let n = v;
  if (typeof n === "string") {
    const t = n.trim().replace(",", ".");
    n = t === "" ? NaN : Number(t);
  }
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) return undefined;
  if (inteiro && !Number.isInteger(n)) return undefined;
  return n;
};

// número ≥0 (ou inteiro ≥0) — inválido vira "ausente", nunca erro.
const econNumero = (inteiro: boolean) =>
  z.preprocess((v) => {
    if (v === null || v === undefined) return undefined;
    return numeroEconomicoValido(v, inteiro);
  }, (inteiro ? z.number().int() : z.number()).nonnegative().optional());

// string dentro do limite — inválida/não-string vira "ausente".
const econString = (max: number) =>
  z.preprocess((v) => {
    if (typeof v !== "string" || v.length > max) return undefined;
    return v;
  }, z.string().max(max).optional());

// `precoReferenciaBRL`/`faixaPrecoBRL` aceitam null explícito: o Acervo
// distingue "sem referência" (null) de "campo ausente" e ambos devem
// sobreviver ao round-trip sem invenção de valores.
const PRECO_NULL = z.union([z.number().nonnegative(), z.null()]);
const FAIXA_NULL = z.union([
  z.object({ min: z.number().nonnegative(), max: z.number().nonnegative() }),
  z.null(),
]);

const ECONOMIA_STR_MAX = {
  moeda: 10,
  unidadeCompra: 160,
  mercadoReferencia: 160,
  dataReferencia: 40,
  base: 600,
  observacao: 1200,
} as const;

/** Sanitiza `economia` campo a campo: cada propriedade inválida é
 *  descartada individualmente; null explícito é preservado nos dois
 *  campos de preço; se nada válido restar, o objeto inteiro vira
 *  "ausente" — nunca derruba o parse do elemento. */
function sanitizarEconomia(v: unknown): Record<string, unknown> | undefined {
  if (v === null || v === undefined || typeof v !== "object" || Array.isArray(v)) return undefined;
  const e = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, max] of Object.entries(ECONOMIA_STR_MAX)) {
    const s = e[k];
    if (typeof s === "string" && s.length <= max) out[k] = s;
  }
  const p = e.precoReferenciaBRL;
  if (p === null) out.precoReferenciaBRL = null;
  else {
    const n = numeroEconomicoValido(p, false);
    if (n !== undefined) out.precoReferenciaBRL = n;
  }
  const f = e.faixaPrecoBRL;
  if (f === null) out.faixaPrecoBRL = null;
  else if (f && typeof f === "object" && !Array.isArray(f)) {
    const { min, max } = f as Record<string, unknown>;
    const nMin = numeroEconomicoValido(min, false);
    const nMax = numeroEconomicoValido(max, false);
    if (nMin !== undefined && nMax !== undefined) out.faixaPrecoBRL = { min: nMin, max: nMax };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Objeto `economia` já sanitizado — todas as propriedades opcionais. */
const economiaSchema = z.object({
  moeda: z.string().max(10).optional(),
  precoReferenciaBRL: PRECO_NULL.optional(),
  faixaPrecoBRL: FAIXA_NULL.optional(),
  unidadeCompra: z.string().max(160).optional(),
  mercadoReferencia: z.string().max(160).optional(),
  dataReferencia: z.string().max(40).optional(),
  base: z.string().max(600).optional(),
  observacao: z.string().max(1200).optional(),
});

/** Sanitiza `veiculo`: só strings válidas entram; objeto sem nenhum
 *  campo válido vira "ausente". */
function sanitizarVeiculo(v: unknown): Record<string, unknown> | undefined {
  if (v === null || v === undefined || typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, max] of [["consumoOuAutonomia", 300], ["baseDoPeso", 600]] as const) {
    const s = o[k];
    if (typeof s === "string" && s.length <= max) out[k] = s;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const veiculoSchema = z.object({
  consumoOuAutonomia: z.string().max(300).optional(),
  baseDoPeso: z.string().max(600).optional(),
});

/** Campos econômicos/de referência copiados do Acervo para o template. */
export const CAMPOS_ECONOMICOS_ACERVO = ["weight", "valueCents", "economia", "fuel", "capacity", "veiculo"] as const;
export type CampoEconomicoAcervo = (typeof CAMPOS_ECONOMICOS_ACERVO)[number];

/** Extrai os campos econômicos presentes numa definição de elemento. */
export function dadosEconomicosDefinicao(def: unknown): Partial<Record<CampoEconomicoAcervo, unknown>> {
  const d = (def && typeof def === "object" ? def : {}) as Record<string, unknown>;
  const out: Partial<Record<CampoEconomicoAcervo, unknown>> = {};
  for (const k of CAMPOS_ECONOMICOS_ACERVO) {
    if (d[k] !== undefined) out[k] = d[k];
  }
  return out;
}

/** Extrai os campos econômicos presentes num registro `data` genérico
 *  (template.data, item.data etc.) — mesma lista do Acervo. */
export function dadosEconomicosRegistro(data: unknown): Partial<Record<CampoEconomicoAcervo, unknown>> {
  return dadosEconomicosDefinicao(data);
}

export const definicaoElementoSchema = z.object({
  descricao: nuloComoAusente(z.string().max(4000).optional()),
  subcategoria: nuloComoAusente(z.string().max(120).optional()),
  custoPontos: numOpcional,                     // custo fixo por ponto
  custoProgressivo: listaNumeros,               // ex.: talentos [1,2,3,4,5]
  // Níveis graduados (ex.: defeitos 1–5): cada nível tem descrição e custo
  // incremental próprios. Custo negativo concede pontos. O tamanho do array
  // define o máximo de níveis (1–5).
  niveis: nuloComoAusente(
    z
      .array(
        z.object({
          descricao: nuloComoAusente(z.string().max(2000).optional()),
          custo: numOpcional,
        })
      )
      .max(5)
      .default([])
  ),
  minimo: numOpcional,
  maximo: numOpcional,
  prerequisitos: listaOuVazia(z.array(z.object({
    kind: z.string().max(40),
    key: z.string().max(80),
    minLevel: numOpcional,
  })).max(50).default([])),
  dependencias: listaOuVazia(z.array(z.object({ kind: z.string().max(40), key: z.string().max(80) })).max(50).default([])),
  grupoExclusividade: nuloComoAusente(z.string().max(80).optional()), // legado: um único grupo
  gruposExclusividade: listaOuVazia(z.array(z.string().max(80)).max(20).default([])), // spec: vários grupos por elemento
  exclusivos: listaOuVazia(z.array(z.string().max(80)).max(50).default([])), // keys de elementos incompatíveis
  obrigatorios: listaOuVazia(z.array(z.string().max(80)).max(50).default([])), // defeitos/itens exigidos
  // Limitação condicional de teto (Issue #122): enquanto este elemento
  // estiver selecionado (nível > 0 em QUALQUER campo da ficha, resolvido
  // por extrairEscolhas), o elemento alvo kind:key passa a ter teto
  // efetivo min(maximo declarado, fórmula, limitacao.maximo). Genérico
  // entre tipos — ex.: vantagem "Sorte" limita atributo "Manipulação".
  // Schema ESTRITO na entrada: kind ∈ TIPOS_REGRA, key no padrão das
  // chaves de elemento e maximo finito ≥ 0 (zero permitido) — estrutura
  // inválida é rejeitada com 400, nunca ignorada silenciosamente.
  limitacoes: listaOuVazia(z.array(z.object({
    kind: z.enum(TIPOS_REGRA),
    key: z.string().min(1).max(80).regex(/^[a-z0-9_]+$/, "Use letras minúsculas, números e _"),
    maximo: z.number().nonnegative().refine((n) => Number.isFinite(n), "máximo deve ser finito"),
  })).max(50).default([])),
  // Fórmulas personalizadas (parser seguro de ficha.ts — sem eval).
  // Chaves especiais: "custo" (custo em pontos p/ escolhas por seleção),
  // "requisito" (deve ser ≠0), "minimo"/"maximo" (limites calculados).
  // Demais chaves são cálculos expostos na validação. Fórmulas só leem
  // campos da ficha ({id}) — não referenciam outras fórmulas, logo não
  // há dependências circulares.
  formulas: listaOuVazia(z.record(z.string().max(60), z.string().max(500)).default({})),
  reservaPontos: nuloComoAusente(z.string().max(80).optional()),
  // Ponte econômica Acervo → Patrimônio (Issue #103): referência de
  // catálogo — nunca débito automático nem valor efetivamente pago.
  // Cada campo é sanitizado isoladamente: metadado inválido vira
  // "ausente" sem invalidar o elemento.
  weight: econNumero(false),
  valueCents: econNumero(true),
  economia: z.preprocess(sanitizarEconomia, economiaSchema.optional()),
  fuel: econString(160),
  capacity: econString(160),
  veiculo: z.preprocess(sanitizarVeiculo, veiculoSchema.optional()),
  // Metadados mecânicos opcionais de um efeito de Poder. O Mestre define
  // a categoria/unidade e a lista FECHADA de magnitudes; o cliente nunca
  // envia categoria/unidade/política livremente. Sem este bloco não existe
  // aplicação mecânica nem XP por duração para esse Poder.
  efeitoCombate: nuloComoAusente(z.object({
    categoria: z.enum(["buff", "debuff", "controle", "suporte"]),
    unidade: z.string().trim().min(1).max(40),
    magnitudesPermitidas: z.array(z.number().finite().min(-1000).max(1000))
      .min(1).max(20)
      .refine((valores) => new Set(valores).size === valores.length,
        "Magnitudes permitidas não podem se repetir"),
    duracaoMaximaRodadas: z.number().int().min(1).max(100),
    politicaEmpilhamento: z.enum(["acumular", "substituir", "renovar", "rejeitar"]),
    modificadorD10: z.enum(["bonus_dados", "penalidade_dados"]).optional(),
  }).strict().superRefine((efeito, ctx) => {
    if (!efeito.modificadorD10) return;
    const categoriaValida = efeito.modificadorD10 === "bonus_dados"
      ? efeito.categoria === "buff"
      : efeito.categoria === "debuff";
    const magnitudesValidas = efeito.magnitudesPermitidas.every((valor) =>
      Number.isSafeInteger(valor) && valor > 0);
    if (efeito.unidade !== "dados" || !categoriaValida || !magnitudesValidas) {
      ctx.addIssue({
        code: "custom",
        message: "Modificador D10 exige unidade dados, buff/bonus ou debuff/penalidade e magnitudes inteiras positivas.",
      });
    }
  }).optional()),
  // Ausente significa regra legada: o Poder pode ser usado narrativamente.
  exigeTeste: z.boolean().optional(),
  disponivel: z.boolean().default(true),
  ordem: z.preprocess((v) => (v === null ? undefined : v), z.number().default(0)),
});
export type DefinicaoElemento = z.infer<typeof definicaoElementoSchema>;

export interface ElementoRegra {
  id: string;
  ruleSetId: string;
  kind: string;
  key: string;
  name: string;
  category: string | null;
  parentKey: string | null;
  definition: DefinicaoElemento;
  createdAt: Date;
  updatedAt: Date;
}

// ---------- Carregamento ----------

export interface RegrasCampanha {
  ruleSetId: string | null;
  config: ConfigRegras;
  elementos: Map<string, ElementoRegra>; // chave: `${kind}:${key}`
  porKind: Map<string, ElementoRegra[]>;
}

const CHAVE = (kind: string, key: string) => `${kind}:${key}`;

// Compatibilidade de campanhas criadas antes do Suplemento XII.
// Só ampliamos automaticamente quando a lista salva ainda é exatamente
// o default histórico; configurações personalizadas pelo Mestre são respeitadas.
const DISPOSITIVOS_PADRAO_HISTORICO = [
  "notebook", "notebook_campo", "celular_descartavel", "celular_reforcado",
];
const TELEFONES_CANONICOS_ACERVO = [
  "telefone_rugged",
  "smartphone_basico_de_uso_diario",
  "smartphone_intermediario",
  "smartphone_avancado",
  "celular_basico_com_teclado_fisico",
];

type LinhaRuleSet = typeof ruleSets.$inferSelect;
type LinhaRuleDef = typeof ruleDefinitions.$inferSelect;

/** Monta o RegrasCampanha a partir das linhas já lidas (compartilhado
 *  entre a carga assíncrona e a síncrona/transacional). */
export function montarRegrasCampanha(rs: LinhaRuleSet, defs: LinhaRuleDef[]): RegrasCampanha {
  const elementos = new Map<string, ElementoRegra>();
  const porKind = new Map<string, ElementoRegra[]>();
  for (const d of defs) {
    const el: ElementoRegra = {
      id: d.id,
      ruleSetId: d.ruleSetId,
      kind: d.kind,
      key: d.key,
      name: d.name,
      category: d.category,
      parentKey: d.parentKey,
      definition: definicaoElementoSchema.parse(d.definition ?? {}),
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
    };
    elementos.set(CHAVE(el.kind, el.key), el);
    const lista = porKind.get(el.kind) ?? [];
    lista.push(el);
    porKind.set(el.kind, lista);
  }
  for (const lista of porKind.values()) lista.sort((a, b) => a.definition.ordem - b.definition.ordem || a.name.localeCompare(b.name));

  const config = normalizarConfigRegras(rs.config);
  return { ruleSetId: rs.id, config, elementos, porKind };
}

/**
 * Normaliza somente a configuração persistida de regras. Compartilhada entre
 * a carga completa da biblioteca e os leitores leves que não precisam de
 * rule_definitions.
 */
export function normalizarConfigRegras(configPersistida: unknown): ConfigRegras {
  const cfgBruta = configPersistida && typeof configPersistida === "object" && !Array.isArray(configPersistida)
    ? configPersistida as Record<string, unknown>
    : {};
  const config = configRegrasSchema.parse({ ...cfgBruta, pontos: cfgBruta.pontos ?? {} });
  const dispositivosSalvos = config.internet.dispositivoChaves;
  const usaDefaultHistorico = dispositivosSalvos.length === DISPOSITIVOS_PADRAO_HISTORICO.length
    && DISPOSITIVOS_PADRAO_HISTORICO.every((key) => dispositivosSalvos.includes(key));
  if (usaDefaultHistorico) {
    config.internet.dispositivoChaves = [...new Set([
      ...dispositivosSalvos,
      ...TELEFONES_CANONICOS_ACERVO,
    ])];
  }
  return config;
}

/**
 * Leitura leve da configuração ativa: não cria ruleset e não consulta
 * rule_definitions. Apropriada para telas/rotas que usam apenas config.
 */
export interface ConfigRegrasLeitura {
  notas: {
    jogadorCompartilha: boolean;
    espectadorLeCompartilhadas: boolean;
  };
  dados: { d10SucessoMinimo: number };
  patrimonio: {
    jogadorAdicionaItens: boolean;
    jogadorRemoveItens: boolean;
    jogadorEditaEquipamentos: boolean;
    jogadorEditaVeiculos: boolean;
    jogadorCriaContas: boolean;
  };
  financeiro: {
    jogadorCompraVenda: boolean;
    jogadorPix: boolean;
  };
  arquivos: {
    jogadoresEnviam: boolean;
    espectadorVe: boolean;
    formatosExtras: string[];
  };
}

/** Projeta somente as preferências consumidas por Diário, Patrimônio e Mesa. */
export function projetarConfigRegrasLeitura(configPersistida: unknown): ConfigRegrasLeitura {
  const config = normalizarConfigRegras(configPersistida);
  return {
    notas: {
      jogadorCompartilha: config.notas.jogadorCompartilha,
      espectadorLeCompartilhadas: config.notas.espectadorLeCompartilhadas,
    },
    dados: { d10SucessoMinimo: config.dados.d10SucessoMinimo },
    patrimonio: {
      jogadorAdicionaItens: config.patrimonio.jogadorAdicionaItens,
      jogadorRemoveItens: config.patrimonio.jogadorRemoveItens,
      jogadorEditaEquipamentos: config.patrimonio.jogadorEditaEquipamentos,
      jogadorEditaVeiculos: config.patrimonio.jogadorEditaVeiculos,
      jogadorCriaContas: config.patrimonio.jogadorCriaContas,
    },
    financeiro: {
      jogadorCompraVenda: config.financeiro.jogadorCompraVenda,
      jogadorPix: config.financeiro.jogadorPix,
    },
    arquivos: {
      jogadoresEnviam: config.arquivos.jogadoresEnviam,
      espectadorVe: config.arquivos.espectadorVe,
      formatosExtras: [...config.arquivos.formatosExtras],
    },
  };
}

export async function carregarConfigRegrasCompleta(campaignId: string): Promise<ConfigRegras> {
  const db = getDb();
  const [rs] = await db.select({ config: ruleSets.config })
    .from(ruleSets)
    .where(and(eq(ruleSets.campaignId, campaignId), eq(ruleSets.isActive, true)))
    .limit(1);
  // Não cria ruleset e não consulta rule_definitions: normaliza apenas a
  // configuração persistida, com os mesmos defaults de montarRegrasCampanha.
  return normalizarConfigRegras(rs?.config);
}

export async function carregarConfigRegras(campaignId: string): Promise<ConfigRegrasLeitura> {
  const db = getDb();
  const [rs] = await db.select({ config: ruleSets.config })
    .from(ruleSets)
    .where(and(eq(ruleSets.campaignId, campaignId), eq(ruleSets.isActive, true)))
    .limit(1);
  // Projeta a partir da configuração persistida; compartilha a normalização
  // canônica, sem carregar rule_definitions nem criar ruleset.
  return projetarConfigRegrasLeitura(rs?.config);
}

/**
 * Leitura SÍNCRONA das regras — aceita `db` ou uma transação drizzle
 * (`tx`), para uso dentro de `db.transaction`. Retorna null quando a
 * campanha não tem ruleset ativo (o caller decide o tratamento).
 */
export function carregarRegrasSincrono(
  fonte: Pick<ReturnType<typeof getDb>, "select">,
  campaignId: string,
): RegrasCampanha | null {
  const [rs] = fonte.select().from(ruleSets)
    .where(and(eq(ruleSets.campaignId, campaignId), eq(ruleSets.isActive, true)))
    .limit(1).all();
  if (!rs) return null;
  const defs = fonte.select().from(ruleDefinitions)
    .where(eq(ruleDefinitions.ruleSetId, rs.id)).all();
  return montarRegrasCampanha(rs, defs);
}

/**
 * Impressão digital estável da configuração lógica de regras — cobre
 * ruleset ativo (id + config econômica), e de cada elemento: kind, key,
 * nome, categoria, parentKey, definition e updatedAt. Usada para provar
 * que preço e validação de uma compra usam a MESMA versão vigente das
 * regras (Issue #124 — endurecimento de concorrência).
 */
export function impressaoDigitalRegras(regras: RegrasCampanha): string {
  const els = [...regras.elementos.values()]
    .map((e) => ({
      k: e.kind, y: e.key, n: e.name, c: e.category, p: e.parentKey,
      d: e.definition, u: e.updatedAt instanceof Date ? e.updatedAt.getTime() : e.updatedAt,
    }))
    .sort((a, b) => `${a.k}:${a.y}`.localeCompare(`${b.k}:${b.y}`));
  return JSON.stringify({ rs: regras.ruleSetId, config: regras.config, els });
}

/** Garante que a campanha tenha um ruleset ativo e o retorna com seus elementos. */
export async function carregarRegras(campaignId: string): Promise<RegrasCampanha> {
  const db = getDb();
  let [rs] = await db.select().from(ruleSets).where(and(eq(ruleSets.campaignId, campaignId), eq(ruleSets.isActive, true))).limit(1);
  if (!rs) {
    const agora = new Date();
    const id = crypto.randomUUID();
    const config = configRegrasSchema.parse({});
    await db.insert(ruleSets).values({
      id, campaignId, name: "Regras da campanha", version: 1, isActive: true, config, createdAt: agora, updatedAt: agora,
    });
    [rs] = await db.select().from(ruleSets).where(eq(ruleSets.id, id)).limit(1);
  }

  const defs = await db.select().from(ruleDefinitions).where(eq(ruleDefinitions.ruleSetId, rs!.id));
  return montarRegrasCampanha(rs!, defs);
}

/**
 * Config de pontos efetiva: ruleset da campanha tem prioridade quando
 * `config.pontos.habilitado`; senão usa a `pontos` da estrutura da ficha
 * (compatibilidade com fichas publicadas antes da Etapa 5).
 */
export function pontosEfetivos(estrutura: EstruturaFicha, regras: RegrasCampanha, bonusIndividual = 0): PontosConfig {
  const cfg = regras.config.pontos;
  if (cfg.habilitado) {
    // Garante um pool "principal" implícito: pontos iniciais/extras são o
    // orçamento geral do personagem e NÃO devem cair numa reserva de
    // categoria (vantagens/defeitos são reservas independentes — spec §5.3).
    // Preserva o orçamento explicitamente configurado na pool Principal.
    // Pontos iniciais, extras e bônus individual são adicionais a esse valor;
    // substituir a pool por zero fazia o servidor rejeitar fichas válidas.
    const poolPrincipal = cfg.pools.find((p) => p.id === "principal");
    const pools = [
      {
        id: "principal",
        nome: poolPrincipal?.nome ?? "Principal",
        pontos: poolPrincipal?.pontos ?? 0,
      },
      ...cfg.pools.filter((p) => p.id !== "principal"),
    ];
    return {
      ...cfg,
      pontosIniciais: cfg.pontosIniciais + regras.config.pontosExtras + bonusIndividual,
      pools,
    };
  }
  // Bônus individual também vale quando a campanha usa os pontos do
  // próprio modelo de ficha (legado, sem ruleset de pontos).
  return { ...estrutura.pontos, pontosIniciais: (estrutura.pontos.pontosIniciais ?? 0) + bonusIndividual };
}

// ---------- Escolhas na ficha ----------

export interface Escolha {
  campoId: string;
  campo: CampoDef;
  elemento: ElementoRegra | null;
  level: number;      // nível numérico (0 = não escolhido)
  selecionado: boolean; // escolha booleana (seleção/lista/tabela)
}

/** Extrai as escolhas de elementos da biblioteca a partir dos dados da ficha. */
export function extrairEscolhas(estrutura: EstruturaFicha, dados: Record<string, unknown>, regras: RegrasCampanha): Escolha[] {
  const escolhas: Escolha[] = [];
  for (const campo of todosCampos(estrutura)) {
    const valor = dados[campo.id];
    if (valor === undefined || valor === null) continue;

    // Modo 1: campo vinculado a um elemento específico (campo.regra)
    if (campo.regra) {
      const elemento = regras.elementos.get(CHAVE(campo.regra.kind, campo.regra.key)) ?? null;
      const n = typeof valor === "number" ? valor : 0;
      escolhas.push({ campoId: campo.id, campo, elemento, level: Math.max(0, n), selecionado: n > 0 });
      continue;
    }

    // Modo 2: campo de seleção preenchido pela biblioteca (campo.regraKind)
    if (campo.regraKind) {
      // selecao_nivel: itens {key, nivel} — nível graduado (ex.: defeitos)
      if (campo.tipo === "selecao_nivel") {
        const itens = Array.isArray(valor) ? valor : [];
        for (const item of itens) {
          if (typeof item !== "object" || item === null) continue;
          const { key, nivel } = item as Record<string, unknown>;
          if (typeof key !== "string" || !key) continue;
          const n = typeof nivel === "number" && Number.isInteger(nivel) ? Math.max(0, nivel) : 0;
          const elemento = regras.elementos.get(CHAVE(campo.regraKind, key)) ?? null;
          escolhas.push({ campoId: campo.id, campo, elemento, level: n, selecionado: n > 0 });
        }
        continue;
      }
      const opcoes = Array.isArray(valor) ? valor : valor ? [valor] : [];
      for (const op of opcoes) {
        const key = String(op);
        const elemento = regras.elementos.get(CHAVE(campo.regraKind, key)) ?? null;
        escolhas.push({ campoId: campo.id, campo, elemento, level: 1, selecionado: true });
      }
    }
  }
  return escolhas;
}

/**
 * CAMINHO CANÔNICO de avaliação de pré-requisitos do Acervo para aquisição
 * de patrimônio (itens, equipamentos, veículos). ÚNICA implementação —
 * `verificarPrerequisitosElemento` delega a esta função.
 *
 * - Reutiliza `extrairEscolhas`: resolve campos pela estrutura publicada
 *   (regra/regraKind), nunca por IDs fixos.
 * - Ausência de escolha = nível 0; exige TODOS os pré-requisitos.
 * - Elemento ou pré-requisito inexistente falha fechado.
 * - Retorna nível atual/exigido e situação de cada requisito para a UI.
 */
export interface RequisitoAquisicao {
  kind: string;
  key: string;
  nome: string;
  minLevel: number;
  nivelAtual: number;
  atendido: boolean;
  /** pré-requisito aponta para elemento que não existe nas regras */
  inexistente?: boolean;
  /** pré-requisito existe, mas foi desativado pelo mestre */
  indisponivel?: boolean;
}

export interface ResultadoPrerequisitosAquisicao {
  ok: boolean;
  elemento: ElementoRegra | null;
  requisitos: RequisitoAquisicao[];
  /** mensagens prontas para o usuário (nível atual vs exigido) */
  mensagens: string[];
}

const nomeLegivel = (key: string) =>
  key.replace(/_/g, " ").replace(/\w/g, (letra) => letra.toLocaleUpperCase("pt-BR"));

export function avaliarPrerequisitosAquisicao(
  estrutura: EstruturaFicha,
  dados: Record<string, unknown>,
  regras: RegrasCampanha,
  kind: string,
  key: string,
): ResultadoPrerequisitosAquisicao {
  const elemento = regras.elementos.get(CHAVE(kind, key)) ?? null;
  if (!elemento) {
    return {
      ok: false, elemento: null, requisitos: [],
      mensagens: [`Elemento ${kind}:${key} não existe nas regras da campanha`],
    };
  }
  const mensagens: string[] = [];
  if (elemento.definition.disponivel === false) {
    mensagens.push(`"${elemento.name}" está desativado nesta campanha`);
  }

  // Nível atual por elemento — MESMA fonte de validarRegras
  // (extrairEscolhas resolve regra/regraKind da estrutura publicada).
  const nivelPorElemento = new Map<string, number>();
  for (const e of extrairEscolhas(estrutura, dados, regras)) {
    if (!e.elemento || !e.selecionado) continue;
    const c = CHAVE(e.elemento.kind, e.elemento.key);
    nivelPorElemento.set(c, Math.max(nivelPorElemento.get(c) ?? 0, e.level));
  }

  const requisitos = (elemento.definition.prerequisitos ?? []).map((pre): RequisitoAquisicao => {
    const chavePre = CHAVE(pre.kind, pre.key);
    const atual = nivelPorElemento.get(chavePre) ?? 0;
    const alvo = regras.elementos.get(chavePre);
    const exigido = pre.minLevel ?? 1;
    const nome = alvo?.name ?? nomeLegivel(pre.key);
    const inexistente = !alvo;
    const indisponivel = !!alvo && alvo.definition.disponivel === false;
    const atendido = !inexistente && !indisponivel && atual >= exigido;
    if (!atendido) {
      mensagens.push(inexistente
        ? `"${elemento.name}" exige ${pre.kind}:${pre.key} (elemento inexistente nas regras)`
        : indisponivel
          ? `O pré-requisito ${nome} está desativado nas regras da campanha`
          : `Você precisa de ${nome} nível ${exigido}. Seu nível atual é ${atual}.`);
    }
    return { kind: pre.kind, key: pre.key, nome, minLevel: exigido, nivelAtual: atual, atendido, inexistente, indisponivel };
  });

  return { ok: mensagens.length === 0, elemento, requisitos, mensagens };
}

export interface ErroRegra {
  campoId?: string;
  /** Todos os campos que contribuíram para uma mensagem agregada. */
  campoIds?: string[];
  codigo: string;
  mensagem: string;
}

/**
 * Estrutura efetiva para cálculo de pontos: campos vinculados a elementos
 * da biblioteca (campo.regra) herdam custo/limites do elemento.
 */
export function estruturaComCustosDeElementos(estrutura: EstruturaFicha, regras: RegrasCampanha, bonusIndividual = 0): EstruturaFicha {
  return {
    ...estrutura,
    pontos: pontosEfetivos(estrutura, regras, bonusIndividual),
    secoes: estrutura.secoes.map((s) => ({
      ...s,
      campos: s.campos.map((campo) => {
        if (!campo.regra) return campo;
        const el = regras.elementos.get(CHAVE(campo.regra.kind, campo.regra.key));
        if (!el) return campo;
        const def = el.definition;
        return {
          ...campo,
          custoPontos: def.custoPontos ?? campo.custoPontos,
          custoProgressivo: def.custoProgressivo?.length ? def.custoProgressivo : campo.custoProgressivo,
          reservaPontos: def.reservaPontos ?? campo.reservaPontos,
          minimo: def.minimo ?? campo.minimo,
          maximo: def.maximo ?? campo.maximo,
        };
      }),
    })),
  };
}

const TIPOS_SELECAO = new Set(["selecao_unica", "selecao_multipla", "selecao_nivel", "lista", "tabela", "checkbox"]);

/**
 * Custos de elementos escolhidos via campos de seleção/lista
 * (vantagens, defeitos, poderes...) — calcularPontos só vê campos
 * numéricos. Retorna Map poolId → custo total. Deduplica por elemento.
 */
export function custosSelecao(
  estrutura: EstruturaFicha,
  dados: Record<string, unknown>,
  regras: RegrasCampanha
): { custos: Map<string, number>; erros: string[] } {
  const custoPorPool = new Map<string, number>();
  const erros: string[] = [];
  const escolhas = extrairEscolhas(estrutura, dados, regras);
  const nivelPorElemento = new Map<string, { level: number; campoId: string; campo: CampoDef }>();
  for (const e of escolhas) {
    if (!e.elemento || !e.selecionado || !TIPOS_SELECAO.has(e.campo.tipo)) continue;
    const chave = CHAVE(e.elemento.kind, e.elemento.key);
    const atual = nivelPorElemento.get(chave);
    if (!atual || e.level > atual.level) nivelPorElemento.set(chave, { level: e.level, campoId: e.campoId, campo: e.campo });
  }
  for (const [chave, info] of nivelPorElemento) {
    const el = regras.elementos.get(chave)!;
    const def = el.definition;
    let custo = 0;
    const formulaCusto = def.formulas?.custo;
    if (formulaCusto) {
      // Custo calculado por fórmula (spec: custos condicionais)
      try {
        custo = Number(avaliarFormula(formulaCusto, dados, estrutura)) || 0;
      } catch {
        erros.push(`Fórmula de custo inválida em "${el.name}"`);
        continue;
      }
    } else if (def.niveis?.length) {
      // Níveis graduados: custo incremental de cada nível até o nível
      // escolhido (niveis[i].custo; fallback custoPontos do elemento).
      // Custos negativos concedem pontos (ex.: defeito = bônus).
      for (let i = 0; i < Math.min(info.level, def.niveis.length); i++) {
        custo += def.niveis[i].custo ?? def.custoPontos ?? 0;
      }
    } else if (def.custoPontos !== undefined) custo = def.custoPontos * info.level;
    else if (def.custoProgressivo?.length) {
      for (let i = 0; i < Math.min(info.level, def.custoProgressivo.length); i++) custo += def.custoProgressivo[i];
    }
    if (custo === 0) continue;
    const poolId = def.reservaPontos ?? "principal";
    custoPorPool.set(poolId, (custoPorPool.get(poolId) ?? 0) + custo);
  }
  return { custos: custoPorPool, erros };
}

/** Aplica custosSelecao sobre um ResultadoPontos já calculado. */
export function aplicarCustosSelecao(
  pontos: ReturnType<typeof calcularPontos>,
  estrutura: EstruturaFicha,
  dados: Record<string, unknown>,
  regras: RegrasCampanha
): ReturnType<typeof calcularPontos> {
  if (!pontos.habilitado) return pontos;
  const { custos, erros } = custosSelecao(estrutura, dados, regras);
  for (const erro of erros) pontos.erros.push(erro);
  for (const [poolId, custo] of custos) {
    let pool = pontos.pools.find((p) => p.id === poolId);
    if (!pool) {
      const declarado = regras.config.pontos.pools.find((p) => p.id === poolId);
      pool = { id: poolId, nome: declarado?.nome ?? poolId, disponiveis: declarado?.pontos ?? 0, gastos: 0, saldo: 0 };
      pontos.pools.push(pool);
    }
    pool.gastos += custo;
    pool.saldo = pool.disponiveis - pool.gastos;
    if (pool.saldo < 0 && !pontos.erros.includes(`Pool "${pool.nome}": pontos insuficientes (saldo ${pool.saldo})`)) {
      pontos.erros.push(`Pool "${pool.nome}": pontos insuficientes (saldo ${pool.saldo})`);
    }
  }
  return pontos;
}

/**
 * Transferência entre reservas (spec §5.3 / ajuste final).
 *
 * - `transferivelEntreReservas` desligado → reservas totalmente isoladas.
 * - Ligado → só é possível transferir ao longo das arestas configuradas
 *   em `config.transferencias` ({origem → destino, limite?}).
 * - Pools com déficit são cobertos por pools com superávit via BFS nas
 *   arestas autorizadas; cada ponto é movido uma única vez, nunca gera
 *   saldo negativo na origem e respeita `limite` por aresta.
 * - Registra `cedidos`/`recebidos` por pool e a lista de transferências.
 */
export function aplicarTransferencias(
  pontos: ReturnType<typeof calcularPontos>,
  regras: RegrasCampanha
): ReturnType<typeof calcularPontos> {
  if (!pontos.habilitado || !regras.config.transferivelEntreReservas) return pontos;

  const arestas = regras.config.transferencias;
  if (!arestas.length) return pontos;

  const adj = new Map<string, { destino: string; limite?: number }[]>();
  for (const a of arestas) {
    const lista = adj.get(a.origem) ?? [];
    lista.push({ destino: a.destino, limite: a.limite });
    adj.set(a.origem, lista);
  }

  const saldoDe = new Map(pontos.pools.map((p) => [p.id, p.saldo]));
  const transferencias: { de: string; para: string; pontos: number }[] = [];
  const cedidos = new Map<string, number>();
  const recebidos = new Map<string, number>();
  const usoAresta = new Map<string, number>(); // "origem>destino" -> pontos usados

  // Para cada pool deficitário, busca fontes com superávit alcançáveis
  for (const deficit of pontos.pools.filter((p) => (saldoDe.get(p.id) ?? 0) < 0)) {
    let falta = -(saldoDe.get(deficit.id) ?? 0);
    // BFS a partir do déficit "de trás para frente" não funciona com arestas
    // dirigidas; iteramos fontes com superávit e testamos caminho até o déficit.
    for (const fonte of pontos.pools) {
      if (falta <= 0) break;
      const disponivel = saldoDe.get(fonte.id) ?? 0;
      if (disponivel <= 0 || fonte.id === deficit.id) continue;
      // Caminho fonte → ... → déficit (arestas dirigidas)
      const caminho = bfs(adj, fonte.id, deficit.id);
      if (!caminho) continue;
      let restante = Math.min(disponivel, falta);
      for (const [origem, destino] of caminho) {
        if (restante <= 0) break;
        const arestaKey = `${origem}>${destino}`;
        const aresta = arestas.find((a) => a.origem === origem && a.destino === destino);
        const jaUsado = usoAresta.get(arestaKey) ?? 0;
        const teto = aresta?.limite !== undefined ? aresta.limite - jaUsado : Infinity;
        const mover = Math.min(restante, teto, saldoDe.get(origem)!);
        if (mover <= 0) continue;
        saldoDe.set(origem, saldoDe.get(origem)! - mover);
        saldoDe.set(destino, saldoDe.get(destino)! + mover);
        usoAresta.set(arestaKey, jaUsado + mover);
        cedidos.set(origem, (cedidos.get(origem) ?? 0) + mover);
        recebidos.set(destino, (recebidos.get(destino) ?? 0) + mover);
        transferencias.push({ de: origem, para: destino, pontos: mover });
        restante -= mover;
        falta -= mover;
      }
    }
  }

  for (const pool of pontos.pools) {
    pool.saldo = saldoDe.get(pool.id) ?? pool.saldo;
    pool.cedidos = cedidos.get(pool.id) ?? 0;
    pool.recebidos = recebidos.get(pool.id) ?? 0;
  }
  pontos.transferencias = transferencias;

  // Recalcula erros de saldo após transferências
  pontos.erros = pontos.erros.filter((e) => !e.startsWith("Pool \""));
  for (const pool of pontos.pools) {
    if (pool.saldo < 0) pontos.erros.push(`Pool "${pool.nome}": pontos insuficientes (saldo ${pool.saldo})`);
  }
  return pontos;
}

/** BFS em arestas dirigidas origem→destino. Retorna caminho como pares [de,para]. */
function bfs(
  adj: Map<string, { destino: string; limite?: number }[]>,
  origem: string,
  destino: string
): [string, string][] | null {
  if (origem === destino) return [];
  const fila: [string, [string, string][]][] = [[origem, []]];
  const visitados = new Set([origem]);
  while (fila.length) {
    const [atual, caminho] = fila.shift()!;
    for (const aresta of adj.get(atual) ?? []) {
      if (visitados.has(aresta.destino)) continue;
      const novoCaminho = [...caminho, [atual, aresta.destino] as [string, string]];
      if (aresta.destino === destino) return novoCaminho;
      visitados.add(aresta.destino);
      fila.push([aresta.destino, novoCaminho]);
    }
  }
  return null;
}

/**
 * Valida a ficha contra as regras da campanha:
 * pontos, pré-requisitos, dependências, exclusividades e obrigações.
 * Retorna erros claros; não decide aprovação (isso é do mestre — spec §9).
 */
export function validarRegras(
  estrutura: EstruturaFicha,
  dados: Record<string, unknown>,
  regras: RegrasCampanha,
  opcoes?: { pontosIniciais?: number; bonusPontos?: number }
): { ok: boolean; erros: ErroRegra[]; escolhas: Escolha[]; calculos: Record<string, number>; pontos: ReturnType<typeof calcularPontos> } {
  const erros: ErroRegra[] = [];
  const escolhas = extrairEscolhas(estrutura, dados, regras);

  // Mapa de escolhas por elemento (kind:key) — fica o maior nível encontrado
  const nivelPorElemento = new Map<string, { level: number; campoId: string }>();
  for (const e of escolhas) {
    if (!e.elemento || !e.selecionado) continue;
    const chave = CHAVE(e.elemento.kind, e.elemento.key);
    const atual = nivelPorElemento.get(chave);
    if (!atual || e.level > atual.level) nivelPorElemento.set(chave, { level: e.level, campoId: e.campoId });
  }

  const nivelDe = (kind: string, key: string) => nivelPorElemento.get(CHAVE(kind, key))?.level ?? 0;

  // 0) Fórmulas personalizadas dos elementos (parser seguro; sem eval).
  // "minimo"/"maximo" calculam limites; "requisito" deve ser ≠0;
  // "custo" é usado no cálculo de pontos de seleções; demais viram cálculos.
  const limitesFormula = new Map<string, { minimo?: number; maximo?: number }>();
  const calculos: Record<string, number> = {};
  const camposIds = mapaCampos(estrutura);
  for (const [chave, info] of nivelPorElemento) {
    const el = regras.elementos.get(chave)!;
    const formulas = el.definition.formulas ?? {};
    const lim: { minimo?: number; maximo?: number } = {};
    for (const [nome, expr] of Object.entries(formulas)) {
      for (const ref of referenciasFormula(expr)) {
        if (camposIds.size > 0 && !camposIds.has(ref)) {
          erros.push({ campoId: info.campoId, codigo: "formula_referencia", mensagem: `"${el.name}": fórmula "${nome}" usa campo inexistente "${ref}"` });
        }
      }
      let valor: number;
      try {
        valor = Number(avaliarFormula(expr, dados, estrutura));
      } catch {
        erros.push({ campoId: info.campoId, codigo: "formula_invalida", mensagem: `"${el.name}": fórmula "${nome}" é inválida` });
        continue;
      }
      if (!Number.isFinite(valor)) {
        erros.push({ campoId: info.campoId, codigo: "formula_invalida", mensagem: `"${el.name}": fórmula "${nome}" retornou valor inválido` });
        continue;
      }
      calculos[`${el.kind}:${el.key}.${nome}`] = valor;
      if (nome === "minimo") lim.minimo = valor;
      else if (nome === "maximo") lim.maximo = valor;
      else if (nome === "requisito" && valor === 0) {
        erros.push({ campoId: info.campoId, codigo: "requisito_formula", mensagem: `"${el.name}" não atende ao requisito calculado pela fórmula` });
      }
    }
    if (lim.minimo !== undefined || lim.maximo !== undefined) limitesFormula.set(chave, lim);
  }

  // 0b) Limitações condicionais de teto (Issue #122): cada elemento
  // SELECIONADO impõe `maximo` ao elemento alvo kind:key — vale entre
  // tipos diferentes e independe do campo onde a escolha foi gravada
  // (nível vem de nivelPorElemento, alimentado por extrairEscolhas).
  // Múltiplos limitadores sobre o mesmo alvo: fica o MENOR teto e o
  // nome do limitador que o impõe (para a mensagem de erro).
  const tetoLimitacao = new Map<string, { maximo: number; limitador: string; campoId: string }>();
  for (const [chave, info] of nivelPorElemento) {
    const el = regras.elementos.get(chave)!;
    for (const lim of el.definition.limitacoes ?? []) {
      if (typeof lim.maximo !== "number" || !Number.isFinite(lim.maximo)) continue;
      const alvo = CHAVE(lim.kind, lim.key);
      const atual = tetoLimitacao.get(alvo);
      if (!atual || lim.maximo < atual.maximo) {
        tetoLimitacao.set(alvo, { maximo: lim.maximo, limitador: el.name, campoId: info.campoId });
      }
    }
  }

  // 1) Elementos indisponíveis ou fora dos limites
  for (const e of escolhas) {
    if (!e.selecionado || !e.elemento) {
      if (e.campo.regraKind && e.selecionado && !e.elemento) {
        erros.push({ campoId: e.campoId, codigo: "elemento_inexistente", mensagem: `Elemento desconhecido selecionado em "${e.campo.label}"` });
      }
      continue;
    }
    const def = e.elemento.definition;
    const chaveEl = CHAVE(e.elemento.kind, e.elemento.key);
    const lim = limitesFormula.get(chaveEl);
    const minimo = lim?.minimo ?? def.minimo;
    // Teto base: menor entre máximo declarado, fórmula e nº de níveis.
    const tetos = [lim?.maximo, def.maximo, def.niveis?.length ? def.niveis.length : undefined]
      .filter((v): v is number => v !== undefined);
    const maximoBase = tetos.length ? Math.min(...tetos) : undefined;
    // Limitação condicional ativa: teto efetivo é o menor entre o teto
    // base e o `maximo` imposto por elemento(s) selecionado(s).
    const limCond = tetoLimitacao.get(chaveEl);
    const maximo = [maximoBase, limCond?.maximo]
      .filter((v): v is number => v !== undefined)
      .reduce<number | undefined>((acc, v) => (acc === undefined ? v : Math.min(acc, v)), undefined);
    if (!def.disponivel) {
      erros.push({ campoId: e.campoId, codigo: "indisponivel", mensagem: `"${e.elemento.name}" está desativado nesta campanha` });
    }
    if (minimo !== undefined && e.level < minimo && e.level > 0) {
      erros.push({ campoId: e.campoId, codigo: "abaixo_minimo", mensagem: `"${e.elemento.name}" exige nível mínimo ${minimo}` });
    }
    if (maximo !== undefined && e.level > maximo) {
      // Se a limitação condicional é o teto que está sendo violado
      // (menor ou empatado com o teto base), a mensagem aponta o
      // limitador — ex.: "Manipulação" está limitada a nível 2 por "Sorte".
      if (limCond && limCond.maximo <= (maximoBase ?? Infinity)) {
        erros.push({
          campoIds: [...new Set([e.campoId, limCond.campoId])],
          codigo: "limitacao",
          mensagem: `"${e.elemento.name}" está limitada a nível ${limCond.maximo} por "${limCond.limitador}"`,
        });
      } else {
        erros.push({ campoId: e.campoId, codigo: "acima_maximo", mensagem: `"${e.elemento.name}" permite no máximo nível ${maximo}` });
      }
    }
  }

  // 2) Pré-requisitos e dependências
  for (const [chave, info] of nivelPorElemento) {
    const [kind, key] = chave.split(/:(.*)/s);
    const el = regras.elementos.get(chave)!;
    const def = el.definition;
    for (const pre of def.prerequisitos) {
      const nivel = nivelDe(pre.kind, pre.key);
      const exigido = pre.minLevel ?? 1;
      if (nivel < exigido) {
        const alvo = regras.elementos.get(CHAVE(pre.kind, pre.key));
        erros.push({
          campoId: info.campoId,
          codigo: "pre_requisito",
          mensagem: `"${el.name}" exige ${alvo?.name ?? `${pre.kind}:${pre.key}`} nível ${exigido} (atual: ${nivel})`,
        });
      }
    }
    for (const dep of def.dependencias) {
      if (nivelDe(dep.kind, dep.key) < 1) {
        const alvo = regras.elementos.get(CHAVE(dep.kind, dep.key));
        erros.push({
          campoId: info.campoId,
          codigo: "dependencia",
          mensagem: `"${el.name}" depende de ${alvo?.name ?? `${dep.kind}:${dep.key}`}`,
        });
      }
    }
  }

  // 3) Exclusividades: múltiplos grupos por elemento (legado
  // grupoExclusividade + gruposExclusividade) e lista de incompatíveis.
  // Grupo é escopado por kind para não gerar falso conflito entre tipos.
  const porGrupo = new Map<string, { el: ElementoRegra; campoId: string; grupo: string }[]>();
  for (const [chave, info] of nivelPorElemento) {
    const el = regras.elementos.get(chave)!;
    const grupos = [
      el.definition.grupoExclusividade,
      ...(el.definition.gruposExclusividade ?? []),
    ].filter((g): g is string => !!g);
    for (const g of new Set(grupos)) {
      const gk = `${el.kind}:${g}`;
      const lista = porGrupo.get(gk) ?? [];
      lista.push({ el, campoId: info.campoId, grupo: g });
      porGrupo.set(gk, lista);
    }
    for (const outro of el.definition.exclusivos) {
      const chaveAlvo = outro.includes(":") ? outro : CHAVE(el.kind, outro);
      const selecaoAlvo = nivelPorElemento.get(chaveAlvo);
      if (selecaoAlvo && selecaoAlvo.level > 0) {
        const alvo = regras.elementos.get(chaveAlvo);
        erros.push({
          campoId: info.campoId,
          campoIds: [...new Set([info.campoId, selecaoAlvo.campoId])],
          codigo: "exclusividade",
          mensagem: `"${el.name}" é incompatível com "${alvo?.name ?? outro}"`,
        });
      }
    }
  }
  for (const lista of porGrupo.values()) {
    const unicos = new Map(lista.map((x) => [x.el.key, x]));
    if (unicos.size > 1) {
      erros.push({
        campoIds: [...new Set([...unicos.values()].map((x) => x.campoId))],
        codigo: "exclusividade",
        mensagem: `Grupo "${lista[0].grupo}": apenas um pode ser escolhido (${[...unicos.values()].map((x) => x.el.name).join(", ")})`,
      });
    }
  }

  // 4) Obrigações (ex.: poder exige defeito associado — spec §6).
  // Vincula o erro ao campo que selecionou o elemento: a projeção da ficha
  // usa campoId para não revelar obrigações de elementos em campos privados.
  for (const [chave, info] of nivelPorElemento) {
    const el = regras.elementos.get(chave)!;
    for (const obrig of el.definition.obrigatorios) {
      const [okind, okey] = obrig.includes(":") ? obrig.split(/:(.*)/s) : [el.kind, obrig];
      if (nivelDe(okind, okey) < 1) {
        const alvo = regras.elementos.get(obrig.includes(":") ? obrig : CHAVE(el.kind, obrig));
        erros.push({
          campoId: info.campoId,
          codigo: "obrigatorio_pendente",
          mensagem: `"${el.name}" exige a escolha de ${alvo?.name ?? obrig}`,
        });
      }
    }
  }

  // 4b) Poderes × Defeitos (config.poderes): limites de poderes/defeitos e
  // regra "poder exige defeito". Conta elementos distintos por kind.
  const cfgPoderes = regras.config.poderes;
  if (cfgPoderes) {
    const porKindSel = new Map<string, { campoId: string; level: number }[]>();
    for (const [chave, info] of nivelPorElemento) {
      const kind = chave.split(":")[0];
      if (kind !== "poder" && kind !== "defeito") continue;
      const lista = porKindSel.get(kind) ?? [];
      lista.push(info);
      porKindSel.set(kind, lista);
    }
    const poderes = porKindSel.get("poder") ?? [];
    const defeitos = porKindSel.get("defeito") ?? [];
    if (cfgPoderes.exigirDefeito && poderes.length > 0 && defeitos.length === 0) {
      erros.push({
        campoIds: [...new Set(poderes.map((p) => p.campoId))],
        codigo: "poder_sem_defeito",
        mensagem: "Poderes exigem ao menos 1 defeito como contrapartida — escolha um defeito para liberar o poder",
      });
    }
    if (cfgPoderes.limitePoderes != null && poderes.length > cfgPoderes.limitePoderes) {
      erros.push({
        campoIds: [...new Set(poderes.map((p) => p.campoId))],
        codigo: "limite_poderes",
        mensagem: `Limite de poderes excedido: máximo de ${cfgPoderes.limitePoderes} (escolhidos: ${poderes.length})`,
      });
    }
    if (cfgPoderes.limiteDefeitos != null && defeitos.length > cfgPoderes.limiteDefeitos) {
      erros.push({
        campoIds: [...new Set(defeitos.map((p) => p.campoId))],
        codigo: "limite_defeitos",
        mensagem: `Limite de defeitos excedido: máximo de ${cfgPoderes.limiteDefeitos} (escolhidos: ${defeitos.length})`,
      });
    }
  }

  // 5) Pontos — estrutura efetiva (custos de elementos) + custos de seleção
  //    + transferências entre reservas quando configuradas (spec §5.3)
  const estruturaEfetiva = estruturaComCustosDeElementos(estrutura, regras, opcoes?.bonusPontos ?? 0);
  // Simulador da prévia do editor: orçamento fictício substitui o saldo
  // inicial do pool padrão (reservas declaradas mantêm seus pontos).
  if (opcoes?.pontosIniciais !== undefined) {
    estruturaEfetiva.pontos = { ...estruturaEfetiva.pontos, pontosIniciais: opcoes.pontosIniciais };
  }
  const pontos = aplicarTransferencias(
    aplicarCustosSelecao(calcularPontos(estruturaEfetiva, dados), estrutura, dados, regras),
    regras
  );
  if (pontos.habilitado) {
    const camposSelecionados = [...new Set(escolhas
      .filter((escolha) => escolha.selecionado && escolha.elemento)
      .map((escolha) => escolha.campoId))];
    for (const erro of pontos.erros) {
      erros.push({ campoIds: camposSelecionados, codigo: "pontos", mensagem: erro });
    }
  }

  // Dedup por mensagem
  const vistos = new Set<string>();
  const unicos = erros.filter((e) => (vistos.has(e.mensagem) ? false : (vistos.add(e.mensagem), true)));
  return { ok: unicos.length === 0, erros: unicos, escolhas, calculos, pontos };
}

// ---------- Config efetiva para resposta de ficha ----------

export function pontosParaFicha(estrutura: EstruturaFicha, regras: RegrasCampanha, bonusIndividual = 0) {
  return pontosEfetivos(estrutura, regras, bonusIndividual);
}

// Re-export para uso em rotas
export { calcularPontos };

// ---------- Pré-requisitos de elementos fora da ficha (patrimônio) ----------

export interface ResultadoPrereq {
  ok: boolean;
  elemento: ElementoRegra | null;
  erros: { codigo: string; mensagem: string }[];
  /** nível atual de cada pré-requisito (kind:key → nível) para a UI */
  niveis: Record<string, number>;
}

/**
 * Verifica se a ficha do personagem atende aos `definition.prerequisitos`
 * de um elemento do Acervo (ex.: item/veiculo do patrimônio). Reutiliza
 * `extrairEscolhas` — a mesma fonte de verdade da validação da ficha.
 * Nível ausente = 0; pré-requisito que não existe no catálogo NUNCA é
 * considerado cumprido.
 */
export function verificarPrerequisitosElemento(
  estrutura: EstruturaFicha,
  dados: Record<string, unknown>,
  regras: RegrasCampanha,
  kind: string,
  key: string,
): ResultadoPrereq {
  // Delega ao caminho canônico (avaliarPrerequisitosAquisicao).
  const r = avaliarPrerequisitosAquisicao(estrutura, dados, regras, kind, key);
  const niveis: Record<string, number> = {};
  for (const q of r.requisitos) niveis[CHAVE(q.kind, q.key)] = q.nivelAtual;
  if (!r.elemento) {
    return { ok: false, elemento: null, erros: [{ codigo: "elemento_inexistente", mensagem: `Elemento ${kind}:${key} não existe nas regras da campanha` }], niveis };
  }
  const erros: ResultadoPrereq["erros"] = [];
  if (r.elemento.definition.disponivel === false) {
    erros.push({ codigo: "indisponivel", mensagem: `"${r.elemento.name}" está desativado nesta campanha` });
  }
  for (const q of r.requisitos.filter((x) => !x.atendido)) {
    erros.push(q.inexistente
      ? { codigo: "pre_requisito_inexistente", mensagem: `"${r.elemento!.name}" exige ${q.kind}:${q.key} (elemento inexistente nas regras)` }
      : q.indisponivel
        ? { codigo: "pre_requisito_indisponivel", mensagem: `"${r.elemento!.name}" exige ${q.nome}, mas esse pré-requisito está desativado` }
        : { codigo: "pre_requisito", mensagem: `"${r.elemento!.name}" exige ${q.nome} nível ${q.minLevel} (atual: ${q.nivelAtual})` });
  }
  return { ok: erros.length === 0, elemento: r.elemento, erros, niveis };
}
