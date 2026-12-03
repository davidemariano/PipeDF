import { Routes } from '@angular/router';
import { DashboardComponent } from './features/dashboard/dashboard.component';
import { EditorComponent } from './features/editor/editor.component';
import { BulkRedactComponent } from './features/bulk-redact/bulk-redact.component';
import { ToolComponent } from './features/tool/tool.component';

export const routes: Routes = [
  { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
  { path: 'dashboard', component: DashboardComponent },
  { path: 'editor', component: EditorComponent },
  { path: 'bulk-redact', component: BulkRedactComponent },
  { path: 'tool/:id', component: ToolComponent },
  { path: '**', redirectTo: 'dashboard' },
];
