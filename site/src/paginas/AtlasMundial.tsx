import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api,
  arquivoUrl,
  type ImagemMapaBiblioteca,
  type LugarMapaCanvas,
  type OcupanteMapaAtlas,
} from "../api";
import { useSincronizacaoCampanha } from "../useSincronizacao";
import AtlasEarth from "./AtlasEarth";
import "./AtlasMundial.css";

interface Props {
  campaignId: string;
}

interface PaginaOcupantes {
  cursorLugares: string | null;
  cursorPersonagens: string;
}

function mesclarPorId<T extends { id: string }>(anteriores: T[], novos: T[]): T[] {
  const porId = new Map(anteriores.map((item) => [item.id, item]));
  for (const item of novos) porId.set(item.id, item);
  return [...porId.values()];
}

/**
 * Atlas administrativo composto pelos mapas existentes da campanha.
 * As coordenadas continuam no espaço normalizado de cada imagem; este
 * componente não infere latitude/longitude nem altera o Editor Cartográfico.
 */
export default function AtlasMundial({ campaignId }: Props) {
  const [mapas, setMapas] = useState<ImagemMapaBiblioteca[]>([]);
  const [cursorMapas, setCursorMapas] = useState<string | null>(null);
  const [mapaId, setMapaId] = useState("");
  const mapaIdRef = useRef(mapaId);
  mapaIdRef.current = mapaId;
  const [carregandoMapas, setCarregandoMapas] = useState(true);
  const [carregandoMaisMapas, setCarregandoMaisMapas] = useState(false);

  const [lugares, setLugares] = useState<LugarMapaCanvas[]>([]);
  const [ocupantes, setOcupantes] = useState<OcupanteMapaAtlas[]>([]);
  const [cursorLugares, setCursorLugares] = useState<string | null>(null);
  const [paginasOcupantes, setPaginasOcupantes] = useState<PaginaOcupantes[]>([]);
  const [carregandoLugares, setCarregandoLugares] = useState(false);
  const [carregandoMaisLugares, setCarregandoMaisLugares] = useState(false);
  const [carregandoMaisOcupantes, setCarregandoMaisOcupantes] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const geracao = useRef(0);

  const carregarMapas = useCallback(async (cursor?: string, acumular = false) => {
    if (acumular) setCarregandoMaisMapas(true);
    else setCarregandoMapas(true);
    try {
      const resposta = await api.listarImagensMapa(campaignId, { limite: 50, cursor });
      setMapas((anteriores) => acumular ? mesclarPorId(anteriores, resposta.arquivos) : resposta.arquivos);
      setCursorMapas(resposta.nextCursor ?? null);
      if (!acumular && !mapaIdRef.current) {
        const primeiroAprovado = resposta.arquivos.find((arquivo) => arquivo.status === "aprovado");
        if (primeiroAprovado) setMapaId(primeiroAprovado.id);
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível carregar os mapas da campanha.");
    } finally {
      setCarregandoMapas(false);
      setCarregandoMaisMapas(false);
    }
  }, [campaignId]);

  useEffect(() => {
    void carregarMapas();
  }, [carregarMapas]);

  const carregarPaginaLugares = useCallback(async (cursor?: string, acumular = false) => {
    if (!mapaId) {
      setLugares([]);
      setOcupantes([]);
      setCursorLugares(null);
      setPaginasOcupantes([]);
      return;
    }
    const minhaGeracao = acumular ? geracao.current : ++geracao.current;
    if (acumular) setCarregandoMaisLugares(true);
    else {
      setCarregandoLugares(true);
      setErro(null);
      setLugares([]);
      setOcupantes([]);
      setCursorLugares(null);
      setPaginasOcupantes([]);
      setCarregandoMaisOcupantes(false);
    }
    try {
      const resposta = await api.listarLugaresMapa(campaignId, {
        mapaFileId: mapaId,
        comPosicao: true,
        limite: 200,
        cursor,
        incluirOcupantes: true,
        limitePersonagens: 200,
      });
      if (minhaGeracao !== geracao.current) return;
      setLugares((anteriores) => acumular ? mesclarPorId(anteriores, resposta.lugares) : resposta.lugares);
      setOcupantes((anteriores) => acumular
        ? mesclarPorId(anteriores, resposta.personagens ?? [])
        : resposta.personagens ?? []);
      setCursorLugares(resposta.nextCursor ?? null);
      if (resposta.nextCursorPersonagens) {
        setPaginasOcupantes((anteriores) => [
          ...anteriores.filter((pagina) => pagina.cursorLugares !== (cursor ?? null)),
          { cursorLugares: cursor ?? null, cursorPersonagens: resposta.nextCursorPersonagens! },
        ]);
      } else if (!acumular) {
        setPaginasOcupantes([]);
      }
    } catch (e) {
      if (minhaGeracao === geracao.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível carregar a população deste mapa.");
      }
    } finally {
      if (minhaGeracao === geracao.current) {
        setCarregandoLugares(false);
        setCarregandoMaisLugares(false);
      }
    }
  }, [campaignId, mapaId]);

  useEffect(() => {
    void carregarPaginaLugares(undefined, false);
    return () => { geracao.current += 1; };
  }, [carregarPaginaLugares]);

  const sincronizar = useCallback(() => {
    void carregarPaginaLugares(undefined, false);
  }, [carregarPaginaLugares]);

  useSincronizacaoCampanha(
    ["mundo:avancado", "mapa:atualizado", "personagens:atualizados"],
    sincronizar,
  );

  const carregarMaisOcupantes = useCallback(async () => {
    const pagina = paginasOcupantes[0];
    if (!pagina || carregandoMaisOcupantes || !mapaId) return;
    const minhaGeracao = geracao.current;
    setCarregandoMaisOcupantes(true);
    setErro(null);
    try {
      const resposta = await api.listarLugaresMapa(campaignId, {
        mapaFileId: mapaId,
        comPosicao: true,
        limite: 200,
        cursor: pagina.cursorLugares ?? undefined,
        incluirOcupantes: true,
        limitePersonagens: 200,
        cursorPersonagens: pagina.cursorPersonagens,
      });
      if (minhaGeracao !== geracao.current) return;
      setOcupantes((anteriores) => mesclarPorId(anteriores, resposta.personagens ?? []));
      setPaginasOcupantes((anteriores) => {
        if (!resposta.nextCursorPersonagens) return anteriores.slice(1);
        return [
          { ...pagina, cursorPersonagens: resposta.nextCursorPersonagens },
          ...anteriores.slice(1),
        ];
      });
    } catch (e) {
      if (minhaGeracao === geracao.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível carregar os demais habitantes.");
      }
    } finally {
      if (minhaGeracao === geracao.current) setCarregandoMaisOcupantes(false);
    }
  }, [campaignId, mapaId, paginasOcupantes, carregandoMaisOcupantes]);

  const ocupantesPorLugar = useMemo(() => {
    const porLugar = new Map<string, OcupanteMapaAtlas[]>();
    for (const ocupante of ocupantes) {
      const grupo = porLugar.get(ocupante.currentPlaceId) ?? [];
      grupo.push(ocupante);
      porLugar.set(ocupante.currentPlaceId, grupo);
    }
    return porLugar;
  }, [ocupantes]);

  const mapaSelecionado = mapas.find((mapa) => mapa.id === mapaId) ?? null;
  const lugaresPosicionados = lugares.filter((lugar) =>
    !lugar.arquivado && lugar.posX !== null && lugar.posY !== null);
  const totalOcupantesProjetados = ocupantes.length;

  return (
    <section className="atlas-mundial" aria-label="Atlas cartográfico da campanha">
      <header className="atlas-cabecalho">
        <div>
          <h2>Atlas da campanha</h2>
          <p>
            Visão administrativa da população sobre os mapas já cadastrados.
            Cada mapa mantém seu próprio sistema de coordenadas.
          </p>
        </div>
        <label className="atlas-seletor">
          <span>Mapa</span>
          <select
            aria-label="Selecionar mapa do atlas"
            value={mapaId}
            onChange={(evento) => setMapaId(evento.target.value)}
            disabled={carregandoMapas || mapas.length === 0}
          >
            <option value="">Selecione um mapa</option>
            {mapas.filter((mapa) => mapa.status === "aprovado").map((mapa) => (
              <option key={mapa.id} value={mapa.id}>
                {mapa.displayName || mapa.fileName}
              </option>
            ))}
          </select>
        </label>
      </header>

      {erro && <p className="atlas-erro" role="alert">{erro}</p>}
      {carregandoMapas && <p className="atlas-vazio" role="status">Carregando mapas…</p>}
      {!carregandoMapas && mapas.length === 0 && (
        <p className="atlas-vazio">
          Nenhuma imagem de mapa aprovada foi encontrada. Cadastre mapas na aba Lugares, pelo Editor do mapa.
        </p>
      )}

      {cursorMapas && (
        <button type="button" className="atlas-acao-secundaria" onClick={() => void carregarMapas(cursorMapas, true)} disabled={carregandoMaisMapas}>
          {carregandoMaisMapas ? "Carregando mapas…" : "Carregar mais mapas"}
        </button>
      )}

      {mapaSelecionado && (
        <>
          <div className="atlas-indicadores" aria-live="polite">
            <span><strong>{lugaresPosicionados.length}</strong> lugares carregados</span>
            <span><strong>{totalOcupantesProjetados}</strong> habitantes projetados</span>
            <span><strong>{paginasOcupantes.length > 0 ? "Mais disponíveis" : "Página atual"}</strong> população</span>
          </div>

          {carregandoLugares && <p className="atlas-vazio" role="status">Carregando lugares e habitantes…</p>}

          {!carregandoLugares && (
            <div className="atlas-corpo">
              <div className="atlas-canvas-wrap">
                <div className="atlas-canvas" aria-label={`Mapa ${mapaSelecionado.displayName || mapaSelecionado.fileName}`}>
                  <img src={arquivoUrl(campaignId, mapaSelecionado.id)} alt={mapaSelecionado.displayName || mapaSelecionado.fileName} />
                  {lugaresPosicionados.map((lugar) => {
                    const presentes = ocupantesPorLugar.get(lugar.id) ?? [];
                    return (
                      <button
                        type="button"
                        className="atlas-marcador"
                        key={lugar.id}
                        style={{ left: `${(lugar.posX ?? 0) * 100}%`, top: `${(lugar.posY ?? 0) * 100}%` }}
                        title={`${lugar.nome}: ${presentes.length} habitante(s) carregado(s)`}
                        onClick={() => {
                          document.getElementById(`atlas-lugar-${lugar.id}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
                        }}
                      >
                        <span className="atlas-ponto" />
                        <span className="atlas-marcador-rotulo">{lugar.nome}</span>
                        {presentes.length > 0 && <span className="atlas-contagem">{presentes.length}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>

              <aside className="atlas-lista" aria-label="Lugares e habitantes">
                <h3>População por lugar</h3>
                {lugaresPosicionados.length === 0 && (
                  <p className="atlas-vazio">Não há lugares posicionados nesta imagem.</p>
                )}
                {lugaresPosicionados.map((lugar) => {
                  const presentes = ocupantesPorLugar.get(lugar.id) ?? [];
                  return (
                    <article className="atlas-lugar" id={`atlas-lugar-${lugar.id}`} key={lugar.id}>
                      <div className="atlas-lugar-titulo">
                        <strong>{lugar.nome}</strong>
                        <span>{presentes.length}</span>
                      </div>
                      <small>{lugar.tipo}</small>
                      {presentes.length > 0 ? (
                        <ul>
                          {presentes.map((pessoa) => (
                            <li key={pessoa.id}>
                              {pessoa.name}
                              <span>{pessoa.isNpc ? "NPC" : "Jogador"}</span>
                            </li>
                          ))}
                        </ul>
                      ) : <p className="atlas-sem-ocupantes">Nenhum habitante carregado neste lugar.</p>}
                    </article>
                  );
                })}
                {paginasOcupantes.length > 0 && (
                  <button type="button" className="atlas-acao-secundaria" onClick={() => void carregarMaisOcupantes()} disabled={carregandoMaisOcupantes}>
                    {carregandoMaisOcupantes ? "Carregando habitantes…" : "Carregar mais habitantes"}
                  </button>
                )}
                {cursorLugares && (
                  <button type="button" className="atlas-acao-principal" onClick={() => void carregarPaginaLugares(cursorLugares, true)} disabled={carregandoMaisLugares}>
                    {carregandoMaisLugares ? "Carregando lugares…" : "Carregar mais lugares"}
                  </button>
                )}
              </aside>
            </div>
          )}
        </>
      )}

      <AtlasEarth campaignId={campaignId} />

      <footer className="atlas-nota">
        Posições são as coordenadas normalizadas do Editor Cartográfico. Personagens sem lugar atual,
        sem mapa associado ou em lugar não posicionado não são plotados. Esta visão não converte mapas
        locais em latitude/longitude nem simula deslocamentos.
      </footer>
    </section>
  );
}
