import {
  Component, ElementRef, OnInit, ViewChild, AfterViewChecked, ChangeDetectorRef,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { pdfjsLib, PdfDocument } from '../../core/pdfjs';
import { ApiService } from '../../core/api.service';
import { LibraryService } from '../../core/library.service';
import { HandoffService } from '../../core/handoff.service';
import { ContinueMenuComponent } from '../../shared/continue-menu/continue-menu.component';

type Tool = 'select' | 'text' | 'highlight' | 'draw' | 'redact' | 'sign' | 'crop';

interface Annotation {
  id: number;
  type: 'text' | 'highlight' | 'redact' | 'draw' | 'image';
  page: number; // original 1-based page number
  // rect types (points)
  x0?: number; y0?: number; x1?: number; y1?: number;
  // text
  text?: string; size?: number; color?: number[];
  // draw
  points?: number[][]; width?: number;
  // image
  data?: string;
}

@Component({
  selector: 'app-editor',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, ContinueMenuComponent],
  templateUrl: './editor.component.html',
  styleUrl: './editor.component.css',
})
export class EditorComponent implements OnInit, AfterViewChecked {
  @ViewChild('canvas') canvasRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('overlay') overlayRef!: ElementRef<HTMLDivElement>;
  @ViewChild('sigPad') sigPadRef?: ElementRef<HTMLCanvasElement>;

  // doc state
  sourceFile: File | null = null;
  pdfDoc: PdfDocument | null = null;
  pageOrder: number[] = [];           // original page numbers in display order
  thumbs: Record<number, string> = {}; // original page -> dataURL
  rotations: Record<number, number> = {}; // original page -> extra rotation (90/180/270)
  currentIndex = 0;
  scale = 1.3;

  // tools
  tool: Tool = 'select';
  presetTool = '';
  textColor = '#1a56db';
  textSize = 16;
  drawColor = '#e5472d';
  highlightColor = '#ffeb3b';

  // annotations
  annotations: Annotation[] = [];
  private seq = 1;

  // interaction
  private drawing = false;
  private startPt = { x: 0, y: 0 };
  preview: { x: number; y: number; w: number; h: number } | null = null;
  private currentPath: number[][] = [];
  pathPreview = '';
  cropRect: Annotation | null = null;
  private movingId: number | null = null;
  private moveOffset = { x: 0, y: 0 };

  // signature
  showSigModal = false;
  signatureData: string | null = null;
  private sigDrawing = false;

