-- Test results: the sequence type is the training phase — ដំណាក់កាលរៀបចំ (preparation) or ដំណាក់កាលប្រកួត (competition) —
-- instead of a calendar period. Tests saved with the earlier periods are moved to the preparation phase.
ALTER TABLE person_tests DROP CONSTRAINT person_tests_sequence_type_check;
UPDATE person_tests SET sequence_type = 'preparation' WHERE sequence_type NOT IN ('preparation', 'competition');
ALTER TABLE person_tests ADD CONSTRAINT person_tests_sequence_type_check CHECK (sequence_type IN ('preparation', 'competition'));
