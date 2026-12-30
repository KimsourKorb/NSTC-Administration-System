-- ID cards for athletes and coaches, produced by administrators.

-- A card design: the artwork of both sides (without the details that change), where each detail is printed,
-- and the texts that are the same on every card of a print run (issue date lines, validity).
CREATE TABLE card_designs (
  id              serial PRIMARY KEY,
  name            text NOT NULL,
  team            text CHECK (team IN ('national', 'development')),
  card_width_mm   numeric(6,2) NOT NULL DEFAULT 90 CHECK (card_width_mm BETWEEN 40 AND 200),
  card_height_mm  numeric(6,2) NOT NULL DEFAULT 135 CHECK (card_height_mm BETWEEN 40 AND 287),
  front_key       text,
  back_key        text,
  -- { front: { photo, number, sport, role, name_km, name_latin, dob, issue_line1, issue_line2 }, back: { validity } }
  layout          jsonb NOT NULL DEFAULT '{}'::jsonb,
  issue_line1     text,          -- e.g. ថ្ងៃពុធ ១៤កើត ខែចេត្រ ឆ្នាំម្សាញ់ សប្តស័ក ព.ស.២៥៦៩
  issue_line2     text,          -- e.g. រាជធានីភ្នំពេញ ថ្ងៃទី១ ខែមេសា ឆ្នាំ២០២៦
  validity_text   text,          -- e.g. សុពលភាព៖ ថ្ងៃទី៣១ ខែធ្នូ ឆ្នាំ២០២៦
  is_active       boolean NOT NULL DEFAULT true,
  created_by      integer REFERENCES users(id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- What was printed on a member's card of a design, so a reprint keeps the same number and wording.
CREATE TABLE cards (
  id           serial PRIMARY KEY,
  design_id    integer NOT NULL REFERENCES card_designs(id) ON DELETE CASCADE,
  person_type  text NOT NULL CHECK (person_type IN ('athlete', 'coach')),
  person_id    integer NOT NULL,
  card_no      text,
  sport_text   text,
  role_text    text,
  print_count  integer NOT NULL DEFAULT 0,
  printed_at   timestamptz,
  printed_by   integer REFERENCES users(id) ON DELETE SET NULL,
  UNIQUE (design_id, person_type, person_id)
);
CREATE INDEX cards_person_idx ON cards(person_type, person_id);

-- Permissions: cards.view (open the card generator, print) and cards.manage (designs).
INSERT INTO permissions(module, action) VALUES ('cards', 'view'), ('cards', 'manage') ON CONFLICT (module, action) DO NOTHING;
INSERT INTO role_permissions(role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p
 WHERE r.key IN ('super_admin', 'system_admin') AND p.module = 'cards'
ON CONFLICT DO NOTHING;
