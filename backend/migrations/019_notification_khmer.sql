-- Notifications in both languages: the Khmer title and text are shown when the screen is in Khmer,
-- the English ones in English. Older notifications have no Khmer text and keep showing the English.
ALTER TABLE notifications ADD COLUMN title_km text;
ALTER TABLE notifications ADD COLUMN body_km text;
