import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type LugarCampanha, type NpcPopulacaoMapaMestre, type PaginaPopulacaoMapaMestre } from "../api";
import { useSincronizacaoCampanha } from "../useSincronizacao";

interface Props {
  campaignId: string;
}

function coordenadaValida(x: number | null, y: number | null): x is number {
  return x !== null && y !== null
    && Number.isFinite(x) && Number.isFinite(y)
    && x >= 0 && x <= 1 && y >= 0 && y <= 1;
}

function rotuloAcao(acao: string | null, deslocamento: NpcPopulacaoMapaMestre["deslocamento"]): string {
  if (deslocamento?.status === "pendente") return "Aguardando transporte/ETA";
  if (deslocamento?.status === "em_transito") return "Em trânsito";
  const rotulos: Record<string, string> = {
    trabalhar: "Trabalhando",
    dormir: "Dormindo",
    em_casa: "Em casa",
    comer: "Comendo",
    beber: "Bebendo",
    sanitario: "Usando saneamento",
    denunciar: "Denunciando ocorrência",
    viajar: "Viajar",
    ocioso: "Ocioso",
  };
  return acao ? rotulos[acao] ?? acao : "Sem atividade registrada";
}

function localAtual(npc: NpcPopulacaoMapaMestre): string {
  if (!npc.lugarAtual) return "Sem localização registrada";
  return npc.lugarAtual.arquivado
    ? `${npc.lugarAtual.nome} (local arquivado)`
    : npc.lugarAtual.nome;
}

