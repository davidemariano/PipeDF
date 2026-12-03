import { Component, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { LibraryService } from '../../core/library.service';
import { ProcessedFile } from '../../core/models';
import { ContinueMenuComponent } from '../../shared/continue-menu/continue-menu.component';

@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [CommonModule, RouterLink, ContinueMenuComponent],
  templateUrl: './sidebar.component.html',
  styleUrl: './sidebar.component.css',
})
export class SidebarComponent implements OnInit, OnDestroy {
  recentFiles: ProcessedFile[] = [];
  errorMessage: string | null = null;
  private sub?: Subscription;

  constructor(
    private apiService: ApiService,
    private library: LibraryService,
    private router: Router,
  ) {}

  ngOnInit(): void {
    this.loadRecentFiles();
    this.sub = this.library.changed$.subscribe(() => this.loadRecentFiles());
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
  }

  loadRecentFiles(): void {
    this.apiService.getRecentFiles().subscribe({
      next: (files) => (this.recentFiles = files),
      error: (err) => console.error('Error loading recent files', err),
    });
  }

  isPdf(file: ProcessedFile): boolean {
    return file.output_path?.toLowerCase().endsWith('.pdf');
  }

  downloadFile(file: ProcessedFile): void {
    this.apiService.checkPathIntegrity(file.output_path).subscribe({
      next: () => window.open(this.apiService.downloadFileUrl(file.output_path), '_blank'),
      error: (err) => {
        this.errorMessage = err.status === 404
          ? 'File non trovato al percorso specificato. Vuoi rimuovere il riferimento dalla libreria?'
          : 'Si è verificato un errore durante il controllo del file.';
        this.pendingId = file.id;
      },
    });
  }

  openInEditor(file: ProcessedFile, ev: Event): void {
    ev.stopPropagation();
    if (!this.isPdf(file)) return;
    this.router.navigate(['/editor'], {
      queryParams: { src: file.output_path, name: file.filename },
    });
  }

  deleteRef(file: ProcessedFile, ev: Event): void {
    ev.stopPropagation();
    this.apiService.deleteRecent(file.id).subscribe({
      next: () => (this.recentFiles = this.recentFiles.filter((f) => f.id !== file.id)),
    });
  }

  pendingId: string | null = null;
  confirmRemovePending(): void {
    if (this.pendingId) {
      this.apiService.deleteRecent(this.pendingId).subscribe({
        next: () => {
          this.recentFiles = this.recentFiles.filter((f) => f.id !== this.pendingId);
          this.closeErrorModal();
        },
      });
    }
  }

  closeErrorModal(): void {
    this.errorMessage = null;
    this.pendingId = null;
  }
}
