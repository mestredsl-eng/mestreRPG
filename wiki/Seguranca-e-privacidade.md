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

## Fontes

- [Hierarquia de contas](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/hierarquia-contas.md)
- [Guia operacional](https://github.com/mestredsl-eng/mestreRPG/blob/main/docs/GUIA-OPERACAO.md)
- [Changelog](https://github.com/mestredsl-eng/mestreRPG/blob/main/CHANGELOG.md)