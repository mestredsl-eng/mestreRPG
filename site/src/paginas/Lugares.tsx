// Cadastro e diretório dos lugares físicos da campanha.
// É separado de Território: território organiza a geografia; lugar é uma
// casa, igreja, comércio, estabelecimento ou ponto físico visitável.
// Inclui o Editor Cartográfico-1: o Mestre posiciona lugares no mapa
// (posX/posY normalizados 0-1) sem tocar em characters.currentPlaceId.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { api, ApiError, type ArquivoBiblioteca, type CaminhoCampanha, type CaminhoInput, type LugarCampanha, type LugarInput, type PontoCaminho, type SentidoCaminho, type TipoLugar, type Territorio } from "../api";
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

interface Arrasto {
  id: string;
  ponteiro: number;
  pendente: boolean;
  inicioX: number;
  inicioY: number;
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
  const geracaoCarregamento = useRef(0);

  // ---------- Editor cartográfico ----------
  const [editorAberto, setEditorAberto] = useState(false);
  const [mapaEscolhido, setMapaEscolhido] = useState<string | null>();
  const [arquivosMapa, setArquivosMapa] = useState<ArquivoBiblioteca[]>([]);
  const [estadoArquivosMapa, setEstadoArquivosMapa] = useState<"carregando" | "pronto" | "erro">("carregando");
  const mapaRef = useRef<HTMLDivElement>(null);
  const arrasto = useRef<Arrasto | null>(null);
  const [previa, setPrevia] = useState<{ id: string; x: number; y: number } | null>(null);
  const [posicaoTeclado, setPosicaoTeclado] = useState<{ id: string; x: string; y: string } | null>(null);
  const [movendoTeclado, setMovendoTeclado] = useState<string | null>(null);
  const ignorarClick = useRef(false);
  const [salvandoEditor, setSalvandoEditor] = useState(false);
  const [editorStatus, setEditorStatus] = useState<{ tipo: "ok" | "erro" | null; mensagem: string }>({ tipo: null, mensagem: "" });
  // N-MAPA-3 — caminhos físicos ligados a endpoints explícitos.
  const [caminhos, setCaminhos] = useState<CaminhoCampanha[]>([]);
  const [lugaresEndpoints, setLugaresEndpoints] = useState<LugarCampanha[]>([]);
  // Overrides de posição feitos enquanto a paginação ainda está carregando.
  // A resposta tardia das páginas não pode sobrescrever um PATCH confirmado.
  const lugaresEndpointsAlterados = useRef(new Map<string, LugarCampanha>());
  const [caminhoFormAberto, setCaminhoFormAberto] = useState(false);
  const [caminhoEditandoId, setCaminhoEditandoId] = useState<string | null>(null);
  const [caminhoOrigemId, setCaminhoOrigemId] = useState("");
  const [caminhoDestinoId, setCaminhoDestinoId] = useState("");
  const [caminhoTipo, setCaminhoTipo] = useState("rua");
  const [caminhoSentido, setCaminhoSentido] = useState<SentidoCaminho>("bidirecional");
  const [caminhoAcesso, setCaminhoAcesso] = useState<"livre" | "condicionado" | "restrito">("livre");
  const [caminhoRegra, setCaminhoRegra] = useState("");
  const [caminhoVisibilidade, setCaminhoVisibilidade] = useState<"publica" | "mestre">("publica");
  const [pontosIntermediarios, setPontosIntermediarios] = useState<PontoCaminho[]>([]);
  // Mantém a mesma chave caso o POST seja gravado e a atualização da lista falhe.
  const caminhoRequestPendente = useRef<{ assinatura: string; requestId: string } | null>(null);


  const carregar = useCallback(async () => {
    const geracao = ++geracaoCarregamento.current;
    setErro(null);
    try {
      const [primeiraPagina, t, terr] = await Promise.all([
        api.lugares(campaignId, { busca: busca.trim() || undefined, incluirArquivados, limite: 200 }),
        tipos.length ? Promise.resolve({ tipos }) : api.tiposLugar(),
        api.territorios(campaignId),
      ]);
      const todosLugares = [...primeiraPagina.lugares];
      let cursor = primeiraPagina.nextCursor;
      const cursoresVisitados = new Set<string>();
      while (cursor && !cursoresVisitados.has(cursor)) {
        cursoresVisitados.add(cursor);
        const pagina = await api.lugares(campaignId, {
          busca: busca.trim() || undefined, incluirArquivados, limite: 200, cursor,
        });
        todosLugares.push(...pagina.lugares);
        cursor = pagina.nextCursor;
      }
      if (geracao !== geracaoCarregamento.current) return;
      setLugares(todosLugares);
      setTipos(t.tipos);
      setTerritorios(terr.territorios);
    } catch (e) {
      if (geracao === geracaoCarregamento.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível carregar os lugares.");
      }
    }
  }, [campaignId, busca, incluirArquivados, tipos]);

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
  const lugaresComPos = useMemo(() => (lugares ?? []).filter((l) => l.posX != null && l.posY != null && !l.arquivado), [lugares]);
  const lugaresSemPos = useMemo(() => (lugares ?? []).filter((l) => (l.posX == null || l.posY == null) && !l.arquivado), [lugares]);

