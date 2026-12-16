import { useCallback, useEffect, useRef, useState } from "react";
import { ModalConfirmar } from "../Modal";
import { api, type CampanhaResumo, type EstadoAtualCampanha, type HistoricoSessao, type Restauracao, type Sessao, type Snapshot } from "../api";
import { useSincronizacaoCampanha, registrarSyncOk } from "../useSincronizacao";
import { resumirRolagemHistorico } from "../lib/rolagensHistorico";

const KIND_SNAPSHOT: Record<string, string> = { manual: "Manual", automatico: "Automático", pre_restauracao: "Pré-restauração" };
const OUTCOME_LABEL: Record<string, string> = {
  // canônicos D10 (#411)
  erro_critico: "Erro crítico", erro: "Erro", acerto: "Acerto", acerto_critico: "Acerto crítico",
  // legados (somente leitura)
  sucesso: "Sucesso", parcial: "Parcial", falha: "Falha", falha_critica: "Falha crítica",
};

function fmtDuracao(ms: number | null) {
  if (ms == null) return "—";
  const min = Math.floor(ms / 60000);
  const h = Math.floor(min / 60);
  return h > 0 ? `${h}h${String(min % 60).padStart(2, "0")}min` : `${min}min`;
}

export default function Historico({ campaignId, campanha, aoAtualizar }: { campaignId: string; campanha: CampanhaResumo; aoAtualizar: () => void }) {
  const souMestre = campanha.meuPapel === "mestre";
  const [sessoes, setSessoes] = useState<Sessao[]>([]);
  const [sessoesOffset, setSessoesOffset] = useState(0);
  const [sessoesTemMais, setSessoesTemMais] = useState(false);
  const [sessoesEncerradasTotal, setSessoesEncerradasTotal] = useState(0);
  const [ultimaEncerrada, setUltimaEncerrada] = useState<
    Pick<Sessao, "id" | "number" | "name" | "startedAt"> | null
  >(null);
  const [carregandoSessoesMais, setCarregandoSessoesMais] = useState(false);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [snapshotsOffset, setSnapshotsOffset] = useState(0);
  const [snapshotsTemMais, setSnapshotsTemMais] = useState(false);
  const [carregandoSnapshotsMais, setCarregandoSnapshotsMais] = useState(false);
  const [restauracoes, setRestauracoes] = useState<Restauracao[]>([]);
  const [estado, setEstado] = useState<EstadoAtualCampanha | null>(null);
  const [historicos, setHistoricos] = useState<Record<string, HistoricoSessao>>({});
  const [carregandoMaisHistorico, setCarregandoMaisHistorico] = useState<Record<string, boolean>>({});
  const [resumoEdit, setResumoEdit] = useState(campanha.summary ?? "");
  const [descSnap, setDescSnap] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [confirmando, setConfirmando] = useState<Snapshot | null>(null);
  const [ocupado, setOcupado] = useState(false);

  // Geração da carga: respostas antigas não sobrescrevem o estado atual.
  const geracao = useRef(0);
  const contextoAnteriorRef = useRef({ campaignId, souMestre });
  // Ref atualizada durante render para fechar a janela entre mudança de props e useEffect.
  const contextoAtualRef = useRef({ campaignId, souMestre });
  contextoAtualRef.current = { campaignId, souMestre };
  const carregar = useCallback(async () => {
    const g = ++geracao.current;
    const contextoMudou = contextoAnteriorRef.current.campaignId !== campaignId
      || contextoAnteriorRef.current.souMestre !== souMestre;
    contextoAnteriorRef.current = { campaignId, souMestre };
    if (contextoMudou) {
      // Não mostre sessões/snapshots da campanha anterior enquanto a nova
      // consulta está em andamento; remove também detalhes/modal privilegiado.
      setSessoes([]);
      setSnapshots([]);
      setRestauracoes([]);
      setEstado(null);
      setSessoesEncerradasTotal(0);
      setUltimaEncerrada(null);
      setHistoricos({});
      setConfirmando(null);
      setDescSnap("");
      setErro(null);
      setMsg(null);
      setOcupado(false);
    }
    setCarregandoSessoesMais(false);
    setCarregandoSnapshotsMais(false);
    setSessoesOffset(0);
    setSessoesTemMais(false);
    setSnapshotsOffset(0);
    setSnapshotsTemMais(false);
    try {
      const { sessoes: s, paginacao: pagSessoes } = await api.listarSessoesPagina(campaignId, { limite: 50, offset: 0 });
      if (g !== geracao.current) return;
      setSessoes(s);
      setSessoesOffset(pagSessoes.offset + s.length);
      setSessoesTemMais(pagSessoes.temMais);
      setSessoesEncerradasTotal(pagSessoes.encerradas);
      setUltimaEncerrada(pagSessoes.ultimaEncerrada);
      if (souMestre) {
        const [sn, est, rests] = await Promise.all([
          api.listarSnapshotsPagina(campaignId, { limite: 50, offset: 0 }),
          api.estadoCampanha(campaignId),
          api.listarRestauracoes(campaignId),
        ]);
        if (g !== geracao.current) return;
        setSnapshots(sn.snapshots);
        setSnapshotsOffset(sn.paginacao.offset + sn.snapshots.length);
        setSnapshotsTemMais(sn.paginacao.temMais);
        setEstado(est);
        setRestauracoes(rests.restauracoes);
      }
      setErro(null);
      registrarSyncOk(campaignId, "historico");
    } catch (e) { if (g === geracao.current) setErro(e instanceof Error ? e.message : "Erro ao carregar"); }
  }, [campaignId, souMestre]);

  useEffect(() => {
    setHistoricos({});
    setCarregandoMaisHistorico({});
    void carregar();
    setResumoEdit(campanha.summary ?? "");
  }, [carregar, campanha.summary]);

  // Issue #67: sessão criada/encerrada, novo snapshot e restauração da
  // campanha invalidam as listas. Histórico já aberto de uma sessão é
  // descartado para forçar nova leitura (visibilidade reaplicada no GET).
  // O debounce do hook conserva só o último payload — não dá para confiar
  // no sessionId para invalidação seletiva, então qualquer evento de sessão
  // descarta todos os históricos abertos (são poucos e recarregam sob demanda).
  useSincronizacaoCampanha(["sessao:atualizada", "snapshots:atualizados", "campanha:restaurada"], (evento) => {
    setHistoricos({});
    setCarregandoMaisHistorico({});
    if (evento === "campanha:restaurada") aoAtualizar();
    void carregar();
  });

  const carregarMaisSessoes = async () => {
    if (!sessoesTemMais || carregandoSessoesMais) return;
    const g = geracao.current;
    setCarregandoSessoesMais(true);
    try {
      const resposta = await api.listarSessoesPagina(campaignId, { limite: 50, offset: sessoesOffset });
      if (g !== geracao.current) return;
      setSessoes((atuais) => {
        const idsExistentes = new Set(atuais.map((sessao) => sessao.id));
        return [...atuais, ...resposta.sessoes.filter((sessao) => !idsExistentes.has(sessao.id))];
      });
      setSessoesOffset(resposta.paginacao.offset + resposta.sessoes.length);
      setSessoesTemMais(resposta.paginacao.temMais);
      setSessoesEncerradasTotal(resposta.paginacao.encerradas);
      setUltimaEncerrada(resposta.paginacao.ultimaEncerrada);
    } catch (e) {
      if (g === geracao.current) setErro(e instanceof Error ? e.message : "Erro ao carregar mais sessões");
    } finally {
      if (g === geracao.current) setCarregandoSessoesMais(false);
    }
  };

  const carregarMaisSnapshots = async () => {
    if (!souMestre || !snapshotsTemMais || carregandoSnapshotsMais) return;
    const g = geracao.current;
    setCarregandoSnapshotsMais(true);
    try {
      const resposta = await api.listarSnapshotsPagina(campaignId, { limite: 50, offset: snapshotsOffset });
      if (g !== geracao.current) return;
      setSnapshots((atuais) => {
        const idsExistentes = new Set(atuais.map((snapshot) => snapshot.id));
        return [...atuais, ...resposta.snapshots.filter((snapshot) => !idsExistentes.has(snapshot.id))];
      });
      setSnapshotsOffset(resposta.paginacao.offset + resposta.snapshots.length);
      setSnapshotsTemMais(resposta.paginacao.temMais);
    } catch (e) {
      if (g === geracao.current) setErro(e instanceof Error ? e.message : "Erro ao carregar mais snapshots");
    } finally {
      if (g === geracao.current) setCarregandoSnapshotsMais(false);
    }
  };

  const abrirHistorico = async (sid: string) => {
    if (historicos[sid]) return;
    const contexto = contextoAtualRef.current;
    // Callback antigo não pode iniciar consulta para campanha/papel anterior.
    if (contexto.campaignId !== campaignId || contexto.souMestre !== souMestre) return;
    const g = geracao.current;
    const contextoVigente = () => g === geracao.current
      && contextoAtualRef.current.campaignId === contexto.campaignId
      && contextoAtualRef.current.souMestre === contexto.souMestre;
    try {
      const h = await api.historicoSessao(campaignId, sid, { limite: 100 });
      if (!contextoVigente()) return;
      setHistoricos((p) => ({ ...p, [sid]: h }));
    } catch (e) {
      if (contextoVigente()) setErro(e instanceof Error ? e.message : "Erro ao carregar histórico");
    }
  };

  type ColecaoHistorico = "eventos" | "testes" | "rolagens" | "alteracoes";
  const carregarMaisHistorico = async (sid: string, colecao: ColecaoHistorico) => {
    const atual = historicos[sid];
    const pagina = atual?.paginacao?.[colecao];
    const chave = `${sid}:${colecao}`;
    if (!atual || !pagina?.temMais || carregandoMaisHistorico[chave]) return;
    const g = geracao.current;
    setCarregandoMaisHistorico((estado) => ({ ...estado, [chave]: true }));
    try {
      // O cursor é a posição consumida no SQLite, não o total de IDs únicos
      // mesclados na UI. Com inserções concorrentes, páginas OFFSET podem
      // sobrepor um registro; a deduplicação não pode fazer o cursor recuar.
      const offset = pagina.offset + atual.paginacao!.limite;
      const opcoes = {
        limite: atual.paginacao!.limite,
        ...(colecao === "eventos" ? { eventosOffset: offset } : {}),
        ...(colecao === "testes" ? { testesOffset: offset } : {}),
        ...(colecao === "rolagens" ? { rolagensOffset: offset } : {}),
        ...(colecao === "alteracoes" ? { alteracoesOffset: offset } : {}),
      };
      const resposta = await api.historicoSessao(campaignId, sid, opcoes);
      if (g !== geracao.current) return;
      const semDuplicatas = <T extends { id: string }>(anteriores: T[], novos: T[]) => {
        const ids = new Set(anteriores.map((item) => item.id));
        return [...anteriores, ...novos.filter((item) => !ids.has(item.id))];
      };
      setHistoricos((estado) => {
        const base = estado[sid];
        if (!base) return estado;
        const participantesMap = new Map(base.participantes.map((p) => [p.id, p]));
        for (const participante of resposta.participantes) participantesMap.set(participante.id, participante);
        const paginacaoAtualizada = base.paginacao && resposta.paginacao
          ? { ...base.paginacao, [colecao]: resposta.paginacao[colecao] }
          : resposta.paginacao ?? base.paginacao;
        const comum = {
          ...base,
          participantes: [...participantesMap.values()],
          paginacao: paginacaoAtualizada,
        };
        switch (colecao) {
          case "eventos":
            return { ...estado, [sid]: { ...comum, eventos: semDuplicatas(base.eventos, resposta.eventos) } };
          case "testes":
            return { ...estado, [sid]: { ...comum, testes: semDuplicatas(base.testes, resposta.testes) } };
          case "rolagens":
            return { ...estado, [sid]: { ...comum, rolagens: semDuplicatas(base.rolagens, resposta.rolagens) } };
          case "alteracoes":
            return { ...estado, [sid]: { ...comum, alteracoes: semDuplicatas(base.alteracoes ?? [], resposta.alteracoes ?? []) } };
          default:
            return estado;
        }
      });
    } catch (e) {
      if (g === geracao.current) setErro(e instanceof Error ? e.message : "Erro ao carregar mais registros do histórico");
    } finally {
      if (g === geracao.current) {
        setCarregandoMaisHistorico((estado) => ({ ...estado, [chave]: false }));
      }
    }
  };

  const salvarResumo = async () => {
    try {
      await api.atualizarCampanha(campaignId, { summary: resumoEdit || null });
      setMsg("Resumo atualizado."); aoAtualizar();
      setTimeout(() => setMsg(null), 3000);
    } catch (e) { setErro(e instanceof Error ? e.message : "Erro ao salvar"); }
  };

  const criarSnap = async () => {
    try {
      await api.criarSnapshot(campaignId, descSnap || undefined);
      setDescSnap(""); await carregar(); setMsg("Ponto de recuperação criado.");
      setTimeout(() => setMsg(null), 3000);
    } catch (e) { setErro(e instanceof Error ? e.message : "Erro ao criar snapshot"); }
  };

  const exportar = async () => {
    try {
      const pacote = await api.exportarCampanha(campaignId);
      const blob = new Blob([JSON.stringify(pacote)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `campanha-${campanha.name ?? campaignId}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      setMsg("Campanha exportada.");
      setTimeout(() => setMsg(null), 3000);
    } catch (e) { setErro(e instanceof Error ? e.message : "Erro ao exportar"); }
  };

  const restaurar = async () => {
    if (!confirmando || ocupado) return;
    setOcupado(true);
    try {
      await api.restaurarSnapshot(campaignId, confirmando.id);
      setConfirmando(null);
      await carregar(); aoAtualizar();
      setMsg("Campanha restaurada. Um ponto automático foi salvo antes da restauração.");
      setTimeout(() => setMsg(null), 5000);
    } catch (e) { setErro(e instanceof Error ? e.message : "Erro ao restaurar"); }
    finally { setOcupado(false); }
  };

  const ultima = ultimaEncerrada ?? sessoes[0];

  return (
    <>
      {erro && <p className="erro">{erro}</p>}
      {msg && <p className="sucesso">{msg}</p>}

      <section className="cartao">
        <h3>Resumo da campanha</h3>
        <p><strong>Sessões realizadas:</strong> {sessoesEncerradasTotal}</p>
        <p><strong>Última sessão:</strong> {ultima ? `${ultima.name ?? `Sessão ${ultima.number}`} (${ultima.startedAt ? new Date(ultima.startedAt).toLocaleDateString("pt-BR") : "—"})` : "—"}</p>
        {souMestre ? (
          <>
            <textarea rows={5} value={resumoEdit} onChange={(e) => setResumoEdit(e.target.value)} placeholder="Resumo geral escrito pelo mestre…" />
            <button onClick={salvarResumo}>Salvar resumo</button>
          </>
        ) : (
          <p className="pre-wrap">{campanha.summary ?? "—"}</p>
        )}
      </section>

      <section className="cartao">
        <h3>Histórico de sessões</h3>
        <ul className="lista-anotacoes">
          {sessoes.map((s) => {
            const h = historicos[s.id];
            return (
              <li key={s.id}>
                <div className="linha">
                  <strong>{s.name ?? `Sessão ${s.number}`}</strong>
                  <span className="dica">{s.status} · {s.startedAt ? new Date(s.startedAt).toLocaleString("pt-BR") : "—"}</span>
                  <button className="secundario" onClick={() => abrirHistorico(s.id)}>Histórico</button>
                </div>
                {h && (
                  <div className="historico-sessao">
                    <p className="dica">Duração: {fmtDuracao(h.duracaoMs)} · {h.participantes.length} participante(s) carregado(s): {h.participantes.map((p) => p.displayName ?? p.username).join(", ") || "—"}</p>
                    {h.eventos.length > 0 && (
                      <div>
                        <ul>
                          {h.eventos.map((e) => (
                            <li key={e.id}><span className="dica">{new Date(e.createdAt).toLocaleTimeString("pt-BR")}</span> {e.content}</li>
                          ))}
                        </ul>
                        {h.paginacao?.eventos.temMais && (
                          <button className="secundario" disabled={carregandoMaisHistorico[`${s.id}:eventos`]} onClick={() => void carregarMaisHistorico(s.id, "eventos")}>
                            {carregandoMaisHistorico[`${s.id}:eventos`] ? "Carregando…" : `Carregar mais mensagens (${h.paginacao.eventos.total})`}
                          </button>
                        )}
                      </div>
                    )}
                    {h.testes.length > 0 && (
                      <div>
                        <p className="dica">{h.paginacao?.testes.total ?? h.testes.length} teste(s) realizado(s):</p>
                        <ul>
                          {h.testes.map((t) => {
                            const rotulo = (t.skillRef as { rotulo?: string } | null)?.rotulo ?? t.rotulo ?? "teste";
                            const lados = t.pool?.dadosLados ?? t.diceSides;
                            const positivos = t.pool?.positivos ?? t.diceCount;
                            const negativos = t.pool?.negativos ?? 0;
                            const pedidoPor = h.participantes.find((p) => p.id === t.requestedBy);
                            // Sucessos D10 vivem no roll vinculado (results.d10) —
                            // o registro do teste não carrega esse campo.
                            const d10Teste = t.d10 ?? (t.rollId ? h.rolagens.find((r) => r.id === t.rollId)?.results?.d10 : null) ?? null;
                            return (
                              <li key={t.id}>
                                <span className="dica">{new Date(t.createdAt).toLocaleTimeString("pt-BR")}</span>{" "}
                                <strong>{rotulo}</strong>
                                {lados === 10 && <span className="tag">D10</span>}{" "}
                                {positivos}d{lados}{negativos > 0 ? ` (−${negativos})` : ""}
                                {d10Teste ? ` · ${d10Teste.sucessos}/${d10Teste.lancados} sucessos` : ""}
                                {" · "}
                                {t.outcome
                                  ? <>{OUTCOME_LABEL[t.outcome] ?? t.outcome}{t.outcomeNote ? ` — ${t.outcomeNote}` : ""}</>
                                  : t.status === "pendente" ? "pendente" : t.status}
                                {pedidoPor ? <span className="dica"> · {pedidoPor.displayName ?? pedidoPor.username}</span> : null}
                              </li>
                            );
                          })}
                        </ul>
                        {h.paginacao?.testes.temMais && (
                          <button className="secundario" disabled={carregandoMaisHistorico[`${s.id}:testes`]} onClick={() => void carregarMaisHistorico(s.id, "testes")}>
                            {carregandoMaisHistorico[`${s.id}:testes`] ? "Carregando…" : `Carregar mais testes (${h.paginacao.testes.total})`}
                          </button>
                        )}
                      </div>
                    )}
                    {(() => {
                      // Rolagens já exibidas como teste (rollId) não se repetem aqui.
                      const rollIdsTestes = new Set(h.testes.map((t) => t.rollId).filter(Boolean) as string[]);
                      const rolagens = h.rolagens.filter((r) => !rollIdsTestes.has(r.id));
                      if (!rolagens.length) return h.rolagens.length > 0 ? null : <p className="dica">Nenhuma rolagem registrada.</p>;
                      return (
                        <div>
                          <p className="dica">{rolagens.length} rolagem(ns) registrada(s):</p>
                          <ul>
                            {rolagens.map((r) => {
                              // O HTTP devolve o formato persistido ({ sides, count }); o
                              // Socket.IO legado usa { lados, resultados }. O normalizador
                              // aceita ambos e mantém fallback para registros antigos.
                              const { descricao: descDados, valores } = resumirRolagemHistorico(
                                r.dice ?? [], r.results?.grupos ?? [],
                              );
                              const total = r.results?.total;
                              return (
                                <li key={r.id}>
                                  <span className="dica">{new Date(r.createdAt).toLocaleTimeString("pt-BR")}</span>{" "}
                                  <strong>{r.autor ? (r.autor.displayName ?? r.autor.username) : "—"}</strong>{" "}
                                  rolou {descDados}
                                  {total !== undefined ? ` → ${total}` : ""}
                                  {valores.length > 0 && valores.length <= 15 ? <span className="dica"> ({valores.join(", ")})</span> : null}
                                  {r.results?.d10 ? ` · D10: ${r.results.d10.sucessos}/${r.results.d10.lancados} sucessos` : ""}
                                  {r.results?.modo === "dano" ? " · dano" : ""}
                                  {r.visibility === "privada" ? " · privada" : ""}
                                  {r.reason ? <span className="dica"> · {r.reason}</span> : null}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      );
                    })()}
                    {h.paginacao?.rolagens.temMais && (
                      <button className="secundario" disabled={carregandoMaisHistorico[`${s.id}:rolagens`]} onClick={() => void carregarMaisHistorico(s.id, "rolagens")}>
                        {carregandoMaisHistorico[`${s.id}:rolagens`] ? "Carregando…" : `Carregar mais rolagens (${h.paginacao.rolagens.total})`}
                      </button>
                    )}
                    {(h.alteracoes?.length ?? 0) > 0 && (
                      <>
                        <p className="dica">{h.paginacao?.alteracoes.total ?? h.alteracoes!.length} alteração(ões) relevante(is): {h.alteracoes!.map((a) => a.action).join(", ")}</p>
                        {h.paginacao?.alteracoes.temMais && (
                          <button className="secundario" disabled={carregandoMaisHistorico[`${s.id}:alteracoes`]} onClick={() => void carregarMaisHistorico(s.id, "alteracoes")}>
                            {carregandoMaisHistorico[`${s.id}:alteracoes`] ? "Carregando…" : `Carregar mais alterações (${h.paginacao.alteracoes.total})`}
                          </button>
                        )}
                      </>
                    )}
                    {h.resumo && <p className="pre-wrap"><strong>Resumo:</strong> {h.resumo}</p>}
                  </div>
                )}
              </li>
            );
          })}
          {!sessoes.length && <li className="dica">Nenhuma sessão registrada.</li>}
        </ul>
        {sessoesTemMais && (
          <button className="secundario" disabled={carregandoSessoesMais} onClick={() => void carregarMaisSessoes()}>
            {carregandoSessoesMais ? "Carregando…" : "Carregar mais sessões"}
          </button>
        )}
      </section>

      {souMestre && estado && (
        <section className="cartao">
          <h3>Estado atual da campanha</h3>
          <p className="dica">
            Status: <strong>{estado.campanha?.status ?? "—"}</strong> ·
            Sessão ativa: {estado.sessaoAtiva ? `nº ${estado.sessaoAtiva.number} (${estado.sessaoAtiva.status})` : "nenhuma"} ·
            {" "}{estado.totais.personagens} personagem(ns) · {estado.totais.membrosAtivos} membro(s) · {estado.totais.mensagens} mensagem(ns)
          </p>
          <p className="dica">Último ponto de recuperação: {estado.ultimoPonto ? `${estado.ultimoPonto.description ?? KIND_SNAPSHOT[estado.ultimoPonto.kind] ?? estado.ultimoPonto.kind} (${new Date(estado.ultimoPonto.createdAt).toLocaleString("pt-BR")})` : "nenhum"}</p>
          <button className="secundario" onClick={exportar}>Exportar campanha (.json)</button>
        </section>
      )}

      {souMestre && (
        <section className="cartao">
          <h3>Recuperação e snapshots</h3>
          <div className="linha">
            <input placeholder="Nome do ponto de recuperação (opcional)" value={descSnap} onChange={(e) => setDescSnap(e.target.value)} />
            <button onClick={criarSnap}>Criar ponto de recuperação</button>
          </div>
          <p className="dica">Alterações recentes são salvas automaticamente em segundo plano (pontos "Automático").</p>
          <ul className="lista-anotacoes">
            {snapshots.map((s) => (
              <li key={s.id}>
                <div className="linha">
                  <strong>{s.description ?? "Sem descrição"}</strong>
                  <span className="dica">{KIND_SNAPSHOT[s.kind] ?? s.kind} · {new Date(s.createdAt).toLocaleString("pt-BR")} · {s.autor ? (s.autor.displayName ?? s.autor.username) : "—"}</span>
                  <button className="secundario" onClick={() => setConfirmando(s)}>Restaurar</button>
                </div>
              </li>
            ))}
            {!snapshots.length && <li className="dica">Nenhum ponto de recuperação criado.</li>}
          </ul>
          {snapshotsTemMais && (
            <button className="secundario" disabled={carregandoSnapshotsMais} onClick={() => void carregarMaisSnapshots()}>
              {carregandoSnapshotsMais ? "Carregando…" : "Carregar mais snapshots"}
            </button>
          )}
        </section>
      )}

      {souMestre && restauracoes.length > 0 && (
        <section className="cartao">
          <h3>Histórico de restaurações</h3>
          <ul className="lista-anotacoes">
            {restauracoes.map((r) => (
              <li key={r.id}>
                <div className="linha">
                  <span>{new Date(r.createdAt).toLocaleString("pt-BR")}</span>
                  <span className="dica">
                    por {r.autor ? (r.autor.displayName ?? r.autor.username) : "—"}
                    {r.detalhe?.descricao ? ` · ${r.detalhe.descricao}` : ""}
                    {r.detalhe?.arquivosRecuperados != null ? ` · ${r.detalhe.arquivosRecuperados} arquivo(s) recuperado(s)` : ""}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {confirmando && (
        <ModalConfirmar
          titulo="Restaurar campanha"
          mensagem={`Restaurar a campanha para "${confirmando.description ?? confirmando.createdAt}"?\nUm snapshot automático do estado atual será criado antes.`}
          rotuloConfirmar="Restaurar"
          perigo
          ocupado={ocupado}
          aoConfirmar={() => void restaurar()}
          aoCancelar={() => { if (!ocupado) setConfirmando(null); }}
        />
      )}
    </>
  );
}
