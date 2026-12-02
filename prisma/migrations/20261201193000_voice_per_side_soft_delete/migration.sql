-- AlterTable
ALTER TABLE `VoiceSubmission`
    ADD COLUMN `deletedByEmployeeAt` DATETIME(3) NULL,
    ADD COLUMN `deletedByAssigneeAt` DATETIME(3) NULL,
    ADD COLUMN `deletedByAdminAt` DATETIME(3) NULL;
