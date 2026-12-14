-- No learner contact directory. A database-specific salt keeps sign-in identifiers
-- stable across OAuth key changes without sharing them across installations.
ALTER TABLE accounts DROP COLUMN email;
ALTER TABLE accounts RENAME COLUMN subject TO legacy_subject;
ALTER TABLE accounts ADD COLUMN subject_hash TEXT;
CREATE UNIQUE INDEX account_subject_hash ON accounts(subject_hash);
ALTER TABLE controls ADD COLUMN identity_salt TEXT;
UPDATE controls SET identity_salt = hex(randomblob(32));

-- Only the endpoint and subscription keys are needed for push.
UPDATE push_destinations SET subscription = json_extract(subscription, '$.keys')
  WHERE json_valid(subscription) AND json_type(subscription, '$.keys') = 'object';
ALTER TABLE push_destinations RENAME COLUMN subscription TO push_keys;
ALTER TABLE push_destinations DROP COLUMN registered_at;
ALTER TABLE deliveries DROP COLUMN study_date;
ALTER TABLE deliveries DROP COLUMN lesson_id;
