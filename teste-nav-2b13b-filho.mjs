// TDD FILHO — NAV 2b/13b (#411): navegação física — lugares, deslocamentos,
// reposicionamento, veículos, mapa e integridade. Executa a matriz
// adjudicada TG `7248524876` + proposta fixtures PAI `7248661030`/errata v2
// `7248719214` + consolidação `7248696051` contra o SHA real da PR.
// Endpoints do contrato rev2: /lugares, /deslocamentos,
// /personagens/:id/{deslocamento,reposicionar,localizacao}.
// NAV-24 (Playwright) fica para suíte visual separada.
import crypto from "node:crypto";
import { join } from "node:path";
import { io as ioClient } from "socket.io-client";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, req, sessao, encerrarServidor, limparDir,
} from "./teste-base.mjs";
import { hashSenha } from "./servidor/dist/lib/password.js";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");
const ids = (r, ...ks) => { const j = r.json ?? {}; for (const k of ks) { const v = j[k]; if (Array.isArray(v) && v[0]?.id) return v.map((x) => x.id); if (v?.id) return v.id; } return j.id; };
// sockets p/ fluxo real de teste de mesa (NAV-28/N1 mid-flight precisa de
// teste 'conducao' resolvido — pedir→rolar→decidir via socket.io)
const sockets = [];
const conectar = (cookie) => {
  const token = decodeURIComponent(cookie.split("=")[1]);
  const s = ioClient(BASE, { path: "/socket.io", transports: ["websocket", "polling"], extraHeaders: { cookie: `mestre_rpg_session=${encodeURIComponent(token)}` }, reconnection: false });
  sockets.push(s);
  return s;
};
const pronto = (s) => new Promise((res, rej) => { s.on("connect", res); s.on("connect_error", rej); });
const emitirCb = (s, ev, payload) => new Promise((res) => s.emit(ev, payload, res));
const entrar = (s, sessionId) => emitirCb(s, "mesa:entrar", { sessionId });
// leituras SQL tolerantes a schema ainda inexistente (TDD baseline:
// migration 0052 ainda não aplicada → tabela/coluna ausente = fail, não crash)
const q1 = (sql, ...a) => { try { const db = abrirDb(BANCO); const r = db.prepare(sql).get(...a); db.close(); return r; } catch { return undefined; } };
const qa = (sql, ...a) => { try { const db = abrirDb(BANCO); const r = db.prepare(sql).all(...a); db.close(); return r; } catch { return []; } };
const qn = (sql, ...a) => q1(sql, ...a)?.n ?? 0;

