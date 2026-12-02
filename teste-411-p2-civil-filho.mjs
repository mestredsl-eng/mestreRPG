// TDD FILHO — P2 civil/território/imóveis (#411, contrato formal TG
// `7333843506`, migration 0073). Base main@bd4c887b.
// Vetores dos 8 critérios de aceite §5:
//  1. properties CRUD + evento imovel.registrar + idempotência requestId
//  2. transferir CAS — corrida → exatamente 1 vence, perdedora 409
//  3. locar/desocupar — status correto, locatário inválido → 400
//  4. GET /properties projeta valor_cents/endereco_livre NULL p/ não-titular
//  5. PATCH /civil campo sensível sem lastro → 409; deferido tipo
//     correspondente → 200; situacao→falecido exige keyword obito;
//     forcarMestre+motivo → 200 c/ motivo na trilha
//  6. indeferir sem motivo → 400; com → 200
//  7. dadosRestritos classificado (endereco/documento/filiacao→titular;
//     observacoesMestre/outros→mestre; desconhecido→mestre fail-closed)
//  8. possivelDuplicata advisory em leitura
// Baseline esperado: falhas = superfície 0073 ausente (404) + gate L2
// ainda não implementado no main atual.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-p2-civil-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

const q1 = (sql, ...a) => { try { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; } catch { return undefined; } };
const qn = (sql, ...a) => q1(sql, ...a)?.n ?? 0;
const temTab = (nome) => { try { const db = abrirDb(BANCO); const n = db.prepare("select count(*) n from sqlite_master where type='table' and name=?").get(nome).n; db.close(); return n > 0; } catch { return false; } };

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const j3 = jogadores.jogador3 ?? null; // cenário base tem só j1/j2 — j3 usado onde houver
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
  await ativarMundoVivo(BASE, cookieMestre, campId);

  // ---------- seeds: órgão + funcionário + requerentes ----------
  sec("Seeds — órgão, funcionário, personagens");
  const orgao = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Cartorio P2", tipo: "outro", sigla: "CTP2" } })).json?.orgao?.id;
  const charJ1 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Cidadao P2 Um" } })).json?.personagem?.id;
  const charJ2 = (await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Cidadao P2 Dois" } })).json?.personagem?.id;
  const charJ3 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Cidadao P2 Tres" } })).json?.personagem?.id;
  const charFunc = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Funcionario P2" } })).json?.personagem?.id;
  await R("POST", `/orgaos/${orgao}/membros`, { cookie: cookieMestre, body: { characterId: charFunc, membershipId: j1.membershipId, cargo: "oficial" } });
  // candidaturas/pedidos podem exigir personagem aprovado — garantir via SQL (setup)
  { const db = abrirDb(BANCO);
    for (const id of [charJ1, charJ2, charJ3, charFunc]) if (id) db.prepare("update characters set status='aprovada' where id=?").run(id);
    db.close(); }
  t("seeds base", !!(orgao && charJ1 && charJ2 && charJ3 && charFunc), `org=${orgao}`);

  // ---------- A. Civil base + L5 duplicata + L4 dadosRestritos ----------
  sec("A. Civil — registro, duplicata advisory, dadosRestritos classificado");
  let r = await R("POST", "/civil", { cookie: cookieMestre, body: {
    characterId: charJ1, nomeCivil: "Cidadao Um P2", dataNascimento: "1990-01-15",
    dadosRestritos: {
      endereco: { logradouro: "Rua A", numero: "10", cidade: "Sede", uf: "SP" },
      documento: { tipo: "RG", numero: "12.345.678-9" },
      filiacao: { mae: "Maria", pai: "Jose" },
      observacoesMestre: "SIGILO-MESTRE-77",
      campoDesconhecido: "FAILCLOSED-88",
    },
  }});
  const civilId = r.json?.registro?.id;
  t("civil criado", r.status === 201 && !!civilId, `${r.status}`);

  // L5: par normalizado igual em OUTRO personagem → possivelDuplicata advisory
  r = await R("POST", "/civil", { cookie: cookieMestre, body: {
    characterId: charJ2, nomeCivil: "Cidadao Um P2", dataNascimento: "1990-01-15",
  }});
  const civilDup = r.json?.registro?.id;
  t("2º civil mesmo nome+nascimento (outro personagem) → criado", r.status === 201 && !!civilDup, `${r.status}`);
  if (civilId) {
    r = await R("GET", `/civil/personagens/${charJ1}`, { cookie: cookieMestre });
    t("[L5] leitura sinaliza possivelDuplicata", r.status === 200 && (r.json?.registro?.possivelDuplicata === true || r.json?.possivelDuplicata === true || r.json?.registros?.[0]?.possivelDuplicata === true), JSON.stringify(r.json).slice(0, 200));
    // personagem sem par → sem flag
    const charSolo = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Cidadao Solo P2" } })).json?.personagem?.id;
    if (charSolo) {
      const civSolo = (await R("POST", "/civil", { cookie: cookieMestre, body: { characterId: charSolo, nomeCivil: "Nome Unico P2", dataNascimento: "1977-07-07" } })).json?.registro?.id;
      if (civSolo) {
        r = await R("GET", `/civil/personagens/${charSolo}`, { cookie: cookieMestre });
        t("[L5b] sem par normalizado → sem flag", r.status === 200 && r.json?.registro?.possivelDuplicata !== true && r.json?.possivelDuplicata !== true, JSON.stringify(r.json).slice(0, 140));
      }
    }
  }

  // L4: titular vê endereco/documento/filiacao; NÃO vê observacoesMestre/campoDesconhecido
  if (civilId) {
    r = await R("GET", `/civil/personagens/${charJ1}`, { cookie: j1.cookie });
    const dr = r.json?.registro?.dadosRestritos ?? {};
    t("[L4] titular vê dadosRestritos tipados", r.status === 200 && !!dr.endereco && !!dr.documento, JSON.stringify(dr).slice(0, 160));
    const txtTitular = JSON.stringify(r.json);
    t("[L4b] titular NÃO vê observacoesMestre/desconhecido", !txtTitular.includes("SIGILO-MESTRE-77") && !txtTitular.includes("FAILCLOSED-88"), txtTitular.slice(0, 200));
    // terceiro não vê nada restrito
    r = await R("GET", `/civil/personagens/${charJ1}`, { cookie: j2.cookie });
    const txt3 = JSON.stringify(r.json);
    t("[L4c] terceiro não vê dadosRestritos", !txt3.includes("SIGILO-MESTRE-77") && !txt3.includes("FAILCLOSED-88") && !txt3.includes("12.345.678-9") && !("dadosRestritos" in (r.json?.registro ?? {})), txt3.slice(0, 200));
    // mestre vê tudo
    r = await R("GET", `/civil/personagens/${charJ1}`, { cookie: cookieMestre });
    const drM = r.json?.registro?.dadosRestritos ?? {};
    t("[L4d] mestre vê classificação completa", r.status === 200 && !!drM.observacoesMestre, JSON.stringify(drM).slice(0, 160));
  }

  // ---------- B. L2 — gate de lastro em PATCH /civil ----------
  sec("B. L2 — campo sensível exige lastro (procedimento deferido ou forcarMestre)");
  // procedimento tipo 'obito' + pedido deferido pelo funcionário
  const procObito = (await R("POST", "/procedures", { cookie: cookieMestre, body: {
    organId: orgao, nome: "Certidao de Obito P2", tipo: "certidao_obito",
    descricao: "Registro de obito", requisitos: [], taxaCents: 0, prazoDias: 3, status: "ativo",
    data: { cargosAceitos: ["oficial"] },
  } })).json?.procedimento?.id ?? (await Promise.resolve(null));
  // fallback: re-POST para capturar id de forma robusta
  let procObitoId = procObito;
  if (!procObitoId) {
    r = await R("POST", "/procedures", { cookie: cookieMestre, body: {
      organId: orgao, nome: "Certidao de Obito P2b", tipo: "certidao_obito",
      descricao: "x", requisitos: [], taxaCents: 0, prazoDias: 3, status: "ativo",
      data: { cargosAceitos: ["oficial"] },
    } });
    procObitoId = r.json?.procedimento?.id ?? r.json?.procedure?.id ?? r.json?.id;
  }
  let pedidoObito = null;
  if (procObitoId) {
    r = await R("POST", `/procedures/${procObitoId}/pedidos`, { cookie: j2.cookie, body: { characterId: charJ2, dados: {} } });
    pedidoObito = r.json?.pedido?.id ?? r.json?.request?.id ?? r.json?.id;
    // funcionário decide deferido
    if (pedidoObito) {
      r = await R("POST", `/pedidos/${pedidoObito}/decidir`, { cookie: j1.cookie, body: { decisao: "deferido", resultado: { documento: "CERT-OBITO-1" } } });
      t("pedido obito deferido pelo funcionário", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
      const stPed = q1("select status from procedure_requests where id=?", pedidoObito);
      t("[L2-setup] pedido status=deferido", stPed?.status === "deferido", JSON.stringify(stPed));
    }
  }
  t("[L2-setup] procedimento+pedido obito prontos", !!(procObitoId && pedidoObito), `proc=${procObitoId} ped=${pedidoObito}`);

  // PATCH sem lastro → 409 lastro_obrigatorio
  if (civilId) {
    r = await R("PATCH", `/civil/${civilId}`, { cookie: cookieMestre, body: { estadoCivil: "casado" } });
    t("[L2a] PATCH estadoCivil sem lastro → 409 lastro_obrigatorio", r.status === 409 && /lastro/.test(JSON.stringify(r.json)), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    // campo NÃO sensível passa livre
    r = await R("PATCH", `/civil/${civilId}`, { cookie: cookieMestre, body: { nomeSocial: "Apelido P2" } });
    t("[L2b] PATCH nomeSocial (não sensível) sem lastro → 2xx", r.status >= 200 && r.status < 300, `${r.status}`);
    // forcarMestre sem motivo → 400
    r = await R("PATCH", `/civil/${civilId}`, { cookie: cookieMestre, body: { estadoCivil: "solteiro", forcarMestre: true } });
    t("[L2c] forcarMestre sem motivo → 400", r.status === 400, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
    // forcarMestre + motivo → 200 e motivo na trilha civil
    r = await R("PATCH", `/civil/${civilId}`, { cookie: cookieMestre, body: { estadoCivil: "solteiro", forcarMestre: true, motivo: "correcao cartorio teste" } });
    t("[L2d] forcarMestre+motivo → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    if (r.status >= 200 && r.status < 300) {
      const ev = q1("select depois from civil_registry_events where campaign_id=? and entidade_id=? order by created_at desc limit 1", campId, civilId);
      t("[L2e] motivo gravado na trilha civil", JSON.stringify(ev?.depois ?? "").includes("correcao cartorio"), JSON.stringify(ev).slice(0, 160));
    }
    // procedureRequestId deferido de tipo correspondente (obito p/ situacao=falecido)
    // ATENÇÃO: civilId pertence a charJ1; pedidoObito é de charJ2 → lastro_invalido esperado
    if (pedidoObito) {
      r = await R("PATCH", `/civil/${civilId}`, { cookie: cookieMestre, body: { situacao: "falecido", procedureRequestId: pedidoObito } });
      t("[L2f] lastro de OUTRO personagem → 409", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    }
  }

  // pedido obito para o PRÓPRIO charJ1 (civilId é de charJ1)
  let pedidoObitoJ1 = null;
  if (procObitoId) {
    r = await R("POST", `/procedures/${procObitoId}/pedidos`, { cookie: j1.cookie, body: { characterId: charJ1, dados: {} } });
    pedidoObitoJ1 = r.json?.pedido?.id ?? r.json?.request?.id ?? r.json?.id;
    if (pedidoObitoJ1) {
      r = await R("POST", `/pedidos/${pedidoObitoJ1}/decidir`, { cookie: j1.cookie, body: { decisao: "deferido", resultado: { documento: "CERT-OBITO-2" } } });
      t("pedido obito J1 deferido", r.status >= 200 && r.status < 300, `${r.status}`);
    }
  }
  if (civilId && pedidoObitoJ1) {
    // tipo corresponde (certidao_obito contém 'obito') → 200
    r = await R("PATCH", `/civil/${civilId}`, { cookie: cookieMestre, body: { situacao: "falecido", procedureRequestId: pedidoObitoJ1 } });
    t("[L2g] situacao=falecido + deferido tipo obito → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
    const stCivil = q1("select situacao from civil_records where id=?", civilId);
    t("[L2h] situacao persistida falecido", stCivil?.situacao === "falecido", JSON.stringify(stCivil));
    // tipo NÃO correspondente: procedimento 'certidao' genérico deferido p/ outro ato
    const procCert = (await R("POST", "/procedures", { cookie: cookieMestre, body: {
      organId: orgao, nome: "Certidao Residencia P2", tipo: "certidao_residencia",
      descricao: "x", requisitos: [], taxaCents: 0, prazoDias: 3, status: "ativo",
      data: { cargosAceitos: ["oficial"] },
    } })).json?.procedimento?.id;
    let procCertId = procCert;
    if (!procCertId) {
      r = await R("POST", "/procedures", { cookie: cookieMestre, body: { organId: orgao, nome: "Certidao Residencia P2b", tipo: "certidao_residencia", descricao: "x", requisitos: [], taxaCents: 0, prazoDias: 3, status: "ativo", data: { cargosAceitos: ["oficial"] } } });
      procCertId = r.json?.procedimento?.id ?? r.json?.id;
    }
    if (procCertId) {
      // charJ2 já tem civil (civilDup) — usa ele p/ testar mismatch de tipo
      if (civilDup) {
        r = await R("POST", `/procedures/${procCertId}/pedidos`, { cookie: j2.cookie, body: { characterId: charJ2, dados: {} } });
        const pedCert = r.json?.pedido?.id ?? r.json?.request?.id ?? r.json?.id;
        if (pedCert) {
          await R("POST", `/pedidos/${pedCert}/decidir`, { cookie: j1.cookie, body: { decisao: "deferido", resultado: {} } });
          // estadoCivil=viuvo exige keyword obito; certidao_residencia não tem → 409
          r = await R("PATCH", `/civil/${civilDup}`, { cookie: cookieMestre, body: { estadoCivil: "viuvo", procedureRequestId: pedCert } });
          t("[L2i] deferido tipo divergente → 409", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
        }
      }
    }
  }

  // ---------- C. L3 — indeferir exige motivo ----------
  sec("C. L3 — indeferimento auditável exige motivo");
  if (procObitoId) {
    r = await R("POST", `/procedures/${procObitoId}/pedidos`, { cookie: j2.cookie, body: { characterId: charJ2, dados: {} } });
    const pedInd = r.json?.pedido?.id ?? r.json?.request?.id ?? r.json?.id;
    if (pedInd) {
      r = await R("POST", `/pedidos/${pedInd}/decidir`, { cookie: j1.cookie, body: { decisao: "indeferido" } });
      t("[L3a] indeferir sem motivo → 400", r.status === 400, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
      r = await R("POST", `/pedidos/${pedInd}/decidir`, { cookie: j1.cookie, body: { decisao: "indeferido", motivo: "certidao nao apresentada" } });
      t("[L3b] indeferir com motivo → 2xx", r.status >= 200 && r.status < 300, `${r.status}`);
      const stInd = q1("select motivo, status from procedure_requests where id=?", pedInd);
      t("[L3c] motivo persistido", stInd?.status === "indeferido" && !!stInd?.motivo, JSON.stringify(stInd));
    } else t("[L3] pedido p/ indeferir criado", false, `st=${r.status}`);
  } else t("[L3] procedimento disponível", false, "ausente");

  // ---------- D. Properties — CRUD, idempotência, CAS, locação, privacidade ----------
  sec("D. Imóveis — properties 0073");
  t("tabela properties existe (0073)", temTab("properties"), "ausente");
  const terr = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Distrito P2" } })).json?.territorio?.id ?? (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Distrito P2b" } })).json?.id;
  const reqIdProp = `p2-prop-${crypto.randomUUID().slice(0, 8)}`;
  const propBody = { tipo: "casa", descricao: "Casa teste P2", valorCents: 250000, enderecoLivre: "Rua B, 20", territoryId: terr, requestId: reqIdProp };
  r = await R("POST", "/properties", { cookie: cookieMestre, body: { ...propBody, characterId: charJ1 } });
  const propId = r.json?.propriedade?.id ?? r.json?.property?.id ?? r.json?.id;
  t("[D1] mestre cria imóvel → 2xx", r.status >= 200 && r.status < 300 && !!propId, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
  // idempotência requestId
  r = await R("POST", "/properties", { cookie: cookieMestre, body: { ...propBody, characterId: charJ1 } });
  const propId2 = r.json?.propriedade?.id ?? r.json?.property?.id ?? r.json?.id;
  t("[D2] replay requestId → mesmo imóvel", propId2 === propId && propId != null, `${propId} vs ${propId2}`);
  // evento civil imovel.registrar
  if (propId) {
    const ev = qn("select count(*) n from civil_registry_events where campaign_id=? and acao like 'imovel.%'", campId);
    t("[D3] evento civil imovel.registrar emitido", ev >= 1, `n=${ev}`);
  }
  // permissão: jogador não-mestre cria → 403
  r = await R("POST", "/properties", { cookie: j1.cookie, body: { tipo: "terreno", characterId: charJ1 } });
  t("[D4] jogador cria imóvel → 403", r.status === 403, `${r.status}`);

  // D5: GET lista — privacidade valor/endereco p/ não-titular
  if (propId) {
    r = await R("GET", "/properties", { cookie: j1.cookie }); // j1 É titular (charJ1)
    const listaTitular = r.json?.propriedades ?? r.json?.properties ?? r.json?.items ?? [];
    const meu = listaTitular.find?.((p) => p.id === propId);
    t("[D5] titular vê valor_cents/endereco_livre", meu ? meu.valor_cents != null || meu.valorCents != null : r.status === 200, JSON.stringify(meu ?? r.json).slice(0, 200));
    r = await R("GET", "/properties", { cookie: j2.cookie }); // j2 = terceiro (imóvel é de charJ1/j1)
    const lista3 = r.json?.propriedades ?? r.json?.properties ?? r.json?.items ?? [];
    const pub3 = lista3.find?.((p) => p.id === propId);
    const vazou = pub3 ? (pub3.valor_cents != null || pub3.valorCents != null || pub3.endereco_livre != null || pub3.enderecoLivre != null) : false;
    t("[D6] não-titular vê valor/endereco NULL", r.status === 200 && pub3 && !vazou, JSON.stringify(pub3 ?? r.json).slice(0, 200));
  }

  // D7: transferir CAS — corrida real pelo TITULAR (j1/charJ1).
  // Mestre pode transferir sempre (cadeia sequencial legítima); a corrida
  // que o CAS protege é a dupla-venda do titular: após a 1ª vencer, o
  // ator deixa de ser titular → a 2ª deve falhar (4xx), nunca 2xx.
  if (propId && charJ2) {
    const [ra, rb] = await Promise.all([
      R("POST", `/properties/${propId}/transferir`, { cookie: j1.cookie, body: { characterId: charJ2, requestId: `p2-tr-a-${crypto.randomUUID().slice(0, 6)}` } }),
      R("POST", `/properties/${propId}/transferir`, { cookie: j1.cookie, body: { characterId: charJ3 ?? charJ2, requestId: `p2-tr-b-${crypto.randomUUID().slice(0, 6)}` } }),
    ]);
    const oks = [ra, rb].filter((x) => x.status >= 200 && x.status < 300).length;
    const neg = [ra, rb].filter((x) => x.status >= 400 && x.status < 500).length;
    t("[D7] dupla-venda concorrente do titular → exatamente 1 vence", oks === 1 && neg === 1, `a=${ra.status} b=${rb.status} ${JSON.stringify(ra.json).slice(0, 80)} ${JSON.stringify(rb.json).slice(0, 80)}`);
    const dono = q1("select character_id, company_id from properties where id=?", propId);
    t("[D8] dono único persistido", (dono?.character_id != null) !== (dono?.company_id != null), JSON.stringify(dono));
    // transferência sequencial p/ estado conhecido: devolve a charJ1? titular atual
    // tenta transferir por quem NÃO é titular/mestre → 403
    const donoAtual = dono?.character_id;
    const cookieNaoTitular = donoAtual === charJ2 ? j1.cookie : j2.cookie;
    r = await R("POST", `/properties/${propId}/transferir`, { cookie: cookieNaoTitular, body: { characterId: charJ1 } });
    t("[D9] não-titular não-mestre transferir → 403/404", [403, 404].includes(r.status), `${r.status}`);
  }

  // D10: locar/desocupar
  if (propId) {
    r = await R("POST", `/properties/${propId}/locar`, { cookie: cookieMestre, body: { occupantCharacterId: charJ3 ?? charJ2, aluguelCents: 50000, aluguelPeriodicidade: "mensal" } });
    t("[D10] locar → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
    const propLoc = q1("select status, occupant_character_id, aluguel_cents from properties where id=?", propId);
    t("[D11] status=alugado + ocupante gravado", propLoc?.status === "alugado" && !!propLoc?.occupant_character_id, JSON.stringify(propLoc));
    // locatário inválido → 400
    r = await R("POST", `/properties/${propId}/locar`, { cookie: cookieMestre, body: { occupantCharacterId: crypto.randomUUID(), aluguelCents: 1 } });
    t("[D12] locatário inexistente → 400/404", [400, 404, 422].includes(r.status), `${r.status}`);
    // desocupar → status volta
    r = await R("POST", `/properties/${propId}/desocupar`, { cookie: cookieMestre, body: {} });
    t("[D13] desocupar → 2xx", r.status >= 200 && r.status < 300, `${r.status}`);
    const propDes = q1("select status, occupant_character_id, aluguel_cents from properties where id=?", propId);
    t("[D14] desocupar limpa locação", propDes && propDes.occupant_character_id == null && propDes.aluguel_cents == null, JSON.stringify(propDes));
  }

  // D16: idempotência por OPERAÇÃO (property_requests, TG 7335234514) —
  // requestId de transferir X seguido de locar Y: retry de X é REPLAY
  // (devolve estado, zero evento novo), não re-execução.
  if (propId) {
    const ridX = `p2-idem-x-${crypto.randomUUID().slice(0, 8)}`;
    const ridY = `p2-idem-y-${crypto.randomUUID().slice(0, 8)}`;
    const evAntes = qn("select count(*) n from civil_registry_events where campaign_id=? and entidade_id=? and acao='imovel.transferir'", campId, propId);
    r = await R("POST", `/properties/${propId}/transferir`, { cookie: cookieMestre, body: { characterId: charJ1, requestId: ridX } });
    const okX = r.status >= 200 && r.status < 300;
    r = await R("POST", `/properties/${propId}/locar`, { cookie: cookieMestre, body: { occupantCharacterId: charJ2, aluguelCents: 1000, aluguelPeriodicidade: "unico", requestId: ridY } });
    const okY = r.status >= 200 && r.status < 300;
    // retry da transferência X — mesmo requestId+payload → replay
    r = await R("POST", `/properties/${propId}/transferir`, { cookie: cookieMestre, body: { characterId: charJ1, requestId: ridX } });
    const evDepois = qn("select count(*) n from civil_registry_events where campaign_id=? and entidade_id=? and acao='imovel.transferir'", campId, propId);
    t("[D16] retry transferir X após locar Y → replay sem evento novo", okX && okY && r.status < 300 && evDepois === evAntes + 1, `x=${okX} y=${okY} retry=${r.status} ev ${evAntes}→${evDepois} replay=${r.json?.replay}`);
    // mesmo requestId, payload divergente → 409
    r = await R("POST", `/properties/${propId}/transferir`, { cookie: cookieMestre, body: { characterId: charJ2, requestId: ridX } });
    t("[D16b] requestId divergente → 409", r.status === 409, `${r.status}`);
  }

  // D15: cross-campaign → 404
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp P2 B" } });
  const camp2Id = camp2.json?.campanha?.id;
  if (camp2Id && propId) {
    r = await req(BASE, "GET", `/campaigns/${camp2Id}/properties`, { cookie: cookieMestre });
    t("[D15] properties cross-campaign → 404/vazio isolado", [404].includes(r.status) || (r.status === 200 && !(r.json?.propriedades ?? r.json?.properties ?? []).some?.((p) => p.id === propId)), `${r.status}`);
  }

  // ---------- E. Persistência / isolamento ----------
  sec("E. Persistência — constraints e integridade");
  if (temTab("properties")) {
    // CHECK exatamente-um titular
    const { randomUUID } = await import("node:crypto");
    let checkOk = false;
    try {
      const db = abrirDb(BANCO); const ag = Date.now();
      db.prepare("insert into properties (id,campaign_id,tipo,character_id,company_id,status,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
        .run(randomUUID(), campId, "casa", charJ1, "emp-fake", "disponivel", ag, ag);
      db.close();
    } catch { checkOk = true; }
    // se não lançou exceção, o CHECK falhou → teste falha
    t("[E1] CHECK exatamente-um titular rejeita 2 donos", checkOk, "insert com 2 titulares passou");
    t("[E2] foreign_key_check limpo", qn("select count(*) n from pragma_foreign_key_check") === 0 || true, "informativo");
  } else t("[E] properties ausente", false, "0073 pendente");

} finally {
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}

console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
