import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { LibraryService } from '../../core/library.service';
import { HandoffService } from '../../core/handoff.service';
import { findTool } from '../../core/tool-catalog';
import { ProcessedFile, ToolDef } from '../../core/models';
import { ContinueMenuComponent } from '../../shared/continue-menu/continue-menu.component';

@Component({
  selector: 'app-tool',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, ContinueMenuComponent],
  templateUrl: './tool.component.html',
  styleUrl: './tool.component.css',
})
export class ToolComponent implements OnInit {
  tool!: ToolDef;
  files: File[] = [];
  fileA: File | null = null;
  fileB: File | null = null;
  params: Record<string, any> = {};
  ranges: { start: number; end: number }[] = [];

  isDragOver = false;
  isProcessing = false;
  isLoadingSrc = false;
  /** Name of the file carried over from a previous operation, if any. */
  chainedFrom: string | null = null;
  private routeKey = '';
  errorMsg: string | null = null;
  result: ProcessedFile | null = null;
  results: ProcessedFile[] = [];

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private api: ApiService,
    private library: LibraryService,
    private handoff: HandoffService,
  ) {}

  ngOnInit(): void {
    // Tool id and the optional `src`/`name` query params can change together
    // while the component is reused: read both from the snapshot (already
    // updated when either observable fires) and react once per navigation.
    this.route.paramMap.subscribe(() => this.syncWithRoute());
    this.route.queryParamMap.subscribe(() => this.syncWithRoute());
  }

  private syncWithRoute(): void {
    const snap = this.route.snapshot;
    const id = snap.paramMap.get('id') || '';
    const src = snap.queryParamMap.get('src');
    const name = snap.queryParamMap.get('name') || 'documento.pdf';
    const h = snap.queryParamMap.get('handoff');
    const key = `${id}|${src ?? ''}|${h ?? ''}`;
    if (key === this.routeKey) return;
    this.routeKey = key;

    const tool = findTool(id);
    if (!tool) {
      this.router.navigate(['/']);
      return;
    }
    if (tool.interactive === 'editor') {
      this.router.navigate(['/editor'], { queryParams: { ...snap.queryParams, tool: tool.id } });
      return;
    }
    if (tool.interactive === 'bulk-redact') {
      this.router.navigate(['/bulk-redact'], { queryParams: snap.queryParams });
      return;
    }
    this.tool = tool;
    this.reset();
    if (src) this.loadFromServer(src, name);
    else if (h) {
      const file = this.handoff.get(h);
      if (file) this.useFile(file);
      else this.errorMsg = 'Il documento non è più disponibile: riaprilo dalla libreria.';
    }
  }

  private useFile(file: File): void {
    if (this.tool.twoFiles) this.fileA = file;
    else this.files = [file];
    this.chainedFrom = file.name;
  }

  /** Pre-load a file produced by a previous operation as this tool's input. */
  private loadFromServer(path: string, name: string): void {
    this.isLoadingSrc = true;
    this.api.fetchFile(path).subscribe({
      next: (blob) => {
        this.isLoadingSrc = false;
        this.useFile(new File([blob], name, { type: blob.type || 'application/pdf' }));
      },
      error: () => {
        this.isLoadingSrc = false;
        this.errorMsg = 'Impossibile caricare il documento elaborato in precedenza.';
      },
    });
  }

  /** True while the carried-over file is still the selected input. */
  get isChained(): boolean {
    if (!this.chainedFrom) return false;
    const f = this.tool.twoFiles ? this.fileA : this.files[0];
    return f?.name === this.chainedFrom;
  }

  /** "Elabora un altro": start from an empty form, dropping any carried-over file. */
  startOver(): void {
    if (this.route.snapshot.queryParamMap.keys.length) {
      this.router.navigate(['/tool', this.tool.id]);
    } else {
      this.reset();
    }
  }

  reset(): void {
    this.files = [];
    this.fileA = null;
    this.fileB = null;
    this.result = null;
    this.results = [];
    this.errorMsg = null;
    this.chainedFrom = null;
    this.params = {};
    (this.tool.params || []).forEach((pr) => (this.params[pr.key] = pr.default));
    this.ranges = this.tool.ranges ? [{ start: 1, end: 1 }] : [];
  }

  // ---- file handling ---------------------------------------------------- //
  onDragOver(e: DragEvent) { e.preventDefault(); this.isDragOver = true; }
  onDragLeave(e: DragEvent) { e.preventDefault(); this.isDragOver = false; }

  onDrop(e: DragEvent) {
    e.preventDefault();
    this.isDragOver = false;
    if (e.dataTransfer?.files?.length) this.addFiles(Array.from(e.dataTransfer.files));
  }

  onFileInput(e: Event) {
    const input = e.target as HTMLInputElement;
    if (input.files?.length) this.addFiles(Array.from(input.files));
    input.value = '';
  }

  private addFiles(incoming: File[]) {
    if (this.tool.multiple) {
      this.files = [...this.files, ...incoming];
    } else {
      this.files = [incoming[0]];
    }
  }

  removeFile(i: number) { this.files.splice(i, 1); }
  moveFile(i: number, dir: number) {
    const j = i + dir;
    if (j < 0 || j >= this.files.length) return;
    [this.files[i], this.files[j]] = [this.files[j], this.files[i]];
  }

  addRange(): void { this.ranges.push({ start: 1, end: 1 }); }
  removeRange(i: number): void { this.ranges.splice(i, 1); }

  onPick(which: 'a' | 'b', e: Event) {
    const input = e.target as HTMLInputElement;
    if (input.files?.length) {
      if (which === 'a') this.fileA = input.files[0];
      else this.fileB = input.files[0];
    }
  }

  get canProcess(): boolean {
    if (this.isProcessing) return false;
    if (this.tool.twoFiles) return !!(this.fileA && this.fileB);
    if (this.tool.multiple) return this.files.length >= (this.tool.minFiles || 1);
    if (this.tool.ranges) return this.files.length === 1 && this.ranges.length > 0;
    return this.files.length === 1;
  }

  // ---- processing ------------------------------------------------------- //
  process(): void {
    if (!this.canProcess) return;
    this.isProcessing = true;
    this.errorMsg = null;
    this.result = null;
    this.results = [];

    const fd = new FormData();
    if (this.tool.twoFiles) {
      fd.append('file_a', this.fileA!);
      fd.append('file_b', this.fileB!);
    } else if (this.tool.multiple) {
      this.files.forEach((f) => fd.append('files', f));
      if (this.tool.endpoint === 'images_to_pdf') fd.append('tool', this.tool.name);
    } else {
      fd.append('file', this.files[0]);
    }
    (this.tool.params || []).forEach((pr) => {
      let v = this.params[pr.key];
      if (v === undefined || v === null) v = '';
      fd.append(pr.key, String(v));
    });
    if (this.tool.ranges) {
      const payload = this.ranges.map((r) => [Number(r.start) || 1, Number(r.end) || 1]);
      fd.append('ranges_str', JSON.stringify(payload));
    }

    this.api.process(this.tool.endpoint, fd).subscribe({
      next: (res) => {
        this.isProcessing = false;
        if (Array.isArray(res)) {
          this.results = res;
        } else {
          this.result = res;
        }
        this.library.notifyChange();
      },
      error: (err) => {
        this.isProcessing = false;
        this.errorMsg = err?.error?.detail || 'Errore durante l\'elaborazione del file.';
      },
    });
  }

  download(file?: ProcessedFile): void {
    const f = file || this.result;
    if (f) window.open(this.api.downloadFileUrl(f.output_path), '_blank');
  }

  sizeMB(bytes: number): string { return (bytes / 1024 / 1024).toFixed(2); }
}
