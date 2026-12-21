import type { Server as SocketIOServer } from "socket.io";
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { and, eq, inArray } from "drizzle-orm";
import { agendarAutosave } from "./autosave.js";
import { getDb } from "../db/index.js";
import { sessions, memberships } from "../db/schema.js";
import { personagemAutorizadoInternet } from "./gate-internet.js";
import { contaAutorizadaPara, bloqueiosEntreContas } from "./conta-internet.js";
import { selecionarDestinatariosInternet } from "./internet-fanout.js";
import { internetParticipantes, internetAccounts, characters } from "../db/schema.js";
import { internetConversations } from "../db/schema.js";

/** Instância do Socket.IO para emissão de eventos fora do handshake. */
let io: SocketIOServer | null = null;

export function setIo(instancia: SocketIOServer) {
  io = instancia;
}

/** Emite um evento para a sala privada de um usuário autenticado. */
export function emitirUsuario(userId: string, evento: string, dados: unknown) {
  io?.to(`usuario:${userId}`).emit(evento, dados);
}

/**
 * Desconecta todos os sockets autenticados por uma sessão HTTP específica
 * (logout). Outras sessões independentes da mesma conta não são afetadas.
 */
export function desconectarSessao(sessaoId: string) {
  io?.in(`sessao:${sessaoId}`).disconnectSockets();
}

/** Desconecta todos os sockets do usuário — uso quando TODAS as sessões
 *  da conta foram revogadas (bloqueio, troca de senha, exclusão). */
export function desconectarUsuario(userId: string) {
  io?.in(`usuario:${userId}`).disconnectSockets();
}

/** Emite um evento para todos os membros conectados de uma campanha. */
export function emitirCampanha(campaignId: string, evento: string, dados: unknown, options?: { skipAutosave?: boolean }) {
  io?.to(`campanha:${campaignId}`).emit(evento, dados);
  // Etapa 12: qualquer mutação propagada por socket também agenda salvamento automático
  // Notificações como "campanha:restaurada" podem pular o autosave via skipAutosave=true
  if (!options?.skipAutosave) agendarAutosave(campaignId);
}

/**
 * Fan-out do módulo Internet/comércio (bloqueio P1 #329/7152569806):
 * `comercio:atualizado` NUNCA vai para a sala geral `campanha:*` — só para
 * sockets inscritos na sala `internet:{campaignId}:{characterId}`, criada
 * por `entrar-internet` após autorização servidor-side (sessão, membership
 * ativa, titularidade do personagem e gate cumulativo).
 *
 * Revalidação por entrega: antes de emitir, cada personagem inscrito é
 * reavaliado — quem perdeu perícia/dispositivo é removido da sala e não
 * recebe nem o envelope só-IDs. A sessão OOC (`campanha:*`) não é tocada.
 */
