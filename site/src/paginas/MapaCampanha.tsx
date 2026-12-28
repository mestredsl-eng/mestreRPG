import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  type CaminhoCampanha,
  type LugarCampanha,
  type MapaCenaPersonagem,
  type PersonagemMapaVisivel,
  type PersonagemResumo,
  type ResultadoGeocodificacaoEndereco,
  type ResidenciaPersonagem,
} from "../api";
import { useSincronizacaoCampanha } from "../useSincronizacao";
import MapaPopulacaoMestre from "./MapaPopulacaoMestre";
import AvatarRetrato from "../AvatarRetrato";
import ModalRetrato from "../ModalRetrato";
import "./MapaCampanha.css";

interface Props {
  campaignId: string;
  souMestre: boolean;
}

type Ponto = { x: number; y: number };
type LugarCena = MapaCenaPersonagem["lugares"][number] & {
  mapaFileId?: string | null;
  imagemCenaFileId?: string | null;
};
type Selecao =
  | { tipo: "lugar"; id: string }
  | { tipo: "personagem"; id: string }
  | { tipo: "pista"; id: string }
  | null;

const STATUS_ATIVOS = new Set(["aprovada", "reaberta"]);
const ROTULO_TIPO_PISTA: Record<string, string> = {
  pista: "Pista",
  evidencia: "Evidência",
  objeto: "Objeto",
  cadaver: "Cadáver",
  testemunha: "Testemunha",
  esconderijo: "Esconderijo",
  ocorrencia: "Ocorrência",
};

const ROTULO_MODO_TRANSPORTE: Record<string, string> = {
  caminhada: "a pé",
  bicicleta: "de bicicleta",
  veiculo_proprio: "em veículo próprio",
  veiculo_compartilhado: "em veículo compartilhado",
  veiculo_alugado: "em veículo alugado",
  app_transporte: "por aplicativo",
  transporte_publico: "em transporte público",
};

function coordenadaValida(x: unknown, y: unknown): x is number {
  return typeof x === "number" && Number.isFinite(x) && x >= 0 && x <= 1
    && typeof y === "number" && Number.isFinite(y) && y >= 0 && y <= 1;
}

function coordenadaLugar(lugar: LugarCena | undefined, mapaId: string | null): Ponto | null {
  if (!mapaId || !lugar || !coordenadaValida(lugar.posX, lugar.posY)) return null;
  if (lugar.mapaFileId !== mapaId) return null;
  return { x: lugar.posX, y: lugar.posY as number };
}

function dividirIds(ids: string[], tamanho = 100): string[][] {
  const lotes: string[][] = [];
  for (let i = 0; i < ids.length; i += tamanho) lotes.push(ids.slice(i, i + tamanho));
  return lotes;
}

