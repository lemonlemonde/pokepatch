-- Restore 4% ($200–499) / 8% ($500+) HV on orders that had already left
-- Pending when the 10% quote rule took effect. Keep 10% for Pending and for
-- orders that entered To do on/after 2026-12-05 04:22 PT.

DO $$
DECLARE
  cutoff timestamptz := TIMESTAMPTZ '2026-12-05 04:22:00-08';
  rec record;
  hv_items jsonb;
  i int;
  elem jsonb;
  card_id text;
  mv numeric;
  stored_pct numeric;
  pct numeric;
  amt numeric;
  next_hv jsonb;
  next_counts jsonb;
BEGIN
  FOR rec IN
    SELECT o.id, o.quote_bulk_counts
    FROM public.orders o
    WHERE o.status IS DISTINCT FROM 'pending'
      AND (o.todo_entered_at IS NULL OR o.todo_entered_at < cutoff)
      AND jsonb_typeof(o.quote_bulk_counts -> 'card_hv') = 'array'
  LOOP
    next_hv := '[]'::jsonb;
    hv_items := rec.quote_bulk_counts -> 'card_hv';

    FOR i IN 0 .. jsonb_array_length(hv_items) - 1 LOOP
      elem := hv_items -> i;
      BEGIN
        stored_pct := NULLIF(btrim(elem ->> 'percent'), '')::numeric;
      EXCEPTION
        WHEN invalid_text_representation THEN
          stored_pct := NULL;
      END;

      IF stored_pct IS DISTINCT FROM 10 THEN
        next_hv := next_hv || jsonb_build_array(elem);
        CONTINUE;
      END IF;

      card_id := elem ->> 'card_id';
      mv := NULL;
      SELECT c.market_value_raw_nm
        INTO mv
      FROM public.cards c
      WHERE c.order_id = rec.id
        AND c.id::text = card_id;

      IF mv IS NULL OR mv < 200 THEN
        CONTINUE;
      ELSIF mv < 500 THEN
        pct := 4;
      ELSE
        pct := 8;
      END IF;

      amt := round((mv * pct / 100)::numeric, 2);
      IF amt IS NULL OR amt <= 0 THEN
        CONTINUE;
      END IF;

      next_hv := next_hv || jsonb_build_array(
        jsonb_build_object(
          'card_id', card_id,
          'percent', pct,
          'amount_dollars', amt
        )
      );
    END LOOP;

    IF jsonb_array_length(next_hv) = 0 THEN
      next_counts := rec.quote_bulk_counts - 'card_hv';
    ELSE
      next_counts := jsonb_set(rec.quote_bulk_counts, '{card_hv}', next_hv);
    END IF;

    IF next_counts IS DISTINCT FROM rec.quote_bulk_counts THEN
      UPDATE public.orders
      SET quote_bulk_counts = next_counts
      WHERE id = rec.id;
    END IF;
  END LOOP;
END $$;
