// TDD FILHO — TEST-1 cancelamento/classificação de testes de dados (#411).
// Contrato canônico TG `7251739053` + decisão Dono `7251697393`:
//   - outcome ∈ {erro_critico, erro, acerto, acerto_critico} — parcial e
//     personalizado eliminados como saída de qualquer teste novo.
//   - Cancelamento 1-a-1 em 3 passos determinísticos:
//       1) cada EC remove 1 AN (EC permanece)
//       2) cada AC remove 1 EN (AC permanece)
//       3) EN e AN remanescentes cancelam-se mutuamente (ambos morrem)
//     EC nunca remove AC; AC nunca remove EC.
//   - Restantes: S=AC+AN, F=EC+EN → S>F acerto(_critico se AC>0),
//     F>S erro(_critico se EC>0), S=F empate → RE-ROLAGEM integral
//     automática (adendo TG `7251847754`, decisão Dono `7251785047`) —
//     empate nunca chega ao mestre.
//   - Margem (Dono `7251999411`+`7252012057`): M = S − F; cada dado
//     restante vale exatamente ±1 — crítico NÃO vale em dobro.
//     Cancelamentos ocorrem dentro do próprio pool antes da comparação.
//   - Disputa multi-participante: compara MARGENS (não faixas) —
//     Q2 resolvido pelo Dono; empate de margem → re-rolagem de todos.
//
// A suíte é unitária e PURA: importa o motor de lib/ do servidor.
// Baseline esperado: FALHA enquanto o PAI não entregar o resolver
// (lib compartilhada, puro e testável — TG §7 TEST-1).
import { readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));
// resolve lib/ tanto na raiz do repo (suíte commitada) quanto em worktrees
const LIB = [join(AQUI, "servidor", "dist", "lib"), join(process.cwd(), "servidor", "dist", "lib")]
  .find((p) => { try { readdirSync(p); return true; } catch { return false; } }) ?? join(AQUI, "servidor", "dist", "lib");

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

// ---------- descoberta do resolver (nome canônico ainda não fixado) ----------
// Aceita qualquer export de lib/ cujo nome case com cancelamento/resolução
// de dados; registra o escolhido p/ auditoria.
let resolver = null, origem = null;
const CANDIDATOS = [
  "resolverCancelamentosD10", "cancelarDadosD10", "resolverD10",
  "resolverTesteD10", "resolverResultadoD10", "classificarResultadoD10",
  "resolverPoolD10", "cancelamentosD10",
];
const pareceResolucao = (r) => {
  if (!r || typeof r !== "object") return false;
  const temNumero = Object.values(r).some((v) => typeof v === "number");
  const temOutcome = /outcome|resultado|sugerido|faixa|restantes/i.test(Object.keys(r).join("|"));
  return temNumero || temOutcome;
};
const sondar = (fn) => {
  // assinatura A: contagens {ec,ac,an,en}
  try { const r = fn({ ec: 0, ac: 0, an: 0, en: 0 }); if (pareceResolucao(r)) return true; } catch {}
  // assinatura B: contagens planas {erro_critico,erro,acerto,acerto_critico}
  try { const r = fn({ erro_critico: 0, erro: 0, acerto: 0, acerto_critico: 0 }); if (pareceResolucao(r)) return true; } catch {}
  // assinatura C: array de classes
  try { const r = fn([]); if (pareceResolucao(r)) return true; } catch {}
  return false;
};
try {
  const arquivos = readdirSync(LIB).filter((f) => f.endsWith(".js"));
  outer:
  for (const arq of arquivos) {
    const mod = await import(pathToFileURL(join(LIB, arq)).href);
    // 1) nomes canônicos prováveis primeiro
    for (const nome of CANDIDATOS) {
      if (typeof mod[nome] === "function" && sondar(mod[nome])) { resolver = mod[nome]; origem = `${arq}#${nome}`; break outer; }
    }
    // 2) varredura por padrão de nome — restrita ao domínio de dados/testes
    //    (exclui resolvedores de outros domínios: sangue, capacidade, xp…)
    for (const [nome, fn] of Object.entries(mod)) {
      if (typeof fn !== "function") continue;
      if (!/cancel|resolver|classificar/i.test(nome)) continue;
      if (/sangue|capacidade|internet|xp|vida|vitalidade|patrimonio|financ|guilda|cargo/i.test(nome)) continue;
      if (sondar(fn)) { resolver = fn; origem = `${arq}#${nome}`; break outer; }
    }
  }
} catch (e) {
  console.log("  [lib indisponível]", String(e).slice(0, 120));
}

