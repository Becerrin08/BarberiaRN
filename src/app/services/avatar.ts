import { SupabaseClient } from '@supabase/supabase-js';

export async function compressAvatarToWebp(
  file: File,
  maxSize = 256,
  quality = 0.72
): Promise<Blob> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Solo se permiten imágenes.');
  }

  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = maxSize;
  canvas.height = maxSize;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('No se pudo inicializar el lienzo.');
  }

  const scale = Math.max(maxSize / bitmap.width, maxSize / bitmap.height);
  const drawW = bitmap.width * scale;
  const drawH = bitmap.height * scale;
  const dx = (maxSize - drawW) / 2;
  const dy = (maxSize - drawH) / 2;

  ctx.drawImage(bitmap, dx, dy, drawW, drawH);
  bitmap.close();

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('No se pudo comprimir la imagen.'));
          return;
        }
        resolve(blob);
      },
      'image/webp',
      quality
    );
  });
}

export async function uploadUserAvatar(
  supabase: SupabaseClient,
  userId: string,
  file: File
): Promise<string> {
  const blob = await compressAvatarToWebp(file, 256, 0.72);
  const filePath = `${userId}/avatar.webp`;

  const { error: uploadError } = await supabase.storage
    .from('avatars')
    .upload(filePath, blob, {
      contentType: 'image/webp',
      upsert: true,
      cacheControl: '3600',
    });

  if (uploadError) {
    throw uploadError;
  }

  const { data } = supabase.storage.from('avatars').getPublicUrl(filePath);
  const publicUrl = `${data.publicUrl}?v=${Date.now()}`;

  const { error: updateError } = await supabase
    .from('profiles')
    .update({ avatar_url: publicUrl })
    .eq('id', userId);

  if (updateError) {
    throw updateError;
  }

  return publicUrl;
}