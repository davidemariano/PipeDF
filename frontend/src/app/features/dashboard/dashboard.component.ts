import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { TOOLS, CATEGORIES } from '../../core/tool-catalog';
import { ToolDef } from '../../core/models';

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.css',
})
export class DashboardComponent {
  categories = CATEGORIES;
  query = '';

  constructor(private router: Router) {}

  toolsIn(category: string): ToolDef[] {
    const q = this.query.trim().toLowerCase();
    return TOOLS.filter(
      (t) =>
        t.category === category &&
        (!q || t.name.toLowerCase().includes(q) || t.desc.toLowerCase().includes(q)),
    );
  }

  hasResults(category: string): boolean {
    return this.toolsIn(category).length > 0;
  }

  get noMatches(): boolean {
    return this.categories.every((c) => !this.hasResults(c));
  }

  open(tool: ToolDef): void {
    if (tool.interactive === 'editor') {
      this.router.navigate(['/editor'], { queryParams: { tool: tool.id } });
    } else if (tool.interactive === 'bulk-redact') {
      this.router.navigate(['/bulk-redact']);
    } else {
      this.router.navigate(['/tool', tool.id]);
    }
  }
}