  // ui
  pageW = 0;
  pageH = 0;
  busy = false;
  busyText = 'Caricamento...';
  toast: { type: 'ok' | 'err'; msg: string; path?: string; name?: string } | null = null;
  /** `src` or `h:<handoff>` of the document opened from the URL, to load it once. */
  private loadedSrc: string | null = null;
  isDragOver = false;
  private needsRender = false;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private api: ApiService,
    private library: LibraryService,
    private handoff: HandoffService,
    private cdr: ChangeDetectorRef,
  ) {}

  ngOnInit(): void {
    this.route.queryParamMap.subscribe((q) => {
      this.presetTool = q.get('tool') || '';
      this.applyPreset();
      const src = q.get('src');
      const name = q.get('name');
      // Load when arriving with a new `src` (also when the editor is already
      // open on another document, e.g. chaining editor -> editor).
      if (src && src !== this.loadedSrc) this.loadFromServer(src, name || 'documento.pdf');
      // `?handoff=`: a document passed in memory from another page.
      const h = q.get('handoff');
      if (h && !src && `h:${h}` !== this.loadedSrc) {
        this.loadedSrc = `h:${h}`;
        const file = this.handoff.get(h);
        if (file) this.loadFile(file);
        else this.toast = { type: 'err', msg: 'Il documento non è più disponibile: riaprilo dalla libreria.' };
      }
    });
  }

  ngAfterViewChecked(): void {
    if (this.needsRender && this.canvasRef) {
      this.needsRender = false;
      this.renderCurrent();
    }
  }

  private applyPreset(): void {
    const map: Record<string, Tool> = {
      redact: 'redact', sign: 'sign', crop: 'crop', edit: 'text', organize: 'select',
    };
    this.tool = map[this.presetTool] || 'select';
  }

  get presetTitle(): string {
    const titles: Record<string, string> = {
      redact: 'Censura PDF', sign: 'Firma PDF', crop: 'Ritaglia PDF',
      edit: 'Modifica PDF', organize: 'Organizza PDF',
    };
    return titles[this.presetTool] || 'Editor PDF';
  }

  // ---- loading ---------------------------------------------------------- //
  onDragOver(e: DragEvent) { e.preventDefault(); this.isDragOver = true; }
  onDragLeave(e: DragEvent) { e.preventDefault(); this.isDragOver = false; }
  onDrop(e: DragEvent) {
    e.preventDefault();
    this.isDragOver = false;
    const f = e.dataTransfer?.files?.[0];
    if (f) this.loadFile(f);
  }
  onFilePick(e: Event) {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (f) this.loadFile(f);
  }

  private async loadFromServer(path: string, name: string): Promise<void> {
    this.loadedSrc = path;
    this.busy = true; this.busyText = 'Apertura documento...';
    try {
      const blob = await this.api.fetchFile(path).toPromise();
      const file = new File([blob as Blob], name, { type: 'application/pdf' });
      await this.loadFile(file);
    } catch {
      this.toast = { type: 'err', msg: 'Impossibile aprire il documento dalla libreria.' };
      this.busy = false;
    }
  }

  async loadFile(file: File): Promise<void> {
    this.busy = true; this.busyText = 'Caricamento PDF...';
    this.cdr.detectChanges();
    try {
      const buf = await file.arrayBuffer();
      const doc = await pdfjsLib.getDocument({ data: buf }).promise;
      this.sourceFile = file;
      this.pdfDoc = doc;
      this.pageOrder = Array.from({ length: doc.numPages }, (_, i) => i + 1);
      this.thumbs = {};
      this.rotations = {};
      this.annotations = [];
      this.cropRect = null;
      this.currentIndex = 0;
      this.busy = false;
      this.needsRender = true;
      this.cdr.detectChanges();
      this.renderThumbnails();
    } catch {
      this.busy = false;
      this.toast = { type: 'err', msg: 'File PDF non valido o protetto da password.' };
      this.cdr.detectChanges();
    }
  }

  // ---- rendering -------------------------------------------------------- //
  get currentPage(): number { return this.pageOrder[this.currentIndex]; }

  async renderCurrent(): Promise<void> {
    if (!this.pdfDoc || !this.canvasRef) return;
    const page = await this.pdfDoc.getPage(this.currentPage);
    const viewport = page.getViewport({ scale: this.scale, rotation: this.viewRotation(page) });
    const canvas = this.canvasRef.nativeElement;
    const ctx = canvas.getContext('2d')!;
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    this.pageW = viewport.width;
    this.pageH = viewport.height;
    await page.render({ canvasContext: ctx, viewport }).promise;
    this.cdr.detectChanges();
  }

  private async renderThumbnails(): Promise<void> {
    if (!this.pdfDoc) return;
    for (const p of [...this.pageOrder]) {
      if (this.thumbs[p]) continue;
      await this.renderThumb(p);
    }
  }

  private async renderThumb(p: number): Promise<void> {
    if (!this.pdfDoc) return;
    const page = await this.pdfDoc.getPage(p);
    const vp = page.getViewport({ scale: 0.22, rotation: this.viewRotation(page) });
    const c = document.createElement('canvas');
    c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise;
    this.thumbs[p] = c.toDataURL();
    this.cdr.detectChanges();
  }

  /** Intrinsic page rotation plus the extra rotation applied in the editor. */
  private viewRotation(page: { rotate: number; pageNumber: number }): number {
    return (page.rotate + (this.rotations[page.pageNumber] || 0)) % 360;
  }

  goTo(i: number): void {
    if (i < 0 || i >= this.pageOrder.length) return;
    this.currentIndex = i;
    this.needsRender = true;
    this.renderCurrent();
  }

  setZoom(delta: number): void {
    this.scale = Math.min(3, Math.max(0.5, +(this.scale + delta).toFixed(2)));
    this.renderCurrent();
  }

  // ---- page operations -------------------------------------------------- //
  rotatePage(dir: number): void {
    const p = this.currentPage;
    const angle = (((this.rotations[p] || 0) + dir * 90) % 360 + 360) % 360;
    if (angle) this.rotations[p] = angle;
    else delete this.rotations[p];
    this.renderCurrent();
    this.renderThumb(p);
  }

  deletePage(i: number): void {
    if (this.pageOrder.length <= 1) return;
    const removed = this.pageOrder[i];
    this.pageOrder.splice(i, 1);
    this.annotations = this.annotations.filter((a) => a.page !== removed);
    delete this.rotations[removed];
    if (this.currentIndex >= this.pageOrder.length) this.currentIndex = this.pageOrder.length - 1;
    this.needsRender = true;
    this.renderCurrent();
  }

  movePage(i: number, dir: number): void {
    const j = i + dir;
    if (j < 0 || j >= this.pageOrder.length) return;
    [this.pageOrder[i], this.pageOrder[j]] = [this.pageOrder[j], this.pageOrder[i]];
    if (this.currentIndex === i) this.currentIndex = j;
    else if (this.currentIndex === j) this.currentIndex = i;
  }

  // ---- coordinate helpers ----------------------------------------------- //
  private rel(ev: PointerEvent) {
    const r = this.overlayRef.nativeElement.getBoundingClientRect();
    return { x: ev.clientX - r.left, y: ev.clientY - r.top };
  }
  toPt(px: number): number { return px / this.scale; }
  toPx(pt: number): number { return pt * this.scale; }

  get pageAnnotations(): Annotation[] {
    return this.annotations.filter((a) => a.page === this.currentPage);
  }
  get pageDrawings(): Annotation[] {
    return this.pageAnnotations.filter((a) => a.type === 'draw');
  }

  drawPath(a: Annotation): string {
    if (!a.points || a.points.length < 2) return '';
    return a.points.map((p, idx) => `${idx ? 'L' : 'M'}${this.toPx(p[0])},${this.toPx(p[1])}`).join(' ');
  }

  // ---- overlay pointer interactions ------------------------------------- //
  onPointerDown(ev: PointerEvent): void {
    if (!this.pdfDoc || this.tool === 'select') return;
    const t = ev.target as HTMLElement;
    if (t.closest('.anno')) return; // let element handlers manage moves/edits
    const p = this.rel(ev);
    try { this.overlayRef.nativeElement.setPointerCapture(ev.pointerId); } catch {}

    if (this.tool === 'text') {
      this.addText(this.toPt(p.x), this.toPt(p.y));
      return;
    }
    if (this.tool === 'sign' && !this.signatureData) {
      this.showSigModal = true;
      return;
    }
    if (this.tool === 'draw') {
      this.drawing = true;
      this.currentPath = [[this.toPt(p.x), this.toPt(p.y)]];
      this.pathPreview = `M${p.x},${p.y}`;
      return;
    }
    // rect tools: highlight, redact, sign, crop
    this.drawing = true;
    this.startPt = p;
    this.preview = { x: p.x, y: p.y, w: 0, h: 0 };
  }

  onPointerMove(ev: PointerEvent): void {
    if (!this.drawing) return;
    const p = this.rel(ev);
    if (this.tool === 'draw') {
      this.currentPath.push([this.toPt(p.x), this.toPt(p.y)]);
      this.pathPreview += ` L${p.x},${p.y}`;
      return;
    }
    this.preview = {
      x: Math.min(this.startPt.x, p.x),
      y: Math.min(this.startPt.y, p.y),
      w: Math.abs(p.x - this.startPt.x),
      h: Math.abs(p.y - this.startPt.y),
    };
  }

  onPointerUp(ev: PointerEvent): void {
    if (!this.drawing) return;
    this.drawing = false;

    if (this.tool === 'draw') {
      if (this.currentPath.length >= 2) {
        this.annotations.push({
          id: this.seq++, type: 'draw', page: this.currentPage,
          points: this.currentPath, color: this.hexToRgb(this.drawColor), width: 2.5,
        });
      }
      this.currentPath = [];
      this.pathPreview = '';
      return;
    }

    const pv = this.preview;
    this.preview = null;
    if (!pv || pv.w < 5 || pv.h < 5) return;
    const x0 = this.toPt(pv.x), y0 = this.toPt(pv.y);
    const x1 = this.toPt(pv.x + pv.w), y1 = this.toPt(pv.y + pv.h);

    if (this.tool === 'highlight') {
      this.annotations.push({ id: this.seq++, type: 'highlight', page: this.currentPage,
        x0, y0, x1, y1, color: this.hexToRgb(this.highlightColor) });
    } else if (this.tool === 'redact') {
      this.annotations.push({ id: this.seq++, type: 'redact', page: this.currentPage, x0, y0, x1, y1 });
    } else if (this.tool === 'sign' && this.signatureData) {
      this.annotations.push({ id: this.seq++, type: 'image', page: this.currentPage,
        x0, y0, x1, y1, data: this.signatureData });
    } else if (this.tool === 'crop') {
      this.cropRect = { id: -1, type: 'redact', page: this.currentPage, x0, y0, x1, y1 };
    }
  }

  private addText(x: number, y: number): void {
    const a: Annotation = {
      id: this.seq++, type: 'text', page: this.currentPage,
      x0: x, y0: y, text: '', size: this.textSize, color: this.hexToRgb(this.textColor),
    };
    this.annotations.push(a);
    setTimeout(() => {
      const el = document.getElementById('anno-' + a.id);
      el?.focus();
    });
  }

  onTextInput(a: Annotation, ev: Event): void {
    a.text = (ev.target as HTMLElement).innerText;
  }

  // move existing annotation (select tool)
  startMove(a: Annotation, ev: PointerEvent): void {
    if (this.tool !== 'select' && a.type !== 'text' && a.type !== 'image') return;
    ev.stopPropagation();
    const p = this.rel(ev);
    this.movingId = a.id;
    this.moveOffset = { x: p.x - this.toPx(a.x0!), y: p.y - this.toPx(a.y0!) };
    try { (ev.target as HTMLElement).setPointerCapture(ev.pointerId); } catch {}
  }
  onMoveMove(ev: PointerEvent): void {
    if (this.movingId === null) return;
    const a = this.annotations.find((x) => x.id === this.movingId);
    if (!a) return;
    const p = this.rel(ev);
    const nx = this.toPt(p.x - this.moveOffset.x);
    const ny = this.toPt(p.y - this.moveOffset.y);
    const dx = nx - a.x0!, dy = ny - a.y0!;
    a.x0! += dx; a.y0! += dy;
    if (a.x1 !== undefined) { a.x1 += dx; a.y1! += dy; }
  }
  endMove(): void { this.movingId = null; }

  removeAnno(a: Annotation, ev?: Event): void {
    ev?.stopPropagation();
    this.annotations = this.annotations.filter((x) => x.id !== a.id);
  }

  // ---- signature pad ---------------------------------------------------- //
  sigStart(ev: PointerEvent) {
    this.sigDrawing = true;
    const c = this.sigPadRef!.nativeElement;
    const ctx = c.getContext('2d')!;
    const r = c.getBoundingClientRect();
    ctx.beginPath();
    ctx.moveTo(ev.clientX - r.left, ev.clientY - r.top);
    ctx.lineWidth = 2.5; ctx.lineCap = 'round'; ctx.strokeStyle = '#0b2a6b';
  }
  sigMove(ev: PointerEvent) {
    if (!this.sigDrawing) return;
    const c = this.sigPadRef!.nativeElement;
    const ctx = c.getContext('2d')!;
    const r = c.getBoundingClientRect();
    ctx.lineTo(ev.clientX - r.left, ev.clientY - r.top);
    ctx.stroke();
  }
  sigEnd() { this.sigDrawing = false; }
  clearSig() {
    const c = this.sigPadRef!.nativeElement;
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
  }
  confirmSig() {
    const c = this.sigPadRef!.nativeElement;
    this.signatureData = c.toDataURL('image/png');
    this.showSigModal = false;
  }
  uploadSig(ev: Event) {
    const f = (ev.target as HTMLInputElement).files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => { this.signatureData = reader.result as string; this.showSigModal = false; this.cdr.detectChanges(); };
    reader.readAsDataURL(f);
  }

  // ---- save / apply ----------------------------------------------------- //
  hasEdits(): boolean {
    return this.annotations.length > 0 || this.pageOrder.length !== (this.pdfDoc?.numPages || 0)
      || !this.isOriginalOrder() || Object.keys(this.rotations).length > 0;
  }
  private isOriginalOrder(): boolean {
    return this.pageOrder.every((p, i) => p === i + 1);
  }

  save(): void {
    if (!this.sourceFile) return;
    const ops: any = {
      texts: [], highlights: [], redactions: [], drawings: [], images: [],
      rotations: Object.entries(this.rotations).map(([page, angle]) => ({ page: +page, angle })),
      order: this.pageOrder,
    };
    for (const a of this.annotations) {
      if (a.type === 'text' && a.text?.trim()) {
        ops.texts.push({ page: a.page, x: a.x0, y: a.y0, text: a.text, size: a.size, color: a.color });
      } else if (a.type === 'highlight') {
        ops.highlights.push({ page: a.page, x0: a.x0, y0: a.y0, x1: a.x1, y1: a.y1, color: a.color, opacity: 0.4 });
      } else if (a.type === 'redact') {
        ops.redactions.push({ page: a.page, x0: a.x0, y0: a.y0, x1: a.x1, y1: a.y1 });
      } else if (a.type === 'draw') {
        ops.drawings.push({ page: a.page, points: a.points, color: a.color, width: a.width });
      } else if (a.type === 'image') {
        ops.images.push({ page: a.page, x: a.x0, y: a.y0, w: a.x1! - a.x0!, h: a.y1! - a.y0!, data: a.data });
      }
    }
    this.busy = true; this.busyText = 'Salvataggio modifiche...';
    this.api.annotate(this.sourceFile, ops).subscribe({
      next: (res) => {
        this.busy = false;
        this.library.notifyChange();
        this.toast = { type: 'ok', msg: 'Modifiche salvate con successo.', path: res.output_path, name: res.filename };
      },
      error: (err) => {
        this.busy = false;
        this.toast = { type: 'err', msg: err?.error?.detail || 'Errore durante il salvataggio.' };
      },
    });
  }

  applyCrop(): void {
    if (!this.sourceFile || !this.cropRect) return;
    this.busy = true; this.busyText = 'Applicazione ritaglio...';
    const rect = { x0: this.cropRect.x0, y0: this.cropRect.y0, x1: this.cropRect.x1, y1: this.cropRect.y1 };
    this.api.crop(this.sourceFile, rect, '').subscribe({
      next: (res) => {
        this.busy = false;
        this.cropRect = null;
        this.library.notifyChange();
        this.toast = { type: 'ok', msg: 'PDF ritagliato con successo.', path: res.output_path, name: res.filename };
      },
      error: (err) => {
        this.busy = false;
        this.toast = { type: 'err', msg: err?.error?.detail || 'Errore durante il ritaglio.' };
      },
    });
  }

  downloadResult(): void {
    if (this.toast?.path) window.open(this.api.downloadFileUrl(this.toast.path), '_blank');
  }

  /** Re-open the file just saved in this editor, to keep working on it. */
  continueHere(): void {
    const t = this.toast;
    if (!t?.path) return;
    this.toast = null;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { src: t.path, name: t.name || 'documento.pdf', handoff: null },
      queryParamsHandling: 'merge',
    });
  }

  closeDoc(): void {
    this.loadedSrc = null;
    const q = this.route.snapshot.queryParamMap;
    if (q.has('src') || q.has('handoff')) {
      this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { src: null, name: null, handoff: null },
        queryParamsHandling: 'merge',
      });
    }
    this.pdfDoc = null;
    this.sourceFile = null;
    this.annotations = [];
    this.rotations = {};
    this.toast = null;
  }

  // ---- utils ------------------------------------------------------------ //
  hexToRgb(hex: string): number[] {
    const h = hex.replace('#', '');
    return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
  }
  rgbCss(c?: number[]): string {
    if (!c) return '#000';
    return `rgb(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)})`;
  }
}