export function emitirComercioInternet(campaignId: string, dados: unknown) {
  agendarAutosave(campaignId);
  const instancia = io;
  // L2 (#336/7155835610): fail-closed — nenhuma entrega de comércio
  // enquanto a barreira de restauração estiver ativa, e rechecagem
  // imediatamente antes de CADA entrega após os awaits (mesmo padrão
  // de emitirPrivadoCampanha). Emissões legítimas após o commit seguem.
  if (!instancia || barreiraRestauracaoAtiva(campaignId)) return;
  void (async () => {
    try {
      const prefixo = `internet:${campaignId}:`;
      const porPersonagem = new Map<string, Set<string>>();
      for (const [sala, membros] of instancia.sockets.adapter.rooms) {
        if (!sala.startsWith(prefixo)) continue;
        const characterId = sala.slice(prefixo.length);
        let conjunto = porPersonagem.get(characterId);
        if (!conjunto) { conjunto = new Set(); porPersonagem.set(characterId, conjunto); }
        for (const sid of membros) conjunto.add(sid);
      }
      for (const [characterId, sids] of porPersonagem) {
        const sala = `${prefixo}${characterId}`;
        // janela determinística de teste (NODE_ENV=test): segura a
        // emissão aqui para o teste cobrir a rechecagem pós-await
        await pausaTesteEmit(`internet:${campaignId}`);
        if (barreiraRestauracaoAtiva(campaignId)) return;
        const autorizados = new Map<string, boolean>();
        for (const sid of sids) {
          const sock = instancia.sockets.sockets.get(sid);
          if (!sock) continue;
          const usuario = sock.data.usuario as { id?: string } | undefined;
          const userId = typeof usuario?.id === "string" ? usuario.id : null;
          let autorizado = false;
          if (userId) {
            if (!autorizados.has(userId)) {
              autorizados.set(userId, await personagemAutorizadoInternet(characterId, userId, campaignId));
            }
            autorizado = autorizados.get(userId) === true;
          }
          // rechecagem imediatamente antes de cada entrega — sem await
          // entre a checagem e o emit
          if (barreiraRestauracaoAtiva(campaignId)) return;
          if (autorizado) sock.emit("comercio:atualizado", dados);
          else void sock.leave(sala);
        }
      }
    } catch (e) {
      console.error("[comercio] falha no fan-out Internet:", e);
    }
  })();
}

/**
 * Notifica APENAS os sockets do usuário afetado (room privada
 * `usuario:${userId}`) que seu papel/status/permissões mudaram numa
 * campanha — disparado SOMENTE após a persistência da alteração.
 * O payload não contém dados de outros membros.
 */
export function notificarPermissaoAtualizada(
  campaignId: string,
  m: { userId: string; role: string; status: string; permissions: unknown },
) {
  io?.to(`usuario:${m.userId}`).emit("mesa:permissao:atualizada", {
    campaignId,
    papel: m.role,
    status: m.status,
    permissoes: m.permissions ?? {},
  });
}

/**
 * Reconcilia memberships após uma operação que SUBSTITUI o estado da
 * campanha (restauração de snapshot, importação modo substituir).
 * Compara por userId — a restauração pode gerar membershipIds novos.
 *
 * - usuário presente antes e ausente depois → revogado: expulsa das
 *   salas campanha/sessão e notifica status "removido" com o último
 *   papel/permissões conhecidos.
 * - presente depois com status ≠ ativo → expulsa + notifica valores
 *   persistidos atuais.
 * - presente depois ativo → notifica valores persistidos atuais.
 *
 * Deve ser chamada SOMENTE após a transação de restauração concluir.
 * A room privada usuario:* é preservada em todos os casos.
 */
