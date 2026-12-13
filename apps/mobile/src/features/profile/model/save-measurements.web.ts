import type { MeasurementFile } from './measurement-export';

export async function saveMeasurements(file: MeasurementFile, current: () => boolean) {
  if (!current()) return;
  const link = document.createElement('a');
  link.download = file.name;
  const url = URL.createObjectURL(
    new Blob([file.content], { type: file.mimeType + ';charset=utf-8' }),
  );
  try {
    link.href = url;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}
