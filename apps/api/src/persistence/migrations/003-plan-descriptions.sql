-- What a plan is for, shown read-only in administration. It is not policy: it
-- never affects an evaluation, and nothing edits it.
ALTER TABLE plans ADD COLUMN description TEXT;
