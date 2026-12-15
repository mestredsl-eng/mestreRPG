-- Registra a entrega v1.1.3 na Central de Novidades.
-- O ID estável + INSERT OR IGNORE tornam o seed seguro para reexecução.
INSERT OR IGNORE INTO novidades (
  id, titulo, resumo, conteudo, versao, categoria, estado,
  publicado_em, autor_id, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-000000000114',
  'Mestre RPG 1.1.3 — Mundo vivo: economia, Estado, justiça e serviços',
  'A maior expansão de mundo simulado da plataforma: agendamentos e comércio (bookings, produção, varejo, veículos), corridas por aplicativo com motorista-jogador, emergências e defesa civil, justiça com processos e prisões, legislação e diário oficial, licenças com gate de operação, bancos com empréstimos, eleições com voto secreto e apuração, educação com certificados, segurança com incidentes rateados, transporte de cargas, saúde com prontuário sigiloso ligado a emergências, e zoneamento territorial estruturado — tudo no ledger e nos eventos civis existentes, sem livro paralelo.',
  'A versão 1.1.3 transforma a campanha em uma sociedade simulada (issue #411, migrações 0069–0092). Sobre a base territorial e fiscal já entregue, entram: agendamentos com recursos do mundo (bookings F1), produção e varejo (BC/E1), veículos e locação (D1), corridas por aplicativo com motorista NPC ou jogador — incluindo modo presença, taxa de cancelamento e vínculo a empresa (F9g-1/2/3); emergências despachadas por NPC com resolução no relógio e rateio de custo fail-soft (C-V2); saúde com prontuário sigiloso reutilizando bookings e dados restritos, com ponte automática de chamadas de emergência médicas para registro clínico (C-V1); justiça com casos, audiências e partes (C-J1); legislação com leis vigentes e diário oficial de publicações (C-L1/D1); licenças de funcionamento com ciclo de aprovação e gate de operação por lei vigente (C-L2/C-L2b); bancos com empréstimos, parcelas e juros no relógio de mundo (C-B1); eleições com candidaturas, voto secreto, apuração e registro no diário (C-E1); educação com cursos, matrículas cobradas no ledger, conclusão no relógio e certificados (C-ED1); segurança com incidentes, despacho de guarda e rateio erário→chamador→operadora (C-S1); defesa civil com desastres, fundo de emergência, doações, verbas e resposta em massa (C-DC1); transporte de cargas com fretes e rotas (C-T2); sistema prisional com unidades, detidos e benefícios no ciclo do relógio (C-P1); e zoneamento territorial estruturado por regras de uso/altura/lotes (C-Z1). Todas as mutações são idempotentes por requestId, auditadas, publicadas como eventos civis sanitizados por papel e cobertas pelo restore completo.',
  '1.1.3',
  'novidade',
  'publicada',
  CAST(strftime('%s','now') AS INTEGER) * 1000,
  NULL,
  CAST(strftime('%s','now') AS INTEGER) * 1000,
  CAST(strftime('%s','now') AS INTEGER) * 1000
);
