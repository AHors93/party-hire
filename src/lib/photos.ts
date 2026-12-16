// Checks on photos uploaded in admin. The admin page shrinks every photo and re-saves it as a JPEG
// in the browser before uploading, which also strips hidden data such as the GPS location a phone
// stores in photos (customers' photos are usually taken at their home). These checks make sure
// nothing else gets through.

export const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
export const MAX_PHOTOS = 40;

export function photoProblem(buf: Buffer): string | null {
  if (!buf.length) return 'No photo was received.';
  if (buf.length > MAX_PHOTO_BYTES) return 'That photo is too big, please try a smaller one.';
  if (!(buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff)) return 'Photos must be JPEGs.';
  // EXIF data (camera details, GPS location) lives in an APP1 segment starting "Exif\0\0"
  if (buf.includes(Buffer.from('Exif\0\0', 'binary'))) return 'That photo still has its hidden camera/location data. Please upload it from the admin page.';
  return null;
}
