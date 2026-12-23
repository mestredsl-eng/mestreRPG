import { createServer } from "node:http";
import express, { type Request, type Response, type NextFunction, type Router } from "express";
import { config } from "./config.js";
import { getDb, fecharBanco, CAMINHOS, RAIZ } from "./db/index.js";
import { healthRouter } from "./routes/health.js";
import { authRouter } from "./routes/auth.js";
import { adminRouter } from "./routes/admin.js";
import { campanhasRouter } from "./routes/campanhas.js";
import { convitesRouter, convitesPublicoRouter } from "./routes/convites.js";
import { modelosRouter } from "./routes/modelos.js";
import { personagensRouter } from "./routes/personagens.js";
import { progressaoRouter } from "./routes/progressao.js";
import { sangueRouter } from "./routes/sangue.js";
import { xpLoteRouter } from "./routes/xp-lote.js";
import { defeitosRouter } from "./routes/defeitos.js";
import { regrasRouter } from "./routes/regras.js";
import { patrimonioRouter } from "./routes/patrimonio.js";
import { comercioLojasRouter, comercioPersonagemRouter } from "./routes/comercio.js";
import { catalogoRouter } from "./routes/catalogo.js";
import { sessoesRouter } from "./routes/sessoes.js";
import { anotacoesRouter } from "./routes/anotacoes.js";
import { snapshotsRouter } from "./routes/snapshots.js";
import { arquivosRouter } from "./routes/arquivos.js";
import { bibliotecaRouter } from "./routes/biblioteca.js";
import { campanhaIORouter } from "./routes/campanha-io.js";
import { novidadesRouter, novidadesAdminRouter } from "./routes/novidades.js";
import { guildasRouter } from "./routes/guildas.js";
import { convitesGuildaAdminRouter, convitesGuildaRouter } from "./routes/convites-guilda.js";
import { servidorRouter } from "./routes/admin-servidor.js";
import { internetRouter } from "./routes/internet.js";
import { internetPublicaRouter } from "./routes/internet-publica.js";
import { internetEscritaRouter } from "./routes/internet-escrita.js";
import { internetPortabilidadeRouter } from "./routes/internet-portabilidade.js";
import { internetPerfisRouter } from "./routes/internet-perfis.js";
import { internetPatrociniosRouter, processarLiquidacoesPendentes } from "./routes/internet-patrocinios.js";
import { internetLiveRouter } from "./routes/internet-live.js";
import { territoriosRouter } from "./routes/territorios.js";
import { civilRouter } from "./routes/civil.js";
import { orgaosRouter } from "./routes/orgaos.js";
import { empresasRouter } from "./routes/empresas.js";
import { faccoesRouter } from "./routes/faccoes.js";
import { instalacoesExperimentaisRouter } from "./routes/instalacoes-experimentais.js";
import { trabalhoRouter } from "./routes/trabalho.js";
import { npcLotesRouter } from "./routes/npc-lotes.js";
import { npcPautasRouter } from "./routes/npc-pautas.js";
import { diretorioRouter } from "./routes/diretorio.js";
import { historiaRouter } from "./routes/historia.js";
import { procedimentosRouter } from "./routes/procedimentos.js";
import { navRouter } from "./routes/nav.js";
import { fiscalRouter } from "./routes/fiscal.js";
import { propertiesRouter } from "./routes/properties.js";
import { bookingsRouter } from "./routes/bookings.js";
import { corridasRouter } from "./routes/corridas.js";
import { emergenciaRouter } from "./routes/emergencia.js";
import { processosRouter } from "./routes/justica.js";
import { leisRouter, diarioRouter } from "./routes/legislacao.js";
import { licencasRouter } from "./routes/licencas.js";
import { emprestimosRouter } from "./routes/bancos.js";
import { eleicoesRouter } from "./routes/eleicoes.js";
import { educacaoRouter } from "./routes/educacao.js";
import { segurancaRouter } from "./routes/seguranca.js";
import { defesaRouter } from "./routes/defesa.js";
import { transporteRouter } from "./routes/transporte.js";
import { prisionalRouter } from "./routes/prisional.js";
import { combateRouter } from "./routes/combate.js";
import { saudeRouter } from "./routes/saude.js";
import { mortesRouter } from "./routes/mortes.js";
import { recipesRouter, productionJobsRouter } from "./routes/production.js";
import { vehiclesRouter, vehicleRentalsRouter } from "./routes/vehicles.js";
import { placeTypesRouter, placeTypesCampanhaRouter } from "./routes/place-types.js";
import { iaMestraRouter } from "./routes/ia-mestra.js";
import { iniciarConsumidorTurnosMestreIA } from "./ia-mestra/consumidor-turnos.js";
import { configurarSockets } from "./sockets/index.js";
import { errorHandler } from "./middleware/error.js";
import { headersSeguranca } from "./middleware/headers.js";
import { mkdirSync } from "node:fs";
import { log } from "./lib/logs.js";
import { verificarBackupAgendado } from "./lib/backup.js";
import { registrarDesligamento } from "./lib/ciclo-vida.js";
import { localRouter } from "./routes/desligar.js";
import { vincularLeaseAoHandler, requirePapel } from "./lib/permissoes.js";
import { requireAuth } from "./middleware/auth.js";
import { pausaTesteEmit } from "./lib/io.js";
import { chatMessages } from "./db/schema.js";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, sep } from "node:path";

