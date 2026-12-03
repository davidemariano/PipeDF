import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { LibraryService } from '../../core/library.service';
import { findTool } from '../../core/tool-catalog';
import { ProcessedFile, ToolDef } from '../../core/models';

@Component({
  selector: 'app-tool',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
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
  errorMsg: string | null = null;
  result: ProcessedFile | null = null;
  results: ProcessedFile[] = [];

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private api: ApiService,
    private library: LibraryService,
  ) {}

  ngOnInit(): void {
    this.route.paramMap.subscribe((p) => {
      const id = p.get('id') || '';
      const tool = findTool(id);
      if (!tool) {
        this.router.navigate(['/']);
        return;
      }
      if (tool.interactive === 'editor') {
        this.router.navigate(['/editor'], { queryParams: { tool: tool.id } });
        return;
      }
      if (tool.interactive === 'bulk-redact') {
        this.router.navigate(['/bulk-redact']);
        return;
      }
      this.tool = tool;
      this.reset();
    });
  }

  reset(): void {
    this.files = [];
    this.fileA = null;
    this.fileB = null;
    this.result = null;
    this.results = [];
    this.errorMsg = null;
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
