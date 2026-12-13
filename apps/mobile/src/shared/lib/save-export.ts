import { Platform } from 'react-native';
import type { Directory, File } from 'expo-file-system';
import type { ExportFile } from '@ovranto/api-client/history-export';

const graceMs = 60000;
function remove(file: File) {
  try {
    if (file.exists) file.delete();
  } catch {
    // A later export can retry cleanup, without logging private paths.
  }
}

function prune(directory: Directory) {
  for (const item of directory.list()) {
    if (
      /^ovranto-(measurements|workouts)-.*\.(csv|json|txt)$/.test(item.name) &&
      'write' in item &&
      item.lastModified != null &&
      item.lastModified < Date.now() - graceMs
    )
      remove(item);
  }
}

export async function saveExport(file: ExportFile, current: () => boolean) {
  const [sharing, fs, crypto] = await Promise.all([
    import('expo-sharing'),
    import('expo-file-system'),
    import('expo-crypto'),
  ]);
  if (!(await sharing.isAvailableAsync())) throw new Error('Sharing unavailable');
  if (!current()) return;
  const directory = new fs.Directory(
    fs.Paths.cache,
    file.name.startsWith('ovranto-workouts-') ? 'ovranto-workouts' : 'ovranto-measurements',
  );
  directory.create({ idempotent: true });
  prune(directory);
  const tmp = new fs.File(directory, file.name.replace('.', '-' + crypto.randomUUID() + '.'));
  tmp.create();
  let handedOff = false;
  try {
    tmp.write(file.content);
    if (!current()) return;
    await sharing.shareAsync(tmp.uri, { mimeType: file.mimeType });
    handedOff = true;
  } finally {
    // Android may return from the chooser before the selected app reads the URI.
    if (handedOff && Platform.OS === 'android') setTimeout(() => remove(tmp), graceMs);
    else remove(tmp);
  }
}
