// Gate canônico D8 — profissão "jornalista" do ruleset ativo.
// Extraído de routes/internet-escrita.ts para reuso pelo serviço
// interno NPC (#411): mesma regra, fail-closed.
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { characters, sheetVersions } from "../db/schema.js";
import { estruturaFichaSchema } from "./ficha.js";
import { carregarRegrasSincrono, extrairEscolhas } from "./regras.js";

const db = getDb();

/** D8: `profissao:jornalista` é elemento do RULESET (kind='profissao',
 *  key='jornalista') resolvido pela estrutura publicada do personagem —
 *  nunca label/body do cliente. Fail-closed: ruleset ausente,
 *  estrutura inválida ou elemento removido ⇒ sem gate.
 *  Mestre publica independentemente (decisão C) — o bypass é do
 *  chamador, não desta função. `post_perfil` não exige. */
export async function ehJornalistaD8(cid: string, characterId: string): Promise<boolean> {
  return ehJornalistaD8ComFonte(db, cid, characterId);
}

/** Núcleo síncrono — `fonte` aceita db OU tx drizzle (mesmo padrão de
 *  carregarRegrasSincrono). Versão NaTx para o gate compartilhado
 *  validarGateNpcNaTx (#411 editorial, Dono P1-1): profissão e mandato
 *  revalidados DENTRO da tx de publicação — TOCTOU fechado. */
export function ehJornalistaD8NaTx(
  tx: Pick<typeof db, "select">, cid: string, characterId: string,
): boolean {
  return ehJornalistaD8ComFonte(tx, cid, characterId);
}

function ehJornalistaD8ComFonte(
  fonte: Pick<typeof db, "select">, cid: string, characterId: string,
): boolean {
  const [personagem] = fonte.select().from(characters)
    .where(and(eq(characters.id, characterId), eq(characters.campaignId, cid)))
    .limit(1).all();
  if (!personagem) return false;
  if (!personagem?.templateVersionId) return false;
  const [ver] = fonte.select().from(sheetVersions)
    .where(eq(sheetVersions.id, personagem.templateVersionId)).limit(1).all();
  const parse = ver ? estruturaFichaSchema.safeParse(ver.structure) : null;
  if (!parse?.success) return false;
  const regras = carregarRegrasSincrono(fonte, cid);
  if (!regras) return false;
  const dados = (personagem.data ?? {}) as Record<string, unknown>;
  return extrairEscolhas(parse.data, dados, regras).some(
    (e) => e.selecionado && e.elemento?.kind === "profissao" && e.elemento.key === "jornalista",
  );
}
