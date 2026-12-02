/**
 * Marcas patrocinadoras do mundo da campanha.
 * Os ativos locais são reservas; as fotos oficiais são carregadas por HTTPS.
 * A marca de tabaco fica fora da publicidade digital e pode existir
 * apenas como objeto/menção neutra no cenário, sem promoção.
 */
const patrocinadores = [
  {
    id: "coca-cola",
    nome: "Coca-Cola",
    imagem: "https://www.coca-cola.com/content/dam/onexp/ch/fr/brands/coca-cola/new-packshots-december-2024/transparent_background_cco_pet.png",
    reserva: "/patrocinios/coca-cola.svg",
    alt: "Garrafa Coca-Cola Original Taste",
  },
  {
    id: "red-bull",
    nome: "Red Bull",
    imagem: "https://www.redbull.com/energydrink/v1/resources/storyblok/images/f/287059/2094x2149/48f9749911/product-sales-large-white-background.png",
    reserva: "/patrocinios/red-bull.svg",
    alt: "Lata Red Bull Energy Drink",
  },
];

export default function PatrocinioDiegetico() {
  return (
    <section className="patrocinio-diegetico" aria-label="Marcas patrocinadoras no mundo do jogo">
      <div className="patrocinio-diegetico__cabecalho">
        <span>Marcas no mundo da campanha</span>
        <small>Patrocinadores e parceiros deste universo</small>
      </div>
      <div className="patrocinio-diegetico__grade">
        {patrocinadores.map((patrocinador) => (
          <article className="patrocinio-diegetico__marca" key={patrocinador.id}>
            <strong>{patrocinador.nome}</strong>
            <img
              src={patrocinador.imagem}
              alt={patrocinador.alt}
              loading="lazy"
              decoding="async"
              onError={(evento) => {
                const imagem = evento.currentTarget;
                if (imagem.dataset.reserva !== "1") {
                  imagem.dataset.reserva = "1";
                  imagem.src = patrocinador.reserva;
                }
              }}
            />
          </article>
        ))}
      </div>
    </section>
  );
}
