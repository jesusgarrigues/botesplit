ALTER TABLE groups ADD COLUMN budgets TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(budgets));