const app = express();

// Cabeçalhos de segurança em todas as respostas da API (R2)
app.use(headersSeguranca);

// Express 4 não encaminha rejeições de handlers async ao errorHandler —
// sem isso, uma exceção assíncrona deixa a requisição pendurada para sempre.
// blindar() envolve todos os handlers (rotas e middlewares de router) para
// que qualquer erro síncrono ou assíncrono chegue ao middleware central.
type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
function envolver(fn: Handler): Handler {
  return (req, res, next) => {
    try {
      const r = fn(req, res, next);
      if (r && typeof (r as Promise<unknown>).catch === "function") {
        // retorna a Promise para que o wrapper de lease observe o
        // settle real do handler; o catch(next) segue encaminhando
        // erros ao middleware central como antes
        (r as Promise<unknown>).catch(next);
        return r;
      }
      return r;
    } catch (e) {
      next(e);
    }
  };
}
function blindar(router: Router) {
  const stack = (router as unknown as { stack?: { route?: { stack: { handle: Handler }[] }; handle?: Handler }[] }).stack;
  for (const layer of stack ?? []) {
    if (layer.route?.stack) {
      for (const s of layer.route.stack) s.handle = envolver(s.handle);
    } else if (typeof layer.handle === "function") {
      layer.handle = envolver(layer.handle);
    }
  }
}

// pacotes de importação de campanha podem ser grandes (arquivos embutidos em base64)
app.use("/api/campaigns/importar", express.json({ limit: "80mb" }));
// acervo de livros: envelopes de importação podem trazer bibliotecas inteiras
app.use("/api/biblioteca/importar", express.json({ limit: "20mb" }));
app.use(express.json({ limit: "2mb" }));

// Rotas da API
const routers: Router[] = [
  healthRouter, authRouter, adminRouter, servidorRouter, localRouter,
  campanhasRouter, campanhaIORouter, convitesPublicoRouter, convitesRouter, modelosRouter,
  personagensRouter, progressaoRouter, sangueRouter, xpLoteRouter, regrasRouter, patrimonioRouter, comercioLojasRouter, comercioPersonagemRouter, catalogoRouter,
  defeitosRouter,
  sessoesRouter, anotacoesRouter, snapshotsRouter, arquivosRouter, bibliotecaRouter,
  novidadesRouter, novidadesAdminRouter, guildasRouter,
  convitesGuildaAdminRouter, convitesGuildaRouter, internetRouter, internetPublicaRouter, internetEscritaRouter,
  faccoesRouter,
  instalacoesExperimentaisRouter,
  iaMestraRouter,
];
for (const r of routers) {
  blindar(r);
  // depois do blindar: o último handler de cada rota tem sua Promise
  // observada — o lease HTTP é liberado no settle real do handler,
  // nunca por eventos de socket (finish/close) nem por res.end
  vincularLeaseAoHandler(r);
}

