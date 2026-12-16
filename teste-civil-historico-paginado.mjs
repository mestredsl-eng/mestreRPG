#!/usr/bin/env node
// Regressão estática: o histórico civil usa o cursor já fornecido pelo servidor
// tanto no módulo Registro Civil quanto no detalhe de Órgãos.
import { readFileSync } from "node:fs";

const api = readFileSync("site/src/api.ts", "utf8");
const civil = readFileSync("site/src/paginas/Civil.tsx", "utf8");
const orgaos = readFileSync("site/src/paginas/Orgaos.tsx", "utf8");
const route = readFileSync("servidor/src/routes/civil.ts", "utf8");

const checks = [
  ["servidor ordena eventos por data e ID desc", /orderBy\(desc\(civilRegistryEvents\.createdAt\), desc\(civilRegistryEvents\.id\)\)/.test(route)],
  ["servidor usa LIMIT + 1 e gera cursor seguinte", route.includes(".limit(limite + 1)") && route.includes("proximoCursor = rows.length > limite")],
  ["API aceita limite e cursor e devolve proximoCursor", api.includes("limite?: number; cursor?: string") && api.includes("proximoCursor: string | null")],
  ["Registro Civil abre histórico com 50 eventos", civil.includes("api.civilEventos(campaignId, { characterId, limite: 50 })")],
  ["Registro Civil envia cursor ao carregar mais", civil.includes("characterId, limite: 50, cursor")],
  ["Registro Civil deduplica eventos por ID", civil.includes("new Set(base.map((evento) => evento.id))")],
  ["Registro Civil invalida respostas após troca de personagem/campanha", civil.includes("geracao !== eventosGeracaoRef.current") && civil.includes("[campaignId, characterId]")],
  ["Registro Civil exibe continuação quando existe cursor", civil.includes("eventosCursor &&") && civil.includes("Carregar mais eventos")],
  ["Registro Civil impede duas cargas iniciais/retry concorrentes", civil.includes("if (eventosCarregandoRef.current) return;") && civil.includes("eventosCarregandoRef.current = false;")],
  ["Registro Civil impede clique duplo ao carregar mais", civil.includes("eventosMaisCarregandoRef.current")],

  ["Detalhe do Órgão abre histórico com 50 eventos", orgaos.includes("api.civilEventos(campaignId, { organId: orgaoId, limite: 50 })")],
  ["Detalhe do Órgão envia cursor ao carregar mais", orgaos.includes("organId: orgaoId, limite: 50, cursor")],
  ["Detalhe do Órgão deduplica eventos por ID", orgaos.includes("new Set(base.map((evento) => evento.id))")],
  ["Detalhe do Órgão invalida respostas após troca de órgão/campanha", orgaos.includes("geracao !== eventosGeracaoRef.current") && orgaos.includes("[campaignId, orgaoId]")],
  ["Detalhe do Órgão exibe continuação quando existe cursor", orgaos.includes("eventosCursor &&") && orgaos.includes("Carregar mais eventos")],
  ["Detalhe do Órgão impede duas cargas iniciais/retry concorrentes", orgaos.includes("if (eventosCarregandoRef.current) return;") && orgaos.includes("eventosCarregandoRef.current = false;")],
  ["Detalhe do Órgão impede clique duplo ao carregar mais", orgaos.includes("eventosMaisCarregandoRef.current")],

];

let falhas = 0;
for (const [nome, ok] of checks) {
  if (ok) console.log("  ok", nome);
  else { console.log("  FALHOU", nome); falhas++; }
}
console.log(`Histórico civil paginado: ${checks.length - falhas} aprovadas; ${falhas} falhas.`);
if (falhas) process.exitCode = 1;
