-- The Centre's ID card is now 92 × 137 mm (it was 90 × 135). New designs start at that size, and designs still at the
-- old standard size move to it. Positions are fractions of the card, so the photo, texts and QR code follow; a size
-- someone chose in the editor is kept.
ALTER TABLE card_designs ALTER COLUMN card_width_mm SET DEFAULT 92, ALTER COLUMN card_height_mm SET DEFAULT 137;
UPDATE card_designs SET card_width_mm = 92, card_height_mm = 137, updated_at = now()
 WHERE card_width_mm = 90 AND card_height_mm = 135;