app.use("/api", healthRouter);
app.use("/api/auth", authRouter);
app.use("/api/admin", adminRouter);
app.use("/api/admin/servidor", servidorRouter);
app.use("/api/local", localRouter);
app.use("/api/campaigns/:campaignId/ia-mestra", iaMestraRouter);
app.use("/api/campaigns", campanhasRouter);
app.use("/api/campaigns", campanhaIORouter);
app.use("/api/campaigns", xpLoteRouter);
app.use("/api/convites", convitesPublicoRouter);
app.use("/api/convites", convitesRouter);
app.use("/api/campaigns/:campaignId/sheet-templates", modelosRouter);
app.use("/api/campaigns/:campaignId/characters", personagensRouter);
app.use("/api/campaigns/:campaignId/defeitos", defeitosRouter);
app.use("/api/campaigns/:campaignId/regras", regrasRouter);
app.use("/api/characters/:characterId", patrimonioRouter);
app.use("/api/characters/:characterId/comercio", comercioPersonagemRouter);
app.use("/api/campaigns/:campaignId/comercio", comercioLojasRouter);
app.use("/api/campaigns/:campaignId/internet", internetRouter);
// escrita ANTES da pública: GET /sites/meus precisa preceder
// GET /sites/:slug do router público (senão "meus" cai como slug)
app.use("/api/campaigns/:campaignId/internet", internetEscritaRouter);
app.use("/api/campaigns/:campaignId/internet", internetPortabilidadeRouter);
app.use("/api/campaigns/:campaignId/internet", internetPerfisRouter);
app.use("/api/campaigns/:campaignId/internet", internetPatrociniosRouter);
app.use("/api/campaigns/:campaignId/internet", internetLiveRouter);
app.use("/api/campaigns/:campaignId/internet", internetPublicaRouter);
// 1.1.3 fatia 1 (#411): cadastro civil, território e órgãos públicos
app.use("/api/campaigns/:campaignId/territorios", territoriosRouter);
app.use("/api/campaigns/:campaignId/civil", civilRouter);
app.use("/api/campaigns/:campaignId/orgaos", orgaosRouter);
app.use("/api/campaigns/:campaignId/companies", empresasRouter);
app.use("/api/campaigns/:campaignId/faccoes", faccoesRouter);
app.use("/api/campaigns/:campaignId/instalacoes-experimentais", instalacoesExperimentaisRouter);
// F6c (#411): board global + descoberta trabalho (contrato TG 7296072821)
app.use("/api/campaigns/:campaignId/trabalho", trabalhoRouter);
app.use("/api/campaigns/:campaignId/npc", npcLotesRouter);
app.use("/api/campaigns/:campaignId/npc", npcPautasRouter);
// Diretório público de habitantes NPC (TG 7272581748) — projeção
// allowlist, flag __npcDiretorio independente de __npcVisivel.
app.use("/api/campaigns/:campaignId/diretorio", diretorioRouter);
// 1.1.3 (#411): timeline compartilhada + memória NPC (contrato TG)
app.use("/api/campaigns/:campaignId", historiaRouter);
// F5a (#411): procedimentos públicos — catálogo + pedidos + 7 verbos
app.use("/api/campaigns/:campaignId", procedimentosRouter);
// NAV 2b/13b (#411): lugares + deslocamentos + condução (rev3.1)
app.use("/api/campaigns/:campaignId", navRouter);
// F6 fiscal (#411, GO 7323345937): erário, tributos, cobranças,
// orçamento, competência — migration 0071
app.use("/api/campaigns/:campaignId/fiscal", fiscalRouter);
// P2 civil (#411, GO 7333984114): imóveis — registro, titularidade,
// locação — migration 0073
app.use("/api/campaigns/:campaignId/properties", propertiesRouter);
app.use("/api/campaigns/:campaignId/bookings", bookingsRouter);
app.use("/api/campaigns/:campaignId/corridas", corridasRouter);
// C-V2 (#411): chamados de emergência — despacho NPC + resolução por ticks
app.use("/api/campaigns/:campaignId/emergencias", emergenciaRouter);
// C-J1 (#411): processos judiciais — audiência via booking, sentença NaTx
app.use("/api/campaigns/:campaignId/processos", processosRouter);
// C-L1+C-D1 (#411): legislação vigente + diário oficial imutável
app.use("/api/campaigns/:campaignId/leis", leisRouter);
app.use("/api/campaigns/:campaignId/diario", diarioRouter);
// C-L2 (#411): licenciamento empresa↔órgão — registro + diário
app.use("/api/campaigns/:campaignId/licencas", licencasRouter);
// C-B1 (#411): empréstimos — banco app_banco, amortização no relógio
app.use("/api/campaigns/:campaignId/emprestimos", emprestimosRouter);
// C-E1 (#411): eleições — voto secreto, apuração no relógio + diário
app.use("/api/campaigns/:campaignId/eleicoes", eleicoesRouter);
// C-ED1 (#411): educação — cursos, matrículas, certificados
app.use("/api/campaigns/:campaignId/educacao", educacaoRouter);
// C-S1 (#411): incidentes de segurança — despacho guarda + resolução
app.use("/api/campaigns/:campaignId/seguranca", segurancaRouter);
// C-DC1 (#411): defesa civil + fundo de emergência
app.use("/api/campaigns/:campaignId/defesa-civil", defesaRouter);
// C-T2 (#411): transporte público + carga
app.use("/api/campaigns/:campaignId/transporte", transporteRouter);
app.use("/api/campaigns/:campaignId/prisional", prisionalRouter);
app.use("/api/campaigns/:campaignId/saude", saudeRouter);
// Combate C1 (#286, contrato TG 7403336502): encontros persistidos +
// iniciativa própria — independente de sessão de Mesa
app.use("/api/campaigns/:campaignId/encontros", combateRouter);
// v1.1.4 contadores de mortes: ocorrências + correções mestre-only
app.use("/api/campaigns/:campaignId/mortes", mortesRouter);
// B+C (#286): produção unificada — receitas + jobs temporais
app.use("/api/campaigns/:campaignId/recipes", recipesRouter);
app.use("/api/campaigns/:campaignId/production-jobs", productionJobsRouter);
// D1 (#286, contrato TG 07:14): veículos comerciais — dono
// polimórfico, abastecimento, venda, manutenção, estacionamento,
// locação — migration 0080
app.use("/api/campaigns/:campaignId/vehicles", vehiclesRouter);
app.use("/api/campaigns/:campaignId/vehicle-rentals", vehicleRentalsRouter);
// A1 (#286, contrato TG 7336686931): catálogo tipado de lugares —
// seed global place_types; leitura autenticada + fallback por campanha
app.use("/api/place-types", placeTypesRouter);
app.use("/api/campaigns/:campaignId/place-types", placeTypesCampanhaRouter(["mestre", "jogador", "espectador"]));
app.use("/api/campaigns/:campaignId/inventario", catalogoRouter);
app.use("/api/campaigns/:campaignId/sessoes", sessoesRouter);
app.use("/api/campaigns/:campaignId/anotacoes", anotacoesRouter);
app.use("/api/campaigns/:campaignId/snapshots", snapshotsRouter);
app.use("/api/campaigns/:campaignId/arquivos", arquivosRouter);
app.use("/api/characters", personagensRouter);
app.use("/api/characters", progressaoRouter);
app.use("/api/characters", sangueRouter);
app.use("/api/biblioteca", bibliotecaRouter);
app.use("/api/novidades", novidadesRouter);
app.use("/api/admin/novidades", novidadesAdminRouter);
app.use("/api/guildas", guildasRouter);
app.use("/api/guildas", convitesGuildaAdminRouter);
app.use("/api/convites-guilda", convitesGuildaRouter);

