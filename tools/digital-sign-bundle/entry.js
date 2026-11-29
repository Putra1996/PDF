import { PDFDocument } from 'pdf-lib';
import { pdflibAddPlaceholder } from '@signpdf/placeholder-pdf-lib';
import { SignPdf } from '@signpdf/signpdf';
import { P12Signer } from '@signpdf/signer-p12';
import { SUBFILTER_ETSI_CADES_DETACHED } from '@signpdf/utils';
import { Buffer } from 'buffer';

export async function signPdf(bytes, p12Bytes, passphrase, metadata = {}) {
  const pdfDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  pdflibAddPlaceholder({
    pdfDoc,
    reason: metadata.reason || 'Document approved',
    contactInfo: metadata.contactInfo || '',
    name: metadata.name || '',
    location: metadata.location || '',
    signingTime: new Date(),
    signatureLength: 32768,
    subFilter: SUBFILTER_ETSI_CADES_DETACHED,
    widgetRect: [0, 0, 0, 0],
    appName: 'Pemisah PDF',
  });
  const prepared = await pdfDoc.save({ useObjectStreams: false, addDefaultPage: false });
  const signer = new P12Signer(Buffer.from(p12Bytes), { passphrase: String(passphrase || '') });
  const signed = await new SignPdf().sign(Buffer.from(prepared), signer);
  return new Uint8Array(signed);
}
window.PDFDigitalSign = { signPdf };