  const lugaresPorEndpoint = new Map(lugaresEndpoints.map((l) => [l.id, l]));
  const opcoesLugaresCaminho = [...lugaresEndpoints]
    .filter((l) => !l.arquivado || l.id === caminhoOrigemId || l.id === caminhoDestinoId)
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  const mapas = new Map<string, string>();
  for (const f of arquivosMapa) mapas.set(f.id, f.displayName || f.fileName);
  const mapaDisponivel = (id?: string | null) => id && mapas.has(id) ? id : null;
  const primeiroMapa = lugaresComPos.map((l) => mapaDisponivel(l.mapaFileId)).find(Boolean) ?? null;
  const mapaArquivoId = mapaEscolhido === null || (mapaEscolhido && mapas.has(mapaEscolhido))
    ? mapaEscolhido : primeiroMapa;
  const marcadores = lugaresComPos.filter((l) => mapaDisponivel(l.mapaFileId) === mapaArquivoId);
  // Endpoints podem estar fora da primeira página do diretório; injeta os dois
  // selecionados no canvas para que continuem desenháveis sem depender do filtro.
  for (const id of [caminhoOrigemId, caminhoDestinoId]) {
    const endpoint = lugaresPorEndpoint.get(id);
    if (endpoint && endpoint.posX != null && endpoint.posY != null
      && mapaDisponivel(endpoint.mapaFileId) === mapaArquivoId
      && !marcadores.some((l) => l.id === endpoint.id)) {
      marcadores.push(endpoint);
    }
  }

  const origemCaminho = lugaresPorEndpoint.get(caminhoOrigemId) ?? null;
  const destinoCaminho = lugaresPorEndpoint.get(caminhoDestinoId) ?? null;
  const podeDesenharCaminho = !!mapaArquivoId && !!origemCaminho && !!destinoCaminho
    && origemCaminho.id !== destinoCaminho.id
    && origemCaminho.mapaFileId === mapaArquivoId && destinoCaminho.mapaFileId === mapaArquivoId
    && origemCaminho.posX != null && origemCaminho.posY != null
    && destinoCaminho.posX != null && destinoCaminho.posY != null;
  const geometriaCaminho: PontoCaminho[] = podeDesenharCaminho
    ? [
        { x: origemCaminho!.posX!, y: origemCaminho!.posY! },
        ...pontosIntermediarios,
        { x: destinoCaminho!.posX!, y: destinoCaminho!.posY! },
      ]
    : [];
  const caminhosDoMapa = caminhos.filter((r) =>
    !r.arquivado && r.mapaFileId === mapaArquivoId && (r.geometria?.length ?? 0) >= 2);
  const pendenteEmPrevia = lugaresSemPos.find((l) => l.id === previa?.id);
  if (pendenteEmPrevia) marcadores.push(pendenteEmPrevia);

  const salvarMarcador = async (id: string, x: number, y: number) => {
    if (salvandoEditor) return;
    setSalvandoEditor(true);
    setPrevia({ id, x, y });
    try {
      const { lugar } = await api.lugarAtualizar(campaignId, id, { posX: x, posY: y, mapaFileId: mapaArquivoId });
      lugaresEndpointsAlterados.current.set(id, lugar);
      setLugares((prev) => prev?.map((l) => l.id === id ? lugar : l) ?? null);
      setForm((prev) => prev?.alvo?.id === id ? {
        ...prev, alvo: lugar,
        posX: lugar.posX == null ? "" : String(lugar.posX),
        posY: lugar.posY == null ? "" : String(lugar.posY),
      } : prev);
      setLugaresEndpoints((prev) => prev.map((l) => l.id === id ? lugar : l));
      setEditorStatus({ tipo: "ok", mensagem: "Posição salva no mapa." });
    } catch (e) {
      setEditorStatus({ tipo: "erro", mensagem: e instanceof Error ? e.message : "Não foi possível salvar a posição." });
    } finally {
      // A prévia nunca substitui as coordenadas confirmadas pelo servidor.
      setPrevia(null);
      setSalvandoEditor(false);
    }
  };

