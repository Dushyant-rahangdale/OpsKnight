CREATE TABLE "UserAlertsContact" (
    "userId" TEXT NOT NULL,
    "numbersHash" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserAlertsContact_pkey" PRIMARY KEY ("userId")
);

ALTER TABLE "UserAlertsContact" ADD CONSTRAINT "UserAlertsContact_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
