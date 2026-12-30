import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { api, arquivoUrl, type LugarMapaCanvas } from "../api";
import { useSincronizacaoCampanha } from "../useSincronizacao";
import "./AtlasEarth.css";

interface Props { campaignId: string; }
type CidadeAtlas = "New York" | "São Paulo";
interface Centro { lat: number; lon: number; }
interface Tile { key: string; url: string; left: number; top: number; }
interface Arrasto {
  pointerId: number;
  startX: number;
  startY: number;
  centerX: number;
  centerY: number;
}

const CIDADES: Record<CidadeAtlas, { centro: Centro; zoom: number; pais: string }> = {
  "New York": { centro: { lat: 40.7128, lon: -74.0060 }, zoom: 12, pais: "United States" },
  "São Paulo": { centro: { lat: -23.5505, lon: -46.6333 }, zoom: 12, pais: "Brasil" },
};
const TILE_SIZE = 256;
const LATITUDE_MAXIMA_MERCATOR = 85.05112878;
const TILE_URL_CONFIGURADA = import.meta.env.VITE_ATLAS_TILE_URL || "https://tile.openstreetmap.org";
const TILE_URL = TILE_URL_CONFIGURADA.endsWith("/")
  ? TILE_URL_CONFIGURADA.slice(0, -1)
  : TILE_URL_CONFIGURADA;

function mundo(lugar: Centro, zoom: number) {
  const tamanho = TILE_SIZE * 2 ** zoom;
  const lat = Math.max(-LATITUDE_MAXIMA_MERCATOR, Math.min(LATITUDE_MAXIMA_MERCATOR, lugar.lat));
  const x = ((lugar.lon + 180) / 360) * tamanho;
  const seno = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + seno) / (1 - seno)) / (4 * Math.PI)) * tamanho;
  return { x, y, tamanho };
}

function geografica(x: number, y: number, zoom: number): Centro {
  const tamanho = TILE_SIZE * 2 ** zoom;
  const xNormalizado = ((x % tamanho) + tamanho) % tamanho;
  const yLimitado = Math.max(0, Math.min(tamanho, y));
  const lon = (xNormalizado / tamanho) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * yLimitado) / tamanho;
  const lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
  return { lat, lon };
}

function normalizarLongitude(valor: number, tamanho: number) {
  return ((valor % tamanho) + tamanho) % tamanho;
}

