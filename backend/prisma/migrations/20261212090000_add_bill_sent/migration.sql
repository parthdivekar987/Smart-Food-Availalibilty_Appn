-- Staff confirms and sends the bill to the requesting table; online payment unlocks after that
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "billRequestedAt" TIMESTAMP(3);
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "billSentAt" TIMESTAMP(3);
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "billSentBy" TEXT;