// Rotas de diagnóstico do lease HTTP — SOMENTE NODE_ENV=test.
// Simulam handlers que enviam a resposta e mantêm trabalho assíncrono
// pendente (ou rejeitam após a resposta) para provar que o lease só é
// liberado no settle real da Promise do handler. Inertes em produção.
if (process.env.NODE_ENV === "test") {
  const diag = express.Router();
  diag.post("/campaigns/:campaignId/lease-tardio", requireAuth, requirePapel("mestre"), async (req, res) => {
    res.status(200).json({ ok: true, fase: "resposta-enviada" });
    // trabalho assíncrono REAL pendente DEPOIS de res.end: o lease deve
    // permanecer até esta Promise terminar — a restauração espera por ele
    await pausaTesteEmit("lease:tardio");
    await getDb().insert(chatMessages).values({
      id: randomBytes(16).toString("hex"), campaignId: req.params.campaignId,
      kind: "sistema", content: "PISR-lease-tardio", visibility: "publica",
      createdAt: new Date(),
    });
  });
  diag.post("/campaigns/:campaignId/lease-erro", requireAuth, requirePapel("mestre"), async () => {
    await pausaTesteEmit("lease:erro");
    throw new Error("PISR-lease-erro");
  });
  blindar(diag);
  vincularLeaseAoHandler(diag);
  app.use("/api/__teste", diag);
}

