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
  const [membros, setMembros] = useState<Membro[]>([]);
  const [membrosOffset, setMembrosOffset] = useState(0);
  const [membrosTemMais, setMembrosTemMais] = useState(false);
  const [arquivos, setArquivos] = useState<ArquivoBiblioteca[]>([]);
  const [cursorPersonagens, setCursorPersonagens] = useState<string | null>(null);
  const [carregandoMaisPersonagens, setCarregandoMaisPersonagens] = useState(false);
  const [cursorArquivos, setCursorArquivos] = useState<string | null>(null);
  const [carregandoPersonagens, setCarregandoPersonagens] = useState(false);
  const [carregandoMembros, setCarregandoMembros] = useState(false);
  const [carregandoArquivos, setCarregandoArquivos] = useState(false);
  const personagensCarregadosRef = useRef(false);
  const arquivosCarregadosRef = useRef(false);
  const recursosGeracaoRef = useRef(0);
  const personagensCarregandoRef = useRef(false);
  const membrosCarregandoRef = useRef(false);
  const membrosConsultaGeracaoRef = useRef(0);
  const arquivosCarregandoRef = useRef(false);
  const arquivosRecarregarPendenteRef = useRef(false);
  const [anexando, setAnexando] = useState<string | null>(null);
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
  const jogadorCompartilhaRef = useRef(true);
  const [preparandoFormulario, setPreparandoFormulario] = useState(false);
  const preparandoFormularioRef = useRef(false);
  const regrasNotasCarregadasRef = useRef(false);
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
  const carregarRegrasNotas = useCallback(async () => {
    if (papel !== "jogador" || regrasNotasCarregadasRef.current) return;
    const g = recursosGeracaoRef.current;
    try {
      const r = await api.obterConfigRegras(campaignId);
      if (g !== recursosGeracaoRef.current) return;
      const permitido = r.config.notas?.jogadorCompartilha !== false;
      jogadorCompartilhaRef.current = permitido;
      setJogadorCompartilha(permitido);
      regrasNotasCarregadasRef.current = true;
    } catch {
      // Mantém o comportamento anterior: falha de leitura não bloqueia o
      // formulário. O backend continua validando qualquer compartilhamento.
      if (g === recursosGeracaoRef.current) {
        jogadorCompartilhaRef.current = true;
        setJogadorCompartilha(true);
      }
    }
  }, [campaignId, papel]);

  const carregarPersonagens = useCallback(async () => {
    if (personagensCarregadosRef.current || personagensCarregandoRef.current) return;
    if (papel === "espectador") {
      setPersonagens([]);
      personagensCarregadosRef.current = true;
      return;
    }
    personagensCarregandoRef.current = true;
    const g = recursosGeracaoRef.current;
    setCarregandoPersonagens(true);
    try {
      const r = await api.listarPersonagens(campaignId, false, {
        ...(!souMestre ? { tipo: "jogador" as const } : {}),
        limite: 100,
      });
      if (g !== recursosGeracaoRef.current) return;
      setPersonagens(r.personagens.filter((p) => p.ehEu || souMestre));
      setCursorPersonagens(r.nextCursor);
      personagensCarregadosRef.current = true;
    } catch (e) {
      if (g === recursosGeracaoRef.current) setErro(e instanceof Error ? e.message : "Não foi possível carregar os personagens.");
    } finally {
      if (g === recursosGeracaoRef.current) {
        personagensCarregandoRef.current = false;
        setCarregandoPersonagens(false);
      }
    }
  }, [campaignId, papel, souMestre]);

  const carregarMaisPersonagens = useCallback(async () => {
    if (!cursorPersonagens || carregandoMaisPersonagens || papel === "espectador") return;
    const g = recursosGeracaoRef.current;
    const cursor = cursorPersonagens;
    setCarregandoMaisPersonagens(true);
    try {
      const pagina = await api.listarPersonagens(campaignId, false, {
        ...(!souMestre ? { tipo: "jogador" as const } : {}),
        limite: 100,
        cursor,
      });
      if (g !== recursosGeracaoRef.current) return;
      setPersonagens((atuais) => {
        const ids = new Set(atuais.map((p) => p.id));
        return [...atuais, ...pagina.personagens.filter((p) => (p.ehEu || souMestre) && !ids.has(p.id))];
      });
      setCursorPersonagens(pagina.nextCursor);
    } catch (e) {
      if (g === recursosGeracaoRef.current) setErro(e instanceof Error ? e.message : "Não foi possível carregar mais personagens.");
    } finally {
      if (g === recursosGeracaoRef.current) setCarregandoMaisPersonagens(false);
    }
  }, [campaignId, cursorPersonagens, carregandoMaisPersonagens, papel, souMestre]);

  const carregarMembros = useCallback(async (anexar = false, usuariosSelecionados: string[] = []) => {
    const g = recursosGeracaoRef.current;
    const offset = anexar ? membrosOffset : 0;
    // Reconsulta todos os IDs já selecionados para obter o status atual do vínculo,
    // mesmo quando a pessoa já estava na página ativa carregada anteriormente.
    const usuariosParaResolver = anexar ? [] : [...new Set(usuariosSelecionados)].filter(Boolean);
    // Uma edição/seleção nova substitui a consulta anterior; sua resposta não pode
    // preencher a lista de destinatários de outro formulário.
    const consulta = ++membrosConsultaGeracaoRef.current;

    membrosCarregandoRef.current = true;
    setCarregandoMembros(true);
    try {
      const [pagina, selecionados] = await Promise.all([
        api.buscarMembros(campaignId, { limite: 50, offset, somenteAtivos: true }),
        usuariosParaResolver.length
          ? api.buscarMembros(campaignId, { usuarios: usuariosParaResolver })
          : Promise.resolve({ membros: [] as Membro[] }),
      ]);
      if (g !== recursosGeracaoRef.current || consulta !== membrosConsultaGeracaoRef.current) return;

      const recebidos = [
        ...pagina.membros.filter((m) => m.status === "ativo"),
        // IDs já selecionados são resolvidos mesmo se o vínculo foi bloqueado/removido.
        // Assim a pessoa pode retirar o destinatário antigo antes de salvar.
        ...selecionados.membros.filter((m) => usuariosParaResolver.includes(m.userId)),
      ].filter((m) => m.userId !== undefined);
      setMembros((atuais) => {
        const selecionadosIds = new Set(usuariosParaResolver);
        const base = anexar ? atuais.filter((m) => !selecionadosIds.has(m.userId)) : [];
        const porUsuario = new Map<string, Membro>(base.map((m): [string, Membro] => [m.userId, m]));
        // IDs direcionados substituem o snapshot antigo e refletem bloqueio/remoção recente.
        for (const membro of recebidos) porUsuario.set(membro.userId, membro);
        return [...porUsuario.values()];
      });
      setMembrosOffset(offset + pagina.membros.length);
      setMembrosTemMais(pagina.paginacao?.temMais === true);
    } catch (e) {
      if (g === recursosGeracaoRef.current && consulta === membrosConsultaGeracaoRef.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível carregar os participantes.");
      }
    } finally {
      if (g === recursosGeracaoRef.current && consulta === membrosConsultaGeracaoRef.current) {
        membrosCarregandoRef.current = false;
        setCarregandoMembros(false);
      }
    }
  }, [campaignId, membrosOffset]);

  const carregarArquivos = useCallback(async (forcar = false) => {
    if ((!forcar && arquivosCarregadosRef.current) || arquivosCarregandoRef.current) return;
    arquivosCarregandoRef.current = true;
    const g = recursosGeracaoRef.current;
    setCarregandoArquivos(true);
    try {
      const pagina = await api.listarArquivos(campaignId, { status: "aprovado", limite: 50 });
      if (g !== recursosGeracaoRef.current) return;
      setArquivos(pagina.arquivos.filter((a) => a.status === "aprovado"));
      setCursorArquivos(pagina.nextCursor);
      arquivosCarregadosRef.current = true;
    } catch (e) {
      if (g === recursosGeracaoRef.current) setErro(e instanceof Error ? e.message : "Não foi possível carregar os arquivos.");
    } finally {
      if (g === recursosGeracaoRef.current) {
        const recarregar = arquivosRecarregarPendenteRef.current;
        arquivosRecarregarPendenteRef.current = false;
        arquivosCarregandoRef.current = false;
        setCarregandoArquivos(false);
        if (recarregar) {
          arquivosCarregadosRef.current = false;
          void carregarArquivos(true);
        }
      }
    }
  }, [campaignId]);

  useSincronizacaoCampanha(["arquivos:atualizados"], () => {
    // Mantém a carga lazy: sem abrir o seletor, não busca arquivos.
    if (!arquivosCarregadosRef.current && !arquivosCarregandoRef.current) return;
    if (arquivosCarregandoRef.current) {
      arquivosRecarregarPendenteRef.current = true;
      return;
    }
    arquivosCarregadosRef.current = false;
    void carregarArquivos(true);
  });

  const carregarMaisArquivos = useCallback(async () => {
    if (!cursorArquivos || arquivosCarregandoRef.current) return;
    const g = recursosGeracaoRef.current;
    arquivosCarregandoRef.current = true;
    setCarregandoArquivos(true);
    try {
      const pagina = await api.listarArquivos(campaignId, { status: "aprovado", limite: 50, cursor: cursorArquivos });
      if (g !== recursosGeracaoRef.current) return;
      setArquivos((atuais) => {
        const ids = new Set(atuais.map((a) => a.id));
        return [...atuais, ...pagina.arquivos.filter((a) => a.status === "aprovado" && !ids.has(a.id))];
      });
      setCursorArquivos(pagina.nextCursor);
    } catch (e) {
      if (g === recursosGeracaoRef.current) setErro(e instanceof Error ? e.message : "Não foi possível carregar mais arquivos.");
    } finally {
      if (g === recursosGeracaoRef.current) {
        const recarregar = arquivosRecarregarPendenteRef.current;
        arquivosRecarregarPendenteRef.current = false;
        arquivosCarregandoRef.current = false;
        setCarregandoArquivos(false);
        if (recarregar) {
          arquivosCarregadosRef.current = false;
          void carregarArquivos(true);
        }
      }
    }
  }, [campaignId, cursorArquivos, carregarArquivos]);

  useEffect(() => {
    recursosGeracaoRef.current += 1;
    preparandoFormularioRef.current = false;
    setPreparandoFormulario(false);
    // Dados auxiliares pertencem à campanha atual e só são buscados quando
    // o formulário ou o seletor de anexos realmente precisa deles.
    personagensCarregadosRef.current = papel === "espectador";
    arquivosCarregadosRef.current = false;
    arquivosRecarregarPendenteRef.current = false;
    setMembrosOffset(0);
    setMembrosTemMais(false);
    personagensCarregandoRef.current = false;
    membrosCarregandoRef.current = false;
    arquivosCarregandoRef.current = false;
    setPersonagens([]);
    setCursorPersonagens(null);
    setCarregandoMaisPersonagens(false);
    setMembros([]);
    setArquivos([]);
    setCursorArquivos(null);
    setCarregandoPersonagens(false);
    setCarregandoMembros(false);
    setCarregandoArquivos(false);
    jogadorCompartilhaRef.current = true;
    setJogadorCompartilha(true);
    regrasNotasCarregadasRef.current = false;
  }, [campaignId, papel]);

  const abrirEdicao = async (n: Anotacao | null) => {
    if (preparandoFormularioRef.current) return;
    const g = recursosGeracaoRef.current;
    preparandoFormularioRef.current = true;
    setPreparandoFormulario(true);
    try {
      if (papel === "jogador") await carregarRegrasNotas();
      if (g !== recursosGeracaoRef.current) return;
      if (aba === "diario") void carregarPersonagens();
      const visibilidade = n
        ? (papel === "jogador" && !jogadorCompartilhaRef.current ? "privada" : n.visibility)
        : "privada";
      setEditando(n);
      setNovo(n === null);
      setForm(n
        ? { title: n.title, content: n.content, category: n.category ?? "livre", characterId: n.characterId ?? "", important: !!n.important, visibility: visibilidade, recipients: (n.recipients ?? []) as string[] }
        : { title: "", content: "", category: aba === "mestre" ? "planejamento" : "livre", characterId: "", important: false, visibility: visibilidade, recipients: [] });
      if (visibilidade === "selecionada") void carregarMembros(false, n?.recipients ?? []);
    } catch (e) {
      if (g === recursosGeracaoRef.current) setErro(e instanceof Error ? e.message : "Não foi possível preparar o formulário.");
    } finally {
      if (g === recursosGeracaoRef.current) {
        preparandoFormularioRef.current = false;
        setPreparandoFormulario(false);
      }
    }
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
                <select value={form.characterId} onChange={(e) => setForm({ ...form, characterId: e.target.value })} disabled={carregandoPersonagens}>
                  <option value="">{carregandoPersonagens ? "Carregando personagens…" : "Sem personagem vinculado"}</option>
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
            <select aria-label="Visibilidade da anotação" value={form.visibility} onChange={(e) => {
              const visibility = e.target.value as Anotacao["visibility"];
              setForm({ ...form, visibility });
              if (visibility === "selecionada") void carregarMembros(false, form.recipients);
            }}>
              {(compartilhamentoBloqueado ? VISIBILIDADES.filter((v) => v.v === "privada") : VISIBILIDADES).map((v) => <option key={v.v} value={v.v}>{v.l}</option>)}
            </select>
            <label><input type="checkbox" checked={form.important} onChange={(e) => setForm({ ...form, important: e.target.checked })} /> Importante</label>
          </div>
          {compartilhamentoBloqueado && editando && editando.visibility !== "privada" && (
            <p className="dica">O mestre não permite compartilhamento nesta campanha — ao salvar, esta anotação volta a ser "Somente eu".</p>
          )}
          {form.visibility === "selecionada" && (
            <div className="linha">
              {carregandoMembros && <span className="meta">Carregando participantes…</span>}
              {!carregandoMembros && membros.length === 0 && <span className="meta">Nenhum participante disponível.</span>}
              {!carregandoMembros && membros
                .filter((m) => m.status === "ativo" || form.recipients.includes(m.userId))
                .map((m) => (
                  <label key={m.membershipId}>
                    <input type="checkbox" checked={form.recipients.includes(m.userId)}
                      onChange={(e) => setForm({ ...form, recipients: e.target.checked ? [...form.recipients, m.userId] : form.recipients.filter((r) => r !== m.userId) })} />
                    {" "}{m.displayName ?? m.username}
                    {m.status !== "ativo" && <span className="meta"> (inativo — desmarque para remover)</span>}
                  </label>
                ))}
              {membrosTemMais && (
                <button type="button" className="secundario" disabled={carregandoMembros}
                  onClick={() => void carregarMembros(true)}>
                  {carregandoMembros ? "Carregando…" : "Carregar mais destinatários"}
                </button>
              )}
            </div>
          )}
          <div className="linha">
            <button onClick={salvar} disabled={!form.title.trim()}>Salvar</button>
            <button className="secundario" onClick={() => { setEditando(null); setNovo(false); }}>Cancelar</button>
          </div>
        </div>
      )}

      {!novo && !editando && podeEscrever && (
        <button className="secundario" disabled={preparandoFormulario} onClick={() => void abrirEdicao(null)}>
          {preparandoFormulario ? "Preparando formulário…" : aba === "mestre" ? "Nova anotação do mestre" : "Nova anotação"}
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
                <select autoFocus value="" disabled={carregandoArquivos} onChange={(e) => void anexar(n.id, e.target.value)} onBlur={() => setAnexando(null)}>
                  <option value="">Escolher arquivo da biblioteca…</option>
                  {carregandoArquivos && <option value="" disabled>Carregando arquivos…</option>}
                  {!carregandoArquivos && arquivos.length === 0 && <option value="" disabled>Nenhum arquivo aprovado.</option>}
                  {arquivos.map((a) => <option key={a.id} value={a.id}>{a.displayName}</option>)}
                </select>
                {cursorArquivos && (
                  <button type="button" className="secundario" disabled={carregandoArquivos}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void carregarMaisArquivos()}>
                    {carregandoArquivos ? "Carregando…" : "Carregar mais arquivos"}
                  </button>
                )}
              </div>
            )}
            <div className="linha">
              <span className="dica">{new Date(n.updatedAt).toLocaleString("pt-BR")}</span>
              {n.ehMinha && (
                <>
                  <button className="secundario" onClick={() => {
                    const proximo = anexando === n.id ? null : n.id;
                    setAnexando(proximo);
                    if (proximo) void carregarArquivos();
                  }}>Anexar</button>
                  <button className="secundario" onClick={() => alternarImportante(n)}>{n.important ? "Desmarcar" : "Marcar importante"}</button>
                  <button className="secundario" disabled={preparandoFormulario} onClick={() => void abrirEdicao(n)}>Editar</button>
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