export default function AtlasEarth({ campaignId }: Props) {
  const [cidade, setCidade] = useState<CidadeAtlas | null>(null);
  const cidadeSelecionada: CidadeAtlas = cidade ?? "New York";
  const [centro, setCentro] = useState<Centro>(CIDADES["New York"].centro);
  const [zoom, setZoom] = useState(12);
  const [tamanho, setTamanho] = useState({ width: 900, height: 520 });
  const [lugares, setLugares] = useState<LugarMapaCanvas[]>([]);
  const [ocupantes, setOcupantes] = useState<Array<{ id: string; name: string; isNpc: boolean; currentPlaceId: string }>>([]);
  const [selecionadoId, setSelecionadoId] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const mapaRef = useRef<HTMLDivElement | null>(null);
  const arrasto = useRef<Arrasto | null>(null);
  const geracao = useRef(0);

  const carregar = useCallback(async () => {
    if (!cidade) return;
    const cidadeAtual = cidade;
    const atual = ++geracao.current;
    setCarregando(true);
    setErro(null);
    try {
      const acumulados: LugarMapaCanvas[] = [];
      const ocupantesAcumulados: Array<{ id: string; name: string; isNpc: boolean; currentPlaceId: string }> = [];
      let cursor: string | undefined;
      let paginas = 0;
      do {
        const resposta = await api.listarLugaresMapa(campaignId, {
          georreferenciados: true,
          cidade: cidadeAtual,
          limite: 200,
          incluirOcupantes: true,
          limitePersonagens: 200,
          cursor,
        });
        if (atual !== geracao.current) return;
        acumulados.push(...resposta.lugares);
        ocupantesAcumulados.push(...(resposta.personagens ?? []));
        let cursorPersonagens = resposta.nextCursorPersonagens ?? null;
        while (cursorPersonagens) {
          const paginaPersonagens = await api.listarLugaresMapa(campaignId, {
            georreferenciados: true,
            cidade: cidadeAtual,
            limite: 200,
            incluirOcupantes: true,
            limitePersonagens: 200,
            cursor,
            cursorPersonagens,
          });
          if (atual !== geracao.current) return;
          ocupantesAcumulados.push(...(paginaPersonagens.personagens ?? []));
          cursorPersonagens = paginaPersonagens.nextCursorPersonagens ?? null;
        }
        cursor = resposta.nextCursor ?? undefined;
        paginas += 1;
        if (paginas >= 20 && cursor) {
          throw new Error("A lista geográfica excedeu o limite seguro de 4.000 locais.");
        }
      } while (cursor);
      const lugaresGeorreferenciados = acumulados.filter((lugar) => Boolean(lugar.geografia));
      const idsGeorreferenciados = new Set(lugaresGeorreferenciados.map((lugar) => lugar.id));
      setLugares(lugaresGeorreferenciados);
      setOcupantes(ocupantesAcumulados.filter((ocupante) => idsGeorreferenciados.has(ocupante.currentPlaceId)));
      setSelecionadoId((atualId) => lugaresGeorreferenciados.some((lugar) => lugar.id === atualId)
        ? atualId
        : lugaresGeorreferenciados[0]?.id ?? "");
    } catch (e) {
      if (atual === geracao.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível carregar os pontos geográficos.");
      }
    } finally {
      if (atual === geracao.current) setCarregando(false);
    }
  }, [campaignId, cidade]);

  useEffect(() => {
    let ativo = true;
    geracao.current += 1;
    setCidade(null);
    setLugares([]);
    setOcupantes([]);
    setSelecionadoId("");
    setCarregando(true);
    void api.obterCampanha(campaignId).then(({ campanha }) => {
      if (!ativo) return;
      const identificacao = (campanha.name + " " + (campanha.description ?? "")).toLocaleLowerCase("pt-BR");
      const nomeCampanha = campanha.name.normalize("NFD")
        .replace(/[\\u0300-\\u036f]/g, "")
        .trim()
        .toLocaleLowerCase("en-US");
      const cidadeInicial: CidadeAtlas = identificacao.includes("city=sao-paulo")
        || nomeCampanha === "sao paulo"
        ? "São Paulo"
        : "New York";
      setCidade(cidadeInicial);
      setCentro(CIDADES[cidadeInicial].centro);
      setZoom(12);
    }).catch(() => {
      if (!ativo) return;
      setCidade("New York");
      setCentro(CIDADES["New York"].centro);
      setZoom(12);
    });
    return () => { ativo = false; };
  }, [campaignId]);

  useEffect(() => {
    if (cidade) void carregar();
  }, [carregar, cidade]);
  useEffect(() => {
    const alvo = mapaRef.current;
    if (!alvo || typeof ResizeObserver === "undefined") return;
    const observador = new ResizeObserver((entradas) => {
      const caixa = entradas[0]?.contentRect;
      if (caixa) setTamanho({ width: Math.max(320, caixa.width), height: Math.max(360, caixa.height) });
    });
    observador.observe(alvo);
    return () => observador.disconnect();
  }, []);

  // O relógio publica mundo:avancado somente após o commit da simulação NPC.
  // Recarregar nessa invalidação faz os marcadores refletirem currentPlaceId persistido.
  useSincronizacaoCampanha(
    ["mundo:avancado", "mapa:atualizado", "personagens:atualizados", "arquivos:atualizados"],
    () => { void carregar(); },
  );

  const centroMundo = useMemo(() => mundo(centro, zoom), [centro, zoom]);
  const tiles = useMemo<Tile[]>(() => {
    const esquerda = centroMundo.x - tamanho.width / 2;
    const topo = centroMundo.y - tamanho.height / 2;
    const minX = Math.floor(esquerda / TILE_SIZE);
    const maxX = Math.floor((esquerda + tamanho.width - 1) / TILE_SIZE);
    const minY = Math.max(0, Math.floor(topo / TILE_SIZE));
    const maxY = Math.min(2 ** zoom - 1, Math.floor((topo + tamanho.height - 1) / TILE_SIZE));
    const total = 2 ** zoom;
    const saida: Tile[] = [];
    for (let ty = minY; ty <= maxY; ty += 1) {
      for (let tx = minX; tx <= maxX; tx += 1) {
        const x = normalizarLongitude(tx, total);
        saida.push({
          key: `${zoom}/${x}/${ty}/${tx}`,
          url: `${TILE_URL}/${zoom}/${x}/${ty}.png`,
          left: tx * TILE_SIZE - esquerda,
          top: ty * TILE_SIZE - topo,
        });
      }
    }
    return saida;
  }, [centroMundo, tamanho, zoom]);

  const marcadores = useMemo(() => {
    const esquerda = centroMundo.x - tamanho.width / 2;
    const topo = centroMundo.y - tamanho.height / 2;
    return lugares.flatMap((lugar) => {
      const geo = lugar.geografia;
      if (!geo) return [];
      const ponto = mundo({ lat: geo.lat, lon: geo.lon }, zoom);
      const left = ponto.x - esquerda;
      const top = ponto.y - topo;
      return left >= 0 && left <= tamanho.width && top >= 0 && top <= tamanho.height
        ? [{ lugar, left, top }]
        : [];
    });
  }, [lugares, centroMundo, tamanho, zoom]);

  const selecionado = lugares.find((lugar) => lugar.id === selecionadoId) ?? null;
  const ocupantesPorLugar = useMemo(() => {
    const grupos = new Map<string, typeof ocupantes>();
    for (const ocupante of ocupantes) {
      const grupo = grupos.get(ocupante.currentPlaceId) ?? [];
      grupo.push(ocupante);
      grupos.set(ocupante.currentPlaceId, grupo);
    }
    return grupos;
  }, [ocupantes]);

  const trocarCidade = (nova: CidadeAtlas) => {
    setCidade(nova);
    setLugares([]);
    setOcupantes([]);
    setCentro(CIDADES[nova].centro);
    setZoom(12);
    setSelecionadoId("");
  };

  const iniciarArrasto = (evento: PointerEvent<HTMLDivElement>) => {
    if ((evento.target as HTMLElement).closest("button, a")) return;
    const ponto = mundo(centro, zoom);
    arrasto.current = {
      pointerId: evento.pointerId,
      startX: evento.clientX,
      startY: evento.clientY,
      centerX: ponto.x,
      centerY: ponto.y,
    };
    evento.currentTarget.setPointerCapture(evento.pointerId);
  };

  const moverMapa = (evento: PointerEvent<HTMLDivElement>) => {
    const inicio = arrasto.current;
    if (!inicio || inicio.pointerId !== evento.pointerId) return;
    const dx = evento.clientX - inicio.startX;
    const dy = evento.clientY - inicio.startY;
    setCentro(geografica(inicio.centerX - dx, inicio.centerY - dy, zoom));
  };

  const finalizarArrasto = (evento: PointerEvent<HTMLDivElement>) => {
    if (arrasto.current?.pointerId === evento.pointerId) arrasto.current = null;
  };

  return (
    <section className="atlas-earth" aria-label="GPS Earth — mapa georreferenciado da campanha">
      <header className="atlas-earth-header">
        <div>
          <h3>GPS Earth — locais reais</h3>
          <p>Mapa geográfico com coordenadas obtidas por geocodificação OpenStreetMap. Arraste para navegar e use +/− para aproximar.</p>
        </div>
        <label>
          <span>Cidade</span>
          <select value={cidadeSelecionada} disabled={!cidade} onChange={(evento) => trocarCidade(evento.target.value as CidadeAtlas)}>
            <option value="New York">New York</option>
            <option value="São Paulo">São Paulo</option>
          </select>
        </label>
      </header>

      {erro && <p className="atlas-earth-error" role="alert">{erro}</p>}
      <div className="atlas-earth-layout">
        <div
          className="atlas-earth-map"
          ref={mapaRef}
          role="application"
          aria-label={`Mapa navegável de ${cidadeSelecionada}`}
          onPointerDown={iniciarArrasto}
          onPointerMove={moverMapa}
          onPointerUp={finalizarArrasto}
          onPointerCancel={finalizarArrasto}
        >
          {tiles.map((tile) => (
            <img
              key={tile.key}
              className="atlas-earth-tile"
              src={tile.url}
              alt=""
              aria-hidden="true"
              draggable={false}
              referrerPolicy="strict-origin-when-cross-origin"
              style={{ left: tile.left, top: tile.top }}
            />
          ))}
          {marcadores.map(({ lugar, left, top }) => (
            <button
              type="button"
              key={lugar.id}
              className={`atlas-earth-marker ${lugar.id === selecionadoId ? "is-selected" : ""}`}
              style={{ left, top }}
              title={lugar.nome + ((ocupantesPorLugar.get(lugar.id)?.length ?? 0) > 0 ? " — " + ocupantesPorLugar.get(lugar.id)!.length + " personagem(ns)" : "")}
              aria-label={lugar.nome + ((ocupantesPorLugar.get(lugar.id)?.length ?? 0) > 0 ? ", " + ocupantesPorLugar.get(lugar.id)!.filter((p) => p.isNpc).length + " NPC(s) e " + ocupantesPorLugar.get(lugar.id)!.filter((p) => !p.isNpc).length + " jogador(es)" : ", sem personagens")}
              onPointerDown={(evento) => evento.stopPropagation()}
              onClick={() => setSelecionadoId(lugar.id)}
            >
              <span className="atlas-earth-marker-dot" />
              <span className="atlas-earth-marker-label">{lugar.nome}</span>
              {(ocupantesPorLugar.get(lugar.id)?.length ?? 0) > 0 && (
                <span className="atlas-earth-marker-count" aria-hidden="true">
                  {ocupantesPorLugar.get(lugar.id)!.length}
                </span>
              )}
            </button>
          ))}
          <div className="atlas-earth-controls">
            <button type="button" aria-label="Aumentar zoom" onPointerDown={(evento) => evento.stopPropagation()} onClick={() => setZoom((atual) => Math.min(19, atual + 1))}>+</button>
            <button type="button" aria-label="Diminuir zoom" onPointerDown={(evento) => evento.stopPropagation()} onClick={() => setZoom((atual) => Math.max(4, atual - 1))}>−</button>
            <button type="button" aria-label="Centralizar cidade" onPointerDown={(evento) => evento.stopPropagation()} onClick={() => setCentro(CIDADES[cidadeSelecionada].centro)}>⌖</button>
          </div>
          <div className="atlas-earth-credit">
            © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>
          </div>
          {carregando && <div className="atlas-earth-loading">Carregando pontos GPS…</div>}
          {!carregando && lugares.length === 0 && <div className="atlas-earth-loading">Nenhum ponto GPS cadastrado para esta cidade.</div>}
        </div>

        <aside className="atlas-earth-details" aria-label="Detalhes do local selecionado">
          {selecionado ? (
            <>
              {selecionado.geografia?.imageFileId && (
                <img
                  className="atlas-earth-photo"
                  src={arquivoUrl(campaignId, selecionado.geografia.imageFileId)}
                  alt={selecionado.nome}
                  loading="lazy"
                />
              )}
              <h4>{selecionado.nome}</h4>
              <p>{selecionado.geografia?.displayName ?? selecionado.geografia?.city}</p>
              <dl>
                <dt>Latitude</dt><dd>{selecionado.geografia?.lat.toFixed(6)}</dd>
                <dt>Longitude</dt><dd>{selecionado.geografia?.lon.toFixed(6)}</dd>
                <dt>Origem</dt><dd>{selecionado.geografia?.provider ?? "Não informada"}</dd>
                <dt>Tipo de posição</dt><dd>{selecionado.geografia?.precision === "feature_geocoded" ? "Local geocodificado (não é GPS ao vivo)" : selecionado.geografia?.precision ?? "Não informada"}</dd>
                <dt>Precisão</dt><dd>{selecionado.geografia?.accuracyMeters == null ? "Não fornecida pela fonte" : `±${selecionado.geografia.accuracyMeters} m`}</dd>
                <dt>Obtida em</dt><dd>{selecionado.geografia?.retrievedAt ?? "Não informada"}</dd>
                <dt>Objeto OSM</dt><dd>{selecionado.geografia?.osmType ?? "—"} #{selecionado.geografia?.osmId ?? "—"}</dd>
              </dl>
              {selecionado.geografia?.imagemReferencia?.author && (
                <p className="atlas-earth-photo-credit">
                  Foto: {selecionado.geografia.imagemReferencia.author}
                  {selecionado.geografia.imagemReferencia.license ? ` · ${selecionado.geografia.imagemReferencia.license}` : ""}
                </p>
              )}
              {selecionado.geografia?.imagemReferencia?.sourcePageUrl && (
                <a href={selecionado.geografia.imagemReferencia.sourcePageUrl} target="_blank" rel="noreferrer">
                  Ver fonte e licença da fotografia
                </a>
              )}
              {selecionado.geografia?.imagemReferencia?.licenseUrl && (
                <a href={selecionado.geografia.imagemReferencia.licenseUrl} target="_blank" rel="noreferrer">
                  Consultar licença
                </a>
              )}
            </>
          ) : (
            <p>Selecione um marcador no mapa para consultar o ponto turístico, o GPS e os créditos da imagem.</p>
          )}
          <small>{lugares.length} pontos georreferenciados · {ocupantes.length} personagens presentes nos locais.</small>
          {selecionado && (ocupantesPorLugar.get(selecionado.id)?.length ?? 0) > 0 && (
            <div className="atlas-earth-occupants" aria-label="Personagens neste local">
              <strong>Presentes agora</strong>
              <ul>
                {ocupantesPorLugar.get(selecionado.id)!.map((pessoa) => (
                  <li key={pessoa.id}>{pessoa.name} <span>{pessoa.isNpc ? "NPC" : "Jogador"}</span></li>
                ))}
              </ul>
            </div>
          )}
        </aside>
      </div>
      <p className="atlas-earth-note">
        A presença de NPCs acompanha o lugar atual persistido pelo servidor após cada avanço do mundo. O marcador não interpola GPS físico: o trajeto e o tempo de deslocamento continuam sob autoridade do NAV/transportes.
        As coordenadas dos pontos são geocodificadas; não representam rastreamento GNSS ao vivo.
      </p>
    </section>
  );
}
