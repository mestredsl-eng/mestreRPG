import { useCallback, useEffect, useRef, useState } from "react";
import { getSocket } from "./socket";
import { api, type PersonagemResumo } from "./api";
import { apiSangue, ApiErrorSangue, EVENTO_SANGUE_ATUALIZADO, notificarSangueAtualizado, type DetalheSangueAtualizado, type SangueLeitura } from "./api-sangue";

/**
 * Pontos de Sangue integrados à ficha (Issue #186 — correção .9).
 *
 * Substitui o antigo painel independente: sem cartão próprio, sem
 * segundo seletor de Poderes e sem fluxo paralelo de ativação — o
 * consumo acontece no uso normal do Poder (D10 na Mesa/ficha), que já
 * debita o custo configurado uma única vez no servidor.
 *
 * Leitura via `GET /characters/:id/sangue` (R7.1); mutações via
 * Socket.IO R6.3 (#230):
 *  - dono da ficha: `sangue:recuperar` (requestId UUID) — ação
 *    efetiva vem do servidor (Descansar/Alimentar-se conforme a
 *    natureza configurada na campanha); ao alimentar, seleciona um
 *    doador visível da mesma campanha e envia somente seu ID;
 *  - mestre ativo: `sangue:ajustar` (delta+motivo+requestId UUID)
 *    e `sangue:reconciliar-capacidade` (motivo).
 * O cliente NUNCA envia custo, ação, quantidade, capacidade,
 * natureza ou categoria do doador — o servidor resolve tudo e o ACK
 * devolve códigos estáveis. `personagens:atualizados` pós-commit já
 * dispara a releitura (socket existente, sem evento novo).
 *
 * 403/404 → widget some (não-dono, espectador, ficha alheia).
 * Respostas HTTP obsoletas são descartadas por geração.
 */

interface AckSangue {
  ok?: boolean;
  replay?: boolean;
  codigo?: string;
  erro?: string;
  estado?: { saldo?: number; capacidade?: number };
}

const ROTULO_ESTADO: Record<string, string> = {
  desabilitado: "Pontos de Sangue desabilitados nesta campanha.",
  indisponivel: "Ficha sem versão disponível para calcular a capacidade de Sangue.",
  capacidade_indisponivel: "Capacidade de Sangue indisponível nesta ficha.",
  ledger_invalido: "Registro de Sangue inválido — saldo não exibido por segurança.",
};

const ROTULO_ACAO = { descansar: "Descansar", alimentar: "Alimentar-se" } as const;