  const removerPosicao = async (id: string, nome: string) => {
    if (salvandoEditor || !window.confirm(`Remover a posição do mapa de “${nome}”? O registro do lugar é preservado.`)) return;
    setSalvandoEditor(true);
    try {
      const { lugar } = await api.lugarAtualizar(campaignId, id, { posX: null, posY: null });
      lugaresEndpointsAlterados.current.set(id, lugar);
      setLugares((prev) => prev?.map((l) => l.id === id ? lugar : l) ?? null);
      setForm((prev) => prev?.alvo?.id === id ? { ...prev, alvo: lugar, posX: "", posY: "" } : prev);
      setLugaresEndpoints((prev) => prev.map((l) => l.id === id ? lugar : l));
      setEditorStatus({ tipo: "ok", mensagem: "Posição removida. O lugar foi para a lista de pendentes." });
    } catch (e) {
      setEditorStatus({ tipo: "erro", mensagem: e instanceof Error ? e.message : "Não foi possível remover a posição." });
    } finally { setSalvandoEditor(false); }
  };

  const coordenadaDoEvento = (e: PointerEvent | React.MouseEvent, dentro: boolean) => {
    const mapa = mapaRef.current;
    if (!mapa) return null;
    const img = mapa.querySelector("img");
    if (img && (!img.complete || !img.naturalWidth)) return null;
    const rect = (img ?? mapa).getBoundingClientRect();
    const largura = img ? rect.width : mapa.clientWidth;
    const altura = img ? rect.height : mapa.clientHeight;
    if (!largura || !altura) return null;
    const x = (e.clientX - rect.left - (img ? 0 : mapa.clientLeft)) / largura;
    const y = (e.clientY - rect.top - (img ? 0 : mapa.clientTop)) / altura;
    if (dentro && (x < 0 || x > 1 || y < 0 || y > 1)) return null;
    return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
  };

  const iniciarArrasto = (e: PointerEvent, id: string, pendente: boolean) => {
    if (e.button !== 0 || salvandoEditor || arrasto.current || caminhoFormAberto) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setMapaEscolhido(mapaArquivoId);
    arrasto.current = { id, ponteiro: e.pointerId, pendente, inicioX: e.clientX, inicioY: e.clientY };
  };

  const cancelarArrasto = (e: PointerEvent) => {
    if (arrasto.current?.ponteiro !== e.pointerId) return;
    arrasto.current = null;
    setPrevia(null);
  };

  const abrirEditor = () => {
    setErroForm(null);
    setEditorStatus({ tipo: null, mensagem: "" });
    if (!editorAberto) setEstadoArquivosMapa("carregando");
    setMapaEscolhido(undefined);
    setEditorAberto(true);
  };

  const novoCaminho = () => {
    caminhoRequestPendente.current = null;
    setCaminhoEditandoId(null);
    setCaminhoOrigemId("");
    setCaminhoDestinoId("");
    setCaminhoTipo("rua");
    setCaminhoSentido("bidirecional");
    setCaminhoAcesso("livre");
    setCaminhoRegra("");
    setCaminhoVisibilidade("publica");
    setPontosIntermediarios([]);
    setCaminhoFormAberto(true);
    setEditorStatus({ tipo: null, mensagem: "" });
  };

  const editarCaminho = (caminho: CaminhoCampanha) => {
    caminhoRequestPendente.current = null;
    setMapaEscolhido(caminho.mapaFileId ?? null);
    setCaminhoEditandoId(caminho.id);
    setCaminhoOrigemId(caminho.origemPlaceId);
    setCaminhoDestinoId(caminho.destinoPlaceId);
    setCaminhoTipo(caminho.tipo);
    setCaminhoSentido(caminho.sentido);
    setCaminhoAcesso(caminho.acesso ?? "livre");
    setCaminhoRegra(caminho.acessoRegra ?? "");
    setCaminhoVisibilidade(caminho.visibilidade ?? "publica");
    setPontosIntermediarios((caminho.geometria ?? []).slice(1, -1));
    setCaminhoFormAberto(true);
    setEditorStatus({ tipo: null, mensagem: "" });
  };

