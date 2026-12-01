-- Major incident declaration: when and by whom (NULL = not major).
ALTER TABLE "Incident" ADD COLUMN "majorDeclaredAt" TIMESTAMP(3);
ALTER TABLE "Incident" ADD COLUMN "majorDeclaredById" TEXT;