export default function PainelSangue({ characterId, ehMestre = false }: { characterId: string; ehMestre?: boolean }) {
  const [sangue, setSangue] = useState<SangueLeitura | null>(null);
  // Personagem dono do `sangue` exibido: impede que a troca de ficha
  // mostre saldo do personagem anterior enquanto a nova leitura
  // não chega (stale-while-revalidate só vale para o MESMO id).
  const [dadoDe, setDadoDe] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [semAcesso, setSemAcesso] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  // Contexto do personagem para permissões de UI (o servidor revalida
  // tudo — isto só decide QUAIS controles renderizar).
  const [ehEu, setEhEu] = useState(false);
  // Ações R6.3
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [msgAcao, setMsgAcao] = useState<{ tipo: "ok" | "erro"; texto: string } | null>(null);
  const [campanhaId, setCampanhaId] = useState<string | null>(null);
  const [buscaDoador, setBuscaDoador] = useState("");
  const [doadorId, setDoadorId] = useState("");
  const [doadores, setDoadores] = useState<PersonagemResumo[]>([]);
  const [buscandoDoadores, setBuscandoDoadores] = useState(false);
  const [deltaAjuste, setDeltaAjuste] = useState("");
  const [motivoAjuste, setMotivoAjuste] = useState("");
  const [motivoReconciliar, setMotivoReconciliar] = useState("");
  // Geração da carga: resposta de um characterId anterior que chegue
  // DEPOIS da troca é descartada — nunca sobrescreve o estado atual.
  const geracao = useRef(0);
  // requestId UUID por INTENÇÃO completa (evento + characterId +
  // payload normalizado) — recuperar:/ajustar: idempotentes no
  // servidor (#230). Retry da MESMA intenção reutiliza o UUID;
  // payload diferente gera UUID novo; somente ACK ok limpa a
  // intenção (timeout/erro ambíguo preserva para o retry).
  const reqIdRef = useRef<{ chave: string; id: string } | null>(null);

  const carregar = useCallback(async () => {
    const g = ++geracao.current;
    setCarregando(true);
    try {
      const [r, det] = await Promise.all([
        apiSangue.obter(characterId),
        api.obterPersonagem(characterId).catch(() => null),
      ]);
      if (g !== geracao.current) return; // resposta obsoleta
      setSemAcesso(false);
      setErro(null);
      // ehEu do GET /characters/:id não distingue dono de mestre (o
      // backend devolve ehDono=true para qualquer leitor autorizado).
      // A lista da campanha tem ehEu real (membership.userId === eu)
      // — uso ela como fonte de posse; falha → fail-closed (sem
      // controles de dono; o socket revalida de qualquer forma).
      const cid = det?.personagem?.campaignId;
      setCampanhaId(cid ?? null);
      let ehDono = false;
      if (cid) {
        const lista = await api.listarPersonagens(cid).catch(() => null);
        // Guarda de geração IMEDIATA após o await: sem ela, a posse de
        // A poderia ser gravada no estado de B numa troca de ficha.
        if (g !== geracao.current) return;
        ehDono = lista?.personagens?.some((p) => p.id === characterId && p.ehEu === true) === true;
      }
      setEhEu(ehDono);
      // Publica saldo e posse na MESMA batida: os controles de dono
      // (ehEu) nunca aparecem um render antes dos dados que autorizam.
      setSangue(r);
      setDadoDe(characterId);
    } catch (e) {
      if (g !== geracao.current) return; // resposta obsoleta
      if (e instanceof ApiErrorSangue && (e.status === 403 || e.status === 404)) {
        setSemAcesso(true);
        setSangue(null);
        setDadoDe(null);
        setErro(null);
      } else {
        setErro(e instanceof Error ? e.message : "Falha ao carregar Sangue");
      }
    } finally {
      if (g === geracao.current) setCarregando(false);
    }
  }, [characterId]);

  useEffect(() => { void carregar(); }, [carregar]);

  useEffect(() => {
    // Troca de ficha invalida busca e campanha anteriores antes de novo
    // carregamento; uma resposta obsoleta nunca deixa o botão preso.
    setCampanhaId(null);
    setBuscaDoador("");
    setDoadorId("");
    setDoadores([]);
    setBuscandoDoadores(false);
    setMsgAcao(null);
  }, [characterId]);

  const buscarDoadores = useCallback(async () => {
    const termo = buscaDoador.trim();
    if (!campanhaId || termo.length < 2) {
      setMsgAcao({ tipo: "erro", texto: "Informe ao menos 2 letras para buscar uma criatura doadora." });
      return;
    }
    const g = geracao.current;
    setBuscandoDoadores(true);
    setDoadorId("");
    setDoadores([]);
    setMsgAcao(null);
    try {
      const resultado = await api.listarPersonagens(campanhaId, false, { q: termo, limite: 20 });
      if (g !== geracao.current) return;
      const encontrados = resultado.personagens.filter((p) => p.id !== characterId && p.status !== "arquivado");
      setDoadores(encontrados);
      if (encontrados.length === 0) {
        setMsgAcao({ tipo: "erro", texto: "Nenhuma criatura visível encontrada com esse nome." });
      }
    } catch (e) {
      if (g === geracao.current) {
        setMsgAcao({ tipo: "erro", texto: e instanceof Error ? e.message : "Falha ao buscar criaturas doadoras." });
      }
    } finally {
      if (g === geracao.current) setBuscandoDoadores(false);
    }
  }, [buscaDoador, campanhaId, characterId]);

  // Saldo confirmado pelo ACK (ativação de Poder na ficha): aplica o
  // valor imediatamente — é dado do servidor, não otimista. A
  // releitura por personagens:atualizados continua como autoridade.
  useEffect(() => {
    const aoSangue = (e: Event) => {
      const d = (e as CustomEvent<DetalheSangueAtualizado>).detail;
      if (d?.characterId !== characterId || typeof d?.saldo !== "number") return;
      setSangue((prev) => (prev ? { ...prev, saldo: d.saldo } : prev));
    };
    window.addEventListener(EVENTO_SANGUE_ATUALIZADO, aoSangue);
    return () => window.removeEventListener(EVENTO_SANGUE_ATUALIZADO, aoSangue);
  }, [characterId]);

  // Tempo real: mutações do personagem emitem personagens:atualizados.
  useEffect(() => {
    const socket = getSocket();
    const aoMudar = (d: { characterId?: string } | undefined) => {
      if (d?.characterId === characterId) void carregar();
    };
    socket.on("personagens:atualizados", aoMudar);
    return () => { socket.off("personagens:atualizados", aoMudar); };
  }, [characterId, carregar]);

  /** Emite evento R6.3 com ACK — requestId UUID estável por intenção.
   *  `chaveIntencao` identifica a intenção completa (evento+payload
   *  normalizado): mesma chave → mesmo UUID; chave nova → UUID novo. */
  const emitir = useCallback((evento: string, payload: Record<string, unknown>, comRequestId: boolean, chaveIntencao?: string): Promise<AckSangue> => {
    return new Promise((resolve) => {
      const socket = getSocket();
      let reqId: string | undefined;
      if (comRequestId && chaveIntencao) {
        if (reqIdRef.current?.chave !== chaveIntencao) {
          reqIdRef.current = { chave: chaveIntencao, id: crypto.randomUUID() };
        }
        reqId = reqIdRef.current.id;
      }
      const timer = window.setTimeout(() => resolve({ ok: false, codigo: "timeout", erro: "Sem resposta do servidor" }), 15000);
      socket.emit(evento, { ...payload, ...(reqId ? { requestId: reqId } : {}) }, (ack: AckSangue) => {
        window.clearTimeout(timer);
        resolve(ack ?? { ok: false, codigo: "erro_interno", erro: "ACK vazio" });
      });
    });
  }, []);

  const executar = useCallback(async (chave: string, evento: string, payload: Record<string, unknown>, comRequestId: boolean, okMsg: string) => {
    if (ocupado) return;
    setOcupado(chave);
    setMsgAcao(null);
    const payloadFull = { characterId, ...payload };
    // Payload já chega normalizado pelos call sites (delta numérico,
    // motivo trim); a chave cobre evento+characterId+payload —
    // intenção idêntica reutiliza o UUID mesmo após edições
    // intermediárias que voltaram ao mesmo valor.
    const chaveIntencao = comRequestId ? `${evento}|${JSON.stringify(payloadFull)}` : undefined;
    const ack = await emitir(evento, payloadFull, comRequestId, chaveIntencao);
    if (ack.ok) {
      reqIdRef.current = null; // operação concluída — próxima é nova
      setMsgAcao({ tipo: "ok", texto: ack.replay ? `${okMsg} (repetição já processada)` : okMsg });
      // Saldo do ACK é confirmado pelo servidor — reflete já, sem
      // esperar a releitura; carregar() abaixo segue autoridade final.
      const saldoAck = ack.estado?.saldo;
      if (typeof saldoAck === "number") {
        setSangue((prev) => (prev ? { ...prev, saldo: saldoAck } : prev));
        notificarSangueAtualizado({ characterId, saldo: saldoAck });
      }
      void carregar();
    } else {
      setMsgAcao({ tipo: "erro", texto: ack.erro ?? `Falha (${ack.codigo ?? "erro"})` });
    }
    setOcupado(null);
  }, [ocupado, emitir, characterId, carregar]);

  if (semAcesso) return null;

  const podeUsar = !!sangue && sangue.estado === "ok" && sangue.utilizavel === true;
  const acoesDisponiveis = podeUsar && ehEu;

  return (
    <div className="painel-sangue-leitura">
      {carregando && !(sangue && dadoDe === characterId) && <p className="meta" role="status">Carregando…</p>}
      {carregando && sangue && dadoDe === characterId && <p className="meta" role="status">Atualizando…</p>}
      {erro && <p className="ficha-aviso" role="alert">{erro}</p>}
      {msgAcao && (
        <p className={msgAcao.tipo === "ok" ? "sucesso" : "ficha-aviso"} role={msgAcao.tipo === "ok" ? "status" : "alert"}>
          {msgAcao.texto}
        </p>
      )}
      {!erro && sangue && dadoDe === characterId && (
        <>
          {sangue.estado === "ok" || (sangue.utilizavel && sangue.saldo !== null) ? (
            <div className="grade-2">
              <div>
                <p className="meta">Saldo de Sangue</p>
                <p className="progresso-saldo">
                  <strong>{sangue.saldo}</strong>
                  {sangue.capacidadeMax !== null && <span className="meta"> / {sangue.capacidadeMax}</span>}
                </p>
              </div>
              <div>
                <p className="meta">Capacidade máxima</p>
                <p className="progresso-saldo"><strong>{sangue.capacidadeMax ?? "—"}</strong></p>
              </div>
            </div>
          ) : (
            <p className="meta">{ROTULO_ESTADO[sangue.estado] ?? "Estado de Sangue indisponível."}</p>
          )}

          {sangue.natureza && (
            <p className="meta">
              Natureza: <strong>{sangue.natureza.rotulo}</strong>
              {!sangue.natureza.conhecida && " (não reconhecida pela campanha)"}
              {sangue.natureza.metaHumanoComPoder && " · meta-humano com poder"}
            </p>
          )}

          {/* Ação de recuperação só quando o estado é utilizável de
              fato — o GET pode devolver acaoRecuperacao mesmo com
              ledger inválido/capacidade indisponível (config isolada
              válida); anunciar ação indisponível seria enganoso. */}
          {sangue.estado === "ok" && sangue.utilizavel === true && sangue.acaoRecuperacao && (
            <p className="meta">
              Ação de recuperação disponível: <strong>{ROTULO_ACAO[sangue.acaoRecuperacao.acao]}</strong>
              {" "}(+{sangue.acaoRecuperacao.quantidade} de Sangue)
            </p>
          )}

          {/* ---------- Ação do DONO (R6.3: recuperar) ----------
              O consumo de Sangue por Poder NÃO aparece aqui: ocorre
              no fluxo normal do Poder (D10 na ficha/Mesa), que já
              debita o custo configurado uma única vez no servidor. */}
          {acoesDisponiveis && sangue.acaoRecuperacao && (
            <div className="coluna" style={{ gap: "0.4rem", marginTop: "0.5rem" }}>
              {sangue.acaoRecuperacao.acao === "alimentar" && (
                <div className="linha" role="group" aria-label="Origem do sangue" style={{ flexWrap: "wrap" }}>
                  <input
                    type="search"
                    value={buscaDoador}
                    onChange={(e) => {
                      setBuscaDoador(e.target.value);
                      setDoadorId("");
                      setDoadores([]);
                    }}
                    aria-label="Buscar criatura doadora"
                    placeholder="Nome da criatura doadora"
                    style={{ flex: "1 1 12em", minWidth: "10em" }}
                  />
                  <button
                    type="button" className="mini secundario"
                    disabled={ocupado !== null || buscandoDoadores || buscaDoador.trim().length < 2 || !campanhaId}
                    onClick={() => void buscarDoadores()}
                  >
                    {buscandoDoadores ? "Buscando…" : "Buscar doador"}
                  </button>
                  {doadores.length > 0 && (
                    <select
                      value={doadorId}
                      onChange={(e) => setDoadorId(e.target.value)}
                      aria-label="Selecionar criatura doadora"
                      disabled={ocupado !== null}
                      style={{ flex: "1 1 100%", minWidth: "12em" }}
                    >
                      <option value="">Selecione a criatura que forneceu o sangue</option>
                      {doadores.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} · {p.isNpc ? "NPC" : (p.displayName ?? p.dono ?? "Jogador")}
                        </option>
                      ))}
                    </select>
                  )}
                  <small className="meta">A espécie do doador é conferida pelo servidor; Vampiros não podem fornecer sangue para este despertar.</small>
                </div>
              )}
              <div className="linha" role="group" aria-label="Ações de Sangue" style={{ flexWrap: "wrap" }}>
                <button
                  type="button" className="mini"
                  disabled={ocupado !== null || (sangue.acaoRecuperacao.acao === "alimentar" && !doadorId)}
                  onClick={() => {
                    const payload = sangue.acaoRecuperacao?.acao === "alimentar"
                      ? { doadorCharacterId: doadorId }
                      : {};
                    void executar("recuperar", "sangue:recuperar", payload, true, "Recuperação realizada");
                  }}
                >
                  {ocupado === "recuperar" ? "Recuperando…" : `${ROTULO_ACAO[sangue.acaoRecuperacao.acao]} (+${sangue.acaoRecuperacao.quantidade})`}
                </button>
              </div>
            </div>
          )}

          {/* ---------- Ações do MESTRE (R6.3: ajustar/reconciliar) ---------- */}
          {ehMestre && sangue.habilitado && (
            <details className="painel-sangue-mestre" style={{ marginTop: "0.5rem" }}>
              <summary className="meta">Ações do mestre</summary>
              <div className="linha" style={{ flexWrap: "wrap", marginTop: "0.35rem" }}>
                <input
                  type="number" step="1" value={deltaAjuste}
                  onChange={(e) => setDeltaAjuste(e.target.value)}
                  aria-label="Delta de Sangue (positivo ou negativo)"
                  placeholder="Δ saldo" style={{ width: "7em" }}
                />
                <input
                  type="text" value={motivoAjuste}
                  onChange={(e) => setMotivoAjuste(e.target.value)}
                  aria-label="Motivo do ajuste de Sangue"
                  placeholder="Motivo (obrigatório)" style={{ flex: "1 1 10em", minWidth: "8em" }}
                />
                <button
                  type="button" className="mini" disabled={ocupado !== null}
                  onClick={() => {
                    const delta = Number(deltaAjuste);
                    if (!Number.isFinite(delta) || delta === 0 || !motivoAjuste.trim()) {
                      setMsgAcao({ tipo: "erro", texto: "Informe um delta ≠ 0 e um motivo." });
                      return;
                    }
                    void executar("ajustar", "sangue:ajustar", { delta, motivo: motivoAjuste.trim() }, true, "Saldo ajustado");
                  }}
                >
                  {ocupado === "ajustar" ? "Ajustando…" : "Ajustar saldo"}
                </button>
              </div>
              <div className="linha" style={{ flexWrap: "wrap", marginTop: "0.35rem" }}>
                <input
                  type="text" value={motivoReconciliar}
                  onChange={(e) => setMotivoReconciliar(e.target.value)}
                  aria-label="Motivo da reconciliação de capacidade"
                  placeholder="Motivo da reconciliação (obrigatório)" style={{ flex: "1 1 10em", minWidth: "8em" }}
                />
                <button
                  type="button" className="mini secundario" disabled={ocupado !== null}
                  onClick={() => {
                    if (!motivoReconciliar.trim()) {
                      setMsgAcao({ tipo: "erro", texto: "Informe o motivo da reconciliação." });
                      return;
                    }
                    void executar("reconciliar", "sangue:reconciliar-capacidade", { motivo: motivoReconciliar.trim() }, false, "Capacidade reconciliada");
                  }}
                >
                  {ocupado === "reconciliar" ? "Reconciliando…" : "Reconciliar capacidade"}
                </button>
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );
}