// 404 consistente para rotas de API inexistentes
app.use("/api", (_req, res) => {
  res.status(404).json({ erro: "Rota não encontrada" });
});

// SPA em produção (Etapa 15, Fase 6): o build do site (site/dist) é servido
// pelo próprio backend — um único processo/porta para acesso local, LAN e
// proxy reverso/túnel externo. Assets com hash do Vite recebem cache
// imutável; o index.html nunca é cacheado (sempre a versão mais recente).
const DIR_SITE = resolve(RAIZ, "site", "dist");
if (existsSync(resolve(DIR_SITE, "index.html"))) {
  app.use(
    express.static(DIR_SITE, {
      index: false,
      setHeaders(res, caminho) {
        if (caminho.includes(`${sep}assets${sep}`)) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        }
      },
    })
  );
  app.get(/.*/, (req, res, next) => {
    if (req.method !== "GET" || !req.accepts("html")) return next();
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(resolve(DIR_SITE, "index.html"));
  });
}

app.use(errorHandler);

// Garante diretórios de dados
for (const dir of [CAMINHOS.arquivos, CAMINHOS.backups]) mkdirSync(dir, { recursive: true });

// Segredo local (configuracao/local.json — não versionado) usado pelo script de
// encerramento do Windows: só aceita conexão originada do próprio computador.
const ARQ_LOCAL = resolve(RAIZ, "configuracao", "local.json");
try {
  mkdirSync(resolve(RAIZ, "configuracao"), { recursive: true });
  if (!existsSync(ARQ_LOCAL)) {
    writeFileSync(ARQ_LOCAL, JSON.stringify({ segredoLocal: randomBytes(24).toString("hex") }, null, 2));
  }
} catch (e) {
  log("aviso", "não foi possível criar configuracao/local.json", { erro: String(e) });
}

