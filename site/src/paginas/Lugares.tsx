// Cadastro e diretório dos lugares físicos da campanha.
// É separado de Território: território organiza a geografia; lugar é uma
// casa, igreja, comércio, estabelecimento ou ponto físico visitável.
// Inclui o Editor Cartográfico-1: o Mestre posiciona lugares no mapa
// (posX/posY normalizados 0-1) sem tocar em characters.currentPlaceId.
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { api, ApiError, type LugarCampanha, type LugarInput, type TipoLugar, type Territorio } from "../api";
import { EstadoCarregando, EstadoErro } from "../EstadoFeedback";
import EstadoVazio from "../EstadoVazio";

interface Props { campaignId: string; souMestre: boolean; }

interface FormLugar {
  alvo: LugarCampanha | null;
  nome: string;
  placeTypeId: string;
  tipoCustom: string;
  territoryId: string;
  parentId: string;
  acesso: "livre" | "condicionado" | "restrito";
  acessoRegra: string;
  posX: string;
  posY: string;
  descricao: string;
}

interface MarcadorEditor {
  id: string;
  nome: string;
  x: number | null;
  y: number | null;
  tipo: string;
}

const CATEGORIAS: Record<string, string> = {
  moradia_urbanismo: "Moradia e urbanismo",
  alimentacao_varejo: "Alimentação e comércio",
  lazer_social: "Lazer e vida noturna",
  hospedagem_turismo: "Hospedagem e turismo",
  servicos_pessoais: "Serviços",
  saude_educacao_comunidade: "Saúde, educação e comunidade",
  mobilidade_automoveis: "Mobilidade e automóveis",
  agricultura_pecuaria: "Agricultura e pecuária",
  industria_producao: "Indústria e produção",
};

const slugDe = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);

function formVazio(): FormLugar {
  return { alvo: null, nome: "", placeTypeId: "", tipoCustom: "", territoryId: "", parentId: "",
    acesso: "livre", acessoRegra: "", posX: "", posY: "", descricao: "" };
}

