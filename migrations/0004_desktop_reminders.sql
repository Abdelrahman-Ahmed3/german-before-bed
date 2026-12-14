CREATE TABLE push_destinations (
  device TEXT PRIMARY KEY CHECK (device IN ('phone', 'desktop')),
  endpoint TEXT NOT NULL UNIQUE,
  subscription TEXT NOT NULL,
  registered_at INTEGER NOT NULL
);
INSERT INTO push_destinations (device, endpoint, subscription, registered_at)
  SELECT 'phone', endpoint, subscription, registered_at FROM push_destination;
DROP TABLE push_destination;

ALTER TABLE deliveries ADD COLUMN device TEXT NOT NULL DEFAULT 'phone' CHECK (device IN ('phone', 'desktop'));