sec("Setup — motor de cancelamento presente em lib/");
t("resolver de cancelamento exportado por lib/", !!resolver, origem ?? "nenhum export casou /cancel|resolver/");

if (resolver) {
  // assinatura adaptativa: tenta as 3 formas sondadas na descoberta
  const chamar = (ec, ac, an, en) => {
    const tentativas = [
      () => resolver({ ec, ac, an, en }),
      () => resolver({ erro_critico: ec, acerto_critico: ac, acerto: an, erro: en }),
      () => resolver(["erro_critico"].flatMap((_, i) => []).concat(
        Array(ec).fill("erro_critico"), Array(ac).fill("acerto_critico"),
        Array(an).fill("acerto"), Array(en).fill("erro"))),
    ];
    let ultimo;
    for (const f of tentativas) { try { const r = f(); if (r && typeof r === "object") return r; } catch (e) { ultimo = e; } }
    throw ultimo ?? new Error("resolver não aceitou nenhuma assinatura conhecida");
  };
  // normaliza restantes p/ chaves canônicas ec/ac/an/en varrendo aliases
  const norm = (r) => {
    const fonte = r?.restantes ?? r?.restante ?? r?.depois ?? r?.resultado?.restantes ?? r ?? {};
    const pegar = (...pats) => {
      for (const [k, v] of Object.entries(fonte)) {
        if (typeof v !== "number") continue;
        if (pats.some((p) => p.test(k))) return v;
      }
      return 0;
    };
    return {
      ec: pegar(/^ec$/, /erro_?crit/i, /erroCritico/i),
      ac: pegar(/^ac$/, /acerto_?crit/i, /acertoCritico/i),
      an: pegar(/^an$/, /^acerto$/, /acertoNormal/i),
      en: pegar(/^en$/, /^erro$/, /erroNormal/i),
      _raw: fonte,
    };
  };
  const rest = (r) => { const n = norm(r); return { ec: n.ec, ac: n.ac, an: n.an, en: n.en }; };
  const out = (r) => r?.outcome ?? r?.resultado ?? r?.sugerido ?? r?.faixa ?? r?.outcomeSugerido ?? norm(r)?._raw?.outcome;

  sec("C1 — três pares individuais + críticos coexistindo");
  // 1EC+1AN → AN morre, EC permanece → erro_critico
  {
    const r = chamar(1, 0, 1, 0);
    const rem = rest(r);
    t("1EC+1AN → resta EC", rem.ec === 1 && rem.an === 0, JSON.stringify(r));
    t("1EC+1AN → outcome erro_critico", out(r) === "erro_critico", String(out(r)));
  }
  // 1AC+1EN → EN morre, AC permanece → acerto_critico
  {
    const r = chamar(0, 1, 0, 1);
    const rem = rest(r);
    t("1AC+1EN → resta AC", rem.ac === 1 && rem.en === 0, JSON.stringify(r));
    t("1AC+1EN → outcome acerto_critico", out(r) === "acerto_critico", String(out(r)));
  }
  // 1EN+1AN → ambos morrem → pool vazio → S=F=0 empate → re-rolagem (adendo)
  {
    const r = chamar(0, 0, 1, 1);
    const rem = rest(r);
    const total = rem.ec + rem.ac + rem.an + rem.en;
    t("1EN+1AN → ambos cancelados", total === 0, JSON.stringify(r));
    t("1EN+1AN → empate sinaliza re-rolagem", /empate|reroll|re_?roll|rerolar/i.test(String(out(r) ?? JSON.stringify(r))), String(out(r)));
  }
  // 1EC+1AC → nenhum remove o outro → S=1 F=1 empate → re-rolagem (adendo)
  {
    const r = chamar(1, 1, 0, 0);
    const rem = rest(r);
    t("1EC+1AC → ambos permanecem", rem.ec === 1 && rem.ac === 1, JSON.stringify(r));
    t("1EC+1AC → empate sinaliza re-rolagem", /empate|reroll|re_?roll|rerolar/i.test(String(out(r) ?? JSON.stringify(r))), String(out(r)));
  }

  sec("C2 — cancelamentos múltiplos 1-a-1 até esgotar");
  // 2EC+3AN+1EN → passo1: min(2,3)=2 AN morrem (n=1); passo3: min(1,1)=1 → ambos morrem
  // resta: EC=2 → F=2, S=0 → erro_critico
  {
    const r = chamar(2, 0, 3, 1);
    const rem = rest(r);
    t("2EC+3AN+1EN → EC=2, resto 0", rem.ec === 2 && rem.an === 0 && rem.en === 0, JSON.stringify(r));
    t("2EC+3AN+1EN → outcome erro_critico", out(r) === "erro_critico", String(out(r)));
  }
  // 1EC+2AC+2EN+3AN → p1: EC remove 1 AN (n=2); p2: AC=min(2,2)=2 EN morrem;
  // p3: min(f=0,n=2)=0 → resta AC=2,AN=2,EC=1 → S=4,F=1 → acerto_critico
  {
    const r = chamar(1, 2, 3, 2);
    const rem = rest(r);
    t("combo críticos → AC=2 AN=2 EC=1", rem.ac === 2 && rem.an === 2 && rem.ec === 1, JSON.stringify(r));
    t("combo críticos → outcome acerto_critico", out(r) === "acerto_critico", String(out(r)));
  }

  sec("C3 — pool sem pares canceláveis");
  // 2AC+3AN → S=5,F=0 → acerto_critico
  {
    const r = chamar(0, 2, 3, 0);
    const rem = rest(r);
    t("sem EN/EC → contagens intactas", rem.ac === 2 && rem.an === 3, JSON.stringify(r));
    t("2AC+3AN → acerto_critico", out(r) === "acerto_critico", String(out(r)));
  }
  // 2EN+1AN → p3: min(2,1)=1 → f=1,n=0 → F=1,S=0 → erro
  {
    const r = chamar(0, 0, 1, 2);
    const rem = rest(r);
    t("2EN+1AN → sobra 1 EN", rem.en === 1 && rem.an === 0, JSON.stringify(r));
    t("2EN+1AN → outcome erro", out(r) === "erro", String(out(r)));
  }

  sec("C4 — classificação final das 4 faixas");
  const casos = [
    [0, 0, 3, 0, "acerto"],          // só AN → acerto
    [0, 1, 2, 0, "acerto_critico"],  // AC presente → acerto_critico
    [1, 0, 3, 0, "erro_critico"],    // EC + AN: EC remove 1 AN → resta EC+2AN? não:
                                     // p1 min(1,3)=1 → n=2; S=2,F=1 → acerto! ajustar abaixo
    [0, 0, 0, 3, "erro"],            // só EN → erro
  ];
  // corrige o caso EC: 1EC+3AN → p1 remove 1 AN → n=2 → S=2 > F=1 → acerto
  casos[2] = [1, 0, 3, 0, "acerto"];
  casos.push([2, 0, 0, 0, "erro_critico"], [0, 2, 0, 0, "acerto_critico"], [0, 0, 1, 2, "erro"]);
  for (const [ec, ac, an, en, esp] of casos) {
    const r = chamar(ec, ac, an, en);
    t(`${ec}EC/${ac}AC/${an}AN/${en}EN → ${esp}`, out(r) === esp, `outcome=${out(r)} raw=${JSON.stringify(r).slice(0, 140)}`);
  }

  sec("C4b — margem M = S − F; crítico vale ±1, nunca em dobro");
  // vetores obrigatórios Dono 7251999411/7252012057 — dado único
  const margemDe = (r) => {
    const n = norm(r);
    const S = n.ac + n.an, F = n.ec + n.en;
    const m = r?.margem ?? r?.margin ?? r?.M ?? (r?.S !== undefined || r?.F !== undefined ? (r.S ?? S) - (r.F ?? F) : S - F);
    return { S, F, M: m };
  };
  const vetoresMargem = [
    [0, 1, 0, 0, 1, 0, 1, "acerto_critico"],  // 1 AC → S=1 F=0 M=+1
    [0, 0, 1, 0, 1, 0, 1, "acerto"],          // 1 AN → S=1 F=0 M=+1
    [1, 0, 0, 0, 0, 1, -1, "erro_critico"],   // 1 EC → S=0 F=1 M=−1
    [0, 0, 0, 1, 0, 1, -1, "erro"],           // 1 EN → S=0 F=1 M=−1
  ];
  for (const [ec, ac, an, en, S, F, M, faixa] of vetoresMargem) {
    const r = chamar(ec, ac, an, en);
    const mg = margemDe(r);
    t(`${ec}${ac}${an}${en} → S=${S} F=${F} M=${M}`, mg.S === S && mg.F === F && mg.M === M, `got S=${mg.S} F=${mg.F} M=${mg.M} raw=${JSON.stringify(r).slice(0, 140)}`);
    t(`${ec}${ac}${an}${en} → faixa ${faixa}`, out(r) === faixa, String(out(r)));
  }
  // cancelamento dentro do pool ANTES da margem:
  // 1EC+1AC+1EN → p2: AC remove EN → resta EC+AC → S=1 F=1 M=0 → empate→reroll
  {
    const r = chamar(1, 1, 0, 1);
    const rem = rest(r); const mg = margemDe(r);
    t("1EC+1AC+1EN → EC+AC restam, M=0", rem.ec === 1 && rem.ac === 1 && rem.en === 0 && mg.M === 0, JSON.stringify(r));
    t("1EC+1AC+1EN → empate de margem → re-rolagem", /empate|reroll|re_?roll|rerolar/i.test(String(out(r) ?? JSON.stringify(r))), String(out(r)));
  }
  // 2EC+1AC → p/ F=2 S=1 M=−1 → erro_critico (crítico não vale −2)
  {
    const r = chamar(2, 1, 0, 0);
    const mg = margemDe(r);
    t("2EC+1AC → M=−1 (não −3)", mg.M === -1, `M=${mg.M}`);
    t("2EC+1AC → erro_critico", out(r) === "erro_critico", String(out(r)));
  }
  // 1EC+2AC+1EN → p1 sem AN; p2: AC remove EN (a=2,f=1→f=0) → resta EC+2AC
  // → S=2 F=1 M=+1 → acerto_critico
  {
    const r = chamar(1, 2, 0, 1);
    const rem = rest(r); const mg = margemDe(r);
    t("1EC+2AC+1EN → EC+2AC, M=+1", rem.ec === 1 && rem.ac === 2 && rem.en === 0 && mg.M === 1, JSON.stringify(r));
    t("1EC+2AC+1EN → acerto_critico", out(r) === "acerto_critico", String(out(r)));
  }

  sec("C5 — vocabulário: nada fora das 4 faixas");
  // varre outcomes produzidos em amostra ampla — nunca parcial/personalizado/legado
  const fora = [];
  for (let ec = 0; ec <= 2; ec++) for (let ac = 0; ac <= 2; ac++)
    for (let an = 0; an <= 3; an++) for (let en = 0; en <= 3; en++) {
      if (ec + ac + an + en === 0) continue;
      const o = out(chamar(ec, ac, an, en));
      if (o !== null && o !== undefined && !["erro_critico", "erro", "acerto", "acerto_critico", "empate", "mestre", "reroll", "re_roll", "re-rolagem", "rerolar"].includes(o)) fora.push(`${ec}${ac}${an}${en}:${o}`);
    }
  t("amostra 120 pools → só 4 faixas/empate", fora.length === 0, fora.slice(0, 5).join("|"));
}

console.log(`\n${pass} ok, ${fail} falhas — resolver=${origem ?? "ausente"}`);
process.exit(fail ? 1 : 0);