export default function Lugares({ campaignId, souMestre }: Props) {
  const [lugares, setLugares] = useState<LugarCampanha[] | null>(null);
  const [tipos, setTipos] = useState<TipoLugar[]>([]);
  const [territorios, setTerritorios] = useState<Territorio[]>([]);
  const [form, setForm] = useState<FormLugar | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [erroForm, setErroForm] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [incluirArquivados, setIncluirArquivados] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [arquivando, setArquivando] = useState<LugarCampanha | null>(null);

  // ---------- Editor cartográfico ----------
  const [editorAberto, setEditorAberto] = useState(false);
  const [marcadores, setMarcadores] = useState<MarcadorEditor[]>([]);
  const [mapaArquivoId, setMapaArquivoId] = useState<string | null>(null);
  const [arquivosMapa, setArquivosMapa] = useState<Array<{ id: string; displayName: string; fileName: string }>>([]);
  const [arrastandoId, setArrastandoId] = useState<string | null>(null);
  const [salvandoEditor, setSalvandoEditor] = useState(false);
  const [editorStatus, setEditorStatus] = useState<{ tipo: "ok" | "erro" | null; mensagem: string }>({ tipo: null, mensagem: "" });
  const [arrastandoDeLista, setArrastandoDeLista] = useState<{ id: string; nome: string } | null>(null);
  const [posicaoPendenteTeclado, setPosicaoPendenteTeclado] = useState<{ id: string; x: string; y: string } | null>(null);

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      const [l, t, terr, arquivos] = await Promise.all([
        api.lugares(campaignId, { busca: busca.trim() || undefined, incluirArquivados, limite: 200 }),
        tipos.length ? Promise.resolve({ tipos }) : api.tiposLugar(),
        api.territorios(campaignId),
        souMestre ? api.listarArquivos(campaignId).catch(() => null) : Promise.resolve(null),
      ]);
      setLugares(l.lugares);
      setTipos(t.tipos);
      setTerritorios(terr.territorios);
      setArquivosMapa(arquivos?.arquivos ?? []);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível carregar os lugares.");
    }
  }, [campaignId, busca, incluirArquivados, tipos, souMestre]);

  useEffect(() => { void carregar(); }, [carregar]);

  const tipoPorId = useMemo(() => new Map(tipos.map((t) => [String(t.id), t])), [tipos]);
  const territorioPorId = useMemo(() => new Map(territorios.map((t) => [t.id, t.nome])), [territorios]);
  const grupos = useMemo(() => {
    const m = new Map<string, TipoLugar[]>();
    for (const t of tipos) {
      if (!m.has(t.categoria)) m.set(t.categoria, []);
      m.get(t.categoria)!.push(t);
    }
    return [...m.entries()].sort(([a], [b]) => (CATEGORIAS[a] ?? a).localeCompare(CATEGORIAS[b] ?? b, "pt-BR"));
  }, [tipos]);

  // Lugares com posição (visíveis no mapa) e sem posição (pendentes).
  const lugaresAtivos = useMemo(() => (lugares ?? []).filter((l) => !l.arquivado), [lugares]);
  const lugaresComPos = useMemo(() => lugaresAtivos.filter((l) => l.posX != null && l.posY != null), [lugaresAtivos]);
  const lugaresSemPos = useMemo(() => lugaresAtivos.filter((l) => l.posX == null || l.posY == null), [lugaresAtivos]);
  const mapasDisponiveis = useMemo(() => {
    // Inclui arquivos da biblioteca ainda não usados por nenhum lugar, para
    // permitir associar a primeira imagem sem criar um vínculo prévio.
    const ids = [...new Set(["", ...arquivosMapa.map((a) => a.id), ...lugaresAtivos.map((l) => l.mapaFileId ?? "")])];
    return ids.map((id) => {
      const arquivo = id ? arquivosMapa.find((a) => a.id === id) : undefined;
      return {
        id,
        nome: id ? arquivo?.displayName || arquivo?.fileName || `Mapa ${id.slice(0, 8)}` : "Sem imagem de mapa",
      };
    });
  }, [lugaresAtivos, arquivosMapa]);

  // O conjunto visível depende do mapa selecionado: nunca misture coordenadas
  // normalizadas de imagens diferentes na mesma superfície.
  useEffect(() => {
    setMarcadores(lugaresComPos.filter((l) => (l.mapaFileId ?? "") === (mapaArquivoId ?? "")).map((l) => ({
      id: l.id, nome: l.nome, x: l.posX!, y: l.posY!,
      tipo: (l.placeTypeId ? tipoPorId.get(String(l.placeTypeId))?.nome : l.tipo) || "Lugar",
    })));
  }, [lugaresComPos, mapaArquivoId, tipoPorId]);

  // ---------- Editor: salvar coordenadas ----------
  const salvarMarcador = async (id: string, x: number, y: number) => {
    setSalvandoEditor(true);
    try {
      await api.lugarAtualizar(campaignId, id, { posX: x, posY: y, mapaFileId: mapaArquivoId });
      setMarcadores((prev) => prev.map((m) => m.id === id ? { ...m, x, y } : m));
      setEditorStatus({ tipo: "ok", mensagem: "Posição salva no mapa." });
      await carregar();
    } catch (e) {
      // Reverte a alteração otimista para a última posição confirmada pelo servidor.
      const persistido = (lugares ?? []).find((p) => p.id === id && !p.arquivado);
      setMarcadores((prev) => persistido?.posX != null && persistido.posY != null
        ? prev.map((m) => m.id === id ? { ...m, x: persistido.posX!, y: persistido.posY! } : m)
        : prev.filter((m) => m.id !== id));
      setEditorStatus({ tipo: "erro", mensagem: e instanceof Error ? e.message : "Não foi possível salvar a posição." });
    } finally { setSalvandoEditor(false); }
  };

  const removerPosicao = async (id: string, nome: string) => {
    if (!window.confirm(`Remover a posição do mapa de “${nome}”? O registro do lugar é preservado.`)) return;
    setSalvandoEditor(true);
    try {
      await api.lugarAtualizar(campaignId, id, { posX: null, posY: null });
      setMarcadores((prev) => prev.filter((m) => m.id !== id));
      setEditorStatus({ tipo: "ok", mensagem: "Posição removida. O lugar foi para a lista de pendentes." });
      await carregar();
    } catch (e) {
      setEditorStatus({ tipo: "erro", mensagem: e instanceof Error ? e.message : "Não foi possível remover a posição." });
    } finally { setSalvandoEditor(false); }
  };

  // Coordenada do mouse/touch dentro da área efetivamente ocupada pela imagem do mapa (0-1).
  // Quando object-fit: contain deixa letterboxing, só a parte ocupada pela imagem conta.
  const coordenadaDoEvento = (e: React.PointerEvent | React.MouseEvent): { x: number | null; y: number | null } => {
    const el = e.currentTarget as HTMLElement;
    const img = el.querySelector("img.mapa-fundo") as HTMLImageElement | null;
    let rect: DOMRect;
    if (img && img.complete && img.naturalWidth > 0) {
      // Retângulo efetivo da imagem dentro do container (considera object-fit contain).
      const cr = img.getBoundingClientRect();
      rect = cr;
    } else {
      rect = el.getBoundingClientRect();
    }
    const clientX = e.clientX;
    const clientY = e.clientY;
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return { x, y };
  };

  const abrirEditor = () => {
    setErroForm(null);
    setEditorStatus({ tipo: null, mensagem: "" });
    // Abre primeiro mapa já associado; os demais ficam selecionáveis no editor.
    const arquivo = lugaresAtivos.find((l) => l.mapaFileId)?.mapaFileId ?? null;
    setMapaArquivoId(arquivo);
    setMarcadores(lugaresComPos.filter((l) => (l.mapaFileId ?? "") === (arquivo ?? "")).map((l) => ({
      id: l.id, nome: l.nome, x: l.posX!, y: l.posY!,
      tipo: (l.placeTypeId ? tipoPorId.get(String(l.placeTypeId))?.nome : l.tipo) || "Lugar",
    })));
    setEditorAberto(true);
  };

  const fecharEditor = () => {
    setEditorAberto(false);
    setArrastandoId(null);
    setArrastandoDeLista(null);
    setPosicaoPendenteTeclado(null);
  };

  const posicionarPendente = (id: string, nome: string, x: number, y: number) => {
    setMarcadores((prev) => [...prev.filter((m) => m.id !== id), { id, nome, x, y, tipo: "Lugar" }]);
    void salvarMarcador(id, x, y);
    setArrastandoDeLista(null);
    setPosicaoPendenteTeclado(null);
  };

  // ---------- Formulário existente ----------
  const abrirNovo = () => { setErroForm(null); setForm(formVazio()); };
  const abrirEditar = (l: LugarCampanha) => {
    setErroForm(null);
    const tipoConhecido = l.placeTypeId ? tipos.some((t) => t.id === l.placeTypeId) : false;
    setForm({
      alvo: l, nome: l.nome, placeTypeId: tipoConhecido ? String(l.placeTypeId) : "__custom__",
      tipoCustom: tipoConhecido ? "" : l.tipo, territoryId: l.territoryId ?? "",
      parentId: l.parentId ?? "", acesso: l.acesso,
      acessoRegra: l.acessoRegra ?? "", posX: l.posX == null ? "" : String(l.posX),
      posY: l.posY == null ? "" : String(l.posY),
      descricao: typeof l.data?.descricao === "string" ? l.data.descricao : "",
    });
  };

  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    if (!form || ocupado) return;
    if ((form.posX.trim() === "") !== (form.posY.trim() === "")) {
      setErroForm("Preencha X e Y juntos ou deixe os dois vazios.");
      return;
    }
    if (form.acesso === "condicionado" && !form.acessoRegra.trim()) {
      setErroForm("Explique a condição de entrada.");
      return;
    }
    const tipoSelecionado = tipoPorId.get(form.placeTypeId);
    const tipo = tipoSelecionado?.slug ?? slugDe(form.tipoCustom);
    if (!tipo) { setErroForm("Escolha um tipo do catálogo ou informe um tipo personalizado."); return; }
    const x = form.posX.trim() === "" ? null : Number(form.posX);
    const y = form.posY.trim() === "" ? null : Number(form.posY);
    if (x !== null && (!Number.isFinite(x) || x < 0 || x > 1) || y !== null && (!Number.isFinite(y) || y < 0 || y > 1)) {
      setErroForm("As posições X e Y precisam estar entre 0 e 1.");
      return;
    }
    setOcupado(true); setErroForm(null);
    try {
      const data = { ...(form.alvo?.data ?? {}) };
      if (form.descricao.trim()) data.descricao = form.descricao.trim();
      else delete data.descricao;
      const payload: LugarInput = {
        nome: form.nome.trim(), tipo,
        placeTypeId: tipoSelecionado?.id ?? null,
        territoryId: form.territoryId || null,
        parentId: form.parentId || null,
        acesso: form.acesso,
        acessoRegra: form.acesso === "condicionado" ? form.acessoRegra.trim() : null,
        posX: x, posY: y, data,
      };
      if (form.alvo) {
        const { tipo: _tipoImutavel, ...patch } = payload;
        await api.lugarAtualizar(campaignId, form.alvo.id, patch);
      } else await api.lugarCriar(campaignId, payload);
      setForm(null);
      await carregar();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setErroForm("Já existe um local com dados conflitantes. Confira o nome e tente novamente.");
      else setErroForm(e instanceof Error ? e.message : "Não foi possível salvar o lugar.");
    } finally { setOcupado(false); }
  };

  const confirmarArquivar = async () => {
    if (!arquivando || ocupado) return;
    setOcupado(true);
    try {
      await api.lugarArquivar(campaignId, arquivando.id);
      setArquivando(null);
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível arquivar o lugar.");
    } finally { setOcupado(false); }
  };

  // ---------- Render do editor cartográfico ----------
  const renderEditor = () => (
    <section className="cartao editor-cartografico" aria-label="Editor cartográfico">
      <div className="linha-entre">
        <div>
          <h3>Editor cartográfico — posicionar lugares no mapa</h3>
          <p className="meta">Selecione um lugar pendente e clique no mapa (ou arraste-o até lá). Arraste um marcador existente para reposicioná-lo; cada marcador pertence à imagem selecionada.</p>
        </div>
        <button type="button" className="secundario" onClick={fecharEditor} disabled={salvandoEditor}>Fechar editor</button>
      </div>

      {editorStatus.tipo && <div className={`editor-status ${editorStatus.tipo}`} role="status">{editorStatus.mensagem}</div>}
      {salvandoEditor && <div className="editor-status" role="status">Salvando…</div>}

      {mapasDisponiveis.length > 1 && (
        <label className="editor-mapa-seletor">
          Mapa em edição
          <select value={mapaArquivoId ?? ""} onChange={(e) => setMapaArquivoId(e.target.value || null)}>
            {mapasDisponiveis.map((m) => <option key={m.id || "sem-imagem"} value={m.id}>{m.nome}</option>)}
          </select>
        </label>
      )}

      <div className="editor-area">
        {/* Mapa */}
        <div
          className={`mapa-container${mapaArquivoId ? "" : " sem-imagem"}`}
          role="region"
          aria-label="Mapa da campanha"
          onClick={(e) => {
            if (!arrastandoDeLista) return;
            const { x, y } = coordenadaDoEvento(e);
            if (x != null && y != null) posicionarPendente(arrastandoDeLista.id, arrastandoDeLista.nome, x, y);
          }}
          onDragOver={(e) => { if (arrastandoDeLista) e.preventDefault(); }}
          onDrop={(e) => {
            e.preventDefault();
            if (!arrastandoDeLista) return;
            const { x, y } = coordenadaDoEvento(e as unknown as React.MouseEvent);
            if (x != null && y != null) posicionarPendente(arrastandoDeLista.id, arrastandoDeLista.nome, x, y);
          }}
          onPointerMove={(e) => {
            if (!arrastandoId) return;
            const { x, y } = coordenadaDoEvento(e);
            if (x == null || y == null) return;
            setMarcadores((prev) => prev.map((m) => m.id === arrastandoId ? { ...m, x, y } : m));
          }}
          onPointerUp={(e) => {
            if (!arrastandoId) return;
            const { x, y } = coordenadaDoEvento(e);
            if (x == null || y == null) { setArrastandoId(null); return; }
            void salvarMarcador(arrastandoId, x, y);
            setArrastandoId(null);
          }}
          onPointerCancel={() => {
            if (arrastandoId) {
              const persistido = (lugares ?? []).find((p) => p.id === arrastandoId && !p.arquivado);
              if (persistido?.posX != null && persistido.posY != null) {
                setMarcadores((prev) => prev.map((m) => m.id === arrastandoId ? { ...m, x: persistido.posX!, y: persistido.posY! } : m));
              }
            }
            setArrastandoId(null);
          }}
        >
          {mapaArquivoId ? (
            <img className="mapa-fundo" src={api.urlArquivo(campaignId, mapaArquivoId)} alt="Mapa da campanha" />
          ) : (
            <div className="mapa-vazio">Sem imagem de mapa configurada. As coordenadas ainda são salvas normalizadas (0-1).</div>
          )}
          {marcadores.map((m) => (
            <div
              key={m.id}
              className="marcador"
              style={{
                left: `${(m.x ?? 0) * 100}%`,
                top: `${(m.y ?? 0) * 100}%`,
              }}
            >
              <button
                type="button"
                className="marcador-arrastar"
                aria-label={`Mover marcador ${m.nome} — X ${(m.x ?? 0).toFixed(2)}, Y ${(m.y ?? 0).toFixed(2)}`}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setArrastandoId(m.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    if (arrastandoId === m.id) {
                      void salvarMarcador(m.id, m.x, m.y);
                      setArrastandoId(null);
                    } else {
                      setArrastandoId(m.id);
                      setEditorStatus({ tipo: "ok", mensagem: "Marcador selecionado. Use as setas para ajustar e Enter para salvar; Esc cancela." });
                    }
                    return;
                  }
                  if (e.key === "Escape" && arrastandoId === m.id) {
                    e.preventDefault();
                    const persistido = (lugares ?? []).find((p) => p.id === m.id && !p.arquivado);
                    if (persistido?.posX != null && persistido.posY != null) {
                      setMarcadores((prev) => prev.map((item) => item.id === m.id ? { ...item, x: persistido.posX!, y: persistido.posY! } : item));
                    }
                    setArrastandoId(null);
                    return;
                  }
                  if (arrastandoId !== m.id) return;
                  const passo = e.shiftKey ? 0.05 : 0.01;
                  const deltaPorTecla: Record<string, [number, number]> = {
                    ArrowLeft: [-passo, 0],
                    ArrowRight: [passo, 0],
                    ArrowUp: [0, -passo],
                    ArrowDown: [0, passo],
                  };
                  const delta = deltaPorTecla[e.key];
                  if (!delta) return;
                  e.preventDefault();
                  setMarcadores((prev) => prev.map((item) => item.id === m.id
                    ? { ...item, x: Math.min(1, Math.max(0, item.x + delta[0])), y: Math.min(1, Math.max(0, item.y + delta[1])) }
                    : item));
                }}
                onBlur={() => setArrastandoId((atual) => atual === m.id ? null : atual)}
              >
                <span className="marcador-ponto" />
                <span className="marcador-rotulo">{m.nome}</span>
              </button>
              <button
                type="button"
                className="marcador-remover"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => { e.stopPropagation(); void removerPosicao(m.id, m.nome); }}
                aria-label={`Remover posição de ${m.nome}`}
              >&times;</button>
            </div>
          ))}
        </div>

        {/* Lista de pendentes (sem posição) */}
        <div className="editor-painel-lado">
          <h4>Lugares sem posição no mapa</h4>
          <p className="meta">Arraste para o mapa para posicionar.</p>
          {lugaresSemPos.length === 0 && <p className="meta sutil">Todos os lugares ativos já têm posição.</p>}
          <div className="lista-pendentes">
            {lugaresSemPos.map((l) => (
              <button
                type="button"
                key={l.id}
                className="pendente-item"
                draggable={true}
                onDragStart={(e) => {
                  e.stopPropagation();
                  e.dataTransfer?.setDragImage?.(new Image(), 0, 0);
                  setArrastandoDeLista({ id: l.id, nome: l.nome });
                  setPosicaoPendenteTeclado({ id: l.id, x: "0.5", y: "0.5" });
                }}
                onDragEnd={() => setArrastandoDeLista(null)}
                onClick={() => {
                  const selecionar = arrastandoDeLista?.id !== l.id;
                  setArrastandoDeLista(selecionar ? { id: l.id, nome: l.nome } : null);
                  setPosicaoPendenteTeclado(selecionar ? { id: l.id, x: "0.5", y: "0.5" } : null);
                }}
                aria-pressed={arrastandoDeLista?.id === l.id}
              >
                <span className="pendente-nome">{l.nome}</span>
                <span className="pendente-tipo">{l.placeTypeId ? tipoPorId.get(String(l.placeTypeId))?.nome : l.tipo}</span>
              </button>
            ))}
          </div>
          {arrastandoDeLista && posicaoPendenteTeclado?.id === arrastandoDeLista.id && (
            <form
              className="editor-posicao-teclado"
              onSubmit={(e) => {
                e.preventDefault();
                const x = Number(posicaoPendenteTeclado.x);
                const y = Number(posicaoPendenteTeclado.y);
                if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
                  setEditorStatus({ tipo: "erro", mensagem: "As coordenadas precisam estar entre 0 e 1." });
                  return;
                }
                posicionarPendente(arrastandoDeLista.id, arrastandoDeLista.nome, x, y);
              }}
            >
              <strong>Posicionar {arrastandoDeLista.nome} pelo teclado</strong>
              <label>
                Coordenada X (0–1)
                <input aria-label="Coordenada X" type="number" min="0" max="1" step="0.01" required
                  value={posicaoPendenteTeclado.x}
                  onChange={(e) => setPosicaoPendenteTeclado((atual) => atual ? { ...atual, x: e.target.value } : atual)} />
              </label>
              <label>
                Coordenada Y (0–1)
                <input aria-label="Coordenada Y" type="number" min="0" max="1" step="0.01" required
                  value={posicaoPendenteTeclado.y}
                  onChange={(e) => setPosicaoPendenteTeclado((atual) => atual ? { ...atual, y: e.target.value } : atual)} />
              </label>
              <button type="submit" disabled={salvandoEditor}>Salvar posição</button>
              <button type="button" className="secundario" onClick={() => {
                setArrastandoDeLista(null);
                setPosicaoPendenteTeclado(null);
              }}>Cancelar</button>
            </form>
          )}
        </div>
      </div>
    </section>
  );

  return (
    <div className="lugares-campanha">
      <section className="cartao">
        <div className="linha-entre">
          <div>
            <h2>Lugares físicos</h2>
            <p className="meta">Cadastre casas, apartamentos, igrejas/templos, comércios, bares, hotéis, locais de trabalho e outros pontos da cidade.</p>
          </div>
          <div className="linha">
            {souMestre && <button type="button" onClick={abrirNovo}>Cadastrar lugar</button>}
            {souMestre && <button type="button" onClick={abrirEditor} className="destaque">Editor do mapa</button>}
          </div>
        </div>
        <div className="linha-entre">
          <label>Buscar lugar<input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome do lugar…" /></label>
          {souMestre && <label className="check"><input type="checkbox" checked={incluirArquivados} onChange={(e) => setIncluirArquivados(e.target.checked)} /> Mostrar arquivados</label>}
        </div>
        {erro && <EstadoErro aoTentarNovamente={() => void carregar()}>{erro}</EstadoErro>}
        {lugares === null && !erro && <EstadoCarregando>Carregando lugares…</EstadoCarregando>}
        {lugares !== null && lugares.length === 0 && <EstadoVazio icone="vazio-lista">Nenhum lugar cadastrado com esse filtro.</EstadoVazio>}
        {lugares !== null && lugares.length > 0 && (
          <div className="lista-lugares">
            {lugares.map((l) => {
              const tipo = l.placeTypeId ? tipoPorId.get(String(l.placeTypeId)) : null;
              return (
                <article key={l.id} className="registro-cartao">
                  <div className="registro-campo"><span className="registro-rotulo">Lugar</span><strong>{l.nome}</strong></div>
                  <div className="registro-campo"><span className="registro-rotulo">Tipo</span><span>{tipo?.nome ?? l.tipo}</span></div>
                  <div className="registro-campo"><span className="registro-rotulo">Território</span><span>{l.territoryId ? territorioPorId.get(l.territoryId) ?? "Território não encontrado" : "Não vinculado"}</span></div>
                  <div className="registro-campo"><span className="registro-rotulo">Acesso</span><span>{l.acesso === "livre" ? "Livre" : l.acesso === "condicionado" ? `Condicionado: ${l.acessoRegra ?? "—"}` : "Restrito"}</span></div>
                  <div className="registro-campo"><span className="registro-rotulo">Posição do mapa</span><span>{l.posX == null || l.posY == null ? "Não definida (sem cálculo de distância no Uber)" : `X ${l.posX.toFixed(3)} · Y ${l.posY.toFixed(3)}`}</span></div>
                  {typeof l.data?.descricao === "string" && <p className="meta">{l.data.descricao}</p>}
                  {l.arquivado && <span className="badge">Arquivado</span>}
                  {souMestre && !l.arquivado && (
                    <div className="registro-acoes">
                      <button type="button" className="mini secundario" onClick={() => abrirEditar(l)}>Editar</button>
                      <button type="button" className="mini perigo" onClick={() => setArquivando(l)}>Arquivar</button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {editorAberto && renderEditor()}

      {form && (
        <section className="cartao">
          <h3>{form.alvo ? `Editar lugar: ${form.alvo.nome}` : "Cadastrar lugar físico"}</h3>
          <form className="formulario" onSubmit={(e) => void salvar(e)}>
            <label>Nome<input value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} maxLength={200} required /></label>
            <label>Tipo de lugar
              <select value={form.placeTypeId} onChange={(e) => setForm({ ...form, placeTypeId: e.target.value, tipoCustom: "" })} required disabled={!!form.alvo}>
                <option value="">Escolha um tipo…</option>
                {grupos.map(([categoria, lista]) => (
                  <optgroup key={categoria} label={CATEGORIAS[categoria] ?? categoria}>
                    {lista.map((t) => <option key={t.id} value={String(t.id)}>{t.nome}</option>)}
                  </optgroup>
                ))}
                <option value="__custom__">Outro tipo (personalizado)</option>
              </select>
            </label>
            {form.placeTypeId === "__custom__" && (
              <label>Tipo personalizado<input value={form.tipoCustom} onChange={(e) => setForm({ ...form, tipoCustom: e.target.value })} placeholder="ex.: casa_prostituicao" maxLength={60} required disabled={!!form.alvo} /></label>
            )}
            <label>Território
              <select value={form.territoryId} onChange={(e) => setForm({ ...form, territoryId: e.target.value })}>
                <option value="">Sem território vinculado</option>
                {territorios.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
              </select>
            </label>
            <label>Dentro de outro lugar (opcional)
              <select value={form.parentId} onChange={(e) => setForm({ ...form, parentId: e.target.value })}>
                <option value="">Nenhum</option>
                {(lugares ?? []).filter((l) => !l.arquivado && l.id !== form.alvo?.id).map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
              </select>
            </label>
            <label>Acesso
              <select value={form.acesso} onChange={(e) => setForm({ ...form, acesso: e.target.value as FormLugar["acesso"] })}>
                <option value="livre">Livre</option>
                <option value="condicionado">Condicionado</option>
                <option value="restrito">Restrito</option>
              </select>
            </label>
            {form.acesso === "condicionado" && <label>Condição de entrada<input value={form.acessoRegra} onChange={(e) => setForm({ ...form, acessoRegra: e.target.value })} maxLength={500} required /></label>}
            <label>Descrição<textarea value={form.descricao} onChange={(e) => setForm({ ...form, descricao: e.target.value })} rows={3} maxLength={2000} /></label>
            <fieldset>
              <legend>Posição no mapa (opcional)</legend>
              <p className="meta">Use valores normalizados de 0 a 1. A posição é usada para estimar distâncias do Uber. Deixe os dois campos vazios se o local ainda não tiver posição.</p>
              <div className="grade-2">
                <label>Coordenada X<input type="number" step="0.001" min="0" max="1" value={form.posX} onChange={(e) => setForm({ ...form, posX: e.target.value })} /></label>
                <label>Coordenada Y<input type="number" step="0.001" min="0" max="1" value={form.posY} onChange={(e) => setForm({ ...form, posY: e.target.value })} /></label>
              </div>
            </fieldset>
            {erroForm && <p className="erro" role="alert">{erroForm}</p>}
            <div className="linha">
              <button type="submit" disabled={ocupado}>{ocupado ? "Salvando…" : form.alvo ? "Salvar alterações" : "Cadastrar lugar"}</button>
              <button type="button" className="secundario" disabled={ocupado} onClick={() => setForm(null)}>Cancelar</button>
            </div>
          </form>
        </section>
      )}

      {arquivando && (
        <section className="cartao" role="alertdialog" aria-label="Confirmar arquivamento">
          <h3>Arquivar lugar?</h3>
          <p>O lugar {arquivando.nome} sairá da listagem ativa. O registro histórico será preservado.</p>
          <div className="linha">
            <button type="button" className="perigo" disabled={ocupado} onClick={() => void confirmarArquivar()}>Confirmar arquivamento</button>
            <button type="button" className="secundario" disabled={ocupado} onClick={() => setArquivando(null)}>Cancelar</button>
          </div>
        </section>
      )}
    </div>
  );
}
