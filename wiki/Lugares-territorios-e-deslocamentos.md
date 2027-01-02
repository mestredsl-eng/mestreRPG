# Lugares, territórios e deslocamentos

A camada territorial representa locais do mundo da campanha e relações entre eles. O changelog da versão 1.1.3 registra `world_places` com tipos de lugar, arquivamento e rejeição de escrita em lugares arquivados.

## Lugares

Os lugares podem possuir um tipo e pertencer ao contexto territorial da campanha. O diretório pode ser consultado por telas e outros domínios, como deslocamentos, imóveis, serviços e atividades econômicas.

## Deslocamentos

O histórico registra solicitações de viagem (`travel_requests`) e eventos civis próprios. O deslocamento não deve ser tratado como simples alteração de coordenadas: solicitações e estados são registros de domínio.

## Cuidados

- Lugares arquivados não devem aceitar novas operações de escrita.
- Uma referência territorial precisa pertencer ao contexto correto da campanha.
- Não invente coordenadas, polígonos, endereços ou instalações ausentes nos dados reais.
- A disponibilidade de rotas e visualização cartográfica depende dos dados cadastrados e das funcionalidades da versão.

## Territórios e lugares

A tela **Território** apresenta uma árvore hierárquica. Mestre pode criar um território raiz ou filho, editar nome, slug, tipo, território pai, regra de uso do solo e observações urbanísticas. Jogadores e espectadores consultam a estrutura em modo somente leitura. Antes de excluir um território, a confirmação informa o impacto: filhos diretos podem se tornar raízes e órgãos podem perder a sede; a operação fica registrada no histórico civil.

Os lugares do mundo são registros separados dos territórios. O Mestre pode criar, editar e arquivar lugares; o arquivo impede novas escritas para um lugar arquivado. A listagem e a leitura são compartilhadas com membros autorizados, mas dados administrativos continuam restritos ao Mestre. Imagens, mapas e serviços vinculados a um lugar dependem de arquivos e permissões válidos.

## Caminhos e deslocamentos

O diretório de caminhos registra rotas físicas entre lugares. O personagem solicita um deslocamento para um destino cadastrado; as etapas seguintes podem exigir decisão do Mestre, condução ou vínculo de veículo. Um lugar arquivado ou inexistente não deve ser usado como novo destino. O histórico do deslocamento e os eventos do mundo são mantidos pelo servidor.

## Residência e geocodificação

O mapa da cena permite consultar a residência do personagem e, quando autorizado, definir ou remover o vínculo. A busca de endereço usa geocodificação; também é possível selecionar um ponto de referência da malha territorial. Resultado de geocodificação é uma sugestão de coordenada e deve ser conferido pelo Mestre antes de salvar. Não invente coordenadas para locais sem referência.

Consulte [Mundo, territórios e NPCs](https://github.com/mestredsl-eng/mestreRPG/wiki/Mundo-territorios-e-NPCs), [Transportes, veículos, corridas e fretes](https://github.com/mestredsl-eng/mestreRPG/wiki/Transportes-veiculos-corridas-e-fretes) e [Imóveis, zoneamento e licenças](https://github.com/mestredsl-eng/mestreRPG/wiki/Imoveis-zoneamento-e-licencas).

## Fonte

[Changelog — NAV e lugares tipados](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)
