-- Disponibilités : troisième état « pas sûr » (maybe) entre dispo et indispo.
ALTER TABLE public.availability_slots DROP CONSTRAINT IF EXISTS availability_slots_status_check;
ALTER TABLE public.availability_slots ADD CONSTRAINT availability_slots_status_check
  CHECK (status IN ('available', 'maybe', 'unavailable'));

-- Dispos des personnes sur un créneau : heures « dispo », « pas sûr » et « indispo » sur la durée
CREATE OR REPLACE FUNCTION public.event_availability(p_org uuid, p_from timestamptz, p_to timestamptz, p_users uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT public.is_org_member(p_org) THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
  IF p_to <= p_from OR p_to - p_from > interval '3 days' THEN RAISE EXCEPTION 'invalid_range'; END IF;
  IF coalesce(cardinality(p_users), 0) > 150 THEN RAISE EXCEPTION 'too_many_users'; END IF;
  RETURN coalesce((
    WITH hrs AS (SELECT generate_series(date_trunc('hour', p_from), p_to - interval '1 second', interval '1 hour') AS h),
    who AS (SELECT DISTINCT u FROM unnest(p_users) u WHERE public.can_view_availability(p_org, u)),
    agg AS (
      SELECT who.u,
             count(*) FILTER (WHERE a.status = 'available')   AS available,
             count(*) FILTER (WHERE a.status = 'maybe')       AS maybe,
             count(*) FILTER (WHERE a.status = 'unavailable') AS unavailable
        FROM who
        LEFT JOIN public.availability_slots a
          ON a.org_id = p_org AND a.user_id = who.u AND a.slot_start IN (SELECT h FROM hrs)
       GROUP BY who.u)
    SELECT jsonb_agg(jsonb_build_object('user_id', agg.u, 'total', (SELECT count(*) FROM hrs),
      'available', agg.available, 'maybe', agg.maybe, 'unavailable', agg.unavailable))
    FROM agg), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.event_availability(uuid, timestamptz, timestamptz, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_availability(uuid, timestamptz, timestamptz, uuid[]) TO authenticated;
