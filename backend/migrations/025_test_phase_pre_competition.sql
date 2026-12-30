-- Test results: a third training phase, ដំណាក់កាលត្រៀមប្រកួត (pre-competition), between preparation and competition.
ALTER TABLE person_tests DROP CONSTRAINT person_tests_sequence_type_check;
ALTER TABLE person_tests ADD CONSTRAINT person_tests_sequence_type_check CHECK (sequence_type IN ('preparation', 'pre_competition', 'competition'));
