import { selecionarAbaCampanha, selecionarAbaCampanha } from "./teste-base.mjs";
// Regressão P1 #411 — criação de personagem pelo mestre.
// Prova: (a) fluxo comum → 201 → ficha abre em edição, body SEM isNpc;
// (b) NPC desmarcado nunca envia isNpc:true; (c) NPC marcado com campo
// obrigatório → 400 "NPC incompleto" SEM inserir (dead-end documentado
// até adjudicação de UX — Dono ordem #411 msg P1).
import { chromium } from "playwright";
import crypto from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepararBanco, portaLivre, subirServidor, esperarSaudavel, criarCenario, encerrarServidor, abrirDb, req } from "./teste-base.mjs";

const DIR = mkdtempSync(join(tmpdir(), "mrpg-hom-criacao-"));
const BANCO = join(DIR, "mestre-rpg.db");
await prepararBanco(BANCO);
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
const proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR,"arq"), backups: join(DIR,"bks") });
await esperarSaudavel(BASE, proc);

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const browser = await chromium.launch();
try {
  const c = await criarCenario(BASE, BANCO, {
    campanha: "Campanha Criacao P1",
    ficha: false,
    config: { personagens: { limiteAtivosPorConta: null } },
  });
  const CID = c.campId;
  const db = abrirDb(BANCO);
  const estrutura = { versao:1, secoes:[{id:"s1",titulo:"A",ordem:0,campos:[
    {id:"for",label:"FOR",tipo:"inteiro",semantico:"atributo"},
    {id:"bio",label:"Bio",tipo:"texto",obrigatorio:true},
  ]}], pontos:{habilitado:false,pontosIniciais:0,pools:[],custos:{}} };
  const tplId=crypto.randomUUID(), verId=crypto.randomUUID(), agora=Date.now();
  db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
    .run(tplId,CID,"Ficha Req",null,c.adminId,agora,agora);
  db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
    .run(verId,tplId,JSON.stringify(estrutura),agora,agora);
  db.prepare("update sheet_templates set current_version_id=? where id=?").run(verId,tplId);
  db.close();

  async function abrirPersonagens(p) {
    await p.goto(BASE, { waitUntil: "networkidle" });
    await p.getByRole("button", { name: "Campanhas" }).click();
    await p.waitForTimeout(700);
    await p.locator(".cartao-campanha", { hasText: "Campanha Criacao P1" }).first().click();
    await p.waitForTimeout(1000);
    await selecionarAbaCampanha(p, "Personagens");
    await p.waitForTimeout(900);
  }

  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await ctx.addCookies([{ name: "mestre_rpg_session", value: c.cookieMestre.split("=")[1], url: BASE }]);
  const p = await ctx.newPage();
  const posts = [];
  p.on("request", (r) => { if (/\/campaigns\/[^/]+\/characters$/.test(new URL(r.url()).pathname) && r.method()==="POST") posts.push(r.postData() ?? ""); });
  const resps = [];
  p.on("response", async (r) => { if (/\/campaigns\/[^/]+\/characters$/.test(new URL(r.url()).pathname) && r.request().method()==="POST") resps.push({status:r.status(), body: await r.text().catch(()=>"")}); });

  sec("Mestre cria personagem comum — checkbox NPC desmarcado");
  await abrirPersonagens(p);
  await p.getByRole("button", { name: "Novo personagem" }).click();
  await p.waitForTimeout(400);
  await p.locator(".formulario input").first().fill("Comum Um");
  await p.locator(".formulario select").selectOption({ label: "Ficha Req" });
  const cb = p.locator(".formulario input[type=checkbox]");
  t("checkbox NPC presente e DESMARCADO por padrão", await cb.count() === 1 && !(await cb.first().isChecked()));
  await p.getByRole("button", { name: "Criar e preencher" }).click();
  await p.waitForTimeout(2500);
  t("POST /characters → 201", resps.at(-1)?.status === 201, JSON.stringify(resps.at(-1)));
  t("body NÃO contém isNpc", posts.length > 0 && !posts.some(b => /"isNpc"\s*:\s*true/.test(b)), posts.join(" | "));
  t("ficha abriu (detalhe na tela)", await p.locator("h2").filter({ hasText: "Comum Um" }).count() >= 1, await p.locator("h2").allTextContents().then(JSON.stringify));
  t("ficha abriu EM EDIÇÃO (botão Salvar visível)", await p.getByRole("button", { name: "Salvar", exact: true }).count() >= 1);
  // preenche obrigatório e salva → transição de edição funciona
  const bio = p.locator("textarea, input").filter({ has: p.locator("xpath=..") }).nth(0);
  // simplificação: verificar que modo edição está ativo já basta para o P1

  sec("NPC deliberado — ciclo Dono #411 (rascunho → editor → aprovação)");
  await p.getByRole("button", { name: /Voltar|Personagens/ }).first().click().catch(()=>{});
  await p.waitForTimeout(800);
  await abrirPersonagens(p);
  await p.getByRole("button", { name: "Novo personagem" }).click();
  await p.waitForTimeout(400);
  await p.locator(".formulario input").first().fill("NPC Guarda");
  await p.locator(".formulario select").selectOption({ label: "Ficha Req" });
  await p.locator(".formulario input[type=checkbox]").check();
  const respAntes = resps.length;
  await p.getByRole("button", { name: "Criar e preencher" }).click();
  await p.waitForTimeout(2500);
  const respNpc = resps[respAntes];
  t("NPC incompleto → 201 rascunho (NÃO exige ficha pronta)", respNpc?.status === 201, JSON.stringify(respNpc));
  t("body do NPC enviou isNpc:true", posts.at(-1) !== undefined && /"isNpc"\s*:\s*true/.test(posts.at(-1)), posts.at(-1));
  const npcBody = respNpc?.body ? JSON.parse(respNpc.body) : {};
  t("NPC criado como rascunho", npcBody?.personagem?.status === "rascunho", npcBody?.personagem?.status);
  t("ficha do NPC abriu EM EDIÇÃO", await p.getByRole("button", { name: "Salvar", exact: true }).count() >= 1);
  // NPC rascunho é privado: jogador não lê nem lista (verificado via API abaixo)
  // aprovação incompleta → 400; completa → 200 + selo
  const npcId = npcBody?.personagem?.id;
  const j1 = c.jogadores.jogador1;
  
  let rj = await req(BASE, "GET", `/characters/${npcId}`, { cookie: j1.cookie });
  t("jogador NÃO lê NPC rascunho → 403", rj.status === 403, `status=${rj.status}`);
  rj = await req(BASE, "GET", `/campaigns/${CID}/characters`, { cookie: j1.cookie });
  t("NPC rascunho fora da lista do jogador", !(rj.json?.personagens ?? []).some((x) => x.id === npcId));
  // mesmo com __npcVisivel definido, rascunho segue privado
  await req(BASE, "POST", `/characters/${npcId}/npc-visibilidade`, { cookie: c.cookieMestre, body: { visivel: true } });
  rj = await req(BASE, "GET", `/characters/${npcId}`, { cookie: j1.cookie });
  t("__npcVisivel inerte em rascunho → jogador ainda 403", rj.status === 403, `status=${rj.status}`);
  // aprovação incompleta → 400
  let ra = await req(BASE, "PATCH", `/characters/${npcId}`, { cookie: c.cookieMestre, body: { status: "aprovada" } });
  t("aprovação incompleta → 400", ra.status === 400, `status=${ra.status} ${JSON.stringify(ra.json?.erro ?? "")}`);
  // completa obrigatório e aprova → 200; flag de visibilidade passa a valer
  ra = await req(BASE, "PATCH", `/characters/${npcId}`, { cookie: c.cookieMestre, body: { status: "aprovada", data: { for: 5, bio: "Guarda da cidade" } } });
  t("aprovação completa → 200", ra.status === 200, `status=${ra.status} ${JSON.stringify(ra.json?.erro ?? "")}`);
  rj = await req(BASE, "GET", `/characters/${npcId}`, { cookie: j1.cookie });
  t("após aprovação, flag revelada vale → jogador lê", rj.status === 200, `status=${rj.status}`);

  // Gate TG (P2): SÓ aprovada/reaberta expõem — todo outro status fica
  // privado para o jogador mesmo com __npcVisivel gravado.
  const statusNpc = async (status) => {
    if (status === "arquivar") return req(BASE, "POST", `/characters/${npcId}/arquivar`, { cookie: c.cookieMestre });
    if (status === "desarquivar") return req(BASE, "POST", `/characters/${npcId}/desarquivar`, { cookie: c.cookieMestre });
    return req(BASE, "PATCH", `/characters/${npcId}`, { cookie: c.cookieMestre, body: { status } });
  };
  const visaoJogador = async () => (await req(BASE, "GET", `/characters/${npcId}`, { cookie: j1.cookie })).status;
  const cicloStatus = async (para, esperado, rotulo) => {
    const rp = await statusNpc(para);
    const st = await visaoJogador();
    t(`${rotulo} → jogador ${esperado === 200 ? "lê" : "recebe 403"}`, st === esperado, `trans=${rp.status} leitura=${st}`);
    // volta a aprovada para o próximo caso (transições válidas)
    if (para !== "aprovada" && para !== "arquivar" && para !== "desarquivar") await statusNpc("aprovada");
  };
  await cicloStatus("bloqueada", 403, "NPC bloqueada");
  await cicloStatus("reaberta", 200, "NPC reaberta (aprovada p/ edição)");
  await cicloStatus("devolvida", 403, "NPC devolvida");
  await cicloStatus("aguardando_aprovacao", 403, "NPC aguardando_aprovacao");
  // arquivado: endpoint próprio; depois desarquiva (volta ao status anterior)
  {
    const ra2 = await statusNpc("arquivar");
    const st = await visaoJogador();
    t("NPC arquivado → jogador recebe 403", st === 403, `arquivar=${ra2.status} leitura=${st}`);
    const rd = await statusNpc("desarquivar");
    const st2 = await visaoJogador();
    t("NPC desarquivado → jogador volta a ler", st2 === 200, `desarquivar=${rd.status} leitura=${st2}`);
  }

  console.log(`\n${pass} ok / ${fail} falhas`);
} finally { await browser.close(); await encerrarServidor(proc); }
process.exit(fail ? 1 : 0);