export async function reconciliarMembrosAposRestauracao(
  campaignId: string,
  antes: { userId: string; role: string; status: string; permissions: unknown }[],
  depois: { userId: string; role: string; status: string; permissions: unknown }[],
  sessoesAntes: string[] = [],
  sessoesDepois: string[] = [],
) {
  const antesPorUser = new Map(antes.map((m) => [m.userId, m]));
  const depoisPorUser = new Map(depois.map((m) => [m.userId, m]));
  const usersAfetados = new Set([...antesPorUser.keys(), ...depoisPorUser.keys()]);
  // salas de sessão que existiam antes da substituição e não existem
  // mais: sockets de usuários ainda autorizados não podem ficar
  // presos nelas (IDs antigos somem do banco — não dá para redescobri-las)
  const sessoesValidas = new Set(sessoesDepois);
  const salasAntigas = sessoesAntes
    .filter((id) => !sessoesValidas.has(id))
    .map((id) => `sessao:${id}`);
  const falhas: string[] = [];
  let revogados = 0;
  for (const userId of usersAfetados) {
    try {
      const d = depoisPorUser.get(userId);
      if (!d || d.status !== "ativo") {
        // revogado ou nunca existiu no estado restaurado: usa os dados
        // anteriores para papel/permissões do payload de revogação.
        // Expulsão cobre a UNIÃO dos IDs de sessão antes∪depois — as
        // salas antigas já não constam mais no banco.
        const a = antesPorUser.get(userId);
        await expulsarMembroDaCampanha(campaignId, userId, [...sessoesAntes, ...sessoesDepois]);
        notificarPermissaoAtualizada(campaignId, {
          userId,
          role: d?.role ?? a?.role ?? "jogador",
          // status efetivamente restaurado: pendente/bloqueado no
          // snapshot são notificados como tal — "removido" só quando o
          // membro não existe no estado restaurado. Status ≠ ativo não
          // concede acesso: a expulsão das salas acima já ocorreu.
          status: d?.status ?? "removido",
          permissions: d?.permissions ?? a?.permissions ?? {},
        });
        revogados += 1;
        continue;
      }
      // ativo: permanece na campanha, mas sai das salas de sessões que
      // a substituição eliminou — entra nas novas via mesa:entrar
      if (io && salasAntigas.length) {
        for (const socket of io.sockets.sockets.values()) {
          const u = socket.data.usuario as { id?: string } | undefined;
          if (u?.id !== userId) continue;
          for (const room of salasAntigas) socket.leave(room);
        }
      }
      notificarPermissaoAtualizada(campaignId, {
        userId, role: d.role, status: d.status, permissions: d.permissions,
      });
    } catch (e) {
      // falha parcial de limpeza NÃO pode passar em silêncio: registra
      // e reporta para o chamador decidir a resposta coerente
      falhas.push(userId);
      console.error(`[reconciliar] falha ao reconciliar userId=${userId} campanha=${campaignId}:`, e);
    }
  }
  return { notificados: usersAfetados.size - falhas.length, revogados, falhas };
}

// ---------- exclusividade de restauração por campanha ----------
// Uma campanha admite NO MÁXIMO uma restauração por vez. A barreira é
// identificada por restoreId: somente o proprietário pode liberá-la.
// Operações normais podem adquirir um "lease" (contador por campanha);
// a restauração drena os leases em voo antes de capturar o estado.
type Barreira = { restoreId: string; evacuados: Map<string, string[]>; pendente?: "sucesso" | "falha"; recuperando?: Promise<boolean>; geracao: number };
const barreiras = new Map<string, Barreira>();
const opsEmAndamento = new Map<string, number>();
const geracoes = new Map<string, number>();
const DRENAGEM_MS = 15000;

/** Incrementa e devolve a geração de restauração da campanha — usada pelo
 * autosave para descartar um snapshot exportado antes de uma restauração
 * ter sido concluída (não grava um estado obsoleto por cima do restaurado). */
export function avancarGeracaoRestauracao(campaignId: string): number {
  const proximo = (geracoes.get(campaignId) ?? 0) + 1;
  geracoes.set(campaignId, proximo);
  return proximo;
}

/** Devolve a geração de restauração corrente da campanha (0 se nunca houve restauração). */
export function lerGeracaoRestauracao(campaignId: string): number {
  return geracoes.get(campaignId) ?? 0;
}

/**
 * Contexto de operação por chamada assíncrona (AsyncLocalStorage):
 * handlers Socket.IO rodam dentro de `opCampanhaALS.run({})`; cada
 * lease é registrado por campaignId — resolverCtx e registrarChat
 * REUTILIZAM o lease da mesma campanha dentro da operação e o wrapper
 * libera todos no finally (uma aquisição, uma liberação por campanha).
 */
export const opCampanhaALS = new AsyncLocalStorage<{ ops: Map<string, () => void> }>();

/**
 * Retorna o lease da campanha dentro do contexto ALS atual —
 * reutilizando um já adquirido por ESTA operação ou adquirindo um
 * novo (registrado para liberação única no finally do wrapper).
 * Retorna null quando há barreira de restauração.
 */
