-- D15/O14 infrastructure metadata: which seed initialized this database. One row,
-- written in the seeding transaction. Not one of the domain tables.
CREATE TABLE seed_metadata (
  id INTEGER NOT NULL PRIMARY KEY CHECK (id = 1),
  profile TEXT NOT NULL,
  generator_version TEXT NOT NULL,
  seed INTEGER NOT NULL CHECK (seed BETWEEN 0 AND 9007199254740991),
  fingerprint TEXT NOT NULL CHECK (length(fingerprint) = 64)
) STRICT;
