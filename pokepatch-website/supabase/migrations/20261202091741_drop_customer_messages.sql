-- Remove in-app customer/admin messaging. Quote/status emails still send via Resend.
-- Customers are contacted only through the methods listed on the quote.

CREATE OR REPLACE FUNCTION public.get_my_orders()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_user_id uuid;
  v_orders jsonb;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  select jsonb_agg(
    jsonb_build_object(
      'id', o.id,
      'display_id', o.display_id,
      'created_at', o.created_at,
      'customer_name', o.customer_name,
      'delivery_method', o.delivery_method,
      'status', o.status,
      'pending_kind', o.pending_kind,
      'is_priority', o.is_priority,
      'queue_speed', o.queue_speed,
      'completed_at', o.completed_at,
      'status_changed_at', o.status_changed_at,
      'todo_entered_at', o.todo_entered_at,
      'card_count', (
        select count(*)
        from public.cards c
        where c.order_id = o.id
      ),
      'queue_position', (
        case
          when o.status = 'new' then public.todo_queue_position(o.id)
          else null
        end
      ),
      'preview_paths', (
        select coalesce(jsonb_agg(t.storage_path order by t.rn), '[]'::jsonb)
        from (
          select ci.storage_path,
                 row_number() over (order by c.sort_order, c.id, ci.id) as rn
          from public.cards c
          join public.card_images ci on ci.card_id = c.id
          where c.order_id = o.id and ci.image_type = 'customer'
        ) t
        where t.rn <= 4
      ),
      'image_count', (
        select count(*)
        from public.cards c
        join public.card_images ci on ci.card_id = c.id
        where c.order_id = o.id and ci.image_type = 'customer'
      )
    )
    order by o.created_at desc
  ) into v_orders
  from public.orders o
  where o.user_id = v_user_id;

  return coalesce(v_orders, '[]'::jsonb);
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_my_order(p_order_id uuid, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_user_id uuid;
  v_order public.orders%rowtype;
  v_delivery_method text;
  v_preferred_type text;
  v_preferred_value text;
  v_card_is_priority boolean;
  v_card_queue_speed text;
  v_contacts jsonb;
  v_cards jsonb;
  v_contact jsonb;
  v_card jsonb;
  v_image jsonb;
  v_card_id uuid;
  v_card_name text;
  v_set_name text;
  v_description text;
  v_images jsonb;
  v_card_count int;
  v_image_count int;
  v_customer_image_count int;
  v_damage_tags text[] := '{}';
  v_damage_tag text;
  v_seen_damage text[] := '{}';
  v_damage_raw jsonb;
  v_kept_card_ids uuid[] := '{}';
  v_kept_image_ids bigint[] := '{}';
  v_sort_order int := 0;
  v_existing_card public.cards%rowtype;
  v_image_id bigint;
  v_storage_path text;
  v_path_prefix text;
  v_after jsonb;
  v_split jsonb;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'order id is required';
  END IF;

  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    RAISE EXCEPTION 'payload is required';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id AND user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order not found or access denied';
  END IF;

  IF v_order.status IS DISTINCT FROM 'pending' THEN
    RAISE EXCEPTION 'order can only be edited while pending';
  END IF;

  v_delivery_method := coalesce(
    p_payload ->> 'delivery_method',
    v_order.delivery_method
  );
  IF v_delivery_method NOT IN ('local_dropoff', 'shipping') THEN
    RAISE EXCEPTION 'delivery_method must be local_dropoff or shipping';
  END IF;

  v_contacts := coalesce(p_payload -> 'contacts', '[]'::jsonb);
  IF jsonb_typeof(v_contacts) <> 'array' THEN
    RAISE EXCEPTION 'contacts must be an array';
  END IF;
  IF jsonb_array_length(v_contacts) < 1 THEN
    RAISE EXCEPTION 'at least one additional contact is required';
  END IF;

  FOR v_contact IN SELECT * FROM jsonb_array_elements(v_contacts)
  LOOP
    IF coalesce(v_contact ->> 'contact_type', '') NOT IN ('phone', 'discord', 'instagram') THEN
      RAISE EXCEPTION 'invalid contact_type';
    END IF;
    IF trim(coalesce(v_contact ->> 'value', '')) = '' THEN
      RAISE EXCEPTION 'contact value is required';
    END IF;
  END LOOP;

  v_preferred_type := coalesce(
    nullif(trim(coalesce(p_payload ->> 'preferred_contact_type', '')), ''),
    coalesce(v_order.preferred_contact_type, 'email')
  );
  IF v_preferred_type NOT IN ('email', 'phone', 'discord', 'instagram') THEN
    RAISE EXCEPTION 'invalid preferred_contact_type';
  END IF;

  IF v_preferred_type = 'email' THEN
    v_preferred_value := v_order.customer_email;
  ELSE
    v_preferred_value := trim(coalesce(p_payload ->> 'preferred_contact_value', ''));
    IF v_preferred_value = '' THEN
      SELECT trim(c ->> 'value') INTO v_preferred_value
      FROM jsonb_array_elements(v_contacts) c
      WHERE c ->> 'contact_type' = v_preferred_type
        AND trim(coalesce(c ->> 'value', '')) <> ''
      LIMIT 1;
    END IF;
    IF coalesce(v_preferred_value, '') = '' THEN
      RAISE EXCEPTION 'preferred_contact_value is required';
    END IF;
  END IF;

  v_cards := coalesce(p_payload -> 'cards', '[]'::jsonb);
  IF jsonb_typeof(v_cards) <> 'array' THEN
    RAISE EXCEPTION 'cards must be an array';
  END IF;

  v_card_count := jsonb_array_length(v_cards);
  IF v_card_count < 1 THEN
    RAISE EXCEPTION 'at least one card is required';
  END IF;
  IF v_card_count > 25 THEN
    RAISE EXCEPTION 'at most 25 cards allowed';
  END IF;

  -- Validate all cards before mutating.
  FOR v_card IN SELECT * FROM jsonb_array_elements(v_cards)
  LOOP
    BEGIN
      v_card_id := (v_card ->> 'id')::uuid;
    EXCEPTION
      WHEN others THEN
        RAISE EXCEPTION 'card id must be a valid uuid';
    END;
    IF v_card_id IS NULL THEN
      RAISE EXCEPTION 'card id is required';
    END IF;

    v_card_name := trim(coalesce(v_card ->> 'card_name', ''));
    IF v_card_name = '' THEN
      RAISE EXCEPTION 'card_name is required';
    END IF;

    v_images := coalesce(v_card -> 'images', '[]'::jsonb);
    IF jsonb_typeof(v_images) <> 'array' THEN
      RAISE EXCEPTION 'card images must be an array';
    END IF;

    v_image_count := jsonb_array_length(v_images);
    IF v_image_count < 1 THEN
      RAISE EXCEPTION 'each card requires at least one image';
    END IF;
    IF v_image_count > 4 THEN
      RAISE EXCEPTION 'each card allows at most 4 customer images';
    END IF;

    v_path_prefix := 'order-' || p_order_id::text || '/card-' || v_card_id::text || '/';
    FOR v_image IN SELECT * FROM jsonb_array_elements(v_images)
    LOOP
      v_storage_path := trim(coalesce(v_image ->> 'storage_path', ''));
      IF v_storage_path = '' THEN
        RAISE EXCEPTION 'image storage_path is required';
      END IF;
      IF position(v_path_prefix IN v_storage_path) <> 1 THEN
        RAISE EXCEPTION 'image storage_path must belong to this order card';
      END IF;
    END LOOP;

    v_damage_tags := '{}';
    v_seen_damage := '{}';
    IF v_card ? 'damage_tags' AND v_card -> 'damage_tags' IS NOT NULL THEN
      v_damage_raw := v_card -> 'damage_tags';
      IF jsonb_typeof(v_damage_raw) <> 'array' THEN
        RAISE EXCEPTION 'card damage_tags must be an array';
      END IF;
      FOR v_damage_tag IN
        SELECT trim(value)
        FROM jsonb_array_elements_text(v_damage_raw)
      LOOP
        IF v_damage_tag = '' THEN
          CONTINUE;
        END IF;
        IF v_damage_tag = ANY (v_seen_damage) THEN
          CONTINUE;
        END IF;
        IF v_damage_tag NOT IN (
          'crease',
          'scratching',
          'dent',
          'edge_lift',
          'edge_peeling',
          'dirt',
          'water_damage',
          'warping',
          'whitening'
        ) THEN
          RAISE EXCEPTION 'invalid damage_tag: %', v_damage_tag;
        END IF;
        v_seen_damage := array_append(v_seen_damage, v_damage_tag);
        v_damage_tags := array_append(v_damage_tags, v_damage_tag);
      END LOOP;
    END IF;

    IF coalesce(array_length(v_damage_tags, 1), 0) < 1 THEN
      RAISE EXCEPTION 'each card requires at least one damage_tag';
    END IF;
  END LOOP;

  -- Order-level fields (never touch quote columns; do not write order is_priority).
  UPDATE public.orders
  SET
    delivery_method = v_delivery_method,
    preferred_contact_type = v_preferred_type,
    preferred_contact_value = v_preferred_value
  WHERE id = p_order_id;

  -- Replace contacts.
  DELETE FROM public.contacts WHERE order_id = p_order_id;
  FOR v_contact IN SELECT * FROM jsonb_array_elements(v_contacts)
  LOOP
    INSERT INTO public.contacts (order_id, contact_type, value)
    VALUES (
      p_order_id,
      v_contact ->> 'contact_type',
      trim(v_contact ->> 'value')
    );
  END LOOP;

  -- Sync cards (including per-card is_priority).
  v_sort_order := 0;
  FOR v_card IN SELECT * FROM jsonb_array_elements(v_cards)
  LOOP
    v_card_id := (v_card ->> 'id')::uuid;
    v_card_name := trim(v_card ->> 'card_name');
    v_set_name := nullif(trim(coalesce(v_card ->> 'set_name', '')), '');
    v_description := nullif(trim(coalesce(v_card ->> 'description', '')), '');
    v_card_queue_speed := public.normalize_queue_speed(
      v_card ->> 'queue_speed',
      coalesce((v_card ->> 'is_priority')::boolean, false)
    );
    v_card_is_priority := v_card_queue_speed IS DISTINCT FROM 'standard';

    v_damage_tags := '{}';
    v_seen_damage := '{}';
    FOR v_damage_tag IN
      SELECT trim(value)
      FROM jsonb_array_elements_text(coalesce(v_card -> 'damage_tags', '[]'::jsonb))
    LOOP
      IF v_damage_tag = '' THEN
        CONTINUE;
      END IF;
      IF v_damage_tag = ANY (v_seen_damage) THEN
        CONTINUE;
      END IF;
      IF v_damage_tag NOT IN (
        'crease',
        'scratching',
        'dent',
        'edge_lift',
        'edge_peeling',
        'dirt',
        'water_damage',
        'warping',
        'whitening'
      ) THEN
        RAISE EXCEPTION 'invalid damage_tag: %', v_damage_tag;
      END IF;
      v_seen_damage := array_append(v_seen_damage, v_damage_tag);
      v_damage_tags := array_append(v_damage_tags, v_damage_tag);
    END LOOP;

    SELECT * INTO v_existing_card
    FROM public.cards
    WHERE id = v_card_id AND order_id = p_order_id;

    IF FOUND THEN
      UPDATE public.cards
      SET
        card_name = v_card_name,
        set_name = v_set_name,
        description = v_description,
        damage_tags = v_damage_tags,
        sort_order = v_sort_order,
        queue_speed = v_card_queue_speed,
        is_psa_ready = public.card_json_is_psa_ready(v_card)
      WHERE id = v_card_id;
    ELSE
      INSERT INTO public.cards (
        id, order_id, card_name, set_name, description, damage_tags, sort_order, queue_speed, is_psa_ready
      )
      VALUES (
        v_card_id,
        p_order_id,
        v_card_name,
        v_set_name,
        v_description,
        v_damage_tags,
        v_sort_order,
        v_card_queue_speed,
        public.card_json_is_psa_ready(v_card)
      );
    END IF;

    v_kept_card_ids := array_append(v_kept_card_ids, v_card_id);

    -- Sync customer images only.
    v_images := coalesce(v_card -> 'images', '[]'::jsonb);
    v_kept_image_ids := '{}';
    v_customer_image_count := 0;

    FOR v_image IN SELECT * FROM jsonb_array_elements(v_images)
    LOOP
      v_storage_path := trim(v_image ->> 'storage_path');
      v_image_id := null;
      IF v_image ? 'id' AND nullif(trim(coalesce(v_image ->> 'id', '')), '') IS NOT NULL THEN
        BEGIN
          v_image_id := (v_image ->> 'id')::bigint;
        EXCEPTION
          WHEN others THEN
            v_image_id := null;
        END;
      END IF;

      IF v_image_id IS NOT NULL THEN
        IF EXISTS (
          SELECT 1
          FROM public.card_images ci
          WHERE ci.id = v_image_id
            AND ci.card_id = v_card_id
            AND ci.image_type = 'customer'
        ) THEN
          UPDATE public.card_images
          SET storage_path = v_storage_path
          WHERE id = v_image_id;
          v_kept_image_ids := array_append(v_kept_image_ids, v_image_id);
          v_customer_image_count := v_customer_image_count + 1;
          CONTINUE;
        END IF;
      END IF;

      SELECT ci.id INTO v_image_id
      FROM public.card_images ci
      WHERE ci.card_id = v_card_id
        AND ci.image_type = 'customer'
        AND ci.storage_path = v_storage_path
      LIMIT 1;

      IF v_image_id IS NOT NULL THEN
        v_kept_image_ids := array_append(v_kept_image_ids, v_image_id);
        v_customer_image_count := v_customer_image_count + 1;
      ELSE
        INSERT INTO public.card_images (card_id, image_type, storage_path)
        VALUES (v_card_id, 'customer', v_storage_path)
        RETURNING id INTO v_image_id;
        v_kept_image_ids := array_append(v_kept_image_ids, v_image_id);
        v_customer_image_count := v_customer_image_count + 1;
      END IF;
    END LOOP;

    IF v_customer_image_count < 1 THEN
      RAISE EXCEPTION 'each card requires at least one customer image';
    END IF;

    DELETE FROM public.card_images ci
    WHERE ci.card_id = v_card_id
      AND ci.image_type = 'customer'
      AND NOT (ci.id = ANY (v_kept_image_ids));

    v_sort_order := v_sort_order + 1;
  END LOOP;

  DELETE FROM public.cards
  WHERE order_id = p_order_id
    AND NOT (id = ANY (v_kept_card_ids));

  -- card_id rows cascade on card delete; clear legacy name/set orphans only.
  DELETE FROM public.order_quote_items qi
  WHERE qi.order_id = p_order_id
    AND qi.card_id IS NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.cards c
      WHERE c.order_id = p_order_id
        AND lower(trim(c.card_name)) = lower(trim(qi.card_name))
        AND lower(trim(coalesce(c.set_name, ''))) = lower(trim(coalesce(qi.set_name, '')))
    );

  UPDATE public.orders o
  SET quote_bulk_counts = CASE
    WHEN o.quote_bulk_counts IS NULL THEN null
    WHEN jsonb_typeof(o.quote_bulk_counts -> 'card_hv') IS DISTINCT FROM 'array' THEN o.quote_bulk_counts
    ELSE (
      SELECT CASE
        WHEN jsonb_array_length(coalesce(o.quote_bulk_counts -> 'adjustments', '[]'::jsonb)) = 0
             AND coalesce(jsonb_array_length(filtered.hv), 0) = 0 THEN null
        WHEN coalesce(jsonb_array_length(filtered.hv), 0) = 0 THEN
          o.quote_bulk_counts - 'card_hv'
        ELSE
          jsonb_set(o.quote_bulk_counts, '{card_hv}', filtered.hv)
      END
      FROM (
        SELECT coalesce(
          (
            SELECT jsonb_agg(elem)
            FROM jsonb_array_elements(o.quote_bulk_counts -> 'card_hv') elem
            WHERE nullif(trim(coalesce(elem ->> 'card_id', '')), '') IS NOT NULL
              AND elem ->> 'card_id' = ANY (
                SELECT kid::text FROM unnest(v_kept_card_ids) kid
              )
          ),
          '[]'::jsonb
        ) AS hv
      ) filtered
    )
  END
  WHERE o.id = p_order_id;

  -- Auto-split if cards are now mixed priority; reconcile fee otherwise.
  v_split := public.split_mixed_priority_order(p_order_id);

  v_after := public.get_my_order(p_order_id);

  RETURN v_after || jsonb_build_object(
    'split', coalesce((v_split ->> 'split')::boolean, false),
    'split_result', v_split
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.cancel_my_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_user_id uuid;
  v_order public.orders%rowtype;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'not authenticated';
  end if;

  if p_order_id is null then
    raise exception 'order id is required';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id and user_id = v_user_id
  for update;

  if not found then
    raise exception 'order not found or access denied';
  end if;

  if v_order.status is distinct from 'pending' then
    raise exception 'order can only be canceled while pending';
  end if;

  update public.orders
  set
    status = 'canceled',
    pending_kind = null,
    completed_at = now(),
    status_changed_at = now()
  where id = p_order_id;

  select * into v_order from public.orders where id = p_order_id;

  return public.get_my_order(p_order_id);
end;
$function$;

DROP FUNCTION IF EXISTS public.send_my_order_message(uuid, text);
DROP FUNCTION IF EXISTS public.get_my_unread_message_count();
DROP FUNCTION IF EXISTS public.mark_my_messages_read(uuid[]);
DROP FUNCTION IF EXISTS public._insert_customer_order_message(public.orders, text, text, jsonb);

DROP TABLE IF EXISTS public.customer_messages CASCADE;

DROP FUNCTION IF EXISTS public.customer_messages_restrict_customer_update();
