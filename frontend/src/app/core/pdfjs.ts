// Centralised PDF.js configuration.
// The worker is copied to /assets by the Angular build (see angular.json).
import * as pdfjsLib from 'pdfjs-dist';

pdfjsLib.GlobalWorkerOptions.workerSrc = 'assets/pdf.worker.min.mjs';

export { pdfjsLib };
export type PdfDocument = pdfjsLib.PDFDocumentProxy;
