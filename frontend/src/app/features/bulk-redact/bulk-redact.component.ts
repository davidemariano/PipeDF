import { ChangeDetectorRef, Component, ElementRef, OnInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { pdfjsLib, PdfDocument } from '../../core/pdfjs';
import { ApiService } from '../../core/api.service';
import { LibraryService } from '../../core/library.service';
import { HandoffService } from '../../core/handoff.service';
import { BulkRedactReport } from '../../core/models';
import { ContinueMenuComponent } from '../../shared/continue-menu/continue-menu.component';

type Mode = 'keep' | 'hide';
type View = 'source' | 'result';

/** A zone in fractions (0..1) of the visible page: the same on every page. */
interface Rect { x0: number; y0: number; x1: number; y1: number; }
interface Zone extends Rect { id: number; }

/** A committed group of zones, applied to its own set of pages. */
interface Block {
  id: number;
  mode: Mode;
  pages: string; // '' = every page
  zones: Rect[];
}

interface Template {
  name: string;
  blocks?: Omit<Block, 'id'>[];
  // legacy format (single set of zones on every page)
  mode?: Mode;
  zones?: Rect[];
}

const TEMPLATE_KEY = 'pipedf.bulkRedact.templates';
const MIN_ZONE = 0.005;

/** Parse "1-3,5,8-" into a sorted list of valid 1-based pages. */
function parsePages(expr: string, max: number): number[] {
  if (!expr.trim()) return Array.from({ length: max }, (_, i) => i + 1);
  const set = new Set<number>();
  for (const chunk of expr.replace(/\s/g, '').split(',')) {
    if (!chunk) continue;
    if (chunk.includes('-')) {
      const [a, b] = chunk.split('-');
      let s = a ? +a : 1, e = b ? +b : max;
      if (isNaN(s) || isNaN(e)) continue;
      if (s > e) [s, e] = [e, s];
      for (let i = s; i <= e; i++) if (i >= 1 && i <= max) set.add(i);
    } else if (+chunk >= 1 && +chunk <= max) {
      set.add(+chunk);
    }
  }
  return [...set].sort((x, y) => x - y);
}

/** Format a list of pages compactly: [1,2,3,5] -> "1-3,5". */
function formatPages(pages: number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i];
    while (i + 1 < sorted.length && sorted[i + 1] === sorted[i] + 1) i++;
    parts.push(start === sorted[i] ? `${start}` : `${start}-${sorted[i]}`);
  }
  return parts.join(',');
}

@Component({
  selector: 'app-bulk-redact',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, ContinueMenuComponent],
  templateUrl: './bulk-redact.component.html',
  styleUrl: './bulk-redact.component.css',
})
export class BulkRedactComponent implements OnInit {
  @ViewChild('canvas') canvasRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('overlay') overlayRef?: ElementRef<HTMLDivElement>;

  // documents
  sourceFile: File | null = null;
  sourceDoc: PdfDocument | null = null;
  resultDoc: PdfDocument | null = null;
  view: View = 'source';
  numPages = 0;
  currentPage = 1;
  scale = 1.2;
  pageW = 0;
  pageH = 0;
  thumbs: Record<View, Record<number, string>> = { source: {}, result: {} };

  // draft (zones being drawn, not yet added)
  mode: Mode = 'keep';
  zones: Zone[] = [];
  selectedId: number | null = null;
  pageScope: 'all' | 'custom' = 'all';
  pagesExpr = '';

  // committed blocks
  blocks: Block[] = [];
  private seq = 1;

  // export options
  fill: 'black' | 'white' = 'black';
  verify = true;
  maxPlain = 300;
  keywords = 'netto, lordo, IBAN';

  // saved templates
  templates: Template[] = [];
  templateName = '';
  selectedTemplate = '';

  // interaction
  preview: { x: number; y: number; w: number; h: number } | null = null;
  private drag: {
    kind: 'draw' | 'move' | 'resize';
    startX: number; startY: number;
    zone?: Zone; orig?: Zone;
  } | null = null;

  // ui
  busy = false;
  busyText = '';
  isDragOver = false;
  error: string | null = null;
  notice: string | null = null;
  result: { path: string; name: string; report: BulkRedactReport | null; pages: number } | null = null;
  resultStale = false;
  private renderToken = 0;

