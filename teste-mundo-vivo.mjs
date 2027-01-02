#!/usr/bin/env node
// Vetores do Mundo Vivo (Dono 7269631131, contrato TG 7269851733, #411):
// fonte única `mundoVivoAtivo` = campanha 'andamento' ∧ mesa 'ativa'.
// Cobre: matriz de congelamento no commit de lote NPC (gate de
// entrada + congelamento no meio do commit sem catch-up) e o sweep
// de patrocínios (mundo vivo liquida; mundo congelado não avança).
// Servidor+SQLite 100% descartáveis.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, abrirDb, encerrarServidor, limparDir, req,
} from "./teste-base.mjs";

const DIR = dirTeste("mundo-vivo");
const BANCO = join(DIR, "mestre-rpg.db");
const ARQ = join(DIR, "arquivos");
const BKS = join(DIR, "backups");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;
let pass = 0, fail = 0;
const t = (n, c, x = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, x); } };
const sec = (n) => console.log("\n== " + n + " ==");
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: ARQ, backups: BKS });
  await esperarSaudavel(BASE, proc);

  const c = await criarCenario(BASE, BANCO, { jogadores: { j1: "mv_j1", j2: "mv_j2" }, fichaDigital: true });
  const CID = c.campId, M = c.cookieMestre;
  const R = (m, p, o = {}) => req(BASE, m, `/campaigns/${CID}${p}`, o);
  const statusCamp = async (s) => (await req(BASE, "PATCH", `/campaigns/${CID}`, { cookie: M, body: { status: s } })).status;
  const criarLote = async (quantidade, requestId, extra = {}) =>
    (await R("POST", "/npc/lotes", { cookie: M, body: { quantidade, perfil: "cidadao", requestId, ...extra } }));
  const commit = (loteId, body = {}) => R("POST", `/npc/lotes/${loteId}/commit`, { cookie: M, body });

  // ================= A. Commit de lote = autoria manual =================
  // Dono 7270145872 / TG 7270400960 P1-1: commit por comando explícito
  // do Mestre é configuração, NÃO simulação autônoma — mundoVivoAtivo
  // NÃO pode bloquear a ferramenta. Vetores provam que o commit
  // funciona com o mundo congelado e que o cursor/limite de blocos
  // seguem íntegros (sem catch-up é propriedade do lote, não do mundo).
  sec("A. lote NPC — commit manual com mundo congelado");
  let lote1 = (await criarLote(10, "mv-l1", { blocoTamanho: 10 })).json?.lote?.id;
  t("fixture: lote criado em preparacao", !!lote1);

  let r = await commit(lote1);
  t("preparacao sem mesa → commit manual FUNCIONA (autoria)", r.status === 200 && r.json?.concluido === true, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);

  // Lote de 20 em blocos de 10, limiteBlocos=1 → 'pausado' com cursor;
  // campanha pausada (mundo congelado) → commit AINDA avança do cursor.
  let lote2 = (await criarLote(20, "mv-l2", { blocoTamanho: 10, seed: "mv-seed" })).json?.lote?.id;
  r = await commit(lote2, { limiteBlocos: 1 });
  t("1º commit parcial → pausado, 10 processados", r.status === 200 && r.json?.pausado === true && r.json?.lote?.processados === 10, JSON.stringify(r.json).slice(0, 200));

  await statusCamp("pausada");
  r = await commit(lote2);
  t("campanha pausada → commit manual segue do cursor", r.status === 200 && r.json?.concluido === true && r.json?.lote?.processados === 20, JSON.stringify(r.json).slice(0, 200));
  {
    const w = abrirDb(BANCO);
    const chars = w.prepare("select count(*) n from characters where campaign_id=? and is_npc=1 and data like ?").get(CID, `%${lote2}%`);
    const itens = w.prepare("select status_item, count(*) n from npc_lote_itens where lote_id=? group by status_item").all(lote2);
    w.close();
    t("20 NPCs materializados, zero pendente/erro", chars?.n === 20 && itens.every((i) => i.status_item === "materializado"), JSON.stringify({ chars: chars?.n, itens }));
  }

  sec("B. patrocínio — sweep respeita mundo vivo");
  // Campanha A: 'andamento' + sessão ativa = mundo vivo. Campanha B
  // (criada na seção C) fica congelada — preparacao sem mesa ativa.
  await statusCamp("andamento");
  await R("POST", "/sessoes", { cookie: M, body: { nome: "Mesa MV 2" } });

  // Um NPC elegível com localização permite provar que o heartbeat
  // executa a simulação sem depender do endpoint manual de avanço.
  const npcAutoPlace = crypto.randomUUID();
  const npcAuto = (() => {
    const w = abrirDb(BANCO);
    try {
      const id = w.prepare("select id from characters where campaign_id=? and is_npc=1 order by id limit 1").get(CID)?.id;
      if (!id) return null;
      const agoraNpc = Date.now();
      w.prepare("insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)")
        .run(npcAutoPlace, CID, "Ponto de teste NPC", "poi", "livre", "{}", 0, agoraNpc, agoraNpc);
      w.prepare("update characters set current_place_id=?, updated_at=? where id=? and campaign_id=?")
        .run(npcAutoPlace, agoraNpc, id, CID);
      return id;
    } finally { w.close(); }
  })();
  const npcAutoFoiSimulado = () => {
    if (!npcAuto) return false;
    const w = abrirDb(BANCO);
    try {
      const r = w.prepare("select json_extract(data,'$.__simulacao.mundoMs') mundo from characters where id=? and campaign_id=?")
        .get(npcAuto, CID);
      return r?.mundo !== null && r?.mundo !== undefined;
    } finally { w.close(); }
  };

  // Empresa com autonomia explicitamente habilitada pelo Mestre:
  // profissão do NPC deve coincidir com cargo e o caixa deve cobrir
  // um ciclo salarial antes de qualquer vínculo ser criado.
  const npcEmprego = crypto.randomUUID();
  const npcEmpregoRemoto = crypto.randomUUID();
  // IDs ordenam a vaga terminal antes da alternativa na busca determinística.
  const vagaNpcRemotaRejeitada = "00000000-0000-4000-8000-000000000001";
  const vagaNpcRemota = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const empresaNpc = crypto.randomUUID();
  const empresaNpcRemota = crypto.randomUUID();
  const contaEmpresaNpcRemota = crypto.randomUUID();
  const empresaNpcRemotaSeguinte = crypto.randomUUID();
  const contaEmpresaNpcRemotaSeguinte = crypto.randomUUID();
  const vagaNpcRemotaSeguinte = "zzzzzzzz-zzzz-4zzz-8zzz-zzzzzzzzzzzz";
  const shopEmpresaNpc = crypto.randomUUID();
  const localEmpresaNpc = crypto.randomUUID();
  const contaEmpresaNpc = crypto.randomUUID();
  const vagaNpc = crypto.randomUUID();
  const jogadorEmpregado = crypto.randomUUID();
  const empregoJogador = crypto.randomUUID();
  const npcSemCaixa = crypto.randomUUID();
  const empresaSemCaixa = crypto.randomUUID();
  const contaSemCaixa = crypto.randomUUID();
  const empregoSemCaixa = crypto.randomUUID();
  {
    const w = abrirDb(BANCO);
    try {
      const agoraEmp = Date.now();
      w.prepare("insert into companies (id,campaign_id,name,category,description,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)")
        .run(empresaNpc, CID, "Transportes NPC", "servicos", null, "ativo", JSON.stringify({ autonomiaNpc: true }), agoraEmp, agoraEmp);
      w.prepare("insert into shops (id,campaign_id,name,category,location,description,is_open,company_id,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
        .run(shopEmpresaNpc, CID, "Unidade Transportes NPC", "servicos", "Local de teste", null, 1, empresaNpc, JSON.stringify({}), agoraEmp, agoraEmp);
      w.prepare("insert into world_places (id,campaign_id,nome,tipo,acesso,shop_id,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)")
        .run(localEmpresaNpc, CID, "Unidade Transportes NPC", "estabelecimento", "livre", shopEmpresaNpc, "{}", 0, agoraEmp, agoraEmp);
      w.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(jogadorEmpregado, CID, c.jogadores.j1.membershipId, null, "Jogador Empregado",
          "{}", "{}", "aprovada", 0, npcAutoPlace, agoraEmp, agoraEmp);
      w.prepare("insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(empregoJogador, CID, empresaNpc, jogadorEmpregado, c.jogadores.j1.membershipId, "analista", 3000, "mensal",
          agoraEmp, null, -31 * 86_400_000, null, "ativo", agoraEmp, agoraEmp);
      w.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(npcEmprego, CID, c.jogadores.j1.membershipId, null, "NPC Médico Autônomo",
          JSON.stringify({ "profissao-npc": "médico" }), "{}", "aprovada", 1, localEmpresaNpc, agoraEmp, agoraEmp);
      w.prepare("insert into financial_accounts (id,character_id,shop_id,company_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(contaEmpresaNpc, null, null, empresaNpc, CID, "banco", "Caixa Transportes NPC", "BRL", 100000, "{}", agoraEmp, agoraEmp);
      w.prepare("insert into job_openings (id,campaign_id,company_id,cargo,category,descricao,salary_cents,periodicidade,status,request_id,payload_hash,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(vagaNpc, CID, empresaNpc, "medico", "medico", "Vaga de teste", 5000, "mensal", "aberta", null, null, agoraEmp, agoraEmp);
      // Segundo NPC sem current_place_id: a candidatura só pode ocorrer
      // pela Internet diegética (habilidade + dispositivo canônico).
      let rules = w.prepare("select id from rule_sets where campaign_id=? and is_active=1 limit 1").get(CID);
      if (!rules) {
        const rulesId = crypto.randomUUID();
        w.prepare("insert into rule_sets (id,campaign_id,name,version,is_active,config,created_at,updated_at) values (?,?,?,?,1,?,?,?)")
          .run(rulesId, CID, "Regras candidatura remota", 1, "{}", agoraEmp, agoraEmp);
        rules = { id: rulesId };
      }
      w.prepare("update rule_sets set config=? where id=?").run(JSON.stringify({ internet: {
        grupoPericiasA: ["computador"], grupoPericiasB: ["tecnologia"], dispositivoChaves: ["notebook"],
      } }), rules.id);
      const def = w.prepare("insert or ignore into rule_definitions (id,rule_set_id,kind,key,name,category,parent_key,definition,created_at,updated_at) values (?,?,?,?,?,?,?,'{}',?,?)");
      def.run(crypto.randomUUID(), rules.id, "pericia", "computador", "Computador", null, null, agoraEmp, agoraEmp);
      def.run(crypto.randomUUID(), rules.id, "conhecimento", "tecnologia", "Tecnologia", null, null, agoraEmp, agoraEmp);
      def.run(crypto.randomUUID(), rules.id, "item", "notebook", "Notebook", null, null, agoraEmp, agoraEmp);
      const templateId = crypto.randomUUID(), versionId = crypto.randomUUID();
      const ownerUserId = w.prepare("select user_id from memberships where id=?").get(c.jogadores.j1.membershipId)?.user_id;
      if (!ownerUserId) throw new Error("owner_user_id_ausente_no_fixture_internet");
      const estrutura = { versao: 1, secoes: [{ id: "s1", titulo: "Competências", ordem: 0, campos: [
        { id: "comp", label: "Computador", tipo: "inteiro", regra: { kind: "pericia", key: "computador" } },
        { id: "tec", label: "Tecnologia", tipo: "inteiro", regra: { kind: "conhecimento", key: "tecnologia" } },
      ] }], pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} } };
      w.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,0,?,?)")
        .run(templateId, CID, "Ficha NPC Internet", null, ownerUserId, agoraEmp, agoraEmp);
      w.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
        .run(versionId, templateId, JSON.stringify(estrutura), agoraEmp, agoraEmp);
      w.prepare("update sheet_templates set current_version_id=? where id=?").run(versionId, templateId);
      w.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(npcEmpregoRemoto, CID, c.jogadores.j1.membershipId, versionId, "NPC Candidato Remoto",
          JSON.stringify({ "profissao-npc": "arquiteto", comp: 1, tec: 1 }), "{}", "aprovada", 1, null, agoraEmp, agoraEmp);
      w.prepare("insert into inventory_entries (id,character_id,name,quantity,description,category,location,condition,weight,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(crypto.randomUUID(), npcEmpregoRemoto, "Notebook", 1, null, "equipamento", "mochila", "novo", 1.5,
          JSON.stringify({ regra: { kind: "item", key: "notebook" } }), agoraEmp, agoraEmp);
      w.prepare("insert into companies (id,campaign_id,name,category,description,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)")
        .run(empresaNpcRemota, CID, "Empresa NPC Remota", "servicos", null, "ativo", JSON.stringify({ autonomiaNpc: true }), agoraEmp, agoraEmp);
      w.prepare("insert into financial_accounts (id,character_id,shop_id,company_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(contaEmpresaNpcRemota, null, null, empresaNpcRemota, CID, "banco", "Caixa Empresa Remota", "BRL", 100000, "{}", agoraEmp, agoraEmp);
      // A primeira vaga tem candidatura recusada terminal. As 255 vagas
      // seguintes são incompatíveis com a profissão e, juntas com a primeira,
      // preenchem a página de 256. A vaga válida fica obrigatoriamente na
      // página seguinte, provando que o cursor keyset avança além do limite.
      w.prepare("insert into job_openings (id,campaign_id,company_id,cargo,category,descricao,salary_cents,periodicidade,status,request_id,payload_hash,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(vagaNpcRemotaRejeitada, CID, empresaNpcRemota, "arquiteto", "arquiteto", "Vaga remota já recusada", 5000, "mensal", "aberta", null, null, agoraEmp, agoraEmp);
      w.prepare("insert into job_applications (id,campaign_id,opening_id,company_id,character_id,membership_id,status,request_id,payload_hash,decidido_em,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(crypto.randomUUID(), CID, vagaNpcRemotaRejeitada, empresaNpcRemota, npcEmpregoRemoto, null, "recusada",
          `npc-contratacao:${npcEmpregoRemoto}:${vagaNpcRemotaRejeitada}`, "fixture-recusa-terminal", agoraEmp, agoraEmp, agoraEmp);
      const inserirVagaIncompativel = w.prepare("insert into job_openings (id,campaign_id,company_id,cargo,category,descricao,salary_cents,periodicidade,status,request_id,payload_hash,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)");
      for (let n = 2; n <= 256; n++) {
        const id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
        inserirVagaIncompativel.run(id, CID, empresaNpcRemota, "zelador", "zelador",
          "Vaga incompatível para teste de paginação", 5000, "mensal", "aberta", null, null, agoraEmp, agoraEmp);
      }
      w.prepare("insert into job_openings (id,campaign_id,company_id,cargo,category,descricao,salary_cents,periodicidade,status,request_id,payload_hash,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(vagaNpcRemota, CID, empresaNpcRemota, "arquiteto", "arquiteto", "Vaga remota alternativa após primeira página", 5000, "mensal", "aberta", null, null, agoraEmp, agoraEmp);
      // A vaga posterior deve continuar aberta depois da contratação:
      // o NPC já empregado não pode procurar outro vínculo só por estar
      // sem currentPlaceId (a candidatura remota segue elegível).
      w.prepare("insert into companies (id,campaign_id,name,category,description,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)")
        .run(empresaNpcRemotaSeguinte, CID, "Segunda Empresa NPC Remota", "servicos", null, "ativo", JSON.stringify({ autonomiaNpc: true }), agoraEmp, agoraEmp);
      w.prepare("insert into financial_accounts (id,character_id,shop_id,company_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(contaEmpresaNpcRemotaSeguinte, null, null, empresaNpcRemotaSeguinte, CID, "banco", "Caixa Segunda Empresa Remota", "BRL", 100000, "{}", agoraEmp, agoraEmp);
      w.prepare("insert into job_openings (id,campaign_id,company_id,cargo,category,descricao,salary_cents,periodicidade,status,request_id,payload_hash,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(vagaNpcRemotaSeguinte, CID, empresaNpcRemotaSeguinte, "arquiteto", "arquiteto", "Vaga remota posterior", 5000, "mensal", "aberta", null, null, agoraEmp, agoraEmp);
      w.prepare("insert into job_applications (id,campaign_id,opening_id,company_id,character_id,membership_id,status,request_id,payload_hash,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
        .run(crypto.randomUUID(), CID, vagaNpc, empresaNpc, jogadorEmpregado, c.jogadores.j1.membershipId, "pendente", null, null, agoraEmp, agoraEmp);
      w.prepare("insert into companies (id,campaign_id,name,category,description,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)")
        .run(empresaSemCaixa, CID, "Empresa NPC sem caixa", "servicos", null, "ativo", JSON.stringify({ autonomiaNpc: true }), agoraEmp, agoraEmp);
      w.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(npcSemCaixa, CID, c.jogadores.j1.membershipId, null, "NPC sem caixa", "{}", "{}", "aprovada", 1, npcAutoPlace, agoraEmp, agoraEmp);
      w.prepare("insert into financial_accounts (id,character_id,shop_id,company_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(contaSemCaixa, null, null, empresaSemCaixa, CID, "banco", "Caixa insuficiente", "BRL", 1000, "{}", agoraEmp, agoraEmp);
      w.prepare("insert into employments (id,campaign_id,company_id,character_id,membership_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
        .run(empregoSemCaixa, CID, empresaSemCaixa, npcSemCaixa, null, "assistente", 8000, "mensal",
          agoraEmp, null, -31 * 86_400_000, null, "ativo", agoraEmp, agoraEmp);
    } finally { w.close(); }
  }
  const npcTemVinculo = () => {
    const w = abrirDb(BANCO);
    try {
      return w.prepare("select id from employments where campaign_id=? and character_id=? and status='ativo'")
        .get(CID, npcEmprego) ?? null;
    } finally { w.close(); }
  };
  const npcRemotoFoiContratadoAposRecusa = () => {
    const w = abrirDb(BANCO);
    try {
      const vinculo = w.prepare("select id from employments where campaign_id=? and character_id=? and status='ativo'")
        .get(CID, npcEmpregoRemoto);
      const recusada = w.prepare("select status from job_applications where campaign_id=? and character_id=? and opening_id=?")
        .get(CID, npcEmpregoRemoto, vagaNpcRemotaRejeitada)?.status;
      const aceita = w.prepare("select status from job_applications where campaign_id=? and character_id=? and opening_id=?")
        .get(CID, npcEmpregoRemoto, vagaNpcRemota)?.status;
      return !!vinculo && recusada === "recusada" && aceita === "aceita";
    } finally { w.close(); }
  };
  // Aceleração restrita ao DB descartável do smoke: antecipa apenas o
  // vencimento da próxima página, sem tocar no relógio nem no DB da campanha real.
  const acelerarProximaPaginaNpcRemoto = () => {
    const w = abrirDb(BANCO);
    try {
      // Atualização JSON atômica: não sobrescreve outros metadados caso o
      // heartbeat esteja persistindo o mesmo personagem neste instante.
      const resultado = w.prepare(`
        update characters
        set data=json_set(data,
          '$.__trabalhoBusca.proximaBuscaMundoMs',
          json_extract(data,'$.__trabalhoBusca.ultimaBuscaMundoMs')),
          updated_at=?
        where id=? and campaign_id=?
          and json_type(data,'$.__trabalhoBusca.cursorVagaId')='text'
          and json_extract(data,'$.__trabalhoBusca.cursorVagaId') < ?
          and json_type(data,'$.__trabalhoBusca.ultimaBuscaMundoMs')='integer'
          and json_type(data,'$.__trabalhoBusca.proximaBuscaMundoMs')='integer'
          and json_extract(data,'$.__trabalhoBusca.proximaBuscaMundoMs')
            > json_extract(data,'$.__trabalhoBusca.ultimaBuscaMundoMs')
      `).run(Date.now(), npcEmpregoRemoto, CID, vagaNpcRemota);
      return resultado.changes === 1;
    } finally { w.close(); }
  };
  const npcRemotoAvancouCursorAntesDaVaga = () => {
    const w = abrirDb(BANCO);
    try {
      const linha = w.prepare("select data from characters where id=? and campaign_id=?")
        .get(npcEmpregoRemoto, CID);
      if (!linha?.data) return false;
      try {
        const dados = typeof linha.data === "string" ? JSON.parse(linha.data) : linha.data;
        const cursor = dados?.__trabalhoBusca?.cursorVagaId;
        return typeof cursor === "string" && cursor < vagaNpcRemota;
      } catch { return false; }
    } finally { w.close(); }
  };
  const npcRemotoPermaneceComUmVinculoSemLocal = () => {
    const w = abrirDb(BANCO);
    try {
      const vinculos = w.prepare("select count(*) n from employments where campaign_id=? and character_id=? and status='ativo'")
        .get(CID, npcEmpregoRemoto)?.n ?? 0;
      const local = w.prepare("select current_place_id from characters where id=? and campaign_id=?")
        .get(npcEmpregoRemoto, CID)?.current_place_id ?? null;
      const vagaPosterior = w.prepare("select status from job_openings where id=?").get(vagaNpcRemotaSeguinte)?.status;
      const candidaturaPosterior = w.prepare("select status from job_applications where campaign_id=? and character_id=? and opening_id=?")
        .get(CID, npcEmpregoRemoto, vagaNpcRemotaSeguinte)?.status ?? null;
      return vinculos === 1 && local === null && vagaPosterior === "aberta" && candidaturaPosterior === null;
    } finally { w.close(); }
  };
  const semearAcordo = (campId, prefixo, condicao = { tipo: "imediato" }, emMundoMs = null) => {
    const w = abrirDb(BANCO);
    try {
      const agora = Date.now();
      const id = crypto.randomUUID();
      // membership + 2 personagens + 2 contas financeiras
      // (reutiliza a membership existente do j1 quando houver)
      let mid = w.prepare("select id from memberships where campaign_id=? and user_id=?").get(campId, c.jogadores.j1.id)?.id;
      if (!mid) {
        mid = crypto.randomUUID();
        w.prepare("insert into memberships (id,campaign_id,user_id,role,status,joined_at,created_at,updated_at) values (?,?,?,'jogador','ativo',?,?,?)")
          .run(mid, campId, c.jogadores.j1.id, agora, agora, agora);
      }
      const chars = [];
      for (const nome of ["Pagador MV", "Benef MV"]) {
        const ch = crypto.randomUUID();
        w.prepare("insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)")
          .run(ch, campId, mid, null, nome, "{}", "{}", "aprovada", 0, agora, agora);
        chars.push(ch);
      }
      const accs = chars.map((ch) => {
        const a = crypto.randomUUID();
        w.prepare(`insert into financial_accounts (id,character_id,campaign_id,type,name,currency,balance_cents,data,created_at,updated_at)
          values (?,?,?,?,?,?,?,?,?,?)`)
          .run(a, ch, campId, "banco", `Conta ${prefixo}`, "BRL", ch === chars[0] ? 50000 : 0, "{}", agora, agora);
        return a;
      });
      const acordo = crypto.randomUUID();
      w.prepare(`insert into internet_patrocinios
        (id,campaign_id,proponente_character_id,pagador_character_id,beneficiario_character_id,
         pagador_account_id,beneficiario_account_id,amount_cents,currency,condicao_tipo,condicao_json,
         estado,proposto_em,aceito_em,liquidacao_request_id,em_mundo_ms,migracao_estado,created_at,updated_at)
        values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(acordo, campId, chars[0], chars[0], chars[1], accs[0], accs[1], 1000, "BRL",
          condicao.tipo, JSON.stringify(condicao), "aceito", agora, agora, `patrocinios:${acordo}`,
          emMundoMs, emMundoMs != null ? "ok" : null, agora, agora);
      return { acordo, pagadorAcc: accs[0], beneficiarioAcc: accs[1] };
    } finally { w.close(); }
  };

  // Campanha A: mundo vivo (andamento + sessão ativa) — um acordo
  // 'imediato' elegível + DOIS data_alvo em tempo de mundo:
  //  - aDataMadura: em_mundo_ms=1 → mundo já passou o alvo → sweep liquida
  //  - aDataFutura: em_mundo_ms gigante → nunca amadurece → segue 'aceito'
  //  - aDataLegado: em_mundo_ms NULL (revisao_pendente/não migrado) →
  //    fail-closed, nunca liquida (contrato §2/§3)
  const aA = semearAcordo(CID, "A");
  const aDataMadura = semearAcordo(CID, "DM", { tipo: "data_alvo", em: new Date(Date.now() - 60_000).toISOString() }, 1);
  const aDataFutura = semearAcordo(CID, "DF", { tipo: "data_alvo", em: new Date(Date.now() + 86_400_000).toISOString() }, Number.MAX_SAFE_INTEGER);
  const aDataLegado = semearAcordo(CID, "DL", { tipo: "data_alvo", em: new Date(Date.now() - 60_000).toISOString() });
  // B precisa ser outra campanha para isolar o predicado — cria via API
  // (preparacao + sem sessão = mundo congelado)
  const campB = await req(BASE, "POST", "/campaigns", { cookie: M, body: { name: "Campanha MV Congelada" } });
  const CIDB = campB.json?.campanha?.id;
  const aB = CIDB ? semearAcordo(CIDB, "B") : null;

  t("fixture: acordos semeados (vivo × congelado)", !!(aA && aB));

  // O sweep roda a cada 60s no processo do servidor — poll até 100s.
  const estadoDe = (acordoId, cid) => {
    const w = abrirDb(BANCO);
    const r = w.prepare("select estado from internet_patrocinios where id=? and campaign_id=?").get(acordoId, cid);
    w.close();
    return r?.estado;
  };
  const saldoDe = (accId) => {
    const w = abrirDb(BANCO);
    const r = w.prepare("select balance_cents b from financial_accounts where id=?").get(accId);
    w.close();
    return r?.b;
  };

  let okA = false, okB = false, okDM = false, okNpcAuto = false, okNpcContratado = false;
  let okNpcVagaAlternativa = false, okNpcEmpregoSemLocal = false, okNpcBuscaPaginada = false;
  let folhaPreparada = false, okFolhaAuto = false, okFolhaSemCaixa = false;
  let saldoAposContratacao = null;
  for (let i = 0; i < 36 && !(okA && okB && okDM && okNpcAuto && okNpcContratado && okNpcVagaAlternativa && okNpcEmpregoSemLocal && okNpcBuscaPaginada && okFolhaAuto && okFolhaSemCaixa); i++) {
    await dormir(5000);
    okA = estadoDe(aA.acordo, CID) === "liquidado";
    okB = estadoDe(aB.acordo, CIDB) === "liquidado";
    okDM = estadoDe(aDataMadura.acordo, CID) === "liquidado";
    okNpcAuto = npcAutoFoiSimulado();
    const vinculoNpc = npcTemVinculo();
    okNpcContratado = !!vinculoNpc;
    okNpcVagaAlternativa = npcRemotoFoiContratadoAposRecusa();
    okNpcEmpregoSemLocal = npcRemotoPermaneceComUmVinculoSemLocal();
    okNpcBuscaPaginada = okNpcBuscaPaginada || npcRemotoAvancouCursorAntesDaVaga();
    acelerarProximaPaginaNpcRemoto();
    if (vinculoNpc && !folhaPreparada) {
      const w = abrirDb(BANCO);
      try {
        saldoAposContratacao = w.prepare("select balance_cents saldo from financial_accounts where id=?").get(contaEmpresaNpc)?.saldo ?? null;
        const relogio = w.prepare("select acumulado_ms a, segmento_inicio_ms s, vivo v from campaign_relogio_mundo where campaign_id=?").get(CID);
        const mundo = relogio ? relogio.a + (relogio.v === 1 && relogio.s != null ? Math.max(0, Date.now() - relogio.s) : 0) : 0;
        w.prepare("update employments set inicio_mundo_ms=? where id=? and campaign_id=?")
          .run(mundo - 31 * 86_400_000, vinculoNpc.id, CID);
        folhaPreparada = true;
      } finally { w.close(); }
    }
    if (folhaPreparada && vinculoNpc) {
      const w = abrirDb(BANCO);
      try {
        const obrigacao = w.prepare("select status from payroll_obligations where employment_id=? order by period_index limit 1").get(vinculoNpc.id);
        const caixa = w.prepare("select balance_cents saldo from financial_accounts where id=?").get(contaEmpresaNpc)?.saldo;
        const salario = w.prepare("select balance_cents saldo from financial_accounts where campaign_id=? and character_id=?").get(CID, npcEmprego)?.saldo;
        okFolhaAuto = obrigacao?.status === "paga" && caixa === 95000 && salario === 5000;
      } finally { w.close(); }
    }
    {
      const w = abrirDb(BANCO);
      try {
        const obrigacao = w.prepare("select status from payroll_obligations where employment_id=? order by period_index limit 1").get(empregoSemCaixa);
        const saldo = w.prepare("select balance_cents from financial_accounts where id=?").get(contaSemCaixa)?.balance_cents;
        okFolhaSemCaixa = obrigacao?.status === "pendente" && saldo === 1000;
      } finally { w.close(); }
    }
    if (i % 4 === 3) console.log(`  …aguardando sweep (${(i + 1) * 5}s) A=${estadoDe(aA.acordo, CID)} DM=${estadoDe(aDataMadura.acordo, CID)} BF=${estadoDe(aDataFutura.acordo, CID)} B=${estadoDe(aB.acordo, CIDB)} NPC=${okNpcAuto} contratado=${okNpcContratado} folha=${okFolhaAuto} semCaixa=${okFolhaSemCaixa}`);
  }
  t("sweep liquida acordo em mundo VIVO", okA, `estado=${estadoDe(aA.acordo, CID)}`);
  t("sweep NÃO liquida acordo em mundo CONGELADO", !okB, `estado=${estadoDe(aB.acordo, CIDB)}`);
  t("congelado: saldo intacto (sem débito parcial)", saldoDe(aB.pagadorAcc) === 50000 && saldoDe(aB.beneficiarioAcc) === 0,
    JSON.stringify({ pag: saldoDe(aB.pagadorAcc), ben: saldoDe(aB.beneficiarioAcc) }));
  t("vivo: pernas liquidadas (50000→49000 / 0→1000)", saldoDe(aA.pagadorAcc) === 49000 && saldoDe(aA.beneficiarioAcc) === 1000,
    JSON.stringify({ pag: saldoDe(aA.pagadorAcc), ben: saldoDe(aA.beneficiarioAcc) }));
  t("data_alvo MADAURO em tempo de mundo → sweep liquida", okDM, `estado=${estadoDe(aDataMadura.acordo, CID)}`);
  t("heartbeat executa simulação NPC autônoma sem avanço HTTP manual", okNpcAuto, `npc=${npcAuto} simulado=${npcAutoFoiSimulado()}`);
  t("empresa com autonomiaNpc contrata NPC compatível com caixa suficiente", okNpcContratado,
    JSON.stringify({ npcEmprego, vinculo: npcTemVinculo() }));
  const verificacaoRemota = (() => { const w = abrirDb(BANCO); try { return {
    vinculo: w.prepare("select id from employments where campaign_id=? and character_id=? and status='ativo'").get(CID, npcEmpregoRemoto) ?? null,
    candidatura: w.prepare("select status from job_applications where campaign_id=? and character_id=? and opening_id=?").get(CID, npcEmpregoRemoto, vagaNpcRemota)?.status ?? null,
    candidaturaTerminal: w.prepare("select status from job_applications where campaign_id=? and character_id=? and opening_id=?").get(CID, npcEmpregoRemoto, vagaNpcRemotaRejeitada)?.status ?? null,
    statusVagaTerminal: w.prepare("select status from job_openings where id=?").get(vagaNpcRemotaRejeitada)?.status ?? null,
    statusVagaAlternativa: w.prepare("select status from job_openings where id=?").get(vagaNpcRemota)?.status ?? null,
    currentPlaceId: w.prepare("select current_place_id from characters where id=? and campaign_id=?").get(npcEmpregoRemoto, CID)?.current_place_id ?? null,
  }; } finally { w.close(); } })();
  t("NPC sem localização física candidata e é contratado pela Internet com notebook",
    !!verificacaoRemota.vinculo && verificacaoRemota.candidatura === "aceita" && verificacaoRemota.currentPlaceId === null,
    JSON.stringify({ npcEmpregoRemoto, ...verificacaoRemota }));
  t("candidatura terminal na primeira vaga não impede contratação na vaga seguinte",
    okNpcVagaAlternativa
      && verificacaoRemota.candidaturaTerminal === "recusada"
      && verificacaoRemota.candidatura === "aceita"
      && verificacaoRemota.statusVagaTerminal === "aberta"
      && verificacaoRemota.statusVagaAlternativa === "fechada",
    JSON.stringify({ npcEmpregoRemoto, ...verificacaoRemota }));
  t("busca keyset alcança vaga compatível além da primeira página de 256",
    okNpcBuscaPaginada && okNpcVagaAlternativa,
    JSON.stringify({ cursorAvancouAntesDaVaga: okNpcBuscaPaginada, ...verificacaoRemota }));
  t("NPC empregado sem currentPlaceId não recebe segundo vínculo remoto", okNpcEmpregoSemLocal,
    JSON.stringify({
      currentPlaceId: verificacaoRemota.currentPlaceId,
      vinculosAtivos: (() => { const w = abrirDb(BANCO); try {
        return w.prepare("select count(*) n from employments where campaign_id=? and character_id=? and status='ativo'").get(CID, npcEmpregoRemoto)?.n ?? 0;
      } finally { w.close(); } })(),
      segundaVaga: (() => { const w = abrirDb(BANCO); try {
        return w.prepare("select status from job_openings where id=?").get(vagaNpcRemotaSeguinte)?.status;
      } finally { w.close(); } })(),
    }));
  t("folha vencida é paga automaticamente pelo heartbeat com ledger reconciliado", okFolhaAuto,
    `preparada=${folhaPreparada} vínculo=${JSON.stringify(npcTemVinculo())}`);
  t("empresa NPC sem saldo mantém obrigação pendente e saldo intacto", okFolhaSemCaixa,
    `empresa=${empresaSemCaixa} conta=${contaSemCaixa}`);
  {
    const w = abrirDb(BANCO);
    try {
      const pendenciaJogador = w.prepare("select status from payroll_obligations where employment_id=? order by period_index limit 1").get(empregoJogador)?.status;
      t("folha automática não paga empregado jogador; obrigação permanece pendente", pendenciaJogador === "pendente",
        `status jogador=${pendenciaJogador}`);
    } finally { w.close(); }
  }
  {
    const w = abrirDb(BANCO);
    try {
      const candidaturas = w.prepare("select count(*) n from job_applications where campaign_id=? and character_id=? and opening_id=? and status='aceita'")
        .get(CID, npcEmprego, vagaNpc)?.n ?? 0;
      t("contratação autônoma grava uma candidatura aceita", candidaturas === 1, `candidaturas=${candidaturas}`);
      const statusVaga = w.prepare("select status from job_openings where id=?").get(vagaNpc)?.status;
      t("vaga é fechada atomicamente após contratação", statusVaga === "fechada", `status=${statusVaga}`);
      const candidaturaConcorrente = w.prepare("select status from job_applications where opening_id=? and character_id=?")
        .get(vagaNpc, jogadorEmpregado)?.status;
      t("candidaturas concorrentes são encerradas ao preencher a vaga", candidaturaConcorrente === "encerrada",
        `status=${candidaturaConcorrente}`);
      const saldo = w.prepare("select balance_cents saldo from financial_accounts where id=?").get(contaEmpresaNpc)?.saldo;
      t("contratação não debita caixa; a única saída posterior é a folha", saldoAposContratacao === 100000 && saldo === 95000,
        JSON.stringify({ saldoAposContratacao, saldoAtual: saldo }));
    } finally { w.close(); }
  }
  t("data_alvo futura: permanece 'aceito', saldo intacto",
    estadoDe(aDataFutura.acordo, CID) === "aceito" && saldoDe(aDataFutura.pagadorAcc) === 50000,
    `estado=${estadoDe(aDataFutura.acordo, CID)}`);
  t("data_alvo legado sem em_mundo_ms → fail-closed 'aceito'",
    estadoDe(aDataLegado.acordo, CID) === "aceito" && saldoDe(aDataLegado.pagadorAcc) === 50000,
    `estado=${estadoDe(aDataLegado.acordo, CID)}`);

  // ================= D. Relógio lógico — avanço manual (contrato §4) =================
  sec("D. relógio — avanço do Mestre e maturação ordenada");
  const mundoAgoraSql = (cid) => {
    const w = abrirDb(BANCO);
    const r = w.prepare("select acumulado_ms a, segmento_inicio_ms s, vivo v from campaign_relogio_mundo where campaign_id=?").get(cid);
    w.close();
    if (!r) return 0;
    return r.a + (r.v === 1 && r.s != null ? Math.max(0, Date.now() - r.s) : 0);
  };
  const relogioCmds = (cid) => {
    const w = abrirDb(BANCO);
    const r = w.prepare("select count(*) n from relogio_comandos where campaign_id=?").get(cid);
    w.close();
    return r?.n ?? 0;
  };

  const mundoA0 = mundoAgoraSql(CID);
  t("fixture: campanha A tem relógio vivo", mundoA0 > 0, `mundoAgora=${mundoA0}`);
  // Dois data_alvo: um maturam dentro do salto de 1h, outro depois dele.
  const emIso = new Date(Date.now() + 3600_000).toISOString();
  const alvoCedo = semearAcordo(CID, "AC", { tipo: "data_alvo", em: emIso }, mundoA0 + 30 * 60 * 1000);
  const alvoTarde = semearAcordo(CID, "AT", { tipo: "data_alvo", em: emIso }, mundoA0 + 2 * 3600 * 1000);

  // autorização: jogador não avança; campanha congelada → 409
  let rv = await req(BASE, "POST", `/campaigns/${CID}/relogio/avancar`,
    { cookie: c.jogadores.j1.cookie, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "mv-j1" } });
  t("jogador não avança relógio → 403", rv.status === 403, `${rv.status}`);
  rv = await req(BASE, "POST", `/campaigns/${CIDB}/relogio/avancar`,
    { cookie: M, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "mv-cidB" } });
  t("campanha congelada → 409 mundo_inativo", rv.status === 409 && rv.json?.erro === "mundo_inativo", `${rv.status} ${JSON.stringify(rv.json)}`);
  rv = await req(BASE, "POST", `/campaigns/${CID}/relogio/avancar`,
    { cookie: M, body: { tipo: "periodo", periodo: { dias: 40 }, comandoId: "mv-teto" } });
  t("acima do teto 30 dias → 400", rv.status === 400, `${rv.status}`);

  rv = await req(BASE, "POST", `/campaigns/${CID}/relogio/avancar`,
    { cookie: M, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "mv-cmd-1" } });
  const av1 = rv.json;
  t("avanço 1h de mundo → 200 com mundoDepois", rv.status === 200 && rv.json?.mundoDepois > rv.json?.mundoAntes, JSON.stringify(rv.json).slice(0, 160));
  t("salto = exatamente +1h de mundo", rv.json && rv.json.mundoDepois - rv.json.mundoAntes === 3600_000, JSON.stringify(rv.json));

  // pós-commit: data_alvo que maturou DENTRO do salto liquidou na hora
  t("data_alvo dentro do salto → liquidado ordenado", estadoDe(alvoCedo.acordo, CID) === "liquidado", `estado=${estadoDe(alvoCedo.acordo, CID)}`);
  t("pernas do alvo cedo creditadas", saldoDe(alvoCedo.pagadorAcc) === 49000 && saldoDe(alvoCedo.beneficiarioAcc) === 1000,
    JSON.stringify({ pag: saldoDe(alvoCedo.pagadorAcc), ben: saldoDe(alvoCedo.beneficiarioAcc) }));
  t("data_alvo além do salto → segue 'aceito'", estadoDe(alvoTarde.acordo, CID) === "aceito", `estado=${estadoDe(alvoTarde.acordo, CID)}`);

  // GET /relogio — leitura pura para a UI do Mestre (spec §6)
  rv = await req(BASE, "GET", `/campaigns/${CID}/relogio`, { cookie: M });
  t("GET /relogio → mundoAgora/acumuladoMs/vivo", rv.status === 200 && typeof rv.json?.mundoAgora === "number" && rv.json?.vivo === true,
    `${rv.status} ${JSON.stringify(rv.json).slice(0, 120)}`);
  rv = await req(BASE, "GET", `/campaigns/${CIDB}/relogio`, { cookie: M });
  t("GET /relogio campanha congelada → vivo=false", rv.status === 200 && rv.json?.vivo === false, `${rv.status} ${JSON.stringify(rv.json).slice(0, 120)}`);

  // idempotência: mesmo comandoId → mesmo resultado, sem novo comando
  const cmdsAntes = relogioCmds(CID);
  const saldoAntes = saldoDe(alvoCedo.pagadorAcc);
  rv = await req(BASE, "POST", `/campaigns/${CID}/relogio/avancar`,
    { cookie: M, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "mv-cmd-1" } });
  t("replay comandoId → 200 resultado gravado + replay=true",
    rv.status === 200 && rv.json?.replay === true && rv.json?.mundoDepois === av1?.mundoDepois && rv.json?.mundoAntes === av1?.mundoAntes,
    `${rv.status} ${JSON.stringify(rv.json).slice(0, 120)}`);
  t("replay não duplica comando nem liquida de novo",
    relogioCmds(CID) === cmdsAntes && saldoDe(alvoCedo.pagadorAcc) === saldoAntes,
    JSON.stringify({ cmds: relogioCmds(CID), saldo: saldoDe(alvoCedo.pagadorAcc) }));

  // congelamento do relógio: pausa a campanha → mundo para de contar;
  // data_alvo não amadurece durante a pausa (sem catch-up na retomada
  // além do tempo de mundo efetivamente decorrido).
  await statusCamp("pausada");
  const mundoCongelado = mundoAgoraSql(CID);
  await dormir(2500);
  const mundoCongelado2 = mundoAgoraSql(CID);
  t("campanha pausada → relógio para (delta ~0)", Math.abs(mundoCongelado2 - mundoCongelado) < 500,
    JSON.stringify({ a: mundoCongelado, b: mundoCongelado2 }));
  await statusCamp("andamento");
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}

console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
process.exit(fail ? 1 : 0);
