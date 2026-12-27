import { Module } from '@nestjs/common';
import { FileBackup } from './file-backup.service.js';

@Module({ providers: [FileBackup] })
export class FileBackupModule {}
