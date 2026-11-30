// Catálogo versionado de perfis de geração de NPCs (#411) — o `perfil`
// do lote é uma CHAVE deste catálogo, nunca texto livre (Dono blocker
// 6 + prescrição TG 7257258093 §2 + adjudicação TG 7257483934 §3).
// Seed v1 restrito aos perfis com gerador REAL de ficha significativa:
//   - cidadao: identidade + atributos distribuídos + genéricos;
//   - profissional: ênfase real de profissao:* + ofício (só se o
//     ruleset tiver os elementos — fail-closed).
// As demais chaves do contrato factory ficam em NPC_PERFIS_PLANEJADOS
// (documentação de roadmap, NÃO selecionáveis) até terem gerador real —
// `perfilConhecido` rejeita o que não é gerável (400 perfil_desconhecido).
// `versao` entra na chaveItem: ampliar o catálogo depois é seguro —
// perfis novos não invalidam lotes antigos.
//
// `preferencias` ordena candidatos por kind do ruleset ativo: o gerador
// sorteia via rng(seed,índice) entre os elementos reais — preferidos do
// perfil primeiro, demais como diversidade. Nunca cria atributo/perícia
// nem valor fixo inventado.
export interface PreferenciaPerfil {
  kind: string;          // TipoRegra (profissao, conhecimento, pericia…)
  chaves: string[];      // keys candidatas, em ordem de preferência
}

export interface PerfilNpc {
  versao: number;
  descricao: string;
  preferencias: PreferenciaPerfil[];
  ocupacoes: string[];   // pool de ocupações para textos de identidade
  // Diretório público de habitantes (TG 7272581748 §3): opt-out —
  // true = NPCs do perfil nascem visíveis no diretório (habitante comum
  // é dado público do mundo); perfis sensíveis futuros definem false.
  diretorioPublico: boolean;
}

const OCUPACOES_CIDADAO = [
  "trabalhador comum", "dono de pequeno comércio", "funcionário de repartição",
  "autônomo", "estudante adulto", "aposentado ativo", "do lar", "biscateiro",
];

const OCUPACOES_PROFISSIONAL = [
  "contador", "administrador", "programador", "engenheiro", "advogado",
  "consultor", "analista", "professor universitário",
];

export const NPC_PERFIS: Record<string, PerfilNpc> = {
  cidadao: {
    versao: 1,
    descricao: "Cidadão comum — identidade + atributos distribuídos + genéricos do ruleset",
    preferencias: [],
    ocupacoes: OCUPACOES_CIDADAO,
    diretorioPublico: true,
  },
  profissional: {
    versao: 1,
    descricao: "Profissional liberal — ênfase real de profissao:* e conhecimento do ofício",
    preferencias: [
      { kind: "profissao", chaves: ["contador", "administrador", "programador", "engenheiro", "advogado"] },
      { kind: "conhecimento", chaves: ["informatica", "matematica", "direito", "gestao"] },
    ],
    ocupacoes: OCUPACOES_PROFISSIONAL,
    diretorioPublico: true,
  },
};

/** Chaves do contrato factory SEM gerador real ainda — roadmap
 *  documentado, nunca selecionáveis (perfilConhecido as ignora). */
export const NPC_PERFIS_PLANEJADOS = [
  "comerciante", "funcionario_orgao", "agente_seguranca", "morador",
  "antagonista", "figura_publica",
] as const;

export function perfilConhecido(chave: string): PerfilNpc | null {
  return NPC_PERFIS[chave] ?? null;
}
