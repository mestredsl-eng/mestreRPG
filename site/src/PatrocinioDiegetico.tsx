/**
 * Marcas patrocinadoras do mundo da campanha.
 * Ativos 100% locais em /patrocinios/ — zero hotlink externo (ordem
 * do Dono): a UI funciona offline e não depende de CDN de terceiros.
 * A marca de tabaco fica fora da publicidade digital e pode existir
 * apenas como objeto/menção neutra no cenário, sem promoção.
 */
const patrocinadores = [
  {
    id: "coca-cola",
    nome: "Coca-Cola",
    imagem: "/patrocinios/coca-cola.svg",
    reserva: "/patrocinios/coca-cola.svg",
    alt: "Garrafa Coca-Cola Original Taste",
  },
  {
    id: "red-bull",
    nome: "Red Bull",
    imagem: "/patrocinios/red-bull.svg",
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
