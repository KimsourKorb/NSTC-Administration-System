-- The 2027 contracts and individual records: also for the two para teams, with the school / university shift and the class
-- days as tick boxes, and the office (ការិយាល័យ) where the 2026 record asked for the unit (អង្គភាព).
ALTER TABLE form_templates DROP CONSTRAINT form_templates_team_check;
ALTER TABLE form_templates ADD CONSTRAINT form_templates_team_check CHECK (team IN ('national', 'development', 'youth_para', 'national_para'));

-- Shifts were typed as free text on the official lists ("ព្រឹក", "ព្រឹក.ល្ងាច", "សៅរ៍-អាទិត្យ"): keep them as a choice.
-- What cannot be read as one is moved to the notes (ផ្សេងៗ) of the sheet, so nothing typed is lost. Same rule as shiftOf in lib/profile.js.
CREATE FUNCTION nstc_027_study(p jsonb, part text, sheet text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  raw text := p #>> ARRAY[part, 'shift'];
  t text := lower(regexp_replace(coalesce(raw, ''), '[[:space:]' || chr(8203) || ']', '', 'g'));
  am boolean := t ~ 'ព្រឹក|morning';
  pm boolean := t ~ 'ល្ងាច|រសៀល|យប់|evening|afternoon|night';
  code text := CASE WHEN (am AND pm) OR t ~ 'ពេញ|full' THEN 'full_time' WHEN am THEN 'morning' WHEN pm THEN 'evening' END;
BEGIN
  IF raw IS NULL THEN RETURN p; END IF;
  IF part = 'university' AND t ~ 'សៅរ៍|អាទិត្យ|weekend' AND (p #>> '{university,class_days}') IS NULL THEN
    p := jsonb_set(p, '{university,class_days}', '"weekend"');
    IF code IS NULL THEN RETURN p #- '{university,shift}'; END IF;
  END IF;
  IF code IS NOT NULL THEN RETURN jsonb_set(p, ARRAY[part, 'shift'], to_jsonb(code)); END IF;
  p := p #- ARRAY[part, 'shift'];
  IF t = '' THEN RETURN p; END IF;
  RETURN jsonb_set(p, '{list_notes}', coalesce(p -> 'list_notes', '{}'::jsonb)
    || jsonb_build_object(sheet, left(concat_ws('; ', p #>> ARRAY['list_notes', sheet], raw), 200)));
END $$;

DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['athletes', 'coaches'] LOOP
    EXECUTE format($q$UPDATE %I SET profile = nstc_027_study(nstc_027_study(profile, 'school', 'students'), 'university', 'university')
      WHERE profile #>> '{school,shift}' IS NOT NULL OR profile #>> '{university,shift}' IS NOT NULL$q$, tbl);
    -- Civil servants: the unit becomes the office when no office is given; a unit that only repeats the office goes.
    EXECUTE format($q$UPDATE %I SET profile = (CASE WHEN coalesce(profile #>> '{work,office}', '') = '' THEN jsonb_set(profile, '{work,office}', profile #> '{work,unit}') ELSE profile END) #- '{work,unit}'
      WHERE profile ->> 'occupation' IN ('civil_servant', 'contract_officer') AND coalesce(profile #>> '{work,unit}', '') <> ''
        AND (coalesce(profile #>> '{work,office}', '') = '' OR profile #>> '{work,office}' = profile #>> '{work,unit}')$q$, tbl);
  END LOOP;
END $$;
DROP FUNCTION nstc_027_study(jsonb, text, text);
