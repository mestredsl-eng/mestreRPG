import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { and, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import * as schema from "../src/db/schema.js";

test("NPC lê notícias públicas ainda desconhecidas sem ultrapassar o limite", async (contexto) => {
  const pasta = mkdtempSync(join(tmpdir(), "mestre-npc-internet-"));
  process.env.MESTRE_BANCO = join(pasta, "teste.db");
  process.env.MESTRE_ARQUIVOS = join(pasta, "arquivos");
  const { fecharBanco, getDb } = await import("../src/db/index.js");
  try {
    const {
      lerNoticiasPublicasNpcNaTx,
      interagirNpcComNoticiaMemorizadaNaTx,
      deveConsumirCooldownInteracaoInternetNpc,
    } = await import("../src/lib/npc-internet.js");
    const { projetarDataNpcPorNivel } = await import("../src/lib/npc-detalhe.js");
    const db = getDb();
    migrate(db, { migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)) });

    assert.equal(deveConsumirCooldownInteracaoInternetNpc({
      ok: true, publicacaoId: "nova", respondePublicacaoId: "fonte",
    }), true, "publicação inédita consome a janela de 24h");
    assert.equal(deveConsumirCooldownInteracaoInternetNpc({
      ok: true, publicacaoId: "existente", respondePublicacaoId: "fonte", replay: true,
    }), false, "replay idempotente não consome a janela");
    assert.equal(deveConsumirCooldownInteracaoInternetNpc({
      ok: false, codigo: "sem_publicacao_elegivel",
    }), false, "ausência de notícia elegível não consome a janela");

    const agora = new Date("2026-01-01T12:00:00Z");
    const campaignId = "campanha";
    const characterId = "npc";
    const outraCampanha = "outra-campanha";
    db.insert(schema.users).values({
      id: "mestre", username: "mestre", passwordHash: "teste", email: "mestre@example.test",
      displayName: "Mestre", createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.campaigns).values([campaignId, outraCampanha].map((id) => ({
      id, name: id, ownerId: "mestre", createdAt: agora, updatedAt: agora,
    }))).run();
    db.insert(schema.memberships).values({
      id: "membro", campaignId, userId: "mestre", role: "mestre", status: "ativo",
      createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.sheetTemplates).values({
      id: "modelo", name: "Modelo", campaignId, ownerId: "mestre",
      createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.sheetVersions).values({
      id: "modelo-1", templateId: "modelo", version: 1, createdAt: agora,
      structure: { secoes: [{
        id: "conhecimentos", titulo: "Conhecimentos",
        campos: [{ id: "conhecimento", label: "Conhecimentos", tipo: "selecao_nivel",
          semantico: "conhecimento", regraKind: "conhecimento" }],
      }] },
    }).run();
    db.insert(schema.characters).values({
      id: characterId, name: "NPC", campaignId, membershipId: "membro",
      templateVersionId: "modelo-1", isNpc: true, status: "aprovada",
      data: {
        conhecimento: [{ key: "computador", nivel: 1 }],
        __npcVisivel: { visivel: true, em: agora.toISOString(), por: "mestre", origem: "teste" },
      },
      createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.ruleSets).values({
      id: "regras", campaignId, name: "Regras", isActive: true,
      config: { internet: { grupoPericiasA: ["computador"], dispositivoChaves: ["celular"] } },
      createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.ruleDefinitions).values({
      id: "computador", ruleSetId: "regras", kind: "conhecimento", key: "computador",
      name: "Computador", createdAt: agora, updatedAt: agora,
    }).run();

    const dataComAtividadePrivada = {
      __simulacao: { acao: "consultar_noticias", desdeMundoMs: 123 },
      __npcVisivel: { visivel: true },
      personalidade: "reservado",
      for: 5,
    };
    for (const nivel of ["comum", "relevante", "atuante"] as const) {
      const projetada = projetarDataNpcPorNivel(dataComAtividadePrivada, nivel, new Set(["for"]));
      assert.equal("__simulacao" in projetada, false, `${nivel} não deve expor a atividade privada`);
      assert.equal(projetada.__npcVisivel !== undefined, true, "metadado de visibilidade permanece preservado");
      if (nivel === "atuante") assert.equal(projetada.for, 5, "a ficha atuante continua integral");
    }

    const noticia = (id: string, segundosAtras: number) => {
      const publicadoEm = new Date(+agora - segundosAtras * 1000);
      return {
        id, campaignId, tipo: "noticia", status: "publicado", visibilidade: "campanha",
        titulo: id, corpo: "Conteúdo de teste", publicadoEm,
        createdAt: agora, updatedAt: publicadoEm,
      };
    };
    const vistas = Array.from({ length: 12 }, (_, indice) => noticia(`vista-${indice}`, 10 + indice));
    db.insert(schema.internetPublicacoes).values([
      ...vistas,
      { ...noticia("privada", 1), visibilidade: "contatos" },
      { ...noticia("outra", 2), campaignId: outraCampanha },
      { ...noticia("expirada", 3), expiresAt: agora },
      { ...noticia("retirada", 4), retiradoEm: agora },
      noticia("nova-a", 30), noticia("nova-b", 31), noticia("nova-c", 32),
    ]).run();
    db.insert(schema.npcMemoria).values(vistas.map(({ id, publicadoEm }, indice) => ({
      id: `memoria-${id}`, campaignId, characterId, fonteTipo: "internet_publicacao", fonteId: id,
      canal: "informado", adquiridoEm: publicadoEm, desatualizadoEm: indice === 0 ? agora : null,
      createdAt: agora,
    }))).run();

    const ler = (cursor: import("../src/lib/npc-internet.js").CursorNoticiasNpc | null = null) =>
      db.transaction((tx) => lerNoticiasPublicasNpcNaTx(tx, campaignId, characterId, agora, 2, cursor));
    const novasMemorias = () => db.select().from(schema.npcMemoria)
      .where(eq(schema.npcMemoria.characterId, characterId)).all()
      .filter((m) => !m.fonteId.startsWith("vista-"));

    assert.equal(ler().motivo, "gate_internet_nao_atendido");
    db.insert(schema.inventoryEntries).values({
      id: "celular", characterId, name: "Celular", data: { regra: { kind: "item", key: "celular" } },
      createdAt: agora, updatedAt: agora,
    }).run();
    const primeiraLeitura = ler();
    assert.equal(primeiraLeitura.lidas, 2);
    assert.equal(primeiraLeitura.motivo, "noticias_publicas_lidas");
    assert.ok(primeiraLeitura.examinadas <= 50);
    assert.deepEqual(novasMemorias().map((m) => m.fonteId).sort(), ["nova-b", "nova-c"]);
    assert.ok(novasMemorias().every((m) => m.adquiridoEm.getTime() === agora.getTime()),
      "memória registra instante real da leitura, não publicadoEm");
    const segundaLeitura = ler(primeiraLeitura.cursor);
    assert.equal(segundaLeitura.lidas, 1);
    assert.equal(segundaLeitura.motivo, "noticias_publicas_lidas");
    assert.ok(segundaLeitura.examinadas <= 50);
    assert.deepEqual(novasMemorias().map((m) => m.fonteId).sort(), ["nova-a", "nova-b", "nova-c"]);

    // Regressão CodeRabbit: 50 notícias recentes e 120 históricas já
    // conhecidas não podem ocultar uma notícia ainda desconhecida depois delas.
    // Entre páginas históricas, o feed recente continua sendo atualizado.
    const janelaConhecida = Array.from({ length: 50 }, (_, indice) =>
      noticia(`janela-${String(indice).padStart(2, "0")}`, indice + 1));
    const historicoConhecido = Array.from({ length: 120 }, (_, indice) =>
      noticia(`historico-${String(indice).padStart(3, "0")}`, 51 + indice));
    const antigaDesconhecida = noticia("antiga-desconhecida", 171);
    db.insert(schema.internetPublicacoes).values([
      ...janelaConhecida, ...historicoConhecido, antigaDesconhecida,
    ]).run();
    db.insert(schema.npcMemoria).values([
      ...janelaConhecida, ...historicoConhecido,
    ].map((n) => ({
      id: `memoria-${n.id}`, campaignId, characterId, fonteTipo: "internet_publicacao",
      fonteId: n.id, canal: "informado", adquiridoEm: agora, createdAt: agora,
    }))).run();

    const janelaLida = ler(null);
    assert.equal(janelaLida.lidas, 0);
    assert.equal(janelaLida.examinadas, 50);
    assert.equal(janelaLida.cursor?.modo, "historico");

    const historicoPrimeiraPagina = ler(janelaLida.cursor);
    assert.equal(historicoPrimeiraPagina.lidas, 0);
    assert.equal(historicoPrimeiraPagina.examinadas, 50);
    assert.equal(historicoPrimeiraPagina.cursor?.modo, "recentes");

    const feedAtualizadoAposPrimeiraPagina = ler(historicoPrimeiraPagina.cursor);
    assert.equal(feedAtualizadoAposPrimeiraPagina.lidas, 0);
    assert.equal(feedAtualizadoAposPrimeiraPagina.examinadas, 50);
    assert.equal(feedAtualizadoAposPrimeiraPagina.cursor?.modo, "historico");

    const historicoSegundaPagina = ler(feedAtualizadoAposPrimeiraPagina.cursor);
    assert.equal(historicoSegundaPagina.lidas, 0);
    assert.equal(historicoSegundaPagina.examinadas, 50);
    assert.equal(historicoSegundaPagina.cursor?.modo, "recentes");

    const feedAtualizadoAposSegundaPagina = ler(historicoSegundaPagina.cursor);
    assert.equal(feedAtualizadoAposSegundaPagina.lidas, 0);
    assert.equal(feedAtualizadoAposSegundaPagina.examinadas, 50);
    assert.equal(feedAtualizadoAposSegundaPagina.cursor?.modo, "historico");

    const historicoTerceiraPagina = ler(feedAtualizadoAposSegundaPagina.cursor);
    assert.equal(historicoTerceiraPagina.lidas, 1);
    assert.ok(historicoTerceiraPagina.examinadas <= 50);
    assert.ok(novasMemorias().some((m) => m.fonteId === "antiga-desconhecida"));

    // Mesmo com duas publicações novas em cada atualização do feed,
    // a varredura histórica precisa receber chamadas e avançar.
    db.insert(schema.internetPublicacoes).values([
      noticia("fluxo-antiga-desconhecida", 49),
      noticia("fluxo-novo-a", -1),
      noticia("fluxo-novo-b", -2),
    ]).run();
    const feedSobPressao = ler(null);
    assert.equal(feedSobPressao.lidas, 2);
    assert.equal(feedSobPressao.cursor?.modo, "historico");
    const historicoSobPressao = ler(feedSobPressao.cursor);
    assert.equal(historicoSobPressao.lidas, 1);
    assert.equal(historicoSobPressao.cursor?.modo, "recentes");
    assert.ok(novasMemorias().some((m) => m.fonteId === "fluxo-antiga-desconhecida"));

    db.insert(schema.internetPublicacoes).values([
      noticia("fluxo-novo-c", -3),
      noticia("fluxo-novo-d", -4),
    ]).run();
    const novoFeedSobPressao = ler(historicoSobPressao.cursor);
    assert.equal(novoFeedSobPressao.lidas, 2);
    assert.equal(novoFeedSobPressao.cursor?.modo, "historico");

    // Restauração administrativa preserva publicadoEm, mas altera updatedAt.
    // Cursor legado é invalidado e a notícia restaurada retorna à janela recente.
    const restaurada = noticia("noticia-restaurada", 180);
    db.insert(schema.internetPublicacoes).values({
      ...restaurada, status: "removido", retiradoEm: agora, retiradoMotivo: "moderacao",
    }).run();
    const fontesConhecidas = new Set(db.select({ fonteId: schema.npcMemoria.fonteId })
      .from(schema.npcMemoria)
      .where(and(
        eq(schema.npcMemoria.campaignId, campaignId),
        eq(schema.npcMemoria.characterId, characterId),
        eq(schema.npcMemoria.fonteTipo, "internet_publicacao"),
      )).all().map((m) => m.fonteId));
    const publicacoesRestantes = db.select({ id: schema.internetPublicacoes.id })
      .from(schema.internetPublicacoes)
      .where(and(
        eq(schema.internetPublicacoes.campaignId, campaignId),
        eq(schema.internetPublicacoes.status, "publicado"),
      )).all().filter((p) => !fontesConhecidas.has(p.id));
    if (publicacoesRestantes.length) {
      db.insert(schema.npcMemoria).values(publicacoesRestantes.map((p) => ({
        id: `memoria-final-${p.id}`, campaignId, characterId,
        fonteTipo: "internet_publicacao", fonteId: p.id,
        canal: "informado", adquiridoEm: agora, createdAt: agora,
      }))).run();
    }
    db.update(schema.internetPublicacoes).set({
      status: "publicado", retiradoEm: null, retiradoMotivo: null,
      updatedAt: new Date(+agora + 1000),
    }).where(eq(schema.internetPublicacoes.id, "noticia-restaurada")).run();
    const cursorLegado = {
      publicadoEmMs: +agora - 1000, id: "cursor-legado", modo: "historico",
    } as unknown as import("../src/lib/npc-internet.js").CursorNoticiasNpc;
    const leituraRestaurada = ler(cursorLegado);
    assert.equal(leituraRestaurada.lidas, 1);
    assert.ok(db.select().from(schema.npcMemoria)
      .where(and(
        eq(schema.npcMemoria.characterId, characterId),
        eq(schema.npcMemoria.fonteId, "noticia-restaurada"),
      )).get());
    assert.equal(leituraRestaurada.cursor?.ordem, "updated_at_v1");

    db.insert(schema.internetPublicacoes).values(Array.from({ length: 6 }, (_, indice) =>
      noticia(`limite-${indice}`, 0))).run();
    const lerComLimite = (limite: number) => db.transaction((tx) =>
      lerNoticiasPublicasNpcNaTx(tx, campaignId, characterId, agora, limite));
    assert.equal(lerComLimite(Number.NaN).lidas, 2, "limite inválido usa o orçamento padrão");
    assert.equal(lerComLimite(100).lidas, 3, "limite alto respeita o teto");
    assert.equal(ler().lidas, 1);

    await contexto.test("restaura cursor e preserva memórias sem leitura parcial ou repetida", async () => {
      const { exportarCampanha } = await import("../src/lib/estado.js");
      const { restaurarEstado } = await import("../src/lib/restaurar.js");
      const { materializarSimulacaoNpcNaTx, lerCursorSimulacaoNpc, NPC_INTERNET_INTERVALO_MUNDO_MS: intervalo } =
        await import("../src/lib/npc-simulacao.js");
      db.insert(schema.worldPlaces).values({
        id: "local", campaignId, nome: "Local", tipo: "poi", createdAt: agora, updatedAt: agora,
      }).run();
      db.update(schema.campaigns).set({ status: "andamento" })
        .where(eq(schema.campaigns.id, campaignId)).run();
      db.update(schema.characters).set({ currentPlaceId: "local" }).where(eq(schema.characters.id, characterId)).run();
      db.insert(schema.internetPublicacoes).values([
        noticia("recente", -10), noticia("recente-2", -11), noticia("antiga", 60),
      ]).run();
      const avancar = (tempo: number) => db.transaction((tx) => materializarSimulacaoNpcNaTx(tx, campaignId, tempo));
      type Simulacao = {
        cursorNoticiasInternet: { modo: string };
        ultimaLeituraInternetMundoMs: number;
        ultimaInteracaoInternetMundoMs: number;
      };
      const simulacao = () => {
        const { data } = db.select().from(schema.characters).where(eq(schema.characters.id, characterId)).get()!;
        return (data as { __simulacao: Simulacao }).__simulacao;
      };
      const cursorCampanha = () => lerCursorSimulacaoNpc(db.select().from(schema.campaigns)
        .where(eq(schema.campaigns.id, campaignId)).get()!.settings);
      const memorias = () => db.select().from(schema.npcMemoria).where(eq(schema.npcMemoria.characterId, characterId))
        .orderBy(schema.npcMemoria.id).all();
      const iniciais = memorias();
      db.run(sql`CREATE TEMP TRIGGER falha_cursor BEFORE UPDATE OF data ON characters
        WHEN EXISTS (SELECT 1 FROM npc_memoria WHERE fonte_id = 'recente')
        BEGIN SELECT RAISE(ABORT, 'falha_cursor'); END`);
      assert.equal(avancar(intervalo).erros, 1);
      db.run(sql`DROP TRIGGER falha_cursor`);
      assert.equal(simulacao(), undefined);
      assert.deepEqual(memorias(), iniciais);

      assert.equal(avancar(intervalo).processados, 1);
      const salva = simulacao();
      const cursorSalvo = cursorCampanha();
      assert.equal(cursorSalvo.cursorCharacterId, characterId);
      assert.equal(salva.cursorNoticiasInternet.modo, "historico");
      assert.equal(salva.ultimaLeituraInternetMundoMs, intervalo);
      assert.equal(memorias().length, iniciais.length + 2);
      assert.equal(salva.ultimaInteracaoInternetMundoMs, intervalo);
      const respostasNpc = () => db.select().from(schema.internetPublicacoes).where(and(
        eq(schema.internetPublicacoes.campaignId, campaignId),
        eq(schema.internetPublicacoes.personagemId, characterId),
        eq(schema.internetPublicacoes.origem, "npc"),
        eq(schema.internetPublicacoes.tipo, "post_perfil"),
      )).all();
      assert.equal(respostasNpc().length, 1, "NPC publica uma única reação após ler");
      assert.ok(["recente", "recente-2"].includes(respostasNpc()[0].respondePublicacaoId ?? ""),
        "resposta aponta somente para uma notícia lida pelo próprio NPC");
      assert.equal(respostasNpc()[0].natureza, "opiniao");
      assert.equal(respostasNpc()[0].visibilidade, "campanha");
      assert.equal(respostasNpc()[0].autorContaId, null, "NPC não ganha conta humana");
      const snapshot = JSON.parse(JSON.stringify(await exportarCampanha(campaignId)));
      assert.equal(avancar(2 * intervalo).processados, 1);
      const posterior = simulacao();
      const cursorPosterior = cursorCampanha();
      assert.equal(cursorPosterior.ultimoAvancoEm, 2 * intervalo);
      assert.notDeepEqual(posterior.cursorNoticiasInternet, salva.cursorNoticiasInternet);
      const preservadas = memorias();
      assert.equal(preservadas.length, iniciais.length + 3);
      assert.ok(preservadas.some((memoria) => memoria.fonteId === "antiga"));
      assert.equal(respostasNpc().length, 1, "cooldown evita spam no mesmo dia de mundo");

      const restaurar = () => restaurarEstado(campaignId, structuredClone(snapshot), { origem: "interna" });
      db.run(sql`CREATE TEMP TRIGGER falha_memoria BEFORE INSERT ON npc_memoria
        BEGIN SELECT RAISE(ABORT, 'falha_memoria'); END`);
      await assert.rejects(restaurar(), (erro: Error) => String(erro.cause ?? erro).includes("falha_memoria"));
      db.run(sql`DROP TRIGGER falha_memoria`);
      assert.deepEqual(simulacao(), posterior);
      assert.deepEqual(cursorCampanha(), cursorPosterior);
      assert.deepEqual(memorias(), preservadas);
      await restaurar();
      assert.deepEqual(simulacao(), salva);
      assert.deepEqual(cursorCampanha(), cursorSalvo);
      assert.deepEqual(memorias(), preservadas);
      assert.equal(respostasNpc().length, 1, "restore preserva a resposta sem duplicar");
      assert.equal(avancar(intervalo).pulados, 1);
      assert.equal(avancar(2 * intervalo).processados, 1);
      assert.deepEqual(simulacao().cursorNoticiasInternet, posterior.cursorNoticiasInternet);
      assert.deepEqual(memorias(), preservadas);
    });

    // 30 fontes expiradas mais recentes não podem esconder uma notícia antiga
    // ainda pública e vigente da qual este NPC já tem memória.
    db.insert(schema.characters).values({
      id: "npc-interacao", name: "NPC Interação", campaignId, membershipId: "membro",
      templateVersionId: "modelo-1", isNpc: true, status: "aprovada",
      data: { conhecimento: [{ key: "computador", nivel: 1 }] },
      createdAt: agora, updatedAt: agora,
    }).run();
    db.insert(schema.inventoryEntries).values({
      id: "celular-interacao", characterId: "npc-interacao", name: "Celular",
      data: { regra: { kind: "item", key: "celular" } }, createdAt: agora, updatedAt: agora,
    }).run();
    const expiradasInteracao = Array.from({ length: 31 }, (_, indice) => ({
      ...noticia(`interacao-expirada-${indice}`, indice + 1),
      expiresAt: agora,
      createdAt: new Date(+agora + indice + 1),
      updatedAt: new Date(+agora + indice + 1),
    }));
    const noticiaValidaAntiga = {
      ...noticia("interacao-valida-antiga", 500),
      expiresAt: null,
      createdAt: new Date(+agora - 5000),
      updatedAt: new Date(+agora - 5000),
    };
    db.insert(schema.internetPublicacoes).values([
      ...expiradasInteracao, noticiaValidaAntiga,
    ]).run();
    db.insert(schema.npcMemoria).values([
      ...expiradasInteracao.map((n, indice) => ({
        id: `memoria-interacao-expirada-${indice}`, campaignId, characterId: "npc-interacao",
        fonteTipo: "internet_publicacao", fonteId: n.id, canal: "informado",
        adquiridoEm: agora, createdAt: n.createdAt,
      })),
      {
        id: "memoria-interacao-valida", campaignId, characterId: "npc-interacao",
        fonteTipo: "internet_publicacao", fonteId: noticiaValidaAntiga.id, canal: "informado",
        adquiridoEm: new Date(+agora - 1000), createdAt: noticiaValidaAntiga.createdAt,
      },
    ]).run();
    const tentativaNpcOculto = db.transaction((tx) =>
      interagirNpcComNoticiaMemorizadaNaTx(tx, campaignId, "npc-interacao", agora));
    assert.deepEqual(tentativaNpcOculto, { ok: false, codigo: "personagem_nao_publico" });
    assert.equal(db.select().from(schema.internetPublicacoes).where(and(
      eq(schema.internetPublicacoes.campaignId, campaignId),
      eq(schema.internetPublicacoes.personagemId, "npc-interacao"),
      eq(schema.internetPublicacoes.origem, "npc"),
    )).all().length, 0, "NPC oculto não deve criar publicação identificada");

    db.update(schema.characters).set({
      data: {
        conhecimento: [{ key: "computador", nivel: 1 }],
        __npcVisivel: { visivel: true, em: agora.toISOString(), por: "mestre", origem: "teste" },
      },
    }).where(eq(schema.characters.id, "npc-interacao")).run();

    const respostaAposExpiradas = db.transaction((tx) =>
      interagirNpcComNoticiaMemorizadaNaTx(tx, campaignId, "npc-interacao", agora));
    assert.equal(respostaAposExpiradas.ok, true);
    if (respostaAposExpiradas.ok) {
      assert.equal(respostaAposExpiradas.respondePublicacaoId, "interacao-valida-antiga",
        "a consulta precisa ignorar fontes expiradas antes de aplicar o limite");
    }

    // Uma resposta recente já existente não pode bloquear outra memória
    // válida que ainda não recebeu interação.
    const noticiaComResposta = noticia("interacao-nova-recente", 600);
    const noticiaSemResposta = noticia("interacao-nova-antiga", 700);
    db.insert(schema.internetPublicacoes).values([
      noticiaComResposta,
      noticiaSemResposta,
      {
        id: "resposta-existente-recente",
        campaignId,
        tipo: "post_perfil",
        titulo: "Comentário",
        corpo: "Resposta já persistida",
        formato: "markdown-subset",
        status: "publicado",
        visibilidade: "campanha",
        autorModo: "identificado",
        pseudoNome: null,
        autorContaId: null,
        autorAnonRef: null,
        origem: "npc",
        natureza: "opiniao",
        fonteRef: "npc_resposta_publicacao:npc-interacao:interacao-nova-recente",
        personagemId: "npc-interacao",
        orgaoEmissorId: null,
        corrigePublicacaoId: null,
        respondePublicacaoId: noticiaComResposta.id,
        publicadoEm: agora,
        expiresAt: null,
        retiradoEm: null,
        retiradoMotivo: null,
        createdAt: agora,
        updatedAt: agora,
      },
    ]).run();
    db.insert(schema.npcMemoria).values([
      {
        id: "memoria-interacao-nova-recente",
        campaignId,
        characterId: "npc-interacao",
        fonteTipo: "internet_publicacao",
        fonteId: noticiaComResposta.id,
        canal: "informado",
        adquiridoEm: new Date(+agora - 100),
        createdAt: new Date(+agora - 100),
      },
      {
        id: "memoria-interacao-nova-antiga",
        campaignId,
        characterId: "npc-interacao",
        fonteTipo: "internet_publicacao",
        fonteId: noticiaSemResposta.id,
        canal: "informado",
        adquiridoEm: new Date(+agora - 200),
        createdAt: new Date(+agora - 200),
      },
    ]).run();

    const consultasInteracao: string[] = [];
    const prepararOriginal = db.$client.prepare.bind(db.$client);
    db.$client.prepare = ((sql: string) => {
      consultasInteracao.push(sql);
      return prepararOriginal(sql);
    }) as typeof db.$client.prepare;
    const respostaPendente = db.transaction((tx) =>
      interagirNpcComNoticiaMemorizadaNaTx(tx, campaignId, "npc-interacao", agora));
    db.$client.prepare = prepararOriginal;
    const selectsPublicacoes = consultasInteracao.filter((consulta) =>
      /^\s*SELECT/i.test(consulta) && /internet_publicacoes/i.test(consulta),
    );
    assert.ok(selectsPublicacoes.length <= 2,
      `a interação deve ler a página de memórias e as respostas em lote, não consultar por memória: ${selectsPublicacoes.length}`);
    assert.equal(respostaPendente.ok, true);
    if (respostaPendente.ok) {
      assert.equal(respostaPendente.respondePublicacaoId, noticiaSemResposta.id,
        "o replay da notícia recente não pode impedir a resposta à notícia antiga");
      assert.notEqual(respostaPendente.publicacaoId, "resposta-existente-recente");
    }
    const replaySemDuplicar = db.transaction((tx) =>
      interagirNpcComNoticiaMemorizadaNaTx(tx, campaignId, "npc-interacao", agora));
    assert.equal(replaySemDuplicar.ok, true);
    if (replaySemDuplicar.ok) {
      assert.equal(replaySemDuplicar.replay, true);
      assert.equal(replaySemDuplicar.publicacaoId, "resposta-existente-recente",
        "quando todas as memórias elegíveis já têm resposta, retorna o replay sem duplicar");
    }
    assert.equal(db.select().from(schema.internetPublicacoes).where(and(
      eq(schema.internetPublicacoes.campaignId, campaignId),
      eq(schema.internetPublicacoes.origem, "npc"),
      eq(schema.internetPublicacoes.personagemId, "npc-interacao"),
      eq(schema.internetPublicacoes.fonteRef, "npc_resposta_publicacao:npc-interacao:interacao-nova-antiga"),
    )).all().length, 1, "a fonte antiga recebe exatamente uma resposta");

    // Mais de uma página de memórias respondidas não pode esconder a 31ª
    // fonte elegível ainda sem resposta.
    const npcStarvationId = "npc-starvation-31";
    db.insert(schema.characters).values({
      id: npcStarvationId,
      name: "NPC Starvation 31",
      campaignId,
      membershipId: "membro",
      templateVersionId: "modelo-1",
      isNpc: true,
      status: "aprovada",
      data: {
        conhecimento: [{ key: "computador", nivel: 1 }],
        __npcVisivel: { visivel: true, em: agora.toISOString(), por: "mestre", origem: "teste" },
      },
      createdAt: agora,
      updatedAt: agora,
    }).run();
    db.insert(schema.inventoryEntries).values({
      id: "celular-starvation-31",
      characterId: npcStarvationId,
      name: "Celular",
      data: { regra: { kind: "item", key: "celular" } },
      createdAt: agora,
      updatedAt: agora,
    }).run();

    const noticiasStarvation = Array.from({ length: 31 }, (_, indice) =>
      noticia(\`starvation-31-\${String(indice + 1).padStart(2, "0")}\`, 800 + indice));
    db.insert(schema.internetPublicacoes).values(noticiasStarvation).run();
    db.insert(schema.npcMemoria).values(noticiasStarvation.map((fonte, indice) => {
      const adquiridoEm = new Date(+agora - (indice + 1) * 1000);
      return {
        id: \`memoria-starvation-31-\${String(indice + 1).padStart(2, "0")}\`,
        campaignId,
        characterId: npcStarvationId,
        fonteTipo: "internet_publicacao",
        fonteId: fonte.id,
        canal: "informado",
        adquiridoEm,
        createdAt: adquiridoEm,
      };
    })).run();
    db.insert(schema.internetPublicacoes).values(noticiasStarvation.slice(0, 30).map((fonte, indice) => ({
      id: \`resposta-starvation-31-\${String(indice + 1).padStart(2, "0")}\`,
      campaignId,
      tipo: "post_perfil",
      titulo: "Comentário",
      corpo: "Resposta já persistida",
      formato: "markdown-subset",
      status: "publicado",
      visibilidade: "campanha",
      autorModo: "identificado",
      pseudoNome: null,
      autorContaId: null,
      autorAnonRef: null,
      origem: "npc",
      natureza: "opiniao",
      fonteRef: \`npc_resposta_publicacao:\${npcStarvationId}:\${fonte.id}\`,
      personagemId: npcStarvationId,
      orgaoEmissorId: null,
      corrigePublicacaoId: null,
      respondePublicacaoId: fonte.id,
      publicadoEm: agora,
      expiresAt: null,
      retiradoEm: null,
      retiradoMotivo: null,
      createdAt: agora,
      updatedAt: agora,
    }))).run();

    const resposta31 = db.transaction((tx) =>
      interagirNpcComNoticiaMemorizadaNaTx(tx, campaignId, npcStarvationId, agora));
    assert.equal(resposta31.ok, true);
    if (resposta31.ok) {
      assert.equal(resposta31.respondePublicacaoId, noticiasStarvation[30].id,
        "deve ignorar as 30 memórias mais recentes já respondidas e alcançar a 31ª");
    }
    assert.equal(db.select().from(schema.internetPublicacoes).where(and(
      eq(schema.internetPublicacoes.campaignId, campaignId),
      eq(schema.internetPublicacoes.origem, "npc"),
      eq(schema.internetPublicacoes.personagemId, npcStarvationId),
      eq(schema.internetPublicacoes.fonteRef,
        \`npc_resposta_publicacao:\${npcStarvationId}:\${noticiasStarvation[30].id}\`),
    )).all().length, 1, "a 31ª fonte recebe exatamente uma resposta");

    // O gate humano não pode herdar o teto defensivo do tick NPC:
    // patrimônios grandes continuam válidos quando competência e dispositivo
    // estão presentes, inclusive depois de uma operação elevar a contagem a 501.
    const { gateInternetDoPersonagem } = await import("../src/lib/gate-internet.js");
    const personagemGate = db.select().from(schema.characters)
      .where(eq(schema.characters.id, characterId)).get();
    assert.ok(personagemGate);
    db.insert(schema.inventoryEntries).values(Array.from({ length: 500 }, (_, indice) => ({
      id: `item-extra-${indice}`,
      characterId,
      name: `Registro ${indice}`,
      data: {},
      createdAt: agora,
      updatedAt: agora,
    }))).run();
    const gateHumano = await gateInternetDoPersonagem(personagemGate);
    assert.equal(ler().motivo, "gate_internet_nao_atendido", "o teto de 500 continua válido para NPCs");
    assert.equal(gateHumano.elegivel, true,
      "mais de 500 registros não podem bloquear competência + dispositivo existentes");
  } finally {
    fecharBanco();
    rmSync(pasta, { recursive: true, force: true });
  }
});
