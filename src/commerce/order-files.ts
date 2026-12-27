import { unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanPhoto } from '../http/clean-photo.js';
import { filesDir, uploadTypes } from '../http/uploads.js';
import type { Order, OrderAttachment, OrderFile, OrderStatus } from './commerce.types.js';

/** What a traveller sends when a creator asks for files in a Priority DM: each up to 10 MB. */
export const maxOrderFileBytes = 10 * 1024 * 1024;
/** After one ask. The creator can ask again. */
export const maxFilesPerAsk = 5;
/** On one order, however often the creator asks. */
export const maxFilesPerOrder = 20;

/** The creator can ask, and the traveller can send, until the order is closed. */
export const takesFiles: OrderStatus[] = ['in_progress', 'delivered'];
/** Someone who gave the money back has no more use for the files. */
export const creatorOpensFiles: OrderStatus[] = ['in_progress', 'delivered', 'completed'];

export type FileAsk = { note: string; askedAt: string };

export const fileAsk = (order: Order) => order.details.fileAsk as FileAsk | undefined;

/** An upload, not one of the plain links a message can also carry. */
export const isOrderFile = (row: OrderAttachment): row is OrderFile => 'id' in row;

/** With the tickets of trips, so it is locked and copied like them. */
export const orderFilePath = (file: OrderFile) => join(filesDir(), 'plans', `${file.id}.${uploadTypes[file.mimeType].ext}`);

export const deleteOrderFiles = (files: OrderFile[]) => Promise.all(files.map((file) => unlink(orderFilePath(file)).catch(() => undefined)));

/** Where and when a picture was taken is nobody else's business. PDFs, WebP and HEIC stay as they are. */
export const withoutPlace = (bytes: Buffer, mimeType: string) => (mimeType === 'image/jpeg' || mimeType === 'image/png' ? cleanPhoto(bytes, mimeType) : bytes);
