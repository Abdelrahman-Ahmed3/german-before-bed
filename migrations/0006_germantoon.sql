-- Germantoon, https://www.youtube.com/playlist?list=PL_Lje8xtkLIqeaHwE43KXKy9BMPyuCa5m
-- Keep previously imported courses and all lesson IDs intact.
INSERT OR IGNORE INTO courses VALUES ('PL_Lje8xtkLIqeaHwE43KXKy9BMPyuCa5m', 'A1.2', 1);
WITH videos(video, title, position) AS (VALUES
  ('P9rxs0m1zG0', 'Lektion 13 | Teil 1 | Giving directions', 0),
  ('-UD53KGap0w', 'Lektion 13 | Teil 2 | Two-way prepositions with the dative', 1),
  ('r4eZIBwmq7k', 'Lektion 13 | Teil 3 | Asking politely for directions', 2),
  ('D88TK4KWeP8', 'Lektion 14 | Teil 1 | Descriptive vocabulary', 3),
  ('NC-E_DJqtZQ', 'Lektion 14 | Teil 2 | Possessive pronouns', 4),
  ('cSaNuqX5b0w', 'Lektion 14 | Teil 3 | Advertisements and emails', 5),
  ('ILIUQ-ixFFQ', 'Lektion 15 | Teil 1 | Describing your neighborhood', 6),
  ('TrrUra5mTug', 'Lektion 15 | Teil 2 | Reading practice', 7),
  ('8QQB1cjxtDw', 'Lektion 15 | Teil 3 | Dative verbs and pronouns', 8),
  ('B71LdBqSguU', 'Lektion 16 | Teil 1 | Asking for help', 9),
  ('AEa5l2Up-2s', 'Lektion 16 | Teil 2 | Time prepositions and appointments', 10),
  ('AmlqqrhabfU', 'Lektion 16 | Teil 3 | Rescheduling in writing', 11),
  ('QyKtdA61CJo', 'Lektion 17 | Teil 1 | Career plans and prepositions', 12),
  ('PkCFjsmuV6Q', 'Lektion 17 | Teil 2 | Future wishes and verb forms', 13),
  ('YZtitp7okac', 'Lektion 18 | Teil 1 | Body parts and symptoms', 14),
  ('cFoTRIqaWb4', 'Lektion 18 | Teil 2 | Giving advice and the imperative', 15),
  ('USCU6Xw0mvk', 'Lektion 19 | Teil 1 | Describing people', 16),
  ('kHJzSsox5gs', 'Lektion 19 | Teil 2 | Personality', 17),
  ('BIvlI4vwGq8', 'Lektion 19 | Teil 3 | Inseparable verbs in the past', 18),
  ('6WerSpxjDyc', 'Lektion 20 | Teil 1 | Housework in the present and past', 19),
  ('yQfF26kedQk', 'Lektion 20 | Teil 2 | The imperative', 20),
  ('ROSaVXzE24c', 'Lektion 20 | Teil 3 | Accusative pronouns', 21),
  ('FjNKeZC5-MY', 'Lektion 21 | Teil 1 | Permission and prohibition', 22),
  ('YMvgNttuRMU', 'Lektion 21 | Teil 2 | Rules and modal verbs', 23),
  ('ConLzluehoM', 'Lektion 22 | Teil 1 | Describing clothes', 24),
  ('8FSkMgxV-dE', 'Lektion 22 | Teil 2 | Comparing adjectives', 25),
  ('78PsdwdGeV0', 'Lektion 23 | Teil 1 | Weather', 26),
  ('x2c80G17VWU', 'Lektion 23 | Teil 2 | Giving reasons and writing a postcard', 27),
  ('BcyvgZROEtU', 'Lektion 24 | Teil 1 | Congratulations and dates', 28),
  ('Q4RcukL4Zg4', 'Lektion 24 | Teil 2 | Wishes with würde', 29)
)
INSERT OR IGNORE INTO lessons (id, course_id, video_id, title, position)
SELECT c.id || ':' || v.video, c.id, v.video, v.title, v.position
FROM videos v JOIN courses c ON c.id = 'PL_Lje8xtkLIqeaHwE43KXKy9BMPyuCa5m' AND c.position = 1;