  constructor(
    private api: ApiService,
    private library: LibraryService,
    private router: Router,
    private route: ActivatedRoute,
    private handoff: HandoffService,
    private cdr: ChangeDetectorRef,
  ) {
    this.templates = this.readTemplates();
  }

  private loadedSrc: string | null = null;

  ngOnInit(): void {
    // `?src=&name=`: open a file produced by a previous operation.
    this.route.queryParamMap.subscribe((q) => {
      const src = q.get('src');
      if (src && src !== this.loadedSrc) this.loadFromServer(src, q.get('name') || 'documento.pdf');
      const h = q.get('handoff');
      if (h && !src && `h:${h}` !== this.loadedSrc) {
        this.loadedSrc = `h:${h}`;
        const file = this.handoff.get(h);
        if (file) this.loadFile(file);
        else this.error = 'Il documento non è più disponibile: riaprilo dalla libreria.';
      }
    });
  }

  private async loadFromServer(path: string, name: string): Promise<void> {
    this.loadedSrc = path;
    this.busy = true; this.busyText = 'Apertura documento...';
    try {
      const blob = await this.api.fetchFile(path).toPromise();
      await this.loadFile(new File([blob as Blob], name, { type: 'application/pdf' }));
    } catch {
      this.busy = false;
      this.error = 'Impossibile aprire il documento elaborato in precedenza.';
    }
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
    const input = e.target as HTMLInputElement;
    const f = input.files?.[0];
    if (f) this.loadFile(f);
    input.value = '';
  }

  async loadFile(file: File): Promise<void> {
    this.busy = true; this.busyText = 'Caricamento PDF...'; this.error = null;
    this.cdr.detectChanges();
    try {
      const doc = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      this.sourceFile = file;
      this.sourceDoc = doc;
      this.resultDoc = null;
      this.result = null;
      this.view = 'source';
      this.numPages = doc.numPages;
      this.currentPage = 1;
      this.thumbs = { source: {}, result: {} };
      this.busy = false;
      this.cdr.detectChanges();
      await this.renderCurrent();
      this.renderThumbnails('source');
    } catch {
      this.busy = false;
      this.error = 'File PDF non valido o protetto da password.';
      this.cdr.detectChanges();
    }
  }

  closeDoc(): void {
    this.loadedSrc = null;
    if (this.route.snapshot.queryParamMap.keys.length) {
      this.router.navigate([], { relativeTo: this.route, queryParams: {} });
    }
    this.sourceDoc = null;
    this.resultDoc = null;
    this.sourceFile = null;
    this.result = null;
    this.blocks = [];
    this.zones = [];
    this.pagesExpr = '';
    this.thumbs = { source: {}, result: {} };
  }

  // ---- rendering -------------------------------------------------------- //
  get activeDoc(): PdfDocument | null {
    return this.view === 'result' ? this.resultDoc : this.sourceDoc;
  }

  async renderCurrent(): Promise<void> {
    const doc = this.activeDoc;
    const canvas = this.canvasRef?.nativeElement;
    if (!doc || !canvas) return;
    const token = ++this.renderToken;
    const page = await doc.getPage(Math.min(this.currentPage, doc.numPages));
    const viewport = page.getViewport({ scale: this.scale });
    // Render off-screen first so a slow page never paints over a newer one.
    const off = document.createElement('canvas');
    off.width = viewport.width; off.height = viewport.height;
    await page.render({ canvasContext: off.getContext('2d')!, viewport }).promise;
    if (token !== this.renderToken) return;
    canvas.width = off.width; canvas.height = off.height;
    canvas.getContext('2d')!.drawImage(off, 0, 0);
    this.pageW = viewport.width;
    this.pageH = viewport.height;
    this.cdr.detectChanges();
  }

  private async renderThumbnails(view: View): Promise<void> {
    const doc = view === 'result' ? this.resultDoc : this.sourceDoc;
    if (!doc) return;
    for (let p = 1; p <= doc.numPages; p++) {
      if ((view === 'result' ? this.resultDoc : this.sourceDoc) !== doc) return; // doc changed
      if (this.thumbs[view][p]) continue;
      const page = await doc.getPage(p);
      const vp = page.getViewport({ scale: 0.2 });
      const c = document.createElement('canvas');
      c.width = vp.width; c.height = vp.height;
      await page.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise;
      this.thumbs[view][p] = c.toDataURL();
      this.cdr.detectChanges();
    }
  }