export default function MapaPopulacaoMestre({ campaignId }: Props) {
  const [pagina, setPagina] = useState<PaginaPopulacaoMapaMestre | null>(null);
  const [npcs, setNpcs] = useState<NpcPopulacaoMapaMestre[]>([]);
  const [mapaId, setMapaId] = useState<string | null>(null);
  const [nomesMapas, setNomesMapas] = useState<Map<string, string>>(new Map());
  const [filtro, setFiltro] = useState("todos");
  const [busca, setBusca] = useState("");
  const buscaAplicadaRef = useRef("");
  const campanhaAtualRef = useRef(campaignId);
  const [npcSelecionado, setNpcSelecionado] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [carregandoMais, setCarregandoMais] = useState(false);
  const geracao = useRef(0);
  const paginasCarregadasRef = useRef(0);
  const carregandoMaisRef = useRef(false);

  const [buscaLugarReposicao, setBuscaLugarReposicao] = useState("");
  const [lugaresReposicao, setLugaresReposicao] = useState<LugarCampanha[]>([]);
  const [cursorLugaresReposicao, setCursorLugaresReposicao] = useState<string | null>(null);
  const [lugarDestinoReposicao, setLugarDestinoReposicao] = useState("");
  const [carregandoLugaresReposicao, setCarregandoLugaresReposicao] = useState(false);
  const [carregandoMaisLugaresReposicao, setCarregandoMaisLugaresReposicao] = useState(false);
  const [reposicionando, setReposicionando] = useState(false);
  const [erroReposicao, setErroReposicao] = useState<string | null>(null);
  const [sucessoReposicao, setSucessoReposicao] = useState<string | null>(null);
  const geracaoLugaresReposicao = useRef(0);

  const carregar = useCallback(async (
    cursor?: string,
    acumular = false,
    buscaConsulta = buscaAplicadaRef.current,
  ) => {
    const minhaGeracao = geracao.current;
    if (acumular) {
      carregandoMaisRef.current = true;
      setCarregandoMais(true);
    } else {
      carregandoMaisRef.current = false;
      paginasCarregadasRef.current = 0;
      // Uma nova geração invalida qualquer "carregar mais" anterior.
      // Limpar também o estado incremental evita botão permanentemente desabilitado
      // quando a resposta antiga é descartada pelo token de geração.
      setCarregandoMais(false);
      setCarregando(true);
      setErro(null);
    }
    try {
      const resposta = await api.mapaPopulacaoMestre(campaignId, {
        cursor, limite: 100, busca: buscaConsulta || undefined,
      });
      if (minhaGeracao !== geracao.current) return;
      paginasCarregadasRef.current = acumular
        ? paginasCarregadasRef.current + 1
        : 1;
      setNpcs((anteriores) => {
        if (!acumular) return resposta.npcs;
        const ids = new Set(anteriores.map((npc) => npc.id));
        return [...anteriores, ...resposta.npcs.filter((npc) => !ids.has(npc.id))];
      });
      setPagina(resposta);
    } catch (e) {
      if (minhaGeracao === geracao.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível carregar a população NPC.");
      }
    } finally {
      if (minhaGeracao === geracao.current) {
        carregandoMaisRef.current = false;
        setCarregando(false);
        setCarregandoMais(false);
      }
    }
  }, [campaignId]);

  // Revalida exatamente as páginas já abertas. Atualizações em tempo real
  // não podem descartar o cursor nem fazer o Mestre voltar silenciosamente à página 1.
  const atualizarPreservandoPaginacao = useCallback(async () => {
    const paginasAlvo = Math.max(
      1,
      paginasCarregadasRef.current + (carregandoMaisRef.current ? 1 : 0),
    );
    const buscaConsulta = buscaAplicadaRef.current;
    const minhaGeracao = ++geracao.current;
    carregandoMaisRef.current = false;
    setCarregando(true);
    setCarregandoMais(false);
    setErro(null);

    const atualizados: NpcPopulacaoMapaMestre[] = [];
    let cursor: string | undefined;
    let ultimaResposta: PaginaPopulacaoMapaMestre | null = null;
    let paginasLidas = 0;
    try {
      for (let indice = 0; indice < paginasAlvo; indice += 1) {
        const resposta = await api.mapaPopulacaoMestre(campaignId, {
          cursor, limite: 100, busca: buscaConsulta || undefined,
        });
        if (minhaGeracao !== geracao.current) return;

        atualizados.push(...resposta.npcs);
        ultimaResposta = resposta;
        paginasLidas += 1;
        cursor = resposta.proximoCursor ?? undefined;
        if (!resposta.temMais || !cursor) break;
      }

      if (minhaGeracao !== geracao.current || !ultimaResposta) return;
      setNpcs(atualizados);
      setPagina(ultimaResposta);
      paginasCarregadasRef.current = paginasLidas;
      setNpcSelecionado((selecionado) =>
        selecionado && atualizados.some((npc) => npc.id === selecionado)
          ? selecionado : null,
      );
    } catch (e) {
      if (minhaGeracao === geracao.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível atualizar a população NPC.");
      }
    } finally {
      if (minhaGeracao === geracao.current) {
        setCarregando(false);
        setCarregandoMais(false);
      }
    }
  }, [campaignId]);



  // Trocar de campanha limpa imediatamente a visão anterior do NPC.
  // Um request da campanha anterior continua protegido pelo token de geração.
  useEffect(() => {
    if (campanhaAtualRef.current === campaignId) return;
    campanhaAtualRef.current = campaignId;
    geracao.current += 1;
    paginasCarregadasRef.current = 0;
    carregandoMaisRef.current = false;
    buscaAplicadaRef.current = "";
    setBusca("");
    setNpcs([]);
    setPagina(null);
    setNpcSelecionado(null);
    setMapaId(null);
    setNomesMapas(new Map());
  }, [campaignId]);

  useSincronizacaoCampanha([
    "campanha:restaurada", "mundo:avancado", "mapa:atualizado", "personagens:atualizados",
  ], (evento, payload) => {
    if (evento === "campanha:restaurada") {
      if (!payload || typeof payload !== "object"
        || !("campaignId" in payload) || payload.campaignId !== campaignId) return;
      paginasCarregadasRef.current = 0;
      geracao.current += 1;
      void carregar();
      return;
    }
    // "reconexao" também passa por aqui: a leitura HTTP continua autoritativa.
    void atualizarPreservandoPaginacao();
  });

  useEffect(() => {
    const termo = busca.trim();
    if (termo === buscaAplicadaRef.current) return;
    const timeout = window.setTimeout(() => {
      geracao.current += 1;
      buscaAplicadaRef.current = termo;
      setNpcs([]);
      setPagina(null);
      setNpcSelecionado(null);
      void carregar(undefined, false, termo);
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [busca, carregar]);

  useEffect(() => {
    geracao.current += 1;
    void carregar();
    return () => { geracao.current += 1; };
  }, [carregar]);

  // O editor de reposicionamento consulta lugares ativos no servidor;
  // nunca tenta materializar os 30 mil pontos em memória no navegador.
  useEffect(() => {
    if (!npcSelecionado) {
      geracaoLugaresReposicao.current += 1;
      setLugaresReposicao([]);
      setCursorLugaresReposicao(null);
      setLugarDestinoReposicao("");
      setErroReposicao(null);
      setSucessoReposicao(null);
      return;
    }
    const geracaoAtual = ++geracaoLugaresReposicao.current;
    const termo = buscaLugarReposicao.trim();
    setCarregandoLugaresReposicao(true);
    setCarregandoMaisLugaresReposicao(false);
    setErroReposicao(null);
    setSucessoReposicao(null);
    setLugarDestinoReposicao("");
    setLugaresReposicao([]);
    setCursorLugaresReposicao(null);
    const timeout = window.setTimeout(() => {
      void api.lugares(campaignId, { busca: termo || undefined, limite: 50 })
        .then((resposta) => {
          if (geracaoAtual !== geracaoLugaresReposicao.current) return;
          setLugaresReposicao(resposta.lugares);
          setCursorLugaresReposicao(resposta.nextCursor);
        })
        .catch((e: unknown) => {
          if (geracaoAtual === geracaoLugaresReposicao.current) {
            setErroReposicao(e instanceof Error ? e.message : "Não foi possível carregar os lugares.");
          }
        })
        .finally(() => {
          if (geracaoAtual === geracaoLugaresReposicao.current) setCarregandoLugaresReposicao(false);
        });
    }, termo ? 250 : 0);
    return () => window.clearTimeout(timeout);
  }, [campaignId, npcSelecionado, buscaLugarReposicao]);

  const carregarMaisLugaresReposicao = async () => {
    const cursor = cursorLugaresReposicao;
    if (!cursor || carregandoMaisLugaresReposicao || carregandoLugaresReposicao) return;
    const geracaoAtual = geracaoLugaresReposicao.current;
    setCarregandoMaisLugaresReposicao(true);
    try {
      const resposta = await api.lugares(campaignId, {
        busca: buscaLugarReposicao.trim() || undefined, limite: 50, cursor,
      });
      if (geracaoAtual !== geracaoLugaresReposicao.current) return;
      setLugaresReposicao((atuais) => {
        const ids = new Set(atuais.map((lugar) => lugar.id));
        return [...atuais, ...resposta.lugares.filter((lugar) => !ids.has(lugar.id))];
      });
      setCursorLugaresReposicao(resposta.nextCursor);
    } catch (e) {
      if (geracaoAtual === geracaoLugaresReposicao.current) {
        setErroReposicao(e instanceof Error ? e.message : "Não foi possível carregar mais lugares.");
      }
    } finally {
      if (geracaoAtual === geracaoLugaresReposicao.current) setCarregandoMaisLugaresReposicao(false);
    }
  };

  const reposicionarNpc = async () => {
    if (!npcDetalhe || !lugarDestinoReposicao || reposicionando) return;
    if (npcDetalhe.deslocamento?.status === "pendente"
      || npcDetalhe.deslocamento?.status === "em_transito") {
      setErroReposicao("Encerre o deslocamento atual antes de reposicionar este NPC.");
      return;
    }
    setReposicionando(true);
    setErroReposicao(null);
    setSucessoReposicao(null);
    try {
      const resultado = await api.reposicionarPersonagem(campaignId, npcDetalhe.id, lugarDestinoReposicao);
      const destino = lugaresReposicao.find((lugar) => lugar.id === resultado.personagem.currentPlaceId);
      setSucessoReposicao(`NPC reposicionado para ${destino?.nome ?? "o lugar selecionado"}.`);
      // A rota emite mapa:atualizado quando a localização realmente muda;
      // o listener único abaixo atualiza a lista e mantém as páginas abertas.
    } catch (e) {
      setErroReposicao(e instanceof Error ? e.message : "Não foi possível reposicionar o NPC.");
    } finally {
      setReposicionando(false);
    }
  };

  const idsMapas = useMemo(() => [...new Set(
    npcs.flatMap((npc) => {
      const lugar = npc.lugarAtual;
      return npc.participaCamadaViva && lugar && !lugar.arquivado
        && lugar.mapaFileId && coordenadaValida(lugar.posX, lugar.posY)
        ? [lugar.mapaFileId]
        : [];
    }),
  )].sort(), [npcs]);

  useEffect(() => {
    if (idsMapas.length === 0) {
      setNomesMapas(new Map());
      setMapaId(null);
      return;
    }
    setMapaId((anterior) => anterior && idsMapas.includes(anterior) ? anterior : idsMapas[0]);
    let ativo = true;
    void api.listarImagensMapa(campaignId, { ids: idsMapas })
      .then((resposta) => {
        if (!ativo) return;
        setNomesMapas(new Map(resposta.arquivos.map((arquivo) => [
          arquivo.id, arquivo.displayName || arquivo.fileName,
        ])));
      })
      .catch(() => {
        if (ativo) setNomesMapas(new Map());
      });
    return () => { ativo = false; };
  }, [campaignId, idsMapas]);

  const npcsFiltrados = useMemo(() => npcs.filter((npc) => {
    if (filtro === "em_transito" && npc.deslocamento?.status !== "em_transito") return false;
    if (filtro === "pendente" && npc.deslocamento?.status !== "pendente") return false;
    if (filtro === "trabalhando" && npc.atividade.acao !== "trabalhar") return false;
    if (filtro === "sem_local" && npc.lugarAtual) return false;
    return true;
  }), [npcs, filtro]);

  const npcDetalhe = npcSelecionado ? npcs.find((npc) => npc.id === npcSelecionado) ?? null : null;

  const pontos = useMemo(() => npcsFiltrados.flatMap((npc) => {
    const lugar = npc.lugarAtual;
    if (!npc.participaCamadaViva || !mapaId || !lugar || lugar.arquivado
      || lugar.mapaFileId !== mapaId || !coordenadaValida(lugar.posX, lugar.posY)) return [];
    return [{ npc, x: lugar.posX, y: lugar.posY as number }];
  }), [npcsFiltrados, mapaId]);

  const semPosicao = npcs.filter((npc) => npc.participaCamadaViva && (!npc.lugarAtual
    || npc.lugarAtual.arquivado || !npc.lugarAtual.mapaFileId
    || !coordenadaValida(npc.lugarAtual.posX, npc.lugarAtual.posY))).length;

  const trechos = useMemo(() => npcsFiltrados.flatMap((npc) => {
    const atual = npc.lugarAtual;
    const proxima = npc.deslocamento?.proximaParada;
    const geometria = npc.deslocamento?.geometriaTrecho;
    if (!npc.participaCamadaViva || npc.deslocamento?.status !== "em_transito"
      || !mapaId || !atual || !proxima || !geometria
      || atual.arquivado || proxima.arquivado
      || atual.mapaFileId !== mapaId || proxima.mapaFileId !== mapaId
      || geometria.mapaFileId !== mapaId || geometria.pontos.length < 2
      || !geometria.pontos.every((ponto) => coordenadaValida(ponto.x, ponto.y))) return [];
    return [{ id: npc.id, pontos: geometria.pontos }];
  }), [npcsFiltrados, mapaId]);

  const atualizar = () => {
    void atualizarPreservandoPaginacao();
  };

  return (
    <section className="cartao mapa-populacao">
      <div className="mapa-cena-titulo">
        <div>
          <h2>Visão mundial — população NPC</h2>
          <p className="meta">
            Visão exclusiva do Mestre. Posições usam somente o local atual e as coordenadas já cadastradas.
            A lista é carregada em páginas de 100 NPCs.
          </p>
        </div>
        <button type="button" className="secundario" onClick={atualizar} disabled={carregando}>
          {carregando ? "Atualizando…" : "Atualizar população"}
        </button>
      </div>

      {erro && <div className="estado-feedback estado-erro" role="alert">{erro}</div>}
      {carregando && npcs.length === 0 && <p role="status">Carregando população NPC…</p>}

      <div className="mapa-populacao-resumo">
        <strong>{npcs.length} NPC(s) carregado(s)</strong>
        <span>{semPosicao} sem mapa/coordenadas cadastrados</span>
        {pagina?.temMais && <span>Há mais NPCs para carregar.</span>}
      </div>

      <div className="mapa-populacao-controles">
        <label>
          Mapa
          <select value={mapaId ?? ""} onChange={(e) => setMapaId(e.target.value || null)} disabled={idsMapas.length === 0}>
            {idsMapas.length === 0 && <option value="">Nenhum NPC carregado tem mapa com coordenadas</option>}
            {idsMapas.map((id) => <option key={id} value={id}>{nomesMapas.get(id) ?? `Mapa ${id.slice(0, 8)}`}</option>)}
          </select>
        </label>
        <label>
          Filtrar população
          <select value={filtro} onChange={(e) => setFiltro(e.target.value)}>
            <option value="todos">Todos</option>
            <option value="trabalhando">Trabalhando</option>
            <option value="em_transito">Em trânsito</option>
            <option value="pendente">Aguardando transporte/ETA</option>
            <option value="sem_local">Sem localização</option>
          </select>
        </label>
        <label>
          Buscar em toda a população NPC
          <input value={busca} onChange={(e) => setBusca(e.target.value)}
            placeholder="Nome, ID, local ou atividade" />
        </label>
      </div>

      <div className="mapa-populacao-layout">
        <section className="mapa-populacao-mapa" aria-label="Posições atuais dos NPCs">
          {mapaId ? (
            <>
              <div className="mapa-cena-canvas mapa-populacao-canvas">
                <img className="mapa-cena-imagem" src={api.urlArquivo(campaignId, mapaId)}
                  alt={nomesMapas.get(mapaId) ?? "Mapa da campanha"} />
                {trechos.length > 0 && (
                  <svg className="mapa-populacao-rotas" viewBox="0 0 100 100"
                    preserveAspectRatio="none" aria-label="Próxima aresta de viagem confirmada dos NPCs">
                    {trechos.map((trecho) => (
                      <polyline key={trecho.id}
                        points={trecho.pontos.map((ponto) => `${ponto.x * 100},${ponto.y * 100}`).join(" ")} />
                    ))}
                  </svg>
                )}
                {pontos.map(({ npc, x, y }) => (
                  <button key={npc.id} type="button"
                    className={`mapa-cena-ponto mapa-cena-npc mapa-populacao-ponto${npcSelecionado === npc.id ? " selecionado" : ""}`}
                    style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
                    aria-label={`Selecionar ${npc.nome}`}
                    aria-pressed={npcSelecionado === npc.id}
                    title={`${npc.nome} — ${localAtual(npc)}`}
                    onClick={() => setNpcSelecionado(npc.id)}>
                    <span aria-hidden="true">N</span>
                    <small>{npc.nome}</small>
                  </button>
                ))}
              </div>
              <p className="meta mapa-cena-legenda">
                {pontos.length} NPC(s) neste mapa. {trechos.length} próxima(s) etapa(s) de viagem com rota e coordenadas confirmadas. Nenhuma posição é estimada.
              </p>
            </>
          ) : (
            <div className="mapa-cena-sem-imagem">
              <strong>Não há posição cartográfica para exibir nesta página.</strong>
              <span>Os NPCs continuam listados por localização atual. O Mestre precisa associar um mapa e cadastrar as coordenadas dos lugares para posicioná-los.</span>
            </div>
          )}
        </section>

        <section className="mapa-populacao-lista" aria-label="Lista administrativa dos NPCs">
          <h3>NPCs e atividade atual</h3>
          <div className="mapa-populacao-tabela-wrap">
            <table className="tabela tabela-responsiva">
              <thead>
                <tr><th>NPC</th><th>Local atual</th><th>Atividade</th><th>Deslocamento/destino</th><th>Status</th></tr>
              </thead>
              <tbody>
                {npcsFiltrados.map((npc) => (
                  <tr key={npc.id}>
                    <td>
                      <button type="button" className="mapa-populacao-npc-btn"
                        onClick={() => setNpcSelecionado(npc.id)}>{npc.nome}</button>
                    </td>
                    <td>{localAtual(npc)}</td>
                    <td>
                      {rotuloAcao(npc.atividade.acao, npc.deslocamento)}
                      {npc.atividade.motivo && <small className="mapa-populacao-subtexto">{npc.atividade.motivo}</small>}
                    </td>
                    <td>
                      {npc.deslocamento
                        ? <>{npc.deslocamento.status === "pendente" ? "Aguardando" : "Em trânsito"}
                            {npc.deslocamento.proximaParada ? ` · próxima: ${npc.deslocamento.proximaParada.nome}` : ""}
                            {npc.deslocamento.destino ? ` → destino: ${npc.deslocamento.destino.nome}` : ""}
                            {npc.deslocamento.modoTransporte ? ` · ${npc.deslocamento.modoTransporte}` : ""}
                          </>
                        : "—"}
                    </td>
                    <td>{npc.status}</td>
                  </tr>
                ))}
                {npcsFiltrados.length === 0 && (
                  <tr><td colSpan={5}>Nenhum NPC nesta página corresponde ao filtro.</td></tr>
                )}
              </tbody>
            </table>
          </div>
          {pagina?.temMais && pagina.proximoCursor && (
            <button type="button" className="secundario" disabled={carregandoMais}
              onClick={() => void carregar(pagina.proximoCursor ?? undefined, true)}>
              {carregandoMais ? "Carregando…" : "Carregar mais NPCs"}
            </button>
          )}
          {npcDetalhe && (
            <section className="mapa-populacao-detalhe" aria-label={`Detalhes de ${npcDetalhe.nome}`}>
              <h3>{npcDetalhe.nome}</h3>
              <dl>
                <dt>ID</dt><dd>{npcDetalhe.id}</dd>
                <dt>Status</dt><dd>{npcDetalhe.status}</dd>
                <dt>Local atual</dt><dd>{localAtual(npcDetalhe)}</dd>
                <dt>Atividade</dt><dd>{rotuloAcao(npcDetalhe.atividade.acao, npcDetalhe.deslocamento)}</dd>
                <dt>Motivo/ação</dt><dd>{npcDetalhe.atividade.motivo ?? "Não registrado"}</dd>
                <dt>Último avanço</dt><dd>{npcDetalhe.atividade.atualizadoEm ?? "Não registrado"}</dd>
                {npcDetalhe.lugarAtual?.mapaFileId && coordenadaValida(npcDetalhe.lugarAtual.posX, npcDetalhe.lugarAtual.posY) && <>
                  <dt>Coordenadas cadastradas</dt>
                  <dd>X {npcDetalhe.lugarAtual.posX.toFixed(4)} · Y {(npcDetalhe.lugarAtual.posY as number).toFixed(4)}</dd>
                  <dt>Mapa associado</dt><dd>{nomesMapas.get(npcDetalhe.lugarAtual.mapaFileId) ?? npcDetalhe.lugarAtual.mapaFileId}</dd>
                </>}
                <dt>Deslocamento</dt>
                <dd>{npcDetalhe.deslocamento
                  ? `${npcDetalhe.deslocamento.status} · ${npcDetalhe.deslocamento.finalidade ?? "finalidade não registrada"}`
                  : "Nenhum deslocamento ativo"}</dd>
                {npcDetalhe.deslocamento?.modoTransporte && <>
                  <dt>Transporte</dt><dd>{npcDetalhe.deslocamento.modoTransporte}</dd>
                </>}
                {npcDetalhe.deslocamento?.proximaParada && <>
                  <dt>Próxima parada validada</dt><dd>{npcDetalhe.deslocamento.proximaParada.nome}</dd>
                </>}
                {npcDetalhe.deslocamento?.passo !== null && npcDetalhe.deslocamento?.totalEtapas !== null
                  && npcDetalhe.deslocamento?.totalEtapas !== undefined && <>
                  <dt>Progresso da rota</dt><dd>Etapa {(npcDetalhe.deslocamento.passo ?? 0) + 1} de {npcDetalhe.deslocamento.totalEtapas}</dd>
                </>}
                {npcDetalhe.deslocamento?.destino && <>
                  <dt>Destino final</dt><dd>{npcDetalhe.deslocamento.destino.nome}</dd>
                </>}
                {npcDetalhe.deslocamento?.motivo && <>
                  <dt>Motivo do deslocamento</dt><dd>{npcDetalhe.deslocamento.motivo}</dd>
                </>}
              </dl>
              <section className="mapa-populacao-reposicionamento" aria-label="Reposicionar NPC">
                <h4>Reposicionar NPC</h4>
                {(npcDetalhe.deslocamento?.status === "pendente"
                  || npcDetalhe.deslocamento?.status === "em_transito") ? (
                  <p className="meta">Este NPC tem um deslocamento ativo. Encerre ou resolva o deslocamento antes de reposicioná-lo manualmente.</p>
                ) : (
                  <>
                    <label>
                      Buscar lugar de destino
                      <input value={buscaLugarReposicao}
                        onChange={(e) => setBuscaLugarReposicao(e.target.value)}
                        placeholder="Nome do lugar" />
                    </label>
                    <label>
                      Lugar de destino
                      <select aria-label="Lugar de destino" value={lugarDestinoReposicao}
                        onChange={(e) => setLugarDestinoReposicao(e.target.value)}
                        disabled={carregandoLugaresReposicao || lugaresReposicao.length === 0}>
                        <option value="">{carregandoLugaresReposicao ? "Carregando lugares…" : "Selecionar lugar ativo…"}</option>
                        {lugaresReposicao.map((lugar) => (
                          <option key={lugar.id} value={lugar.id}>
                            {lugar.nome}{lugar.tipo ? ` · ${lugar.tipo}` : ""}
                          </option>
                        ))}
                      </select>
                    </label>
                    {cursorLugaresReposicao && (
                      <button type="button" className="mini secundario"
                        disabled={carregandoMaisLugaresReposicao}
                        onClick={() => void carregarMaisLugaresReposicao()}>
                        {carregandoMaisLugaresReposicao ? "Carregando…" : "Carregar mais lugares"}
                      </button>
                    )}
                    <button type="button" className="mini"
                      disabled={!lugarDestinoReposicao || reposicionando
                        || npcDetalhe.lugarAtual?.id === lugarDestinoReposicao}
                      onClick={() => void reposicionarNpc()}>
                      {reposicionando ? "Reposicionando…" : "Mover NPC para este lugar"}
                    </button>
                  </>
                )}
                {erroReposicao && <p className="erro" role="alert">{erroReposicao}</p>}
                {sucessoReposicao && <p className="meta" role="status">{sucessoReposicao}</p>}
              </section>
              <button type="button" className="mini secundario" onClick={() => setNpcSelecionado(null)}>
                Fechar detalhes
              </button>
            </section>
          )}
        </section>
      </div>
    </section>
  );
}
