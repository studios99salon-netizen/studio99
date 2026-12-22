/** What History & control can erase for good: client imports that were undone, and the backups still holding them. */
export interface EraseWaiting {
  imports: { at: number; by: string; summary: string; records: number }[];
  /** History entries about those records: each one's creation, any change, and its removal. */
  entries: number;
  /** Backup files saved while the erased records were stored. Only counted once their history is erased. */
  backups: { name: string; savedAt: number }[];
}
export interface EraseHistoryResult { erased: number }
export interface EraseBackupsResult { fresh: string; removed: string[] }
/** Typed by the owner, because erasing cannot be undone. */
export const ERASE_WORD = 'ERASE';
