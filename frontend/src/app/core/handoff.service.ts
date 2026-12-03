import { Injectable } from '@angular/core';

/**
 * In-memory hand-off of a File between pages (e.g. editor -> another tool),
 * for documents that are already loaded in the browser and may not exist on
 * the server. Single slot: only the latest hand-off is kept. The token travels
 * in the `handoff` query param; it does not survive a page reload.
 */
@Injectable({ providedIn: 'root' })
export class HandoffService {
  private slot: { token: string; file: File } | null = null;

  put(file: File): string {
    const token = Math.random().toString(36).slice(2, 10);
    this.slot = { token, file };
    return token;
  }

  get(token: string | null): File | null {
    return token && this.slot?.token === token ? this.slot.file : null;
  }
}
