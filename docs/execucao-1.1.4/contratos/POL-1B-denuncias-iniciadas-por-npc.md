# Contrato — POL-1B: denúncia iniciada por NPC

Target release: v1.1.4  
Refs #522, #286, #551, #553, #562

## Objetivo
Permitir que NPCs que percebam legitimamente uma ocorrência acionem o domínio de denúncias existente. A denúncia representa relato/conhecimento do NPC, nunca fato comprovado.

## Reuso obrigatório
- Serviço `registrarDenunciaNaTx` e domínio de denúncias da #562.
- `entidadesVisiveisNaTx`, `npc_memoria` e simulação orçamentada N-VIVO.
- Gate de telefone físico do Acervo compartilhado com o C-V2/911.
- Incidentes de segurança e eventos civis existentes; sem canal, tabela ou motor de ocorrências paralelo.

## Implementado nesta fatia

1. No tick orçamentado, consulta limitada de incidentes públicos ativos no lugar atual do NPC. Não varre campanha, audit log, ocorrências restritas nem outros lugares.
2. Confirma que o NPC continua ativo, vivo e fisicamente no local que percebeu.
3. Persiste memória individual da fonte pública `security_incident` pelo mecanismo `npc_memoria`, com canal `presenciou` e deduplicação do banco.
4. Para ocorrências moderadas/graves, um NPC livre para agir e com telefone físico elegível pode enviar uma denúncia anônima via `registrarDenunciaNaTx`. Relato limitado ao tipo/local/gravidade percebidos; nenhum suposto autor ou identidade de vítima é incluído.
5. O registro mantém `origem_tipo='npc'`, `status='recebida'`, requestId estável e anti-flood já existente. Evento civil usa a projeção sanitizada da #562; o Mestre conserva a identidade na tabela de denúncias.
6. Sem telefone, o NPC adquire memória, mas não inventa canal de comunicação. Se receber telefone enquanto o incidente continuar ativo e for elegível para agir, pode relatar a memória vigente.
7. A decisão de denúncia só substitui uma ação ociosa: necessidades críticas, deslocamento ou trabalho têm prioridade. Toda a operação compartilha o savepoint/tx do tick.
8. Gate de telefone foi extraído para `celularPresenteNaTx` em `lib/emergencia.ts`; C-V2/911 e POL-1B reutilizam a mesma regra de posse física do Acervo.

## Limitações ainda abertas — não declarar POL-1B completo

- O modelo atual não oferece atributos canônicos de medo, confiança na polícia ou risco de retaliação. Não foram criados campos paralelos nem inferidos valores a partir de texto livre de personalidade.
- Esta primeira via usa apenas telefone físico. Denúncia presencial, por estabelecimento ou por testemunha ainda exige canal já representado e uma fatia própria.
- O primeiro gatilho observa um incidente público ativo no local exato; não interpreta autoria, identidade de envolvidos, suspeitas ou fatos secretos. Incidente leve gera memória, mas não denúncia automática.
- O primeiro corte cobre testemunha presente; vítima incapacitada e descoberta/investigação sem presença física precisam de evidência/canal explícitos numa próxima fatia.
- Não há despacho nem resposta policial nesta PR. Isso continua em POL-2, reutilizando C-V2/911 e o domínio de segurança.

## Homologação adicionada
`teste-522-pol-1b.mjs` usa banco SQLite temporário e cobre:
- testemunha com telefone denuncia;
- testemunha sem telefone memoriza e pode denunciar quando recebe aparelho;
- NPC em outro local não recebe memória nem denuncia;
- anonimato, status recebida e conteúdo limitado;
- anti-flood impede nova denúncia na mesma janela, mas preserva memória do novo incidente;
- evento civil não projeta a identidade do NPC.

## Gates
A PR permanece Draft até CI integral no HEAD exato e revisão independente. Não integrar com base apenas em teste local ou contrato. Sem alterações em bancos reais.