export function leaseOperacaoALS(campaignId: string): (() => void) | null {
  const store = opCampanhaALS.getStore();
  if (store?.ops.has(campaignId)) return () => {}; // já coberto pela operação
  const liberar = adquirirOperacaoCampanha(campaignId);
  if (!liberar) return null;
  if (store) store.ops.set(campaignId, liberar);
  return liberar;
}

/** Libera todos os leases registrados no contexto ALS atual. */
export function liberarLeasesALS(): void {
  const store = opCampanhaALS.getStore();
  if (!store) return;
  for (const liberar of store.ops.values()) liberar();
  store.ops.clear();
}

export function barreiraRestauracaoAtiva(campaignId: string): boolean {
  return barreiras.has(campaignId);
}

/**
 * Gancho determinístico de falha — SOMENTE NODE_ENV=test. O arquivo-
 * sinal MESTRE_FALHA_FLAG contém o NOME do ponto a falhar (ex.:
 * "init-sessoes", "rejoins-members"); ao falhar o arquivo é consumido
 * (one-shot), permitindo nova tentativa sem nova injeção. Inerte em
 * produção e sem efeito quando a env não existe.
 */
export function pontoFalha(nome: string): void {
  if (process.env.NODE_ENV !== "test") return;
  const flag = process.env.MESTRE_FALHA_FLAG;
  if (!flag || !existsSync(flag)) return;
  const ponto = readFileSync(flag, "utf8").trim();
  if (ponto !== nome) return;
  unlinkSync(flag); // one-shot: a próxima execução passa
  throw new Error(`falha injetada: ${nome}`);
}

/**
 * Autorização temporária de operação normal sobre a campanha. Retorna
 * a função de liberação ou null quando há restauração em andamento —
 * o chamador deve abortar nesse caso. O lease deve ser mantido até o
 * fim da mutação E das emissões associadas.
 */
export function adquirirOperacaoCampanha(campaignId: string): (() => void) | null {
  if (barreiras.has(campaignId)) return null;
  opsEmAndamento.set(campaignId, (opsEmAndamento.get(campaignId) ?? 0) + 1);
  let liberada = false;
  return () => {
    if (liberada) return;
    liberada = true;
    const n = (opsEmAndamento.get(campaignId) ?? 1) - 1;
    if (n <= 0) opsEmAndamento.delete(campaignId); else opsEmAndamento.set(campaignId, n);
  };
}

/** Retoma uma liberação pendente sem iniciar uma nova restauração.
 * Deve ser chamada por operações autorizadas antes de validar o payload,
 * para que até uma repetição inválida consiga recuperar a campanha. */
export async function retomarBarreiraPendenteRestauracao(
  campaignId: string,
): Promise<"livre" | "ativa" | "falha"> {
  const existente = barreiras.get(campaignId);
  if (!existente) return "livre";
  if (!existente.pendente) return "ativa";
  // Uma única recuperação por restoreId: chamadas concorrentes aguardam a
  // mesma promise e nunca repetem joins em paralelo.
  if (!existente.recuperando) {
    existente.recuperando = liberarBarreiraRestauracao(campaignId, existente.restoreId, existente.pendente)
      .finally(() => { existente.recuperando = undefined; });
  }
  const ok = await existente.recuperando;
  if (!ok) return "falha";
  return barreiras.has(campaignId) ? "ativa" : "livre";
}

/**
 * Inicia a restauração de forma EXCLUSIVA: a barreira é marcada
 * sincronamente (antes de qualquer await) e uma segunda chamada na
 * mesma campanha retorna null — o chamador deve responder 409.
 * Se houver uma barreira com liberação PENDENTE (falha anterior na
 * reconstrução), tenta concluir a recuperação do MESMO restoreId
 * antes de aceitar a nova operação — nunca acumula barreiras.
 * Em seguida drena operações em voo (leases) até o contador zerar;
 * se o prazo estourar, a restauração ABORTA ("timeout") sem capturar
 * estado, sem commit e sem evacuar salas — a barreira própria é
 * liberada em modo falha e a campanha volta a aceitar operações.
 */
