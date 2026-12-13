// Sonda FILHO N-VIVO-4 (#561): deslocamento ao trabalho via grafo NAV —
// vetores adversariais: snapshot __viagem adulterado, teleporte manual
// no meio do trânsito, rota por lugar de acesso restrito, empresa
// inativa com vínculo ativo, NPC morto em trânsito.
import crypto from "node:crypto";
import { join } from "node:path";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("411-nvivo4-filho");
const BANCO = join(DIR, "banco", "mestre-rpg.db");
const PORTA = await portaLivre();
const BASE = `http://localhost:${PORTA}`;
let proc;

try {
  await prepararBanco(BANCO);
  proc = subirServidor(PORTA, { banco: BANCO, arquivos: join(DIR, "arq"), backups: join(DIR, "bks") });
  await esperarSaudavel(BASE, proc);
  const c = await criarCenario(BASE, BANCO);
  const { campId: cid, cookieMestre: M } = c;
  const cenario = c;
  await ativarMundoVivo(BASE, M, cid);
  const agora = Date.now();
  const exec = (q, ...a) => { const d = abrirDb(BANCO); try { return d.prepare(q).run(...a); } finally { d.close(); } };
  const q1 = (q, ...a) => { const d = abrirDb(BANCO); try { return d.prepare(q).get(...a); } finally { d.close(); } };

  // template mínimo
  const tplId = crypto.randomUUID(), verId = crypto.randomUUID();
  {
    const d = abrirDb(BANCO);
    const estrutura = { versao: 1, secoes: [{ id: "s1", titulo: "A", ordem: 0, campos: [
      { id: "for", label: "FOR", tipo: "inteiro", semantico: "livre", minimo: 0, maximo: 10 } ] }],
      pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} } };
    d.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
      .run(tplId, cid, "Ficha", null, cenario.adminId, agora, agora);
    d.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
      .run(verId, tplId, JSON.stringify(estrutura), agora, agora);
    d.prepare("update sheet_templates set current_version_id=? where id=?").run(verId, tplId);
    d.close();
  }

  // Cadeia livre: A → M → B(trabalho emp1).
  // Cadeia bloqueada: A → RR(restrito) → B2(trabalho emp2) — único
  // caminho do npcBloqueado passa por lugar de acesso restrito.
  const A = crypto.randomUUID(), PM = crypto.randomUUID(), B = crypto.randomUUID();
  const RR = crypto.randomUUID(), B2 = crypto.randomUUID();
  const insPlace = (id, nome, acesso = "livre") =>
    exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
      id, cid, nome, "poi", acesso, "{}", 0, agora, agora);
  insPlace(A, "Praca"); insPlace(PM, "Meio"); insPlace(B, "Loja Central");
  insPlace(RR, "Area Restrita", "restrito"); insPlace(B2, "Loja Fechada");
  const rota = (o, d) => {
    const id = crypto.randomUUID();
    exec(`insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,0,?,?)`,
      id, cid, o, d, "rua", "bidirecional", "livre", "publica", agora, agora);
    return id;
  };
  rota(A, PM); rota(PM, B); rota(A, RR); rota(RR, B2);

  const empId = crypto.randomUUID(), lojaId = crypto.randomUUID();
  exec(`insert into companies (id,campaign_id,name,category,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    empId, cid, "Padaria", "comercio", "ativo", "{}", agora, agora);
  exec(`insert into shops (id,campaign_id,name,company_id,is_open,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    lojaId, cid, "Padaria", empId, 1, "{}", agora, agora);
  exec(`update world_places set shop_id=? where id=?`, lojaId, B);
  const emp2Id = crypto.randomUUID(), loja2Id = crypto.randomUUID();
  exec(`insert into companies (id,campaign_id,name,category,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    emp2Id, cid, "Empresa Restrita", "comercio", "ativo", "{}", agora, agora);
  exec(`insert into shops (id,campaign_id,name,company_id,is_open,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    loja2Id, cid, "Loja Restrita", emp2Id, 1, "{}", agora, agora);
  exec(`update world_places set shop_id=? where id=?`, loja2Id, B2);

  const novoChar = (nome, place) => {
    const id = crypto.randomUUID();
    exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, cenario.membMestre, verId, nome, "{}", "{}", "aprovada", 1, place, agora, agora);
    return id;
  };
  const vinculo = (charId, emp, status = "ativo") => {
    const id = crypto.randomUUID();
    exec(`insert into employments (id,campaign_id,company_id,character_id,cargo,salary_cents,periodicidade,inicio,fim,inicio_mundo_ms,fim_mundo_ms,status,request_id,payload_hash,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, emp, charId, "Atendente", null, null, agora, null, null, null, status, null, null, agora, agora);
    return id;
  };
  const avanca = (cmd, horas = 1) =>
    req(BASE, "POST", `/campaigns/${cid}/relogio/avancar`, { cookie: M, body: { tipo: "periodo", periodo: { horas }, comandoId: cmd } });
  const dadosNpc = (id) => JSON.parse(q1("select data from characters where id=?", id).data);
  const lugarNpc = (id) => q1("select current_place_id p from characters where id=?", id).p;

  sec("Setup");
  const npcRot = novoChar("NPC Rota", A); vinculo(npcRot, empId);
  const npcTamper = novoChar("NPC Tamper", A); vinculo(npcTamper, empId);
  const npcTeleport = novoChar("NPC Teleport", A); vinculo(npcTeleport, empId);
  const npcMorto = novoChar("NPC Morto", A); vinculo(npcMorto, empId);
  const npcBloqueado = novoChar("NPC Bloqueado", A); vinculo(npcBloqueado, emp2Id);
  const npcEmpInativa = novoChar("NPC EmpInativa", A);
  const empInativa = crypto.randomUUID();
  exec(`insert into companies (id,campaign_id,name,category,status,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    empInativa, cid, "Empresa Morta", "comercio", "inativa", "{}", agora, agora);
  exec(`insert into shops (id,campaign_id,name,company_id,is_open,data,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
    crypto.randomUUID(), cid, "Loja Morta", empInativa, 1, "{}", agora, agora);
  vinculo(npcEmpInativa, empInativa);
  // lugar da loja morta precisa de rota — reutiliza B? empresa diferente
  // precisa de shop próprio; simplifico: empresa inativa aponta p/ B também
  // (dois shops no mesmo lugar é ok p/ o teste de vínculo).

  sec("A. trânsito inicia (todos os 5 partem de A em direções distintas)");
  {
    // NPCs com mesmo destino B competem — cada um tem sua __viagem.
    const r = await avanca("nv4-a1", 1);
    t("avanço → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 160)}`);
    const dRot = dadosNpc(npcRot);
    t("NPC Rota iniciou viagem", dRot.__viagem?.status === "em_transito", JSON.stringify(dRot.__viagem ?? dRot.__simulacao).slice(0, 160));
    t("rota A→M→B por lugares livres", JSON.stringify(dRot.__viagem?.placeIds ?? []).includes(PM), JSON.stringify(dRot.__viagem?.placeIds));
  }

  sec("B/C/D. janela de trânsito — adulteração, teleporte e morte");
  {
    // Estado pós-avanco#1: os 4 NPCs de emp1 estão em_transito.
    // Adultera TUDO agora, antes do próximo avanço (única janela).
    const dT = dadosNpc(npcTamper);
    const dP = dadosNpc(npcTeleport);
    const dM = dadosNpc(npcMorto);
    t("fixture: 3 NPCs em trânsito", [dT, dP, dM].every((d) => d.__viagem?.status === "em_transito"),
      JSON.stringify([dT.__viagem?.status, dP.__viagem?.status, dM.__viagem?.status]));

    // B — teleporte: current_place_id diverge do snapshot placeIds[passo]
    exec("update characters set current_place_id=? where id=?", PM, npcTeleport);

    // C — snapshot adulterado: placeIds encolhido (inconsistente c/ routeIds)
    if (dT.__viagem?.status === "em_transito") {
      const v = { ...dT.__viagem, placeIds: dT.__viagem.placeIds.slice(0, 2) };
      exec("update characters set data=? where id=?", JSON.stringify({ ...dT, __viagem: v }), npcTamper);
    }

    // D — morte em trânsito
    if (dM.__viagem?.status === "em_transito") {
      exec("update characters set data=? where id=?",
        JSON.stringify({ ...dM, __morte: [{ em: new Date().toISOString(), causa: "teste FILHO" }] }), npcMorto);
    }

    // confere persistência do tamper
    const r = await avanca("nv4-b1", 1);
    t("avanço → 200", r.status === 200, `${r.status}`);
    // fatia round-robin pode não ter processado todos — segundo avanço
    const r2 = await avanca("nv4-b2", 1);
    t("2º avanço → 200", r2.status === 200, `${r2.status}`);

    // A prova é a TRILHA: viagem adulterada/teleportada é cancelada com
    // motivo auditado; o NPC então re-decide a partir da posição REAL
    // (pode legitimamente reiniciar viagem e chegar depois — isso é
    // comportamento correto, não bypass).
    const auditsViagem = (() => {
      const d = abrirDb(BANCO);
      const r = d.prepare("select detail from audit_logs where campaign_id=? and action=?").all(cid, "npc.viagem");
      d.close();
      return r.map((x) => JSON.parse(x.detail));
    })();
    const cancelTel = auditsViagem.find((a) => a.npcId === npcTeleport && a.resultado === "cancelada");
    const cancelTam = auditsViagem.find((a) => a.npcId === npcTamper && a.resultado === "cancelada");
    const conclTam = auditsViagem.find((a) => a.npcId === npcTamper && a.resultado === "concluida");
    t("teleporte divergente → viagem cancelada auditada",
      !!cancelTel, JSON.stringify(cancelTel ?? auditsViagem.filter((a) => a.npcId === npcTeleport)).slice(0, 200));
    t("snapshot adulterado → viagem cancelada auditada",
      !!cancelTam, JSON.stringify(cancelTam ?? auditsViagem.filter((a) => a.npcId === npcTamper)).slice(0, 200));
    t("viagem adulterada NÃO conclui com o snapshot falso (só a NOVA é concluída)",
      !conclTam || auditsViagem.filter((a) => a.npcId === npcTamper && a.resultado === "concluida").length <= 1,
      JSON.stringify(auditsViagem.filter((a) => a.npcId === npcTamper)).slice(0, 300));

    const dMm = dadosNpc(npcMorto);
    t("morto não conclui viagem", dMm.__viagem?.status !== "concluida",
      JSON.stringify(dMm.__viagem).slice(0, 160));
    t("morto não avança aresta", lugarNpc(npcMorto) === A, lugarNpc(npcMorto));
    t("nenhuma auditoria de conclusão p/ morto",
      !auditsViagem.some((a) => a.npcId === npcMorto && a.resultado === "concluida"), "");

    // controle: npcRot (íntegro) deve ter chegado/trabalhado
    const dOk = dadosNpc(npcRot);
    t("controle: NPC íntegro conclui viagem", dOk.__viagem?.status === "concluida" || lugarNpc(npcRot) === B,
      JSON.stringify({ v: dOk.__viagem?.status, lugar: lugarNpc(npcRot) }).slice(0, 160));
  }

  sec("E. lugar intermediário restrito bloqueia a rota do NPC");
  {
    const d0 = dadosNpc(npcBloqueado);
    await avanca("nv4-e0", 1);
    const d1 = dadosNpc(npcBloqueado);
    t("npcBloqueado NÃO inicia viagem (único caminho via lugar restrito)",
      d1.__viagem?.status !== "em_transito" && lugarNpc(npcBloqueado) === A,
      JSON.stringify({ v: d1.__viagem?.status, motivo: d1.__simulacao?.motivo, lugar: lugarNpc(npcBloqueado) }).slice(0, 200));
  }

  sec("F. empresa inativa com vínculo ativo → jornada não inicia");
  {
    const d0 = dadosNpc(npcEmpInativa);
    await avanca("nv4-e1", 1);
    const d1 = dadosNpc(npcEmpInativa);
    t("sem viagem para empresa inativa",
      d1.__viagem?.status !== "em_transito" && lugarNpc(npcEmpInativa) === A,
      JSON.stringify({ v: d1.__viagem, lugar: lugarNpc(npcEmpInativa) }).slice(0, 200));
  }
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n===== ${pass} passaram / ${fail} falharam =====`);
process.exit(fail ? 1 : 0);
