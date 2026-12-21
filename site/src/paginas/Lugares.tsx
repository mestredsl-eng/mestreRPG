// Cadastro e diretório dos lugares físicos da campanha.
// É separado de Território: território organiza a geografia; lugar é uma
// casa, igreja, comércio, estabelecimento ou ponto físico visitável.
// Inclui o Editor Cartográfico-1: o Mestre posiciona lugares no mapa
// (posX/posY normalizados 0-1) sem tocar em characters.currentPlaceId.
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { api, ApiError, type ImagemMapaBiblioteca, type CaminhoCampanha, type CaminhoInput, type LugarCampanha, type LugarMapaCanvas, type LugarInput, type MarcadorMapa, type MarcadorMapaInput, type PersonagemResumo, type PontoCaminho, type SentidoCaminho, type TipoLugar, type Territorio } from "../api";
import { EstadoCarregando, EstadoErro } from "../EstadoFeedback";
import EstadoVazio from "../EstadoVazio";
import { useSincronizacaoCampanha } from "../useSincronizacao";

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
  imagemCenaFileId: string;
  imagemCenaArquivo: File | null;
  removerImagemCena: boolean;
}

interface Arrasto {
  id: string;
  ponteiro: number;
  pendente: boolean;
  inicioX: number;
  inicioY: number;
}

interface FormMarcadorMapa {
  alvo: MarcadorMapa | null;
  tipo: MarcadorMapa["tipo"];
  titulo: string;
  descricao: string;
  placeId: string;
  deathOccurrenceId: string;
  posX: string;
  posY: string;
  visibilidade: MarcadorMapa["visibilidade"];
  descobertoPor: string[];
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
    acesso: "livre", acessoRegra: "", posX: "", posY: "", descricao: "",
    imagemCenaFileId: "", imagemCenaArquivo: null, removerImagemCena: false };
}

function formMarcadorVazio(): FormMarcadorMapa {
  return {
    alvo: null, tipo: "pista", titulo: "", descricao: "", placeId: "", deathOccurrenceId: "",
    posX: "", posY: "", visibilidade: "mestre", descobertoPor: [],
  };
}

const TIPOS_MARCADOR: Record<MarcadorMapa["tipo"], string> = {
  pista: "Pista",
  evidencia: "Evidência",
  objeto: "Objeto",
  cadaver: "Cadáver",
  testemunha: "Testemunha",
  esconderijo: "Esconderijo",
  ocorrencia: "Ocorrência",
};

const VISIBILIDADES_MARCADOR: Record<MarcadorMapa["visibilidade"], string> = {
  mestre: "Somente Mestre",
  descoberta: "Personagens selecionados",
  publica: "Pública",
};

export default function Lugares({ campaignId, souMestre }: Props) {
  const [editorAberto, setEditorAberto] = useState(false);
  const [restauracao, setRestauracao] = useState(0);
  useSincronizacaoCampanha(["campanha:restaurada"], (evento, dados) => {
    if (evento !== "campanha:restaurada" || !dados || typeof dados !== "object"
      || !("campaignId" in dados) || dados.campaignId !== campaignId) return;
    setRestauracao((anterior) => anterior + 1);
  });
  return <LugaresCampanha key={`${campaignId}:${restauracao}`} campaignId={campaignId} souMestre={souMestre}
    editorAberto={souMestre && editorAberto} setEditorAberto={setEditorAberto} />;
}

