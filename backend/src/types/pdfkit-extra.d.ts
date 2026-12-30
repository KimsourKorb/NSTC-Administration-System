// pdfkit methods the code uses that @types/pdfkit does not declare. Type checking only; nothing here runs.
declare namespace PDFKit {
  /** An image read with openImage: its size is known, and it can be drawn any number of times. */
  interface OpenedImage { width: number; height: number }
  interface PDFDocument {
    /** Reads an image (JPEG or PNG) without drawing it, so its size is known before anything is drawn. */
    openImage(src: Buffer | ArrayBuffer | string): OpenedImage;
    // Redeclaring image here replaces pdfkit's own declarations, so they are repeated with the opened-image form.
    image(src: Mixins.ImageSrc | OpenedImage, x?: number, y?: number, options?: Mixins.ImageOption): this;
    image(src: Mixins.ImageSrc | OpenedImage, options?: Mixins.ImageOption): this;
  }
}
