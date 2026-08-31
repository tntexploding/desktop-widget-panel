const LOCAL_IMAGE_SCHEME = 'desktop-console-image';
const LOCAL_IMAGE_HOST = 'local';

export function displayImageUrl(value: string | undefined): string | undefined {
  const source = value?.trim();
  if (!source) return undefined;
  if (/^(?:data:|blob:|https?:|desktop-console-image:)/i.test(source)) return source;
  if (/^file:/i.test(source) || /^[A-Za-z]:[\\/]/.test(source) || source.startsWith('\\\\')) {
    return `${LOCAL_IMAGE_SCHEME}://${LOCAL_IMAGE_HOST}/${encodeURIComponent(source)}`;
  }
  return source;
}
