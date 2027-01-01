// Smoke #522 — N-VIVO-5 deslocamento cotidiano (residência e sanitário):
// cancelamentos e chegada de viagens com finalidade residencia/sanitario.
// Complementa teste-522-n-vivo-1.mjs (início de viagem, chegada feliz,
// morte/arquivamento, serviço indisponível) e teste-522-n-vivo-4.mjs
// (cancelamentos da viagem de TRABALHO) cobrindo o que ainda não tinha
// prova para as finalidades novas:
//  A) controles positivos — viagem residencial e sanitária válidas CHEGAM,
//     currentPlaceId só muda na chegada e o audit registra a finalidade
//     (prova que o formato injetado é aceito, logo os cancelamentos abaixo
//     não passam por "viagem_invalida" por engano);
//  B) residência — vínculo removido, propriedade em outro lugar e destino
//     arquivado cancelam com o motivo específico;
//  C) bloqueio durante o trajeto — aresta arquivada ⇒ caminho_invalidado;
//  D) sanitário — serviço que deixou de existir ⇒ servico_indisponivel;
//     destino arquivado ⇒ destino_arquivado (avaliado antes do serviço);
//  E) compatibilidade/robustez — viagem legada sem finalidade COM
//     employmentId segue o ramo de trabalho; finalidade desconhecida sem
//     vínculo ⇒ viagem_invalida;
//  F) cancelar nunca teleporta nem deixa viagem em trânsito;
//  G) cancelamento não replaneja no mesmo tick (fica para o próximo avanço).
// As viagens são gravadas direto no banco (modo caminhada, inicioMundoMs=0 ⇒
// todas as arestas já decorridas), então o teste não depende do horário do
// mundo nem de veículos/corridas.
import crypto from "node:crypto";
import {
  dirTeste, prepararBanco, portaLivre, subirServidor, esperarSaudavel,
  criarCenario, ativarMundoVivo, abrirDb, req, encerrarServidor, limparDir,
} from "./teste-base.mjs";

let pass = 0, fail = 0;
const t = (n, c, extra = "") => { if (c) { pass++; console.log("  ok", n); } else { fail++; console.log("  FALHOU", n, extra); } };
const sec = (n) => console.log("\n== " + n + " ==");

const DIR = dirTeste("522-n-vivo-5");
const BANCO = `${DIR}/teste.db`;
const ARQ = `${DIR}/arq`, BKS = `${DIR}/bks`;
const MS_ARESTA = 30 * 60 * 1000;

