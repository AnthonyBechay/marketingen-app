-- AlterTable
ALTER TABLE "QueueItem" ADD COLUMN     "closedAt" TIMESTAMP(3),
ADD COLUMN     "postId" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'queued';

-- CreateTable
CREATE TABLE "ManualPublication" (
    "id" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "platform" "SocialProvider" NOT NULL,
    "postedAt" TIMESTAMP(3) NOT NULL,
    "url" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ManualPublication_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ManualPublication_postId_idx" ON "ManualPublication"("postId");

-- CreateIndex
CREATE UNIQUE INDEX "ManualPublication_postId_platform_key" ON "ManualPublication"("postId", "platform");

-- CreateIndex
CREATE INDEX "QueueItem_projectId_status_position_idx" ON "QueueItem"("projectId", "status", "position");

-- AddForeignKey
ALTER TABLE "ManualPublication" ADD CONSTRAINT "ManualPublication_postId_fkey" FOREIGN KEY ("postId") REFERENCES "Post"("id") ON DELETE CASCADE ON UPDATE CASCADE;

