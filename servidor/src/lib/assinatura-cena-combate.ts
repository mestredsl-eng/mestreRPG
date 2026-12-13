import { createHmac, timingSafeEqual } from "node:crypto";
import { jsonCanonico } from "./assinatura-xp.js";

/**
 * Prova transportável da declaração de cena C4.
 *
 * A declaração fica dentro de combatEncounters.data (que acompanha
 * export/import/snapshot). A chave é segredo da instalação e nunca entra
 * no pacote. Assim, um pacote só transporta uma decisão confiável quando
 * o destino compartilha a chave de origem; em outra instalação a prova
 * falha e o ataque deve permanecer bloqueado até nova declaração do Mestre.
 */
export type DeclaracaoCenaAssinavel = Record<string, unknown>;

function payload(
  campanhaIdOrigem: string,
  encounterId: string,
  declaracao: DeclaracaoCenaAssinavel,
): string {
  const { assinaturaProveniencia: _assinatura, ...semAssinatura } = declaracao;
  return jsonCanonico({
    versao: 1,
    campanhaIdOrigem,
    encounterId,
    declaracao: semAssinatura,
  });
}

export function assinarDeclaracaoCenaCombate(
  chave: Buffer,
  campanhaIdOrigem: string,
  encounterId: string,
  declaracao: DeclaracaoCenaAssinavel,
): string {
  const prova = createHmac("sha256", chave)
    .update(payload(campanhaIdOrigem, encounterId, declaracao))
    .digest("hex");
  return `cena-v1.${prova}`;
}

export function verificarDeclaracaoCenaCombate(
  chave: Buffer,
  campanhaIdOrigem: string,
  encounterId: string,
  declaracao: DeclaracaoCenaAssinavel,
  assinatura: unknown,
): boolean {
  if (typeof assinatura !== "string" || !/^cena-v1\.[0-9a-f]{64}$/.test(assinatura)) return false;
  const esperado = Buffer.from(
    assinarDeclaracaoCenaCombate(chave, campanhaIdOrigem, encounterId, declaracao),
  );
  const recebido = Buffer.from(assinatura);
  return esperado.length === recebido.length && timingSafeEqual(esperado, recebido);
}
