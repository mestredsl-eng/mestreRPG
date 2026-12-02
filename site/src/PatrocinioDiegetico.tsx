/**
 * Patrocínio diegético: marcas que existem no universo da campanha.
 * Os arquivos ficam em site/public/patrocinios/ e podem ser substituídos
 * manualmente sem alterar o componente ou a lógica financeira de patrocínios.
 */
const patrocinadorEmDestaque = {
  id: "marlboro",
  nome: "Marlboro",
  imagem: "/patrocinios/marlboro.svg",
  alt: "Marlboro",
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
      />
    </aside>
  );
}