// Banco (instância única compartilhada; migrações via `npm run db:migrate`)
getDb();
// P1-2 (#411): trilha append-only — bypass residual commitado é estado
// corrompido; o servidor aborta o startup em vez de servir com a
// proteção potencialmente desligada (contrato TG+GerExec 7260932015).
try {
  const { assertTrilhaBypassLimpo } = await import("./lib/trilha.js");
  assertTrilhaBypassLimpo(getDb().$client);
} catch (e) {
  console.error(`[db] ${(e as Error).message} — interrompendo.`);
  process.exit(1);
}

// Relógio lógico de mundo (contrato TG 7271009273): boot credita só até
// o último heartbeat (nunca downtime) e reavalia o predicado; depois a
// migração conservadora dos data_alvo pré-relógio (vencidos no corte →
// 'revisao_pendente', nunca liquida sozinho).
try {
  const { reancorarBoot, migrarAcordosDataAlvo } = await import("./lib/relogio-mundo.js");
  await reancorarBoot();
  const mig = await migrarAcordosDataAlvo();
  if (mig.migrados || mig.pendentes) {
    log("info", "migração data_alvo → tempo de mundo concluída", mig);
  }
} catch (e) {
  log("erro", "inicialização do relógio de mundo falhou", { erro: String(e) });
}

// proxy confiável: valor efetivo = servidor.json + ajuste salvo pelo admin (server_settings)
let dominioPublico = config.acesso.dominioPublico;
try {
  const { getDb } = await import("./db/index.js");
  const { serverSettings } = await import("./db/schema.js");
  const { eq } = await import("drizzle-orm");
  const row = await getDb().select().from(serverSettings).where(eq(serverSettings.key, "acesso")).get();
  // server_settings.value é text({mode:"json"}) — o Drizzle já devolve objeto;
  // aceitar string também cobre valores gravados como texto puro.
  const bruto = row?.value as unknown;
  const acessoSalvo = (typeof bruto === "string" ? JSON.parse(bruto) : bruto ?? {}) as Record<string, unknown>;
  if (typeof acessoSalvo.dominioPublico === "string") dominioPublico = acessoSalvo.dominioPublico;
  const proxyHops = Math.min(10, Math.max(0, Number(acessoSalvo.proxyHops ?? config.acesso.proxyHops) || 0));
  if (proxyHops > 0) app.set("trust proxy", proxyHops);
} catch {
  const hopsCfg = Math.min(10, Math.max(0, Number(config.acesso.proxyHops) || 0));
  if (hopsCfg > 0) app.set("trust proxy", hopsCfg);
}

const httpServer = createServer(app);
httpServer.on("error", (e: NodeJS.ErrnoException) => {
  if (e.code === "EADDRINUSE") {
    console.error(`[erro] porta ${config.porta} já está em uso — outra instância do Mestre RPG está rodando?`);
    log("erro", "porta já em uso ao iniciar", { porta: config.porta });
  } else {
    log("erro", "erro no servidor HTTP", { erro: String(e) });
  }
  process.exit(1);
});
const ioServer = configurarSockets(httpServer, { dominioPublico });
let pararConsumidorIA: (() => Promise<void>) | null = null;

httpServer.listen(config.porta, config.host, () => {
  console.log("============================================");
  console.log("  MESTRE RPG — servidor iniciado");
  console.log(`  API:    http://${config.host}:${config.porta}`);
  console.log(`  Health: http://${config.host}:${config.porta}/api/health`);
  console.log("============================================");
  log("info", "servidor iniciado", { porta: config.porta });
  pararConsumidorIA = iniciarConsumidorTurnosMestreIA(ioServer);
  // recuperação de agendamentos de backup perdidos — não bloqueia a subida
  setImmediate(() => void verificarBackupAgendado(true));
  // P10-A: health-ready real = listen confirmado acima. Se um bootstrap
  // foi autorizado e consumido (estado "bootstrap-interrompido") e o
  // banco tem tabelas, a instalação concluiu de fato → recibo permanente.
  setImmediate(() => void concluirBootstrapSePossivel());
});

