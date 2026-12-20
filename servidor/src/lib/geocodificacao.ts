/**
 * Geocodificação explícita para endereços de jogo usando Nominatim/OSM.
 *
 * Não é um serviço de roteamento. A saída geográfica deve ser associada pelo
 * Mestre a um world_place da campanha; o deslocamento continua no grafo NAV.
 */
export interface ResultadoGeocodificacao {
  displayName: string;
  lat: number;
  lon: number;
  osmType: string;
  osmId: string;
  osmClass: string | null;
  osmCategory: string | null;
  city: string | null;
  country: string | null;
}

export class GeocodificadorError extends Error {
  constructor(
    readonly code: "consulta_invalida" | "provedor_indisponivel" | "provedor_limite" | "resposta_invalida",
    message: string,
  ) {
    super(message);
    this.name = "GeocodificadorError";
  }
}

type NominatimItem = {
  display_name?: unknown;
  lat?: unknown;
  lon?: unknown;
  osm_type?: unknown;
  osm_id?: unknown;
  class?: unknown;
  category?: unknown;
  type?: unknown;
  address?: Record<string, unknown>;
};

type OpcoesGeocodificador = {
  endpoint?: string;
  userAgent?: string;
  minIntervalMs?: number;
  timeoutMs?: number;
  cacheTtlMs?: number;
  maxCacheEntries?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
};

const texto = (valor: unknown): string | null =>
  typeof valor === "string" && valor.trim() ? valor.trim().slice(0, 500) : null;

function normalizarItem(item: NominatimItem): ResultadoGeocodificacao | null {
  const lat = typeof item.lat === "string" || typeof item.lat === "number" ? Number(item.lat) : NaN;
  const lon = typeof item.lon === "string" || typeof item.lon === "number" ? Number(item.lon) : NaN;
  const displayName = texto(item.display_name);
  const osmType = texto(item.osm_type);
  const osmId = item.osm_id === undefined || item.osm_id === null ? null : String(item.osm_id);
  if (!displayName || !osmType || !osmId || !Number.isFinite(lat) || !Number.isFinite(lon)
      || lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  const address = item.address && typeof item.address === "object" ? item.address : {};
  const cidade = address.city ?? address.town ?? address.village
    ?? address.municipality ?? address.county;
  return {
    displayName,
    lat,
    lon,
    osmType,
    osmId,
    osmClass: texto(item.class),
    osmCategory: texto(item.category ?? item.type),
    city: texto(cidade),
    country: texto(address.country),
  };
}

export function criarGeocodificadorNominatim(opcoes: OpcoesGeocodificador = {}) {
  const endpoint = opcoes.endpoint ?? process.env.MESTRE_NOMINATIM_URL
    ?? "https://nominatim.openstreetmap.org/search";
  const userAgent = opcoes.userAgent ?? process.env.MESTRE_NOMINATIM_USER_AGENT
    ?? "MestreRPG/1.1.4 (+https://github.com/mestredsl-eng/mestreRPG)";
  const minIntervalMs = Math.max(0, opcoes.minIntervalMs ?? 1_100);
  const timeoutMs = Math.max(1_000, opcoes.timeoutMs ?? 6_000);
  const cacheTtlMs = Math.max(0, opcoes.cacheTtlMs ?? 86_400_000);
  const maxCacheEntries = Math.max(1, opcoes.maxCacheEntries ?? 500);
  const fetchImpl = opcoes.fetchImpl ?? globalThis.fetch;
  const now = opcoes.now ?? Date.now;
  const wait = opcoes.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const cache = new Map<string, { expiresAt: number; value: ResultadoGeocodificacao[] }>();
  let fila: Promise<void> = Promise.resolve();
  let ultimoInicio = Number.NEGATIVE_INFINITY;

  return {
    async buscar(consulta: string): Promise<ResultadoGeocodificacao[]> {
      const q = consulta.trim().replace(/\s+/g, " ");
      if (q.length < 3 || q.length > 160) {
        throw new GeocodificadorError("consulta_invalida", "Informe uma localização entre 3 e 160 caracteres.");
      }
      const chave = q.toLocaleLowerCase("pt-BR");
      const guardado = cache.get(chave);
      if (guardado && guardado.expiresAt > now()) {
        cache.delete(chave);
        cache.set(chave, guardado);
        return guardado.value.map((item) => ({ ...item }));
      }
      if (guardado) cache.delete(chave);

      const executar = async () => {
        const espera = minIntervalMs - (now() - ultimoInicio);
        if (espera > 0) await wait(espera);
        ultimoInicio = now();
        const url = new URL(endpoint);
        url.searchParams.set("format", "jsonv2");
        url.searchParams.set("q", q);
        url.searchParams.set("limit", "6");
        url.searchParams.set("addressdetails", "1");
        let resposta: Response;
        try {
          resposta = await fetchImpl(url, {
            method: "GET",
            headers: { "Accept": "application/json", "User-Agent": userAgent },
            signal: AbortSignal.timeout(timeoutMs),
          });
        } catch (erro) {
          throw new GeocodificadorError("provedor_indisponivel",
            erro instanceof Error && erro.name === "TimeoutError"
              ? "A busca geográfica excedeu o tempo limite."
              : "Não foi possível consultar o serviço geográfico.");
        }
        if (resposta.status === 429) {
          throw new GeocodificadorError("provedor_limite", "O serviço geográfico limitou as consultas. Tente novamente mais tarde.");
        }
        if (!resposta.ok) {
          throw new GeocodificadorError("provedor_indisponivel", "O serviço geográfico está indisponível no momento.");
        }
        let itens: unknown;
        try { itens = await resposta.json(); } catch {
          throw new GeocodificadorError("resposta_invalida", "O serviço geográfico retornou uma resposta inválida.");
        }
        if (!Array.isArray(itens)) {
          throw new GeocodificadorError("resposta_invalida", "O serviço geográfico retornou uma resposta inválida.");
        }
        const normalizados = itens.slice(0, 6)
          .map((item) => normalizarItem(item as NominatimItem))
          .filter((item): item is ResultadoGeocodificacao => item !== null);
        const valor = normalizados.map((item) => ({ ...item }));
        if (cacheTtlMs > 0) {
          cache.set(chave, {
            expiresAt: now() + cacheTtlMs,
            value: valor.map((item) => ({ ...item })),
          });
          while (cache.size > maxCacheEntries) cache.delete(cache.keys().next().value!);
        }
        return valor.map((item) => ({ ...item }));
      };

      const trabalho = fila.then(executar);
      fila = trabalho.then(() => undefined, () => undefined);
      return trabalho;
    },
  };
}

export const geocodificadorNominatim = criarGeocodificadorNominatim();
