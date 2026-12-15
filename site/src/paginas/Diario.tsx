import { useCallback, useEffect, useRef, useState } from "react";
import { ModalConfirmar } from "../Modal";
import AvatarRetrato from "../AvatarRetrato";
import { api, type Anotacao, type ArquivoBiblioteca, type CampanhaResumo, type Membro, type PersonagemResumo } from "../api";
import { useSincronizacaoCampanha, registrarSyncOk } from "../useSincronizacao";
import EstadoVazio from "../EstadoVazio";
import { EstadoCarregando, EstadoErro } from "../EstadoFeedback";
import { useNotificar } from "../Notificacoes";

const CATEGORIAS = ["acontecimento", "pista", "npc", "local", "objetivo", "suspeita", "informacao", "lembrete", "livre", "segredo", "planejamento", "evento_futuro", "consequencia"];
const VISIBILIDADES = [
  { v: "privada", l: "Somente eu" },
  { v: "mestre", l: "Mestre" },
  { v: "publica", l: "Todos os participantes" },
  { v: "selecionada", l: "Jogadores selecionados" },
] as const;

export default function Diario({ campaignId, campanha }: { campaignId: string; campanha: CampanhaResumo }) {
  const { notificar } = useNotificar();
  const papel = campanha.meuPapel;
  const souMestre = papel === "mestre";
  const [aba, setAba] = useState<"diario" | "mestre">("diario");
  // Espelha POST /anotacoes: mestre escreve os dois kinds; jogador só
  // "diario"; espectador não cria nem edita anotações.
  const membroAtivo = campanha.meuStatus === "ativo";
  const podeEscrever = membroAtivo && (aba === "mestre"
    ? souMestre
    : papel === "mestre" || papel === "jogador");
  const [anotacoes, setAnotacoes] = useState<Anotacao[]>([]);
  const [personagens, setPersonagens] = useState<PersonagemResumo[]>([]);
  const [cursorPersonagens, setCursorPersonagens] = useState<string | null>(null);
  const [carregandoMaisPersonagens, setCarregandoMaisPersonagens] = useState(false);
  const geracaoPersonagens = useRef(0);
  const [membros, setMembros] = useState<Membro[]>([]);
  const [arquivos, setArquivos] = useState<ArquivoBiblioteca[]>([]);
  const [cursorArquivos, setCursorArquivos] = useState<string | null>(null);
  const [carregandoArquivos, setCarregandoArquivos] = useState(false);
  const [anexando, setAnexando] = useState<string | null>(null);
  const geracaoArquivos = useRef(0);
  const [editando, setEditando] = useState<Anotacao | null>(null);
  const [novo, setNovo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  // Issue #239 — loading só na primeira carga da aba atual.
  const [carregando, setCarregando] = useState(true);
  const primeiraCarga = useRef(true);
  const [busca, setBusca] = useState("");
  const [filtroVis, setFiltroVis] = useState("");
  const [filtroCat, setFiltroCat] = useState("");
  const [filtroImportantes, setFiltroImportantes] = useState(false);
  const [filtroData, setFiltroData] = useState("");
  const [form, setForm] = useState({ title: "", content: "", category: "livre", characterId: "", important: false, visibility: "privada" as Anotacao["visibility"], recipients: [] as string[] });
  // Issue #163 N3: config.notas.jogadorCompartilha — quando o mestre
  // desliga, o jogador só pode usar visibilidade "privada" (o backend
  // responde 403 para qualquer compartilhamento).
  const [jogadorCompartilha, setJogadorCompartilha] = useState(true);
  const compartilhamentoBloqueado = papel === "jogador" && !jogadorCompartilha;

  // Geração da carga: respostas de requisições antigas (ex.: troca de aba
  // ou invalidação durante um fetch em andamento) não sobrescrevem o estado.
  const geracao = useRef(0);
  const carregar = useCallback(async () => {
    const g = ++geracao.current;
    const inicial = primeiraCarga.current;
    if (inicial) setCarregando(true);
    try {
      const { anotacoes: lista } = await api.listarAnotacoes(campaignId, aba);
      if (g !== geracao.current) return;
      setAnotacoes(lista);
      setErro(null);
      registrarSyncOk(campaignId, "diario");
    } catch (e) { if (g === geracao.current) setErro(e instanceof Error ? e.message : "Erro ao carregar"); }
    finally { if (g === geracao.current) { primeiraCarga.current = false; setCarregando(false); } }
  }, [campaignId, aba]);

  useEffect(() => { void carregar(); }, [carregar]);
  // Issue #67: invalidação em tempo real — o evento só dispara novo GET;
  // a visibilidade continua sendo decidida pelo backend em cada resposta.
  useSincronizacaoCampanha(["anotacoes:atualizadas"], () => void carregar());
  // Trocar de aba recarrega uma lista diferente — filtros da aba anterior
  // não se aplicam (categorias/visibilidade podem não existir nela) e
  // esconderiam anotações sem controle visível para removê-los.
  useEffect(() => {
    setBusca(""); setFiltroVis(""); setFiltroCat(""); setFiltroImportantes(false); setFiltroData("");
  }, [aba]);
  useEffect(() => {
    // UX-1 (#132): espectador não consulta /characters. Para jogador,
    // o servidor limita a consulta aos próprios personagens; o Mestre
    // carrega a população em páginas de 100 sob demanda.
    const geracao = ++geracaoPersonagens.current;
    setCursorPersonagens(null);
    setCarregandoMaisPersonagens(false);
    if (papel === "espectador") {
      setPersonagens([]);
    } else {
      void api.listarPersonagens(campaignId, false, {
        ...(!souMestre ? { tipo: "jogador" as const } : {}),
        limite: 100,
      }).then((pagina) => {
        if (geracao !== geracaoPersonagens.current) return;
        setPersonagens(pagina.personagens.filter((p) => p.ehEu || souMestre));
        setCursorPersonagens(pagina.nextCursor);
      }).catch(() => {
        if (geracao === geracaoPersonagens.current) setPersonagens([]);
      });
    }
    api.listarMembros(campaignId).then((r) => setMembros(r.membros.filter((m) => m.status === "ativo" && m.userId !== undefined))).catch(() => {});
    api.obterRegras(campaignId).then((r) => setJogadorCompartilha(r.config.notas?.jogadorCompartilha !== false)).catch(() => {});
  }, [campaignId, souMestre, papel]);

  // Biblioteca só é consultada quando o usuário abre o seletor de anexo.
  // A API já aplica visibilidade e paginação keyset antes de enviar dados.
  useEffect(() => {
    const geracao = ++geracaoArquivos.current;
    setArquivos([]);
    setCursorArquivos(null);
    if (!anexando) {
      setCarregandoArquivos(false);
      return;
    }
    setCarregandoArquivos(true);
    void api.listarArquivos(campaignId, { status: "aprovado", limite: 50 })
      .then((pagina) => {
        if (geracao !== geracaoArquivos.current) return;
        setArquivos(pagina.arquivos);
        setCursorArquivos(pagina.nextCursor);
      })
      .catch((e) => {
        if (geracao === geracaoArquivos.current) {
          setErro(e instanceof Error ? e.message : "Não foi possível carregar a biblioteca.");
        }
      })
      .finally(() => {
        if (geracao === geracaoArquivos.current) setCarregandoArquivos(false);
      });
  }, [campaignId, anexando]);

  const carregarMaisArquivos = useCallback(async () => {
    if (!anexando || !cursorArquivos || carregandoArquivos) return;
    const geracao = geracaoArquivos.current;
    setCarregandoArquivos(true);
    try {
      const pagina = await api.listarArquivos(campaignId, {
        status: "aprovado", limite: 50, cursor: cursorArquivos,
      });
      if (geracao !== geracaoArquivos.current) return;
      setArquivos((atuais) => {
        const ids = new Set(atuais.map((arquivo) => arquivo.id));
        return [...atuais, ...pagina.arquivos.filter((arquivo) => !ids.has(arquivo.id))];
      });
      setCursorArquivos(pagina.nextCursor);
    } catch (e) {
      if (geracao === geracaoArquivos.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível carregar mais arquivos.");
      }
    } finally {
      if (geracao === geracaoArquivos.current) setCarregandoArquivos(false);
    }
  }, [campaignId, anexando, cursorArquivos, carregandoArquivos]);

  const carregarMaisPersonagens = useCallback(async () => {
    if (!cursorPersonagens || carregandoMaisPersonagens || papel === "espectador") return;
    const geracao = geracaoPersonagens.current;
    const cursor = cursorPersonagens;
    setCarregandoMaisPersonagens(true);
    try {
      const pagina = await api.listarPersonagens(campaignId, false, {
        ...(!souMestre ? { tipo: "jogador" as const } : {}),
        limite: 100,
        cursor,
      });
      if (geracao !== geracaoPersonagens.current) return;
      setPersonagens((atuais) => {
        const ids = new Set(atuais.map((p) => p.id));
        return [...atuais, ...pagina.personagens.filter((p) => (p.ehEu || souMestre) && !ids.has(p.id))];
      });
      setCursorPersonagens(pagina.nextCursor);
    } catch (e) {
      if (geracao === geracaoPersonagens.current) {
        setErro(e instanceof Error ? e.message : "Erro ao carregar mais personagens");
      }
    } finally {
      if (geracao === geracaoPersonagens.current) setCarregandoMaisPersonagens(false);
    }
  }, [campaignId, souMestre, papel, cursorPersonagens, carregandoMaisPersonagens]);

  const abrirEdicao = (n: Anotacao | null) => {
    setEditando(n);
    setNovo(n === null);
    setForm(n
      ? { title: n.title, content: n.content, category: n.category ?? "livre", characterId: n.characterId ?? "", important: !!n.important, visibility: compartilhamentoBloqueado ? "privada" : n.visibility, recipients: (n.recipients ?? []) as string[] }
      : { title: "", content: "", category: aba === "mestre" ? "planejamento" : "livre", characterId: "", important: false, visibility: "privada", recipients: [] });
  };

  const salvar = async () => {
    try {
      const dados = {
        title: form.title, content: form.content, category: form.category || undefined,
        characterId: form.characterId || undefined,
        kind: aba === "mestre" ? "mestre" as const : "diario" as const,
        important: form.important, visibility: form.visibility,
        recipients: form.visibility === "selecionada" ? form.recipients : undefined,
      };
      if (editando) await api.atualizarAnotacao(campaignId, editando.id, dados);
      else await api.criarAnotacao(campaignId, dados);
      setEditando(null); setNovo(false);
      // UX-3 (#132): confirmação explícita — a lista atualizar sozinha
      // era feedback implícito e induzia duplo-submit em conexão lenta.
      notificar(editando ? "Anotação atualizada." : "Anotação salva.", "sucesso");
      await carregar();
    } catch (e) { setErro(e instanceof Error ? e.message : "Erro ao salvar"); }
  };

  const [confirmando, setConfirmando] = useState<Anotacao | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const remover = async () => {
    if (!confirmando || ocupado) return;
    setOcupado(true);
    try { await api.excluirAnotacao(campaignId, confirmando.id); setConfirmando(null); await carregar(); }
    catch (e) { setErro(e instanceof Error ? e.message : "Erro ao excluir"); }
    finally { setOcupado(false); }
  };

  const alternarImportante = async (n: Anotacao) => {
    try { await api.atualizarAnotacao(campaignId, n.id, { important: !n.important }); await carregar(); }
    catch (e) { setErro(e instanceof Error ? e.message : "Erro"); }
  };

  const anexar = async (noteId: string, fileId: string) => {
    if (!fileId) return;
    try { await api.anexarArquivoNota(campaignId, noteId, fileId); setAnexando(null); await carregar(); }
    catch (e) { setErro(e instanceof Error ? e.message : "Erro ao anexar"); }
  };
  const desanexar = async (n: Anotacao, fileId: string) => {
    try { await api.removerAnexoNota(campaignId, n.id, fileId); await carregar(); }
    catch (e) { setErro(e instanceof Error ? e.message : "Erro ao remover anexo"); }
  };

  const visLabel = (n: Anotacao) => VISIBILIDADES.find((v) => v.v === n.visibility)?.l ?? n.visibility;

  // Busca e filtros — aplicados SOMENTE sobre a lista que o backend já
  // autorizou retornar (nada de consulta extra nem vazamento de privadas).
  const q = busca.trim().toLowerCase();
  const dataMin = filtroData ? new Date(`${filtroData}T00:00:00`).getTime() : null;
  const visiveis = anotacoes.filter((n) =>
    (!filtroVis || n.visibility === filtroVis) &&
    (!filtroCat || (n.category ?? "") === filtroCat) &&
    (!filtroImportantes || !!n.important) &&
    (dataMin === null || new Date(n.createdAt).getTime() >= dataMin) &&
    (!q || n.title.toLowerCase().includes(q) || n.content.toLowerCase().includes(q))
  );
  const temFiltro = !!(q || filtroVis || filtroCat || filtroImportantes || filtroData);
  const categoriasPresentes = [...new Set(anotacoes.map((n) => n.category).filter((c): c is string => !!c))].sort();

  return (
    <section className="cartao">
      <div className="abas">
        <button className={aba === "diario" ? "ativo" : "secundario"} onClick={() => setAba("diario")}>Diário</button>
        <button className={aba === "mestre" ? "ativo" : "secundario"} onClick={() => setAba("mestre")}>Anotações do mestre</button>
      </div>
      {erro && <EstadoErro aoTentarNovamente={carregar}>{erro}</EstadoErro>}
      {carregando && <EstadoCarregando>Carregando anotações…</EstadoCarregando>}

      {aba === "mestre" && !souMestre && (
        <p className="dica">Você vê apenas anotações do mestre compartilhadas com você.</p>
      )}

      {(novo || editando) && (
        <div className="formulario">
          <h3>{editando ? "Editar anotação" : aba === "mestre" ? "Nova anotação do mestre" : "Nova anotação"}</h3>
          <input placeholder="Título" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <textarea placeholder="Conteúdo" rows={6} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} />
          <div className="linha">
            <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              {CATEGORIAS.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            {aba === "diario" && (
              <span className="linha">
                {(() => {
                  const sel = personagens.find((p) => p.id === form.characterId);
                  return sel ? <AvatarRetrato retrato={sel.retrato} nome={sel.name} tamanho={28} /> : null;
                })()}
                <select value={form.characterId} onChange={(e) => setForm({ ...form, characterId: e.target.value })}>
                  <option value="">Sem personagem vinculado</option>
                  {form.characterId && !personagens.some((p) => p.id === form.characterId) && (
                    <option value={form.characterId}>Personagem vinculado (fora das páginas carregadas)</option>
                  )}
                  {personagens.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
                {cursorPersonagens && (
                  <button type="button" className="secundario" disabled={carregandoMaisPersonagens}
                    onClick={() => void carregarMaisPersonagens()}>
                    {carregandoMaisPersonagens ? "Carregando…" : "Carregar mais personagens"}
                  </button>
                )}
              </span>
            )}
            <select aria-label="Visibilidade da anotação" value={form.visibility} onChange={(e) => setForm({ ...form, visibility: e.target.value as Anotacao["visibility"] })}>
              {(compartilhamentoBloqueado ? VISIBILIDADES.filter((v) => v.v === "privada") : VISIBILIDADES).map((v) => <option key={v.v} value={v.v}>{v.l}</option>)}
            </select>
            <label><input type="checkbox" checked={form.important} onChange={(e) => setForm({ ...form, important: e.target.checked })} /> Importante</label>
          </div>
          {compartilhamentoBloqueado && editando && editando.visibility !== "privada" && (
            <p className="dica">O mestre não permite compartilhamento nesta campanha — ao salvar, esta anotação volta a ser "Somente eu".</p>
          )}
          {form.visibility === "selecionada" && (
            <div className="linha">
              {membros.map((m) => (
                <label key={m.membershipId}>
                  <input type="checkbox" checked={form.recipients.includes(m.userId)}
                    onChange={(e) => setForm({ ...form, recipients: e.target.checked ? [...form.recipients, m.userId] : form.recipients.filter((r) => r !== m.userId) })} />
                  {" "}{m.displayName ?? m.username}
                </label>
              ))}
            </div>
          )}
          <div className="linha">
            <button onClick={salvar} disabled={!form.title.trim()}>Salvar</button>
            <button className="secundario" onClick={() => { setEditando(null); setNovo(false); }}>Cancelar</button>
          </div>
        </div>
      )}

      {!novo && !editando && podeEscrever && (
        <button className="secundario" onClick={() => abrirEdicao(null)}>
          {aba === "mestre" ? "Nova anotação do mestre" : "Nova anotação"}
        </button>
      )}

      {anotacoes.length > 0 && (
        <div className="linha filtros-lista">
          <input type="search" placeholder="Buscar em título ou conteúdo…" aria-label="Buscar anotação" value={busca} onChange={(e) => setBusca(e.target.value)} />
          <select aria-label="Filtrar por visibilidade" value={filtroVis} onChange={(e) => setFiltroVis(e.target.value)}>
            <option value="">Toda visibilidade</option>
            {VISIBILIDADES.map((v) => <option key={v.v} value={v.v}>{v.l}</option>)}
          </select>
          {categoriasPresentes.length > 0 && (
            <select aria-label="Filtrar por categoria" value={filtroCat} onChange={(e) => setFiltroCat(e.target.value)}>
              <option value="">Todas as categorias</option>
              {categoriasPresentes.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          )}
          <label className="filtro-check"><input type="checkbox" checked={filtroImportantes} onChange={(e) => setFiltroImportantes(e.target.checked)} /> Importantes</label>
          <input type="date" aria-label="Filtrar a partir de" value={filtroData} onChange={(e) => setFiltroData(e.target.value)} />
        </div>
      )}

      <ul className="lista-anotacoes">
        {visiveis.map((n) => (
          <li key={n.id} className={n.important ? "importante" : ""}>
            <div className="linha">
              <strong>{n.title}</strong>
              {n.important ? <span className="selo">★</span> : null}
              <span className="dica">{n.category} · {visLabel(n)}{n.owner && !n.ehMinha ? ` · ${n.owner.displayName ?? n.owner.username}` : ""}</span>
            </div>
            <p className="pre-wrap">{n.content}</p>
            {(n.anexos?.length ?? 0) > 0 && (
              <ul className="lista-anexos">
                {n.anexos!.map((a) => (
                  <li key={a.id} className="linha">
                    <a href={api.urlArquivo(campaignId, a.fileId)} target="_blank" rel="noreferrer">{a.displayName}</a>
                    {n.ehMinha && <button className="secundario" onClick={() => desanexar(n, a.fileId)}>✕</button>}
                  </li>
                ))}
              </ul>
            )}
            {n.ehMinha && anexando === n.id && (
              <div className="linha">
                <select autoFocus value="" onChange={(e) => void anexar(n.id, e.target.value)}>
                  <option value="">Escolher arquivo da biblioteca…</option>
                  {arquivos.map((a) => <option key={a.id} value={a.id}>{a.displayName}</option>)}
                </select>
                {carregandoArquivos && <span className="meta" role="status">Carregando arquivos…</span>}
                {cursorArquivos && (
                  <button type="button" className="secundario" disabled={carregandoArquivos}
                    onClick={() => void carregarMaisArquivos()}>
                    {carregandoArquivos ? "Carregando…" : "Carregar mais arquivos"}
                  </button>
                )}
                <button type="button" className="secundario" onClick={() => setAnexando(null)}>Fechar</button>
              </div>
            )}
            <div className="linha">
              <span className="dica">{new Date(n.updatedAt).toLocaleString("pt-BR")}</span>
              {n.ehMinha && (
                <>
                  <button className="secundario" onClick={() => setAnexando(anexando === n.id ? null : n.id)}>Anexar</button>
                  <button className="secundario" onClick={() => alternarImportante(n)}>{n.important ? "Desmarcar" : "Marcar importante"}</button>
                  <button className="secundario" onClick={() => abrirEdicao(n)}>Editar</button>
                  <button className="secundario" onClick={() => setConfirmando(n)}>Excluir</button>
                </>
              )}
            </div>
          </li>
        ))}
        {!anotacoes.length && <li><EstadoVazio icone="vazio-lista">Nenhuma anotação.</EstadoVazio></li>}
        {anotacoes.length > 0 && !visiveis.length && <li><EstadoVazio icone="vazio-busca">{temFiltro ? "Nenhuma anotação corresponde aos filtros." : "Nenhuma anotação."}</EstadoVazio></li>}
      </ul>
      {confirmando && (
        <ModalConfirmar
          titulo="Excluir anotação"
          mensagem={`Excluir "${confirmando.title}"?`}
          rotuloConfirmar="Excluir"
          perigo
          ocupado={ocupado}
          aoConfirmar={() => void remover()}
          aoCancelar={() => { if (!ocupado) setConfirmando(null); }}
        />
      )}
    </section>
  );
}
