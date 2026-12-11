-- The stage-1 transition trigger still referenced legacy columns (ended_at,
-- median_speed_kmh, quality_status) that no longer exist on traffic_passages,
-- so every passage insert failed with 42703. Keep only the received_at stamp.
-- Stage 2 (finalize_lean_telemetry_schema) still drops this trigger later.
CREATE OR REPLACE FUNCTION public.fill_lean_passage_transition()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.received_at := coalesce(OLD.received_at, NEW.received_at, now());
  ELSE
    NEW.received_at := coalesce(NEW.received_at, now());
  END IF;
  RETURN NEW;
END $function$;
