ALTER TABLE "google_calendar_integration" ADD COLUMN IF NOT EXISTS "sync_token" text;--> statement-breakpoint
ALTER TABLE "google_calendar_integration" ADD COLUMN IF NOT EXISTS "watch_channel_id" text;--> statement-breakpoint
ALTER TABLE "google_calendar_integration" ADD COLUMN IF NOT EXISTS "watch_resource_id" text;--> statement-breakpoint
ALTER TABLE "google_calendar_integration" ADD COLUMN IF NOT EXISTS "watch_channel_token" text;--> statement-breakpoint
ALTER TABLE "google_calendar_integration" ADD COLUMN IF NOT EXISTS "watch_expiration" timestamp;
