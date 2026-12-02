-- CreateTable
CREATE TABLE `VoiceCategory` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(100) NOT NULL,
    `description` VARCHAR(255) NULL,
    `isConfidential` BOOLEAN NOT NULL DEFAULT false,
    `isActive` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `VoiceCategory_name_key`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `VoiceSubmission` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `referenceId` VARCHAR(40) NOT NULL,
    `employeeId` INTEGER NOT NULL,
    `categoryId` INTEGER NOT NULL,
    `departmentId` INTEGER NULL,
    `type` ENUM('FEEDBACK', 'SUGGESTION', 'COMPLAINT', 'GRIEVANCE', 'APPRECIATION') NOT NULL DEFAULT 'FEEDBACK',
    `subject` VARCHAR(200) NOT NULL,
    `description` TEXT NOT NULL,
    `isAnonymous` BOOLEAN NOT NULL DEFAULT false,
    `isConfidential` BOOLEAN NOT NULL DEFAULT false,
    `status` ENUM('NEW', 'UNDER_REVIEW', 'IN_PROGRESS', 'RESOLVED', 'REJECTED') NOT NULL DEFAULT 'NEW',
    `priority` ENUM('LOW', 'MEDIUM', 'HIGH', 'URGENT') NOT NULL DEFAULT 'MEDIUM',
    `assignedToId` INTEGER NULL,
    `actionTaken` TEXT NULL,
    `resolutionReason` TEXT NULL,
    `resolvedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `VoiceSubmission_referenceId_key`(`referenceId`),
    INDEX `VoiceSubmission_employeeId_idx`(`employeeId`),
    INDEX `VoiceSubmission_assignedToId_idx`(`assignedToId`),
    INDEX `VoiceSubmission_categoryId_idx`(`categoryId`),
    INDEX `VoiceSubmission_departmentId_idx`(`departmentId`),
    INDEX `VoiceSubmission_status_idx`(`status`),
    INDEX `VoiceSubmission_priority_idx`(`priority`),
    INDEX `VoiceSubmission_type_idx`(`type`),
    INDEX `VoiceSubmission_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `VoiceMessage` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `submissionId` INTEGER NOT NULL,
    `senderId` INTEGER NOT NULL,
    `message` TEXT NOT NULL,
    `isInternal` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `VoiceMessage_submissionId_idx`(`submissionId`),
    INDEX `VoiceMessage_senderId_idx`(`senderId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `VoiceSubmission` ADD CONSTRAINT `VoiceSubmission_employeeId_fkey` FOREIGN KEY (`employeeId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `VoiceSubmission` ADD CONSTRAINT `VoiceSubmission_assignedToId_fkey` FOREIGN KEY (`assignedToId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `VoiceSubmission` ADD CONSTRAINT `VoiceSubmission_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `VoiceCategory`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `VoiceSubmission` ADD CONSTRAINT `VoiceSubmission_departmentId_fkey` FOREIGN KEY (`departmentId`) REFERENCES `Department`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `VoiceMessage` ADD CONSTRAINT `VoiceMessage_submissionId_fkey` FOREIGN KEY (`submissionId`) REFERENCES `VoiceSubmission`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `VoiceMessage` ADD CONSTRAINT `VoiceMessage_senderId_fkey` FOREIGN KEY (`senderId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
