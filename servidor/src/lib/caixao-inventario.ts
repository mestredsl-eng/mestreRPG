/**
 * Identidade protegida do caixão pessoal. Este módulo é deliberadamente
 * independente de necessidades, combate e rotas para evitar ciclos de import.
 */
export const CHAVE_VAMPIRO = "__vampiro";
export const CHAVE_CAIXAO_VAMPIRICO = "__caixaoVampirico";

type Objeto = Record<string, unknown>;
const objeto = (valor: unknown): Objeto | null =>
  valor !== null && typeof valor === "object" && !Array.isArray(valor)
    ? valor as Objeto
    : null;

/**
 * Uma peça continua protegida se o marcador reservado existir ou se a ficha
 * mantiver o vínculo canônico. O marcador é suficiente mesmo quando parcial:
 * metadata inconsistente não transforma o caixão em item comum consumível.
 */
export function ehItemCaixaoPessoal(
  characterData: unknown,
  item: { id: string; data: unknown },
): boolean {
  const dadosItem = objeto(item.data) ?? {};
  if (Object.prototype.hasOwnProperty.call(dadosItem, CHAVE_CAIXAO_VAMPIRICO)) return true;
  const dadosPersonagem = objeto(characterData) ?? {};
  const estado = objeto(dadosPersonagem[CHAVE_VAMPIRO]);
  return estado?.caixaoInventoryEntryId === item.id;
}
