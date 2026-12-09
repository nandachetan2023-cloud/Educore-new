-- Add the quiz, assignment and embed lesson content types.
--
-- Before this, the course editor offered these types but the API and the
-- "FileType" enum only accepted video/audio/doc/file/pdf, so quiz lessons
-- failed to save and assignment/embed lessons were stored as articles.
-- ADD VALUE IF NOT EXISTS makes this safe to re-apply.

ALTER TYPE "FileType" ADD VALUE IF NOT EXISTS 'quiz';
ALTER TYPE "FileType" ADD VALUE IF NOT EXISTS 'assignment';
ALTER TYPE "FileType" ADD VALUE IF NOT EXISTS 'embed';
