import {
  AfterViewInit, Component, ElementRef, HostListener, Input, OnDestroy, ViewChild,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { CATEGORIES, chainableTools, toolRoute } from '../../core/tool-catalog';
import { HandoffService } from '../../core/handoff.service';
import { ToolDef } from '../../core/models';

const MENU_W = 340;
const MENU_MAX_H = 420;
const GAP = 8;

/**
 * "Continua a modificare" button: opens a menu with every tool that accepts a
 * PDF and opens the given document in the chosen tool, so the user can chain
 * operations without downloading and re-uploading it.
 *
 * The document is either a processed file on the server (`path`) or a File
 * already loaded in the browser (`file`). The menu is moved to <body> and
 * positioned `fixed`, so containers with `overflow: hidden/auto` or transforms
 * (sidebar, editor toolbar, toast) never clip it.
 */
@Component({
  selector: 'app-continue-menu',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './continue-menu.component.html',
  styleUrl: './continue-menu.component.css',
})
export class ContinueMenuComponent implements AfterViewInit, OnDestroy {
  /** Server path of a processed file (ProcessedFile.output_path). */
  @Input() path: string | null = null;
  /** A document already loaded in the browser (takes precedence over path). */
  @Input() file: File | null = null;
  /** File name to give the document in the next tool. */
  @Input() name = 'documento.pdf';
  @Input() label = 'Continua a modificare';
  @Input() btnClass = 'btn btn-primary rounded-pill px-4';
  /** Show only the icon (label becomes the tooltip). */
  @Input() iconOnly = false;
  /** Preferred direction; flips automatically when there is no room. */
  @Input() dropUp = false;
  /** Horizontal anchoring of the menu relative to the button. */
  @Input() align: 'start' | 'center' | 'end' = 'center';
  /** If set, asked with confirm() before leaving (e.g. unsaved edits). */
  @Input() confirmMsg = '';

  @ViewChild('btn') btnRef!: ElementRef<HTMLButtonElement>;
  @ViewChild('menu') menuRef!: ElementRef<HTMLDivElement>;

  open = false;
  pos: Record<string, string> = {};
  readonly groups = CATEGORIES
    .map((c) => ({ category: c, tools: chainableTools().filter((t) => t.category === c) }))
    .filter((g) => g.tools.length);

  constructor(private router: Router, private handoff: HandoffService) {}

  private readonly scrollListener = (e: Event) => {
    // Scrolling inside the menu is fine; any other scroll detaches it from the button.
    if (this.open && !this.menuRef.nativeElement.contains(e.target as Node)) this.open = false;
  };

  ngAfterViewInit(): void {
    document.body.appendChild(this.menuRef.nativeElement);
    // Capture phase: scroll events from inner containers (sidebar list) don't bubble.
    window.addEventListener('scroll', this.scrollListener, true);
  }

  ngOnDestroy(): void {
    window.removeEventListener('scroll', this.scrollListener, true);
    this.menuRef?.nativeElement.remove();
  }

  /** Only PDFs can be fed into another tool (not ZIP, DOCX, XLSX…). */
  get isPdf(): boolean {
    const n = this.file ? this.file.name : this.path || '';
    return /\.pdf$/i.test(n);
  }

  toggle(e: Event): void {
    e.stopPropagation();
    if (this.open) { this.open = false; return; }
    this.place();
    this.open = true;
  }

  private place(): void {
    const r = this.btnRef.nativeElement.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    const roomBelow = vh - r.bottom - GAP, roomAbove = r.top - GAP;
    const up = this.dropUp ? roomAbove >= Math.min(MENU_MAX_H, roomBelow) : roomBelow < MENU_MAX_H && roomAbove > roomBelow;
    const room = Math.max(160, (up ? roomAbove : roomBelow) - GAP);

    let left = this.align === 'start' ? r.left
      : this.align === 'end' ? r.right - MENU_W
      : r.left + r.width / 2 - MENU_W / 2;
    left = Math.max(GAP, Math.min(left, vw - MENU_W - GAP));

    this.pos = {
      left: `${left}px`,
      maxHeight: `${Math.min(MENU_MAX_H, room)}px`,
      ...(up ? { bottom: `${vh - r.top + GAP}px` } : { top: `${r.bottom + GAP}px` }),
    };
  }

  pick(tool: ToolDef, e: Event): void {
    e.stopPropagation();
    this.open = false;
    if (this.confirmMsg && !window.confirm(this.confirmMsg)) return;
    const src = this.file
      ? { handoff: this.handoff.put(this.file) }
      : { path: this.path!, name: this.name };
    const r = toolRoute(tool, src);
    this.router.navigate(r.commands, { queryParams: r.queryParams });
  }

  @HostListener('document:click', ['$event'])
  onDocClick(e: Event): void {
    if (this.open && !this.menuRef.nativeElement.contains(e.target as Node)) this.open = false;
  }

  @HostListener('document:keydown.escape')
  @HostListener('window:resize')
  close(): void { this.open = false; }
}
