// Catálogo versionado de perfis de geração de NPCs (#411) — o `perfil`
// do lote é uma CHAVE deste catálogo, nunca texto livre (Dono blocker
// 6 + prescrição TG 7257258093 §2). Seed v1 = as 8 chaves do contrato
// factory; `versao` entra na chaveItem: mudar a geração de um perfil
// exige bump de versão, nunca reescrita silenciosa de lotes antigos.
//
// Cada perfil define SOMENTE distribuição: `preferencias` ordena
// candidatos por kind do ruleset ativo — o gerador usa a primeira
// chave candidata que EXISTIR no ruleset (fail-closed: ausente →
// primeiro elemento da biblioteca). Nunca cria atributo/perícia nem
// valor fixo inventado.
export interface PreferenciaPerfil {
  kind: string;          // TipoRegra (profissao, conhecimento, pericia…)
  chaves: string[];      // keys candidatas, em ordem de preferência
}

export interface PerfilNpc {
  versao: number;
  descricao: string;
  preferencias: PreferenciaPerfil[];
}

export const NPC_PERFIS: Record<string, PerfilNpc> = {
  cidadao: {
    versao: 1,
    descricao: "Cidadão comum — ficha genérica com padrões e mínimos do modelo",
    preferencias: [],
  },
  profissional: {
    versao: 1,
    descricao: "Profissional liberal — ênfase em profissões e conhecimentos técnicos",
    preferencias: [
      { kind: "profissao", chaves: ["contador", "administrador", "programador", "engenheiro", "advogado"] },
      { kind: "conhecimento", chaves: ["informatica", "matematica", "direito", "gestao"] },
    ],
  },
  comerciante: {
    versao: 1,
    descricao: "Comerciante — ênfase em profissão comercial e conhecimentos de gestão",
    preferencias: [
      { kind: "profissao", chaves: ["comerciante", "empresario", "administrador"] },
      { kind: "conhecimento", chaves: ["gestao", "vendas", "contabilidade", "economia"] },
    ],
  },
  funcionario_orgao: {
    versao: 1,
    descricao: "Funcionário de órgão público — ênfase administrativa",
    preferencias: [
      { kind: "profissao", chaves: ["administrador", "contador", "advogado"] },
      { kind: "conhecimento", chaves: ["gestao", "direito", "administracao_publica"] },
    ],
  },
  agente_seguranca: {
    versao: 1,
    descricao: "Agente de segurança — ênfase em segurança e investigação",
    preferencias: [
      { kind: "profissao", chaves: ["policial", "investigador"] },
      { kind: "conhecimento", chaves: ["criminologia", "investigacao", "direito"] },
    ],
  },
  morador: {
    versao: 1,
    descricao: "Morador — ficha genérica de população (sem ênfase ocupacional)",
    preferencias: [],
  },
  antagonista: {
    versao: 1,
    descricao: "Figura hostil — ênfase em investigação/criminalidade quando o ruleset tiver",
    preferencias: [
      { kind: "profissao", chaves: ["investigador"] },
      { kind: "conhecimento", chaves: ["criminologia", "investigacao"] },
    ],
  },
  figura_publica: {
    versao: 1,
    descricao: "Figura pública — ênfase em direito, gestão e comunicação",
    preferencias: [
      { kind: "profissao", chaves: ["advogado", "administrador", "empresario"] },
      { kind: "conhecimento", chaves: ["direito", "gestao", "comunicacao"] },
    ],
  },
};

export function perfilConhecido(chave: string): PerfilNpc | null {
  return NPC_PERFIS[chave] ?? null;
}
