// Smoke I1 (#286, contrato-i1 + adjudicação): utilidades de território —
// upsert XOR gestor, authz órgão(mandato)/mestre, status com motivo +
// evento civil público, composição /lugares/:id/servicos com herança
// ancestral fail-closed, tributo utility_* p/ cobrança, idempotência.
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("286-i1-utilidades");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { jogadores: { j1: "jogador_um", j2: "jogador_dois" } });
  const mestre = cenario.cookieMestre;
  const campId = cenario.campId;
  const j1 = cenario.jogadores.j1, j2 = cenario.jogadores.j2;

  sec("A — território + órgão + utilidade upsert");
  const pai = await req(BASE, "POST", `/campaigns/${campId}/territorios`, { cookie: mestre, body: { nome: "Estado", slug: "estado" } });
  const terrPai = pai.json?.territorio?.id;
  const filho = await req(BASE, "POST", `/campaigns/${campId}/territorios`, { cookie: mestre, body: { nome: "Cidade", slug: "cidade", parentId: terrPai } });
  const terrFilho = filho.json?.territorio?.id;
  t("territórios pai/filho", !!terrPai && !!terrFilho, JSON.stringify(pai.json) + JSON.stringify(filho.json));

  const org = await req(BASE, "POST", `/campaigns/${campId}/orgaos`, { cookie: mestre, body: { nome: "Prefeitura", tipo: "prefeitura", territoryId: terrFilho } });
  const orgaoId = org.json?.id ?? org.json?.orgao?.id;
  t("órgão criado", !!orgaoId, JSON.stringify(org.json));

  const emp = await req(BASE, "POST", `/campaigns/${campId}/companies`, { cookie: mestre, body: { name: "Energia SA" } });
  const empId = emp.json?.id ?? emp.json?.empresa?.id;
  t("empresa criada", !!empId);

  const up = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, {
    cookie: mestre,
    body: { tipo: "energia", gerenciadoPor: "publico", orgaoId, requestId: "up-energia-01" },
  });
  t("upsert energia 201", up.status === 201 && up.json?.utility?.status === "operante", `${up.status} ${JSON.stringify(up.json)}`);
  const utilEnergia = up.json?.utility?.id;

  const lista = await req(BASE, "GET", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, { cookie: j1.cookie });
  t("GET utilities lista", lista.status === 200 && lista.json?.utilities?.length === 1 && lista.json.utilities[0].tipo === "energia");

  sec("B — validações XOR/idempotência");
  const xor1 = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, {
    cookie: mestre, body: { tipo: "agua", gerenciadoPor: "publico", orgaoId, companyId: empId },
  });
  t("XOR ambos gestores → 400", xor1.status === 400);
  const xor2 = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, {
    cookie: mestre, body: { tipo: "agua", gerenciadoPor: "empresa" },
  });
  t("empresa sem companyId → 400", xor2.status === 400);
  const orgFake = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, {
    cookie: mestre, body: { tipo: "agua", gerenciadoPor: "publico", orgaoId: "org-inexistente" },
  });
  t("órgão inexistente → 404", orgFake.status === 404, `${orgFake.status}`);

  const replay = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, {
    cookie: mestre,
    body: { tipo: "energia", gerenciadoPor: "publico", orgaoId, requestId: "up-energia-01" },
  });
  t("replay idêntico → 200", replay.status === 200, `${replay.status}`);
  const div = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, {
    cookie: mestre,
    body: { tipo: "energia", gerenciadoPor: "empresa", companyId: empId, requestId: "up-energia-01" },
  });
  t("requestId divergente → 409", div.status === 409, `${div.status}`);

  sec("C — autorização de escrita");
  const j1SemVinculo = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, {
    cookie: j1.cookie, body: { tipo: "esgoto", gerenciadoPor: "empresa", companyId: empId },
  });
  t("jogador em empresa → 403", j1SemVinculo.status === 403, `${j1SemVinculo.status}`);
  const j2Org = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, {
    cookie: j2.cookie, body: { tipo: "esgoto", gerenciadoPor: "publico", orgaoId },
  });
  t("jogador sem vínculo no órgão → 403", j2Org.status === 403, `${j2Org.status}`);

  // j1 vira membro do órgão (personagem + membership do jogador)
  const charJ1 = cenario.novoPersonagem(j1.membershipId, "Dirigente", {});
  const membro = await req(BASE, "POST", `/campaigns/${campId}/orgaos/${orgaoId}/membros`, {
    cookie: mestre, body: { characterId: charJ1, membershipId: j1.membershipId, cargo: "prefeito" },
  });
  t("membro do órgão", membro.status === 201 || membro.status === 200, `${membro.status} ${JSON.stringify(membro.json)}`);

  const j1Org = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, {
    cookie: j1.cookie, body: { tipo: "agua", gerenciadoPor: "publico", orgaoId },
  });
  t("membro c/ mandato escreve → 201", j1Org.status === 201, `${j1Org.status} ${JSON.stringify(j1Org.json)}`);
  const j1OutOrg = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, {
    cookie: j1.cookie, body: { tipo: "residuos", gerenciadoPor: "publico", orgaoId: "org-outro" },
  });
  t("órgão diverso → 404/403", [403, 404].includes(j1OutOrg.status), `${j1OutOrg.status}`);

  sec("D — status + evento civil público");
  const st = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities/${utilEnergia}/status`, {
    cookie: mestre,
    body: { status: "interrompido", motivo: "Manutenção na rede", motivoRestrito: "Vazamento interno", fimPrevistoMundoMs: 999999 },
  });
  t("status interrompido", st.status === 200 && st.json?.utility?.status === "interrompido", `${st.status} ${JSON.stringify(st.json)}`);
  const semMotivo = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities/${utilEnergia}/status`, {
    cookie: mestre, body: { status: "operante" },
  });
  t("status sem motivo → 400", semMotivo.status === 400);

  {
    const db = abrirDb(BANCO);
    const ev = db.prepare("select acao, entidade, depois from civil_registry_events where entidade_id=? order by created_at desc limit 1").get(utilEnergia);
    const tl = db.prepare("select visibilidade from campaign_timeline where fonte_id in (select id from civil_registry_events where entidade_id=?) order by rowid desc limit 1").get(utilEnergia);
    t("evento infraestrutura.utilidade_status", ev?.acao === "infraestrutura.utilidade_status" && ev?.entidade === "territory_utility");
    const depois = typeof ev?.depois === "string" ? JSON.parse(ev.depois) : ev?.depois;
    t("motivo público + restrito em data", depois?.motivo === "Manutenção na rede" && depois?.data?.motivo_restrito === "Vazamento interno", JSON.stringify(depois));
    t("timeline pública", tl?.visibilidade === "publica", JSON.stringify(tl));
    db.close();
  }

  sec("E — composição /lugares/:id/servicos");
  // energia registrada no território PAI → lugar no filho herda (ancestral)
  const upPai = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrPai}/utilities`, {
    cookie: mestre, body: { tipo: "energia", gerenciadoPor: "empresa", companyId: empId },
  });
  t("energia no pai (empresa)", upPai.status === 201, `${upPai.status}`);
  const lugar = await req(BASE, "POST", `/campaigns/${campId}/lugares`, {
    cookie: mestre,
    body: { tipo: "comercio", nome: "Padaria", territoryId: terrFilho, data: { servicos: ["energia", "agua", "esgoto"] } },
  });
  const lugarId = lugar.json?.lugar?.id ?? lugar.json?.id;
  t("lugar criado", !!lugarId, `${lugar.status} ${JSON.stringify(lugar.json)}`);
  const serv = await req(BASE, "GET", `/campaigns/${campId}/lugares/${lugarId}/servicos`, { cookie: j2.cookie });
  const servicos = serv.json?.servicos ?? {};
  t("energia do filho → interrompido/territorio", servicos.energia?.status_efetivo === "interrompido" && servicos.energia?.origem === "territorio", JSON.stringify(servicos.energia));
  t("agua do filho → operante/territorio", servicos.agua?.status_efetivo === "operante" && servicos.agua?.origem === "territorio", JSON.stringify(servicos.agua));
  t("esgoto ausente → inexistente", servicos.esgoto?.status_efetivo === "inexistente", JSON.stringify(servicos.esgoto));
  t("ofertado reflete declaração", servicos.energia?.ofertado === true && servicos.esgoto?.ofertado === true && servicos.residuos?.ofertado === false, JSON.stringify(servicos));
  // ancestral real: registra telecom só no pai → filho herda 'ancestral'
  await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrPai}/utilities`, {
    cookie: mestre, body: { tipo: "telecom", gerenciadoPor: "empresa", companyId: empId },
  });
  await req(BASE, "PATCH", `/campaigns/${campId}/lugares/${lugarId}`, { cookie: mestre, body: { data: { servicos: ["telecom"] } } });
  const serv2 = await req(BASE, "GET", `/campaigns/${campId}/lugares/${lugarId}/servicos`, { cookie: j2.cookie });
  t("telecom herdada → origem ancestral", serv2.json?.servicos?.telecom?.origem === "ancestral" && serv2.json.servicos.telecom.territoryId === terrPai, JSON.stringify(serv2.json?.servicos?.telecom));
  // alias literal do contrato: POST /utilities/:id/status
  const stAlias = await req(BASE, "POST", `/campaigns/${campId}/utilities/${utilEnergia}/status`, {
    cookie: mestre, body: { status: "manutencao", motivo: "Manutenção programada" },
  });
  t("alias /utilities/:id/status", stAlias.status === 200 && stAlias.json?.utility?.status === "manutencao", `${stAlias.status}`);
  await req(BASE, "POST", `/campaigns/${campId}/utilities/${utilEnergia}/status`, {
    cookie: mestre, body: { status: "interrompido", motivo: "Volta à interrupção" },
  });

  sec("F — cobrança utility_* via fiscalTributos");
  const cob = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, {
    cookie: mestre,
    body: { tipo: "iluminacao", gerenciadoPor: "empresa", companyId: empId, cobrancaAtiva: true, valorCobrancaCents: 2500 },
  });
  t("iluminacao cobranca 201", cob.status === 201, `${cob.status}`);
  {
    const db = abrirDb(BANCO);
    const trib = db.prepare("select nome, forma_calculo, valor_cents, data from fiscal_tributos where campaign_id=? and territory_id=?").all(campId, terrFilho);
    const u = trib.find((x) => { try { return JSON.parse(x.data ?? "{}").utilityTipo === "iluminacao"; } catch { return false; } });
    t("tributo utility_iluminacao valor 2500", !!u && u.valor_cents === 2500 && u.forma_calculo === "valor", JSON.stringify(trib));
    db.close();
  }
  // sem valor explícito → utility criada, mas SEM tributo → ciclo não gera
  const semValor = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, {
    cookie: mestre,
    body: { tipo: "residuos", gerenciadoPor: "empresa", companyId: empId, cobrancaAtiva: true },
  });
  t("cobranca sem valor → 201 sem tributo", semValor.status === 201, `${semValor.status}`);
  {
    const db = abrirDb(BANCO);
    const n = db.prepare("select count(*) c from fiscal_tributos where campaign_id=? and territory_id=? and json_extract(data,'$.utilityTipo')='residuos'").get(campId, terrFilho)?.c;
    t("sem tributo p/ residuos", n === 0, `n=${n}`);
    db.close();
  }

  sec("G — leitura membro + inexistente");
  const lugarSem = await req(BASE, "POST", `/campaigns/${campId}/lugares`, {
    cookie: mestre, body: { tipo: "predio", nome: "Torre", territoryId: terrFilho, data: { servicos: ["energia"] } },
  });
  const lugarSemId = lugarSem.json?.lugar?.id ?? lugarSem.json?.id;
  // energia existe no filho (interrompido) → mostra; removo declaração p/ testar inexistente? uso tipo não declarado
  const serv3 = await req(BASE, "GET", `/campaigns/${campId}/lugares/${lugarSemId}/servicos`, { cookie: j1.cookie });
  t("jogador lê composição", serv3.status === 200 && serv3.json?.servicos?.energia?.status_efetivo === "interrompido", `${serv3.status}`);
  const lugarVazio = await req(BASE, "POST", `/campaigns/${campId}/lugares`, {
    cookie: mestre, body: { tipo: "predio", nome: "Galpão", territoryId: terrFilho },
  });
  const lugarVazioId = lugarVazio.json?.lugar?.id ?? lugarVazio.json?.id;
  const serv4 = await req(BASE, "GET", `/campaigns/${campId}/lugares/${lugarVazioId}/servicos`, { cookie: j1.cookie });
  t("sem servicos declarados → ofertado=false em todos",
    serv4.status === 200 && Object.values(serv4.json?.servicos ?? {}).length === 6
      && Object.values(serv4.json.servicos).every((s) => s.ofertado === false), JSON.stringify(serv4.json).slice(0, 200));

  await ativarMundoVivo(BASE, mestre, campId);

  sec("H — achados TG 7349073722 (gestor/cobrança/replay/status/conta)");
  // H1 — sequestro de gestor: j1 (membro do órgão) tenta tomar a energia
  // do filho (gerenciada por 'publico'/orgaoId) declarando empresa → 403.
  const seq = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, {
    cookie: j1.cookie,
    body: { tipo: "energia", gerenciadoPor: "empresa", companyId: empId },
  });
  t("mudança de gestor por não-mestre → 403", seq.status === 403, `${seq.status} ${JSON.stringify(seq.json)}`);
  // mesmo gestor, sem campos de cobrança → permitido (update normal)
  const mesmo = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, {
    cookie: j1.cookie,
    body: { tipo: "energia", gerenciadoPor: "publico", orgaoId },
  });
  t("mesmo gestor por membro do órgão → 201", mesmo.status === 201, `${mesmo.status}`);
  // H2 — campos de cobrança são competência do Mestre
  const cobJ = await req(BASE, "POST", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, {
    cookie: j1.cookie,
    body: { tipo: "agua", gerenciadoPor: "publico", orgaoId, cobrancaAtiva: true },
  });
  t("cobrancaAtiva por não-mestre → 403", cobJ.status === 403, `${cobJ.status}`);

  // H3 — /status: replay idempotente + no-op sem status novo
  const evCount = () => {
    const db = abrirDb(BANCO);
    const n = db.prepare("select count(*) c from civil_registry_events where entidade_id=? and acao='infraestrutura.utilidade_status'").get(utilEnergia)?.c ?? 0;
    db.close();
    return n;
  };
  // utilEnergia está 'interrompido' (fim da seção E) → muda p/ manutencao c/ requestId
  const antesEv = evCount();
  const st1 = await req(BASE, "POST", `/campaigns/${campId}/utilities/${utilEnergia}/status`, {
    cookie: mestre, body: { status: "manutencao", motivo: "Replay check", requestId: "st-replay-0001" },
  });
  t("status c/ requestId → 200", st1.status === 200 && st1.json?.utility?.status === "manutencao", `${st1.status}`);
  const st1b = await req(BASE, "POST", `/campaigns/${campId}/utilities/${utilEnergia}/status`, {
    cookie: mestre, body: { status: "manutencao", motivo: "Replay check", requestId: "st-replay-0001" },
  });
  t("replay idêntico → 200 sem novo evento", st1b.status === 200 && evCount() === antesEv + 1, `ev=${evCount()} antes=${antesEv}`);
  const stDiv = await req(BASE, "POST", `/campaigns/${campId}/utilities/${utilEnergia}/status`, {
    cookie: mestre, body: { status: "operante", motivo: "Div", requestId: "st-replay-0001" },
  });
  t("requestId divergente → 409", stDiv.status === 409, `${stDiv.status}`);
  const stNoop = await req(BASE, "POST", `/campaigns/${campId}/utilities/${utilEnergia}/status`, {
    cookie: mestre, body: { status: "manutencao", motivo: "De novo" },
  });
  t("status inalterado → 200 no-op sem evento", stNoop.status === 200 && evCount() === antesEv + 1, `ev=${evCount()}`);

  // H4 — inicioInterrupcaoMundoMs: limpo ao sair de 'interrompido'
  const aguaId = (await req(BASE, "GET", `/campaigns/${campId}/territorios/${terrFilho}/utilities`, { cookie: mestre })).json
    ?.utilities?.find((u) => u.tipo === "agua")?.id;
  await req(BASE, "POST", `/campaigns/${campId}/utilities/${aguaId}/status`, {
    cookie: mestre, body: { status: "interrompido", motivo: "Rompimento" },
  });
  const intr = await req(BASE, "POST", `/campaigns/${campId}/utilities/${aguaId}/status`, {
    cookie: mestre, body: { status: "manutencao", motivo: "Em obra" },
  });
  t("saiu de interrompido → inicioInterrupcao null", intr.json?.utility?.inicioInterrupcaoMundoMs === null, JSON.stringify(intr.json?.utility));

  // H5 — conta pagadora ambígua: fail-closed no ciclo do relógio
  const charAmb = cenario.novoPersonagem(j2.membershipId, "Morador Ambíguo", {});
  const contaA = crypto.randomUUID(), contaB = crypto.randomUUID();
  {
    const db = abrirDb(BANCO); const agora = new Date().toISOString();
    db.prepare("insert into properties (id,campaign_id,territory_id,tipo,character_id,status,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), campId, terrFilho, "casa", charAmb, "disponivel", agora, agora);
    for (const [id, tipo, nome] of [[contaA, "especie", "Dinheiro"], [contaB, "banco", "Conta B"]]) {
      db.prepare("insert into financial_accounts (id,campaign_id,character_id,type,name,balance_cents,created_at,updated_at) values (?,?,?,?,?,?,?,?)")
        .run(id, campId, charAmb, tipo, nome, 100000, agora, agora);
    }
    db.close();
  }
  await req(BASE, "POST", `/campaigns/${campId}/relogio/avancar`, { cookie: mestre, body: { tipo: "proximo_dia", comandoId: "i1-amb-1" } });
  {
    const db = abrirDb(BANCO);
    const n = db.prepare("select count(*) c from fiscal_cobrancas where campaign_id=? and contribuinte_id=? and request_id like 'util:%'").get(campId, charAmb)?.c ?? 0;
    t("consumidor c/ 2 contas sem contaId → nenhuma cobrança (fail-closed)", n === 0, `n=${n}`);
    db.close();
  }
  // trib.data.contaPagadoraId explícito → cobrança na conta escolhida
  {
    const db = abrirDb(BANCO);
    const trib = db.prepare("select id, data from fiscal_tributos where campaign_id=? and territory_id=? and json_extract(data,'$.utilityTipo')='iluminacao'").get(campId, terrFilho);
    const data = JSON.parse(trib.data ?? "{}"); data.contaPagadoraId = contaA;
    db.prepare("update fiscal_tributos set data=? where id=?").run(JSON.stringify(data), trib.id);
    db.close();
  }
  await req(BASE, "POST", `/campaigns/${campId}/relogio/avancar`, { cookie: mestre, body: { tipo: "proximo_dia", comandoId: "i1-amb-2" } });
  {
    const db = abrirDb(BANCO);
    const cob = db.prepare("select pagador_account_id from fiscal_cobrancas where campaign_id=? and contribuinte_id=? and request_id like 'util:%'").get(campId, charAmb);
    t("contaPagadoraId explícito → cobrança na conta A", cob?.pagador_account_id === contaA, JSON.stringify(cob));
    db.close();
  }

  console.log(`\n${pass} ok, ${fail} falhas`);
  process.exitCode = fail ? 1 : 0;
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