// Recibo de instalação só após conclusão efetiva: `npm run start`
// bloqueia o .bat, então quem prova a escuta é o próprio listen. O
// estado externo só grava o recibo se houver autorização consumida sem
// recibo E o banco comprovadamente populado — qualquer outro caso é
// no-op. Falha aqui nunca derruba o servidor.
async function concluirBootstrapSePossivel() {
  try {
    const { pathToFileURL } = await import("node:url");
    const { join } = await import("node:path");
    const mod = await import(pathToFileURL(join(RAIZ, "scripts", "estado-externo.mjs")).href) as {
      concluirBootstrapAposHealth(repoDir: string, env?: NodeJS.ProcessEnv, bancoComDados?: boolean, dadosExtra?: Record<string, unknown>): { concluido: boolean; motivo?: string };
      diagnosticarBootstrap(repoDir: string, env?: NodeJS.ProcessEnv): string;
    };
    let bancoComDados = false;
    try {
      const client = (getDb() as unknown as { $client?: { prepare(sql: string): { get(): { c: number } } } }).$client;
      if (client) {
        const row = client.prepare("select count(*) as c from sqlite_master where type='table' and name not like 'sqlite_%'").get();
        bancoComDados = (row?.c ?? 0) > 0;
      }
    } catch { bancoComDados = false; }

    // Issue #380 (L4): vínculo de identidade ANTES do recibo —
    // ordem canônica intenção → linha SQLite → recibo → consumo.
    // O uuid é fixado na intenção; id bem-formado preexistente no banco
    // é preservado (clone de instalação adotada). Falha no vínculo não
    // impede a tentativa de recibo legado — o verify-once do migrate
    // reattempta na próxima passada (degradação logada, nunca silenciosa).
    let dadosRecibo: Record<string, unknown> = {};
    try {
      const diag = mod.diagnosticarBootstrap(RAIZ, process.env);
      if (diag === "bootstrap-interrompido" && bancoComDados) {
        const { randomUUID } = await import("node:crypto");
        const {
          carregarEstadoExterno, prepararIntencao, concluirIntencao,
          lerInstalacaoIdBanco, gravarInstalacaoIdBanco, instalacaoIdBancoValido,
        } = await import("./lib/identidade-banco.js");
        const { assinaturaSchemaCorrente } = await import("./lib/schema-reconhecedor.js");
        const estado = await carregarEstadoExterno();
        if (estado) {
          const sqlite = (getDb() as unknown as { $client: import("better-sqlite3").Database }).$client;
          const dbId = lerInstalacaoIdBanco(sqlite);
          const idFixo = instalacaoIdBancoValido(dbId) ? dbId : randomUUID();
          prepararIntencao({ estado, tipo: "vinculacao-inicial", idFixo, env: process.env });
          if (!instalacaoIdBancoValido(dbId)) gravarInstalacaoIdBanco(sqlite, idFixo);
          const migFolder = process.env.MESTRE_MIGRATIONS_FOLDER
            ? resolve(process.env.MESTRE_MIGRATIONS_FOLDER)
            : join(RAIZ, "servidor", "migrations");
          dadosRecibo = {
            instalacaoIdBanco: idFixo,
            assinaturaSchema: assinaturaSchemaCorrente(migFolder).hash,
          };
          const r = mod.concluirBootstrapAposHealth(RAIZ, process.env, bancoComDados, dadosRecibo);
          if (r.concluido) {
            concluirIntencao({ estado, env: process.env });
            log("info", "bootstrap concluído — recibo de instalação gravado com identidade", { motivo: r.motivo });
            return;
          }
          log("erro", "recibo de bootstrap não gravado — intenção de vínculo permanece para recuperação", { motivo: r.motivo });
          return;
        }
      }
    } catch (e) {
      log("erro", "vínculo de identidade do banco falhou — seguindo para recibo legado", { erro: String(e) });
    }
    const r = mod.concluirBootstrapAposHealth(RAIZ, process.env, bancoComDados, dadosRecibo);
    if (r.concluido) log("info", "bootstrap concluído — recibo de instalação gravado", { motivo: r.motivo });
  } catch (e) {
    log("erro", "falha ao avaliar conclusão de bootstrap", { erro: String(e) });
  }
}

