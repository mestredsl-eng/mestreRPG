-- POL-2A: escalas explícitas, jurisdição policial, regras de despacho e recursos reais.
CREATE TABLE public_organ_jurisdictions (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  organ_id TEXT NOT NULL REFERENCES public_organs(id) ON DELETE CASCADE,
  territory_id TEXT NOT NULL REFERENCES territories(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'ativo',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX public_organ_jurisdiction_unique_idx ON public_organ_jurisdictions(campaign_id, organ_id, territory_id);
--> statement-breakpoint
CREATE INDEX public_organ_jurisdiction_territory_idx ON public_organ_jurisdictions(campaign_id, territory_id, status);
--> statement-breakpoint

CREATE TABLE public_organ_shifts (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  organ_id TEXT NOT NULL REFERENCES public_organs(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  dias_semana TEXT NOT NULL DEFAULT '[]',
  inicio_minuto INTEGER NOT NULL CHECK (inicio_minuto >= 0 AND inicio_minuto < 1440),
  fim_minuto INTEGER NOT NULL CHECK (fim_minuto >= 0 AND fim_minuto < 1440),
  status TEXT NOT NULL DEFAULT 'ativo',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  request_id TEXT NOT NULL,
  request_payload_hash TEXT NOT NULL,
  CHECK (inicio_minuto != fim_minuto)
);
--> statement-breakpoint
CREATE INDEX public_organ_shifts_active_idx ON public_organ_shifts(campaign_id, organ_id, status);
--> statement-breakpoint
CREATE UNIQUE INDEX public_organ_shifts_request_unique_idx ON public_organ_shifts(campaign_id, organ_id, request_id);
--> statement-breakpoint

CREATE TABLE public_organ_shift_members (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  shift_id TEXT NOT NULL REFERENCES public_organ_shifts(id) ON DELETE CASCADE,
  org_member_id TEXT NOT NULL REFERENCES org_members(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'ativo',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX public_organ_shift_member_unique_idx ON public_organ_shift_members(campaign_id, shift_id, org_member_id);
--> statement-breakpoint
CREATE INDEX public_organ_shift_member_active_idx ON public_organ_shift_members(campaign_id, org_member_id, status);
--> statement-breakpoint

CREATE TABLE public_organ_shift_exceptions (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  organ_id TEXT NOT NULL REFERENCES public_organs(id) ON DELETE CASCADE,
  org_member_id TEXT NOT NULL REFERENCES org_members(id) ON DELETE CASCADE,
  inicio_mundo_ms INTEGER NOT NULL,
  fim_mundo_ms INTEGER NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('afastamento','indisponivel')),
  motivo TEXT,
  status TEXT NOT NULL DEFAULT 'ativo',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK (inicio_mundo_ms < fim_mundo_ms)
);
--> statement-breakpoint
CREATE INDEX public_organ_shift_exception_member_idx ON public_organ_shift_exceptions(campaign_id, organ_id, org_member_id, status, inicio_mundo_ms, fim_mundo_ms);
--> statement-breakpoint
CREATE INDEX public_organ_shift_exception_range_idx ON public_organ_shift_exceptions(campaign_id, organ_id, status, inicio_mundo_ms, fim_mundo_ms);
--> statement-breakpoint

CREATE TABLE public_organ_dispatch_rules (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  organ_id TEXT NOT NULL REFERENCES public_organs(id) ON DELETE CASCADE,
  occurrence_type TEXT NOT NULL,
  mission TEXT NOT NULL DEFAULT 'resposta_inicial',
  required_cargos TEXT NOT NULL DEFAULT '[]',
  required_vehicle_kinds TEXT NOT NULL DEFAULT '[]',
  required_equipment_kinds TEXT NOT NULL DEFAULT '[]',
  allowed_transport_modes TEXT NOT NULL DEFAULT '[]',
  priority_base INTEGER NOT NULL DEFAULT 50 CHECK (priority_base >= 1 AND priority_base <= 100),
  status TEXT NOT NULL DEFAULT 'ativo',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX public_organ_dispatch_rule_unique_idx ON public_organ_dispatch_rules(campaign_id, organ_id, occurrence_type, mission);
--> statement-breakpoint
CREATE INDEX public_organ_dispatch_rule_active_idx ON public_organ_dispatch_rules(campaign_id, occurrence_type, status);
--> statement-breakpoint

CREATE TABLE public_organ_resources (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  organ_id TEXT NOT NULL REFERENCES public_organs(id) ON DELETE CASCADE,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('veiculo','equipamento','inventario')),
  resource_id TEXT NOT NULL,
  assigned_org_member_id TEXT REFERENCES org_members(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'disponivel',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX public_organ_resource_unique_idx ON public_organ_resources(campaign_id, resource_type, resource_id);
--> statement-breakpoint
CREATE INDEX public_organ_resource_available_idx ON public_organ_resources(campaign_id, organ_id, status, resource_type);