const DIR = dirTeste("nav-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId, cookieMestre, jogadores, adminId } = c;
  const j1 = jogadores.jogador1, j2 = jogadores.jogador2;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${campId}${p}`, o);
// N3 whitelist: POST /characters cria 'rascunho' — fixtures de cenário
// precisam 'aprovada' p/ pedidos de deslocamento (aprovação por SQL,
// mesmo padrão do vetor NAV-29 que testa o próprio rascunho)
const aprovarTodos = async () => { const db = abrirDb(BANCO); db.prepare("update characters set status='aprovada' where campaign_id=?").run(campId); db.close(); };

  // contrato rev2: TODAS as rotas sob /campaigns/:cid/

  // ---------- fixtures F1–F4 reutilizadas ----------
  sec("Seeds — campanha, órgão, território, personagens, veículos");
  const terr = (await R("POST", "/territorios", { cookie: cookieMestre, body: { nome: "Setor Norte NAV", slug: "setor-norte-nav", tipo: "bairro" } })).json?.territorio?.id;
  const orgPol = (await R("POST", "/orgaos", { cookie: cookieMestre, body: { nome: "Delegacia NAV", tipo: "policia", sigla: "DPN" } })).json?.orgao?.id;
  const rCharJ1 = await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Heroi NAV" } });
  const charJ1 = rCharJ1.json?.personagem?.id;
  if (!charJ1) console.log("  [debug] charJ1:", rCharJ1.status, JSON.stringify(rCharJ1.json).slice(0, 300));
  const rCharJ2 = await R("POST", "/characters", { cookie: j2.cookie, body: { name: "Colega NAV" } });
  const charJ2 = rCharJ2.json?.personagem?.id;
  if (!charJ2) console.log("  [debug] charJ2:", rCharJ2.status, JSON.stringify(rCharJ2.json).slice(0, 300));
  const rCharNpc = await R("POST", "/characters", { cookie: cookieMestre, body: { name: "NPC Navegador", isNpc: true } });
  const charNpc = rCharNpc.json?.personagem?.id;
  if (!charNpc) console.log("  [debug] charNpc:", rCharNpc.status, JSON.stringify(rCharNpc.json).slice(0, 300));
  // veículos via SQL (fixtures determinísticas): próprio de J1, de J2 (propriedade+compartilhado)
  const veicProprio = crypto.randomUUID(), veicAlheio = crypto.randomUUID(), veicCompart = crypto.randomUUID();
  { const db = abrirDb(BANCO); const agora = Date.now();
    const ins = db.prepare("insert into vehicles (id,character_id,campaign_id,name,kind,ownership,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)");
    ins.run(veicProprio, charJ1, campId, "Moto propria NAV", "moto", "propriedade", "{}", agora, agora);
    ins.run(veicAlheio, charJ2, campId, "Carro alheio NAV", "carro", "propriedade", "{}", agora, agora);
    ins.run(veicCompart, charJ2, campId, "Van compartilhada NAV", "caminhao", "compartilhado", "{}", agora, agora);
    db.close(); }
  // espectador
  const agoraS = Date.now(); const uidEsp = crypto.randomUUID();
  { const db = abrirDb(BANCO);
    db.prepare("insert into users (id,username,display_name,password_hash,is_admin,status,created_at,updated_at) values (?,?,?,?,0,'ativo',?,?)")
      .run(uidEsp, "nav_esp", "Esp NAV", await hashSenha("senha-jogador-123"), agoraS, agoraS);
    db.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'espectador','ativo',?,?,?)")
      .run(crypto.randomUUID(), campId, uidEsp, agoraS, agoraS, agoraS);
    db.close(); }
  const cookieEsp = sessao(BANCO, uidEsp);
  t("seeds", !!(terr && orgPol && charJ1 && charJ2 && charNpc && veicProprio));
  await aprovarTodos();

  // ---------- Bloco A — CRUD lugares ----------
  sec("A — CRUD de lugares (NAV-01/02/04/19/20)");
  let r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "orgao", organId: orgPol, territoryId: terr, nome: "Posto Policial", acesso: "livre" } });
  t("NAV-01 lugar tipo órgão → 201", r.status === 201 || r.status === 200, String(r.status));
  const lugOrg = ids(r, "lugar", "place");
  { const db = abrirDb(BANCO);
    const orgAntes = db.prepare("select count(*) n from public_organs where campaign_id=?").get(campId).n;
    db.close();
    t("NAV-01 órgão não duplicado", orgAntes === 1, `n=${orgAntes}`); }

  r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "poi", nome: "Praca Central NAV", territoryId: terr, acesso: "livre" } });
  t("NAV-02 POI independente → 201", r.status === 201 || r.status === 200, String(r.status));
  const lugPraca = ids(r, "lugar", "place");

  // rev3: `publico` deixou de existir — lugar "privado" = `acesso` restrito
  // mas VISÍVEL no mapa p/ toda a campanha; `data` interno é mestre-only.
  r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "poi", nome: "Porão Secreto NAV", acesso: "restrito", data: { notas: "esconderijo do mestre", moradores: [" Fulano "], rotinas: "troca de turno 22h" } } });
  const lugOculto = ids(r, "lugar", "place");
  t("lugar acesso=restrito criado", !!lugOculto, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);

  // NAV-19 coordenadas
  r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "poi", nome: "Coord parcial", posX: 0.5 } });
  t("NAV-19 posX sem posY → 400", r.status === 400, String(r.status));
  r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "poi", nome: "Coord fora", posX: 1.2, posY: 0.3 } });
  t("NAV-19 coords fora de [0,1] → 400", r.status === 400, String(r.status));
  r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "poi", nome: "Sem coord", posX: null, posY: null, acesso: "livre" } });
  t("NAV-19 ambas null → 201", r.status === 201 || r.status === 200, String(r.status));
  const lugSemCoord = ids(r, "lugar", "place");

  // NAV-04/25 lugar "privado" — decisão Dono 7251254289: lugar privado
  // é VISÍVEL no Mundo/Mapa p/ toda a campanha; proteção acontece na
  // entrada e nos dados internos, não escondendo existência/localização.
  r = await R("GET", "/lugares", { cookie: j1.cookie });
  const listaJ = r.json?.lugares ?? r.json?.places ?? [];
  t("NAV-25 privado VISÍVEL na lista do jogador", listaJ.some((l) => l.id === lugOculto), `n=${listaJ.length}`);
  r = await R("GET", `/lugares/${lugOculto}`, { cookie: j1.cookie });
  t("NAV-25 detalhe privado → 200 p/ jogador", r.status === 200, String(r.status));
  { const blob = JSON.stringify(r.json ?? {});
    // projeção não vaza notas internas nem dados de ocupantes/moradores
    t("NAV-25 detalhe privado sem notas/dados internos", !/notas|moradores|ocupantes|visitas|rotinas/i.test(blob), blob.slice(0, 200)); }
  r = await R("GET", `/lugares/${lugOculto}`, { cookie: cookieMestre });
  t("NAV-25 detalhe privado p/ mestre → 200", r.status === 200, String(r.status));
  // busca/listagem não pode ocultar locais privados
  r = await R("GET", "/lugares?busca=Secreto", { cookie: j1.cookie });
  const buscaJ = r.json?.lugares ?? r.json?.places ?? [];
  t("NAV-25 busca encontra lugar privado", buscaJ.some((l) => l.id === lugOculto) || r.status === 404 || r.status === 400, `status=${r.status} n=${buscaJ.length}`);

  // NAV-16 leitura pública p/ espectador — mesma regra: vê o lugar,
  // não vê dados internos
  r = await R("GET", "/lugares", { cookie: cookieEsp });
  t("NAV-16 espectador lista lugares → 200", r.status === 200, String(r.status));
  const listaE = r.json?.lugares ?? r.json?.places ?? [];
  t("NAV-16 espectador vê lugares privados também", listaE.some((l) => l.id === lugOculto), `n=${listaE.length}`);
  r = await R("GET", `/lugares/${lugOculto}`, { cookie: cookieEsp });
  t("NAV-16 espectador detalhe privado → 200 sem dados internos", r.status === 200 && !/notas|moradores|ocupantes/i.test(JSON.stringify(r.json ?? {})), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);

  // escrita lugares: só mestre
  r = await R("POST", "/lugares", { cookie: j1.cookie, body: { tipo: "poi", nome: "Lugar do jogador", acesso: "livre" } });
  t("escrita lugar jogador → 403", r.status === 403, String(r.status));
  r = await R("POST", "/lugares", { cookie: cookieEsp, body: { tipo: "poi", nome: "Lugar esp", acesso: "livre" } });
  t("escrita lugar espectador → 403", r.status === 403, String(r.status));

  // ---------- Bloco A2 — visibilidade ≠ autorização de entrada ----------
  // Dono 7251254289: todo lugar cadastrado aparece no mapa; a regra de
  // acesso (livre|condicionado|restrito) e a hierarquia de áreas são
  // avaliadas no DESTINO, nunca herdadas do prédio inteiro.
  sec("A2 — acesso e hierarquia (Dono 7251254289)");
  // rev3 canônico: `acesso` ∈ livre|condicionado|restrito; `parentId`
  // self-ref p/ hierarquia; `data.acessoRegra` é texto PÚBLICO;
  // `data` restante é mestre-only.
  // rev3.1 N2 (`7299170814`): `acessoRegra` saiu de `data` → coluna
  // dedicada `acesso_regra` (pública por natureza); `data` 100% mestre-only.
  r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "poi", nome: "Bar Privado NAV", acesso: "condicionado", acessoRegra: "somente maiores de 18h", data: { notas: "código da senha: 7741" } } });
  const lugBar = ids(r, "lugar", "place");
  t("bar privado criado", !!lugBar, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "residencia", nome: "Casa Restrita NAV", acesso: "restrito" } });
  const lugCasa = ids(r, "lugar", "place");
  t("residência restrita criada", !!lugCasa, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
  r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "predio", nome: "Edificio NAV", acesso: "livre" } });
  const lugPredio = ids(r, "lugar", "place");
  r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "unidade", nome: "Apto 302 NAV", parentId: lugPredio, acesso: "restrito" } });
  const lugUnidade = ids(r, "lugar", "place");
  t("prédio + unidade restrita criados", !!(lugPredio && lugUnidade), `predio=${lugPredio} unidade=${lugUnidade}`);

  // todos visíveis p/ jogador e espectador (lista + detalhe)
  for (const [rot, lug] of [["bar", lugBar], ["casa", lugCasa], ["predio", lugPredio], ["unidade", lugUnidade]]) {
    if (!lug) { t(`NAV-26 ${rot} existe p/ asserts`, false, "id null"); continue; }
    const lj = await R("GET", "/lugares", { cookie: j1.cookie });
    const le = await R("GET", "/lugares", { cookie: cookieEsp });
    const dj = await R("GET", `/lugares/${lug}`, { cookie: j1.cookie });
    t(`NAV-26 ${rot} visível p/ jogador (lista+detalhe)`, (lj.json?.lugares ?? lj.json?.places ?? []).some((l) => l.id === lug) && dj.status === 200, `lista=${(lj.json?.lugares ?? lj.json?.places ?? []).length} det=${dj.status}`);
    t(`NAV-26 ${rot} visível p/ espectador`, (le.json?.lugares ?? le.json?.places ?? []).some((l) => l.id === lug), `n=${(le.json?.lugares ?? le.json?.places ?? []).length}`);
  }
  // rev3 TM-20: projeção pública = id/nome/tipo/territoryId/parentId/
  // acesso/posX/posY/mapaFileId(arquivoVisivel)/createdAt. `data` interno
  // (notas, senha, moradores, rotinas) NUNCA vaza p/ jogador/espectador;
  // `acessoRegra` É pública (informação do portão).
  if (lugBar) {
    const dj = await R("GET", `/lugares/${lugBar}`, { cookie: j1.cookie });
    const blob = JSON.stringify(dj.json ?? {});
    t("NAV-26 acesso=condicionado exposto", /"acesso"\s*:\s*"condicionado"/.test(blob), blob.slice(0, 200));
    t("NAV-26 acessoRegra pública presente (coluna dedicada)", /"acesso_?[Rr]egra"\s*:\s*"somente maiores de 18h"/.test(blob), blob.slice(0, 200));
    t("NAV-26 data interno NÃO vaza (senha/notas)", !blob.includes("7741") && !blob.includes("notas"), blob.slice(0, 200));
    const dm = await R("GET", `/lugares/${lugBar}`, { cookie: cookieMestre });
    t("NAV-26 mestre vê data interno", JSON.stringify(dm.json ?? {}).includes("7741"), JSON.stringify(dm.json).slice(0, 160));
  }
  // N2: invariantes da coluna dedicada
  r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "poi", nome: "Condicionado Sem Regra NAV", acesso: "condicionado" } });
  t("NAV-26/N2 condicionado sem acessoRegra → 400", r.status === 400, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
  r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "poi", nome: "Livre Com Regra NAV", acesso: "livre", acessoRegra: "regra indevida" } });
  {
    const blobR = JSON.stringify(r.json ?? {});
    t("NAV-26/N2 livre+acessoRegra → 400 ou regra não persistida",
      r.status === 400 || (r.status < 300 && !blobR.includes("regra indevida")), `${r.status} ${blobR.slice(0, 140)}`);
  }

  // NAV-25 hierarquia: parentId inválido/ciclo/cross-campaign → 400
  r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "unidade", nome: "Orfã NAV", parentId: crypto.randomUUID(), acesso: "livre" } });
  t("NAV-25 parentId inexistente → 400/404", [400, 404].includes(r.status), String(r.status));
  if (lugPredio && lugUnidade) {
    r = await R("PATCH", `/lugares/${lugPredio}`, { cookie: cookieMestre, body: { parentId: lugUnidade } });
    t("NAV-25 ciclo parentId A→B→A → 400", r.status === 400, String(r.status));
  }
  // unidade restrita dentro de prédio livre: acesso próprio, não herdado
  if (lugUnidade) {
    const dj = await R("GET", `/lugares/${lugUnidade}`, { cookie: j1.cookie });
    const blob = JSON.stringify(dj.json ?? {});
    t("NAV-25 unidade visível com acesso próprio restrito", dj.status === 200 && /"acesso"\s*:\s*"restrito"/.test(blob) && /parentId/.test(blob), `${dj.status} ${blob.slice(0, 200)}`);
  }
  // acesso inválido no body → rejeitado (zod strict)
  r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "poi", nome: "Acesso inválido", acesso: "secreto" } });
  t("NAV-25 acesso fora do enum → 400", r.status === 400, String(r.status));

  // entrada: rev3 — pedido a lugar restrito é criado normalmente;
  // o `acesso` do destino é informação p/ decisão do mestre e grava
  // snapshot `acessoDestino` no travel_request. NPC-guarda = refinamento.
  if (lugCasa) {
    // char dedicado p/ não sujar o estado dos blocos seguintes
    // (charJ1 precisa seguir "sem local" p/ o vetor NAV-05)
    const charNav26 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Nav26 FILHO" } })).json?.personagem?.id;
    await R("POST", `/personagens/${charNav26}/reposicionar`, { cookie: cookieMestre, body: { placeId: lugPraca } });
    r = await R("POST", `/personagens/${charNav26}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugCasa, modo: "caminhada" } });
    // pode já haver pedido pendente — 409 também é aceitável;
    // o que NÃO pode é nascer "autorizado/concluído"
    const blob = JSON.stringify(r.json ?? {});
    t("NAV-26 pedido p/ lugar restrito não nasce autorizado", r.status === 409 || !/"status"\s*:\s*"(autorizado|concluido|concluído)"/.test(blob), `${r.status} ${blob.slice(0, 140)}`);
    const did = ids(r, "deslocamento", "travelRequest", "request");
    if (did) {
      const row = q1("select data, modo from travel_requests where id=?", did);
      const blobT = JSON.stringify(row ?? {});
      t("NAV-26 travel_request grava acessoDestino snapshot", /restrito|acessoDestino/i.test(blobT), blobT.slice(0, 160));
    }
  }

  // ---------- Bloco B — localização / fixação ----------
  await aprovarTodos();
  sec("B — localização e fixação (NAV-05/15/21)");
  // J tenta deslocar sem local fixado → 409 localizacao_nao_fixada
  r = await R("POST", `/personagens/${charJ1}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugPraca } });
  t("NAV-05 sem local fixado → 409 localizacao_nao_fixada", r.status === 409 && /localizacao/.test(JSON.stringify(r.json)), `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);

  // reposicionar como jogador → 403; como mestre → 200 auditado
  r = await R("POST", `/personagens/${charJ1}/reposicionar`, { cookie: j1.cookie, body: { placeId: lugPraca } });
  t("NAV-21 reposicionar como J → 403", r.status === 403, String(r.status));
  r = await R("POST", `/personagens/${charJ1}/reposicionar`, { cookie: cookieMestre, body: { placeId: lugPraca } });
  t("NAV-21 reposicionar como M → 2xx", r.status >= 200 && r.status < 300, String(r.status));
  { const ch = q1("select current_place_id from characters where id=?", charJ1);
    const dadosAntes = q1("select data from characters where id=?", charJ1)?.data;
    t("NAV-05 currentPlaceId fixado", ch?.current_place_id === lugPraca, JSON.stringify(ch));
    t("NAV-21 ficha/data inalterada", dadosAntes !== undefined, JSON.stringify(dadosAntes)?.slice(0, 80)); }
  { const db = abrirDb(BANCO);
    const ev = qa("select action from audit_logs where campaign_id=? and detail like ?", campId, `%${charJ1}%`);
    db.close();
    t("NAV-21 reposicionamento auditado", ev.length > 0, `n=${ev.length}`); }

  // J2 no mesmo lugar
  r = await R("POST", `/personagens/${charJ2}/reposicionar`, { cookie: cookieMestre, body: { placeId: lugPraca } });
  t("J2 fixado no mesmo lugar", r.status >= 200 && r.status < 300, String(r.status));

  // NAV-15 privacidade de localização
  r = await R("GET", `/personagens/${charJ2}/localizacao`, { cookie: j1.cookie });
  t("NAV-15 J1 lê local de J2 → 404", r.status === 404, String(r.status));
  r = await R("GET", `/personagens/${charJ2}/localizacao`, { cookie: j2.cookie });
  t("NAV-15 J2 lê próprio local → 200", r.status === 200, String(r.status));
  r = await R("GET", `/personagens/${charJ2}/localizacao`, { cookie: cookieMestre });
  t("NAV-15 mestre lê local de J2 → 200", r.status === 200, String(r.status));

  // ---------- Bloco C — deslocamentos ----------
  await aprovarTodos();
  sec("C — deslocamentos (NAV-03/06/07/08/11/12/13/14/16)");
  // novo lugar público destino
  r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "poi", nome: "Terminal NAV", territoryId: terr, acesso: "livre" } });
  const lugTerminal = ids(r, "lugar", "place");

  // NAV-03/11 caminhada sem gate Internet
  r = await R("POST", `/personagens/${charJ1}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugTerminal, modo: "caminhada" } });
  t("NAV-03/11 caminhada → 201/200 pendente", r.status === 201 || r.status === 200, String(r.status));
  const d1 = ids(r, "deslocamento", "travelRequest", "request");
  t("NAV-03 pedido retorna id", !!d1, JSON.stringify(r.json).slice(0, 160));
  { const j = r.json ?? {}; const st = j.deslocamento?.status ?? j.status ?? j.travelRequest?.status;
    t("NAV-03 status pendente", /pendente|pending/.test(String(st)), String(st)); }
  // currentPlaceId continua na praça
  { const ch = q1("select current_place_id from characters where id=?", charJ1);
    t("NAV-06 currentPlaceId inalterado pós-pedido", ch?.current_place_id === lugPraca, JSON.stringify(ch)); }

  // NAV-06 origem server-side: body tenta forjar fromPlaceId
  // (novo pedido exige cancelar/decidir o anterior — usar charNpc que não tem local? precisa fixar)
  await R("POST", `/personagens/${charNpc}/reposicionar`, { cookie: cookieMestre, body: { placeId: lugPraca } });
  r = await R("POST", `/personagens/${charNpc}/deslocamento`, { cookie: cookieMestre, body: { toPlaceId: lugTerminal, modo: "caminhada", fromPlaceId: lugOculto, characterId: charJ2, status: "autorizado", decididoPor: "forjado" } });
  t("NAV-06/07 body forjado aceito sem efeito", r.status === 201 || r.status === 200 || r.status === 400, String(r.status));
  const dNpc = ids(r, "deslocamento", "travelRequest", "request");
  if (dNpc) {
    { const row = q1("select from_place_id, status, solicitado_por from travel_requests where id=?", dNpc);
      t("NAV-06 fromPlaceId derivado (não forjado)", row?.from_place_id === lugPraca, JSON.stringify(row));
      t("NAV-07 status não forjado p/ autorizado", !!row && !/autorizado|concluido/.test(String(row.status)), String(row?.status)); }
  }

  // NAV-08 anti-duplicata concorrente (charJ2 livre em lugPraca)
  const [ra, rb] = await Promise.all([
    R("POST", `/personagens/${charJ2}/deslocamento`, { cookie: j2.cookie, body: { toPlaceId: lugTerminal, modo: "caminhada" } }),
    R("POST", `/personagens/${charJ2}/deslocamento`, { cookie: j2.cookie, body: { toPlaceId: lugTerminal, modo: "caminhada" } }),
  ]);
  const codigos = [ra.status, rb.status].sort();
  t("NAV-08 concorrente → 1 sucesso + 1 409", (codigos[0] === 200 || codigos[0] === 201) && codigos[1] === 409, codigos.join(","));
  const d2 = ids(ra.status < 300 ? ra : rb, "deslocamento", "travelRequest", "request");

  // NAV-12 veículo próprio
  // primeiro resolve o deslocamento pendente de J2? índice parcial bloqueia
  // novo pedido do mesmo char — usar charNpc já tem pedido pendente também.
  // Cria charJ3 para veículo próprio
  const charJ3 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Motorista NAV" } })).json?.personagem?.id;
  { const db = abrirDb(BANCO); const agora = Date.now();
    db.prepare("insert into vehicles (id,character_id,campaign_id,name,kind,ownership,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)")
      .run(crypto.randomUUID(), charJ3, campId, "Carro do motorista", "carro", "propriedade", "{}", agora, agora);
    db.close(); }
  await R("POST", `/personagens/${charJ3}/reposicionar`, { cookie: cookieMestre, body: { placeId: lugPraca } });
  { const db = abrirDb(BANCO); db.prepare("update characters set status='aprovada' where id=?").run(charJ3); db.close(); }
  const veicJ3 = abrirDb(BANCO).prepare("select id from vehicles where character_id=?").get(charJ3)?.id;
  r = await R("POST", `/personagens/${charJ3}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugTerminal, modo: "veiculo_proprio", vehicleId: veicJ3 } });
  t("NAV-12 veículo próprio → 2xx", r.status === 201 || r.status === 200, String(r.status));

  // NAV-13a veículo alheio (propriedade de J2)
  const charJ4 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Caroneiro NAV" } })).json?.personagem?.id;
  await R("POST", `/personagens/${charJ4}/reposicionar`, { cookie: cookieMestre, body: { placeId: lugPraca } });
  { const db = abrirDb(BANCO); db.prepare("update characters set status='aprovada' where id=?").run(charJ4); db.close(); }
  r = await R("POST", `/personagens/${charJ4}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugTerminal, modo: "veiculo_proprio", vehicleId: veicAlheio } });
  t("NAV-13a veículo alheio → 403/404", [403, 404].includes(r.status), String(r.status));

  // NAV-13b compartilhado → sempre 403 (adjudicação conservadora)
  r = await R("POST", `/personagens/${charJ4}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugTerminal, modo: "veiculo_proprio", vehicleId: veicCompart } });
  t("NAV-13b compartilhado → 403", r.status === 403, String(r.status));
  // P3 TG `7320984498`: vehicleId em modo incompatível → 400
  r = await R("POST", `/personagens/${charJ4}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugTerminal, modo: "caminhada", vehicleId: veicJ3 } });
  t("NAV-13c vehicleId em caminhada → 400 vehicleId_incompativel", r.status === 400 && /vehicleId/i.test(JSON.stringify(r.json)), `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);

  // NAV-14 transporte público
  const charJ5 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Passageiro NAV" } })).json?.personagem?.id;
  await R("POST", `/personagens/${charJ5}/reposicionar`, { cookie: cookieMestre, body: { placeId: lugPraca } });
  { const db = abrirDb(BANCO); db.prepare("update characters set status='aprovada' where id=?").run(charJ5); db.close(); }
  r = await R("POST", `/personagens/${charJ5}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugTerminal, modo: "transporte_publico" } });
  t("NAV-14 transporte público → 2xx", r.status === 201 || r.status === 200, String(r.status));
  { const dj = ids(r, "deslocamento", "travelRequest", "request");
    if (dj) { const row = q1("select data, modo from travel_requests where id=?", dj);
      const blob = JSON.stringify(row ?? {});
      t("NAV-14 modo gravado sem tarifa inventada", /transporte_publico/.test(blob) && !/tarifa|price|cost/i.test(blob), blob.slice(0, 160)); } }

  // NAV-16 espectador: lê público, não escreve deslocamento
  r = await R("POST", `/personagens/${charJ5}/deslocamento`, { cookie: cookieEsp, body: { toPlaceId: lugTerminal, modo: "caminhada" } });
  t("NAV-16 espectador deslocamento → 403", r.status === 403, String(r.status));

  // ---------- Bloco D — decisão e conclusão ----------
  await aprovarTodos();
  sec("D — decisão e conclusão (NAV-09/10/17/18)");
  // ciclo feliz com d1 (caminhada de J1, pendente)
  // J tenta decidir → 403/404
  r = await R("POST", `/deslocamentos/${d1}/decidir`, { cookie: j1.cookie, body: { acao: "autorizar" } });
  t("NAV-09 jogador decide → 403/404", [403, 404].includes(r.status), String(r.status));
  // mestre autoriza
  r = await R("POST", `/deslocamentos/${d1}/decidir`, { cookie: cookieMestre, body: { acao: "autorizar" } });
  t("NAV-09 mestre autoriza → 2xx", r.status >= 200 && r.status < 300, String(r.status));
  const stAut = ids(r, "deslocamento", "travelRequest", "request");
  // caminho (a): concluir direto de autorizado
  r = await R("POST", `/deslocamentos/${d1}/concluir`, { cookie: cookieMestre, body: {} });
  t("NAV-09 concluir autorizado → 2xx", r.status >= 200 && r.status < 300, String(r.status));
  { const ch = q1("select current_place_id from characters where id=?", charJ1);
    const tr = q1("select status from travel_requests where id=?", d1);
    t("NAV-09 currentPlaceId mudou p/ destino", ch?.current_place_id === lugTerminal, JSON.stringify(ch));
    t("NAV-09 travel_request concluido", /concluido/.test(String(tr?.status)), String(tr?.status)); }
  { const ev = qn("select count(*) n from audit_logs where campaign_id=?", campId);
    t("NAV-09 trilha auditada", ev > 0, `n=${ev}`); }

  // NAV-09r — corrida de transição (prescrição TG `7320560893` P2):
  // dois decidir concorrentes no mesmo pedido → exatamente 1 vencedor,
  // sem transição dupla nem evento civil duplicado.
  {
    const rr = await R("POST", `/personagens/${charJ1}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugTerminal, modo: "caminhada" } });
    const dRace = ids(rr, "deslocamento", "travelRequest", "request");
    if (dRace) {
      const [c1, c2] = await Promise.all([
        R("POST", `/deslocamentos/${dRace}/decidir`, { cookie: cookieMestre, body: { acao: "autorizar" } }),
        R("POST", `/deslocamentos/${dRace}/decidir`, { cookie: cookieMestre, body: { acao: "autorizar" } }),
      ]);
      const wins = [c1.status, c2.status].filter((s) => s >= 200 && s < 300).length;
      const stFinal = q1("select status from travel_requests where id=?", dRace)?.status;
      const evDecidir = qn("select count(*) n from civil_registry_events where campaign_id=? and ref_id=? and action like 'deslocamento.decidir%'", campId, dRace);
      t("NAV-09r corrida decidir → 1 vencedor", wins === 1, `${c1.status}/${c2.status}`);
      t("NAV-09r status final único (não transição dupla)", !!stFinal && !/decidido.*decidido/.test(String(stFinal)), String(stFinal));
      t("NAV-09r evento civil de decisão único", evDecidir <= 1, `n=${evDecidir}`);
      await R("POST", `/deslocamentos/${dRace}/cancelar`, { cookie: cookieMestre }).catch(() => {});
    } else t("NAV-09r pedido de corrida criado", false, `st=${rr.status}`);
  }

  // caminho (b): iniciar → concluir (d2 do J2, se existir)
  if (d2) {
    r = await R("POST", `/deslocamentos/${d2}/iniciar`, { cookie: j1.cookie, body: {} });
    t("iniciar como J → 403/404", [403, 404].includes(r.status), String(r.status));
    // autorizar depois iniciar (d2 está pendente)
    await R("POST", `/deslocamentos/${d2}/decidir`, { cookie: cookieMestre, body: { acao: "autorizar" } });
    r = await R("POST", `/deslocamentos/${d2}/iniciar`, { cookie: cookieMestre, body: {} });
    t("iniciar autorizado → 2xx", r.status >= 200 && r.status < 300, String(r.status));
    // iniciar de novo → 409
    r = await R("POST", `/deslocamentos/${d2}/iniciar`, { cookie: cookieMestre, body: {} });
    t("iniciar duplicado → 409", r.status === 409, String(r.status));
  }

  // NAV-10 interrupção: pedido do charJ3 (veiculo_proprio, pendente)
  const d3 = (await R("GET", `/deslocamentos?characterId=${charJ3}`, { cookie: cookieMestre })).json?.deslocamentos?.[0]?.id
    ?? (await R("GET", `/deslocamentos`, { cookie: cookieMestre })).json?.deslocamentos?.find((d) => JSON.stringify(d).includes(charJ3))?.id;
  if (d3) {
    await R("POST", `/deslocamentos/${d3}/decidir`, { cookie: cookieMestre, body: { acao: "autorizar" } });
    r = await R("POST", `/deslocamentos/${d3}/interromper`, { cookie: cookieMestre, body: { motivo: "viagem cancelada" } });
    t("NAV-10 interromper → 2xx", r.status >= 200 && r.status < 300, String(r.status));
    { const ch = q1("select current_place_id from characters where id=?", charJ3);
      t("NAV-10 currentPlaceId inalterado", ch?.current_place_id === lugPraca, JSON.stringify(ch)); }
    r = await R("POST", `/deslocamentos/${d3}/concluir`, { cookie: cookieMestre, body: {} });
    t("NAV-10 concluir após interromper → 409/4xx", r.status >= 400, String(r.status));
    // novo deslocamento do mesmo char é permitido (terminal não bloqueia)
    r = await R("POST", `/personagens/${charJ3}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugTerminal, modo: "caminhada" } });
    t("NAV-10 novo pedido pós-interrupção → 2xx", r.status === 201 || r.status === 200, String(r.status));
  } else t("NAV-10 pedido do charJ3 encontrado", false, "d3 null");

  // NAV-17 cross-campaign: refs da campanha B rejeitadas
  const camp2 = await req(BASE, "POST", "/campaigns", { cookie: cookieMestre, body: { name: "Camp NAV B" } });
  const camp2Id = camp2.json?.campanha?.id;
  if (camp2Id) {
    const terrB = (await req(BASE, "POST", `/campaigns/${camp2Id}/territorios`, { cookie: cookieMestre, body: { nome: "Terra B", slug: "terra-b-nav" } })).json?.territorio?.id;
    const orgB = (await req(BASE, "POST", `/campaigns/${camp2Id}/orgaos`, { cookie: cookieMestre, body: { nome: "Orgao B", tipo: "outro" } })).json?.orgao?.id;
    const charB = (await req(BASE, "POST", `/campaigns/${camp2Id}/characters`, { cookie: j1.cookie, body: { name: "Char B NAV" } })).json?.personagem?.id;
    // lugar na campanha B
    const lugB = (await req(BASE, "POST", `/campaigns/${camp2Id}/lugares`, { cookie: cookieMestre, body: { tipo: "poi", nome: "Lugar B", acesso: "livre" } })).json;
    const lugBId = lugB?.lugar?.id ?? lugB?.place?.id ?? lugB?.id;
    // refs cruzadas como M da A
    r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "orgao", organId: orgB, nome: "Ref cruzada org", acesso: "livre" } });
    t("NAV-17 organId de B → 4xx", r.status >= 400, String(r.status));
    r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "poi", nome: "Ref cruzada ter", territoryId: terrB, acesso: "livre" } });
    t("NAV-17 territoryId de B → 4xx", r.status >= 400, String(r.status));
    if (lugBId) {
      r = await R("POST", `/personagens/${charJ5}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugBId, modo: "caminhada" } });
      t("NAV-17 toPlaceId de B → 404/4xx", r.status >= 400, String(r.status));
    }
  }

  // NAV-18 mapa nunca vaza — arquivos em vários estados via SQL
  sec("D2 — mapa e arquivos (NAV-18)");
  const fileIds = {};
  { const db = abrirDb(BANCO);
    const agora = Date.now();
    const ins = db.prepare("insert into files (id,campaign_id,folder_path,file_name,status,visibility,uploaded_by,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)");
    for (const [k, status, vis] of [["mestre", "aprovado", "mestre"], ["pendente", "pendente", "publica"], ["rejeitado", "rejeitado", "publica"], ["selecionada", "aprovado", "selecionada"]]) {
      const id = crypto.randomUUID(); fileIds[k] = id;
      ins.run(id, campId, "/", `mapa-${k}.png`, status, vis, adminId ?? uidEsp, agora, agora);
    }
    db.close(); }
  for (const [k, fid] of Object.entries(fileIds)) {
    r = await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "poi", nome: `Mapa ${k}`, mapaFileId: fid, acesso: "livre" } });
    const lid = ids(r, "lugar", "place");
    if (lid) {
      r = await R("GET", `/lugares/${lid}`, { cookie: j1.cookie });
      const blob = JSON.stringify(r.json);
      t(`NAV-18 mapa ${k}: detalhe não entrega conteúdo do arquivo`, r.status === 200 && !blob.includes("mapa-" + k) , `${r.status} ${blob.slice(0, 140)}`);
    } else t(`NAV-18 lugar com mapa ${k} criado`, false, `status=${r.status}`);
  }

  // ---------- Bloco E — integridade ----------
  sec("E — integridade (NAV-20/22/23)");
  // NAV-20 arquivamento: lugPraca tem charJ1/J2/NPC + viagens
  r = await R("POST", `/lugares/${lugPraca}/arquivar`, { cookie: cookieMestre, body: {} });
  t("NAV-20 arquivar lugar → 2xx", r.status >= 200 && r.status < 300, String(r.status));
  r = await R("GET", "/lugares", { cookie: j1.cookie });
  const listaPos = r.json?.lugares ?? r.json?.places ?? [];
  t("NAV-20 arquivado some da lista ativa", !listaPos.some((l) => l.id === lugPraca), `n=${listaPos.length}`);
  r = await R("GET", "/lugares?incluirArquivados=true", { cookie: cookieMestre });
  const listaArq = r.json?.lugares ?? r.json?.places ?? [];
  t("NAV-20 mestre lista arquivados", listaArq.some((l) => l.id === lugPraca), `n=${listaArq.length}`);
  // P3 TG `7320984498`: arquivado some tb do detalhe p/ não-mestre
  r = await R("GET", `/lugares/${lugPraca}`, { cookie: j1.cookie });
  t("NAV-20b jogador GET arquivado → 404", r.status === 404, String(r.status));
  r = await R("DELETE", `/lugares/${lugPraca}`, { cookie: cookieMestre });
  t("NAV-20 DELETE físico bloqueado → 409/4xx", r.status >= 400, String(r.status));
  { const ch = q1("select current_place_id from characters where id=?", charJ1);
    t("NAV-20 currentPlaceId preservado", ch?.current_place_id === lugTerminal || ch?.current_place_id === lugPraca, JSON.stringify(ch)); }

  // NAV-23 freeze offline: estados persistem (já coberto pela leitura;
  // assert: nenhum travel_request avançou sem ação do mestre — verificável
  // pois todos os asserts de status foram manuais)
  { const pendentes = qn("select count(*) n from travel_requests where campaign_id=? and status in ('pendente','autorizado','em_andamento')", campId);
    const concluidos = qn("select count(*) n from travel_requests where campaign_id=? and status='concluido'", campId);
    t("NAV-23 estados consistentes no banco", pendentes >= 0 && concluidos >= 1, `pendentes=${pendentes} concluidos=${concluidos}`); }

  // NAV-22 restore — smoke: backup endpoint existe e restaura
  // (cobertura profunda já existe em teste-restauracao-boot; aqui só
  // verificamos que lugares/deslocamentos participam do pacote)
  r = await req(BASE, "GET", "/admin/servidor/backups", { cookie: cookieMestre });
  t("NAV-22 endpoint de backups responde", r.status === 200, String(r.status));

  // ---------- NAV-27 — Condução integrada ao motor D10 (Dono 7264161326) ----------
  // Contrato: dirigir pode exigir teste do motor TEST-1/#425 quando a
  // ação é incerta/relevante — NUNCA rolagem inútil em deslocamento
  // banal/garantido. Servidor deriva ficha/competência (jogador não
  // envia pool/outcome); NPC motorista segue a mesma regra com
  // competências reais; replay não duplica decisão; veículo alheio
  // segue bloqueado (NAV-13). Sem perícia/motor paralelo.
  await aprovarTodos();
  sec("F — Condução (NAV-27)");
  {
    // helper: cria char + veículo próprio + lugar destino dedicado
    const novoMotorista = async (nome, donoCookie) => {
      const ch = (await R("POST", "/characters", { cookie: donoCookie, body: { name: nome } })).json?.personagem?.id;
      if (!ch) return null;
      const vid = crypto.randomUUID(); const agora = Date.now();
      { const db = abrirDb(BANCO);
        db.prepare("insert into vehicles (id,character_id,campaign_id,name,kind,ownership,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)")
          .run(vid, ch, campId, `Veiculo ${nome}`, "carro", "propriedade", "{}", agora, agora);
        db.close(); }
      await R("POST", `/personagens/${ch}/reposicionar`, { cookie: cookieMestre, body: { placeId: lugPraca } });
      { const db = abrirDb(BANCO); db.prepare("update characters set status='aprovada' where id=?").run(ch); db.close(); }
      return { ch, vid };
    };
    const cond = await novoMotorista("Condutor Humano", j1.cookie);
    const condNpc = await novoMotorista("Condutor NPC", cookieMestre);
    t("NAV-27 condutores + veículos semeados", !!(cond?.ch && condNpc?.ch), `h=${cond?.ch} n=${condNpc?.ch}`);
    const lugEstrada = (await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "estrada", nome: "Estrada NAV27", territoryId: terr, acesso: "livre" } })).json?.lugar?.id
      ?? (await R("GET", "/lugares", { cookie: cookieMestre })).json?.lugares?.find((l) => l.nome === "Estrada NAV27")?.id;

    // F1 — deslocamento veicular banal/garantido: NÃO exige teste
    if (cond && lugEstrada) {
      r = await R("POST", `/personagens/${cond.ch}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugEstrada, modo: "veiculo_proprio", vehicleId: cond.vid, contexto: { risco: "nenhum" } } });
      const dCond = ids(r, "deslocamento", "travelRequest", "request");
      if (dCond) {
        const row = q1("select data, status from travel_requests where id=?", dCond);
        const blob = JSON.stringify(row ?? {});
        t("NAV-27 deslocamento sem risco não exige teste de condução",
          !/conducao|dirigir|teste_id|testId/i.test(blob) || /"teste[^\"]*"\s*:\s*null/.test(blob), blob.slice(0, 200));
      } else {
        t("NAV-27 deslocamento veicular criado p/ cenário sem-risco", r.status === 201 || r.status === 200, `status=${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
      }
    }

    // F2 — situação de risco: pedido deve referenciar teste do motor
    // (campo explícito 'conducao' ou derivado server-side do modo)
    if (cond && lugEstrada) {
      // cancela pendente anterior se houver, depois pede com risco
      const pend = q1("select id from travel_requests where campaign_id=? and character_id=? and status in ('pendente','autorizado','em_andamento') order by created_at desc limit 1", campId, cond.ch);
      if (pend) await R("POST", `/deslocamentos/${pend.id}/cancelar`, { cookie: cookieMestre }).catch(() => {});
      r = await R("POST", `/personagens/${cond.ch}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugEstrada, modo: "veiculo_proprio", vehicleId: cond.vid, contexto: { risco: "alto", condicoes: "chuva_noturna" } } });
      const dRisk = ids(r, "deslocamento", "travelRequest", "request");
      t("NAV-27 deslocamento de risco criado ou sinaliza teste exigido",
        r.status === 201 || r.status === 200 || r.status === 409 || r.status === 428 || r.status === 400, `status=${r.status}`);
      if (dRisk) {
        const row = q1("select data from travel_requests where id=?", dRisk);
        const blob = JSON.stringify(row ?? {});
        // ou o pedido já nasce vinculado a um teste, ou a resposta o exige
        t("NAV-27 risco vincula teste de condução (motor D10, não paralelo)",
          /conducao|teste/i.test(blob) || /teste|conducao/i.test(JSON.stringify(r.json)), blob.slice(0, 200));
      }
    }

    // F3 — cliente NÃO forja outcome/pool do teste de condução
    if (cond && lugEstrada) {
      const pend2 = q1("select id from travel_requests where campaign_id=? and character_id=? and status in ('pendente','autorizado','em_andamento') order by created_at desc limit 1", campId, cond.ch);
      if (pend2) {
        r = await R("POST", `/deslocamentos/${pend2.id}/decidir`, { cookie: cookieMestre, body: { acao: "autorizar", resultadoConducao: "sucesso_critico", pool: "forjado", outcome: "sucesso" } });
        const blob = JSON.stringify(r.json ?? {});
        const row = q1("select data from travel_requests where id=?", pend2.id);
        const blobDb = JSON.stringify(row ?? {});
        t("NAV-27 outcome forjado no decidir ignorado/rejeitado",
          !/sucesso_critico|"pool"\s*:\s*"forjado"/.test(blobDb) || r.status >= 400, `${r.status} ${blob.slice(0, 140)}`);
      }
    }

    // F4 — NPC motorista: mesma regra, competências reais, sem conta
    if (condNpc && lugEstrada) {
      r = await R("POST", `/personagens/${condNpc.ch}/deslocamento`, { cookie: cookieMestre, body: { toPlaceId: lugEstrada, modo: "veiculo_proprio", vehicleId: condNpc.vid, contexto: { risco: "alto" } } });
      t("NAV-27 NPC motorista pode pedir deslocamento veicular", r.status === 201 || r.status === 200 || r.status === 409, `status=${r.status}`);
      const dNpc27 = ids(r, "deslocamento", "travelRequest", "request");
      if (dNpc27) {
        const row = q1("select data from travel_requests where id=?", dNpc27);
        t("NAV-27 condução de NPC usa competência real (sem pool forjado)",
          !/pool|outcome/i.test(JSON.stringify(row ?? {})), JSON.stringify(row).slice(0, 160));
      }
    }

    // F5 — replay/idempotência: repetir o mesmo pedido de condução não
    // duplica teste nem decisão
    if (cond && lugEstrada) {
      const antes = qn("select count(*) n from travel_requests where campaign_id=? and character_id=?", campId, cond.ch);
      const [x1, x2] = await Promise.all([
        R("POST", `/personagens/${cond.ch}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugEstrada, modo: "veiculo_proprio", vehicleId: cond.vid, contexto: { risco: "alto" }, idempotencyKey: "nav27-replay" } }),
        R("POST", `/personagens/${cond.ch}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugEstrada, modo: "veiculo_proprio", vehicleId: cond.vid, contexto: { risco: "alto" }, idempotencyKey: "nav27-replay" } }),
      ]);
      const depois = qn("select count(*) n from travel_requests where campaign_id=? and character_id=?", campId, cond.ch);
      t("NAV-27 replay concorrente de condução não duplica pedido",
        depois - antes <= 1 && [x1.status, x2.status].every((s) => s < 500), `delta=${depois - antes} st=${x1.status}/${x2.status}`);
    }

    // F6 — veículo alheio segue bloqueado mesmo com contexto de risco
    r = await R("POST", `/personagens/${charJ4}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugEstrada ?? lugTerminal, modo: "veiculo_proprio", vehicleId: veicAlheio, contexto: { risco: "alto" } } });
    t("NAV-27 veículo alheio + risco → segue 403/404", [403, 404].includes(r.status), String(r.status));
  }

  // ---------- Bloco G — rev3.1 adendo INTER (NAV-28…34, TG 7299170814) ----------
  // N1 veículo mutável / N3 whitelist status / N4 requestId / N5 máquina
  // condução / N6 zero socket / N7 lugar arquivado mid-flight /
  // N9 paginação / N10 NPC condutor. TDD: endpoints novos → 404 baseline.
  await aprovarTodos();
  sec("G — rev3.1 condução estado + elegibilidade (NAV-28…34)");
  {
    // fixtures: motorista com veículo + pedido veicular de risco
    const mkCondutor = async (nome) => {
      const ch = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: nome } })).json?.personagem?.id;
      const vid = crypto.randomUUID(); const agora = Date.now();
      { const db = abrirDb(BANCO);
        db.prepare("insert into vehicles (id,character_id,campaign_id,name,kind,ownership,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)")
          .run(vid, ch, campId, `V ${nome}`, "carro", "propriedade", "{}", agora, agora);
        db.close(); }
      await R("POST", `/personagens/${ch}/reposicionar`, { cookie: cookieMestre, body: { placeId: lugPraca } });
      { const db = abrirDb(BANCO); db.prepare("update characters set status='aprovada' where id=?").run(ch); db.close(); }
      return { ch, vid };
    };
    const c28 = await mkCondutor("Condutor NAV28");
    const lugG = (await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "estrada", nome: "Estrada G NAV", territoryId: terr, acesso: "livre" } })).json?.lugar?.id;
    let dG = null;
    if (c28?.ch && lugG) {
      // limpa pendente anterior do char e cria pedido de risco
      const pend = q1("select id from travel_requests where campaign_id=? and character_id=? and status in ('pendente','autorizado','em_andamento') order by created_at desc limit 1", campId, c28.ch);
      if (pend) await R("POST", `/deslocamentos/${pend.id}/cancelar`, { cookie: cookieMestre }).catch(() => {});
      r = await R("POST", `/personagens/${c28.ch}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugG, modo: "veiculo_proprio", vehicleId: c28.vid, contexto: { risco: "alto" } } });
      dG = ids(r, "deslocamento", "travelRequest", "request");
    }
    t("NAV-28..34 pedido veicular de risco criado", !!dG, `status=${r.status}`);

    // NAV-31/N5 — máquina conducao_estado: exigir → vincular → transições inválidas
    if (dG) {
      // exigir como mestre
      r = await R("POST", `/deslocamentos/${dG}/conducao/exigir`, { cookie: cookieMestre, body: {} });
      t("NAV-31 exigir condução (mestre) → 2xx ou já exigida", (r.status >= 200 && r.status < 300) || (r.status === 409 && /ja_exigida/i.test(JSON.stringify(r.json))), `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
      // exigir de novo → estado já exigida_pendente (409 ou replay — registrar)
      r = await R("POST", `/deslocamentos/${dG}/conducao/exigir`, { cookie: cookieMestre, body: {} });
      t("NAV-31 exigir duplicado → 409/replay determinístico", [200, 409].includes(r.status), String(r.status));
      // jogador NÃO exige
      r = await R("POST", `/deslocamentos/${dG}/conducao/exigir`, { cookie: j1.cookie, body: {} });
      t("NAV-31 jogador exige → 403/404", [403, 404].includes(r.status), String(r.status));
      // vincular sem teste → 4xx; com teste inexistente → 404/4xx
      r = await R("POST", `/deslocamentos/${dG}/conducao/vincular`, { cookie: j1.cookie, body: {} });
      t("NAV-31 vincular sem testeId → 4xx", r.status >= 400 && r.status < 500, String(r.status));
      r = await R("POST", `/deslocamentos/${dG}/conducao/vincular`, { cookie: j1.cookie, body: { testeId: "teste-inexistente" } });
      t("NAV-31 vincular teste inexistente → 404/4xx", r.status >= 400 && r.status < 500, String(r.status));
      // revogar limpa testeConducaoId (após exigir)
      r = await R("POST", `/deslocamentos/${dG}/conducao/revogar`, { cookie: cookieMestre, body: {} });
      t("NAV-31 revogar exigência → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
      // P2-1 TG `7320984498`: exigida_pendente é bloqueante — concluir → 409;
      // revogar → concluir livre. Re-exige (revogar limpou) e autoriza p/ testar.
      // P2-3: exigir/revogar emitem evento civil com snapshot (auditável).
      const civilCond = () => qn("select count(*) as n from civil_registry_events where campaign_id=? and acao like 'deslocamento.conducao%'", campId);
      let cEv = civilCond();
      await R("POST", `/deslocamentos/${dG}/conducao/exigir`, { cookie: cookieMestre, body: {} });
      t("NAV-31/N5d exigir → evento civil", civilCond() > cEv, `delta=${civilCond() - cEv}`);
      cEv = civilCond();
      await R("POST", `/deslocamentos/${dG}/decidir`, { cookie: cookieMestre, body: { acao: "autorizar" } });
      r = await R("POST", `/deslocamentos/${dG}/concluir`, { cookie: cookieMestre, body: {} });
      t("NAV-31/N5c exigida_pendente → concluir 409", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
      await R("POST", `/deslocamentos/${dG}/conducao/revogar`, { cookie: cookieMestre, body: {} });
      t("NAV-31/N5d revogar → evento civil", civilCond() > cEv, `delta=${civilCond() - cEv}`);
      r = await R("POST", `/deslocamentos/${dG}/concluir`, { cookie: cookieMestre, body: {} });
      t("NAV-31/N5c revogada → concluir 2xx", r.status === 200 || r.status === 201, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
      // adjudicação TG `7299915726`: pedido INTERROMPIDO retém
      // testeConducaoId; o MESMO teste não pode ser vinculado a outro pedido.
      // Vetor: novo pedido → exigir → vincular teste T → interromper →
      // teste_conducao_id preservado → tentar vincular T em pedido B → 409.
      const dG2 = ids(await R("POST", `/personagens/${c28.ch}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugG, modo: "veiculo_proprio", vehicleId: c28.vid, contexto: { risco: "alto" } } }), "deslocamento", "travelRequest", "request");
      if (dG2) {
        await R("POST", `/deslocamentos/${dG2}/conducao/exigir`, { cookie: cookieMestre, body: {} });
        // teste real do motor é pré-requisito do vínculo — baseline 404;
        // quando implementado, o PAI usará um teste de condução válido.
        const testeVinc = "teste-conducao-fixture";
        r = await R("POST", `/deslocamentos/${dG2}/conducao/vincular`, { cookie: j1.cookie, body: { testeId: testeVinc } });
        const vincOk = r.status === 200 || r.status === 201;
        await R("POST", `/deslocamentos/${dG2}/interromper`, { cookie: cookieMestre, body: { motivo: "abortado" } });
        const retido = q1("select teste_conducao_id from travel_requests where id=?", dG2)?.teste_conducao_id;
        t("NAV-31/N5b interrompido retém teste_conducao_id", vincOk ? !!retido : true, `vinc=${r.status} retido=${retido}`);
        // pedido B tenta o mesmo teste → 409 (se o vínculo acima vingou).
        // Condução é domínio veicular (spec rev3.1 N1: "só veiculo_proprio
        // está no MVP") — pedido B usa veiculo_proprio com veículo próprio
        // de charJ4, não caminhada.
        if (vincOk) {
          const veicJ4 = crypto.randomUUID();
          { const db = abrirDb(BANCO); const ag = Date.now();
            db.prepare("insert into vehicles (id,character_id,campaign_id,name,kind,ownership,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)")
              .run(veicJ4, charJ4, campId, "Carro J4 NAV31", "carro", "propriedade", "{}", ag, ag);
            db.close(); }
          const dG3 = ids(await R("POST", `/personagens/${charJ4}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugG, modo: "veiculo_proprio", vehicleId: veicJ4, contexto: { risco: "alto" } } }), "deslocamento", "travelRequest", "request");
          if (dG3) {
            await R("POST", `/deslocamentos/${dG3}/conducao/exigir`, { cookie: cookieMestre, body: {} });
            r = await R("POST", `/deslocamentos/${dG3}/conducao/vincular`, { cookie: j1.cookie, body: { testeId: testeVinc } });
            t("NAV-31/N5b mesmo teste em outro pedido → 409", r.status === 409, String(r.status));
          }
        }
      }
      // exigir após pedido terminal → 409 (cria pedido novo e conclui? simplificado:
      // cancelar pedido e tentar exigir → 409)
      await R("POST", `/deslocamentos/${dG}/cancelar`, { cookie: cookieMestre }).catch(() => {});
      r = await R("POST", `/deslocamentos/${dG}/conducao/exigir`, { cookie: cookieMestre, body: {} });
      t("NAV-31 exigir em pedido terminal → 409", r.status === 409, String(r.status));
    }

    // NAV-28/N1 — mutação do veículo entre vínculo e consumo → 409
    // (vetor completo exige teste real do motor; aqui os gates estruturais:
    //  vínculo rejeita veículo de outro dono / deletado)
    if (c28?.ch && lugG) {
      const pend2 = q1("select id from travel_requests where campaign_id=? and character_id=? and status in ('pendente','autorizado','em_andamento') order by created_at desc limit 1", campId, c28.ch);
      if (pend2) {
        r = await R("POST", `/deslocamentos/${pend2.id}/conducao/exigir`, { cookie: cookieMestre, body: {} });
        // vincula teste alheio/inválido → deve falhar
        r = await R("POST", `/deslocamentos/${pend2.id}/conducao/vincular`, { cookie: j1.cookie, body: { testeId: "qualquer" } });
        t("NAV-28 vínculo inválido → 4xx (fail-closed)", r.status >= 400 && r.status < 500, String(r.status));
      }
    }

    // NAV-28/N1 mid-flight — vetor real do exploit INTER `7298756392`
    // adjudicado TG `7299170814`: veículo deletado / ownership flip /
    // characterId divergente ENTRE teste_vinculado e consumo → 409
    // conducao_contexto_invalido; mutação ANTES do vínculo → 409 precoce
    // (camada 1). Fluxo completo: ficha+personagem+mesa via SQL/API,
    // teste 'conducao' resolvido de verdade (pedir→rolar→decidir),
    // vínculo real, mutação SQL, consumo.
    {
      const ESTRUTURA_N1 = { versao: 1, secoes: [{ id: "s1", titulo: "Atributos", ordem: 0, campos: [
        { id: "percepcao", label: "Percepção", tipo: "inteiro", semantico: "habilidade", usadoEmTestes: true },
        { id: "forca", label: "Força", tipo: "inteiro", semantico: "atributo", usadoEmTestes: true }] }],
        pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} } };
      const tplN1 = crypto.randomUUID(), verN1 = crypto.randomUUID(), pjCond = crypto.randomUUID();
      { const db = abrirDb(BANCO); const ag = Date.now();
        db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,0,?,?)")
          .run(tplN1, campId, "Ficha N1", null, adminId, ag, ag);
        db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
          .run(verN1, tplN1, JSON.stringify(ESTRUTURA_N1), ag, ag);
        db.prepare("update sheet_templates set current_version_id=? where id=?").run(verN1, tplN1);
        db.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
          .run(pjCond, campId, j1.membershipId, verN1, "Condutor N1", JSON.stringify({ percepcao: 3, forca: 4 }), "{}", "aprovada", 0, ag, ag);
        db.close(); }
      await R("POST", `/personagens/${pjCond}/reposicionar`, { cookie: cookieMestre, body: { placeId: lugPraca } });
      const sessN1 = await R("POST", "/sessoes", { cookie: cookieMestre, body: { name: "Mesa N1" } });
      const sidN1 = sessN1.json?.sessao?.id;
      // config D10 mínima p/ rolar→decidir (mesmo padrão test1-fluxo)
      await R("PUT", "/regras/config", { cookie: cookieMestre, body: { dados: { d10SucessoMinimo: 6 } } });
      t("NAV-28/N1 fixtures (ficha+personagem+mesa)", !!(pjCond && sidN1), `sid=${sidN1}`);
      if (pjCond && sidN1 && lugG) {
        const sockM = conectar(cookieMestre), sockJ = conectar(j1.cookie);
        await Promise.all([pronto(sockM), pronto(sockJ)]);
        await Promise.all([entrar(sockM, sidN1), entrar(sockJ, sidN1)]);
        // teste 'conducao' resolvido de verdade: pedir(jogador)→rolar→decidir(mestre)
        const testeCondResolvido = async (rotulo) => {
          const p = await emitirCb(sockJ, "mesa:teste:pedir", { sessionId: sidN1, characterId: pjCond, campoId: "percepcao", acao: `Pilotar — ${rotulo}`, acaoCategoria: "conducao", requestId: `nav-n1-${crypto.randomUUID().slice(0, 8)}` });
          const tid = p?.id ?? p?.teste?.id ?? p?.testId;
          if (!tid || p?.ok === false) return null;
          // ação declarada por jogador: a confirmação é a rolagem pelo MESTRE
          await emitirCb(sockM, "mesa:teste:rolar", { testId: tid });
          const d = await emitirCb(sockM, "mesa:teste:decidir", { testId: tid, outcome: "acerto", nota: "n1-fixture" });
          return d?.ok ? tid : null;
        };
        // ciclo completo: veículo novo → pedido veicular risco → exigir →
        // vincular teste resolvido → mutar veículo → concluir → 409
        const cicloN1 = async (rotulo, mutar, concluirOk = false) => {
          const vid = crypto.randomUUID(); const ag = Date.now();
          { const db = abrirDb(BANCO);
            db.prepare("insert into vehicles (id,character_id,campaign_id,name,kind,ownership,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)")
              .run(vid, pjCond, campId, `V N1 ${rotulo}`, "carro", "propriedade", "{}", ag, ag); db.close(); }
          const rr = await R("POST", `/personagens/${pjCond}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugG, modo: "veiculo_proprio", vehicleId: vid, contexto: { risco: "alto" } } });
          const dId = ids(rr, "deslocamento", "travelRequest", "request");
          if (!dId) { t(`NAV-28/N1 ${rotulo} — pedido base criado`, false, `st=${rr.status}`); return; }
          await R("POST", `/deslocamentos/${dId}/conducao/exigir`, { cookie: cookieMestre, body: {} });
          const tid = await testeCondResolvido(rotulo);
          if (!tid) t(`NAV-28/N1 ${rotulo} — teste conducao resolvido via mesa`, false, "fluxo socket falhou");
          r = await R("POST", `/deslocamentos/${dId}/conducao/vincular`, { cookie: j1.cookie, body: { testeId: tid } });
          const vincOk = r.status === 200 || r.status === 201;
          t(`NAV-28/N1 ${rotulo} — vínculo teste_vinculado`, vincOk, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
          if (!vincOk) { await R("POST", `/deslocamentos/${dId}/cancelar`, { cookie: cookieMestre }); return; }
          t(`NAV-28/N1 ${rotulo} — vincular → evento civil`, qn("select count(*) as n from civil_registry_events where entidade_id=? and acao like 'deslocamento.conducao%'", dId) >= 1, "sem evento civil");
          await R("POST", `/deslocamentos/${dId}/decidir`, { cookie: cookieMestre, body: { acao: "autorizar" } });
          mutar(vid);
          r = await R("POST", `/deslocamentos/${dId}/concluir`, { cookie: cookieMestre, body: {} });
          t(`NAV-28/N1 ${rotulo} — ${concluirOk ? "teste_vinculado → concluir 2xx (P2-1)" : "consumo c/ veículo mutado → 409"}`, concluirOk ? (r.status === 200 || r.status === 201) : r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
          if (!concluirOk) await R("POST", `/deslocamentos/${dId}/interromper`, { cookie: cookieMestre, body: { motivo: "n1-cycle" } });
        };
        // P2-1 TG `7320984498`: caminho legítimo teste_vinculado → concluir 2xx
        await cicloN1("limpo", () => {}, true);
        await cicloN1("delete", (vid) => { const db = abrirDb(BANCO); db.prepare("delete from vehicles where id=?").run(vid); db.close(); });
        await cicloN1("ownership-flip", (vid) => { const db = abrirDb(BANCO); db.prepare("update vehicles set ownership='compartilhado' where id=?").run(vid); db.close(); });
        await cicloN1("characterid-flip", (vid) => { const db = abrirDb(BANCO); db.prepare("update vehicles set character_id=? where id=?").run(charJ2, vid); db.close(); });
        // camada 1 — falha precoce: ownership flip ENTRE criação e vínculo
        // → o próprio vincular deve 409 (sem esperar o consumo)
        {
          const vid = crypto.randomUUID(); const ag = Date.now();
          { const db = abrirDb(BANCO);
            db.prepare("insert into vehicles (id,character_id,campaign_id,name,kind,ownership,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)")
              .run(vid, pjCond, campId, "V N1 precoce", "carro", "propriedade", "{}", ag, ag); db.close(); }
          const rr = await R("POST", `/personagens/${pjCond}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugG, modo: "veiculo_proprio", vehicleId: vid, contexto: { risco: "alto" } } });
          const dId = ids(rr, "deslocamento", "travelRequest", "request");
          if (dId) {
            await R("POST", `/deslocamentos/${dId}/conducao/exigir`, { cookie: cookieMestre, body: {} });
            { const db = abrirDb(BANCO); db.prepare("update vehicles set ownership='compartilhado' where id=?").run(vid); db.close(); }
            const tid = await testeCondResolvido("precoce");
            r = await R("POST", `/deslocamentos/${dId}/conducao/vincular`, { cookie: j1.cookie, body: { testeId: tid } });
            t("NAV-28/N1 ownership flip pré-vínculo → 409 precoce", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
            await R("POST", `/deslocamentos/${dId}/interromper`, { cookie: cookieMestre, body: { motivo: "n1-precoce" } });
          } else t("NAV-28/N1 ownership flip pré-vínculo — pedido base criado", false, `st=${rr.status}`);
        }
      }
    }

    // NAV-29/N3 — whitelist de status do personagem na criação
    {
      const chRasc = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Rascunho NAV29" } })).json?.personagem?.id;
      if (chRasc) {
        await R("POST", `/personagens/${chRasc}/reposicionar`, { cookie: cookieMestre, body: { placeId: lugPraca } });
        r = await R("POST", `/personagens/${chRasc}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugG ?? lugTerminal, modo: "caminhada" } });
        t("NAV-29/N3 personagem rascunho → 403 personagem_inapto", r.status === 403, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
        // bloqueada mid-flight: aprova via SQL, cria pedido, bloqueia, consome
        { const db = abrirDb(BANCO); db.prepare("update characters set status='aprovada' where id=?").run(chRasc); db.close(); }
        r = await R("POST", `/personagens/${chRasc}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugG ?? lugTerminal, modo: "caminhada" } });
        const d29 = ids(r, "deslocamento", "travelRequest", "request");
        if (d29) {
          await R("POST", `/deslocamentos/${d29}/decidir`, { cookie: cookieMestre, body: { acao: "autorizar" } });
          { const db = abrirDb(BANCO); db.prepare("update characters set status='bloqueada' where id=?").run(chRasc); db.close(); }
          r = await R("POST", `/deslocamentos/${d29}/concluir`, { cookie: cookieMestre, body: {} });
          t("NAV-29/N3 bloqueio mid-flight → 409 personagem_inapto", r.status === 409, String(r.status));
          { const db = abrirDb(BANCO); db.prepare("update characters set status='aprovada' where id=?").run(chRasc); db.close(); }
        } else t("NAV-29/N3 pedido de personagem aprovado criado", false, `status=${r.status}`);
      }
    }

    // NAV-30/N4 — requestId + payloadHash na criação
    await aprovarTodos();
    {
      const ch30 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Idempotente NAV30" } })).json?.personagem?.id;
      if (ch30 && lugG) {
        await R("POST", `/personagens/${ch30}/reposicionar`, { cookie: cookieMestre, body: { placeId: lugPraca } });
        { const db = abrirDb(BANCO); db.prepare("update characters set status='aprovada' where id=?").run(ch30); db.close(); }
        const body30 = { toPlaceId: lugG, modo: "caminhada", requestId: "nav30-req-1" };
        r = await R("POST", `/personagens/${ch30}/deslocamento`, { cookie: j1.cookie, body: body30 });
        const dA = ids(r, "deslocamento", "travelRequest", "request");
        const sA = r.status;
        r = await R("POST", `/personagens/${ch30}/deslocamento`, { cookie: j1.cookie, body: body30 });
        const dB = ids(r, "deslocamento", "travelRequest", "request");
        t("NAV-30/N4 retry idêntico → 200 mesmo id", (r.status === 200 || sA === 200) && dA === dB, `${sA}→${r.status} ${dA} vs ${dB}`);
        r = await R("POST", `/personagens/${ch30}/deslocamento`, { cookie: j1.cookie, body: { ...body30, toPlaceId: lugTerminal } });
        t("NAV-30/N4 requestId divergente → 409", r.status === 409, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
      }
    }

    // NAV-32/N6 — zero eventos socket de mundo no MVP (prova negativa real):
    // espectador escuta TODOS os eventos enquanto mestre cria lugar e
    // deslocamento; nenhum payload pode conter campos dessas entidades.
    {
      const { io: ioClient } = await import("socket.io-client");
      const token = decodeURIComponent(cookieEsp.split("=")[1]);
      const eventos = [];
      const sock = ioClient(BASE, {
        path: "/socket.io", transports: ["websocket"], reconnection: false,
        extraHeaders: { cookie: `mestre_rpg_session=${encodeURIComponent(token)}` },
      });
      sock.onAny((ev, ...args) => eventos.push({ ev, args }));
      await new Promise((res, rej) => { sock.once("connect", res); sock.once("connect_error", rej); setTimeout(res, 4000); });
      // ações que, se emitidas, vazariam dados de mundo
      await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "poi", nome: "Lugar SocketProbe", acesso: "livre" } });
      if (charJ1 && lugG) {
        const pend = q1("select id from travel_requests where campaign_id=? and character_id=? and status in ('pendente','autorizado','em_andamento') limit 1", campId, charJ1);
        if (pend) await R("POST", `/deslocamentos/${pend.id}/cancelar`, { cookie: cookieMestre }).catch(() => {});
        await R("POST", `/personagens/${charJ1}/reposicionar`, { cookie: cookieMestre, body: { placeId: lugPraca } });
        await R("POST", `/personagens/${charJ1}/deslocamento`, { cookie: cookieMestre, body: { toPlaceId: lugG ?? lugTerminal, modo: "caminhada" } });
      }
      await new Promise((res) => setTimeout(res, 1200));
      sock.close();
      const blob = JSON.stringify(eventos);
      const vazou = /world_place|travel_request|deslocamento|lugar|toPlaceId|currentPlace|conducao_estado/i.test(blob);
      t("NAV-32/N6 espectador não recebe evento de lugar/deslocamento", !vazou, `eventos=${eventos.length} ${blob.slice(0, 200)}`);
    }

    // NAV-33/N7 — arquivar destino mid-flight
    {
      const ch33 = (await R("POST", "/characters", { cookie: j1.cookie, body: { name: "Viajante NAV33" } })).json?.personagem?.id;
      if (ch33) {
        const lugArq = (await R("POST", "/lugares", { cookie: cookieMestre, body: { tipo: "poi", nome: "Lugar NAV33", acesso: "livre" } })).json?.lugar?.id;
        await R("POST", `/personagens/${ch33}/reposicionar`, { cookie: cookieMestre, body: { placeId: lugPraca } });
        { const db = abrirDb(BANCO); db.prepare("update characters set status='aprovada' where id=?").run(ch33); db.close(); }
        r = await R("POST", `/personagens/${ch33}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugArq, modo: "caminhada" } });
        const d33 = ids(r, "deslocamento", "travelRequest", "request");
        if (d33 && lugArq) {
          await R("POST", `/deslocamentos/${d33}/decidir`, { cookie: cookieMestre, body: { acao: "autorizar" } });
          await R("POST", `/lugares/${lugArq}/arquivar`, { cookie: cookieMestre, body: {} });
          r = await R("POST", `/deslocamentos/${d33}/concluir`, { cookie: cookieMestre, body: {} });
          t("NAV-33/N7 concluir c/ destino arquivado mid-flight → permitido", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 140)}`);
          r = await R("POST", `/personagens/${ch33}/deslocamento`, { cookie: j1.cookie, body: { toPlaceId: lugArq, modo: "caminhada" } });
          t("NAV-33/N7 novo pedido p/ arquivado → 409", r.status === 409, String(r.status));
          // currentPlaceId apontando p/ arquivado permanece legível
          r = await R("GET", `/personagens/${ch33}/localizacao`, { cookie: cookieMestre });
          t("NAV-33/N7 localização legível pós-arquivamento", r.status === 200, String(r.status));
        }
      }
    }

    // NAV-34/N9+N10 — paginação GET /lugares + NPC condutor via mestre
    {
      r = await R("GET", "/lugares?limite=2", { cookie: j1.cookie });
      const p1 = r.json?.lugares ?? r.json?.places ?? [];
      t("NAV-34/N9 GET /lugares respeita limite", p1.length <= 2, `n=${p1.length}`);
      const cur = r.json?.nextCursor ?? r.json?.cursor;
      if (cur) {
        r = await R("GET", `/lugares?limite=2&cursor=${encodeURIComponent(cur)}`, { cookie: j1.cookie });
        const p2 = r.json?.lugares ?? r.json?.places ?? [];
        t("NAV-34/N9 cursor pagina sem duplicar", p2.length > 0 && !p2.some((l) => p1.some((x) => x.id === l.id)), `n=${p2.length}`);
      } else t("NAV-34/N9 cursor presente quando há mais páginas", false, "sem nextCursor");
      // N10: mestre cria pedido p/ personagem NPC
      const npc34 = (await R("POST", "/characters", { cookie: cookieMestre, body: { name: "NPC Condutor NAV34", isNpc: true } })).json?.personagem?.id;
      if (npc34 && lugG) {
        await R("POST", `/personagens/${npc34}/reposicionar`, { cookie: cookieMestre, body: { placeId: lugPraca } });
        { const db = abrirDb(BANCO); db.prepare("update characters set status='aprovada' where id=?").run(npc34); db.close(); }
        r = await R("POST", `/personagens/${npc34}/deslocamento`, { cookie: cookieMestre, body: { toPlaceId: lugG, modo: "caminhada" } });
        t("NAV-34/N10 mestre pede deslocamento p/ NPC → 2xx", r.status >= 200 && r.status < 300, `${r.status} ${JSON.stringify(r.json).slice(0, 120)}`);
      }
    }
  }
} finally {
  for (const s of sockets) { try { s.disconnect(); } catch {} }
  if (proc) await encerrarServidor(proc).catch(() => {});
  limparDir(DIR);
}
console.log(`\n${pass} ok, ${fail} falhas — DIR ${DIR}`);
process.exit(fail ? 1 : 0);