// ---------- backup automático agendado (Etapa 10) ----------
// verificarBackupAgendado cobre tanto o disparo no horário quanto a recuperação
// de agendamentos perdidos (PC desligado). Chave de cobertura fica persistida.
const timerBackup = setInterval(() => void verificarBackupAgendado(), 60_000);
timerBackup.unref();

// ---------- liquidação de patrocínios (TG #401 — gatilho primário) ----------
// Sweep de 60s: acordos `aceito` com `data_alvo` vencida liquidam sem
// depender de GET — CAS+requestId mantêm idempotência contra aceite
// e leituras lazy concorrentes. Mesmo padrão do timerBackup.
const timerPatrocinios = setInterval(() => {
  void (async () => {
    // Heartbeat do relógio de mundo (contrato §1): confirma segmentos
    // vivos e inicia segmento em campanhas que ficaram vivas por via
    // não instrumentada. Roda no mesmo sweep de 60s.
    const { sincronizarRelogioMundo } = await import("./lib/relogio-mundo.js");
    await sincronizarRelogioMundo();
    await processarLiquidacoesPendentes();
  })().catch((e) =>
    log("erro", "sweep de patrocínios/relógio falhou", { erro: String(e) }));
}, 60_000);
timerPatrocinios.unref();

// ---------- encerramento controlado ----------
let encerrando = false;
async function desligar(sinal: string) {
  if (encerrando) return;
  encerrando = true;
  log("info", "encerramento solicitado", { sinal });
  console.log(`\n[${sinal}] Encerrando Mestre RPG…`);
  clearInterval(timerBackup);
  clearInterval(timerPatrocinios);
  // Drena o job ativo antes de fechar Socket.IO/SQLite; jobs não publicados
  // mantêm o resultado durável e retomam pelo lease no próximo boot.
  try { await pararConsumidorIA?.(); } catch (e) {
    log("erro", "falha ao drenar consumidor IA Mestra", { erro: String(e) });
  }
  // para de aceitar novas conexões e desconecta sockets existentes
  try { ioServer?.close(); } catch { }
  try { httpServer.closeIdleConnections?.(); } catch { }
  // fecharBanco pode lançar se o close() do SQLite falhar — nesse caso a
  // trava permanece presa de propósito e o processo DEVE morrer (o SO
  // libera conexão e trava juntos), nunca seguir servindo sem trava.
  const encerrarBanco = () => {
    try {
      fecharBanco();
    } catch (e) {
      log("erro", "falha ao fechar o banco no encerramento — forçando saída com trava presa", { erro: String(e) });
      process.exit(1);
    }
  };
  httpServer.close(() => {
    log("info", "servidor encerrado", { sinal });
    encerrarBanco();
    process.exit(0);
  });
  // fallback: se conexões não drenarem, força após 8s
  setTimeout(() => {
    log("aviso", "encerramento graceful expirou — forçando saída", { sinal });
    encerrarBanco();
    process.exit(0);
  }, 8000).unref();
}
registrarDesligamento(() => desligar("admin"));
process.on("SIGINT", () => void desligar("SIGINT"));
process.on("SIGTERM", () => void desligar("SIGTERM"));
process.on("uncaughtException", (e) => { log("erro", "exceção não tratada", { erro: String(e?.stack ?? e) }); });
process.on("unhandledRejection", (e) => { log("erro", "promise rejeitada", { erro: String(e) }); });
