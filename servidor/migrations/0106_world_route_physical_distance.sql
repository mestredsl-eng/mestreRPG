-- Distância física medida pelo Mestre (metros).
-- NULL significa desconhecida: nunca derivar quilômetros de coordenadas de desenho.
ALTER TABLE world_routes ADD COLUMN distancia_metros INTEGER;
