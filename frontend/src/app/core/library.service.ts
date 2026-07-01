import { Injectable } from '@angular/core';
import { Subject } from 'rxjs';

/** Lightweight pub/sub so the sidebar can refresh after any operation. */
@Injectable({ providedIn: 'root' })
export class LibraryService {
  private _changed = new Subject<void>();
  changed$ = this._changed.asObservable();

  notifyChange(): void {
    this._changed.next();
  }
}
