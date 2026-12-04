-- Investigation depth is an administrator setting: the token budget of one question and its step limit.
ALTER TABLE "AiSettings" ADD COLUMN "squireQuestionTokenBudget" INTEGER NOT NULL DEFAULT 150000;
ALTER TABLE "AiSettings" ADD CONSTRAINT "AiSettings_squireQuestionTokenBudget_check"
  CHECK ("squireQuestionTokenBudget" BETWEEN 8000 AND 2000000);
ALTER TABLE "AiSettings" ADD COLUMN "squireInvestigationMaxSteps" INTEGER NOT NULL DEFAULT 15;
ALTER TABLE "AiSettings" ADD CONSTRAINT "AiSettings_squireInvestigationMaxSteps_check"
  CHECK ("squireInvestigationMaxSteps" BETWEEN 3 AND 30);

-- Daily budgets sized for investigations: 20M tokens a day for everyone, 3M per person.
ALTER TABLE "AiSettings" ALTER COLUMN "dailyTokenBudget" SET DEFAULT 20000000;
ALTER TABLE "AiSettings" ALTER COLUMN "userDailyTokenBudget" SET DEFAULT 3000000;

-- A saved row still on the old defaults moves to the new ones; a value an administrator chose is kept.
UPDATE "AiSettings" SET "dailyTokenBudget" = 20000000 WHERE "dailyTokenBudget" = 500000;
UPDATE "AiSettings" SET "userDailyTokenBudget" = 3000000 WHERE "userDailyTokenBudget" = 100000;
