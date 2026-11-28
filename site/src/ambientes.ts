/**
 * Fotografias de ambientação do Mestre RPG.
 *
 * As imagens são servidas pelo CDN oficial do Pexels e podem ser usadas
 * em projetos comerciais e modificadas sob a Licença Pexels. Créditos e
 * links individuais ficam em docs/CREDITOS-IMAGENS-AMBIENTACAO.md.
 *
 * A escolha por campanha é determinística: a mesma campanha mantém sua
 * capa entre recargas, sem persistir preferências nem alterar os dados.
 */
export interface AmbienteVisual {
  id: string;
  titulo: string;
  imagem: string;
  posicao: string;
  autor: string;
  pagina: string;
}

export const AMBIENTES_CAMPANHA: readonly AmbienteVisual[] = [
  {
    id: "rua-na-neblina",
    titulo: "Rua na neblina",
    imagem: "https://images.pexels.com/photos/16154272/pexels-photo-16154272/free-photo-of-fog-over-street-at-night.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 55%",
    autor: "Elina Volkova",
    pagina: "https://www.pexels.com/photo/fog-over-street-at-night-16154272/",
  },
  {
    id: "beco-noturno",
    titulo: "Beco noturno",
    imagem: "https://images.pexels.com/photos/22880023/pexels-photo-22880023/free-photo-of-a-dark-narrow-alley-in-a-city-at-night.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 55%",
    autor: "Burak Argun",
    pagina: "https://www.pexels.com/photo/a-dark-narrow-alley-in-a-city-at-night-22880023/",
  },
  {
    id: "hospital-abandonado",
    titulo: "Hospital abandonado",
    imagem: "https://images.pexels.com/photos/4863123/pexels-photo-4863123.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 52%",
    autor: "Jack Gittoes",
    pagina: "https://www.pexels.com/photo/hallway-in-abandoned-hospital-4863123/",
  },
  {
    id: "igreja-abandonada",
    titulo: "Igreja abandonada",
    imagem: "https://images.pexels.com/photos/20272755/pexels-photo-20272755/free-photo-of-abandoned-church-hall.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 48%",
    autor: "Sonny Vermeer",
    pagina: "https://www.pexels.com/photo/abandoned-church-hall-20272755/",
  },
  {
    id: "floresta-nevoa",
    titulo: "Floresta na neblina",
    imagem: "https://images.pexels.com/photos/37127518/pexels-photo-37127518/free-photo-of-misty-forest-of-tall-evergreen-trees-in-fog.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 55%",
    autor: "eberhard grossgasteiger",
    pagina: "https://www.pexels.com/photo/misty-forest-of-tall-evergreen-trees-in-fog-37127518/",
  },
  {
    id: "catedral-noturna",
    titulo: "Catedral à noite",
    imagem: "https://images.pexels.com/photos/29494246/pexels-photo-29494246/free-photo-of-gothic-revival-church-architecture-at-night.jpeg?auto=compress&dpr=1&h=750&w=1260",
    posicao: "50% 52%",
    autor: "Liana Laur",
    pagina: "https://www.pexels.com/photo/gothic-revival-church-architecture-at-night-29494246/",
  },
] as const;

export const AMBIENTE_LOGIN = AMBIENTES_CAMPANHA[0]!;

/** Associa uma capa estável à campanha sem usar Math.random(). */
export function ambienteDeCampanha(campanhaId: string): AmbienteVisual {
  let hash = 2166136261;
  for (let i = 0; i < campanhaId.length; i += 1) {
    hash ^= campanhaId.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return AMBIENTES_CAMPANHA[hash % AMBIENTES_CAMPANHA.length]!;
}
