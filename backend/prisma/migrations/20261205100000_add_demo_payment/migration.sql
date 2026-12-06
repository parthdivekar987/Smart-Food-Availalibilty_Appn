-- Simulated online payments for development/demo (DEMO_PAYMENTS=true)
ALTER TYPE "PaymentMethod" ADD VALUE IF NOT EXISTS 'DEMO';
