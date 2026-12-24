import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, type IAMestraAutonomiaConfig, type IAMestraItem, type IAMestraGeracao, type Sessao } from "../api";
import { EstadoCarregando, EstadoErro } from "../EstadoFeedback";

const MODOS: { value: IAMestraGeracao["mode"]; label: string }[] = [
  { value: "campanha", label: "Preparar campanha" }, { value: "enredo", label: "Criar enredo" },
  { value: "cena", label: "Conduzir cena" }, { value: "npc", label: "Desenvolver NPC" },
  { value: "rumor", label: "Criar rumor" }, { value: "pista", label: "Criar pista" },
  { value: "consequencia", label: "Propor consequência" }, { value: "resumo", label: "Resumir acontecimentos" },
  { value: "desfecho", label: "Criar desfechos" },
];
function statusLabel(status: string): string {
  if (status === "pendente") return "Rascunho pendente";
  if (status === "aprovado") return "Aprovado pelo Mestre";
  if (status === "rejeitado") return "Rejeitado";
  return status;
}
function formatarConteudo(content: string): string {
  try { return JSON.stringify(JSON.parse(content), null, 2); } catch { return content; }
}
export default function IAMestra({ campaignId, campaignSystem }: { campaignId: string; campaignSystem: string | null }) {
  const [mode, setMode] = useState<IAMestraGeracao["mode"]>("enredo");
  const [prompt, setPrompt] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [sessoes, setSessoes] = useState<Sessao[]>([]);
  const [autonomia, setAutonomia] = useState<IAMestraAutonomiaConfig | null>(null);
  const [usoAutonomia, setUsoAutonomia] = useState<{
    turnosConsumidosUltimaHora: number;
    jobsPendentes: number;
    limiteTurnosHora: number;
  } | null>(null);
  const [consentimentoAutonomia, setConsentimentoAutonomia] = useState(false);
  const [consentimentoContextoReservado, setConsentimentoContextoReservado] = useState(false);
  const [notasPrivadas, setNotasPrivadas] = useState<{ turnoId: string; nota: string; criadaEm: string | null }[]>([]);
  const [carregandoAutonomia, setCarregandoAutonomia] = useState(false);
  const [operandoAutonomia, setOperandoAutonomia] = useState(false);
  const [erroAutonomia, setErroAutonomia] = useState<string | null>(null);
  const [characterId, setCharacterId] = useState("");
  const [npcKnowledgeFactsText, setNpcKnowledgeFactsText] = useState("");
  const [universe, setUniverse] = useState<IAMestraGeracao["universe"]>("original");
  const [edition, setEdition] = useState<IAMestraGeracao["edition"]>("original");
  const [tone, setTone] = useState("sombrio, imersivo e coerente");
  const [consent, setConsent] = useState(false);
  const [items, setItems] = useState<IAMestraItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const selected = useMemo(() => items.find((item) => item.id === selectedId) ?? null, [items, selectedId]);
  const sessaoSelecionada = useMemo(
    () => sessoes.find((sessao) => sessao.id === sessionId) ?? null,
    [sessoes, sessionId],
  );

  const carregar = useCallback(async () => {
    try {
      const response = await api.iaMestraListar(campaignId);
      setItems(response.itens);
      setSelectedId((current) => current && response.itens.some((item) => item.id === current) ? current : response.itens[0]?.id ?? null);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível carregar os materiais narrativos.");
    }
  }, [campaignId]);
  useEffect(() => { void carregar(); }, [carregar]);

  const carregarSessoes = useCallback(async () => {
    try {
      const resposta = await api.listarSessoes(campaignId);
      setSessoes(resposta.sessoes);
      setSessionId((atual) => {
        if (atual && resposta.sessoes.some((sessao) => sessao.id === atual)) return atual;
        return resposta.sessoes.find((sessao) => sessao.status === "ativa")?.id
          ?? resposta.sessoes.find((sessao) => sessao.status === "pausada")?.id
          ?? "";
      });
    } catch (e) {
      setErroAutonomia(e instanceof Error ? e.message : "Não foi possível carregar as sessões.");
    }
  }, [campaignId]);
  useEffect(() => { void carregarSessoes(); }, [carregarSessoes]);

  const carregarAutonomia = useCallback(async () => {
    if (!sessionId) { setAutonomia(null); setUsoAutonomia(null); setErroAutonomia(null); return; }
    setCarregandoAutonomia(true);
    setErroAutonomia(null);
    try {
      const resposta = await api.iaMestraObterAutonomia(campaignId, sessionId);
      setAutonomia(resposta.configuracao);
      setUsoAutonomia(resposta.uso);
    } catch (e) {
      setErroAutonomia(e instanceof Error ? e.message : "Não foi possível consultar a autonomia.");
      setAutonomia(null);
      setUsoAutonomia(null);
    } finally {
      setCarregandoAutonomia(false);
    }
  }, [campaignId, sessionId]);
  useEffect(() => { void carregarAutonomia(); }, [carregarAutonomia]);

  const carregarNotasPrivadas = useCallback(async () => {
    if (!sessionId) { setNotasPrivadas([]); return; }
    try {
      const resposta = await api.iaMestraListarNotasPrivadas(campaignId, sessionId);
      setNotasPrivadas(resposta.notasPrivadas);
    } catch {
      setNotasPrivadas([]);
    }
  }, [campaignId, sessionId]);
  useEffect(() => { void carregarNotasPrivadas(); }, [carregarNotasPrivadas]);

  const executarAutonomia = async (acao: "ativar" | "pausar" | "retomar" | "encerrar" | "revogar_contexto_reservado") => {
    if (!sessionId || operandoAutonomia) return;
    if (acao === "ativar" && !consentimentoAutonomia) return;
    setOperandoAutonomia(true);
    setErroAutonomia(null);
    setNotice(null);
    try {
      const dados = acao === "ativar"
        ? {
            acao, universo: universe, edicao: edition,
            consentimentoEnvioExterno: true as const,
            consentimentoContextoReservado,
          }
        : { acao };
      await api.iaMestraAtualizarAutonomia(campaignId, sessionId, dados);
      setConsentimentoAutonomia(false);
      setConsentimentoContextoReservado(false);
      await carregarAutonomia();
      await carregarNotasPrivadas();
      await carregarSessoes();
      setNotice(
        acao === "ativar" ? "Mestre IA ativado para esta sessão. Somente mensagens públicas de jogadores ativos entram na fila."
          : acao === "pausar" ? "Mestre IA pausado. Eventos pendentes serão preservados para retomada."
            : acao === "retomar" ? "Mestre IA retomado. A fila continuará pela ordem da sessão."
              : acao === "revogar_contexto_reservado" ? "Acesso às anotações privadas do Mestre revogado imediatamente para os próximos turnos."
                : "Mestre IA encerrado. Os jobs pendentes foram cancelados.",
      );
    } catch (e) {
      setErroAutonomia(e instanceof Error ? e.message : "Não foi possível alterar a autonomia.");
    } finally {
      setOperandoAutonomia(false);
    }
  };
  useEffect(() => {
    if (!selected) { setTitle(""); setContent(""); return; }
    setTitle(selected.title);
    setContent(formatarConteudo(selected.content));
  }, [selected]);

  const gerar = async (event: FormEvent) => {
    event.preventDefault();
    if (loading || prompt.trim().length < 10 || !consent) return;
    setLoading(true); setNotice(null); setError(null);
    try {
      const payload: IAMestraGeracao = {
        mode, prompt: prompt.trim(), universe, edition, tone: tone.trim(), consent: true,
        ...(sessionId.trim() ? { sessionId: sessionId.trim() } : {}),
        ...(characterId.trim() ? { characterId: characterId.trim() } : {}),
        ...(mode === "npc" ? { npcKnowledgeFacts: npcKnowledgeFactsText.split(/\r?\n/).map((fact) => fact.trim()).filter(Boolean).slice(0, 12) } : {}),
      };
      const response = await api.iaMestraGerar(campaignId, payload);
      setPrompt(""); setConsent(false);
      await carregar(); setSelectedId(response.item.id);
      setNotice("Proposta gerada e salva como rascunho privado. Nenhuma alteração foi feita no mundo do jogo.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível gerar a proposta.");
    } finally { setLoading(false); }
  };

  const salvarEdicao = async () => {
    if (!selected || selected.kind !== "rascunho" || selected.status !== "pendente" || saving) return;
    setSaving(true); setError(null);
    try {
      JSON.parse(content);
      await api.iaMestraEditar(campaignId, selected.id, { title, content });
      await carregar(); setNotice("Rascunho atualizado e validado.");
    } catch (e) { setError(e instanceof Error ? e.message : "O JSON editado é inválido."); }
    finally { setSaving(false); }
  };

  const executarAcao = async (action: "aprovar" | "rejeitar" | "memoria" | "excluir") => {
    if (!selected || saving) return;
    setSaving(true); setError(null);
    try {
      if (action === "aprovar") await api.iaMestraAprovar(campaignId, selected.id);
      if (action === "rejeitar") await api.iaMestraRejeitar(campaignId, selected.id);
      if (action === "memoria") await api.iaMestraSalvarMemoria(campaignId, selected.id);
      if (action === "excluir") await api.iaMestraExcluir(campaignId, selected.id);
      await carregar();
      setNotice(action === "aprovar" ? "Rascunho aprovado. A aprovação não publica o conteúdo para jogadores."
        : action === "rejeitar" ? "Rascunho rejeitado."
        : action === "memoria" ? "Material copiado para a memória narrativa privada da campanha."
        : "Material excluído.");
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível concluir a ação."); }
    finally { setSaving(false); }
  };

  return (
    <div className="pagina-ia-mestra">
      <section className="cartao">
        <h2>IA Mestra Narrativa</h2>
        <p className="meta">Dois modos independentes: Ajudante de Mestre, que prepara materiais privados para revisão, e Mestre Mestre IA, que conduz a narrativa de uma sessão ativada pelo Mestre. Sistema da campanha: {campaignSystem || "não especificado"}.</p>
        <p><strong>Autoridade mecânica:</strong> o servidor e os motores do jogo controlam fichas, rolagens, combate e estado. A IA pode solicitar testes públicos D10 allowlisted, mas só cria um desafio pendente; não rola dados nem decide resultados.</p>
      </section>
      <section className="cartao">
        <h3>Mestre IA autônomo</h3>
        <p className="meta">Ative a condução autônoma somente para uma sessão específica. Mensagens públicas de jogadores e resultados públicos de rolagens entram na fila. Conteúdo privado e resultados secretos não são enviados ao provedor. Testes solicitados pela IA criam desafios D10 públicos pendentes; a rolagem continua com o motor oficial.</p>
        <label>Sessão do narrador autônomo
          <select value={sessionId} onChange={(event) => setSessionId(event.target.value)}>
            <option value="">Selecione uma sessão</option>
            {sessoes.map((sessao) => (
              <option key={sessao.id} value={sessao.id} disabled={sessao.status === "encerrada"}>
                Sessão #{sessao.number} · {sessao.name || "Sem nome"} · {sessao.status}
              </option>
            ))}
          </select>
        </label>
        {!sessionId && <p className="meta">Selecione uma sessão ativa para configurar o narrador.</p>}
        {sessionId && (
          <>
            <p role="status">
              Estado da sessão: <strong>{sessaoSelecionada?.status ?? "carregando"}</strong>
              {" · "}
              Estado do Mestre IA: <strong>{carregandoAutonomia ? "consultando..." : autonomia?.status ?? "desativado"}</strong>
            </p>
            {autonomia?.status === "ativa" && usoAutonomia && <p className="meta" role="status">
              Orçamento nesta campanha: <strong>{usoAutonomia.turnosConsumidosUltimaHora}/{usoAutonomia.limiteTurnosHora}</strong> turnos consumidos na última hora
              {" · "}<strong>{usoAutonomia.jobsPendentes}</strong> pendentes. O limite é por campanha e pode ser ajustado por configuração do servidor.
            </p>}
            <div className="linha">
              <button type="button" className="secundario" disabled={carregandoAutonomia || operandoAutonomia} onClick={() => void carregarAutonomia()}>Atualizar estado e orçamento</button>
            </div>
            {autonomia?.status === "ativa" && <div className="linha">
              <button type="button" className="secundario" disabled={operandoAutonomia || sessaoSelecionada?.status !== "ativa"} onClick={() => void executarAutonomia("pausar")}>Pausar IA Mestra</button>
              <button type="button" className="secundario" disabled={operandoAutonomia || sessaoSelecionada?.status !== "ativa"} onClick={() => void executarAutonomia("encerrar")}>Encerrar autonomia</button>
            </div>}
            {autonomia?.status === "pausada" && <div className="linha">
              <button type="button" disabled={operandoAutonomia || sessaoSelecionada?.status !== "ativa"} onClick={() => void executarAutonomia("retomar")}>Retomar IA Mestra</button>
              <button type="button" className="secundario" disabled={operandoAutonomia || sessaoSelecionada?.status !== "ativa"} onClick={() => void executarAutonomia("encerrar")}>Encerrar autonomia</button>
            </div>}
            {autonomia?.reservedContextEnabled && <button type="button" className="secundario" disabled={operandoAutonomia || sessaoSelecionada?.status !== "ativa"} onClick={() => void executarAutonomia("revogar_contexto_reservado")}>Revogar acesso às anotações privadas</button>}
            {(!autonomia || autonomia.status === "encerrada") && <div className="formulario">
              {autonomia?.status === "encerrada"
                ? <p className="meta">A autonomia desta sessão foi encerrada e não pode ser reativada.</p>
                : <>
                    <label className="linha">
                      <input type="checkbox" checked={consentimentoAutonomia} onChange={(event) => setConsentimentoAutonomia(event.target.checked)} />
                      Autorizo explicitamente o envio das mensagens públicas e do contexto permitido desta sessão ao provedor de IA configurado.
                    </label>
                    <label className="linha">
                      <input type="checkbox" checked={consentimentoContextoReservado} onChange={(event) => setConsentimentoContextoReservado(event.target.checked)} />
                      Também autorizo o uso das minhas anotações do Mestre (privadas ou compartilhadas com Mestres) como contexto reservado da IA nesta sessão. Anotações pertencentes a outros Mestres não serão enviadas pelo meu consentimento.
                    </label>
                    <p className="meta">O contexto reservado é opcional, não é publicado no chat e pode conter segredos de campanha. O sistema bloqueia correspondências literais conhecidas, mas não consegue garantir a detecção de toda paráfrase semântica; revise a condução e as notas privadas.</p>
                    <button type="button" disabled={operandoAutonomia || carregandoAutonomia || !consentimentoAutonomia || sessaoSelecionada?.status !== "ativa"} onClick={() => void executarAutonomia("ativar")}>
                      {operandoAutonomia ? "Ativando..." : "Ativar Mestre IA nesta sessão"}
                    </button>
                  </>}
            </div>}
            {autonomia?.reservedContextEnabled && <p className="meta">Contexto reservado do Mestre habilitado nesta sessão. A autorização foi registrada separadamente do consentimento externo.</p>}
            {(autonomia?.status === "ativa" || autonomia?.status === "pausada") && <div>
              <h4>Notas privadas produzidas pelo Mestre IA</h4>
              <p className="meta">Visíveis somente a Mestres ativos. Nunca são publicadas para jogadores.</p>
              <button type="button" className="secundario" onClick={() => void carregarNotasPrivadas()}>Atualizar notas privadas</button>
              {notasPrivadas.length > 0
                ? <ul>{notasPrivadas.map((item) => (
                    <li key={item.turnoId}>
                      <p>{item.nota}</p>
                      <span className="meta">{item.criadaEm ? new Date(item.criadaEm).toLocaleString("pt-BR") : "Turno concluído"}</span>
                    </li>
                  ))}</ul>
                : <p className="meta">Nenhuma nota privada foi produzida nesta sessão até o momento.</p>}
            </div>}
          </>
        )}
        {erroAutonomia && <p role="alert" className="erro">{erroAutonomia}</p>}
      </section>
      <section className="cartao">
        <h3>Nova proposta narrativa</h3>
        <form className="formulario" onSubmit={gerar}>
          <label>Tipo de criação
            <select value={mode} onChange={(event) => setMode(event.target.value as IAMestraGeracao["mode"])}>
              {MODOS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </label>
          <label>Universo
            <select value={universe} onChange={(event) => {
              const value = event.target.value as IAMestraGeracao["universe"];
              setUniverse(value);
              if (value === "vampire_the_masquerade") setEdition("V20");
              else if (value === "werewolf_the_apocalypse") setEdition("W20");
              else setEdition("original");
            }}>
              <option value="original">Criação original / sistema próprio</option>
              <option value="vampire_the_masquerade">Vampire: The Masquerade</option>
              <option value="werewolf_the_apocalypse">Werewolf: The Apocalypse</option>
            </select>
          </label>
          <label>Edição
            <select value={edition} onChange={(event) => setEdition(event.target.value as IAMestraGeracao["edition"])}>
              <option value="original">Original / não aplicável</option>
              {universe === "vampire_the_masquerade" && <>
                <option value="V3">3ª edição</option><option value="Revised">Revised</option><option value="V20">V20</option><option value="V5">V5</option>
              </>}
              {universe === "werewolf_the_apocalypse" && <>
                <option value="W20">W20</option><option value="W5">W5</option>
              </>}
            </select>
          </label>
          <label>Tom narrativo<input value={tone} onChange={(event) => setTone(event.target.value)} maxLength={80} /></label>
          <label>Sessão vinculada (opcional)
            <select value={sessionId} onChange={(event) => setSessionId(event.target.value)}>
              <option value="">Sem sessão vinculada</option>
              {sessoes.filter((sessao) => sessao.status !== "encerrada").map((sessao) => (
                <option key={sessao.id} value={sessao.id}>
                  Sessão #{sessao.number} · {sessao.name || "Sem nome"} · {sessao.status}
                </option>
              ))}
            </select>
          </label>
          {mode === "npc" && <>
            <label>ID do NPC desta campanha<input value={characterId} onChange={(event) => setCharacterId(event.target.value)} maxLength={100} required /></label>
            <label>Fatos que este NPC sabe (um por linha; somente fatos já confirmados)
              <textarea value={npcKnowledgeFactsText} onChange={(event) => setNpcKnowledgeFactsText(event.target.value)} rows={4} maxLength={6000} placeholder="Ex.: viu a testemunha entrar na taverna.\nEx.: recebeu uma carta do príncipe." />
            </label>
            <p className="meta">No modo NPC, nomes e resumos da campanha/sessão, históricos, segredos do Mestre e memórias narrativas privadas são excluídos. O personagem só recebe sua identidade, proveniência resumida e os fatos declarados aqui.</p>
          </>}
          <label>Instruções para a IA
            <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={5} minLength={10} maxLength={4000} required placeholder="Descreva o objetivo narrativo, o contexto e o tipo de resultado esperado..." />
          </label>
          <label className="linha">
            <input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
            Autorizo o envio deste pedido e do contexto permitido da campanha ao provedor de IA configurado no servidor.
          </label>
          <p className="meta">{mode === "npc" ? "No modo NPC, o contexto é limitado à identidade do personagem e aos fatos que você declarar explicitamente. Históricos e segredos do Mestre são excluídos." : "Nos demais modos, o contexto inclui dados da campanha, regras ativas, mensagens públicas/do Mestre e memórias narrativas aprovadas. Mensagens privadas entre jogadores e logs de auditoria são excluídos."} Não inclua dados pessoais desnecessários.</p>
          <div className="linha">
            <button type="submit" disabled={loading || prompt.trim().length < 10 || !consent}>{loading ? "Gerando proposta..." : "Gerar proposta privada"}</button>
            <span className="meta">4.000 caracteres · 6 gerações/hora por padrão · até duas simultâneas.</span>
          </div>
        </form>
        {loading && <EstadoCarregando>Consultando o provedor de IA e validando a resposta...</EstadoCarregando>}
      </section>
      {notice && <section className="cartao"><p role="status">{notice}</p></section>}
      {error && <EstadoErro aoTentarNovamente={() => void carregar()}>{error}</EstadoErro>}
      <section className="cartao">
        <h3>Biblioteca privada do Mestre</h3>
        {items.length === 0 ? <p className="meta">Ainda não existem rascunhos ou memórias narrativas nesta campanha.</p> : (
          <div className="lista-ia-mestra">{items.map((item) => (
            <button key={item.id} type="button" className={item.id === selectedId ? "secundario ativo" : "secundario"} onClick={() => setSelectedId(item.id)}>
              <strong>{item.title}</strong>
              <span className="meta">{item.kind === "memoria" ? "Memória" : "Rascunho"} · {statusLabel(item.status)} · {item.category}</span>
              {typeof item.metadata?.costEstimateUsd === "number" && <span className="meta">Custo estimado: US$ {item.metadata.costEstimateUsd.toFixed(5)}</span>}
            </button>
          ))}</div>
        )}
      </section>
      {selected && (
        <section className="cartao">
          <div className="linha-entre">
            <div><h3>{selected.kind === "memoria" ? "Memória narrativa" : "Rascunho narrativo"}</h3><p className="meta">{statusLabel(selected.status)} · v{selected.version} · {selected.universe || "original"} / {selected.edition || "original"}</p></div>
            <button className="secundario" type="button" disabled={saving} onClick={() => void executarAcao("excluir")}>Excluir</button>
          </div>
          <label>Título<input value={title} onChange={(event) => setTitle(event.target.value)} disabled={selected.kind !== "rascunho" || selected.status !== "pendente"} maxLength={180} /></label>
          <label>Conteúdo estruturado (JSON validado)
            <textarea value={content} onChange={(event) => setContent(event.target.value)} disabled={selected.kind !== "rascunho" || selected.status !== "pendente"} rows={18} />
          </label>
          {selected.kind === "rascunho" && selected.status === "pendente" && <div className="linha">
            <button type="button" disabled={saving} onClick={() => void salvarEdicao()}>{saving ? "Salvando..." : "Salvar edição"}</button>
            <button type="button" disabled={saving} onClick={() => void executarAcao("aprovar")}>Aprovar rascunho</button>
            <button type="button" className="secundario" disabled={saving} onClick={() => void executarAcao("rejeitar")}>Rejeitar</button>
          </div>}
          {selected.kind === "rascunho" && selected.status === "aprovado" && <button type="button" disabled={saving} onClick={() => void executarAcao("memoria")}>Salvar como memória narrativa</button>}
          <p className="meta">Aprovar ou salvar na memória não publica para os jogadores. A integração com os motores de domínio exige uma ação explícita separada.</p>
        </section>
      )}
    </div>
  );
}
