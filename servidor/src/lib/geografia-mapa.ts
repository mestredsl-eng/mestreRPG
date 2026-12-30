export interface ReferenciaImagemGeograficaProjetada {
  sourcePageUrl: string | null;
  author: string | null;
  license: string | null;
  licenseUrl: string | null;
}

export interface GeografiaLugarMapaProjetada {
  lat: number;
  lon: number;
  provider: string | null;
  precision: string | null;
  retrievedAt: string | null;
  accuracyMeters: number | null;
  city: string | null;
  country: string | null;
  catalogCity: string | null;
  displayName: string | null;
  osmType: string | null;
  osmId: string | null;
  attribution: string;
  imageFileId: string | null;
  imagemReferencia: ReferenciaImagemGeograficaProjetada | null;
}

function registro(valor: unknown): Record<string, unknown> | null {
  return valor && typeof valor === "object" && !Array.isArray(valor)
    ? valor as Record<string, unknown>
    : null;
}

function texto(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim().length > 0
    ? valor.trim().slice(0, 500)
    : null;
}

function urlHttps(valor: unknown, dominio: string): string | null {
  const candidato = texto(valor);
  if (!candidato) return null;
  try {
    const url = new URL(candidato);
    return url.protocol === "https:" && url.hostname === dominio ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Projeta somente os campos geográficos e de atribuição necessários ao Atlas.
 * A fonte completa continua em world_places.data e não é devolvida em bloco.
 */
export function projetarGeografiaMapa(dataBruta: unknown): GeografiaLugarMapaProjetada | null {
  const data = registro(dataBruta);
  const geo = registro(data?.geografia);
  if (!geo) return null;

  const lat = geo.lat;
  const lon = geo.lon;
  if (typeof lat !== "number" || !Number.isFinite(lat) || lat < -90 || lat > 90
      || typeof lon !== "number" || !Number.isFinite(lon) || lon < -180 || lon > 180) {
    return null;
  }

  const referencia = registro(data?.imagemReferencia);
  const imagemReferencia = referencia ? {
    sourcePageUrl: urlHttps(referencia.sourcePageUrl, "commons.wikimedia.org"),
    author: texto(referencia.author),
    license: texto(referencia.license),
    licenseUrl: urlHttps(referencia.licenseUrl, "creativecommons.org"),
  } : null;

  return {
    lat,
    lon,
    provider: texto(geo.provider),
    precision: texto(geo.precision),
    retrievedAt: texto(geo.retrievedAt),
    accuracyMeters: typeof geo.accuracyMeters === "number" && Number.isFinite(geo.accuracyMeters) && geo.accuracyMeters >= 0
      ? geo.accuracyMeters : null,
    city: texto(geo.city),
    country: texto(geo.country),
    catalogCity: texto(geo.catalogCity),
    displayName: texto(geo.displayName),
    osmType: texto(geo.osmType),
    osmId: texto(geo.osmId),
    attribution: "© OpenStreetMap contributors · ODbL",
    imageFileId: texto(data?.imagemCenaFileId),
    imagemReferencia,
  };
}
