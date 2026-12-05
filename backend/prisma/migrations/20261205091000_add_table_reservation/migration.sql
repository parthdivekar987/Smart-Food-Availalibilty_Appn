-- Admin can mark tables as booked; guests see them on the floor plan but cannot pick them
ALTER TABLE "Table" ADD COLUMN IF NOT EXISTS "isReserved" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Table" ADD COLUMN IF NOT EXISTS "reservedAt" TIMESTAMP(3);
