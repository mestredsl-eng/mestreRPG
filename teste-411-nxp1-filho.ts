// Sonda FILHO — N-XP-1 (#567): resumirContribuicaoCombate.
// Vetores adversariais além da suíte node:test do PAI:
// roda via `npx tsx` contra a fonte (não o dist).
import assert from "node:assert/strict";
import { resumirContribuicaoCombate } from "./servidor/src/lib/xp-contribuicao-combate.js";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };

const participantes = [
  { atorId: "mem-j1", nome: "J1", tipo: "jogador", refId: "mem-j1" },
  { atorId: "npc:boss", nome: "Boss", tipo: "npc", refId: "boss" },
];
const base = (over = {}) => ({
  requestId: "r1", hash: "h1", em: "2026-12-14T12:00:00.000Z", rodada: 1,
  atacante: { atorId: "mem-j1", nome: "J1", characterId: "char-j1" },
  alvo: { atorId: "npc:boss", nome: "Boss", characterId: "boss" },
  resultado: { sucesso: true, testes: [{ etapa: "luta", passou: true }], defesa: { teste: { passou: false }, esquivou: false }, dano: { final: 10 } },
  danoHp: { antes: 20, depois: 15, morte: false },
  ...over,
});

// 1) danoHp invertido (depois > antes) → efetivo 0, não negativo.
{
  const r = resumirContribuicaoCombate(participantes, [base({ danoHp: { antes: 5, depois: 9, morte: false } })]);
  const j = r.participantes.find(p => p.characterId === "char-j1");
  const b = r.participantes.find(p => p.characterId === "boss");
  t("1 danoHp invertido → danoAplicado/Recebido = 0", j?.danoAplicado === 0 && b?.danoRecebido === 0, JSON.stringify({ j: j?.danoAplicado, b: b?.danoRecebido }));
}
// 2) defesa.esquivou=true → esquivasBemSucedidas conta mesmo com teste passou=false?
{
  const r = resumirContribuicaoCombate(participantes, [base({ resultado: { sucesso: false, testes: [], defesa: { teste: { passou: false }, esquivou: true }, dano: { final: 0 } } })]);
  const b = r.participantes.find(p => p.characterId === "boss");
  t("2 esquiva conta em esquivasBemSucedidas", b?.esquivasBemSucedidas === 1 && b?.defesasTentadas === 1, JSON.stringify(b));
}
// 3) mesmo characterId por atores distintos → métricas fundidas;
// atorIds só registra participantes DECLARADOS na entrada (ator
// desconhecido ainda conta no characterId, mas não entra em atorIds).
{
  const participantes3 = [...participantes,
    { atorId: "mem-j2", nome: "J2", tipo: "jogador", refId: "mem-j2" }];
  const r = resumirContribuicaoCombate(participantes3, [
    base(),
    base({ requestId: "r2", hash: "h2", atacante: { atorId: "mem-j2", nome: "J2", characterId: "char-j1" } }),
  ]);
  const js = r.participantes.filter(p => p.characterId === "char-j1");
  t("3 mesmo characterId funde métricas + atorIds declarados",
    js.length === 1 && js[0].atorIds.length === 2 && js[0].ataquesRegistrados === 2,
    JSON.stringify(js));
}
// 4) resolução sem characterId dos dois lados → inválida (N-XP-1
// hardened: não pode provar participação → resolucoes_invalidas).
{
  const r = resumirContribuicaoCombate(participantes, [base({ atacante: { nome: "X" }, alvo: { nome: "Y" } })]);
  t("4 sem characterId → resolucoesContadas=0, incompleta",
    r.resolucoesLidas === 1 && r.resolucoesContadas === 0 && r.completa === false
    && (r.motivoIncompleto === "nenhuma_resolucao" || r.motivoIncompleto === "resolucoes_invalidas"),
    JSON.stringify({ c: r.resolucoesContadas, m: r.motivoIncompleto }));
}
// 5) entradas não-array / não-objeto → fail-closed vazio.
{
  const r = resumirContribuicaoCombate("lixo", { nao: "array" });
  t("5 entradas inválidas → vazias, completa=false", r.resolucoesLidas === 0 && r.completa === false, JSON.stringify(r.motivoIncompleto));
}
// 6) requestId sem hash → incompleta mesmo com métricas.
{
  const { hash, ...semHash } = base();
  const r = resumirContribuicaoCombate(participantes, [semHash]);
  t("6 sem hash → resolucoes_sem_hash", r.completa === false && r.motivoIncompleto === "resolucoes_sem_hash" && r.resolucoesSemHash === 1);
}
// 7) duplicata idêntica não infla métricas.
{
  const r = resumirContribuicaoCombate(participantes, [base(), base()]);
  const j = r.participantes.find(p => p.characterId === "char-j1");
  t("7 duplicata exata → 1 ataque, duplicatasIgnoradas=1", j?.ataquesRegistrados === 1 && r.duplicatasIgnoradas === 1 && r.resolucoesContadas === 1,
    JSON.stringify({ a: j?.ataquesRegistrados, d: r.duplicatasIgnoradas, c: r.resolucoesContadas }));
}
// 8) rodadas ordenadas e dedup por atacante; defesa também registra rodada no alvo.
{
  const r = resumirContribuicaoCombate(participantes, [
    base({ rodada: 5 }), base({ requestId: "r2", hash: "h2", rodada: 3 }),
  ]);
  const j = r.participantes.find(p => p.characterId === "char-j1");
  const b = r.participantes.find(p => p.characterId === "boss");
  t("8 rodadas ordenadas", JSON.stringify(j?.rodadas) === "[3,5]" && JSON.stringify(b?.rodadas) === "[3,5]",
    JSON.stringify({ j: j?.rodadas, b: b?.rodadas }));
}
// 9) ataque fracassado não conta em ataquesBemSucedidos mas conta etapas.
{
  const r = resumirContribuicaoCombate(participantes, [base({ resultado: { sucesso: false, testes: [{ etapa: "x", passou: false }], defesa: { teste: null, esquivou: false }, dano: { final: 0 } } })]);
  const j = r.participantes.find(p => p.characterId === "char-j1");
  t("9 fracasso: ataques=1, sucessos=0, etapas=1/0", j?.ataquesRegistrados === 1 && j?.ataquesBemSucedidos === 0 && j?.etapasD10 === 1 && j?.etapasD10Passaram === 0,
    JSON.stringify(j));
}
// 10) defesa.teste null → não conta defesa tentada.
{
  const r = resumirContribuicaoCombate(participantes, [base({ resultado: { sucesso: true, testes: [], defesa: { teste: null, esquivou: false }, dano: { final: 1 } } })]);
  const b = r.participantes.find(p => p.characterId === "boss");
  t("10 defesa.teste null → defesasTentadas=0", b?.defesasTentadas === 0, JSON.stringify(b));
}

console.log(`\n=== RESULTADO: ${pass} ok / ${fail} falhas ===`);
process.exit(fail ? 1 : 0);
