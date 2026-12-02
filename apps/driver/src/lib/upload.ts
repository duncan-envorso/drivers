import type { DocumentType } from '@drivers/shared';
import { File } from 'expo-file-system';
import { DOCUMENTS_BUCKET, supabase } from './supabase';
import { HintError } from './errors';

export interface PickedFile {
  uri: string;
  mimeType: string;
  name: string;
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/heic': 'heic',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/** Uploads the file to the driver's private folder and records it for review. */
export async function uploadDocument(
  driverId: string,
  type: DocumentType,
  file: PickedFile,
  expiresOn: string | null,
): Promise<void> {
  const ext = EXTENSIONS[file.mimeType];
  if (!ext) throw new HintError('Use a photo (JPG or PNG) or a PDF.', 'file_type');

  const bytes = await new File(file.uri).arrayBuffer();
  if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new HintError('That file is over 10 MB. Try a smaller photo.', 'file_size');

  const path = `${driverId}/${type}/${Date.now()}.${ext}`;
  const { error: uploadError } = await supabase.storage
    .from(DOCUMENTS_BUCKET)
    .upload(path, bytes, { contentType: file.mimeType, upsert: false });
  if (uploadError) throw uploadError;

  const { error } = await supabase
    .from('driver_documents')
    .insert({ driver_id: driverId, type, file_path: path, expires_on: expiresOn });
  if (error) throw error;
}