  get pageList(): number[] {
    return Array.from({ length: this.numPages }, (_, i) => i + 1);
  }

  goTo(p: number): void {
    if (p < 1 || p > this.numPages) return;
    this.currentPage = p;
    this.renderCurrent();
  }

  setZoom(delta: number): void {
    this.scale = Math.min(3, Math.max(0.5, +(this.scale + delta).toFixed(2)));
    this.renderCurrent();
  }

  setView(v: View): void {
    if (v === 'result' && !this.resultDoc) return;
    this.view = v;
    this.selectedId = null;
    this.cdr.detectChanges();
    this.renderCurrent();
  }

  // ---- page selection for the draft ------------------------------------ //
  private targetsCache = { key: '', pages: new Set<number>() };

  /** Pages the zones being drawn will be added to. */
  get draftTargets(): Set<number> {
    const key = `${this.pageScope}|${this.pagesExpr}|${this.numPages}`;
    if (this.targetsCache.key !== key) {
      const pages = this.pageScope === 'all'
        ? parsePages('', this.numPages)
        : this.pagesExpr.trim() ? parsePages(this.pagesExpr, this.numPages) : [];
      this.targetsCache = { key, pages: new Set(pages) };
    }
    return this.targetsCache.pages;
  }

  get targetCount(): number { return this.draftTargets.size; }

  isTarget(p: number): boolean { return this.draftTargets.has(p); }

  togglePage(p: number, ev: Event): void {
    ev.stopPropagation();
    const set = new Set(this.pageScope === 'custom' ? this.draftTargets : []);
    if (set.has(p)) set.delete(p); else set.add(p);
    this.pageScope = 'custom';
    this.pagesExpr = formatPages([...set]);
  }

  selectCurrentPage(): void {
    this.pageScope = 'custom';
    this.pagesExpr = `${this.currentPage}`;
  }

