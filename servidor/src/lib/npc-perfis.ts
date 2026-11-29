// Catálogo versionado de perfis de geração de NPCs (#411) — o `perfil`
// do lote é uma CHAVE deste catálogo, nunca texto livre (Dono: perfil
// deve orientar a geração e ser reproduzível). `versao` entra na
// chaveItem do lote: mudar a geração de um perfil exige bump de versão,
// nunca reescrita silenciosa de lotes antigos.
export interface PerfilNpc {
  versao: number;
  descricao: string;
}

export const NPC_PERFIS: Record<string, PerfilNpc> = {
  cidadao: {
    versao: 1,
    descricao: "Cidadão comum — ficha genérica preenchida com padrões e mínimos do modelo",
  },
  comerciante: {
    versao: 1,
    descricao: "Comerciante — mesma base do cidadão; perfil reservado p/ matizes futuros",
  },
  autoridade: {
    versao: 1,
    descricao: "Servidor público — mesma base do cidadão; perfil reservado p/ matizes futuros",
  },
};

export function perfilConhecido(chave: string): PerfilNpc | null {
  return NPC_PERFIS[chave] ?? null;
}
