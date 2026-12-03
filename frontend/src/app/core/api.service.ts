import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { BulkRedactReport, ProcessedFile } from './models';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private apiUrl = environment.apiUrl;

  constructor(private http: HttpClient) {}

  // ---- Library ---------------------------------------------------------- //
  getRecentFiles(): Observable<ProcessedFile[]> {
    return this.http.get<ProcessedFile[]>(`${this.apiUrl}/api/recent`);
  }

  checkPathIntegrity(path: string): Observable<any> {
    return this.http.get(`${this.apiUrl}/api/check_path`, { params: { path } });
  }

  deleteRecent(id: string): Observable<any> {
    return this.http.delete(`${this.apiUrl}/api/recent/${id}`);
  }

  downloadFileUrl(path: string): string {
    return `${this.apiUrl}/api/download?path=${encodeURIComponent(path)}`;
  }

  /** Fetch a processed file as a Blob (e.g. to re-open it in the editor). */
  fetchFile(path: string): Observable<Blob> {
    return this.http.get(this.downloadFileUrl(path), { responseType: 'blob' });
  }

  // ---- Generic processor ------------------------------------------------ //
  /** POST to /api/process/<endpoint> with a pre-built FormData payload. */
  process(endpoint: string, formData: FormData): Observable<ProcessedFile | ProcessedFile[]> {
    return this.http.post<ProcessedFile | ProcessedFile[]>(`${this.apiUrl}/api/process/${endpoint}`, formData);
  }

  // ---- Typed convenience wrappers (used by the editor) ------------------ //
  annotate(file: File, ops: any): Observable<ProcessedFile> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('ops_str', JSON.stringify(ops));
    return this.http.post<ProcessedFile>(`${this.apiUrl}/api/process/annotate`, fd);
  }

  crop(file: File, rect: any, pages: string = ''): Observable<ProcessedFile> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('rect_str', JSON.stringify(rect));
    fd.append('pages', pages);
    return this.http.post<ProcessedFile>(`${this.apiUrl}/api/process/crop`, fd);
  }

  bulkRedact(file: File, opts: {
    passes: { mode: 'keep' | 'hide'; pages: string; zones: { x0: number; y0: number; x1: number; y1: number }[] }[];
    fill: 'black' | 'white'; verify: boolean; maxPlain: number; keywords: string;
  }): Observable<ProcessedFile & { report: BulkRedactReport | null }> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('passes_str', JSON.stringify(opts.passes));
    fd.append('fill', opts.fill);
    fd.append('verify', String(opts.verify));
    fd.append('max_plain', String(opts.maxPlain));
    fd.append('keywords', opts.keywords);
    return this.http.post<ProcessedFile & { report: BulkRedactReport | null }>(
      `${this.apiUrl}/api/process/bulk_redact`, fd);
  }
}