  // ---- zone drawing / editing ------------------------------------------ //
  private rel(ev: PointerEvent) {
    const r = this.overlayRef!.nativeElement.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)),
    };
  }

  onPointerDown(ev: PointerEvent): void {
    if (this.view !== 'source' || !this.overlayRef) return;
    const target = ev.target as HTMLElement;
    if (target.closest('.zone-del')) return; // handled by the button itself
    const p = this.rel(ev);
    try { this.overlayRef.nativeElement.setPointerCapture(ev.pointerId); } catch {}

    const zoneEl = target.closest('[data-zone]') as HTMLElement | null;
    if (zoneEl) {
      const zone = this.zones.find((z) => z.id === +zoneEl.dataset['zone']!);
      if (!zone) return;
      this.selectedId = zone.id;
      this.drag = {
        kind: target.closest('.zone-handle') ? 'resize' : 'move',
        startX: p.x, startY: p.y, zone, orig: { ...zone },
      };
      return;
    }
    this.selectedId = null;
    this.drag = { kind: 'draw', startX: p.x, startY: p.y };
    this.preview = { x: p.x, y: p.y, w: 0, h: 0 };
  }

  onPointerMove(ev: PointerEvent): void {
    if (!this.drag) return;
    const p = this.rel(ev);
    const d = this.drag;
    if (d.kind === 'draw') {
      this.preview = {
        x: Math.min(d.startX, p.x), y: Math.min(d.startY, p.y),
        w: Math.abs(p.x - d.startX), h: Math.abs(p.y - d.startY),
      };
      return;
    }
    const z = d.zone!, o = d.orig!;
    const dx = p.x - d.startX, dy = p.y - d.startY;
    if (d.kind === 'move') {
      const w = o.x1 - o.x0, h = o.y1 - o.y0;
      z.x0 = Math.min(1 - w, Math.max(0, o.x0 + dx));
      z.y0 = Math.min(1 - h, Math.max(0, o.y0 + dy));
      z.x1 = z.x0 + w;
      z.y1 = z.y0 + h;
    } else {
      z.x1 = Math.min(1, Math.max(o.x0 + MIN_ZONE, o.x1 + dx));
      z.y1 = Math.min(1, Math.max(o.y0 + MIN_ZONE, o.y1 + dy));
    }
  }

  onPointerUp(): void {
    const d = this.drag;
    this.drag = null;
    if (!d || d.kind !== 'draw') return;
    const pv = this.preview;
    this.preview = null;
    if (!pv || pv.w < MIN_ZONE * 2 || pv.h < MIN_ZONE * 2) return;
    const z: Zone = { id: this.seq++, x0: pv.x, y0: pv.y, x1: pv.x + pv.w, y1: pv.y + pv.h };
    this.zones.push(z);
    this.selectedId = z.id;
  }

  removeZone(z: Zone, ev?: Event): void {
    ev?.stopPropagation();
    ev?.preventDefault();
    this.zones = this.zones.filter((x) => x.id !== z.id);
    if (this.selectedId === z.id) this.selectedId = null;
  }

  clearZones(): void {
    this.zones = [];
    this.selectedId = null;
  }

  pct(v: number): string { return (v * 100).toFixed(3) + '%'; }

  // ---- blocks ----------------------------------------------------------- //
  private blockPagesCache = new Map<string, Set<number>>();

  private blockPages(b: Block): Set<number> {
    const key = `${b.pages}|${this.numPages}`;
    let set = this.blockPagesCache.get(key);
    if (!set) {
      set = new Set(parsePages(b.pages, this.numPages));
      this.blockPagesCache.set(key, set);
    }
    return set;
  }

  blocksOn(p: number): Block[] {
    return this.blocks.filter((b) => this.blockPages(b).has(p));
  }

  blockIndex(b: Block): number { return this.blocks.indexOf(b) + 1; }

  blockPagesLabel(b: Block): string {
    if (!b.pages) return `tutte le pagine (${this.numPages})`;
    const n = this.blockPages(b).size;
    return `${n === 1 ? 'pagina' : 'pagine'} ${b.pages}`;
  }

  /** Commit the zones being drawn as a block on the selected pages. */
  addBlock(): void {
    if (!this.zones.length || !this.targetCount) return;
    const pages = this.pageScope === 'all' ? '' : formatPages([...this.draftTargets]);
    this.blocks.push({
      id: this.seq++,
      mode: this.mode,
      pages,
      zones: this.zones.map(({ x0, y0, x1, y1 }) => ({ x0, y0, x1, y1 })),
    });
    this.notice = `Blocco ${this.blocks.length} aggiunto a ${pages ? 'pagine ' + pages : 'tutte le pagine'}.`;
    this.zones = [];
    this.selectedId = null;
    if (this.pageScope === 'custom') this.pagesExpr = '';
    this.markChanged();
  }

  removeBlock(b: Block): void {
    this.blocks = this.blocks.filter((x) => x.id !== b.id);
    this.markChanged();
  }

  /** Move a block back to the drawing area to change it. */
  editBlock(b: Block): void {
    if (this.zones.length) {
      this.error = 'Aggiungi o rimuovi prima le zone che stai disegnando.';
      return;
    }
    this.error = null;
    this.mode = b.mode;
    this.zones = b.zones.map((z) => ({ id: this.seq++, ...z }));
    this.pageScope = b.pages ? 'custom' : 'all';
    this.pagesExpr = b.pages;
    this.removeBlock(b);
    this.setView('source');
    const first = parsePages(b.pages, this.numPages)[0];
    if (first) this.goTo(first);
  }

  private markChanged(): void {
    if (this.result) this.resultStale = true;
  }

  // ---- templates -------------------------------------------------------- //
  private readTemplates(): Template[] {
    try { return JSON.parse(localStorage.getItem(TEMPLATE_KEY) || '[]'); } catch { return []; }
  }
  private writeTemplates(): void {
    localStorage.setItem(TEMPLATE_KEY, JSON.stringify(this.templates));
  }

  private currentTemplate(name: string): Template {
    return { name, blocks: this.blocks.map(({ mode, pages, zones }) => ({ mode, pages, zones })) };
  }

  saveTemplate(): void {
    const name = this.templateName.trim();
    if (!name || !this.blocks.length) return;
    this.templates = [...this.templates.filter((t) => t.name !== name), this.currentTemplate(name)];
    this.writeTemplates();
    this.selectedTemplate = name;
    this.templateName = '';
  }

  loadTemplate(): void {
    const t = this.templates.find((x) => x.name === this.selectedTemplate);
    if (t) this.applyTemplate(t);
  }

  private applyTemplate(t: Template): void {
    const blocks = t.blocks
      ?? (t.zones ? [{ mode: t.mode ?? 'keep', pages: '', zones: t.zones }] : []);
    if (!Array.isArray(blocks)) throw new Error('invalid template');
    this.blocks = blocks.map((b) => ({
      id: this.seq++,
      mode: b.mode === 'hide' ? 'hide' : 'keep',
      pages: String(b.pages || ''),
      zones: (b.zones || []).map(({ x0, y0, x1, y1 }) => ({ x0, y0, x1, y1 })),
    }));
    this.notice = `Modello caricato: ${this.blocks.length} blocchi.`;
    this.markChanged();
  }

  deleteTemplate(): void {
    this.templates = this.templates.filter((x) => x.name !== this.selectedTemplate);
    this.writeTemplates();
    this.selectedTemplate = '';
  }

  exportTemplate(): void {
    const name = this.selectedTemplate || 'modello-censura';
    const blob = new Blob([JSON.stringify(this.currentTemplate(name), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${name}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  importTemplate(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const f = input.files?.[0];
    input.value = '';
    if (!f) return;
    f.text().then((txt) => {
      try {
        this.applyTemplate(JSON.parse(txt) as Template);
        this.error = null;
      } catch {
        this.error = 'File modello non valido.';
      }
      this.cdr.detectChanges();
    });
  }

  // ---- export ----------------------------------------------------------- //
  get coveredPages(): number {
    const set = new Set<number>();
    for (const b of this.blocks) this.blockPages(b).forEach((p) => set.add(p));
    return set.size;
  }

  exportPdf(): void {
    if (!this.sourceFile || !this.blocks.length || this.zones.length) return;
    this.busy = true;
    this.busyText = `Censura di ${this.coveredPages} pagine in corso...`;
    this.error = null;
    this.notice = null;
    this.api.bulkRedact(this.sourceFile, {
      passes: this.blocks.map(({ mode, pages, zones }) => ({ mode, pages, zones })),
      fill: this.fill,
      verify: this.verify,
      maxPlain: this.maxPlain,
      keywords: this.keywords,
    }).subscribe({
      next: async (res) => {
        this.library.notifyChange();
        this.result = {
          path: res.output_path, name: res.filename, report: res.report,
          pages: res.metadata_info?.redacted_pages ?? this.coveredPages,
        };
        this.resultStale = false;
        await this.loadResult(res.output_path);
        this.busy = false;
        this.cdr.detectChanges();
      },
      error: (err) => {
        this.busy = false;
        this.error = err?.error?.detail || 'Errore durante la censura.';
      },
    });
  }

  private async loadResult(path: string): Promise<void> {
    try {
      const blob = await this.api.fetchFile(path).toPromise();
      const doc = await pdfjsLib.getDocument({ data: await (blob as Blob).arrayBuffer() }).promise;
      this.resultDoc = doc;
      this.thumbs.result = {};
      this.setView('result');
      this.renderThumbnails('result');
    } catch {
      this.error = 'Censura completata, ma non è stato possibile mostrare l\'anteprima.';
    }
  }

  showFlagged(page: number, view: View): void {
    this.setView(view);
    this.goTo(page);
  }

  download(): void {
    if (this.result) window.open(this.api.downloadFileUrl(this.result.path), '_blank');
  }

  openInEditor(): void {
    if (!this.result) return;
    this.router.navigate(['/editor'], { queryParams: { src: this.result.path, name: this.result.name } });
  }

  isFlagged(p: number): boolean {
    return !!this.result?.report?.flagged.some((f) => f.page === p);
  }

  issueLabel(type: string): string {
    return ({
      importo: 'Importo', valuta: 'Valuta', iban: 'IBAN', parola: 'Parola chiave', scansione: 'Immagine',
    } as Record<string, string>)[type] || type;
  }
}
