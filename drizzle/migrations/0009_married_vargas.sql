CREATE INDEX `idx_dp_video_learning_clip_disliked_created_at` ON `dp_video_learning_clip` (`disliked`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_dp_video_learning_clip_video_name` ON `dp_video_learning_clip` (`video_name`);--> statement-breakpoint
CREATE INDEX `idx_dp_video_learning_clip_word_clip_key` ON `dp_video_learning_clip_word` (`clip_key`);