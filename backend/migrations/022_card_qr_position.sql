-- The check-in QR code on the front of the ID card: the first default position (x 0.05, y 0.765, width 0.23) touched the
-- first letter of the director's title line. Designs still at exactly that position move to the new, smaller default
-- (18 mm, clear of the title line and the bottom band). A position someone chose in the editor is kept.
UPDATE card_designs
   SET layout = jsonb_set(layout, '{front,qr}', (layout->'front'->'qr') || '{"x": 0.05, "y": 0.785, "w": 0.2}'::jsonb)
 WHERE (layout->'front'->'qr'->>'x')::numeric = 0.05
   AND (layout->'front'->'qr'->>'y')::numeric = 0.765
   AND (layout->'front'->'qr'->>'w')::numeric = 0.23;
