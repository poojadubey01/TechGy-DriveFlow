ALTER TABLE "photos" ADD COLUMN "scene" text;--> statement-breakpoint
ALTER TABLE "photos" ADD COLUMN "night" boolean;--> statement-breakpoint
ALTER TABLE "photos" ADD COLUMN "subject" text;--> statement-breakpoint
ALTER TABLE "photos" ADD COLUMN "caption" text;--> statement-breakpoint
ALTER TABLE "photos" ADD COLUMN "tags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "photos" ADD COLUMN "analysis" text;--> statement-breakpoint
ALTER TABLE "photos" ADD COLUMN "analyzed_at" timestamp with time zone;--> statement-breakpoint
-- Existing photos: start from what their kind already says (a night shot counts as an outside view).
-- They are marked 'rules', so the photo analysis looks at them again when Claude is available.
UPDATE "photos" SET
  "scene" = CASE WHEN "kind" = 'interior' THEN 'interior' WHEN "kind" IN ('exterior', 'night') THEN 'exterior' ELSE NULL END,
  "night" = CASE WHEN "kind" IS NULL THEN NULL ELSE "kind" = 'night' END,
  "analysis" = CASE WHEN "kind" IS NULL THEN NULL ELSE 'rules' END;