export default function MapaCampanha({ campaignId, souMestre }: Props) {
  const [personagens, setPersonagens] = useState<PersonagemResumo[]>([]);
  const [cursorPersonagens, setCursorPersonagens] = useState<string | null>(null);
  const [cursorPopulacaoReferencia, setCursorPopulacaoReferencia] = useState<string | null>(null);
  // Refs evitam que o callback estável de paginação capture o cursor NPC inicial (null).
  const cursorPersonagensRef = useRef<string | null>(null);
  const cursorPopulacaoReferenciaRef = useRef<string | null>(null);
  const paginasPersonagensCarregadasRef = useRef(0);
  const paginasPopulacaoCarregadasRef = useRef(0);
  const primeiraPaginaPersonagensCarregadaRef = useRef(false);
  const [carregandoPersonagens, setCarregandoPersonagens] = useState(false);
  const [personagemId, setPersonagemId] = useState<string | null>(null);
  const [residencia, setResidencia] = useState<ResidenciaPersonagem | null>(null);
  const [buscaEndereco, setBuscaEndereco] = useState("");
  const [resultadosEndereco, setResultadosEndereco] = useState<ResultadoGeocodificacaoEndereco[]>([]);
  const [enderecoSelecionado, setEnderecoSelecionado] = useState<ResultadoGeocodificacaoEndereco | null>(null);
  const [geocodificando, setGeocodificando] = useState(false);
  const [buscaAncora, setBuscaAncora] = useState("");
  const [resultadosAncora, setResultadosAncora] = useState<LugarCampanha[]>([]);
  const [ancoraSelecionada, setAncoraSelecionada] = useState<LugarCampanha | null>(null);
  const [salvandoResidencia, setSalvandoResidencia] = useState(false);
  const [retornandoCasa, setRetornandoCasa] = useState(false);
  const [erroResidencia, setErroResidencia] = useState<string | null>(null);
  const [mensagemResidencia, setMensagemResidencia] = useState<string | null>(null);

  const [projecao, setProjecao] = useState<MapaCenaPersonagem | null>(null);
  const [lugares, setLugares] = useState<LugarCena[]>([]);
  const [caminhos, setCaminhos] = useState<CaminhoCampanha[]>([]);
  const [cursorCaminhos, setCursorCaminhos] = useState<string | null>(null);
  const [cursorMarcadores, setCursorMarcadores] = useState<string | null>(null);
  const [cursorOcupantes, setCursorOcupantes] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [carregandoMais, setCarregandoMais] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [atualizacao, setAtualizacao] = useState(0);
  const [mapaId, setMapaId] = useState<string | null>(null);
  const [nomesMapas, setNomesMapas] = useState<Map<string, string>>(new Map());
  const [imagemCarregadaId, setImagemCarregadaId] = useState<string | null>(null);
  const [erroImagemId, setErroImagemId] = useState<string | null>(null);
  const mapaIdAtualRef = useRef<string | null>(mapaId);
  mapaIdAtualRef.current = mapaId;
  const [selecao, setSelecao] = useState<Selecao>(null);
  const [personagemRetrato, setPersonagemRetrato] = useState<PersonagemMapaVisivel | null>(null);
  const [camadaLugares, setCamadaLugares] = useState(true);
  const [camadaNpcs, setCamadaNpcs] = useState(true);
  const [camadaJogadores, setCamadaJogadores] = useState(true);
  const [camadaPistas, setCamadaPistas] = useState(true);
  const [camadaCaminhos, setCamadaCaminhos] = useState(true);
  const geracao = useRef(0);
  const geracaoPersonagens = useRef(0);

  const personagensElegiveis = useMemo(
    () => personagens.filter((p) => STATUS_ATIVOS.has(p.status)),
    [personagens],
  );

  const carregarPersonagens = useCallback(async (
    cursor?: string, acumular = false, geracaoExplicita?: number,
  ) => {
    // Uma recarga raiz (por exemplo, após restaurar a campanha) invalida
    // respostas antigas; eventos comuns revalidam as páginas já carregadas.
    const minhaGeracao = geracaoExplicita
      ?? (acumular ? geracaoPersonagens.current : ++geracaoPersonagens.current);
    if (!acumular) {
      cursorPersonagensRef.current = null;
      cursorPopulacaoReferenciaRef.current = null;
      paginasPersonagensCarregadasRef.current = 0;
      paginasPopulacaoCarregadasRef.current = 0;
      primeiraPaginaPersonagensCarregadaRef.current = false;
    }
    setCarregandoPersonagens(true);
    try {
      // O seletor do Mestre combina personagens de jogadores com a população
      // NPC administrativa. Não depende do diretório/visibilidade pública do NPC.
      // O cursor NPC vem de ref porque esta função é estável e não deve fechar
      // sobre o null da renderização inicial.
      const cursorNpcsAtual = cursorPopulacaoReferenciaRef.current;
      const buscarJogadores = !acumular || !!cursor;
      const buscarNpcs = souMestre && (!acumular || !!cursorNpcsAtual);
      const [pagina, paginaNpcs] = await Promise.all([
        buscarJogadores
          ? api.listarPersonagens(campaignId, false, {
              tipo: "jogador",
              limite: 50,
              ...(cursor ? { cursor } : {}),
            })
          : Promise.resolve(null),
        buscarNpcs
          ? api.mapaPopulacaoMestre(campaignId, {
              limite: 50,
              ...(acumular && cursorNpcsAtual
                ? { cursor: cursorNpcsAtual } : {}),
            })
          : Promise.resolve(null),
      ]);
      if (minhaGeracao !== geracaoPersonagens.current) return;
      const npcResumo: PersonagemResumo[] = (paginaNpcs?.npcs ?? []).map((npc) => ({
        id: npc.id,
        name: npc.nome,
        status: npc.status,
        dono: null,
        displayName: "Mestre (NPC)",
        membershipId: null,
        ehEu: false,
        isNpc: true,
        npcRevelado: false,
        retrato: null,
        arquivadoDe: null,
        updatedAt: "",
      }));
      const recebidos = [...(pagina?.personagens ?? []), ...npcResumo];
      setPersonagens((anteriores) => {
        const base = acumular ? anteriores : [];
        const porId = new Map(base.map((p) => [p.id, p]));
        for (const p of recebidos) porId.set(p.id, p);
        return [...porId.values()];
      });
      if (minhaGeracao !== geracaoPersonagens.current) return;
      if (pagina) {
        paginasPersonagensCarregadasRef.current = acumular
          ? paginasPersonagensCarregadasRef.current + 1 : 1;
        const proximoCursor = pagina.nextCursor ?? null;
        cursorPersonagensRef.current = proximoCursor;
        setCursorPersonagens(proximoCursor);
      }
      if (paginaNpcs) {
        paginasPopulacaoCarregadasRef.current = acumular
          ? paginasPopulacaoCarregadasRef.current + 1 : 1;
        const proximoCursor = paginaNpcs.proximoCursor ?? null;
        cursorPopulacaoReferenciaRef.current = proximoCursor;
        setCursorPopulacaoReferencia(proximoCursor);
      }
      if (!acumular) primeiraPaginaPersonagensCarregadaRef.current = true;
      if (!souMestre) {
        const proprio = pagina?.personagens.find((p) => p.ehEu && !p.isNpc && STATUS_ATIVOS.has(p.status));
        if (proprio) setPersonagemId((anterior) => anterior ?? proprio.id);
        else if (!acumular) setPersonagemId(null);
      } else if (!acumular) {
        const primeiroAtivo = recebidos.find((p) => STATUS_ATIVOS.has(p.status));
        setPersonagemId((anterior) =>
          anterior && recebidos.some((p) => p.id === anterior) ? anterior : primeiroAtivo?.id ?? null,
        );
      }
    } catch (e) {
      if (minhaGeracao === geracaoPersonagens.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível consultar os personagens.");
      }
    } finally {
      if (minhaGeracao === geracaoPersonagens.current) setCarregandoPersonagens(false);
    }
  }, [campaignId, souMestre]);

  // Eventos de mapa/personagens revalidam todas as páginas já abertas.
  // Isso atualiza NPCs fora da primeira página sem descartar a paginação visível.
  const atualizarPersonagensPreservandoPaginacao = useCallback(async () => {
    const minhaGeracao = ++geracaoPersonagens.current;
    const alvoPaginasJogadores = Math.max(1, paginasPersonagensCarregadasRef.current);
    const alvoPaginasNpcs = souMestre
      ? Math.max(1, paginasPopulacaoCarregadasRef.current)
      : 0;
    setCarregandoPersonagens(true);
    try {
      const jogadoresAtualizados: PersonagemResumo[] = [];
      const npcsAtualizados: PersonagemResumo[] = [];
      let cursorJogadores: string | undefined;
      let cursorNpcs: string | undefined;
      let jogadoresTemMais = true;
      let npcsTemMais = true;
      let cursorJogadoresFinal: string | null = null;
      let cursorNpcsFinal: string | null = null;
      let paginasJogadoresLidas = 0;
      let paginasNpcsLidas = 0;
      const quantidadePaginas = Math.max(alvoPaginasJogadores, alvoPaginasNpcs);

      for (let indice = 0; indice < quantidadePaginas; indice += 1) {
        const paginas: [
          Awaited<ReturnType<typeof api.listarPersonagens>> | null,
          Awaited<ReturnType<typeof api.mapaPopulacaoMestre>> | null,
        ] = await Promise.all([
          indice < alvoPaginasJogadores && jogadoresTemMais
            ? api.listarPersonagens(campaignId, false, {
                tipo: "jogador",
                limite: 50,
                ...(cursorJogadores ? { cursor: cursorJogadores } : {}),
              })
            : Promise.resolve(null),
          indice < alvoPaginasNpcs && npcsTemMais
            ? api.mapaPopulacaoMestre(campaignId, {
                limite: 50,
                ...(cursorNpcs ? { cursor: cursorNpcs } : {}),
              })
            : Promise.resolve(null),
        ]);
        const [pagina, paginaNpcs] = paginas;
        if (minhaGeracao !== geracaoPersonagens.current) return;

        if (pagina) {
          jogadoresAtualizados.push(...pagina.personagens);
          paginasJogadoresLidas += 1;
          cursorJogadores = pagina.nextCursor ?? undefined;
          cursorJogadoresFinal = cursorJogadores ?? null;
          jogadoresTemMais = !!cursorJogadores;
        }
        if (paginaNpcs) {
          npcsAtualizados.push(...paginaNpcs.npcs.map((npc) => ({
            id: npc.id,
            name: npc.nome,
            status: npc.status,
            dono: null,
            displayName: "Mestre (NPC)",
            membershipId: null,
            ehEu: false,
            isNpc: true,
            npcRevelado: false,
            retrato: null,
            arquivadoDe: null,
            updatedAt: "",
          })));
          paginasNpcsLidas += 1;
          cursorNpcs = paginaNpcs.proximoCursor ?? undefined;
          cursorNpcsFinal = cursorNpcs ?? null;
          npcsTemMais = !!cursorNpcs;
        }
      }

      if (minhaGeracao !== geracaoPersonagens.current) return;
      const porId = new Map<string, PersonagemResumo>();
      for (const personagem of [...jogadoresAtualizados, ...npcsAtualizados]) {
        porId.set(personagem.id, personagem);
      }
      const recebidos = [...porId.values()];
      setPersonagens(recebidos);

      paginasPersonagensCarregadasRef.current = paginasJogadoresLidas;
      paginasPopulacaoCarregadasRef.current = paginasNpcsLidas;
      cursorPersonagensRef.current = cursorJogadoresFinal;
      cursorPopulacaoReferenciaRef.current = cursorNpcsFinal;
      setCursorPersonagens(cursorJogadoresFinal);
      setCursorPopulacaoReferencia(cursorNpcsFinal);
      primeiraPaginaPersonagensCarregadaRef.current = paginasJogadoresLidas > 0;

      if (!souMestre) {
        const proprio = recebidos.find((personagem) =>
          personagem.ehEu && !personagem.isNpc && STATUS_ATIVOS.has(personagem.status));
        setPersonagemId((anterior) =>
          anterior && recebidos.some((p) => p.id === anterior && STATUS_ATIVOS.has(p.status))
            ? anterior : proprio?.id ?? null,
        );
      } else {
        const primeiroAtivo = recebidos.find((personagem) => STATUS_ATIVOS.has(personagem.status));
        setPersonagemId((anterior) =>
          anterior && recebidos.some((p) => p.id === anterior && STATUS_ATIVOS.has(p.status))
            ? anterior : primeiroAtivo?.id ?? null,
        );
      }
    } catch (e) {
      if (minhaGeracao === geracaoPersonagens.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível atualizar os personagens.");
      }
    } finally {
      if (minhaGeracao === geracaoPersonagens.current) setCarregandoPersonagens(false);
    }
  }, [campaignId, souMestre]);

  useEffect(() => {
    const minhaGeracao = ++geracaoPersonagens.current;
    setPersonagens([]);
    setPersonagemId(null);
    setCursorPersonagens(null);
    setCursorPopulacaoReferencia(null);
    cursorPersonagensRef.current = null;
    cursorPopulacaoReferenciaRef.current = null;
    paginasPersonagensCarregadasRef.current = 0;
    paginasPopulacaoCarregadasRef.current = 0;
    primeiraPaginaPersonagensCarregadaRef.current = false;
    setProjecao(null);
    setLugares([]);
    setCaminhos([]);
    setMapaId(null);
    setErro(null);
    void carregarPersonagens(undefined, false, minhaGeracao);
  }, [carregarPersonagens]);

  useSincronizacaoCampanha(["campanha:restaurada", "mundo:avancado", "mapa:atualizado", "personagens:atualizados"], (evento, payload) => {
    if (evento === "campanha:restaurada") {
      if (!payload || typeof payload !== "object"
        || !("campaignId" in payload) || payload.campaignId !== campaignId) return;
    }
    setAtualizacao((n) => n + 1);
    if (evento === "campanha:restaurada") {
      // Restore pode substituir integralmente o conjunto de personagens.
      void carregarPersonagens(undefined, false);
    } else if (evento === "mapa:atualizado" || evento === "personagens:atualizados") {
      void atualizarPersonagensPreservandoPaginacao();
    }
  });

  useEffect(() => {
    if (!personagemId) {
      setProjecao(null);
      setLugares([]);
      setCaminhos([]);
      setCursorMarcadores(null);
      setCursorOcupantes(null);
      setCursorCaminhos(null);
      return;
    }
    const minhaGeracao = ++geracao.current;
    let ativo = true;
    setCarregando(true);
    setErro(null);
    setSelecao(null);
    setProjecao(null);
    setLugares([]);
    setCaminhos([]);
    setMapaId(null);
    void (async () => {
      const resposta = await api.mapaCenaPersonagem(campaignId, personagemId, {
        limiteMarcadores: 100,
        limitePersonagens: 50,
        visaoMestre: souMestre,
      });
      const idsLugares = [...new Set(resposta.alcance)];
      const paginasLugares = await Promise.all(
        dividirIds(idsLugares).map((ids) => api.lugares(campaignId, { ids, limite: 100 })),
      );
      const detalhes = paginasLugares.flatMap((pagina) => pagina.lugares);
      const detalhesPorId = new Map<string, LugarCampanha>(detalhes.map((lugar) => [lugar.id, lugar]));
      const lugaresComMapa: LugarCena[] = resposta.lugares.map((lugar) => ({
        ...lugar,
        mapaFileId: detalhesPorId.get(lugar.id)?.mapaFileId ?? null,
      }));
      const paginaCaminhos = await api.caminhosPagina(campaignId, {
        limite: 100,
        ...(souMestre ? {} : { personagem: personagemId }),
      });
      if (!ativo || minhaGeracao !== geracao.current) return;
      setProjecao(resposta);
      setCursorMarcadores(resposta.proximoCursorMarcadores);
      setCursorOcupantes(resposta.proximoCursorPersonagens);
      setLugares(lugaresComMapa);
      setCaminhos(paginaCaminhos.caminhos);
      setCursorCaminhos(paginaCaminhos.nextCursor ?? null);
    })().catch((e) => {
      if (ativo && minhaGeracao === geracao.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível carregar a cena do mapa.");
      }
    }).finally(() => {
      if (ativo && minhaGeracao === geracao.current) setCarregando(false);
    });
    return () => {
      ativo = false;
      if (minhaGeracao === geracao.current) geracao.current += 1;
    };
  }, [campaignId, personagemId, souMestre, atualizacao]);


  useEffect(() => {
    let ativo = true;
    setResidencia(null);
    setErroResidencia(null);
    setMensagemResidencia(null);
    setResultadosEndereco([]);
    setEnderecoSelecionado(null);
    setResultadosAncora([]);
    setAncoraSelecionada(null);
    if (!personagemId) return () => { ativo = false; };
    void api.personagemResidencia(campaignId, personagemId).then((resposta) => {
      if (ativo) setResidencia(resposta.residencia);
    }).catch((e) => {
      if (ativo) setErroResidencia(e instanceof Error ? e.message : "Não foi possível carregar a residência.");
    });
    return () => { ativo = false; };
  }, [campaignId, personagemId, atualizacao]);

  const buscarEnderecoResidencia = async () => {
    setGeocodificando(true);
    setErroResidencia(null);
    setMensagemResidencia(null);
    setResultadosEndereco([]);
    setEnderecoSelecionado(null);
    try {
      const resposta = await api.geocodificarEndereco(campaignId, buscaEndereco);
      setResultadosEndereco(resposta.resultados);
      if (resposta.resultados.length === 0) setMensagemResidencia("Nenhum resultado encontrado. Tente incluir cidade e país.");
    } catch (e) {
      setErroResidencia(e instanceof Error ? e.message : "Não foi possível geocodificar o endereço.");
    } finally {
      setGeocodificando(false);
    }
  };

  const buscarAncoraResidencia = async () => {
    setErroResidencia(null);
    setResultadosAncora([]);
    setAncoraSelecionada(null);
    try {
      const resposta = await api.lugares(campaignId, { busca: buscaAncora, limite: 50 });
      setResultadosAncora(resposta.lugares.filter((lugar) => !lugar.arquivado));
      if (resposta.lugares.length === 0) setMensagemResidencia("Nenhum ponto da malha encontrado. Cadastre um lugar ou ajuste a busca.");
    } catch (e) {
      setErroResidencia(e instanceof Error ? e.message : "Não foi possível consultar os pontos da malha.");
    }
  };

  const definirResidencia = async () => {
    if (!personagemId || !enderecoSelecionado || !ancoraSelecionada) return;
    setSalvandoResidencia(true);
    setErroResidencia(null);
    setMensagemResidencia(null);
    try {
      const resposta = await api.personagemResidenciaDefinir(campaignId, personagemId, {
        anchorPlaceId: ancoraSelecionada.id,
        displayName: enderecoSelecionado.displayName,
        city: enderecoSelecionado.city,
        country: enderecoSelecionado.country,
        lat: enderecoSelecionado.lat,
        lon: enderecoSelecionado.lon,
        osmType: enderecoSelecionado.osmType,
        osmId: enderecoSelecionado.osmId,
        osmClass: enderecoSelecionado.osmClass,
        osmCategory: enderecoSelecionado.osmCategory,
      });
      setResidencia(resposta.residencia);
      setMensagemResidencia("Residência definida para este personagem nesta campanha.");
      setEnderecoSelecionado(null);
      setResultadosEndereco([]);
      setAncoraSelecionada(null);
      setResultadosAncora([]);
    } catch (e) {
      setErroResidencia(e instanceof Error ? e.message : "Não foi possível definir a residência.");
    } finally {
      setSalvandoResidencia(false);
    }
  };

  const removerResidencia = async () => {
    if (!personagemId) return;
    setSalvandoResidencia(true);
    setErroResidencia(null);
    setMensagemResidencia(null);
    try {
      await api.personagemResidenciaRemover(campaignId, personagemId);
      setResidencia(null);
      setMensagemResidencia("Residência removida.");
    } catch (e) {
      setErroResidencia(e instanceof Error ? e.message : "Não foi possível remover a residência.");
    } finally {
      setSalvandoResidencia(false);
    }
  };

  const voltarParaCasa = async () => {
    if (!personagemId || !residencia) return;
    setRetornandoCasa(true);
    setErroResidencia(null);
    setMensagemResidencia(null);
    try {
      const resposta = await api.deslocamentoCriar(campaignId, personagemId, {
        toPlaceId: residencia.anchorPlaceId,
        modo: "caminhada",
        requestId: `voltar-casa-${globalThis.crypto.randomUUID()}`,
        contexto: { finalidade: "voltar_para_casa", residenciaId: residencia.id },
      });
      setMensagemResidencia(`Pedido de retorno criado (${resposta.deslocamento.status}). O trajeto final entre o ponto de acesso e o endereço é aproximado.`);
      setAtualizacao((n) => n + 1);
    } catch (e) {
      setErroResidencia(e instanceof Error ? e.message : "Não foi possível solicitar o retorno para casa.");
    } finally {
      setRetornandoCasa(false);
    }
  };

  const idsMapas = useMemo(() => [...new Set([
    ...lugares.map((l) => l.mapaFileId).filter((id): id is string => !!id),
    ...caminhos.map((c) => c.mapaFileId).filter((id): id is string => !!id),
  ])].sort(), [lugares, caminhos]);

  useEffect(() => {
    if (idsMapas.length === 0) {
      setMapaId(null);
      setNomesMapas(new Map());
      return;
    }
    setMapaId((anterior) => anterior && idsMapas.includes(anterior) ? anterior : idsMapas[0]);
    if (!souMestre) return;
    let ativo = true;
    void Promise.all(dividirIds(idsMapas).map((ids) => api.listarImagensMapa(campaignId, { ids })))
      .then((paginas) => {
        if (!ativo) return;
        const nomes = new Map<string, string>();
        for (const arquivo of paginas.flatMap((pagina) => pagina.arquivos)) {
          nomes.set(arquivo.id, arquivo.displayName || arquivo.fileName);
        }
        setNomesMapas(nomes);
      })
      .catch(() => {
        if (ativo) setNomesMapas(new Map());
      });
    return () => { ativo = false; };
  }, [campaignId, idsMapas, souMestre]);

  useEffect(() => {
    // O ID do mapa faz parte do estado de carregamento; não zere o ID
    // carregado aqui, pois uma imagem em cache pode disparar onLoad antes
    // deste efeito passivo.
    setErroImagemId(null);
  }, [mapaId]);

  // Nenhuma camada espacial é exibida antes de a imagem correspondente
  // realmente carregar; um ID de arquivo, sozinho, não prova que há mapa.
  const mapaDisponivel = !!mapaId
    && imagemCarregadaId === mapaId
    && erroImagemId !== mapaId;

  const lugarPorId = useMemo(() => new Map(lugares.map((l) => [l.id, l])), [lugares]);
  const lugarAtualVisao = projecao?.proprio?.placeId
    ? lugarPorId.get(projecao.proprio.placeId) ?? null
    : null;
  const imagemCenaAtualId = lugarAtualVisao?.imagemCenaFileId ?? null;
  const alcance = useMemo(() => new Set(projecao?.alcance ?? []), [projecao]);
  const marcadores = useMemo(() => (projecao?.marcadores ?? []).filter((m) => {
    if (m.arquivado) return false;
    if (souMestre) return !!m.placeId && alcance.has(m.placeId);
    return !m.placeId || alcance.has(m.placeId);
  }), [projecao, souMestre, alcance]);

  const personagensVisiveis = useMemo(() => {
    if (!projecao) return [];
    const todos: PersonagemMapaVisivel[] = [
      ...(projecao.proprio ? [{ ...projecao.proprio, self: true }] : []),
      ...projecao.npcs,
      ...projecao.jogadores,
    ];
    const porId = new Map(todos.map((p) => [p.id, p]));
    return [...porId.values()];
  }, [projecao]);

  const marcadoresNaCena = marcadores.filter((m) => !m.placeId || alcance.has(m.placeId));
  const marcadoresPosicionados = !mapaDisponivel ? [] : marcadoresNaCena.flatMap((m) => {
    if (!m.placeId) return [];
    const lugar = lugarPorId.get(m.placeId);
    if (!mapaId || !lugar || lugar.mapaFileId !== mapaId) return [];
    const pontoExplicito = coordenadaValida(m.posX, m.posY)
      ? { x: m.posX, y: m.posY as number }
      : null;
    const ponto = pontoExplicito ?? coordenadaLugar(lugar, mapaId);
    return ponto ? [{ marcador: m, ponto }] : [];
  });

  const carregarMaisOcupantes = async () => {
    const characterId = personagemId;
    const requestGeneration = geracao.current;
    const cursor = cursorOcupantes;
    if (!characterId || !cursor || carregandoMais) return;
    setCarregandoMais(true);
    setErro(null);
    try {
      const pagina = await api.mapaCenaPersonagem(campaignId, characterId, {
        cursorPersonagens: cursor,
        limitePersonagens: 50,
        limiteMarcadores: 1,
        visaoMestre: souMestre,
      });
      if (requestGeneration !== geracao.current || characterId !== personagemId) return;
      setProjecao((anterior) => anterior ? {
        ...anterior,
        npcs: [...anterior.npcs, ...pagina.npcs.filter((p) =>
          !anterior.npcs.some((existente) => existente.id === p.id))],
        jogadores: [...anterior.jogadores, ...pagina.jogadores.filter((p) =>
          !anterior.jogadores.some((existente) => existente.id === p.id))],
      } : anterior);
      setCursorOcupantes(pagina.proximoCursorPersonagens);
    } catch (e) {
      if (requestGeneration === geracao.current && characterId === personagemId) {
        setErro(e instanceof Error ? e.message : "Não foi possível carregar mais personagens da cena.");
      }
    } finally {
      if (requestGeneration === geracao.current) setCarregandoMais(false);
    }
  };

  const carregarMaisMarcadores = async () => {
    const characterId = personagemId;
    const requestGeneration = geracao.current;
    const cursor = cursorMarcadores;
    if (!characterId || !cursor || carregandoMais) return;
    setCarregandoMais(true);
    setErro(null);
    try {
      const pagina = await api.mapaCenaPersonagem(campaignId, characterId, {
        cursorMarcadores: cursor,
        limiteMarcadores: 100,
        limitePersonagens: 1,
        visaoMestre: souMestre,
      });
      if (requestGeneration !== geracao.current || characterId !== personagemId) return;
      setProjecao((anterior) => anterior ? {
        ...anterior,
        marcadores: [...anterior.marcadores, ...pagina.marcadores.filter((m) =>
          !anterior.marcadores.some((existente) => existente.id === m.id))],
      } : anterior);
      setCursorMarcadores(pagina.proximoCursorMarcadores);
    } catch (e) {
      if (requestGeneration === geracao.current && characterId === personagemId) {
        setErro(e instanceof Error ? e.message : "Não foi possível carregar mais pistas.");
      }
    } finally {
      if (requestGeneration === geracao.current) setCarregandoMais(false);
    }
  };

  const carregarMaisCaminhos = async () => {
    const characterId = personagemId;
    const requestGeneration = geracao.current;
    const cursor = cursorCaminhos;
    if (!characterId || !cursor || carregandoMais) return;
    setCarregandoMais(true);
    setErro(null);
    try {
      const pagina = await api.caminhosPagina(campaignId, {
        cursor,
        limite: 100,
        ...(souMestre ? {} : { personagem: characterId }),
      });
      if (requestGeneration !== geracao.current || characterId !== personagemId) return;
      setCaminhos((anteriores) => {
        const porId = new Map(anteriores.map((c) => [c.id, c]));
        for (const caminho of pagina.caminhos) porId.set(caminho.id, caminho);
        return [...porId.values()];
      });
      setCursorCaminhos(pagina.nextCursor ?? null);
    } catch (e) {
      if (requestGeneration === geracao.current && characterId === personagemId) {
        setErro(e instanceof Error ? e.message : "Não foi possível carregar mais caminhos.");
      }
    } finally {
      if (requestGeneration === geracao.current) setCarregandoMais(false);
    }
  };

  const pontosPersonagens = !mapaDisponivel ? [] : personagensVisiveis.flatMap((p) => {
    if (!p.placeId) return [];
    const ponto = coordenadaLugar(lugarPorId.get(p.placeId), mapaId);
    return ponto ? [{ personagem: p, ponto }] : [];
  });

  const caminhosNaCena = mapaDisponivel ? caminhos.filter((caminho) =>
    alcance.has(caminho.origemPlaceId) && alcance.has(caminho.destinoPlaceId)
      && caminho.mapaFileId === mapaId
      && Array.isArray(caminho.geometria) && caminho.geometria.length >= 2,
  ) : [];

  const detalheSelecionado = useMemo(() => {
    if (!selecao) return null;
    if (selecao.tipo === "lugar") {
      const lugar = lugarPorId.get(selecao.id);
      return lugar ? { titulo: lugar.nome, subtitulo: lugar.tipo, texto: "Lugar presente no alcance perceptível da cena." } : null;
    }
    if (selecao.tipo === "pista") {
      const marcador = marcadoresNaCena.find((m) => m.id === selecao.id);
      return marcador ? {
        titulo: marcador.titulo,
        subtitulo: ROTULO_TIPO_PISTA[marcador.tipo] ?? "Marcador",
        texto: marcador.descricao || "Sem descrição.",
      } : null;
    }
    const p = personagensVisiveis.find((personagem) => personagem.id === selecao.id);
    if (!p) return null;
    const deslocamento = p.deslocamento;
    const lugarOrigemTrecho = deslocamento?.origemTrechoPlaceId
      ? lugarPorId.get(deslocamento.origemTrechoPlaceId)?.nome : null;
    const lugarDestinoTrecho = deslocamento?.destinoTrechoPlaceId
      ? lugarPorId.get(deslocamento.destinoTrechoPlaceId)?.nome : null;
    const objetivo = deslocamento?.objetivoPlaceId
      ? lugarPorId.get(deslocamento.objetivoPlaceId)?.nome : null;
    const linhas = [
      p.self ? "Seu personagem" : p.papel === "npc" ? "NPC" : "Jogador",
      p.especie ? `Espécie: ${p.especie}` : "",
      p.emprego ? `Atividade: ${p.emprego}` : "",
      deslocamento?.estado === "em_transito" ? "Em deslocamento" : "",
      deslocamento?.estado === "aguardando" ? "Aguardando transporte/ETA (Mestre)" : "",
      deslocamento?.modoTransporte ? `Modalidade: ${ROTULO_MODO_TRANSPORTE[deslocamento.modoTransporte] ?? deslocamento.modoTransporte}` : "",
      deslocamento?.finalidade ? `Finalidade: ${deslocamento.finalidade}` : "",
      lugarOrigemTrecho && lugarDestinoTrecho ? `Trecho observado: ${lugarOrigemTrecho} → ${lugarDestinoTrecho}` : "",
      objetivo ? `Objetivo visível ao Mestre: ${objetivo}` : "",
    ].filter(Boolean);
    return { titulo: p.self ? `Você — ${p.nome}` : p.nome, subtitulo: linhas[0], texto: linhas.slice(1).join(" · ") || "Nenhum detalhe adicional disponível." };
  }, [selecao, lugarPorId, marcadoresNaCena, personagensVisiveis]);

  const personagemSelecionado = personagensElegiveis.find((p) => p.id === personagemId);
  const personagemSelecionadoMapa = selecao?.tipo === "personagem"
    ? personagensVisiveis.find((p) => p.id === selecao.id) ?? null
    : null;
  const nomeMapa = mapaId ? nomesMapas.get(mapaId) ?? `Mapa ${mapaId.slice(0, 8)}` : null;

  const atualizar = useCallback(() => {
    setErroImagemId(null);
    setAtualizacao((n) => n + 1);
  }, []);

  return (
    <main className="mapa-cena-pagina">
      <section className="cartao mapa-cena-cabecalho">
        <div className="mapa-cena-titulo">
          <div>
            <h2>Mapa da cena</h2>
            <p className="meta">
              {souMestre
                ? "Visão administrativa local: personagens, lugares e pistas no alcance do personagem de referência."
                : "Você vê somente os lugares, personagens e pistas autorizados ao seu personagem."}
            </p>
          </div>
          <button type="button" className="secundario" onClick={atualizar} disabled={carregando}>
            {carregando ? "Atualizando…" : "Atualizar mapa"}
          </button>
        </div>

        <div className="mapa-cena-controles">
          <label>
            {souMestre ? "Personagem de referência" : "Seu personagem"}
            <select value={personagemId ?? ""} onChange={(e) => setPersonagemId(e.target.value || null)} disabled={!souMestre && personagensElegiveis.length <= 1}>
              <option value="">Selecione um personagem…</option>
              {personagensElegiveis.map((p) => (
                <option key={p.id} value={p.id}>{p.name}{p.isNpc ? " (NPC)" : p.ehEu ? " (seu)" : ""}</option>
              ))}
            </select>
          </label>
          {(cursorPersonagens || cursorPopulacaoReferencia) && (
            <button type="button" className="secundario" onClick={() => void carregarPersonagens(cursorPersonagens ?? undefined, true)} disabled={carregandoPersonagens}>
              {carregandoPersonagens ? "Carregando…" : "Carregar mais personagens"}
            </button>
          )}
          <label>
            Imagem do mapa
            <select value={mapaId ?? ""} onChange={(e) => setMapaId(e.target.value || null)} disabled={idsMapas.length === 0}>
              {idsMapas.length === 0 && <option value="">Nenhuma imagem associada</option>}
              {idsMapas.map((id) => <option key={id} value={id}>{nomesMapas.get(id) ?? `Mapa ${id.slice(0, 8)}`}</option>)}
            </select>
          </label>
        </div>
        {personagemSelecionado && souMestre && (
          <p className="meta">Referência: {personagemSelecionado.name}. A área exibida é o lugar atual dele e os vizinhos declarados; não é o mapa mundial completo.</p>
        )}
        {projecao && !souMestre && (
          <p className="meta">Alcance atual: {projecao.lugares.length} lugar(es) perceptíveis. A proximidade usa somente as conexões de percepção configuradas pela campanha.</p>
        )}
      </section>

      {personagemSelecionado && (
        <section className="cartao mapa-cena-residencia" aria-label="Residência do personagem">
          <div className="mapa-cena-residencia-topo">
            <div>
              <h3>Residência de {personagemSelecionado.name}</h3>
              <p className="meta">Registro separado da ficha do personagem e exclusivo desta campanha.</p>
            </div>
            {residencia && (
              <button type="button" className="secundario" onClick={() => void voltarParaCasa()} disabled={retornandoCasa || carregando}>
                {retornandoCasa ? "Solicitando…" : "Voltar para casa"}
              </button>
            )}
          </div>
          {residencia ? (
            <div className="mapa-cena-residencia-detalhe">
              <strong>{residencia.displayName}</strong>
              <span>{[residencia.city, residencia.country].filter(Boolean).join(", ")}</span>
              <small>Ponto de acesso da malha: {residencia.anchorPlaceName ?? residencia.anchorPlaceId}</small>
              <small>Rota calculada até o ponto de acesso. O trecho final até o endereço é aproximado e não cria ruas ou conexões no grafo.</small>
              {souMestre && (
                <button type="button" className="mini secundario" onClick={() => void removerResidencia()} disabled={salvandoResidencia}>
                  Remover residência
                </button>
              )}
            </div>
          ) : (
            <p className="meta">Nenhuma residência definida para este personagem.</p>
          )}
          {souMestre && (
            <div className="mapa-cena-residencia-editor">
              <label>
                Buscar endereço, bairro ou ponto público
                <input value={buscaEndereco} maxLength={160} onChange={(e) => setBuscaEndereco(e.target.value)}
                  placeholder="Ex.: Praça dos Três Poderes, Brasília, Brasil" />
              </label>
              <button type="button" className="secundario" onClick={() => void buscarEnderecoResidencia()}
                disabled={geocodificando || buscaEndereco.trim().length < 3}>
                {geocodificando ? "Consultando OpenStreetMap…" : "Buscar endereço"}
              </button>
              {resultadosEndereco.length > 0 && (
                <div className="mapa-cena-residencia-resultados" aria-label="Resultados geográficos">
                  {resultadosEndereco.map((resultado) => (
                    <button key={`${resultado.osmType}-${resultado.osmId}`} type="button"
                      className={enderecoSelecionado?.osmId === resultado.osmId && enderecoSelecionado?.osmType === resultado.osmType ? "selecionado" : ""}
                      onClick={() => setEnderecoSelecionado(resultado)}>
                      <strong>{resultado.displayName}</strong>
                      <small>{[resultado.city, resultado.country].filter(Boolean).join(", ")}</small>
                    </button>
                  ))}
                </div>
              )}
              {enderecoSelecionado && (
                <>
                  <label>
                    Lugar da malha usado como ponto de acesso
                    <input value={buscaAncora} maxLength={120} onChange={(e) => setBuscaAncora(e.target.value)}
                      placeholder="Nome do lugar cadastrado na campanha" />
                  </label>
                  <button type="button" className="secundario" onClick={() => void buscarAncoraResidencia()}
                    disabled={buscaAncora.trim().length < 1}>
                    Buscar ponto de acesso
                  </button>
                  {resultadosAncora.length > 0 && (
                    <div className="mapa-cena-residencia-resultados" aria-label="Pontos da malha">
                      {resultadosAncora.map((lugar) => (
                        <button key={lugar.id} type="button"
                          className={ancoraSelecionada?.id === lugar.id ? "selecionado" : ""}
                          onClick={() => setAncoraSelecionada(lugar)}>
                          <strong>{lugar.nome}</strong>
                          <small>{lugar.tipo} · {lugar.id.slice(0, 8)}</small>
                        </button>
                      ))}
                    </div>
                  )}
                  <button type="button" onClick={() => void definirResidencia()}
                    disabled={!ancoraSelecionada || salvandoResidencia}>
                    {salvandoResidencia ? "Salvando…" : "Definir residência"}
                  </button>
                </>
              )}
              <p className="meta">Fonte: © OpenStreetMap contributors · ODbL. Use apenas endereços públicos ou fictícios do jogo; não envie endereços pessoais ou confidenciais. A pesquisa ocorre somente quando você clicar no botão.</p>
            </div>
          )}
          {erroResidencia && <p className="estado-feedback estado-erro" role="alert">{erroResidencia}</p>}
          {mensagemResidencia && <p className="estado-feedback" role="status">{mensagemResidencia}</p>}
        </section>
      )}
      {erro && <div className="estado-feedback estado-erro" role="alert">{erro}</div>}
      {carregandoPersonagens && <section className="cartao"><p role="status">Carregando personagens autorizados…</p></section>}
      {carregando && !projecao && <section className="cartao"><p role="status">Carregando a cena e aplicando as permissões do personagem…</p></section>}
      {!carregandoPersonagens && !carregando && !personagemId && (
        <section className="cartao">
          <p>{souMestre
            ? "Não há personagem ativo disponível nesta página. Carregue mais personagens ou crie/aprove um personagem para usar como referência."
            : "Você ainda não tem um personagem ativo aprovado nesta campanha."}</p>
        </section>
      )}

      {projecao && (
        <>
          <section className="cartao mapa-cena-visao" aria-label="Visão do personagem">
            <header className="mapa-cena-visao-cabecalho">
              <div>
                <h3>Visão do Personagem</h3>
                <p className="meta">O que {souMestre ? "o personagem de referência" : "seu personagem"} está vendo em {lugarAtualVisao?.nome ?? "sua localização atual"}.</p>
              </div>
              {lugarAtualVisao && <span className="mapa-cena-visao-local">{lugarAtualVisao.nome}</span>}
            </header>
            {imagemCenaAtualId ? (
              <div className="mapa-cena-visao-imagem">
                <img
                  src={api.urlArquivo(campaignId, imagemCenaAtualId)}
                  alt={`Visão da cena: ${lugarAtualVisao?.nome ?? "local atual"}`}
                />
                <div className="mapa-cena-visao-pessoas">
                  <strong>Pessoas no seu campo de visão</strong>
                  <div className="mapa-cena-visao-pessoas-lista">
                    {personagensVisiveis.filter((p) => !p.self).map((p) => (
                      <button key={p.id} type="button" className={`mapa-cena-visao-pessoa mapa-cena-visao-pessoa-${p.papel}`}
                        onClick={() => setSelecao({ tipo: "personagem", id: p.id })}>
                        <AvatarRetrato retrato={p.retrato} nome={p.nome} tamanho={34} />
                        <span><strong>{p.nome}</strong><small>{p.papel === "npc" ? "NPC visível" : "Jogador visível"}</small></span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="mapa-cena-visao-vazia">
                <strong>{lugarAtualVisao ? "Este local ainda não tem uma imagem de cena." : "Seu personagem não está em um local definido."}</strong>
                <span>{souMestre
                  ? "Abra Lugares, edite o local e envie uma imagem panorâmica para representar a visão do personagem."
                  : "O Mestre ainda não configurou uma ilustração panorâmica para este local."}</span>
              </div>
            )}
          </section>

          <section className="cartao mapa-cena-camadas" aria-label="Camadas do mapa">
            <strong>Camadas</strong>
            <label><input type="checkbox" checked={camadaLugares} onChange={(e) => setCamadaLugares(e.target.checked)} /> Lugares</label>
            <label><input type="checkbox" checked={camadaNpcs} onChange={(e) => setCamadaNpcs(e.target.checked)} /> NPCs</label>
            <label><input type="checkbox" checked={camadaJogadores} onChange={(e) => setCamadaJogadores(e.target.checked)} /> Jogadores</label>
            <label><input type="checkbox" checked={camadaPistas} onChange={(e) => setCamadaPistas(e.target.checked)} /> Pistas e evidências</label>
            <label><input type="checkbox" checked={camadaCaminhos} onChange={(e) => setCamadaCaminhos(e.target.checked)} /> Rotas</label>
          </section>

          <div className="mapa-cena-layout">
            <section className="cartao mapa-cena-canvas-cartao" aria-label="Mapa e marcadores da cena">
              <div className="mapa-cena-canvas">
                {mapaId && erroImagemId !== mapaId ? (
                  <img
                    key={mapaId}
                    className="mapa-cena-imagem"
                    src={api.urlArquivo(campaignId, mapaId)}
                    alt={nomeMapa ?? "Mapa da campanha"}
                    onLoad={() => {
                      if (mapaIdAtualRef.current === mapaId) setImagemCarregadaId(mapaId);
                    }}
                    onError={() => {
                      if (mapaIdAtualRef.current !== mapaId) return;
                      setImagemCarregadaId(null);
                      setErroImagemId(mapaId);
                    }}
                  />
                ) : (
                  <div className="mapa-cena-sem-imagem">
                    <strong>{mapaId ? "Imagem de mapa indisponível" : "Nenhuma imagem vinculada a esta cena"}</strong>
                    <span>Os marcadores só usam coordenadas que já foram salvas pelo Mestre. Nenhuma posição é estimada.</span>
                  </div>
                )}

                {camadaCaminhos && caminhosNaCena.length > 0 && (
                  <svg className="mapa-cena-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-label="Rotas da cena">
                    {caminhosNaCena.map((caminho) => {
                      const emUso = personagensVisiveis.some((personagem) =>
                        personagem.deslocamento?.estado === "em_transito"
                          && personagem.deslocamento.routeId === caminho.id);
                      return (
                        <polyline key={caminho.id}
                          points={caminho.geometria.map((p) => `${p.x * 100},${p.y * 100}`).join(" ")}
                          className={emUso ? "mapa-cena-rota em-uso" : "mapa-cena-rota"} />
                      );
                    })}
                  </svg>
                )}

                {camadaLugares && mapaDisponivel && lugares.map((lugar) => {
                  const ponto = coordenadaLugar(lugar, mapaId);
                  if (!ponto) return null;
                  return (
                    <button key={lugar.id} type="button"
                      className={`mapa-cena-ponto mapa-cena-lugar${selecao?.id === lugar.id && selecao.tipo === "lugar" ? " selecionado" : ""}`}
                      style={{ left: `${ponto.x * 100}%`, top: `${ponto.y * 100}%` }}
                      title={lugar.nome} onClick={() => setSelecao({ tipo: "lugar", id: lugar.id })}>
                      <span aria-hidden="true">⌖</span><small>{lugar.nome}</small>
                    </button>
                  );
                })}

                {pontosPersonagens.map(({ personagem, ponto }) => {
                  const mostrar = personagem.papel === "npc" ? camadaNpcs : camadaJogadores;
                  if (!mostrar) return null;
                  const tipo = personagem.papel === "npc" ? "npc" : "jogador";
                  return (
                    <button key={personagem.id} type="button"
                      className={`mapa-cena-ponto mapa-cena-personagem mapa-cena-${tipo}${personagem.self ? " proprio" : ""}${selecao?.id === personagem.id ? " selecionado" : ""}`}
                      style={{ left: `${ponto.x * 100}%`, top: `${ponto.y * 100}%` }}
                      title={personagem.self ? `Você — ${personagem.nome}` : personagem.nome}
                      onClick={() => setSelecao({ tipo: "personagem", id: personagem.id })}>
                      <AvatarRetrato retrato={personagem.retrato} nome={personagem.nome} tamanho={32} />
                      <small>{personagem.self ? "Você" : personagem.nome}{personagem.deslocamento?.estado === "em_transito" ? " · em trânsito" : personagem.deslocamento?.estado === "aguardando" ? " · aguardando transporte" : ""}</small>
                    </button>
                  );
                })}

                {camadaPistas && marcadoresPosicionados.map(({ marcador, ponto }) => (
                  <button key={marcador.id} type="button"
                    className={`mapa-cena-ponto mapa-cena-pista${selecao?.id === marcador.id ? " selecionado" : ""}`}
                    style={{ left: `${ponto.x * 100}%`, top: `${ponto.y * 100}%` }}
                    title={marcador.titulo}
                    onClick={() => setSelecao({ tipo: "pista", id: marcador.id })}>
                    <span aria-hidden="true">!</span><small>{marcador.titulo}</small>
                  </button>
                ))}
              </div>
              <p className="meta mapa-cena-legenda">
                {pontosPersonagens.length} personagem(ns) com posição no mapa · {mapaDisponivel ? lugares.filter((l) => !!coordenadaLugar(l, mapaId)).length : 0} lugar(es) posicionado(s) · {marcadoresPosicionados.length} pista(s) posicionada(s)
              </p>
            </section>

            <aside className="cartao mapa-cena-painel" aria-label="Detalhes e itens da cena">
              <h3>{detalheSelecionado?.titulo ?? "Cena atual"}</h3>
              {detalheSelecionado ? (
                <>
                  <p className="meta">{detalheSelecionado.subtitulo}</p>
                  <p>{detalheSelecionado.texto}</p>
                  {souMestre && personagemSelecionadoMapa && (
                    <button type="button" className="mini secundario"
                      onClick={() => setPersonagemRetrato(personagemSelecionadoMapa)}>
                      Definir imagem
                    </button>
                  )}
                  <button type="button" className="mini secundario" onClick={() => setSelecao(null)}>Limpar seleção</button>
                </>
              ) : (
                <p className="meta">Selecione um lugar, personagem ou pista no mapa para ver os detalhes autorizados.</p>
              )}
              <hr />
              <h4>Personagens visíveis</h4>
              {personagensVisiveis.length === 0 && <p className="meta">Nenhum personagem visível nesta cena.</p>}
              {personagensVisiveis.map((p) => (
                <button key={p.id} type="button" className="mapa-cena-lista-item"
                  onClick={() => setSelecao({ tipo: "personagem", id: p.id })}>
                  <span className="mapa-cena-lista-identidade">
                    <AvatarRetrato retrato={p.retrato} nome={p.nome} tamanho={36} />
                    <span className="mapa-cena-lista-nome">{p.self ? "Você" : p.nome}</span>
                  </span>
                  <small>{p.papel === "npc" ? "NPC" : "Jogador"}{p.deslocamento?.estado === "em_transito" ? " · em trânsito" : p.deslocamento?.estado === "aguardando" ? " · aguardando transporte" : ""}{p.deslocamento?.modoTransporte ? ` · ${ROTULO_MODO_TRANSPORTE[p.deslocamento.modoTransporte] ?? p.deslocamento.modoTransporte}` : ""}{p.placeId && !coordenadaLugar(lugarPorId.get(p.placeId), mapaId) ? " · sem posição neste mapa" : ""}</small>
                </button>
              ))}
              {cursorOcupantes && (
                <button type="button" className="mini secundario" disabled={carregandoMais}
                  onClick={() => void carregarMaisOcupantes()}>
                  {carregandoMais ? "Carregando…" : "Carregar mais ocupantes"}
                </button>
              )}
              <h4>Pistas conhecidas</h4>
              {marcadoresNaCena.length === 0 && <p className="meta">Nenhuma pista autorizada nesta cena.</p>}
              {marcadoresNaCena.map((m) => (
                <button key={m.id} type="button" className="mapa-cena-lista-item"
                  onClick={() => setSelecao({ tipo: "pista", id: m.id })}>
                  <span>{m.titulo}</span>
                  <small>{ROTULO_TIPO_PISTA[m.tipo] ?? "Marcador"}{m.placeId ? (coordenadaLugar(lugarPorId.get(m.placeId), mapaId) ? "" : " · sem posição neste mapa") : " · sem lugar associado"}</small>
                </button>
              ))}
              {cursorMarcadores && (
                <button type="button" className="mini secundario" disabled={carregandoMais} onClick={() => void carregarMaisMarcadores()}>
                  {carregandoMais ? "Carregando…" : "Carregar mais pistas"}
                </button>
              )}
              {cursorCaminhos && (
                <button type="button" className="mini secundario" disabled={carregandoMais} onClick={() => void carregarMaisCaminhos()}>
                  {carregandoMais ? "Carregando…" : "Carregar mais rotas"}
                </button>
              )}
            </aside>
          </div>
        </>
      )}
      {souMestre && <MapaPopulacaoMestre campaignId={campaignId} />}
      {personagemRetrato && (
        <ModalRetrato
          characterId={personagemRetrato.id}
          campaignId={campaignId}
          retratoAtual={personagemRetrato.retrato}
          nome={personagemRetrato.nome}
          aoMudar={(retrato) => {
            setProjecao((anterior) => {
              if (!anterior) return anterior;
              const atualizarRetrato = (p: PersonagemMapaVisivel) =>
                p.id === personagemRetrato.id ? { ...p, retrato } : p;
              return {
                ...anterior,
                proprio: anterior.proprio ? atualizarRetrato(anterior.proprio) : null,
                npcs: anterior.npcs.map(atualizarRetrato),
                jogadores: anterior.jogadores.map(atualizarRetrato),
              };
            });
            setPersonagemRetrato(null);
          }}
          aoFechar={() => setPersonagemRetrato(null)}
        />
      )}
    </main>
  );
}
