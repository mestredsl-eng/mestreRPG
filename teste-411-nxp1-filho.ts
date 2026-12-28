// Sonda FILHO — N-XP-1 (#567): resumirContribuicaoCombate.
// Vetores adversariais além da suíte node:test do PAI:
// roda via `npx tsx` contra a fonte (não o dist).
// Realinhada ao validador canônico endurecido (dano {bruto,protecao,final}
// com equação final=max(0,bruto-protecao), imunidade bool, danoHp coerente,
// defesa.teste observável {etapa,passou}).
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
  resultado: {
    sucesso: true,
    testes: [{ etapa: "luta", passou: true }],
    defesa: { teste: { etapa: "reflexos", passou: false }, esquivou: false },
    imunidade: false,
    dano: { bruto: 10, protecao: 0, final: 10 },
  },
  danoHp: { antes: 20, depois: 10, morte: false },
  ...over,
});

// 1) danoHp incoerente com o dano final (depois != max(0,antes-final))
//    → resolução inteira rejeitada como inválida, nada é creditado.
{
  const r = resumirContribuicaoCombate(participantes, [
    base({ danoHp: { antes: 20, depois: 9, morte: false } }),
  ]);
  t("1 danoHp incoerente → resolucao invalida, sem metricas",
    r.resolucoesInvalidas === 1 && r.resolucoesContadas === 0
    && r.completa === false && r.motivoIncompleto === "resolucoes_invalidas"
    && r.participantes.length === 0,
    JSON.stringify(r));
}
// 2) esquiva canônica (sucesso + motivo defesa_bem_sucedida + esquivou)
//    conta em esquivasBemSucedidas e NÃO conta golpe bem-sucedido.
{
  const r = resumirContribuicaoCombate(participantes, [base({
    resultado: {
      sucesso: true, motivo: "defesa_bem_sucedida",
      testes: [{ etapa: "luta", passou: true }],
      defesa: { teste: { etapa: "reflexos", passou: true }, esquivou: true },
      imunidade: false, dano: { bruto: 0, protecao: 0, final: 0 },
    },
    danoHp: null,
  })]);
  const j = r.participantes.find(p => p.characterId === "char-j1");
  const b = r.participantes.find(p => p.characterId === "boss");
  t("2 esquiva conta em esquivasBemSucedidas, nao em ataquesBemSucedidos",
    b?.esquivasBemSucedidas === 1 && b?.defesasTentadas === 1
    && j?.ataquesBemSucedidos === 0 && j?.ataquesRegistrados === 1
    && j?.danoAplicado === 0 && b?.danoRecebido === 0,
    JSON.stringify({ j, b }));
}
// 3) mesmo characterId por atores distintos → métricas fundidas;
// atorIds só registra participantes DECLARADOS na entrada.
{
  const participantes3 = [...participantes,
    { atorId: "mem-j2", nome: "J2", tipo: "jogador", refId: "mem-j2" }];
  const r = resumirContribuicaoCombate(participantes3, [
    base(),
    base({ requestId: "r2", hash: "h2", atacante: { atorId: "mem-j2", nome: "J2", characterId: "char-j1" } }),
  ]);
  const js = r.participantes.filter(p => p.characterId === "char-j1");
  t("3 mesmo characterId funde metricas + atorIds declarados",
    js.length === 1 && js[0].atorIds.length === 2 && js[0].ataquesRegistrados === 2,
    JSON.stringify(js));
}
// 4) resolução sem characterId dos dois lados → inválida (hardened).
{
  const r = resumirContribuicaoCombate(participantes, [
    base({ atacante: { nome: "X" }, alvo: { nome: "Y" } }),
  ]);
  t("4 sem characterId → resolucoesInvalidas, incompleta",
    r.resolucoesLidas === 1 && r.resolucoesContadas === 0 && r.completa === false
    && r.motivoIncompleto === "resolucoes_invalidas",
    JSON.stringify({ c: r.resolucoesContadas, i: r.resolucoesInvalidas, m: r.motivoIncompleto }));
}
// 5) entradas não-array / não-objeto → fail-closed (container malformado conta como leitura inválida).
{
  const r = resumirContribuicaoCombate("lixo", { nao: "array" });
  t("5 entradas inválidas → fail-closed, completa=false", r.resolucoesLidas === 1 && r.completa === false && r.motivoIncompleto === "resolucoes_invalidas", JSON.stringify({ l: r.resolucoesLidas, m: r.motivoIncompleto }));
}
// 6) requestId sem hash → contada mas incompleta (resolucoes_sem_hash).
{
  const { hash, ...semHash } = base();
  const r = resumirContribuicaoCombate(participantes, [semHash]);
  t("6 sem hash → contada mas resolucoes_sem_hash",
    r.completa === false && r.motivoIncompleto === "resolucoes_sem_hash"
    && r.resolucoesSemHash === 1 && r.resolucoesContadas === 1,
    JSON.stringify({ c: r.resolucoesContadas, s: r.resolucoesSemHash, m: r.motivoIncompleto }));
}
// 7) duplicata idêntica não infla métricas.
{
  const r = resumirContribuicaoCombate(participantes, [base(), base()]);
  const j = r.participantes.find(p => p.characterId === "char-j1");
  t("7 duplicata exata → 1 ataque, duplicatasIgnoradas=1",
    j?.ataquesRegistrados === 1 && r.duplicatasIgnoradas === 1 && r.resolucoesContadas === 1,
    JSON.stringify({ a: j?.ataquesRegistrados, d: r.duplicatasIgnoradas, c: r.resolucoesContadas }));
}
// 8) rodadas ordenadas e dedup por requestId.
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
  const r = resumirContribuicaoCombate(participantes, [base({
    resultado: {
      sucesso: false,
      testes: [{ etapa: "x", passou: false }],
      defesa: { teste: null, esquivou: false },
      imunidade: false, dano: { bruto: 0, protecao: 0, final: 0 },
    },
    danoHp: null,
  })]);
  const j = r.participantes.find(p => p.characterId === "char-j1");
  t("9 fracasso: ataques=1, sucessos=0, etapas=1/0",
    j?.ataquesRegistrados === 1 && j?.ataquesBemSucedidos === 0 && j?.etapasD10 === 1 && j?.etapasD10Passaram === 0,
    JSON.stringify(j));
}
// 10) defesa.teste null → não conta defesa tentada, mas dano conta.
{
  const r = resumirContribuicaoCombate(participantes, [base({
    resultado: {
      sucesso: true, testes: [{ etapa: "luta", passou: true }],
      defesa: { teste: null, esquivou: false },
      imunidade: false, dano: { bruto: 1, protecao: 0, final: 1 },
    },
    danoHp: { antes: 20, depois: 19, morte: false },
  })]);
  const b = r.participantes.find(p => p.characterId === "boss");
  t("10 defesa.teste null → defesasTentadas=0, danoRecebido=1",
    b?.defesasTentadas === 0 && b?.danoRecebido === 1, JSON.stringify(b));
}
// 11) dano absorvido por proteção credita danoAbsorvido no alvo
//     sem gerar danoRecebido nem danoAplicado.
{
  const r = resumirContribuicaoCombate(participantes, [base({
    resultado: {
      sucesso: true, testes: [{ etapa: "luta", passou: true }],
      defesa: { teste: { etapa: "armadura", passou: true }, esquivou: false },
      imunidade: false, dano: { bruto: 10, protecao: 4, final: 6 },
    },
    danoHp: { antes: 20, depois: 14, morte: false },
  })]);
  const j = r.participantes.find(p => p.characterId === "char-j1");
  const b = r.participantes.find(p => p.characterId === "boss");
  t("11 protecao: absorvido=4 no alvo, aplicado=recebido=6",
    b?.danoAbsorvido === 4 && j?.danoAplicado === 6 && b?.danoRecebido === 6,
    JSON.stringify({ j: { a: j?.danoAplicado }, b: { r: b?.danoRecebido, abs: b?.danoAbsorvido } }));
}
// 12) imunidade → final=0 e protecao=0; danoHp deve estar ausente.
{
  const r = resumirContribuicaoCombate(participantes, [base({
    resultado: {
      sucesso: true, testes: [{ etapa: "luta", passou: true }],
      defesa: { teste: { etapa: "reflexos", passou: false }, esquivou: false },
      imunidade: true, dano: { bruto: 10, protecao: 0, final: 0 },
    },
    danoHp: null,
  })]);
  const j = r.participantes.find(p => p.characterId === "char-j1");
  const b = r.participantes.find(p => p.characterId === "boss");
  t("12 imunidade: sem dano, sem absorvido, resolucao contada",
    r.resolucoesContadas === 1 && j?.danoAplicado === 0 && b?.danoRecebido === 0 && b?.danoAbsorvido === 0,
    JSON.stringify({ c: r.resolucoesContadas, j, b }));
}
// 13) equação de dano incoerente (final != bruto-protecao) → inválida.
{
  const r = resumirContribuicaoCombate(participantes, [base({
    resultado: {
      sucesso: true, testes: [{ etapa: "luta", passou: true }],
      defesa: { teste: { etapa: "reflexos", passou: false }, esquivou: false },
      imunidade: false, dano: { bruto: 10, protecao: 3, final: 10 },
    },
    danoHp: { antes: 20, depois: 10, morte: false },
  })]);
  t("13 equacao final!=bruto-protecao → resolucao invalida",
    r.resolucoesInvalidas === 1 && r.resolucoesContadas === 0 && r.participantes.length === 0,
    JSON.stringify(r));
}

console.log(`\n=== RESULTADO: ${pass} ok / ${fail} falhas ===`);
process.exit(fail ? 1 : 0);
