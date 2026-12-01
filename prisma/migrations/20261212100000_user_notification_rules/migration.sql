CREATE TABLE "UserNotificationRule" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "urgency" "IncidentUrgency" NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "delayMinutes" INTEGER NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserNotificationRule_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "UserNotificationRule_delay_check" CHECK ("delayMinutes" BETWEEN 0 AND 60),
    CONSTRAINT "UserNotificationRule_urgency_check" CHECK ("urgency" IN ('HIGH', 'LOW'))
);

CREATE INDEX "UserNotificationRule_userId_urgency_sortOrder_idx" ON "UserNotificationRule"("userId", "urgency", "sortOrder");

ALTER TABLE "UserNotificationRule" ADD CONSTRAINT "UserNotificationRule_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
