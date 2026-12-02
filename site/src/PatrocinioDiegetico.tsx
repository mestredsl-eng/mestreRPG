/**
 * Patrocínio diegético: marcas que existem no universo da campanha.
 * A foto externa é a embalagem brasileira; o SVG local funciona como
 * reserva e pode ser substituído manualmente sem mexer neste componente.
 */
const patrocinadorEmDestaque = {
  id: "marlboro",
  nome: "Marlboro",
  imagem: "https://imgprd.martinsatacado.com.br/catalogoimg/43100/01_43100_01.jpg?v=161220242814%3Bims%3D1000x",
  imagemReserva: "/patrocinios/marlboro.svg",
  alt: "Embalagem Marlboro Red com advertência sanitária brasileira",
};

export default function PatrocinioDiegetico() {
  return (
    <aside className="patrocinio-diegetico" aria-label="Patrocínio no mundo do jogo">
      <div className="patrocinio-diegetico__texto">
        <span>Patrocínio no mundo do jogo</span>
        <strong>{patrocinadorEmDestaque.nome}</strong>
        <small>Marca presente na ambientação desta Internet</small>
      </div>
      <img
        src={patrocinadorEmDestaque.imagem}
        alt={patrocinadorEmDestaque.alt}
        loading="lazy"
        decoding="async"
        onError={(evento) => {
          const imagem = evento.currentTarget;
          if (imagem.dataset.reserva !== "1") {
            imagem.dataset.reserva = "1";
            imagem.src = patrocinadorEmDestaque.imagemReserva;
          }
        }}
      />
    </aside>
  );
}
