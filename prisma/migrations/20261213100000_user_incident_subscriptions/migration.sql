CREATE TABLE "UserIncidentSubscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "serviceId" TEXT,
    "urgencies" "IncidentUrgency"[] DEFAULT ARRAY[]::"IncidentUrgency"[],
    "events" TEXT[],
    "channels" "NotificationChannel"[] DEFAULT ARRAY[]::"NotificationChannel"[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserIncidentSubscription_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "UserIncidentSubscription_scope_check" CHECK (
        ("scope" = 'SERVICE' AND "serviceId" IS NOT NULL) OR ("scope" = 'INVOLVED' AND "serviceId" IS NULL)
    )
);

CREATE INDEX "UserIncidentSubscription_userId_idx" ON "UserIncidentSubscription"("userId");
CREATE INDEX "UserIncidentSubscription_serviceId_scope_idx" ON "UserIncidentSubscription"("serviceId", "scope");

ALTER TABLE "UserIncidentSubscription" ADD CONSTRAINT "UserIncidentSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserIncidentSubscription" ADD CONSTRAINT "UserIncidentSubscription_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES "Service"("id") ON DELETE CASCADE ON UPDATE CASCADE;