export async function iniciarBarreiraRestauracao(campaignId: string): Promise<string | "timeout" | "falha" | null> {
  avancarGeracaoRestauracao(campaignId);
  const retomada = await retomarBarreiraPendenteRestauracao(campaignId);
  // Outra chamada pode concluir a mesma recuperação enquanto este await
  // está suspenso. Revalide a posse depois do await e antes de instalar
  // qualquer restoreId, sem outro ponto de suspensão entre os dois passos.
  if (retomada !== "livre" || barreiras.has(campaignId)) return null;
  const restoreId = crypto.randomUUID();
  const geracao = avancarGeracaoRestauracao(campaignId);
  const b: Barreira = { restoreId, evacuados: new Map(), geracao };
  barreiras.set(campaignId, b); // atômico: novas operações já falham aqui
  try {
    // drena operações normais em voo: cada lease cobre o ciclo inteiro
    // (leitura→validação→mutação→emissão). O restore SÓ avança com o
    // contador efetivamente zerado — nunca com operações pendentes.
    // A drenagem ocorre MESMO sem Socket.IO: leases HTTP também contam.
    const limite = Date.now() + DRENAGEM_MS;
    while ((opsEmAndamento.get(campaignId) ?? 0) > 0) {
      if (Date.now() >= limite) {
        // timeout de drenagem: aborta ANTES de capturar/evacuar —
        // libera a própria barreira (nada foi evacuado ainda) e o
        // chamador responde 503; as operações em voo terminam
        // normalmente porque nenhum commit ocorreu
        console.error(`[barreira] timeout de drenagem campanha=${campaignId} restore=${restoreId} leases=${opsEmAndamento.get(campaignId)}`);
        await liberarBarreiraRestauracao(campaignId, restoreId, "falha").catch(() => false);
        return "timeout";
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    pontoFalha("init-sessoes"); // gancho de teste: falha na consulta de sessões
    const db = getDb();
    const ss = await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.campaignId, campaignId));
    pontoFalha("init-salas"); // gancho de teste: falha na enumeração de salas
    const salas = [`campanha:${campaignId}`, ...ss.map((s) => `sessao:${s.id}`)];
    if (io) {
      let primeiro = true;
      for (const room of salas) {
        const roomObj = io.sockets.adapter.rooms.get(room);
        if (!roomObj) continue;
        for (const sid of [...roomObj]) {
          const sock = io.sockets.sockets.get(sid);
          if (!sock) continue;
          sock.leave(room);
          // cada saída é registrada IMEDIATAMENTE: uma falha no meio
          // da evacuação preserva a lista exata do que já saiu
          const lista = b.evacuados.get(sid) ?? [];
          lista.push(room);
          b.evacuados.set(sid, lista);
          if (primeiro) { primeiro = false; pontoFalha("init-evacuar"); }
        }
      }
    }
    return restoreId;
  } catch (e) {
    // falha na inicialização: tenta recuperar em modo "falha" (nada
    // foi commitado; as salas evacuadas voltam se ainda válidas).
    // Se a recuperação falhar, a barreira PERMANECE pendente —
    // fail-closed e retomável pelo mesmo restoreId.
    console.error(`[barreira] inicialização falhou campanha=${campaignId} restore=${restoreId}:`, e);
    await liberarBarreiraRestauracao(campaignId, restoreId, "falha").catch(() => false);
    return "falha";
  }
}

/**
 * Calcula as salas que cada socket evacuado pode reocupar, conforme o
 * modo — executado com a barreira AINDA ATIVA.
 * - "falha" (transação revertida): somente salas antigas que continuam
 *   existindo no banco E usuário ainda membro ativo.
 * - "sucesso" (commit aplicado): somente campanha:* e sessao:* que
 *   existem no estado pós-restore, para membros ativos.
 */
