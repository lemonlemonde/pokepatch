-- Publishing a card now renames the order card itself and its quote lines.
-- Cards published earlier kept the customer's typed name on the order while
-- the published name lived only in catalog_card_name / catalog_set_name
-- (2026-09-24 → 2026-11-01), and quote lines were never renamed at all.
-- Adopt the published labels everywhere so old orders match new ones.
-- Data only; cards.card_name / set_name updates fire no triggers.

-- 1. Order cards take their published name and set.
UPDATE public.cards c
SET
  card_name = COALESCE(NULLIF(btrim(c.catalog_card_name), ''), c.card_name),
  set_name = COALESCE(NULLIF(btrim(c.catalog_set_name), ''), c.set_name)
WHERE
  (
    NULLIF(btrim(c.catalog_card_name), '') IS NOT NULL
    AND c.card_name IS DISTINCT FROM btrim(c.catalog_card_name)
  )
  OR (
    NULLIF(btrim(c.catalog_set_name), '') IS NOT NULL
    AND c.set_name IS DISTINCT FROM btrim(c.catalog_set_name)
  );

-- 2. Quote lines of published cards follow their card (receipts and the
--    contract print these denormalized copies).
UPDATE public.order_quote_items qi
SET
  card_name = c.card_name,
  set_name = COALESCE(c.set_name, '')
FROM public.cards c
WHERE qi.card_id = c.id
  AND (
    NULLIF(btrim(c.catalog_card_name), '') IS NOT NULL
    OR NULLIF(btrim(c.catalog_set_name), '') IS NOT NULL
  )
  AND (
    qi.card_name IS DISTINCT FROM c.card_name
    OR COALESCE(qi.set_name, '') IS DISTINCT FROM COALESCE(c.set_name, '')
  );
