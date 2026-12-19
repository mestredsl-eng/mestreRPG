import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, type NpcPopulacaoMapaMestre, type PaginaPopulacaoMapaMestre } from "../api";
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
  const [npcSelecionado, setNpcSelecionado] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [carregandoMais, setCarregandoMais] = useState(false);
  const [atualizacao, setAtualizacao] = useState(0);
  const geracao = useRef(0);

  const carregar = useCallback(async (cursor?: string, acumular = false) => {
    const minhaGeracao = geracao.current;
    if (acumular) setCarregandoMais(true);
    else {
      setCarregando(true);
      setErro(null);
    }
    try {
      const resposta = await api.mapaPopulacaoMestre(campaignId, { cursor, limite: 100 });
      if (minhaGeracao !== geracao.current) return;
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
        setCarregando(false);
        setCarregandoMais(false);
      }
    }
  }, [campaignId]);

  const carregarPopulacaoCompleta = useCallback(async () => {
    const minhaGeracao = geracao.current;
    let cursorAtual = pagina?.proximoCursor ?? undefined;
    if (!cursorAtual || !pagina?.temMais) return;
    setCarregandoMais(true);
    setErro(null);
    try {
      let acumulados = [...npcs];
      while (cursorAtual) {
        const resposta = await api.mapaPopulacaoMestre(campaignId, {
          cursor: cursorAtual,
          limite: 200,
        });
        if (minhaGeracao !== geracao.current) return;
        const ids = new Set(acumulados.map((npc) => npc.id));
        acumulados = [...acumulados, ...resposta.npcs.filter((npc) => !ids.has(npc.id))];
        setNpcs(acumulados);
        setPagina(resposta);
        cursorAtual = resposta.temMais ? resposta.proximoCursor ?? undefined : undefined;
      }
    } catch (e) {
      if (minhaGeracao === geracao.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível carregar toda a população NPC.");
      }
    } finally {
      if (minhaGeracao === geracao.current) setCarregandoMais(false);
    }
  }, [campaignId, npcs, pagina]);

  useSincronizacaoCampanha(["campanha:restaurada", "mundo:avancado"], (evento, payload) => {
    if (evento === "campanha:restaurada") {
      if (!payload || typeof payload !== "object"
        || !("campaignId" in payload) || payload.campaignId !== campaignId) return;
    }
    geracao.current += 1;
    void carregar();
  });

  useEffect(() => {
    geracao.current += 1;
    void carregar();
    return () => { geracao.current += 1; };
  }, [carregar, atualizacao]);

  const idsMapas = useMemo(() => [...new Set(
    npcs.flatMap((npc) => {
      const lugar = npc.lugarAtual;
      return lugar?.mapaFileId && coordenadaValida(lugar.posX, lugar.posY)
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

  const npcsFiltrados = useMemo(() => {
    const termo = busca.trim().toLocaleLowerCase();
    return npcs.filter((npc) => {
      if (filtro === "em_transito" && npc.deslocamento?.status !== "em_transito") return false;
      if (filtro === "pendente" && npc.deslocamento?.status !== "pendente") return false;
      if (filtro === "trabalhando" && npc.atividade.acao !== "trabalhar") return false;
      if (filtro === "sem_local" && npc.lugarAtual) return false;
      if (!termo) return true;
      return [npc.nome, npc.id, npc.lugarAtual?.nome, npc.atividade.acao, npc.atividade.motivo]
        .some((valor) => valor?.toLocaleLowerCase().includes(termo));
    });
  }, [npcs, filtro, busca]);

  const npcDetalhe = npcSelecionado ? npcs.find((npc) => npc.id === npcSelecionado) ?? null : null;

  const pontos = useMemo(() => npcsFiltrados.flatMap((npc) => {
    const lugar = npc.lugarAtual;
    if (!mapaId || !lugar || lugar.mapaFileId !== mapaId || !coordenadaValida(lugar.posX, lugar.posY)) return [];
    return [{ npc, x: lugar.posX, y: lugar.posY as number }];
  }), [npcsFiltrados, mapaId]);

  const semPosicao = npcs.filter((npc) => !npc.lugarAtual
    || !npc.lugarAtual.mapaFileId
    || !coordenadaValida(npc.lugarAtual.posX, npc.lugarAtual.posY)).length;

  const trechos = useMemo(() => npcsFiltrados.flatMap((npc) => {
    const atual = npc.lugarAtual;
    const proxima = npc.deslocamento?.proximaParada;
    if (npc.deslocamento?.status !== "em_transito"
      || !mapaId || !atual || !proxima
      || atual.mapaFileId !== mapaId || proxima.mapaFileId !== mapaId
      || !coordenadaValida(atual.posX, atual.posY)
      || !coordenadaValida(proxima.posX, proxima.posY)) return [];
    return [{
      id: npc.id,
      x1: atual.posX,
      y1: atual.posY as number,
      x2: proxima.posX,
      y2: proxima.posY as number,
    }];
  }), [npcsFiltrados, mapaId]);

  const atualizar = () => {
    geracao.current += 1;
    setAtualizacao((valor) => valor + 1);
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
        {pagina?.temMais && <span>Carregue a população completa para incluir todos os NPCs no mapa e na busca.</span>}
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
          Buscar nos NPCs carregados
          <input value={busca} onChange={(e) => setBusca(e.target.value)}
            placeholder="Nome, ID, lugar ou atividade" />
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
                      <line key={trecho.id} x1={trecho.x1 * 100} y1={trecho.y1 * 100}
                        x2={trecho.x2 * 100} y2={trecho.y2 * 100} />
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
          {pagina?.temMais && pagina.proximoCursor && (
            <button type="button" className="secundario" disabled={carregandoMais}
              onClick={() => void carregarPopulacaoCompleta()}>
              {carregandoMais ? "Carregando população…" : "Carregar população completa"}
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