async function calcularRejoins(campaignId: string, b: Barreira, modo: "sucesso" | "falha"): Promise<Map<string, string[]>> {
  const db = getDb();
  pontoFalha("rejoins-members"); // gancho de teste
  const ativos = await db
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.campaignId, campaignId), eq(memberships.status, "ativo")));
  const set = new Set(ativos.map((a) => a.userId));
  pontoFalha("rejoins-sessoes"); // gancho de teste
  const ss = await db.select({ id: sessions.id }).from(sessions).where(eq(sessions.campaignId, campaignId));
  const salasValidas = new Set(ss.map((s) => `sessao:${s.id}`));
  const salaCampanha = `campanha:${campaignId}`;
  const rejoins = new Map<string, string[]>();
  for (const [sid, rooms] of b.evacuados) {
    const s = io?.sockets.sockets.get(sid);
    if (!s) continue;
    const u = s.data.usuario as { id?: string } | undefined;
    if (!u?.id || !set.has(u.id)) continue; // revogado/inativo: só usuario:*
    const liberadas: string[] = [];
    for (const r of rooms) {
      if (r === salaCampanha) liberadas.push(r);
      else if (salasValidas.has(r)) liberadas.push(r); // só IDs que ainda existem
    }
    if (liberadas.length) rejoins.set(sid, liberadas);
  }
  // Sockets que reconectaram DURANTE a barreira têm SID novo e nunca
  // constaram em evacuados — sem esta varredura eles ficariam fora da
  // room campanha:* para sempre e perderiam campanha:restaurada (lista
  // de sessões congelada). Todo membro ativo conectado precisa receber
  // eventos de campanha; salas sessao:* continuam exigindo mesa:entrar.
  if (io) {
    for (const s of io.sockets.sockets.values()) {
      const u = s.data.usuario as { id?: string } | undefined;
      if (!u?.id || !set.has(u.id)) continue;
      const liberadas = rejoins.get(s.id) ?? [];
      if (!liberadas.includes(salaCampanha)) liberadas.push(salaCampanha);
      rejoins.set(s.id, liberadas);
    }
  }
  return rejoins;
}

/**
 * Libera a barreira SOMENTE para o proprietário (restoreId exato).
 * A barreira permanece ATIVA durante toda a recuperação: consultas de
 * memberships/sessões, cálculo e reinserção nos sockets acontecem
 * antes da remoção — que é a ÚLTIMA operação, sem await entre a
 * revalidação de propriedade e o delete.
 * Se qualquer etapa falhar, a barreira PERMANECE (b.pendente=modo) —
 * a campanha segue fail-closed e uma nova tentativa de restauração
 * retoma a recuperação do mesmo restoreId.
 */
export async function liberarBarreiraRestauracao(campaignId: string, restoreId: string, modo: "sucesso" | "falha"): Promise<boolean> {
  const b = barreiras.get(campaignId);
  if (!b || b.restoreId !== restoreId) return false; // não é o dono
  try {
    // gancho determinístico (teste): pausa no início da recuperação —
    // permite provar que retomadas concorrentes dividem a MESMA execução
    await pausaTesteEmit("barreira:recovery");
    const rejoins = await calcularRejoins(campaignId, b, modo);
    if (io) {
      for (const [sid, rooms] of rejoins) {
        const s = io.sockets.sockets.get(sid);
        if (!s) continue;
        for (const r of rooms) {
          pontoFalha("rejoins-join"); // gancho de teste
          s.join(r); // joins são síncronos
        }
      }
    }
    // remoção final: revalida o dono e apaga sem await intermediário
    const atual = barreiras.get(campaignId);
    if (!atual || atual.restoreId !== restoreId) return false;
    barreiras.delete(campaignId);
    // A emissão pertence à finalização compartilhada, não à rota HTTP:
    // também precisa ocorrer quando a próxima requisição apenas retoma uma
    // restauração já commitada cuja primeira liberação falhou.
    if (modo === "sucesso") emitirCampanha(campaignId, "campanha:restaurada", { campaignId }, { skipAutosave: true });
    return true;
  } catch (e) {
    b.pendente = modo; // fail-closed: barreira permanece, recuperação retomável
    console.error(`[barreira] liberação falhou campanha=${campaignId} restore=${restoreId} modo=${modo}:`, e);
    return false;
  }
}

