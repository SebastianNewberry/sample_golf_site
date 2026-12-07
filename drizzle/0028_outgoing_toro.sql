CREATE TABLE IF NOT EXISTS "gift_card_transaction" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"gift_card_id" uuid NOT NULL,
	"type" text NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"balance_after" numeric(10, 2) NOT NULL,
	"checkout_session_id" uuid,
	"stripe_payment_intent_id" text,
	"customer_email" text,
	"customer_name" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "promo_code_redemption" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"promo_code_id" uuid,
	"promo_code" text NOT NULL,
	"checkout_session_id" uuid,
	"stripe_payment_intent_id" text,
	"customer_email" text,
	"customer_name" text,
	"discount_amount" numeric(10, 2) NOT NULL,
	"used_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "checkout_session" DROP CONSTRAINT IF EXISTS "checkout_session_cart_id_cart_id_fk";
--> statement-breakpoint
ALTER TABLE "checkout_session" ALTER COLUMN "cart_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_session" ADD COLUMN IF NOT EXISTS "subtotal_amount" numeric(10, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_session" ADD COLUMN IF NOT EXISTS "discount_amount" numeric(10, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_session" ADD COLUMN IF NOT EXISTS "tax_amount" numeric(10, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_session" ADD COLUMN IF NOT EXISTS "tax_inclusive" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "checkout_session" ADD COLUMN IF NOT EXISTS "promo_code_id" uuid;--> statement-breakpoint
ALTER TABLE "checkout_session" ADD COLUMN IF NOT EXISTS "gift_card_id" uuid;--> statement-breakpoint
ALTER TABLE "checkout_session" ADD COLUMN IF NOT EXISTS "customer_email" text;--> statement-breakpoint
ALTER TABLE "checkout_session" ADD COLUMN IF NOT EXISTS "customer_name" text;--> statement-breakpoint
ALTER TABLE "checkout_session" ADD COLUMN IF NOT EXISTS "completed_at" timestamp;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "gift_card_transaction" ADD CONSTRAINT "gift_card_transaction_gift_card_id_gift_card_id_fk" FOREIGN KEY ("gift_card_id") REFERENCES "public"."gift_card"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "gift_card_transaction" ADD CONSTRAINT "gift_card_transaction_checkout_session_id_checkout_session_id_fk" FOREIGN KEY ("checkout_session_id") REFERENCES "public"."checkout_session"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "promo_code_redemption" ADD CONSTRAINT "promo_code_redemption_promo_code_id_promo_code_id_fk" FOREIGN KEY ("promo_code_id") REFERENCES "public"."promo_code"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "promo_code_redemption" ADD CONSTRAINT "promo_code_redemption_checkout_session_id_checkout_session_id_fk" FOREIGN KEY ("checkout_session_id") REFERENCES "public"."checkout_session"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gift_card_txn_gift_card_id_idx" ON "gift_card_transaction" USING btree ("gift_card_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gift_card_txn_checkout_session_id_idx" ON "gift_card_transaction" USING btree ("checkout_session_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "gift_card_txn_customer_email_idx" ON "gift_card_transaction" USING btree ("customer_email");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "gift_card_txn_purchase_unique_idx" ON "gift_card_transaction" USING btree ("gift_card_id") WHERE "gift_card_transaction"."type" = 'purchase';--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "gift_card_txn_checkout_unique_idx" ON "gift_card_transaction" USING btree ("gift_card_id","checkout_session_id") WHERE "gift_card_transaction"."checkout_session_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "promo_redemption_promo_code_id_idx" ON "promo_code_redemption" USING btree ("promo_code_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "promo_redemption_customer_email_idx" ON "promo_code_redemption" USING btree ("customer_email");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "promo_redemption_checkout_unique_idx" ON "promo_code_redemption" USING btree ("checkout_session_id") WHERE "promo_code_redemption"."checkout_session_id" IS NOT NULL;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "checkout_session" ADD CONSTRAINT "checkout_session_promo_code_id_promo_code_id_fk" FOREIGN KEY ("promo_code_id") REFERENCES "public"."promo_code"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "checkout_session" ADD CONSTRAINT "checkout_session_gift_card_id_gift_card_id_fk" FOREIGN KEY ("gift_card_id") REFERENCES "public"."gift_card"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "checkout_session" ADD CONSTRAINT "checkout_session_cart_id_cart_id_fk" FOREIGN KEY ("cart_id") REFERENCES "public"."cart"("id") ON DELETE set null ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "checkout_session_customer_email_idx" ON "checkout_session" USING btree ("customer_email");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "checkout_session_promo_code_id_idx" ON "checkout_session" USING btree ("promo_code_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "checkout_session_gift_card_id_idx" ON "checkout_session" USING btree ("gift_card_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "checkout_session_status_completed_at_idx" ON "checkout_session" USING btree ("status","completed_at");