  const cancelarCaminho = () => {
    caminhoRequestPendente.current = null;
    setCaminhoFormAberto(false);
    setCaminhoEditandoId(null);
    setPontosIntermediarios([]);
  };

  const salvarCaminho = async (e: FormEvent) => {
    e.preventDefault();
    if (salvandoEditor || !caminhoOrigemId || !caminhoDestinoId) return;
    if (caminhoOrigemId === caminhoDestinoId) {
      setEditorStatus({ tipo: "erro", mensagem: "Origem e destino precisam ser lugares diferentes." });
      return;
    }
    if (!caminhoTipo.trim()) {
      setEditorStatus({ tipo: "erro", mensagem: "Informe o tipo de caminho." });
      return;
    }
    if (caminhoAcesso === "condicionado" && !caminhoRegra.trim()) {
      setEditorStatus({ tipo: "erro", mensagem: "Informe a condição de acesso." });
      return;
    }
    setSalvandoEditor(true);
    try {
      const original = caminhoEditandoId ? caminhos.find((r) => r.id === caminhoEditandoId) : null;
      const mesmosEndpoints = !!original
        && original.origemPlaceId === caminhoOrigemId
        && original.destinoPlaceId === caminhoDestinoId;
      const geometriaFinal = geometriaCaminho.length >= 2
        ? geometriaCaminho
        : mesmosEndpoints ? (original?.geometria ?? []) : [];
      const mapaFinal = geometriaCaminho.length >= 2
        ? mapaArquivoId
        : mesmosEndpoints ? (original?.mapaFileId ?? null) : null;
      const payload: CaminhoInput = {
        origemPlaceId: caminhoOrigemId,
        destinoPlaceId: caminhoDestinoId,
        tipo: caminhoTipo.trim(),
        sentido: caminhoSentido,
        acesso: caminhoAcesso,
        acessoRegra: caminhoAcesso === "condicionado" ? caminhoRegra.trim() : null,
        visibilidade: caminhoVisibilidade,
        // Mesmo sem pontos de desenho, preserva o mapa associado à
        // conexão existente. Um caminho novo sem geometria continua sem mapa.
        mapaFileId: mapaFinal,
        geometria: geometriaFinal,
      };
      if (caminhoEditandoId) {
        await api.caminhoAtualizar(campaignId, caminhoEditandoId, payload);
      } else {
        const assinatura = JSON.stringify(payload);
        const pendente = caminhoRequestPendente.current;
        const requestId = pendente?.assinatura === assinatura
          ? pendente.requestId
          : globalThis.crypto.randomUUID();
        caminhoRequestPendente.current = { assinatura, requestId };
        payload.requestId = requestId;
        await api.caminhoCriar(campaignId, payload);
      }
      const atualizados = await api.caminhos(campaignId);
      setCaminhos(atualizados.caminhos);
      setCaminhoFormAberto(false);
      setCaminhoEditandoId(null);
      caminhoRequestPendente.current = null;
      setPontosIntermediarios([]);
      setEditorStatus({
        tipo: "ok",
        mensagem: caminhoEditandoId
          ? "Caminho atualizado; conectividade e geometria foram salvas separadamente."
          : "Caminho criado; a conexão lógica foi salva no servidor.",
      });
    } catch (e) {
      setEditorStatus({ tipo: "erro", mensagem: e instanceof Error ? e.message : "Não foi possível salvar o caminho." });
    } finally { setSalvandoEditor(false); }
  };

  const arquivarCaminho = async (caminho: CaminhoCampanha) => {
    if (salvandoEditor || !window.confirm("Arquivar esta conexão? O histórico será preservado e ela deixará de conectar lugares.")) return;
    setSalvandoEditor(true);
    try {
      await api.caminhoArquivar(campaignId, caminho.id);
      setCaminhos((prev) => prev.filter((r) => r.id !== caminho.id));
      setEditorStatus({ tipo: "ok", mensagem: "Conexão arquivada; ela não participa mais do grafo." });
    } catch (e) {
      setEditorStatus({ tipo: "erro", mensagem: e instanceof Error ? e.message : "Não foi possível arquivar o caminho." });
    } finally { setSalvandoEditor(false); }
  };