await prepararBanco(BANCO);
const porta = await portaLivre();
const BASE = `http://localhost:${porta}`;
let proc;
try {
  proc = subirServidor(porta, { banco: BANCO, arquivos: ARQ, backups: BKS });
  proc.stderr.on("data", (d) => process.stderr.write(d));
  await esperarSaudavel(BASE, proc);

  const cenario = await criarCenario(BASE, BANCO, { ficha: false, jogadores: { j1: "dono_a" } });
  const M = cenario.cookieMestre;
  const cid = cenario.campId;

  const exec = (q, ...a) => { const db = abrirDb(BANCO); db.prepare(q).run(...a); db.close(); };
  const q1 = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).get(...a); db.close(); return r; };
  const qa = (q, ...a) => { const db = abrirDb(BANCO); const r = db.prepare(q).all(...a); db.close(); return r; };
  const agora = Date.now();

  sec("Setup — mundo ativo, template e casos isolados");
  await ativarMundoVivo(BASE, M, cid);

  // Caminhada só é modalidade válida com velocidade canônica configurada na
  // campanha (transporteNpcValidoNaTx) — sem isto até a viagem boa seria
  // cancelada com recurso_transporte_indisponivel.
  {
    const bruto = q1("select settings from campaigns where id=?", cid)?.settings;
    const settings = typeof bruto === "string" ? JSON.parse(bruto) : (bruto ?? {});
    exec("update campaigns set settings=? where id=?", JSON.stringify({
      ...settings,
      transporte: { ...(settings.transporte ?? {}), velocidade_caminhada_kmh: 5 },
    }), cid);
  }

  const verId = crypto.randomUUID();
  {
    const db = abrirDb(BANCO);
    const tplId = crypto.randomUUID();
    const estrutura = {
      versao: 1,
      secoes: [{ id: "s1", titulo: "A", ordem: 0, campos: [
        { id: "for", label: "FOR", tipo: "inteiro", semantico: "livre", minimo: 0, maximo: 10 },
      ] }],
      pontos: { habilitado: false, pontosIniciais: 0, pools: [], custos: {} },
    };
    db.prepare("insert into sheet_templates (id,campaign_id,name,description,owner_id,is_active,is_default,created_at,updated_at) values (?,?,?,?,?,1,1,?,?)")
      .run(tplId, cid, "Ficha Sim", null, cenario.adminId, agora, agora);
    db.prepare("insert into sheet_versions (id,template_id,version,structure,published_at,created_at) values (?,?,1,?,?,?)")
      .run(verId, tplId, JSON.stringify(estrutura), agora, agora);
    db.prepare("update sheet_templates set current_version_id=? where id=?").run(verId, tplId);
    db.close();
  }

  const insPlace = (nome, { data = "{}", arquivado = 0 } = {}) => {
    const id = crypto.randomUUID();
    exec(`insert into world_places (id,campaign_id,nome,tipo,acesso,data,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?)`,
      id, cid, nome, "poi", "livre", data, arquivado, agora, agora);
    return id;
  };
  const insRota = (o, d, arquivado = 0) => {
    const id = crypto.randomUUID();
    exec(`insert into world_routes (id,campaign_id,origem_place_id,destino_place_id,tipo,sentido,acesso,visibilidade,arquivado,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, o, d, "rua", "bidirecional", "livre", "publica", arquivado, agora, agora);
    return id;
  };
  const insNpc = (nome, place) => {
    const id = crypto.randomUUID();
    exec(`insert into characters (id,campaign_id,membership_id,template_version_id,name,data,overrides,status,is_npc,current_place_id,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id, cid, cenario.membMestre, verId, nome, "{}", "{}", "aprovada", 1, place, agora, agora);
    return id;
  };
  const insPropriedade = (placeId, npcId) => {
    const id = crypto.randomUUID();
    exec(`insert into properties (id,campaign_id,world_place_id,tipo,character_id,status,created_at,updated_at) values (?,?,?,?,?,?,?,?)`,
      id, cid, placeId, "casa", npcId, "ocupado", agora, agora);
    return id;
  };

  // Cada caso ganha o próprio mini-mapa Origem → I → D, para que arquivar uma
  // rota/lugar num caso nunca contamine os outros no mesmo tick.
  const origemComum = insPlace("Origem comum");
  const caso = (nome, {
    finalidade = "residencia", destinoData = "{}", destinoArquivado = 0, rotaFinalArquivada = 0,
    residencia = "ok", viagemExtra = {},
  } = {}) => {
    const inter = insPlace(`${nome} — intermediário`);
    const destino = insPlace(`${nome} — destino`, { data: destinoData, arquivado: destinoArquivado });
    const r1 = insRota(origemComum, inter);
    const r2 = insRota(inter, destino, rotaFinalArquivada);
    const npc = insNpc(nome, origemComum);
    let propertyId = null;
    if (finalidade === "residencia") {
      if (residencia === "outro_lugar") {
        // propriedade válida e vinculada ao NPC, mas em OUTRO lugar que o destino da viagem
        propertyId = insPropriedade(insPlace(`${nome} — casa de verdade`), npc);
        exec("update characters set residence_property_id=? where id=?", propertyId, npc);
      } else {
        propertyId = insPropriedade(destino, npc);
        // "removido": a ficha perdeu o vínculo residencial no meio da viagem
        if (residencia === "ok") exec("update characters set residence_property_id=? where id=?", propertyId, npc);
      }
    }
    const viagem = {
      status: "em_transito", finalidade, propertyId, destinoPlaceId: destino,
      placeIds: [origemComum, inter, destino], routeIds: [r1, r2],
      passo: 0, inicioMundoMs: 0, motivo: "teste_n_vivo_5",
      modoTransporte: "caminhada", duracaoPorArestaMs: [MS_ARESTA, MS_ARESTA],
      ...viagemExtra,
    };
    exec("update characters set data=? where id=?", JSON.stringify({ __viagem: viagem }), npc);
    return { npc, destino, r1, r2 };
  };

  const A_resOk = caso("Residência válida");
  const A_sanOk = caso("Sanitário válido", { finalidade: "sanitario", destinoData: JSON.stringify({ sanitario: true }) });
  const B_removido = caso("Residência vínculo removido", { residencia: "removido" });
  const B_outroLugar = caso("Residência outro lugar", { residencia: "outro_lugar" });
  const B_destinoArq = caso("Residência destino arquivado", { destinoArquivado: 1 });
  const C_rotaArq = caso("Residência rota arquivada", { rotaFinalArquivada: 1 });
  const D_semServico = caso("Sanitário sem serviço", { finalidade: "sanitario", destinoData: "{}" });
  const D_destinoArq = caso("Sanitário destino arquivado", {
    finalidade: "sanitario", destinoData: JSON.stringify({ sanitario: true }), destinoArquivado: 1,
  });
  const E_legado = caso("Legado sem finalidade com emprego", {
    finalidade: null, viagemExtra: { employmentId: crypto.randomUUID() },
  });
  const E_invalida = caso("Finalidade desconhecida", { finalidade: "xyz" });

  const dadosNpc = (id) => JSON.parse(q1("select data from characters where id=?", id).data);
  const lugarNpc = (id) => q1("select current_place_id p from characters where id=?", id).p;
  const auditoriasViagem = (npcId) => qa(
    `select detail from audit_logs where campaign_id=? and action='npc.viagem' order by created_at, id`, cid)
    .map((r) => JSON.parse(r.detail)).filter((d) => d.npcId === npcId);
  const cancelamento = (npcId) => auditoriasViagem(npcId).find((d) => d.resultado === "cancelada");
  const conclusao = (npcId) => auditoriasViagem(npcId).find((d) => d.resultado === "concluida");

  const r = await req(BASE, "POST", `/campaigns/${cid}/relogio/avancar`, {
    cookie: M, body: { tipo: "periodo", periodo: { horas: 1 }, comandoId: "nv5-av1" },
  });
  t("setup: avanço do relógio → 200", r.status === 200, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  t("setup: nenhum erro de simulação no tick", (r.json?.npcSim?.erros ?? 0) === 0, JSON.stringify(r.json?.npcSim));

  sec("A — controles positivos: viagem válida chega (e só então muda de lugar)");
  t("A-1 residencial válida chega ao destino",
    lugarNpc(A_resOk.npc) === A_resOk.destino && dadosNpc(A_resOk.npc).__viagem?.status === "concluida",
    JSON.stringify({ lugar: lugarNpc(A_resOk.npc), viagem: dadosNpc(A_resOk.npc).__viagem }));
  t("A-2 audit da chegada carrega finalidade=residencia e propertyId",
    conclusao(A_resOk.npc)?.finalidade === "residencia" && !!conclusao(A_resOk.npc)?.propertyId,
    JSON.stringify(conclusao(A_resOk.npc)));
  t("A-3 sanitária válida chega ao serviço",
    lugarNpc(A_sanOk.npc) === A_sanOk.destino && dadosNpc(A_sanOk.npc).__viagem?.status === "concluida",
    JSON.stringify({ lugar: lugarNpc(A_sanOk.npc), viagem: dadosNpc(A_sanOk.npc).__viagem }));
  t("A-4 audit da chegada sanitária carrega finalidade=sanitario",
    conclusao(A_sanOk.npc)?.finalidade === "sanitario", JSON.stringify(conclusao(A_sanOk.npc)));

  sec("B — residência: vínculo e destino");
  t("B-1 vínculo residencial removido ⇒ vinculo_residencial_removido",
    cancelamento(B_removido.npc)?.motivo === "vinculo_residencial_removido", JSON.stringify(cancelamento(B_removido.npc)));
  t("B-2 propriedade em outro lugar que o destino ⇒ vinculo_residencial_removido",
    cancelamento(B_outroLugar.npc)?.motivo === "vinculo_residencial_removido", JSON.stringify(cancelamento(B_outroLugar.npc)));
  t("B-3 destino residencial arquivado ⇒ destino_arquivado",
    cancelamento(B_destinoArq.npc)?.motivo === "destino_arquivado", JSON.stringify(cancelamento(B_destinoArq.npc)));
  t("B-4 audit do cancelamento carrega finalidade=residencia",
    cancelamento(B_destinoArq.npc)?.finalidade === "residencia", JSON.stringify(cancelamento(B_destinoArq.npc)));

  sec("C — bloqueio durante o trajeto");
  t("C-1 aresta arquivada no trajeto ⇒ caminho_invalidado",
    cancelamento(C_rotaArq.npc)?.motivo === "caminho_invalidado", JSON.stringify(cancelamento(C_rotaArq.npc)));

  sec("D — sanitário: serviço e destino");
  t("D-1 lugar sem serviço sanitário ⇒ servico_indisponivel",
    cancelamento(D_semServico.npc)?.motivo === "servico_indisponivel", JSON.stringify(cancelamento(D_semServico.npc)));
  t("D-2 destino sanitário arquivado ⇒ destino_arquivado (antes de avaliar o serviço)",
    cancelamento(D_destinoArq.npc)?.motivo === "destino_arquivado", JSON.stringify(cancelamento(D_destinoArq.npc)));

  sec("E — compatibilidade e robustez");
  t("E-1 viagem legada sem finalidade + employmentId segue o ramo de trabalho (vinculo_encerado)",
    cancelamento(E_legado.npc)?.motivo === "vinculo_encerado" && cancelamento(E_legado.npc)?.finalidade === "trabalho",
    JSON.stringify(cancelamento(E_legado.npc)));
  t("E-2 finalidade desconhecida sem vínculo ⇒ viagem_invalida",
    cancelamento(E_invalida.npc)?.motivo === "viagem_invalida", JSON.stringify(cancelamento(E_invalida.npc)));

  sec("F — cancelar nunca teleporta nem deixa viagem em trânsito");
  const cancelados = [B_removido, B_outroLugar, B_destinoArq, C_rotaArq, D_semServico, D_destinoArq, E_legado, E_invalida];
  t("F-1 nenhum NPC cancelado saiu da origem",
    cancelados.every((c) => lugarNpc(c.npc) === origemComum),
    JSON.stringify(cancelados.map((c) => lugarNpc(c.npc) === origemComum)));
  t("F-2 nenhum NPC cancelado ficou com a viagem em trânsito",
    cancelados.every((c) => dadosNpc(c.npc).__viagem?.status !== "em_transito"),
    JSON.stringify(cancelados.map((c) => dadosNpc(c.npc).__viagem?.status)));
  t("F-3 cada cancelamento gerou exatamente um audit de cancelada",
    cancelados.every((c) => auditoriasViagem(c.npc).filter((d) => d.resultado === "cancelada").length === 1),
    JSON.stringify(cancelados.map((c) => auditoriasViagem(c.npc).filter((d) => d.resultado === "cancelada").length)));
  t("F-4 nenhum cancelamento registrou conclusão",
    cancelados.every((c) => !conclusao(c.npc)));

  sec("G — cancelamento não replaneja no mesmo tick");
  t("G-1 motivo da simulação é o replanejamento no próximo avanço (sem nova viagem)",
    cancelados.every((c) => dadosNpc(c.npc).__simulacao?.motivo === "viagem_cancelada_replanejamento_no_proximo_avanco"),
    JSON.stringify(cancelados.map((c) => dadosNpc(c.npc).__simulacao?.motivo)));
} finally {
  if (proc) await encerrarServidor(proc);
  limparDir(DIR);
}
console.log(`\n=== RESULTADO: ${pass} ok / ${fail} falhas ===`);
process.exit(fail ? 1 : 0);
