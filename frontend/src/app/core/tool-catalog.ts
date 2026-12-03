import { ToolDef } from './models';

export const CATEGORIES = [
  'Organizza',
  'Ottimizza',
  'Converti in PDF',
  'Converti da PDF',
  'Modifica',
  'Sicurezza',
];

const PDF = '.pdf';

export const TOOLS: ToolDef[] = [
  // --------------------------- Organizza --------------------------------- //
  {
    id: 'merge', name: 'Unisci PDF', desc: 'Combina più PDF in un unico documento.',
    icon: 'bi-union', color: '#e5472d', category: 'Organizza', endpoint: 'merge',
    accept: PDF, multiple: true, minFiles: 2,
  },
  {
    id: 'split', name: 'Dividi PDF', desc: 'Estrai uno o più intervalli di pagine: un file per ciascuno.',
    icon: 'bi-scissors', color: '#e5472d', category: 'Organizza', endpoint: 'split',
    accept: PDF, ranges: true,
  },
  {
    id: 'remove_pages', name: 'Rimuovi Pagine PDF', desc: 'Elimina le pagine che non ti servono.',
    icon: 'bi-file-earmark-x', color: '#e5472d', category: 'Organizza', endpoint: 'remove_pages',
    accept: PDF,
    params: [
      { key: 'pages', label: 'Pagine da rimuovere', type: 'pages', default: '',
        placeholder: 'es. 1,3,5-8', help: 'Usa virgole e trattini per gli intervalli.' },
    ],
  },
  {
    id: 'organize', name: 'Organizza PDF', desc: 'Riordina ed elimina le pagine visivamente.',
    icon: 'bi-arrow-down-up', color: '#e5472d', category: 'Organizza', endpoint: 'annotate',
    accept: PDF, interactive: 'editor',
  },
  {
    id: 'rotate', name: 'Ruota PDF', desc: 'Ruota tutte o alcune pagine del documento.',
    icon: 'bi-arrow-clockwise', color: '#b04bd6', category: 'Organizza', endpoint: 'rotate',
    accept: PDF,
    params: [
      { key: 'angle', label: 'Rotazione', type: 'select', default: '90', options: [
        { value: '90', label: '90° orario' },
        { value: '180', label: '180°' },
        { value: '270', label: '90° antiorario' },
      ] },
      { key: 'pages', label: 'Pagine (vuoto = tutte)', type: 'pages', default: '', placeholder: 'es. 1-3,5' },
    ],
  },

  // --------------------------- Ottimizza --------------------------------- //
  {
    id: 'compress', name: 'Comprimi PDF', desc: 'Riduci il peso del file mantenendo la qualità.',
    icon: 'bi-arrows-angle-contract', color: '#2bb673', category: 'Ottimizza', endpoint: 'compress',
    accept: PDF,
    params: [
      { key: 'level', label: 'Livello di compressione', type: 'select', default: 'Media', options: [
        { value: 'Bassa', label: 'Bassa (qualità alta)' },
        { value: 'Media', label: 'Media (consigliata)' },
        { value: 'Alta', label: 'Alta (file più piccolo)' },
      ] },
    ],
  },
  {
    id: 'repair', name: 'Ripara PDF', desc: 'Tenta di recuperare un PDF danneggiato.',
    icon: 'bi-tools', color: '#2bb673', category: 'Ottimizza', endpoint: 'repair', accept: PDF,
  },
  {
    id: 'ocr', name: 'OCR PDF', desc: 'Rendi ricercabile un PDF scansionato.',
    icon: 'bi-textarea-t', color: '#2bb673', category: 'Ottimizza', endpoint: 'ocr', accept: PDF,
    params: [
      { key: 'lang', label: 'Lingua', type: 'select', default: 'ita', options: [
        { value: 'ita', label: 'Italiano' },
        { value: 'eng', label: 'Inglese' },
      ] },
    ],
    resultNote: 'Richiede il motore Tesseract (incluso nell\'immagine Docker).',
  },

  // ------------------------ Converti in PDF ------------------------------ //
  {
    id: 'images_to_pdf', name: 'Immagine a PDF', desc: 'Converti JPG/PNG in un PDF.',
    icon: 'bi-file-earmark-image', color: '#f4b400', category: 'Converti in PDF', endpoint: 'images_to_pdf',
    accept: '.jpg,.jpeg,.png,.bmp,.tiff,.gif', multiple: true, minFiles: 1,
  },
  {
    id: 'scan', name: 'Scansiona in PDF', desc: 'Trasforma immagini scansionate in un PDF.',
    icon: 'bi-upc-scan', color: '#e5472d', category: 'Converti in PDF', endpoint: 'images_to_pdf',
    accept: '.jpg,.jpeg,.png,.bmp,.tiff,.gif', multiple: true, minFiles: 1,
  },
  {
    id: 'word_to_pdf', name: 'Word in PDF', desc: 'Converti documenti Word in PDF.',
    icon: 'bi-file-earmark-word', color: '#2b7cd3', category: 'Converti in PDF', endpoint: 'office_to_pdf',
    accept: '.doc,.docx,.odt,.rtf', resultNote: 'Richiede LibreOffice (incluso nell\'immagine Docker).',
  },
  {
    id: 'ppt_to_pdf', name: 'PowerPoint in PDF', desc: 'Converti presentazioni in PDF.',
    icon: 'bi-file-earmark-ppt', color: '#e5472d', category: 'Converti in PDF', endpoint: 'office_to_pdf',
    accept: '.ppt,.pptx,.odp', resultNote: 'Richiede LibreOffice (incluso nell\'immagine Docker).',
  },
  {
    id: 'excel_to_pdf', name: 'Excel in PDF', desc: 'Converti fogli di calcolo in PDF.',
    icon: 'bi-file-earmark-excel', color: '#21a366', category: 'Converti in PDF', endpoint: 'office_to_pdf',
    accept: '.xls,.xlsx,.ods,.csv', resultNote: 'Richiede LibreOffice (incluso nell\'immagine Docker).',
  },

  // ------------------------ Converti da PDF ------------------------------ //
  {
    id: 'pdf_to_jpg', name: 'PDF in JPG', desc: 'Esporta ogni pagina come immagine JPG (ZIP).',
    icon: 'bi-filetype-jpg', color: '#f4b400', category: 'Converti da PDF', endpoint: 'pdf_to_jpg',
    accept: PDF,
    params: [
      { key: 'dpi', label: 'Risoluzione (DPI)', type: 'select', default: '150', options: [
        { value: '96', label: '96 (web)' },
        { value: '150', label: '150 (standard)' },
        { value: '300', label: '300 (stampa)' },
      ] },
    ],
  },
  {
    id: 'pdf_to_word', name: 'PDF in Word', desc: 'Converti il PDF in un documento Word.',
    icon: 'bi-file-earmark-word', color: '#2b7cd3', category: 'Converti da PDF', endpoint: 'pdf_to_word', accept: PDF,
  },
  {
    id: 'pdf_to_powerpoint', name: 'PDF in PowerPoint', desc: 'Converti il PDF in una presentazione.',
    icon: 'bi-file-earmark-ppt', color: '#e5472d', category: 'Converti da PDF', endpoint: 'pdf_to_powerpoint', accept: PDF,
  },
  {
    id: 'pdf_to_excel', name: 'PDF in Excel', desc: 'Estrai tabelle e testo in un foglio Excel.',
    icon: 'bi-file-earmark-excel', color: '#21a366', category: 'Converti da PDF', endpoint: 'pdf_to_excel', accept: PDF,
  },
  {
    id: 'pdf_to_pdfa', name: 'PDF in PDF/A', desc: 'Converti in PDF/A per l\'archiviazione.',
    icon: 'bi-file-earmark-check', color: '#2b7cd3', category: 'Converti da PDF', endpoint: 'pdf_to_pdfa', accept: PDF,
  },

  // ----------------------------- Modifica -------------------------------- //
  {
    id: 'page_numbers', name: 'Numeri di Pagina', desc: 'Aggiungi numeri di pagina al documento.',
    icon: 'bi-123', color: '#b04bd6', category: 'Modifica', endpoint: 'page_numbers', accept: PDF,
    params: [
      { key: 'position', label: 'Posizione', type: 'select', default: 'bottom-center', options: [
        { value: 'bottom-center', label: 'Basso centro' },
        { value: 'bottom-right', label: 'Basso destra' },
        { value: 'bottom-left', label: 'Basso sinistra' },
        { value: 'top-center', label: 'Alto centro' },
        { value: 'top-right', label: 'Alto destra' },
        { value: 'top-left', label: 'Alto sinistra' },
      ] },
      { key: 'start_at', label: 'Inizia da', type: 'number', default: 1, min: 0 },
      { key: 'fmt', label: 'Formato', type: 'text', default: '{n}', placeholder: '{n} oppure {n}/{total}',
        help: 'Usa {n} per il numero e {total} per il totale.' },
    ],
  },
  {
    id: 'watermark', name: 'Filigrana', desc: 'Sovrapponi un testo in filigrana a ogni pagina.',
    icon: 'bi-water', color: '#b04bd6', category: 'Modifica', endpoint: 'watermark', accept: PDF,
    params: [
      { key: 'text', label: 'Testo filigrana', type: 'text', default: 'RISERVATO', placeholder: 'RISERVATO' },
      { key: 'opacity', label: 'Opacità', type: 'number', default: 0.3, min: 0.05, max: 1, step: 0.05 },
      { key: 'rotate', label: 'Inclinazione (gradi)', type: 'number', default: 45, min: 0, max: 90, step: 5 },
    ],
  },
  {
    id: 'edit', name: 'Modifica PDF', desc: 'Aggiungi testo, evidenziazioni e disegni.',
    icon: 'bi-pencil-square', color: '#b04bd6', category: 'Modifica', endpoint: 'annotate',
    accept: PDF, interactive: 'editor',
  },
  {
    id: 'crop', name: 'Ritaglia PDF', desc: 'Ritaglia i margini delle pagine.',
    icon: 'bi-crop', color: '#b04bd6', category: 'Modifica', endpoint: 'crop',
    accept: PDF, interactive: 'editor'
  },
  {
    id: 'sign', name: 'Firma PDF', desc: 'Disegna o carica la tua firma e posizionala.',
    icon: 'bi-vector-pen', color: '#2b7cd3', category: 'Modifica', endpoint: 'annotate',
    accept: PDF, interactive: 'editor',
  },

  // ---------------------------- Sicurezza -------------------------------- //
  {
    id: 'unlock', name: 'Sblocca PDF', desc: 'Rimuovi la password da un PDF protetto.',
    icon: 'bi-unlock', color: '#2b7cd3', category: 'Sicurezza', endpoint: 'unlock', accept: PDF,
    params: [
      { key: 'password', label: 'Password attuale', type: 'password', default: '', placeholder: 'Password del PDF' },
    ],
  },
  {
    id: 'protect', name: 'Proteggi PDF', desc: 'Cifra il PDF con una password.',
    icon: 'bi-lock', color: '#2b7cd3', category: 'Sicurezza', endpoint: 'protect', accept: PDF,
    params: [
      { key: 'password', label: 'Nuova password', type: 'password', default: '', placeholder: 'Scegli una password' },
    ],
  },
  {
    id: 'compare', name: 'Confronta PDF', desc: 'Evidenzia le differenze tra due PDF.',
    icon: 'bi-layout-split', color: '#2b7cd3', category: 'Sicurezza', endpoint: 'compare',
    accept: PDF, twoFiles: true,
  },
  {
    id: 'redact', name: 'Censura PDF', desc: 'Oscura permanentemente informazioni sensibili.',
    icon: 'bi-eraser-fill', color: '#2b7cd3', category: 'Sicurezza', endpoint: 'annotate',
    accept: PDF, interactive: 'editor',
  },
  {
    id: 'bulk_redact', name: 'Censura Massiva', desc: 'Disegna le zone su una pagina e applicale a tutte le altre.',
    icon: 'bi-layers-half', color: '#2b7cd3', category: 'Sicurezza', endpoint: 'bulk_redact',
    accept: PDF, interactive: 'bulk-redact', badge: 'Novità',
  },
];

export function findTool(id: string): ToolDef | undefined {
  return TOOLS.find((t) => t.id === id);
}

/** Tools that can take a single, already-processed PDF as their input. */
export function chainableTools(): ToolDef[] {
  return TOOLS.filter((t) => t.accept.split(',').includes(PDF));
}

/** Where the input document of a chained operation comes from. */
export type ToolSource = { path: string; name: string } | { handoff: string };

/** Router target for a tool, optionally pre-loading an input document. */
export function toolRoute(
  tool: ToolDef,
  src?: ToolSource,
): { commands: any[]; queryParams: Record<string, string> } {
  const qp: Record<string, string> = !src ? {}
    : 'handoff' in src ? { handoff: src.handoff }
    : { src: src.path, name: src.name };
  if (tool.interactive === 'editor') return { commands: ['/editor'], queryParams: { tool: tool.id, ...qp } };
  if (tool.interactive === 'bulk-redact') return { commands: ['/bulk-redact'], queryParams: qp };
  return { commands: ['/tool', tool.id], queryParams: qp };
}