  useEffect(() => {
    if (!editorAberto || !souMestre) return;
    let ativo = true;
    lugaresEndpointsAlterados.current.clear();
    setEstadoArquivosMapa("carregando");
    void api.listarArquivos(campaignId).then(({ arquivos }) => {
      if (!ativo) return;
      setArquivosMapa(arquivos.filter((f) => f.status === "aprovado" && f.mimeType?.startsWith("image/")));
      setEstadoArquivosMapa("pronto");
    }).catch(() => { if (ativo) setEstadoArquivosMapa("erro"); });
    void api.caminhos(campaignId).then(({ caminhos: lista }) => {
      if (ativo) setCaminhos(lista);
    }).catch((e) => {
      if (ativo) setEditorStatus({ tipo: "erro", mensagem: e instanceof Error ? e.message : "Não foi possível carregar os caminhos." });
    });
    // Catálogo separado do diretório paginado/filtrado. O editor precisa
    // permitir endpoints em toda a campanha, não apenas nos 200 visíveis.
    void (async () => {
      const todos: LugarCampanha[] = [];
      let cursor: string | undefined;
      do {
        const pagina = await api.lugares(campaignId, {
          incluirArquivados: true, limite: 200, cursor,
        });
        todos.push(...pagina.lugares);
        const proximo = pagina.nextCursor ?? undefined;
        if (proximo && proximo === cursor) throw new Error("Paginação de lugares não avançou o cursor.");
        cursor = proximo;
      } while (cursor);
      if (ativo) {
        const alteradosDuranteCarga = lugaresEndpointsAlterados.current;
        setLugaresEndpoints(todos.map((lugar) => alteradosDuranteCarga.get(lugar.id) ?? lugar));
      }
    })().catch((e) => {
      if (ativo) setEditorStatus({ tipo: "erro", mensagem: e instanceof Error ? e.message : "Não foi possível carregar todos os lugares para as conexões." });
    });
    return () => { ativo = false; };
  }, [campaignId, editorAberto, souMestre]);

  const fecharEditor = () => { setEditorAberto(false); arrasto.current = null; setPrevia(null); setPosicaoTeclado(null); setMovendoTeclado(null); cancelarCaminho(); };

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
          <p className="meta">Arraste um lugar da lista de pendentes para o mapa, ou arraste um marcador já posicionado para reposicioná-lo. O lugar é vinculado ao mapa selecionado.</p>
        </div>
        <button type="button" className="secundario" onClick={fecharEditor} disabled={salvandoEditor}>Fechar editor</button>
      </div>

      {editorStatus.tipo && <div className={`editor-status ${editorStatus.tipo}`} role="status">{editorStatus.mensagem}</div>}
      {salvandoEditor && <div className="editor-status" role="status">Salvando…</div>}

