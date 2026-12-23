/**
 * Identidade reservada de Cain.
 *
 * A fonte autoritativa da unicidade é campaign_cain_identities; este
 * marcador protegido via servidor permite que regras puras (HP e projeções)
 * reconheçam a ficha sem consultar o banco. Nunca inferir Cain por nome,
 * tier, geração ou texto livre.
 */
export const CHAVE_CAIN = "__cain";
export const HP_MINIMO_CAIN = 501;

export interface MarcadorCain {
  versao: 1;
  campaignId: string;
  registradoEm: string;
}

export function lerMarcadorCain(data: unknown): MarcadorCain | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const raw = (data as Record<string, unknown>)[CHAVE_CAIN];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const marker = raw as Record<string, unknown>;
  if (marker.versao !== 1
    || typeof marker.campaignId !== "string" || !marker.campaignId.trim()
    || typeof marker.registradoEm !== "string"
    || !Number.isFinite(Date.parse(marker.registradoEm))
    || new Date(marker.registradoEm).toISOString() !== marker.registradoEm) return null;
  return {
    versao: 1,
    campaignId: marker.campaignId,
    registradoEm: marker.registradoEm,
  };
}

export function ehCain(data: unknown, campaignId?: string): boolean {
  const marker = lerMarcadorCain(data);
  return !!marker && (campaignId === undefined || marker.campaignId === campaignId);
}

export function marcarCain(
  data: Record<string, unknown>,
  opts: { campaignId: string; registradoEm: string },
): Record<string, unknown> {
  if (!opts.campaignId.trim() || !Number.isFinite(Date.parse(opts.registradoEm))
    || new Date(opts.registradoEm).toISOString() !== opts.registradoEm) {
    throw new Error("marcador_cain_invalido");
  }
  const existente = lerMarcadorCain(data);
  if (existente && existente.campaignId !== opts.campaignId) {
    throw new Error("cain_vinculado_a_outra_campanha");
  }
  return {
    ...data,
    [CHAVE_CAIN]: { versao: 1, campaignId: opts.campaignId, registradoEm: opts.registradoEm },
    __npcVisivel: { visivel: false },
    __npcDiretorio: { visivel: false },
  };
}

/** Remove metadado secreto de qualquer projeção que não seja Mestre. */
export function retirarCainDaProjecao(data: Record<string, unknown>): Record<string, unknown> {
  const projetado = { ...data };
  delete projetado[CHAVE_CAIN];
  return projetado;
}
