# Segurança e privacidade

A autorização é responsabilidade do backend. Ocultar um botão na interface não substitui a validação da operação no servidor.

## Princípios

- Cada operação deve validar a conta, o papel e o escopo correto.
- Dados privados de campanha exigem membership ativo.
- Conteúdo com audiência restrita deve falhar de forma fechada quando a visibilidade não puder ser determinada.
- Convites não podem conceder privilégios administrativos.
- Dados de campanha, banco, tokens, senhas e segredos locais não devem ser publicados na Wiki.

## Sessões e comunicação

O README documenta sessões persistentes com cookie `httpOnly` e Socket.IO autenticado. A configuração de origem, rate limiting e headers de segurança está descrita no histórico técnico.

## Segredos

Não versione `configuracao/local.json`, tokens, credenciais ou bancos reais. Use `.env.example` apenas como modelo; nunca publique valores secretos.

## Exposição externa

Ao publicar o servidor via proxy ou túnel, configure corretamente domínio e número de proxies confiáveis. Um valor errado de `proxyHops` pode comprometer a detecção de IP/HTTPS e o rate limit.

## Papéis e escopos

**ADMIN** é um papel global de instalação; **GM** pertence ao escopo de guilda; **MESTRE**, **JOGADOR** e **ESPECTADOR** pertencem ao vínculo com uma campanha. Não trate esses papéis como equivalentes. Uma conta só acessa dados privados quando tem membership ativo na campanha correta e a permissão necessária para a operação.

## Regras para dados sensíveis

- Dados de ficha são projetados por campo conforme visibilidade e permissão de edição.
- Fichas de NPC só são exibidas aos jogadores quando o Mestre as aprova e revela; mesmo assim, apenas campos públicos são projetados.
- Prontuário, folha e outros dados com self-scope não devem ser expostos a participantes diferentes do titular ou às pessoas explicitamente autorizadas.
- Arquivos pendentes/rejeitados e anotações privadas não devem ser compartilhados por links sem validação de ACL.
- Eventos Socket.IO são autenticados e limitados à campanha, sala e destinatário autorizado.

## Como revisar uma suspeita de acesso

Confirme a conta, o membership, o papel de campanha, a configuração global do recurso e a permissão individual. Depois confira a resposta da API e os logs de auditoria disponíveis. Ocultar um botão não é controle de segurança: o backend deve rejeitar a operação não autorizada. Consulte [Contas, papéis e permissões](https://github.com/mestredsl-eng/mestreRPG/wiki/Contas-papeis-e-permissoes), [Diário, arquivos e histórico](https://github.com/mestredsl-eng/mestreRPG/wiki/Diario-arquivos-e-historico) e [Saúde, emergências e segurança](https://github.com/mestredsl-eng/mestreRPG/wiki/Saude-emergencias-e-seguranca).

## Fontes

- [Hierarquia de contas](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/hierarquia-contas.md)
- [Guia operacional](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/GUIA-OPERACAO.md)
- [Changelog](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)