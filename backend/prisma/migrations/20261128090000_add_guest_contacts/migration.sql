-- CreateTable
CREATE TABLE "GuestContact" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "marketingOptIn" BOOLEAN NOT NULL DEFAULT false,
    "optInAt" TIMESTAMP(3),
    "optOutAt" TIMESTAMP(3),
    "unsubscribeToken" TEXT NOT NULL,
    "visitCount" INTEGER NOT NULL DEFAULT 0,
    "lastVisitAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GuestContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TableSessionGuest" (
    "id" TEXT NOT NULL,
    "tableSessionId" TEXT NOT NULL,
    "guestContactId" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TableSessionGuest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "GuestContact_email_key" ON "GuestContact"("email");

-- CreateIndex
CREATE UNIQUE INDEX "GuestContact_unsubscribeToken_key" ON "GuestContact"("unsubscribeToken");

-- CreateIndex
CREATE INDEX "TableSessionGuest_guestContactId_idx" ON "TableSessionGuest"("guestContactId");

-- CreateIndex
CREATE UNIQUE INDEX "TableSessionGuest_tableSessionId_guestContactId_key" ON "TableSessionGuest"("tableSessionId", "guestContactId");

-- AddForeignKey
ALTER TABLE "TableSessionGuest" ADD CONSTRAINT "TableSessionGuest_tableSessionId_fkey" FOREIGN KEY ("tableSessionId") REFERENCES "TableSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TableSessionGuest" ADD CONSTRAINT "TableSessionGuest_guestContactId_fkey" FOREIGN KEY ("guestContactId") REFERENCES "GuestContact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

