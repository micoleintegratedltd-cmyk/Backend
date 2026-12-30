-- AlterTable
ALTER TABLE "catalog"."categories" ADD COLUMN     "group_id" UUID;

-- CreateTable
CREATE TABLE "catalog"."category_groups" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "category_groups_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "category_groups_slug_key" ON "catalog"."category_groups"("slug");

-- CreateIndex
CREATE INDEX "categories_group_id_idx" ON "catalog"."categories"("group_id");

-- AddForeignKey
ALTER TABLE "catalog"."categories" ADD CONSTRAINT "categories_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "catalog"."category_groups"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