/**
 * Emissão privada centralizada (usuario:*): revalida a barreira e a
 * membership ATIVA de cada destinatário DEPOIS da consulta assíncrona
 * e emite sem nenhum await entre a validação final e o emit — um
 * destinatário revogado entre a montagem da lista e o envio não
 * recebe o conteúdo. `papeis`, quando informado, restringe ainda por
 * role atual (ex.: só "mestre").
 */
export async function emitirPrivadoCampanha(
  campaignId: string,
  userIds: string[],
  evento: string,
  payload: unknown,
  papeis?: string[],
): Promise<void> {
  if (barreiraRestauracaoAtiva(campaignId) || !io || !userIds.length) return;
  const db = getDb();
  const rows = await db
    .select({ userId: memberships.userId, role: memberships.role })
    .from(memberships)
    .where(and(
      eq(memberships.campaignId, campaignId),
      eq(memberships.status, "ativo"),
      inArray(memberships.userId, [...new Set(userIds)]),
    ));
  const ok = new Set(rows.filter((r) => !papeis || papeis.includes(r.role)).map((r) => r.userId));
  // validação FINAL imediatamente antes do emit — sem await adiante
  if (barreiraRestauracaoAtiva(campaignId)) return;
  for (const uid of userIds) {
    if (ok.has(uid)) io.to(`usuario:${uid}`).emit(evento, payload);
  }
}

// ---------- gancho determinístico de teste (somente NODE_ENV=test) ----------
// Se MESTRE_PAUSA_FLAG aponta para um arquivo existente E o payload
// contém MESTRE_PAUSA_MATCH, o handler pausa até o arquivo-servo
// MESTRE_PAUSA_FLAG.pausado aparecer; o teste apaga o flag para
// liberar. Inerte em produção (guarda dupla de ambiente).
export async function pausaTesteEmit(marcador: string): Promise<void> {
  if (process.env.NODE_ENV !== "test") return;
  const flag = process.env.MESTRE_PAUSA_FLAG;
  const match = process.env.MESTRE_PAUSA_MATCH;
  if (!flag) return;
  const fs = await import("node:fs");
  if (!fs.existsSync(flag)) return;
  // o conteúdo do flag também é um marcador válido (ex.: campaignId)
  const conteudo = fs.readFileSync(flag, "utf8").trim();
  if (!(match && marcador.includes(match)) && !(conteudo && marcador.includes(conteudo))) return;
  fs.writeFileSync(`${flag}.pausado`, String(Date.now()));
  const limite = Date.now() + 20000;
  while (fs.existsSync(flag) && Date.now() < limite) {
    await new Promise((r) => setTimeout(r, 50));
  }
}

/**
 * Remove o usuário de todas as rooms de uma campanha (campanha + sessões de
 * mesa), sem desconectar o socket — assim outras campanhas do mesmo usuário
 * no mesmo socket não são afetadas. Após a expulsão, `entrar-campanha` e
 * `mesa:entrar` rejeitam a entrada porque exigem membership ativa. A room
 * privada `usuario:${userId}` é preservada justamente para que a
 * notificação de revogação ainda chegue ao cliente.
 */
export async function expulsarMembroDaCampanha(campaignId: string, userId: string, sessoesExtras: string[] = []) {
  if (!io) return;
  const db = getDb();
  const sessoes = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(eq(sessions.campaignId, campaignId));
  // união: sessões que ainda existem no banco + IDs capturados ANTES de
  // uma restauração (salas antigas que já não constam mais no banco)
  const ids = new Set([...sessoes.map((s) => s.id), ...sessoesExtras]);
  const rooms = [`campanha:${campaignId}`, ...[...ids].map((id) => `sessao:${id}`)];
  for (const socket of io.sockets.sockets.values()) {
    const u = socket.data.usuario as { id?: string } | undefined;
    if (u?.id !== userId) continue;
    for (const room of rooms) socket.leave(room);
  }
}

