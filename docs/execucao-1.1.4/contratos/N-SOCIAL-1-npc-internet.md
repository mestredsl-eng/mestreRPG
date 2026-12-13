# Contrato de execução — feat(internet): N-SOCIAL-1 — NPCs acompanham notícias e interagem na Internet

Este arquivo abre a frente de trabalho e fixa os limites de domínio. **Não é implementação funcional nem autorização para inventar regras.** O agente implementador deve atualizar este contrato somente quando a auditoria de código confirmar necessidade, mantendo os critérios de aceite e acrescentando evidências de testes.

Permitir que NPCs acompanhem acontecimentos públicos e ajam na Internet diegética, com conhecimento limitado ao que leram, viram ou receberam legitimamente.

## Reuso obrigatório
`internet-npc.ts`, `npc-pautas.ts`, publicações/fontes, perfis públicos, mensagens/contatos e gate de competência + dispositivo físico já existente. NPC não recebe conta, senha, credencial ou sessão humana.

## Escopo desta PR
1. Mapear fluxos já existentes de pauta/publicação NPC e identificar lacunas de leitura, reação, comentário e acompanhamento.
2. Permitir seleção limitada de notícias/publicações elegíveis conforme acesso, profissão e conhecimento do NPC.
3. Persistir leitura/ciência e reações autorizadas com referência à fonte; evitar conhecimento global.
4. Permitir resposta/publicação somente pelo serviço tipado interno e gates existentes; não simular um usuário humano.
5. Integrar ao ciclo orçamentado N-VIVO-2 por eventos/ações limitadas, com teto de processamento e idempotência.

## Fora de escopo
Não chamar a Internet real, não criar sessões/contas de NPC, não publicar sem fonte verificável, não expor conteúdo privado ou segredo sobrenatural.

## Aceite
- NPC só reage a conteúdo acessível e efetivamente conhecido.
- Publicação tem autoria diegética e fonte válida; retry não duplica.
- Jogador não enxerga memória/atividade privada de NPC.
- Gate de competência e aparelho continua obrigatório para acesso de personagem à Internet.
- Testes positivos/negativos de autoria, visibilidade, orçamento, campanha, replay e sigilo.

**Responsáveis por função:** PAI implementa; FILHO homologa fluxos sociais; INTER audita privacidade/onisciência; TG valida o uso dos serviços atuais.