      {estadoArquivosMapa === "carregando" && <p role="status">Carregando imagens do mapa…</p>}
      {estadoArquivosMapa === "erro" && <p role="alert">Não foi possível carregar as imagens. Feche e abra o editor para tentar novamente.</p>}
      {estadoArquivosMapa === "pronto" && <>
      {mapas.size > 0 && (
        <label>Arquivo de mapa
          <select value={mapaArquivoId ?? ""} disabled={salvandoEditor} onChange={(e) => {
            arrasto.current = null;
            setPrevia(null);
            const proximoMapa = e.target.value || null;
            setMapaEscolhido(proximoMapa);
            setPosicaoTeclado(null);
            setMovendoTeclado(null);
            const original = caminhoEditandoId ? caminhos.find((r) => r.id === caminhoEditandoId) : null;
            setPontosIntermediarios(original && proximoMapa === (original.mapaFileId ?? null)
              ? (original.geometria ?? []).slice(1, -1)
              : []);
          }}>
            <option value="">Sem imagem</option>
            {[...mapas].map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
          </select>
        </label>
      )}
      <div className="editor-area"
        onPointerMove={(e) => {
          const atual = arrasto.current;
          if (!atual || atual.ponteiro !== e.pointerId) return;
          const pos = coordenadaDoEvento(e, atual.pendente);
          setPrevia(pos ? { id: atual.id, ...pos } : null);
        }}
        onPointerUp={(e) => {
          const atual = arrasto.current;
          if (!atual || atual.ponteiro !== e.pointerId) return;
          arrasto.current = null;
          const pos = coordenadaDoEvento(e, atual.pendente);
          const moveu = Math.hypot(e.clientX - atual.inicioX, e.clientY - atual.inicioY) >= 3;
          if (moveu) ignorarClick.current = true;
          if (pos && moveu) { setPosicaoTeclado(null); void salvarMarcador(atual.id, pos.x, pos.y); }
          else setPrevia(null);
        }}
        onPointerCancel={cancelarArrasto}
        onLostPointerCapture={cancelarArrasto}
      >
        <div ref={mapaRef} className={`mapa-container${mapaArquivoId ? "" : " mapa-sem-imagem"}`}
          role="region" aria-label="Mapa da campanha" onClick={(e) => {
            if (ignorarClick.current) { ignorarClick.current = false; return; }
            if (caminhoFormAberto && podeDesenharCaminho && !salvandoEditor) {
              const pos = coordenadaDoEvento(e, true);
              if (pos) { setPontosIntermediarios((pontos) => [...pontos, pos].slice(0, 254)); return; }
            }
            if (!posicaoTeclado || salvandoEditor) return;
            const pos = coordenadaDoEvento(e, true);
            if (pos) { void salvarMarcador(posicaoTeclado.id, pos.x, pos.y); setPosicaoTeclado(null); }
          }}>
          {mapaArquivoId ? (
            <img className="mapa-fundo" src={api.urlArquivo(campaignId, mapaArquivoId)} alt="Mapa da campanha" draggable={false} />
          ) : (
            <div className="mapa-vazio">{lugaresComPos.some((l) => l.mapaFileId && !mapaDisponivel(l.mapaFileId))
              ? "Alguns lugares usam uma imagem indisponível. Seus pontos aparecem sem imagem."
              : "Sem imagem de mapa configurada. As coordenadas ainda são salvas normalizadas (0-1)."}</div>
          )}
          {mapaArquivoId && caminhosDoMapa.length > 0 && (
            <svg className="caminhos-overlay" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {caminhosDoMapa.map((r) => (
                <polyline
                  key={r.id}
                  points={(r.geometria ?? []).map((p) => (p.x * 100) + "," + (p.y * 100)).join(" ")}
                  className={r.visibilidade === "mestre" ? "caminho-linha caminho-mestre" : "caminho-linha"}
                />
              ))}
            </svg>
          )}
          {caminhoFormAberto && geometriaCaminho.length >= 2 && (
            <svg className="caminhos-overlay caminho-previa" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <polyline points={geometriaCaminho.map((p) => (p.x * 100) + "," + (p.y * 100)).join(" ")} />
            </svg>
          )}
          {marcadores.map((m) => {
            const pos = previa?.id === m.id ? previa : { x: m.posX ?? 0, y: m.posY ?? 0 };
            return (
              <Fragment key={m.id}>
              <div className="marcador"
                style={{ left: `${pos.x * 100}%`, top: `${pos.y * 100}%` }}
                >
                <button type="button" className="marcador-arrastar" disabled={salvandoEditor}
                  aria-label={`Mover marcador ${m.nome} — X ${pos.x.toFixed(2)}, Y ${pos.y.toFixed(2)}`}
                  onPointerDown={(e) => { e.stopPropagation(); iniciarArrasto(e, m.id, false); }}
                  onClick={(e) => { e.stopPropagation(); ignorarClick.current = false; }}
                  onKeyDown={(e) => {
                    if (salvandoEditor || arrasto.current) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      if (movendoTeclado === m.id) { void salvarMarcador(m.id, pos.x, pos.y); setMovendoTeclado(null); }
                      else { setMovendoTeclado(m.id); setEditorStatus({ tipo: "ok", mensagem: "Use as setas para ajustar e Enter para salvar; Esc cancela." }); }
                      return;
                    }
                    if (e.key === "Escape" && movendoTeclado === m.id) { e.preventDefault(); setMovendoTeclado(null); setPrevia(null); return; }
                    if (movendoTeclado !== m.id) return;
                    const passo = e.shiftKey ? 0.05 : 0.01;
                    const delta: Record<string, [number, number]> = { ArrowLeft: [-passo, 0], ArrowRight: [passo, 0], ArrowUp: [0, -passo], ArrowDown: [0, passo] };
                    const d = delta[e.key];
                    if (!d) return;
                    e.preventDefault();
                    setPrevia({ id: m.id, x: Math.min(1, Math.max(0, pos.x + d[0])), y: Math.min(1, Math.max(0, pos.y + d[1])) });
                  }}
                  onBlur={() => { if (movendoTeclado === m.id) { setMovendoTeclado(null); if (!salvandoEditor) setPrevia((atual) => atual?.id === m.id ? null : atual); } }}>
                  <span className="marcador-ponto" />
                  <span className="marcador-rotulo">{m.nome}</span>
                </button>
              </div>
                {pendenteEmPrevia?.id !== m.id && (
                  <button type="button" className="marcador-remover" disabled={salvandoEditor}
                    onPointerDown={(e) => e.stopPropagation()}
                    style={{
                      left: `clamp(0px, calc(${pos.x * 100}% + 12px), calc(100% - 18px))`,
                      top: `clamp(0px, calc(${pos.y * 100}% - 22px), calc(100% - 18px))`,
                    }}
                    onClick={(e) => { e.stopPropagation(); void removerPosicao(m.id, m.nome); }}
                    aria-label={`Remover posição de ${m.nome}`}>&times;</button>
                )}
              </Fragment>
            );
          })}
        </div>

        {/* Lista de pendentes (sem posição) */}
        <div className="editor-painel-lado">
          <h4>Lugares sem posição no mapa</h4>
          <p className="meta">Arraste para o mapa para posicionar.</p>
          {lugaresSemPos.length === 0 && <p className="meta sutil">Todos os lugares ativos já têm posição.</p>}
          <div className="lista-pendentes">
            {lugaresSemPos.map((l) => (
              <button type="button"
                key={l.id}
                className="pendente-item" disabled={salvandoEditor}
                aria-pressed={posicaoTeclado?.id === l.id}
                onPointerDown={(e) => iniciarArrasto(e, l.id, true)}
                onClick={() => {
                  if (ignorarClick.current) { ignorarClick.current = false; return; }
                  setPosicaoTeclado((prev) => prev?.id === l.id ? null : { id: l.id, x: "0.5", y: "0.5" });
                }}
              >
                <span className="pendente-nome">{l.nome}</span>
                <span className="pendente-tipo">{l.placeTypeId ? tipoPorId.get(String(l.placeTypeId))?.nome : l.tipo}</span>
              </button>
            ))}
          </div>
          {posicaoTeclado && <form className="editor-posicao-teclado" onSubmit={(e) => {
            e.preventDefault();
            const x = Number(posicaoTeclado.x), y = Number(posicaoTeclado.y);
            if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return;
            void salvarMarcador(posicaoTeclado.id, x, y);
            setPosicaoTeclado(null);
          }}>
            <strong>Posicionar pelo teclado</strong>
            <label>Coordenada X (0–1)<input aria-label="Coordenada X" type="number" min="0" max="1" step="0.01" required value={posicaoTeclado.x} onChange={(e) => setPosicaoTeclado({ ...posicaoTeclado, x: e.target.value })} /></label>
            <label>Coordenada Y (0–1)<input aria-label="Coordenada Y" type="number" min="0" max="1" step="0.01" required value={posicaoTeclado.y} onChange={(e) => setPosicaoTeclado({ ...posicaoTeclado, y: e.target.value })} /></label>
            <button type="submit" disabled={salvandoEditor}>Salvar posição</button>
            <button type="button" className="secundario" onClick={() => setPosicaoTeclado(null)}>Cancelar</button>
          </form>}

        </div>
      </div>
      <section className="editor-caminhos" aria-label="Conexões físicas do mapa">
        <div className="linha-entre">
          <div>
            <h4>Caminhos e conexões</h4>
            <p className="meta">A conexão lógica é independente da linha desenhada. Sem geometria, o caminho continua conectando os lugares, mas não aparece traçado sobre a imagem.</p>
          </div>
          <button type="button" className="secundario" disabled={salvandoEditor} onClick={novoCaminho}>Novo caminho</button>
        </div>
        {caminhoFormAberto && (
          <form className="editor-form-caminho" onSubmit={(e) => void salvarCaminho(e)}>
            <strong>{caminhoEditandoId ? "Editar conexão" : "Conectar dois lugares"}</strong>
            <div className="grade-2">
              <label>Origem
                <select value={caminhoOrigemId} onChange={(e) => { setCaminhoOrigemId(e.target.value); setPontosIntermediarios([]); }} required>
                  <option value="">Selecione a origem…</option>
                  {opcoesLugaresCaminho.map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
                </select>
              </label>
              <label>Destino
                <select value={caminhoDestinoId} onChange={(e) => { setCaminhoDestinoId(e.target.value); setPontosIntermediarios([]); }} required>
                  <option value="">Selecione o destino…</option>
                  {opcoesLugaresCaminho.map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
                </select>
              </label>
              <label>Tipo de caminho
                <select value={caminhoTipo} onChange={(e) => setCaminhoTipo(e.target.value)}>
                  <option value="rua">Rua</option>
                  <option value="calcada">Calçada</option>
                  <option value="trilha">Trilha</option>
                  <option value="ponte">Ponte</option>
                  <option value="tunel">Túnel</option>
                  <option value="escada">Escada</option>
                  <option value="passagem">Passagem</option>
                  <option value="outro">Outro</option>
                </select>
              </label>
              <label>Sentido
                <select value={caminhoSentido} onChange={(e) => setCaminhoSentido(e.target.value as SentidoCaminho)}>
                  <option value="bidirecional">Mão dupla</option>
                  <option value="origem_para_destino">Origem → destino</option>
                  <option value="destino_para_origem">Destino → origem</option>
                </select>
              </label>
              <label>Acesso
                <select value={caminhoAcesso} onChange={(e) => setCaminhoAcesso(e.target.value as "livre" | "condicionado" | "restrito")}>
                  <option value="livre">Livre</option>
                  <option value="condicionado">Condicionado</option>
                  <option value="restrito">Restrito</option>
                </select>
              </label>
              <label>Visibilidade
                <select value={caminhoVisibilidade} onChange={(e) => setCaminhoVisibilidade(e.target.value as "publica" | "mestre")}>
                  <option value="publica">Pública</option>
                  <option value="mestre">Somente Mestre</option>
                </select>
              </label>
            </div>
            {caminhoAcesso === "condicionado" && (
              <label>Condição de acesso
                <input value={caminhoRegra} onChange={(e) => setCaminhoRegra(e.target.value)} maxLength={500} required />
              </label>
            )}
            {podeDesenharCaminho ? (
              <div className="editor-geometria-caminho">
                <p className="meta">Os dois lugares estão posicionados neste mapa. Clique sobre a imagem para adicionar pontos intermediários à linha. Pontos: {pontosIntermediarios.length}.</p>
                <div className="linha">
                  <button type="button" className="mini secundario" disabled={pontosIntermediarios.length === 0} onClick={() => setPontosIntermediarios((p) => p.slice(0, -1))}>Desfazer ponto</button>
                  <button type="button" className="mini secundario" disabled={pontosIntermediarios.length === 0} onClick={() => setPontosIntermediarios([])}>Limpar traçado</button>
                </div>
              </div>
            ) : (
              <p className="meta">A conexão será salva sem geometria desenhada. Para traçar a linha, posicione origem e destino na mesma imagem selecionada.</p>
            )}
            <div className="linha">
              <button type="submit" disabled={salvandoEditor || !caminhoOrigemId || !caminhoDestinoId}>{salvandoEditor ? "Salvando…" : caminhoEditandoId ? "Salvar caminho" : "Criar conexão"}</button>
              <button type="button" className="secundario" disabled={salvandoEditor} onClick={cancelarCaminho}>Cancelar</button>
            </div>
          </form>
        )}
        {caminhos.length === 0 ? <p className="meta">Nenhuma conexão física cadastrada.</p> : (
          <div className="lista-caminhos">
            {caminhos.map((r) => {
              const origem = lugaresPorEndpoint.get(r.origemPlaceId)?.nome ?? "Origem desconhecida";
              const destino = lugaresPorEndpoint.get(r.destinoPlaceId)?.nome ?? "Destino desconhecido";
              return (
                <div className="linha-entre caminho-registro" key={r.id}>
                  <span><strong>{origem}</strong> {r.sentido === "bidirecional" ? "↔" : r.sentido === "destino_para_origem" ? "←" : "→"} <strong>{destino}</strong><small>{r.tipo} · {r.acesso ?? "livre"} · {r.visibilidade === "mestre" ? "Mestre" : "público"}</small></span>
                  <div className="linha">
                    <button type="button" className="mini secundario" disabled={salvandoEditor} onClick={() => editarCaminho(r)}>Editar</button>
                    <button type="button" className="mini perigo" disabled={salvandoEditor} onClick={() => void arquivarCaminho(r)}>Arquivar</button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
      </>}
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
                <label>Coordenada X<input type="number" step="any" min="0" max="1" value={form.posX} onChange={(e) => setForm({ ...form, posX: e.target.value })} /></label>
                <label>Coordenada Y<input type="number" step="any" min="0" max="1" value={form.posY} onChange={(e) => setForm({ ...form, posY: e.target.value })} /></label>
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