function LugaresCampanha({ campaignId, souMestre, editorAberto, setEditorAberto }: Props & {
  editorAberto: boolean; setEditorAberto: (aberto: boolean) => void;
}) {
  const rotuloDescricaoMarcadorId = useId();
  const rotuloLugarMarcadorId = useId();
  const [lugares, setLugares] = useState<LugarCampanha[] | null>(null);
  const [tipos, setTipos] = useState<TipoLugar[]>([]);
  const [territorios, setTerritorios] = useState<Territorio[]>([]);
  const [form, setForm] = useState<FormLugar | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [erroForm, setErroForm] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [buscaAplicada, setBuscaAplicada] = useState("");
  const [incluirArquivados, setIncluirArquivados] = useState(false);
  const [carregandoPaginasLugares, setCarregandoPaginasLugares] = useState(false);
  const [erroPaginasLugares, setErroPaginasLugares] = useState<string | null>(null);
  const [cursorProximaPaginaLugares, setCursorProximaPaginaLugares] = useState<string | null>(null);
  const [lugaresMapa, setLugaresMapa] = useState<LugarMapaCanvas[]>([]);
  const [cursorLugaresMapa, setCursorLugaresMapa] = useState<string | null>(null);
  const [carregandoLugaresMapa, setCarregandoLugaresMapa] = useState(false);
  const geracaoLugaresMapa = useRef(0);
  const [lugaresPendentesMapa, setLugaresPendentesMapa] = useState<LugarMapaCanvas[]>([]);
  const [cursorLugaresPendentesMapa, setCursorLugaresPendentesMapa] = useState<string | null>(null);
  const [carregandoLugaresPendentesMapa, setCarregandoLugaresPendentesMapa] = useState(false);
  const geracaoLugaresPendentesMapa = useRef(0);
  const tiposCache = useRef<TipoLugar[] | null>(null);
  const territoriosCache = useRef<Territorio[] | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [arquivando, setArquivando] = useState<LugarCampanha | null>(null);
  // Personagem do usuário logado nesta campanha (só relevante para jogador).
  const [personagemId, setPersonagemId] = useState<string | null>(null);

  // Invalida respostas atrasadas quando busca, filtro ou recarga mudam.
  const geracaoCarregamento = useRef(0);

  // ---------- Editor cartográfico ----------
  const [mapaEscolhido, setMapaEscolhido] = useState<string | null>();
  const [arquivosMapa, setArquivosMapa] = useState<ImagemMapaBiblioteca[]>([]);
  const [estadoArquivosMapa, setEstadoArquivosMapa] = useState<"carregando" | "pronto" | "erro">("carregando");
  const [buscaImagensMapa, setBuscaImagensMapa] = useState("");
  const [cursorImagensMapa, setCursorImagensMapa] = useState<string | null>(null);
  const [carregandoMaisImagensMapa, setCarregandoMaisImagensMapa] = useState(false);
  const geracaoImagensMapa = useRef(0);
  const imagensMapaConsultadas = useRef(new Set<string>());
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
  const [cursorCaminhos, setCursorCaminhos] = useState<string | null>(null);
  const [carregandoMaisCaminhos, setCarregandoMaisCaminhos] = useState(false);
  const geracaoCaminhos = useRef(0);
  const [lugaresEndpoints, setLugaresEndpoints] = useState<LugarCampanha[]>([]);
  const [buscaLugaresEndpoints, setBuscaLugaresEndpoints] = useState("");
  const [buscaLugaresEndpointsAplicada, setBuscaLugaresEndpointsAplicada] = useState("");
  const [cursorEndpoints, setCursorEndpoints] = useState<string | null>(null);
  const [carregandoEndpoints, setCarregandoEndpoints] = useState(false);
  const [erroEndpoints, setErroEndpoints] = useState<string | null>(null);
  const geracaoEndpoints = useRef(0);
  const endpointsSelecionados = useRef<string[]>([]);
  const lugaresDosCaminhosConsultados = useRef(new Set<string>());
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
  const [caminhoDistanciaMetros, setCaminhoDistanciaMetros] = useState("");
  const [pontosIntermediarios, setPontosIntermediarios] = useState<PontoCaminho[]>([]);
  // Mantém a mesma chave caso o POST seja gravado e a atualização da lista falhe.
  const caminhoRequestPendente = useRef<{ assinatura: string; requestId: string } | null>(null);


  // N-MAPA-4 (#555): gestão dos marcadores narrativos dentro do editor existente.
  const [marcadoresNarrativos, setMarcadoresNarrativos] = useState<MarcadorMapa[]>([]);
  const [cursorMarcadoresNarrativos, setCursorMarcadoresNarrativos] = useState<string | null>(null);
  const [carregandoMarcadoresNarrativos, setCarregandoMarcadoresNarrativos] = useState(false);
  const [erroMarcadoresNarrativos, setErroMarcadoresNarrativos] = useState<string | null>(null);
  const [personagensMarcadores, setPersonagensMarcadores] = useState<PersonagemResumo[]>([]);
  const [lugaresMarcadores, setLugaresMarcadores] = useState<LugarCampanha[]>([]);
  const [buscaLugaresMarcadores, setBuscaLugaresMarcadores] = useState("");
  const [buscaLugaresMarcadoresAplicada, setBuscaLugaresMarcadoresAplicada] = useState("");
  const [cursorLugaresMarcadores, setCursorLugaresMarcadores] = useState<string | null>(null);
  const [carregandoLugaresMarcadores, setCarregandoLugaresMarcadores] = useState(false);
  const [erroLugaresMarcadores, setErroLugaresMarcadores] = useState<string | null>(null);
  const geracaoLugaresMarcadores = useRef(0);
  const detalhesLugaresMarcadoresSolicitados = useRef(new Set<string>());
  const lugarMarcadorSelecionado = useRef<string | null>(null);
  const [buscaPersonagensMarcadores, setBuscaPersonagensMarcadores] = useState("");
  const [buscaPersonagensMarcadoresAplicada, setBuscaPersonagensMarcadoresAplicada] = useState("");
  const [cursorPersonagensMarcadores, setCursorPersonagensMarcadores] = useState<string | null>(null);
  const [carregandoPersonagensMarcadores, setCarregandoPersonagensMarcadores] = useState(false);
  const [erroPersonagensMarcadores, setErroPersonagensMarcadores] = useState<string | null>(null);
  const geracaoPersonagensMarcadores = useRef(0);
  const descobridoresSelecionados = useRef<string[]>([]);
  const [formMarcador, setFormMarcador] = useState<FormMarcadorMapa | null>(null);
  useEffect(() => {
    lugarMarcadorSelecionado.current = formMarcador?.placeId || null;
  }, [formMarcador?.placeId]);

  useEffect(() => {
    const temporizador = window.setTimeout(
      () => setBuscaLugaresMarcadoresAplicada(buscaLugaresMarcadores.trim()),
      250,
    );
    return () => window.clearTimeout(temporizador);
  }, [buscaLugaresMarcadores]);

  const [erroFormMarcador, setErroFormMarcador] = useState<string | null>(null);
  const [marcadorConflitoId, setMarcadorConflitoId] = useState<string | null>(null);
  const [marcadorVersaoAtual, setMarcadorVersaoAtual] = useState<MarcadorMapa | null>(null);
  const [buscandoVersaoMarcador, setBuscandoVersaoMarcador] = useState(false);
  const [erroVersaoMarcador, setErroVersaoMarcador] = useState<string | null>(null);
  const [salvandoMarcadorNarrativo, setSalvandoMarcadorNarrativo] = useState(false);
  const [mostrarArquivadosNarrativos, setMostrarArquivadosNarrativos] = useState(false);
  const [camadaPistasAtiva, setCamadaPistasAtiva] = useState(true);
  const [camadaObjetosAtiva, setCamadaObjetosAtiva] = useState(true);
  const [camadaOcorrenciasAtiva, setCamadaOcorrenciasAtiva] = useState(true);

  // Busca aplicada com pequeno debounce: digitar não dispara uma paginação
  // completa a cada tecla.
  useEffect(() => {
    const temporizador = window.setTimeout(() => setBuscaAplicada(busca.trim()), 250);
    return () => window.clearTimeout(temporizador);
  }, [busca]);

  const carregar = useCallback(async () => {
    const geracao = ++geracaoCarregamento.current;
    let primeiraPaginaCarregada = false;
    setErro(null);
    setErroPaginasLugares(null);
    setLugares(null);
    setCarregandoPaginasLugares(false);
    try {
      const [primeiraPagina, tiposRecebidos, territoriosRecebidos] = await Promise.all([
        api.lugares(campaignId, { busca: buscaAplicada || undefined, incluirArquivados, limite: 50 }),
        tiposCache.current
          ? Promise.resolve({ tipos: tiposCache.current })
          : api.tiposLugar(),
        territoriosCache.current
          ? Promise.resolve({ territorios: territoriosCache.current })
          : api.territorios(campaignId),
      ]);
      if (geracao !== geracaoCarregamento.current) return;

      // Não esperar as dezenas/centenas de páginas para mostrar a tela.
      setLugares(primeiraPagina.lugares);
      setTipos(tiposRecebidos.tipos);
      setTerritorios(territoriosRecebidos.territorios);
      tiposCache.current = tiposRecebidos.tipos;
      territoriosCache.current = territoriosRecebidos.territorios;
      primeiraPaginaCarregada = true;
      // O diretório não percorre automaticamente milhares de registros.
      // A próxima página só é consultada quando o Mestre/jogador solicita.
      setCursorProximaPaginaLugares(primeiraPagina.nextCursor ?? null);
      setCarregandoPaginasLugares(false);
    } catch (e) {
      if (geracao === geracaoCarregamento.current) {
        const mensagem = e instanceof Error ? e.message : "Não foi possível carregar os lugares.";
        if (primeiraPaginaCarregada) {
          // A página já exibida continua utilizável; o Mestre pode repetir a
          // carga sem perder o conteúdo que chegou.
          setErroPaginasLugares(mensagem);
        } else {
          setErro(mensagem);
        }
        setCarregandoPaginasLugares(false);
      }
    }
  }, [campaignId, buscaAplicada, incluirArquivados]);

  const carregarMaisLugares = useCallback(async () => {
    const cursor = cursorProximaPaginaLugares;
    if (!cursor || carregandoPaginasLugares) return;
    const geracao = geracaoCarregamento.current;
    setCarregandoPaginasLugares(true);
    setErroPaginasLugares(null);
    try {
      const pagina = await api.lugares(campaignId, {
        busca: buscaAplicada || undefined,
        incluirArquivados,
        limite: 50,
        cursor,
      });
      if (geracao !== geracaoCarregamento.current) return;
      setLugares((anteriores) => {
        const lista = anteriores ?? [];
        const ids = new Set(lista.map((lugar) => lugar.id));
        return [...lista, ...pagina.lugares.filter((lugar) => !ids.has(lugar.id))];
      });
      setCursorProximaPaginaLugares(pagina.nextCursor ?? null);
    } catch (e) {
      if (geracao === geracaoCarregamento.current) {
        setErroPaginasLugares(e instanceof Error ? e.message : "Não foi possível carregar a próxima página.");
      }
    } finally {
      if (geracao === geracaoCarregamento.current) setCarregandoPaginasLugares(false);
    }
  }, [campaignId, buscaAplicada, incluirArquivados, cursorProximaPaginaLugares, carregandoPaginasLugares]);

  useEffect(() => { void carregar(); }, [carregar]);

  useEffect(() => {
    const temporizador = window.setTimeout(
      () => setBuscaLugaresEndpointsAplicada(buscaLugaresEndpoints.trim()),
      250,
    );
    return () => window.clearTimeout(temporizador);
  }, [buscaLugaresEndpoints]);

  useEffect(() => {
    endpointsSelecionados.current = [caminhoOrigemId, caminhoDestinoId].filter(Boolean);
  }, [caminhoOrigemId, caminhoDestinoId]);

  const carregarPaginaEndpoints = useCallback(async (cursor?: string, acumular = false) => {
    if (!editorAberto || !souMestre || !caminhoFormAberto) return;
    const geracao = ++geracaoEndpoints.current;
    setCarregandoEndpoints(true);
    setErroEndpoints(null);
    try {
      const pagina = await api.lugares(campaignId, {
        busca: buscaLugaresEndpointsAplicada || undefined,
        incluirArquivados: true,
        limite: 50,
        cursor,
      });
      if (geracao !== geracaoEndpoints.current) return;
      setLugaresEndpoints((anteriores) => {
        const selecionados = new Set(endpointsSelecionados.current);
        const base = acumular ? anteriores : anteriores.filter((lugar) => selecionados.has(lugar.id));
        const porId = new Map(base.map((lugar) => [lugar.id, lugar]));
        for (const lugar of pagina.lugares) {
          porId.set(lugar.id, lugaresEndpointsAlterados.current.get(lugar.id) ?? lugar);
        }
        return [...porId.values()];
      });
      setCursorEndpoints(pagina.nextCursor ?? null);
    } catch (e) {
      if (geracao === geracaoEndpoints.current) {
        setErroEndpoints(e instanceof Error ? e.message : "Não foi possível consultar os lugares para conexão.");
      }
    } finally {
      if (geracao === geracaoEndpoints.current) setCarregandoEndpoints(false);
    }
  }, [campaignId, editorAberto, souMestre, caminhoFormAberto, buscaLugaresEndpointsAplicada]);

  useEffect(() => {
    if (!editorAberto || !souMestre || !caminhoFormAberto) return;
    void carregarPaginaEndpoints(undefined, false);
  }, [editorAberto, souMestre, caminhoFormAberto, carregarPaginaEndpoints]);

  const carregarMaisEndpoints = useCallback(() => {
    if (!cursorEndpoints || carregandoEndpoints) return;
    void carregarPaginaEndpoints(cursorEndpoints, true);
  }, [cursorEndpoints, carregandoEndpoints, carregarPaginaEndpoints]);

  useEffect(() => {
    if (!editorAberto || !souMestre) return;
    if (caminhos.length === 0 && marcadoresNarrativos.length === 0) return;
    const referencias = [
      ...caminhos.flatMap((caminho) => [caminho.origemPlaceId, caminho.destinoPlaceId]),
      ...marcadoresNarrativos.map((marcador) => marcador.placeId),
    ].filter((id): id is string => !!id);
    const ids = [...new Set(referencias)].filter((id) =>
      !lugaresEndpoints.some((lugar) => lugar.id === id)
      && !lugaresDosCaminhosConsultados.current.has(id));
    for (let inicio = 0; inicio < ids.length; inicio += 100) {
      const lote = ids.slice(inicio, inicio + 100);
      lote.forEach((id) => lugaresDosCaminhosConsultados.current.add(id));
      void api.lugares(campaignId, {
        ids: lote,
        limite: 100,
        incluirArquivados: true,
      }).then(({ lugares: recebidos }) => {
        setLugaresEndpoints((anteriores) => {
          const porId = new Map(anteriores.map((lugar) => [lugar.id, lugar]));
          for (const lugar of recebidos) {
            porId.set(lugar.id, lugaresEndpointsAlterados.current.get(lugar.id) ?? lugar);
          }
          return [...porId.values()];
        });
      }).catch(() => {
        // Referência antiga ou removida permanece legível como "desconhecida";
        // não repetir consulta automaticamente em todo render.
      });
    }
  }, [campaignId, editorAberto, souMestre, caminhos, marcadoresNarrativos, lugaresEndpoints]);

  const carregarMaisCaminhos = useCallback(async () => {
    if (!cursorCaminhos || carregandoMaisCaminhos) return;
    const geracao = geracaoCaminhos.current;
    setCarregandoMaisCaminhos(true);
    try {
      const pagina = await api.caminhosPagina(campaignId, { limite: 50, cursor: cursorCaminhos });
      if (geracao !== geracaoCaminhos.current) return;
      setCaminhos((anteriores) => {
        const porId = new Map(anteriores.map((caminho) => [caminho.id, caminho]));
        for (const caminho of pagina.caminhos) porId.set(caminho.id, caminho);
        return [...porId.values()];
      });
      setCursorCaminhos(pagina.nextCursor ?? null);
    } catch (e) {
      if (geracao === geracaoCaminhos.current) {
        setEditorStatus({ tipo: "erro", mensagem: e instanceof Error ? e.message : "Não foi possível carregar mais conexões." });
      }
    } finally {
      if (geracao === geracaoCaminhos.current) setCarregandoMaisCaminhos(false);
    }
  }, [campaignId, cursorCaminhos, carregandoMaisCaminhos]);

  useEffect(() => {
    const temporizador = window.setTimeout(
      () => setBuscaPersonagensMarcadoresAplicada(buscaPersonagensMarcadores.trim()),
      250,
    );
    return () => window.clearTimeout(temporizador);
  }, [buscaPersonagensMarcadores]);

  useEffect(() => {
    descobridoresSelecionados.current = formMarcador?.descobertoPor ?? [];
  }, [formMarcador?.descobertoPor]);

  const carregarPaginaPersonagensMarcadores = useCallback(async (cursor?: string, acumular = false) => {
    if (!editorAberto || !souMestre || formMarcador?.visibilidade !== "descoberta") return;
    const geracao = ++geracaoPersonagensMarcadores.current;
    setCarregandoPersonagensMarcadores(true);
    setErroPersonagensMarcadores(null);
    try {
      const pagina = await api.listarPersonagens(campaignId, false, {
        q: buscaPersonagensMarcadoresAplicada || undefined,
        limite: 50,
        cursor,
      });
      if (geracao !== geracaoPersonagensMarcadores.current) return;
      setPersonagensMarcadores((anteriores) => {
        const selecionados = new Set(descobridoresSelecionados.current);
        const base = acumular ? anteriores : anteriores.filter((personagem) => selecionados.has(personagem.id));
        const porId = new Map(base.map((personagem) => [personagem.id, personagem]));
        for (const personagem of pagina.personagens) {
          if (personagem.status !== "arquivado") porId.set(personagem.id, personagem);
        }
        return [...porId.values()];
      });
      setCursorPersonagensMarcadores(pagina.nextCursor ?? null);
    } catch (e) {
      if (geracao === geracaoPersonagensMarcadores.current) {
        setErroPersonagensMarcadores(e instanceof Error ? e.message : "Não foi possível consultar os personagens.");
      }
    } finally {
      if (geracao === geracaoPersonagensMarcadores.current) setCarregandoPersonagensMarcadores(false);
    }
  }, [campaignId, editorAberto, souMestre, formMarcador?.visibilidade, buscaPersonagensMarcadoresAplicada]);

  useEffect(() => {
    if (editorAberto && souMestre && formMarcador?.visibilidade === "descoberta") {
      void carregarPaginaPersonagensMarcadores(undefined, false);
    }
  }, [editorAberto, souMestre, formMarcador?.visibilidade, carregarPaginaPersonagensMarcadores]);

  const carregarMaisPersonagensMarcadores = useCallback(() => {
    if (!cursorPersonagensMarcadores || carregandoPersonagensMarcadores) return;
    void carregarPaginaPersonagensMarcadores(cursorPersonagensMarcadores, true);
  }, [cursorPersonagensMarcadores, carregandoPersonagensMarcadores, carregarPaginaPersonagensMarcadores]);

  const carregarPaginaLugaresMarcadores = useCallback(async (cursor?: string, acumular = false) => {
    if (!editorAberto || !souMestre || !formMarcador) return;
    const geracao = acumular ? geracaoLugaresMarcadores.current : ++geracaoLugaresMarcadores.current;
    setCarregandoLugaresMarcadores(true);
    setErroLugaresMarcadores(null);
    try {
      const resposta = await api.lugares(campaignId, {
        busca: buscaLugaresMarcadoresAplicada || undefined,
        limite: 50,
        cursor,
      });
      if (geracao !== geracaoLugaresMarcadores.current) return;
      setLugaresMarcadores((anteriores) => {
        const selecionado = lugarMarcadorSelecionado.current;
        const base = acumular
          ? anteriores
          : anteriores.filter((lugar) => lugar.id === selecionado);
        const porId = new Map(base.map((lugar) => [lugar.id, lugar]));
        for (const lugar of resposta.lugares) porId.set(lugar.id, lugar);
        return [...porId.values()];
      });
      setCursorLugaresMarcadores(resposta.nextCursor ?? null);
    } catch (e) {
      if (geracao === geracaoLugaresMarcadores.current) {
        setErroLugaresMarcadores(e instanceof Error ? e.message : "Não foi possível consultar os lugares.");
      }
    } finally {
      if (geracao === geracaoLugaresMarcadores.current) setCarregandoLugaresMarcadores(false);
    }
  }, [campaignId, editorAberto, souMestre, !!formMarcador, buscaLugaresMarcadoresAplicada]);

  useEffect(() => {
    if (!editorAberto || !souMestre || !formMarcador) return;
    setCursorLugaresMarcadores(null);
    void carregarPaginaLugaresMarcadores(undefined, false);
  }, [editorAberto, souMestre, !!formMarcador, carregarPaginaLugaresMarcadores]);

  useEffect(() => {
    const id = formMarcador?.placeId;
    if (!id || lugaresMarcadores.some((lugar) => lugar.id === id)
      || detalhesLugaresMarcadoresSolicitados.current.has(id)) return;
    detalhesLugaresMarcadoresSolicitados.current.add(id);
    void api.lugarDetalhe(campaignId, id).then(({ lugar }) => {
      setLugaresMarcadores((anteriores) => anteriores.some((item) => item.id === lugar.id)
        ? anteriores
        : [...anteriores, lugar]);
    }).catch(() => {
      // O ID selecionado continua preservado mesmo se o lugar foi removido.
    });
  }, [campaignId, formMarcador?.placeId, lugaresMarcadores]);

  const carregarMaisLugaresMarcadores = useCallback(() => {
    if (!cursorLugaresMarcadores || carregandoLugaresMarcadores) return;
    void carregarPaginaLugaresMarcadores(cursorLugaresMarcadores, true);
  }, [cursorLugaresMarcadores, carregandoLugaresMarcadores, carregarPaginaLugaresMarcadores]);

  const mapaEscolhidoAtual = useRef<string | null | undefined>(undefined);
  useEffect(() => { mapaEscolhidoAtual.current = mapaEscolhido; }, [mapaEscolhido]);

  const idsImagensMapaVinculadas = useMemo(() => new Set([
    ...(lugares ?? []).map((lugar) => lugar.mapaFileId),
    ...lugaresMapa.map((lugar) => lugar.mapaFileId),
    ...caminhos.map((caminho) => caminho.mapaFileId),
  ].filter((id): id is string => !!id)), [lugares, lugaresMapa, caminhos]);

  const atualizarBuscaImagensMapa = useCallback((valor: string) => {
    geracaoImagensMapa.current += 1;
    setBuscaImagensMapa(valor);
    setCursorImagensMapa(null);
    setCarregandoMaisImagensMapa(false);
    setMapaEscolhido(undefined);
    setArquivosMapa((anteriores) => anteriores.filter((arquivo) => idsImagensMapaVinculadas.has(arquivo.id)));
  }, [idsImagensMapaVinculadas]);

  useEffect(() => {
    const geracao = ++geracaoImagensMapa.current;
    if (!editorAberto || !souMestre) {
      setCarregandoMaisImagensMapa(false);
      return;
    }
    const temporizador = window.setTimeout(() => {
      if (geracao !== geracaoImagensMapa.current) return;
      setCarregandoMaisImagensMapa(true);
      void api.listarImagensMapa(campaignId, {
        limite: 50,
        busca: buscaImagensMapa.trim() || undefined,
      }).then(({ arquivos, nextCursor }) => {
        if (geracao !== geracaoImagensMapa.current) return;
        setArquivosMapa((anteriores) => {
          const preservadas = anteriores.filter((arquivo) =>
            idsImagensMapaVinculadas.has(arquivo.id) || arquivo.id === mapaEscolhidoAtual.current);
          const porId = new Map(preservadas.map((arquivo) => [arquivo.id, arquivo]));
          for (const arquivo of arquivos) porId.set(arquivo.id, arquivo);
          return [...porId.values()];
        });
        setCursorImagensMapa(nextCursor);
        setEstadoArquivosMapa("pronto");
      }).catch(() => {
        if (geracao === geracaoImagensMapa.current) setEstadoArquivosMapa("erro");
      }).finally(() => {
        if (geracao === geracaoImagensMapa.current) setCarregandoMaisImagensMapa(false);
      });
    }, 250);
    return () => {
      geracaoImagensMapa.current += 1;
      window.clearTimeout(temporizador);
      setCarregandoMaisImagensMapa(false);
    };
  }, [campaignId, editorAberto, souMestre, buscaImagensMapa, idsImagensMapaVinculadas]);

  const carregarMaisImagensMapa = useCallback(async () => {
    if (!cursorImagensMapa || carregandoMaisImagensMapa) return;
    const geracao = geracaoImagensMapa.current;
    setCarregandoMaisImagensMapa(true);
    try {
      const { arquivos, nextCursor } = await api.listarImagensMapa(campaignId, {
        limite: 50,
        cursor: cursorImagensMapa,
        busca: buscaImagensMapa.trim() || undefined,
      });
      if (geracao !== geracaoImagensMapa.current) return;
      setArquivosMapa((anteriores) => {
        const porId = new Map(anteriores.map((arquivo) => [arquivo.id, arquivo]));
        for (const arquivo of arquivos) porId.set(arquivo.id, arquivo);
        return [...porId.values()];
      });
      setCursorImagensMapa(nextCursor);
    } catch (e) {
      if (geracao === geracaoImagensMapa.current) {
        setEditorStatus({ tipo: "erro", mensagem: e instanceof Error ? e.message : "Não foi possível carregar mais imagens." });
      }
    } finally {
      if (geracao === geracaoImagensMapa.current) setCarregandoMaisImagensMapa(false);
    }
  }, [campaignId, cursorImagensMapa, carregandoMaisImagensMapa, buscaImagensMapa]);

  useEffect(() => {
    if (!editorAberto || !souMestre) return;
    let ativo = true;
    const ids = [...new Set([
      ...(lugares ?? []).map((lugar) => lugar.mapaFileId),
      ...caminhos.map((caminho) => caminho.mapaFileId),
    ].filter((id): id is string => !!id))].filter((id) =>
      !arquivosMapa.some((arquivo) => arquivo.id === id) && !imagensMapaConsultadas.current.has(id));
    for (let inicio = 0; inicio < ids.length; inicio += 100) {
      const lote = ids.slice(inicio, inicio + 100);
      lote.forEach((id) => imagensMapaConsultadas.current.add(id));
      void api.listarImagensMapa(campaignId, { ids: lote }).then(({ arquivos }) => {
        if (!ativo) return;
        setArquivosMapa((anteriores) => {
          const porId = new Map(anteriores.map((arquivo) => [arquivo.id, arquivo]));
          for (const arquivo of arquivos) porId.set(arquivo.id, arquivo);
          return [...porId.values()];
        });
      }).catch(() => { /* O arquivo removido/privado não vira opção inválida. */ });
    }
    return () => { ativo = false; };
  }, [campaignId, editorAberto, souMestre, lugares, caminhos, arquivosMapa]);

  // Jogador: descobre o personagem do usuário logado nesta campanha (ehEu) para
  // pedir os marcadores já projetados pelo servidor ao seu personagem.
  useEffect(() => {
    if (souMestre) {
      setPersonagemId(null);
      return;
    }
    let ativo = true;
    api.listarPersonagens(campaignId, false, { tipo: "jogador", limite: 50 }).then(({ personagens }) => {
      if (!ativo) return;
      const eu = personagens.find((p) => p.ehEu);
      setPersonagemId(eu ? eu.id : null);
    }).catch(() => {
      if (!ativo) return;
      // Sem personagem ativo: a lista de marcadores do jogador fica vazia.
    });
    return () => { ativo = false; };
  }, [campaignId, souMestre]);

  const geracaoMarcadoresNarrativos = useRef(0);
  // Carrega uma página de marcadores já projetada ao personagem do jogador
  // (ou a lista completa de administrador do mestre).
  const carregarPaginaMarcadores = useCallback(async (cursor?: string) => {
    if (souMestre) {
      return api.listarMarcadoresMapa(campaignId, { cursor, limite: 100 });
    }
    if (!personagemId) throw new Error("Personagem não encontrado.");
    return api.listarMarcadoresMapaPersonagem(campaignId, personagemId, { cursor, limite: 100 });
  }, [campaignId, souMestre, personagemId]);

  const carregarMarcadoresNarrativos = useCallback(async (cursor?: string, acumular = false) => {
    const geracao = ++geracaoMarcadoresNarrativos.current;
    setCarregandoMarcadoresNarrativos(true);
    setErroMarcadoresNarrativos(null);
    try {
      const pagina = await carregarPaginaMarcadores(cursor);
      // Uma recarga mais recente (por exemplo, após salvar ou restaurar)
      // invalida respostas lentas que poderiam sobrescrever a lista atual.
      if (geracao !== geracaoMarcadoresNarrativos.current) return;
      // O servidor projeta ao personagem (sem visibilidade/descobertoPor); o UI
      // reanota com os valores seguros para que o render continue idêntico.
      const recebidos: MarcadorMapa[] = pagina.marcadores.map((m) => ({
        ...m,
        visibilidade: "publica" as MarcadorMapa["visibilidade"],
        descobertoPor: [],
      }));
      setMarcadoresNarrativos((anteriores) => acumular ? [...anteriores, ...recebidos] : recebidos);
      setCursorMarcadoresNarrativos(pagina.proximoCursorMarcadores);
    } catch (e) {
      if (geracao === geracaoMarcadoresNarrativos.current) {
        setErroMarcadoresNarrativos(e instanceof Error ? e.message : "Não foi possível carregar as pistas do mapa.");
      }
    } finally {
      if (geracao === geracaoMarcadoresNarrativos.current) setCarregandoMarcadoresNarrativos(false);
    }
  }, [carregarPaginaMarcadores]);

  // Recuperação manual de conflito 409: busca a versão atual em todas as
  // páginas, preserva o rascunho e nunca repete uma escrita automaticamente.
  const buscarVersaoAtualMarcador = useCallback(async (id: string) => {
    setBuscandoVersaoMarcador(true);
    setErroVersaoMarcador(null);
    setMarcadorVersaoAtual(null);
    try {
      let cursor: string | undefined;
      const cursoresVisitados = new Set<string>();
      while (true) {
        const pagina = personagemId && !souMestre
        ? await api.listarMarcadoresMapaPersonagem(campaignId, personagemId, { cursor, limite: 100 })
        : await api.listarMarcadoresMapa(campaignId, { cursor, limite: 100 });
        const atual = pagina.marcadores.find((marcador) => marcador.id === id);
        if (atual) {
          const anotado: MarcadorMapa = {
            ...atual,
            visibilidade: "publica" as MarcadorMapa["visibilidade"],
            descobertoPor: [],
          };
          setMarcadorVersaoAtual(anotado);
          setMarcadoresNarrativos((anteriores) => anteriores.some((m) => m.id === id)
            ? anteriores.map((m) => m.id === id ? anotado : m)
            : [...anteriores, anotado]);
          return;
        }
        const proximo = pagina.proximoCursorMarcadores;
        if (!proximo || cursoresVisitados.has(proximo)) break;
        cursoresVisitados.add(proximo);
        cursor = proximo;
      }
      setErroVersaoMarcador("O marcador não aparece mais na campanha. Ele pode ter sido removido ou pertencer a outro estado restaurado.");
    } catch (e) {
      setErroVersaoMarcador(e instanceof Error ? e.message : "Não foi possível consultar a versão atual do marcador.");
    } finally {
      setBuscandoVersaoMarcador(false);
    }
  }, [campaignId, personagemId, souMestre]);

  useEffect(() => {
    if (!editorAberto || !souMestre) return;
    void carregarMarcadoresNarrativos();
  }, [editorAberto, souMestre, carregarMarcadoresNarrativos]);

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

  // O canvas e a lista de pendentes têm consultas próprias, independentes
  // dos filtros/páginas do diretório geral.
  const lugaresDoDiretorioComPos = useMemo(
    () => (lugares ?? []).filter((l) => l.posX != null && l.posY != null && !l.arquivado),
    [lugares],
  );
  const lugaresComPos = useMemo(
    () => lugaresMapa.filter((l) => l.posX != null && l.posY != null && !l.arquivado),
    [lugaresMapa],
  );
  const lugaresSemPos = useMemo(() => lugaresPendentesMapa.filter(
    (l) => (l.posX == null || l.posY == null) && !l.arquivado,
  ), [lugaresPendentesMapa]);

  const lugaresPorEndpoint = new Map(lugaresEndpoints.map((l) => [l.id, l]));
  const opcoesLugaresCaminho = [...lugaresEndpoints]
    .filter((l) => !l.arquivado || l.id === caminhoOrigemId || l.id === caminhoDestinoId)
    .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  const mapas = new Map<string, string>();
  for (const f of arquivosMapa) mapas.set(f.id, f.displayName || f.fileName);
  const mapaDisponivel = (id?: string | null) => id && mapas.has(id) ? id : null;
  const primeiroMapa = lugaresDoDiretorioComPos.map((l) => mapaDisponivel(l.mapaFileId)).find(Boolean)
    ?? caminhos.map((caminho) => mapaDisponivel(caminho.mapaFileId)).find(Boolean)
    ?? [...mapas.keys()][0]
    ?? null;
  const mapaArquivoId = mapaEscolhido === null || (mapaEscolhido && mapas.has(mapaEscolhido))
    ? mapaEscolhido : primeiroMapa;

  useEffect(() => {
    if (editorAberto && mapaEscolhido === undefined && primeiroMapa) setMapaEscolhido(primeiroMapa);
  }, [editorAberto, mapaEscolhido, primeiroMapa]);
  const marcadores = lugaresComPos.filter((l) => mapaDisponivel(l.mapaFileId) === mapaArquivoId);
  const carregarPaginaLugaresMapa = useCallback(async (cursor?: string, acumular = false) => {
    if (!editorAberto || !souMestre) return;
    const geracao = acumular ? geracaoLugaresMapa.current : ++geracaoLugaresMapa.current;
    setCarregandoLugaresMapa(true);
    try {
      const resposta = await api.listarLugaresMapa(campaignId, {
        mapaFileId: mapaArquivoId ?? undefined,
        semMapa: !mapaArquivoId,
        comPosicao: true,
        limite: 200,
        cursor,
      });
      if (geracao !== geracaoLugaresMapa.current) return;
      setLugaresMapa((anteriores) => {
        if (!acumular) return resposta.lugares;
        const porId = new Map(anteriores.map((lugar) => [lugar.id, lugar]));
        for (const lugar of resposta.lugares) porId.set(lugar.id, lugar);
        return [...porId.values()];
      });
      setCursorLugaresMapa(resposta.nextCursor ?? null);
    } catch (e) {
      if (geracao === geracaoLugaresMapa.current) {
        setEditorStatus({ tipo: "erro", mensagem: e instanceof Error ? e.message : "Não foi possível carregar os pontos deste mapa." });
      }
    } finally {
      if (geracao === geracaoLugaresMapa.current) setCarregandoLugaresMapa(false);
    }
  }, [campaignId, editorAberto, souMestre, mapaArquivoId]);

  useEffect(() => {
    if (!editorAberto || !souMestre) return;
    setLugaresMapa([]);
    setCursorLugaresMapa(null);
    void carregarPaginaLugaresMapa(undefined, false);
  }, [editorAberto, souMestre, carregarPaginaLugaresMapa]);

  const carregarMaisLugaresMapa = useCallback(() => {
    if (!cursorLugaresMapa || carregandoLugaresMapa) return;
    void carregarPaginaLugaresMapa(cursorLugaresMapa, true);
  }, [cursorLugaresMapa, carregandoLugaresMapa, carregarPaginaLugaresMapa]);

  const carregarPaginaPendentesMapa = useCallback(async (cursor?: string, acumular = false) => {
    if (!editorAberto || !souMestre) return;
    const geracao = acumular ? geracaoLugaresPendentesMapa.current : ++geracaoLugaresPendentesMapa.current;
    setCarregandoLugaresPendentesMapa(true);
    try {
      const resposta = await api.listarLugaresMapa(campaignId, {
        semPosicao: true,
        limite: 50,
        cursor,
      });
      if (geracao !== geracaoLugaresPendentesMapa.current) return;
      setLugaresPendentesMapa((anteriores) => {
        if (!acumular) return resposta.lugares;
        const porId = new Map(anteriores.map((lugar) => [lugar.id, lugar]));
        for (const lugar of resposta.lugares) porId.set(lugar.id, lugar);
        return [...porId.values()];
      });
      setCursorLugaresPendentesMapa(resposta.nextCursor ?? null);
    } catch (e) {
      if (geracao === geracaoLugaresPendentesMapa.current) {
        setEditorStatus({ tipo: "erro", mensagem: e instanceof Error ? e.message : "Não foi possível carregar lugares sem posição." });
      }
    } finally {
      if (geracao === geracaoLugaresPendentesMapa.current) setCarregandoLugaresPendentesMapa(false);
    }
  }, [campaignId, editorAberto, souMestre]);

  useEffect(() => {
    if (!editorAberto || !souMestre) return;
    setLugaresPendentesMapa([]);
    setCursorLugaresPendentesMapa(null);
    void carregarPaginaPendentesMapa(undefined, false);
  }, [editorAberto, souMestre, carregarPaginaPendentesMapa]);

  const carregarMaisPendentesMapa = useCallback(() => {
    if (!cursorLugaresPendentesMapa || carregandoLugaresPendentesMapa) return;
    void carregarPaginaPendentesMapa(cursorLugaresPendentesMapa, true);
  }, [cursorLugaresPendentesMapa, carregandoLugaresPendentesMapa, carregarPaginaPendentesMapa]);

  // Endpoints podem estar fora da primeira página do diretório; injeta os dois
  // selecionados no canvas para que continuem desenháveis sem depender do filtro.
  for (const id of [caminhoOrigemId, caminhoDestinoId]) {
    const endpoint = lugaresPorEndpoint.get(id);
    if (endpoint && endpoint.posX != null && endpoint.posY != null
      && mapaDisponivel(endpoint.mapaFileId) === mapaArquivoId
      && !marcadores.some((l) => l.id === endpoint.id)) {
      marcadores.push({
        ...endpoint,
        mapaFileId: endpoint.mapaFileId ?? null,
        arquivado: endpoint.arquivado ?? false,
      });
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
  const marcadoresNarrativosNoMapa = useMemo(() => {
    const lugarPorId = new Map([...lugaresMapa, ...lugaresEndpoints].map((lugar) => [lugar.id, lugar]));
    return marcadoresNarrativos.filter((marcador) => {
      if (marcador.arquivado || marcador.posX === null || marcador.posY === null || !marcador.placeId) return false;
      return lugarPorId.get(marcador.placeId)?.mapaFileId === mapaArquivoId;
    });
  }, [lugaresMapa, lugaresEndpoints, mapaArquivoId, marcadoresNarrativos]);
  if (pendenteEmPrevia) marcadores.push(pendenteEmPrevia);

  const sincronizarLugarAtualizado = (lugar: LugarCampanha) => {
    const resumoMapa: LugarMapaCanvas = {
      id: lugar.id,
      nome: lugar.nome,
      tipo: lugar.tipo,
      placeTypeId: lugar.placeTypeId,
      mapaFileId: lugar.mapaFileId ?? null,
      posX: lugar.posX,
      posY: lugar.posY,
      arquivado: lugar.arquivado ?? false,
    };
    setLugares((prev) => prev?.map((l) => l.id === lugar.id ? lugar : l) ?? null);
    setLugaresMapa((anteriores) => {
      const semLugar = anteriores.filter((item) => item.id !== lugar.id);
      const pertenceAoMapa = mapaArquivoId
        ? resumoMapa.mapaFileId === mapaArquivoId
        : !resumoMapa.mapaFileId;
      return resumoMapa.posX != null && resumoMapa.posY != null && pertenceAoMapa
        ? [...semLugar, resumoMapa]
        : semLugar;
    });
    setLugaresPendentesMapa((anteriores) => {
      const semLugar = anteriores.filter((item) => item.id !== lugar.id);
      return resumoMapa.posX == null || resumoMapa.posY == null ? [...semLugar, resumoMapa] : semLugar;
    });
    setLugaresMarcadores((anteriores) => anteriores.map((item) => item.id === lugar.id ? lugar : item));
    // Um formulário já aberto mantém os campos editados pelo Mestre, mas recebe
    // as coordenadas confirmadas pelo servidor para não desfazer o arraste.
    setForm((atual) => atual?.alvo?.id === lugar.id
      ? {
          ...atual,
          alvo: lugar,
          posX: lugar.posX == null ? "" : String(lugar.posX),
          posY: lugar.posY == null ? "" : String(lugar.posY),
        }
      : atual);
  };

  const salvarMarcador = async (id: string, x: number, y: number) => {
    if (salvandoEditor) return;
    setSalvandoEditor(true);
    setPrevia({ id, x, y });
    try {
      const { lugar } = await api.lugarAtualizar(campaignId, id, { posX: x, posY: y, mapaFileId: mapaArquivoId });
      lugaresEndpointsAlterados.current.set(id, lugar);
      sincronizarLugarAtualizado(lugar);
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
      sincronizarLugarAtualizado(lugar);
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
    setCaminhoDistanciaMetros("");
    setPontosIntermediarios([]);
    setCaminhoFormAberto(true);
    setEditorStatus({ tipo: null, mensagem: "" });
  };

  const editarCaminho = async (caminho: CaminhoCampanha) => {
    caminhoRequestPendente.current = null;
    const idsFaltantes = [caminho.origemPlaceId, caminho.destinoPlaceId]
      .filter((id) => id && !lugaresEndpoints.some((lugar) => lugar.id === id));
    if (idsFaltantes.length) {
      const detalhes = await Promise.all(idsFaltantes.map(async (id) => {
        try { return (await api.lugarDetalhe(campaignId, id)).lugar; }
        catch { return null; }
      }));
      const recebidos = detalhes.filter((lugar): lugar is LugarCampanha => !!lugar);
      if (recebidos.length) setLugaresEndpoints((anteriores) => {
        const porId = new Map(anteriores.map((lugar) => [lugar.id, lugar]));
        for (const lugar of recebidos) porId.set(lugar.id, lugaresEndpointsAlterados.current.get(lugar.id) ?? lugar);
        return [...porId.values()];
      });
    }
    setMapaEscolhido(caminho.mapaFileId ?? null);
    setCaminhoEditandoId(caminho.id);
    setCaminhoOrigemId(caminho.origemPlaceId);
    setCaminhoDestinoId(caminho.destinoPlaceId);
    setCaminhoTipo(caminho.tipo);
    setCaminhoSentido(caminho.sentido);
    setCaminhoAcesso(caminho.acesso ?? "livre");
    setCaminhoRegra(caminho.acessoRegra ?? "");
    setCaminhoVisibilidade(caminho.visibilidade ?? "publica");
    setCaminhoDistanciaMetros(caminho.distanciaMetros == null ? "" : String(caminho.distanciaMetros));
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
    const distanciaInformada = caminhoDistanciaMetros.trim();
    const distanciaMetros = distanciaInformada === "" ? null : Number(distanciaInformada);
    if (distanciaMetros !== null
      && (!/^\d+$/.test(distanciaInformada) || !Number.isSafeInteger(distanciaMetros)
        || distanciaMetros <= 0 || distanciaMetros > 100_000_000)) {
      setEditorStatus({ tipo: "erro", mensagem: "Informe uma distância física inteira entre 1 e 100.000.000 metros, ou deixe em branco se for desconhecida." });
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
        distanciaMetros,
      };
      if (caminhoEditandoId) {
        const { caminho } = await api.caminhoAtualizar(campaignId, caminhoEditandoId, payload);
        setCaminhos((anteriores) => anteriores.map((item) => item.id === caminho.id ? caminho : item));
      } else {
        const assinatura = JSON.stringify(payload);
        const pendente = caminhoRequestPendente.current;
        const requestId = pendente?.assinatura === assinatura
          ? pendente.requestId
          : globalThis.crypto.randomUUID();
        caminhoRequestPendente.current = { assinatura, requestId };
        payload.requestId = requestId;
        const { caminho } = await api.caminhoCriar(campaignId, payload);
        setCaminhos((anteriores) => anteriores.some((item) => item.id === caminho.id)
          ? anteriores.map((item) => item.id === caminho.id ? caminho : item)
          : [...anteriores, caminho]);
      }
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
    const geracao = ++geracaoCaminhos.current;
    if (!editorAberto || !souMestre) {
      setCarregandoMaisCaminhos(false);
      return () => {
        if (geracao === geracaoCaminhos.current) geracaoCaminhos.current += 1;
      };
    }
    let ativo = true;
    setCarregandoMaisCaminhos(false);
    setEstadoArquivosMapa("carregando");
    setArquivosMapa([]);
    imagensMapaConsultadas.current.clear();
    setCaminhos([]);
    setCursorImagensMapa(null);
    setCursorCaminhos(null);
    void api.caminhosPagina(campaignId, { limite: 50 }).then(({ caminhos: lista, nextCursor }) => {
      if (!ativo || geracao !== geracaoCaminhos.current) return;
      setCaminhos(lista);
      setCursorCaminhos(nextCursor ?? null);
    }).catch((e) => {
      if (ativo && geracao === geracaoCaminhos.current) {
        setEditorStatus({ tipo: "erro", mensagem: e instanceof Error ? e.message : "Não foi possível carregar os caminhos." });
      }
    });
    return () => {
      ativo = false;
      if (geracao === geracaoCaminhos.current) geracaoCaminhos.current += 1;
    };
  }, [campaignId, editorAberto, souMestre]);

  const fecharEditor = () => {
    geracaoImagensMapa.current += 1;
    setCarregandoMaisImagensMapa(false);
    setEditorAberto(false);
    arrasto.current = null;
    setPrevia(null);
    setPosicaoTeclado(null);
    setMovendoTeclado(null);
    cancelarCaminho();
  };


  const abrirNovoMarcadorNarrativo = () => {
    setErroFormMarcador(null);
    setBuscaLugaresMarcadores("");
    setBuscaPersonagensMarcadores("");
    setMarcadorConflitoId(null);
    setMarcadorVersaoAtual(null);
    setErroVersaoMarcador(null);
    setFormMarcador(formMarcadorVazio());
  };

  const abrirEditarMarcadorNarrativo = (marcador: MarcadorMapa) => {
    setErroFormMarcador(null);
    setBuscaLugaresMarcadores("");
    setBuscaPersonagensMarcadores("");
    setMarcadorConflitoId(null);
    setMarcadorVersaoAtual(null);
    setErroVersaoMarcador(null);
    setFormMarcador({
      alvo: marcador,
      tipo: marcador.tipo,
      titulo: marcador.titulo,
      descricao: marcador.descricao,
      placeId: marcador.placeId ?? "",
      deathOccurrenceId: marcador.deathOccurrenceId ?? "",
      posX: marcador.posX === null ? "" : String(marcador.posX),
      posY: marcador.posY === null ? "" : String(marcador.posY),
      visibilidade: marcador.visibilidade,
      descobertoPor: [...marcador.descobertoPor],
    });
  };

  const salvarMarcadorNarrativo = async (e: FormEvent) => {
    e.preventDefault();
    if (!formMarcador || salvandoMarcadorNarrativo) return;
    const x = formMarcador.posX.trim() === "" ? null : Number(formMarcador.posX);
    const y = formMarcador.posY.trim() === "" ? null : Number(formMarcador.posY);
    if ((x === null) !== (y === null)) {
      setErroFormMarcador("Preencha X e Y juntos ou deixe as duas coordenadas vazias.");
      return;
    }
    if ((x !== null && (!Number.isFinite(x) || x < 0 || x > 1))
      || (y !== null && (!Number.isFinite(y) || y < 0 || y > 1))) {
      setErroFormMarcador("As coordenadas precisam estar entre 0 e 1.");
      return;
    }
    if ((x !== null || y !== null) && !formMarcador.placeId) {
      setErroFormMarcador("Associe a pista a um lugar para identificar em qual mapa ela aparece.");
      return;
    }
    const dados: MarcadorMapaInput = {
      tipo: formMarcador.tipo,
      titulo: formMarcador.titulo.trim(),
      descricao: formMarcador.descricao,
      placeId: formMarcador.placeId || null,
      deathOccurrenceId: formMarcador.deathOccurrenceId || null,
      posX: x,
      posY: y,
      visibilidade: formMarcador.visibilidade,
      descobertoPor: formMarcador.descobertoPor,
    };
    if (!dados.titulo) {
      setErroFormMarcador("Informe um título para o marcador.");
      return;
    }
    setSalvandoMarcadorNarrativo(true);
    setErroFormMarcador(null);
    try {
      if (formMarcador.alvo) {
        const original = formMarcador.alvo;
        const patch: Partial<MarcadorMapaInput> = {};
        // PATCH contém somente campos efetivamente alterados no formulário.
        // Isso preserva arquivamento, permissões e vínculos que possam ter
        // mudado em outra aba ou durante uma restauração da campanha.
        if (dados.tipo !== original.tipo) patch.tipo = dados.tipo;
        if (dados.titulo !== original.titulo) patch.titulo = dados.titulo;
        if (dados.descricao !== original.descricao) patch.descricao = dados.descricao;
        if (dados.placeId !== original.placeId) patch.placeId = dados.placeId;
        if (dados.deathOccurrenceId !== original.deathOccurrenceId) patch.deathOccurrenceId = dados.deathOccurrenceId;
        if (dados.posX !== original.posX) patch.posX = dados.posX;
        if (dados.posY !== original.posY) patch.posY = dados.posY;
        if (dados.visibilidade !== original.visibilidade) patch.visibilidade = dados.visibilidade;
        const descobridoresOriginais = [...original.descobertoPor].sort();
        const descobridoresNovos = [...(dados.descobertoPor ?? [])].sort();
        if (descobridoresNovos.length !== descobridoresOriginais.length
          || descobridoresNovos.some((id, indice) => id !== descobridoresOriginais[indice])) {
          patch.descobertoPor = dados.descobertoPor;
        }
        if (Object.keys(patch).length) {
          await api.atualizarMarcadorMapa(campaignId, original.id, {
            ...patch,
            expectedUpdatedAt: original.updatedAt,
          });
        }
        setEditorStatus({ tipo: "ok", mensagem: "Marcador atualizado." });
      } else {
        await api.criarMarcadorMapa(campaignId, dados);
        setEditorStatus({ tipo: "ok", mensagem: "Marcador criado." });
      }
      setFormMarcador(null);
      setMarcadorConflitoId(null);
      setMarcadorVersaoAtual(null);
      setErroVersaoMarcador(null);
      await carregarMarcadoresNarrativos();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && formMarcador.alvo) {
        setMarcadorConflitoId(formMarcador.alvo.id);
        setErroFormMarcador("Este marcador mudou em outra aba ou após uma restauração. Seu rascunho foi preservado; consulte a versão atual antes de decidir como continuar.");
        await buscarVersaoAtualMarcador(formMarcador.alvo.id);
      } else {
        setErroFormMarcador(e instanceof Error ? e.message : "Não foi possível salvar o marcador.");
      }
    } finally {
      setSalvandoMarcadorNarrativo(false);
    }
  };

  const alternarArquivoMarcadorNarrativo = async (marcador: MarcadorMapa) => {
    if (salvandoMarcadorNarrativo) return;
    const arquivar = !marcador.arquivado;
    if (arquivar && !window.confirm(`Arquivar “${marcador.titulo}”? O histórico e as descobertas serão preservados.`)) return;
    setSalvandoMarcadorNarrativo(true);
    try {
      await api.atualizarMarcadorMapa(campaignId, marcador.id, {
        arquivado: arquivar,
        expectedUpdatedAt: marcador.updatedAt,
      });
      await carregarMarcadoresNarrativos();
      setEditorStatus({ tipo: "ok", mensagem: arquivar ? "Marcador arquivado." : "Marcador restaurado." });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setMarcadorConflitoId(marcador.id);
        setErroMarcadoresNarrativos("O marcador mudou em outra aba ou após uma restauração. O arquivamento não foi repetido; consulte a versão atual antes de agir novamente.");
        await buscarVersaoAtualMarcador(marcador.id);
      } else {
        setErroMarcadoresNarrativos(e instanceof Error ? e.message : "Não foi possível alterar o arquivamento do marcador.");
      }
    } finally {
      setSalvandoMarcadorNarrativo(false);
    }
  };

  const nomeLugarMarcador = (placeId: string | null) =>
    placeId ? (lugares ?? []).find((lugar) => lugar.id === placeId)?.nome ?? "Lugar não carregado" : "Sem lugar associado";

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
      imagemCenaFileId: l.imagemCenaFileId ?? "",
      imagemCenaArquivo: null,
      removerImagemCena: false,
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
      let imagemCenaFileId = form.removerImagemCena ? null : form.imagemCenaFileId || null;
      if (form.imagemCenaArquivo) {
        const arquivoCena = await api.enviarArquivo(campaignId, form.imagemCenaArquivo, {
          displayName: `Cena - ${form.nome.trim()}`,
          description: `Imagem panorâmica da cena em ${form.nome.trim()}`,
          category: "imagem-cena",
          visibility: "publica",
        });
        imagemCenaFileId = arquivoCena.id;
      }
      const payload: LugarInput = {
        nome: form.nome.trim(), tipo,
        placeTypeId: tipoSelecionado?.id ?? null,
        territoryId: form.territoryId || null,
        parentId: form.parentId || null,
        acesso: form.acesso,
        acessoRegra: form.acesso === "condicionado" ? form.acessoRegra.trim() : null,
        posX: x, posY: y, data, imagemCenaFileId,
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
      <label>Buscar imagem de mapa
        <input aria-label="Buscar imagem de mapa" value={buscaImagensMapa}
          onChange={(e) => atualizarBuscaImagensMapa(e.target.value)} maxLength={120}
          placeholder="Nome do arquivo" />
      </label>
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
            {mapaArquivoId && !mapas.has(mapaArquivoId) && (
              <option value={mapaArquivoId}>Imagem vinculada ({mapaArquivoId.slice(0, 8)})</option>
            )}
            {[...mapas].map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
          </select>
        </label>
      )}
      {cursorImagensMapa && (
        <button type="button" className="secundario" disabled={carregandoMaisImagensMapa}
          onClick={() => void carregarMaisImagensMapa()}>
          {carregandoMaisImagensMapa ? "Carregando imagens…" : "Carregar mais imagens de mapa"}
        </button>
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
            if (formMarcador && !salvandoMarcadorNarrativo) {
              const lugarAssociado = [...lugaresComPos, ...lugaresMarcadores, ...lugaresEndpoints]
                .find((l) => l.id === formMarcador.placeId);
              if (lugarAssociado?.mapaFileId && lugarAssociado.mapaFileId !== mapaArquivoId) {
                setErroFormMarcador("O lugar selecionado usa outro mapa. Selecione o mapa associado ao lugar antes de posicionar a pista.");
                return;
              }
              const pos = coordenadaDoEvento(e, true);
              if (pos) {
                setFormMarcador((atual) => atual ? { ...atual, posX: String(Number(pos.x.toFixed(4))), posY: String(Number(pos.y.toFixed(4))) } : null);
                setErroFormMarcador(null);
              }
              return;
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
          {marcadoresNarrativosNoMapa.filter((marcador) => {
            if (marcador.tipo === "cadaver" || marcador.tipo === "ocorrencia") return camadaOcorrenciasAtiva;
            if (marcador.tipo === "objeto" || marcador.tipo === "testemunha") return camadaObjetosAtiva;
            return camadaPistasAtiva;
          }).map((marcador) => (
            <div key={marcador.id} className={`marcador marcador-camada-narrativa marcador-camada-${marcador.tipo}`}
              style={{ left: `${(marcador.posX ?? 0) * 100}%`, top: `${(marcador.posY ?? 0) * 100}%` }}>
              <button type="button" className="marcador-arrastar marcador-camada-botao"
                aria-label={`Editar ${TIPOS_MARCADOR[marcador.tipo]}: ${marcador.titulo}`}
                onClick={(evento) => { evento.stopPropagation(); abrirEditarMarcadorNarrativo(marcador); }}>
                <span className="marcador-ponto marcador-ponto-narrativo">{marcador.tipo === "cadaver" ? "†" : marcador.tipo === "ocorrencia" ? "!" : marcador.tipo === "evidencia" ? "E" : "?"}</span>
                <span className="marcador-rotulo">{marcador.titulo}</span>
              </button>
            </div>
          ))}
        </div>

        {/* Lista de pendentes (sem posição) */}
        <div className="editor-painel-lado">
          <div className="linha-entre">
            <span className="meta">{lugaresMapa.length} pontos carregados neste mapa</span>
            {cursorLugaresMapa && (
              <button type="button" className="mini secundario" disabled={carregandoLugaresMapa}
                onClick={() => void carregarMaisLugaresMapa()}>
                {carregandoLugaresMapa ? "Carregando…" : "Carregar mais pontos"}
              </button>
            )}
          </div>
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
          {cursorLugaresPendentesMapa && (
            <button type="button" className="mini secundario" disabled={carregandoLugaresPendentesMapa}
              onClick={() => void carregarMaisPendentesMapa()}>
              {carregandoLugaresPendentesMapa ? "Carregando…" : "Carregar mais lugares pendentes"}
            </button>
          )}
          {posicaoTeclado && <form className="editor-posicao-teclado" onSubmit={(e) => {
            e.preventDefault();
            const x = Number(posicaoTeclado.x), y = Number(posicaoTeclado.y);
            if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return;
            void salvarMarcador(posicaoTeclado.id, x, y);
            setPosicaoTeclado(null);
          }}>
            <strong>Posicionar pelo teclado</strong>
            <label>Coordenada X (0–1)<input aria-label="Coordenada X" type="number" min="0" max="1" step="any" required value={posicaoTeclado.x} onChange={(e) => setPosicaoTeclado({ ...posicaoTeclado, x: e.target.value })} /></label>
            <label>Coordenada Y (0–1)<input aria-label="Coordenada Y" type="number" min="0" max="1" step="any" required value={posicaoTeclado.y} onChange={(e) => setPosicaoTeclado({ ...posicaoTeclado, y: e.target.value })} /></label>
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
            <label>Buscar lugar para conectar
              <input aria-label="Buscar lugar para conexão" value={buscaLugaresEndpoints}
                onChange={(e) => setBuscaLugaresEndpoints(e.target.value)} maxLength={120}
                placeholder="Nome do lugar" />
            </label>
            {carregandoEndpoints && <p className="meta" role="status">Buscando lugares…</p>}
            {erroEndpoints && <p className="erro" role="alert">{erroEndpoints}</p>}
            {cursorEndpoints && (
              <button type="button" className="secundario" disabled={carregandoEndpoints}
                onClick={carregarMaisEndpoints}>
                {carregandoEndpoints ? "Carregando…" : "Carregar mais lugares"}
              </button>
            )}
            <div className="grade-2">
              <label>Origem
                <select value={caminhoOrigemId} onChange={(e) => { setCaminhoOrigemId(e.target.value); setPontosIntermediarios([]); }} required>
                  <option value="">Selecione a origem…</option>
                  {caminhoOrigemId && !opcoesLugaresCaminho.some((lugar) => lugar.id === caminhoOrigemId) && (
                    <option value={caminhoOrigemId}>Lugar vinculado ({caminhoOrigemId.slice(0, 8)})</option>
                  )}
                  {opcoesLugaresCaminho.map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
                </select>
              </label>
              <label>Destino
                <select value={caminhoDestinoId} onChange={(e) => { setCaminhoDestinoId(e.target.value); setPontosIntermediarios([]); }} required>
                  <option value="">Selecione o destino…</option>
                  {caminhoDestinoId && !opcoesLugaresCaminho.some((lugar) => lugar.id === caminhoDestinoId) && (
                    <option value={caminhoDestinoId}>Lugar vinculado ({caminhoDestinoId.slice(0, 8)})</option>
                  )}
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
            <label>
              Distância física real (metros)
              <input type="number" min={1} max={100000000} step={1}
                value={caminhoDistanciaMetros}
                onChange={(e) => setCaminhoDistanciaMetros(e.target.value)}
                placeholder="Vazio = distância desconhecida" />
            </label>
            <p className="meta">
              Informe a medida física da conexão. O traçado e as coordenadas do mapa servem apenas para desenho e nunca são convertidos em quilômetros ou ETA.
            </p>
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
                  <span><strong>{origem}</strong> {r.sentido === "bidirecional" ? "↔" : r.sentido === "destino_para_origem" ? "←" : "→"} <strong>{destino}</strong><small>{r.tipo} · {r.acesso ?? "livre"} · {r.visibilidade === "mestre" ? "Mestre" : "público"} · {r.distanciaMetros == null ? "distância não medida" : `${r.distanciaMetros.toLocaleString("pt-BR")} m`}</small></span>
                  <div className="linha">
                    <button type="button" className="mini secundario" disabled={salvandoEditor} onClick={() => editarCaminho(r)}>Editar</button>
                    <button type="button" className="mini perigo" disabled={salvandoEditor} onClick={() => void arquivarCaminho(r)}>Arquivar</button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {cursorCaminhos && (
          <button type="button" className="secundario" disabled={carregandoMaisCaminhos}
            onClick={() => void carregarMaisCaminhos()}>
            {carregandoMaisCaminhos ? "Carregando conexões…" : "Carregar mais conexões"}
          </button>
        )}
      </section>
      <section className="editor-marcadores" aria-label="Camadas e marcadores narrativos">
        <div className="linha-entre">
          <div>
            <h4>Pistas, evidências e ocorrências</h4>
            <p className="meta">Associe cada marcador a um lugar. A visibilidade e o alcance perceptível são aplicados pelo servidor na projeção para personagens.</p>
          </div>
          <button type="button" onClick={abrirNovoMarcadorNarrativo} disabled={salvandoMarcadorNarrativo}>Novo marcador</button>
        </div>
        <div className="linha editor-camadas">
          <label className="check"><input type="checkbox" checked={camadaPistasAtiva} onChange={(e) => setCamadaPistasAtiva(e.target.checked)} /> Pistas e evidências</label>
          <label className="check"><input type="checkbox" checked={camadaObjetosAtiva} onChange={(e) => setCamadaObjetosAtiva(e.target.checked)} /> Objetos e testemunhas</label>
          <label className="check"><input type="checkbox" checked={camadaOcorrenciasAtiva} onChange={(e) => setCamadaOcorrenciasAtiva(e.target.checked)} /> Cadáveres e ocorrências</label>
          <label className="check"><input type="checkbox" checked={mostrarArquivadosNarrativos} onChange={(e) => setMostrarArquivadosNarrativos(e.target.checked)} /> Mostrar arquivados</label>
        </div>
        {erroMarcadoresNarrativos && <p className="erro" role="alert">{erroMarcadoresNarrativos}</p>}
        {marcadorConflitoId && (
          <div className="editor-status erro" role="status">
            <p>Conflito de versão detectado. Nenhuma alteração foi repetida automaticamente.</p>
            <button type="button" className="secundario" disabled={buscandoVersaoMarcador}
              onClick={() => void buscarVersaoAtualMarcador(marcadorConflitoId)}>
              {buscandoVersaoMarcador ? "Consultando versão atual…" : "Buscar versão atual"}
            </button>
            {erroVersaoMarcador && <p className="erro" role="alert">{erroVersaoMarcador}</p>}
            {marcadorVersaoAtual?.id === marcadorConflitoId && (
              <div>
                <p><strong>Versão atual no servidor:</strong> {marcadorVersaoAtual.titulo} · {VISIBILIDADES_MARCADOR[marcadorVersaoAtual.visibilidade]} · {marcadorVersaoAtual.arquivado ? "Arquivado" : "Ativo"}.</p>
                {formMarcador?.alvo?.id === marcadorConflitoId ? (
                  <button type="button" className="secundario" disabled={salvandoMarcadorNarrativo}
                    onClick={() => {
                      setFormMarcador((anterior) => {
                        if (!anterior || anterior.alvo?.id !== marcadorVersaoAtual.id) return anterior;
                        const baseAntiga = anterior.alvo;
                        const baseAtual = marcadorVersaoAtual;
                        const descobridoresIguais = (a: string[], b: string[]) => {
                          const esquerda = [...a].sort(), direita = [...b].sort();
                          return esquerda.length === direita.length
                            && esquerda.every((id, indice) => id === direita[indice]);
                        };
                        // Só mantém os campos que o Mestre realmente alterou no
                        // rascunho. Campos intocados recebem o valor concorrente
                        // atual, evitando sobrescrever mudanças de outra aba.
                        return {
                          ...anterior,
                          alvo: baseAtual,
                          tipo: anterior.tipo !== baseAntiga.tipo ? anterior.tipo : baseAtual.tipo,
                          titulo: anterior.titulo !== baseAntiga.titulo ? anterior.titulo : baseAtual.titulo,
                          descricao: anterior.descricao !== baseAntiga.descricao ? anterior.descricao : baseAtual.descricao,
                          placeId: anterior.placeId !== (baseAntiga.placeId ?? "") ? anterior.placeId : (baseAtual.placeId ?? ""),
                          deathOccurrenceId: anterior.deathOccurrenceId !== (baseAntiga.deathOccurrenceId ?? "") ? anterior.deathOccurrenceId : (baseAtual.deathOccurrenceId ?? ""),
                          posX: anterior.posX !== (baseAntiga.posX === null ? "" : String(baseAntiga.posX))
                            ? anterior.posX : (baseAtual.posX === null ? "" : String(baseAtual.posX)),
                          posY: anterior.posY !== (baseAntiga.posY === null ? "" : String(baseAntiga.posY))
                            ? anterior.posY : (baseAtual.posY === null ? "" : String(baseAtual.posY)),
                          visibilidade: anterior.visibilidade !== baseAntiga.visibilidade ? anterior.visibilidade : baseAtual.visibilidade,
                          descobertoPor: descobridoresIguais(anterior.descobertoPor, baseAntiga.descobertoPor)
                            ? [...baseAtual.descobertoPor] : anterior.descobertoPor,
                        };
                      });
                      setMarcadorConflitoId(null);
                      setMarcadorVersaoAtual(null);
                      setErroVersaoMarcador(null);
                      setErroFormMarcador("Base atualizada. Os campos que você não alterou foram sincronizados com o servidor; suas alterações próprias continuam no rascunho.");
                    }}>
                    Usar versão atual e mesclar apenas os campos do meu rascunho
                  </button>
                ) : (
                  <button type="button" className="secundario" onClick={() => {
                    setMarcadorConflitoId(null);
                    setMarcadorVersaoAtual(null);
                    setErroVersaoMarcador(null);
                  }}>Fechar aviso e revisar a lista</button>
                )}
              </div>
            )}
          </div>
        )}
        {carregandoMarcadoresNarrativos && <p className="meta" role="status">Carregando marcadores…</p>}
        {!carregandoMarcadoresNarrativos && marcadoresNarrativos.filter((m) => mostrarArquivadosNarrativos || !m.arquivado).length === 0
          && <p className="meta sutil">Nenhuma pista ou evidência cadastrada nesta campanha.</p>}
        <div className="editor-marcadores-lista">
          {marcadoresNarrativos.filter((m) => mostrarArquivadosNarrativos || !m.arquivado).map((m) => (
            <article key={m.id} className="editor-marcador-item">
              <div>
                <strong>{m.titulo}</strong>
                <div className="meta">{TIPOS_MARCADOR[m.tipo]} · {VISIBILIDADES_MARCADOR[m.visibilidade]} · {nomeLugarMarcador(m.placeId)}</div>
                {m.arquivado && <span className="badge">Arquivado</span>}
              </div>
              <div className="linha">
                <button type="button" className="mini secundario" onClick={() => abrirEditarMarcadorNarrativo(m)} disabled={salvandoMarcadorNarrativo}>Editar</button>
                <button type="button" className={m.arquivado ? "mini secundario" : "mini perigo"}
                  onClick={() => void alternarArquivoMarcadorNarrativo(m)} disabled={salvandoMarcadorNarrativo}>
                  {m.arquivado ? "Restaurar" : "Arquivar"}
                </button>
              </div>
            </article>
          ))}
        </div>
        {cursorMarcadoresNarrativos && <button type="button" className="secundario" onClick={() => void carregarMarcadoresNarrativos(cursorMarcadoresNarrativos, true)} disabled={carregandoMarcadoresNarrativos}>Carregar mais marcadores</button>}
      </section>
      {formMarcador && (
        <section className="cartao editor-marcador-form">
          <h4>{formMarcador.alvo ? "Editar marcador" : "Novo marcador no mapa"}</h4>
          <form className="formulario" onSubmit={(evento) => void salvarMarcadorNarrativo(evento)}>
            <label>Tipo
              <select value={formMarcador.tipo} onChange={(e) => setFormMarcador({ ...formMarcador, tipo: e.target.value as MarcadorMapa["tipo"] })}>
                {Object.entries(TIPOS_MARCADOR).map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}
              </select>
            </label>
            <label>Título<input value={formMarcador.titulo} maxLength={160} required onChange={(e) => setFormMarcador({ ...formMarcador, titulo: e.target.value })} /></label>
            <label>
              <span id={rotuloDescricaoMarcadorId}>Descrição</span>
              <textarea aria-labelledby={rotuloDescricaoMarcadorId} value={formMarcador.descricao} maxLength={4000} rows={3} onChange={(e) => setFormMarcador({ ...formMarcador, descricao: e.target.value })} />
            </label>
            <div className="campo-lugar-associado">
              <label htmlFor={rotuloLugarMarcadorId}>Lugar associado</label>
              <input aria-label="Buscar lugar associado" value={buscaLugaresMarcadores}
                onChange={(e) => setBuscaLugaresMarcadores(e.target.value)} maxLength={120}
                placeholder="Buscar por nome" />
              {carregandoLugaresMarcadores && <span className="meta" role="status">Buscando lugares…</span>}
              {erroLugaresMarcadores && <span className="erro" role="alert">{erroLugaresMarcadores}</span>}
              <select id={rotuloLugarMarcadorId} aria-label="Lugar associado" value={formMarcador.placeId}
                onChange={(e) => setFormMarcador({ ...formMarcador, placeId: e.target.value })}>
                <option value="">Sem lugar</option>
                {formMarcador.placeId && !lugaresMarcadores.some((lugar) => lugar.id === formMarcador.placeId) && (
                  <option value={formMarcador.placeId}>Lugar já vinculado ({formMarcador.placeId.slice(0, 8)})</option>
                )}
                {lugaresMarcadores.filter((lugar) => !lugar.arquivado || lugar.id === formMarcador.placeId)
                  .map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
              </select>
              {cursorLugaresMarcadores && (
                <button type="button" className="mini secundario" disabled={carregandoLugaresMarcadores}
                  onClick={carregarMaisLugaresMarcadores}>
                  {carregandoLugaresMarcadores ? "Carregando…" : "Carregar mais lugares"}
                </button>
              )}
            </div>
            <label>Ocorrência relacionada (opcional)
              <input value={formMarcador.deathOccurrenceId} maxLength={128} onChange={(e) => setFormMarcador({ ...formMarcador, deathOccurrenceId: e.target.value })} />
            </label>
            <fieldset>
              <legend>Posição no mapa (opcional)</legend>
              <p className="meta">Associe o marcador ao lugar e clique no mapa para escolher a posição, ou informe coordenadas normalizadas de 0 a 1.</p>
              <div className="grade-2">
                <label>X<input type="number" min="0" max="1" step="any" value={formMarcador.posX} onChange={(e) => setFormMarcador({ ...formMarcador, posX: e.target.value })} /></label>
                <label>Y<input type="number" min="0" max="1" step="any" value={formMarcador.posY} onChange={(e) => setFormMarcador({ ...formMarcador, posY: e.target.value })} /></label>
              </div>
            </fieldset>
            <label>Visibilidade
              <select value={formMarcador.visibilidade} onChange={(e) => setFormMarcador({ ...formMarcador, visibilidade: e.target.value as MarcadorMapa["visibilidade"] })}>
                {Object.entries(VISIBILIDADES_MARCADOR).map(([valor, rotulo]) => <option key={valor} value={valor}>{rotulo}</option>)}
              </select>
            </label>
            {formMarcador.visibilidade === "descoberta" && (
              <div className="campo-personagens-descoberta">
                <label>Personagens que já descobriram</label>
                <input aria-label="Buscar personagens que descobriram" value={buscaPersonagensMarcadores}
                  onChange={(e) => setBuscaPersonagensMarcadores(e.target.value)} maxLength={120}
                  placeholder="Nome do personagem" />
                {carregandoPersonagensMarcadores && <span className="meta" role="status">Buscando personagens…</span>}
                {erroPersonagensMarcadores && <span className="erro" role="alert">{erroPersonagensMarcadores}</span>}
                <select aria-label="Personagens que já descobriram" multiple size={6} value={formMarcador.descobertoPor}
                  onChange={(e) => {
                    const selecionados = Array.from(e.currentTarget.selectedOptions, (opcao) => opcao.value);
                    const idsDisponiveis = new Set(personagensMarcadores.map((p) => p.id));
                    // Personagens arquivados/removidos da lista continuam sendo
                    // descobridores históricos. Selecionar outro não os revoga.
                    const descobridoresForaDaLista = formMarcador.descobertoPor
                      .filter((id) => !idsDisponiveis.has(id));
                    setFormMarcador({
                      ...formMarcador,
                      descobertoPor: [...new Set([...descobridoresForaDaLista, ...selecionados])],
                    });
                  }}>
                  {formMarcador.descobertoPor.filter((id) => !personagensMarcadores.some((p) => p.id === id))
                    .map((id) => <option key={id} value={id}>Personagem já selecionado ({id.slice(0, 8)})</option>)}
                  {personagensMarcadores.map((p) => <option key={p.id} value={p.id}>{p.name}{p.isNpc ? " (NPC)" : ""}</option>)}
                </select>
                {cursorPersonagensMarcadores && (
                  <button type="button" className="secundario" disabled={carregandoPersonagensMarcadores}
                    onClick={carregarMaisPersonagensMarcadores}>
                    {carregandoPersonagensMarcadores ? "Carregando…" : "Carregar mais personagens"}
                  </button>
                )}
                <span className="meta">A descoberta é individual: selecionar um personagem não revela a pista aos demais.</span>
              </div>
            )}
            {erroFormMarcador && <p className="erro" role="alert">{erroFormMarcador}</p>}
            <div className="linha">
              <button type="submit" disabled={salvandoMarcadorNarrativo}>{salvandoMarcadorNarrativo ? "Salvando…" : "Salvar marcador"}</button>
              <button type="button" className="secundario" disabled={salvandoMarcadorNarrativo} onClick={() => { setFormMarcador(null); setMarcadorConflitoId(null); setMarcadorVersaoAtual(null); setErroVersaoMarcador(null); }}>Cancelar</button>
            </div>
          </form>
        </section>
      )}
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
          <>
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
          {cursorProximaPaginaLugares && (
            <div className="linha-entre">
              <span className="meta">{lugares.length} lugar(es) carregado(s).</span>
              <button type="button" className="secundario"
                disabled={carregandoPaginasLugares}
                onClick={() => void carregarMaisLugares()}>
                {carregandoPaginasLugares ? "Carregando mais lugares…" : "Carregar mais lugares"}
              </button>
            </div>
          )}
          {erroPaginasLugares && (
            <div role="alert" className="estado-feedback estado-erro">
              <p>Não foi possível carregar a próxima página. Os lugares já carregados continuam disponíveis.</p>
              <button type="button" className="secundario" onClick={() => void carregarMaisLugares()}>
                Tentar novamente
              </button>
            </div>
          )}
          </>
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
            <fieldset className="campo-imagem-cena">
              <legend>Imagem da visão do personagem</legend>
              <p className="meta">Envie uma imagem panorâmica que represente o que um personagem vê ao entrar neste local. Ela será exibida somente quando o local estiver no alcance de percepção e o arquivo estiver autorizado.</p>
              {form.imagemCenaFileId && !form.removerImagemCena && !form.imagemCenaArquivo && (
                <img className="previa-imagem-cena" src={api.urlArquivo(campaignId, form.imagemCenaFileId)} alt="Imagem panorâmica atual da cena" />
              )}
              {form.imagemCenaArquivo && <p className="meta">Nova imagem selecionada: {form.imagemCenaArquivo.name}</p>}
              <label>Selecionar imagem da cena
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(evento) => {
                  const arquivo = evento.target.files?.[0] ?? null;
                  setForm({ ...form, imagemCenaArquivo: arquivo, removerImagemCena: false });
                }} />
              </label>
              {(form.imagemCenaFileId || form.imagemCenaArquivo) && (
                <button type="button" className="secundario" disabled={ocupado}
                  onClick={() => setForm({ ...form, imagemCenaFileId: "", imagemCenaArquivo: null, removerImagemCena: true })}>
                  Remover imagem da cena
                </button>
              )}
            </fieldset>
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
