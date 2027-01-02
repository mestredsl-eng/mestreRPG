-- POL-2B: despacho público com equipe, reservas de agentes e recursos reais.
CREATE TABLE public_police_dispatches (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  organ_id TEXT REFERENCES public_organs(id) ON DELETE SET NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('incidente','emergencia')),
  source_id TEXT NOT NULL,
  occurrence_type TEXT NOT NULL,
  mission TEXT NOT NULL,
  place_id TEXT NOT NULL,
  priority INTEGER CHECK (priority IS NULL OR (priority >= 1 AND priority <= 100)),
  status TEXT NOT NULL DEFAULT 'pendente'
    CHECK (status IN ('pendente','despachado','em_transito','em_cena','cancelado','concluido')),
  motivo_pendente TEXT,
  aberto_mundo_ms INTEGER NOT NULL,
  despachado_mundo_ms INTEGER,
  chegada_mundo_ms INTEGER,
  data TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX public_police_dispatch_source_unique_idx
  ON public_police_dispatches(campaign_id, source_type, source_id, mission);
--> statement-breakpoint
CREATE INDEX public_police_dispatch_status_priority_idx
  ON public_police_dispatches(campaign_id, status, priority, aberto_mundo_ms, id);
--> statement-breakpoint
CREATE INDEX public_police_dispatch_organ_status_idx
  ON public_police_dispatches(campaign_id, organ_id, status);
--> statement-breakpoint

CREATE TABLE public_police_dispatch_members (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  dispatch_id TEXT NOT NULL REFERENCES public_police_dispatches(id) ON DELETE CASCADE,
  organ_id TEXT NOT NULL REFERENCES public_organs(id) ON DELETE CASCADE,
  org_member_id TEXT NOT NULL REFERENCES org_members(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  origem_place_id TEXT,
  place_ids TEXT NOT NULL DEFAULT '[]',
  route_ids TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'reservado'
    CHECK (status IN ('reservado','em_transito','em_cena','liberado','cancelado')),
  data TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX public_police_dispatch_member_unique_idx
  ON public_police_dispatch_members(dispatch_id, org_member_id);
--> statement-breakpoint
CREATE UNIQUE INDEX public_police_dispatch_member_active_idx
  ON public_police_dispatch_members(campaign_id, org_member_id)
  WHERE status IN ('reservado','em_transito','em_cena');
--> statement-breakpoint
CREATE INDEX public_police_dispatch_member_dispatch_idx
  ON public_police_dispatch_members(campaign_id, dispatch_id, status);
--> statement-breakpoint
CREATE INDEX public_police_dispatch_member_character_idx
  ON public_police_dispatch_members(campaign_id, character_id, status);
--> statement-breakpoint

CREATE TABLE public_police_dispatch_resources (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  dispatch_id TEXT NOT NULL REFERENCES public_police_dispatches(id) ON DELETE CASCADE,
  organ_resource_id TEXT NOT NULL REFERENCES public_organ_resources(id) ON DELETE CASCADE,
  resource_type TEXT NOT NULL CHECK (resource_type IN ('veiculo','equipamento','inventario')),
  resource_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'reservado'
    CHECK (status IN ('reservado','liberado','cancelado')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX public_police_dispatch_resource_unique_idx
  ON public_police_dispatch_resources(dispatch_id, organ_resource_id);
--> statement-breakpoint
CREATE UNIQUE INDEX public_police_dispatch_resource_active_idx
  ON public_police_dispatch_resources(campaign_id, resource_type, resource_id)
  WHERE status = 'reservado';
--> statement-breakpoint
CREATE INDEX public_police_dispatch_resource_dispatch_idx
  ON public_police_dispatch_resources(campaign_id, dispatch_id, status);
