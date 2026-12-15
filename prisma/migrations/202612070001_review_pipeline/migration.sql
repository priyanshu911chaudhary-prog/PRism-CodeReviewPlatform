ALTER TABLE review ADD COLUMN pipeline TEXT CHECK (pipeline IN ('legacy', 'graph'));