/**
 * Fan-out de conteúdo da Internet diegética (#351/#350 — contrato §6).
 * ZERO rooms de conteúdo: a cada emissão, os participantes ATIVOS são
 * relidos do banco, cada conta resolve personagem→membership→userId e
 * `contaAutorizadaPara` é reexecutada POR DESTINATÁRIO na hora da entrega.
 * Rebaixamento/remoção/bloqueio corta a próxima entrega por construção —
 * nunca depende de `leave` best-effort de room.
 *
 * Payload SEMPRE carrega `conversaId` + `contaId` (a conta destinatária)
 * para o cliente rotear quando o mesmo userId tem mais de uma conta na
 * conversa. Dedup por (userId, contaId): a mesma pessoa com dois
 * personagens participantes recebe um evento por conta — não é duplicata,
 * é roteamento distinto.
 */
export async function emitirInternetConversa(
  conversaId: string,
  evento: string,
  dados: Record<string, unknown>,
  autorContaId?: string,
): Promise<void> {
  const instancia = io;
  if (!instancia) return;
  try {
    const db = getDb();
    const [conversa] = await db.select({ campaignId: internetConversations.campaignId })
      .from(internetConversations)
      .where(eq(internetConversations.id, conversaId))
      .limit(1);
    if (!conversa) return;
    const campaignId = conversa.campaignId;
    agendarAutosave(campaignId);
    if (barreiraRestauracaoAtiva(campaignId)) return;

    // P3 par-a-par: contas com aresta `bloqueado` contra o autor (qualquer
    // direção) não recebem o evento — em grupo os demais seguem recebendo.
    // Eventos "agora" são sempre posteriores ao marco do bloqueio.
    let bloqueados: Set<string> | null = null;
    if (autorContaId) {
      const mapa = await bloqueiosEntreContas(campaignId, [autorContaId]);
      bloqueados = new Set(mapa.get(autorContaId)?.keys() ?? []);
    }

    // resolve conta → personagem → membership → userId (dono atual do
    // personagem). A revalidação completa acontece por destinatário.
    const partes = await db.select({
      contaId: internetParticipantes.contaId,
      userId: memberships.userId,
    })
      .from(internetParticipantes)
      .innerJoin(internetAccounts, eq(internetParticipantes.contaId, internetAccounts.id))
      .innerJoin(characters, eq(internetAccounts.characterId, characters.id))
      .innerJoin(memberships, eq(characters.membershipId, memberships.id))
      .where(and(
        eq(internetParticipantes.conversaId, conversaId),
        eq(internetParticipantes.status, "ativo"),
      ));
    // dedup (userId, contaId) via helper puro testável — mesma pessoa com
    // duas contas na conversa recebe um evento por conta (roteamento).
    for (const parte of selecionarDestinatariosInternet(partes)) {
      if (barreiraRestauracaoAtiva(campaignId)) return;
      if (bloqueados?.has(parte.contaId)) continue; // par bloqueado (P3)
      // revalidação completa por destinatário na hora da entrega —
      // titularidade atual, membership ativa, conta ativa, personagem
      // não arquivado e gate cumulativo. Sem bypass de mestre.
      const auth = await contaAutorizadaPara(parte.contaId, parte.userId);
      if (barreiraRestauracaoAtiva(campaignId)) return;
      if (!auth) continue; // revogado/bloqueado/inelegível: não recebe
      instancia.to(`usuario:${parte.userId}`).emit(evento, {
        ...(typeof dados === "object" && dados !== null ? dados : {}),
        conversaId,
        contaId: parte.contaId,
      });
    }
  } catch (e) {
    console.error("[internet] falha no fan-out de conversa:", e);
  }
}
